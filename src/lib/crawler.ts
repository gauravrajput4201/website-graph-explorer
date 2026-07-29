import { chromium } from "playwright";
import { GraphData, GraphNode, GraphEdge, CrawlOptions } from "@/types";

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

export async function crawlWebsite(options: CrawlOptions): Promise<GraphData> {
  const { url, depth, maxPages } = options;

  const browser = await chromium.launch();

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

  const origin = new URL(url).origin;
  const domain = new URL(url).hostname;

  while (queue.length > 0 && visited.size < maxPages) {
    const current = queue.shift()!;

    if (visited.has(current.url)) continue;
    if (current.depth > depth) continue;

    const page = await browser.newPage();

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
      console.error(`✗ failed to crawl ${current.url}:`, err);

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
    } finally {
      await page.close();
    }
  }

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
