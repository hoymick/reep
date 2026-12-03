import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { encodeFunctionResult, parseAbi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { onRequestPost } from "../functions/api/messages.js";
import { decryptMessage, deriveThreadKey, encryptMessage } from "../dist/messages-crypto.mjs";
import { directPaymentTransaction } from "../dist/request-payment.mjs";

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

async function befriend(from, to) {
    assert.equal((await dispatch("invite", { query: to.account.wallet }, from.cookie)).status, 200);
    assert.equal((await dispatch("accept", { peer: from.account.wallet }, to.cookie)).status, 200);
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
    return { ...result, nonce, signature, account };
}

test("two verified profiles invite, accept and exchange encrypted messages", async context => {
    const [alice, bob, stranger] = await Promise.all([user(), user(), user()]);
    const registryAbi = parseAbi(["function handleOf(address wallet) view returns (string)"]);
    context.mock.method(globalThis, "fetch", async (_url, init) => {
        const query = JSON.parse(init.body);
        assert.equal(query.method, "eth_call");
        assert.equal(query.params[0].to, "0x60b9262456de011f7d15a54cdd8c48baaa8b022f");
        const owner = query.params[0].data.slice(-40);
        assert.ok([alice.wallet, bob.wallet].some(wallet => wallet.endsWith(owner)));
        const name = bob.wallet.endsWith(owner) ? "bobagent" : "aliceagent";
        return Response.json({
            jsonrpc: "2.0", id: query.id,
            result: encodeFunctionResult({ abi: registryAbi, functionName: "handleOf", result: name })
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
    const pending = (await dispatch("friends", {}, c.cookie)).body.friends[0];
    assert.equal(pending.handle, null);
    assert.equal(pending.agent_id, undefined);
    assert.equal((await dispatch("invite", {query:"aliceagent.ai"}, c.cookie)).status, 404);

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
    assert.equal(bobChat.handle, null);
    assert.equal(bobChat.agent_id, "aliceagent.ai");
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

test("confirmed invoices notify the named payer and support payer decline and creator cancellation", async context => {
    const [creator, payer, other] = await Promise.all([user(), user(), user()]);
    const a = await login(creator);
    const b = await login(payer);
    const c = await login(other);
    const contract = "0xb9fa6c55c16f576cc540be9f9642e683332cd9bf";
    const word = value => BigInt(value).toString(16).padStart(64, "0");
    const hash = "0x" + "a1".repeat(32);
    const requestId = "42";
    const amount = 10n ** 15n;
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const args = word(amount) + word(expires);
    let closed = false;
    context.mock.method(globalThis, "fetch", async (_url, init) => {
        const { id, method, params } = JSON.parse(init.body);
        let result;
        if (method === "eth_getTransactionByHash") {
            assert.equal(params[0], hash);
            result = {hash, from: creator.wallet, to: contract, input: "0xc55708ec" + args, value: "0x0"};
        } else if (method === "eth_getTransactionReceipt") {
            assert.equal(params[0], hash);
            result = {transactionHash: hash, status: "0x1", logs: [{address: contract,
                topics: ["0xe7333bd631c60288179f666356dcee86bca6239ca0729e1c7498fed050fb6765",
                    "0x" + word(requestId), "0x" + word(creator.wallet)], data: "0x" + args}]};
        } else if (method === "eth_call" && params[0].to === contract) {
            assert.equal(params[0].data, "0x81d12c58" + word(requestId));
            result = "0x" + word(creator.wallet) + args + word(closed ? 1 : 0) + word(0);
        } else if (method === "eth_call" && params[0].to === "0x60b9262456de011f7d15a54cdd8c48baaa8b022f") {
            assert.ok(params[0].data.startsWith("0x1da94fb4"));
            result = "0x" + word(payer.wallet);
        } else {
            assert.fail("Unexpected RPC request " + method);
        }
        return Response.json({jsonrpc: "2.0", id, result});
    });
    const notify = {hash, payer: "payer.ai"};
    const key = {kind: "request", id: requestId};
    // Not friends yet: the alert waits, and the creator's friend request goes out instead.
    const invited = await dispatch("payment-notify", notify);
    assert.equal(invited.status, 200);
    assert.equal(invited.body.invited, true);
    assert.deepEqual((await dispatch("payment-notifications", {}, b.cookie)).body.incoming, []);
    assert.equal((await dispatch("payment-notifications", {}, a.cookie)).body.outgoing[0].status, "awaiting");
    const requests = (await dispatch("friends", {}, b.cookie)).body.friends;
    assert.equal(requests.length, 1);
    assert.equal(requests[0].requester, creator.wallet);
    assert.equal(requests[0].accepted, 0);
    // Accepting the friend request releases the waiting alert.
    assert.equal((await dispatch("accept", { peer: creator.wallet }, b.cookie)).status, 200);
    // The creation transaction proves the creator, so no inbox sign-in is needed to notify.
    assert.equal((await dispatch("payment-notify", notify)).status, 200);
    assert.equal((await dispatch("payment-notify", notify, c.cookie)).status, 200);
    assert.equal((await dispatch("payment-notify", notify, a.cookie)).status, 200);
    const initial = (await dispatch("payment-notifications", {}, b.cookie)).body;
    assert.equal(initial.incoming.length, 1);
    assert.equal(initial.incoming[0].invoice_id, requestId);
    assert.equal(initial.incoming[0].amount, "0.001");
    assert.equal(initial.incoming[0].seen, 0);
    assert.deepEqual((await dispatch("payment-notifications", {}, c.cookie)).body, {incoming: [], outgoing: []});
    assert.equal((await dispatch("payment-decline", key, a.cookie)).status, 404);
    assert.equal((await dispatch("payment-decline", key, c.cookie)).status, 404);
    assert.equal((await dispatch("payment-read", key, b.cookie)).status, 200);
    assert.equal((await dispatch("payment-notifications", {}, b.cookie)).body.incoming[0].seen, 1);
    assert.equal((await dispatch("payment-decline", key, b.cookie)).status, 200);
    assert.equal((await dispatch("payment-notifications", {}, a.cookie)).body.outgoing[0].status, "declined");
    assert.equal((await dispatch("payment-settle", key, a.cookie)).status, 409);
    closed = true;
    assert.equal((await dispatch("payment-settle", key, a.cookie)).body.status, "cancelled");
    assert.equal((await dispatch("payment-notifications", {}, b.cookie)).body.incoming[0].status, "cancelled");
});

test("a named request arrives without a transaction and the requester gets a verified payment alert", async context => {
    const [requester, payer, stranger] = await Promise.all([user(), user(), user()]);
    const a = await login(requester);
    const b = await login(payer);
    const c = await login(stranger);
    const id = crypto.randomUUID();
    const hash = "0x" + "b2".repeat(32);
    const block = "0x123";
    const word = value => BigInt(value).toString(16).padStart(64, "0");
    let wrongAmount = false;
    let allowPaymentReads = false;
    let paymentFrom = payer.wallet;
    let paymentInput = "0x";
    let pending = false;
    context.mock.method(globalThis, "fetch", async (_url, init) => {
        const {id: rpcId, method, params} = JSON.parse(init.body);
        let result;
        if (method === "eth_call") {
            const data = params[0].data;
            assert.ok(data.startsWith("0x1da94fb4"));
            const name = Buffer.from(data.slice(138), "hex").toString().replace(/\0+$/, "");
            assert.ok(name === "requester" || name === "payer");
            result = "0x" + word(name === "payer" ? payer.wallet : requester.wallet);
        } else {
            assert.equal(allowPaymentReads, true);
            if (method === "eth_getBlockByNumber") {
                assert.equal(params[0], block);
                result = {timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16)};
            } else {
                assert.equal(params[0], hash);
                if (method === "eth_getTransactionReceipt") {
                    result = pending ? null : {transactionHash: hash, status: "0x1", blockNumber: block};
                } else {
                    assert.equal(method, "eth_getTransactionByHash");
                    result = {hash, from: paymentFrom, to: requester.wallet, input: paymentInput,
                        value: "0x" + (wrongAmount ? 1n : 10n ** 15n).toString(16)};
                }
            }
        }
        return Response.json({jsonrpc:"2.0", id:rpcId, result});
    });
    const request = {id, sender:"requester.ai", payer:"payer.ai", amount:"0.001"};
    const payment = {id, kind:"direct", hash};
    assert.equal((await dispatch("payment-create", request)).status, 401);
    assert.equal((await dispatch("payment-create", request, c.cookie)).status, 403);
    // A stranger can't put a payment request in someone's inbox.
    const refused = await dispatch("payment-create", request, a.cookie);
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /accepted friends/);
    assert.equal((await dispatch("payment-notifications", {}, b.cookie)).body.incoming.length, 0);
    await befriend(a, b);
    assert.equal((await dispatch("payment-create", request, a.cookie)).status, 200);
    assert.equal((await dispatch("payment-create", request, a.cookie)).status, 200);
    const inbox = (await dispatch("payment-notifications", {}, b.cookie)).body;
    assert.equal(inbox.incoming.length, 1);
    assert.equal(inbox.incoming[0].invoice_id, id);
    assert.equal(inbox.incoming[0].seen, 0);
    assert.equal((await dispatch("payment-verify", payment, c.cookie)).status, 404);

    const declined = crypto.randomUUID();
    assert.equal((await dispatch("payment-create", {...request, id:declined}, a.cookie)).status, 200);
    assert.equal((await dispatch("payment-decline", {id:declined, kind:"direct"}, b.cookie)).body.status, "declined");
    const cancelled = crypto.randomUUID();
    assert.equal((await dispatch("payment-create", {...request, id:cancelled}, a.cookie)).status, 200);
    assert.equal((await dispatch("payment-cancel", {id:cancelled, kind:"direct"}, b.cookie)).status, 404);
    assert.equal((await dispatch("payment-cancel", {id:cancelled, kind:"direct"}, a.cookie)).body.status, "cancelled");

    allowPaymentReads = true;
    pending = true;
    assert.equal((await dispatch("payment-verify", payment, b.cookie)).body.pending, true);
    pending = false;
    paymentFrom = stranger.wallet;
    assert.equal((await dispatch("payment-verify", payment, b.cookie)).status, 400);
    paymentInput = directPaymentTransaction({sender:requester.wallet, amount:"0.001", invoice_id:cancelled}, paymentFrom).data;
    assert.equal((await dispatch("payment-verify", payment, b.cookie)).status, 400);
    const browserTransaction = directPaymentTransaction({sender:requester.wallet, amount:"0.001", invoice_id:id}, paymentFrom);
    assert.equal(browserTransaction.value, "0x38d7ea4c68000");
    assert.equal(browserTransaction.to, requester.wallet);
    paymentInput = browserTransaction.data;
    wrongAmount = true;
    assert.equal((await dispatch("payment-verify", payment, b.cookie)).status, 400);
    wrongAmount = false;
    assert.equal((await dispatch("payment-verify", payment, b.cookie)).body.status, "paid");
    assert.equal((await dispatch("payment-verify", payment, b.cookie)).body.status, "paid");
    paymentFrom = payer.wallet;
    paymentInput = "0x";
    assert.equal((await dispatch("payment-verify", {...payment, id:cancelled}, b.cookie)).status, 409);
    const duplicate = crypto.randomUUID();
    assert.equal((await dispatch("payment-create", {...request, id:duplicate}, a.cookie)).status, 200);
    assert.equal((await dispatch("payment-verify", {...payment, id:duplicate}, b.cookie)).status, 409);
    const outgoing = async () => (await dispatch("payment-notifications", {}, a.cookie)).body.outgoing.find(item => item.invoice_id === id);
    assert.equal((await outgoing()).status, "paid");
    assert.equal((await outgoing()).sender_seen, 0);
    assert.equal((await dispatch("payment-paid-read", payment, b.cookie)).status, 404);
    assert.equal((await dispatch("payment-paid-read", payment, a.cookie)).status, 200);
    assert.equal((await outgoing()).sender_seen, 1);
});

test("a Binance signature without its recovery byte verifies only the requested wallet and challenge", async () => {
    const [owner, other] = await Promise.all([user(), user()]);
    const {body: challenge} = await dispatch("challenge", {wallet: owner.wallet, publicKey: owner.publicKey});
    const sign = async account => (await account.signer.signTypedData(challenge.typedData)).slice(0, -2);
    const wrong = await dispatch("verify", {nonce: challenge.nonce, signature: await sign(other)});
    assert.equal(wrong.status, 401);
    const signature = await sign(owner);
    const result = await dispatch("verify", {nonce: challenge.nonce, signature});
    assert.equal(result.status, 200, result.body.error);
    assert.equal(result.body.profile.wallet, owner.wallet);
    assert.equal((await dispatch("verify", {nonce: challenge.nonce, signature})).status, 401);
    const {body: fresh} = await dispatch("challenge", {wallet: owner.wallet, publicKey: owner.publicKey});
    assert.equal((await dispatch("verify", {nonce: fresh.nonce, signature})).status, 401);
});
