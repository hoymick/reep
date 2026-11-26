import assert from "node:assert/strict";
import test from "node:test";
import { loadMarketFallback, loadMemeFeed } from "../dist/meme-feed.mjs";

const address = "0x" + "a".repeat(40);
const tokenId = "bsc_" + address;
const pool = {
    id:"bsc_pool",
    relationships:{base_token:{data:{id:tokenId}}},
    attributes:{name:"Example / WBNB",base_token_price_usd:"0.012",price_change_percentage:{h24:"12.5"},
        volume_usd:{h24:"144.52"},pool_created_at:"2026-11-25T13:21:00Z"}
};

test("Four.meme outages show real BNB pool data without inferring a bonding stage", async () => {
    const requests = [];
    const fallback = await loadMemeFeed({feed:"progress"}, async (url,options) => {
        requests.push(new URL(url));
        if (requests.length === 1) {
            assert.equal(options.method,"POST");
            return Response.json(null,{status:503});
        }
        return Response.json({data:[pool,pool,{...pool,id:"eth_pool"}],
            included:[{id:tokenId,type:"token",attributes:{name:"Example",symbol:"EX"}}]});
    });
    assert.equal(requests[1].pathname,"/api/v2/networks/bsc/trending_pools");
    assert.equal(fallback.source,"geckoterminal");
    assert.equal(fallback.tokens.length,1);
    assert.deepEqual(fallback.tokens[0],{address,name:"Example",symbol:"EX",quote:"USD",price:.012,
        change24h:.125,volume24h:144.52,created:Date.parse("2026-11-25T13:21:00Z")});
});

test("healthy Four.meme feeds keep their native data and search fallback stays on BNB Chain", async () => {
    const primary = await loadMemeFeed({feed:"hot"}, async url => {
        assert.equal(new URL(url).hostname,"four.meme");
        return Response.json({code:0,data:[{tokenAddress:address,networkCode:0,status:"PUBLISH",tag:"Meme",name:"Example"}]});
    });
    assert.equal(primary.source,"four-meme");
    assert.equal(primary.tokens[0].stage,"curve");
    const fallback = await loadMarketFallback({keyword:"Example BNB"},async url=>{
        const endpoint = new URL(url);
        assert.equal(endpoint.pathname,"/api/v2/search/pools");
        assert.equal(endpoint.searchParams.get("query"),"Example BNB");
        assert.equal(endpoint.searchParams.get("network"),"bsc");
        return Response.json({data:[pool]});
    });
    assert.equal(fallback.tokens[0].name,"Example");
    await assert.rejects(loadMemeFeed({feed:"unknown"}),/valid memecoin feed/);
});
