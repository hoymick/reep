import { addWalletHelperDownloads, addWalletHelperPayment, walletHoldingsUrl } from "./wallet-helper.mjs?v=agent-id-actions-1";
import { mountMemecoins } from "./memecoins.mjs?v=market-fallback-1";
import { fetchResearch, formatUsd, securitySignals, wrappedBNB } from "./research.mjs";
import { mountDefi } from "./defi.mjs?v=agent-id-first-1";
import { mountMessages } from "./messages.mjs?v=agent-id-first-1";
import { chooseWallet, mountWalletPicker, onWalletAccount, onWalletNetwork, selectedProvider, selectedWalletName, switchToMainnet } from "./wallet.mjs";
import { mountAppCatalog } from "./apps.mjs";
import { confirmTransfer, mountSend } from "./send.mjs?v=agent-id-first-1";
import { mountBridge } from "./bridge.mjs?v=agent-id-first-1";
import { agenticAddress, agenticIdentity, mountAgenticAddress, readAgenticName, selectedAgentId } from "./agentic.mjs?v=agent-id-first-1";
import { REEP_CONTRACT } from "./deployment.mjs";
import { mountDeployment } from "./deploy.mjs";
import { mountWatchlist } from "./watchlist.mjs";
import { mountOnchain } from "./onchain.mjs?v=agent-id-first-1";
import { ADDRESS, MAINNET, formatBNB, rpc, toWei } from "./chain.mjs";
import { AGENT_ID, agentIdActionHelp, isAgentNameLookup, balanceCall, answerQuestion, parseAmount, parseAction, draftNamedPayment, resolvePaymentAddress } from "./flow.mjs?v=agent-id-actions-1";

const byId = id => document.getElementById(id);
const chat = byId("chat");
const identity = byId("identity");
const connect = byId("connect");
let accountRevision = 0;
let networkRevision = 0;
let connectedAccount;

function element(tag, content, className) {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
}

function message(text, user = false) {
    const node = element("p", text, user ? "message user" : "message");
    chat.append(node);
    chat.scrollTop = chat.scrollHeight;
    return node;
}

function actionLink(reply, label, hash, fill = () => {}) {
    const link = element("a", label, "message-link");
    link.href = hash;
    link.addEventListener("click", event => {
        if (fill() === false) {
            event.preventDefault();
            return;
        }
        if (!miniChat.hidden) setMiniChat(false);
    });
    reply.append(link);
    chat.scrollTop = chat.scrollHeight;
}

function openSendDraft(kind, amount, recipient, token = "", helperDraft) {
    byId("send-kind").value = kind;
    byId("send-amount").value = amount;
    byId("send-recipient").value = recipient;
    byId("send-token").value = token;
    byId("send-form").dispatchEvent(new CustomEvent("reep-action-draft", {detail:helperDraft}));
}

const chatDraftPrefix = "reep.chat-payment.";
const chatReceiptNotice = "reep.chat-receipt";
const shownReceipts = new Set();
const draftReplies = new Map();
const receiptHash = /^0x[0-9a-f]{64}$/i;

function readChatDraft(id, now = Date.now()) {
    const draft = JSON.parse(localStorage.getItem(chatDraftPrefix + id) || "null");
    return draft?.created > now - 86400_000 ? draft : null;
}

function showChatReceipt(draft, hash, reply) {
    if (shownReceipts.has(hash)) return;
    shownReceipts.add(hash);
    const text = "Sent successfully. " + draft.amount + " BNB to " + (draft.name || draft.recipient) + ".";
    const original = draftReplies.get(draft.id);
    if (original?.isConnected) {
        if (reply && reply !== original) reply.remove();
        reply = original;
    }
    if (reply) reply.textContent = text;
    else reply = message(text);
    draftReplies.delete(draft.id);
    const link = element("a", "View receipt on BscScan", "message-link");
    link.href = "https://bscscan.com/tx/" + hash;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    reply.append(link);
    chat.scrollTop = chat.scrollHeight;
}

async function checkChatPayment(draft, hash, from, reply) {
    if (!receiptHash.test(hash ?? "")) throw Error("Enter the transaction hash from Wallet Helper or BscScan.");
    if (!draft) throw Error("This browser no longer has the original payment draft.");
    if (!ADDRESS.test(from ?? "")) throw Error("Select the sending Agentic Wallet in REEP before checking this receipt.");
    if (draft.from && draft.from !== from) throw Error("The receipt sender differs from the payment draft.");
    const transaction = {from,to:draft.recipient,value:"0x"+toWei(draft.amount).toString(16),data:"0x"};
    const state = await confirmTransfer({transaction},hash,async (method, args) => {
        const result = await rpc(method,args);
        if (method === "eth_getTransactionReceipt" && result?.blockNumber) {
            const block = await rpc("eth_getBlockByNumber",[result.blockNumber,false]);
            if (!block?.timestamp) throw Error("The network hasn’t returned the receipt’s block yet. Try again in a moment.");
            const time = Number(BigInt(block.timestamp)) * 1000;
            if (time < draft.created - 60_000) throw Error("This transaction predates the payment draft.");
        }
        return result;
    });
    if (state !== "confirmed") {
        throw Error(state === "reverted" ? "This payment reverted on BNB Smart Chain." :
            "This payment is still pending. Try checking the receipt again in a moment.");
    }
    showChatReceipt(draft,hash,reply);
    try { localStorage.setItem(chatReceiptNotice,JSON.stringify({id:draft.id,hash})); } catch {}
}

async function verifyChatReceipt(route) {
    const params = new URLSearchParams(route.slice("chat-receipt?".length));
    const id = params.get("id") || "";
    const hash = params.get("hash")?.toLowerCase();
    const from = params.get("from")?.toLowerCase();
    const reply = message("Checking the BNB Smart Chain receipt…");
    if (!/^[0-9a-f-]{36}$/i.test(id) || !receiptHash.test(hash ?? "") || !ADDRESS.test(from ?? "")) {
        reply.textContent = "The Wallet Helper returned invalid receipt details.";
        return;
    }
    const check = async () => {
        reply.textContent = "Checking the BNB Smart Chain receipt…";
        try {
            if (shownReceipts.has(hash)) reply.remove();
            else await checkChatPayment(readChatDraft(id),hash,from,reply);
            if (location.hash === "#" + route) history.replaceState(history.state,"","#assistant");
        } catch (error) {
            reply.textContent = error.message || "REEP could not verify the payment receipt.";
            const retry = element("button","Check again","quiet");
            retry.type = "button";
            retry.addEventListener("click",()=>void check(),{once:true});
            reply.append(retry);
        }
    };
    await check();
}

async function findChatReceipt(hash) {
    const reply = message("Checking the BNB Smart Chain receipt…");
    try {
        if (shownReceipts.has(hash)) {
            reply.textContent = "This receipt is already confirmed in chat.";
            return;
        }
        const sent = await rpc("eth_getTransactionByHash",[hash]);
        if (!sent) throw Error("This transaction is not available on BNB Smart Chain yet.");
        const from = sent.from?.toLowerCase();
        const to = sent.to?.toLowerCase();
        const value = BigInt(sent.value);
        const block = sent.blockNumber && await rpc("eth_getBlockByNumber",[sent.blockNumber,false]);
        const minedAt = block?.timestamp ? Number(BigInt(block.timestamp)) * 1000 : Date.now();
        const match = Object.keys(localStorage).filter(key => key.startsWith(chatDraftPrefix))
            .map(key => readChatDraft(key.slice(chatDraftPrefix.length)))
            .filter(draft => draft && draft.recipient === to && (draft.from || agenticAddress()) === from &&
                toWei(draft.amount) === value && draft.created <= minedAt + 60_000)
            .sort((left,right) => right.created - left.created)[0];
        if (!match) throw Error("This receipt does not match a recent payment draft in this browser.");
        await checkChatPayment(match,hash,from,reply);
    } catch (error) {
        reply.textContent = error.message || "REEP could not verify the payment receipt.";
    }
}

window.addEventListener("storage", event => {
    if (event.key !== chatReceiptNotice || !event.newValue) return;
    try {
        const {id,hash} = JSON.parse(event.newValue);
        const draft = readChatDraft(id);
        if (draft && receiptHash.test(hash ?? "")) showChatReceipt(draft,hash);
    } catch {}
});

function showWalletHelperDraft(reply, draft) {
    const actions = element("span", "", "chat-choices");
    const helperDraft = addWalletHelperPayment(actions, { ...draft, from:agenticAddress(), chatReceipt:true });
    const storedDraft = {...helperDraft, name:draft.name, created:Date.now()};
    draftReplies.set(helperDraft.id, reply);
    try {
        for (const key of Object.keys(localStorage)) {
            if (key.startsWith(chatDraftPrefix) && !readChatDraft(key.slice(chatDraftPrefix.length), storedDraft.created)) {
                localStorage.removeItem(key);
            }
        }
        localStorage.setItem(chatDraftPrefix + helperDraft.id, JSON.stringify(storedDraft));
    } catch {}
    reply.append(actions);
    const help = element("small", "Use REEP Wallet Helper with your existing Binance Agentic Wallet, or open the transfer review for Terminal commands.");
    reply.append(help);
    const receipt = element("details", "", "message-link");
    const input = element("input", "", "numeric");
    input.placeholder = "0x… transaction hash";
    input.setAttribute("aria-label","BNB Smart Chain transaction hash");
    input.maxLength = 66;
    const button = element("button","Verify receipt","quiet");
    button.type = "button";
    const note = element("small","");
    note.setAttribute("role","status");
    receipt.append(element("summary","Check payment receipt"),input,button,note);
    reply.append(receipt);
    button.addEventListener("click", async () => {
        button.disabled = true;
        note.textContent = "Checking BNB Smart Chain…";
        try {
            await checkChatPayment(storedDraft,input.value.trim().toLowerCase(),storedDraft.from || agenticAddress());
        } catch (error) {
            note.textContent = error.message || "REEP could not verify the payment receipt.";
        } finally {
            button.disabled = false;
        }
    });
    chat.scrollTop = chat.scrollHeight;
    return helperDraft;
}

async function answerAction({kind, args}) {
    const [first, second, third] = args;
    if (kind === "holdings") {
        const reply = message("View tokens reported by your paired Binance Agentic Wallet.");
        const link = element("a", "View token holdings", "message-link");
        link.href = walletHoldingsUrl(agenticAddress());
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        reply.append(link);
        actionLink(reply, "Wallet setup and downloads", "#wallet");
        return;
    }
    if (kind === "balance") {
        const wallet = agenticAddress() || connectedAccount;
        if (first || wallet) return replyWithWalletBalance(first || wallet);
        actionLink(message("Select your Agentic Wallet in Wallet, or enter a full wallet address to check its balance."),
            "Open Wallet", "#wallet");
        return;
    }
    if (kind === "named-send") {
        const reply = message("Checking the payment recipient and current BNB/USD price…");
        try {
            const draft = await draftNamedPayment(first, second, rpc);
            if (!reply.isConnected) return;
            const expires = Date.now() + 60000;
            reply.textContent = `Send ${draft.amount} BNB (about ${first} USD) to ${draft.name}, ${draft.recipient}. Price used: ${draft.price} USD per BNB from GeckoTerminal. Network fees are separate.`;
            const helperDraft = showWalletHelperDraft(reply, {amount:draft.amount, recipient:draft.recipient, name:draft.name, expires});
            actionLink(reply, "Review transfer or use Terminal", "#send", () => {
                if (Date.now() > expires) {
                    reply.textContent = "This USD estimate expired. Repeat the command for a fresh quote.";
                    return false;
                }
                openSendDraft("native", draft.amount, draft.recipient, "", helperDraft);
            });
        } catch (error) {
            reply.textContent = error.message || "The payment draft could not be prepared.";
        }
        return;
    }
    if (kind === "token-price" || kind === "token-risk") {
        const contract = first?.toLowerCase() ?? wrappedBNB;
        const reply = message("Checking live BNB Smart Chain data…");
        try {
            const dossier = await fetchResearch(contract);
            if (!reply.isConnected) return;
            if (kind === "token-price") {
                const token = dossier.market.data;
                reply.textContent = token?.price
                    ? (first ? (token.symbol || contract) : "BNB (WBNB reference)") + " is " + formatUsd(token.price) +
                        " according to GeckoTerminal. This is a market reference. Swap quotes can differ."
                    : "GeckoTerminal did not return a price for this token.";
            } else {
                const security = dossier.security.data;
                const findings = securitySignals(security).filter(([label, value]) => label !== "Open source" && value === "Yes");
                reply.textContent = !security ? "GoPlus did not return a security record for this token."
                    : findings.length ? "GoPlus reported these indicators: " + findings.map(([label]) => label).join(", ") + "."
                        : "GoPlus did not flag any of the checked risk indicators as positive. Some checks may be unknown.";
            }
            actionLink(reply, "Open token chart", "#memecoin-" + contract);
        } catch (error) {
            if (reply.isConnected) reply.textContent = error.message || "Live data is unavailable.";
        }
        return;
    }
    if (kind === "defi") {
        actionLink(message("Open DeFi to check a staking position, review a swap or get a bridge quote."), "Open DeFi", "#defi");
        return;
    }
    if (kind === "bridge") {
        actionLink(message("Review a cross-chain delivery quote. Only fund the exact deposit after you approve it in Binance."),
            "Open cross-chain quote", "#bridge", () => {
                byId("bridge-amount").value = first;
                byId("bridge-chain").value = {base:"base",arbitrum:"arb",ethereum:"eth"}[second.toLowerCase()];
                byId("bridge-recipient").value = third;
                byId("bridge-panel").dispatchEvent(new Event("reep-bridge-draft"));
            });
        return;
    }
    if (kind === "pay") {
        actionLink(message("Open request #" + first + " to check the recipient and exact amount."), "Open payment request", "#request-" + first);
        return;
    }
    if (kind === "native") {
        const reply = message("Checking the payment details…");
        try {
            const amount = formatBNB(toWei(first));
            const recipient = await resolvePaymentAddress(second, rpc);
            if (!reply.isConnected) return;
            reply.textContent = "Draft for " + amount + " BNB on BNB Smart Chain to " +
                (recipient.name ? recipient.name + " · " : "") + recipient.address + ".";
            const helperDraft = showWalletHelperDraft(reply, {amount, recipient:recipient.address, name:recipient.name});
            actionLink(reply, "Review transfer or use Terminal", "#send", () => openSendDraft("native", amount, recipient.address, "", helperDraft));
        } catch (error) {
            reply.textContent = error.message || "The payment draft could not be prepared.";
        }
        return;
    }
    if (["token","swap","sell","stake","unstake","claim"].includes(kind)) {
        const swap = kind === "swap" || kind === "sell";
        const amount = kind === "claim" ? "" : first;
        const recipient = kind === "claim" ? first : kind === "token" ? third : swap ? "" : second;
        const label = {token:"Review token transfer",swap:"Review swap",sell:"Review swap",
            stake:"Review staking",unstake:"Review unstake",claim:"Review claim"}[kind];
        actionLink(message("I prepared a draft. Check the details on BNB Smart Chain before approving in your wallet."), label,
            "#send", () => openSendDraft(kind, amount, recipient, kind === "token" || swap ? second : ""));
        return;
    }
    if (kind.startsWith("watch-")) {
        actionLink(message("I filled in the watchlist address. Save it to track changes on this device."), "Open watchlist", "#watchlist", () => {
            byId("watch-kind").value = kind.slice(6);
            byId("watch-address").value = first;
        });
        return;
    }
    if (kind === "chart") {
        actionLink(message("Open the token’s chart in Memecoins."), "Open token chart", "#memecoin-" + first.toLowerCase());
        return;
    }
    const actions = {
        markets:["Open BNB memecoin movers","#memecoins"],
        memecoins:["Open BNB memecoins","#memecoins"],
        apps:["Open REEP Apps","#apps"],
        wallet:["Open wallet","#wallet"]
    };
    const [label, hash] = actions[kind];
    actionLink(message(label + " to continue."), label, hash);
}

const promptInput = byId("prompt");
const validAddress = /^0x[0-9a-f]{40}$/i;
const namedRecipient = /^[a-z0-9]{3,15}\.ai$/i;
let choices;
let guided;
let modelHistory = [];
let modelRequest;
const aiNote = element("p", "Try “BNB price” or “check token” followed by a contract address for live data. Wallet actions open a review.", "chat-ai-note");
byId("chat-form").after(aiNote);

async function askModel(command) {
    if (modelRequest) {
        modelRequest.controller.abort();
        modelRequest.reply.textContent = "Previous answer cancelled.";
    }
    const reply = message("Thinking…");
    const controller = new AbortController();
    const active = {controller,reply};
    modelRequest = active;
    try {
        const response = await fetch("/api/ask", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({prompt:command,history:modelHistory}),
            signal:AbortSignal.any([controller.signal,AbortSignal.timeout(24000)])
        });
        const result = await response.json();
        if (modelRequest !== active || !reply.isConnected) return;
        if (!response.ok || typeof result.answer !== "string" || !result.answer.trim()) {
            throw Error(typeof result.error === "string" ? result.error : "AI answers are unavailable.");
        }
        reply.textContent = result.answer;
        modelHistory = [...modelHistory,{role:"user",content:command},
            {role:"assistant",content:result.answer.slice(0,850)}].slice(-6);
    } catch (error) {
        if (modelRequest === active && reply.isConnected) {
            const fallback = answerQuestion(command);
            const reason = error.message?.includes("model") || error.message?.includes("allocation")
                ? error.message : "AI answers are temporarily unavailable.";
            reply.textContent = reason + " " + fallback;
        }
    } finally {
        if (modelRequest === active) modelRequest = undefined;
        if (chat.lastElementChild === reply) chat.scrollTop = chat.scrollHeight;
    }
}

function clearChoices() {
    choices?.remove();
    choices = undefined;
}

function replyWithChoices(text, options) {
    addChatChoices(message(text), options);
}

function addChatChoices(reply, options) {
    choices = element("span", "", "chat-choices");
    choices.setAttribute("role","group");
    choices.setAttribute("aria-label","Suggested actions");
    for (const [label, click] of options) {
        const button = element("button", label, "chat-choice");
        button.type = "button";
        button.addEventListener("click", () => {
            clearChoices();
            click();
            promptInput.focus({preventScroll:true});
        });
        choices.append(button);
    }
    reply.append(choices);
    chat.scrollTop = chat.scrollHeight;
}

function showChatMenu(more = false, greeting = "What would you like to do?") {
    guided = undefined;
    const options = more
        ? [["Stake BNB", () => startGuide("stake")],
            ["Check token risk", () => startGuide("research")],
            ["Memecoins", () => void answerAction({kind:"memecoins",args:[]})],
            ["Agentic Wallet", () => void answerAction({kind:"wallet",args:[]})],
            ["Back", () => showChatMenu()]]
        : [["Request BNB", () => startGuide("request")],
            ["Pay a request", () => startGuide("pay")],
            ["Send BNB", () => startGuide("send")],
            ["Swap BNB", () => startGuide("swap")],
            ["More", () => showChatMenu(true, "Explore more REEP actions.")]];
    replyWithChoices(greeting, options);
}

const firstQuestion = {
    request:"How much BNB do you want to request?",
    pay:"What’s the request ID? You can also paste a REEP request link.",
    send:"How much do you want to send? Enter an amount in BNB or USD.",
    swap:"How much BNB do you want to swap?",
    stake:"How much BNB do you want to stake?",
    research:"What’s the token’s BNB Smart Chain contract address?"
};

function askGuide(text) {
    replyWithChoices(text, [["Cancel", () => showChatMenu(false, "Draft cancelled. What would you like to do?")]]);
}

function startGuide(kind, recipient) {
    guided = {kind,recipient};
    askGuide(recipient ? "How much BNB do you want to send to this wallet?" : firstQuestion[kind]);
}

function walletSuggestions(address) {
    return [
        ["Send BNB", () => startGuide("send", address)],
        ["Check BNB balance", () => void replyWithWalletBalance(address)],
        ["Watch wallet", () => void answerAction({kind:"watch-wallet",args:[address]})],
        ["More actions", () => showChatMenu()]
    ];
}

async function replyWithWalletBalance(target) {
    if (!ADDRESS.test(target ?? "")) return message(agentIdActionHelp);
    const reply = message("Reading the BNB balance on mainnet…");
    const address = target.toLowerCase();
    try {
        const value = await rpc("eth_getBalance", [address,"latest"]);
        if (!/^0x[0-9a-f]+$/i.test(value ?? "")) throw Error("Balance unavailable.");
        reply.textContent = address + " has " + formatBNB(value) + " BNB on BNB Smart Chain.";
    } catch (error) {
        reply.textContent = error.message || "I couldn’t load the BNB balance. Try again in a moment.";
    }
    if (chat.lastElementChild === reply) addChatChoices(reply, walletSuggestions(address));
}

async function replyToAddress(address) {
    const reply = message("Checking the registered Agent ID on BNB Smart Chain…");
    addChatChoices(reply, walletSuggestions(address));
    let label;
    try {
        const name = await readAgenticName(address);
        label = name ? "Registered Agent ID: " + name + "." : "This wallet has no registered Agent ID.";
    } catch {
        label = "I couldn’t check this wallet’s Agent ID right now.";
    }
    if (reply.isConnected) reply.firstChild.textContent = label;
}

function draftRequest(amount) {
    const reply = message(REEP_CONTRACT
        ? "Your draft is for " + amount + " BNB. Review it before approving in your wallet."
        : "Your draft is for " + amount + " BNB. Requests will be available when the mainnet contract is configured.");
    actionLink(reply, REEP_CONTRACT ? "Review on-chain" : "View activation status", "#onchain", () => {
        byId("chain-amount").value = amount;
    });
}

function acceptGuide(input) {
    const {kind, amount, usd, recipient} = guided;
    if (kind === "pay") {
        const match = input.match(/^(?:#|https:\/\/reep-axm\.pages\.dev\/#request-)?([1-9]\d{0,77})$/i);
        if (!match) return askGuide("Enter a positive request ID, such as 1, or paste its REEP request link.");
        guided = undefined;
        return void answerAction({kind,args:[match[1]]});
    }
    if (kind === "research") {
        if (!validAddress.test(input)) return askGuide("Paste the full 0x token contract address.");
        guided = undefined;
        return void answerAction({kind:"token-risk",args:[input]});
    }
    if (amount) {
        const isName = namedRecipient.test(input);
        if (kind === "send" && usd ? !isName : !validAddress.test(input) && !(kind === "send" && isName)) {
            return askGuide(usd ? "Enter the recipient’s registered .ai name, such as hoymick.ai."
                : kind === "send" ? "Enter a registered .ai name or full 0x wallet address." : "Paste the full 0x address to continue.");
        }
        guided = undefined;
        const action = kind === "send" ? usd ? "named-send" : "native" : kind;
        return void answerAction({kind:action,args:[amount,input]});
    }
    const match = input.match(/^(\d+(?:\.\d+)?)\s*(bnb|usd)?$/i);
    const value = match && parseAmount(match[1] + " BNB");
    const inDollars = match?.[2]?.toLowerCase() === "usd";
    if (!value || (inDollars && (kind !== "send" || recipient))) {
        return askGuide(kind === "send" && !recipient ? "Enter a positive amount, such as 0.01 BNB or 0.10 USD."
            : "Enter a positive BNB amount, such as 0.01 BNB.");
    }
    if (kind === "request") {
        guided = undefined;
        return draftRequest(value);
    }
    if (recipient) {
        guided = undefined;
        return void answerAction({kind:"native",args:[value,recipient]});
    }
    guided = {kind,amount:value,usd:inDollars};
    askGuide(kind === "swap" ? "Paste the output token’s BNB Smart Chain contract address."
        : kind === "stake" ? "Paste the validator’s operator address."
        : inDollars ? "Who should receive it? Enter their registered .ai name."
        : "Who should receive it? Enter their .ai name or full 0x wallet address.");
}

byId("chat-form").addEventListener("submit", event => {
    event.preventDefault();
    const command = promptInput.value.trim();
    if (!command) return;
    clearChoices();
    message(command, true);
    promptInput.value = "";
    const receiptCommand = /^receipt\s+(0x[0-9a-f]{64})$/i.exec(command);
    if (receiptCommand) {
        guided = undefined;
        void findChatReceipt(receiptCommand[1].toLowerCase());
        return;
    }
    const simple = command.toLowerCase().replace(/[!.?]+$/, "");
    if (/^(hi|hello|hey|help|start|cancel)$/.test(simple)) {
        const greeting = /^(hi|hello|hey)$/.test(simple) ? "Hey, I’m REEP. What would you like to do?"
            : simple === "cancel" && guided ? "Draft cancelled. What would you like to do?" : undefined;
        showChatMenu(false, greeting);
        return;
    }
    const guide = {"request":"request","request bnb":"request","pay":"pay","pay a request":"pay",
        "send":"send","send bnb":"send","swap":"swap","swap bnb":"swap","stake":"stake","stake bnb":"stake",
        "research":"research","research a token":"research","check token risk":"research"}[simple];
    if (typeof guide === "string") return startGuide(guide);
    const action = parseAction(command);
    if (action) {
        guided = undefined;
        void answerAction(action);
        return;
    }
    if (/^send\s+\S+\s+(?:bnb|usd)\b/i.test(command)) {
        guided = undefined;
        message("To prepare a BNB payment, use “send 0.001 BNB to” followed by a registered .ai name or a full wallet address.");
        return;
    }
    const amount = parseAmount(command);
    if (amount && (!guided || /^\D/.test(command))) {
        guided = undefined;
        draftRequest(amount);
        return;
    }
    if (guided) return acceptGuide(command);
    if (validAddress.test(command)) {
        void replyToAddress(command);
        return;
    }
    if (isAgentNameLookup(command)) return message(agentIdActionHelp);
    void askModel(command);
});

promptInput.addEventListener("paste", event => {
    const value = event.clipboardData?.getData("text/plain").trim();
    const replacesInput = promptInput.selectionStart === 0 && promptInput.selectionEnd === promptInput.value.length;
    if (!validAddress.test(value ?? "") || (promptInput.value.trim() && !replacesInput)) return;
    event.preventDefault();
    promptInput.value = value;
    byId("chat-form").requestSubmit();
});

byId("clear").addEventListener("click", () => {
    clearChoices();
    modelRequest?.controller.abort();
    modelRequest = undefined;
    modelHistory = [];
    chat.replaceChildren();
    draftReplies.clear();
    shownReceipts.clear();
    try { localStorage.removeItem(chatReceiptNotice); } catch {}
    showChatMenu(false, "Hey, I’m REEP. What would you like to do?");
});
showChatMenu(false, "Hey, I’m REEP. What would you like to do?");
if (!location.hash.startsWith("#chat-receipt?")) {
    try {
        const {id,hash} = JSON.parse(localStorage.getItem(chatReceiptNotice) || "{}");
        const draft = readChatDraft(id);
        if (draft && receiptHash.test(hash ?? "")) showChatReceipt(draft,hash);
    } catch {}
}

async function checkAccount(account) {
    const revision = ++accountRevision;
    if (!account) {
        byId("connected-balance").hidden = true;
        identity.textContent = "Select an Agentic Wallet or connect a browser wallet to check its Agent ID.";
        return;
    }
    identity.textContent = "Checking Agent ID on BNB Chain…";
    const balance = byId("connected-balance");
    balance.hidden = false;
    balance.textContent = "Checking BNB balance…";
    rpc("eth_getBalance", [account, "latest"]).then(value => {
        if (revision === accountRevision) balance.textContent = formatBNB(value) + " BNB";
    }).catch(() => {
        if (revision === accountRevision) balance.textContent = "BNB balance unavailable.";
    });
    try {
        const result = await rpc("eth_call", [{to:AGENT_ID, data:balanceCall(account)}, "latest"]);
        if (!/^0x[0-9a-f]{64}$/i.test(result ?? "")) throw new Error("Invalid Agent ID response");
        if (revision !== accountRevision) return;
        identity.textContent = BigInt(result) > 0n
            ? "This wallet holds an Agent ID on BNB Chain."
            : "This wallet does not hold an Agent ID on BNB Chain.";
    } catch {
        if (revision === accountRevision) identity.textContent = "Agent ID check unavailable. Select your wallet to retry.";
    }
}

const walletSwitch = byId("wallet-switch");
const walletNetworkStatus = byId("wallet-network-status");
const walletConnect = byId("wallet-connect");
const connectedWallet = byId("connected-wallet");

function showWalletNetwork(chainId) {
    ++networkRevision;
    if (!connectedAccount) {
        walletSwitch.hidden = true;
        walletNetworkStatus.textContent = "";
        return;
    }
    const known = typeof chainId === "string" && /^(?:0x[0-9a-f]+|\d+)$/i.test(chainId);
    const onMainnet = known && BigInt(chainId) === BigInt(MAINNET);
    walletSwitch.hidden = onMainnet;
    walletNetworkStatus.textContent = onMainnet ? "BNB Smart Chain mainnet"
        : known ? "Switch to BNB Smart Chain mainnet before sending transactions."
            : "Wallet network could not be read. Check the selected network in your wallet.";
}

async function refreshWalletNetwork() {
    const provider = selectedProvider();
    const revision = ++networkRevision;
    if (!connectedAccount || !provider) return showWalletNetwork();
    walletSwitch.hidden = true;
    walletNetworkStatus.textContent = "Checking wallet network…";
    let chainId;
    try { chainId = await provider.request({method:"eth_chainId"}); } catch { /* Show an unknown network. */ }
    if (revision === networkRevision) showWalletNetwork(chainId);
}

function updateWalletSelection() {
    const agentic = agenticAddress();
    const active = agentic || connectedAccount;
    connect.classList.toggle("numeric", Boolean(connectedAccount && !agentic));
    connect.textContent = agentic ? (selectedAgentId() || "Agentic Wallet") : connectedAccount
        ? connectedAccount.slice(0, 6) + "…" + connectedAccount.slice(-4) : "Connect browser wallet";
    if (agentic) connect.removeAttribute("aria-haspopup");
    else connect.setAttribute("aria-haspopup", "dialog");
    connectedWallet.hidden = !active;
    connectedWallet.textContent = agentic ? (selectedAgentId() || "Selected Agentic Wallet") + " · " + agentic : connectedAccount
        ? "Connected via " + selectedWalletName() + " · " + connectedAccount : "";
    walletConnect.textContent = connectedAccount ? "Change browser wallet" : "Connect browser wallet";
    const browserDetails = byId("browser-wallet-options");
    browserDetails.open = !agentic;
    byId("browser-wallet-account").textContent = agentic && connectedAccount
        ? "Connected via " + selectedWalletName() + " · " + connectedAccount : "";
    byId("agentic-holdings").href = walletHoldingsUrl(agentic);
    void checkAccount(active);
}

async function openBrowserWallet() {
    const session = await chooseWallet();
    if (session) location.hash = "wallet";
}

mountAgenticAddress();
addWalletHelperDownloads(byId("holdings-helper-downloads"));
mountWalletPicker();
updateWalletSelection();
window.addEventListener("reep-agentic-address", updateWalletSelection);
onWalletAccount(account => {
    connectedAccount = account;
    updateWalletSelection();
    void refreshWalletNetwork();
});
onWalletNetwork(showWalletNetwork);
connect.addEventListener("click", () => {
    if (agenticAddress()) location.hash = "wallet";
    else void openBrowserWallet();
});
walletConnect.addEventListener("click", openBrowserWallet);
walletSwitch.addEventListener("click", async () => {
    const provider = selectedProvider();
    walletSwitch.disabled = true;
    try {
        await switchToMainnet();
        if (provider === selectedProvider()) await refreshWalletNetwork();
    } catch (error) {
        if (provider === selectedProvider() && connectedAccount && !walletSwitch.hidden) {
            walletNetworkStatus.textContent = error.code === 4001 ? "Network change cancelled." : "Select BNB Smart Chain mainnet in your wallet.";
        }
    } finally {
        walletSwitch.disabled = false;
    }
});
const miniChat = byId("mini-chat");
const miniToggle = byId("mini-toggle");
const chatPanel = byId("chat-panel");
const fullChatHome = chatPanel.parentElement;
const avatarInset = 12;
let avatarPosition;
let avatarDrag;
let suppressAvatarClick = false;

function clampPosition(value, size, viewport) {
    return Math.max(avatarInset, Math.min(value, viewport - size - avatarInset));
}

function placeMiniChat() {
    if (miniChat.hidden) return;
    const avatar = miniToggle.getBoundingClientRect();
    const { width, height } = miniChat.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const gap = 10;
    const preferredLeft = avatar.left - width - gap;
    const preferredRight = avatar.right + gap;
    let left = avatar.right - width;
    let top = avatar.top - height - gap;
    if (preferredLeft >= avatarInset || preferredRight + width <= viewportWidth - avatarInset) {
        left = preferredLeft >= avatarInset ? preferredLeft : preferredRight;
        top = avatar.bottom - height;
    } else if (top < avatarInset) {
        top = avatar.bottom + gap;
    }
    miniChat.style.left = clampPosition(left, width, viewportWidth) + "px";
    miniChat.style.top = clampPosition(top, height, viewportHeight) + "px";
    miniChat.style.right = "auto";
    miniChat.style.bottom = "auto";
}

function moveAvatar(x, y) {
    avatarPosition = {
        x: clampPosition(x, miniToggle.offsetWidth, document.documentElement.clientWidth),
        y: clampPosition(y, miniToggle.offsetHeight, document.documentElement.clientHeight)
    };
    miniToggle.style.left = avatarPosition.x + "px";
    miniToggle.style.top = avatarPosition.y + "px";
    miniToggle.style.right = "auto";
    miniToggle.style.bottom = "auto";
    placeMiniChat();
}

function setMiniChat(open, restoreFocus = false, focusInput = true) {
    miniChat.hidden = !open;
    miniToggle.hidden = location.hash === "#assistant";
    miniToggle.setAttribute("aria-expanded", String(open));
    if (open) {
        byId("mini-slot").append(chatPanel);
        placeMiniChat();
        chat.scrollTop = chat.scrollHeight;
        if (focusInput) byId("prompt").focus();
    } else {
        fullChatHome.prepend(chatPanel);
        if (restoreFocus) miniToggle.focus();
    }
}

miniToggle.addEventListener("click", event => {
    if (suppressAvatarClick && event.detail !== 0) return;
    setMiniChat(miniChat.hidden, !miniChat.hidden, event.pointerType !== "touch");
});
miniToggle.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressAvatarClick = false;
    const { left, top } = miniToggle.getBoundingClientRect();
    avatarDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top };
    miniToggle.setPointerCapture(event.pointerId);
});
miniToggle.addEventListener("pointermove", event => {
    if (avatarDrag?.id !== event.pointerId) return;
    const dx = event.clientX - avatarDrag.x;
    const dy = event.clientY - avatarDrag.y;
    if (!suppressAvatarClick && Math.hypot(dx, dy) < 5) return;
    suppressAvatarClick = true;
    miniToggle.classList.add("is-dragging");
    moveAvatar(avatarDrag.left + dx, avatarDrag.top + dy);
});
miniToggle.addEventListener("lostpointercapture", () => {
    avatarDrag = undefined;
    miniToggle.classList.remove("is-dragging");
});
const avatarDirections = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
miniToggle.addEventListener("keydown", event => {
    if (event.key === "Escape" && !miniChat.hidden) {
        setMiniChat(false, true);
        return;
    }
    if (!Object.hasOwn(avatarDirections, event.key)) return;
    event.preventDefault();
    const [dx, dy] = avatarDirections[event.key];
    const { left, top } = miniToggle.getBoundingClientRect();
    moveAvatar(left + dx * 20, top + dy * 20);
});
window.addEventListener("resize", () => {
    if (avatarPosition && !miniToggle.hidden) moveAvatar(avatarPosition.x, avatarPosition.y);
    else placeMiniChat();
});
new ResizeObserver(placeMiniChat).observe(miniChat);
byId("mini-close").addEventListener("click", () => setMiniChat(false, true));
miniChat.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        event.preventDefault();
        setMiniChat(false, true);
    }
});

const screens = {
    overview: "Overview",
    apps: "REEP Apps",
    assistant: "Ask REEP",
    defi: "DeFi",
    memecoins: "BNB Memecoins",
    wallet: "Wallet",
    walkthrough: "Payment guide",
    onchain: "On-chain payments",
    watchlist: "Watchlist",
    messages: "Messages",
    deploy: "Deploy REEP",
    send: "Send or swap"
};
function showScreen() {
    let route = location.hash.slice(1);
    if (route === "markets" || route === "research") {
        route = route === "markets" ? "memecoins" : "assistant";
        history.replaceState(history.state, "", "#" + route);
    }
    const chatReceiptRoute = route.startsWith("chat-receipt?");
    const activeScreen = route.startsWith("messages-signin?") ? "messages" : chatReceiptRoute ? "assistant" : ["swap","stake","bridge"].includes(route) ? "send" : route.startsWith("request-") ? "onchain" : /^memecoin-0x[0-9a-f]{40}$/i.test(route) ? "memecoins" : Object.hasOwn(screens, route) ? route : "overview";
    for (const view of document.querySelectorAll("[data-view]")) view.hidden = view.id !== activeScreen;
    for (const link of document.querySelectorAll("[data-screen]")) {
        if (link.dataset.screen === activeScreen) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }
    byId("current-screen").textContent = screens[activeScreen];
    const openedFromMini = activeScreen === "assistant" && !miniChat.hidden;
    if (activeScreen === "assistant") setMiniChat(false);
    else if (miniChat.hidden) {
        miniToggle.hidden = false;
        if (avatarPosition) moveAvatar(avatarPosition.x, avatarPosition.y);
    }
    if (openedFromMini) byId("prompt").focus();
    if (route === "bridge" && byId("bridge-panel")) byId("bridge-panel").scrollIntoView();
    else window.scrollTo(0, 0);
    if (chatReceiptRoute) void verifyChatReceipt(route);
}
document.querySelector(".skip-link").addEventListener("click", event => {
    event.preventDefault();
    byId("main-content").focus();
});
window.addEventListener("hashchange", showScreen);
showScreen();
mountMessages({ provider: selectedProvider, wallet: () => connectedAccount, agenticIdentity });
const appearance = byId("appearance");
try {
    const savedAppearance = localStorage.getItem("reep.appearance");
    if (["auto", "light", "dark"].includes(savedAppearance)) appearance.value = savedAppearance;
} catch {
    // Keep the default when browser storage is unavailable.
}
function applyAppearance() {
    const hour = new Date().getHours();
    const automaticTheme = hour >= 7 && hour < 19 ? "light" : "dark";
    document.documentElement.dataset.theme = appearance.value === "auto" ? automaticTheme : appearance.value;
}
appearance.addEventListener("change", () => {
    applyAppearance();
    try { localStorage.setItem("reep.appearance", appearance.value); } catch {}
});
applyAppearance();

for (const tag of document.querySelectorAll("[data-payment-status]")) {
    tag.textContent = REEP_CONTRACT ? "Mainnet" : "Awaiting activation";
}
mountOnchain();
mountWatchlist();

mountDeployment();
mountSend();
mountDefi({ wallet: () => connectedAccount, draft: openSendDraft });
mountMemecoins(openSendDraft);
mountBridge();
if (location.hash === "#bridge") byId("bridge-panel").scrollIntoView();

mountAppCatalog();
