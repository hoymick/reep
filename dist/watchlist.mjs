import { ADDRESS, formatBNB, rpc } from "./chain.mjs";

export function mountWatchlist() {
    const key = "reep.watchlist.v1";
    const el = id => document.getElementById("watch-" + id);
    const report = message => { el("status").textContent = message; };
    let entries = [];
    try {
        const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (Array.isArray(saved)) {
            entries = saved.filter(item => item && (item.kind === "wallet" || item.kind === "token")
                && typeof item.address === "string" && ADDRESS.test(item.address)).slice(0, 25);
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

    function render() {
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
            const value = element("p", "Check to load current chain data.");
            value.setAttribute("role", "status");
            const check = element("button", entry.kind === "wallet" ? "Check BNB balance" : "Check token contract");
            check.className = "secondary";
            check.addEventListener("click", async () => {
                check.disabled = true;
                value.textContent = "Checking BNB Smart Chain…";
                try {
                    if (entry.kind === "wallet") {
                        const balance = await rpc("eth_getBalance", [entry.address, "latest"]);
                        value.textContent = formatBNB(balance) + " BNB";
                    } else {
                        const code = await rpc("eth_getCode", [entry.address, "latest"]);
                        if (code === "0x") {
                            value.textContent = "No contract bytecode at this address.";
                        } else {
                            const supply = await rpc("eth_call", [{to: entry.address, data: "0x18160ddd"}, "latest"]);
                            value.textContent = /^0x[0-9a-f]{64}$/i.test(supply)
                                ? "Contract returned total supply: " + BigInt(supply).toString() + " base units. This check does not assess token safety."
                                : "Contract present. Standard total supply response unavailable.";
                        }
                    }
                } catch {
                    value.textContent = "Chain data is unavailable. Try again later or use BscScan.";
                } finally {
                    check.disabled = false;
                }
            });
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
