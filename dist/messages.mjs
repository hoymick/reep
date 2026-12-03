import { invoiceNumber } from "./invoice.mjs";
import { resolveAgentId } from "./flow.mjs";
import { HASH, MAINNET, formatBNB, rpc, shortAddress, toWei } from "./chain.mjs";
import { addAgenticPreview, agenticPreviewPrompt, readAgenticName } from "./agentic.mjs";
import { decodeInboxRequest } from "./inbox-payment.mjs";
import { DIRECT_REQUEST_ID, directPaymentTransaction } from "./request-payment.mjs";
import { chooseWallet, onWalletAccount, switchToMainnet } from "./wallet.mjs";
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

const peerAgentId = peer => peer?.handle || peer?.agent_id;

function ownLink(value, pattern) {
    try {
        const url = new URL(value);
        return url.origin === location.origin && url.pathname === location.pathname && !url.search &&
            pattern.test(url.hash) ? url.hash : null;
    } catch {
        return null;
    }
}

const paymentRequestPath = value => ownLink(value, /^#(?:request|invoice)-[1-9]\d{0,77}$/);
const tokenPath = value => ownLink(value, /^#memecoin-0x[0-9a-f]{40}$/i);

function button(textContent, className = "quiet") {
    return element("button", { type: "button", textContent, className });
}

export async function messagesRequest(action, params) {
    const response = await fetch("/api/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...params }), signal: AbortSignal.timeout(20000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || "Messages are temporarily unavailable."), { status: response.status, pending: body.pending === true, code: body.code });
    return body;
}

export function readSignature(value) {
    const raw = value.trim();
    const body = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? raw;
    const hex = body.replace(/\s+/g, "");
    if (/^(?:0x)?(?:[0-9a-f]{128}|[0-9a-f]{130})$/i.test(hex)) return hex;
    const json = body.startsWith("{") ? JSON.parse(body) : null;
    const data = json?.data ?? json;
    const signature = typeof data?.signature === "string" ? data.signature.replace(/^0x/i, "") : "";
    if (/^[0-9a-f]{130}$/i.test(signature ?? "")) return signature;
    const recovery = String(data?.signatureRecovery ?? "").replace(/^0x/i, "");
    if (!/^[0-9a-f]{128}$/i.test(signature) || (recovery && !/^(0{0,1}[01]|1b|1c)$/i.test(recovery))) {
        throw new Error("Paste the completed Binance signature result.");
    }
    return recovery ? signature + recovery.padStart(2, "0") : signature;
}

function sameDevice(device, publicKey) {
    return device && device.publicKey.x === publicKey.x && device.publicKey.y === publicKey.y;
}

export function mountMessages({ provider, wallet, agenticIdentity } = {}) {
    const root = document.getElementById("messages");
    const get = id => root.querySelector("#msg-" + id);
    const auth = get("auth");
    const inbox = get("inbox");
    const status = get("status");
    const address = get("wallet");
    const discoverable = get("discoverable");
    const signInRequest = get("sign-in-request");
    const signature = get("signature");
    const retrySignIn = get("verify");
    const signInProgress = get("signin-progress");
    const thread = get("thread");
    const transcript = get("transcript");
    const composer = get("composer");
    const compose = get("compose");
    const older = get("older");
    const paymentForm = get("payment-form");
    const paymentAmount = get("payment-amount");
    const notificationTitle = document.getElementById("msg-notification-title");
    const notification = document.getElementById("msg-notification");
    const navUnread = document.getElementById("msg-nav-unread");
    const activityUnread = document.getElementById("msg-activity-unread");
    const notificationOpen = document.getElementById("msg-notification-open");
    const notificationDecline = document.getElementById("msg-notification-decline");
    let profile;
    let device;
    let challenge;
    let signingIn = false;
    let target;
    let before;
    let lastSequence;
    let readRevision = 0;
    let tokenDraft;
    let friendSignature;
    let friends = [];
    let refreshVersion = 0;
    let lastAcknowledged = 0;
    let notificationPeer;
    let notificationRequest;
    let notificationPayment;
    let paymentSnapshot;
    let directReview;
    let reviewedPayment;
    let chatPaymentDraft;
    const checkingPayments = new Set();
    const browserPayments = new Map();
    const browserApprovals = new Set();
    const directPreview = addAgenticPreview(get("direct-actions"));
    let paymentRefresh = 0;
    const seenAlerts = new Set();
    let notificationTimer;
    let routedPeer;
    let routedRequest;
    let routedPaymentReview = false;
    let shareDraft;
    let initialized = false;
    const notified = new Map();
    let polling = false;
    const pendingDrafts = new Map();
    const viewingInbox = () => location.hash === "#messages";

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
        if (profile) tokenDraft = undefined;
        profile = device = challenge = target = undefined;
        pendingDrafts.clear();
        paymentForm.hidden = true;
        friendSignature = undefined;
        friends = [];
        notified.clear();
        seenAlerts.clear();
        paymentSnapshot = undefined;
        updateBadge(get("payments-unread"), 0);
        updateBadge(activityUnread, 0);
        get("payments").replaceChildren();
        directReview = undefined;
        reviewedPayment = chatPaymentDraft = undefined;
        routedPaymentReview = false;
        get("direct-review").hidden = true;
        updateBadge(navUnread, 0);
        closeNotification();
        readRevision++;
        auth.hidden = false;
        inbox.hidden = true;
        get("manual").hidden = true;
        signature.value = "";
        transcript.replaceChildren();
    }

    async function loadProfile({ strict = false } = {}) {
        try {
            const result = await messagesRequest("me");
            const currentDevice = await loadDevice(result.profile.wallet);
            if (!sameDevice(currentDevice, result.profile.publicKey)) {
                throw new Error("Your encryption key is in the original browser. Use it to open your inbox, or sign out and sign in again here to reset your inbox.");
            }
            profile = result.profile;
            device = currentDevice;
            auth.hidden = true;
            inbox.hidden = false;
            thread.hidden = true;
            get("empty").hidden = false;
            get("identity").textContent = display(profile.wallet, profile.handle);
            get("identity").title = profile.wallet;
            await Promise.all([refreshFriends(), refreshPayments()]);
            await openShareDraft();
        } catch (error) {
            if (strict && !profile) throw error;
            if (!root.hidden && error.status !== 401) report(error);
        }
    }

    async function start(useBrowser) {
        const identity = await resolveAgentId(address.value, rpc);
        const nextWallet = identity.address;
        if (useBrowser && wallet?.()?.toLowerCase() !== nextWallet) {
            throw new Error("Connect the browser wallet registered to this Agent ID.");
        }
        address.value = identity.name;
        device = await loadDevice(nextWallet, true);
        challenge = await messagesRequest("challenge", { wallet: nextWallet, publicKey: device.publicKey, discoverable: discoverable.checked });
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
        signInRequest.value = "Sign in to REEP Messages with my Binance Agentic Wallet. Preview the exact MessagingSignIn typed data in the command below and show the wallet, website and any risk flags. Then ask me to confirm, sign it without changing anything, and reply with the completed signature result.\n\n"
            + "baw sign-message preview --binanceChainId 56 --signType EIP712 --message '" + request + "' --json";
        signature.value = "";
        get("manual").hidden = false;
        get("request-details").open = false;
        retrySignIn.hidden = true;
        signInProgress.textContent = "";
    }

    const resetPanel = element("div", { className: "msg-reset", hidden: true });
    auth.append(resetPanel);

    function offerReset(proof) {
        const confirm = button("Reset inbox on this browser", "secondary");
        resetPanel.replaceChildren(
            element("p", { textContent: "Your inbox is locked to the browser where you first set it up. If you can’t use that browser any more, you can move your inbox here. Your friends stay. Earlier messages can’t be read any more, and other browsers are signed out." }),
            confirm);
        resetPanel.hidden = false;
        confirm.addEventListener("click", () => run(confirm, async () => {
            await verify(proof, true);
            resetPanel.hidden = true;
            message("Your inbox now opens on this browser.");
        }));
    }

    async function verify(proof, reset = false) {
        if (!challenge) throw new Error("Create a new sign-in first.");
        try {
            await messagesRequest("verify", { nonce: challenge.nonce, signature: proof, ...(reset ? { reset: true } : {}) });
        } catch (error) {
            if (error.code === "device-mismatch") offerReset(proof);
            throw error;
        }
        resetPanel.hidden = true;
        challenge = undefined;
        signature.value = "";
        await loadProfile({strict:true});
        get("manual").hidden = true;
    }

    function updateBadge(badge, unread, label = "unread messages") {
        badge.hidden = unread === 0;
        badge.textContent = unread > 99 ? "99+" : String(unread);
        if (unread) badge.setAttribute("aria-label", unread + " " + label);
        else badge.removeAttribute("aria-label");
    }

    function closeNotification() {
        clearTimeout(notificationTimer);
        notification.hidden = true;
        notificationDecline.hidden = true;
        notificationPeer = notificationRequest = notificationPayment = undefined;
    }

    function showNotification(peer) {
        notificationPayment = undefined;
        notificationDecline.hidden = true;
        notificationPeer = peer;
        notificationRequest = undefined;
        notificationTitle.textContent = "New message";
        notificationOpen.textContent = "Open chat";
        const label = display(peer.wallet, peerAgentId(peer));
        const detail = document.getElementById("msg-notification-text");
        detail.textContent = "From " + label;
        notification.hidden = false;
        void describeNotification(peer, label, detail);
        clearTimeout(notificationTimer);
        notificationTimer = setTimeout(() => {
            if (!notification.contains(document.activeElement)) closeNotification();
        }, 10000);
    }

    async function describeNotification(peer, label, detail) {
        const session = profile;
        try {
            const { messages, publicKey } = await messagesRequest("thread", { peer: peer.wallet, before: peer.latest_unread + 1 });
            const latest = messages.find(row => row.sequence === peer.latest_unread && row.sender === peer.wallet);
            if (!latest || profile !== session || notificationPeer !== peer) return;
            const plaintext = await decryptMessage(await keyFor(peer, publicKey), latest, session.wallet);
            const request = decodeInboxRequest(plaintext, latest.created);
            if (!request || request.expires <= Date.now() || notificationPeer !== peer) return;
            notificationRequest = latest.sequence;
            notificationTitle.textContent = "Payment requested";
            detail.textContent = label + " requested " + request.amount + " BNB.";
            notificationOpen.textContent = "Review request";
        } catch {
            // Keep the standard notification if the request cannot be decrypted.
        }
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
            const label = display(peer.wallet, peerAgentId(peer));
            if (peer.accepted) {
                const open = button("", "quiet msg-chat-row");
                if (!peerAgentId(peer)) open.title = peer.wallet;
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
                if (received) person.append(friendButton("Block", "block", peer));
                requests.append(person);
            }
        }
        if (!chats.childElementCount) chats.append(element("p", { textContent: "Accept a friend request to start chatting." }));
    }

    async function refreshFriends() {
        const session = profile;
        const version = ++refreshVersion;
        const result = await messagesRequest("friends");
        if (session !== profile || version !== refreshVersion) return;
        const snapshot = JSON.stringify(result.friends);
        if (snapshot === friendSignature) return;
        const firstRefresh = friendSignature === undefined;
        let newestIncoming;
        friendSignature = snapshot;
        friends = result.friends;
        const activePeer = target && friends.find(peer => peer.wallet === target.wallet && peer.accepted);
        if (activePeer) {
            target.handle = activePeer.handle;
            target.agent_id = activePeer.agent_id;
            renderThreadIdentity(target);
        }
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
        if (target?.wallet !== peer.wallet || !viewingInbox()) return;
        get("thread-head").focus();
        fillTokenDraft();
        if (matchMedia("(max-width: 720px)").matches) get("thread-head").scrollIntoView({ block: "start" });
    }

    function friendButton(label, action, peer) {
        const control = button(label);
        control.addEventListener("click", () => run(control, async () => {
            await messagesRequest(action, { peer: peer.wallet });
            await refreshFriends();
            if (action === "accept") await revealThread(friends.find(friend => friend.wallet === peer.wallet) || peer);
        }));
        return control;
    }

    function renderThreadIdentity(peer) {
        const name = peerAgentId(peer);
        get("peer-name").textContent = display(peer.wallet, name);
        const address = get("peer-wallet");
        address.textContent = name ? "" : peer.wallet;
        address.hidden = Boolean(name);
    }

    async function openThread(peer) {
        const revision = ++readRevision;
        target = peer;
        before = lastSequence = undefined;
        lastAcknowledged = 0;
        paymentForm.hidden = true;
        paymentAmount.value = "";
        transcript.replaceChildren();
        compose.value = "";
        thread.hidden = false;
        get("empty").hidden = true;
        renderThreadIdentity(peer);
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
        if (!lastSequence || lastSequence <= lastAcknowledged || !viewingInbox() || document.hidden) return;
        const sequence = lastSequence;
        const revision = readRevision;
        await messagesRequest("read", { peer: target.wallet, sequence });
        if (revision === readRevision) lastAcknowledged = Math.max(lastAcknowledged, sequence);
    }

    function renderPaymentRequest(request, own, peer) {
        const card = element("div", { className: "msg-payment-request" },
            element("strong", { textContent: request.amount + " BNB requested" }));
        if (own) {
            card.append(element("p", { textContent: "Your contact can pay this request in their wallet." }));
            return card;
        }
        if (request.expires <= Date.now()) {
            card.append(element("p", { textContent: "This request has expired." }));
            return card;
        }
        const details = element("details", {}, element("summary", { textContent: "View payment details" }),
            element("p", { textContent: "Review the transfer and approve it in Binance AI Pro." }));
        const actions = element("div", { className: "msg-actions" });
        const fields = [["amount", request.amount], ["address", peer.wallet]];
        for (const [label, value] of fields) {
            const control = button("Copy " + label);
            control.addEventListener("click", () => run(control, async () => {
                if (Date.now() >= request.expires) throw Error("This request has expired.");
                await navigator.clipboard.writeText(value);
                message(label === "address" ? "Recipient address copied." : "BNB amount copied.");
            }));
            actions.append(control);
        }
        details.append(element("p", { className: "numeric", textContent: request.amount + " BNB · " + peer.wallet }), actions);
        const terminal = addAgenticPreview(actions);
        terminal.setCommand(agenticPreviewPrompt({from:profile.wallet,to:peer.wallet,
            value:"0x"+toWei(request.amount).toString(16),data:"0x"}));
        card.append(details);
        return card;
    }

    async function readThread(cursor, revision = readRevision) {
        const peer = target;
        const session = profile;
        if (!peer || !session) return;
        const after = cursor ? null : lastSequence;
        const result = await messagesRequest("thread", { peer: peer.wallet, before: cursor, after });
        if (revision !== readRevision) return;
        const rows = cursor ? result.messages : result.messages.filter(row => row.sequence > (lastSequence || 0));
        const key = await keyFor(peer, result.publicKey);
        const rendered = await Promise.all(rows.map(async row => {
            const own = row.sender === session.wallet;
            const recipient = own ? peer.wallet : session.wallet;
            const content = await decryptMessage(key, row, recipient).catch(() => "This message could not be decrypted.");
            const stamp = new Date(row.created * 1000);
            const directRequest = decodeInboxRequest(content, row.created);
            const requestPath = paymentRequestPath(content.trim());
            const memecoinPath = tokenPath(content.trim());
            const bubble = directRequest ? renderPaymentRequest(directRequest, own, peer) : requestPath
                ? element("p", {}, element("a", { href: requestPath, textContent: "Open BNB request #" + requestPath.slice(9) }))
                : memecoinPath ? element("p", {}, element("a", { href: memecoinPath, textContent: "View BNB token " + memecoinPath.slice(10, 18) + "…" }))
                : element("p", { textContent: content });
            const item = element("li", { className: own ? "msg-own" : "" }, bubble,
                element("time", { dateTime: stamp.toISOString(), textContent: stamp.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) }));
            if (directRequest) item.dataset.paymentSequence = row.sequence;
            return item;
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

    async function paymentDraft() {
        if (!target || !profile) return;
        const peer = target;
        const sender = profile;
        const recipient = peerAgentId(peer);
        if (!recipient) throw Error("Ask your friend to share their Agent ID before preparing a transfer.");
        const senderName = sender.handle || await readAgenticName(sender.wallet);
        if (target !== peer || profile !== sender) return;
        if (!senderName) throw Error("Link your Agent ID before preparing a transfer.");
        const form = document.getElementById("send-form");
        document.getElementById("send-kind").value = "native";
        document.getElementById("send-recipient").value = recipient;
        document.getElementById("send-amount").value = "";
        document.getElementById("send-token").value = "";
        document.getElementById("send-agentic-address").value = senderName;
        form.dispatchEvent(new Event("reep-action-draft"));
        location.hash = "send";
    }

    async function openShareDraft() {
        if (!shareDraft || !viewingInbox() || !profile) return;
        const { peer, peerName, shareUrl } = shareDraft;
        shareDraft = undefined;
        const contact = friends.find(friend => friend.wallet === peer && friend.accepted);
        if (!contact) {
            message("Add this Agent ID as a friend before sharing here, or copy the confirmed link from On-chain payments.");
            get("friend").value = peerName || "";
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

    get("request-bnb").addEventListener("click", () => {
        if (!target || !profile || composer.hidden) return;
        paymentForm.hidden = !paymentForm.hidden;
        if (!paymentForm.hidden) paymentAmount.focus();
    });
    get("send-bnb").addEventListener("click", () => run(get("send-bnb"), paymentDraft));

    // Removing or blocking asks for a second click, then closes the chat.
    for (const [id, action, label, confirmLabel, done] of [
        ["remove-friend", "remove", "Remove friend", "Confirm remove", "Friend removed."],
        ["block", "block", "Block", "Confirm block", "Blocked. They can’t message you, invite you or request payments."]
    ]) {
        const control = get(id);
        let armed;
        control.addEventListener("click", () => run(control, async () => {
            const peer = target;
            if (!peer || !profile) return;
            if (armed !== peer.wallet) {
                armed = peer.wallet;
                control.textContent = confirmLabel;
                setTimeout(() => {
                    if (armed === peer.wallet) { armed = undefined; control.textContent = label; }
                }, 5000);
                return;
            }
            armed = undefined;
            control.textContent = label;
            await messagesRequest(action, { peer: peer.wallet });
            if (target === peer) {
                readRevision++;
                target = undefined;
                thread.hidden = true;
                get("empty").hidden = false;
                transcript.replaceChildren();
            }
            await refreshFriends();
            message(done);
        }));
    }
    window.addEventListener("reep-share-payment", event => {
        const draft = event.detail;
        if (!draft || !addressPattern.test(draft.peer) || !paymentRequestPath(draft.shareUrl)) return;
        shareDraft = draft;
        location.hash = "messages";
    });

    function fillTokenDraft() {
        if (!tokenDraft || !profile || !target || composer.hidden || !viewingInbox() || compose.value.trim()) return;
        compose.value = tokenDraft;
        tokenDraft = undefined;
        compose.focus();
    }

    window.addEventListener("reep-share-token", event => {
        if (!tokenPath(event.detail)) return;
        tokenDraft = event.detail;
        location.hash = "messages";
    });

    function paymentTitle(payment) {
        const label = payment.kind === "direct" ? "Payment request" : "Invoice #" + invoiceNumber(BigInt(payment.invoice_id));
        return label + " · " + payment.amount + " BNB";
    }

    function paymentLink(payment) {
        return "#" + payment.kind + "-" + payment.invoice_id;
    }

    function paymentFields(payment) {
        return {kind: payment.kind, id: payment.invoice_id};
    }

    function receiptKey(payment) {
        return "reep:request-receipt:" + payment.payer + ":" + payment.invoice_id;
    }

    function browserReceipt(payment) {
        const key = receiptKey(payment);
        if (browserPayments.has(key)) return browserPayments.get(key);
        try {
            const hash = localStorage.getItem(key);
            if (HASH.test(hash ?? "")) return {hash, pending: true};
        } catch {
            // Keep checking the receipt in memory if browser storage is unavailable.
        }
    }

    function directStatus(payment, text) {
        if (directReview === payment.invoice_id && profile?.wallet === payment.payer) get("direct-status").textContent = text;
    }

    async function verifyDirectReceipt(payment, hash, automatic = false) {
        if (checkingPayments.has(payment.invoice_id)) return;
        checkingPayments.add(payment.invoice_id);
        const key = receiptKey(payment);
        let verified = false;
        try {
            await messagesRequest("payment-verify", {...paymentFields(payment), hash});
            browserPayments.delete(key);
            try { localStorage.removeItem(key); } catch {}
            directStatus(payment, "Payment confirmed. The requester has been notified.");
            verified = true;
        } catch (error) {
            if (automatic && !error.pending && error.status && error.status < 500 && error.status !== 401) {
                browserPayments.set(key, {hash, pending:false});
                if (directReview === payment.invoice_id) renderDirectReview(reviewedPayment);
            }
            directStatus(payment, error.message);
        } finally {
            checkingPayments.delete(payment.invoice_id);
        }
        if (verified) await refreshPayments();
    }

    async function payWithBrowser(payment) {
        const key = receiptKey(payment);
        if (browserApprovals.has(key) || browserReceipt(payment)) return;
        browserApprovals.add(key);
        renderDirectReview(payment);
        try {
            const current = provider?.();
            const from = wallet?.();
            if (!current || !from) throw Error("Connect a wallet first.");
            const tx = directPaymentTransaction(payment, from);
            await switchToMainnet();
            const {incoming} = await messagesRequest("payment-notifications");
            const fresh = incoming.find(item => item.kind === "direct" && item.invoice_id === payment.invoice_id);
            if (fresh?.status !== "pending" || fresh.expires <= Date.now()/1000) throw Error("This request is already closed.");
            const [[selected], chain] = await Promise.all([
                current.request({method:"eth_accounts"}), current.request({method:"eth_chainId"})
            ]);
            if (current !== provider?.() || selected?.toLowerCase() !== from.toLowerCase()) {
                throw Error("The wallet account changed. Review the payment again.");
            }
            if (BigInt(chain) !== BigInt(MAINNET)) throw Error("Switch your wallet to BNB Smart Chain and try again.");
            if (directReview !== payment.invoice_id || profile?.wallet !== payment.payer) return;
            directStatus(payment, "Review and approve the payment in your wallet.");
            let hash;
            try {
                hash = await current.request({method:"eth_sendTransaction", params:[tx]});
            } catch (error) {
                if (Number(error.code) === 4001) throw error;
                throw Error("The wallet didn’t confirm submission. Check its activity before retrying.");
            }
            if (!HASH.test(hash ?? "")) throw Error("The wallet didn’t return a transaction hash. Check its activity before retrying.");
            browserPayments.set(key, {hash, pending:true});
            try { localStorage.setItem(key, hash); } catch {}
            directStatus(payment, "Payment submitted. Waiting for BNB Smart Chain confirmation.");
            await verifyDirectReceipt(payment, hash, true);
        } catch (error) {
            directStatus(payment, Number(error.code) === 4001 ? "Payment approval declined." : error.message);
        } finally {
            browserApprovals.delete(key);
            if (directReview === payment.invoice_id) renderDirectReview(reviewedPayment);
        }
    }

    function partyLabel(wallet) {
        const name = peerAgentId(friends.find(peer => peer.wallet === wallet));
        return name ? name + " (" + shortAddress(wallet) + ")" : shortAddress(wallet) + " (not in your friends)";
    }

    function renderDirectReview(payment) {
        reviewedPayment = payment;
        const actions = get("direct-actions");
        actions.replaceChildren();
        if (!payment) {
            get("direct-receipt").hidden = true;
            directPreview.details.hidden = true;
            get("direct-description").textContent = "This request is no longer available.";
            return;
        }
        get("direct-title").textContent = paymentTitle(payment);
        const payer = payment.payer === profile?.wallet;
        const canPay = payer && payment.status === "pending";
        const account = wallet?.();
        const receipt = canPay && browserReceipt(payment);
        get("direct-description").textContent = payment.status === "paid" ? "Paid on BNB Smart Chain."
            : payment.status !== "pending" ? "This request was " + payment.status + "."
            : receipt?.pending ? "Payment submitted. Waiting for BNB Smart Chain confirmation."
            : receipt ? "Payment submitted. Check the transaction receipt before trying again."
            : payer ? "Send " + payment.amount + " BNB to " + partyLabel(payment.sender) + " on BNB Smart Chain."
            : "Waiting for payment from " + payment.payer + ".";
        if (canPay) {
            const connect = button(account ? "Change wallet" : "Connect wallet", account ? "quiet" : "primary");
            connect.disabled = browserApprovals.has(receiptKey(payment)) || Boolean(receipt);
            connect.addEventListener("click", () => run(connect, async () => {
                await chooseWallet();
                if (directReview === payment.invoice_id) renderDirectReview(reviewedPayment);
            }));
            if (account) {
                const pay = button("Pay " + payment.amount + " BNB", "primary");
                pay.disabled = connect.disabled;
                pay.addEventListener("click", () => void payWithBrowser(payment));
                actions.append(element("p", {textContent:"Paying from " + display(account), title:account}), pay);
            }
            actions.append(connect);
            if (receipt && !get("direct-hash").value) get("direct-hash").value = receipt.hash;
        }
        if (payment.hash) actions.append(element("a", {textContent:"View payment receipt", href:"https://bscscan.com/tx/" + payment.hash,
            target:"_blank", rel:"noopener noreferrer"}));
        get("direct-receipt").hidden = !canPay;
        if (receipt) get("direct-receipt").open = true;
        directPreview.details.hidden = !canPay || Boolean(receipt);
        directPreview.setCommand(canPay && !receipt ? agenticPreviewPrompt({
            from: payment.payer, to: payment.sender, value: "0x" + toWei(payment.amount).toString(16), data: "0x"
        }) : "");
    }

    function showDirectReview(payment) {
        directReview = payment.invoice_id;
        get("direct-review").hidden = false;
        get("direct-hash").value = "";
        get("direct-status").textContent = "";
        get("direct-receipt").open = false;
        directPreview.details.open = false;
        renderDirectReview(payment);
    }

    function restoreDirectReview(result) {
        if (directReview || location.hash !== "#activity" || !profile) return;
        let id;
        try { id = sessionStorage.getItem("reep:open-request:" + profile.wallet); } catch { return; }
        if (!DIRECT_REQUEST_ID.test(id ?? "")) return;
        const payment = [...result.incoming, ...result.outgoing].find(item => item.kind === "direct" && item.invoice_id === id);
        if (payment) showDirectReview(payment);
    }

    async function openPayment(payment, paid = false) {
        if (payment.kind === "direct") {
            showDirectReview(payment);
            if (profile) {
                try { sessionStorage.setItem("reep:open-request:" + profile.wallet, payment.invoice_id); } catch {}
            }
            if (location.hash === "#activity") get("direct-review").scrollIntoView({block:"nearest"});
            else {
                routedPaymentReview = true;
                location.hash = "activity";
            }
            await messagesRequest(paid ? "payment-paid-read" : "payment-read", paymentFields(payment));
            await refreshPayments();
        } else {
            location.hash = paymentLink(payment);
            await messagesRequest("payment-read", paymentFields(payment));
        }
    }

    get("direct-receipt").addEventListener("submit", event => {
        event.preventDefault();
        const payment = reviewedPayment;
        if (payment) void run(get("direct-check"), () => verifyDirectReceipt(payment, get("direct-hash").value.trim()));
    });

    async function declinePayment(payment) {
        await messagesRequest("payment-decline", paymentFields(payment));
        if (notificationPayment && paymentLink(notificationPayment) === paymentLink(payment)) closeNotification();
        await refreshPayments();
    }

    function showPaymentNotification(payment, paid = false) {
        closeNotification();
        notificationPayment = payment;
        notificationTitle.textContent = paid ? "Payment received" : "Payment requested";
        // Name the other person so a request is never shown without who sent it.
        const other = paid ? payment.payer : payment.sender;
        const contact = friends.find(peer => peer.wallet === other);
        document.getElementById("msg-notification-text").textContent = paymentTitle(payment) +
            (paid ? " · from " : " · requested by ") + display(other, peerAgentId(contact)) + (contact ? "" : " (not in your friends)");
        notificationOpen.textContent = paid ? "View receipt" : "Review and pay";
        notificationDecline.hidden = paid;
        notification.hidden = false;
        notificationTimer = setTimeout(() => {
            if (!notification.contains(document.activeElement)) closeNotification();
        }, 12000);
    }

    async function refreshPayments() {
        const session = profile;
        const version = ++paymentRefresh;
        const result = await messagesRequest("payment-notifications");
        if (session !== profile || version !== paymentRefresh) return;
        restoreDirectReview(result);
        const current = JSON.stringify(result);
        if (paymentSnapshot === current) return;
        paymentSnapshot = current;
        const unread = result.incoming.filter(item => !item.seen && item.status === "pending");
        const paid = result.outgoing.filter(item => item.kind === "direct" && item.status === "paid" && !item.sender_seen);
        const newPayment = paid.find(item => !seenAlerts.has("paid:" + paymentLink(item)));
        const newRequest = unread.find(item => !seenAlerts.has(paymentLink(item)));
        if (newPayment) seenAlerts.add("paid:" + paymentLink(newPayment));
        else if (newRequest) seenAlerts.add(paymentLink(newRequest));
        const unreadPayments = unread.length + paid.length;
        if (directReview) renderDirectReview([...result.incoming, ...result.outgoing].find(item => item.invoice_id === directReview));
        updateBadge(get("payments-unread"), unreadPayments, "payment updates");
        updateBadge(activityUnread, unreadPayments, "payment updates");
        const list = get("payments");
        list.replaceChildren();
        for (const [label, items] of [["Received", result.incoming], ["Sent", result.outgoing]]) {
            if (!items.length) continue;
            list.append(element("h3", {textContent:label}));
            for (const item of items) {
                const pending = item.status === "pending";
                const title = paymentTitle(item);
                const state = {pending:"Awaiting payment", awaiting:"Waiting for them to accept your friend request", declined:"Declined by payer", cancelled:"Cancelled", paid:"Paid"}[item.status];
                const received = label === "Received";
                const other = received ? item.sender : item.payer;
                const contact = friends.find(peer => peer.wallet === other);
                const identity = display(other, peerAgentId(contact));
                const row = element("div", {className:"payment-row"},
                    element("div", {className:"payment-row-party"},
                        element("strong", {textContent:identity}),
                        element("small", {textContent:received ? "From" : "To"})),
                    element("strong", {className:"payment-row-amount", textContent:item.amount + " BNB"}),
                    element("span", {className:"payment-state", textContent:state}));
                row.querySelector(".payment-state").dataset.state = item.status;
                if (item.kind !== "direct") row.title = title;
                const actions = element("div", {className:"msg-actions"});
                const canCancel = !received && (pending || item.status === "declined" || item.status === "awaiting");
                if (received || item.kind !== "direct" || item.status === "paid") {
                    const open = button(received && pending ? "Review and pay" : canCancel ? "Open invoice to cancel" : item.kind === "direct" ? (item.status === "paid" ? "View receipt" : "View request") : "View invoice");
                    open.addEventListener("click", () => run(open, () => received || item.kind === "direct"
                        ? openPayment(item, !received) : (location.hash = paymentLink(item))));
                    actions.append(open);
                }
                if (item.kind === "direct" && !received && pending) {
                    const cancel = button("Cancel request");
                    cancel.addEventListener("click", () => run(cancel, async () => {
                        await messagesRequest("payment-cancel", paymentFields(item));
                        await refreshPayments();
                    }));
                    actions.append(cancel);
                }
                if (received && pending) {
                    const decline = button("Decline");
                    decline.addEventListener("click", () => run(decline, () => declinePayment(item)));
                    actions.append(decline);
                }
                row.append(actions);
                list.append(row);
            }
        }
        if (!list.childElementCount) list.append(element("p", {textContent:"No payment requests."}));
        if (newPayment) showPaymentNotification(newPayment, true);
        else if (newRequest) showPaymentNotification(newRequest);
    }

    async function revealNotification(peer, sequence) {
        await revealThread(peer);
        if (!sequence || target?.wallet !== peer.wallet) return;
        if (sequence > (lastSequence ?? 0)) await readThread();
        const details = transcript.querySelector('[data-payment-sequence="' + sequence + '"] details');
        if (details) {
            details.open = true;
            details.scrollIntoView({ block: "nearest" });
        }
    }

    notificationOpen.addEventListener("click", () => run(notificationOpen, async () => {
        const peer = notificationPeer;
        const sequence = notificationRequest;
        const payment = notificationPayment;
        closeNotification();
        if (payment) return openPayment(payment, payment.sender === profile?.wallet);
        if (!peer) return;
        if (!viewingInbox()) {
            routedPeer = peer;
            routedRequest = sequence;
            location.hash = "messages";
        } else {
            await revealNotification(peer, sequence);
        }
    }));
    notificationDecline.addEventListener("click", () => {
        if (notificationPayment) void run(notificationDecline, () => declinePayment(notificationPayment));
    });
    document.getElementById("msg-notification-close").addEventListener("click", closeNotification);

    async function copySignInRequest() {
        try {
            await navigator.clipboard.writeText(signInRequest.value);
            message("Request copied. Paste it into Binance AI Pro.");
            return true;
        } catch {
            get("request-details").open = true;
            signInRequest.focus();
            signInRequest.select();
            message("Copy the selected text, then paste it into Binance AI Pro.");
        }
    }

    async function openWithSignature(fromPaste = false) {
        if (signingIn || get("start-manual").disabled || get("browser").disabled) return;
        let proof;
        try {
            proof = readSignature(signature.value);
        } catch {
            if (fromPaste) signInProgress.textContent = "Paste the completed signature from Binance AI Pro.";
            return;
        }
        signingIn = true;
        signature.readOnly = true;
        retrySignIn.hidden = true;
        signInProgress.textContent = "Opening your inbox…";
        try {
            await verify(proof);
        } catch (error) {
            signInProgress.textContent = error.message;
            retrySignIn.hidden = error.status === 401 || !challenge;
        } finally {
            signingIn = false;
            signature.readOnly = false;
        }
    }

    get("browser").addEventListener("click", () => run(get("browser"), () => {
        if (!signingIn && !get("start-manual").disabled) return start(true);
    }));
    get("start-manual").addEventListener("click", () => run(get("start-manual"), async () => {
        if (signingIn || get("browser").disabled) return;
        const request = start(false);
        if (globalThis.ClipboardItem && navigator.clipboard?.write) {
            try {
                const content = request.then(() => new Blob([signInRequest.value], {type:"text/plain"}));
                await navigator.clipboard.write([new ClipboardItem({"text/plain":content})]);
                openAiPro();
                return;
            } catch {
                await request;
            }
        } else {
            await request;
        }
        if (await copySignInRequest()) openAiPro();
    }));
    function openAiPro() {
        // Still within the click's user activation, so the browser allows the new tab.
        window.open("https://ai.binance.com", "_blank", "noopener,noreferrer");
        message("Copied. In Binance AI Pro, paste and press Enter, then confirm.");
    }
    get("copy").addEventListener("click", () => run(get("copy"), copySignInRequest));
    async function pasteSignature(quiet = false) {
        if (get("manual").hidden || signingIn) return;
        try {
            const text = await navigator.clipboard.readText();
            if (!text || text === signInRequest.value) {
                if (!quiet) signInProgress.textContent = "Copy the signature result in Binance AI Pro first.";
                return;
            }
            signature.value = text;
            await openWithSignature(!quiet);
        } catch {
            if (!quiet) { signature.focus(); signInProgress.textContent = "Paste the signature into the box (Cmd+V or Ctrl+V)."; }
        }
    }
    get("paste-signature").addEventListener("click", () => void pasteSignature());
    // When the person comes back from Binance AI Pro, read a copied signature by itself if the browser already allows it.
    window.addEventListener("focus", async () => {
        try {
            if ((await navigator.permissions.query({name: "clipboard-read"})).state === "granted") await pasteSignature(true);
        } catch { /* Not supported here. */ }
    });
    signature.addEventListener("input", event => void openWithSignature(event.inputType === "insertFromPaste"));
    retrySignIn.addEventListener("click", () => void openWithSignature(true));
    get("signout").addEventListener("click", () => run(get("signout"), async () => {
        await messagesRequest("signout");
        signedOut();
    }));
    get("invite-form").addEventListener("submit", event => {
        event.preventDefault();
        run(get("invite"), async () => {
            const query = get("friend").value.trim().toLowerCase();
            if (!/^[a-z0-9]{3,15}\.ai$/.test(query)) throw Error("Enter your friend’s Agent ID.");
            await messagesRequest("invite", { query });
            get("friend").value = "";
            message("Friend request sent.");
            await refreshFriends();
        });
    });
    older.addEventListener("click", () => run(older, () => readThread(before)));
    async function sendChat(text, onSent) {
        const peer = target;
        const session = profile;
        const revision = readRevision;
        if (!text || !peer || !session) return;
        if (encoder.encode(text).length > 4000) throw new Error("Shorten this message before sending.");
        const key = peer.wallet + ":" + text;
        let payload = pendingDrafts.get(key);
        if (!payload) {
            const result = await messagesRequest("thread", { peer: peer.wallet });
            if (revision !== readRevision) return;
            const cryptoKey = await keyFor(peer, result.publicKey);
            payload = await encryptMessage(cryptoKey, text, session.wallet, peer.wallet);
            if (revision !== readRevision) return;
            if (pendingDrafts.size >= 20) pendingDrafts.delete(pendingDrafts.keys().next().value);
            pendingDrafts.set(key, payload);
        }
        await messagesRequest("send", { peer: peer.wallet, ...payload });
        pendingDrafts.delete(key);
        if (revision !== readRevision) return;
        onSent();
        await readThread(null, revision);
        if (revision === readRevision) transcript.scrollTop = transcript.scrollHeight;
        await refreshFriends();
    }

    composer.addEventListener("submit", event => {
        event.preventDefault();
        run(get("send"), () => {
            const text = compose.value.trim();
            return sendChat(text, () => {
                if (compose.value.trim() === text) compose.value = "";
            });
        });
    });

    // Chat requests become on-chain REEP requests: review and approve creation, then the friend is alerted.
    paymentForm.addEventListener("submit", event => {
        event.preventDefault();
        run(get("payment-send"), async () => {
            const peer = target;
            const session = profile;
            if (!peer || !session) return;
            const amount = formatBNB(toWei(paymentAmount.value.trim()));
            const [sender, payer] = await Promise.all([
                session.handle || readAgenticName(session.wallet),
                peerAgentId(peer) || readAgenticName(peer.wallet)
            ]);
            if (session !== profile || peer !== target) return;
            if (!sender || !payer) throw Error("Both people need a registered Agent ID to send a payment request.");
            const field = id => document.getElementById("chain-" + id);
            if (!field("create")) throw Error("On-chain payments are unavailable.");
            field("amount").value = amount;
            field("payer").value = payer;
            if (!field("sender").readOnly) field("sender").value = sender;
            paymentForm.hidden = true;
            paymentAmount.value = "";
            location.hash = "onchain";
            field("create").scrollIntoView({ block: "start" });
            field("status").textContent = "Check the request for " + payer + " and choose Create request. You approve it in your wallet, then " + payer + " gets an alert.";
        });
    });

    async function checkRoute() {
        get("browser").hidden = !wallet?.();
        if (!root.hidden && !address.value) address.value = agenticIdentity?.() || "";
        if (!initialized) {
            initialized = true;
            await loadProfile();
        }
        if (location.hash === "#activity" && routedPaymentReview) {
            routedPaymentReview = false;
            get("direct-review").scrollIntoView({block:"nearest"});
        }
        if (viewingInbox() && routedPeer && profile) {
            const peer = routedPeer;
            const sequence = routedRequest;
            routedPeer = routedRequest = undefined;
            try { await revealNotification(peer, sequence); } catch (error) { report(error); }
        }
        if (viewingInbox() && shareDraft && profile) {
            try {
                await refreshFriends();
                await openShareDraft();
            } catch (error) {
                report(error);
            }
        }
        if (viewingInbox() && tokenDraft) {
            fillTokenDraft();
            if (tokenDraft) message(profile
                ? "Choose a friend to share this token. Existing message drafts stay in the composer."
                : "Open your inbox, then choose a friend to share this token.");
        }
        await poll();
    }

    async function poll() {
        if (polling || document.hidden || !profile) return;
        polling = true;
        try {
            await Promise.all([refreshFriends(), refreshPayments()]);
            const payment = reviewedPayment;
            if (payment?.status === "pending" && payment.payer === profile?.wallet) {
                const receipt = browserReceipt(payment);
                if (receipt?.pending) await verifyDirectReceipt(payment, receipt.hash, true);
            }
            if (viewingInbox() && target && !composer.hidden) {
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

    onWalletAccount(() => { if (reviewedPayment) renderDirectReview(reviewedPayment); });
    window.addEventListener("hashchange", () => queueMicrotask(checkRoute));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void poll(); });
    void checkRoute();
    // Check every 10 seconds in the inbox and every 20 seconds elsewhere. Hidden tabs don't poll.
    (function schedule() {
        setTimeout(() => { void poll().finally(schedule); }, viewingInbox() ? 10000 : 20000);
    })();
}
