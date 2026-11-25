import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { encodeFunctionResult, parseAbi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { onRequestPost } from "../functions/api/messages.js";
import { decryptMessage, deriveThreadKey, encryptMessage } from "../dist/messages-crypto.mjs";

const origin = "https://localhost";
const sqlite = new DatabaseSync(":memory:");
const db = {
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

async function dispatch(action, args = {}, cookie = "", requestOrigin = origin) {
    const request = new Request(origin + "/api/messages", {
        method: "POST", headers: { Origin: requestOrigin, "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ action, ...args })
    });
    const response = await onRequestPost({ request, env: { REEP_DB: db } });
    return { status: response.status, body: await response.json(), cookie: response.headers.get("Set-Cookie")?.split(";")[0] };
}

async function user() {
    const signer = privateKeyToAccount(generatePrivateKey());
    const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    return {
        signer, wallet: signer.address.toLowerCase(), privateKey: keys.privateKey,
        publicKey: await crypto.subtle.exportKey("jwk", keys.publicKey)
    };
}

async function login(account, discoverable = false) {
    const { status, body: { nonce, typedData } } = await dispatch("challenge", {
        wallet: account.wallet, publicKey: account.publicKey, discoverable
    });
    assert.equal(status, 200);
    const signature = await account.signer.signTypedData(typedData);
    const result = await dispatch("verify", { nonce, signature });
    assert.equal(result.status, 200, result.body.error);
    assert.equal(result.body.profile.wallet, account.wallet);
    return { ...result, nonce, signature };
}

test("two verified profiles invite, accept and exchange encrypted messages", async context => {
    const [alice, bob, stranger] = await Promise.all([user(), user(), user()]);
    const registryAbi = parseAbi(["function handleOf(address wallet) view returns (string)"]);
    context.mock.method(globalThis, "fetch", async (_url, init) => {
        const query = JSON.parse(init.body);
        assert.equal(query.method, "eth_call");
        assert.equal(query.params[0].to, "0x60b9262456de011f7d15a54cdd8c48baaa8b022f");
        assert.ok(query.params[0].data.endsWith(bob.wallet.slice(2)));
        return Response.json({
            jsonrpc: "2.0", id: query.id,
            result: encodeFunctionResult({ abi: registryAbi, functionName: "handleOf", result: "bobagent" })
        });
    });
    const a = await login(alice);
    const b = await login(bob, true);
    const c = await login(stranger);
    assert.equal(b.body.profile.handle, "bobagent.ai");
    assert.equal((await dispatch("verify", { nonce: a.nonce, signature: a.signature })).status, 401);
    assert.equal((await dispatch("friends")).status, 401);
    assert.equal((await dispatch("friends", {}, a.cookie, "https://elsewhere.invalid")).status, 403);

    assert.equal((await dispatch("invite", { query: "BobAgent.ai" }, a.cookie)).status, 200);
    assert.equal((await dispatch("invite", { query: bob.wallet }, a.cookie)).status, 409);
    assert.equal((await dispatch("accept", { peer: bob.wallet }, a.cookie)).status, 404);
    assert.equal((await dispatch("thread", { peer: bob.wallet }, a.cookie)).status, 403);
    assert.equal((await dispatch("friends", {}, b.cookie)).body.friends[0].requester, alice.wallet);
    assert.equal((await dispatch("accept", { peer: alice.wallet }, b.cookie)).status, 200);
    assert.equal((await dispatch("invite", { query: alice.wallet }, c.cookie)).status, 200);
    assert.equal((await dispatch("thread", { peer: alice.wallet }, c.cookie)).status, 403);

    const aThread = await dispatch("thread", { peer: bob.wallet }, a.cookie);
    const aKey = await deriveThreadKey(alice.privateKey, aThread.body.publicKey, alice.wallet, bob.wallet, origin);
    const data = await encryptMessage(aKey, "Only Alice and Bob can read this.", alice.wallet, bob.wallet);
    assert.equal((await dispatch("send", { peer: bob.wallet, ...data }, a.cookie)).status, 200);
    assert.equal((await dispatch("send", { peer: bob.wallet, ...data }, a.cookie)).status, 200);
    const bThread = await dispatch("thread", { peer: alice.wallet }, b.cookie);
    assert.equal(bThread.body.messages.length, 1);
    const [row] = bThread.body.messages;
    assert.equal(row.ciphertext, data.ciphertext);
    assert.equal(sqlite.prepare("SELECT ciphertext FROM msg_messages").get().ciphertext, data.ciphertext);
    let bobChat = (await dispatch("friends", {}, b.cookie)).body.friends.find(peer => peer.wallet === alice.wallet);
    assert.equal(bobChat.latest, row.sequence);
    assert.equal(bobChat.latest_unread, row.sequence);
    assert.equal(bobChat.unread, 1);
    assert.equal((await dispatch("friends", {}, a.cookie)).body.friends[0].unread, 0);
    assert.equal((await dispatch("read", { peer: alice.wallet, sequence: row.sequence }, c.cookie)).status, 403);
    assert.equal((await dispatch("read", { peer: alice.wallet, sequence: row.sequence + 1 }, b.cookie)).status, 404);
    assert.equal((await dispatch("read", { peer: alice.wallet, sequence: row.sequence }, b.cookie)).status, 200);
    bobChat = (await dispatch("friends", {}, b.cookie)).body.friends.find(peer => peer.wallet === alice.wallet);
    assert.equal(bobChat.unread, 0);
    assert.equal(bobChat.latest_unread, null);
    const bKey = await deriveThreadKey(bob.privateKey, bThread.body.publicKey, bob.wallet, alice.wallet, origin);
    assert.equal(await decryptMessage(bKey, row, bob.wallet), "Only Alice and Bob can read this.");
    await assert.rejects(decryptMessage(bKey, { ...row, sender: bob.wallet }, bob.wallet));
    const reply = await encryptMessage(bKey, "Confirmed.", bob.wallet, alice.wallet);
    assert.equal((await dispatch("send", { peer: alice.wallet, ...reply }, b.cookie)).status, 200);
    const updated = await dispatch("thread", { peer: bob.wallet }, a.cookie);
    assert.equal(await decryptMessage(aKey, updated.body.messages[1], alice.wallet), "Confirmed.");

    const incremental = await dispatch("thread", { peer: bob.wallet, after: row.sequence }, a.cookie);
    assert.deepEqual(incremental.body.messages, [updated.body.messages[1]]);
    assert.equal((await dispatch("friends", {}, a.cookie)).body.friends[0].unread, 1);
    assert.equal((await dispatch("read", { peer: bob.wallet, sequence: updated.body.messages[1].sequence }, a.cookie)).status, 200);
    assert.equal((await dispatch("read", { peer: bob.wallet, sequence: row.sequence }, a.cookie)).status, 200);
    assert.equal((await dispatch("friends", {}, a.cookie)).body.friends[0].unread, 0);

    const replacement = await user();
    const { body: challenge } = await dispatch("challenge", { wallet: alice.wallet, publicKey: replacement.publicKey });
    const signature = await alice.signer.signTypedData(challenge.typedData);
    assert.equal((await dispatch("verify", { nonce: challenge.nonce, signature })).status, 409);
    assert.equal((await dispatch("signout", {}, a.cookie)).status, 200);
    assert.equal((await dispatch("friends", {}, a.cookie)).status, 401);
});
