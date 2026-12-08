import test from "node:test";
import assert from "node:assert/strict";
import { invoiceActions, invoiceId, invoiceNumber } from "../dist/invoice.mjs";
import { parseAction } from "../dist/flow.mjs";

test("invoice numbers support padding without losing the original on-chain ID", () => {
    for (const input of ["1", "00001", "#00001", " 00001 "]) assert.equal(invoiceId(input), 1n);
    assert.equal(invoiceNumber(1n), "00001");
    assert.equal(invoiceNumber(100_000n), "100000");
    assert.deepEqual(parseAction("pay invoice #00001"), {kind:"pay", args:["00001"]});
    for (const invalid of ["00000", "a00001", ((1n << 256n)).toString()]) {
        assert.throws(() => invoiceId(invalid), /invoice number/);
    }
});

test("legacy invoices remain visible and cancellable but REEP offers no payment action", () => {
    const invoice = {recipient:"0xa", expiry:200, closed:false};
    assert.deepEqual(invoiceActions(invoice, undefined, 100), []);
    assert.deepEqual(invoiceActions(invoice, "0xA", 100), ["cancel"]);
    assert.deepEqual(invoiceActions(invoice, "0xb", 100), []);
    assert.deepEqual(invoiceActions(invoice, "0xb", 200), []);
    assert.deepEqual(invoiceActions({...invoice, closed:true}, "0xa", 100), []);
});

test("designated invoices are read-only for unrelated Agent ID holders", () => {
    const invoice = {recipient:"0xa", designatedPayer:"0xb", expiry:200, closed:false};
    assert.deepEqual(invoiceActions(invoice, "0xa", 100), ["cancel"]);
    assert.deepEqual(invoiceActions(invoice, "0xB", 100), ["pay"]);
    assert.deepEqual(invoiceActions(invoice, "0xc", 100), []);
});
