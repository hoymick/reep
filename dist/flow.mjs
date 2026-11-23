export const AGENT_ID = "0x60b9262456de011f7d15a54cdd8c48baaa8b022f";
export const BNB_RPC = "https://bsc-dataseed.bnbchain.org";

export function parseAmount(command) {
    const match = command.trim().match(/^(?:(?:create\s+)?(?:a\s+)?(?:verified\s+)?payment\s+request\s+for\s+|request\s+)?(\d{1,12})(?:\.(\d{1,18}))?\s+bnb[.!]?$/i);
    if (!match) return null;
    const whole = BigInt(match[1]);
    const decimal = (match[2] ?? "").replace(/0+$/, "");
    if (whole === 0n && !decimal) return null;
    return decimal ? `${whole}.${decimal}` : whole.toString();
}

export function balanceCall(account) {
    if (!/^0x[0-9a-f]{40}$/i.test(account ?? "")) throw new Error("Invalid wallet address");
    return `0x70a08231${account.slice(2).toLowerCase().padStart(64, "0")}`;
}

export function simulateSettlement(request, hasAgentId) {
    if (request.paid) throw new Error("This request is already paid.");
    if (!hasAgentId) throw new Error("Payment blocked. The payer needs an Agent ID.");
    return { ...request, paid: true };
}

export function answerQuestion(command) {
    const question = command.toLowerCase();
    if (/agent\s*id|\.ai\b/.test(question)) {
        if (/claim|get|mint/.test(question)) {
            return "To claim an Agent ID, open Wallet in the Binance app and select Agent ID from the home banner. Use REEP’s Wallet screen to check whether your connected address holds one.";
        }
        return "Agent ID is a non-transferable .ai name tied to a Binance Agentic Wallet. REEP uses Agent ID to check which wallets are eligible to pay a verified request.";
    }
    if (/wallet|connect/.test(question)) {
        return "Open Wallet and select Connect wallet. REEP can check the connected address for Agent ID without requesting a payment or transaction signature.";
    }
    if (/payment|pay\b|request|demo|walkthrough/.test(question)) {
        return "Try “Request 0.01 BNB.” Review the draft, create the demo request, then select Preview payment. All payments in this demo are simulated.";
    }
    if (/bnb|binance|chain/.test(question)) {
        return "BNB is the native token used for fees on BNB Smart Chain. REEP currently lets you draft and simulate payment requests denominated in BNB.";
    }
    if (/reep|help|^h(?:i|ello)\b/.test(question)) {
        return "REEP helps you draft BNB payment requests and check Agent ID. You can ask me how to claim an Agent ID, connect your wallet, or try a demo payment.";
    }
    return "I can answer questions about REEP, Agent ID, wallet connection, or demo payments. Try “What is Agent ID?”";
}
