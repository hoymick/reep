import { ADDRESS } from "./chain.mjs";
import { loadMarketFallback, loadMemeFeed } from "./meme-feed.mjs?v=market-fallback-1";
import { findTokenPool, intervals, loadCandles, plotCandles } from "./meme-chart.mjs?v=fusion-pixel-sitewide-1";

const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact" });
const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumSignificantDigits: 5 });
const signedPercent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero" });
const price = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const refreshEveryMs = 60_000;
const chartTime = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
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
    let response;
    try {
        response = await fetch("/api/memecoins?" + new URLSearchParams(filters), {signal:AbortSignal.timeout(10000)});
    } catch {
        return loadMemeFeed(filters);
    }
    if (response.status === 404) return loadMemeFeed(filters);
    if (response.status === 503) return loadMarketFallback(filters);
    if (!response.ok) throw Error("Market feeds are unavailable.");
    const data = await response.json();
    if (!Array.isArray(data.tokens)) throw Error("Invalid market feed.");
    return data;
}

export function mountMemecoins(draft) {
    const el = id => document.getElementById("meme-" + id);
    const view = document.getElementById("memecoins");
    const content = el("list");
    const status = el("status");
    const search = el("query");
    const more = el("more");
    const refresh = el("refresh");
    let revision = 0;
    let loaded = false;
    let page = 0;
    let applied;
    let source;
    let coins = [];
    let feed = "hot";
    let layout = "table";
    let detailCoin;
    let detailPool;
    const chartCache = new Map();
    let controller;
    let candles = [];
    let interval = "1m";
    let chartTimer;
    let fetchedAt;
    let hovered = -1;
    const dialog = el("detail");
    const chart = el("chart");
    const chartStatus = el("chart-status");

    function button(name, action, className = "quiet") {
        const control = element("button", name);
        control.type = "button";
        control.className = className;
        control.addEventListener("click", action);
        return control;
    }

    function select(group, field, current) {
        for (const control of el(group).querySelectorAll("button")) {
            control.setAttribute("aria-pressed", String(control.dataset[field] === current));
        }
    }

    function tokenLink(address) {
        const url = new URL(location.pathname, location.origin);
        url.hash = "memecoin-" + address;
        return url.href;
    }

    async function copy(value, label) {
        try {
            await navigator.clipboard.writeText(value);
            el("share-status").textContent = label + " copied.";
        } catch {
            const field = element("input");
            field.readOnly = true;
            field.value = value;
            field.setAttribute("aria-label", label);
            el("share-status").replaceChildren(field);
            field.select();
        }
    }

    function actions(address, launchpad, graduated) {
        const row = element("div");
        const trades = element("div");
        row.className = "chain-actions";
        trades.className = "meme-trade";
        const watch = link("Watch token", "#watchlist");
        watch.addEventListener("click", () => {
            document.getElementById("watch-kind").value = "token";
            document.getElementById("watch-address").value = address;
            document.getElementById("watch-kind").dispatchEvent(new Event("change"));
        });
        row.append(watch);
        if (graduated || !launchpad) {
            for (const [kind, title] of [["swap", "Buy preview"], ["sell", "Sell preview"]]) {
                const preview = link(title, "#send");
                if (kind === "swap") preview.className = "primary";
                preview.addEventListener("click", () => draft(kind, "", "", address));
                trades.append(preview);
            }
        }
        if (launchpad || !trades.childElementCount) {
            const launch = link("Open on Four.meme", "https://four.meme/token/" + address, true);
            (trades.childElementCount ? row : trades).append(launch);
        }
        return { row, trades };
    }

    const field = (value, format) => value == null || value === "" || !Number.isFinite(Number(value))
        ? "—" : format.format(Number(value));
    const stageLabel = coin => coin.stage === "graduated" ? "Graduated" : coin.stage === "curve" ? "Bonding curve" : "BNB token";
    const coinName = coin => coin.name || coin.symbol || "Token " + coin.address.slice(0, 8) + "…";

    function stats(list, values) {
        list.replaceChildren(...values.map(([label, value]) => {
            const term = element("div");
            term.append(element("dt", label), element("dd", value));
            return term;
        }));
    }

    function age(created) {
        if (!created) return "—";
        const minutes = Math.max(0, Math.floor((Date.now() - created) / 60000));
        if (minutes < 60) return minutes + "m";
        if (minutes < 1440) return Math.floor(minutes / 60) + "h";
        return Math.floor(minutes / 1440) + "d";
    }

    function render() {
        const order = el("sort").value;
        const rows = [...coins];
        if (order !== "feed") rows.sort((a, b) => (b[order] ?? -Infinity) - (a[order] ?? -Infinity));
        content.replaceChildren();
        if (!rows.length) return;
        const table = layout === "table" ? element("table") : null;
        const container = element(table ? "tbody" : "div");
        container.className = table ? "" : "meme-grid";
        const labels = ["Coin", "Price", "24h change", "24h volume", "Stage", source === "geckoterminal" ? "Pool age" : "Age"];
        if (table) {
            const header = table.createTHead().insertRow();
            for (const label of labels) {
                const cell = element("th", label);
                cell.scope = "col";
                header.append(cell);
            }
            table.append(container);
        }
        for (const coin of rows) {
            const row = element(table ? "tr" : "article");
            const identity = button("", () => openToken(coin), "meme-token");
            const avatar = element("span", (coin.symbol || coin.name || "BNB").slice(0, 2).toUpperCase());
            avatar.className = "meme-avatar";
            avatar.setAttribute("aria-hidden", "true");
            if (typeof coin.image === "string" && /^https:\/\/static\.four\.meme\/market\/[a-z0-9_-]+\.(png|webp|jpe?g|gif)$/i.test(coin.image)) {
                const image = element("img");
                image.src = coin.image;
                image.alt = "";
                image.loading = "lazy";
                image.decoding = "async";
                image.addEventListener("error", () => image.remove());
                avatar.append(image);
            }
            const names = element("span");
            names.append(element("strong", coinName(coin)), element("small", coin.symbol || coin.address.slice(0, 10)));
            identity.append(avatar, names);
            const values = [
                coin.price == null || !coin.quote ? "—" : price.format(coin.price) + " " + coin.quote,
                field(coin.change24h, signedPercent), field(coin.volume24h, compactUsd), stageLabel(coin), age(coin.created)
            ];
            const tone = coin.change24h > 0 ? "meme-up" : coin.change24h < 0 ? "meme-down" : "";
            if (table) {
                row.insertCell().append(identity);
                values.forEach((value, index) => {
                    const cell = row.insertCell();
                    cell.textContent = value;
                    if (index === 1) cell.className = tone;
                });
            } else {
                const metrics = element("dl");
                metrics.className = "meme-stats";
                stats(metrics, labels.slice(1).map((label, index) => [label, values[index]]));
                metrics.children[1].className = tone;
                row.append(identity, metrics);
            }
            container.append(row);
        }
        content.append(table || container);
    }

    function showStats() {
        const pool = detailPool?.attributes;
        const base = detailPool?.relationships?.base_token?.data?.id?.toLowerCase() === "bsc_" + detailCoin.address;
        const poolPrice = base ? pool?.base_token_price_usd : pool?.quote_token_price_usd;
        const feedPrice = detailCoin.price != null && detailCoin.quote
            ? price.format(detailCoin.price) + " " + detailCoin.quote : "";
        el("head-price").textContent = field(poolPrice, usd) === "—" ? feedPrice : field(poolPrice, usd);
        const activity = pool?.transactions?.h24;
        const count = new Intl.NumberFormat();
        stats(el("activity-stats"), [
            ["Volume", field(pool?.volume_usd?.h24 ?? detailCoin.volume24h, compactUsd)],
            ["Buys", field(base ? activity?.buys : activity?.sells, count)],
            ["Sells", field(base ? activity?.sells : activity?.buys, count)],
            ["Liquidity", field(pool?.reserve_in_usd, compactUsd)]
        ]);
        stats(el("detail-stats"), [
            ["Stage", stageLabel(detailCoin)],
            ["Market cap", base ? field(pool?.market_cap_usd, compactUsd) : "—"],
            ["24h change", field(detailCoin.change24h, signedPercent)],
            ["Age", age(detailCoin.created)],
            ["Curve progress", detailCoin.stage === "graduated" ? "Complete" : field(detailCoin.progress, percent)],
            ["Buy / sell tax", [detailCoin.buyTax, detailCoin.sellTax].map(tax => field(tax, percent)).join(" / ")]
        ]);
    }

    function showCandle(index = candles.length - 1) {
        const [time, open, high, low, close, volume] = candles[index];
        el("candle").textContent = new Date(time * 1000).toLocaleString() + " · O " + usd.format(open) +
            " · H " + usd.format(high) + " · L " + usd.format(low) + " · C " + usd.format(close) +
            " · Vol " + field(volume, compactUsd);
        plotCandles(chart, candles, value => usd.format(value), index);
    }

    function presentChart(pool, series, updated, cached = false) {
        candles = series;
        fetchedAt = updated;
        chartStatus.textContent = (pool.name || "DEX pool") + " · GeckoTerminal · " +
            (cached ? "Fetched " : "Refreshed ") + chartTime.format(fetchedAt) + " · Updates every minute";
        el("head-price").textContent = usd.format(candles.at(-1)[4]);
        chart.hidden = false;
        showCandle(hovered >= 0 && hovered < candles.length ? hovered : undefined);
    }

    function setPool(pool) {
        detailPool = pool;
        if (!detailCoin.stage && pool.relationships?.dex?.data?.id === "four-meme" &&
            pool.attributes.address.toLowerCase() === detailCoin.address) {
            detailCoin = { ...detailCoin, stage:"curve" };
            const launch = link("Open on Four.meme", "https://four.meme/token/" + detailCoin.address, true);
            el("trade").replaceChildren(launch);
        }
        el("pool-link").href = "https://www.geckoterminal.com/bsc/pools/" + pool.attributes.address;
        el("pool-link").hidden = false;
        if (!fetchedAt) showStats();
    }

    async function showChart(selected, refreshing = false) {
        clearTimeout(chartTimer);
        if (!detailCoin || !dialog.open || (refreshing && document.hidden)) return;
        interval = selected;
        controller?.abort();
        controller = new AbortController();
        const signal = controller.signal;
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(14000)]);
        select("interval", "interval", selected);
        const {address, stage} = detailCoin;
        const key = address + ":" + selected;
        let nextRefresh = refreshEveryMs;
        try {
            if (!refreshing) {
                fetchedAt = undefined;
                hovered = -1;
                candles = [];
                chart.hidden = true;
                el("candle").textContent = "";
                chartStatus.textContent = "Loading price history…";
                const cached = chartCache.get(key);
                const age = cached && Date.now() - cached.updated;
                if (cached && age < refreshEveryMs) {
                    setPool(cached.pool);
                    presentChart(cached.pool.attributes, cached.series, cached.updated, true);
                    nextRefresh = Math.max(1000, refreshEveryMs - age);
                    return;
                }
            }

            // Four.meme uses the token address for its bonding-curve pool on GeckoTerminal.
            // The pool lookup still determines whether this chart belongs to the selected pool.
            const preloaded = !detailPool && stage === "curve"
                ? loadCandles(address, address, selected, requestSignal).catch(() => null)
                : null;
            const result = detailPool ?? await findTokenPool(address, requestSignal);
            if (signal.aborted) return;
            if (!result) {
                chartStatus.textContent = "No indexed pool yet. Check Four.meme for bonding-curve activity.";
                return;
            }
            setPool(result);
            const pool = result.attributes;
            const series = (preloaded && pool.address.toLowerCase() === address ? await preloaded : null)
                ?? await loadCandles(pool.address, address, selected, requestSignal);
            if (signal.aborted) return;
            if (!series.length) {
                if (candles.length) throw Error("Empty refresh");
                chartStatus.textContent = "No candles for this interval yet. Try a different interval.";
                return;
            }
            const updated = new Date();
            chartCache.delete(key);
            chartCache.set(key, {pool: result, series, updated});
            if (chartCache.size > 48) chartCache.delete(chartCache.keys().next().value);
            presentChart(pool, series, updated);
        } catch (error) {
            if (signal.aborted) return;
            chartStatus.textContent = fetchedAt
                ? "Refresh unavailable · Showing GeckoTerminal data fetched at " + chartTime.format(fetchedAt)
                : error.status === 404
                    ? "No indexed price history yet. For a new launch, open Four.meme."
                    : "Price history is temporarily unavailable. Retrying in one minute.";
        } finally {
            if (!signal.aborted && dialog.open && !document.hidden) {
                chartTimer = setTimeout(() => void showChart(interval, true), nextRefresh);
            }
        }
    }

    function openToken(coin) {
        const address = coin.address;
        detailPool = undefined;
        detailCoin = coin;
        el("title").textContent = coinName(coin);
        el("address").textContent = address;
        el("pool-link").hidden = true;
        el("share-status").textContent = "";
        const actionsBox = el("actions");
        const { row, trades } = actions(address, Boolean(coin.stage), coin.stage === "graduated");
        const tradeBox = el("trade");
        tradeBox.replaceChildren(...trades.children);
        actionsBox.replaceChildren(
            row,
            button("Copy contract", () => copy(address, "Contract address")),
            button("Copy token link", () => copy(tokenLink(address), "Token link")),
            link("Share in private Messages", "#messages")
        );
        actionsBox.lastChild.addEventListener("click", () => {
            window.dispatchEvent(new CustomEvent("reep-share-token", { detail: tokenLink(address) }));
        });
        if (!coin.stage) actionsBox.append(link("Look up on Four.meme", "https://four.meme/token/" + address, true));
        for (const anchor of dialog.querySelectorAll('a[href^="#"]')) {
            anchor.addEventListener("click", () => dialog.close());
        }
        showStats();
        if (!dialog.open) dialog.showModal();
        el("close").focus();
        void showChart("1m");
    }

    async function load(nextPage = 1) {
        const current = ++revision;
        more.disabled = refresh.disabled = true;
        status.textContent = "Loading BNB market data…";
        try {
            const filters = nextPage === 1 ? { feed, keyword: search.value.trim() } : applied;
            const found = await fetchFeed({ ...filters, page: nextPage });
            if (current !== revision) return;
            if (nextPage > 1 && source !== found.source) {
                more.hidden = true;
                status.textContent = "The feed source changed. Refresh to load results from the current provider.";
                return;
            }
            page = nextPage;
            applied = filters;
            source = found.source;
            const next = nextPage === 1 ? found.tokens : [...coins, ...found.tokens];
            coins = Array.from(new Map(next.map(coin => [coin.address, coin])).values());
            render();
            more.hidden = !found.hasMore || page >= 20;
            if (source === "geckoterminal") {
                const category = filters.keyword ? "matching BNB market tokens" : filters.feed === "new" ? "tokens in new BNB pools" : "tokens in trending BNB pools";
                status.textContent = "Four.meme is unavailable. Showing " + coins.length + " " + category + " from GeckoTerminal.";
            } else {
                status.textContent = coins.length
                    ? coins.length + " BNB memecoins · Four.meme · Updated " + time.format(new Date(found.checkedAt))
                    : "Four.meme returned no matching memecoins.";
            }
        } catch {
            if (current !== revision) return;
            status.textContent = coins.length ? "Market data is unavailable. Showing the previous results."
                : "Market data is temporarily unavailable. Search by contract address to open token details.";
        } finally {
            if (current === revision) more.disabled = refresh.disabled = false;
        }
    }

    function start() {
        if (view.hidden || loaded) return;
        loaded = true;
        void load();
    }
    el("filters").addEventListener("submit", event => {
        event.preventDefault();
        const address = search.value.trim().toLowerCase();
        if (ADDRESS.test(address) && !/^0x0+$/.test(address)) {
            openToken(coins.find(coin => coin.address === address) || { address });
        } else {
            void load();
        }
    });
    el("feeds").addEventListener("click", event => {
        const value = event.target.closest("button")?.dataset.feed;
        if (!value || feed === value) return;
        feed = value;
        select("feeds", "feed", feed);
        void load();
    });
    el("layout").addEventListener("click", event => {
        const value = event.target.closest("button")?.dataset.layout;
        if (!value) return;
        layout = value;
        select("layout", "layout", layout);
        render();
    });
    el("interval").addEventListener("click", event => {
        const value = event.target.closest("button")?.dataset.interval;
        if (Object.hasOwn(intervals, value) && detailCoin) void showChart(value);
    });
    el("sort").addEventListener("change", render);
    more.addEventListener("click", () => void load(page + 1));
    refresh.addEventListener("click", () => void load());
    el("close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
        if (dialog.open) return;
        clearTimeout(chartTimer);
        controller?.abort();
        detailCoin = undefined;
        if (/^#memecoin-0x[0-9a-f]{40}$/i.test(location.hash)) {
            history.replaceState(null, "", "#memecoins");
        }
    });
    chart.addEventListener("pointermove", event => {
        if (!candles.length) return;
        const rect = chart.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width * chart.width;
        const index = Math.floor((x - 15) / ((chart.width - 114) / candles.length));
        if (index >= 0 && index < candles.length && index !== hovered) {
            hovered = index;
            showCandle(index);
        }
    });
    chart.addEventListener("pointerleave", () => {
        hovered = -1;
        if (candles.length) showCandle();
    });
    document.addEventListener("visibilitychange", () => {
        if (!dialog.open) return;
        if (document.hidden) {
            clearTimeout(chartTimer);
            controller?.abort();
        } else {
            void showChart(interval, true);
        }
    });

    function route() {
        const address = /^#memecoin-(0x[0-9a-f]{40})$/i.exec(location.hash)?.[1]?.toLowerCase();
        if (view.hidden && dialog.open) dialog.close();
        if (address && !/^0x0+$/.test(address) && detailCoin?.address !== address) {
            openToken(coins.find(coin => coin.address === address) || { address });
        }
        start();
    }
    window.addEventListener("hashchange", () => queueMicrotask(route));
    route();
}
