import assert from "node:assert/strict";
import test from "node:test";
import { agenticPreviewPrompt } from "../dist/agentic.mjs";
import { readSignature } from "../dist/messages.mjs";

test("the hand-off keeps the exact call and waits for the user to tap Confirm", () => {
    const transaction = {
        from: "0x" + "1".repeat(40),
        to: "0x" + "2".repeat(40),
        value: "0x5af3107a4000",
        data: "0xc290d691" + "2".padStart(64, "0")
    };
    const [instruction, command] = agenticPreviewPrompt(transaction).split("\n\n");
    assert.match(instruction, /ask me to confirm/);
    assert.equal(command, "baw contract-call preview --binanceChainId 56 --from " + transaction.from + " --to " + transaction.to
        + " --value 100000000000000 --inputData " + transaction.data + " --json");
    const [plain, payload] = agenticPreviewPrompt({...transaction, data: "0x"}).split("\n\n");
    assert.match(plain, /broadcast only after I tap Confirm/);
    assert.deepEqual(JSON.parse(payload), {chainId: 56, ...transaction, data: "0x"});
    assert.throws(() => agenticPreviewPrompt({...transaction, data: "0x1"}));
});

test("the inbox accepts a completed Binance signature and rejects a preview or incomplete result", () => {
    const signature = "ab".repeat(64);
    const result = JSON.stringify({success: true, data: {status: "COMPLETED", signature, signatureRecovery: "01"}});
    assert.equal(readSignature(result), signature + "01");
    assert.equal(readSignature("```json\n" + result + "\n```"), signature + "01");
    assert.equal(readSignature(JSON.stringify({signature, signatureRecovery: 0})), signature + "00");
    assert.equal(readSignature("0x" + signature + "1b"), "0x" + signature + "1b");
    assert.equal(readSignature(JSON.stringify({signature})), signature);
    assert.equal(readSignature("0x" + signature), "0x" + signature);
    assert.equal(readSignature("0x" + signature.slice(0, 65) + "\r\n" + signature.slice(65)), "0x" + signature);
    assert.throws(() => readSignature(JSON.stringify({signature, signatureRecovery: "05"})), /completed Binance signature/);
    assert.throws(() => readSignature(JSON.stringify({data: {requestId: "preview"}})), /completed Binance signature/);
});
