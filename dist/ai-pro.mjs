import { ADDRESS, formatBNB, toWei } from "./chain.mjs";

export function addAIProPayment(container, payment) {
    const {amount, recipient, expires} = payment;
    if (!ADDRESS.test(recipient) || /^0x0+$/i.test(recipient)) throw Error("Enter a valid BNB wallet address.");
    const bnb = formatBNB(toWei(amount));
    const instruction = "Prepare a transfer of " + bnb + " BNB from my Binance Agentic Wallet on BNB Smart Chain (chain ID 56) to " +
        recipient + ". Show me the exact amount, recipient, network and estimated fee. Wait for my explicit confirmation before sending.";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "primary";
    copy.textContent = "Copy AI Pro payment instruction";
    const open = document.createElement("a");
    open.href = "https://ai.binance.com/";
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.className = "quiet";
    open.textContent = "Open Binance AI Pro ↗";
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    copy.addEventListener("click", async () => {
        status.replaceChildren();
        if (expires && Date.now() >= expires) {
            status.textContent = "This draft has expired. Prepare a fresh payment instruction.";
            return;
        }
        try {
            await navigator.clipboard.writeText(instruction);
            status.textContent = "Instruction copied. Paste it into Binance AI Pro.";
        } catch {
            const field = document.createElement("textarea");
            field.readOnly = true;
            field.setAttribute("aria-label","AI Pro payment instruction");
            field.value = instruction;
            status.append(field);
            field.select();
        }
    });
    const draft = addWalletHelperPayment(container, payment);
    container.append(copy, open, status);
    return draft;
}

export function addWalletHelperPayment(container, {amount, recipient, expires, from, id}) {
    if (!ADDRESS.test(recipient) || /^0x0+$/i.test(recipient)) throw Error("Enter a valid BNB wallet address.");
    const draft = {
        id:id ?? crypto.randomUUID(), amount:formatBNB(toWei(amount)), recipient:recipient.toLowerCase(),
        expires:expires ?? Date.now()+15*60_000
    };
    if (ADDRESS.test(from ?? "")) draft.from = from.toLowerCase();
    const local = document.createElement("a");
    local.className = "primary";
    local.target = "_blank";
    local.rel = "noopener noreferrer";
    local.textContent = "Review in Wallet Helper ↗";
    local.href = "http://127.0.0.1:57956/#" + new URLSearchParams(draft);
    const setup = document.createElement("a");
    setup.className = "quiet";
    setup.href = "/reep-wallet-helper-mac.zip";
    setup.download = "";
    setup.textContent = "Get Wallet Helper for Mac";
    container.append(local, setup);
    return draft;
}
