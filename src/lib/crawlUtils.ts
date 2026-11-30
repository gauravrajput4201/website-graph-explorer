import type { LinkKind } from "@/types";

/**
 * A page "failed to retrieve" when it returned an HTTP error (4xx / 5xx) or no
 * response at all (status 0 — timeout, network error, blocked navigation).
 * Every status colour in the UI goes through this so they always agree.
 */
export function isFailedStatus(status: number): boolean {
  return status === 0 || status >= 400;
}

/** Short label for a status code; 0 = no response, -1 = not applicable. */
export function statusLabel(status: number): string {
  if (status < 0) return "N/A";
  return status === 0 ? "Failed" : String(status);
}

/** Node kind, defaulting older data (no kind) to "page". */
export function nodeKind(node: { kind?: LinkKind }): LinkKind {
  return node.kind ?? "page";
}

export const KIND_LABEL: Record<LinkKind, string> = {
  page: "Page",
  file: "File",
  external: "External",
  email: "Email",
  phone: "Phone",
};

export function statusColor(status: number): string {
  if (status < 0)    return "text-muted-foreground"; // not applicable (mailto:/tel:)
  if (status === 0)   return "text-red-400";
  if (status < 300)   return "text-emerald-400";
  if (status < 400)   return "text-amber-400";
  return "text-red-400";
}

export function statusIcon(status: number): string {
  if (status === 0)   return "✗";
  if (status < 300)   return "✓";
  if (status < 400)   return "→";
  return "✗";
}

export function hms(): string {
  return new Date().toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
