import { HASH, confirmAction, formatBNB, readRequest, rpc } from "../../dist/chain.mjs";
import { REEP_CONTRACT, REEP_INVOICE_CONTRACT } from "../../dist/deployment.mjs";
import { resolveAgentId } from "../../dist/flow.mjs";
import { invoiceId } from "../../dist/invoice.mjs";
import { directPaymentAction, createDirectRequest, directPaymentSchema } from "./direct-payment-requests.mjs";
import { areFriends } from "./friends.mjs";

export const paymentNotificationSchema = [
    `CREATE TABLE IF NOT EXISTS msg_payment_notifications (
        kind TEXT NOT NULL, invoice_id TEXT NOT NULL, sender TEXT NOT NULL, payer TEXT NOT NULL,
        amount TEXT NOT NULL, expires INTEGER NOT NULL, created INTEGER NOT NULL,
        seen INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        PRIMARY KEY (kind, invoice_id)
    )`,
    "CREATE INDEX IF NOT EXISTS msg_payments_payer ON msg_payment_notifications(payer, created)",
    "CREATE INDEX IF NOT EXISTS msg_payments_sender ON msg_payment_notifications(sender, created)",
    directPaymentSchema
];

const contractFor = kind => kind === "invoice" ? REEP_INVOICE_CONTRACT : REEP_CONTRACT;
const invalid = (error, status = 400) => [{error}, status];

export async function paymentNotifications(db, wallet, now) {
    const list = side => db.prepare(`SELECT n.kind, n.invoice_id, n.sender, n.payer, n.amount, n.expires, n.seen, n.status,
        r.hash, r.sender_seen, r.paid_at
        FROM msg_payment_notifications n LEFT JOIN msg_payment_receipts r
        ON n.kind = 'direct' AND r.request_id = n.invoice_id
        WHERE n.${side} = ? AND (n.expires > ? OR r.paid_at > ?)
        ORDER BY COALESCE(r.paid_at, n.created) DESC, n.invoice_id DESC LIMIT 30`).bind(wallet, now, now - 86400).all();
    const [incoming, outgoing] = await Promise.all([list("payer"), list("sender")]);
    return {incoming: incoming.results, outgoing: outgoing.results};
}

export async function paymentNotificationAction(db, wallet, action, body, now) {
    if (action === "payment-create") return createDirectRequest(db, wallet, body, now);
    if (body.kind === "direct" && ["payment-read", "payment-decline", "payment-cancel", "payment-verify", "payment-paid-read"].includes(action)) {
        return directPaymentAction(db, wallet, action, body, now);
    }
    if (action === "payment-notify") {
        const hash = typeof body.hash === "string" ? body.hash.toLowerCase() : "";
        if (!HASH.test(hash) || typeof body.payer !== "string" || !/^[a-z0-9]{3,15}\.ai$/i.test(body.payer)) {
            return invalid("Provide a confirmed invoice transaction and the payer’s Agent ID.");
        }
        const transaction = await rpc("eth_getTransactionByHash", [hash]);
        const contract = transaction?.to?.toLowerCase();
        const restricted = Boolean(REEP_INVOICE_CONTRACT && contract === REEP_INVOICE_CONTRACT.toLowerCase());
        const selector = restricted ? /^0x6c587d54[0-9a-f]{192}$/i : /^0xc55708ec[0-9a-f]{128}$/i;
        if (!transaction || transaction.from?.toLowerCase() !== wallet || contract !== contractFor(restricted ? "invoice" : "request").toLowerCase()
            || !selector.test(transaction.input ?? "")) return invalid("Only the invoice creator can notify a payer for this invoice.", 403);
        const { state, id } = await confirmAction({
            kind: "create", id: null, restricted, transaction: { from: wallet, to: contract, data: transaction.input, value: "0x0" }
        }, hash, (method, params) => method === "eth_getTransactionByHash" ? transaction : rpc(method, params));
        if (state !== "confirmed") return invalid("Wait for the invoice creation to confirm on-chain.", 409);
        const [request, payer] = await Promise.all([
            readRequest(contract, id, rpc, restricted),
            resolveAgentId(body.payer, rpc)
        ]);
        if (payer.address === wallet || (restricted && request.designatedPayer !== payer.address)) {
            return invalid("This Agent ID cannot receive this invoice.", 403);
        }
        if (!await areFriends(db, wallet, payer.address)) {
            return invalid("Invoice alerts go only to accepted friends. Add " + body.payer.toLowerCase() + " as a friend in REEP Messages, or copy the invoice link and share it yourself.", 403);
        }
        if (request.closed || request.expiry <= now) return invalid("This invoice is no longer open.", 409);
        const kind = restricted ? "invoice" : "request";
        await db.prepare(`INSERT OR IGNORE INTO msg_payment_notifications
            (kind, invoice_id, sender, payer, amount, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .bind(kind, id.toString(), wallet, payer.address, formatBNB(request.amount), request.expiry, now).run();
        const saved = await db.prepare("SELECT payer FROM msg_payment_notifications WHERE kind = ? AND invoice_id = ?")
            .bind(kind, id.toString()).first();
        return saved?.payer === payer.address ? [{ok: true}] : invalid("This invoice already has a different notified payer.", 409);
    }
    if (!["payment-read", "payment-decline", "payment-settle"].includes(action)) return invalid("Unknown messaging action.");
    const { kind, id } = body;
    if (!["request", "invoice"].includes(kind) || typeof id !== "string") return invalid("Invalid invoice.");
    let number;
    try { number = invoiceId(id).toString(); } catch { return invalid("Invalid invoice."); }
    const row = await db.prepare("SELECT * FROM msg_payment_notifications WHERE kind = ? AND invoice_id = ?")
        .bind(kind, number).first();
    if (action === "payment-settle" && !row) return [{ok: true}];
    if (!row || (action !== "payment-settle" && row.payer !== wallet)) {
        return invalid("This notification is unavailable.", 404);
    }
    if (action === "payment-read") {
        await db.prepare("UPDATE msg_payment_notifications SET seen = 1 WHERE kind = ? AND invoice_id = ? AND payer = ?")
            .bind(kind, number, wallet).run();
        return [{ok: true}];
    }

    const contract = contractFor(kind);
    if (!contract) return invalid("This invoice contract is unavailable.", 409);
    const request = await readRequest(contract, BigInt(number), rpc, kind === "invoice");
    if (action === "payment-settle" && row.payer !== wallet && row.sender !== wallet && request.payer !== wallet) {
        return invalid("This notification is unavailable.", 404);
    }
    if (request.closed) {
        const status = request.payer ? "paid" : "cancelled";
        await db.prepare("UPDATE msg_payment_notifications SET status = ? WHERE kind = ? AND invoice_id = ?")
            .bind(status, kind, number).run();
        return [{ok: true, status}];
    }
    if (action === "payment-settle") return invalid("The invoice is still open.", 409);
    if (row.expires <= now || request.expiry <= now) return invalid("This invoice expired.", 409);
    await db.prepare(`UPDATE msg_payment_notifications SET status = 'declined', seen = 1
        WHERE kind = ? AND invoice_id = ? AND payer = ? AND status = 'pending'`).bind(kind, number, wallet).run();
    return [{ok: true}];
}
