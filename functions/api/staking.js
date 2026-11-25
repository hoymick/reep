import { AGENT_ID, BNB_RPC } from "../../dist/flow.mjs";
import { ADDRESS, STAKE_HUB } from "../../dist/chain.mjs";

const providers = [BNB_RPC, "https://bsc-rpc.publicnode.com"];
const quantity = /^0x(?:0|[1-9a-f][a-f0-9]{0,63})$/i;
const validatorData = /^0xcbb04d9d0{24}[a-f0-9]{40}$/i;
const delegationData = new RegExp("^0x982ef0a70{24}[a-f0-9]{40}0{64}$", "i");
const agentBalanceData = /^0x70a082310{24}[a-f0-9]{40}$/i;

function resultShape(method, params) {
    if (!Array.isArray(params)) return null;
    if (method === "eth_getBalance" && params.length === 2 && ADDRESS.test(params[0]) && params[1] === "latest") {
        return quantity;
    }
    const [tx, block] = params;
    if (!tx || typeof tx !== "object" || Array.isArray(tx)) return null;
    const target = typeof tx.to === "string" ? tx.to.toLowerCase() : "";
    if (method === "eth_call" && params.length === 2 && block === "latest" && Object.keys(tx).length === 2) {
        if (target === STAKE_HUB && validatorData.test(tx.data)) return /^0x[a-f0-9]{192}$/i;
        if ((target === STAKE_HUB && tx.data === "0x38409988") ||
            (target === AGENT_ID && agentBalanceData.test(tx.data))) return /^0x[a-f0-9]{64}$/i;
    }
    if (method === "eth_estimateGas" && params.length === 1 && Object.keys(tx).length === 4 &&
        target === STAKE_HUB && ADDRESS.test(tx.from) && quantity.test(tx.value) && delegationData.test(tx.data)) {
        return quantity;
    }
    return null;
}

export async function onRequestPost({request}) {
    const body = await request.text();
    if (body.length > 1200) return Response.json({error:"Invalid staking check."}, {status:400});
    let payload;
    try { payload = JSON.parse(body); } catch {}
    const {method, params} = payload ?? {};
    const shape = resultShape(method, params);
    if (!shape) return Response.json({error:"Invalid staking check."}, {status:400});

    for (const provider of providers) {
        try {
            const response = await fetch(provider, {
                method:"POST",
                headers:{"Content-Type":"application/json"},
                body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),
                signal:AbortSignal.timeout(4500)
            });
            if (!response.ok) continue;
            const data = await response.json();
            if (typeof data.result === "string" && shape.test(data.result)) return Response.json({result:data.result});
            if (method === "eth_estimateGas" && /insufficient funds/i.test(data.error?.message ?? "")) {
                return Response.json({error:"The wallet does not have enough BNB for the delegation and network fee."}, {status:422});
            }
            if (method === "eth_estimateGas" && (data.error?.code === 3 || /execution reverted/i.test(data.error?.message ?? ""))) {
                return Response.json({error:"StakeHub rejected the delegation simulation. Check the validator and amount."}, {status:422});
            }
        } catch {
            // Try the backup provider.
        }
    }
    return Response.json({error:"BNB Smart Chain providers did not return a valid response. Try reviewing again."}, {status:503});
}
