import { loadMemeFeed, memeFeeds } from "../../dist/meme-feed.mjs";

export async function onRequestGet({ request }) {
    const query = new URL(request.url).searchParams;
    const feed = query.get("feed") ?? "new";
    const keyword = query.get("keyword") ?? "";
    const page = Number(query.get("page") ?? "1");
    if (!Object.hasOwn(memeFeeds, feed) || keyword.length > 50 || !Number.isInteger(page) || page < 1 || page > 20) {
        return Response.json({ error: "Check the feed or page and try again." }, { status: 400 });
    }
    try {
        return Response.json(await loadMemeFeed({ feed, keyword, page }), { headers: { "Cache-Control": "public, max-age=25" } });
    } catch {
        return Response.json({ error: "BNB market feeds are temporarily unavailable." }, { status: 503 });
    }
}
