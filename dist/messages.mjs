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
    let profile;
    let device;
    let challenge;
    let target;
    let before;
    let lastSequence;
    let readRevision = 0;
    let friendSignature;
    let initialized = false;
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
        } catch (error) {
            if (error.status !== 401) report(error);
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

    async function refreshFriends() {
        const session = profile;
        const { friends } = await api("friends");
        if (session !== profile) return;
        const snapshot = JSON.stringify(friends);
        if (snapshot === friendSignature) return;
        friendSignature = snapshot;
        const list = get("people");
        list.replaceChildren();
        if (!friends.length) list.append(element("p", { textContent: "Add your first friend by wallet address or Agent ID." }));
        for (const peer of friends) {
            const person = element("div", { className: "msg-person" });
            const label = display(peer.wallet, peer.handle);
            if (peer.accepted) {
                const open = button(label);
                open.title = peer.wallet;
                open.dataset.peer = peer.wallet;
                open.addEventListener("click", () => run(open, () => openThread(peer)));
                person.append(open);
            } else {
                const received = peer.requester !== profile.wallet;
                person.append(element("strong", { textContent: label, title: peer.wallet }),
                    element("small", { textContent: received ? "Incoming request" : "Request sent" }));
                if (received) person.append(friendButton("Accept", "accept", peer));
                person.append(friendButton(received ? "Decline" : "Cancel", "dismiss", peer));
            }
            list.append(person);
        }
        if (target) list.querySelector('[data-peer="' + target.wallet + '"]')?.setAttribute("aria-current", "true");
    }

    function friendButton(label, action, peer) {
        const control = button(label);
        control.addEventListener("click", () => run(control, async () => {
            await api(action, { peer: peer.wallet });
            await refreshFriends();
            if (action === "accept") await openThread(peer);
        }));
        return control;
    }

    async function openThread(peer) {
        const revision = ++readRevision;
        target = peer;
        before = lastSequence = undefined;
        pendingDraft = undefined;
        transcript.replaceChildren();
        compose.value = "";
        thread.hidden = false;
        get("empty").hidden = true;
        get("peer-name").textContent = display(peer.wallet, peer.handle);
        get("peer-wallet").textContent = peer.wallet;
        older.hidden = true;
        composer.hidden = true;
        for (const link of get("people").querySelectorAll("[data-peer]")) {
            if (link.dataset.peer === peer.wallet) link.setAttribute("aria-current", "true");
            else link.removeAttribute("aria-current");
        }
        await readThread(null, revision);
        if (revision === readRevision) composer.hidden = false;
    }

    async function keyFor(peer, remoteKey) {
        return deriveThreadKey(device.privateKey, remoteKey, profile.wallet, peer.wallet);
    }

    async function readThread(cursor, revision = readRevision) {
        const peer = target;
        const session = profile;
        if (!peer || !session) return;
        const result = await api("thread", { peer: peer.wallet, before: cursor });
        if (revision !== readRevision) return;
        const rows = cursor ? result.messages : result.messages.filter(row => row.sequence > (lastSequence || 0));
        const key = await keyFor(peer, result.publicKey);
        const rendered = await Promise.all(rows.map(async row => {
            const own = row.sender === session.wallet;
            const recipient = own ? peer.wallet : session.wallet;
            const content = await decryptMessage(key, row, recipient).catch(() => "This message could not be decrypted.");
            const stamp = new Date(row.created * 1000);
            return element("li", { className: own ? "msg-own" : "" },
                element("p", { textContent: content }),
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
            if (before !== undefined) return;
        }
        before = result.before;
        older.hidden = !before;
    }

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
            transcript.scrollTop = transcript.scrollHeight;
        });
    });

    async function checkRoute() {
        if (root.hidden || initialized) return;
        initialized = true;
        if (!address.value) address.value = agenticAddress?.() || wallet?.() || "";
        await loadProfile();
    }
    window.addEventListener("hashchange", () => queueMicrotask(checkRoute));
    void checkRoute();
    window.setInterval(async () => {
        if (polling || root.hidden || document.hidden || !profile) return;
        polling = true;
        try {
            await refreshFriends();
            if (target && !composer.hidden) await readThread();
        } catch (error) {
            report(error);
        } finally {
            polling = false;
        }
    }, 5000);
}
