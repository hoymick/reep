import { formatBNB, toWei } from "./chain.mjs";

const prefix = "reep:payment-request:v1:";

export function encodeInboxRequest(amount) {
    return prefix + formatBNB(toWei(amount.trim()));
}

export function decodeInboxRequest(text, created) {
    if (!text.startsWith(prefix) || !Number.isSafeInteger(created) || created <= 0) return null;
    try {
        return { amount: formatBNB(toWei(text.slice(prefix.length))), expires: (created + 86400) * 1000 };
    } catch {
        return null;
    }
}
