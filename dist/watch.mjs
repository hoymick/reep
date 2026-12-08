import { HASH, rpc } from "./chain.mjs";

const quantity = value => "0x" + BigInt(value).toString(16);
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

/**
 * Watches BNB Smart Chain for the next transaction sent from `from`, so nobody has to paste a hash back.
 * Each tick reads the wallet's transaction count at the newest block. When it goes up, the new blocks are
 * searched for the transaction with the expected nonce and its hash goes to `onFound`. If `onFound`
 * resolves to false (a different transaction), watching goes on for the next one.
 * Returns { stop() }.
 */
export function watchNextTransaction(from, onFound, { read = rpc, interval = 3000, maxScan = 400, onGiveUp } = {}) {
    let stopped = false;
    let timer;
    let nonce;
    let lastBlock;

    const schedule = () => {
        if (!stopped) timer = setTimeout(tick, typeof document !== "undefined" && document.hidden ? interval * 3 : interval);
    };

    async function start() {
        const block = BigInt(await read("eth_blockNumber", []));
        nonce = BigInt(await read("eth_getTransactionCount", [from, quantity(block)]));
        lastBlock = block;
    }

    async function findFrom(first, last) {
        for (let number = first; number <= last && !stopped; number++) {
            const block = await read("eth_getBlockByNumber", [quantity(number), true]);
            const sent = block?.transactions?.find(tx => same(tx.from, from) && BigInt(tx.nonce) === nonce);
            if (sent && HASH.test(sent.hash ?? "")) return sent.hash;
        }
        return null;
    }

    async function tick() {
        if (stopped) return;
        try {
            if (nonce === undefined) await start();
            const block = BigInt(await read("eth_blockNumber", []));
            if (block > lastBlock) {
                const count = BigInt(await read("eth_getTransactionCount", [from, quantity(block)]));
                while (count > nonce && !stopped) {
                    if (block - lastBlock > BigInt(maxScan)) {
                        // The page slept too long to search every block. The hash can still be pasted by hand.
                        stopped = true;
                        onGiveUp?.();
                        return;
                    }
                    const hash = await findFrom(lastBlock + 1n, block);
                    if (stopped) return;
                    if (hash && await onFound(hash)) {
                        stopped = true;
                        return;
                    }
                    nonce += 1n;
                }
                lastBlock = block;
            }
        } catch {
            // A provider hiccup: try again on the next tick.
        }
        schedule();
    }

    void tick();
    return {
        stop() {
            stopped = true;
            clearTimeout(timer);
        }
    };
}
