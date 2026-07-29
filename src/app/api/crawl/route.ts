import { NextRequest } from "next/server";
import { ApiResponse } from "@/lib/apiResponse";
import { ApiError, handleException } from "@/lib/exceptionHandler";
import { crawlWebsite } from "@/lib/crawler";

/**
 * @swagger
 * /api/crawl:
 *   post:
 *     summary: Start a crawl job
 *     description: Crawls a website up to the given depth and streams progress events (SSE), ending with the final graph data.
 *     tags:
 *       - Crawl
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CrawlOptions'
 *     responses:
 *       200:
 *         description: SSE stream — each line is `data: <JSON>\n\n`. Event types: "log" | "done" | "error".
 *       400:
 *         description: Missing or invalid URL
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiResponse'
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiResponse'
 */
export async function POST(req: NextRequest): Promise<Response> {
  try {
    const body = await req.json();
    const { url, depth, maxPages, respectRobots } = body;

    if (!url) throw new ApiError(400, "URL is required");
    if (typeof url !== "string") throw new ApiError(400, "URL must be a string");

    const crawlDepth =
      typeof depth === "number" && depth >= 1 && depth <= 10 ? depth : 2;
    const crawlMaxPages =
      typeof maxPages === "number" && maxPages >= 1 && maxPages <= 500
        ? maxPages
        : 100;
    const crawlRespectRobots = respectRobots === true;

    const encoder = new TextEncoder();
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();

    const send = (event: object) =>
      writer.write(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

    // Run crawl in background — stream events as they happen
    crawlWebsite(
      { url, depth: crawlDepth, maxPages: crawlMaxPages, respectRobots: crawlRespectRobots },
      (visit) => send({ type: "log", url: visit.url, status: visit.status, blocked: visit.blocked, blockedReason: visit.blockedReason }),
    )
      .then((data) => {
        send({ type: "done", data });
        writer.close();
      })
      .catch((err) => {
        send({
          type: "error",
          message: err instanceof Error ? err.message : "Crawl failed",
        });
        writer.close();
      });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return handleException(error);
  }
}
