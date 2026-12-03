import { ADDRESS, shortAddress } from "./chain.mjs";
import { chooseWallet, selectedProvider } from "./wallet.mjs";

/**
 * Option 1 of a review: approve in a browser wallet (MetaMask, the Binance Wallet extension).
 * The button reads "Connect browser wallet" until one is connected, and "Approve in browser wallet"
 * once the connected account is the wallet in the review. A different account gets a note saying so.
 */
export function browserOption({ button, note, onApprove, getReview }) {
    let mode = "connect";
    let revision = 0;

    async function refresh() {
        const current = ++revision;
        const review = getReview();
        if (!review) return;
        const from = review.from.toLowerCase();
        let account;
        try {
            const [first] = await selectedProvider()?.request({ method: "eth_accounts" }) ?? [];
            account = ADDRESS.test(first ?? "") ? first.toLowerCase() : undefined;
        } catch { /* Treated as not connected. */ }
        if (current !== revision) return;
        if (!account) {
            mode = "connect";
            button.textContent = "Connect browser wallet";
            note.textContent = "One click with MetaMask or the Binance Wallet extension, if it holds the wallet for " + review.name + ".";
        } else if (account !== from) {
            mode = "other";
            button.textContent = "Change browser wallet";
            note.textContent = "Your browser wallet is " + shortAddress(account) + ", not " + review.name + " (" + shortAddress(from) + "). Switch accounts in your wallet, or use option 2.";
        } else {
            mode = "approve";
            button.textContent = "Approve in browser wallet";
            note.textContent = "Your wallet will show the exact transaction. Confirm it there.";
        }
    }

    button.addEventListener("click", async event => {
        if (mode === "approve") return onApprove(event);
        event.stopImmediatePropagation();
        try { await chooseWallet(); } catch { /* The picker was closed. */ }
        await refresh();
    }, { capture: true });

    return { refresh, isReady: () => mode === "approve" };
}
