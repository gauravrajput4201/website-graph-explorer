import { NextRequest } from "next/server";
import { ApiResponse } from "@/lib/apiResponse";
import { ApiError, handleException } from "@/lib/exceptionHandler";
import { crawlWebsite, CrawlBlockedError } from "@/lib/crawler";
import { acquireCrawlSlot } from "@/lib/crawlSlots";
import { createRateLimiter, getClientIp } from "@/lib/rateLimit";
import { validateCrawlUrl } from "@/lib/ssrf";
import { crawlCacheKey, getCrawlCache, setCrawlCache } from "@/lib/crawlCache";

const rateLimiter = createRateLimiter({ limit: 10, windowMs: 60_000, prefix: "rl:crawl" });
const CRAWL_TIMEOUT_MS = 5 * 60_000; // 5 minutes — keep in sync with CLIENT_TIMEOUT_MS in GraphPage
const HEARTBEAT_MS     = 15_000;     // keeps proxies (Railway / Render / nginx) from closing an idle stream

// Server-side caps — match the UI options (depth 1–5, pages up to 200).
// Raise via env only if the instance has the RAM / CPU for it.
const MAX_DEPTH = Number(process.env.MAX_CRAWL_DEPTH) || 5;
const MAX_PAGES = Number(process.env.MAX_CRAWL_PAGES) || 200;

/** User-facing crawl error. Internal errors (Playwright, network stack) are not leaked in production. */
function crawlErrorMessage(err: unknown): string {
  if (err instanceof CrawlBlockedError) return err.message;
  if (process.env.NODE_ENV !== "production" && err instanceof Error) return err.message;
  return "The crawl failed unexpectedly. Please try again, or try a different site.";
}

const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no", // stop reverse proxies buffering the stream
} as const;

/**
 * SSE helper. Writes never throw: once the client disconnects the stream is
 * marked closed, `onClientGone` fires, and further events are dropped.
 */
function sseStream(onClientGone?: () => void) {
  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  let closed = false;

  const markGone = () => {
    if (closed) return;
    closed = true;
    onClientGone?.();
  };

  const send = (event: object) => {
    if (closed) return;
    writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)).catch(markGone);
  };
  /** SSE comment line — ignored by the client, keeps the connection alive. */
  const ping = () => {
    if (closed) return;
    writer.write(encoder.encode(": ping\n\n")).catch(markGone);
  };
  const close = () => {
    if (closed) return;
    closed = true;
    writer.close().catch(() => {});
  };
  return { readable, send, ping, close };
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

    if (depth !== undefined && (!Number.isInteger(depth) || (depth as number) < 1 || (depth as number) > MAX_DEPTH))
      throw new ApiError(400, `depth must be an integer between 1 and ${MAX_DEPTH}`);
    if (maxPages !== undefined && (!Number.isInteger(maxPages) || (maxPages as number) < 1 || (maxPages as number) > MAX_PAGES))
      throw new ApiError(400, `maxPages must be an integer between 1 and ${MAX_PAGES}`);

    const crawlDepth       = (depth as number | undefined) ?? 3;
    const crawlMaxPages    = (maxPages as number | undefined) ?? 50;
    const crawlRespectRobots = respectRobots === true;

    // ── Cache hit ──────────────────────────────────────────────────────────
    const cacheKey = crawlCacheKey(url, crawlDepth, crawlMaxPages, crawlRespectRobots);
    const cached   = await getCrawlCache(cacheKey);

    if (cached) {
      const { readable, send, close } = sseStream();
      send({ type: "done", data: cached });
      close();
      return new Response(readable, { headers: { ...SSE_HEADERS, "X-Cache": "HIT" } });
    }

    // ── Concurrency: each crawl runs a full Chromium ───────────────────────
    const slot = acquireCrawlSlot(getClientIp(req));
    if (!slot.ok) {
      const message = slot.reason === "per-ip"
        ? "You already have a crawl running. Wait for it to finish, or stop it first."
        : "The server is busy with other crawls right now. Please try again in a minute.";
      const res = ApiResponse(false, slot.reason === "per-ip" ? 429 : 503, null, message);
      res.headers.set("Retry-After", "30");
      return res;
    }

    // ── Cache miss: crawl with hard timeout ────────────────────────────────
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort("timeout"), CRAWL_TIMEOUT_MS);

    // Stop button / closed tab → stop Chromium instead of crawling to the end.
    const stopCrawl = () => { if (!controller.signal.aborted) controller.abort("client-disconnected"); };
    req.signal?.addEventListener("abort", stopCrawl, { once: true });
    const { readable, send, ping, close } = sseStream(stopCrawl);
    const heartbeat = setInterval(ping, HEARTBEAT_MS);
    const finish = () => {
      clearTimeout(timeoutId);
      clearInterval(heartbeat);
      slot.release();
      close();
    };

    crawlWebsite(
      { url, depth: crawlDepth, maxPages: crawlMaxPages, respectRobots: crawlRespectRobots, signal: controller.signal },
      (visit) => send({ type: "log", url: visit.url, status: visit.status, kind: visit.kind, blocked: visit.blocked, blockedReason: visit.blockedReason }),
    )
      .then((data) => {
        const aborted  = controller.signal.aborted;
        const timedOut = aborted && controller.signal.reason === "timeout";
        // Partial results (timeout or client gone) are never cached.
        if (!aborted) setCrawlCache(cacheKey, data);
        send({ type: "done", data, ...(timedOut && { timedOut: true }) });
      })
      .catch((err) => {
        console.error("[Crawl] failed:", err instanceof Error ? err.message : err);
        send({ type: "error", message: crawlErrorMessage(err) });
      })
      .finally(finish);

    return new Response(readable, { headers: { ...SSE_HEADERS, "X-Cache": "MISS" } });
  } catch (error) {
    return handleException(error);
  }
}
