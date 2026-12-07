"use client";

import { useSyncExternalStore } from "react";
import AppClient from "@/AppClient";

// The SPA is client-only (react-router owns the URL; auth/theme read the
// browser), so nothing of it renders on the server: the server and the first
// browser render both give the blank placeholder, and the app mounts straight
// after hydration.
//
// AppClient is imported statically rather than with next/dynamic({ ssr: false })
// so its code is listed in the page's HTML and downloads alongside the framework.
// Through dynamic() the browser only learned of it after this layout's own
// script had loaded and run: a second, serial round of downloads before anything
// could draw. Nothing in AppClient's imports may touch window, document or
// localStorage when the module loads (the server imports them too); do that in
// effects or event handlers.
const noSubscribe = () => () => {};
const onClient = () => true;
const onServer = () => false;

/**
 * Hosts the whole SPA, mounted once per page load.
 *
 * Why a layout and not the [[...slug]] page: Next keys each segment's subtree
 * by its param value, so the catch-all page for /forms lives under the key
 * `slug|forms`. react-router moves around with pushState, which Next follows
 * without asking the server — but whenever Next does fetch the route's payload
 * (a dev HMR refresh, router.refresh(), or Back into an entry from before a
 * reload, whose cached tree is gone), the answer carries the new slug, the key
 * changes, and everything under it remounts: AuthProvider refetches
 * /api/auth/me, the QueryClient is rebuilt, and every screen's cache is lost.
 *
 * A layout above the dynamic segment keeps its place in the tree whatever the
 * slug, so the SPA lives here and the page renders nothing. The route group
 * (no effect on URLs) keeps app/error.tsx above this layout, so a failure while
 * the client bundle mounts still gets that fallback rather than global-error.
 */
export default function SpaLayout({ children }: { children: React.ReactNode }) {
  const mounted = useSyncExternalStore(noSubscribe, onClient, onServer);
  return (
    <>
      {mounted ? <AppClient /> : <div style={{ height: "100vh" }} />}
      {children}
    </>
  );
}
