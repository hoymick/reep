const KEY = "reep.start.v1";
const DEVMODE = "reep.ready.devmode.v1";

/** Remembers the ticks on the Start here checklist in this browser. Developer Mode is shared with the Get ready list. */
export function mountStart(root) {
    if (!root) return;
    const boxes = [...root.querySelectorAll("input[data-start]")];
    const progress = root.querySelector("#start-progress");
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* Storage unavailable. */ }
    function devMode() { try { return localStorage.getItem(DEVMODE) === "1"; } catch { return false; } }
    function render() {
        for (const box of boxes) box.checked = box.dataset.start === "devmode" ? devMode() : saved[box.dataset.start] === true;
        const done = boxes.filter(box => box.checked).length;
        progress.textContent = done === boxes.length ? "✓ All done. You’re ready to use REEP." : done + " of " + boxes.length + " steps done.";
    }
    for (const box of boxes) box.addEventListener("change", () => {
        try {
            if (box.dataset.start === "devmode") localStorage.setItem(DEVMODE, box.checked ? "1" : "0");
            else { saved[box.dataset.start] = box.checked; localStorage.setItem(KEY, JSON.stringify(saved)); }
        } catch { /* Storage unavailable. */ }
        render();
    });
    window.addEventListener("hashchange", () => { if (location.hash === "#walkthrough") render(); });
    render();
}
