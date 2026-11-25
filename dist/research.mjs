import { lookupMarket, lookupSecurity } from "./research-providers.mjs";
import { ADDRESS, rpc } from "./chain.mjs";

export const wrappedBNB = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
const proxySlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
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

function decodeAddress(result) {
    return result.status === "fulfilled" && /^0x0{24}[a-f0-9]{40}$/i.test(result.value)
        ? "0x" + result.value.slice(-40) : null;
}

export async function researchContract(address, read = rpc, lookup = fetchResearch) {
    address = address.trim().toLowerCase();
    if (!ADDRESS.test(address) || /^0x0+$/.test(address)) throw Error("Enter a valid BNB Smart Chain contract address.");
    const [code, owner, implementation, dossier] = await Promise.allSettled([
        read("eth_getCode", [address, "latest"]),
        read("eth_call", [{ to: address, data: "0x8da5cb5b" }, "latest"]),
        read("eth_getStorageAt", [address, proxySlot, "latest"]),
        lookup(address)
    ]);
    return {
        address,
        code: code.status === "fulfilled" && /^0x(?:[a-f0-9]{2})*$/i.test(code.value) ? code.value !== "0x" : null,
        owner: decodeAddress(owner), implementation: decodeAddress(implementation),
        dossier: dossier.status === "fulfilled" ? dossier.value : null
    };
}

function providerStatus(provider) {
    return provider?.status === "unindexed" ? "No record returned for this token." : "Provider unavailable.";
}

function formatTax(value) {
    return value == null ? "Unknown" : new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 }).format(Number(value));
}

export function mountResearch() {
    const byId = id => document.getElementById(id);
    const form = byId("research-form");
    const field = byId("contract-address");
    const status = byId("research-status");
    const results = byId("research-results");
    const explorer = byId("research-explorer");
    const markets = byId("research-markets");
    let revision = 0;
    let selected;

    function group(title, rows) {
        const section = document.createElement("section");
        const heading = document.createElement("h3");
        heading.textContent = title;
        const list = document.createElement("dl");
        list.className = "chain-details";
        for (const [label, value] of rows) {
            const term = document.createElement("dt");
            const item = document.createElement("dd");
            term.textContent = label;
            item.textContent = value;
            list.append(term, item);
        }
        section.append(heading, list);
        results.append(section);
    }

    async function check() {
        const current = ++revision;
        selected = undefined;
        explorer.hidden = markets.hidden = true;
        results.replaceChildren();
        status.textContent = "Checking BNB Smart Chain and token data providers…";
        try {
            const read = await researchContract(field.value);
            if (current !== revision) return;
            const { address, code, owner, implementation, dossier } = read;
            selected = address;
            explorer.href = "https://bscscan.com/token/" + address;
            explorer.hidden = markets.hidden = false;
            group("BNB Smart Chain", [
                ["Contract", address], ["Deployed bytecode", code == null ? "Unavailable" : code ? "Found" : "None found"],
                ["Standard owner()", owner ?? "Unavailable"],
                ["EIP-1967 implementation slot", implementation ?? "Unavailable"]
            ]);
            const market = dossier?.market?.data;
            group("Market data · GeckoTerminal", market ? [
                ["Token", [market.name, market.symbol].filter(Boolean).join(" · ") || "Unavailable"],
                ["USD price", formatUsd(market.price)], ["Tracked reserves", formatUsd(market.liquidity)],
                ["24h volume", formatUsd(market.volume24h)], ["Market cap", formatUsd(market.marketCap)]
            ] : [["Coverage", providerStatus(dossier?.market)]]);
            const security = dossier?.security?.data;
            group("Risk indicators · GoPlus", security ? [
                ...securitySignals(security), ["Reported buy tax", formatTax(security.buyTax)],
                ["Reported sell tax", formatTax(security.sellTax)], ["Reported holders", security.holders ?? "Unknown"]
            ] : [["Coverage", providerStatus(dossier?.security)]]);
            status.textContent = "Checks returned for " + address + ". Risk indicators can be incomplete and do not establish that a token is safe.";
        } catch (error) {
            if (revision === current) status.textContent = error.message || "Research could not be completed.";
        }
    }

    form.addEventListener("submit", event => { event.preventDefault(); void check(); });
    field.addEventListener("input", () => {
        revision++;
        selected = undefined;
        explorer.hidden = markets.hidden = true;
        results.replaceChildren();
        status.textContent = "";
    });
    markets.addEventListener("click", () => {
        if (!selected) return;
        byId("market-address").value = selected;
        byId("market-search").requestSubmit();
    });
}
