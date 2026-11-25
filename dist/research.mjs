import { lookupMarket, lookupSecurity } from "./research-providers.mjs";
import { ADDRESS } from "./chain.mjs";

export const wrappedBNB = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
const flags = {
    is_honeypot: "Honeypot indicator", cannot_buy: "Buying restricted", cannot_sell_all: "Full sale restricted",
    is_mintable: "Additional minting possible", is_blacklisted: "Blacklist controls", hidden_owner: "Hidden owner",
    owner_change_balance: "Owner can change balances", is_open_source: "Open source"
};

const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumSignificantDigits: 7 });
export const formatUsd = value => value == null ? "Unavailable" : usd.format(Number(value));

export async function fetchResearch(address, request = fetch) {
    address = address.trim().toLowerCase();
    if (!ADDRESS.test(address) || /^0x0+$/.test(address)) throw Error("Enter a valid BNB Smart Chain contract address.");
    let data;
    try {
        const response = await request("/api/research?address=" + address, { signal: AbortSignal.timeout(7000) });
        if (!response.ok) throw Error("Research endpoint is unavailable.");
        data = await response.json();
        if (data.address !== address) throw Error("Research response did not match this token.");
    } catch {
        data = { address };
    }
    const browserFallback = async (initial, lookup) => {
        if (initial?.status === "available" || initial?.status === "unindexed") return initial;
        try {
            const result = await lookup(address);
            return { status: result ? "available" : "unindexed", data: result };
        } catch {
            return { status: "unavailable", data: null };
        }
    };
    const [market, security] = await Promise.all([
        browserFallback(data.market, lookupMarket), browserFallback(data.security, lookupSecurity)
    ]);
    return { ...data, market, security };
}

export function securitySignals(security) {
    return Object.entries(flags).map(([key, label]) => {
        const flag = security?.flags?.[key];
        return [label, flag === "1" ? "Yes" : flag === "0" ? "No" : "Unknown"];
    });
}
