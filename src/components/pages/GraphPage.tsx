"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Globe,
  RefreshCw,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ForceGraph } from "@/components/graph/ForceGraph";
import { CrawlPanel, type LogEntry } from "@/components/graph/CrawlPanel";
import { GraphSidebar } from "@/components/graph/GraphSidebar";
import { useCrawlStore } from "@/store/crawlStore";
import { hms } from "@/lib/crawlUtils";
import type { BlockedReason } from "@/lib/crawler";
import type { GraphData, GraphNode } from "@/types";

type Phase = "loading" | "done" | "error";

function parseDomain(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

function phaseDotClass(phase: Phase): string {
  if (phase === "loading") return "bg-amber-400 animate-pulse";
  if (phase === "done") return "bg-emerald-400";
  return "bg-red-400";
}

function pathFromUrl(raw: string): string {
  try { return new URL(raw).pathname || "/"; } catch { return raw; }
}

export default function GraphPage() {
  const router = useRouter();
  const { url, depth, maxPages, respectRobots } = useCrawlStore();

  const [phase, setPhase] = useState<Phase>("loading");
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [crawlLog, setCrawlLog] = useState<LogEntry[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const domain = url ? parseDomain(url) : "";

  const startCrawl = useCallback(async () => {
    setPhase("loading");
    setErrorMsg("");
    setSelectedNode(null);
    setCrawlLog([]);

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const { signal } = ctrl;
    const timer = setTimeout(() => ctrl.abort(), 180_000);

    try {
      const res = await fetch("/api/crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, depth, maxPages, respectRobots }),
        signal,
      });
      clearTimeout(timer);
      if (signal.aborted) return;

      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        throw new Error((json as { message?: string }).message ?? "Crawl failed");
      }

      // Read SSE stream
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) { reader.cancel(); return; }

        buffer += decoder.decode(value, { stream: true });

        // SSE events are separated by double newlines
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith("data: ")) continue;
          const event = JSON.parse(line.slice(6)) as {
            type: "log" | "done" | "error";
            url?: string;
            status?: number;
            blocked?: true;
            blockedReason?: BlockedReason;
            data?: GraphData;
            message?: string;
          };

          if (event.type === "log" && event.url != null && event.status != null) {
            const entry: LogEntry = {
              id: Date.now() + Math.random(),
              time: hms(),
              status: event.status,
              path: pathFromUrl(event.url),
              ...(event.blocked && { blocked: true, blockedReason: event.blockedReason }),
            };
            setCrawlLog((prev) => [...prev.slice(-99), entry]);
          } else if (event.type === "done" && event.data) {
            setGraphData(event.data);
            setPhase("done");
          } else if (event.type === "error") {
            throw new Error(event.message ?? "Crawl failed");
          }
        }
      }
    } catch (err) {
      clearTimeout(timer);
      if (signal.aborted) return;
      setErrorMsg(
        err instanceof Error && err.name === "AbortError"
          ? "Crawl timed out. Try reducing depth or max pages."
          : err instanceof Error
          ? err.message
          : "Failed to crawl the website.",
      );
      setPhase("error");
    }
  }, [url, depth, maxPages, respectRobots]);

  useEffect(() => {
    if (!url) { router.replace("/"); return; }
    startCrawl();
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-background">
      <GraphHeader
        url={url}
        phase={phase}
        graphData={graphData}
        dotClass={phaseDotClass(phase)}
        onBack={() => router.push("/")}
        onStop={() => abortRef.current?.abort()}
      />

      <div className="flex flex-1 min-h-0">
        <div className="flex-1 flex flex-col relative overflow-hidden">
          {phase === "loading" && (
            <CrawlPanel
              domain={domain}
              maxPages={maxPages}
              logEntries={crawlLog}
            />
          )}
          {phase === "error" && (
            <CrawlError
              message={errorMsg}
              onBack={() => router.push("/")}
              onRetry={startCrawl}
            />
          )}
          {phase === "done" && graphData && (
            <ForceGraph
              data={graphData}
              selectedNodeId={selectedNode?.id ?? null}
              onNodeSelect={setSelectedNode}
            />
          )}
        </div>

        <GraphSidebar
          phase={phase}
          graphData={graphData}
          selectedNode={selectedNode}
          onNodeDeselect={() => setSelectedNode(null)}
        />
      </div>
    </div>
  );
}

// ─── sub-components ───────────────────────────────────────────────────────────

interface GraphHeaderProps {
  url: string;
  phase: Phase;
  graphData: GraphData | null;
  dotClass: string;
  onBack: () => void;
  onStop: () => void;
}

function GraphHeader({ url, phase, graphData, dotClass, onBack, onStop }: GraphHeaderProps) {
  return (
    <header className="shrink-0 h-14 flex items-center gap-3 px-4 border-b border-border bg-card">
      <button
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
        aria-label="Go back"
      >
        <ArrowLeft className="w-4 h-4" />
      </button>

      <span className="text-sm font-semibold text-foreground shrink-0">
        Website Graph Explorer
      </span>
      <div className="w-px h-4 bg-border shrink-0" />

      <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border bg-background/50 min-w-0">
        <Globe className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
        <span className="text-xs font-mono text-muted-foreground truncate flex-1">{url}</span>
        {phase === "loading"
          ? <RefreshCw className="w-3 h-3 text-primary animate-spin shrink-0" />
          : <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
        }
      </div>

      {phase === "loading" && (
        <button
          onClick={onStop}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 transition-colors text-xs font-medium shrink-0"
        >
          <Square className="w-3 h-3 fill-current" />
          Stop
        </button>
      )}

      {phase === "done" && graphData && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
          <span>
            <span className="text-foreground font-semibold">{graphData.meta.pageCount}</span> pages
          </span>
          <span className="w-px h-3 bg-border" />
          <span>
            <span className="text-foreground font-semibold">{graphData.edges.length}</span> links
          </span>
        </div>
      )}
    </header>
  );
}

interface CrawlErrorProps {
  message: string;
  onBack: () => void;
  onRetry: () => void;
}

function CrawlError({ message, onBack, onRetry }: CrawlErrorProps) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-5">
      <div className="w-14 h-14 rounded-full border border-red-500/20 bg-red-500/5 flex items-center justify-center">
        <AlertCircle className="w-6 h-6 text-red-400" />
      </div>
      <div className="text-center space-y-1.5">
        <p className="text-sm font-semibold text-foreground">Crawl Failed</p>
        <p className="text-xs text-muted-foreground max-w-xs leading-relaxed">{message}</p>
      </div>
      <div className="flex gap-3">
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="w-3.5 h-3.5" /> Go Back
        </Button>
        <Button size="sm" onClick={onRetry} className="bg-primary hover:bg-accent text-primary-foreground">
          <RefreshCw className="w-3.5 h-3.5" /> Try Again
        </Button>
      </div>
    </div>
  );
}
