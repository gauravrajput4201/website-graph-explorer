"use client";

import { BarChart2, History, Info, Layers, Settings } from "lucide-react";
import { NodePanel } from "@/components/graph/NodePanel";
import type { GraphData, GraphNode } from "@/types";

type Phase = "loading" | "done" | "error";

interface GraphSidebarProps {
  phase: Phase;
  graphData: GraphData | null;
  selectedNode: GraphNode | null;
  onNodeDeselect: () => void;
}

const NAV_ITEMS = [
  { icon: BarChart2, label: "Summary" },
  { icon: Layers,   label: "Legend"  },
  { icon: Info,     label: "Details" },
  { icon: History,  label: "History" },
] as const;

export function GraphSidebar({
  phase,
  graphData,
  selectedNode,
  onNodeDeselect,
}: GraphSidebarProps) {
  function exportData() {
    if (!graphData) return;
    const blob = new Blob([JSON.stringify(graphData, null, 2)], {
      type: "application/json",
    });
    const href = URL.createObjectURL(blob);
    const anchor = Object.assign(document.createElement("a"), {
      href,
      download: `${graphData.meta.domain}-graph.json`,
    });
    anchor.click();
    URL.revokeObjectURL(href);
  }

  return (
    <aside className="w-56 shrink-0 border-l border-border bg-card flex flex-col">
      <div className="px-5 py-4 border-b border-border">
        <p className="text-sm font-semibold text-foreground">Graph Inspector</p>
        <p className="text-[11px] text-muted-foreground/70 mt-0.5">Live Domain Analysis</p>
      </div>

      {selectedNode ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <NodePanel node={selectedNode} onClose={onNodeDeselect} />
        </div>
      ) : (
        <nav className="flex-1 p-2 space-y-0.5" aria-label="Graph inspector navigation">
          {NAV_ITEMS.map(({ icon: Icon, label }) => (
            <button
              key={label}
              disabled={phase === "loading"}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors disabled:opacity-35 disabled:cursor-not-allowed text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>
      )}

      <div className="p-3 border-t border-border space-y-3">
        {phase === "done" && graphData && (
          <button
            onClick={exportData}
            className="w-full py-2 rounded-lg border border-border text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            Export Data
          </button>
        )}
        <div className="flex items-center justify-between text-muted-foreground/40">
          <Settings className="w-3.5 h-3.5 hover:text-muted-foreground cursor-pointer transition-colors" />
          <span className="text-[10px] font-mono">v1.0</span>
        </div>
      </div>
    </aside>
  );
}
