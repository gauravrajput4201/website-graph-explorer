"use client";

import { useEffect, useRef } from "react";
import { Info, Loader2 } from "lucide-react";
import { statusColor, statusIcon } from "@/lib/crawlUtils";
import type { BlockedReason } from "@/lib/crawler";
import type { LinkKind } from "@/types";

export interface LogEntry {
  id: number;
  time: string;
  status: number;
  path: string;
  /** Set for non-page links (external / file) checked after the crawl. */
  kind?: LinkKind;
  blocked?: true;
  blockedReason?: BlockedReason;
}

interface CrawlPanelProps {
  domain: string;
  maxPages: number;
  logEntries: LogEntry[];
}

export function CrawlPanel({ domain, maxPages, logEntries }: CrawlPanelProps) {
  const logRef = useRef<HTMLDivElement>(null);

  // auto-scroll log to bottom on new entries
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logEntries]);

  const pageEntries = logEntries.filter((e) => !e.kind);
  const pages     = pageEntries.filter((e) => !e.blocked).length;
  // errors include failing pages AND failing links (external / files)
  const errors    = logEntries.filter((e) => !e.blocked && (e.status >= 400 || e.status === 0)).length;
  const redirects = pageEntries.filter((e) => !e.blocked && e.status >= 300 && e.status < 400).length;
  const blocked   = logEntries.filter((e) => e.blocked).length;

  const progress = Math.min((pages / Math.max(maxPages, 1)) * 95, 95);

  const stats = [
    { label: "Pages Visited", value: pages    },
    { label: "Redirects",     value: redirects },
    { label: "Errors",        value: errors    },
    { label: "Blocked",       value: blocked   },
  ];

  return (
    <div className="flex-1 overflow-y-auto flex items-center justify-center py-10 px-6">
      <div className="w-full max-w-2xl rounded-2xl border border-border bg-card/40 p-8 space-y-8">

        {/* title */}
        <div className="text-center space-y-2">
          <h2 className="text-3xl font-bold text-foreground">{domain}</h2>
          <p className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground/60 font-medium">
            Active Analysis in Progress
          </p>
        </div>

        {/* progress bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              Crawling Status:{" "}
              <span className="text-foreground font-medium">
                {pages} / {maxPages} pages
              </span>
            </span>
            <span className="text-muted-foreground/50">
              {Math.round(progress)}% complete
            </span>
          </div>
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-500 ease-out shadow-[0_0_12px_rgba(59,130,246,0.4)]"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* stats grid */}
        <div className="grid grid-cols-4 gap-3">
          {stats.map(({ label, value }) => (
            <div key={label} className="bg-card border border-border rounded-xl p-4 text-center">
              <p className="text-2xl font-bold text-foreground">{value}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">
                {label}
              </p>
            </div>
          ))}
        </div>

        {/* live log */}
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
            {logEntries.length === 0 ? (
              <span className="text-muted-foreground/40 italic">Initializing crawler…</span>
            ) : (
              logEntries.map((entry) => (
                <div key={entry.id} className="flex items-center gap-3">
                  <span className="text-muted-foreground/40 shrink-0 tabular-nums w-16">{entry.time}</span>
                  <BlockedBadge entry={entry} />
                  <span className="text-muted-foreground/60 shrink-0 w-8">{entry.kind ? LOG_KIND_LABEL[entry.kind] : "GET"}</span>
                  <span className="text-foreground/80 flex-1 truncate">{entry.path}</span>
                  {entry.blocked
                    ? <BlockedIcon reason={entry.blockedReason} />
                    : <span className={`shrink-0 ${statusColor(entry.status)}`}>{statusIcon(entry.status)}</span>
                  }
                </div>
              ))
            )}
            {logEntries.length > 0 && (
              <div className="flex items-center gap-2 text-muted-foreground/40">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                <span>Crawling next page…</span>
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

// ─── log row helpers ──────────────────────────────────────────────────────────

/** Method column for link checks (pages show "GET"). */
const LOG_KIND_LABEL: Record<LinkKind, string> = {
  page: "GET",
  external: "EXT",
  file: "FILE",
  email: "MAIL",
  phone: "TEL",
};

const BLOCKED_LABEL: Record<BlockedReason, string> = {
  robots:  "ROBOTS",
  timeout: "TIMEOUT",
  error:   "ERR",
};

const BLOCKED_COLOR: Record<BlockedReason, string> = {
  robots:  "text-violet-400",
  timeout: "text-red-400", // timed out = failed to retrieve
  error:   "text-red-400",
};

const BLOCKED_ICON: Record<BlockedReason, string> = {
  robots:  "⊘",
  timeout: "⏱",
  error:   "✗",
};

function BlockedBadge({ entry }: { entry: LogEntry }) {
  if (!entry.blocked) {
    return (
      <span className={`font-bold shrink-0 w-16 ${statusColor(entry.status)}`}>
        {entry.status === 0 ? "ERR" : entry.status}
      </span>
    );
  }
  const reason = entry.blockedReason ?? "error";
  return (
    <span className={`font-bold shrink-0 w-16 ${BLOCKED_COLOR[reason]}`}>
      {BLOCKED_LABEL[reason]}
    </span>
  );
}

function BlockedIcon({ reason }: { reason?: BlockedReason }) {
  const r = reason ?? "error";
  return <span className={`shrink-0 ${BLOCKED_COLOR[r]}`}>{BLOCKED_ICON[r]}</span>;
}
