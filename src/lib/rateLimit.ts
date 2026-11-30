import { getRedis, isRedisReady } from "./redis";

/** Matches IPv4, IPv6, and IPv4-mapped IPv6 (::ffff:x.x.x.x). */
const IP_RE = /^(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]{2,39}(?:%[^\s]*)?)$/;

export interface RateLimitOptions {
  /** Max requests allowed per window. Default: 10 */
  limit?: number;
  /** Window size in milliseconds. Default: 60_000 (1 minute) */
  windowMs?: number;
  /** Key prefix to namespace limiters. Default: "rl" */
  prefix?: string;
}

export interface RateLimitResult {
  /** Whether the request is allowed */
  allowed: boolean;
  /** The configured max requests per window */
  limit: number;
  /** Number of requests remaining in this window */
  remaining: number;
  /** Seconds to wait before retrying (0 when allowed) */
  retryAfter: number;
  /** Unix timestamp (seconds) when the oldest slot in the window expires */
  reset: number;
}

/**
 * Sliding window log rate limiter backed by a Redis sorted set.
 *
 * Each request is stored as a member scored by its Unix-ms timestamp.
 * On every call the Lua script:
 *  1. Prunes members older than `nowMs - windowMs` (ZREMRANGEBYSCORE)
 *  2. Counts surviving members (ZCARD) → requests already in the window
 *  3. Adds the current request (ZADD)
 *  4. Refreshes the key TTL
 *  5. If over-limit, reads the oldest surviving member to compute the
 *     exact milliseconds until a slot opens (precise `retryAfter`)
 *
 * This eliminates the fixed-window boundary burst: there is no hard
 * clock boundary a client can straddle to double their effective rate.
 * The window always looks back exactly `windowMs` from the current instant.
 *
 * Trade-off: O(limit) memory per key instead of O(1).
 * At the limits used here (≤100 req/min) this is negligible.
 */
const RATE_LIMIT_SCRIPT = `
local key      = KEYS[1]
local nowMs    = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit    = tonumber(ARGV[3])
local cutoff   = nowMs - windowMs

-- Evict entries that have slid out of the window
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)

-- Count entries still in the window before recording this request
local count = tonumber(redis.call('ZCARD', key))

-- Add this request; member = "<nowMs>:<count>" is unique within this script
-- because Lua scripts are atomic — no two can read the same count value
redis.call('ZADD', key, nowMs, nowMs .. ':' .. count)

-- Keep the key alive until the last entry can expire naturally
redis.call('PEXPIRE', key, windowMs)

local newCount = count + 1

-- Always compute when the oldest in-window entry will leave the window.
-- This drives both Retry-After (when blocked) and X-RateLimit-Reset (always).
local resetMs = nowMs + windowMs  -- safe fallback: full window from now
local oldest  = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
if oldest and #oldest >= 2 then
  resetMs = tonumber(oldest[2]) + windowMs
end

local retryAfterMs = 0
if newCount > limit then
  retryAfterMs = math.max(0, resetMs - nowMs)
end

return { newCount, retryAfterMs, resetMs }
`;

// ─── in-memory fallback ───────────────────────────────────────────────────────

/**
 * Same sliding-window-log algorithm as the Lua script, held in process memory.
 * Used when Redis is not configured or unreachable. Correct for a single
 * instance; with several instances each one enforces the limit separately.
 */
const memoryWindows = new Map<string, number[]>();
const MEMORY_MAX_KEYS = 10_000;

function memoryCheck(key: string, nowMs: number, limit: number, windowMs: number): RateLimitResult {
  const cutoff = nowMs - windowMs;
  const hits = (memoryWindows.get(key) ?? []).filter((t) => t > cutoff);
  hits.push(nowMs);
  memoryWindows.set(key, hits);

  // Bound memory: drop the oldest keys if a flood of distinct IPs arrives
  if (memoryWindows.size > MEMORY_MAX_KEYS) {
    for (const k of memoryWindows.keys()) {
      memoryWindows.delete(k);
      if (memoryWindows.size <= MEMORY_MAX_KEYS * 0.9) break;
    }
  }

  const count   = hits.length;
  const resetMs = hits[0] + windowMs;
  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    retryAfter: count > limit ? Math.ceil(Math.max(0, resetMs - nowMs) / 1000) : 0,
    reset: Math.floor(resetMs / 1000),
  };
}

// Periodically forget idle keys so memory doesn't grow with unique visitors
setInterval(() => {
  const now = Date.now();
  for (const [k, hits] of memoryWindows) {
    if (!hits.length || hits[hits.length - 1] < now - 10 * 60_000) memoryWindows.delete(k);
  }
}, 60_000).unref();

/**
 * Returns a rate-limit check function bound to the given options.
 *
 * @example
 * const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });
 * const result  = await limiter(req);
 * if (!result.allowed) return new Response("Too Many Requests", { status: 429 });
 */
export function createRateLimiter(options: RateLimitOptions = {}) {
  const limit = options.limit ?? 10;
  const windowMs = options.windowMs ?? 60_000;
  const prefix = options.prefix ?? "rl";

  return async function check(identifier: string): Promise<RateLimitResult> {
    // Sanitize: strip characters that could mutate the Redis key structure
    const safeId = identifier.replace(/[^a-zA-Z0-9._\-:]/g, "_");
    // No time-slot suffix — the sorted set manages its own window
    const key = `${prefix}:${safeId}`;
    const nowMs = Date.now();

    // Redis not configured / down — same sliding window, kept in this process's memory
    if (!isRedisReady()) return memoryCheck(key, nowMs, limit, windowMs);

    try {
      const raw = await getRedis()!.eval(
        RATE_LIMIT_SCRIPT,
        1,
        key,
        String(nowMs),
        String(windowMs),
        String(limit),
      );

      // Validate shape before use — guards against unexpected Redis responses
      if (!Array.isArray(raw) || raw.length < 2) {
        console.error("[RateLimit] Unexpected Lua result:", raw);
        return memoryCheck(key, nowMs, limit, windowMs);
      }

      const count        = Number(raw[0]);
      const retryAfterMs = Number(raw[1]);
      const resetMs      = Number(raw[2]);

      if (!Number.isFinite(count) || !Number.isFinite(retryAfterMs) || !Number.isFinite(resetMs)) {
        console.error("[RateLimit] Non-numeric result:", raw);
        return memoryCheck(key, nowMs, limit, windowMs);
      }

      const remaining  = Math.max(0, limit - count);
      const retryAfter = Math.ceil(retryAfterMs / 1000);
      const reset      = Math.floor(resetMs / 1000);

      return { allowed: count <= limit, limit, remaining, retryAfter, reset };
    } catch (err) {
      // Redis error mid-request — fall back to the in-memory window
      console.error("[RateLimit] Redis error, using in-memory limiter:", err instanceof Error ? err.message : err);
      return memoryCheck(key, nowMs, limit, windowMs);
    }
  };
}

/**
 * Extracts the real client IP from proxy headers with validation.
 *
 * Priority order:
 *  1. `x-real-ip`  — set directly by the outermost trusted reverse proxy
 *                    (nginx/Caddy/ALB); not a list, hardest to spoof.
 *  2. `x-forwarded-for` (first entry) — standard, but only trusted when
 *                    a reverse proxy strips or overwrites client-supplied values.
 *  3. Fallback `"127.0.0.1"`
 *
 * Both values are validated against a strict IP regex so a crafted header
 * like `x-real-ip: ../key:0` cannot inject unexpected characters into the
 * Redis key used for rate limiting.
 */
/**
 * Strips the `::ffff:` prefix from IPv4-mapped IPv6 addresses so that
 * `::ffff:1.2.3.4` and `1.2.3.4` resolve to the same rate-limit key.
 * Without this a client can connect over IPv6 to bypass the per-IP limit.
 */
function normalizeIp(ip: string): string {
  const mapped = ip.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  return mapped ? mapped[1] : ip;
}

export function getClientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp && IP_RE.test(realIp)) return normalizeIp(realIp);

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const ip = xff.split(",")[0].trim();
    if (ip && IP_RE.test(ip)) return normalizeIp(ip);
  }

  return "127.0.0.1";
}
