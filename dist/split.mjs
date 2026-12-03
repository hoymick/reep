import { resolveAgentId } from "./flow.mjs";
import { addAgenticPreview, agenticBatchPrompt, agenticIdentity } from "./agentic.mjs";
import { selectedProvider } from "./wallet.mjs";
import { confirmAction, formatBNB, prepareAction, readRequest, rpc, toWei } from "./chain.mjs";
import { invoiceNumber } from "./invoice.mjs";
import { messagesRequest } from "./messages.mjs";
import { REEP_CONTRACT } from "./deployment.mjs";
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
export function shareText(name, share, id, origin) {
    return "Hi " + name + ", your share of the bill is " + share + " BNB. Pay it in REEP: " + origin + "/#request-" + id;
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
    const preview = addAgenticPreview(get("anchor"), "Approve with Binance AI Pro (recommended)");
    preview.details.hidden = true;
    let plan;
    let watcher;

    function setStatus(text) { status.textContent = text; }

    function shareButton(row, share) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        button.textContent = "Share";
        button.addEventListener("click", async () => {
            const text = shareText(row.name, share, row.id, location.origin);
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
                link.href = "#request-" + row.id;
                link.textContent = "#" + invoiceNumber(BigInt(row.id));
                state.append(row.state + " · ", link);
            } else state.textContent = row.state;
            const action = document.createElement("td");
            if (row.id && row.state !== "Paid ✓") action.append(shareButton(row, share));
            tr.append(name, amount, state, action);
            table.append(tr);
        }
    }

    function persist() {
        if (!plan) return;
        const splits = loadSplits().filter(split => split.created !== plan.created);
        splits.unshift({created: plan.created, share: formatBNB(plan.share), by: plan.signer.name,
            rows: plan.rows.map(({name, id, state}) => ({name, id, state}))});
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
                const request = await readRequest(REEP_CONTRACT, BigInt(row.id));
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
    }

    async function notify(row, hash) {
        try {
            const result = await messagesRequest("payment-notify", {hash, payer: row.name});
            row.state = result.invited ? "Requested, friend request sent" : "Requested, alert sent";
        } catch {
            row.state = "Requested. Alert failed: share the link";
        }
    }

    async function found(hash) {
        if (!plan) return true;
        let result;
        try { result = await confirmAction(plan.review, hash); } catch { return false; }
        if (result.state !== "confirmed") return false;
        const row = plan.rows.find(row => !row.id);
        if (!row) return true;
        row.id = result.id.toString();
        row.state = "Requested";
        render();
        await notify(row, hash);
        render();
        const left = plan.rows.filter(row => !row.id).length;
        setStatus(left ? "Confirmed " + (plan.rows.length - left) + " of " + plan.rows.length + ". Keep confirming in Binance AI Pro." : "All " + plan.rows.length + " requests are on-chain. Tap Check who paid any time.");
        if (!left) preview.setWaiting("");
        return left === 0;
    }

    function watch() {
        watcher?.stop();
        preview.setWaiting("Waiting for your approvals in Binance AI Pro. This updates by itself.");
        watcher = watchNextTransaction(plan.review.transaction.from, found, {onGiveUp: () => {
            preview.setWaiting("");
            setStatus("REEP stopped watching. Prepare the split again for anyone still waiting.");
        }});
    }

    get("form").addEventListener("submit", event => {
        event.preventDefault();
        void (async () => {
            const button = get("form").querySelector("button[type=submit]");
            button.disabled = true;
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
                const review = await prepareAction({contract: REEP_CONTRACT, from: signer.address, kind: "create",
                    amount: share, expiry: Math.floor(Date.now() / 1000) + WEEK});
                plan = {created: Date.now(), review, share, signer, rows: people.map(person => ({name: person.name, state: "Waiting for your approval"}))};
                preview.details.hidden = false;
                preview.details.open = true;
                preview.setCommand(agenticBatchPrompt(review.transaction, people.length));
                render();
                setStatus("Each friend pays " + formatBNB(share) + " BNB. Copy & open Binance AI Pro, paste, and confirm " + people.length + (people.length === 1 ? " request" : " requests") + ". Requests last 7 days.");
                watch();
            } catch (error) {
                setStatus(error.message);
            } finally {
                button.disabled = false;
            }
        })();
    });

    get("wallet").addEventListener("click", () => void (async () => {
        if (!plan) return;
        try {
            const provider = selectedProvider();
            const [account] = await provider?.request({method: "eth_requestAccounts"}) ?? [];
            if (account?.toLowerCase() !== plan.review.transaction.from) throw Error("Your browser wallet is not the wallet for " + plan.signer.name + ". Use Binance AI Pro instead.");
            for (const row of plan.rows.filter(row => !row.id)) {
                setStatus("Confirm request for " + row.name + " in your wallet…");
                await provider.request({method: "eth_sendTransaction", params: [{...plan.review.transaction, value: "0x0", gas: plan.review.gas}]});
            }
            setStatus("Sent. REEP confirms each one here by itself.");
        } catch (error) {
            setStatus(error.message || "The wallet did not send the requests.");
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
