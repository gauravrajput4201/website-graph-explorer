import { chromium } from "playwright";
import { GraphData, GraphNode, GraphEdge, CrawlOptions, LinkKind, STATUS_NOT_CHECKED } from "@/types";
import { isSafeCrawlHost } from "@/lib/ssrf";

/** Thrown when the start URL itself is refused — aborts the whole crawl. */
export class CrawlBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrawlBlockedError";
  }
}

/**
 * Links to downloadable files are not crawled as pages (Chromium cannot render
 * them — page.goto fails with "Download is starting"). They are recorded as
 * "file" leaf nodes and status-checked instead.
 */
const NON_PAGE_FILE_RE =
  /\.(pdf|zip|rar|7z|gz|tgz|tar|docx?|xlsx?|pptx?|csv|odt|ods|rtf|epub|exe|dmg|msi|apk|iso|png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|mp4|webm|mov|avi|mp3|wav|ogg|css|js|json|xml|txt|woff2?|ttf|otf|eot)$/i;

const BLOCKED_ASSET_RE = /\.(png|jpe?g|gif|svg|webp|avif|ico|css|woff2?|ttf|otf|mp4|webm|mp3)(\?|$)/i;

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

// ─── link classification ─────────────────────────────────────────────────────

/** Max links of each group (pages / other links) recorded per page. */
const MAX_LINKS_PER_PAGE = 50;
/** Global cap on non-page links (files, external, email, phone). */
const MAX_LEAF_LINKS = 400;
const LINK_CHECK_CONCURRENCY = 12;
const LINK_CHECK_TIMEOUT_MS = 10_000;
/**
 * Max time to load one page. Slow CPUs (e.g. Render free: 0.1 CPU) need more
 * than the 15 s default — set CRAWL_PAGE_TIMEOUT_MS there (e.g. 30000).
 */
const PAGE_TIMEOUT_MS = Number(process.env.CRAWL_PAGE_TIMEOUT_MS) || 15_000;

interface ClassifiedLink {
  kind: LinkKind;
  /** Stable node id (normalised). */
  id: string;
  title: string;
}

/**
 * Sorts an <a href> into a link kind. Returns null for links that are not
 * real destinations (javascript:, data:, in-page #anchors already stripped…).
 */
function classifyLink(href: string, origin: string): ClassifiedLink | null {
  let parsed: URL;
  try { parsed = new URL(href); } catch { return null; }

  if (parsed.protocol === "mailto:") {
    const address = decodeURIComponent(parsed.pathname).trim().toLowerCase();
    return address ? { kind: "email", id: `mailto:${address}`, title: address } : null;
  }
  if (parsed.protocol === "tel:") {
    const number = decodeURIComponent(parsed.pathname).replace(/[\s().-]/g, "");
    return number ? { kind: "phone", id: `tel:${number}`, title: number } : null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  if (parsed.origin === origin) {
    const id = normalizeUrl(href);
    if (NON_PAGE_FILE_RE.test(parsed.pathname)) {
      const name = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? id);
      return { kind: "file", id, title: name };
    }
    return { kind: "page", id, title: "" };
  }

  // External: keep the query (it often identifies the resource), drop the hash.
  parsed.hash = "";
  return { kind: "external", id: parsed.toString(), title: parsed.hostname };
}

/**
 * HTTP status of a link without downloading it. Tries HEAD, falls back to GET
 * (many servers reject HEAD). Redirects are followed manually so every hop
 * passes the SSRF guard. Returns 0 when there is no response.
 */
async function checkLinkStatus(
  url: string,
  hostSafety: Map<string, Promise<boolean>>,
  signal?: AbortSignal,
): Promise<number> {
  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  };

  const request = async (method: "HEAD" | "GET"): Promise<number> => {
    let current = url;
    for (let hop = 0; hop < 6; hop++) {
      if (!(await isSafeCrawlHost(current, hostSafety))) return 0;
      const timeout = AbortSignal.timeout(LINK_CHECK_TIMEOUT_MS);
      const res = await fetch(current, {
        method,
        headers,
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      res.body?.cancel().catch(() => {}); // never download the body
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        current = new URL(location, current).toString();
        continue;
      }
      return res.status;
    }
    return 0; // redirect loop
  };

  try {
    const status = await request("HEAD");
    if (status === 0 || status < 400) return status;
  } catch {
    // fall through to GET
  }
  try {
    return await request("GET");
  } catch {
    return 0;
  }
}

/** Runs `worker` over `items` with at most `limit` in flight. */
async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !signal?.aborted) await worker(items[next++]);
  });
  await Promise.all(lanes);
}

export type BlockedReason = "robots" | "timeout" | "error";

export interface VisitEvent {
  url: string;
  status: number;
  /** Kind of link; omitted for crawled pages. */
  kind?: LinkKind;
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

  const browser = await chromium.launch({
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      // Containers give /dev/shm only 64 MB — Chromium crashes without this
      "--disable-dev-shm-usage",
      "--disable-gpu",
    ],
  });

  try {
    const context = await createStealthContext(browser);

    // SSRF guard for redirects: the start URL was validated by the API route,
    // but a page can still redirect the browser to an internal address.
    const hostSafety = new Map<string, Promise<boolean>>();
    await context.route("**/*", async (route) => {
      const request = route.request();
      if (BLOCKED_ASSET_RE.test(new URL(request.url()).pathname)) return route.abort();
      if (request.isNavigationRequest() && !(await isSafeCrawlHost(request.url(), hostSafety))) {
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });

    const visited = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];
    const outEdgeCount: Record<string, number> = {};
    const leafEdgeCount: Record<string, number> = {};
    // Non-page links (files, external, email, phone) — status-checked after the crawl
    const leaves = new Map<string, GraphNode>();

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
        const response = await page.goto(current.url, {
          timeout: PAGE_TIMEOUT_MS,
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
          kind: "page",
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
          throw new CrawlBlockedError(
            `The site returned 403 Forbidden for ${domain}. ` +
            "It may be blocking automated access (bot-detection, Cloudflare, or login required). " +
            "Try a different site or disable Respect Robots.txt.",
          );
        }

        onVisit?.({ url: current.url, status: statusCode });

        // record every link on the page, by kind
        const seenOnPage = new Set<string>();
        for (const link of links) {
          const target = classifyLink(link, origin);
          if (!target || target.id === current.url || seenOnPage.has(target.id)) continue;
          seenOnPage.add(target.id);

          if (target.kind === "page") {
            // internal page — crawl it (max 50 page links per page)
            outEdgeCount[current.url] = (outEdgeCount[current.url] ?? 0) + 1;
            if (outEdgeCount[current.url] > MAX_LINKS_PER_PAGE) continue;
            edges.push({ source: current.url, target: target.id });
            if (!visited.has(target.id)) {
              queue.push({ url: target.id, depth: current.depth + 1 });
            }
            continue;
          }

          // file / external / email / phone — leaf node, never crawled
          leafEdgeCount[current.url] = (leafEdgeCount[current.url] ?? 0) + 1;
          if (leafEdgeCount[current.url] > MAX_LINKS_PER_PAGE) continue;
          if (!leaves.has(target.id)) {
            if (leaves.size >= MAX_LEAF_LINKS) continue;
            leaves.set(target.id, {
              id: target.id,
              url: target.id,
              title: target.title,
              depth: 0, // set after the crawl: column right after its linking page
              kind: target.kind,
              statusCode: STATUS_NOT_CHECKED,
              inDegree: 0,
              outDegree: 0,
            });
          }
          edges.push({ source: current.url, target: target.id });
        }
      } catch (err) {
        // A blocked start URL is fatal — surface it to the user instead of
        // recording it as just another failed page.
        if (err instanceof CrawlBlockedError) throw err;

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
          kind: "page",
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


    // ── status-check files + external links (email / phone have no status) ──
    const checkable = [...leaves.values()].filter(
      (n) => n.kind === "file" || n.kind === "external",
    );
    await runPool(checkable, LINK_CHECK_CONCURRENCY, async (leaf) => {
      leaf.statusCode = await checkLinkStatus(leaf.url, hostSafety, signal);
      // if the crawl was aborted mid-check, leave it as "not checked" rather than failed
      if (signal?.aborted && leaf.statusCode === 0) leaf.statusCode = STATUS_NOT_CHECKED;
      if (leaf.statusCode !== STATUS_NOT_CHECKED) {
        onVisit?.({ url: leaf.url, status: leaf.statusCode, kind: leaf.kind });
      }
    }, signal);

    // deduplicate edges
    const dedupedEdges = deduplicateEdges(edges);

    // keep edges between known nodes (drops pages cut off by maxPages / depth)
    const known = (id: string) => visited.has(id) || leaves.has(id);
    const validEdges = dedupedEdges.filter((e) => visited.has(e.source) && known(e.target));

    // Leaf column = one after its shallowest linking page, so every leaf sits
    // right next to a page that links to it (never floats disconnected).
    for (const e of validEdges) {
      const leaf = leaves.get(e.target);
      const sourceDepth = visited.get(e.source)!.depth;
      if (leaf && (leaf.depth === 0 || sourceDepth + 1 < leaf.depth)) leaf.depth = sourceDepth + 1;
    }

    // calculate inDegree and outDegree
    const byId = (id: string) => visited.get(id) ?? leaves.get(id);
    for (const edge of validEdges) {
      const source = byId(edge.source);
      const target = byId(edge.target);
      if (source) source.outDegree++;
      if (target) target.inDegree++;
    }

    const pages = Array.from(visited.values());
    const leafNodes = Array.from(leaves.values()).filter((n) => n.depth > 0);
    const nodes = [...pages, ...leafNodes];

    const count = (k: LinkKind) => leafNodes.filter((n) => n.kind === k).length;
    console.log(
      `\ncrawl complete — ${pages.length} pages, ${count("external")} external, ` +
      `${count("file")} files, ${count("email")} email, ${count("phone")} phone, ${validEdges.length} links`,
    );

    return {
      nodes,
      edges: validEdges,
      meta: {
        crawledAt: new Date().toISOString(),
        pageCount: pages.length,
        domain,
      },
    };
  } finally {
    // Always release Chromium — including on errors and aborted crawls.
    await browser.close().catch(() => {});
  }
}
