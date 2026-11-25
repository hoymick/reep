import { addWalletHelperPayment, usesWindowsCli } from "./wallet-helper.mjs?v=4";
import { findTokenPool } from "./meme-chart.mjs";
import { resolvePaymentAddress } from "./flow.mjs";
import { selectedProvider, walletForReview } from "./wallet.mjs";
import { addAgenticPreview, agenticAddress, agenticPreviewCommand, checkAgenticAddress, showAgenticName } from "./agentic.mjs";
import { ADDRESS, HASH, MAINNET, STAKE_HUB, rpc } from "./chain.mjs";
const undelegatedTopic = "0x3aace7340547de7b9156593a7652dc07ee900cea3fd8f82cb6c9d38b40829802";
const claimedTopic = "0xf7a40077ff7a04c7e61f6f26fb13774259ddf1b6bce9ecf26a8276cdd3992683";
const delegatedTopic = "0x24d7bda8602b916d64417f0dbfe2e2e88ec9b1157bd9f596dfdb91ba26624e04";
const ROUTER = "0x10ed43c718714eb63d5aa57b78b54704e256024e";
const WBNB = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
const BSC_USDT = "0x55d398326f99059ff775485246999027b3197955";
const approvalTopic = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925";
const withdrawalTopic = "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65";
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

async function tokenDecimals(token, read) {
    const data = await read("eth_call", [{to:token,data:"0x313ce567"},"latest"]);
    if (!/^0x[0-9a-f]{64}$/i.test(data ?? "") || BigInt(data) > 60n) throw Error("Token decimals are unavailable or unsupported.");
    return Number(BigInt(data));
}

function formatUnits(value, decimals) {
    const scale = 10n ** BigInt(decimals);
    const fraction = (value % scale).toString().padStart(decimals,"0").replace(/0+$/,"");
    return (value / scale).toString() + (fraction ? "." + fraction : "");
}

export async function quoteSwap({amount, token, slippage, sell = false}, read = rpc) {
    token = address(token);
    if (token === WBNB) throw Error("Use a pool token other than WBNB.");
    if (![50,100,200].includes(slippage)) throw Error("Choose a supported slippage limit.");
    const tokenPrecision = await tokenDecimals(token, read);
    const input = tokenUnits(amount, sell ? tokenPrecision : 18);
    const decimals = sell ? 18 : tokenPrecision;
    const [inputToken, outputToken] = sell ? [token, WBNB] : [WBNB, token];
    const routes = [[inputToken, outputToken]];
    if (token !== BSC_USDT) routes.push([inputToken, BSC_USDT, outputToken]);
    const candidates = await Promise.allSettled(routes.map(async route => {
            const path = uintWord(route.length) + route.map(uintWord).join("");
            const result = await read("eth_call", [{to:ROUTER,data:"0xd06ca61f" + uintWord(input) + uintWord(64) + path},"latest"]);
            if (typeof result !== "string" || !/^0x[0-9a-f]+$/i.test(result) || result.length !== 2 + 64 * (2 + route.length)) {
                throw Error("Invalid PancakeSwap V2 quote response.");
            }
            const [offset, length, first, ...amounts] = result.slice(2).match(/.{64}/g).map(value => BigInt("0x"+value));
            if (offset !== 32n || length !== BigInt(route.length) || first !== input || amounts.some(value => value <= 0n)) {
                throw Error("Invalid PancakeSwap V2 route amounts.");
            }
            return {route, path, output: amounts.at(-1)};
    }));
    const available = candidates.filter(candidate => candidate.status === "fulfilled").map(candidate => candidate.value);
    if (!available.length) {
        if (candidates.some(candidate => candidate.reason?.code !== "RPC_REVERT")) {
            throw Object.assign(Error("REEP could not verify a PancakeSwap V2 quote. A chain provider returned an error."), {code:"QUOTE_UNAVAILABLE"});
        }
        throw Object.assign(Error("PancakeSwap V2 could not quote the direct or eligible USDT route for this amount."), {code:"NO_V2_QUOTE"});
    }
    const {route, path, output} = available.reduce((best, quote) => quote.output > best.output ? quote : best);
    const minimum = output * BigInt(10000-slippage) / 10000n;
    if (minimum <= 0n) throw Error("The minimum output would be zero. Change the amount.");
    return {token,path,route,input,minimum,quoted:formatUnits(output,decimals),minOutput:formatUnits(minimum,decimals)};
}

export async function prepareSwap({from, amount, token, slippage, sell = false}, read = rpc) {
    const quote = await quoteSwap({amount,token,slippage,sell},read);
    from = address(typeof from === "function" ? await from() : from);
    if (!sell) {
        const balance = await read("eth_getBalance", [from,"latest"]);
        if (!/^0x[0-9a-f]+$/i.test(balance ?? "")) throw Error("The wallet’s BNB balance could not be read.");
        if (BigInt(balance) <= quote.input) throw Error("This wallet has " + formatUnits(BigInt(balance),18) +
            " BNB. It needs enough for the swap and the network fee.");
    }
    if (sell) {
        const allowance = await read("eth_call", [{to:quote.token,data:"0xdd62ed3e" + uintWord(from) + uintWord(ROUTER)}, "latest"]);
        if (!/^0x[0-9a-f]{64}$/i.test(allowance ?? "")) throw Error("The token allowance could not be read.");
        if (BigInt(allowance) < quote.input) {
            const transaction = {from,to:quote.token,value:"0x0",data:"0x095ea7b3" + uintWord(ROUTER) + uintWord(quote.input)};
            const approval = await read("eth_call", [transaction,"latest"]);
            if (approval !== "0x" && (!/^0x[0-9a-f]{64}$/i.test(approval ?? "") || BigInt(approval) !== 1n)) {
                throw Error("The token did not report success for this approval.");
            }
            const gas = await read("eth_estimateGas", [transaction]);
            return {transaction,token:quote.token,amount,units:quote.input.toString(),gas,swapApproval:true};
        }
    }
    const expiry = Math.floor(Date.now()/1000)+300;
    const data = sell
        ? "0x18cbafe5" + uintWord(quote.input) + uintWord(quote.minimum) + uintWord(160) + uintWord(from) + uintWord(expiry) + quote.path
        : "0x7ff36ab5" + uintWord(quote.minimum) + uintWord(128) + uintWord(from) + uintWord(expiry) + quote.path;
    const transaction = {from,to:ROUTER,data,value:sell ? "0x0" : asQuantity(quote.input)};
    let gas;
    try {
        gas = await read("eth_estimateGas",[transaction]);
    } catch (error) {
        if (error?.code !== "RPC_REVERT") throw error;
        throw Error("The swap quote was available, but the transaction simulation reverted. The token or pool may restrict this trade.");
    }
    return {transaction,recipient:from,amount,token:quote.token,gas,expiry,slippage,route:quote.route,sell,
        minimum:quote.minimum.toString(),quoted:quote.quoted,minOutput:quote.minOutput};
}

export async function prepareTransfer({from, recipient, amount, token = null}, read = rpc) {
    from = address(from);
    recipient = address(recipient);
    if (same(from, recipient)) throw Error("Choose a recipient different from the sending wallet.");
    let decimals = 18;
    if (token) {
        token = address(token);
        decimals = await tokenDecimals(token,read);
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

async function stakingRpc(method, params) {
    try {
        const response = await fetch("/api/staking", {
            method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({method,params}),
            signal:AbortSignal.timeout(11000)
        });
        const data = await response.json();
        if (response.status === 422 && typeof data.error === "string") {
            throw Object.assign(Error(data.error), {simulationRejected:true});
        }
        if (response.ok && typeof data.result === "string") return data.result;
    } catch (error) {
        if (error.simulationRejected) throw error;
    }
    const check = method === "eth_estimateGas" ? "estimate gas for this delegation"
        : method === "eth_getBalance" ? "check the wallet’s BNB balance"
        : params[0].data === "0x38409988" ? "read the network’s minimum delegation"
        : params[0].data.startsWith("0xcbb04d9d") ? "verify the validator"
        : "verify the wallet’s Agent ID";
    throw Error("REEP could not " + check + " on BNB Smart Chain. Try Review delegation again.");
}

async function minimumDelegation(read) {
    const result = await read("eth_call", [{to:STAKE_HUB,data:"0x38409988"}],"latest");
    if (!/^0x[0-9a-f]{64}$/i.test(result ?? "")) throw Error("Minimum delegation is unavailable.");
    return BigInt(result);
}

async function checkDelegation(validator, amount, read) {
    const units = tokenUnits(amount,18);
    const [minimum, info] = await Promise.all([
        minimumDelegation(read),
        read("eth_call", [{to:STAKE_HUB,data:"0xcbb04d9d"+uintWord(validator)}],"latest")
    ]);
    if (!/^0x[0-9a-f]{192}$/i.test(info ?? "")) throw Error("Validator status is unavailable.");
    const [created, jailed] = info.slice(2).match(/.{64}/g).map(value => BigInt("0x"+value));
    const errors = [];
    if (!created) errors.push("This address is not a registered validator. Choose a validator operator address.");
    else if (jailed) errors.push("This validator is jailed. Choose another validator.");
    if (units < minimum) errors.push("The current minimum delegation is " + formatUnits(minimum,18) + " BNB.");
    if (errors.length) throw Error(errors.join(" "));
    return units;
}

export async function prepareStake({from, validator, amount}, read = stakingRpc) {
    validator = address(validator);
    const units = await checkDelegation(validator, amount, read);
    from = address(typeof from === "function" ? await from() : from);
    const balance = await read("eth_getBalance", [from,"latest"]);
    if (!/^0x[0-9a-f]+$/i.test(balance ?? "")) throw Error("Signer balance is unavailable.");
    if (BigInt(balance) <= units) {
        throw Error("This wallet has " + formatUnits(BigInt(balance),18) +
            " BNB. It needs enough for the delegation and the network fee.");
    }
    const transaction = {from,to:STAKE_HUB,value:asQuantity(units),data:"0x982ef0a7"+uintWord(validator)+uintWord(0)};
    const gas = await read("eth_estimateGas",[transaction]);
    return {transaction,recipient:validator,validator,amount,units:units.toString(),gas};
}

async function stakingCredit(validator, read) {
    const word = await read("eth_call", [{ to: STAKE_HUB, data: "0xdbda7fb3" + uintWord(validator) }, "latest"]);
    if (!/^0x0{24}[0-9a-f]{40}$/i.test(word ?? "") || BigInt(word) === 0n) {
        throw Error("No staking credit contract was found for this validator.");
    }
    return "0x" + word.slice(-40);
}

async function stakingNumber(read, to, data) {
    const value = await read("eth_call", [{ to, data }, "latest"]);
    if (!/^0x[0-9a-f]{64}$/i.test(value ?? "")) throw Error("Staking data is unavailable.");
    return BigInt(value);
}

export async function readStakingPosition({ wallet, validator }, read = rpc) {
    wallet = address(wallet);
    validator = address(validator);
    const credit = await stakingCredit(validator, read);
    const owner = uintWord(wallet);
    const number = data => stakingNumber(read, credit, data);
    const [shares, pending, claimable] = await Promise.all([
        number("0x70a08231" + owner), number("0x038c0023" + owner), number("0x2f2d448a" + owner)
    ]);
    const [delegated, claimAmount] = await Promise.all([
        shares ? number("0x91faf0b4" + uintWord(shares)) : 0n,
        claimable ? number("0xa9664feb" + owner + uintWord(claimable)) : 0n
    ]);
    return { delegated: formatUnits(delegated, 18), claimAmount: formatUnits(claimAmount, 18), pending, claimable };
}

export async function prepareStakeExit({from, validator, amount, kind}, read = rpc) {
    from = address(from);
    validator = address(validator);
    const call = (to, data) => read("eth_call", [{to,data},"latest"]);
    const number = (to, data) => stakingNumber(read, to, data);
    const credit = await stakingCredit(validator, read);
    const owner = uintWord(from);
    let parameter, estimate, wait;
    if (kind === "claim") {
        parameter = await number(credit,"0x2f2d448a"+owner);
        if (!parameter) {
            const pending = await number(credit,"0x038c0023"+owner);
            if (!pending) throw Error("This wallet has no queued withdrawals for this validator.");
            const next = await call(credit,"0xd241c1ea"+owner+uintWord(0));
            if (/^0x[0-9a-f]{192}$/i.test(next ?? "")) {
                const unlock = new Date(Number(BigInt("0x"+next.slice(-64))) * 1000);
                if (Number.isFinite(unlock.getTime())) throw Error("Next withdrawal unlocks " + unlock.toLocaleString() + ".");
            }
            throw Error("No withdrawal is available to claim yet.");
        }
        estimate = await number(credit,"0xa9664feb"+owner+uintWord(parameter));
    } else {
        const units = tokenUnits(amount,18);
        const [shares, balance, period] = await Promise.all([
            number(credit,"0x647df759"+uintWord(units)),
            number(credit,"0x70a08231"+owner),
            number(STAKE_HUB,"0xfc0c5ff1")
        ]);
        if (!shares || shares > balance) throw Error("This wallet does not hold enough staking shares for that amount.");
        parameter = shares;
        estimate = await number(credit,"0x91faf0b4"+uintWord(shares));
        wait = period.toString();
    }
    const selector = kind === "claim" ? "0xaad3ec96" : "0x4d99dd16";
    const transaction = {from,to:STAKE_HUB,value:"0x0",data:selector+uintWord(validator)+uintWord(parameter)};
    const gas = await read("eth_estimateGas",[transaction]);
    return {transaction,validator,amount:formatUnits(estimate,18),exitKind:kind,parameter:parameter.toString(),wait,gas};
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
    if (review.exitKind) {
        const unstake = review.exitKind === "unstake";
        const matched = receipt.logs.some(log => same(log.address,STAKE_HUB)
            && same(log.topics[0],unstake ? undelegatedTopic : claimedTopic)
            && same(log.topics[1],"0x"+uintWord(review.validator)) && same(log.topics[2],"0x"+uintWord(expected.from))
            && (unstake ? /^0x[0-9a-f]{128}$/i.test(log.data ?? "") && same(log.data.slice(0,66),"0x"+uintWord(review.parameter))
                : /^0x[0-9a-f]{64}$/i.test(log.data ?? "") && BigInt(log.data) > 0n));
        return matched ? "confirmed" : "unconfirmed-amount";
    }
    if (review.validator) {
        const matched = receipt.logs.some(log => same(log.address,STAKE_HUB) && same(log.topics[0],delegatedTopic)
            && same(log.topics[1],"0x"+uintWord(review.validator)) && same(log.topics[2],"0x"+uintWord(expected.from))
            && /^0x[0-9a-f]{128}$/i.test(log.data ?? "") && BigInt("0x"+log.data.slice(66)) === BigInt(review.units));
        return matched ? "confirmed" : "unconfirmed-amount";
    }
    if (review.swapApproval) {
        const matching = receipt.logs.some(log => same(log.address,review.token) && same(log.topics[0],approvalTopic)
            && same(log.topics[1],"0x"+uintWord(expected.from)) && same(log.topics[2],"0x"+uintWord(ROUTER))
            && same(log.data,"0x"+uintWord(review.units)));
        return matching ? "confirmed" : "unconfirmed-amount";
    }
    if (review.sell) {
        const withdrawals = receipt.logs.filter(log => same(log.address,WBNB) && same(log.topics[0],withdrawalTopic)
            && same(log.topics[1],"0x"+uintWord(ROUTER)) && /^0x[0-9a-f]{64}$/i.test(log.data ?? ""));
        return withdrawals.length === 1 && BigInt(withdrawals[0].data) >= BigInt(review.minimum)
            ? "confirmed" : "unconfirmed-amount";
    }
    if (review.token) {
        if (review.minimum !== undefined) {
            const recipient = "0x"+uintWord(review.recipient);
            const net = receipt.logs.filter(entry => same(entry.address,review.token) && same(entry.topics[0],transferTopic)
                && /^0x[0-9a-f]{64}$/i.test(entry.data ?? "")).reduce((total,entry) => total
                    + (same(entry.topics[2],recipient) ? BigInt(entry.data) : 0n)
                    - (same(entry.topics[1],recipient) ? BigInt(entry.data) : 0n),0n);
            return net >= BigInt(review.minimum) ? "confirmed" : "unconfirmed-amount";
        }
        const matched = receipt.logs.some(entry => same(entry.address,review.token)
            && same(entry.topics[0],transferTopic) && same(entry.topics[1],"0x"+uintWord(expected.from))
            && same(entry.topics[2],"0x"+uintWord(review.recipient)) && same(entry.data,"0x"+uintWord(review.units)));
        if (!matched) return "unconfirmed-amount";
    }
    return "confirmed";
}

export function mountSend() {
    const el = id => document.getElementById("send-" + id);
    const signerLabel = document.createElement("label");
    signerLabel.htmlFor = "send-agentic-address";
    signerLabel.textContent = "Agentic Wallet address";
    const signer = document.createElement("input");
    signer.id = signerLabel.htmlFor;
    signer.className = "numeric";
    signer.placeholder = "0x…";
    signer.maxLength = 42;
    signer.value = agenticAddress();
    const help = document.createElement("p");
    help.textContent = "Enter your Agentic Wallet address to use the Wallet Helper for BNB or prepare a Binance CLI preview. Leave it blank to use a browser wallet.";
    el("kind").previousElementSibling.before(signerLabel, signer, help);
    const refreshAgenticName = showAgenticName(signer);
    addEventListener("reep-agentic-address", () => {
        signer.value = agenticAddress();
        refreshAgenticName();
    });
    const preview = addAgenticPreview(el("confirm"));
    const copyPreview = document.createElement("button");
    copyPreview.type = "button";
    copyPreview.className = "quiet";
    copyPreview.textContent = "Copy Binance CLI preview";
    preview.details.append(copyPreview);
    if (usesWindowsCli()) {
        const nextStep = document.createElement("p");
        nextStep.append("Once you’ve checked the preview, replace REQUEST_ID with its requestId and run ");
        const execute = document.createElement("code");
        execute.textContent = "baw.cmd contract-call execute --requestId REQUEST_ID --json";
        nextStep.append(execute, ". Paste the returned transaction hash below.");
        preview.details.append(nextStep);
    }
    copyPreview.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(preview.command.value);
            report("Preview command copied.");
        } catch {
            preview.command.select();
            report("Copy the selected preview command.");
        }
    });

    const reverse = document.createElement("option");
    reverse.value = "sell";
    reverse.textContent = "Swap token to BNB";
    el("kind").append(reverse);
    for (const [value,label] of [["unstake","Unstake BNB"],["claim","Claim unstaked BNB"]]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        el("kind").append(option);
    }
    const amountField = el("amount");
    const amountLabel = el("form").querySelector('label[for="send-amount"]');
    const swapNotice = [...el("form").querySelectorAll("p")].find(item => item.textContent.includes("single PancakeSwap V2 pool"));
    if (swapNotice) swapNotice.textContent = "Trading carries risk. REEP compares direct and eligible two-pool PancakeSwap V2 quotes by token output. Gas can differ by route. Tokens with transfer fees may be unsupported.";
    const storageKey = "reep.transfer.pending.v1";
    const report = message => { el("status").textContent = message; };
    let review;
    let chatHelperDraft;
    let hash;
    let awaitingWallet = false;
    let busy = false;
    let minimumRequested = false;
    const prepareStatus = el("prepare-status");
    const reportPreparation = message => {
        prepareStatus.textContent = message;
        prepareStatus.hidden = !message;
    };
    async function reportSwapError(error, token) {
        reportPreparation(error.message || "Transaction could not be prepared.");
        if (!["NO_V2_QUOTE","QUOTE_UNAVAILABLE"].includes(error.code) || !ADDRESS.test(token)) return;
        const pool = await findTokenPool(token, AbortSignal.timeout(5000)).catch(() => null);
        if (el("token").value.trim().toLowerCase() !== token ||
            !["swap","sell"].includes(el("kind").value) ||
            pool?.relationships?.dex?.data?.id !== "four-meme") return;
        reportPreparation("GeckoTerminal found a Four.meme pool for this token. REEP’s swap uses PancakeSwap V2. ");
        const link = document.createElement("a");
        link.href = "https://four.meme/token/" + token;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "View token on Four.meme ↗";
        link.style.textDecoration = "underline";
        prepareStatus.append(link);
    }
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        if (saved?.review?.transaction && (HASH.test(saved.hash ?? "") || saved.hash === null)) {
            review = saved.review;
            hash = saved.hash || undefined;
            awaitingWallet = !hash && !saved.externalDraft;
        }
    } catch {
        // Current tab state remains available without storage.
    }

    function save(next, externalDraft = false) {
        try {
            if (next === undefined) localStorage.removeItem(storageKey);
            else localStorage.setItem(storageKey, JSON.stringify({review,hash:next,externalDraft}));
        } catch {
            // Current tab still retains the submission lock.
        }
    }

    function controls() {
        el("prepare").disabled = busy || awaitingWallet || Boolean(hash);
        el("confirm").hidden = Boolean(review?.agentic);
        el("confirm").disabled = busy || !review || awaitingWallet || Boolean(hash);
        el("recover").hidden = !(awaitingWallet || (review?.agentic && !hash));
        el("recover-submit").disabled = busy;
        el("recover-submit").textContent = review?.agentic ? "Check receipt" : "Recover receipt";
        el("check").disabled = busy;
        el("quote").disabled = busy;
    }

    async function run(action, onError = report) {
        if (busy) return;
        busy = true;
        controls();
        try { await action(); }
        catch (error) { await onError(error.code === 4001 ? "Wallet confirmation cancelled." : error.message || "Transaction could not be prepared.", error); }
        finally { busy = false; controls(); }
    }

    async function walletAccount(requestAccess) {
        const provider = requestAccess ? (await walletForReview()).provider : selectedProvider();
        if (!provider?.request) throw Error("Open REEP in a browser with a compatible wallet extension.");
        if (BigInt(await provider.request({method:"eth_chainId"})) !== BigInt(MAINNET)) {
            throw Error("Select BNB Smart Chain mainnet in your wallet.");
        }
        const accounts = await provider.request({method:"eth_accounts"});
        return {provider, from:address(accounts?.[0])};
    }

    function showReview() {
        const fields = review.exitKind ? {
            Network:"BNB Smart Chain mainnet", Action:review.exitKind === "claim" ? "Claim unstaked BNB" : "Unstake BNB",
            Wallet:review.transaction.from, Validator:review.validator, Contract:review.transaction.to,
            "Expected BNB":review.amount,
            ...(review.exitKind === "claim" ? {"Mature withdrawals":review.parameter}
                : {"Staking shares (base units)":review.parameter,"Current unbonding period":review.wait+" seconds"}),
            "Estimated gas units":BigInt(review.gas).toString()
        } : review.validator ? {
            Network:"BNB Smart Chain mainnet", Action:"Delegate stake", Sender:review.transaction.from, Validator:review.validator,
            Contract:review.transaction.to, "Amount staked":review.amount+" BNB", "Delegate voting power":"No",
            "Estimated gas units":BigInt(review.gas).toString()
        } : review.swapApproval ? {
            Network:"BNB Smart Chain mainnet", Action:"Set PancakeSwap V2 router allowance",
            Wallet:review.transaction.from, Token:review.token, Spender:ROUTER,
            "Exact token allowance":review.amount, "Estimated gas units":BigInt(review.gas).toString()
        } : review.minimum !== undefined ? {
            Network:"BNB Smart Chain mainnet", Route:review.route?.length === 3 ? "PancakeSwap V2 via Binance-Peg USDT" : "PancakeSwap V2 direct pool", Router:review.transaction.to,
            Recipient:review.recipient, "Input asset":review.sell ? review.token : "BNB",
            "Input amount":review.amount, "Output asset":review.sell ? "BNB" : review.token,
            "Quoted output":review.quoted, "Minimum received":review.minOutput, "Slippage limit":(review.slippage/100)+"%",
            "Expires at":new Date(review.expiry*1000).toLocaleTimeString(), "Estimated gas units":BigInt(review.gas).toString()
        } : {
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
        if (review.recipientName) {
            const name = document.createElement("dt");
            name.textContent = "Recipient Agent ID";
            const value = document.createElement("dd");
            value.textContent = review.recipientName;
            details.append(name, value);
        }
        const tx = review.transaction;
        const helper = el("local-helper");
        const supportsHelper = !usesWindowsCli() && review.agentic && tx.data === "0x" && BigInt(tx.value) > 0n &&
            same(tx.to, review.recipient);
        helper.replaceChildren();
        helper.hidden = !supportsHelper || Boolean(hash) || awaitingWallet;
        if (!helper.hidden) {
            const saved = review.helperDraft;
            review.helperDraft = addWalletHelperPayment(helper, {
                amount:formatUnits(BigInt(tx.value),18), recipient:tx.to, from:tx.from,
                id:saved?.id, expires:saved?.expires, chatReceipt:saved?.chatReceipt === "1", sameTab:true
            });
            if (!saved) save(null, true);
        }
        preview.details.hidden = !review.agentic;
        preview.details.open = Boolean(review.agentic) && helper.hidden;
        preview.command.value = review.agentic ? agenticPreviewCommand(review.transaction) : "";
        if (usesWindowsCli() && review.agentic) {
            preview.command.value = preview.command.value.replace(/^baw /, "baw.cmd ");
        }
        el("review").hidden = false;
    }

    function exposeReceipt() {
        el("explorer").href = "https://bscscan.com/tx/" + hash;
        el("receipt").hidden = false;
        el("check").hidden = false;
    }

    function showAssetFields() {
        const kind = el("kind").value;
        const swap = kind === "swap" || kind === "sell";
        const stake = ["stake","unstake","claim"].includes(kind);
        const token = kind === "token" || swap;
        el("token-field").hidden = !token;
        el("token").required = token;
        el("validator-note").hidden = !stake;
        el("validator-picker").hidden = kind !== "stake";
        el("stake-minimum").hidden = kind !== "stake";
        el("transfer-note").hidden = stake;
        el("validator").value = [...el("validator").options].find(option => same(option.value, el("recipient").value))?.value ?? "";
        reportPreparation("");
        if (kind === "stake" && !minimumRequested) {
            minimumRequested = true;
            minimumDelegation(stakingRpc).then(value => {
                el("stake-minimum").textContent = "Minimum delegation on BNB Smart Chain: " + formatUnits(value,18) + " BNB, plus the network fee.";
            }).catch(() => {
                minimumRequested = false;
                el("stake-minimum").textContent = "The network minimum will be checked during review.";
            });
        }
        el("recipient-label").textContent = stake ? "Validator operator address" : "Recipient wallet or Agent ID";
        el("recipient").placeholder = stake ? "0x…" : "0x… or name.ai";
        el("recipient-field").hidden = swap;
        el("recipient").required = !swap;
        el("slippage-field").hidden = !swap;
        el("quote").hidden = !swap;
        amountLabel.textContent = stake ? "Amount in BNB" : "Amount";
        amountField.hidden = amountLabel.hidden = kind === "claim";
        amountField.required = kind !== "claim";
        el("prepare").textContent = {stake:"Review delegation",unstake:"Review unstake",claim:"Review claim"}[kind]
            ?? (swap ? "Review swap" : "Review transfer");
    }
    el("validator").addEventListener("change", () => {
        el("recipient").value = el("validator").value;
        reportPreparation("");
    });
    el("recipient").addEventListener("input", () => {
        el("validator").value = "";
        reportPreparation("");
    });
    el("kind").addEventListener("change",showAssetFields);
    el("form").addEventListener("reep-action-draft", event => {
        chatHelperDraft = event.detail;
        showAssetFields();
    });
    function openSwapRoute() {
        if (location.hash === "#swap" || location.hash === "#stake") {
            el("kind").value = location.hash.slice(1);
            showAssetFields();
        }
    }
    addEventListener("hashchange",openSwapRoute);
    showAssetFields();
    openSwapRoute();
    el("quote").addEventListener("click", () => {
        const token = el("token").value.trim().toLowerCase();
        run(async () => {
            reportPreparation("Checking direct and eligible two-pool PancakeSwap V2 routes…");
            const sell = el("kind").value === "sell";
            const quote = await quoteSwap({amount:el("amount").value.trim(),token,
                slippage:Number(el("slippage").value),sell});
            const asset = sell ? " BNB. " : " tokens. ";
            reportPreparation("Current quote: " + quote.quoted + asset + "Minimum at this slippage: " + quote.minOutput
                + asset + (quote.route.length === 3 ? "Route via Binance-Peg USDT. " : "Direct route. ")
                + "A fresh quote is required for wallet approval.");
        }, (_, error) => reportSwapError(error, token));
    });
    el("form").addEventListener("submit", event => {
        event.preventDefault();
        const swapToken = el("token").value.trim().toLowerCase();
        run(async () => {
            if (hash || awaitingWallet) return;
            const previousHelperDraft = review?.helperDraft;
            review = undefined;
            el("review").hidden = true;
            el("receipt").hidden = true;
            const kind = el("kind").value;
            report("");
            reportPreparation(kind === "stake" ? "Checking the validator and delegation amount…" : "Preparing transaction review…");
            const recipientInput = el("recipient").value.trim();
            const directTransfer = kind === "native" || kind === "token";
            const destination = directTransfer ? await resolvePaymentAddress(recipientInput, rpc) : null;
            const recipient = destination?.address ?? recipientInput;
            const amount = el("amount").value.trim();
            const swap = kind === "swap" || kind === "sell";
            const token = kind === "token" || swap ? el("token").value.trim() : null;
            if (!swap) address(recipient);
            if (token !== null) address(token);
            const agentic = Boolean(signer.value.trim());
            const resolveFrom = async () => agentic
                ? checkAgenticAddress(signer.value.trim(), kind === "stake" ? stakingRpc : rpc) : (await walletAccount(true)).from;
            const from = kind === "stake" || swap ? resolveFrom : await resolveFrom();
            review = swap
                ? await prepareSwap({from,amount,token,slippage:Number(el("slippage").value),sell:kind === "sell"})
                : ["unstake","claim"].includes(kind) ? await prepareStakeExit({from,validator:recipient,amount,kind})
                : kind === "stake" ? await prepareStake({from,validator:recipient,amount})
                    : await prepareTransfer({from,recipient,amount,token});
            review.agentic = agentic;
            if (destination?.name) review.recipientName = destination.name;
            if (agentic && kind === "native") {
                const reviewedAmount = formatUnits(BigInt(review.transaction.value),18);
                review.helperDraft = [previousHelperDraft, chatHelperDraft].find(draft =>
                    draft?.expires > Date.now() && draft.amount === reviewedAmount &&
                    same(draft.recipient, recipient) && (!draft.from || same(draft.from, from)));
            }
            chatHelperDraft = undefined;
            if (agentic) save(null, true);
            else save(undefined);
            showReview();
            reportPreparation("");
            if (kind === "stake") el("review").scrollIntoView({ block: "start" });
            if (agentic) {
                report(el("local-helper").hidden
                    ? "Review this action, then run the Binance CLI preview below. Paste its transaction hash after you sign."
                    : "Open the Wallet Helper to confirm. If you already sent this payment, use its receipt instead of sending again.");
                return;
            }
            report(review.swapApproval
                ? "This approval sets the router allowance to the exact token amount. After it confirms, review the swap again."
                : "Review the asset, recipient and amount before opening your wallet.");
        }, (message, error) => ["swap","sell"].includes(el("kind").value) && error.code !== 4001
            ? reportSwapError(error, swapToken) : reportPreparation(message));
    });
    el("confirm").addEventListener("click", () => run(async () => {
        if (!review || hash || awaitingWallet) return;
        if (review.expiry && review.expiry <= Date.now()/1000) throw Error("The swap quote expired. Prepare a new review.");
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
            if (!review || hash || (!awaitingWallet && !review.agentic)) return;
            const candidate = el("recovery-hash").value.trim();
            const state = await confirmTransfer(review,candidate);
            if (state === "pending") return report("No confirmed matching receipt yet. Check the same hash again.");
            hash = candidate;
            awaitingWallet = false;
            exposeReceipt();
            finishReceipt(state);
        });
    });
    function finishReceipt(state) {
        const message = review.exitKind === "unstake" ? "Unstake confirmed. Your BNB is now in the withdrawal queue."
            : review.exitKind === "claim" ? "The unstaked BNB claim was confirmed."
            : review.swapApproval ? "Token allowance confirmed. Click Review swap to prepare the trade." : review.validator ? "The reviewed BNB delegation was confirmed." : review.minimum !== undefined
            ? "The reviewed swap was confirmed with at least the minimum output."
            : "The reviewed transfer was confirmed.";
        report({confirmed:message,reverted:"The transaction reverted.",
            "unconfirmed-amount":"Mined, but the receipt did not establish the reviewed output. Check BscScan."}[state]);
        save(undefined);
        hash = undefined;
        review = undefined;
        el("review").hidden = true;
        preview.command.value = "";
        el("confirm").disabled = true;
        el("check").hidden = true;
    }

    el("check").addEventListener("click", () => run(async () => {
        if (!review || !hash) return;
        const state = await confirmTransfer(review,hash);
        if (state === "pending") return report("Confirmation is pending. Check the same receipt again.");
        finishReceipt(state);
    }));
    if (review) showReview();
    if (hash) exposeReceipt();
    if (awaitingWallet) report("A wallet submission may still be pending. Check wallet activity before trying again.");
    controls();
}
