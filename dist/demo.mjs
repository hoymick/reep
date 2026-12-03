/** A self-running, example-only walkthrough of a dinner split. Nothing here touches a wallet or the chain. */
export function mountDemo(root) {
    if (!root) return;
    const steps = [...root.querySelectorAll(".demo-step")];
    const dots = root.querySelector(".demo-dots");
    const play = root.querySelector("#demo-play");
    let index = 0;
    let timer;
    let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;

    steps.forEach((step, i) => {
        const title = document.createElement("h2");
        title.textContent = (i + 1) + ". " + step.dataset.title;
        step.prepend(title);
        const item = document.createElement("li");
        const dot = document.createElement("button");
        dot.type = "button";
        dot.setAttribute("aria-label", "Step " + (i + 1) + ": " + step.dataset.title);
        dot.addEventListener("click", () => { show(i); restart(); });
        item.append(dot);
        dots.append(item);
    });

    function show(i) {
        index = (i + steps.length) % steps.length;
        steps.forEach((step, n) => { step.hidden = n !== index; });
        [...dots.querySelectorAll("button")].forEach((dot, n) => {
            if (n === index) dot.setAttribute("aria-current", "step"); else dot.removeAttribute("aria-current");
        });
        root.querySelector("#demo-next").textContent = index === steps.length - 1 ? "Start again" : "Next";
    }
    function restart() {
        clearTimeout(timer);
        if (playing && location.hash === "#demo") timer = setTimeout(() => { show(index + 1); restart(); }, 9000);
        play.textContent = playing ? "Pause" : "Play";
    }
    root.querySelector("#demo-next").addEventListener("click", () => { show(index + 1); restart(); });
    root.querySelector("#demo-back").addEventListener("click", () => { show(index - 1); restart(); });
    play.addEventListener("click", () => { playing = !playing; restart(); });
    window.addEventListener("hashchange", () => { if (location.hash === "#demo") show(0); restart(); });
    show(0);
    restart();
}
