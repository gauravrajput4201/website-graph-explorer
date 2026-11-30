import { createHash } from "node:crypto";
import { getRedis, isRedisReady } from "./redis";
import type { GraphData } from "@/types";

const CACHE_TTL_S = 3_600; // 1 hour

/**
 * Returns a collision-resistant Redis key for the given crawl parameters.
 * SHA-256 of the params prevents cache key injection via crafted URLs.
 */
export function crawlCacheKey(
  url: string,
  depth: number,
  maxPages: number,
  respectRobots: boolean,
): string {
  const digest = createHash("sha256")
    // v2: results include files / external / email / phone links
    .update(JSON.stringify({ v: 2, url, depth, maxPages, respectRobots }))
    .digest("hex");
  return `crawl:cache:${digest}`;
}

/** Returns cached GraphData, or null on miss / corrupt entry. */
export async function getCrawlCache(key: string): Promise<GraphData | null> {
  if (!isRedisReady()) return null; // Redis down — already logged once in redis.ts
  try {
    const raw = await getRedis()!.get(key);
    return raw ? (JSON.parse(raw) as GraphData) : null;
  } catch {
    return null;
  }
}

/** Persists GraphData. Fire-and-forget — a write failure must never affect the response. */
export function setCrawlCache(key: string, data: GraphData): void {
  if (!isRedisReady()) return; // Redis down — skip silently
  getRedis()!
    .setex(key, CACHE_TTL_S, JSON.stringify(data))
    .catch((err) =>
      console.error("[CrawlCache] Write failed:", err instanceof Error ? err.message : err),
    );
}
