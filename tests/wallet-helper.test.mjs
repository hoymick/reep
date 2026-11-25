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
            return {requestId, requireConfirmation:false, expiresAt:Date.now()+60000,
                parsedTx:{transactionType:"Send", amount, recipient},
                simulationResult:{simulationCode:"000000000",simulationErrorDetail:null},risks:{}};
        }
        assert.deepEqual(args,["contract-call","execute","--requestId",requestId]);
        executions++;
        return {status:"BROADCASTED",txHash:hash};
    }, read: async (method, params) => {
        if (method === "eth_estimateGas") {
            assert.equal(params[0].value,"0x5af3107a4000");
            return "0x5208";
        }
        if (method === "eth_gasPrice") return "0x3b9aca00";
        assert.deepEqual(params,[hash]);
        if (method === "eth_getTransactionReceipt") return {blockNumber:"0x1",status:"0x1",transactionHash:hash};
        return {hash, from, to:recipient, input:"0x", value:"0x5af3107a4000"};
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
    } finally {
        await new Promise(resolve => server.close(resolve));
        await rm(ledger,{recursive:true,force:true});
    }
});
