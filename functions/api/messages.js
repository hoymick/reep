import { createPublicClient, http, parseAbi, recoverTypedDataAddress } from "viem";
import { bsc } from "viem/chains";
import { paymentNotificationSchema, paymentNotifications, paymentNotificationAction } from "./payment-notifications.mjs";
import { allow, clientKey, rateLimitSchema } from "./rate-limit.mjs";
import { pair } from "./friends.mjs";

const bnb = createPublicClient({
    chain: bsc,
    transport: http("https://bsc-dataseed.bnbchain.org", { timeout: 4500, retryCount: 1 })
});
const registry = "0x60b9262456de011f7d15a54cdd8c48baaa8b022f";
const registryAbi = parseAbi(["function handleOf(address wallet) view returns (string)"]);
const addressPattern = /^0x[0-9a-f]{40}$/i;
const handlePattern = /^[a-z0-9]{3,15}\.ai$/;
const tokenPattern = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const cookieName = "__Host-reep-messages";
const sessionSeconds = 60 * 60 * 24 * 7; // A week: a session opens the inbox only and can never move funds.
const friendAgentIds = new Map();
const schema = [
    `CREATE TABLE IF NOT EXISTS msg_profiles (
        wallet TEXT PRIMARY KEY, handle TEXT UNIQUE, public_key TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS msg_challenges (
        nonce TEXT PRIMARY KEY, wallet TEXT NOT NULL, public_key TEXT NOT NULL,
        discoverable INTEGER NOT NULL, expires INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS msg_sessions (
        digest TEXT PRIMARY KEY, wallet TEXT NOT NULL, expires INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS msg_friends (
        first_wallet TEXT NOT NULL, second_wallet TEXT NOT NULL, requester TEXT NOT NULL,
        accepted INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
        PRIMARY KEY (first_wallet, second_wallet)
    )`,
    "CREATE INDEX IF NOT EXISTS msg_friends_second ON msg_friends(second_wallet, created)",
    `CREATE TABLE IF NOT EXISTS msg_messages (
        sequence INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, first_wallet TEXT NOT NULL,
        second_wallet TEXT NOT NULL, sender TEXT NOT NULL, nonce TEXT NOT NULL,
        ciphertext TEXT NOT NULL, created INTEGER NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS msg_thread ON msg_messages(first_wallet, second_wallet, sequence)",
    "CREATE INDEX IF NOT EXISTS msg_sender ON msg_messages(sender, created)",
    `CREATE TABLE IF NOT EXISTS msg_blocks (
        wallet TEXT NOT NULL, blocked TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY (wallet, blocked)
    )`,
    rateLimitSchema,
    `CREATE TABLE IF NOT EXISTS msg_read_cursors (
        wallet TEXT NOT NULL, peer TEXT NOT NULL, sequence INTEGER NOT NULL,
        PRIMARY KEY (wallet, peer)
    )`,
    ...paymentNotificationSchema
];
let pendingSchema;

function initialize(db) {
    pendingSchema ??= db.batch(schema.map(sql => db.prepare(sql))).catch(error => {
        pendingSchema = undefined;
        throw error;
    });
    return pendingSchema;
}

function hex(bytes) {
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function randomToken() {
    return hex(crypto.getRandomValues(new Uint8Array(32)));
}

async function digest(text) {
    return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

function json(value, status = 200, headers = {}) {
    return Response.json(value, {
        status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }
    });
}

function fail(message, status = 400) {
    return json({ error: message }, status);
}

function sessionCookie(value, maxAge) {
    return cookieName + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" + maxAge;
}

function walletAddress(value) {
    return typeof value === "string" && addressPattern.test(value) ? value.toLowerCase() : null;
}

function sessionToken(request) {
    const item = request.headers.get("Cookie")?.split(/;\s*/).find(part => part.startsWith(cookieName + "="));
    const token = item?.slice(cookieName.length + 1);
    return tokenPattern.test(token ?? "") ? token : null;
}

async function normalizeKey(value) {
    if (value?.kty !== "EC" || value.crv !== "P-256" ||
        ![value.x, value.y].every(item => typeof item === "string" && /^[\w-]{43}$/.test(item))) return null;
    const key = { kty: "EC", crv: "P-256", x: value.x, y: value.y };
    try {
        await crypto.subtle.importKey("jwk", key, { name: "ECDH", namedCurve: "P-256" }, false, []);
        return JSON.stringify(key);
    } catch {
        return null;
    }
}

async function typedData(origin, challenge) {
    return {
        domain: { name: "REEP Messages", version: "1", chainId: 56 },
        types: {
            EIP712Domain: [
                { name: "name", type: "string" }, { name: "version", type: "string" },
                { name: "chainId", type: "uint256" }
            ],
            MessagingSignIn: [
                { name: "wallet", type: "address" }, { name: "website", type: "string" },
                { name: "challenge", type: "bytes32" }, { name: "deviceKey", type: "bytes32" },
                { name: "listAgentId", type: "bool" }, { name: "expiresAt", type: "uint256" }
            ]
        },
        primaryType: "MessagingSignIn",
        message: {
            wallet: challenge.wallet, website: origin, challenge: "0x" + challenge.nonce,
            deviceKey: "0x" + await digest(challenge.public_key),
            listAgentId: Boolean(challenge.discoverable), expiresAt: challenge.expires
        }
    };
}

function signatureCandidates(value) {
    if (typeof value !== "string") return [];
    const data = value.replace(/^0x/i, "").toLowerCase();
    // Binance can return the two signature coordinates without the recovery byte.
    if (/^[0-9a-f]{128}$/.test(data)) return ["0x" + data + "1b", "0x" + data + "1c"];
    if (!/^[0-9a-f]{130}$/.test(data)) return [];
    const end = data.slice(-2);
    if (end === "00" || end === "01") return ["0x" + data.slice(0, -2) + (end === "00" ? "1b" : "1c")];
    return end === "1b" || end === "1c" ? ["0x" + data] : [];
}

async function verifiesWallet(data, signatures, wallet) {
    for (const signature of signatures) {
        const signer = await recoverTypedDataAddress({...data, signature}).catch(() => null);
        if (signer?.toLowerCase() === wallet) return true;
    }
    // Preserve the contract-wallet verification path for complete signatures.
    return signatures.length === 1 && await bnb.verifyTypedData({...data, signature: signatures[0], address: wallet});
}

async function registeredHandle(wallet) {
    const handle = await bnb.readContract({
        address: registry, abi: registryAbi, functionName: "handleOf", args: [wallet]
    });
    const full = handle.toLowerCase().replace(/(?:\.ai)?$/, ".ai");
    return handlePattern.test(full) ? full : null;
}

async function signIn(db, origin, body, now, previousToken) {
    const signatures = signatureCandidates(body.signature);
    if (!tokenPattern.test(body.nonce ?? "") || !signatures.length) return fail("Enter a valid wallet signature.");
    const challenge = await db.prepare("SELECT * FROM msg_challenges WHERE nonce = ? AND expires > ?")
        .bind(body.nonce, now).first();
    if (!challenge) return fail("This sign-in expired or was already used. Start a new sign-in.", 401);
    const { types: { MessagingSignIn }, ...data } = await typedData(origin, challenge);
    try {
        if (!await verifiesWallet({...data, types:{MessagingSignIn}}, signatures, challenge.wallet)) {
            return fail("This signature doesn’t match this REEP request. Check your Binance wallet and sign the latest request.", 401);
        }
    } catch {
        return fail("Wallet ownership could not be verified.", 401);
    }
    const existing = await db.prepare("SELECT public_key FROM msg_profiles WHERE wallet = ?")
        .bind(challenge.wallet).first();
    const reset = Boolean(existing && existing.public_key !== challenge.public_key);
    if (reset && body.reset !== true) {
        return json({ error: "This profile is linked to its original browser. Open REEP there to read your messages, or reset your inbox on this browser.",
            code: "device-mismatch" }, 409);
    }
    let handle = null;
    if (challenge.discoverable) {
        try {
            handle = await registeredHandle(challenge.wallet);
        } catch {
            return fail("Agent ID verification is temporarily unavailable. Retry or choose wallet address discovery.", 503);
        }
    }
    const token = randomToken();
    const expires = now + sessionSeconds;
    const statements = [
        // A signed reset moves the profile to this browser's key and ends sessions on other browsers.
        ...(reset ? [
            db.prepare(`UPDATE msg_profiles SET public_key = (SELECT public_key FROM msg_challenges WHERE nonce = ? AND expires > ?)
                WHERE wallet = ? AND EXISTS (SELECT 1 FROM msg_challenges WHERE nonce = ? AND expires > ?)`)
                .bind(body.nonce, now, challenge.wallet, body.nonce, now),
            db.prepare("DELETE FROM msg_sessions WHERE wallet = ?").bind(challenge.wallet)
        ] : []),
        db.prepare(`INSERT INTO msg_profiles (wallet, handle, public_key)
            SELECT wallet, ?, public_key FROM msg_challenges WHERE nonce = ? AND expires > ?
            ON CONFLICT(wallet) DO UPDATE SET handle = excluded.handle WHERE public_key = excluded.public_key`)
            .bind(handle, body.nonce, now),
        db.prepare(`INSERT INTO msg_sessions (digest, wallet, expires)
            SELECT ?, c.wallet, ? FROM msg_challenges c JOIN msg_profiles p ON p.wallet = c.wallet
            WHERE c.nonce = ? AND c.expires > ? AND p.public_key = c.public_key`)
            .bind(await digest(token), expires, body.nonce, now),
        db.prepare("DELETE FROM msg_challenges WHERE nonce = ? OR expires <= ?").bind(body.nonce, now),
        db.prepare("DELETE FROM msg_sessions WHERE expires <= ? OR digest = ?")
            .bind(now, previousToken ? await digest(previousToken) : "")
    ];
    let results;
    try {
        results = await db.batch(statements);
    } catch (error) {
        if (String(error).includes("msg_profiles.handle")) return fail("That Agent ID is already listed by another profile.", 409);
        throw error;
    }
    if (!results[reset ? 3 : 1].meta.changes) return fail("Sign-in changed or expired. Start a new sign-in.", 409);
    return json({ profile: { wallet: challenge.wallet, handle } }, 200, { "Set-Cookie": sessionCookie(token, sessionSeconds) });
}

async function friendAgentId(wallet) {
    const now = Date.now();
    const cached = friendAgentIds.get(wallet);
    if (cached && cached.expires > now) return cached.value;
    let value = null;
    let expires = now + 600_000;
    try {
        value = await registeredHandle(wallet);
    } catch {
        // Keep the address label available during a registry outage and retry later.
        expires = now + 30_000;
    }
    if (friendAgentIds.size >= 512) friendAgentIds.delete(friendAgentIds.keys().next().value);
    friendAgentIds.set(wallet, {value, expires});
    return value;
}

async function friendList(db, wallet) {
    const result = await db.prepare(`WITH viewer(wallet) AS (VALUES (?))
        SELECT p.wallet, p.handle, f.requester, f.accepted, newest.sequence AS latest,
          newest.created AS latest_at,
          (SELECT COUNT(*) FROM msg_messages m
           WHERE m.first_wallet = f.first_wallet AND m.second_wallet = f.second_wallet
             AND m.sender = p.wallet AND m.sequence > COALESCE(c.sequence, 0)) AS unread,
          (SELECT MAX(m.sequence) FROM msg_messages m
           WHERE m.first_wallet = f.first_wallet AND m.second_wallet = f.second_wallet
             AND m.sender = p.wallet AND m.sequence > COALESCE(c.sequence, 0)) AS latest_unread
        FROM viewer v JOIN msg_friends f ON f.first_wallet = v.wallet OR f.second_wallet = v.wallet
        JOIN msg_profiles p ON p.wallet = CASE WHEN f.first_wallet = v.wallet THEN f.second_wallet ELSE f.first_wallet END
        LEFT JOIN msg_read_cursors c ON c.wallet = v.wallet AND c.peer = p.wallet
        LEFT JOIN msg_messages newest ON f.accepted = 1 AND newest.sequence = (
          SELECT MAX(m.sequence) FROM msg_messages m
          WHERE m.first_wallet = f.first_wallet AND m.second_wallet = f.second_wallet
        )
        ORDER BY f.accepted DESC, newest.sequence DESC, f.created DESC LIMIT 200`).bind(wallet).all();
    // Discovery controls whether new contacts can search for the ID. Existing friends can see it.
    const friends = await Promise.all(result.results.map(async peer => peer.accepted && !peer.handle
        ? {...peer, agent_id: await friendAgentId(peer.wallet)}
        : peer));
    return json({friends});
}

async function invite(db, wallet, query, now) {
    const identifier = typeof query === "string" ? query.trim().toLowerCase() : "";
    const target = walletAddress(identifier) || (handlePattern.test(identifier) ? identifier : null);
    if (!target) return fail("Enter a full wallet address or registered .ai username.");
    const other = await db.prepare("SELECT wallet FROM msg_profiles WHERE wallet = ? OR handle = ?")
        .bind(target, target).first();
    if (!other) return fail("This friend needs to set up REEP Messages first. For .ai usernames, they also need to enable Agent ID discovery.", 404);
    if (wallet === other.wallet) return fail("This is your own messaging profile.");
    const blocked = await db.prepare("SELECT 1 FROM msg_blocks WHERE (wallet = ? AND blocked = ?) OR (wallet = ? AND blocked = ?)")
        .bind(wallet, other.wallet, other.wallet, wallet).first();
    // Answer as if the profile doesn't exist, so a block isn't revealed.
    if (blocked) return fail("This friend needs to set up REEP Messages first. For .ai usernames, they also need to enable Agent ID discovery.", 404);
    const [first, second] = pair(wallet, other.wallet);
    const result = await db.prepare(`INSERT INTO msg_friends (first_wallet, second_wallet, requester, created)
        SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM msg_friends WHERE requester = ?) < 100
        ON CONFLICT(first_wallet, second_wallet) DO NOTHING`).bind(first, second, wallet, now, wallet).run();
    if (!result.meta.changes) {
        const friend = await db.prepare("SELECT accepted, requester FROM msg_friends WHERE first_wallet = ? AND second_wallet = ?")
            .bind(first, second).first();
        if (!friend) return fail("Your profile has reached its friend request limit.", 429);
        return fail(friend.accepted ? "You are already friends." : friend.requester === wallet
            ? "Your friend request is already pending." : "You have an incoming request from this friend.", 409);
    }
    return json({ ok: true });
}

async function friendAction(db, action, wallet, peer, now) {
    const [first, second] = pair(wallet, peer);
    if (action === "remove" || action === "block") {
        const statements = [db.prepare("DELETE FROM msg_friends WHERE first_wallet = ? AND second_wallet = ?").bind(first, second)];
        if (action === "block") {
            statements.push(db.prepare("INSERT OR IGNORE INTO msg_blocks (wallet, blocked, created) VALUES (?, ?, ?)").bind(wallet, peer, now));
        }
        const results = await db.batch(statements);
        return action === "block" || results[0].meta.changes ? json({ ok: true }) : fail("This contact is no longer available.", 404);
    }
    if (action === "unblock") {
        await db.prepare("DELETE FROM msg_blocks WHERE wallet = ? AND blocked = ?").bind(wallet, peer).run();
        return json({ ok: true });
    }
    const sql = action === "accept"
        ? "UPDATE msg_friends SET accepted = 1 WHERE first_wallet = ? AND second_wallet = ? AND accepted = 0 AND requester <> ?"
        : "DELETE FROM msg_friends WHERE first_wallet = ? AND second_wallet = ? AND accepted = 0";
    const statement = db.prepare(sql);
    const result = await (action === "accept" ? statement.bind(first, second, wallet) : statement.bind(first, second)).run();
    return result.meta.changes ? json({ ok: true }) : fail("This request is no longer available.", 404);
}

async function conversation(db, action, wallet, peer, body, now) {
    const [first, second] = pair(wallet, peer);
    const friend = await db.prepare(`SELECT p.public_key FROM msg_friends f JOIN msg_profiles p ON p.wallet = ?
        WHERE f.first_wallet = ? AND f.second_wallet = ? AND f.accepted = 1`).bind(peer, first, second).first();
    if (!friend) return fail("Both people must be friends before messaging.", 403);
    if (action === "send") {
        if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/.test(body.id) ||
            typeof body.iv !== "string" || !/^[\w-]{16}$/.test(body.iv) ||
            typeof body.ciphertext !== "string" || !/^[\w-]{23,5500}$/.test(body.ciphertext)) {
            return fail("Invalid encrypted message.");
        }
        const existing = await db.prepare("SELECT first_wallet, second_wallet, sender FROM msg_messages WHERE id = ?").bind(body.id).first();
        if (existing) {
            // A retried send is fine. An ID taken by another conversation is not.
            return existing.sender === wallet && existing.first_wallet === first && existing.second_wallet === second
                ? json({ ok: true }) : fail("Send the message again.", 409);
        }
        if (!await allow(db, "send:" + wallet, 30, 60, now)) return fail("You're sending messages too quickly. Wait a minute and try again.", 429);
        await db.prepare(`INSERT INTO msg_messages (id, first_wallet, second_wallet, sender, nonce, ciphertext, created)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
            .bind(body.id, first, second, wallet, body.iv, body.ciphertext, now).run();
        return json({ ok: true });
    }
    if (action === "read") {
        const { sequence } = body;
        if (!Number.isSafeInteger(sequence) || sequence < 1) return fail("Invalid message cursor.");
        const result = await db.prepare(`INSERT INTO msg_read_cursors (wallet, peer, sequence)
            SELECT ?, ?, sequence FROM msg_messages WHERE sequence = ? AND first_wallet = ? AND second_wallet = ?
            ON CONFLICT(wallet, peer) DO UPDATE SET sequence = MAX(excluded.sequence, msg_read_cursors.sequence)`)
            .bind(wallet, peer, sequence, first, second).run();
        return result.meta.changes ? json({ ok: true }) : fail("Message does not belong to this conversation.", 404);
    }
    const after = body.after ?? null;
    const cursor = after ?? body.before ?? Number.MAX_SAFE_INTEGER;
    if (!Number.isSafeInteger(cursor) || cursor < 1) return fail("Invalid message cursor.");
    const range = after === null ? "sequence < ? ORDER BY sequence DESC" : "sequence > ? ORDER BY sequence ASC";
    const rows = await db.prepare(`SELECT sequence, id, sender, nonce AS iv, ciphertext, created FROM msg_messages
        WHERE first_wallet = ? AND second_wallet = ? AND ${range} LIMIT 51`)
        .bind(first, second, cursor).all();
    const messages = rows.results.slice(0, 50);
    if (after === null) messages.reverse();
    return json({
        publicKey: JSON.parse(friend.public_key), messages,
        before: after === null && rows.results.length > 50 ? messages[0].sequence : null
    });
}

export async function onRequestPost({ request, env }) {
    const origin = new URL(request.url).origin;
    if (request.headers.get("Origin") !== origin || !request.headers.get("Content-Type")?.startsWith("application/json")) {
        return fail("Open REEP to use Messages.", 403);
    }
    const db = env.REEP_DB;
    if (!db) return fail("Messaging storage is unavailable.", 503);
    try {
        const reader = request.body?.getReader();
        if (!reader) return fail("Invalid request.");
        const decoder = new TextDecoder();
        let raw = "";
        let size = 0;
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 8192) {
                await reader.cancel();
                return fail("Request is too large.", 413);
            }
            raw += decoder.decode(value, { stream: true });
        }
        let body;
        try { body = JSON.parse(raw + decoder.decode()); } catch { return fail("Invalid request."); }
        if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Invalid request.");
        await initialize(db);
        const now = Math.floor(Date.now() / 1000);
        const { action } = body;
        if (action === "challenge") {
            const wallet = walletAddress(body.wallet);
            const publicKey = await normalizeKey(body.publicKey);
            if (!wallet || !publicKey) return fail("Enter a valid wallet address and use a secure browser.");
            // Limited per visitor, not per wallet, so nobody can lock another wallet out of signing in.
            if (!await allow(db, "challenge:" + await clientKey(request), 20, 600, now)) {
                return fail("Too many sign-in attempts. Wait a few minutes and try again.", 429);
            }
            const challenge = {
                nonce: randomToken(), wallet, public_key: publicKey,
                discoverable: body.discoverable === true ? 1 : 0, expires: now + 600
            };
            await db.batch([
                db.prepare("DELETE FROM msg_challenges WHERE expires <= ?").bind(now),
                db.prepare("INSERT INTO msg_challenges VALUES (?, ?, ?, ?, ?)")
                    .bind(challenge.nonce, wallet, publicKey, challenge.discoverable, challenge.expires)
            ]);
            return json({ nonce: challenge.nonce, typedData: await typedData(origin, challenge) });
        }
        if (action === "payment-notify") {
            // The creation transaction itself proves who made the request, so the creator needs no inbox sign-in.
            if (!await allow(db, "notify:" + await clientKey(request), 30, 600, now)) {
                return fail("Too many notifications. Wait a few minutes and try again.", 429);
            }
            const hash = typeof body.hash === "string" && /^0x[0-9a-f]{64}$/i.test(body.hash) ? body.hash : null;
            const transaction = hash && await bnb.request({ method: "eth_getTransactionByHash", params: [hash] }).catch(() => null);
            const creator = walletAddress(transaction?.from);
            if (!creator) return fail("Wait for the request to confirm on-chain, then retry.", 409);
            return json(...await paymentNotificationAction(db, creator, action, body, now));
        }
        const token = sessionToken(request);
        if (action === "verify") return await signIn(db, origin, body, now, token);
        if (action === "signout") {
            if (token) await db.prepare("DELETE FROM msg_sessions WHERE digest = ?").bind(await digest(token)).run();
            return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
        }
        const user = token && await db.prepare(`SELECT p.wallet, p.handle, p.public_key
            FROM msg_sessions s JOIN msg_profiles p ON p.wallet = s.wallet
            WHERE s.digest = ? AND s.expires > ?`).bind(await digest(token), now).first();
        if (!user) return fail("Sign in to REEP Messages.", 401);
        if (action === "me") return json({ profile: { wallet: user.wallet, handle: user.handle, publicKey: JSON.parse(user.public_key) } });
        if (action === "friends") return await friendList(db, user.wallet);
        if (action === "payment-notifications") return json(await paymentNotifications(db, user.wallet, now));
        if (typeof action === "string" && action.startsWith("payment-")) {
            return json(...await paymentNotificationAction(db, user.wallet, action, body, now));
        }
        if (action === "invite") return await invite(db, user.wallet, body.query, now);
        const peer = walletAddress(body.peer);
        if (!peer || peer === user.wallet) return fail("Choose a valid friend.");
        if (["accept", "dismiss", "remove", "block", "unblock"].includes(action)) return await friendAction(db, action, user.wallet, peer, now);
        if (action === "thread" || action === "send" || action === "read") return await conversation(db, action, user.wallet, peer, body, now);
        return fail("Unknown messaging action.");
    } catch (error) {
        console.error("REEP Messages", error?.message);
        return fail("Messages are temporarily unavailable. Try again.", 503);
    }
}
