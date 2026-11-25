import { loadDevice, deriveThreadKey, encryptMessage, decryptMessage } from "./messages-crypto.mjs";

const addressPattern = /^0x[0-9a-f]{40}$/i;
const encoder = new TextEncoder();

function element(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
}

function display(wallet, handle) {
    return handle || wallet.slice(0, 8) + "…" + wallet.slice(-6);
}

function paymentRequestPath(value) {
    try {
        const url = new URL(value);
        return url.origin === location.origin && url.pathname === "/" && !url.search &&
            /^#request-[1-9]\d{0,77}$/.test(url.hash) ? url.hash : null;
    } catch {
        return null;
    }
}

function button(textContent, className = "quiet") {
    return element("button", { type: "button", textContent, className });
}

async function api(action, params) {
    const response = await fetch("/api/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...params }), signal: AbortSignal.timeout(20000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || "Messages are temporarily unavailable."), { status: response.status });
    return body;
}

function readSignature(value) {
    const raw = value.trim();
    if (!raw.startsWith("{")) return raw;
    const json = JSON.parse(raw);
    const data = json.data || json;
    if (typeof data.signature !== "string") throw new Error("Paste the completed Binance signature result.");
    const signature = data.signature.replace(/^0x/i, "");
    if (signature.length === 130) return signature;
    const recovery = String(data.signatureRecovery ?? "").replace(/^0x/i, "").padStart(2, "0");
    return signature + recovery;
}

function sameDevice(device, publicKey) {
    return device && device.publicKey.x === publicKey.x && device.publicKey.y === publicKey.y;
}

export function mountMessages({ provider, wallet, agenticAddress } = {}) {
    const root = document.getElementById("messages");
    const get = id => root.querySelector("#msg-" + id);
    const auth = get("auth");
    const inbox = get("inbox");
    const status = get("status");
    const address = get("wallet");
    const discoverable = get("discoverable");
    const cli = get("cli");
    const signature = get("signature");
    const thread = get("thread");
    const transcript = get("transcript");
    const composer = get("composer");
    const compose = get("compose");
    const older = get("older");
    const notification = document.getElementById("msg-notification");
    const navUnread = document.getElementById("msg-nav-unread");
    const notificationOpen = document.getElementById("msg-notification-open");
    let profile;
    let device;
    let challenge;
    let target;
    let before;
    let lastSequence;
    let readRevision = 0;
    let friendSignature;
    let friends = [];
    let refreshVersion = 0;
    let lastAcknowledged = 0;
    let notificationPeer;
    let notificationTimer;
    let routedPeer;
    let shareDraft;
    let initialized = false;
    const notified = new Map();
    let polling = false;
    let pendingDraft;

    function message(text) {
        status.textContent = text;
    }

    function report(error) {
        if (error.status === 401 && profile) signedOut();
        message(error.name === "TimeoutError" ? "Messaging took too long. Try again." : error.message || "Try again.");
    }

    async function run(control, action) {
        if (control.disabled) return;
        control.disabled = true;
        message("");
        try { await action(); } catch (error) { report(error); } finally { control.disabled = false; }
    }

    function signedOut() {
        profile = device = challenge = target = pendingDraft = undefined;
        friendSignature = undefined;
        friends = [];
        notified.clear();
        updateBadge(navUnread, 0);
        closeNotification();
        readRevision++;
        auth.hidden = false;
        inbox.hidden = true;
        get("manual").hidden = true;
        signature.value = "";
        transcript.replaceChildren();
    }

    async function loadProfile() {
        try {
            const result = await api("me");
            const currentDevice = await loadDevice(result.profile.wallet);
            if (!sameDevice(currentDevice, result.profile.publicKey)) {
                throw new Error("Your encryption key is in the original browser. Use it to open your inbox.");
            }
            profile = result.profile;
            device = currentDevice;
            auth.hidden = true;
            inbox.hidden = false;
            thread.hidden = true;
            get("empty").hidden = false;
            get("identity").textContent = display(profile.wallet, profile.handle);
            get("identity").title = profile.wallet;
            await refreshFriends();
            await openShareDraft();
        } catch (error) {
            if (!root.hidden && error.status !== 401) report(error);
        }
    }

    async function start(useBrowser) {
        const nextWallet = (useBrowser ? wallet?.() : address.value.trim())?.toLowerCase();
        if (!addressPattern.test(nextWallet ?? "")) throw new Error(useBrowser
            ? "Connect your browser wallet first, or enter your Binance Agentic Wallet address."
            : "Enter your full Agentic Wallet address.");
        address.value = nextWallet;
        device = await loadDevice(nextWallet, true);
        challenge = await api("challenge", { wallet: nextWallet, publicKey: device.publicKey, discoverable: discoverable.checked });
        if (useBrowser) {
            const currentProvider = provider?.();
            if (!currentProvider) throw new Error("No browser wallet is connected.");
            const proof = await currentProvider.request({
                method: "eth_signTypedData_v4", params: [nextWallet, JSON.stringify(challenge.typedData)]
            });
            await verify(proof);
            return;
        }
        const request = JSON.stringify({ method: "eth_signTypedData_v4", params: [nextWallet, JSON.stringify(challenge.typedData)] });
        cli.value = "baw sign-message preview --binanceChainId 56 --signType EIP712 --message '" + request + "' --json";
        get("manual").hidden = false;
        cli.focus();
        cli.select();
    }

    async function verify(proof) {
        if (!challenge) throw new Error("Create a new sign-in first.");
        await api("verify", { nonce: challenge.nonce, signature: proof });
        challenge = undefined;
        signature.value = "";
        get("manual").hidden = true;
        await loadProfile();
    }

    function updateBadge(badge, unread) {
        badge.hidden = unread === 0;
        badge.textContent = unread > 99 ? "99+" : String(unread);
        if (unread) badge.setAttribute("aria-label", unread + " unread messages");
        else badge.removeAttribute("aria-label");
    }

    function closeNotification() {
        clearTimeout(notificationTimer);
        notification.hidden = true;
        notificationPeer = undefined;
    }

    function showNotification(peer) {
        notificationPeer = peer;
        document.getElementById("msg-notification-text").textContent = "From " + display(peer.wallet, peer.handle);
        notification.hidden = false;
        clearTimeout(notificationTimer);
        notificationTimer = setTimeout(() => {
            if (!notification.contains(document.activeElement)) closeNotification();
        }, 10000);
    }

    function renderFriends() {
        const unread = friends.reduce((count, peer) => count + peer.unread, 0);
        updateBadge(navUnread, unread);
        updateBadge(get("chats-unread"), unread);
        const chats = get("chats");
        const focusedPeer = chats.contains(document.activeElement) ? document.activeElement.dataset.peer : undefined;
        const requests = get("people");
        chats.replaceChildren();
        requests.replaceChildren();
        for (const peer of friends) {
            const label = display(peer.wallet, peer.handle);
            if (peer.accepted) {
                const open = button("", "quiet msg-chat-row");
                open.title = peer.wallet;
                open.dataset.peer = peer.wallet;
                const detail = element("span", { className: "msg-chat-person" }, element("strong", { textContent: label }));
                const subtitle = peer.latest_at ? new Date(peer.latest_at * 1000) : null;
                if (subtitle) {
                    detail.append(element("time", { dateTime: subtitle.toISOString(), textContent: subtitle.toLocaleString(undefined, {
                        dateStyle: "short", timeStyle: "short"
                    }) }));
                } else {
                    detail.append(element("small", { textContent: "Start a chat" }));
                }
                const badge = element("span", { className: "msg-badge" });
                updateBadge(badge, peer.unread);
                open.append(detail, badge);
                open.addEventListener("click", () => run(open, () => revealThread(peer)));
                if (target?.wallet === peer.wallet) open.setAttribute("aria-current", "true");
                chats.append(open);
                if (focusedPeer === peer.wallet) open.focus({ preventScroll: true });
            } else {
                const received = peer.requester !== profile.wallet;
                const person = element("div", { className: "msg-person" },
                    element("strong", { textContent: label, title: peer.wallet }),
                    element("small", { textContent: received ? "Incoming request" : "Request sent" }));
                if (received) person.append(friendButton("Accept", "accept", peer));
                person.append(friendButton(received ? "Decline" : "Cancel", "dismiss", peer));
                requests.append(person);
            }
        }
        if (!chats.childElementCount) chats.append(element("p", { textContent: "Accept a friend request to start chatting." }));
    }

    async function refreshFriends() {
        const session = profile;
        const version = ++refreshVersion;
        const result = await api("friends");
        if (session !== profile || version !== refreshVersion) return;
        const snapshot = JSON.stringify(result.friends);
        if (snapshot === friendSignature) return;
        const firstRefresh = friendSignature === undefined;
        let newestIncoming;
        friendSignature = snapshot;
        friends = result.friends;
        for (const peer of friends) {
            const last = notified.get(peer.wallet) || 0;
            if (peer.latest_unread > last) {
                notified.set(peer.wallet, peer.latest_unread);
                if (!firstRefresh && peer.latest_unread > (newestIncoming?.latest_unread || 0)) newestIncoming = peer;
            }
        }
        renderFriends();
        if (newestIncoming) showNotification(newestIncoming);
    }

    async function revealThread(peer) {
        if (target?.wallet !== peer.wallet || composer.hidden) await openThread(peer);
        if (target?.wallet !== peer.wallet || root.hidden) return;
        get("thread-head").focus();
        if (matchMedia("(max-width: 720px)").matches) get("thread-head").scrollIntoView({ block: "start" });
    }

    function friendButton(label, action, peer) {
        const control = button(label);
        control.addEventListener("click", () => run(control, async () => {
            await api(action, { peer: peer.wallet });
            await refreshFriends();
            if (action === "accept") await revealThread(peer);
        }));
        return control;
    }

    async function openThread(peer) {
        const revision = ++readRevision;
        target = peer;
        before = lastSequence = undefined;
        lastAcknowledged = 0;
        pendingDraft = undefined;
        transcript.replaceChildren();
        compose.value = "";
        thread.hidden = false;
        get("empty").hidden = true;
        get("peer-name").textContent = display(peer.wallet, peer.handle);
        get("peer-wallet").textContent = peer.wallet;
        older.hidden = true;
        composer.hidden = true;
        for (const link of get("chats").querySelectorAll("[data-peer]")) {
            if (link.dataset.peer === peer.wallet) link.setAttribute("aria-current", "true");
            else link.removeAttribute("aria-current");
        }
        await readThread(null, revision);
        if (revision === readRevision) composer.hidden = false;
    }

    async function keyFor(peer, remoteKey) {
        return deriveThreadKey(device.privateKey, remoteKey, profile.wallet, peer.wallet);
    }

    async function markRead() {
        if (!lastSequence || lastSequence <= lastAcknowledged || root.hidden || document.hidden) return;
        const sequence = lastSequence;
        const revision = readRevision;
        await api("read", { peer: target.wallet, sequence });
        if (revision === readRevision) lastAcknowledged = Math.max(lastAcknowledged, sequence);
    }

    async function readThread(cursor, revision = readRevision) {
        const peer = target;
        const session = profile;
        if (!peer || !session) return;
        const after = cursor ? null : lastSequence;
        const result = await api("thread", { peer: peer.wallet, before: cursor, after });
        if (revision !== readRevision) return;
        const rows = cursor ? result.messages : result.messages.filter(row => row.sequence > (lastSequence || 0));
        const key = await keyFor(peer, result.publicKey);
        const rendered = await Promise.all(rows.map(async row => {
            const own = row.sender === session.wallet;
            const recipient = own ? peer.wallet : session.wallet;
            const content = await decryptMessage(key, row, recipient).catch(() => "This message could not be decrypted.");
            const stamp = new Date(row.created * 1000);
            const requestPath = paymentRequestPath(content.trim());
            const bubble = requestPath
                ? element("p", {}, element("a", { href: requestPath, textContent: "Open BNB request #" + requestPath.slice(9) }))
                : element("p", { textContent: content });
            return element("li", { className: own ? "msg-own" : "" }, bubble,
                element("time", { dateTime: stamp.toISOString(), textContent: stamp.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) }));
        }));
        if (revision !== readRevision) return;
        if (cursor) {
            if (before !== cursor) return;
            const height = transcript.scrollHeight;
            transcript.prepend(...rendered);
            transcript.scrollTop += transcript.scrollHeight - height;
        } else {
            const items = rendered.filter((_, index) => rows[index].sequence > (lastSequence || 0));
            if (!items.length) return;
            const stickToBottom = !lastSequence || transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 80;
            transcript.append(...items);
            lastSequence = rows.at(-1).sequence;
            if (stickToBottom) transcript.scrollTop = transcript.scrollHeight;
            if (after == null && before === undefined) {
                before = result.before;
                older.hidden = !before;
            }
            await markRead();
            return;
        }
        before = result.before;
        older.hidden = !before;
    }

    function paymentDraft(kind) {
        if (!target || !profile) return;
        if (kind === "request") {
            document.getElementById("chain-sender").value = profile.wallet;
            document.getElementById("chain-payer").value = target.handle || target.wallet;
            document.getElementById("chain-amount").value = "";
            location.hash = "onchain";
            return;
        }
        const form = document.getElementById("send-form");
        document.getElementById("send-kind").value = "native";
        document.getElementById("send-recipient").value = target.handle || target.wallet;
        document.getElementById("send-amount").value = "";
        document.getElementById("send-token").value = "";
        const connected = wallet?.()?.toLowerCase() === profile.wallet;
        document.getElementById("send-agentic-address").value = connected ? "" : profile.wallet;
        form.dispatchEvent(new Event("reep-action-draft"));
        location.hash = "send";
    }

    async function openShareDraft() {
        if (!shareDraft || root.hidden || !profile) return;
        const { peer, shareUrl } = shareDraft;
        shareDraft = undefined;
        const contact = friends.find(friend => friend.wallet === peer && friend.accepted);
        if (!contact) {
            message("Add this wallet as a friend before sharing here, or copy the confirmed link from On-chain payments.");
            get("friend").value = peer;
            return;
        }
        await revealThread(contact);
        if (target?.wallet === peer) {
            if (compose.value.trim()) {
                const shareLink = element("a", { href: shareUrl, textContent: " Open confirmed request" });
                status.replaceChildren("This chat already has a draft. Finish it before sharing your request.", shareLink);
                return;
            }
            compose.value = shareUrl;
            compose.focus();
        }
    }

    get("request-bnb").addEventListener("click", () => paymentDraft("request"));
    get("send-bnb").addEventListener("click", () => paymentDraft("send"));
    window.addEventListener("reep-share-payment", event => {
        const draft = event.detail;
        if (!draft || !addressPattern.test(draft.peer) || !paymentRequestPath(draft.shareUrl)) return;
        shareDraft = draft;
        location.hash = "messages";
    });

    notificationOpen.addEventListener("click", () => run(notificationOpen, async () => {
        const peer = notificationPeer;
        closeNotification();
        if (!peer) return;
        if (root.hidden) {
            routedPeer = peer;
            location.hash = "messages";
        } else {
            await revealThread(peer);
        }
    }));
    document.getElementById("msg-notification-close").addEventListener("click", closeNotification);

    get("start").addEventListener("click", () => run(get("start"), () => start(false)));
    get("browser").addEventListener("click", () => run(get("browser"), () => start(true)));
    get("copy").addEventListener("click", () => run(get("copy"), async () => {
        cli.focus();
        cli.select();
        if (document.execCommand("copy")) { message("Sign-in command copied."); return; }
        message("Command selected. Press Ctrl+C or Command+C to copy.");
    }));
    get("verify").addEventListener("click", () => run(get("verify"), () => verify(readSignature(signature.value))));
    get("signout").addEventListener("click", () => run(get("signout"), async () => {
        await api("signout");
        signedOut();
    }));
    get("invite-form").addEventListener("submit", event => {
        event.preventDefault();
        run(get("invite"), async () => {
            await api("invite", { query: get("friend").value });
            get("friend").value = "";
            message("Friend request sent.");
            await refreshFriends();
        });
    });
    older.addEventListener("click", () => run(older, () => readThread(before)));
    composer.addEventListener("submit", event => {
        event.preventDefault();
        run(get("send"), async () => {
            const text = compose.value.trim();
            const peer = target;
            const session = profile;
            const revision = readRevision;
            if (!text || !peer) return;
            if (encoder.encode(text).length > 4000) throw new Error("Shorten this message before sending.");
            if (pendingDraft?.text !== text || pendingDraft.peer !== peer.wallet) {
                const result = await api("thread", { peer: peer.wallet });
                if (revision !== readRevision) return;
                const key = await keyFor(peer, result.publicKey);
                const payload = await encryptMessage(key, text, session.wallet, peer.wallet);
                if (revision !== readRevision) return;
                pendingDraft = { text, peer: peer.wallet, payload };
            }
            await api("send", { peer: peer.wallet, ...pendingDraft.payload });
            if (revision !== readRevision) return;
            pendingDraft = undefined;
            if (compose.value.trim() === text) compose.value = "";
            await readThread(null, revision);
            if (revision === readRevision) transcript.scrollTop = transcript.scrollHeight;
            await refreshFriends();
        });
    });

    async function checkRoute() {
        if (!root.hidden && !address.value) address.value = agenticAddress?.() || wallet?.() || "";
        if (!initialized) {
            initialized = true;
            await loadProfile();
        }
        if (!root.hidden && routedPeer && profile) {
            const peer = routedPeer;
            routedPeer = undefined;
            try { await revealThread(peer); } catch (error) { report(error); }
        }
        if (!root.hidden && shareDraft && profile) {
            try {
                await refreshFriends();
                await openShareDraft();
            } catch (error) {
                report(error);
            }
        }
        await poll();
    }

    async function poll() {
        if (polling || document.hidden || !profile) return;
        polling = true;
        try {
            await refreshFriends();
            if (!root.hidden && target && !composer.hidden) {
                const active = friends.find(peer => peer.wallet === target.wallet);
                if (active?.latest > (lastSequence || 0)) await readThread();
                else await markRead();
            }
        } catch (error) {
            if (!root.hidden || error.status === 401) report(error);
        } finally {
            polling = false;
        }
    }

    window.addEventListener("hashchange", () => queueMicrotask(checkRoute));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void poll(); });
    void checkRoute();
    window.setInterval(poll, 5000);
}
