import { NextRequest } from "next/server";
import { ApiResponse } from "@/lib/apiResponse";
import { ApiError, handleException } from "@/lib/exceptionHandler";
import { crawlWebsite } from "@/lib/crawler";
import { createRateLimiter, getClientIp } from "@/lib/rateLimit";
import { validateCrawlUrl } from "@/lib/ssrf";
import { crawlCacheKey, getCrawlCache, setCrawlCache } from "@/lib/crawlCache";

// Tell Vercel this is a long-running streaming route (requires Pro plan for > 10 s)
export const maxDuration = 300; // 5 minutes — matches CRAWL_TIMEOUT_MS

const rateLimiter = createRateLimiter({ limit: 10, windowMs: 60_000, prefix: "rl:crawl" });
const CRAWL_TIMEOUT_MS = 5 * 60_000; // 5 minutes

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache",
  Connection: "keep-alive",
} as const;

function sseStream() {
  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const send = (event: object) =>
    writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
  return { readable, writer, send };
}

/**
 * @swagger
 * /api/crawl:
 *   post:
 *     summary: Start a crawl job
 *     description: Crawls a website and streams progress events (SSE). Event types — "log" | "done" | "error".
 *     tags: [Crawl]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CrawlOptions'
 *     responses:
 *       200:
 *         description: SSE stream
 *       400:
 *         description: Invalid input
 *       429:
 *         description: Rate limit exceeded
 *       500:
 *         description: Internal server error
 */
export async function POST(req: NextRequest): Promise<Response> {
  try {
    // ── Rate limiting ──────────────────────────────────────────────────────
    const rl = await rateLimiter(getClientIp(req));
    if (!rl.allowed) {
      const res = ApiResponse(false, 429, null, "Too many requests — please slow down.");
      res.headers.set("Retry-After", String(rl.retryAfter));
      res.headers.set("X-RateLimit-Limit", String(rl.limit));
      res.headers.set("X-RateLimit-Remaining", String(rl.remaining));
      res.headers.set("X-RateLimit-Reset", String(rl.reset));
      return res;
    }

    // ── Input validation ───────────────────────────────────────────────────
    let body: unknown;
    try { body = await req.json(); }
    catch { throw new ApiError(400, "Request body must be valid JSON"); }

    const { url, depth, maxPages, respectRobots } = body as Record<string, unknown>;

    if (!url) throw new ApiError(400, "URL is required");
    if (typeof url !== "string") throw new ApiError(400, "URL must be a string");

    await validateCrawlUrl(url); // SSRF guard — protocol + private IP check

    const crawlDepth       = typeof depth    === "number" && depth    >= 1 && depth    <= 10  ? depth    : 2;
    const crawlMaxPages    = typeof maxPages === "number" && maxPages >= 1 && maxPages <= 500 ? maxPages : 100;
    const crawlRespectRobots = respectRobots === true;

    // ── Cache hit ──────────────────────────────────────────────────────────
    const cacheKey = crawlCacheKey(url, crawlDepth, crawlMaxPages, crawlRespectRobots);
    const cached   = await getCrawlCache(cacheKey);

    if (cached) {
      const { readable, writer, send } = sseStream();
      send({ type: "done", data: cached });
      writer.close();
      return new Response(readable, { headers: { ...SSE_HEADERS, "X-Cache": "HIT" } });
    }

    // ── Cache miss: crawl with hard timeout ────────────────────────────────
    const { readable, writer, send } = sseStream();
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort("timeout"), CRAWL_TIMEOUT_MS);

    crawlWebsite(
      { url, depth: crawlDepth, maxPages: crawlMaxPages, respectRobots: crawlRespectRobots, signal: controller.signal },
      (visit) => send({ type: "log", url: visit.url, status: visit.status, blocked: visit.blocked, blockedReason: visit.blockedReason }),
    )
      .then((data) => {
        clearTimeout(timeoutId);
        const timedOut = controller.signal.aborted;
        if (!timedOut) setCrawlCache(cacheKey, data);
        send({ type: "done", data, ...(timedOut && { timedOut: true }) });
        writer.close();
      })
      .catch((err) => {
        clearTimeout(timeoutId);
        send({ type: "error", message: err instanceof Error ? err.message : "Crawl failed" });
        writer.close();
      });

    return new Response(readable, { headers: { ...SSE_HEADERS, "X-Cache": "MISS" } });
  } catch (error) {
    return handleException(error);
  }
}
