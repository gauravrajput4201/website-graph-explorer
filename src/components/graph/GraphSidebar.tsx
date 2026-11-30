"use client";

import { useState } from "react";
import { BarChart2, Download, ExternalLink, Layers, Network } from "lucide-react";
import { NodePanel } from "@/components/graph/NodePanel";
import type { GraphData, GraphNode, LinkKind } from "@/types";
import { nodeKind, KIND_LABEL } from "@/lib/crawlUtils";

type Phase = "loading" | "done" | "error";
type Tab = "summary" | "pages";

interface GraphSidebarProps {
  phase: Phase;
  graphData: GraphData | null;
  selectedNode: GraphNode | null;
  onNodeDeselect: () => void;
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

export function GraphSidebar({ phase, graphData, selectedNode, onNodeDeselect }: GraphSidebarProps) {
  const [tab, setTab] = useState<Tab>("summary");

  function exportData() {
    if (!graphData) return;
    const blob = new Blob([JSON.stringify(graphData, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const anchor = Object.assign(document.createElement("a"), {
      href,
      download: `${graphData.meta.domain}-graph.json`,
    });
    anchor.click();
    URL.revokeObjectURL(href);
  }

  const nodes = graphData?.nodes ?? [];
  const edges = graphData?.edges ?? [];

  const statusGroups = nodes.reduce<Record<string, number>>((acc, n) => {
    const bucket =
      n.statusCode < 0 ? "na"
      : n.statusCode === 0 ? "unknown"
      : n.statusCode >= 500 ? "5xx"
      : n.statusCode >= 400 ? "4xx"
      : "2xx";
    acc[bucket] = (acc[bucket] ?? 0) + 1;
    return acc;
  }, {});

  const avgLinks = nodes.length ? (edges.length / nodes.length).toFixed(1) : "—";
  const topPages = nodes
    .filter((n) => nodeKind(n) === "page")
    .sort((a, b) => b.inDegree - a.inDegree)
    .slice(0, 10);

  const kindCounts = nodes.reduce<Partial<Record<LinkKind, number>>>((acc, n) => {
    const k = nodeKind(n);
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <aside className="w-60 shrink-0 border-l border-border bg-card flex flex-col">
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-border">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <Network className="w-3.5 h-3.5 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground leading-none">Graph Inspector</p>
            {graphData ? (
              <p className="text-[10px] text-muted-foreground/60 mt-0.5 truncate font-mono">{graphData.meta.domain}</p>
            ) : (
              <p className="text-[10px] text-muted-foreground/40 mt-0.5">Awaiting crawl…</p>
            )}
          </div>
        </div>
      </div>

      {selectedNode ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <NodePanel node={selectedNode} onClose={onNodeDeselect} />
        </div>
      ) : (
        <>
          {/* Tabs */}
          <div className="flex border-b border-border px-2 pt-2 gap-1">
            {(["summary", "pages"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                disabled={phase !== "done"}
                className={`flex-1 flex items-center justify-center gap-1.5 pb-2 text-[11px] font-medium capitalize transition-colors border-b-2 -mb-px disabled:opacity-25 disabled:cursor-not-allowed ${
                  tab === t
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t === "summary"
                  ? <BarChart2 className="w-3 h-3" />
                  : <Layers className="w-3 h-3" />}
                {t}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto">
            {/* Loading state */}
            {phase === "loading" && (
              <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-4">
                <div className="w-8 h-8 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
                <p className="text-xs text-muted-foreground/50">Crawling pages…</p>
              </div>
            )}

            {/* Error state */}
            {phase === "error" && (
              <div className="flex items-center justify-center h-full px-4">
                <p className="text-xs text-muted-foreground/40 text-center">No data to display</p>
              </div>
            )}

            {/* Summary tab */}
            {phase === "done" && graphData && tab === "summary" && (
              <div className="p-3 space-y-4">
                {/* Stat cards */}
                <div className="grid grid-cols-2 gap-2">
                  <StatCard label="Pages" value={graphData.meta.pageCount} />
                  <StatCard label="Links" value={edges.length} />
                  <StatCard label="Avg links" value={avgLinks} />
                  <StatCard label="Crawled" value={formatTime(graphData.meta.crawledAt)} small />
                </div>

                {/* Status breakdown */}
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40 mb-2">Response status</p>
                  <div className="space-y-2">
                    {statusGroups["2xx"] != null && (
                      <StatusBar label="2xx OK" count={statusGroups["2xx"]} total={nodes.length} color="bg-emerald-400" />
                    )}
                    {statusGroups["4xx"] != null && (
                      <StatusBar label="4xx Error" count={statusGroups["4xx"]} total={nodes.length} color="bg-red-400" />
                    )}
                    {statusGroups["5xx"] != null && (
                      <StatusBar label="5xx Error" count={statusGroups["5xx"]} total={nodes.length} color="bg-red-400" />
                    )}
                    {statusGroups["unknown"] != null && (
                      <StatusBar label="Failed (no response)" count={statusGroups["unknown"]} total={nodes.length} color="bg-red-400" />
                    )}
                    {statusGroups["na"] != null && (
                      <StatusBar label="No HTTP status (email / phone)" count={statusGroups["na"]} total={nodes.length} color="bg-muted-foreground/40" />
                    )}
                  </div>
                </div>

                {/* Link types */}
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40 mb-2">Link types</p>
                  <div className="space-y-2">
                    {(["page", "external", "file", "email", "phone"] as const).map((k) =>
                      kindCounts[k] != null ? (
                        <StatusBar key={k} label={KIND_LABEL[k]} count={kindCounts[k]!} total={nodes.length} color="bg-primary/50" />
                      ) : null,
                    )}
                  </div>
                </div>

                {/* Depth distribution */}
                <DepthDist nodes={nodes} />
              </div>
            )}

            {/* Pages tab */}
            {phase === "done" && graphData && tab === "pages" && (
              <div className="p-3">
                <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40 mb-2.5">Top by inbound links</p>
                <div className="space-y-1">
                  {topPages.map((n) => (
                    <TopPageRow key={n.id} node={n} maxDegree={topPages[0]?.inDegree ?? 1} />
                  ))}
                  {topPages.length === 0 && (
                    <p className="text-xs text-muted-foreground/40 text-center py-6">No pages found</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Footer */}
      <div className="p-3 border-t border-border">
        {phase === "done" && graphData ? (
          <button
            onClick={exportData}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-border text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
        ) : (
          <div className="flex justify-end">
            <span className="text-[10px] font-mono text-muted-foreground/25">v1.0</span>
          </div>
        )}
      </div>
    </aside>
  );
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function StatCard({ label, value, small }: { label: string; value: string | number; small?: boolean }) {
  return (
    <div className="bg-muted/30 rounded-xl p-2.5 flex flex-col gap-0.5">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40">{label}</p>
      <p className={`font-semibold text-foreground leading-none mt-1 ${small ? "text-xs" : "text-lg"}`}>{value}</p>
    </div>
  );
}

function StatusBar({ label, count, total, color }: { label: string; count: number; total: number; color: string }) {
  const pct = total > 0 ? (count / total) * 100 : 0;
  return (
    <div>
      <div className="flex justify-between text-[10px] text-muted-foreground/50 mb-1">
        <span>{label}</span>
        <span className="font-mono">{count}</span>
      </div>
      <div className="h-1 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function DepthDist({ nodes }: { nodes: GraphData["nodes"] }) {
  const dist: Record<number, number> = {};
  for (const n of nodes) dist[n.depth] = (dist[n.depth] ?? 0) + 1;
  const entries = Object.entries(dist).sort((a, b) => Number(a[0]) - Number(b[0]));
  const max = Math.max(...Object.values(dist));
  if (entries.length === 0) return null;
  return (
    <div>
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40 mb-2">Depth distribution</p>
      <div className="space-y-2">
        {entries.map(([d, count]) => (
          <div key={d} className="flex items-center gap-2">
            <span className="text-[10px] text-muted-foreground/40 w-12 shrink-0">depth {d}</span>
            <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
              <div className="h-full bg-primary/50 rounded-full" style={{ width: `${(count / max) * 100}%` }} />
            </div>
            <span className="text-[10px] font-mono text-muted-foreground/40 w-4 text-right shrink-0">{count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TopPageRow({ node, maxDegree }: { node: GraphNode; maxDegree: number }) {
  const pct = maxDegree > 0 ? (node.inDegree / maxDegree) * 100 : 0;
  const path = (() => { try { return new URL(node.url).pathname || "/"; } catch { return node.url; } })();
  return (
    <a
      href={node.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex flex-col gap-1.5 px-2 py-2 rounded-lg hover:bg-muted/40 transition-colors"
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] text-foreground font-medium truncate flex-1">{path}</span>
        <span className="text-[10px] font-mono text-muted-foreground/40 shrink-0 flex items-center gap-0.5">
          {node.inDegree}
          <ExternalLink className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60 transition-opacity ml-0.5" />
        </span>
      </div>
      <div className="h-0.5 bg-muted rounded-full overflow-hidden">
        <div className="h-full bg-primary/40 rounded-full" style={{ width: `${pct}%` }} />
      </div>
    </a>
  );
}
