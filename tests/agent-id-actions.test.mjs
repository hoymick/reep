import assert from "node:assert/strict";
import test from "node:test";
import { agentIdActionHelp, isAgentNameLookup, parseAction } from "../dist/flow.mjs";
import { onRequestPost } from "../functions/api/ask.js";

test("Agent ID stays available in payment drafts without enabling name-based balance queries", () => {
    const address = "0x" + "a".repeat(40);
    assert.deepEqual(parseAction("balance of " + address), {kind:"balance",args:[address]});
    assert.deepEqual(parseAction("check my balance"), {kind:"balance",args:[]});
    assert.deepEqual(parseAction("send 0.001 BNB to example.ai"), {kind:"native",args:["0.001","example.ai"]});
    assert.deepEqual(parseAction("send 10 USD of BNB to example.ai"), {kind:"named-send",args:["10","example.ai"]});
    for (const prompt of ["balance of example.ai", "Check EXAMPLE.ai balance", "Find the wallet address for example.ai", "example.ai"]) {
        assert.equal(parseAction(prompt), null);
        assert.equal(isAgentNameLookup(prompt), true);
    }
    assert.equal(isAgentNameLookup("How do I send BNB to example.ai?"),false);
});

test("the hosted assistant redirects name lookup without calling the model or consuming quota", async () => {
    const url = "https://reep-axm.pages.dev/api/ask";
    const request = new Request(url,{method:"POST",headers:{Origin:new URL(url).origin,"Content-Type":"application/json"},
        body:JSON.stringify({prompt:"what wallet address belongs to example.ai?"})});
    const response = await onRequestPost({request,env:{
        AI:{run(){throw Error("Unexpected model call");}},
        REEP_DB:{prepare(){throw Error("Unexpected quota access");}}
    }});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{answer:agentIdActionHelp});
});
