// Fixed-window counters stored in D1. Buckets never hold raw IP addresses.
export const rateLimitSchema = `CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT NOT NULL, window INTEGER NOT NULL, hits INTEGER NOT NULL, expires INTEGER NOT NULL,
    PRIMARY KEY (bucket, window)
)`;

const encoder = new TextEncoder();
let cleanedAt = 0;

export async function hashed(value) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
    return Array.from(bytes.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function clientKey(request) {
    const address = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() || "unknown";
    return hashed("reep-client:" + address);
}

/** Counts one hit and returns false once `max` hits were already counted in this window. */
export async function allow(db, bucket, max, windowSeconds, now = Math.floor(Date.now() / 1000)) {
    const window = Math.floor(now / windowSeconds);
    if (now - cleanedAt > 600) {
        cleanedAt = now;
        await db.prepare("DELETE FROM rate_limits WHERE expires <= ?").bind(now).run();
    }
    const row = await db.prepare(`INSERT INTO rate_limits (bucket, window, hits, expires) VALUES (?, ?, 1, ?)
        ON CONFLICT(bucket, window) DO UPDATE SET hits = hits + 1 WHERE hits < ? RETURNING hits`)
        .bind(bucket, window, (window + 1) * windowSeconds, max).first();
    return Boolean(row);
}
