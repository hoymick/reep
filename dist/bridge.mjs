import { ADDRESS, HASH, formatBNB, rpc, shortAddress, toWei } from "./chain.mjs";
import { addAgenticPreview, agenticIdentity, agenticPreviewPrompt, resolveAgenticWallet } from "./agentic.mjs";
import { confirmTransfer } from "./send.mjs";
import { watchNextTransaction } from "./watch.mjs";

const api = "https://1click.chaindefuser.com/v0/";
const origin = "nep141:bnb.omdep.near";
const networks = {
    base: {label:"Base", asset:"nep141:base.omft.near"},
    arb: {label:"Arbitrum One", asset:"nep141:arb.omft.near"},
    eth: {label:"Ethereum", asset:"nep141:eth.omft.near"}
};
const validAddress = value => ADDRESS.test(value ?? "") && !/^0x0+$/i.test(value);
const uint = value => typeof value === "string" && /^\d{1,78}$/.test(value);
const depositKey = "reep.bridge.deposit.v1";
const keepDeposit = 7 * 86400_000;

// The one-time deposit address is needed to track delivery, so keep it across reloads.
function saveDeposit(record) {
    try { localStorage.setItem(depositKey, JSON.stringify(record)); } catch { /* The page keeps it until it closes. */ }
}

function loadDeposit() {
    try {
        const record = JSON.parse(localStorage.getItem(depositKey) ?? "null");
        const tx = record?.transaction;
        if (!tx || !validAddress(tx.from) || !validAddress(tx.to) || !/^0x[0-9a-f]+$/i.test(tx.value ?? "") || tx.data !== "0x"
            || typeof record.summary !== "string" || !(record.savedAt > Date.now() - keepDeposit)) {
            localStorage.removeItem(depositKey);
            return null;
        }
        return record;
    } catch {
        return null;
    }
}

async function query(path, options, request = fetch) {
    const response = await request(api + path, {...options,signal:AbortSignal.timeout(12000)});
    const body = await response.json();
    if (!response.ok) throw Error(typeof body.message === "string" ? body.message.slice(0,220) : "NEAR Intents is unavailable.");
    return body;
}

export async function bridgeQuote(intent, dry = true, fetcher = fetch) {
    const {from, recipient, chain, amount} = intent;
    if (!Object.hasOwn(networks,chain) || !validAddress(from) || !validAddress(recipient)) throw Error("Enter valid source and destination wallet addresses.");
    const amountIn = toWei(amount).toString();
    const payload = {dry, swapType:"EXACT_INPUT", slippageTolerance:100, depositType:"ORIGIN_CHAIN",
        originAsset:origin, destinationAsset:networks[chain].asset, amount:amountIn,
        recipient, recipientType:"DESTINATION_CHAIN", refundTo:from, refundType:"ORIGIN_CHAIN",
        deadline:new Date(Date.now()+9*60000).toISOString()};
    const result = await query("quote",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)},fetcher);
    const {quote,quoteRequest} = result;
    for (const [key,value] of Object.entries(payload)) {
        const actual = quoteRequest?.[key];
        const matches = ["recipient","refundTo"].includes(key) && typeof actual === "string"
            ? actual.toLowerCase() === value.toLowerCase() : actual === value;
        if (!matches) throw Error("The provider quote does not match the reviewed request.");
    }
    if (quote?.amountIn !== amountIn || !uint(quote.amountOut) || !uint(quote.minAmountOut)
        || BigInt(quote.minAmountOut) === 0n || BigInt(quote.minAmountOut) > BigInt(quote.amountOut)) {
        throw Error("The provider did not return a complete exact-input quote.");
    }
    const deadline = Math.min(Date.parse(quote?.deadline ?? payload.deadline), Date.parse(quote?.timeWhenInactive ?? payload.deadline), Date.parse(payload.deadline));
    if (!dry && (!validAddress(quote.depositAddress) || quote.depositMemo || quote.depositAddress.toLowerCase() === from.toLowerCase()
        || !Number.isFinite(deadline) || deadline <= Date.now())) throw Error("The provider returned an invalid or expired deposit.");
    return {intent, quote, deadline};
}

export function mountBridge() {
    const host = document.getElementById("send");
    function add(parent, tag, text = "") {
        const el = document.createElement(tag);
        el.textContent = text;
        parent.append(el);
        return el;
    }
    const panel = add(host,"section");
    panel.id = "bridge-panel";
    const shortcut = add(host.querySelector(".section-heading"),"a","Cross-chain delivery");
    shortcut.href = "#bridge";
    shortcut.className = "secondary";
    panel.className = "panel resource chain-result";
    add(panel,"h2","Cross-chain delivery");
    add(panel,"p","Send BNB from BNB Smart Chain and receive native ETH on the selected network via NEAR Intents. Quotes include provider route fees. Source-chain gas is separate.");
    const form = add(panel,"form");
    form.className = "chain-fields";
    function field(parent,id,label,tag="input") {
        add(parent,"label",label).htmlFor = id;
        const node = add(parent,tag);
        node.id = id;
        node.required = true;
        return node;
    }
    const from = field(form,"bridge-from","Your Agent ID for BNB refunds");
    from.value = agenticIdentity();
    from.placeholder = "name.ai";
    addEventListener("reep-agentic-address", () => {
        from.value = agenticIdentity();
    });
    const recipient = field(form,"bridge-recipient","Destination wallet address");
    const chain = field(form,"bridge-chain","Destination network","select");
    for (const [value,network] of Object.entries(networks)) add(chain,"option",network.label).value = value;
    const amount = field(form,"bridge-amount","BNB amount");
    amount.inputMode = "decimal";
    for (const input of [from,recipient]) { input.maxLength=42; input.className="numeric"; }
    from.maxLength = 18;
    const button = add(form,"button","Preview bridge quote");
    button.className = "primary";
    const result = add(panel,"div");
    const review = add(result,"p");
    const commit = add(result,"button","Prepare deposit review");
    commit.className = "secondary";
    const preview = addAgenticPreview(commit);
    result.hidden = preview.details.hidden = true;
    const track = add(panel,"form");
    track.className = "chain-fields";
    const deposit = field(track,"bridge-deposit","NEAR Intents deposit address for tracking");
    deposit.maxLength = 42;
    const check = add(track,"button","Check delivery status");
    check.className="secondary";
    const verify = add(panel,"form");
    verify.className = "chain-fields";
    const hash = field(verify,"bridge-hash","BNB deposit transaction hash");
    hash.maxLength = 66;
    const verifyButton = add(verify,"button","Verify deposit receipt");
    verifyButton.className = "secondary";
    verify.hidden = true;
    const status = add(panel,"p");
    status.setAttribute("role","status");
    let draft, liveQuote, transaction, busy=false, watcher;
    // After approval in Binance AI Pro, REEP spots the deposit on-chain, so no hash needs pasting.
    function watchDeposit(watched) {
        watcher?.stop();
        preview.setWaiting("Waiting for your approval in Binance AI Pro. This updates by itself.");
        watcher = watchNextTransaction(watched.from, async found => {
            if (transaction !== watched) return true;
            let state;
            try { state = await confirmTransfer({transaction: watched}, found); } catch { return false; }
            if (state === "pending") return false;
            preview.setWaiting("");
            hash.value = found;
            status.textContent = state === "confirmed" ? "BNB deposit confirmed. Check delivery status to track the destination."
                : "The source-chain deposit reverted.";
            return true;
        });
    }
    let formRevision = 0;
    function inputsChanged() {
        formRevision++;
        if (transaction || !draft) return;
        draft = liveQuote = undefined;
        result.hidden = true;
        status.textContent = "Bridge details changed. Preview a fresh quote.";
    }
    form.addEventListener("input", inputsChanged);
    addEventListener("reep-agentic-address", inputsChanged);
    panel.addEventListener("reep-bridge-draft", inputsChanged);

    async function run(task) {
        if (busy) return;
        busy = true;
        for (const control of [button,commit,check,verifyButton]) control.disabled = true;
        try { await task(); }
        catch (error) { status.textContent = error.message || "Cross-chain delivery is unavailable."; }
        finally {
            busy = false;
            for (const control of [button,commit,check,verifyButton]) control.disabled = false;
        }
    }
    function describe(data) {
        const {intent,quote} = data;
        return intent.amount+" BNB from "+shortAddress(intent.from)+" · Expected "+formatBNB(quote.amountOut)
            +" ETH · Minimum "+formatBNB(quote.minAmountOut)+" ETH on "+networks[intent.chain].label
            +" · Recipient "+intent.recipient+" · BNB refund to "+shortAddress(intent.from)+" · Route fees are included in the quote. Refunds may incur fees.";
    }
    form.addEventListener("submit",event => {
        event.preventDefault();
        run(async () => {
            draft = undefined;
            liveQuote = undefined;
            transaction = undefined;
            result.hidden = preview.details.hidden = verify.hidden = true;
            preview.setCommand("");
            status.textContent = "Getting a read-only quote…";
            const revision = formRevision;
            const intent = {from:from.value.trim(),recipient:recipient.value.trim(),chain:chain.value,amount:amount.value.trim()};
            intent.from = (await resolveAgenticWallet(intent.from)).address;
            const candidate = await bridgeQuote(intent);
            if (revision !== formRevision) {
                status.textContent = "Bridge details changed. Preview a fresh quote.";
                return;
            }
            draft = candidate;
            review.textContent = describe(draft);
            result.hidden = commit.hidden = false;
            commit.textContent = "Prepare deposit review";
            status.textContent = "Review the route and destination before preparing a deposit.";
        });
    });
    commit.addEventListener("click",() => run(async () => {
        if (!draft || transaction) return;
        const revision = formRevision;
        const available = liveQuote ?? await bridgeQuote(draft.intent,false);
        if (revision !== formRevision) return;
        if (BigInt(available.quote.minAmountOut) < BigInt(draft.quote.minAmountOut)) {
            liveQuote = available;
            draft = available;
            commit.textContent = "Use updated quote";
            review.textContent = describe(available);
            status.textContent = "The minimum output fell. Review the updated quote before using it.";
            return;
        }
        const {intent,quote,deadline} = available;
        if (deadline <= Date.now()) throw Error("The deposit expired. Request a fresh quote.");
        const unsigned = {from:intent.from,to:quote.depositAddress,value:"0x"+BigInt(quote.amountIn).toString(16),data:"0x"};
        await rpc("eth_estimateGas",[unsigned]);
        if (revision !== formRevision) return;
        if (deadline <= Date.now()) throw Error("The deposit expired. Request a fresh quote.");
        transaction = unsigned;
        review.textContent = describe(available)+" · Deposit address "+unsigned.to+" · Deposit deadline "+new Date(deadline).toLocaleString()+".";
        saveDeposit({transaction:unsigned, summary:review.textContent, deadline, savedAt:Date.now()});
        deposit.value = unsigned.to;
        commit.hidden = true;
        preview.setCommand(agenticPreviewPrompt(unsigned));
        preview.details.hidden = false;
        preview.details.open = true;
        verify.hidden = false;
        watchDeposit(unsigned);
        status.textContent = "Approve the deposit in Binance AI Pro, once and before the deadline. REEP watches BNB Smart Chain and confirms it here by itself.";
    }));
    const saved = loadDeposit();
    if (saved) {
        transaction = saved.transaction;
        review.textContent = saved.summary;
        result.hidden = false;
        commit.hidden = true;
        deposit.value = transaction.to;
        verify.hidden = false;
        if (saved.deadline > Date.now()) {
            preview.setCommand(agenticPreviewPrompt(transaction));
            preview.details.hidden = false;
        }
        status.textContent = "Your last bridge deposit was restored. Check its delivery status or verify the deposit receipt.";
    }
    track.addEventListener("submit",event => {
        event.preventDefault();
        run(async () => {
            const target = deposit.value.trim();
            if (!validAddress(target)) throw Error("Enter the deposit address from the NEAR Intents quote.");
            status.textContent = "Checking delivery…";
            const data = await query("status?depositAddress="+encodeURIComponent(target));
            const labels = {SUCCESS:"NEAR Intents reports delivery complete.", REFUNDED:"NEAR Intents reports a refund.",
                FAILED:"NEAR Intents reports delivery failed.", INCOMPLETE_DEPOSIT:"NEAR Intents reports an incomplete deposit.",
                PENDING_DEPOSIT:"NEAR Intents is waiting for a deposit.", KNOWN_DEPOSIT_TX:"NEAR Intents found the deposit transaction.",
                PROCESSING:"NEAR Intents is processing the delivery."};
            status.textContent = Object.hasOwn(labels,data.status) ? labels[data.status] : "NEAR Intents has not reported a recognized status.";
        });
    });
    verify.addEventListener("submit",event => {
        event.preventDefault();
        run(async () => {
            if (!transaction || !HASH.test(hash.value.trim())) throw Error("Enter the BNB transaction hash from your wallet.");
            const state = await confirmTransfer({transaction},hash.value.trim());
            status.textContent = state === "confirmed" ? "BNB deposit confirmed. Check delivery status to track the destination."
                : state === "reverted" ? "The source-chain deposit reverted." : "The source-chain receipt is pending.";
        });
    });
}
