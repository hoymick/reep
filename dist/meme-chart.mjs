const marketOrigin = "https://api.geckoterminal.com/api/v2/networks/bsc/";
const poolIdentifier = /^0x(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
async function marketRead(path, signal = AbortSignal.timeout(9000)) {
    const response = await fetch(marketOrigin + path, {signal});
    if (!response.ok) throw Object.assign(Error("GeckoTerminal data is temporarily unavailable."), { status: response.status });
    return (await response.json()).data;
}

export const intervals = {
    "1m": ["minute", 1, 60],
    "5m": ["minute", 5, 300],
    "1h": ["hour", 1, 3600],
    "1d": ["day", 1, 86400]
};

export async function findTokenPool(address, signal) {
    const pools = await marketRead("tokens/" + address + "/pools", signal);
    return (Array.isArray(pools) ? pools : []).find(({ attributes, relationships }) =>
        poolIdentifier.test(attributes?.address ?? "") &&
        [relationships?.base_token?.data?.id, relationships?.quote_token?.data?.id]
            .some(id => id?.toLowerCase() === "bsc_" + address));
}

export async function loadCandles(pool, token, interval, signal) {
    const [unit, aggregate] = intervals[interval];
    const data = await marketRead("pools/" + pool + "/ohlcv/" + unit + "?" +
        new URLSearchParams({ aggregate, limit: 72, currency: "usd", token }), signal);
    const rows = data?.attributes?.ohlcv_list;
    const valid = (Array.isArray(rows) ? rows : []).filter(row => {
        if (!Array.isArray(row)) return false;
        const [time, open, high, low, close] = row;
        return Number.isSafeInteger(time) && time > 0 && time <= Date.now() / 1000 &&
            [open, high, low, close].every(value => Number.isFinite(value) && value > 0) &&
            high >= Math.max(open, close) && low <= Math.min(open, close);
    });
    return [...new Map(valid.map(row => [row[0], row])).values()].sort(([a], [b]) => a - b);
}

export function plotCandles(canvas, candles, currency, selected = -1) {
    const context = canvas.getContext("2d");
    const { width, height } = canvas;
    const styles = getComputedStyle(canvas);
    const colors = ["--meme-up", "--meme-down", "--muted", "--rule"].map(name => styles.getPropertyValue(name).trim());
    const [up, down, text, grid] = colors;
    const plotWidth = width - 114;
    const left = 15;
    const top = 16;
    const bottom = height - 95;
    const volumeBottom = height - 24;
    const low = Math.min(...candles.map(row => row[3]));
    const high = Math.max(...candles.map(row => row[2]));
    const padding = (high - low || high * .1) * .075;
    const range = high - low + padding * 2;
    const maxVolume = Math.max(0, ...candles.map(row => Number.isFinite(row[5]) && row[5] > 0 ? row[5] : 0));
    const step = plotWidth / candles.length;
    const bar = Math.max(2, Math.min(18, step * .65));
    const x = index => left + step * (index + .5);
    const y = price => top + (high + padding - price) / range * (bottom - top);
    context.clearRect(0, 0, width, height);
    context.font = "14px " + styles.getPropertyValue("--numbers").trim();
    for (let row = 0; row <= 4; row++) {
        const line = top + row * (bottom - top) / 4;
        context.fillStyle = grid;
        context.fillRect(left, line, plotWidth, 1);
        context.fillStyle = text;
        context.fillText(currency(high + padding - range * row / 4), left + plotWidth + 7, line + 4, 90);
    }
    candles.forEach(([, open, high, low, close, volume], index) => {
        const position = x(index);
        context.fillStyle = close >= open ? up : down;
        context.fillRect(position - .5, y(high), 1, Math.max(1, y(low) - y(high)));
        context.fillRect(position - bar / 2, Math.min(y(open), y(close)), bar, Math.max(2, Math.abs(y(open) - y(close))));
        if (maxVolume && Number.isFinite(volume) && volume > 0) {
            const size = volume / maxVolume * 55;
            context.globalAlpha = .32;
            context.fillRect(position - bar / 2, volumeBottom - size, bar, size);
            context.globalAlpha = 1;
        }
    });
    const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    context.fillStyle = text;
    context.fillText(date.format(candles[0][0] * 1000), left, height - 5);
    if (candles.length > 1) {
        const end = date.format(candles.at(-1)[0] * 1000);
        context.fillText(end, left + plotWidth - context.measureText(end).width, height - 5);
    }
    if (selected >= 0) {
        const [ , open, , , close] = candles[selected];
        const priceY = y(close);
        context.fillStyle = close >= open ? up : down;
        context.globalAlpha = .5;
        context.fillRect(left, priceY, plotWidth, 1);
        context.fillRect(x(selected), top, 1, volumeBottom - top);
        context.globalAlpha = 1;
        context.fillText(currency(close), left + plotWidth + 7, priceY - 4, 90);
    }
}
