import { ADDRESS, formatBNB, toWei } from "./chain.mjs";

export function isWindows() {
    return /^Win/i.test(navigator.userAgentData?.platform || navigator.platform || "") ||
        /Windows NT/i.test(navigator.userAgent || "");
}

export function walletHoldingsUrl(address) {
    const from = ADDRESS.test(address ?? "") ? "?" + new URLSearchParams({from:address}) : "";
    return "http://127.0.0.1:57956/#portfolio" + from;
}

export function addWalletHelperPayment(container, {amount, recipient, expires, from, id, chatReceipt = false, sameTab = false}) {
    if (!ADDRESS.test(recipient) || /^0x0+$/i.test(recipient)) throw Error("Enter a valid BNB wallet address.");
    const draft = {
        id:id ?? crypto.randomUUID(), amount:formatBNB(toWei(amount)), recipient:recipient.toLowerCase(),
        expires:expires ?? Date.now()+15*60_000
    };
    if (ADDRESS.test(from ?? "")) draft.from = from.toLowerCase();
    const local = document.createElement("a");
    local.className = "primary";
    if (!sameTab) local.target = "_blank";
    local.rel = "noopener noreferrer";
    local.textContent = sameTab ? "Review in Wallet Helper" : "Review in Wallet Helper ↗";
    if (chatReceipt) draft.chatReceipt = "1";
    local.href = "http://127.0.0.1:57956/#" + new URLSearchParams(draft);
    container.append(local);
    addWalletHelperDownloads(container);
    return draft;
}

export function addWalletHelperDownloads(container) {
    const downloads = isWindows() ? [
        ["Windows x64 (unsigned)", "/reep-wallet-helper-windows-x64.zip?v=4"],
        ["Windows ARM64 (unsigned)", "/reep-wallet-helper-windows-arm64.zip?v=4"]
    ] : [["Mac", "/reep-wallet-helper-mac.zip?v=6"]];
    for (const [label, href] of downloads) {
        const setup = document.createElement("a");
        setup.className = "quiet";
        setup.href = href;
        setup.download = "";
        setup.textContent = "Get Wallet Helper for " + label;
        container.append(setup);
    }
}
