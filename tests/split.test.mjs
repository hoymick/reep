import test from "node:test";
import assert from "node:assert/strict";
import { readNames, splitShares } from "../dist/split.mjs";
import { agenticBatchPrompt } from "../dist/agentic.mjs";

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

test("one Binance AI Pro hand-off asks for each request to be confirmed", () => {
    const transaction = {from: "0x" + "1".repeat(40), to: "0x" + "2".repeat(40), value: "0x0", data: "0xc55708ec" + "0".repeat(128)};
    const [instruction, command] = agenticBatchPrompt(transaction, 3).split("\n\n");
    assert.match(instruction, /3 times/);
    assert.match(instruction, /ask me to confirm/);
    assert.match(command, /^baw contract-call preview --binanceChainId 56 /);
    assert.throws(() => agenticBatchPrompt(transaction, 11));
    assert.throws(() => agenticBatchPrompt({...transaction, data: "0x"}, 2));
});

test("paying from a link lets Binance AI Pro fill in only its own wallet", async () => {
    const { agenticPayPrompt } = await import("../dist/agentic.mjs");
    const contract = "0x" + "2".repeat(40);
    const data = "0xc290d691" + "4".padStart(64, "0");
    const [instruction, command] = agenticPayPrompt({to: contract, value: "0x5af3107a4000", data}).split("\n\n");
    assert.match(instruction, /replace MY_AGENTIC_WALLET with my own Agentic Wallet address/);
    assert.match(instruction, /change nothing else/);
    assert.equal(command, "baw contract-call preview --binanceChainId 56 --from MY_AGENTIC_WALLET --to " + contract + " --value 100000000000000 --inputData " + data + " --json");
    assert.throws(() => agenticPayPrompt({to: contract, value: "0x1", data: "0xc55708ec" + "0".repeat(128)}));
});

test("the share message names the friend, their share and the request link", async () => {
    const { shareText } = await import("../dist/split.mjs");
    assert.equal(shareText("lihua.ai", "0.0001", "4", "https://reep-axm.pages.dev"),
        "Hi lihua.ai, your share of the bill is 0.0001 BNB. Pay it in REEP: https://reep-axm.pages.dev/#request-4");
});
