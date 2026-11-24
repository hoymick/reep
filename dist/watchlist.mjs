import { ADDRESS, formatBNB, rpc } from "./chain.mjs";

export function mountWatchlist() {
    const key = "reep.watchlist.v1";
    const el = id => document.getElementById("watch-" + id);
    const report = message => { el("status").textContent = message; };
    let entries = [];
    let checking = false;
    const values = new Map();
    const refreshing = new Set();
    const auto = document.createElement("input");
    auto.type = "checkbox";
    const autoLabel = document.createElement("label");
    autoLabel.append(auto, " Check for changes every minute while REEP is open and visible");
    el("entries").before(autoLabel);
    try {
        const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (Array.isArray(saved)) {
            entries = saved.filter(item => item && (item.kind === "wallet" || item.kind === "token")
                && typeof item.address === "string" && ADDRESS.test(item.address)).slice(0, 25).map(({kind, address, sample}) => ({
                kind, address: address.toLowerCase(),
                sample: sample && typeof sample.raw === "string" && /^\d{1,78}$/.test(sample.raw)
                    && Number.isFinite(sample.time)
                    ? {raw: sample.raw, time: sample.time,
                        change: typeof sample.change === "string" ? sample.change.slice(0,96) : undefined}
                    : undefined
            }));
        }
    } catch {
        // The watchlist remains usable for the current page without storage.
    }

    function save() {
        try {
            localStorage.setItem(key, JSON.stringify(entries));
            report("Watchlist saved on this device.");
        } catch {
            report("Browser storage is unavailable. Changes last for this page only.");
        }
    }

    function element(tag, text) {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
    }

    function describe(entry, sample) {
        const latest = entry.kind === "wallet" ? formatBNB(sample.raw) + " BNB" : sample.raw + " base units of total supply";
        const checkedAt = new Date(sample.time).toLocaleTimeString();
        const change = sample.change ? " · Last observed change " + sample.change : "";
        return latest + " · Checked " + checkedAt + change;
    }

    async function refresh(entry) {
        const view = values.get(entry);
        if (!view || refreshing.has(entry)) return;
        refreshing.add(entry);
        view.check.disabled = true;
        view.value.textContent = "Checking BNB Smart Chain…";
        try {
            const result = entry.kind === "wallet"
                ? await rpc("eth_getBalance", [entry.address, "latest"])
                : await rpc("eth_call", [{to: entry.address, data: "0x18160ddd"}, "latest"]);
            const expected = entry.kind === "wallet" ? /^0x[0-9a-f]{1,64}$/i : /^0x[0-9a-f]{64}$/i;
            if (!expected.test(result ?? "")) throw Error("Standard chain data unavailable.");
            const raw = BigInt(result);
            const prior = entry.sample;
            let change = prior?.change;
            if (prior && raw !== BigInt(prior.raw)) {
                const delta = raw - BigInt(prior.raw);
                const magnitude = delta < 0n ? -delta : delta;
                change = (delta < 0n ? "−" : "+") + (entry.kind === "wallet" ? formatBNB(magnitude) + " BNB" : magnitude + " base units");
            }
            if (!entries.includes(entry)) return;
            entry.sample = {raw: raw.toString(), time: Date.now(), change};
            const current = values.get(entry);
            if (current) current.value.textContent = describe(entry, entry.sample);
            try { localStorage.setItem(key, JSON.stringify(entries)); } catch {}
        } catch {
            const current = values.get(entry);
            if (current) current.value.textContent = entry.sample
                ? describe(entry, entry.sample) + " · Latest check unavailable"
                : "Chain data is unavailable. Try again later or use BscScan.";
        } finally {
            refreshing.delete(entry);
            const current = values.get(entry);
            if (current) current.check.disabled = false;
        }
    }

    async function refreshVisible() {
        if (!auto.checked || document.hidden || checking) return;
        checking = true;
        try {
            const watched = [...entries];
            for (let index = 0; index < watched.length && auto.checked && !document.hidden; index += 4) {
                await Promise.all(watched.slice(index, index + 4).map(refresh));
            }
        } finally {
            checking = false;
        }
    }

    auto.addEventListener("change", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    setInterval(refreshVisible, 60000);

    function render() {
        values.clear();
        const list = el("entries");
        list.replaceChildren(element("h2", "Saved addresses"));
        if (!entries.length) list.append(element("p", "No addresses saved."));
        for (const entry of entries) {
            const row = element("article", "");
            row.className = "watch-row";
            const address = element("a", entry.address);
            address.className = "numeric";
            address.href = "https://bscscan.com/" + (entry.kind === "wallet" ? "address/" : "token/") + entry.address;
            address.target = "_blank";
            address.rel = "noopener noreferrer";
            const value = element("p", entry.sample ? describe(entry, entry.sample) : "Check to load current chain data.");
            value.setAttribute("role", "status");
            const check = element("button", entry.kind === "wallet" ? "Check BNB balance" : "Check token contract");
            check.className = "secondary";
            check.disabled = refreshing.has(entry);
            values.set(entry, {value, check});
            check.addEventListener("click", () => refresh(entry));
            const remove = element("button", "Remove");
            remove.className = "quiet";
            remove.addEventListener("click", () => {
                entries = entries.filter(item => item !== entry);
                save();
                render();
            });
            const actions = element("div", "");
            actions.className = "chain-actions";
            actions.append(check, remove);
            row.append(element("h3", entry.kind === "wallet" ? "Wallet" : "Token"), address, value, actions);
            list.append(row);
        }
    }

    el("form").addEventListener("submit", event => {
        event.preventDefault();
        const address = el("address").value.trim().toLowerCase();
        const kind = el("kind").value;
        if (!ADDRESS.test(address) || !["wallet", "token"].includes(kind)) return report("Enter a valid public address.");
        if (entries.some(item => item.address === address && item.kind === kind)) return report("This address is already saved.");
        if (entries.length >= 25) return report("Remove an address before adding another.");
        entries.push({address, kind});
        el("address").value = "";
        save();
        render();
    });
    render();
}
