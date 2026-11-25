export const memeFeeds = Object.freeze({
    new: { type: "NEW", status: "PUBLISH" },
    hot: { type: "HOT", status: "ALL" },
    progress: { type: "NEW", status: "PUBLISH", ranking: "PROGRESS" },
    volume: { type: "HOT", status: "ALL", ranking: "VOL_DAY_1" },
    graduated: { type: "DEX", status: "TRADE" }
});
const addressPattern = /^0x[0-9a-f]{40}$/i;
const shortText = (value, length) => typeof value === "string" ? value.trim().slice(0, length) : "";
function numeric(value) {
    if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d{1,35}(?:\.\d{1,40})?$/.test(value))) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

export function normalizeMemecoins(rows) {
    const seen = new Set();
    return rows.flatMap(row => {
        const address = shortText(row?.tokenAddress, 43).toLowerCase();
        if (!addressPattern.test(address) || /^0x0+$/.test(address) || seen.has(address) ||
            row.networkCode !== 0 || !["PUBLISH", "TRADE"].includes(row.status) ||
            !shortText(row.tag, 100).split(",").some(tag => tag.trim().toLowerCase() === "meme")) return [];
        seen.add(address);
        const bounded = value => {
            const number = numeric(value);
            return number !== null && number >= 0 && number <= 1 ? number : null;
        };
        const date = numeric(row.createDate);
        return [{
            address, name: shortText(row.name, 70), symbol: shortText(row.shortName, 24),
            image: /^\/market\/[a-z0-9_-]{1,120}\.(png|webp|jpe?g|gif)$/i.test(row.img ?? "")
                ? "https://static.four.meme" + row.img : null,
            quote: shortText(row.symbol, 15), price: numeric(row.price), progress: bounded(row.progress),
            change24h: numeric(row.day1Increase), volume24h: numeric(row.day1Vol),
            buyTax: bounded(row.taxFee), sellTax: bounded(row.taxFeeSell), stage: row.status === "TRADE" ? "graduated" : "curve",
            created: date && date > 0 && date < 8640000000000000 ? date : null
        }];
    });
}

export async function loadMemeFeed({ feed = "new", keyword = "", page = 1 }, request = fetch) {
    if (!Object.hasOwn(memeFeeds, feed) || !Number.isInteger(page) || page < 1 || page > 20) {
        throw Error("Choose a valid memecoin feed and page.");
    }
    const { type, status, ranking } = memeFeeds[feed];
    const search = keyword.trim().slice(0, 50);
    const ranked = Boolean(ranking && !search);
    if (ranked && page !== 1) throw Error("Ranking results are available on the first page only.");
    const path = ranked ? "ranking" : "search";
    const body = ranked ? { type: ranking, pageSize: 24 }
        : { type, status, pageIndex: page, pageSize: 24, listType: "NOR", sort: "DESC", tag: ["Meme"], keyword: search };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
        const response = await request("https://four.meme/meme-api/v1/public/token/" + path, {
            method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal
        });
        if (!response.ok) throw Error("Four.meme data is temporarily unavailable.");
        const payload = await response.json();
        if (payload.code !== 0 || !Array.isArray(payload.data)) throw Error("Four.meme did not return a valid feed.");
        const tokens = normalizeMemecoins(payload.data).filter(token =>
            status === "ALL" || token.stage === (status === "TRADE" ? "graduated" : "curve"));
        if (feed === "progress") tokens.sort((a, b) => (b.progress ?? -1) - (a.progress ?? -1));
        if (feed === "volume") tokens.sort((a, b) => (b.volume24h ?? -1) - (a.volume24h ?? -1));
        return { tokens, hasMore: !ranked && payload.data.length >= 24, checkedAt: new Date().toISOString() };
    } finally {
        clearTimeout(timeout);
    }
}
