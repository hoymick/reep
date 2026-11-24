import { ADDRESS, rpc } from "./chain.mjs";
import { AGENT_ID, balanceCall } from "./flow.mjs";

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
    document.getElementById("wallet").querySelector(".section-heading").after(panel);
    panel.addEventListener("submit", async event => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        try {
            const entered = input.value.trim();
            savedAddress = entered ? await checkAgenticAddress(entered) : "";
            input.value = savedAddress;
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

export function agenticPreviewCommand({from,to,value,data}) {
    if (!ADDRESS.test(from ?? "") || !ADDRESS.test(to ?? "") ||
        !/^0x[0-9a-f]+$/i.test(value ?? "") || !/^0x(?:[0-9a-f]{2})*$/i.test(data ?? "")) {
        throw Error("The prepared transaction could not be exported.");
    }
    return "baw contract-call preview --binanceChainId 56 --from " + from + " --to " + to
        + " --value " + BigInt(value).toString() + " --inputData " + data + " --json";
}

export function addAgenticPreview(anchor) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Preview in Binance Agentic Wallet";
    const help = document.createElement("p");
    help.textContent = "Run this preview in your own paired Binance CLI. Review the amount, destination, and fees there before authorizing. Paste the transaction hash into REEP after submission.";
    const command = document.createElement("textarea");
    command.readOnly = true;
    command.rows = 4;
    command.style.width = "100%";
    command.className = "numeric";
    command.setAttribute("aria-label","Binance CLI preview command");
    details.append(summary,help,command);
    anchor.after(details);
    return {details,command};
}
