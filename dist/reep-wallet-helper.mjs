import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const host = "127.0.0.1";
const port = 57956;
const addressPattern = /^0x[0-9a-f]{40}$/i;
const hashPattern = /^0x[0-9a-f]{64}$/i;
const idPattern = /^[0-9a-f-]{36}$/i;
const quantity = /^0x[0-9a-f]{1,64}$/i;
const unit = 10n ** 18n;
const inboxSite = "https://reep-axm.pages.dev";
const inboxFields = [
    ["wallet","address"], ["website","string"], ["challenge","bytes32"], ["deviceKey","bytes32"],
    ["listAgentId","bool"], ["expiresAt","uint256"]
];
const byte32 = /^0x[0-9a-f]{64}$/i;
const orderPattern = /^[a-z0-9-]{10,80}$/i;

function inboxSignIn(input) {
    const {wallet, challenge, deviceKey, listAgentId, expiresAt} = input ?? {};
    const now = Math.floor(Date.now()/1000);
    if (!validAddress(wallet) || !byte32.test(challenge ?? "") || !byte32.test(deviceKey ?? "") ||
        typeof listAgentId !== "boolean" || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now+660) {
        throw Error("This REEP inbox sign-in is invalid or expired. Start again in Messages.");
    }
    const fields = pairs => pairs.map(([name,type]) => ({name,type}));
    return {
        domain:{name:"REEP Messages",version:"1",chainId:56},
        types:{EIP712Domain:fields([["name","string"],["version","string"],["chainId","uint256"]]),
            MessagingSignIn:fields(inboxFields)},
        primaryType:"MessagingSignIn",
        message:{wallet,website:inboxSite,challenge,deviceKey,listAgentId,expiresAt}
    };
}

function inboxSignature(result) {
    if (result.status !== "COMPLETED") throw Error("Binance did not complete this inbox sign-in.");
    const signature = String(result.signature ?? "").replace(/^0x/i,"");
    if (/^[0-9a-f]{130}$/i.test(signature)) return "0x"+signature;
    const recovery = String(result.signatureRecovery ?? "").replace(/^0x/i,"");
    if (!/^[0-9a-f]{128}$/i.test(signature) || !/^(?:0|1|00|01|1b|1c)$/i.test(recovery)) {
        throw Error("Binance did not return a valid inbox signature.");
    }
    return "0x"+signature+recovery.padStart(2,"0");
}
const validAddress = value => typeof value === "string" && addressPattern.test(value) && !/^0x0+$/i.test(value);
const asHex = value => "0x" + value.toString(16);
const format = value => {
    const fraction = (value % unit).toString().padStart(18,"0").replace(/0+$/,"");
    return (value / unit).toString() + (fraction ? "." + fraction : "");
};

function checkDraft(input, alreadySubmitted = false) {
    const { id, amount, recipient, from, expires } = input ?? {};
    if (typeof id !== "string" || !idPattern.test(id) || !validAddress(recipient) ||
        (from && !validAddress(from)) || typeof amount !== "string" ||
        !/^\d{1,12}(?:\.\d{1,18})?$/.test(amount) ||
        !Number.isSafeInteger(expires) || (!alreadySubmitted && expires <= Date.now()) || expires > Date.now() + 24 * 3600_000) {
        throw Error("This REEP draft is invalid or expired. Open a fresh draft.");
    }
    const [whole, fraction = ""] = amount.split(".");
    const wei = BigInt(whole) * unit + BigInt(fraction.padEnd(18,"0"));
    if (wei <= 0n) throw Error("Enter a positive BNB amount.");
    return {id, amount:format(wei), value:wei.toString(), recipient:recipient.toLowerCase(),
        from:from ? from.toLowerCase() : "", expires};
}

async function runCommand(args) {
    const options = {shell:false, windowsHide:true, timeout:25_000, maxBuffer:256_000};
    if (process.platform !== "win32") return exec("baw", args, options);
    const modules = process.env.REEP_NPM_MODULES;
    if (!modules) throw Error("Start REEP Wallet Helper with the Windows launcher.");
    const folder = join(modules,"@binance","agentic-wallet");
    const pkg = JSON.parse(await readFile(join(folder,"package.json"),"utf8"));
    const entry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.baw;
    if (!entry) throw Error("The Binance Agentic Wallet CLI installation is incomplete.");
    return exec(process.execPath,[join(folder,entry),...args],options);
}

async function baw(args) {
    let stdout;
    try {
        ({stdout} = await runCommand([...args,"--json"]));
    } catch (error) {
        if (error.code === "ENOENT") throw Error("Binance’s baw CLI is missing or unavailable. Complete the one-time Binance CLI setup.");
        if (!error.killed && error.stdout) stdout = error.stdout;
        else throw Error("Binance did not return a response.");
    }
    let result;
    try {
        result = JSON.parse(stdout, (key, value, context) =>
            key === "amount" && typeof value === "number" && /^\d+$/.test(context?.source) ? context.source : value);
    } catch { throw Error("Binance did not return readable payment details."); }
    if (!result.success || !result.data) {
        const name = result.error?.name;
        const code = String(result.error?.code ?? "");
        const step = args.slice(0,2).join(" ");
        if (name === "NOT_LOGGED_IN") throw Error("Pair this PC with your Agentic Wallet using Binance’s official CLI sign-in.");
        if (name === "DNS_RESOLVE_FAILED") throw Error("This device could not reach Binance. Check your connection and try again.");
        if (code === "351802") throw Error("Binance Developer Mode expired. In the Binance app, open Agentic Wallet settings and enable it again.");
        if (code === "351804") throw Error("Binance reports that this wallet exceeds the Developer Mode balance cap.");
        const details = [/^[A-Z][A-Z0-9_]{0,63}$/.test(name ?? "") ? name : "",
            /^-?[0-9]{1,12}$/.test(code) ? code : ""].filter(Boolean);
        throw Error("Binance rejected " + step + (details.length ? " (" + details.join(" ") + ")" : "") + ".");
    }
    return result.data;
}

async function rpc(method, params) {
    for (const url of ["https://bsc-dataseed.bnbchain.org","https://bsc-rpc.publicnode.com"]) {
        try {
            const response = await fetch(url,{
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}), signal:AbortSignal.timeout(5500)
            });
            const data = await response.json();
            if (response.ok && data && !data.error && Object.hasOwn(data,"result")) return data.result;
        } catch {}
    }
    throw Error("BNB Smart Chain data is temporarily unavailable.");
}

const html = nonce => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>REEP Wallet Helper</title><style nonce="${nonce}">
:root{color-scheme:dark;font:16px/1.55 system-ui,sans-serif;background:#151515;color:#fff}body{margin:0}
main{max-width:33rem;margin:8vh auto;padding:1.7rem;background:#232323;border:1px solid #54574d;border-radius:1rem}
h1{font-size:1.55rem;margin:0}p{color:#cecec8}dt{font-weight:700}dd{margin:0 0 .75rem;overflow-wrap:anywhere}
button{font:inherit;font-weight:750;background:#b8ff39;color:#111;border:0;border-radius:.5rem;padding:.65rem .9rem;cursor:pointer}
a{color:#b8ff39}input{display:block;box-sizing:border-box;width:100%;padding:.6rem;margin:.4rem 0 .65rem;font:inherit}button:disabled{opacity:.55;cursor:wait}[hidden]{display:none!important}
.overflow{overflow:auto}table{width:100%;margin-top:1rem;border-collapse:collapse}th,td{text-align:left;padding:.4rem;border-bottom:1px solid #54574d}td:last-child,th:last-child{text-align:right}td small{display:block;overflow-wrap:anywhere;color:#cecec8}
@media(max-width:600px){main{margin:1rem}}
</style></head><body><main><h1>REEP Wallet Helper</h1>
<p id="intro">Review a BNB transfer from your Binance Agentic Wallet on this device.</p>
<section id="portfolio" hidden>
 <button id="refresh-holdings" type="button">Refresh holdings</button>
 <div class="overflow"><table id="holdings" hidden><thead><tr><th scope="col">Token</th><th scope="col">Network</th><th scope="col">Balance</th></tr></thead><tbody></tbody></table></div>
</section>
<dl id="details" hidden></dl><button id="send" hidden>Confirm and send BNB</button>
<p id="status" role="status"></p>
<section id="recovery" hidden>
 <label for="recovery-hash">Transaction hash from Binance wallet activity</label>
 <input id="recovery-hash" type="text" placeholder="0x…" maxlength="66" autocomplete="off" spellcheck="false">
 <button id="check-recovery" type="button">Verify existing payment</button>
</section><p><a id="receipt" hidden target="_blank" rel="noopener noreferrer">View receipt on BscScan</a></p>
<p><a id="back" href="https://reep-axm.pages.dev/">Back to REEP</a> · <a href="https://web3.binance.com/en/dev-docs/products/agentic-wallet/install" target="_blank" rel="noopener noreferrer">Binance setup guide</a></p>
</main><script nonce="${nonce}">
const get = id => document.getElementById(id);
const status = text => { get("status").textContent = text; };
async function post(path, body) {
 const response = await fetch(path,{method:"POST",headers:{"Content-Type":"application/json","X-REEP-Local":"${nonce}"},body:JSON.stringify(body)});
 const data = await response.json();
 if (!response.ok) throw Error(data.error);
 return data;
}
function confirmed(draft, hash, from) {
 status("Confirmed on BNB Smart Chain.");
 const receipt=get("receipt");
 receipt.href="https://bscscan.com/tx/"+hash;
 receipt.hidden=false;
 if (draft.chatReceipt==="1") {
  const params=new URLSearchParams({id:draft.id,hash,from});
  const back=get("back");
  back.href="https://reep-axm.pages.dev/?v=wallet-receipt-1#chat-receipt?"+params;
  back.textContent="Return to Ask REEP with receipt";
  setTimeout(()=>location.replace(back.href),1500);
 }
}
async function track(draft, result) {
 for (let attempt=0; attempt<12; attempt++) {
  try {
   const receipt = await post("/receipt",{id:draft.id});
   if (receipt.state==="confirmed") {
    confirmed(draft,result.txHash,result.tx.from);
    return;
   }
   if (receipt.state==="reverted") {status("The transaction reverted on BNB Smart Chain.");return;}
   if (receipt.state==="mismatch") {status("The receipt does not match this payment. Check wallet activity.");return;}
  } catch {}
  await new Promise(resolve=>setTimeout(resolve,4500));
 }
 status("Submitted. Open BscScan to check confirmation.");
}
function outcome(draft, result) {
 if (result.txHash) {
  get("receipt").href="https://bscscan.com/tx/"+result.txHash;
  get("receipt").hidden=false;
  status("Submitted. Checking the on-chain receipt…");
  void track(draft,result);
 } else {
  status(result.state==="approval"
   ? "Approve this transfer in Binance if it is still pending. Then check the transaction in wallet activity."
   : "The submission outcome is unknown. Check Binance wallet activity before attempting another payment.");
  if (!result.startedAt || !result.tx) return;
  const recovery=get("recovery"), button=get("check-recovery");
  recovery.hidden=false;
  button.addEventListener("click",async ()=>{
   const hash=get("recovery-hash").value.trim().toLowerCase();
   if (!/^0x[0-9a-f]{64}$/.test(hash)) {status("Enter the full transaction hash from Binance wallet activity.");return;}
   button.disabled=true;
   status("Checking the existing transfer on BNB Smart Chain…");
   try {
    const receipt=await post("/receipt",{id:draft.id,hash});
    if (receipt.state==="confirmed") {
     recovery.hidden=true;
     confirmed(draft,hash,result.tx.from);
    } else if (receipt.state==="reverted") status("The matching transaction reverted on BNB Smart Chain.");
    else if (receipt.state==="mismatch") status("This hash does not match the reviewed transfer. Check the hash in wallet activity.");
    else status("The network has not confirmed that transaction yet. Check the same hash again.");
   } catch(error) {status(error.message);}
   finally {button.disabled=false;}
  });
 }
}
async function loadHoldings(from) {
 const refresh=get("refresh-holdings");
 refresh.disabled=true;
 status("Reading token balances from your paired Binance wallet…");
 const table=get("holdings");
 table.hidden=true;
 const rows=table.tBodies[0];
 rows.replaceChildren();
 try {
  const {holdings}=await post("/portfolio",{from});
  for (const {symbol,address,network,balance} of holdings) {
   const row=rows.insertRow();
   const token=row.insertCell();
   token.textContent=symbol;
   if(address) {
    const contract=document.createElement("small");
    contract.textContent=address;
    token.append(contract);
   }
   row.insertCell().textContent=network;
   row.insertCell().textContent=balance;
  }
  table.hidden=!holdings.length;
  status(holdings.length ? "Balances reported by Binance for this wallet." : "Binance returned no non-zero token balances.");
 } catch(error) {
  status(error.message || "Token balances are unavailable.");
 } finally {
  refresh.disabled=false;
 }
}
async function openInbox(params) {
 document.querySelector("h1").textContent="Sign in to REEP Messages";
 get("intro").textContent="Approve access to your encrypted inbox in this browser.";
 get("back").href="https://reep-axm.pages.dev/#messages";
 const draft={wallet:params.get("wallet"),challenge:params.get("challenge"),deviceKey:params.get("deviceKey"),
  listAgentId:params.get("listAgentId")==="true",expiresAt:Number(params.get("expiresAt"))};
 status("Checking your Binance wallet and preparing inbox sign-in…");
 try {
  const preview=await post("/signin-preview",draft);
  const details=get("details");
  for(const [label,value] of [["Wallet",draft.wallet],["Website","https://reep-axm.pages.dev"],["List Agent ID",draft.listAgentId ? "Yes" : "No"]]) {
   const term=document.createElement("dt"), description=document.createElement("dd");
   term.textContent=label; description.textContent=value; details.append(term,description);
  }
  details.hidden=false;
  const approve=get("send");
  approve.textContent="Approve inbox sign-in";
  approve.hidden=false;
  status(preview.requiresApproval ? "Binance will ask you to confirm this sign-in in its app." : "Review and approve this inbox sign-in.");
  approve.addEventListener("click",async event=>{
   if(!event.isTrusted) return;
   approve.disabled=true;
   status("Requesting your inbox sign-in signature…");
   try {
    let result=await post("/signin-execute",{approval:preview.approval});
    while(result.pending) {
     status("Approve this inbox sign-in in the Binance app…");
     await new Promise(resolve=>setTimeout(resolve,3000));
     result=await post("/signin-result",{approval:preview.approval});
    }
    const response=new URLSearchParams({nonce:draft.challenge.slice(2),signature:result.signature});
    get("back").textContent="Return to your inbox";
    get("back").href="https://reep-axm.pages.dev/#messages-signin?"+response;
    location.replace(get("back").href);
   } catch(error) { status(error.message || "Inbox sign-in could not be completed."); }
  },{once:true});
 } catch(error) { status(error.message || "Inbox sign-in could not be prepared."); }
}
async function start() {
 if (location.hash.startsWith("#inbox-signin?")) {
  return openInbox(new URLSearchParams(location.hash.slice("#inbox-signin?".length)));
 }
 if (location.hash.slice(1).split("?")[0]==="portfolio") {
  document.querySelector("h1").textContent="Agentic Wallet holdings";
  get("intro").textContent="Read-only balances from your paired Binance Agentic Wallet.";
  get("back").href="https://reep-axm.pages.dev/#wallet";
  get("portfolio").hidden=false;
  const from=new URLSearchParams(location.hash.slice("#portfolio?".length)).get("from") || "";
  get("refresh-holdings").addEventListener("click",()=>void loadHoldings(from));
  return loadHoldings(from);
 }
 if (!location.hash) {status("Helper is running. Open a BNB payment draft in REEP and choose Review in Wallet Helper.");return;}
 const draft=Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
 draft.expires=Number(draft.expires);
 status("Checking the signed-in wallet and previewing this BNB transfer…");
 try {
  const data=await post("/preview",draft);
  if (data.state) {outcome(draft,data);return;}
  for (const [label,value] of [["Amount",data.amount+" BNB"],["From",data.from],["To",data.recipient],
     ["Network","BNB Smart Chain"],["Estimated network fee",data.fee+" BNB"]]) {
   const term=document.createElement("dt"), description=document.createElement("dd");
   term.textContent=label;description.textContent=value;get("details").append(term,description);
  }
  get("details").hidden=false;
  status(data.requiresApproval ? "Binance will ask you to approve this transfer in its app." : "Confirming can send this transfer immediately.");
  const send=get("send");
  send.hidden=false;
  send.addEventListener("click",async event=>{
   if (!event.isTrusted) return;
   send.disabled=true;
   status("Submitting your reviewed payment…");
   try {outcome(draft,await post("/send",{id:draft.id,approval:data.approval}));}
   catch(error) {status(error.message);}
  },{once:true});
 } catch(error) {status(error.message||"The payment could not be previewed.");}
}
void start();
</script></body></html>`;

export function createHelper({ run = baw, read = rpc, ledger = join(homedir(),".reep-wallet-helper") } = {}) {
    const sessions = new Map();
    const drafts = new Map();
    const signins = new Map();
    const server = createServer(async (request,response) => {
        const origin = "http://" + host + ":" + server.address().port;
        const reply = (status,value,type="application/json") => {
            response.writeHead(status,{"Content-Type":type,"Cache-Control":"no-store",
                "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer"});
            response.end(type === "application/json" ? JSON.stringify(value) : value);
        };
        if (request.headers.host !== origin.slice(7)) return reply(403,{error:"Open the local REEP Wallet Helper."});
        if (request.method === "GET" && request.url === "/") {
            const nonce = randomBytes(24).toString("base64url");
            for (const [key, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(key);
            if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
            sessions.set(nonce,Date.now()+30*60_000);
            response.setHeader("Content-Security-Policy","default-src 'none'; script-src 'nonce-"+nonce+
                "'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
            return reply(200,html(nonce),"text/html; charset=utf-8");
        }
        if (request.method !== "POST" || !["/preview","/send","/receipt","/portfolio","/signin-preview","/signin-execute","/signin-result"].includes(request.url)) return reply(404,{error:"Unknown helper action."});
        if (request.headers.origin !== origin || request.headers["sec-fetch-site"] && request.headers["sec-fetch-site"] !== "same-origin" ||
            (sessions.get(request.headers["x-reep-local"]) ?? 0) <= Date.now() ||
            request.headers["content-type"] !== "application/json") return reply(403,{error:"Use the local review tab to approve a payment."});
        try {
            let body = "";
            for await (const part of request) {
                body += part;
                if (body.length > 2500) return reply(413,{error:"Payment draft is too large."});
            }
            const input = JSON.parse(body);
            const session = request.headers["x-reep-local"];
            if (request.url === "/signin-preview") {
                const typed = inboxSignIn(input);
                const wallet = await run(["wallet","address"]);
                const paired = wallet.addresses?.find(row => String(row.binanceChainId) === "56")?.address;
                if (paired?.toLowerCase() !== typed.message.wallet.toLowerCase()) throw Error("The paired Binance wallet differs from the inbox wallet.");
                const settings = await run(["wallet","settings"]);
                if (!settings.devMode?.enabled ||
                    (settings.devMode.expiresAt && Date.parse(settings.devMode.expiresAt) <= Date.now())) {
                    throw Error("Enable Developer Mode in Binance Agentic Wallet settings, then restart inbox sign-in.");
                }
                const message = JSON.stringify({method:"eth_signTypedData_v4",params:[typed.message.wallet,JSON.stringify(typed)]});
                const preview = await run(["sign-message","preview","--binanceChainId","56","--signType","EIP712","--message",message]);
                const parsed = JSON.parse(preview.parsedMessage?.message ?? "null");
                const expected = typed.message;
                const previewExpires = Number(preview.expiresAt);
                if (preview.parsedMessage?.messageType !== "SignTypedData" || preview.parsedMessage.version !== "V4" ||
                    preview.parsedMessage.preCheckCode || !parsed || Object.keys(parsed).length !== inboxFields.length ||
                    !inboxFields.every(([field]) => parsed[field] === expected[field]) ||
                    preview.risks?.riskDetails?.length || preview.risks?.riskBehaviors?.length ||
                    Object.keys(preview.risks?.addresses ?? {}).length || !orderPattern.test(preview.requestId ?? "") ||
                    typeof preview.requireConfirmation !== "boolean" || !Number.isSafeInteger(previewExpires) || previewExpires <= Date.now()) {
                    throw Error("Binance’s preview did not match this REEP inbox sign-in.");
                }
                const approval = randomBytes(24).toString("base64url");
                for (const [key, item] of signins) if (item.expires <= Date.now()) signins.delete(key);
                if (signins.size >= 64) signins.delete(signins.keys().next().value);
                signins.set(session,{approval,requestId:preview.requestId,expires:expected.expiresAt*1000,previewExpires});
                return reply(200,{approval,requiresApproval:preview.requireConfirmation});
            }
            if (request.url === "/signin-execute" || request.url === "/signin-result") {
                const signin = signins.get(session);
                if (!signin || signin.approval !== input?.approval || signin.expires <= Date.now()) {
                    throw Error("This inbox sign-in expired. Start again in Messages.");
                }
                let result;
                if (request.url === "/signin-execute") {
                    if (!signin.requestId || signin.previewExpires <= Date.now()) throw Error("This Binance preview expired or was already used.");
                    const requestId = signin.requestId;
                    delete signin.requestId;
                    result = await run(["sign-message","execute","--requestId",requestId]);
                    if (result.status === "PENDING_CONFIRMATION" && orderPattern.test(result.orderId ?? "")) {
                        signin.orderId = result.orderId;
                        return reply(200,{pending:true});
                    }
                } else {
                    if (!signin.orderId) throw Error("There is no pending Binance approval for this sign-in.");
                    result = await run(["sign-message","result","--order-id",signin.orderId]);
                    if (result.status === "PENDING_CONFIRMATION") return reply(200,{pending:true});
                }
                signins.delete(session);
                return reply(200,{signature:inboxSignature(result)});
            }
            if (request.url === "/portfolio") {
                const expected = input?.from || "";
                if (expected && !validAddress(expected)) throw Error("The selected Agentic Wallet address is invalid.");
                const {addresses} = await run(["wallet","address"]);
                const from = addresses?.find(row => String(row.binanceChainId) === "56")?.address;
                if (!validAddress(from)) throw Error("The paired Binance wallet has no BNB Smart Chain address.");
                if (expected && from.toLowerCase() !== expected.toLowerCase()) {
                    throw Error("The paired Binance wallet differs from the wallet selected in REEP.");
                }
                const balances = await run(["wallet","balance","--hideLowValue","false"]);
                if (!Array.isArray(balances)) throw Error("Binance did not return a token balance list.");
                const networks = new Map(addresses.map(row => [String(row.binanceChainId),row.chainName]));
                const holdings = balances.map(row => ({
                    symbol:typeof row?.symbol === "string" ? row.symbol : "Token",
                    address:typeof row?.address === "string" ? row.address : "",
                    network:networks.get(String(row?.binanceChainId)) ?? String(row?.binanceChainId ?? "Unknown"),
                    balance:typeof row?.balance === "string" ? row.balance : String(row?.balance ?? "")
                }));
                return reply(200,{holdings});
            }
            const id = input?.id;
            if (typeof id !== "string" || !idPattern.test(id)) throw Error("Invalid payment draft.");
            const file = join(ledger,id+".json");
            const record = await readFile(file,"utf8").then(JSON.parse).catch(error => {
                if (error.code === "ENOENT") return null;
                throw Error("Could not check this draft’s prior submission. Check Binance wallet activity.");
            });
            if (request.url === "/preview") {
                const draft = checkDraft(input, Boolean(record?.tx));
                if (record) {
                    if (record.tx && (record.tx.to !== draft.recipient || BigInt(record.tx.value) !== BigInt(draft.value) ||
                        (draft.from && draft.from !== record.tx.from))) throw Error("This link no longer matches the reviewed payment.");
                    return reply(200,record);
                }
                for (const [key, entry] of drafts) if (entry.expires <= Date.now()) drafts.delete(key);
                const wallet = await run(["wallet","address"]);
                const from = wallet.addresses?.find(row => String(row.binanceChainId) === "56")?.address?.toLowerCase();
                if (!validAddress(from)) throw Error("The signed-in Binance wallet has no BNB Smart Chain address.");
                if (draft.from && draft.from !== from) throw Error("The signed-in wallet differs from the wallet selected in REEP.");
                if (from === draft.recipient) throw Error("Choose a recipient different from your sending wallet.");
                const settings = await run(["wallet","settings"]);
                const mode = settings.devMode;
                if (mode?.enabled === false || (mode?.expiresAt && Date.parse(mode.expiresAt) <= Date.now())) {
                    throw Error("Developer Mode is off or expired. In the Binance app, open Agentic Wallet → Settings → Developer Mode, then reopen this draft.");
                }
                if (mode?.balanceExceeded === true) throw Error("This wallet exceeds Binance’s Developer Mode balance cap.");
                const tx = {from,to:draft.recipient,value:asHex(BigInt(draft.value)),data:"0x"};
                const [preview, gas, gasPrice] = await Promise.all([
                    run(["contract-call","preview","--binanceChainId","56","--from",from,"--to",draft.recipient,
                        "--value",draft.value,"--inputData","0x"]),
                    read("eth_estimateGas",[tx]), read("eth_gasPrice",[])
                ]);
                const parsed = preview.parsedTx;
                const amount = parsed?.amount;
                const exact = typeof amount === "string" ? /^\d+$/.test(amount) : Number.isSafeInteger(amount);
                if (parsed?.transactionType !== "Send" || parsed.recipient?.toLowerCase() !== draft.recipient ||
                    !exact || BigInt(amount) !== BigInt(draft.value) ||
                    preview.simulationResult?.simulationCode !== "000000000" || preview.simulationResult.simulationErrorDetail ||
                    preview.simulationResult.authorityChanges?.length || preview.simulationResult.allowanceChanges?.length ||
                    preview.risks?.riskDetails?.length || preview.risks?.riskBehaviors?.length ||
                    Object.keys(preview.risks?.addresses ?? {}).length ||
                    !/^[a-z0-9-]{10,80}$/i.test(preview.requestId ?? "") ||
                    typeof preview.requireConfirmation !== "boolean" ||
                    !Number.isSafeInteger(Number(preview.expiresAt)) || Number(preview.expiresAt) <= Date.now()) {
                    throw Error("Binance’s preview did not match the reviewed BNB transfer or returned a risk. Nothing was submitted.");
                }
                if (!quantity.test(gas ?? "") || !quantity.test(gasPrice ?? "")) throw Error("A network fee estimate is unavailable.");
                const approval = randomBytes(24).toString("base64url");
                if (!drafts.has(id) && drafts.size >= 64) drafts.delete(drafts.keys().next().value);
                drafts.set(id,{approval,session:request.headers["x-reep-local"],tx,requestId:preview.requestId,
                    expires:Math.min(draft.expires,Number(preview.expiresAt))});
                return reply(200,{approval,from,recipient:draft.recipient,amount:draft.amount,
                    fee:format(BigInt(gas)*BigInt(gasPrice)),requiresApproval:preview.requireConfirmation});
            }
            if (request.url === "/send") {
                if (record) return reply(200,record);
                const draft = drafts.get(id);
                if (!draft || draft.approval !== input.approval || draft.session !== request.headers["x-reep-local"] ||
                    draft.expires <= Date.now()) throw Error("This preview expired or changed. Reopen the payment draft in REEP.");
                drafts.delete(id);
                await mkdir(ledger,{recursive:true,mode:0o700});
                let reservation;
                try { reservation = await open(file,"wx",0o600); }
                catch(error) { if (error.code === "EEXIST") return reply(200,{state:"unknown"}); throw error; }
                let outcome = {state:"unknown",tx:draft.tx,startedAt:Date.now()};
                try { await reservation.writeFile(JSON.stringify(outcome)); }
                finally { await reservation.close(); }
                try {
                    const result = await run(["contract-call","execute","--requestId",draft.requestId]);
                    if (hashPattern.test(result.txHash ?? "") && result.status === "BROADCASTED") {
                        outcome = {...outcome,state:"submitted",txHash:result.txHash};
                    } else if (result.status === "PENDING_CONFIRMATION") outcome = {...outcome,state:"approval"};
                    await writeFile(file+".new",JSON.stringify(outcome),{mode:0o600});
                    await rename(file+".new",file);
                } catch {
                    // Keep the reservation after any ambiguous execution result.
                }
                return reply(200,outcome);
            }
            const hash = record?.txHash ?? input.hash;
            const recovering = !record?.txHash;
            if (!record?.tx || !hashPattern.test(hash ?? "") ||
                (input.hash !== undefined && input.hash !== hash) ||
                (recovering && !Number.isSafeInteger(record.startedAt))) {
                throw Error("Enter a transaction hash from this payment’s wallet activity.");
            }
            const [receipt, tx] = await Promise.all([
                read("eth_getTransactionReceipt",[hash]), read("eth_getTransactionByHash",[hash])
            ]);
            if (!receipt?.blockNumber || !tx) return reply(200,{state:"pending"});
            let matches = tx.hash?.toLowerCase() === hash.toLowerCase() &&
                receipt.transactionHash?.toLowerCase() === hash.toLowerCase() &&
                tx.from?.toLowerCase() === record.tx.from && tx.to?.toLowerCase() === record.tx.to &&
                tx.input === "0x" && quantity.test(tx.value ?? "") && BigInt(tx.value) === BigInt(record.tx.value);
            if (matches && recovering) {
                const block = await read("eth_getBlockByNumber",[receipt.blockNumber,false]);
                if (!quantity.test(block?.timestamp ?? "")) return reply(200,{state:"pending"});
                matches = BigInt(block.timestamp) >= BigInt(Math.floor(record.startedAt/1000));
            }
            return reply(200,{state:!matches ? "mismatch" : receipt.status === "0x1" ? "confirmed" :
                receipt.status === "0x0" ? "reverted" : "pending"});
        } catch (error) {
            return reply(400,{error:error instanceof SyntaxError ? "Invalid local payment request." : error.message});
        }
    });
    return server;
}

const invokedFromFile = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedFromFile || (process.platform === "win32" && process.argv[1] === "-")) {
    if (Number(process.versions.node.split(".")[0]) < 22) {
        console.error("REEP Wallet Helper requires Node.js 22 or later.");
        process.exit(1);
    }
    const address = "http://"+host+":"+port+"/";
    const show = () => {
        if (!process.argv.includes("--open")) return;
        if (process.platform === "darwin") execFile("/usr/bin/open",[address],()=>{});
        if (process.platform === "win32") {
            execFile("rundll32.exe",["url.dll,FileProtocolHandler",address],{windowsHide:true},()=>{});
        }
    };
    const server = createHelper();
    server.on("error", error => {
        if (error.code === "EADDRINUSE") {
            console.error("REEP Wallet Helper is already running or its port is in use.");
            show();
        } else console.error("The REEP Wallet Helper could not start.");
        process.exitCode = 1;
    });
    server.listen(port,host,() => {
        console.log("REEP Wallet Helper is running at "+address);
        show();
    });
}
