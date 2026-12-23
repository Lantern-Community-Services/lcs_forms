import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  Settings, BarChart3, Home, Contact, CalendarDays, Bell, CircleHelp, ExternalLink, LayoutGrid, LogOut, PanelLeftClose, PanelLeftOpen, Search, ClipboardList,
} from "lucide-react";
import { useCaseManagementNav, useShowCaseload } from "@/lib/caseload";
import { cn } from "@/lib/utils";
import { ADMIN_AREA, isReportsOnly, isSiteSettingsOnly, useAuth } from "@/lib/auth";
import { usePrefs } from "@/lib/prefs";
import { Avatar } from "@/components/ui/avatar";
import { CountBadge, UnreadBubble } from "@/components/ui/badge";
import { isInternalForm } from "@/lib/formIcons";
import type { FormLink } from "@/lib/types";
import { ThemedLogo } from "@/components/shell/ThemedLogo";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { useNavMode } from "@/lib/shellNav";
import { useUnreadCount, useUrgentCount } from "@/lib/notifications";
import { isFormPath, MAX_NAV_PINS, ROSTER_URL, useIsLit, useNavCatalog, useReviewCount } from "./navData";
import { openCommandPalette } from "./CommandPalette";
import { StatusPill } from "./StatusPill";
import { t } from "@/lib/i18n";

const EXPANDED_WIDTH = 240;
const COLLAPSED_WIDTH = 64;
const EASE = "ease-[cubic-bezier(.2,.8,.2,1)]";

/*
 * Everything beside the icon column has a FIXED width sized to the open
 * sidebar (240 − 30 padding − 1 border = 209, less the 40px icon column = 169).
 * The aside's overflow clips it while collapsed. A label that followed the
 * width would re-wrap on every frame of the animation; a fixed one just gets
 * uncovered.
 */
const TAIL_W = "w-[169px]";

/** How far pins sit in under "All forms", and their narrower tail to match. */
const PIN_INDENT = "pl-7";
const PIN_TAIL_W = "w-[141px]";

/** Out fast before the width moves, back in only once there's room for it. */
const fade = (collapsed: boolean) =>
  cn(
    "transition-opacity motion-reduce:transition-none",
    collapsed ? "opacity-0 duration-[90ms]" : "opacity-100 duration-[180ms] delay-[120ms]"
  );

/**
 * The start of a group of nav items: its name when the sidebar is open, a
 * hairline when collapsed, so the grouping still reads at 64px wide. The two
 * cross-fade while the height eases between them.
 */
function SectionLabel({ label, collapsed }: { label: string; collapsed: boolean }) {
  return (
    <div className={cn("relative shrink-0 transition-[height] duration-[240ms] motion-reduce:transition-none", EASE, collapsed ? "h-[21px]" : "h-[35px]")}>
      <p className={cn("absolute bottom-1 left-2.5 whitespace-nowrap text-caption font-semibold text-muted", fade(collapsed))}>{label}</p>
      <div className={cn("absolute inset-x-2 top-2.5 h-px bg-ink/10 transition-opacity duration-200", collapsed ? "opacity-100" : "opacity-0")} />
    </div>
  );
}

/** The amber dot on an icon with people waiting — the collapsed sidebar's stand-in for the count, which is clipped away. */
function WaitingDot({ collapsed }: { collapsed: boolean }) {
  return <span className={cn("absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-status-amberDot transition-opacity duration-200", collapsed ? "opacity-100" : "opacity-0")} />;
}

/*
 * Open, the highlight fills the row. Collapsed, the row runs on past the
 * sidebar's edge (see TAIL_W), so a row highlight would be cut off square on
 * the right; it moves onto the icon's own square instead (iconBox), rounded
 * all round.
 */
const itemClass = (active: boolean, collapsed = false) =>
  cn(
    "group/item flex h-10 w-full shrink-0 items-center overflow-hidden rounded-input text-body font-semibold transition-[background-color,color,box-shadow]",
    collapsed
      ? active ? "text-accent dark:text-white" : "text-ink/75 hover:text-ink dark:text-ink"
      : active ? "glass-sel text-accent dark:text-white" : "text-ink/75 hover:bg-[rgb(var(--glass-hover))] hover:text-ink dark:text-ink"
  );

const iconBox = (active: boolean, collapsed: boolean) =>
  cn(
    "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-input transition-[background-color,box-shadow]",
    collapsed && (active ? "glass-sel" : "group-hover/item:bg-[rgb(var(--glass-hover))]")
  );

/** Rows whose label may wrap: "Metro Card Reconciliation Form (Reports)" cut to "Metro Card Reco…" is useless. Collapsed, max-height clamps them to one icon. */
const wrapRow = (collapsed: boolean) =>
  cn("h-auto min-h-10 items-start transition-[max-height,background-color,color] duration-[240ms] motion-reduce:transition-none", EASE, collapsed ? "max-h-10" : "max-h-[96px]");

function NavItem({ to, label, Icon, collapsed, end, lit, count, tour }: {
  to: string;
  label: string;
  Icon: React.ElementType;
  collapsed: boolean;
  end?: boolean;
  /** Overrides the link's own idea of "here", e.g. the Roster is also lit on a resident's page. */
  lit?: boolean;
  /** Amber count, e.g. people waiting in the Roster's review queue. */
  count?: number;
  /** Its name for the welcome tour (lib/tour/siteTour.ts). */
  tour?: string;
}) {
  const waiting = (count ?? 0) > 0;
  return (
    <NavLink to={to} end={end} data-tour={tour} data-ui="nav-item" data-lit={lit ? "" : undefined} title={collapsed ? label : undefined} className={({ isActive }) => itemClass(lit ?? isActive, collapsed)}>
      {({ isActive }) => (
        <>
          <span data-ui="nav-icon" className={iconBox(lit ?? isActive, collapsed)}>
            <Icon className="h-[18px] w-[18px]" />
            {waiting && <WaitingDot collapsed={collapsed} />}
          </span>
          <span className={cn("flex items-center gap-2 pr-2", TAIL_W, fade(collapsed))}>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {waiting && <CountBadge count={count!} max={999} label={t("{n} to review", { n: count })} className="shrink-0" />}
          </span>
        </>
      )}
    </NavLink>
  );
}

/**
 * One form: with its icon (Pinned, search results) or, inside an open
 * category, as an indented line of text. Internal forms are links in the app;
 * the rest still live on WordPress and open in a new tab.
 */
function FormRow({ form, Icon, subtitle, collapsed, lit, count, indented }: {
  form: FormLink;
  Icon?: React.ElementType;
  /** A second line, e.g. the category in search results. */
  subtitle?: string;
  collapsed: boolean;
  lit: boolean;
  /** Amber count, e.g. people waiting in the Roster's review queue. */
  count?: number;
  /** A pin, sitting in under "All forms" (PinThread). */
  indented?: boolean;
}) {
  const internal = isInternalForm(form.url);
  const waiting = (count ?? 0) > 0;
  // Medium weight lit or not: the lit row's bold is sel-bold on the title, which keeps the letters' widths so a name never re-wraps when picked.
  const className = cn(itemClass(lit, collapsed), wrapRow(collapsed), "font-medium", !Icon && "text-label");
  const body = (
    <>
      {Icon && (
        <span data-ui="nav-icon" className={iconBox(lit, collapsed)}>
          <Icon className="h-[18px] w-[18px]" />
          {waiting && <WaitingDot collapsed={collapsed} />}
        </span>
      )}
      <span className={cn("flex items-start gap-2 py-[11px] pr-2 text-left leading-[18px]", Icon ? cn("shrink-0", indented ? PIN_TAIL_W : TAIL_W) : "min-w-0 flex-1 pl-2.5", fade(collapsed))}>
        <span className="min-w-0 flex-1">
          <span className={cn(lit && "sel-bold")}>{form.title}</span>
          {subtitle && <span className="mt-0.5 block text-micro font-medium text-muted">{subtitle}</span>}
        </span>
        {waiting && <CountBadge count={count!} max={999} label={t("{n} to review", { n: count })} className="shrink-0" />}
        {!internal && <ExternalLink className="mt-1 h-3 w-3 shrink-0 opacity-50" aria-hidden />}
      </span>
    </>
  );
  return internal ? (
    <NavLink to={form.url} data-ui="nav-item" data-lit={lit ? "" : undefined} title={collapsed ? form.title : undefined} className={className}>{body}</NavLink>
  ) : (
    <a href={form.url} data-ui="nav-item" target="_blank" rel="noopener noreferrer" title={t("{title} (opens in a new tab)", { title: form.title })} className={className}>{body}</a>
  );
}

/**
 * The sidebar's collapsed state.
 *
 * A form beside a 240px sidebar in a portrait-shaped window gets barely two
 * thirds of it, so inside a form there the sidebar folds to its icons on its
 * own. Expanding it then is a peek, not a change of the saved preference: it
 * folds again on the next navigation, and the preference is still what the
 * catalog and wider windows use. (Tablets don't get the sidebar at all: they
 * get the dock, see Dock.tsx.)
 */
function useCollapsed() {
  const { collapsed: preferred, toggleCollapsed } = usePrefs();
  const { pathname } = useLocation();
  const portrait = useMediaQuery("(min-width: 768px) and (orientation: portrait)");
  const wide = useMediaQuery("(min-width: 768px)");
  // A code form's page can ask for more (or less) folding than the default.
  const mode = useNavMode() ?? "auto";
  const auto = (isFormPath(pathname) || mode === "always") && (mode === "always" ? wide : mode === "never" ? false : portrait);
  const [peek, setPeek] = useState(false);
  useEffect(() => setPeek(false), [pathname, auto]);
  return auto
    ? { collapsed: !peek, expand: () => setPeek(true), toggleCollapsed: () => setPeek((p) => !p) }
    : { collapsed: preferred, expand: () => preferred && toggleCollapsed(), toggleCollapsed };
}

/**
 * Swipe on the sidebar: left folds it to its icons, right opens it. Touch only
 * (a mouse drag would fight text selection), and only a mostly-horizontal
 * gesture, so scrolling the nav vertically is unaffected.
 */
function useSwipeToggle(collapsed: boolean, toggleCollapsed: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      start.current = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY } : null;
    },
    onPointerUp: (e: React.PointerEvent) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (dx < 0 && !collapsed) toggleCollapsed();
      else if (dx > 0 && collapsed) toggleCollapsed();
    },
    onPointerCancel: () => {
      start.current = null;
    },
  };
}

/**
 * The desktop sidebar: search, Home, Calendar, Pinned, then every category as a
 * one-level accordion. Phones and tablets get the dock instead (Dock.tsx).
 */
export function Sidebar() {
  const { user, logout, can } = useAuth();
  const { collapsed, expand, toggleCollapsed } = useCollapsed();
  const swipe = useSwipeToggle(collapsed, toggleCollapsed);
  const reviewCount = useReviewCount();
  const unread = useUnreadCount();
  const urgent = useUrgentCount();
  const { categories, pinned: allPinned } = useNavCatalog();
  const pinned = allPinned.slice(0, MAX_NAV_PINS);
  const lit = useIsLit();
  const { pathname } = useLocation();
  const isAdmin = ADMIN_AREA.some(can);
  // A Board Viewer has Reports and their profile: no search, Home, forms, help or notifications.
  const reportsOnly = isReportsOnly(user);
  // A Site Manager's admin is just their sites' people: "Site settings".
  const siteSettingsOnly = isSiteSettingsOnly(can);
  const showCaseload = useShowCaseload();
  const caseNav = useCaseManagementNav();

  const countFor = (form: FormLink) => (form.url === ROSTER_URL ? reviewCount : 0);
  // The Forms page stays lit inside any form it lists, so you can see where you came from.
  const formsLit = pathname === "/forms" || (isFormPath(pathname) && !lit(ROSTER_URL) && !(caseNav.board && lit(caseNav.to)) && !pinned.some((p) => lit(p.form.url)));

  return (
    <aside
      {...swipe}
      data-tour="nav"
      data-ui="sidebar chrome"
      style={{ width: collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH, touchAction: "pan-y" }}
      // `hidden md:flex` as well as AppShell's choice, so even the very first
      // paint on a phone (before the device is known) never shows it.
      className={cn(
        "glass-chrome my-3 ml-3 hidden shrink-0 flex-col overflow-hidden rounded-sheet py-4 transition-[width,padding] duration-[240ms] motion-reduce:transition-none md:flex",
        EASE,
        collapsed ? "px-[11px]" : "px-[14px]"
      )}
    >
      {/* Brand lockup */}
      <div className="mb-4 flex shrink-0 items-center">
        <span className="flex h-11 w-10 shrink-0 items-center justify-center">
          <ThemedLogo />
        </span>
        <div className={cn("flex shrink-0 items-center gap-3 whitespace-nowrap", fade(collapsed))}>
          {/* ml-3 pairs with the gap-3 so the rule sits centred in the space
              between the mark and the wordmark. */}
          <span className="ml-3 h-9 w-[1.5px] shrink-0 bg-ink/10" />
          <span data-ui="wordmark" className="font-heading text-title-sm font-bold text-navy dark:text-white">Forms</span>
        </div>
      </div>

      {/* Search: a box when open, its icon when collapsed. Either opens the command menu (Ctrl K). */}
      {!reportsOnly && <div data-tour="nav-search" className="relative mb-2 h-10 shrink-0">
        <button
          type="button"
          onClick={openCommandPalette}
          title={t("Search (Ctrl K)")}
          aria-label={t("Search")}
          tabIndex={collapsed ? undefined : -1}
          aria-hidden={collapsed ? undefined : true}
          className={cn(itemClass(false, true), "absolute inset-0 transition-opacity duration-200", collapsed ? "opacity-100" : "pointer-events-none opacity-0")}
        >
          <span className={iconBox(false, true)}><Search className="h-[18px] w-[18px]" /></span>
        </button>
        <button
          type="button"
          onClick={openCommandPalette}
          tabIndex={collapsed ? -1 : undefined}
          aria-hidden={collapsed || undefined}
          aria-label={t("Search screens, forms and residents")}
          aria-keyshortcuts="Control+K"
          className={cn(
            "absolute inset-y-0 left-0 flex w-[210px] items-center gap-2.5 rounded-input bg-[rgb(var(--glass-hover))] px-3 text-left text-body text-muted ring-1 ring-inset ring-ink/10 transition-colors hover:bg-[rgb(var(--glass-sel))] hover:text-ink",
            fade(collapsed),
            collapsed && "pointer-events-none"
          )}
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("Search")}</span>
          <kbd className="rounded-[5px] border border-ink/15 px-1.5 py-px font-body text-micro font-semibold text-muted">Ctrl K</kbd>
        </button>
      </div>}

      {/* -mx/px: room for the scrollbar without shifting the items. */}
      <nav aria-label={t("Main")} className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-1 scroll-thin">
        {!reportsOnly && <NavItem to="/home" label={t("Home")} Icon={Home} collapsed={collapsed} end tour="nav-home" />}
        {can("roster.view") && <NavItem to={ROSTER_URL} label={t("Roster")} Icon={Contact} collapsed={collapsed} lit={lit(ROSTER_URL)} count={reviewCount} tour="nav-roster" />}
        {showCaseload && <NavItem to={caseNav.to} label={caseNav.board ? t("Case Management") : t("Caseload")} Icon={ClipboardList} collapsed={collapsed} lit={lit(caseNav.to)} tour="nav-caseload" />}
        {can("calendar.view") && <NavItem to="/calendar" label={t("Calendar")} Icon={CalendarDays} collapsed={collapsed} tour="nav-calendar" />}
        {can("reports.summary") && <NavItem to="/reports" label={t("Reports")} Icon={BarChart3} collapsed={collapsed} />}

        {/* The forms: the whole catalog, then your pins under it. */}
        {!reportsOnly && <div className="mx-2 my-2.5 h-px shrink-0 bg-ink/10" />}
        {!reportsOnly && <NavItem to="/forms" label={t("All forms")} Icon={LayoutGrid} collapsed={collapsed} lit={formsLit} tour="nav-forms" />}
        {!reportsOnly && pinned.length > 0 && (
          <div className={cn("relative flex shrink-0 flex-col gap-0.5 transition-[padding] duration-[240ms] motion-reduce:transition-none", EASE, collapsed ? "pl-0" : PIN_INDENT)}>
            {/* One line down from the "All forms" icon beside the pins; gone when collapsed, where they line up with everything else. */}
            <span aria-hidden className={cn("pointer-events-none absolute -top-0.5 bottom-2 left-[19px] w-[1.5px] rounded-full bg-muted/35", fade(collapsed))} />
            {pinned.map((p) => (
              <FormRow key={p.form.id} form={p.form} Icon={p.Icon} collapsed={collapsed} lit={lit(p.form.url)} count={countFor(p.form)} indented />
            ))}
          </div>
        )}
      </nav>

      {/* Help: a guide for your role and each feature (screens/Help.tsx). */}
      {!reportsOnly && (
        <div className="mt-2 shrink-0">
          <NavItem to="/help" label={t("Help")} Icon={CircleHelp} collapsed={collapsed} tour="nav-help" />
        </div>
      )}

      {/* Notifications, just above you: the bell carries the unread bubble open or collapsed. */}
      {!reportsOnly && <NavLink
        to="/notifications"
        data-tour="nav-notifications"
        data-ui="nav-item"
        title={collapsed ? (unread ? (urgent ? t("Notifications ({unread} unread, {urgent} urgent)", { unread, urgent }) : t("Notifications ({unread} unread)", { unread })) : t("Notifications")) : undefined}
        aria-label={unread ? (urgent ? t("Notifications, {unread} unread, {urgent} urgent", { unread, urgent }) : t("Notifications, {unread} unread", { unread })) : t("Notifications")}
        className={({ isActive }) => cn(itemClass(isActive, collapsed))}
      >
        {({ isActive }) => (
          <>
            <span data-ui="nav-icon" className={iconBox(isActive, collapsed)}>
              <Bell className="h-[18px] w-[18px]" />
              <UnreadBubble count={unread} urgent={urgent} className="right-0.5 top-0.5 ring-sidebar" />
            </span>
            <span className={cn("whitespace-nowrap", fade(collapsed))}>{t("Notifications")}</span>
          </>
        )}
      </NavLink>}

      {isAdmin && (
        <div className="shrink-0">
          {siteSettingsOnly ? (
            <NavItem to="/admin/people" label={t("Site settings")} Icon={Settings} collapsed={collapsed} tour="nav-admin" />
          ) : (
            <NavItem to="/admin" label={t("Admin")} Icon={Settings} collapsed={collapsed} tour="nav-admin" />
          )}
        </div>
      )}

      {/* Collapse toggle */}
      <button
        onClick={toggleCollapsed}
        title={collapsed ? t("Expand") : t("Collapse")}
        className="mb-2 flex h-10 w-full shrink-0 items-center overflow-hidden rounded-input text-label font-semibold text-muted transition-colors hover:bg-[rgb(var(--glass-hover))] hover:text-ink"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center">
          {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
        </span>
        <span className={cn("whitespace-nowrap", fade(collapsed))}>{t("Collapse")}</span>
      </button>

      {/* The site's statuses (test site, offline, viewing as): one pill here, in the corner, over nothing. */}
      <StatusPill placement={collapsed ? "sidebar-collapsed" : "sidebar"} className="mb-2.5 shrink-0" />

      {/* You: the whole chip opens Profile & settings; sign out sits apart at its end. */}
      <div className="-mx-1 shrink-0 border-t border-ink/10 px-1 pt-3">
        <div className="flex w-full items-center">
          <NavLink
            to="/profile"
            data-tour="nav-profile"
            title={collapsed ? t("{name} · Profile & settings", { name: user?.name }) : t("Profile & settings")}
            className={({ isActive }) =>
              cn(
                "flex min-w-0 items-center overflow-hidden rounded-input py-1.5 transition-[background-color,box-shadow]",
                collapsed ? "w-10 shrink-0" : "flex-1",
                isActive ? "glass-sel" : "hover:bg-[rgb(var(--glass-hover))]"
              )
            }
          >
            <span className="flex w-10 shrink-0 justify-center">
              <Avatar name={user?.name ?? "?"} color={user?.avatarColor} />
            </span>
            {/* Hidden, not unmounted, while collapsed, so the name doesn't re-wrap as the width moves. */}
            <span className={cn("min-w-0 flex-1 pr-2", fade(collapsed))} aria-hidden={collapsed || undefined}>
              <span className="block truncate text-label font-semibold leading-tight text-ink">{user?.name}</span>
              <span className="mt-0.5 block truncate text-micro leading-tight text-muted">{user?.role?.name}</span>
            </span>
          </NavLink>
          {!collapsed && (
            <button
              onClick={() => logout()}
              title={t("Sign out")}
              aria-label={t("Sign out")}
              className={cn("ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-input text-muted transition-colors hover:bg-status-redBg hover:text-status-redText", fade(collapsed))}
            >
              <LogOut className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
