import { agentIdActionHelp, isAgentNameLookup, parseAction } from "../../dist/flow.mjs";
import { allow, clientKey, rateLimitSchema } from "./rate-limit.mjs";

const model = "@cf/ibm-granite/granite-4.0-h-micro";
const system = [
    "You are REEP, a friendly assistant for BNB Smart Chain. Give concise explanations and ask a useful follow-up if needed.",
    "Explain REEP features or general blockchain concepts. You have no live prices, balances or external tools.",
    "On BNB Smart Chain, validators process transactions and gas is paid in BNB. Distinguish a transaction draft, a submitted transaction, and a confirmed receipt.",
    "You cannot prepare, sign, authorize, send, or confirm a transaction. Direct action requests to REEP's interactive action buttons.",
    "Never solicit credentials, pairing codes, seed phrases or private keys. Do not recommend trades or invent addresses or transaction results. Direct Agent ID name queries to payments and opt-in messaging."
].join(" ");

// Each visitor gets a share of the daily allocation, so one person can't use it all.
const perVisitorDaily = 10;
let schemaReady;

function reply(status, body) {
    return Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
}

export async function onRequestPost({request, env}) {
    if (request.headers.get("Origin") !== new URL(request.url).origin) return reply(403,{error:"Open Ask REEP to use the assistant."});
    if (!env.AI || !env.REEP_DB) return reply(503,{error:"Model answers are not configured on this deployment."});
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return reply(415,{error:"Expected JSON."});
    if (!request.body) return reply(400,{error:"Write a question first."});
    let payload;
    try {
        const reader = request.body.getReader();
        const decoder = new TextDecoder();
        let bytes = 0;
        let text = "";
        for (;;) {
            const {done,value} = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 10000) {
                await reader.cancel();
                return reply(413,{error:"This question is too long."});
            }
            text += decoder.decode(value,{stream:true});
        }
        payload = JSON.parse(text + decoder.decode());
    } catch {
        return reply(400,{error:"The assistant could not read the question."});
    }
    const prompt = typeof payload?.prompt === "string" ? payload.prompt.trim() : "";
    if (!prompt || prompt.length > 250) return reply(400,{error:"Enter a question shorter than 251 characters."});
    const action = parseAction(prompt);
    if (["native","named-send"].includes(action?.kind)) {
        return reply(200,{answer:"This is a payment draft. Reload REEP and enter the command again to see the payment review and Wallet Helper button."});
    }
    if (isAgentNameLookup(prompt)) return reply(200,{answer:agentIdActionHelp});
    const prior = Array.isArray(payload.history) ? payload.history.slice(-6).filter(row =>
        (row?.role === "user" || row?.role === "assistant") && typeof row.content === "string" && row.content.length <= 850) : [];
    try {
        schemaReady ??= env.REEP_DB.prepare(rateLimitSchema).run().catch(error => {
            schemaReady = undefined;
            throw error;
        });
        await schemaReady;
        if (!await allow(env.REEP_DB, "ai:" + await clientKey(request), perVisitorDaily, 86400)) {
            return reply(429,{error:"You’ve used today’s AI answers on this connection. The interactive action buttons are still available."});
        }
        const day = new Date().toISOString().slice(0,10);
        const quota = await env.REEP_DB.prepare(
            "INSERT INTO ai_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1 WHERE calls < 100 RETURNING calls"
        ).bind(day).first();
        if (!quota) return reply(429,{error:"REEP’s daily AI allocation is used up. The interactive action buttons are still available."});
        const result = await env.AI.run(model, {messages:[{role:"system",content:system},...prior,{role:"user",content:prompt}],
            max_tokens:230, temperature:0.4, stream:false});
        const answer = result?.response ?? result?.choices?.[0]?.message?.content;
        if (typeof answer !== "string" || !answer.trim()) return reply(502,{error:"The model did not return an answer."});
        return reply(200,{answer:answer.trim().slice(0,1500)});
    } catch {
        return reply(503,{error:"Model answers are temporarily unavailable. The interactive action buttons still work."});
    }
}
