import { messagesRequest } from "./messages.mjs";
import { selectedProvider } from "./wallet.mjs";

// A wallet chosen by typing a .ai name isn't proof of ownership. Balances and positions are shown
// only for a wallet the visitor has connected or signed in to Messages with.
export async function ownsWallet(address) {
    const wallet = typeof address === "string" ? address.toLowerCase() : "";
    if (!wallet) return false;
    try {
        const [account] = await selectedProvider()?.request({ method: "eth_accounts" }) ?? [];
        if (account?.toLowerCase() === wallet) return true;
    } catch { /* Fall back to the Messages sign-in. */ }
    try {
        const { profile } = await messagesRequest("me");
        return profile?.wallet === wallet;
    } catch {
        return false;
    }
}

export const ownershipHelp = "To see balances, connect this wallet in your browser or sign in to Messages with this Agent ID.";
