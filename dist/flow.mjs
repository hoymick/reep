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
