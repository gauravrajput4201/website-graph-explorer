"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, ExternalLink, Hash, X } from "lucide-react";
import type { GraphNode } from "@/types";

interface NodePanelProps {
  node: GraphNode;
  onClose: () => void;
}

function statusMeta(code: number): { label: string; color: string; bg: string } {
  if (code === 0)   return { label: "Unknown", color: "text-muted-foreground", bg: "bg-muted/40" };
  if (code >= 500)  return { label: String(code), color: "text-red-400",     bg: "bg-red-500/10" };
  if (code >= 400)  return { label: String(code), color: "text-amber-400",   bg: "bg-amber-500/10" };
  return               { label: String(code), color: "text-emerald-400", bg: "bg-emerald-500/10" };
}

export function NodePanel({ node, onClose }: NodePanelProps) {
  const [copied, setCopied] = useState(false);

  function copyUrl() {
    navigator.clipboard.writeText(node.url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const { label, color, bg } = statusMeta(node.statusCode);
  const path = (() => { try { return new URL(node.url).pathname || "/"; } catch { return node.url; } })();

  return (
    <>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
        <span className="text-[10px] uppercase tracking-widest font-semibold text-muted-foreground/50">
          Node Details
        </span>
        <button
          onClick={onClose}
          className="text-muted-foreground/40 hover:text-foreground transition-colors"
          aria-label="Close node details"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* Title hero */}
        <div className="px-4 py-4 border-b border-border/60 space-y-2.5">
          <p className="text-sm font-semibold text-foreground leading-snug line-clamp-3">
            {node.title || "Untitled Page"}
          </p>
          <p className="text-[11px] font-mono text-muted-foreground/50 truncate">{path}</p>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold ${color} ${bg}`}>
              {label}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium text-muted-foreground bg-muted/40">
              <Hash className="w-2.5 h-2.5" />
              depth {node.depth}
            </span>
          </div>
        </div>

        {/* URL */}
        <div className="px-4 py-3 border-b border-border/60">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40 mb-1.5">Full URL</p>
          <div className="flex items-start gap-1.5">
            <p className="text-[11px] text-muted-foreground break-all leading-relaxed flex-1 font-mono">{node.url}</p>
            <button
              onClick={copyUrl}
              aria-label="Copy URL"
              className="shrink-0 mt-0.5 text-muted-foreground/40 hover:text-muted-foreground transition-colors"
            >
              {copied
                ? <Check className="w-3 h-3 text-emerald-400" />
                : <Copy className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {/* Connectivity */}
        <div className="px-4 py-3 space-y-2.5">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground/40">Connectivity</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-muted/30 rounded-xl p-3 flex flex-col gap-1">
              <div className="flex items-center gap-1 text-blue-400">
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span className="text-[10px] font-medium text-muted-foreground/60">Inbound</span>
              </div>
              <p className="text-2xl font-bold text-foreground leading-none mt-1">{node.inDegree}</p>
              <p className="text-[10px] text-muted-foreground/40">pages link here</p>
            </div>
            <div className="bg-muted/30 rounded-xl p-3 flex flex-col gap-1">
              <div className="flex items-center gap-1 text-violet-400">
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span className="text-[10px] font-medium text-muted-foreground/60">Outbound</span>
              </div>
              <p className="text-2xl font-bold text-foreground leading-none mt-1">{node.outDegree}</p>
              <p className="text-[10px] text-muted-foreground/40">links going out</p>
            </div>
          </div>
        </div>
      </div>

      {/* Footer CTA */}
      <div className="p-3 border-t border-border shrink-0">
        <a
          href={node.url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors"
        >
          Open Page
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </>
  );
}
