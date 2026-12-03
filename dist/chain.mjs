import { AGENT_ID, BNB_RPC, balanceCall } from "./flow.mjs";

export const MAINNET = "0x38";
export const STAKE_HUB = "0x0000000000000000000000000000000000002002";
export const ADDRESS = /^0x[0-9a-f]{40}$/i;
export const HASH = /^0x[0-9a-f]{64}$/i;
// Wallets found from a .ai name are shown shortened, so REEP isn't a name-to-wallet lookup.
export const shortAddress = value => typeof value === "string" && ADDRESS.test(value) ? value.slice(0, 6) + "…" + value.slice(-4) : value;
const word = value => BigInt(value).toString(16).padStart(64, "0");
const quantity = value => "0x" + BigInt(value).toString(16);
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const zero = "0x" + "0".repeat(40);
const createdTopic = "0xe7333bd631c60288179f666356dcee86bca6239ca0729e1c7498fed050fb6765";
const invoiceCreatedTopic = "0xe46150e4712b8d70b54698052977c2f00d31886a70927a437c0d457d3c8ad35a";
const paidTopic = "0x80dd42b62835434822c6f655e9261fd08c48192ef5bd142c024a24f40a7cb61a";
const cancelledTopic = "0xee243f878b7fc2f54e934ca33783d4395d42bc07612e2bd4b8e0e178639f7a28";

export async function rpc(method, params) {
    for (const [index, endpoint] of [BNB_RPC, "https://bsc-rpc.publicnode.com"].entries()) {
        try {
            const response = await fetch(endpoint, {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
                signal: AbortSignal.timeout(index ? 6500 : 4500)
            });
            if (!response.ok) continue;
            const data = await response.json();
            if (!data?.error && data && Object.hasOwn(data, "result")) return data.result;
            const detail = data?.error?.message ?? "";
            if (data?.error?.code === 3 || /execution reverted/i.test(detail)) {
                throw Object.assign(Error("The BNB Chain contract rejected this check."), {code:"RPC_REVERT"});
            }
            if (/insufficient funds/i.test(detail)) {
                throw Object.assign(Error("The wallet does not have enough BNB for this transaction and its network fee."), {code:"RPC_FUNDS"});
            }
        } catch (error) {
            if (["RPC_REVERT","RPC_FUNDS"].includes(error?.code)) throw error;
        }
    }
    throw Error("BNB Chain providers did not complete this check. Try again.");
}

function decodeWords(data, count) {
    if (typeof data !== "string" || data.length !== 2 + count * 64 || !/^0x[0-9a-f]+$/i.test(data)) {
        throw Error("Unexpected contract response.");
    }
    return data.slice(2).match(/.{64}/g);
}

export function requestId(input) {
    if (!/^[1-9]\d{0,77}$/.test(input) || BigInt(input) >= (1n << 256n)) {
        throw Error("Enter a valid payment request ID.");
    }
    return BigInt(input);
}

export function toWei(input) {
    if (!/^\d{1,12}(?:\.\d{1,18})?$/.test(input)) throw Error("Enter a BNB amount with up to 18 decimal places.");
    const [whole, fraction = ""] = input.split(".");
    const amount = BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, "0"));
    if (!amount) throw Error("Enter an amount above zero.");
    return amount;
}

export function formatBNB(value) {
    const amount = BigInt(value);
    const whole = amount / 10n ** 18n;
    const fraction = (amount % (10n ** 18n)).toString().padStart(18, "0").replace(/0+$/, "");
    return fraction ? whole + "." + fraction : whole.toString();
}

export async function readRequest(contract, id, read = rpc, restricted = false) {
    const data = await read("eth_call", [{to: contract, data: "0x81d12c58" + word(id)}, "latest"]);
    const [recipientWord, amountWord, expiryWord, closedWord, payerWord, designatedWord] = decodeWords(data, restricted ? 6 : 5);
    const recipient = "0x" + recipientWord.slice(24);
    if (same(recipient, zero)) throw Error("This payment request does not exist.");
    const payerAddress = "0x" + payerWord.slice(24);
    return {
        id, recipient, amount: BigInt("0x" + amountWord), expiry: Number(BigInt("0x" + expiryWord)),
        closed: BigInt("0x" + closedWord) !== 0n, payer: same(payerAddress, zero) ? null : payerAddress,
        ...(restricted ? {designatedPayer: "0x" + designatedWord.slice(24)} : {})
    };
}

export async function checkDeployment(contract, read = rpc, agentId = AGENT_ID) {
    if (!ADDRESS.test(contract ?? "") || same(contract, zero)) throw Error("The verified mainnet contract has not been configured.");
    if (BigInt(await read("eth_chainId", [])) !== BigInt(MAINNET)) throw Error("The RPC is not on BNB Smart Chain mainnet.");
    const result = await read("eth_call", [{to: contract, data: "0xe84f43b7"}, "latest"]);
    const [address] = decodeWords(result, 1);
    if (!same("0x" + address.slice(24), agentId)) throw Error("The deployment does not use the expected Agent ID contract.");
}

export async function prepareAction({contract, from, kind, amount, expiry, request, restricted = false, intendedPayer}, read = rpc, agentId = AGENT_ID) {
    if (!ADDRESS.test(contract ?? "") || !ADDRESS.test(from ?? "")) throw Error("A contract and wallet address are required.");
    const now = Math.floor(Date.now() / 1000);
    let data;
    let value = "0x0";
    if (kind === "create") {
        if (!Number.isSafeInteger(expiry) || expiry <= now || typeof amount !== "bigint" || amount <= 0n || amount >= (1n << 128n)) {
            throw Error("Check the amount and expiry.");
        }
        if (restricted && (!ADDRESS.test(intendedPayer?.address ?? "") ||
            same(intendedPayer.address, zero) || same(intendedPayer.address, from))) {
            throw Error("Choose a different registered Agent ID as the designated payer.");
        }
        data = (restricted ? "0x6c587d54" : "0xc55708ec") + word(amount) + word(expiry);
        if (restricted) data += word(intendedPayer.address);
    } else {
        if (!request || request.closed) throw Error("This request is closed.");
        if (kind === "pay") {
            if (request.expiry <= now || same(request.recipient, from)) throw Error("This wallet cannot pay this request.");
            if (restricted && !same(request.designatedPayer, from)) throw Error("Only the designated payer can pay this invoice.");
            data = "0xc290d691" + word(request.id);
            value = quantity(request.amount);
        } else if (kind === "cancel") {
            if (!same(request.recipient, from)) throw Error("Only the request creator can cancel it.");
            data = "0x40e58ee5" + word(request.id);
        } else {
            throw Error("Unknown action.");
        }
    }
    if (kind !== "cancel") {
        const result = await read("eth_call", [{to: agentId, data: balanceCall(from)}, "latest"]);
        if (BigInt("0x" + decodeWords(result, 1)[0]) === 0n) throw Error("This wallet does not hold an Agent ID.");
    }
    const transaction = {from, to: contract, data, value};
    const gas = await read("eth_estimateGas", [transaction]);
    return {kind, transaction, gas, restricted, id: request?.id ?? null};
}

export async function confirmAction(review, hash, read = rpc) {
    if (!HASH.test(hash)) throw Error("Enter a valid transaction hash.");
    const [receipt, sent] = await Promise.all([
        read("eth_getTransactionReceipt", [hash]),
        read("eth_getTransactionByHash", [hash])
    ]);
    if (!receipt || !sent) return {state: "pending"};
    const {from, to, data, value} = review.transaction;
    if (!same(receipt.transactionHash, hash) || !same(sent.hash, hash)
        || !same(sent.from, from) || !same(sent.to, to) || !same(sent.input, data) || BigInt(sent.value) !== BigInt(value)) {
        throw Error("The transaction does not match the reviewed action.");
    }
    if (receipt.status === "0x0") return {state: "reverted"};
    if (receipt.status !== "0x1") throw Error("The transaction receipt did not report success.");
    const topic = {create: review.restricted ? invoiceCreatedTopic : createdTopic, pay: paidTopic, cancel: cancelledTopic}[review.kind];
    const log = receipt.logs.find(entry => same(entry.address, to) && same(entry.topics[0], topic)
        && HASH.test(entry.topics[1] ?? "")
        && (review.id === null || BigInt(entry.topics[1]) === BigInt(review.id))
        && (review.kind === "cancel" || same(entry.topics[2], "0x" + word(from)))
        && (review.kind !== "create" || (
            same(entry.data, "0x" + data.slice(10, review.restricted ? 138 : undefined)) &&
            (!review.restricted || same(entry.topics[3], "0x" + data.slice(138)))
        )));
    if (!log) throw Error("The expected REEP contract event was not found.");
    return {state: "confirmed", id: BigInt(log.topics[1])};
}
