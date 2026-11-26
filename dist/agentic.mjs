import { ADDRESS, rpc } from "./chain.mjs";
import { AGENT_ID, balanceCall, resolvePaymentAddress } from "./flow.mjs?v=agent-id-actions-1";
import { isWindows } from "./wallet-helper.mjs?v=agent-id-actions-1";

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

export function selectedAgentId() {
    return agenticAddress() && savedName ? savedName : "";
}

export function agenticIdentity() {
    return selectedAgentId() || agenticAddress();
}

export async function resolveAgenticWallet(value, read = rpc) {
    const identity = await resolvePaymentAddress(value, read);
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

const nameReads = new Map();

export function showAgenticName(input) {
    const status = document.createElement("p");
    status.id = input.id + "-name";
    status.setAttribute("role","status");
    status.hidden = true;
    const description = input.getAttribute("aria-describedby");
    input.setAttribute("aria-describedby", description ? description + " " + status.id : status.id);
    input.after(status);
    let timer, revision = 0;
    function update() {
        const current = ++revision;
        clearTimeout(timer);
        const address = input.value.trim().toLowerCase();
        status.hidden = !ADDRESS.test(address);
        status.textContent = "";
        if (status.hidden) return;
        status.textContent = "Checking registered Agent ID…";
        timer = setTimeout(async () => {
            try {
                if (!nameReads.has(address)) {
                    if (nameReads.size >= 64) nameReads.delete(nameReads.keys().next().value);
                    nameReads.set(address, readAgenticName(address).then(name => {
                        if (!name) nameReads.delete(address);
                        return name;
                    }, error => {
                        nameReads.delete(address);
                        throw error;
                    }));
                }
                const name = await nameReads.get(address);
                if (current !== revision || input.value.trim().toLowerCase() !== address) return;
                status.textContent = name ? "Registered Agent ID: " + name : "No Agent ID is registered to this address.";
            } catch {
                if (current === revision && input.value.trim().toLowerCase() === address) {
                    status.textContent = "Registered Agent ID is temporarily unavailable. Edit the address to retry.";
                }
            }
        }, 200);
    }
    input.addEventListener("input", update);
    update();
    return update;
}

export async function saveAgenticAddress(value) {
    const identity = value ? await resolveAgenticWallet(value) : {};
    savedName = identity.name || (identity.address === savedAddress ? savedName : "");
    savedAddress = identity.address || "";
    let persisted = true;
    try {
        if (savedAddress) localStorage.setItem(storageKey, savedAddress);
        else localStorage.removeItem(storageKey);
        if (savedName) localStorage.setItem(nameKey, JSON.stringify({address:savedAddress, name:savedName}));
        else localStorage.removeItem(nameKey);
    } catch { persisted = false; }
    dispatchEvent(new Event("reep-agentic-address"));
    return persisted;
}

export function mountAgenticAddress() {
    const panel = document.createElement("form");
    panel.className = "panel resource chain-fields";
    const title = document.createElement("h2");
    title.textContent = "Your Agent ID";
    const label = document.createElement("label");
    label.htmlFor = "agentic-address";
    label.textContent = "Agent ID or Agentic Wallet address";
    const input = document.createElement("input");
    input.id = label.htmlFor;
    input.className = "numeric";
    input.placeholder = "name.ai or 0x…";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.autocapitalize = "none";
    input.maxLength = 42;
    input.value = agenticIdentity();
    const save = document.createElement("button");
    save.className = "primary";
    save.textContent = "Use Agent ID";
    const status = document.createElement("p");
    status.setAttribute("role","status");
    status.textContent = "Enter your .ai name to use it in REEP. You still approve each transaction with your wallet.";
    panel.append(title,label,input,save,status);
    const refreshName = showAgenticName(input);
    document.getElementById("wallet").querySelector(".section-heading").after(panel);
    addEventListener("reep-agentic-address", () => {
        input.value = agenticIdentity();
        refreshName();
    });
    panel.addEventListener("submit", async event => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        try {
            const persisted = await saveAgenticAddress(input.value.trim());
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

const cliName = () => isWindows() ? "baw.cmd" : "baw";

export function agenticPreviewCommand({from,to,value,data}) {
    if (!ADDRESS.test(from ?? "") || !ADDRESS.test(to ?? "") ||
        !/^0x[0-9a-f]+$/i.test(value ?? "") || !/^0x(?:[0-9a-f]{2})*$/i.test(data ?? "")) {
        throw Error("The prepared transaction could not be exported.");
    }
    return cliName() + " contract-call preview --binanceChainId 56 --from " + from + " --to " + to
        + " --value " + BigInt(value).toString() + " --inputData " + data + " --json";
}

export function addAgenticPreview(anchor) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Use Terminal with Binance CLI";
    const help = document.createElement("p");
    help.textContent = "Run this preview on the computer paired with your Binance Agentic Wallet. Check the amount, destination, and risk results before you approve.";
    const command = document.createElement("textarea");
    command.readOnly = true;
    command.rows = 4;
    command.style.width = "100%";
    command.className = "numeric";
    command.setAttribute("aria-label","Binance CLI preview command");
    const feedback = document.createElement("small");
    feedback.setAttribute("role", "status");
    function copyButton(label, field, success) {
        const button = document.createElement("button");
        button.className = "quiet";
        button.type = "button";
        button.textContent = label;
        button.addEventListener("click", async () => {
            const value = field.value;
            try {
                await navigator.clipboard.writeText(value);
                if (field.value === value) feedback.textContent = success;
            } catch {
                if (field.value !== value) return;
                field.select();
                feedback.textContent = "Command selected. Copy it manually.";
            }
        });
        return button;
    }
    const previewCopy = copyButton("Copy preview command", command, "Preview command copied.");
    const next = document.createElement("p");
    next.textContent = "2. After checking the preview, paste its requestId to generate the execute command. Running it submits the reviewed action.";
    const idLabel = document.createElement("label");
    idLabel.append("Preview request ID");
    const id = document.createElement("input");
    id.className = "numeric";
    id.placeholder = "Paste requestId";
    id.maxLength = 128;
    id.autocomplete = "off";
    id.spellcheck = false;
    idLabel.append(id);
    const execute = document.createElement("input");
    execute.className = "numeric";
    execute.readOnly = true;
    execute.setAttribute("aria-label", "Binance CLI execute command");
    const executeCopy = copyButton("Copy execute command", execute, "Execute command copied.");
    function updateExecute() {
        const requestId = id.value.trim();
        const valid = /^[A-Za-z0-9_-]{1,128}$/.test(requestId);
        execute.value = cliName() + " contract-call execute --requestId " + (valid ? requestId : "REQUEST_ID") + " --json";
        executeCopy.disabled = !valid || !command.value;
        feedback.textContent = requestId && !valid ? "Paste only the requestId value from the preview." : "";
    }
    id.addEventListener("input", updateExecute);
    id.addEventListener("keydown", event => {
        if (event.key === "Enter") event.preventDefault();
    });
    function setCommand(value) {
        command.value = value;
        id.value = "";
        id.disabled = previewCopy.disabled = !value;
        updateExecute();
    }
    const receipt = document.createElement("p");
    receipt.textContent = "3. If Binance asks for approval, confirm in its app. Paste the returned transaction hash or copy it from wallet activity to check your receipt.";
    help.textContent = "1. Run this preview on the computer paired with your Binance Agentic Wallet. Check the amount, destination, and risk results.";
    details.append(summary, help, command, previewCopy, next, idLabel, execute, executeCopy, feedback, receipt);
    anchor.after(details);
    setCommand("");
    return {details, setCommand};
}
