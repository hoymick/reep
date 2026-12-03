import { messagesRequest } from "./messages.mjs";

const KEY = "reep.ready.devmode.v1";

/** A one-time "Get ready" list on Request payment: Developer Mode on (ticked by the user), inbox open (checked live). */
export function mountReady(root) {
    if (!root) return;
    const devMode = root.querySelector("#ready-devmode");
    const inbox = root.querySelector("#ready-inbox");
    const done = root.querySelector("#ready-done");
    const list = root.querySelector("#ready-list");
    try { devMode.checked = localStorage.getItem(KEY) === "1"; } catch { /* Storage unavailable. */ }

    function update() {
        const ready = devMode.checked && inbox.dataset.ok === "1";
        list.hidden = ready;
        done.hidden = !ready;
    }
    devMode.addEventListener("change", () => {
        try { localStorage.setItem(KEY, devMode.checked ? "1" : "0"); } catch { /* Storage unavailable. */ }
        update();
    });
    root.querySelector("#ready-show").addEventListener("click", () => { list.hidden = false; done.hidden = true; });

    async function checkInbox() {
        let ok = false;
        try { ok = Boolean((await messagesRequest("me", {})).profile); } catch { /* Not signed in. */ }
        inbox.dataset.ok = ok ? "1" : "0";
        inbox.textContent = ok ? "✓" : "";
        inbox.setAttribute("aria-label", ok ? "Done" : "Not done yet");
        update();
    }
    window.addEventListener("hashchange", () => {
        if (location.hash !== "#onchain") return;
        try { devMode.checked = localStorage.getItem(KEY) === "1"; } catch { /* Storage unavailable. */ }
        void checkInbox();
    });
    window.addEventListener("focus", () => { if (location.hash === "#onchain") void checkInbox(); });
    void checkInbox();
}
