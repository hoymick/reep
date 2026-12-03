import { ADDRESS, rpc } from "./chain.mjs";
import { AGENT_ID, balanceCall, resolveAgentId } from "./flow.mjs";

const storageKey = "reep.agentic-address.v1";
const nameKey = "reep.agentic-name.v1";
let savedAddress, savedName;
try {
    savedAddress = localStorage.getItem(storageKey);
    const identity = JSON.parse(localStorage.getItem(nameKey));
    if (identity?.address === savedAddress && /^[a-z0-9]{3,15}\.ai$/.test(identity?.name ?? "")) savedName = identity.name;
} catch {}

export function agenticAddress() {
    return ADDRESS.test(savedAddress ?? "") ? savedAddress : "";
}

export function agenticIdentity() {
    return agenticAddress() && savedName ? savedName : "";
}

export async function resolveAgenticWallet(value, read = rpc) {
    const identity = await resolveAgentId(value, read);
    await checkAgenticAddress(identity.address, read);
    return identity;
}

export async function checkAgenticAddress(address, read = rpc) {
    const balance = await read("eth_call", [{to: AGENT_ID, data: balanceCall(address)}, "latest"]);
    if (!/^0x[0-9a-f]{64}$/i.test(balance ?? "")) throw Error("Agent ID status is unavailable.");
    if (BigInt(balance) === 0n) throw Error("This address does not hold an Agent ID on BNB Smart Chain.");
    return address.toLowerCase();
}

export async function readAgenticName(address, read = rpc) {
    const owner = balanceCall(address).slice(10);
    const result = await read("eth_call", [{to:AGENT_ID, data:"0xc50a1514"+owner}, "latest"]);
    if (typeof result !== "string" || !/^0x(?:[0-9a-f]{64}){2,4}$/i.test(result)
        || BigInt("0x"+result.slice(2,66)) !== 32n) throw Error("Invalid Agent ID response.");
    const size = BigInt("0x"+result.slice(66,130));
    if (size === 0n && result.length === 130) return null;
    if (size < 1n || size > 63n || result.length !== 130 + Math.ceil(Number(size)/32)*64) {
        throw Error("Invalid Agent ID response length.");
    }
    const end = 130 + Number(size)*2;
    const name = result.slice(130,end).match(/../g).map(byte => String.fromCharCode(parseInt(byte,16))).join("");
    if (!/^[a-z0-9]+$/.test(name) || /[^0]/.test(result.slice(end))) throw Error("Invalid Agent ID handle.");
    return name + ".ai";
}

function storeIdentity({address, name}) {
    savedAddress = address;
    savedName = name;
    let persisted = true;
    try {
        if (address) localStorage.setItem(storageKey, address);
        else localStorage.removeItem(storageKey);
        if (name) localStorage.setItem(nameKey, JSON.stringify({address, name}));
        else localStorage.removeItem(nameKey);
    } catch { persisted = false; }
    dispatchEvent(new Event("reep-agentic-address"));
    return persisted;
}

export async function saveAgenticAddress(value) {
    return storeIdentity(value ? await resolveAgenticWallet(value) : {});
}

async function restoreAgenticIdentity() {
    if (savedName || !agenticAddress()) return;
    const original = savedAddress;
    try {
        const name = await readAgenticName(original);
        if (name && savedAddress === original && !savedName) storeIdentity({address:original, name});
    } catch { /* Keep the saved wallet available if the registry is temporarily unavailable. */ }
}

export function mountAgenticAddress() {
    const panel = document.createElement("form");
    panel.className = "panel resource chain-fields";
    const title = document.createElement("h2");
    title.textContent = "Your Agent ID";
    const label = document.createElement("label");
    label.htmlFor = "agentic-address";
    label.textContent = "Your Agent ID";
    const input = document.createElement("input");
    input.id = label.htmlFor;
    input.className = "numeric";
    input.placeholder = "name.ai";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.autocapitalize = "none";
    input.maxLength = 18;
    input.value = agenticIdentity();
    const save = document.createElement("button");
    save.className = "primary";
    save.textContent = "Use Agent ID";
    const status = document.createElement("p");
    status.setAttribute("role","status");
    status.textContent = "Enter your .ai name to use it in REEP. You still approve each transaction with your wallet.";
    panel.append(title,label,input,save,status);
    document.getElementById("wallet").querySelector(".section-heading").after(panel);
    addEventListener("reep-agentic-address", () => {
        if (input !== document.activeElement || !input.value.trim()) input.value = agenticIdentity();
    });
    void restoreAgenticIdentity();
    panel.addEventListener("submit", async event => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        try {
            const persisted = await saveAgenticAddress(input.value.trim());
            input.value = agenticIdentity();
            status.textContent = savedAddress
                ? (savedName ? savedName + " is ready for REEP actions" : "Agent ID verified. Wallet ready for REEP actions") + (persisted ? " on this device." : " until this page closes.")
                : "Agentic Wallet address cleared.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            save.disabled = false;
        }
    });
}

/**
 * Pays a REEP request without the payer typing their name: Binance AI Pro fills in its own Agentic Wallet
 * address. Only the sender changes; the contract, amount and request stay exactly as REEP prepared them.
 */
export function agenticPayPrompt({to, value, data}) {
    if (!ADDRESS.test(to ?? "") || !/^0x[0-9a-f]+$/i.test(value ?? "") || !/^0xc290d691[0-9a-f]{64}$/i.test(data ?? "")) {
        throw Error("The payment could not be prepared.");
    }
    return "Pay this REEP request from my Binance Agentic Wallet on BNB Smart Chain. In the command below, replace MY_AGENTIC_WALLET with my own Agentic Wallet address on BNB Smart Chain and change nothing else. Preview it and show the wallet, contract, amount, fee and any risk flags, then ask me to confirm and execute that same preview.\n\n"
        + "baw contract-call preview --binanceChainId 56 --from MY_AGENTIC_WALLET --to " + to + " --value " + BigInt(value).toString() + " --inputData " + data + " --json";
}

/** One hand-off for the same contract call made several times, such as one request per person in a bill split. */
export function agenticBatchPrompt(transaction, count) {
    if (!Number.isSafeInteger(count) || count < 1 || count > 10 || transaction.data === "0x") throw Error("The prepared requests could not be exported.");
    const command = agenticPreviewPrompt(transaction).split("\n\n").pop();
    return "Run this exact contract call " + count + " times from my Binance Agentic Wallet on BNB Smart Chain, one after another. Each run creates one payment request in a bill split. For each run, preview it with the command below and show the wallet, contract, fee and any risk flags, then ask me to confirm and execute that same preview without changing anything.\n\n" + command;
}

export function agenticPreviewPrompt({from, to, value, data}) {
    if (!ADDRESS.test(from ?? "") || !ADDRESS.test(to ?? "") ||
        !/^0x[0-9a-f]+$/i.test(value ?? "") || !/^0x(?:[0-9a-f]{2})*$/i.test(data ?? "")) {
        throw Error("The prepared transaction could not be exported.");
    }
    if (data !== "0x") {
        // A contract call (create, pay or cancel a request). Binance runs these as an external contract call.
        return "Run this exact contract call from my Binance Agentic Wallet on BNB Smart Chain. Preview it with the command below and show the wallet, contract, amount, fee and any risk flags. Then ask me to confirm, and execute that same preview without changing anything.\n\n"
            + "baw contract-call preview --binanceChainId 56 --from " + from + " --to " + to + " --value " + BigInt(value).toString() + " --inputData " + data + " --json";
    }
    const transaction = {chainId: 56, from, to, value, data};
    return "Send this exact transaction from my Binance Agentic Wallet on BNB Smart Chain. Check it, show the wallet, destination, amount, fee and any risk flags, then show the confirmation card. Do not change any field, and broadcast only after I tap Confirm.\n\n"
        + JSON.stringify(transaction);
}

export function addAgenticPreview(anchor, label = "Approve with Binance AI Pro") {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = label;
    const help = document.createElement("p");
    help.textContent = "1. Tap the yellow button. REEP copies the request and opens Binance AI Pro. 2. Click the chat box, paste (Cmd+V or Ctrl+V) and press Enter. 3. Tap Confirm on the card. REEP spots the transaction by itself.";
    const command = document.createElement("textarea");
    command.readOnly = true;
    command.rows = 9;
    command.className = "numeric";
    command.style.width = "100%";
    command.setAttribute("aria-label", "Unsigned Binance AI Pro request");
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "primary";
    copy.textContent = "Copy & open Binance AI Pro";
    const open = document.createElement("a");
    open.className = "quiet";
    open.textContent = "Open Binance AI Pro";
    open.href = "https://ai.binance.com";
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    const feedback = document.createElement("small");
    feedback.setAttribute("role", "status");
    copy.addEventListener("click", async () => {
        const value = command.value;
        try {
            await navigator.clipboard.writeText(value);
            // Opened right after copying, while the click still counts as the person's own action.
            window.open("https://ai.binance.com", "_blank", "noopener,noreferrer");
            if (command.value === value) feedback.textContent = "Copied. In Binance AI Pro, click the chat box, paste and press Enter.";
        } catch {
            if (command.value !== value) return;
            command.focus();
            command.select();
            feedback.textContent = "Preview request selected. Copy it manually.";
        }
    });
    // Binance Agentic Wallet only sends to addresses saved in the user's address book (error 351703).
    const book = document.createElement("p");
    book.className = "approve-note";
    book.hidden = true;
    const bookText = document.createElement("span");
    const bookCopy = document.createElement("button");
    bookCopy.type = "button";
    bookCopy.className = "secondary";
    bookCopy.textContent = "Copy address";
    let bookAddress = "";
    bookCopy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(bookAddress); bookCopy.textContent = "Copied"; }
        catch { bookCopy.textContent = "Copy failed"; }
    });
    book.append(bookText, " ", bookCopy);
    function setBook(value) {
        let to = "";
        try { to = JSON.parse(value.slice(value.lastIndexOf("\n\n") + 2)).to ?? ""; } catch { /* Not a plain transfer. */ }
        bookAddress = ADDRESS.test(to) ? to : "";
        if (value.includes("baw contract-call preview")) {
            book.hidden = false;
            bookCopy.hidden = true;
            bookText.textContent = "First time? Payment requests are contract calls, which Binance only allows with Developer Mode on. In the Binance App, open your Agentic Wallet, tap Settings (top right), turn on Developer Mode and confirm. It stays on for 7 days.";
            return;
        }
        bookCopy.hidden = false;
        book.hidden = !bookAddress;
        bookCopy.textContent = "Copy address";
        bookText.textContent = "First time? Binance only sends to addresses in your address book. If it says the address isn't saved, add " +
            bookAddress.slice(0, 6) + "…" + bookAddress.slice(-4) + " in the Binance App: Wallet → Settings → Address Book (BNB Smart Chain), then tell Binance AI Pro \"retry\".";
    }
    // Shows that REEP is watching the chain for the approved transaction.
    const waiting = document.createElement("p");
    waiting.className = "agentic-waiting";
    waiting.setAttribute("role", "status");
    waiting.hidden = true;
    function setWaiting(text) {
        waiting.textContent = text || "";
        waiting.hidden = !text;
    }
    function setCommand(value) {
        command.value = value;
        command.scrollTop = 0;
        setBook(value);
        copy.disabled = !value;
        feedback.textContent = "";
        setWaiting("");
    }
    open.textContent = "Open Binance AI Pro without copying";
    const errors = document.createElement("details");
    errors.className = "agentic-errors";
    const errorsTitle = document.createElement("summary");
    errorsTitle.textContent = "Binance AI Pro showed an error?";
    const list = document.createElement("dl");
    for (const [code, fix] of [
        ["351703 · address not in your address book", "Add the address in the Binance App: Wallet → Settings → Address Book (BNB Smart Chain), then type \"retry\" in Binance AI Pro."],
        ["Developer Mode off, or 351802 · expired", "In the Binance App, open your Agentic Wallet → Settings → turn on Developer Mode, then paste again."],
        ["351804 · balance over the Developer Mode cap", "Move some funds out of the Agentic Wallet so its balance is under Binance’s limit, then turn Developer Mode on."],
        ["351803 · blocked as too risky", "Binance refused this one for safety. Nothing was sent. Don’t retry it the same way."],
        ["351805 · simulation failed", "The payment would fail. Check you have enough BNB for the amount and the fee, and that the request is still open."],
        ["Preview expired", "Type \"preview again\" in Binance AI Pro, then tap Confirm."]
    ]) {
        const dt = document.createElement("dt");
        dt.textContent = code;
        const dd = document.createElement("dd");
        dd.textContent = fix;
        list.append(dt, dd);
    }
    errors.append(errorsTitle, list);
    details.append(summary, help, book, command, copy, open, feedback, waiting, errors);
    anchor.after(details);
    setCommand("");
    return {details, setCommand, setWaiting};
}
