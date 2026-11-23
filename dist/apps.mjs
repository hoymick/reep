const apps = [
    {id:"markets",name:"BNB Markets",category:"Research",description:"Read BNB Chain pool prices, liquidity and hourly charts.",href:"#markets"},
    {id:"swap",name:"PancakeSwap V2",category:"Trading",description:"Get a direct-pool quote and review a BNB-to-token swap in REEP.",href:"#swap"},
    {id:"watchlist",name:"Watchlist",category:"Research",description:"Track public wallets and token contracts on this device.",href:"#watchlist"},
    {id:"staking",name:"BNB Staking",category:"Staking",description:"Open the official BNB Chain site to review validators and staking terms.",href:"https://www.bnbchain.org/en/bnb-staking"},
    {id:"bscscan",name:"BscScan",category:"Explorer",description:"Explore transactions, blocks and verified contracts.",href:"https://bscscan.com/"},
    {id:"agent",name:"Agent ID",category:"Wallet",description:"Learn how Binance Wallet users can claim an Agent ID.",href:"https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf"}
];

export function mountAppCatalog() {
    const list = document.getElementById("app-catalog");
    const search = document.getElementById("app-search");
    const filter = document.getElementById("app-pinned-only");
    const status = document.getElementById("app-status");
    const key = "reep.app-pins.v1";
    let pins = new Set();
    try {
        const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (Array.isArray(stored)) pins = new Set(stored.filter(id => apps.some(app => app.id === id)));
    } catch { /* Pins are still available for the current session. */ }

    function append(parent, tag, text, className) {
        const node = document.createElement(tag);
        node.textContent = text;
        if (className) node.className = className;
        parent.append(node);
        return node;
    }

    function render() {
        const query = search.value.trim().toLowerCase();
        const visible = apps.filter(app => (!filter.checked || pins.has(app.id))
            && (app.name+" "+app.category+" "+app.description).toLowerCase().includes(query));
        visible.sort((a,b) => Number(pins.has(b.id)) - Number(pins.has(a.id)));
        list.replaceChildren();
        if (!visible.length) append(list,"p",filter.checked ? "No matching pinned apps." : "No matching apps.");
        for (const app of visible) {
            const card = append(list,"article","","panel resource");
            append(card,"span",app.category,"tag");
            append(card,"h2",app.name);
            append(card,"p",app.description);
            const actions = append(card,"div","","chain-actions");
            const open = append(actions,"a","Open "+app.name,"secondary");
            open.href = app.href;
            if (app.href.startsWith("https:")) {
                open.target = "_blank";
                open.rel = "noopener noreferrer";
            }
            const pin = append(actions,"button",pins.has(app.id) ? "Unpin "+app.name : "Pin "+app.name,"quiet");
            pin.type = "button";
            pin.dataset.app = app.id;
            pin.setAttribute("aria-pressed",String(pins.has(app.id)));
            pin.addEventListener("click",() => {
                if (pins.has(app.id)) pins.delete(app.id);
                else pins.add(app.id);
                let persisted = true;
                try { localStorage.setItem(key,JSON.stringify([...pins])); } catch { persisted = false; }
                render();
                (list.querySelector('button[data-app="'+app.id+'"]') ?? filter).focus();
                status.textContent = app.name + (pins.has(app.id) ? " pinned." : " unpinned.")
                    + (persisted ? "" : " This change lasts for the current page only.");
            });
        }
    }
    search.addEventListener("input",render);
    filter.addEventListener("change",render);
    render();
}
