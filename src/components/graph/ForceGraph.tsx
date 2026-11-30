"use client";

import { useEffect, useRef, useState } from "react";
import * as d3 from "d3";
import type { GraphData, GraphNode, GraphEdge } from "@/types";
import { isFailedStatus, statusLabel, nodeKind, KIND_LABEL } from "@/lib/crawlUtils";
import type { LinkKind } from "@/types";

// ─── types ────────────────────────────────────────────────────────────────────

interface PositionedNode extends GraphNode {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A drawn edge. "structural" edges are not real links: they connect a page that
 * has no drawable link to its nearest crawled URL-path parent (dashed line).
 */
interface DrawnEdge extends GraphEdge {
  structural?: true;
}

interface TooltipState {
  x: number;
  y: number;
  /** Show the tooltip to the left of the cursor (near the right edge). */
  flip: boolean;
  node: GraphNode;
}

const TOOLTIP_FLIP_MARGIN = 320;

interface Props {
  data: GraphData;
  selectedNodeId: string | null;
  onNodeSelect: (node: GraphNode | null) => void;
}

// ─── layout constants ─────────────────────────────────────────────────────────

const NODE_H     = 26;
const PAD_X      = 16;
const COL_GAP    = 160;
const ROW_GAP    = 12;
const CANVAS_PAD = 48;

// ─── colors ──────────────────────────────────────────────────────────────────
const BOX_FILL       = "oklch(0.205 0 0)";
const BOX_FILL_SEL   = "oklch(0.27 0.07 259)";
const BOX_STROKE     = "oklch(0.371 0 0)";
const BOX_STROKE_SEL = "oklch(0.623 0.214 259.815)";
const TEXT_COLOR     = "oklch(0.82 0 0)";
const EDGE_COLOR     = "oklch(0.45 0 0)";
const EDGE_HIGHLIGHT = "oklch(0.623 0.214 259.815)"; // --primary blue
const ARROW_COLOR    = "oklch(0.50 0 0)";
const BOX_STROKE_DIM = "oklch(0.26 0 0)";

// Failed pages (4xx / 5xx such as 403, or no response) use the SAME colour
// system as above — same states, opacities and widths — with each token
// swapped for its red twin. Blue tokens are Tailwind blue-500 (hue 259.8);
// red twins are Tailwind red-500 (hue 25.3) at matching lightness / chroma.
const ERR_FILL_SEL   = "oklch(0.27 0.07 25.331)";     // ↔ BOX_FILL_SEL
const ERR_STROKE     = "oklch(0.40 0.10 25.331)";     // ↔ BOX_STROKE      (idle border)
const ERR_STROKE_SEL = "oklch(0.637 0.237 25.331)";   // ↔ BOX_STROKE_SEL  (red-500)
const ERR_STROKE_DIM = "oklch(0.28 0.05 25.331)";     // ↔ BOX_STROKE_DIM  (faded border)
const ERR_EDGE       = "oklch(0.50 0.14 25.331)";     // ↔ EDGE_COLOR      (idle line)
const ERR_HIGHLIGHT  = "oklch(0.637 0.237 25.331)";   // ↔ EDGE_HIGHLIGHT  (red-500)
const ERR_ARROW      = "oklch(0.55 0.15 25.331)";     // ↔ ARROW_COLOR

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Label prefix per link kind — pages have none. */
const KIND_PREFIX: Record<LinkKind, string> = {
  page:     "",
  external: "\u2197 ", // ↗
  file:     "\u2913 ", // ⤓
  email:    "@ ",
  phone:    "\u260F ", // ☏
};

function truncate(text: string, max = 20): string {
  return text.length > max ? text.slice(0, max - 2) + "\u2026" : text;
}

function makeLabel(node: GraphNode): string {
  const kind = nodeKind(node);
  if (kind === "external") {
    try {
      const { hostname, pathname } = new URL(node.url);
      const host = hostname.replace(/^www\./, "");
      const tail = pathname.split("/").filter(Boolean).pop();
      return KIND_PREFIX.external + truncate(tail ? `${host}/\u2026/${tail}` : host, 26);
    } catch { return KIND_PREFIX.external + truncate(node.url); }
  }
  if (kind !== "page") return KIND_PREFIX[kind] + truncate(node.title || node.url, 24);

  if (node.depth === 0) {
    try { return new URL(node.url).hostname; } catch { return node.url.slice(0, 24); }
  }
  try {
    const { pathname } = new URL(node.url);
    if (!pathname || pathname === "/") return "/";
    const parts = pathname.split("/").filter(Boolean);
    const last  = parts[parts.length - 1] ?? "/";
    return last.length > 20 ? last.slice(0, 18) + "\u2026" : last;
  } catch {
    return node.url.slice(0, 18) + "\u2026";
  }
}

/**
 * Nearest crawled ancestor by URL path, e.g. /blogs/upc-code → /blogs → /.
 * Node ids are normalised (no trailing slash, query or hash), so candidate
 * URLs are built the same way.
 */
function findUrlParent<T extends GraphNode>(node: T, nodeMap: Map<string, T>): T | undefined {
  let parsed: URL;
  try { parsed = new URL(node.url); } catch { return undefined; }
  const segments = parsed.pathname.split("/").filter(Boolean);
  for (let k = segments.length - 1; k >= 0; k--) {
    const candidate = parsed.origin + (k === 0 ? "/" : "/" + segments.slice(0, k).join("/"));
    const found = nodeMap.get(candidate);
    if (found && found.depth < node.depth) return found;
  }
  return undefined;
}

function approxWidth(text: string): number {
  return Math.max(text.length * 6.8 + PAD_X * 2, 72);
}

/**
 * Walk backwards through the DAG from `activeId` and collect every ancestor
 * node and every edge that lies on that path.
 */
function buildAncestorPath(
  activeId: string,
  edges: GraphEdge[],
): { pathNodes: Set<string>; pathEdgeKeys: Set<string> } {
  const pathNodes    = new Set<string>([activeId]);
  const pathEdgeKeys = new Set<string>();
  const queue        = [activeId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const e of edges) {
      if (e.target !== current) continue;
      const key = `${e.source}|${e.target}`;
      if (pathEdgeKeys.has(key)) continue;
      pathEdgeKeys.add(key);
      if (!pathNodes.has(e.source)) {
        pathNodes.add(e.source);
        queue.push(e.source);
      }
    }
  }

  return { pathNodes, pathEdgeKeys };
}

/**
 * Walk forwards through the DAG from `activeId` and collect every descendant
 * node and every edge that lies on that path.
 */
function buildDescendantPath(
  activeId: string,
  edges: GraphEdge[],
): { pathNodes: Set<string>; pathEdgeKeys: Set<string> } {
  const pathNodes    = new Set<string>([activeId]);
  const pathEdgeKeys = new Set<string>();
  const queue        = [activeId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const e of edges) {
      if (e.source !== current) continue;
      const key = `${e.source}|${e.target}`;
      if (pathEdgeKeys.has(key)) continue;
      pathEdgeKeys.add(key);
      if (!pathNodes.has(e.target)) {
        pathNodes.add(e.target);
        queue.push(e.target);
      }
    }
  }

  return { pathNodes, pathEdgeKeys };
}


/**
 * Single source of truth for node + edge styling. Called on first render,
 * on hover, and whenever the persisted selection changes.
 *
 * - The active node's ancestors + descendants are highlighted; everything else fades.
 * - Failed pages (4xx / 5xx / no response) follow exactly the same rules, using
 *   the red twin of each token: muted red when idle, red-500 when highlighted,
 *   dimmed red when faded. A failed active page turns its whole path red.
 */
function paintGraph(svgEl: SVGSVGElement, activeId: string | null) {
  const svg = d3.select(svgEl);
  const edgeSel = svg.selectAll<SVGPathElement, GraphEdge>("g.edges path");
  const nodeSel = svg.selectAll<SVGGElement, PositionedNode>("g.node");

  const errorIds = new Set<string>();
  nodeSel.each(d => { if (isFailedStatus(d.statusCode)) errorIds.add(d.id); });

  let pathNodes    = new Set<string>();
  let pathEdgeKeys = new Set<string>();
  if (activeId) {
    const edges: GraphEdge[] = [];
    edgeSel.each(e => edges.push(e));
    const ancestor   = buildAncestorPath(activeId, edges);
    const descendant = buildDescendantPath(activeId, edges);
    pathNodes    = new Set([...ancestor.pathNodes,    ...descendant.pathNodes]);
    pathEdgeKeys = new Set([...ancestor.pathEdgeKeys, ...descendant.pathEdgeKeys]);
  }

  const onPath  = (e: GraphEdge) => pathEdgeKeys.has(`${e.source}|${e.target}`);
  // A line touching a failed page at either end is a failed line — never blue.
  const failedEdge = (e: GraphEdge) => errorIds.has(e.target) || errorIds.has(e.source);
  const failedNode = (id: string) => errorIds.has(id);

  // A failed active page turns its whole highlight path red (instead of blue).
  const activeFailed = activeId !== null && failedNode(activeId);
  const redOnPath    = (failed: boolean) => activeFailed || failed;

  // Edges — same opacity / width / layering rules as before, colour by status
  edgeSel
    .attr("stroke", e =>
      activeId && onPath(e)
        ? (redOnPath(failedEdge(e)) ? ERR_HIGHLIGHT : EDGE_HIGHLIGHT)
        : (failedEdge(e) ? ERR_EDGE : EDGE_COLOR))
    .attr("stroke-opacity", e => activeId ? (onPath(e) ? 0.9 : 0.08) : 0.55)
    .attr("stroke-width",   e => activeId && onPath(e) ? 1.5 : 1)
    .attr("marker-end", e =>
      activeId && onPath(e)
        ? (redOnPath(failedEdge(e)) ? "url(#dag-arrow-err-hl)" : "url(#dag-arrow-hl)")
        : (failedEdge(e) ? "url(#dag-arrow-err)" : "url(#dag-arrow)"));

  // Raise highlighted-path edges above faded ones
  if (activeId) edgeSel.filter(e => onPath(e)).raise();

  // Nodes — same rules as before, colour by status
  nodeSel.select<SVGRectElement>("rect")
    .attr("fill", d =>
      d.id === activeId ? (failedNode(d.id) ? ERR_FILL_SEL : BOX_FILL_SEL) : BOX_FILL)
    .attr("stroke", d => {
      const failed = failedNode(d.id);
      if (pathNodes.has(d.id)) return redOnPath(failed) ? ERR_STROKE_SEL : BOX_STROKE_SEL;
      if (activeId)            return failed ? ERR_STROKE_DIM : BOX_STROKE_DIM;
      return failed ? ERR_STROKE : BOX_STROKE;
    })
    .attr("stroke-width", d => (pathNodes.has(d.id) ? 1.5 : 1));
}

// ─── component ────────────────────────────────────────────────────────────────

export function ForceGraph({ data, selectedNodeId, onNodeSelect }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef       = useRef<SVGSVGElement>(null);
  const selectedRef  = useRef(selectedNodeId);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const dashedHintRef = useRef<HTMLSpanElement>(null);

  useEffect(() => { selectedRef.current = selectedNodeId; });

  // ── main layout + render ──────────────────────────────────────────────────
  useEffect(() => {
    if (!svgRef.current || !containerRef.current || !data.nodes.length) return;

    const { width, height } = containerRef.current.getBoundingClientRect();

    // 1. Labels + sizes
    const nodes: PositionedNode[] = data.nodes.map(n => {
      const label = makeLabel(n);
      return { ...n, label, x: 0, y: 0, w: approxWidth(label), h: NODE_H };
    });
    const nodeMap = new Map(nodes.map(n => [n.id, n]));

    // 2. Filter edges: valid nodes + adjacent depth levels only (removes skip & same-level cross-edges)
    const nodeIds = new Set(nodes.map(n => n.id));
    const seenEdge = new Set<string>();
    const edges: GraphEdge[] = data.edges.filter(e => {
      const key = `${e.source}|${e.target}`;
      if (seenEdge.has(key)) return false;      // dedup
      seenEdge.add(key);
      if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) return false;
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (!s || !t) return false;
      return t.depth === s.depth + 1;           // adjacent levels only
    });

    // 2b. Orphans — pages with no incoming edge from the previous column (they
    //     are only linked from the same column, from deeper pages, or skip
    //     levels). Attach each to its nearest crawled URL-path ancestor with a
    //     dashed "structural" edge so nothing floats unconnected.
    const drawnEdges: DrawnEdge[] = [...edges];
    const hasParent = new Set(edges.map(e => e.target));
    const rootNode  = nodes.find(n => n.depth === 0);
    for (const n of nodes) {
      if (n.depth === 0 || hasParent.has(n.id) || nodeKind(n) !== "page") continue;
      const parent = findUrlParent(n, nodeMap) ?? rootNode;
      if (!parent || parent.id === n.id || parent.depth >= n.depth) continue;
      drawnEdges.push({ source: parent.id, target: n.id, structural: true });
    }
    const hasStructural = drawnEdges.length > edges.length;
    if (dashedHintRef.current) dashedHintRef.current.hidden = !hasStructural;

    // 3. Parent lookup
    const parentsOf = new Map<string, Set<string>>();
    for (const e of drawnEdges) {
      if (!parentsOf.has(e.target)) parentsOf.set(e.target, new Set());
      parentsOf.get(e.target)!.add(e.source);
    }

    // 4. Group by depth + column X positions
    const depthGroups = new Map<number, PositionedNode[]>();
    for (const n of nodes) {
      if (!depthGroups.has(n.depth)) depthGroups.set(n.depth, []);
      depthGroups.get(n.depth)!.push(n);
    }
    const maxDepth = Math.max(...nodes.map(n => n.depth));

    let curX = CANVAS_PAD;
    const colCenterX = new Map<number, number>();
    for (let d = 0; d <= maxDepth; d++) {
      const group = depthGroups.get(d) ?? [];
      const colW  = group.length ? Math.max(...group.map(n => n.w)) : 80;
      colCenterX.set(d, curX + colW / 2);
      curX += colW + COL_GAP;
    }

    // 5. Y placement: root centred; others sorted by avg-parent-Y
    for (const n of depthGroups.get(0) ?? []) {
      n.x = colCenterX.get(0)!;
      n.y = height / 2;
    }
    for (let d = 1; d <= maxDepth; d++) {
      const group = depthGroups.get(d) ?? [];
      if (!group.length) continue;

      const withDesired = group.map(n => {
        const pids = parentsOf.get(n.id);
        if (!pids?.size) return { n, dy: height / 2 };
        let sum = 0;
        for (const pid of pids) sum += nodeMap.get(pid)?.y ?? height / 2;
        return { n, dy: sum / pids.size };
      });
      withDesired.sort((a, b) => a.dy - b.dy);

      const totalH = group.length * NODE_H + (group.length - 1) * ROW_GAP;
      const startY = Math.max(CANVAS_PAD, (height - totalH) / 2);
      withDesired.forEach(({ n }, i) => {
        n.x = colCenterX.get(d)!;
        n.y = startY + i * (NODE_H + ROW_GAP) + NODE_H / 2;
      });
    }

    // 6. Render ───────────────────────────────────────────────────────────────
    const svg = d3.select(svgRef.current)
      .attr("width",  width)
      .attr("height", height);
    svg.selectAll("*").remove();

    const defs = svg.append("defs");
    for (const [id, fill] of [
      ["dag-arrow",    ARROW_COLOR   ] as const,
      ["dag-arrow-hl", EDGE_HIGHLIGHT] as const,
      ["dag-arrow-err",    ERR_ARROW    ] as const,
      ["dag-arrow-err-hl", ERR_HIGHLIGHT] as const,
    ]) {
      defs.append("marker")
        .attr("id",           id)
        .attr("viewBox",      "0 -4 8 8")
        .attr("refX",         8)
        .attr("refY",         0)
        .attr("markerWidth",  5)
        .attr("markerHeight", 5)
        .attr("orient",       "auto")
        .append("path")
          .attr("d",    "M0,-4L8,0L0,4")
          .attr("fill", fill);
    }

    const g = svg.append("g");

    // edges
    const edgeG = g.append("g").attr("class", "edges");
    edgeG.selectAll<SVGPathElement, DrawnEdge>("path")
      .data(drawnEdges)
      .join("path")
      .attr("fill",           "none")
      .attr("stroke-dasharray", e => (e.structural ? "4 3" : null))
      .attr("stroke",         EDGE_COLOR)
      .attr("stroke-width",   1)
      .attr("stroke-opacity", 0.55)
      .attr("marker-end",     "url(#dag-arrow)")
      .attr("d", e => {
        const s = nodeMap.get(e.source);
        const t = nodeMap.get(e.target);
        if (!s || !t) return "";
        const x1 = s.x + s.w / 2;
        const y1 = s.y;
        const x2 = t.x - t.w / 2 - 8;
        const y2 = t.y;
        const mx = (x1 + x2) / 2;
        return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
      });

    // node groups: rect + text
    const sel = selectedRef.current;
    const nodeG = g.append("g").attr("class", "nodes")
      .selectAll<SVGGElement, PositionedNode>("g")
      .data(nodes, d => d.id)
      .join("g")
        .attr("class",     "node")
        .attr("transform", d => `translate(${d.x - d.w / 2},${d.y - d.h / 2})`)
        .style("cursor",   "pointer");

    // pages: rounded box · other links (external / file / email / phone): pill
    nodeG.append("rect")
      .attr("width",        d => d.w)
      .attr("height",       d => d.h)
      .attr("rx",           d => (nodeKind(d) === "page" ? 5 : d.h / 2))
      .attr("ry",           d => (nodeKind(d) === "page" ? 5 : d.h / 2))
      .attr("fill",         d => d.id === sel ? BOX_FILL_SEL : BOX_FILL)
      .attr("stroke",       d => d.id === sel ? BOX_STROKE_SEL : BOX_STROKE)
      .attr("stroke-width", d => d.id === sel ? 1.5 : 1);

    nodeG.append("text")
      .attr("x",                 d => d.w / 2)
      .attr("y",                 d => d.h / 2)
      .attr("dominant-baseline", "central")
      .attr("text-anchor",       "middle")
      .attr("fill",              TEXT_COLOR)
      .attr("font-size",         "11px")
      .attr("font-family",       "ui-monospace, monospace")
      .attr("pointer-events",    "none")
      .text(d => d.label);

    // ── highlight: full ancestor path up to root + all descendants ──
    const svgEl = svgRef.current;
    const applyHighlight = (activeId: string | null) => paintGraph(svgEl, activeId);

    // Initial paint — error edges in red, plus any persisted selection
    applyHighlight(sel);

    // interactions
    nodeG
      .on("click", (event, d) => { event.stopPropagation(); onNodeSelect(d); })
      .on("mouseenter", (event, d) => {
        const rect = containerRef.current!.getBoundingClientRect();
        const x = event.clientX - rect.left;
        setTooltip({ x, y: event.clientY - rect.top, flip: x > rect.width - TOOLTIP_FLIP_MARGIN, node: d });
        applyHighlight(d.id);
      })
      .on("mousemove", event => {
        const rect = containerRef.current!.getBoundingClientRect();
        const x = event.clientX - rect.left;
        setTooltip(prev =>
          prev ? { ...prev, x, y: event.clientY - rect.top, flip: x > rect.width - TOOLTIP_FLIP_MARGIN } : null
        );
      })
      .on("mouseleave", () => {
        setTooltip(null);
        // Restore to persisted selection state (or default if nothing selected)
        applyHighlight(selectedRef.current);
      });

    svg.on("click", () => onNodeSelect(null));

    // zoom + pan
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.03, 8])
      .on("zoom", event => g.attr("transform", event.transform));
    svg.call(zoom);

    // auto-fit
    const allX0 = nodes.map(n => n.x - n.w / 2);
    const allX1 = nodes.map(n => n.x + n.w / 2);
    const allY0 = nodes.map(n => n.y - n.h / 2);
    const allY1 = nodes.map(n => n.y + n.h / 2);
    const bx0   = Math.min(...allX0) - CANVAS_PAD;
    const bx1   = Math.max(...allX1) + CANVAS_PAD;
    const by0   = Math.min(...allY0) - CANVAS_PAD;
    const by1   = Math.max(...allY1) + CANVAS_PAD;
    const scale = Math.min(width / (bx1 - bx0 || 1), height / (by1 - by0 || 1), 1.0) * 1.2;
    const tx    = (width  - (bx0 + bx1) * scale) / 2;
    const ty    = (height - (by0 + by1) * scale) / 2;
    svg.call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));

  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // ── update node + edge highlight when selection changes ─────────────────
  useEffect(() => {
    if (!svgRef.current) return;
    paintGraph(svgRef.current, selectedNodeId);
  }, [selectedNodeId]);

  return (
    <div ref={containerRef} className="relative w-full h-full">
      <svg ref={svgRef} className="w-full h-full select-none" />

      {tooltip && (
        <div
          className="absolute z-10 pointer-events-none bg-card border border-border rounded-xl px-3.5 py-2.5 shadow-2xl text-xs max-w-75"
          style={{
            left: tooltip.x + 16,
            top:  tooltip.y - 12,
            transform: tooltip.flip ? "translateX(-110%)" : undefined,
          }}
        >
          <p className="font-semibold text-foreground truncate">
            {tooltip.node.title || "Untitled"}
          </p>
          <p className="text-muted-foreground/70 truncate mt-0.5 font-mono text-[10px]">
            {tooltip.node.url}
          </p>
          <div className="flex gap-3 mt-2 text-muted-foreground/60">
            <span>{KIND_LABEL[nodeKind(tooltip.node)]}</span>
            <span>depth {tooltip.node.depth}</span>
            <span>&#x2193;{tooltip.node.inDegree}</span>
            <span>&#x2191;{tooltip.node.outDegree}</span>
            <span className={
              isFailedStatus(tooltip.node.statusCode) ? "text-red-400"
                : tooltip.node.statusCode < 0 ? "text-muted-foreground/60"
                : "text-emerald-400"
            }>
              {statusLabel(tooltip.node.statusCode)}
            </span>
          </div>
        </div>
      )}

      <p className="absolute bottom-4 right-4 text-[10px] text-muted-foreground/40 select-none text-right">
        <span ref={dashedHintRef} hidden className="block mb-1">
          <span className="inline-block w-5 align-middle border-t border-dashed border-muted-foreground/60 mr-1.5" />
          URL parent &middot; no direct link from previous level
        </span>
        Scroll to zoom &middot; Drag to pan &middot; Click node for details
      </p>
    </div>
  );
}
