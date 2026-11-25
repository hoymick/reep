import { lookupMarket, lookupSecurity } from "../../dist/research-providers.mjs";

const addressPattern = /^0x[0-9a-f]{40}$/;
export async function onRequestGet({ request, env }) {
    const address = new URL(request.url).searchParams.get("address")?.toLowerCase();
    if (!addressPattern.test(address ?? "") || /^0x0+$/.test(address)) {
        return Response.json({ error: "Enter a valid BNB Smart Chain contract address." }, { status: 400 });
    }
    const [market, security] = await Promise.allSettled([lookupMarket(address), lookupSecurity(address, env.GOPLUS_ACCESS_TOKEN)]);
    for (const [name, result] of [["GeckoTerminal", market], ["GoPlus", security]]) {
        if (result.status === "rejected") console.warn(name, result.reason?.message);
    }
    const provider = result => ({
        status: result.status === "rejected" ? "unavailable" : result.value ? "available" : "unindexed",
        data: result.status === "fulfilled" ? result.value : null
    });
    return Response.json({ address, checkedAt: new Date().toISOString(), market: provider(market), security: provider(security) },
        { headers: { "Cache-Control": "public, max-age=30" } });
}
