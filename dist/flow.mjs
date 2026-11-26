export const AGENT_ID = "0x60b9262456de011f7d15a54cdd8c48baaa8b022f";
export const BNB_RPC = "https://bsc-dataseed.bnbchain.org";

export function parseAmount(command) {
    const match = command.trim().match(/^(?:(?:create\s+)?(?:a\s+)?(?:verified\s+)?payment\s+request\s+for\s+|request\s+)?(\d{1,12})(?:\.(\d{1,18}))?\s+bnb[.!]?$/i);
    if (!match) return null;
    const whole = BigInt(match[1]);
    const decimal = (match[2] ?? "").replace(/0+$/, "");
    if (whole === 0n && !decimal) return null;
    return decimal ? `${whole}.${decimal}` : whole.toString();
}

export function parseAction(command) {
    const query = command.trim().replace(/^(?:hi|hello|hey)[,!]?\s+/i, "");
    const address = "(0x[0-9a-f]{40})";
    const amount = "(\\d{1,30}(?:\\.\\d{1,18})?)";
    const rules = [
        ["holdings", /^(?:(?:(?:show(?: me)?|list|check|view) )?(?:all )?(?:my )?(?:agentic wallet |wallet )?(?:token holdings|token balances|tokens|holdings|portfolio)|what (?:tokens|assets) do i hold(?: in (?:my )?(?:agentic )?wallet)?|(?:what(?: is|'s) |show(?: me)? |check )?(?:my )?(?:agentic wallet balance|balance in (?:my )?agentic wallet))[.!?]*$/i],
        ["balance", /^(?:(?:please\s+)?(?:(?:what(?: is|'s)|how much is)\s+|(?:can you\s+)?(?:check|show(?: me)?|get|tell me)\s+)?(?:my\s+)?(?:(?:bnb|wallet)\s+)?balance|how much bnb (?:do i have|is in my wallet))[.!?]*$/i],
        ["balance", new RegExp("^(?:check |show (?:me )?|what(?: is|'s) (?:the )?)?(?:bnb |wallet )?balance (?:of |for )?" + address + "[.!?]*$", "i")],
        ["token-price", /^(?:(?:what(?: is|'s) (?:the )?)?(?:current )?bnb price|price of bnb)[.!?]?$/i],
        ["token-price", new RegExp("^(?:price(?: of)?|token price) " + address + "[.!?]?$", "i")],
        ["token-risk", new RegExp("^(?:risk|risk check|check token|research) " + address + "[.!?]?$", "i")],
        ["defi", /^(?:defi|staking position|check staking|my staking position)[.!?]?$/i],
        ["bridge", new RegExp("^bridge " + amount + " bnb to (base|arbitrum|ethereum) " + address + "$", "i")],
        ["named-send", new RegExp("^send\\s+\\$?" + amount + "\\s+usd(?:\\s+worth)?\\s+of\\s+bnb\\s+to\\s+([a-z0-9]{3,15}\\.ai)[.!]?$", "i")],
        ["pay", /^pay(?: request)? #?([1-9]\d{0,77})$/i],
        ["native", new RegExp("^send\\s+" + amount + "\\s+bnb\\s+to\\s+(0x[0-9a-f]{40}|[a-z0-9]{3,15}\\.ai)[.!?]?$", "i")],
        ["token", new RegExp("^send " + amount + " tokens? " + address + " to " + address + "$", "i")],
        ["swap", new RegExp("^swap " + amount + " bnb (?:for|to) " + address + "$", "i")],
        ["sell", new RegExp("^swap " + amount + " (?:tokens? )?" + address + " (?:for|to) bnb$", "i")],
        ["stake", new RegExp("^stake " + amount + " bnb (?:with|to) " + address + "$", "i")],
        ["unstake", new RegExp("^unstake " + amount + " bnb from " + address + "$", "i")],
        ["claim", new RegExp("^claim(?: unstaked)? bnb from " + address + "$", "i")],
        ["chart", new RegExp("^chart " + address + "$", "i")],
        ["watch-wallet", new RegExp("^watch wallet " + address + "$", "i")],
        ["watch-token", new RegExp("^watch token " + address + "$", "i")],
        ["markets", /^(?:markets|trending pools|(?:24h )?gainers)$/i],
        ["memecoins", /^(?:(?:show|find|trending) )?(?:bnb )?(?:meme ?coins|four[.]meme)[.!?]?$/i],
        ["apps", /^(?:apps|show apps|explore apps)$/i],
        ["wallet", /^(?:connect wallet|check wallet)$/i]
    ];
    for (const [kind, pattern] of rules) {
        const match = query.match(pattern);
        if (match) return {kind, args:match.slice(1)};
    }
    return null;
}

export const agentIdActionHelp = "Use an Agent ID to send or request BNB, or to add a friend in Messages. To check a BNB balance, use your selected wallet or enter a full wallet address.";

export function isAgentNameLookup(query) {
    const name = /\b[a-z0-9]{3,15}\.ai\b/i;
    return name.test(query) && (/\b(?:address|balance|find|lookup|look up|resolve)\b/i.test(query) ||
        /^[a-z0-9]{3,15}\.ai[.!?]*$/i.test(query.trim()));
}

export async function resolvePaymentAddress(value, read) {
    const recipient = value.trim().toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(recipient) && !/^0x0+$/.test(recipient)) return { address: recipient };
    const match = /^([a-z0-9]{3,15})\.ai$/.exec(recipient);
    if (!match) throw Error("Enter a valid wallet address or registered .ai username.");
    const [, handle] = match;
    const word = value => BigInt(value).toString(16).padStart(64, "0");
    const encoded = [...handle].map(character => character.charCodeAt(0).toString(16)).join("").padEnd(64, "0");
    const owner = await read("eth_call", [{to: AGENT_ID, data: "0x1da94fb4" + word(32) + word(handle.length) + encoded}, "latest"]);
    if (!/^0x0{24}[a-f0-9]{40}$/i.test(owner ?? "") || BigInt(owner) === 0n) {
        throw Error("No registered BNB Chain wallet was found for " + recipient + ".");
    }
    return { name: recipient, address: "0x" + owner.slice(-40).toLowerCase() };
}

export async function draftNamedPayment(usd, name, read, get = fetch) {
    if (!/^[a-z0-9]{3,15}\.ai$/i.test(name)) throw Error("Enter a valid .ai payment recipient.");
    const wrappedBNB = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
    const [resolved, response] = await Promise.all([
        resolvePaymentAddress(name, read),
        get("https://api.geckoterminal.com/api/v2/simple/networks/bsc/token_price/" + wrappedBNB,
            {cache:"no-store", signal:AbortSignal.timeout(12000)})
    ]);
    if (!response.ok) throw Error("The BNB/USD price is unavailable. Try again shortly.");
    const price = (await response.json())?.data?.attributes?.token_prices?.[wrappedBNB];
    const scale = 10n ** 24n;
    function decimal(value) {
        const match = /^(\d{1,30})(?:\.(\d{1,24}))?$/.exec(value ?? "");
        if (!match) throw Error("The USD amount or BNB/USD quote is unavailable.");
        return BigInt(match[1]) * scale + BigInt((match[2] ?? "").padEnd(24, "0"));
    }
    const usdUnits = decimal(usd);
    const priceUnits = decimal(price);
    if (usdUnits <= 0n || priceUnits <= 0n) throw Error("Enter a positive USD amount and get a valid BNB quote.");
    const bnbScale = 10n ** 18n;
    const units = usdUnits * bnbScale / priceUnits;
    if (!units || units >= (1n << 256n)) throw Error("The resulting BNB amount is outside the supported range.");
    const fraction = (units % bnbScale).toString().padStart(18, "0").replace(/0+$/, "");
    return {name:resolved.name, recipient:resolved.address, price, amount:(units / bnbScale).toString() + (fraction ? "."+fraction : "")};
}

export function balanceCall(account) {
    if (!/^0x[0-9a-f]{40}$/i.test(account ?? "")) throw new Error("Invalid wallet address");
    return `0x70a08231${account.slice(2).toLowerCase().padStart(64, "0")}`;
}

export function answerQuestion(command) {
    const question = command.toLowerCase();
    if (/agent\s*id|\.ai\b/.test(question)) {
        if (/claim|get|mint/.test(question)) {
            return "To claim an Agent ID, open Wallet in the Binance app and select Agent ID from the home banner. Use REEP’s Wallet screen to check whether your connected address holds one.";
        }
        return "Agent ID is a non-transferable .ai name tied to a Binance Agentic Wallet. REEP uses Agent ID to check which wallets are eligible to pay a verified request.";
    }
    if (/wallet|connect/.test(question)) {
        return "Open Wallet and select Connect wallet. REEP can check the connected address for Agent ID without requesting a payment or transaction signature.";
    }
    if (/payment|pay\b|request|walkthrough/.test(question)) {
        return "Enter “Request” followed by an amount in BNB. Open the draft and approve creation in your wallet. To find a payment, type “Pay request 1” with the request ID.";
    }
    if (/bnb|binance|chain/.test(question)) {
        return "BNB is the native token used for fees on BNB Smart Chain. REEP currently lets you draft payment requests denominated in BNB.";
    }
    if (/reep|help|^h(?:i|ello)\b/.test(question)) {
        return "Try “Request 0.001 BNB”, “Pay request 1”, “24h gainers”, or “Send 0.001 BNB to 0x…” using a full wallet address. I can also open swap, stake, unstake, token risk checks, and watchlist drafts.";
    }
    return "Try “Help” for commands or “What is Agent ID?” for an explanation.";
}
