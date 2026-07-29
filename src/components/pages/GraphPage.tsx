"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  BarChart2,
  Check,
  Copy,
  ExternalLink,
  Globe,
  History,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  Settings,
  Square,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ForceGraph } from "@/components/graph/ForceGraph";
import { useCrawlStore } from "@/store/crawlStore";
import type { GraphData, GraphNode } from "@/types";

type Phase = "loading" | "done" | "error";

interface LogEntry {
  id: number;
  time: string;
  status: number;
  path: string;
}

const SAMPLE_PATHS = [
  "/", "/about", "/contact", "/blog", "/docs", "/services", "/privacy",
  "/terms", "/faq", "/pricing", "/features", "/team", "/login", "/signup",
  "/blog/getting-started", "/blog/new-features", "/docs/api-reference",
  "/docs/quick-start", "/support", "/careers", "/products", "/solutions",
  "/enterprise", "/changelog", "/roadmap", "/api/v1/users", "/community",
  "/press", "/docs/authentication", "/docs/webhooks", "/blog/tutorial",
  "/newsletter", "/partners", "/case-studies", "/status", "/releases",
];

function weightedStatus(): number {
  const r = Math.random();
  if (r < 0.75) return 200;
  if (r < 0.85) return 301;
  if (r < 0.94) return 404;
  return 500;
}

function statusColor(s: number) {
  if (s < 300) return "text-emerald-400";
  if (s < 400) return "text-amber-400";
  return "text-red-400";
}

function statusIcon(s: number) {
  if (s < 300) return "✓";
  if (s < 400) return "→";
  return "✗";
}

function hms() {
  return new Date().toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// ─── crawl status panel ───────────────────────────────────────────────────────

function CrawlPanel({
  domain,
  depth,
  maxPages,
}: {
  domain: string;
  depth: number;
  maxPages: number;
}) {
  const estimatedSecs = Math.min(maxPages * 2.5, 180);
  const tau = estimatedSecs * 0.4;

  const [progress, setProgress] = useState(0);
  const [timeLeft, setTimeLeft] = useState(Math.floor(estimatedSecs));
  const [pages, setPages] = useState(0);
  const [links, setLinks] = useState(0);
  const [redirects, setRedirects] = useState(0);
  const [errors, setErrors] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);

  const logRef = useRef<HTMLDivElement>(null);
  const startRef = useRef(Date.now());

  useEffect(() => {
    const tick = setInterval(() => {
      const elapsed = (Date.now() - startRef.current) / 1000;
      const p = (1 - Math.exp(-elapsed / tau)) * 92;
      setProgress(Math.min(p, 92));
      setTimeLeft(Math.max(0, Math.floor(estimatedSecs - elapsed)));
    }, 400);
    return () => clearInterval(tick);
  }, [tau, estimatedSecs]);

  useEffect(() => {
    let mounted = true;
    const paths = [...SAMPLE_PATHS].sort(() => Math.random() - 0.5);
    const max = Math.min(maxPages, paths.length);
    let idx = 0;

    const next = () => {
      if (!mounted || idx >= max) return;
      const delay = 650 + Math.random() * 750;
      setTimeout(() => {
        if (!mounted) return;
        const status = weightedStatus();
        setLog((prev) => [
          ...prev.slice(-49),
          { id: idx, time: hms(), status, path: paths[idx % paths.length] },
        ]);
        setPages(idx + 1);
        setLinks((l) => l + (status < 400 ? Math.floor(Math.random() * 5) + 1 : 0));
        if (status >= 300 && status < 400) setRedirects((r) => r + 1);
        if (status >= 400) setErrors((e) => e + 1);
        idx++;
        next();
      }, delay);
    };

    next();
    return () => { mounted = false; };
  }, [maxPages]);

  useEffect(() => {
    if (logRef.current)
      logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const timeStr =
    timeLeft > 60
      ? `~${Math.floor(timeLeft / 60)}m ${timeLeft % 60}s remaining`
      : timeLeft > 0
      ? `~${timeLeft}s remaining`
      : "Finishing up…";

  return (
    <div className="flex-1 overflow-y-auto flex items-center justify-center py-10 px-6">
      <div className="w-full max-w-2xl rounded-2xl border border-border bg-card/40 p-8 space-y-8">
        <div className="text-center space-y-2">
          <h2 className="text-3xl font-bold text-foreground">{domain}</h2>
          <p className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground/60 font-medium">
            Active Analysis in Progress
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              Crawling Status:{" "}
              <span className="text-foreground font-medium">
                {Math.round(progress)}% Complete
              </span>
            </span>
            <span className="text-muted-foreground/50">{timeStr}</span>
          </div>
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-500 ease-out shadow-[0_0_12px_rgba(59,130,246,0.4)]"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3">
          {[
            { label: "Pages Visited", value: pages },
            { label: "Links Found",   value: links },
            { label: "Redirects",     value: redirects },
            { label: "Errors",        value: errors },
          ].map(({ label, value }) => (
            <div key={label} className="bg-card border border-border rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-foreground">{value}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">
                {label}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-border overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-2.5 bg-muted/20 border-b border-border">
            <div className="flex gap-1.5">
              <div className="w-2.5 h-2.5 rounded-full bg-red-500/60" />
              <div className="w-2.5 h-2.5 rounded-full bg-amber-500/60" />
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/60" />
            </div>
            <span className="ml-2 text-xs text-muted-foreground/70 font-mono">live_crawler.log</span>
            <span className="ml-auto text-[10px] text-muted-foreground/40 font-mono">UTF-8</span>
          </div>
          <div
            ref={logRef}
            className="h-44 overflow-y-auto p-4 font-mono text-xs space-y-1.5 bg-background/40"
          >
            {log.length === 0 ? (
              <span className="text-muted-foreground/40 italic">Initializing crawler…</span>
            ) : (
              log.map((e) => (
                <div key={e.id} className="flex items-center gap-3">
                  <span className="text-muted-foreground/40 shrink-0 tabular-nums w-16">{e.time}</span>
                  <span className={`font-bold shrink-0 w-8 ${statusColor(e.status)}`}>{e.status}</span>
                  <span className="text-muted-foreground/60 shrink-0">GET</span>
                  <span className="text-foreground/80 flex-1 truncate">{e.path}</span>
                  <span className={`shrink-0 ${statusColor(e.status)}`}>{statusIcon(e.status)}</span>
                </div>
              ))
            )}
            {log.length > 0 && (
              <div className="flex items-center gap-2 text-muted-foreground/40">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                <span>Requesting node cluster assets…</span>
              </div>
            )}
          </div>
        </div>

        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground/40">
          <Info className="w-3.5 h-3.5 shrink-0" />
          You can browse already discovered nodes in the background while the crawler is active.
        </p>
      </div>
    </div>
  );
}

// ─── node detail panel ────────────────────────────────────────────────────────

function NodePanel({ node, onClose }: { node: GraphNode; onClose: () => void }) {
  const [copied, setCopied] = useState(false);

  function copyUrl() {
    navigator.clipboard.writeText(node.url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <>
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-border">
        <span className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
          Node Details
        </span>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground/50 mb-1">Title</p>
          <p className="text-xs font-medium text-foreground leading-snug">{node.title || "Untitled"}</p>
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground/50 mb-1">URL</p>
          <div className="flex items-start gap-1.5">
            <p className="text-[11px] text-muted-foreground break-all leading-relaxed flex-1">{node.url}</p>
            <button onClick={copyUrl} className="shrink-0 mt-0.5 text-muted-foreground/50 hover:text-muted-foreground transition-colors">
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: "Status", value: node.statusCode === 0 ? "—" : String(node.statusCode), className: node.statusCode >= 400 ? "text-red-400" : node.statusCode === 0 ? "text-muted-foreground" : "text-emerald-400" },
            { label: "Depth",     value: String(node.depth),     className: "text-foreground" },
            { label: "Links In",  value: String(node.inDegree),  className: "text-foreground" },
            { label: "Links Out", value: String(node.outDegree), className: "text-foreground" },
          ].map(({ label, value, className }) => (
            <div key={label} className="bg-muted/30 rounded-lg p-2.5">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground/50 mb-0.5">{label}</p>
              <p className={`text-sm font-semibold ${className}`}>{value}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="p-3 border-t border-border">
        <a
          href={node.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 w-full py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-accent transition-colors"
        >
          Open Page
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </>
  );
}

// ─── graph inspector sidebar ──────────────────────────────────────────────────

const SIDEBAR_NAV = [
  { icon: BarChart2, label: "Summary" },
  { icon: Layers,   label: "Legend"  },
  { icon: Info,     label: "Details" },
  { icon: History,  label: "History" },
] as const;

function GraphSidebar({
  phase,
  graphData,
  selectedNode,
  onNodeDeselect,
}: {
  phase: Phase;
  graphData: GraphData | null;
  selectedNode: GraphNode | null;
  onNodeDeselect: () => void;
}) {
  function exportData() {
    if (!graphData) return;
    const blob = new Blob([JSON.stringify(graphData, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), {
      href,
      download: `${graphData.meta.domain}-graph.json`,
    });
    a.click();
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
        <nav className="flex-1 p-2 space-y-0.5">
          {SIDEBAR_NAV.map(({ icon: Icon, label }) => (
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

// ─── page ─────────────────────────────────────────────────────────────────────

export default function GraphPage() {
  const router = useRouter();
  const { url, depth, maxPages, respectRobots } = useCrawlStore();

  const [phase, setPhase] = useState<Phase>("loading");
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const domain = url
    ? (() => { try { return new URL(url).hostname; } catch { return url; } })()
    : "";

  const startCrawl = useCallback(async () => {
    setPhase("loading");
    setErrorMsg("");
    setSelectedNode(null);

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const { signal } = ctrl; // capture signal so the closure checks the right one
    const timer = setTimeout(() => ctrl.abort(), 180_000);

    try {
      const res = await fetch("/api/crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, depth, maxPages, respectRobots }),
        signal,
      });
      clearTimeout(timer);
      if (signal.aborted) return; // stale call (e.g. React StrictMode double-invoke)

      const json = await res.json();
      if (!json.success) throw new Error(json.message || "Crawl failed");

      setGraphData(json.data as GraphData);
      setPhase("done");
    } catch (err) {
      clearTimeout(timer);
      if (signal.aborted) return; // this crawl was cancelled — don't show error
      setErrorMsg(
        err instanceof Error && err.name === "AbortError"
          ? "Crawl timed out. Try reducing depth or max pages."
          : err instanceof Error
          ? err.message
          : "Failed to crawl the website."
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

  const dotCls =
    phase === "loading" ? "bg-amber-400 animate-pulse"
    : phase === "done"  ? "bg-emerald-400"
    : "bg-red-400";

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-background">

      {/* header */}
      <header className="shrink-0 h-14 flex items-center gap-3 px-4 border-b border-border bg-card">
        <button
          onClick={() => router.push("/")}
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
            : <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`} />
          }
        </div>

        {phase === "loading" && (
          <button
            onClick={() => abortRef.current?.abort()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 transition-colors text-xs font-medium shrink-0"
          >
            <Square className="w-3 h-3 fill-current" />
            Stop
          </button>
        )}

        {phase === "done" && graphData && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
            <span><span className="text-foreground font-semibold">{graphData.meta.pageCount}</span> pages</span>
            <span className="w-px h-3 bg-border" />
            <span><span className="text-foreground font-semibold">{graphData.edges.length}</span> links</span>
          </div>
        )}
      </header>

      {/* body */}
      <div className="flex flex-1 min-h-0">
        <div className="flex-1 flex flex-col relative overflow-hidden">
          {phase === "loading" && (
            <CrawlPanel domain={domain} depth={depth} maxPages={maxPages} />
          )}

          {phase === "error" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-5">
              <div className="w-14 h-14 rounded-full border border-red-500/20 bg-red-500/5 flex items-center justify-center">
                <AlertCircle className="w-6 h-6 text-red-400" />
              </div>
              <div className="text-center space-y-1.5">
                <p className="text-sm font-semibold text-foreground">Crawl Failed</p>
                <p className="text-xs text-muted-foreground max-w-xs leading-relaxed">{errorMsg}</p>
              </div>
              <div className="flex gap-3">
                <Button variant="outline" size="sm" onClick={() => router.push("/")}>
                  <ArrowLeft className="w-3.5 h-3.5" /> Go Back
                </Button>
                <Button size="sm" onClick={startCrawl} className="bg-primary hover:bg-accent text-primary-foreground">
                  <RefreshCw className="w-3.5 h-3.5" /> Try Again
                </Button>
              </div>
            </div>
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
