import { crawlSlotStats } from "@/lib/crawlSlots";
import { isRedisReady } from "@/lib/redis";
import { getClientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * Liveness check for the hosting platform (Railway / Render health check path).
 * Always 200 while the server is up — Redis is optional and doesn't affect health.
 *
 * `yourIp` is the address rate limiting uses for the caller. After deploying,
 * open this from two different networks (e.g. Wi-Fi and mobile data): the two
 * values must differ. If both show the same proxy address, every visitor
 * shares one rate limit — see getClientIp in lib/rateLimit.ts.
 */
export function GET(req: Request): Response {
  return Response.json(
    {
      status: "ok",
      yourIp: getClientIp(req),
      crawls: crawlSlotStats(),
      redis: isRedisReady() ? "connected" : "not connected",
      uptimeSeconds: Math.round(process.uptime()),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
