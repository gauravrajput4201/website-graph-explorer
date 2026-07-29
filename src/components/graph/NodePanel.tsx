"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import type { GraphNode } from "@/types";

interface NodePanelProps {
  node: GraphNode;
  onClose: () => void;
}

const STATUS_CLASS = (code: number): string => {
  if (code === 0) return "text-muted-foreground";
  if (code >= 400) return "text-red-400";
  return "text-emerald-400";
};

export function NodePanel({ node, onClose }: NodePanelProps) {
  const [copied, setCopied] = useState(false);

  function copyUrl() {
    navigator.clipboard.writeText(node.url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const metaItems = [
    {
      label: "Status",
      value: node.statusCode === 0 ? "—" : String(node.statusCode),
      className: STATUS_CLASS(node.statusCode),
    },
    { label: "Depth",     value: String(node.depth),     className: "text-foreground" },
    { label: "Links In",  value: String(node.inDegree),  className: "text-foreground" },
    { label: "Links Out", value: String(node.outDegree), className: "text-foreground" },
  ];

  return (
    <>
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-border">
        <span className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
          Node Details
        </span>
        <button
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Close node details"
        >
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
            <button
              onClick={copyUrl}
              aria-label="Copy URL"
              className="shrink-0 mt-0.5 text-muted-foreground/50 hover:text-muted-foreground transition-colors"
            >
              {copied
                ? <Check className="w-3 h-3 text-emerald-400" />
                : <Copy className="w-3 h-3" />
              }
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {metaItems.map(({ label, value, className }) => (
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
