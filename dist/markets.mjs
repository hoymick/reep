import { ADDRESS } from "./chain.mjs";

const marketOrigin = "https://api.geckoterminal.com/api/v2/networks/bsc/";
const money = new Intl.NumberFormat("en-US", {
    style:"currency", currency:"USD", maximumSignificantDigits: 6
});
const percent = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2, signDisplay:"exceptZero"});

async function marketRead(path) {
    const response = await fetch(marketOrigin + path, {signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw Error("GeckoTerminal data is temporarily unavailable.");
    return (await response.json()).data;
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

    async function showPool(pool) {
        const revision = ++chartRevision;
        byId("market-chart-title").textContent = pool.name || "Pool chart";
        chart.hidden = true;
        indicators.textContent = "";
        chartStatus.textContent = "Loading hourly USD prices…";
        try {
            const data = await marketRead("pools/" + pool.address + "/ohlcv/hour?limit=120&currency=usd&token=base");
            if (revision !== chartRevision) return;
            const {points, ema20, ema50, rsi, support, resistance} = hourlyIndicators(data?.attributes?.ohlcv_list);
            if (points.length < 2) {
                chartStatus.textContent = "This pool has insufficient completed hourly prices.";
                return;
            }
            chart.hidden = false;
            drawChart(chart, points);
            const [time,close] = points.at(-1);
            chartStatus.textContent = "Last completed hourly close: " + money.format(close) + " · " + new Date((time+3600)*1000).toLocaleString();
            indicators.textContent = "EMA 20 " + numberText(ema20,money) + " · EMA 50 " + numberText(ema50,money)
                + " · RSI 14 " + numberText(rsi,new Intl.NumberFormat("en-US",{maximumFractionDigits: 1}))
                + " · Prior 20-candle range " + numberText(support,money) + " to " + numberText(resistance,money);
        } catch {
            if (revision === chartRevision) chartStatus.textContent = "Hourly prices are unavailable for this pool.";
        }
    }

    async function loadPools(path, onlyGainers = false) {
        gainers.disabled = trending.disabled = submit.disabled = true;
        status.textContent = "Loading pool data…";
        list.replaceChildren();
        try {
            const data = await marketRead(path);
            if (!Array.isArray(data)) throw Error("Invalid pool data.");
            const pools = data.map(item => item.attributes).filter(pool => ADDRESS.test(pool?.address ?? ""));
            const change = pool => Number(pool.price_change_percentage?.h24);
            const displayed = onlyGainers
                ? pools.filter(pool => Number.isFinite(change(pool)) && change(pool) > 0).sort((a,b) => change(b) - change(a))
                : pools;
            for (const pool of displayed.slice(0,12)) {
                const row = append(list,"article","");
                row.className = "watch-row";
                append(row,"h3",pool.name || pool.address);
                const metrics = append(row,"p", "Base price " + numberText(pool.base_token_price_usd,money)
                    + " · 24h " + numberText(pool.price_change_percentage?.h24,percent,"%")
                    + " · Pool liquidity " + numberText(pool.reserve_in_usd,money));
                metrics.className = "numeric";
                const button = append(row,"button","View hourly chart");
                button.className = "secondary";
                button.addEventListener("click", () => showPool(pool));
            }
            const scope = onlyGainers ? "Positive 24h change among the trending BNB Chain pools returned by GeckoTerminal. " : "";
            status.textContent = displayed.length ? scope + "Fetched " + new Date().toLocaleTimeString() + ". Prices are pool data, not executable quotes."
                : onlyGainers ? "No positive 24h changes in the trending pools returned." : "No pools were returned.";
        } catch {
            status.textContent = "Market data is unavailable. Try again or open GeckoTerminal.";
        } finally {
            gainers.disabled = trending.disabled = submit.disabled = false;
        }
    }

    gainers.addEventListener("click", () => loadPools("trending_pools", true));
    trending.addEventListener("click", () => loadPools("trending_pools"));
    search.addEventListener("submit", event => {
        event.preventDefault();
        const address = byId("market-address").value.trim();
        if (!ADDRESS.test(address)) {
            status.textContent = "Enter a valid BNB Chain token contract address.";
            return;
        }
        loadPools("tokens/" + address + "/pools");
    });
}
