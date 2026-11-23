import { chooseWallet, mountWalletPicker, onWalletAccount, onWalletNetwork, selectedProvider, selectedWalletName, switchToMainnet } from "./wallet.mjs";
import { mountAppCatalog } from "./apps.mjs";
import { mountSend } from "./send.mjs";
import { REEP_CONTRACT } from "./deployment.mjs";
import { mountDeployment } from "./deploy.mjs";
import { mountMarketTools } from "./markets.mjs";
import { mountWatchlist } from "./watchlist.mjs";
import { mountOnchain } from "./onchain.mjs";
import { MAINNET, formatBNB, rpc } from "./chain.mjs";
import { AGENT_ID, BNB_RPC, balanceCall, answerQuestion, parseAmount } from "./flow.mjs";

const byId = id => document.getElementById(id);
const chat = byId("chat");
const identity = byId("identity");
const connect = byId("connect");
let accountRevision = 0;
let networkRevision = 0;
let connectedAccount;

function element(tag, content, className) {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
}

function message(text, user = false) {
    const node = element("p", text, user ? "message user" : "message");
    chat.append(node);
    chat.scrollTop = chat.scrollHeight;
    return node;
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
    const reply = message(REEP_CONTRACT
        ? `Drafted ${amount} BNB. Review the details before approving in your wallet.`
        : `Drafted ${amount} BNB. Requests will be available after the verified mainnet contract is configured.`);
    const link = element("a", REEP_CONTRACT ? "Review on-chain" : "View activation status", "message-link");
    link.href = "#onchain";
    link.addEventListener("click", () => {
        byId("chain-amount").value = amount;
        if (!miniChat.hidden) setMiniChat(false);
    });
    reply.append(link);
    chat.scrollTop = chat.scrollHeight;
});

byId("clear").addEventListener("click", () => {
    chat.replaceChildren();
    message("Ask me about Agent ID, BNB Chain, or how to request a payment. For a draft, type “Request” followed by an amount in BNB.");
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

const walletSwitch = byId("wallet-switch");
const walletNetworkStatus = byId("wallet-network-status");
const walletConnect = byId("wallet-connect");
const connectedWallet = byId("connected-wallet");

function showWalletNetwork(chainId) {
    ++networkRevision;
    if (!connectedAccount) {
        walletSwitch.hidden = true;
        walletNetworkStatus.textContent = "";
        return;
    }
    const known = typeof chainId === "string" && /^(?:0x[0-9a-f]+|\d+)$/i.test(chainId);
    const onMainnet = known && BigInt(chainId) === BigInt(MAINNET);
    walletSwitch.hidden = onMainnet;
    walletNetworkStatus.textContent = onMainnet ? "BNB Smart Chain mainnet"
        : known ? "Switch to BNB Smart Chain mainnet before sending transactions."
            : "Wallet network could not be read. Check the selected network in your wallet.";
}

async function refreshWalletNetwork() {
    const provider = selectedProvider();
    const revision = ++networkRevision;
    if (!connectedAccount || !provider) return showWalletNetwork();
    walletSwitch.hidden = true;
    walletNetworkStatus.textContent = "Checking wallet network…";
    let chainId;
    try { chainId = await provider.request({method:"eth_chainId"}); } catch { /* Show an unknown network. */ }
    if (revision === networkRevision) showWalletNetwork(chainId);
}

mountWalletPicker();
onWalletAccount(account => {
    connectedAccount = account;
    walletConnect.textContent = account ? "Change wallet" : "Connect wallet";
    connectedWallet.hidden = !account;
    connectedWallet.textContent = account ? "Connected via " + selectedWalletName() + " · " + account : "";
    void refreshWalletNetwork();
    void checkAccount(account);
});
onWalletNetwork(showWalletNetwork);
connect.addEventListener("click", async () => {
    const session = await chooseWallet();
    if (session) location.hash = "wallet";
});
walletSwitch.addEventListener("click", async () => {
    const provider = selectedProvider();
    walletSwitch.disabled = true;
    try {
        await switchToMainnet();
        if (provider === selectedProvider()) await refreshWalletNetwork();
    } catch (error) {
        if (provider === selectedProvider() && connectedAccount && !walletSwitch.hidden) {
            walletNetworkStatus.textContent = error.code === 4001 ? "Network change cancelled." : "Select BNB Smart Chain mainnet in your wallet.";
        }
    } finally {
        walletSwitch.disabled = false;
    }
});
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
    walkthrough: "Payment guide",
    onchain: "On-chain payments",
    watchlist: "Watchlist",
    markets: "Markets",
    deploy: "Deploy REEP",
    send: "Send or swap"
};
function showScreen() {
    const route = location.hash.slice(1);
    const activeScreen = ["swap","stake"].includes(route) ? "send" : route.startsWith("request-") ? "onchain" : Object.hasOwn(screens, route) ? route : "overview";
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

for (const tag of document.querySelectorAll("[data-payment-status]")) {
    tag.textContent = REEP_CONTRACT ? "Mainnet" : "Awaiting activation";
}
mountOnchain();
mountWatchlist();

mountDeployment();
mountMarketTools();

mountSend();

mountAppCatalog();
