import { readFileSync } from "node:fs";

/** @type {import('next').NextConfig} */
const API_TARGET = process.env.BACKEND_URL || "http://localhost:4200";

// This build's release number and commit (GIT_SHA, passed by the pipeline), shown
// in Admin → Dev log beside the server's, so a device running a stale page shows.
// BUILD_NUMBER (the pipeline's run count) replaces the last number, so each deploy is 0.2.<n>.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const build = (process.env.BUILD_NUMBER || "").trim();
const version = /^\d+$/.test(build) ? pkg.replace(/\d+$/, build) : pkg;
const sha = (process.env.GIT_SHA || "").trim().slice(0, 12);
const WEB_VERSION = sha ? `${version} (${sha})` : version;

const nextConfig = {
  reactStrictMode: true,
  // `next dev` only: its "N" badge sits bottom-right, off the corner where the sidebar's status pill and your name are.
  devIndicators: { position: "bottom-right" },
  env: { NEXT_PUBLIC_WEB_VERSION: WEB_VERSION },
  // `next dev` refuses /_next/* requests from any host but localhost, which leaves a page
  // opened from another device (an iPad on the same Wi-Fi) unhydrated. Allow private LAN IPs.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],
  experimental: {
    // `next dev` only. A dev page reads its React debug info over the dev server's
    // websocket and won't render until that stream ends, so a page opened with no
    // connection (offline testing on an iPad, scripts/dev-https.mjs) stayed blank
    // with no error. The SPA renders client-side, so there's nothing to lose.
    reactDebugChannel: false,
    // The /api rewrite below buffers each request body, and cut anything over its
    // 10 MB default off mid-way: the backend got half a request and answered 500.
    // Browser uploads go in 4 MB parts (lib/upload.ts); this leaves room for an
    // MCP key's import calls (the backend takes up to 25 MB from a key).
    proxyClientMaxBodySize: "30mb",
    // The same rewrite gave up on the backend after 30 s (Next's default) and answered a
    // bare 500, while the backend kept working: Claude reading a long invoice
    // (/api/apps/:slug/ai/invoice) takes 25–60 s. Wait up to 225 s, just under Azure App
    // Service's 230 s front-end limit; the Anthropic client itself gives up at 180 s.
    proxyTimeout: 225_000,
  },
  // Self-contained server bundle for the Docker image (frontend/Dockerfile).
  output: "standalone",
  // The offline service worker (public/sw.js). Never served from a cache, so a
  // new version reaches devices the next time they open the app.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
  // Proxy API calls to the Express backend (replaces the old Vite dev proxy).
  // Works in `next dev` and `next start`.
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API_TARGET}/api/:path*` },
      // Discovery documents for the Claude connector (backend oauth/router.ts).
      { source: "/.well-known/oauth-authorization-server", destination: `${API_TARGET}/.well-known/oauth-authorization-server` },
      { source: "/.well-known/oauth-protected-resource/:path*", destination: `${API_TARGET}/.well-known/oauth-protected-resource/:path*` },
    ];
  },
};

export default nextConfig;
