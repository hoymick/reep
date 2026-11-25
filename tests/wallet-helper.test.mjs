import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createHelper } from "../dist/reep-wallet-helper.mjs";

const from = "0x" + "1".repeat(40);
const recipient = "0x" + "2".repeat(40);
const hash = "0x" + "a".repeat(64);
const requestId = "e615654ad5754bcc9dc8779e65659557";

test("local confirmation binds the exact BNB transfer and rejects duplicate execution", async () => {
    const ledger = await mkdtemp(join(tmpdir(),"reep-wallet-"));
    let executions = 0;
    let developerMode = true;
    let balanceReads = 0;
    let amount = "100000000000000";
    let requiresApproval = false;
    let minedAt = 0;
    let mismatchedRecipient = false;
    let receiptAvailable = true;
    const server = createHelper({ledger, run: async args => {
        if (args[1] === "settings") return {devMode:{enabled:developerMode}};
        if (args[1] === "address") return {addresses:[{binanceChainId:"56",chainName:"BSC",address:from}]};
        if (args[1] === "balance") {
            assert.deepEqual(args,["wallet","balance","--hideLowValue","false"]);
            balanceReads++;
            return [{symbol:"BNB",binanceChainId:"56",address:"",balance:"0.000000000000000001"}];
        }
        if (args[1] === "preview") {
            assert.deepEqual(args,["contract-call","preview","--binanceChainId","56","--from",from,
                "--to",recipient,"--value","100000000000000","--inputData","0x"]);
            return {requestId, requireConfirmation:requiresApproval, expiresAt:Date.now()+60000,
                parsedTx:{transactionType:"Send", amount, recipient},
                simulationResult:{simulationCode:"000000000",simulationErrorDetail:null},risks:{}};
        }
        assert.deepEqual(args,["contract-call","execute","--requestId",requestId]);
        executions++;
        return requiresApproval ? {status:"PENDING_CONFIRMATION"} : {status:"BROADCASTED",txHash:hash};
    }, read: async (method, params) => {
        if (method === "eth_estimateGas") {
            assert.equal(params[0].value,"0x5af3107a4000");
            return "0x5208";
        }
        if (method === "eth_gasPrice") return "0x3b9aca00";
        if (method === "eth_getBlockByNumber") {
            assert.deepEqual(params,["0x1",false]);
            return {timestamp:"0x"+minedAt.toString(16)};
        }
        assert.deepEqual(params,[hash]);
        if (method === "eth_getTransactionReceipt") {
            return receiptAvailable ? {blockNumber:"0x1",status:"0x1",transactionHash:hash} : null;
        }
        return {hash, from, to:mismatchedRecipient ? from : recipient, input:"0x", value:"0x5af3107a4000"};
    }});
    try {
        server.listen(0,"127.0.0.1");
        await once(server,"listening");
        const origin = "http://127.0.0.1:"+server.address().port;
        const page = await fetch(origin);
        assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
        const nonce = (await page.text()).match(/<script nonce="([^"]+)/)[1];
        const post = (path, data, source = origin) => fetch(origin+path,{
            method:"POST", headers:{"Content-Type":"application/json", "X-REEP-Local":nonce, "Origin":source},
            body:JSON.stringify(data)
        });
        const draft = {id:"11111111-1111-4111-8111-111111111111",amount:"0.0001",recipient,from,expires:Date.now()+60000};
        assert.equal((await post("/preview",draft,"https://reep-axm.pages.dev")).status,403);
        assert.equal((await post("/portfolio",{from},"https://reep-axm.pages.dev")).status,403);
        assert.equal((await post("/portfolio",{from:recipient})).status,400);
        assert.equal(balanceReads,0);
        assert.deepEqual(await (await post("/portfolio",{from})).json(),
            {holdings:[{symbol:"BNB",network:"BSC",address:"",balance:"0.000000000000000001"}]});
        assert.equal(executions,0);
        assert.equal((await post("/send",{id:draft.id})).status,400);
        developerMode = false;
        const blocked = await post("/preview",draft);
        assert.equal(blocked.status,400);
        assert.match((await blocked.json()).error,/Developer Mode is off or expired/);
        developerMode = true;
        amount = "100000000000001";
        assert.equal((await post("/preview",draft)).status,400);
        assert.equal(executions,0);
        amount = "100000000000000";
        const preview = await (await post("/preview",draft)).json();
        assert.equal(preview.amount,"0.0001");
        assert.equal(preview.fee,"0.000021");
        assert.equal((await post("/send",{id:draft.id,approval:"wrong"})).status,400);
        const result = await (await post("/send",{id:draft.id,approval:preview.approval})).json();
        assert.equal(result.txHash,hash);
        assert.equal((await (await post("/send",{id:draft.id,approval:preview.approval})).json()).txHash,hash);
        assert.equal(executions,1);
        assert.deepEqual(await (await post("/receipt",{id:draft.id})).json(),{state:"confirmed"});
        assert.equal((await post("/receipt",{id:draft.id,hash:"0x"+"b".repeat(64)})).status,400);

        requiresApproval = true;
        const pending = {...draft,id:"22222222-2222-4222-8222-222222222222"};
        const pendingPreview = await (await post("/preview",pending)).json();
        assert.equal(pendingPreview.requiresApproval,true);
        const confirmation = await (await post("/send",{id:pending.id,approval:pendingPreview.approval})).json();
        assert.equal(confirmation.state,"approval");
        assert.equal(confirmation.tx.from,from);
        const expired = {...pending,expires:Date.now()-1};
        assert.equal((await (await post("/preview",expired)).json()).state,"approval");
        assert.equal((await post("/preview",{...expired,recipient:from})).status,400);
        assert.equal((await post("/receipt",{id:pending.id})).status,400);
        assert.equal((await post("/receipt",{id:pending.id,hash},"https://reep-axm.pages.dev")).status,403);
        const checkExisting = async () => (await (await post("/receipt",{id:pending.id,hash})).json()).state;
        receiptAvailable = false;
        assert.equal(await checkExisting(),"pending");
        receiptAvailable = true;
        minedAt = Math.floor(confirmation.startedAt/1000)-1;
        assert.equal(await checkExisting(),"mismatch");
        minedAt += 2;
        mismatchedRecipient = true;
        assert.equal(await checkExisting(),"mismatch");
        mismatchedRecipient = false;
        assert.equal(await checkExisting(),"confirmed");
        assert.equal((await (await post("/send",{id:pending.id,approval:pendingPreview.approval})).json()).state,"approval");
        assert.equal(executions,2);
    } finally {
        await new Promise(resolve => server.close(resolve));
        await rm(ledger,{recursive:true,force:true});
    }
});

test("inbox sign-in uses only the REEP message, binds approval to the local tab, and waits for Binance", async () => {
    const nonceValue = "0x" + "3".repeat(64);
    const proof = "4".repeat(128);
    let executed = 0;
    let checked = 0;
    const server = createHelper({run:async args => {
        const [subject, action] = args;
        if (subject === "wallet" && action === "address") return {addresses:[{binanceChainId:"56",address:from}]};
        if (subject === "wallet" && action === "settings") return {devMode:{enabled:true}};
        assert.equal(subject,"sign-message");
        if (action === "preview") {
            const payload = JSON.parse(args.at(-1));
            assert.equal(payload.method,"eth_signTypedData_v4");
            assert.equal(payload.params[0],from);
            const typed = JSON.parse(payload.params[1]);
            assert.deepEqual(typed.domain,{name:"REEP Messages",version:"1",chainId:56});
            assert.equal(typed.primaryType,"MessagingSignIn");
            assert.equal(typed.message.website,"https://reep-axm.pages.dev");
            assert.equal(typed.message.challenge,nonceValue);
            return {requestId,expiresAt:Date.now()+60000,requireConfirmation:true,
                parsedMessage:{messageType:"SignTypedData",version:"V4",message:JSON.stringify(typed.message)}};
        }
        if (action === "execute") {
            assert.equal(args.at(-1),requestId);
            executed++;
            return {status:"PENDING_CONFIRMATION",orderId:"message-order-1"};
        }
        assert.deepEqual(args,["sign-message","result","--order-id","message-order-1"]);
        return ++checked === 1 ? {status:"PENDING_CONFIRMATION"} :
            {status:"COMPLETED",signature:proof,signatureRecovery:"01"};
    }});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    try {
        const origin = "http://127.0.0.1:"+server.address().port;
        const nonce = async () => (await (await fetch(origin)).text()).match(/<script nonce="([^"]+)/)[1];
        const first = await nonce();
        const second = await nonce();
        const post = (route,body,key=first,source=origin) => fetch(origin+route,{
            method:"POST", headers:{Origin:source,"Content-Type":"application/json","X-REEP-Local":key},
            body:JSON.stringify(body)
        });
        const draft = {wallet:from,challenge:nonceValue,deviceKey:"0x"+"5".repeat(64),listAgentId:true,
            expiresAt:Math.floor(Date.now()/1000)+600};
        assert.equal((await post("/signin-preview",draft,first,"https://reep-axm.pages.dev")).status,403);
        assert.equal((await post("/signin-preview",{...draft,wallet:recipient})).status,400);
        const {approval} = await (await post("/signin-preview",draft)).json();
        assert.ok(approval);
        assert.equal(executed,0);
        assert.equal((await post("/signin-execute",{approval},second)).status,400);
        assert.equal((await post("/signin-result",{approval})).status,400);
        assert.deepEqual(await (await post("/signin-execute",{approval})).json(),{pending:true});
        assert.equal((await post("/signin-execute",{approval})).status,400);
        assert.deepEqual(await (await post("/signin-result",{approval})).json(),{pending:true});
        assert.deepEqual(await (await post("/signin-result",{approval})).json(),{signature:"0x"+proof+"01"});
        assert.equal(executed,1);
    } finally {
        await new Promise(resolve=>server.close(resolve));
    }
});
