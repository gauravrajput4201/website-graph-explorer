"use client";

import { useEffect, useRef, useState } from "react";
import * as d3 from "d3";
import type { GraphData, GraphNode, GraphEdge } from "@/types";

// ─── types ────────────────────────────────────────────────────────────────────

interface PositionedNode extends GraphNode {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TooltipState {
  x: number;
  y: number;
  node: GraphNode;
}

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

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeLabel(node: GraphNode): string {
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

// ─── component ────────────────────────────────────────────────────────────────

export function ForceGraph({ data, selectedNodeId, onNodeSelect }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef       = useRef<SVGSVGElement>(null);
  const selectedRef  = useRef(selectedNodeId);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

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

    // 3. Parent lookup
    const parentsOf = new Map<string, Set<string>>();
    for (const e of edges) {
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
    edgeG.selectAll<SVGPathElement, GraphEdge>("path")
      .data(edges)
      .join("path")
      .attr("fill",           "none")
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

    nodeG.append("rect")
      .attr("width",        d => d.w)
      .attr("height",       d => d.h)
      .attr("rx",           5)
      .attr("ry",           5)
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

    // ── highlight helper: full ancestor path up to root + all descendants ──
    function applyHighlight(activeId: string | null) {
      let pathNodes    = new Set<string>();
      let pathEdgeKeys = new Set<string>();
      if (activeId) {
        const ancestor   = buildAncestorPath(activeId, edges);
        const descendant = buildDescendantPath(activeId, edges);
        pathNodes    = new Set([...ancestor.pathNodes,    ...descendant.pathNodes]);
        pathEdgeKeys = new Set([...ancestor.pathEdgeKeys, ...descendant.pathEdgeKeys]);
      }

      const onPath = (e: GraphEdge) => pathEdgeKeys.has(`${e.source}|${e.target}`);

      // Edges
      edgeG.selectAll<SVGPathElement, GraphEdge>("path")
        .attr("stroke",         e => activeId && onPath(e) ? EDGE_HIGHLIGHT : EDGE_COLOR)
        .attr("stroke-opacity", e => activeId ? (onPath(e) ? 0.9 : 0.08) : 0.55)
        .attr("stroke-width",   e => activeId && onPath(e) ? 1.5 : 1)
        .attr("marker-end",     e => activeId && onPath(e) ? "url(#dag-arrow-hl)" : "url(#dag-arrow)");
      // Raise ancestor-path edges above faded ones
      if (activeId) {
        edgeG.selectAll<SVGPathElement, GraphEdge>("path")
          .filter(e => onPath(e))
          .raise();
      }

      // Nodes
      nodeG.select<SVGRectElement>("rect")
        .attr("fill",         d => d.id === activeId ? BOX_FILL_SEL : BOX_FILL)
        .attr("stroke",       d => pathNodes.has(d.id) ? BOX_STROKE_SEL : (activeId ? "oklch(0.26 0 0)" : BOX_STROKE))
        .attr("stroke-width", d => pathNodes.has(d.id) ? 1.5 : 1);
    }

    // Apply initial selection highlight if a node is already selected
    if (sel) applyHighlight(sel);

    // interactions
    nodeG
      .on("click", (event, d) => { event.stopPropagation(); onNodeSelect(d); })
      .on("mouseenter", (event, d) => {
        const rect = containerRef.current!.getBoundingClientRect();
        setTooltip({ x: event.clientX - rect.left, y: event.clientY - rect.top, node: d });
        applyHighlight(d.id);
      })
      .on("mousemove", event => {
        const rect = containerRef.current!.getBoundingClientRect();
        setTooltip(prev =>
          prev ? { ...prev, x: event.clientX - rect.left, y: event.clientY - rect.top } : null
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
    const svg = d3.select(svgRef.current);

    // Re-collect edges from bound SVG data, then walk ancestor path
    const allEdges: GraphEdge[] = [];
    svg.selectAll<SVGPathElement, GraphEdge>("g.edges path").each(e => allEdges.push(e));

    let pathNodes    = new Set<string>();
    let pathEdgeKeys = new Set<string>();
    if (selectedNodeId) {
      const ancestor   = buildAncestorPath(selectedNodeId, allEdges);
      const descendant = buildDescendantPath(selectedNodeId, allEdges);
      pathNodes    = new Set([...ancestor.pathNodes,    ...descendant.pathNodes]);
      pathEdgeKeys = new Set([...ancestor.pathEdgeKeys, ...descendant.pathEdgeKeys]);
    }

    const onPath = (e: GraphEdge) => pathEdgeKeys.has(`${e.source}|${e.target}`);

    // Node rects
    svg.selectAll<SVGGElement, PositionedNode>("g.node")
      .select("rect")
      .attr("fill",         d => d.id === selectedNodeId ? BOX_FILL_SEL : BOX_FILL)
      .attr("stroke",       d => pathNodes.has(d.id) ? BOX_STROKE_SEL : (selectedNodeId ? "oklch(0.26 0 0)" : BOX_STROKE))
      .attr("stroke-width", d => pathNodes.has(d.id) ? 1.5 : 1);

    // Edges + arrowheads
    svg.selectAll<SVGPathElement, GraphEdge>("g.edges path")
      .attr("stroke",         e => selectedNodeId && onPath(e) ? EDGE_HIGHLIGHT : EDGE_COLOR)
      .attr("stroke-opacity", e => selectedNodeId ? (onPath(e) ? 0.9 : 0.08) : 0.55)
      .attr("stroke-width",   e => selectedNodeId && onPath(e) ? 1.5 : 1)
      .attr("marker-end",     e => selectedNodeId && onPath(e) ? "url(#dag-arrow-hl)" : "url(#dag-arrow)");
    // Raise ancestor-path edges above faded ones
    if (selectedNodeId) {
      svg.selectAll<SVGPathElement, GraphEdge>("g.edges path")
        .filter(e => onPath(e))
        .raise();
    }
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
            transform:
              containerRef.current &&
              tooltip.x > containerRef.current.offsetWidth - 320
                ? "translateX(-110%)"
                : undefined,
          }}
        >
          <p className="font-semibold text-foreground truncate">
            {tooltip.node.title || "Untitled"}
          </p>
          <p className="text-muted-foreground/70 truncate mt-0.5 font-mono text-[10px]">
            {tooltip.node.url}
          </p>
          <div className="flex gap-3 mt-2 text-muted-foreground/60">
            <span>depth {tooltip.node.depth}</span>
            <span>&#x2193;{tooltip.node.inDegree}</span>
            <span>&#x2191;{tooltip.node.outDegree}</span>
            <span className={tooltip.node.statusCode >= 400 ? "text-red-400" : "text-emerald-400"}>
              {tooltip.node.statusCode || "\u2014"}
            </span>
          </div>
        </div>
      )}

      <p className="absolute bottom-4 right-4 text-[10px] text-muted-foreground/40 select-none">
        Scroll to zoom &middot; Drag to pan &middot; Click node for details
      </p>
    </div>
  );
}
