import { resolveAgentId } from "./flow.mjs";
import { addAgenticPreview, agenticBatchPrompt, agenticIdentity } from "./agentic.mjs";
import { selectedProvider } from "./wallet.mjs";
import { MAINNET, confirmAction, formatBNB, prepareAction, readRequest, rpc, toWei } from "./chain.mjs";
import { invoiceNumber } from "./invoice.mjs";
import { messagesRequest } from "./messages.mjs";
import { REEP_CONTRACT, REEP_INVOICE_CONTRACT } from "./deployment.mjs";
import { watchNextTransaction } from "./watch.mjs";

const WEEK = 7 * 86400;
const SAVED = "reep.splits.v1";

function loadSplits() {
    try { return JSON.parse(localStorage.getItem(SAVED) || "[]").filter(split => Array.isArray(split.rows)); } catch { return []; }
}
function saveSplits(splits) {
    try { localStorage.setItem(SAVED, JSON.stringify(splits.slice(0, 20))); } catch { /* Storage unavailable. */ }
}

/** The message a friend gets: their share and the link that opens the request in REEP. */
export function shareText(name, share, id, origin, restricted) {
    return "Hi " + name + ", your share of the bill is " + share + " BNB. Pay it in REEP: " + origin + "/#" + (restricted ? "invoice-" : "request-") + id;
}

/** Equal shares in wei. The organiser keeps the leftover wei, and a share of their own when they ate too. */
export function splitShares(total, people, includeMe) {
    if (typeof total !== "bigint" || total <= 0n) throw Error("Enter the bill total.");
    if (!Number.isSafeInteger(people) || people < 1 || people > 10) throw Error("Split between 1 and 10 friends.");
    const share = total / BigInt(people + (includeMe ? 1 : 0));
    if (share <= 0n) throw Error("The bill is too small to split.");
    return share;
}

/** Turns "lihua.ai, weiming.ai\nxiaoyu.ai" into unique, lower-case names. */
export function readNames(text) {
    const names = [...new Set(text.toLowerCase().split(/[\s,;]+/).filter(Boolean))];
    const bad = names.find(name => !/^[a-z0-9]{3,15}\.ai$/.test(name));
    if (bad) throw Error(bad + " is not an Agent ID. Use names like lihua.ai.");
    return names;
}

/**
 * Split a bill: one on-chain request per friend for an equal share, all approved from one Binance AI Pro hand-off.
 * REEP watches the chain, matches each confirmed request to a friend, alerts them, and shows who has paid.
 */
export function mountSplit(root) {
    if (!root || !REEP_CONTRACT) return;
    const get = id => root.querySelector("#split-" + id);
    const status = get("status");
    const form = get("form");
    const prepareButton = form.querySelector("button[type=submit]");
    prepareButton.disabled = !REEP_INVOICE_CONTRACT;
    if (!REEP_INVOICE_CONTRACT) status.textContent = "New splits will open when the designated-payer contract is activated.";
    const preview = addAgenticPreview(get("anchor"), "Approve with Binance AI Pro (recommended)");
    preview.details.hidden = true;
    let plan;
    let watcher;
    let submitting = false;

    function setStatus(text) { status.textContent = text; }

    function shareButton(row, share) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        button.textContent = "Share";
        button.addEventListener("click", async () => {
            const text = shareText(row.name, share, row.id, location.origin, row.restricted);
            try {
                if (navigator.share) { await navigator.share({text}); return; }
            } catch (error) { if (error?.name === "AbortError") return; }
            try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; } catch { /* Opens WhatsApp below anyway. */ }
            window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener,noreferrer");
        });
        return button;
    }

    function rowsInto(table, rows, share) {
        table.replaceChildren();
        for (const row of rows) {
            const tr = document.createElement("tr");
            const name = document.createElement("td");
            name.textContent = row.name;
            const amount = document.createElement("td");
            amount.textContent = share + " BNB";
            const state = document.createElement("td");
            if (row.id) {
                const link = document.createElement("a");
                link.href = (row.restricted ? "#invoice-" : "#request-") + row.id;
                link.textContent = "#" + invoiceNumber(BigInt(row.id));
                state.append(row.state + " · ", link);
            } else state.textContent = row.state;
            const action = document.createElement("td");
            if (row.id && row.restricted && !["Paid ✓", "Cancelled", "Expired"].includes(row.state)) action.append(shareButton(row, share));
            tr.append(name, amount, state, action);
            table.append(tr);
        }
    }

    function persist() {
        if (!plan) return;
        const splits = loadSplits().filter(split => split.created !== plan.created);
        splits.unshift({created: plan.created, share: formatBNB(plan.share), by: plan.signer.name,
            rows: plan.rows.map(({name, id, state, restricted}) => ({name, id, state, restricted}))});
        saveSplits(splits);
    }

    function renderHistory() {
        const list = get("history");
        list.replaceChildren();
        const splits = loadSplits().filter(split => split.created !== plan?.created && split.rows.some(row => row.id));
        get("history-section").hidden = splits.length === 0;
        for (const split of splits) {
            const card = document.createElement("div");
            card.className = "split-card";
            const title = document.createElement("p");
            const paid = split.rows.filter(row => row.state === "Paid ✓").length;
            title.innerHTML = "<strong></strong> · ";
            title.firstChild.textContent = new Date(split.created).toLocaleDateString(undefined, {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
            title.append(split.share + " BNB each · " + paid + " of " + split.rows.length + " paid");
            const table = document.createElement("table");
            table.className = "split-table";
            const body = document.createElement("tbody");
            table.append(body);
            rowsInto(body, split.rows.filter(row => row.id), split.share);
            const check = document.createElement("button");
            check.type = "button";
            check.className = "secondary";
            check.textContent = "Check who paid";
            check.addEventListener("click", async () => {
                check.disabled = true;
                await refreshRows(split.rows);
                const splits = loadSplits().map(saved => saved.created === split.created ? split : saved);
                saveSplits(splits);
                renderHistory();
            });
            card.append(title, table, check);
            list.append(card);
        }
    }

    async function refreshRows(rows) {
        for (const row of rows) {
            if (!row.id) continue;
            try {
                const contract = row.restricted ? REEP_INVOICE_CONTRACT : REEP_CONTRACT;
                const request = await readRequest(contract, BigInt(row.id), rpc, row.restricted);
                if (request.payer) row.state = "Paid ✓";
                else if (request.closed) row.state = "Cancelled";
                else if (request.expiry <= Date.now() / 1000) row.state = "Expired";
                else if (!row.state.startsWith("Requested")) row.state = "Not paid yet";
            } catch { /* Keep the last known state. */ }
        }
    }

    function render() {
        rowsInto(get("people"), plan?.rows ?? [], plan ? formatBNB(plan.share) : "");
        persist();
        renderHistory();
        get("result").hidden = !plan;
        const made = plan?.rows.filter(row => row.id).length ?? 0;
        get("refresh").hidden = made === 0;
        get("wallet").hidden = !plan || made === plan.rows.length;
        get("wallet").disabled = submitting || !plan?.rows.some(row => !row.id && !row.hash);
        prepareButton.disabled = submitting || !REEP_INVOICE_CONTRACT;
    }

    async function notify(row, hash) {
        try {
            const result = await messagesRequest("payment-notify", {hash, payer: row.name});
            row.state = result.invited ? "Requested, friend request sent" : "Requested, alert sent";
        } catch {
            row.state = "Requested. Alert failed: share the link";
        }
    }

    async function found(activePlan, hash) {
        if (plan !== activePlan) return true;
        const sent = await rpc("eth_getTransactionByHash", [hash]);
        const row = activePlan.rows.find(row => !row.id
            && row.review.transaction.data.toLowerCase() === sent?.input?.toLowerCase());
        if (!row) return false;
        let result;
        try {
            result = await confirmAction(row.review, hash, (method, params) =>
                method === "eth_getTransactionByHash" ? sent : rpc(method, params));
        } catch { return false; }
        if (plan !== activePlan) return true;
        if (result.state === "reverted") {
            if (row.hash === hash) delete row.hash;
            row.state = "Transaction reverted. Review and retry.";
            render();
            return false;
        }
        if (result.state !== "confirmed") return false;
        row.id = result.id.toString();
        row.state = "Requested";
        render();
        await notify(row, hash);
        if (plan !== activePlan) return true;
        render();
        const left = activePlan.rows.filter(row => !row.id).length;
        setStatus(left ? "Confirmed " + (activePlan.rows.length - left) + " of " + activePlan.rows.length + ". Review the remaining requests." : "All requests are on-chain. Tap Check who paid any time.");
        if (!left) preview.setWaiting("");
        return left === 0;
    }

    function watch() {
        watcher?.stop();
        const activePlan = plan;
        preview.setWaiting("Waiting for your approvals. This updates by itself.");
        watcher = watchNextTransaction(activePlan.signer.address, hash => found(activePlan, hash), {onGiveUp: () => {
            preview.setWaiting("");
            setStatus("REEP stopped watching. Check your wallet activity before preparing any requests again.");
        }});
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        if (prepareButton.disabled) return;
        void (async () => {
            prepareButton.disabled = true;
            setStatus("Checking names…");
            try {
                const total = toWei(get("total").value.trim());
                const names = readNames(get("names").value);
                const share = splitShares(total, names.length, get("me").checked);
                const identity = agenticIdentity() || document.getElementById("chain-sender")?.value.trim() || "";
                if (!identity) throw Error("Enter your Agent ID at the top of Create a request, or with Use Agent ID.");
                const signer = await resolveAgentId(identity, rpc);
                const people = [];
                for (const name of names) {
                    const person = await resolveAgentId(name, rpc);
                    if (person.address === signer.address) throw Error("Leave your own name out. Tick “I’m paying a share too” instead.");
                    people.push(person);
                }
                if (new Set(people.map(person => person.address)).size !== people.length) {
                    throw Error("Each friend must have a different Agent ID wallet.");
                }
                const expiry = Math.floor(Date.now() / 1000) + WEEK;
                const rows = await Promise.all(people.map(async person => ({
                    name: person.name,
                    restricted: true,
                    state: "Waiting for your approval",
                    review: await prepareAction({contract: REEP_INVOICE_CONTRACT, from: signer.address, kind: "create",
                        restricted: true, intendedPayer: person, amount: share, expiry})
                })));
                plan = {created: Date.now(), share, signer, rows};
                preview.details.hidden = false;
                preview.details.open = true;
                preview.setCommand(agenticBatchPrompt(rows.map(row => row.review.transaction)));
                render();
                setStatus("Each friend pays " + formatBNB(share) + " BNB. Confirm each designated-payer invoice in your wallet. Requests last 7 days.");
                watch();
            } catch (error) {
                setStatus(error.message);
            } finally {
                prepareButton.disabled = submitting || !REEP_INVOICE_CONTRACT;
            }
        })();
    });

    get("wallet").addEventListener("click", () => void (async () => {
        if (!plan || submitting) return;
        submitting = true;
        render();
        try {
            const provider = selectedProvider();
            const [account] = await provider?.request({method: "eth_requestAccounts"}) ?? [];
            if (account?.toLowerCase() !== plan.signer.address) throw Error("Your browser wallet is not the wallet for " + plan.signer.name + ". Use Binance AI Pro instead.");
            const chain = await provider.request({method: "eth_chainId"});
            if (BigInt(chain) !== BigInt(MAINNET)) throw Error("Select BNB Smart Chain mainnet in your wallet.");
            for (const row of plan.rows) {
                if (row.id || row.hash) continue;
                setStatus("Confirm request for " + row.name + " in your wallet…");
                const {transaction, gas} = row.review;
                row.hash = await provider.request({method: "eth_sendTransaction", params: [{...transaction, gas}]});
            }
            setStatus("Sent. REEP confirms each one here by itself.");
        } catch (error) {
            setStatus(error.message || "The wallet did not send the requests.");
        } finally {
            submitting = false;
            render();
        }
    })());

    renderHistory();

    get("refresh").addEventListener("click", () => void (async () => {
        if (!plan) return;
        await refreshRows(plan.rows);
        render();
        const paid = plan.rows.filter(row => row.state === "Paid ✓").length;
        setStatus(paid + " of " + plan.rows.length + " paid.");
    })());
}
