import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {},

  // Self-contained server in .next/standalone — used by the Dockerfile.
  // (playwright is on Next's built-in serverExternalPackages list, so it is
  // traced into the standalone node_modules automatically.)
  output: "standalone",

  // File tracing misses files Playwright loads dynamically (e.g.
  // playwright-core/browsers.json), which crashes /api/crawl in production.
  // Ship the whole Playwright packages with the crawl route.
  outputFileTracingIncludes: {
    "/api/crawl": [
      "./node_modules/playwright/**/*",
      "./node_modules/playwright-core/**/*",
    ],
  },

  poweredByHeader: false,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
