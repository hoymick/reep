import { mountDeployment } from "./deploy.mjs";
import { mountMarketTools } from "./markets.mjs";
import { mountWatchlist } from "./watchlist.mjs";
import { mountOnchain } from "./onchain.mjs";
import { formatBNB, rpc } from "./chain.mjs";
import { AGENT_ID, BNB_RPC, balanceCall, answerQuestion, parseAmount, simulateSettlement } from "./flow.mjs";

const byId = id => document.getElementById(id);
const storageKey = "reep.demo.requests.v1";
const chat = byId("chat");
const draft = byId("draft");
const preview = byId("preview");
const identity = byId("identity");
const connect = byId("connect");
const wallet = window.ethereum;
let requests = [];
let draftAmount = null;
let paymentId = null;
let accountRevision = 0;

try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) {
        requests = saved.filter(item => item && typeof item.id === "string"
            && typeof item.amount === "string" && parseAmount(item.amount + " BNB") !== null
            && typeof item.paid === "boolean");
    }
} catch {
    // Demo remains available with in-memory state when browser storage is unavailable.
}

function saveRequests() {
    try {
        localStorage.setItem(storageKey, JSON.stringify(requests));
    } catch {
        byId("request-count").textContent += " · This session only";
    }
}

function element(tag, content, className) {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
}

function button(label, className, action) {
    const node = element("button", label, className);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
}

function message(text, user = false) {
    chat.append(element("p", text, user ? "message user" : "message"));
    chat.scrollTop = chat.scrollHeight;
}

function renderRequests() {
    const list = byId("requests");
    list.replaceChildren();
    const count = requests.length;
    byId("overview-count").textContent = count;
    byId("request-count").textContent = `${count} demo request${count === 1 ? "" : "s"}`;
    if (!count) {
        list.append(element("p", "Your requests will appear here after you confirm a draft.", "empty"));
        return;
    }
    for (const request of requests) {
        const details = element("div", "");
        details.append(element("strong", request.amount + " BNB"), element("p", request.paid ? "Paid in demo" : "Awaiting demo payment"));
        const row = element("div", "", "request");
        row.append(details);
        if (!request.paid) {
            row.append(button("Preview payment", "secondary", () => {
                paymentId = request.id;
                byId("preview-description").textContent = `Review the ${request.amount} BNB demo payment before simulating settlement.`;
                byId("payment-error").textContent = "";
                byId("verified").checked = true;
                preview.showModal();
            }));
        }
        list.append(row);
    }
}

function renderDraft() {
    draft.hidden = draftAmount === null;
    draft.replaceChildren();
    if (draft.hidden) return;
    const actions = element("div", "", "draft-actions");
    actions.append(
        button("Create demo request", "primary", () => {
            requests.unshift({ id: crypto.randomUUID(), amount: draftAmount, paid: false });
            draftAmount = null;
            renderDraft();
            renderRequests();
            saveRequests();
            message("Demo request created. Open Preview payment to try the Agent ID check.");
        }),
        button("Review on-chain", "secondary", () => {
            byId("chain-amount").value = draftAmount;
            location.hash = "onchain";
        }),
        button("Discard", "secondary", () => {
            draftAmount = null;
            renderDraft();
        })
    );
    draft.append(element("strong", draftAmount + " BNB"), element("p", "Draft · Payment requires an Agent ID"), actions);
}

byId("chat-form").addEventListener("submit", event => {
    event.preventDefault();
    const input = byId("prompt");
    const command = input.value.trim();
    if (!command) return;
    message(command, true);
    input.value = "";
    const amount = parseAmount(command);
    if (!amount) {
        message(answerQuestion(command));
        return;
    }
    draftAmount = amount;
    renderDraft();
    message("Your draft is ready. Review the amount and confirm to create a demo request.");
    if (!miniChat.hidden) {
        const link = element("a", "Review payment draft", "message-link");
        link.href = "#assistant";
        chat.lastElementChild.append(link);
        chat.scrollTop = chat.scrollHeight;
    }
});

byId("example").addEventListener("click", () => {
    byId("prompt").value = "Request 0.01 BNB";
    byId("prompt").focus();
});

byId("clear").addEventListener("click", () => {
    chat.replaceChildren();
    draftAmount = null;
    renderDraft();
    message("Ask me about REEP, Agent ID, or BNB Chain. You can also type “Request 0.01 BNB.”");
});

byId("pay").addEventListener("click", () => {
    const index = requests.findIndex(request => request.id === paymentId);
    if (index === -1) {
        byId("payment-error").textContent = "This demo request is no longer available.";
        return;
    }
    try {
        requests[index] = simulateSettlement(requests[index], byId("verified").checked);
        preview.close();
        renderRequests();
        saveRequests();
    } catch (error) {
        byId("payment-error").textContent = error.message;
    }
});

async function checkAccount(account) {
    const revision = ++accountRevision;
    connect.classList.toggle("numeric", Boolean(account));
    if (!account) {
        byId("connected-balance").hidden = true;
        connect.textContent = "Connect wallet";
        identity.textContent = "Connect a wallet to check its Agent ID on BNB Chain.";
        return;
    }
    connect.textContent = account.slice(0, 6) + "…" + account.slice(-4);
    identity.textContent = "Checking Agent ID on BNB Chain…";
    const balance = byId("connected-balance");
    balance.hidden = false;
    balance.textContent = "Checking BNB balance…";
    rpc("eth_getBalance", [account, "latest"]).then(value => {
        if (revision === accountRevision) balance.textContent = formatBNB(value) + " BNB";
    }).catch(() => {
        if (revision === accountRevision) balance.textContent = "BNB balance unavailable.";
    });
    try {
        const response = await fetch(BNB_RPC, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "eth_call",
                params: [{ to: AGENT_ID, data: balanceCall(account) }, "latest"]
            }),
            signal: AbortSignal.timeout(12000)
        });
        if (!response.ok) throw new Error("RPC unavailable");
        const { result } = await response.json();
        if (!/^0x[0-9a-f]{64}$/i.test(result ?? "")) throw new Error("Invalid Agent ID response");
        if (revision !== accountRevision) return;
        identity.textContent = BigInt(result) > 0n
            ? "This wallet holds an Agent ID on BNB Chain."
            : "This wallet does not hold an Agent ID on BNB Chain.";
    } catch {
        if (revision === accountRevision) identity.textContent = "Agent ID check unavailable. Select your wallet to retry.";
    }
}

connect.addEventListener("click", async () => {
    if (location.hash !== "#wallet") location.hash = "wallet";
    if (!wallet?.request) {
        identity.textContent = "Open REEP in a browser with a compatible wallet extension to check Agent ID.";
        return;
    }
    connect.disabled = true;
    try {
        const [account] = await wallet.request({ method: "eth_requestAccounts" });
        await checkAccount(account);
    } catch (error) {
        identity.textContent = error.code === 4001 ? "Wallet connection cancelled." : "Could not connect to your wallet.";
    } finally {
        connect.disabled = false;
    }
});

wallet?.on?.("accountsChanged", ([account]) => void checkAccount(account));
renderRequests();
byId("clear").click();

const miniChat = byId("mini-chat");
const miniToggle = byId("mini-toggle");
const chatPanel = byId("chat-panel");
const fullChatHome = chatPanel.parentElement;
const avatarInset = 12;
let avatarPosition;
let avatarDrag;
let suppressAvatarClick = false;

function clampPosition(value, size, viewport) {
    return Math.max(avatarInset, Math.min(value, viewport - size - avatarInset));
}

function placeMiniChat() {
    if (miniChat.hidden) return;
    const avatar = miniToggle.getBoundingClientRect();
    const { width, height } = miniChat.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const gap = 10;
    const preferredLeft = avatar.left - width - gap;
    const preferredRight = avatar.right + gap;
    let left = avatar.right - width;
    let top = avatar.top - height - gap;
    if (preferredLeft >= avatarInset || preferredRight + width <= viewportWidth - avatarInset) {
        left = preferredLeft >= avatarInset ? preferredLeft : preferredRight;
        top = avatar.bottom - height;
    } else if (top < avatarInset) {
        top = avatar.bottom + gap;
    }
    miniChat.style.left = clampPosition(left, width, viewportWidth) + "px";
    miniChat.style.top = clampPosition(top, height, viewportHeight) + "px";
    miniChat.style.right = "auto";
    miniChat.style.bottom = "auto";
}

function moveAvatar(x, y) {
    avatarPosition = {
        x: clampPosition(x, miniToggle.offsetWidth, document.documentElement.clientWidth),
        y: clampPosition(y, miniToggle.offsetHeight, document.documentElement.clientHeight)
    };
    miniToggle.style.left = avatarPosition.x + "px";
    miniToggle.style.top = avatarPosition.y + "px";
    miniToggle.style.right = "auto";
    miniToggle.style.bottom = "auto";
    placeMiniChat();
}

function setMiniChat(open, restoreFocus = false, focusInput = true) {
    miniChat.hidden = !open;
    miniToggle.hidden = location.hash === "#assistant";
    miniToggle.setAttribute("aria-expanded", String(open));
    if (open) {
        byId("mini-slot").append(chatPanel);
        placeMiniChat();
        chat.scrollTop = chat.scrollHeight;
        if (focusInput) byId("prompt").focus();
    } else {
        fullChatHome.prepend(chatPanel);
        if (restoreFocus) miniToggle.focus();
    }
}

miniToggle.addEventListener("click", event => {
    if (suppressAvatarClick && event.detail !== 0) return;
    setMiniChat(miniChat.hidden, !miniChat.hidden, event.pointerType !== "touch");
});
miniToggle.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressAvatarClick = false;
    const { left, top } = miniToggle.getBoundingClientRect();
    avatarDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top };
    miniToggle.setPointerCapture(event.pointerId);
});
miniToggle.addEventListener("pointermove", event => {
    if (avatarDrag?.id !== event.pointerId) return;
    const dx = event.clientX - avatarDrag.x;
    const dy = event.clientY - avatarDrag.y;
    if (!suppressAvatarClick && Math.hypot(dx, dy) < 5) return;
    suppressAvatarClick = true;
    miniToggle.classList.add("is-dragging");
    moveAvatar(avatarDrag.left + dx, avatarDrag.top + dy);
});
miniToggle.addEventListener("lostpointercapture", () => {
    avatarDrag = undefined;
    miniToggle.classList.remove("is-dragging");
});
const avatarDirections = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
miniToggle.addEventListener("keydown", event => {
    if (event.key === "Escape" && !miniChat.hidden) {
        setMiniChat(false, true);
        return;
    }
    if (!Object.hasOwn(avatarDirections, event.key)) return;
    event.preventDefault();
    const [dx, dy] = avatarDirections[event.key];
    const { left, top } = miniToggle.getBoundingClientRect();
    moveAvatar(left + dx * 20, top + dy * 20);
});
window.addEventListener("resize", () => {
    if (avatarPosition && !miniToggle.hidden) moveAvatar(avatarPosition.x, avatarPosition.y);
    else placeMiniChat();
});
new ResizeObserver(placeMiniChat).observe(miniChat);
byId("mini-close").addEventListener("click", () => setMiniChat(false, true));
miniChat.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        event.preventDefault();
        setMiniChat(false, true);
    }
});

const screens = {
    overview: "Overview",
    apps: "REEP Apps",
    assistant: "Ask REEP",
    research: "Research",
    wallet: "Wallet",
    walkthrough: "Walkthrough",
    onchain: "On-chain payments",
    watchlist: "Watchlist",
    markets: "Markets",
    deploy: "Deploy REEP"
};
function showScreen() {
    const route = location.hash.slice(1);
    const activeScreen = route.startsWith("request-") ? "onchain" : Object.hasOwn(screens, route) ? route : "overview";
    for (const view of document.querySelectorAll("[data-view]")) view.hidden = view.id !== activeScreen;
    for (const link of document.querySelectorAll("[data-screen]")) {
        if (link.dataset.screen === activeScreen) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }
    byId("current-screen").textContent = screens[activeScreen];
    const openedFromMini = activeScreen === "assistant" && !miniChat.hidden;
    if (activeScreen === "assistant") setMiniChat(false);
    else if (miniChat.hidden) {
        miniToggle.hidden = false;
        if (avatarPosition) moveAvatar(avatarPosition.x, avatarPosition.y);
    }
    if (openedFromMini) byId("prompt").focus();
    window.scrollTo(0, 0);
}
document.querySelector(".skip-link").addEventListener("click", event => {
    event.preventDefault();
    byId("main-content").focus();
});
window.addEventListener("hashchange", showScreen);
showScreen();
byId("overview-example").addEventListener("click", () => {
    byId("prompt").value = "Request 0.01 BNB";
});
byId("wallet-connect").addEventListener("click", () => connect.click());
byId("research-form").addEventListener("submit", event => {
    event.preventDefault();
    const address = byId("contract-address").value;
    if (!/^0x[0-9a-f]{40}$/i.test(address)) return;
    window.open("https://bscscan.com/token/" + address, "_blank", "noopener,noreferrer");
});

const appearance = byId("appearance");
try {
    const savedAppearance = localStorage.getItem("reep.appearance");
    if (["auto", "light", "dark"].includes(savedAppearance)) appearance.value = savedAppearance;
} catch {
    // Keep the default when browser storage is unavailable.
}
function applyAppearance() {
    const hour = new Date().getHours();
    const automaticTheme = hour >= 7 && hour < 19 ? "light" : "dark";
    document.documentElement.dataset.theme = appearance.value === "auto" ? automaticTheme : appearance.value;
}
appearance.addEventListener("change", () => {
    applyAppearance();
    try { localStorage.setItem("reep.appearance", appearance.value); } catch {}
});
applyAppearance();

mountOnchain();
mountWatchlist();

mountDeployment();
mountMarketTools();
