const flags = ["is_honeypot", "cannot_buy", "cannot_sell_all", "is_mintable",
    "is_blacklisted", "hidden_owner", "owner_change_balance", "is_open_source"];
const decimal = value => typeof value === "string" && /^\d{1,45}(?:\.\d{1,40})?$/.test(value) ? value : null;
const displayText = value => typeof value === "string" ? value.trim().slice(0, 100) : "";

async function upstream(url, headers) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    try {
        const response = await fetch(url, { headers, signal: controller.signal });
        if (response.status === 404) return {};
        if (!response.ok) throw Error("Data provider returned HTTP " + response.status + ".");
        return await response.json();
    } finally {
        clearTimeout(timeout);
    }
}

export async function lookupMarket(address) {
    const { data } = await upstream("https://api.geckoterminal.com/api/v2/networks/bsc/tokens/" + address);
    const fields = data?.attributes;
    if (fields?.address?.toLowerCase() !== address) return null;
    return {
        name: displayText(fields.name), symbol: displayText(fields.symbol),
        price: decimal(fields.price_usd), liquidity: decimal(fields.total_reserve_in_usd),
        volume24h: decimal(fields.volume_usd?.h24), marketCap: decimal(fields.market_cap_usd)
    };
}

export async function lookupSecurity(address, token) {
    const headers = token ? { Authorization: "Bearer " + token } : undefined;
    const data = await upstream("https://api.gopluslabs.io/api/v1/token_security/56?contract_addresses=" + address, headers);
    if (data.code !== 1) throw Error("Security provider could not complete the lookup.");
    const fields = data.result?.[address];
    if (!fields || typeof fields !== "object") return null;
    return {
        flags: Object.fromEntries(flags.map(key => [key, ["0", "1"].includes(fields[key]) ? fields[key] : null])),
        buyTax: decimal(fields.buy_tax), sellTax: decimal(fields.sell_tax), holders: decimal(fields.holder_count)
    };
}
