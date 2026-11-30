"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Globe,
  Network,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ForceGraph } from "@/components/graph/ForceGraph";
import { CrawlPanel, type LogEntry } from "@/components/graph/CrawlPanel";
import { GraphSidebar } from "@/components/graph/GraphSidebar";
import { useCrawlStore } from "@/store/crawlStore";
import { hms } from "@/lib/crawlUtils";
import type { BlockedReason } from "@/lib/crawler";
import type { GraphData, GraphNode, LinkKind } from "@/types";

type Phase = "loading" | "done" | "error";

/**
 * Client-side safety net. The server stops at 5 minutes and still returns
 * partial results, so this only fires if the stream itself hangs.
 */
const CLIENT_TIMEOUT_MS = 5 * 60_000 + 30_000;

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
  const { url, depth, maxPages, respectRobots, setUrl } = useCrawlStore();

  const [phase, setPhase] = useState<Phase>("loading");
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [isStopped, setIsStopped] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [crawlLog, setCrawlLog] = useState<LogEntry[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const domain = url ? parseDomain(url) : "";

  const startCrawl = useCallback(async (overrideUrl?: string) => {
    const crawlUrl = overrideUrl ?? url;
    setPhase("loading");
    setErrorMsg("");
    setIsStopped(false);
    setTimedOut(false);
    setSelectedNode(null);
    setCrawlLog([]);

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const { signal } = ctrl;
    let clientTimedOut = false;
    // Covers the whole stream, not just the initial response headers.
    const timer = setTimeout(() => { clientTimedOut = true; ctrl.abort(); }, CLIENT_TIMEOUT_MS);

    try {
      const res = await fetch("/api/crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: crawlUrl, depth, maxPages, respectRobots }),
        signal,
      });
      if (signal.aborted) return;

      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        throw new Error((json as { message?: string }).message ?? "Crawl failed");
      }

      // Read SSE stream
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) {
          reader.cancel().catch(() => {});
          if (clientTimedOut) throw new Error("Crawl timed out. Try reducing depth or max pages.");
          return;
        }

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
            kind?: LinkKind;
            blocked?: true;
            blockedReason?: BlockedReason;
            data?: GraphData;
            message?: string;
            timedOut?: boolean;
          };

          if (event.type === "log" && event.url != null && event.status != null) {
            const entry: LogEntry = {
              id: Date.now() + Math.random(),
              time: hms(),
              status: event.status,
              // pages show their path; other links (external, files) show the full URL
              path: event.kind ? event.url : pathFromUrl(event.url),
              ...(event.kind && { kind: event.kind }),
              ...(event.blocked && { blocked: true, blockedReason: event.blockedReason }),
            };
            setCrawlLog((prev) => [...prev.slice(-99), entry]);
          } else if (event.type === "done" && event.data) {
            if (event.timedOut) setTimedOut(true);
            finished = true;
            setGraphData(event.data);
            setPhase("done");
          } else if (event.type === "error") {
            throw new Error(event.message ?? "Crawl failed");
          }
        }
      }

      // Server closed the stream without a result (crash, proxy cut-off, …).
      if (!finished && !signal.aborted) {
        throw new Error("Connection to the crawler was lost. Please try again.");
      }
    } catch (err) {
      // Stopped by the user or superseded by a new crawl — not an error.
      if (signal.aborted && !clientTimedOut) return;
      setErrorMsg(
        clientTimedOut
          ? "Crawl timed out. Try reducing depth or max pages."
          : err instanceof Error
          ? err.message
          : "Failed to crawl the website.",
      );
      setPhase("error");
    } finally {
      clearTimeout(timer);
    }
  }, [url, depth, maxPages, respectRobots]);

  useEffect(() => {
    if (!url) { router.replace("/"); return; }
    // Kicks off the external crawl request on mount. The state resets inside
    // startCrawl are no-ops here (initial state already matches).
    // eslint-disable-next-line react-hooks/set-state-in-effect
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
        onStop={() => {
          abortRef.current?.abort();
          setIsStopped(true);
          setErrorMsg("Crawl was stopped.");
          setPhase("error");
        }}
        onNewCrawl={(newUrl) => {
          setUrl(newUrl);
          startCrawl(newUrl);
        }}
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
              isStopped={isStopped}
              currentUrl={url}
              onBack={() => router.push("/")}
              onRetry={(newUrl) => {
                setUrl(newUrl);
                startCrawl(newUrl);
              }}
            />
          )}
          {phase === "done" && graphData && (
            <>
              {timedOut && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-400 shadow-sm">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  Crawl hit the 5-minute limit — showing partial results.
                </div>
              )}
              <ForceGraph
                data={graphData}
                selectedNodeId={selectedNode?.id ?? null}
                onNodeSelect={setSelectedNode}
              />
            </>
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
  onNewCrawl: (url: string) => void;
}

function GraphHeader({ url, phase, graphData, dotClass, onBack, onStop, onNewCrawl }: GraphHeaderProps) {
  const [urlInput, setUrlInput] = useState(url);

  function handleSubmit() {
    const trimmed = urlInput.trim();
    if (trimmed) onNewCrawl(trimmed);
  }

  return (
    <header className="shrink-0 h-14 flex items-center gap-2.5 px-4 border-b border-border bg-card">
      {/* Back */}
      <Button
        variant="ghost"
        size="icon"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground h-8 w-8 shrink-0"
        aria-label="Go back"
      >
        <ArrowLeft className="w-4 h-4" />
      </Button>

      {/* Brand */}
      <div className="flex items-center gap-2 shrink-0">
        <Network className="w-4 h-4 text-primary" />
        <span className="text-sm font-semibold text-foreground">Graph Explorer</span>
      </div>

      <div className="w-px h-4 bg-border mx-0.5 shrink-0" />

      {/* URL chip — editable when done */}
      {phase === "done" ? (
        <div className="group flex-1 flex items-center gap-2.5 px-4 py-2 rounded-xl border border-border bg-card min-w-0 focus-within:border-ring transition-colors">
          <Globe className="w-3.5 h-3.5 text-muted-foreground/50 group-focus-within:text-primary shrink-0 transition-colors" />
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
            placeholder="Enter URL to crawl..."
            className="flex-1 bg-transparent text-xs font-mono text-muted-foreground outline-none placeholder:text-muted-foreground/40 min-w-0"
          />
          <button
            onClick={handleSubmit}
            disabled={!urlInput.trim()}
            className="text-muted-foreground/40 hover:text-primary transition-colors disabled:opacity-30 shrink-0"
            aria-label="Crawl again"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex-1 flex items-center gap-2.5 px-4 py-2 rounded-xl border border-border bg-card min-w-0">
          <Globe className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
          <span className="text-xs font-mono text-muted-foreground truncate flex-1">{url}</span>
          {phase === "loading"
            ? <RefreshCw className="w-3 h-3 text-blue-400 animate-spin shrink-0" />
            : <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
          }
        </div>
      )}

      {/* Stats chip */}
      {phase === "done" && graphData && (
        <div className="flex items-center gap-2 px-4 py-2 rounded-xl border border-border bg-card text-xs font-medium text-muted-foreground shrink-0">
          <span><span className="text-foreground">{graphData.meta.pageCount}</span> pages</span>
          <span className="w-px h-3 bg-border" />
          <span><span className="text-foreground">{graphData.edges.length}</span> links</span>
        </div>
      )}

      {/* Stop chip */}
      {phase === "loading" && (
        <button
          onClick={onStop}
          className="flex items-center gap-2 px-4 py-2 rounded-xl border border-red-500/20 bg-red-500/5 text-red-400 hover:bg-red-500/10 transition-all text-xs font-medium shrink-0"
        >
          <Square className="w-3 h-3 fill-current" />
          Stop
        </button>
      )}
    </header>
  );
}

interface CrawlErrorProps {
  message: string;
  isStopped: boolean;
  currentUrl: string;
  onBack: () => void;
  onRetry: (url: string) => void;
}

function CrawlError({ message, isStopped, currentUrl, onBack, onRetry }: CrawlErrorProps) {
  const [inputUrl, setInputUrl] = useState(currentUrl);

  function handleRetry() {
    const trimmed = inputUrl.trim();
    if (trimmed) onRetry(trimmed);
  }

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-8 px-6">
      {/* Icon */}
      <div className={`w-20 h-20 rounded-full flex items-center justify-center ${
        isStopped
          ? "border border-amber-500/20 bg-amber-500/5"
          : "border border-red-500/20 bg-red-500/5"
      }`}>
        {isStopped
          ? <Square className="w-8 h-8 text-amber-400" />
          : <AlertCircle className="w-8 h-8 text-red-400" />
        }
      </div>

      {/* Message */}
      <div className="text-center space-y-2 max-w-sm">
        <p className="text-2xl font-semibold text-foreground">
          {isStopped ? "Crawl Stopped" : "Crawl Failed"}
        </p>
        <p className="text-sm text-muted-foreground leading-relaxed">{message}</p>
      </div>

      {/* URL input */}
      <div className="w-full max-w-md space-y-3">
        <div className="group flex items-center gap-3 px-4 py-3 rounded-xl border border-border bg-card focus-within:border-ring transition-colors">
          <Globe className="w-4 h-4 text-muted-foreground/50 group-focus-within:text-primary shrink-0 transition-colors" />
          <input
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleRetry()}
            placeholder="https://example.com"
            className="flex-1 bg-transparent text-sm font-mono text-foreground placeholder:text-muted-foreground/40 outline-none min-w-0"
          />
          {inputUrl !== currentUrl && (
            <button
              onClick={() => setInputUrl(currentUrl)}
              className="text-muted-foreground/40 hover:text-muted-foreground transition-colors shrink-0"
              aria-label="Reset URL"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex gap-3">
          <Button
            variant="outline"
            className="flex-1 h-11 rounded-xl text-sm font-medium"
            onClick={onBack}
          >
            <ArrowLeft className="w-4 h-4" />
            Go Back
          </Button>
          <Button
            className="flex-1 h-11 rounded-xl text-sm font-semibold bg-primary hover:bg-primary/90 text-primary-foreground"
            onClick={handleRetry}
            disabled={!inputUrl.trim()}
          >
            <RefreshCw className="w-4 h-4" />
            Crawl Again
          </Button>
        </div>
      </div>
    </div>
  );
}
