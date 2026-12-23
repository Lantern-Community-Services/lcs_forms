import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { Dock, Launcher } from "./Dock";
import { PullToRefresh } from "./PullToRefresh";
import { useDeviceKind } from "@/lib/device";
import { useAppFocus } from "@/lib/appFocus";
import { useInSectionTabs } from "./SectionTabs";
import { isReportsOnly, useAuth } from "@/lib/auth";
import { startAppQueue, syncNow as syncAppQueue } from "@/apps/queue";
import { startFillQueue, syncFills } from "@/lib/fillQueue";
import { startRosterSync } from "@/lib/rosterStore";
import { onApiUpdated, onReconnect } from "@/lib/offline";
import { startSnapshot } from "@/lib/snapshot";
import { useOfflineBarVisible } from "./OfflineBar";
import { useCascade } from "@/lib/cascade";
import { useNewNotificationToast } from "@/lib/notifications";
import { SiteTourStarter } from "@/lib/tour/SiteTourStarter";
import { inLock, unlockForm } from "@/lib/formLock";
import { useLocked } from "./FormLock";
import { useTestSite } from "./TestSiteBar";
import { StatusPill, StatusProvider } from "./StatusPill";
import { cn } from "@/lib/utils";
import { PageHelp } from "@/components/PageHelp";
import { HomeScreenPrompt } from "./HomeScreenPrompt";
import { CommandPalette } from "./CommandPalette";

/**
 * Full-page shell.
 *
 * Desktop: fixed sidebar beside a scrollable main column. Phone and tablet: the
 * sidebar is gone and the same main column sits above the dock. The dock is a flex
 * sibling rather than a fixed overlay, so `<main>`'s own scroll region ends
 * exactly where the bar begins — screens with their own sticky footer (the
 * bill review's approve bar) then stack against it correctly, which they cannot
 * do against something floating outside the layout.
 */
/** public/sw.js DEVICE_FIRST paths (under /api), and the queries that read them. */
const DEVICE_FIRST_KEYS: [string, readonly unknown[]][] = [
  ["/forms", ["forms"]],
  ["/sites", ["roster", "sites"]],
  ["/tenants/meta/archive-reasons", ["meta", "reasons"]],
  ["/auth/roles", ["meta", "roles"]],
];

/** All a Board Viewer can open: anything else (an old link, a typed address) goes to Reports. */
const REPORTS_ONLY_PAGES = ["/reports", "/profile"];

export function AppShell() {
  // Entries saved on this device keep uploading whichever screen is open,
  // not only while their form is.
  const qc = useQueryClient();
  const { user } = useAuth();
  // A Board Viewer: nothing to upload, no roster or site to keep on the device, no notifications, no tour.
  const reportsOnly = isReportsOnly(user);
  useEffect(() => {
    if (reportsOnly) return;
    // Only viewing as someone, nothing of theirs uploads: the server would refuse it anyway.
    const uploader = user?.viewAs && !user.viewAs.act ? null : user?.id ?? null;
    startAppQueue(uploader);
    startFillQueue(uploader);
    // The roster kept on this device, and its changes pulled from the server.
    startRosterSync(qc, user?.id ?? null);
    return () => {
      startAppQueue(null);
      startFillQueue(null);
      startRosterSync(qc, null);
    };
  }, [qc, user?.id, user?.viewAs?.act, reportsOnly]);

  // Offline mode (lib/offline.ts). While there's a connection, a copy of the
  // whole site is built up in the background (lib/snapshot.ts). When the
  // connection comes back: upload what was kept, and refresh the screen from
  // stored copies to the real thing.
  useEffect(() => {
    startSnapshot(reportsOnly ? null : user);
  }, [user, reportsOnly]);
  useEffect(() => () => startSnapshot(null), []);
  useEffect(
    () =>
      onReconnect(() => {
        // Nothing goes up as a Board Viewer: what's kept here waits for whoever signs in next.
        if (!reportsOnly) void syncFills();
        void syncAppQueue();
        void qc.invalidateQueries();
      }),
    [qc, reportsOnly]
  );
  // A device-first list (the forms list, sites) changed on the
  // server: the screens showing it refetch, and get the new copy.
  useEffect(
    () =>
      onApiUpdated((path) => {
        const key = DEVICE_FIRST_KEYS.find(([prefix]) => path.startsWith(prefix))?.[1];
        if (key) void qc.invalidateQueries({ queryKey: key });
      }),
    [qc]
  );
  const offlineStatus = useOfflineBarVisible();
  const offlineBar = reportsOnly ? { ...offlineStatus, visible: false } : offlineStatus;
  // Locked to one form for a resident (lib/formLock.ts): no way to anywhere else.
  const locked = useLocked();
  const lock = reportsOnly ? null : locked;
  // Locked before their role changed: that form isn't theirs to open now, so the lock goes.
  useEffect(() => {
    if (reportsOnly && locked) unlockForm();
  }, [reportsOnly, locked]);
  // Made-up residents only (backend env.ts testSite): the status pill says so on every screen.
  const testSite = useTestSite();
  // A toast when a notification arrives while the app is open — not over a resident's form.
  useNewNotificationToast(!lock && !reportsOnly);

  const device = useDeviceKind();
  const touch = device !== "desktop";
  const [launcher, setLauncher] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setLauncher(false), [pathname, touch]);
  const closeLauncher = useCallback(() => setLauncher(false), []);
  const mainRef = useRef<HTMLElement>(null);
  // Anything on a screen marked enter-up arrives from the top down.
  useCascade(mainRef);

  // The shell is fixed, so the window itself should never be scrolled. iOS
  // still scrolls it to keep a focused field above the keyboard, and doesn't
  // always scroll it back when the keyboard goes; then taps land off target
  // (hit-testing follows the shifted page, the drawing doesn't). Put it back
  // whenever nothing is being typed into.
  useEffect(() => {
    const typing = () => Boolean(document.activeElement?.closest?.("input, textarea, select, [contenteditable]"));
    const reset = () => {
      if ((window.scrollY || window.scrollX) && !typing()) window.scrollTo(0, 0);
    };
    const later = () => window.setTimeout(reset, 120);
    window.addEventListener("scroll", reset, { passive: true });
    window.addEventListener("focusout", later);
    window.visualViewport?.addEventListener("resize", later);
    return () => {
      window.removeEventListener("scroll", reset);
      window.removeEventListener("focusout", later);
      window.visualViewport?.removeEventListener("resize", later);
    };
  }, []);

  // With the on-screen keyboard up, the app fits the space above it (and the dock
  // steps aside), so the field being typed into is already in view: iOS has no
  // reason to scroll the page, which the reset above would snap back on every
  // keystroke — a flicker, most of all in code forms, whose fields live in a frame.
  const keyboard = useKeyboardArea(touch);
  // A code form filling the screen for a report (SDK app.focus) hides the dock, as the lock does.
  const appFocus = useAppFocus();
  const nav = !lock && !(touch && appFocus);
  // Once the app has shrunk above the keyboard, the field being typed into may sit below
  // the new edge: bring it back into view. (Code forms do the same inside their frame.)
  useEffect(() => {
    if (!keyboard) return;
    const t = window.setTimeout(() => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || !el.matches("input, textarea, [contenteditable='true']")) return;
      const r = el.getBoundingClientRect();
      if (r.top < keyboard.top + 12 || r.bottom > keyboard.top + keyboard.height - 12) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 80);
    return () => window.clearTimeout(t);
  }, [keyboard]);

  if (reportsOnly && !REPORTS_ONLY_PAGES.includes(pathname.replace(/\/+$/, "").toLowerCase())) return <Navigate to="/reports" replace />;
  if (lock && !inLock(lock, pathname)) return <Navigate to={lock.base} replace />;

  // No sidebar and no dock on screen (locked to a form, a form with the whole screen, the keyboard up).
  const floatingStatus = !nav || (touch && Boolean(keyboard));

  return (
    <StatusProvider value={{ offline: offlineBar, lock, testSite }}>
    <div
      style={keyboard ? { top: keyboard.top, height: keyboard.height, bottom: "auto" } : undefined}
      data-keyboard={keyboard ? "" : undefined}
      // Pinned to the screen. Sized as 100dvh in the normal flow, iPad Safari
      // could still scroll the page under it (its toolbar showing or hiding, a
      // rubber-band drag, a scrollIntoView or focus reaching past <main>), and
      // the dock rode down with it. Fixed, there is no page to scroll; and an
      // overflow-hidden box can still be scrolled by script, so any scroll that
      // does land on it is put straight back.
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop || el.scrollLeft) el.scrollTo(0, 0);
      }}
      data-ui="shell"
      className={cn("fixed inset-0 flex flex-col overflow-hidden overscroll-none", !touch && "md:flex-row")}
    >
      {!touch && nav && <Sidebar />}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The statuses (test site, offline, viewing as, locked) are one pill at the foot of the sidebar or on the
            dock. With neither on screen it floats at the top instead, and takes no room there either: beside where
            the form's own links were when the device is locked, in the middle when a form has the whole screen
            (where only what can't wait is shown, so a resident signing isn't told about test sites). */}
        {floatingStatus && (
          <div
            style={{ top: "calc(var(--safe-top) + 8px)" }}
            className={cn("pointer-events-none absolute z-40 flex px-3 [&>*]:pointer-events-auto", lock && !appFocus ? "right-0 justify-end" : "inset-x-0 justify-center")}
          >
            <StatusPill placement="float" urgentOnly={!lock} reserve={Boolean(lock) && !appFocus} />
          </div>
        )}
        {/* scrollbar-gutter keeps the scrollbar's space reserved even when the
            page is short, so content doesn't jump sideways when a list grows or
            shrinks past the fold (collapsing roster sites, filtering). */}
        <main ref={mainRef} data-ui="main" className="min-h-0 flex-1 overflow-y-auto scroll-thin [scrollbar-gutter:stable]">
          <Outlet />
        </main>
        {/* Installed to the home screen there's no reload button: pull down from the top instead. */}
        {touch && nav && <PullToRefresh scrollRef={mainRef} />}
      </div>
      {/* The welcome tour, the first time someone reaches their home screen. */}
      {nav && !reportsOnly && <SiteTourStarter />}
      {/* In an iPad or iPhone browser tab: how to add the site to the home screen (after the tour, if one runs). */}
      {/* Not tied to the dock: an iPad with a trackpad keyboard can get the sidebar. */}
      <HomeScreenPrompt enabled={nav && !reportsOnly} />
      {touch && nav && !reportsOnly && <Launcher device={device} open={launcher} onClose={closeLauncher} />}
      {touch && nav && !keyboard && <Dock device={device} launcherOpen={launcher} onToggleLauncher={() => setLauncher((o) => !o)} onCloseLauncher={closeLauncher} />}
      {/* Search and jump: Ctrl K, or the sidebar's search box. */}
      {nav && !reportsOnly && <CommandPalette />}
    </div>
    </StatusProvider>
  );
}

/**
 * Where the screen is still visible while the on-screen keyboard is up, in px from
 * the top of the page (null when it's down). The page's own height
 * (documentElement.clientHeight) doesn't change with the keyboard; the visual
 * viewport does — and on iPad Safari so does window.innerHeight, so that can't be
 * the yardstick. iOS may also have moved the view up to the field already
 * (offsetTop), so the app is placed exactly over what's visible. Small differences
 * (Safari's toolbar, a hardware keyboard's shortcut bar) and pinch-zoom don't count.
 * ?kbdebug on any page shows the numbers, for checking on a device.
 */
function useKeyboardArea(enabled: boolean) {
  const [area, setArea] = useState<{ top: number; height: number } | null>(null);
  const [debug, setDebug] = useState("");
  useEffect(() => {
    const vv = window.visualViewport;
    if (!enabled || !vv) return;
    let show = false;
    try {
      if (new URLSearchParams(window.location.search).has("kbdebug")) sessionStorage.setItem("kbdebug", "1");
      show = sessionStorage.getItem("kbdebug") === "1";
    } catch {
      // storage blocked: no readout
    }
    const measure = () => {
      const page = document.documentElement.clientHeight;
      const covered = Math.round(page - vv.height);
      const next = vv.scale > 1.01 || covered < 120 ? null : { top: Math.round(vv.offsetTop), height: Math.round(vv.height) };
      setArea((prev) => (prev?.top === next?.top && prev?.height === next?.height ? prev : next));
      if (show) setDebug(`page ${page} · inner ${window.innerHeight} · vv ${Math.round(vv.height)} @${Math.round(vv.offsetTop)} · scrollY ${Math.round(window.scrollY)} · ${next ? "keyboard" : "no keyboard"}`);
    };
    vv.addEventListener("resize", measure);
    vv.addEventListener("scroll", measure);
    window.addEventListener("focusin", measure);
    measure();
    return () => {
      vv.removeEventListener("resize", measure);
      vv.removeEventListener("scroll", measure);
      window.removeEventListener("focusin", measure);
    };
  }, [enabled]);
  useEffect(() => {
    if (!debug) return;
    let el = document.getElementById("kbdebug");
    if (!el) {
      el = document.createElement("div");
      el.id = "kbdebug";
      el.style.cssText = "position:fixed;left:8px;top:8px;z-index:9999;padding:4px 8px;border-radius:6px;background:#000c;color:#fff;font:12px/1.3 monospace;pointer-events:none";
      document.body.appendChild(el);
    }
    el.textContent = debug;
  }, [debug]);
  return area;
}

/**
 * Standard page container.
 *
 * The phone gutter is 16px against the desktop's 28px — at 402px wide, 28px a
 * side spends a seventh of the screen on margin.
 */
export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  // Under a section's tabs (Roster, Caseload) every screen shares the title's left edge, however narrow it is.
  const inTabs = useInSectionTabs();
  return <div className={`${inTabs ? "mr-auto" : "mx-auto"} max-w-[1240px] px-4 py-4 md:px-7 md:py-7 ${className ?? ""}`}>{children}</div>;
}

/**
 * The way back out of a screen the phone reaches through More.
 *
 * Phone-only: on desktop the sidebar is permanently on screen, so the same link
 * would be a second, redundant route to a destination already one click away.
 */
export function MobileBackLink({ to, label, className }: { to: string; label: string; className?: string }) {
  return (
    <Link
      to={to}
      className={cn("-ml-2 inline-flex min-h-[44px] items-center gap-1.5 px-2 text-body font-semibold text-accent dark:text-white md:hidden", className)}
    >
      <ChevronLeft className="h-[17px] w-[17px]" /> {label}
    </Link>
  );
}

/**
 * The way back above a detail screen's content, desktop only — on a phone the
 * screen's PhoneHeader carries it instead.
 */
export function DesktopBackLink({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) {
  return (
    <Link
      to={to}
      className={cn("-ml-2 mb-2 hidden min-h-[36px] items-center gap-1 px-2 text-label font-semibold text-accent dark:text-white md:inline-flex", className)}
    >
      <ChevronLeft className="h-4 w-4" /> {children}
    </Link>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  help,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** A "?" beside the title: what the page is for, and its help article (lib/help/content.ts). */
  help?: { article: string; text: string };
}) {
  // Inside a tabbed section the active tab is the title (see SectionTabs).
  const inTabs = useInSectionTabs();
  if (inTabs && !subtitle && !actions && !help) return null;
  return (
    <div className={`mb-4 flex flex-wrap justify-between gap-3 md:mb-6 md:gap-4 ${inTabs ? "items-center" : "items-start"}`}>
      {/* Under a section's tabs the line of explanation wraps beside the picker instead of pushing it onto a row of its own. */}
      <div className={inTabs ? "min-w-0 flex-1 basis-[260px]" : "min-w-0"}>
        {!inTabs && (
          <div className="flex items-center gap-1">
            <h1 data-ui="page-title" className="text-title font-heading font-extrabold text-ink md:text-title">{title}</h1>
            {help && <PageHelp article={help.article}>{help.text}</PageHelp>}
          </div>
        )}
        {inTabs ? (
          // The tab is the title: the "?" sits with the line under it.
          (subtitle || help) && (
            <div className="flex items-center gap-1">
              {help && <PageHelp article={help.article}>{help.text}</PageHelp>}
              {subtitle && <p className="text-label text-muted md:text-body">{subtitle}</p>}
            </div>
          )
        ) : (
          subtitle && <p className="mt-1 text-label text-muted md:text-body">{subtitle}</p>
        )}
      </div>
      {/* Wraps rather than running off the edge when the column is narrow
          (an iPad in portrait beside the sidebar). */}
      {actions && <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}
