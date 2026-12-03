import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { onRequestPost as messages } from "../functions/api/messages.js";
import { onRequestPost as ask } from "../functions/api/ask.js";
import { onRequestPost as staking } from "../functions/api/staking.js";
import { prepareStake } from "../dist/send.mjs";

const origin = "https://localhost";

function database() {
    const sqlite = new DatabaseSync(":memory:");
    return {
        sqlite,
        prepare(sql) {
            function bind(...args) {
                return {
                    first: async () => sqlite.prepare(sql).get(...args),
                    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
                    run: async () => ({ meta: sqlite.prepare(sql).run(...args) })
                };
            }
            return { ...bind(), bind };
        },
        async batch(statements) {
            sqlite.exec("BEGIN");
            try {
                const results = [];
                for (const statement of statements) results.push(await statement.run());
                sqlite.exec("COMMIT");
                return results;
            } catch (error) {
                sqlite.exec("ROLLBACK");
                throw error;
            }
        }
    };
}

const db = database();
let visitor = 0;

async function dispatch(action, args = {}, cookie = "", ip = "10.0.0." + (++visitor % 250)) {
    const request = new Request(origin + "/api/messages", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie, "CF-Connecting-IP": ip },
        body: JSON.stringify({ action, ...args })
    });
    const response = await messages({ request, env: { REEP_DB: db } });
    return { status: response.status, body: await response.json(), cookie: response.headers.get("Set-Cookie")?.split(";")[0] };
}

async function deviceKey() {
    const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
    return { kty, crv, x, y };
}

async function user() {
    const signer = privateKeyToAccount(generatePrivateKey());
    return { signer, wallet: signer.address.toLowerCase(), publicKey: await deviceKey() };
}

async function signIn(account, extra = {}) {
    const challenge = await dispatch("challenge", { wallet: account.wallet, publicKey: account.publicKey, discoverable: false });
    assert.equal(challenge.status, 200, challenge.body.error);
    const signature = await account.signer.signTypedData(challenge.body.typedData);
    return { ...(await dispatch("verify", { nonce: challenge.body.nonce, signature, ...extra })), nonce: challenge.body.nonce, signature };
}

async function friends(a, b) {
    assert.equal((await dispatch("invite", { query: b.account.wallet }, a.cookie)).status, 200);
    assert.equal((await dispatch("accept", { peer: a.account.wallet }, b.cookie)).status, 200);
}

async function session(account) {
    const result = await signIn(account);
    assert.equal(result.status, 200, result.body.error);
    return { ...result, account };
}

function message(id = crypto.randomUUID()) {
    return { id, iv: "A".repeat(16), ciphertext: "B".repeat(40) };
}

test("delegation checks are accepted by the staking endpoint", async context => {
    const word = value => BigInt(value).toString(16).padStart(64, "0");
    const seen = [];
    context.mock.method(globalThis, "fetch", async (_url, init) => {
        const { method, params } = JSON.parse(init.body);
        seen.push(method);
        let result;
        if (method === "eth_call" && params[0].data === "0x38409988") result = "0x" + word(10n ** 18n);
        else if (method === "eth_call") result = "0x" + word(1) + word(0) + word(0);
        else if (method === "eth_getBalance") result = "0x" + (5n * 10n ** 18n).toString(16);
        else if (method === "eth_estimateGas") result = "0x5208";
        return Response.json({ jsonrpc: "2.0", id: 1, result });
    });
    // The same path the app takes: every read goes through /api/staking.
    const read = async (method, params) => {
        const response = await staking({ request: new Request(origin + "/api/staking", { method: "POST", body: JSON.stringify({ method, params }) }) });
        const body = await response.json();
        assert.equal(response.status, 200, method + " was refused: " + body.error);
        return body.result;
    };
    const review = await prepareStake({ from: "0x" + "ab".repeat(20), validator: "0x" + "cd".repeat(20), amount: "1.5" }, read);
    assert.equal(review.transaction.to, "0x0000000000000000000000000000000000002002");
    assert.equal(BigInt(review.transaction.value), 15n * 10n ** 17n);
    assert.deepEqual(seen.sort(), ["eth_call", "eth_call", "eth_estimateGas", "eth_getBalance"]);
});

test("friends can be removed or blocked, and a block stops invites and payment requests", async () => {
    const [alice, bob] = await Promise.all([user(), user()]);
    const a = await session(alice);
    const b = await session(bob);
    await friends(a, b);
    assert.equal((await dispatch("send", { peer: bob.wallet, ...message() }, a.cookie)).status, 200);

    assert.equal((await dispatch("remove", { peer: alice.wallet }, b.cookie)).status, 200);
    assert.equal((await dispatch("thread", { peer: bob.wallet }, a.cookie)).status, 403);
    assert.equal((await dispatch("remove", { peer: alice.wallet }, b.cookie)).status, 404);

    await friends(a, b);
    assert.equal((await dispatch("block", { peer: alice.wallet }, b.cookie)).status, 200);
    assert.equal((await dispatch("send", { peer: bob.wallet, ...message() }, a.cookie)).status, 403);
    assert.equal((await dispatch("invite", { query: bob.wallet }, a.cookie)).status, 404);
    assert.equal((await dispatch("invite", { query: alice.wallet }, b.cookie)).status, 404);
    assert.equal((await dispatch("friends", {}, a.cookie)).body.friends.length, 0);

    assert.equal((await dispatch("unblock", { peer: alice.wallet }, b.cookie)).status, 200);
    assert.equal((await dispatch("invite", { query: bob.wallet }, a.cookie)).status, 200);
});

test("message sending is rate limited and a retried send is not a duplicate", async () => {
    const [alice, bob] = await Promise.all([user(), user()]);
    const a = await session(alice);
    const b = await session(bob);
    await friends(a, b);
    const first = message();
    assert.equal((await dispatch("send", { peer: bob.wallet, ...first }, a.cookie)).status, 200);
    assert.equal((await dispatch("send", { peer: bob.wallet, ...first }, a.cookie)).status, 200);
    // The same ID can't be reused by someone else.
    assert.equal((await dispatch("send", { peer: alice.wallet, ...first }, b.cookie)).status, 409);
    const sent = [];
    for (let index = 0; index < 30; index++) sent.push((await dispatch("send", { peer: bob.wallet, ...message() }, a.cookie)).status);
    assert.equal(sent.filter(status => status === 200).length, 29);
    assert.equal(sent.at(-1), 429);
    const thread = await dispatch("thread", { peer: alice.wallet }, b.cookie);
    assert.equal(thread.body.messages.length, 30);
});

test("an inbox can be reset to a new browser only with the wallet's signature", async () => {
    const alice = await user();
    const original = await session(alice);
    const moved = { ...alice, publicKey: await deviceKey() };
    const refused = await signIn(moved);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "device-mismatch");

    const stranger = await user();
    const forged = await dispatch("verify", { nonce: refused.nonce, signature: await stranger.signer.signTypedData(
        (await dispatch("challenge", { wallet: alice.wallet, publicKey: moved.publicKey })).body.typedData), reset: true });
    assert.equal(forged.status, 401);

    const reset = await dispatch("verify", { nonce: refused.nonce, signature: refused.signature, reset: true });
    assert.equal(reset.status, 200, reset.body.error);
    const me = await dispatch("me", {}, reset.cookie);
    assert.equal(me.body.profile.publicKey.x, moved.publicKey.x);
    // The old browser is signed out.
    assert.equal((await dispatch("me", {}, original.cookie)).status, 401);
});

test("sign-in challenges are limited per visitor without locking out a wallet", async () => {
    const alice = await user();
    const fromOneVisitor = [];
    for (let index = 0; index < 21; index++) {
        fromOneVisitor.push((await dispatch("challenge", { wallet: alice.wallet, publicKey: alice.publicKey }, "", "192.0.2.9")).status);
    }
    assert.deepEqual(fromOneVisitor, [...Array(20).fill(200), 429]);
    // Someone else flooding challenges for this wallet doesn't stop its owner.
    assert.equal((await signIn(alice)).status, 200);
});

test("payment requests between friends are limited per day", async context => {
    const [alice, bob] = await Promise.all([user(), user()]);
    context.mock.method(globalThis, "fetch", async (_url, init) => {
        const { params } = JSON.parse(init.body);
        const name = Buffer.from(params[0].data.slice(138), "hex").toString().replace(/\0+$/, "");
        const wallet = name === "alice" ? alice.wallet : bob.wallet;
        return Response.json({ jsonrpc: "2.0", id: 1, result: "0x" + wallet.slice(2).padStart(64, "0") });
    });
    const a = await session(alice);
    const b = await session(bob);
    await friends(a, b);
    const statuses = [];
    for (let index = 0; index < 21; index++) {
        statuses.push((await dispatch("payment-create", { id: crypto.randomUUID(), sender: "alice.ai", payer: "bob.ai", amount: "0.001" }, a.cookie)).status);
    }
    assert.deepEqual(statuses, [...Array(20).fill(200), 429]);
});

test("one visitor can't use up the whole daily AI allocation", async () => {
    const aiDb = database();
    aiDb.sqlite.exec(readFileSync(new URL("../migrations/0001_ai_usage.sql", import.meta.url), "utf8"));
    let calls = 0;
    const env = { REEP_DB: aiDb, AI: { run: async () => { calls++; return { response: "An answer." }; } } };
    const question = ip => ask({ request: new Request(origin + "/api/ask", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": ip },
        body: JSON.stringify({ prompt: "What is gas?" })
    }), env });
    const statuses = [];
    for (let index = 0; index < 11; index++) statuses.push((await question("198.51.100.1")).status);
    assert.deepEqual(statuses, [...Array(10).fill(200), 429]);
    assert.equal((await question("198.51.100.2")).status, 200);
    assert.equal(calls, 11);
});
