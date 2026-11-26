import { ADDRESS, rpc } from "./chain.mjs";
import { AGENT_ID, balanceCall } from "./flow.mjs?v=agent-id-actions-1";
import { isWindows } from "./wallet-helper.mjs?v=agent-id-actions-1";

const storageKey = "reep.agentic-address.v1";
let savedAddress;
try { savedAddress = localStorage.getItem(storageKey); } catch {}

export function agenticAddress() {
    return ADDRESS.test(savedAddress ?? "") ? savedAddress : "";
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

export function mountAgenticAddress() {
    const panel = document.createElement("form");
    panel.className = "panel resource chain-fields";
    const title = document.createElement("h2");
    title.textContent = "Binance Agentic Wallet";
    const label = document.createElement("label");
    label.htmlFor = "agentic-address";
    label.textContent = "Public Agentic Wallet address";
    const input = document.createElement("input");
    input.id = label.htmlFor;
    input.className = "numeric";
    input.placeholder = "0x…";
    input.maxLength = 42;
    input.value = agenticAddress();
    const save = document.createElement("button");
    save.className = "primary";
    save.textContent = "Use Agentic Wallet";
    const status = document.createElement("p");
    status.setAttribute("role","status");
    status.textContent = "Use the address to prepare actions. Sign through your own Binance wallet tool.";
    panel.append(title,label,input,save,status);
    const refreshName = showAgenticName(input);
    document.getElementById("wallet").querySelector(".section-heading").after(panel);
    panel.addEventListener("submit", async event => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        try {
            const entered = input.value.trim();
            savedAddress = entered ? await checkAgenticAddress(entered) : "";
            input.value = savedAddress;
            refreshName();
            let persisted = true;
            try {
                if (savedAddress) localStorage.setItem(storageKey, savedAddress);
                else localStorage.removeItem(storageKey);
            } catch { persisted = false; }
            dispatchEvent(new Event("reep-agentic-address"));
            status.textContent = savedAddress
                ? "Agent ID verified. Address ready for REEP actions" + (persisted ? " on this device." : " until this page closes.")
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
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "quiet";
    copy.textContent = "Copy preview command";
    const feedback = document.createElement("small");
    feedback.setAttribute("role","status");
    copy.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(command.value);
            feedback.textContent = "Preview command copied.";
        } catch {
            command.focus();
            command.select();
            feedback.textContent = "Copy the selected preview command.";
        }
    });
    const execute = document.createElement("code");
    execute.textContent = cliName() + " contract-call execute --requestId REQUEST_ID --json";
    const next = document.createElement("p");
    next.append("After reviewing the preview, replace REQUEST_ID with the requestId it returned and run ",execute,
        ". If Binance asks for app approval, approve it there and find the hash in wallet activity. Paste the transaction hash into REEP to check the receipt.");
    details.append(summary,help,command,copy,feedback,next);
    anchor.after(details);
    return {details,command};
}
