import { ADDRESS, HASH, formatBNB, rpc, toWei } from "../../dist/chain.mjs";
import { resolveAgentId } from "../../dist/flow.mjs";
import { DIRECT_REQUEST_ID, directPaymentData } from "../../dist/request-payment.mjs";
import { areFriends } from "./friends.mjs";
import { allow } from "./rate-limit.mjs";

export const directPaymentSchema = `CREATE TABLE IF NOT EXISTS msg_payment_receipts (
    hash TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, sender_seen INTEGER NOT NULL DEFAULT 0,
    paid_at INTEGER NOT NULL
)`;

const agentId = /^[a-z0-9]{3,15}\.ai$/i;
const invalid = (error, status = 400) => [{error}, status];
const select = "SELECT * FROM msg_payment_notifications WHERE kind = 'direct' AND invoice_id = ?";

export async function createDirectRequest(db, wallet, {id, sender, payer, amount}, now) {
    if (!DIRECT_REQUEST_ID.test(id ?? "") || typeof amount !== "string" || !agentId.test(sender ?? "") || !agentId.test(payer ?? "")) {
        return invalid("Enter your Agent ID, the payer’s Agent ID, and the amount.");
    }
    let value;
    try { value = formatBNB(toWei(amount)); } catch (error) { return invalid(error.message); }
    const [from, to] = await Promise.all([resolveAgentId(sender, rpc), resolveAgentId(payer, rpc)]);
    if (from.address !== wallet) return invalid("Sign in to Messages with the same Agent ID you’re requesting from.", 403);
    if (to.address === wallet) return invalid("Choose a different Agent ID to pay.");
    // Only accepted friends can ask each other for money. This keeps strangers' requests out of inboxes.
    if (!await areFriends(db, wallet, to.address)) {
        return invalid("You can only send payment requests to accepted friends in REEP Messages. Add " + payer.toLowerCase() + " as a friend first.", 403);
    }
    const existing = await db.prepare(select).bind(id).first();
    if (!existing && !await allow(db, "payment-create:" + wallet, 20, 86400, now)) {
        return invalid("You've sent the maximum number of payment requests for today. Try again tomorrow.", 429);
    }
    await db.prepare(`INSERT OR IGNORE INTO msg_payment_notifications
        (kind, invoice_id, sender, payer, amount, expires, created) VALUES ('direct', ?, ?, ?, ?, ?, ?)`)
        .bind(id, wallet, to.address, value, now + 86400, now).run();
    const saved = await db.prepare(select).bind(id).first();
    if (saved?.sender !== wallet || saved.payer !== to.address || saved.amount !== value) {
        return invalid("This request ID already exists.", 409);
    }
    return [{ok: true}];
}

async function confirmDirectPayment(db, row, hash) {
    if (typeof hash !== "string" || !HASH.test(hash)) return invalid("Enter the BNB Smart Chain transaction hash.");
    hash = hash.toLowerCase();
    const [receipt, sent] = await Promise.all([
        rpc("eth_getTransactionReceipt", [hash]),
        rpc("eth_getTransactionByHash", [hash])
    ]);
    if (!receipt || !sent) return [{error:"Waiting for BNB Smart Chain confirmation.", pending:true}, 409];
    const from = sent.from?.toLowerCase();
    const input = sent.input?.toLowerCase();
    // A different funding wallet must put the exact request ID on-chain.
    const identifiesRequest = input === directPaymentData(row.invoice_id) || (input === "0x" && from === row.payer);
    const matches = receipt.status === "0x1" && receipt.transactionHash?.toLowerCase() === hash &&
        sent.hash?.toLowerCase() === hash && ADDRESS.test(from ?? "") && from !== row.sender &&
        sent.to?.toLowerCase() === row.sender && identifiesRequest &&
        BigInt(sent.value) === toWei(row.amount);
    if (!matches) return invalid("The receipt doesn’t match this payment request.");
    const block = await rpc("eth_getBlockByNumber", [receipt.blockNumber, false]);
    if (!block?.timestamp) return [{error:"Waiting for the payment block.", pending:true}, 409];
    const paidAt = Number(BigInt(block.timestamp));
    if (paidAt < row.created || paidAt > row.expires) return invalid("This transaction is outside the payment request’s time window.");
    // Store the receipt and update the request in one transaction. A hash can settle only one request.
    await db.batch([
        db.prepare(`INSERT OR IGNORE INTO msg_payment_receipts (hash, request_id, paid_at)
            SELECT ?, invoice_id, ? FROM msg_payment_notifications
            WHERE kind = 'direct' AND invoice_id = ? AND status = 'pending'`).bind(hash, paidAt, row.invoice_id),
        db.prepare(`UPDATE msg_payment_notifications SET status = 'paid', seen = 1
            WHERE kind = 'direct' AND invoice_id = ? AND status = 'pending'
            AND EXISTS (SELECT 1 FROM msg_payment_receipts WHERE hash = ? AND request_id = ?)`)
            .bind(row.invoice_id, hash, row.invoice_id)
    ]);
    const saved = await db.prepare("SELECT hash FROM msg_payment_receipts WHERE request_id = ?").bind(row.invoice_id).first();
    return saved?.hash === hash ? [{ok: true, status: "paid"}]
        : invalid("This request is closed or the receipt was used for another request.", 409);
}

export async function directPaymentAction(db, wallet, action, {id, hash}, now) {
    if (!DIRECT_REQUEST_ID.test(id ?? "")) return invalid("Invalid payment request.");
    const row = await db.prepare(select).bind(id).first();
    const fromRequester = action === "payment-cancel" || action === "payment-paid-read";
    if (!row || (fromRequester ? row.sender : row.payer) !== wallet) {
        return invalid("This payment request is unavailable.", 404);
    }
    if (action === "payment-paid-read") {
        await db.prepare("UPDATE msg_payment_receipts SET sender_seen = 1 WHERE request_id = ?").bind(id).run();
        return [{ok: true}];
    }
    if (action === "payment-read") {
        await db.prepare("UPDATE msg_payment_notifications SET seen = 1 WHERE kind = 'direct' AND invoice_id = ?").bind(id).run();
        return [{ok: true}];
    }
    if (action === "payment-verify") return confirmDirectPayment(db, row, hash);
    if (row.expires <= now || row.status !== "pending") return invalid("This payment request is already closed.", 409);
    const status = action === "payment-cancel" ? "cancelled" : "declined";
    const result = await db.prepare(`UPDATE msg_payment_notifications SET status = ?, seen = 1
        WHERE kind = 'direct' AND invoice_id = ? AND status = 'pending'`).bind(status, id).run();
    return result.meta.changes ? [{ok: true, status}] : invalid("This payment request is already closed.", 409);
}
