import { ADDRESS } from "./chain.mjs";

const marketOrigin = "https://api.geckoterminal.com/api/v2/networks/bsc/";
export const poolIdentifier = /^0x(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const money = new Intl.NumberFormat("en-US", {
    style:"currency", currency:"USD", maximumSignificantDigits: 6
});
const percent = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2, signDisplay:"exceptZero"});

export async function marketRead(path, signal = AbortSignal.timeout(9000)) {
    const response = await fetch(marketOrigin + path, {signal});
    if (!response.ok) throw Object.assign(Error("GeckoTerminal data is temporarily unavailable."), { status: response.status });
    return (await response.json()).data;
}

const intervals = [
    { path: "hour", aggregate: 1, seconds: 3600, label: "Hourly" },
    { path: "minute", aggregate: 15, seconds: 900, label: "15-minute" },
    { path: "minute", aggregate: 1, seconds: 60, label: "1-minute" }
];

function chartPoints(rows) {
    const points = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
        if (Array.isArray(row) && Number.isSafeInteger(row[0]) && row[0] >= 0
            && row[0] <= Date.now() / 1000 && Number.isFinite(row[4]) && row[4] > 0) points.set(row[0], row[4]);
    }
    return [...points].sort(([a], [b]) => a - b);
}

export async function loadPoolChart(pool, token = "base", read = marketRead) {
    if (!poolIdentifier.test(pool) || (token !== "base" && !ADDRESS.test(token))) throw Error("Invalid pool or token.");
    let fallback;
    let loaded = false;
    for (const interval of intervals) {
        try {
            const result = await read("pools/" + pool + "/ohlcv/" + interval.path +
                "?" + new URLSearchParams({ aggregate: interval.aggregate, limit: 120, currency: "usd", token }));
            loaded = true;
            const rows = result?.attributes?.ohlcv_list;
            const points = chartPoints(rows);
            if (!points.length) continue;
            const series = { interval, points, indicators: interval.path === "hour" ? hourlyIndicators(rows) : null };
            if (points.length > 1) return series;
            fallback ??= series;
        } catch (error) {
            if (error.status === 429) {
                if (fallback) return fallback;
                throw error;
            }
        }
    }
    if (!loaded) throw Error("GeckoTerminal chart data is temporarily unavailable.");
    return fallback;
}

function numberText(value, formatter, suffix = "") {
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "Unavailable";
    return formatter.format(Number(value)) + suffix;
}

export function hourlyIndicators(rows, now = Date.now() / 1000) {
    const unique = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
        if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) || row[0] < 0 || row[0] + 3600 > now) continue;
        const [,,high,low,close] = row;
        if (![high, low, close].every(value => Number.isFinite(value) && value > 0) || low > close || high < close) continue;
        unique.set(row[0], {time: row[0], high, low, close});
    }
    const candles = [...unique.values()].sort((a, b) => a.time - b.time);
    const closes = candles.map(candle => candle.close);
    const ema = period => {
        if (closes.length < period) return null;
        const seed = closes.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
        return closes.slice(period).reduce((average, price) => average + (price - average) * 2 / (period + 1), seed);
    };

    let gain = 0;
    let loss = 0;
    for (let index = 1; index < closes.length; index++) {
        const delta = closes[index] - closes[index - 1];
        const up = Math.max(delta, 0);
        const down = Math.max(-delta, 0);
        if (index <= 14) {
            gain += up / 14;
            loss += down / 14;
        } else {
            gain = (gain * 13 + up) / 14;
            loss = (loss * 13 + down) / 14;
        }
    }
    const rsi = closes.length < 15 ? null : loss === 0 ? gain === 0 ? 50 : 100 : 100 - 100 / (1 + gain / loss);
    const prior = candles.slice(-21, -1);
    return {
        points: candles.map(({time, close}) => [time, close]),
        ema20: ema(20),
        ema50: ema(50),
        rsi,
        support: prior.length === 20 ? Math.min(...prior.map(candle => candle.low)) : null,
        resistance: prior.length === 20 ? Math.max(...prior.map(candle => candle.high)) : null
    };
}

function drawChart(canvas, points) {
    const context = canvas.getContext("2d");
    const {width, height} = canvas;
    const pad = 24;
    const closes = points.map(([,close]) => close);
    const low = Math.min(...closes);
    const high = Math.max(...closes);
    if (!context) return;
    context.clearRect(0, 0, width, height);
    context.strokeStyle = "#6e785b";
    context.lineWidth = 1;
    for (let row = 0; row <= 4; row++) {
        const y = pad + row * (height - pad * 2) / 4;
        context.beginPath();
        context.moveTo(pad, y);
        context.lineTo(width-pad, y);
        context.stroke();
    }
    context.strokeStyle = document.documentElement.dataset.theme === "dark" ? "#b8ff39" : "#3f6505";
    context.lineWidth = 4;
    context.lineJoin = "round";
    context.beginPath();
    const start = points[0][0];
    const span = points.at(-1)[0] - start;
    points.forEach(([time,close], index) => {
        const x = pad + (time - start) * (width - pad * 2) / (span || 1);
        const scale = high === low ? .5 : (high - close) / (high - low);
        const y = pad + scale * (height - pad * 2);
        if (index === 0) context.moveTo(x,y);
        else context.lineTo(x,y);
    });
    context.stroke();
    if (points.length === 1) {
        context.fillStyle = context.strokeStyle;
        context.beginPath();
        context.arc(pad, height / 2, 4, 0, 2 * Math.PI);
        context.fill();
    }
}

export function mountMarketTools() {
    const byId = id => document.getElementById(id);
    const list = byId("market-pools");
    const status = byId("market-status");
    const chartStatus = byId("market-chart-status");
    const chart = byId("market-chart");
    const trending = byId("market-trending");
    const search = byId("market-search");
    const submit = search.querySelector("button");
    let chartRevision = 0;
    let poolRevision = 0;
    const explorer = byId("market-explorer");
    const indicators = document.createElement("p");
    indicators.className = "numeric";
    chartStatus.after(indicators);
    const gainers = document.createElement("button");
    gainers.type = "button";
    gainers.className = trending.className;
    gainers.textContent = "24h gainers";
    trending.after(gainers);

    function append(parent, tag, label) {
        const node = document.createElement(tag);
        node.textContent = label;
        parent.append(node);
        return node;
    }

    function resetChart(title, text) {
        byId("market-chart-title").textContent = title;
        chart.hidden = true;
        indicators.textContent = "";
        chartStatus.textContent = text;
        explorer.hidden = true;
    }

    async function showPool(pool, token) {
        const revision = ++chartRevision;
        resetChart(pool.name || "Pool chart", "Loading USD price history…");
        explorer.textContent = "Open pool on GeckoTerminal";
        explorer.href = "https://www.geckoterminal.com/bsc/pools/" + pool.address;
        explorer.hidden = false;
        try {
            const series = await loadPoolChart(pool.address, token);
            if (revision !== chartRevision) return;
            if (!series) {
                chartStatus.textContent = "GeckoTerminal has not indexed price history for this pool yet.";
                return;
            }
            const { points, interval, indicators: levels } = series;
            drawChart(chart, points);
            chart.hidden = false;
            const [time, close] = points.at(-1);
            const pending = time + interval.seconds > Date.now() / 1000;
            chartStatus.textContent = interval.label + " USD price · " + money.format(close) +
                " · " + new Date(time * 1000).toLocaleString() +
                (pending ? " · Current candle in progress" : "") + (points.length === 1 ? " · One candle available" : "");
            if (levels) {
                const { ema20, ema50, rsi, support, resistance } = levels;
                indicators.textContent = "Completed hourly candles · EMA 20 " + numberText(ema20,money) +
                    " · EMA 50 " + numberText(ema50,money) +
                    " · RSI 14 " + numberText(rsi,new Intl.NumberFormat("en-US",{maximumFractionDigits: 1})) +
                    " · Prior 20-candle range " + numberText(support,money) + " to " + numberText(resistance,money);
            }
        } catch {
            if (revision === chartRevision) chartStatus.textContent = "Price history is temporarily unavailable. Try another pool or open GeckoTerminal.";
        }
    }

    async function loadPools(path, { onlyGainers = false, token = "base" } = {}) {
        const revision = ++poolRevision;
        ++chartRevision;
        resetChart("Pool chart", "Choose a pool to view its price history.");
        gainers.disabled = trending.disabled = submit.disabled = true;
        status.textContent = "Loading pool data…";
        list.replaceChildren();
        try {
            const data = await marketRead(path);
            if (revision !== poolRevision) return;
            if (!Array.isArray(data)) throw Error("Invalid pool data.");
            const pools = data.filter(item => poolIdentifier.test(item?.attributes?.address ?? ""));
            const change = item => Number(item.attributes.price_change_percentage?.h24);
            const displayed = onlyGainers
                ? pools.filter(item => Number.isFinite(change(item)) && change(item) > 0).sort((a,b) => change(b) - change(a))
                : pools;
            for (const item of displayed.slice(0,12)) {
                const pool = item.attributes;
                const quoteSide = item.relationships?.quote_token?.data?.id?.toLowerCase() === "bsc_" + token;
                const row = append(list,"article","");
                row.className = "watch-row";
                append(row,"h3",pool.name || pool.address);
                const metrics = append(row,"p", (token === "base" ? "Base price " : "Token price ")
                    + numberText(quoteSide ? pool.quote_token_price_usd : pool.base_token_price_usd,money)
                    + (quoteSide ? "" : " · 24h " + numberText(pool.price_change_percentage?.h24,percent,"%"))
                    + " · Pool liquidity " + numberText(pool.reserve_in_usd,money));
                metrics.className = "numeric";
                const button = append(row,"button","View price chart");
                button.type = "button";
                button.className = "secondary";
                button.addEventListener("click", () => showPool(pool, token));
            }
            const scope = onlyGainers ? "Positive 24h change among the trending BNB Chain pools returned by GeckoTerminal. " : "";
            if (displayed.length) {
                status.textContent = scope + "Fetched " + new Date().toLocaleTimeString() + ". Prices are pool data, not executable quotes.";
                if (token !== "base") void showPool(displayed[0].attributes, token);
            } else if (token !== "base") {
                showUnindexedToken(token);
            } else {
                status.textContent = onlyGainers ? "No positive 24h changes in the trending pools returned." : "No pools were returned.";
            }
        } catch (error) {
            if (revision !== poolRevision) return;
            if (error.status === 404 && token !== "base") showUnindexedToken(token);
            else status.textContent = "Market data is unavailable. Try again or open GeckoTerminal.";
        } finally {
            if (revision === poolRevision) gainers.disabled = trending.disabled = submit.disabled = false;
        }
    }

    function showUnindexedToken(token) {
        status.textContent = "GeckoTerminal has no indexed DEX pool for this token.";
        chartStatus.textContent = "For new Four.meme launches, check the bonding-curve chart on Four.meme.";
        explorer.textContent = "Open token on GeckoTerminal";
        explorer.href = "https://www.geckoterminal.com/bsc/tokens/" + token;
        explorer.hidden = false;
        const launchpad = append(list, "a", "Check token on Four.meme");
        launchpad.href = "https://four.meme/token/" + token;
        launchpad.target = "_blank";
        launchpad.rel = "noopener noreferrer";
    }

    gainers.addEventListener("click", () => loadPools("trending_pools", { onlyGainers: true }));
    trending.addEventListener("click", () => loadPools("trending_pools"));
    search.addEventListener("submit", event => {
        event.preventDefault();
        const address = byId("market-address").value.trim().toLowerCase();
        if (!ADDRESS.test(address)) {
            status.textContent = "Enter a valid BNB Chain token contract address.";
            return;
        }
        loadPools("tokens/" + address + "/pools", { token: address });
    });
}
