import assert from "node:assert/strict";
import test from "node:test";
import { watchNextTransaction } from "../dist/watch.mjs";

const me = "0x" + "ab".repeat(20);
const hash = n => "0x" + n.toString(16).padStart(64, "0");

function chain() {
    const state = { block: 100, txs: [] };
    const read = async (method, params) => {
        if (method === "eth_blockNumber") return "0x" + state.block.toString(16);
        const at = Number(BigInt(params.at?.(-1) ?? params[1] ?? params[0]));
        if (method === "eth_getTransactionCount") {
            return "0x" + state.txs.filter(tx => tx.block <= at).length.toString(16);
        }
        if (method === "eth_getBlockByNumber") {
            const n = Number(BigInt(params[0]));
            return { transactions: [{ from: "0x" + "cd".repeat(20), nonce: "0x0", hash: hash(9999) },
                ...state.txs.filter(tx => tx.block === n).map(tx => ({ from: me.toUpperCase().replace("0X", "0x"), nonce: "0x" + tx.nonce.toString(16), hash: tx.hash }))] };
        }
        throw Error("unexpected " + method);
    };
    return { state, read };
}

const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 5)); };

test("the next transaction from the wallet is found without a pasted hash, skipping one that doesn't match", async () => {
    const { state, read } = chain();
    const seen = [];
    let accepted;
    const watcher = watchNextTransaction(me, async found => {
        seen.push(found);
        if (found === hash(1)) return false;
        accepted = found;
        return true;
    }, { read, interval: 5 });
    await new Promise(r => setTimeout(r, 30));
    state.block = 104;
    state.txs.push({ block: 103, nonce: 0, hash: hash(1) }, { block: 104, nonce: 1, hash: hash(2) });
    await until(() => accepted);
    watcher.stop();
    assert.deepEqual(seen, [hash(1), hash(2)]);
    assert.equal(accepted, hash(2));
});

test("watching gives up cleanly when too many blocks passed to search", async () => {
    const { state, read } = chain();
    let gaveUp = false;
    const watcher = watchNextTransaction(me, async () => true, { read, interval: 5, maxScan: 10, onGiveUp: () => { gaveUp = true; } });
    await new Promise(r => setTimeout(r, 30));
    state.block = 500;
    state.txs.push({ block: 450, nonce: 0, hash: hash(3) });
    await until(() => gaveUp);
    watcher.stop();
    assert.equal(gaveUp, true);
});
