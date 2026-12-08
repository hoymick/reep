import test from "node:test";
import assert from "node:assert/strict";
import { readNames, splitShares } from "../dist/split.mjs";
import { agenticBatchPrompt } from "../dist/agentic.mjs";
import { prepareAction } from "../dist/chain.mjs";

test("a bill splits into equal shares and the organiser keeps the leftover wei", () => {
    assert.equal(splitShares(3n * 10n ** 17n, 3, false), 10n ** 17n);
    assert.equal(splitShares(3n * 10n ** 17n, 2, true), 10n ** 17n);
    assert.equal(splitShares(10n, 3, false), 3n);
    assert.throws(() => splitShares(2n, 3, false), /too small/);
    assert.throws(() => splitShares(10n ** 18n, 11, false), /between 1 and 10/);
});

test("friend names are cleaned, deduplicated and checked", () => {
    assert.deepEqual(readNames("Lihua.ai, weiming.ai\nxiaoyu.ai lihua.ai"), ["lihua.ai", "weiming.ai", "xiaoyu.ai"]);
    assert.throws(() => readNames("lihua.ai, 0x1234"), /not an Agent ID/);
});

test("the split hand-off contains one exact payer-bound call per invoice", async () => {
    const from = "0x" + "1".repeat(40);
    const contract = "0x" + "2".repeat(40);
    const addresses = ["0x" + "3".repeat(40), "0x" + "4".repeat(40)];
    const read = async method => method === "eth_call" ? "0x" + "1".padStart(64, "0") : "0x5208";
    const create = {from, contract, amount: 100n, expiry: Math.floor(Date.now() / 1000) + 3600, kind: "create", restricted: true};
    const transactions = await Promise.all(addresses.map(async address =>
        (await prepareAction({...create, intendedPayer: {address}}, read)).transaction));
    const [instruction, ...commands] = agenticBatchPrompt(transactions).split("\n\n");
    assert.match(instruction, /each of the 2 exact contract calls below once/);
    assert.match(instruction, /ask me to confirm/);
    assert.equal(commands.length, 2);
    for (const [index, command] of commands.entries()) {
        assert.match(command, /^baw contract-call preview --binanceChainId 56 /);
        assert.ok(command.endsWith(transactions[index].data + " --json"));
        assert.ok(transactions[index].data.endsWith(addresses[index].slice(2)));
    }
    assert.throws(() => agenticBatchPrompt(Array(11).fill(transactions[0])));
    assert.throws(() => agenticBatchPrompt([{...transactions[0], data: "0x"}]));
    await assert.rejects(prepareAction(create, read), /designated payer/);
});

test("new shares link to designated-payer invoices and old references stay on the legacy contract", async () => {
    const { shareText } = await import("../dist/split.mjs");
    assert.equal(shareText("lihua.ai", "0.0001", "4", "https://reep-axm.pages.dev", true),
        "Hi lihua.ai, your share of the bill is 0.0001 BNB. Pay it in REEP: https://reep-axm.pages.dev/#invoice-4");
    assert.match(shareText("lihua.ai", "0.0001", "4", "https://reep-axm.pages.dev"), /#request-4$/);
});
