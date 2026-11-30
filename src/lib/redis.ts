import Redis from "ioredis";

/**
 * Redis is OPTIONAL. It powers the crawl cache and a rate limiter shared
 * across instances. Without it the app still works: no cache, and rate
 * limiting falls back to in-memory (fine for a single instance).
 *
 *  - REDIS_URL set           → use it
 *  - not set, development    → try redis://localhost:6379
 *  - not set, production     → Redis disabled
 *
 * The client is created lazily on first use, so `next build` never tries to
 * connect.
 */
const REDIS_URL =
  process.env.REDIS_URL ||
  (process.env.NODE_ENV === "production" ? "" : "redis://localhost:6379");

let client: Redis | null = null;
let down = false;

/**
 * A refused connection arrives as an AggregateError (IPv4 + IPv6 both refused)
 * whose `.message` is empty — read the code from the inner errors instead.
 */
function describeError(err: unknown): string {
  const e = err as { code?: string; message?: string; errors?: { code?: string; message?: string }[] };
  const inner = e.errors?.[0];
  return e.code ?? inner?.code ?? (e.message || inner?.message || "unknown error");
}

function safeHost(url: string): string {
  try { return new URL(url).host; } catch { return "configured host"; }
}

/** Returns the shared client, creating it on first call. Null when Redis is disabled. */
export function getRedis(): Redis | null {
  if (!REDIS_URL) return null;
  if (client) return client;

  client = new Redis(REDIS_URL, {
    // Fail fast when Redis is down: callers (rate limiter, crawl cache) fall
    // back, so a queued/retried command would only delay every crawl.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    // Keep reconnecting in the background, backing off up to 30 s.
    retryStrategy: (times) => Math.min(times * 1_000, 30_000),
  });

  // Log state *changes* only — one line when Redis goes down, one when it's back.
  client.on("ready", () => {
    console.log(down ? "[Redis] reconnected — caching and shared rate limiting re-enabled" : "[Redis] connected");
    down = false;
  });
  client.on("error", (err) => {
    if (down) return;
    down = true;
    console.warn(
      `[Redis] unavailable at ${safeHost(REDIS_URL)} (${describeError(err)}) — ` +
        "continuing without crawl cache (rate limiting falls back to in-memory); retrying quietly.",
    );
  });

  return client;
}

/** True only while Redis is connected and accepting commands. */
export function isRedisReady(): boolean {
  return getRedis()?.status === "ready";
}

if (!REDIS_URL) {
  console.log("[Redis] REDIS_URL not set — crawl cache disabled, using in-memory rate limiting.");
}
