export function statusColor(status: number): string {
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
