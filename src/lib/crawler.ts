import { chromium } from "playwright-core";
import type { LaunchOptions } from "playwright-core";
import { GraphData, GraphNode, GraphEdge, CrawlOptions } from "@/types";

/**
 * Returns launch options for Chromium, adapting to the runtime environment:
 *  - Vercel / AWS Lambda: uses @sparticuz/chromium (pre-built Lambda binary)
 *  - Local dev: uses the browser installed by `npx playwright install chromium`
 */
async function getLaunchOptions(): Promise<LaunchOptions> {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const sparticuz = await import("@sparticuz/chromium");
    return {
      args: sparticuz.default.args,
      executablePath: await sparticuz.default.executablePath(),
      headless: true,
    };
  }
  return {
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox",
      "--disable-setuid-sandbox",
    ],
    headless: true,
  };
}

// normalize url — remove trailing slash, query params, hash
function normalizeUrl(url: string): string {
  const parsed = new URL(url);
  const pathname =
    parsed.pathname === "/" ? "/" : parsed.pathname.replace(/\/$/, "");
  return parsed.origin + pathname;
}

function deduplicateEdges(edges: GraphEdge[]): GraphEdge[] {
  const seen = new Set<string>();
  return edges.filter((edge) => {
    const key = `${edge.source}|${edge.target}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Depth based on URL path segments, relative to the start URL's path depth.
 * e.g. if startUrl is "/" then "/blog/post" → 2, "/blog" → 1
 * This makes the hierarchy match the URL structure rather than BFS hop count.
 */
function urlPathDepth(url: string, startPathDepth: number): number {
  try {
    const { pathname } = new URL(url);
    if (!pathname || pathname === "/") return Math.max(0, 0 - startPathDepth);
    const segments = pathname.split("/").filter(Boolean).length;
    return Math.max(0, segments - startPathDepth);
  } catch {
    return 0;
  }
}

export type BlockedReason = "robots" | "timeout" | "error";

export interface VisitEvent {
  url: string;
  status: number;
  blocked?: true;
  blockedReason?: BlockedReason;
}

// ─── robots.txt ───────────────────────────────────────────────────────────────

interface RobotsChecker {
  isAllowed(url: string): boolean;
}

async function buildRobotsChecker(origin: string): Promise<RobotsChecker> {
  const disallowed: string[] = [];
  try {
    const res = await fetch(`${origin}/robots.txt`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const text = await res.text();
      let active = false;
      for (const raw of text.split("\n")) {
        const line = raw.trim();
        if (/^user-agent:/i.test(line)) {
          const agent = line.slice(11).trim();
          active = agent === "*";
        } else if (active && /^disallow:/i.test(line)) {
          const path = line.slice(9).trim();
          if (path) disallowed.push(path);
        }
      }
    }
  } catch {
    // robots.txt unreachable — allow everything
  }
  return {
    isAllowed(url: string): boolean {
      try {
        const { pathname } = new URL(url);
        return !disallowed.some((p) => pathname.startsWith(p));
      } catch {
        return true;
      }
    },
  };
}

// ─── stealth context ─────────────────────────────────────────────────────────

async function createStealthContext(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
) {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    viewport: { width: 1366, height: 768 },
    locale: "en-US",
    extraHTTPHeaders: {
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Upgrade-Insecure-Requests": "1",
    },
  });

  // Hide automation indicators that trigger bot-detection heuristics
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    // Remove Chromium CDP injection artifacts
    const win = window as unknown as Record<string, unknown>;
    delete win["cdc_adoQpoasnfa76pfcZLmcfl_Array"];
    delete win["cdc_adoQpoasnfa76pfcZLmcfl_Promise"];
    delete win["cdc_adoQpoasnfa76pfcZLmcfl_Symbol"];
  });

  return context;
}

export async function crawlWebsite(
  options: CrawlOptions,
  onVisit?: (event: VisitEvent) => void,
): Promise<GraphData> {
  const { url, depth, maxPages, respectRobots = false, signal } = options;

  const origin = new URL(url).origin;
  const domain = new URL(url).hostname;

  // build robots checker — fetch once before crawl starts
  const robots = await buildRobotsChecker(origin);

  const browser = await chromium.launch(await getLaunchOptions());
  const context = await createStealthContext(browser);

  const visited = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const outEdgeCount: Record<string, number> = {};

  const startUrl = normalizeUrl(url);
  const startPathDepth = (() => {
    try {
      const p = new URL(startUrl).pathname;
      return p === "/" ? 0 : p.split("/").filter(Boolean).length;
    } catch { return 0; }
  })();

  // queue uses BFS hop-depth (controls how deep to crawl)
  // node.depth uses URL path depth (controls the visual hierarchy)
  const queue: { url: string; depth: number }[] = [{ url: startUrl, depth: 0 }];

  while (queue.length > 0 && visited.size < maxPages && !signal?.aborted) {
    const current = queue.shift()!;

    if (visited.has(current.url)) continue;
    if (current.depth > depth) continue;

    // robots.txt check — skip and notify if disallowed
    if (respectRobots && !robots.isAllowed(current.url)) {
      console.log(`⊘ [ROBOTS] ${current.url}`);
      onVisit?.({ url: current.url, status: 0, blocked: true, blockedReason: "robots" });
      continue;
    }

    const page = await context.newPage();

    try {
      // block images, fonts, css to speed up crawl
      await page.route(
        "**/*.{png,jpg,jpeg,gif,svg,css,woff,woff2,ttf}",
        (route) => route.abort(),
      );

      const response = await page.goto(current.url, {
        timeout: 15000,
        waitUntil: "domcontentloaded",
      });

      const statusCode = response?.status() ?? 0;
      const title = await page.title();

      // extract all links on the page
      const links = await page.$$eval("a[href]", (els) =>
        els.map((el) => (el as HTMLAnchorElement).href),
      );

      // add current page to visited — depth is URL path depth (visual hierarchy)
      visited.set(current.url, {
        id: current.url,
        url: current.url,
        title,
        depth: urlPathDepth(current.url, startPathDepth),
        statusCode,
        inDegree: 0,
        outDegree: 0,
      });

      console.log(
        `✓ [${statusCode}] ${current.url} — ${links.length} links found`,
      );

      // Detect root-URL access block — site is rejecting all automated requests
      if (visited.size === 1 && current.url === startUrl && statusCode === 403) {
        onVisit?.({ url: current.url, status: statusCode, blocked: true, blockedReason: "error" });
        throw new Error(
          `The site returned 403 Forbidden for ${domain}. ` +
          "It may be blocking automated access (bot-detection, Cloudflare, or login required). " +
          "Try a different site or disable Respect Robots.txt.",
        );
      }

      onVisit?.({ url: current.url, status: statusCode });

      // filter same-domain links only
      for (const link of links) {
        try {
          const parsed = new URL(link);

          // only same origin
          if (parsed.origin !== origin) continue;

          // normalize url — removes trailing slash, query params, hash
          const cleanUrl = normalizeUrl(link);

          // skip self links
          if (cleanUrl === current.url) continue;

          // limit outgoing edges per node to 50
          outEdgeCount[current.url] = (outEdgeCount[current.url] ?? 0) + 1;
          if (outEdgeCount[current.url] > 50) continue;

          // add edge
          edges.push({ source: current.url, target: cleanUrl });

          // add to queue if not visited
          if (!visited.has(cleanUrl)) {
            queue.push({ url: cleanUrl, depth: current.depth + 1 });
          }
        } catch {
          // invalid url — skip
        }
      }
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.message.toLowerCase().includes("timeout"));
      const blockedReason: BlockedReason = isTimeout ? "timeout" : "error";

      console.error(`✗ [${blockedReason.toUpperCase()}] ${current.url}:`, err);

      // still add to visited with status 0
      visited.set(current.url, {
        id: current.url,
        url: current.url,
        title: "",
        depth: urlPathDepth(current.url, startPathDepth),
        statusCode: 0,
        inDegree: 0,
        outDegree: 0,
      });

      onVisit?.({ url: current.url, status: 0, blocked: true, blockedReason });
    } finally {
      await page.close();
    }
  }

  await context.close();
  await browser.close();

  // deduplicate edges
  const dedupedEdges = deduplicateEdges(edges);

  // drop edges where the target was never actually visited (maxPages cut-off)
  const validEdges = dedupedEdges.filter(
    (e) => visited.has(e.source) && visited.has(e.target)
  );

  // calculate inDegree and outDegree
  for (const edge of validEdges) {
    const source = visited.get(edge.source);
    const target = visited.get(edge.target);
    if (source) source.outDegree++;
    if (target) target.inDegree++;
  }

  const nodes = Array.from(visited.values());

  console.log(
    `\ncrawl complete — ${nodes.length} pages, ${validEdges.length} links`,
  );

  return {
    nodes,
    edges: validEdges,
    meta: {
      crawledAt: new Date().toISOString(),
      pageCount: nodes.length,
      domain,
    },
  };
}
