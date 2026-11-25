import { ADDRESS } from "./chain.mjs";
import { loadMemeFeed } from "./meme-feed.mjs";

const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact" });
const price = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
}

function link(text, href, target) {
    const anchor = element("a", text);
    anchor.className = "secondary";
    anchor.href = href;
    if (target) {
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
    }
    return anchor;
}

async function fetchFeed(filters) {
    try {
        const request = await fetch("/api/memecoins?" + new URLSearchParams(filters), { signal: AbortSignal.timeout(10000) });
        if (!request.ok) throw Error("Feed relay unavailable.");
        const data = await request.json();
        if (!Array.isArray(data.tokens)) throw Error("Invalid feed.");
        return data;
    } catch {
        return loadMemeFeed(filters);
    }
}

export function mountMemecoins(draft) {
    const el = id => document.getElementById("meme-" + id);
    const view = document.getElementById("memecoins");
    const content = el("list");
    const status = el("status");
    const search = el("query");
    const feed = el("feed");
    const more = el("more");
    const refresh = el("refresh");
    let revision = 0;
    let loaded = false;
    let page = 0;
    let applied;
    let coins = [];

    function actions(address, launchpad, graduated) {
        const row = element("div");
        row.className = "chain-actions";
        const research = link("Risk check", "#research");
        research.addEventListener("click", () => {
            document.getElementById("contract-address").value = address;
            document.getElementById("research-form").requestSubmit();
        });
        const markets = link("Markets & charts", "#markets");
        markets.addEventListener("click", () => {
            document.getElementById("market-address").value = address;
            document.getElementById("market-search").requestSubmit();
        });
        const watch = link("Watch token", "#watchlist");
        watch.addEventListener("click", () => {
            document.getElementById("watch-kind").value = "token";
            document.getElementById("watch-address").value = address;
            document.getElementById("watch-kind").dispatchEvent(new Event("change"));
        });
        row.append(research, markets, watch);
        if (graduated || !launchpad) {
            for (const [kind, title] of [["swap", "Buy preview"], ["sell", "Sell preview"]]) {
                const preview = link(title, "#send");
                preview.addEventListener("click", () => draft(kind, "", "", address));
                row.append(preview);
            }
        }
        if (launchpad) row.append(link("Open on Four.meme", "https://four.meme/token/" + address, true));
        return row;
    }

    function render() {
        const order = el("sort").value;
        const rows = [...coins];
        if (order !== "feed") rows.sort((a, b) => (b[order] ?? -Infinity) - (a[order] ?? -Infinity));
        content.replaceChildren();
        for (const coin of rows) {
            const card = element("article");
            card.className = "panel resource meme-card";
            const title = element("h3", coin.name || coin.symbol || "Memecoin");
            const stage = element("span", coin.stage === "graduated" ? "Graduated" : "Bonding curve");
            stage.className = "meme-stage";
            const token = element("p", [coin.symbol, coin.address].filter(Boolean).join(" · "));
            token.className = "numeric meme-address";
            const stats = element("dl");
            stats.className = "meme-stats";
            for (const [label, value] of [
                ["Price", coin.price == null || !coin.quote ? "Unavailable" : price.format(coin.price) + " " + coin.quote],
                ["24h change", coin.change24h == null ? "Unavailable" : percent.format(coin.change24h)],
                ["24h volume", coin.volume24h == null ? "Unavailable" : compactUsd.format(coin.volume24h)],
                ["Curve progress", coin.stage === "graduated" ? "Complete" : coin.progress == null ? "Unavailable" : percent.format(coin.progress)],
                ["Buy / sell tax", [coin.buyTax, coin.sellTax].map(tax => tax == null ? "Unknown" : percent.format(tax)).join(" / ")],
                ["Created", coin.created ? time.format(new Date(coin.created)) : "Unavailable"]
            ]) {
                const field = element("div");
                field.append(element("dt", label), element("dd", value));
                stats.append(field);
            }
            card.append(title, stage, token, stats, actions(coin.address, true, coin.stage === "graduated"));
            content.append(card);
        }
    }

    async function load(nextPage = 1) {
        const current = ++revision;
        more.disabled = refresh.disabled = true;
        status.textContent = "Loading the Four.meme feed…";
        try {
            const filters = nextPage === 1 ? { feed: feed.value, keyword: search.value.trim() } : applied;
            const found = await fetchFeed({ ...filters, page: nextPage });
            if (current !== revision) return;
            page = nextPage;
            applied = filters;
            const next = nextPage === 1 ? found.tokens : [...coins, ...found.tokens];
            coins = Array.from(new Map(next.map(coin => [coin.address, coin])).values());
            render();
            more.hidden = !found.hasMore || page >= 20;
            status.textContent = coins.length
                ? coins.length + " BNB memecoins · Four.meme · Updated " + time.format(new Date(found.checkedAt))
                : "Four.meme returned no matching memecoins.";
        } catch {
            if (current !== revision) return;
            status.textContent = coins.length ? "Four.meme is unavailable. Showing the previous results."
                : "Four.meme is temporarily unavailable. Contract lookup and research are still available.";
        } finally {
            if (current === revision) more.disabled = refresh.disabled = false;
        }
    }

    function start() {
        if (view.hidden || loaded) return;
        loaded = true;
        void load();
    }
    el("filters").addEventListener("submit", event => { event.preventDefault(); void load(); });
    feed.addEventListener("change", () => void load());
    el("sort").addEventListener("change", render);
    more.addEventListener("click", () => void load(page + 1));
    refresh.addEventListener("click", () => void load());
    el("contract-form").addEventListener("submit", event => {
        event.preventDefault();
        const address = el("contract").value.trim().toLowerCase();
        const output = el("contract-actions");
        output.replaceChildren();
        if (!ADDRESS.test(address) || /^0x0+$/.test(address)) {
            output.textContent = "Enter a valid BNB Smart Chain token address.";
            return;
        }
        output.append(actions(address, false, false));
    });
    window.addEventListener("hashchange", () => queueMicrotask(start));
    start();
}
