/**
 * Limits how many crawls run at the same time on this server.
 *
 * Every crawl launches its own headless Chromium (~300–500 MB RAM), so an
 * unbounded number of simultaneous crawls would exhaust memory and crash the
 * instance. Extra requests are rejected with a clear "busy" message instead.
 *
 *  - MAX_CONCURRENT_CRAWLS (env, default 2) — total running crawls
 *  - 1 running crawl per client IP          — one visitor can't take every slot
 */

function readPositiveInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export const MAX_CONCURRENT_CRAWLS = readPositiveInt("MAX_CONCURRENT_CRAWLS", 2);

const activeByIp = new Map<string, number>();
let active = 0;

export type SlotResult =
  | { ok: true; release: () => void }
  | { ok: false; reason: "busy" | "per-ip" };

/** Tries to reserve a crawl slot. Always call `release()` exactly once when done. */
export function acquireCrawlSlot(ip: string): SlotResult {
  if ((activeByIp.get(ip) ?? 0) >= 1) return { ok: false, reason: "per-ip" };
  if (active >= MAX_CONCURRENT_CRAWLS) return { ok: false, reason: "busy" };

  active++;
  activeByIp.set(ip, (activeByIp.get(ip) ?? 0) + 1);

  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      active--;
      const left = (activeByIp.get(ip) ?? 1) - 1;
      if (left > 0) activeByIp.set(ip, left);
      else activeByIp.delete(ip);
    },
  };
}

export function crawlSlotStats() {
  return { active, max: MAX_CONCURRENT_CRAWLS };
}
