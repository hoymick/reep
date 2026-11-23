import { ADDRESS, rpc } from "./chain.mjs";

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
        chartStatus.textContent = "Loading hourly USD prices…";
        try {
            const data = await marketRead("pools/" + pool.address + "/ohlcv/hour?limit=48&currency=usd&token=base");
            if (revision !== chartRevision) return;
            const raw = data?.attributes?.ohlcv_list ?? [];
            const now = Date.now()/1000;
            const points = raw.filter(row => Array.isArray(row) && Number.isFinite(row[0]) && row[0]+3600<=now
                && Number.isFinite(row[4]) && row[4]>=0).map(row => [row[0],row[4]]).sort((a,b) => a[0]-b[0]);
            if (points.length < 2) {
                chartStatus.textContent = "This pool has insufficient completed hourly prices.";
                return;
            }
            chart.hidden = false;
            drawChart(chart, points);
            const [time,close] = points.at(-1);
            chartStatus.textContent = "Last completed hourly close: " + money.format(close) + " · " + new Date((time+3600)*1000).toLocaleString();
        } catch {
            if (revision === chartRevision) chartStatus.textContent = "Hourly prices are unavailable for this pool.";
        }
    }

    async function loadPools(path) {
        trending.disabled = submit.disabled = true;
        status.textContent = "Loading pool data…";
        list.replaceChildren();
        try {
            const data = await marketRead(path);
            if (!Array.isArray(data)) throw Error("Invalid pool data.");
            const pools = data.map(item => item.attributes).filter(pool => ADDRESS.test(pool?.address ?? "")).slice(0,12);
            for (const pool of pools) {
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
            status.textContent = pools.length ? "Fetched " + new Date().toLocaleTimeString() + ". Prices are pool data, not executable quotes." : "No pools were returned.";
        } catch {
            status.textContent = "Market data is unavailable. Try again or open GeckoTerminal.";
        } finally {
            trending.disabled = submit.disabled = false;
        }
    }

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

    const check = byId("research-checks");
    const riskStatus = byId("research-status");
    const riskList = byId("research-results");
    check.addEventListener("click", async () => {
        const address = byId("contract-address").value.trim();
        if (!ADDRESS.test(address)) {
            riskStatus.textContent = "Enter a valid BNB Chain contract address.";
            return;
        }
        check.disabled = true;
        riskList.replaceChildren();
        riskStatus.textContent = "Checking contract evidence for " + address;
        const [code, owner, proxy] = await Promise.allSettled([
            rpc("eth_getCode", [address,"latest"]),
            rpc("eth_call", [{to:address,data:"0x8da5cb5b"},"latest"]),
            rpc("eth_getStorageAt", [address,"0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc","latest"])
        ]);
        const addressResult = result => result.status === "fulfilled" && /^0x0{24}[a-f0-9]{40}$/i.test(result.value)
            ? "0x" + result.value.slice(-40) : null;
        const ownerAddress = addressResult(owner);
        const implementation = addressResult(proxy);
        append(riskList,"li",code.status === "fulfilled" ? code.value === "0x" ? "No deployed bytecode found." : "Deployed bytecode found." : "Bytecode unavailable.");
        append(riskList,"li",ownerAddress ? "owner() returned " + ownerAddress : "Standard owner() evidence unavailable.");
        append(riskList,"li",!implementation ? "EIP-1967 implementation slot evidence unavailable."
            : /^0x0+$/i.test(implementation) ? "Standard implementation slot is zero. Other proxy types remain possible."
            : "EIP-1967 implementation slot points to " + implementation);
        append(riskList,"li","Liquidity locks, sellability, taxes, and hidden privileges are not assessed here.");
        riskStatus.textContent = "On-chain screening for " + address + ". This is not a safety verdict.";
        check.disabled = false;
    });
}
