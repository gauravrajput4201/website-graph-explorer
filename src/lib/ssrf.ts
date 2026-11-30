import { lookup as dnsLookup } from "node:dns/promises";
import { ApiError } from "./exceptionHandler";

/** Returns true if an IPv4 address falls in a private/reserved range. */
function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => isNaN(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return (
    a === 0 ||                                  // 0.0.0.0/8      — this network
    a === 10 ||                                 // 10.0.0.0/8     — private
    a === 127 ||                                // 127.0.0.0/8    — loopback
    (a === 100 && b >= 64 && b <= 127) ||       // 100.64.0.0/10  — shared address space
    (a === 169 && b === 254) ||                 // 169.254.0.0/16 — link-local / AWS metadata
    (a === 172 && b >= 16 && b <= 31) ||        // 172.16.0.0/12  — private
    (a === 192 && b === 0 && parts[2] === 0) || // 192.0.0.0/24   — IETF protocol
    (a === 192 && b === 168) ||                 // 192.168.0.0/16 — private
    (a === 198 && (b === 18 || b === 19))        // 198.18.0.0/15  — benchmarking
  );
}

/** Returns true if the address is private, loopback, or link-local (IPv4 or IPv6). */
function isPrivateIp(raw: string): boolean {
  const ip = raw.replace(/^\[|\]$/g, "").toLowerCase(); // strip bracket notation

  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return true; // IPv6 loopback
  if (ip.startsWith("fe80:")) return true;                    // IPv6 link-local fe80::/10
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // IPv6 unique-local fc00::/7

  const mapped = ip.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mapped) return isPrivateIpv4(mapped[1]); // IPv4-mapped IPv6

  return isPrivateIpv4(ip);
}

function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith("[")) return true; // IPv6 bracket [::1]
  return /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname); // IPv4
}

/**
 * Validates a URL is safe to crawl. Throws ApiError(400) on any violation.
 *
 * Guards: max length · http/https only · no private IP literals · no private DNS targets
 */
export async function validateCrawlUrl(rawUrl: string): Promise<void> {
  if (rawUrl.length > 2_048)
    throw new ApiError(400, "URL must not exceed 2048 characters");

  let parsed: URL;
  try { parsed = new URL(rawUrl); }
  catch { throw new ApiError(400, "Invalid URL"); }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new ApiError(400, "Only http and https URLs are supported");

  const { hostname } = parsed;

  if (isIpLiteral(hostname)) {
    if (isPrivateIp(hostname))
      throw new ApiError(400, "Crawling private or internal addresses is not allowed");
    return;
  }

  let addresses: { address: string }[];
  try { addresses = await dnsLookup(hostname, { all: true }); }
  catch { throw new ApiError(400, `Could not resolve host: ${hostname}`); }

  // Every resolved address must be public — a host with one public and one
  // private record could otherwise be used to reach internal services.
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateIp(address)))
    throw new ApiError(400, "Crawling private or internal addresses is not allowed");
}

/**
 * Non-throwing variant used by the crawler to vet redirect targets mid-crawl.
 * Results are memoised per hostname for the lifetime of the given cache.
 */
export async function isSafeCrawlHost(
  rawUrl: string,
  cache: Map<string, Promise<boolean>>,
): Promise<boolean> {
  let hostname: string;
  try { hostname = new URL(rawUrl).hostname; } catch { return false; }

  let pending = cache.get(hostname);
  if (!pending) {
    pending = validateCrawlUrl(rawUrl).then(() => true, () => false);
    cache.set(hostname, pending);
  }
  return pending;
}
