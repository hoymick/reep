import { ADDRESS, HASH, MAINNET, rpc } from "./chain.mjs";
const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const uintWord = value => BigInt(value).toString(16).padStart(64, "0");
const asQuantity = value => "0x" + BigInt(value).toString(16);
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

function address(input) {
    if (!ADDRESS.test(input ?? "") || /^0x0+$/i.test(input)) throw Error("Enter a valid nonzero address.");
    return input.toLowerCase();
}

function tokenUnits(input, decimals) {
    if (!/^\d{1,30}(?:\.\d{1,60})?$/.test(input)) throw Error("Enter a positive decimal amount.");
    const [whole,fraction = ""] = input.split(".");
    if (fraction.length > decimals) throw Error("The token does not support that many decimal places.");
    const units = BigInt(whole + fraction.padEnd(decimals,"0"));
    if (units <= 0n || units >= (1n << 256n)) throw Error("Enter an amount within the supported range.");
    return units;
}

export async function prepareTransfer({from, recipient, amount, token = null}, read = rpc) {
    from = address(from);
    recipient = address(recipient);
    if (same(from, recipient)) throw Error("Choose a recipient different from the sending wallet.");
    let decimals = 18;
    if (token) {
        token = address(token);
        const data = await read("eth_call", [{to:token,data:"0x313ce567"},"latest"]);
        if (!/^0x[0-9a-f]{64}$/i.test(data ?? "") || BigInt(data) > 60n) throw Error("Token decimals are unavailable or unsupported.");
        decimals = Number(BigInt(data));
    }
    const units = tokenUnits(amount,decimals);
    const transaction = token
        ? {from,to:token,value:"0x0",data:"0xa9059cbb" + uintWord(recipient) + uintWord(units)}
        : {from,to:recipient,value:asQuantity(units),data:"0x"};
    if (token) {
        const outcome = await read("eth_call", [transaction,"latest"]);
        if (outcome !== "0x" && (!/^0x[0-9a-f]{64}$/i.test(outcome ?? "") || BigInt(outcome) !== 1n)) {
            throw Error("The token transfer call did not report success.");
        }
    }
    const gas = await read("eth_estimateGas", [transaction]);
    return {transaction,recipient,amount,units:units.toString(),token,gas};
}

export async function confirmTransfer(review, hash, read = rpc) {
    if (!HASH.test(hash)) throw Error("The transaction hash is invalid.");
    const [receipt,sent] = await Promise.all([read("eth_getTransactionReceipt",[hash]),read("eth_getTransactionByHash",[hash])]);
    if (!receipt || !sent) return "pending";
    const expected = review.transaction;
    if (!same(receipt.transactionHash,hash) || !same(sent.hash,hash)
        || !same(sent.from,expected.from) || !same(sent.to,expected.to)
        || !same(sent.input,expected.data) || BigInt(sent.value) !== BigInt(expected.value)) {
        throw Error("The transaction does not match the transfer review.");
    }
    if (receipt.status === "0x0") return "reverted";
    if (receipt.status !== "0x1") throw Error("Unexpected receipt status.");
    if (review.token) {
        const matched = receipt.logs.some(entry => same(entry.address,review.token)
            && same(entry.topics[0],transferTopic) && same(entry.topics[1],"0x"+uintWord(expected.from))
            && same(entry.topics[2],"0x"+uintWord(review.recipient)) && same(entry.data,"0x"+uintWord(review.units)));
        if (!matched) return "unconfirmed-amount";
    }
    return "confirmed";
}

export function mountSend() {
    const el = id => document.getElementById("send-" + id);
    const storageKey = "reep.transfer.pending.v1";
    const report = message => { el("status").textContent = message; };
    let review;
    let hash;
    let awaitingWallet = false;
    let busy = false;
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        if (saved?.review?.transaction && (HASH.test(saved.hash ?? "") || saved.hash === null)) {
            review = saved.review;
            hash = saved.hash || undefined;
            awaitingWallet = !hash;
        }
    } catch {
        // Current tab state remains available without storage.
    }

    function save(next) {
        try {
            if (next === undefined) localStorage.removeItem(storageKey);
            else localStorage.setItem(storageKey, JSON.stringify({review,hash:next}));
        } catch {
            // Current tab still retains the submission lock.
        }
    }

    function controls() {
        el("prepare").disabled = busy || awaitingWallet || Boolean(hash);
        el("confirm").disabled = busy || !review || awaitingWallet || Boolean(hash);
        el("recover").hidden = !awaitingWallet;
        el("recover-submit").disabled = busy;
        el("check").disabled = busy;
    }

    async function run(action) {
        if (busy) return;
        busy = true;
        controls();
        try { await action(); }
        catch (error) { report(error.code === 4001 ? "Wallet confirmation cancelled." : error.message || "Transfer could not be completed."); }
        finally { busy = false; controls(); }
    }

    async function walletAccount(requestAccess) {
        const provider = window.ethereum;
        if (!provider?.request) throw Error("Open REEP in a browser with a compatible wallet extension.");
        if (BigInt(await provider.request({method:"eth_chainId"})) !== BigInt(MAINNET)) {
            throw Error("Select BNB Smart Chain mainnet in your wallet.");
        }
        const accounts = await provider.request({method:requestAccess ? "eth_requestAccounts" : "eth_accounts"});
        return {provider, from:address(accounts?.[0])};
    }

    function showReview() {
        const fields = {
            Network:"BNB Smart Chain mainnet", Sender:review.transaction.from, Recipient:review.recipient,
            Asset:review.token || "BNB", Amount:review.amount, "Estimated gas units":BigInt(review.gas).toString()
        };
        const details = el("details");
        details.replaceChildren();
        for (const [label,value] of Object.entries(fields)) {
            const name = document.createElement("dt");
            name.textContent = label;
            const entry = document.createElement("dd");
            entry.textContent = value;
            details.append(name,entry);
        }
        el("review").hidden = false;
    }

    function exposeReceipt() {
        el("explorer").href = "https://bscscan.com/tx/" + hash;
        el("receipt").hidden = false;
        el("check").hidden = false;
    }

    el("kind").addEventListener("change", () => {
        const custom = el("kind").value === "token";
        el("token-field").hidden = !custom;
        el("token").required = custom;
    });
    el("form").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (hash || awaitingWallet) return;
            review = undefined;
            el("review").hidden = true;
            el("receipt").hidden = true;
            const recipient = el("recipient").value.trim();
            const amount = el("amount").value.trim();
            const token = el("kind").value === "token" ? el("token").value.trim() : null;
            address(recipient);
            if (token !== null) address(token);
            const {from} = await walletAccount(true);
            review = await prepareTransfer({from,recipient,amount,token});
            showReview();
            report("Review the asset, recipient and amount before opening your wallet.");
        });
    });
    el("confirm").addEventListener("click", () => run(async () => {
        if (!review || hash || awaitingWallet) return;
        const {provider,from} = await walletAccount(false);
        if (!same(from,review.transaction.from)) throw Error("The wallet account changed. Prepare a fresh review.");
        awaitingWallet = true;
        save(null);
        let result;
        try { result = await provider.request({method:"eth_sendTransaction",params:[review.transaction]}); }
        catch (error) {
            if (error.code !== 4001) throw Error("The wallet did not return a hash. Check wallet activity before retrying.");
            awaitingWallet = false;
            save(undefined);
            throw error;
        }
        if (!HASH.test(result ?? "")) throw Error("The wallet did not return a valid hash. Check its activity before retrying.");
        hash = result;
        awaitingWallet = false;
        save(hash);
        exposeReceipt();
        report("Submitted. Check the receipt to confirm what happened.");
    }));
    el("recover").addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
            if (!awaitingWallet || !review) return;
            const candidate = el("recovery-hash").value.trim();
            const state = await confirmTransfer(review,candidate);
            if (state === "pending") return report("No confirmed matching receipt yet. Check the same hash again.");
            hash = candidate;
            awaitingWallet = false;
            save(hash);
            exposeReceipt();
            report("Matching receipt found. Check the result.");
        });
    });
    el("check").addEventListener("click", () => run(async () => {
        if (!review || !hash) return;
        const state = await confirmTransfer(review,hash);
        if (state === "pending") return report("Confirmation is pending. Check the same receipt again.");
        report({confirmed:"The reviewed transfer was confirmed.",reverted:"The transaction reverted.",
            "unconfirmed-amount":"Mined, but the receipt does not show the exact reviewed token amount delivered. Check BscScan."}[state]);
        save(undefined);
        hash = undefined;
        review = undefined;
        el("confirm").disabled = true;
        el("check").hidden = true;
    }));
    if (review) showReview();
    if (hash) exposeReceipt();
    if (awaitingWallet) report("A wallet submission may still be pending. Check wallet activity before trying again.");
    controls();
}
