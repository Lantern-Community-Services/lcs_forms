import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { BarChart3, CalendarDays, ChevronRight, ClipboardList, ExternalLink, Home, LayoutGrid, LogOut, Contact, Pin, X } from "lucide-react";
import { useCaseManagementNav, useShowCaseload } from "@/lib/caseload";
import { cn } from "@/lib/utils";
import { isReportsOnly, isSiteSettingsOnly, useAuth } from "@/lib/auth";
import { Avatar } from "@/components/ui/avatar";
import { CountBadge, UnreadBubble } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/input";
import { formLinkIcon, isInternalForm } from "@/lib/formIcons";
import type { FormLink } from "@/lib/types";
import { useUnreadCount, useUrgentCount } from "@/lib/notifications";
import { MAX_NAV_PINS, ROSTER_URL, searchForms, shortFormName, useIsLit, useNavCatalog, usePinToggle, useReviewCount, type NavForm } from "./navData";
import { StatusPill } from "./StatusPill";
import { t } from "@/lib/i18n";

/**
 * Phone and tablet navigation: a floating dock at the bottom, within thumb
 * reach, holding Home, the Roster, the Calendar and your pinned forms (a phone
 * has room for one only without the Roster); "All forms" opens the Launcher
 * above it. The desktop gets the sidebar instead (Sidebar.tsx).
 *
 * The dock sits in a band that is a flex sibling of <main>, not an overlay,
 * so <main>'s scroll region ends where the band begins and screens with their
 * own sticky footer (the bill review's approve bar) stack against it.
 */
export function Dock({ device, launcherOpen, onToggleLauncher, onCloseLauncher }: {
  device: "phone" | "tablet";
  launcherOpen: boolean;
  onToggleLauncher: () => void;
  onCloseLauncher: () => void;
}) {
  const { can, user } = useAuth();
  // A Board Viewer's dock is Reports and the account slot.
  const reportsOnly = isReportsOnly(user);
  const reviewCount = useReviewCount();
  const { pinned } = useNavCatalog();
  const lit = useIsLit();
  const { pathname } = useLocation();
  const roster = can("roster.view");
  const phone = device === "phone";
  const navRef = useRef<HTMLElement>(null);
  const { width, height } = useSize(navRef);
  const [menuOpen, setMenuOpen] = useState(false);
  // Any navigation, the launcher opening, or Escape puts the menu away.
  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => { if (launcherOpen) setMenuOpen(false); }, [launcherOpen]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  // The launcher sizes itself around the dock (the phone sheet runs on under it).
  useEffect(() => {
    document.documentElement.style.setProperty("--dock-h", `${height}px`);
  }, [height]);
  // Gone with the dock, so a desktop window resized up from an iPad's width
  // doesn't leave toasts floating a dock's height off the bottom.
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty("--dock-h");
    },
    []
  );
  // The account slot is always last: your avatar, opening the account menu.
  // A phone has five slots: Home, Roster, Calendar, All forms and the account
  // slot leave room for a pin only when there's no Roster (or no Calendar: Arete
  // Staff). A tablet fits as many pins as its width allows, up to MAX_NAV_PINS.
  // A tablet also has Caseload beside the Roster; a phone finds it in the launcher.
  const calendar = can("calendar.view");
  const caseload = useShowCaseload() && !phone;
  const caseNav = useCaseManagementNav();
  const fixed = 3 + (roster ? 1 : 0) + (calendar ? 1 : 0) + (caseload ? 1 : 0); // Home, All forms, the account slot, (Roster,) (Calendar,) (Caseload)
  const tabletPins = Math.min(MAX_NAV_PINS, Math.max(2, Math.floor((width - TABLET_CHROME) / TABLET_SLOT) - fixed));
  const pins = pinned.slice(0, phone ? 5 - fixed : tabletPins);
  const inForms = (pathname === "/forms" || pathname.startsWith("/f/") || pathname.startsWith("/apps/")) && !(caseNav.board && lit(caseNav.to));
  const pinLit = pins.some((p) => isInternalForm(p.form.url) && lit(p.form.url));

  // With the launcher or the account menu open, that is the lit item: the page under it steps back.
  const home = reportsOnly ? (
    <DockLink key="reports" to="/reports" label={t("Reports")} Icon={BarChart3} active={!menuOpen && pathname.startsWith("/reports")} phone={phone} onClick={onCloseLauncher} />
  ) : <DockLink key="home" tour="dock-home" to="/home" end label={t("Home")} Icon={Home} active={!launcherOpen && !menuOpen && pathname === "/home"} phone={phone} onClick={onCloseLauncher} />;
  const rosterItem = roster && (
    <DockLink key="roster" tour="dock-roster" to={ROSTER_URL} label={t("Roster")} Icon={Contact} active={!launcherOpen && !menuOpen && lit(ROSTER_URL)} count={reviewCount} phone={phone} onClick={onCloseLauncher} />
  );
  const caseloadItem = caseload && (
    <DockLink key="caseload" to={caseNav.to} label={caseNav.board ? t("Cases") : t("Caseload")} Icon={ClipboardList} active={!launcherOpen && !menuOpen && lit(caseNav.to)} phone={phone} onClick={onCloseLauncher} />
  );
  const calendarItem = calendar && (
    <DockLink key="calendar" tour="dock-calendar" to="/calendar" label={t("Calendar")} Icon={CalendarDays} active={!launcherOpen && !menuOpen && pathname.startsWith("/calendar")} phone={phone} onClick={onCloseLauncher} />
  );
  const all = !reportsOnly && (
    // In a form (or on Forms) "All forms" is where you are, unless that form has its own pin.
    <DockButton key="all" tour="dock-all" label={t("All forms")} Icon={LayoutGrid} active={launcherOpen || (inForms && !pinLit)} onClick={onToggleLauncher} phone={phone} expanded={launcherOpen} />
  );
  const account = (
    <DockAccount key="account" active={menuOpen || (!launcherOpen && (pathname === "/profile" || ["/notifications", "/help", "/admin"].some((p) => pathname.startsWith(p))))} open={menuOpen} phone={phone} onClick={() => { onCloseLauncher(); setMenuOpen((o) => !o); }} />
  );
  const pinItems = pins.map((p) => <DockPin key={p.form.id} pin={p} active={!launcherOpen && !menuOpen && isInternalForm(p.form.url) && lit(p.form.url)} phone={phone} onClick={onCloseLauncher} />);

  return (
    <nav
      ref={navRef}
      aria-label={t("Main")}
      data-tour="dock"
      data-ui="dock"
      // While the launcher is open its scrim covers the whole screen and the dock
      // floats on top of it: the band goes clear, so there's no edge between the
      // dimmed page and a white strip.
      className={cn(
        "relative flex-none px-3 pb-safe-bottom",
        // An iPad's dock sits in the middle column, so the room either side of it is known: the statuses take the left of it.
        phone ? "flex justify-center pt-2.5" : "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2.5 pt-2",
        launcherOpen && "z-50"
      )}
    >
      {/* The site's statuses, bottom-left. A phone's dock fills the width, so there a slim pill rides the dock's top
          edge at its left end: under a form's buttons, over the dock's rim, clear of the icons and their badges. */}
      {phone ? (
        !launcherOpen && !menuOpen && (
          <div className="pointer-events-none absolute inset-x-3 -top-[11px] z-[46] flex justify-start [&>*]:pointer-events-auto">
            <StatusPill placement="dock-phone" />
          </div>
        )
      ) : (
        <div className="status-slot relative z-[46]">{!launcherOpen && !menuOpen && <StatusPill placement="dock-tablet" />}</div>
      )}
      {menuOpen && <AccountMenu phone={phone} onClose={() => setMenuOpen(false)} />}
      {phone ? (
        <div
          data-ui="dock-bar chrome"
          className="glass-chrome relative z-[45] grid w-full max-w-[480px] gap-0.5 rounded-sheet p-1.5"
          style={{ gridTemplateColumns: `repeat(${[home, rosterItem, calendarItem, all, ...pinItems, account].filter(Boolean).length}, minmax(0, 1fr))` }}
        >
          {home}
          {rosterItem}
          {calendarItem}
          {all}
          {pinItems}
          {account}
        </div>
      ) : (
        <div data-ui="dock-bar chrome" className="glass-chrome relative z-[45] col-start-2 flex items-center gap-1 rounded-sheet p-1.5">
          {home}
          {rosterItem}
          {caseloadItem}
          {calendarItem}
          {pinItems.length > 0 && <span className="mx-1 h-9 w-px bg-ink/10" />}
          {pinItems}
          {all && <span className="mx-1 h-9 w-px bg-ink/10" />}
          {all}
          <span className="mx-1 h-9 w-px bg-ink/10" />
          {account}
        </div>
      )}
    </nav>
  );
}

/** One tablet dock item: its 78px width plus the 4px gap. */
const TABLET_SLOT = 82;
/** The band's side padding, the pill's padding and border, the two dividers, and breathing room at the screen's edges. */
const TABLET_CHROME = 24 + 18 + 18 + 48;

/** An element's size, kept current as the window resizes or rotates. */
function useSize(ref: React.RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize((s) => (s.width === el.offsetWidth && s.height === el.offsetHeight ? s : { width: el.offsetWidth, height: el.offsetHeight }));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

const itemClass = (active: boolean, phone: boolean) =>
  cn(
    "relative flex min-h-[54px] flex-col items-center justify-center gap-[3px] px-1 font-semibold transition-[background-color,color,box-shadow]",
    phone ? "rounded-[10px] text-micro" : "w-[78px] rounded-[10px] text-caption",
    active ? "glass-sel text-accent dark:text-white" : "text-ink/70 hover:bg-[rgb(var(--glass-hover))] hover:text-ink dark:text-ink"
  );

/**
 * A dock item's own name (Home, Roster, All forms, Profile): up to two lines, so a longer word in
 * another language ("Lista de residentes") wraps instead of being cut off. Pinned forms keep one line.
 */
const DOCK_LABEL = "line-clamp-2 max-w-full break-words text-center";

/**
 * On a phone a dock item is about 9 letters wide: a longer single word ("Calendario", "formularios")
 * is set a little smaller so it isn't broken in the middle. English names are all short enough.
 */
function dockLabelClass(label: string, phone: boolean) {
  if (!phone) return DOCK_LABEL;
  const longest = Math.max(...label.split(/\s+/).map((w) => w.length));
  return cn(DOCK_LABEL, longest > 10 ? "text-[10px]" : longest > 8 ? "text-[11px]" : null);
}

function Badge({ count }: { count: number }) {
  return (
    <span
      aria-label={t("{n} to review", { n: count })}
      // Off the icon's shoulder, not on top of it: "99+" used to hide half the glyph.
      className="absolute left-[calc(50%+5px)] top-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-pill bg-status-amberBg px-1 text-micro font-bold text-status-amberText"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** onClick closes the launcher: tapping the page you are already on changes no route, so nothing else would. */
function DockLink({ to, end, label, Icon, active, count = 0, phone, onClick, tour }: { to: string; end?: boolean; label: string; Icon: React.ElementType; active: boolean; count?: number; phone: boolean; onClick: () => void; tour?: string }) {
  return (
    <NavLink to={to} end={end} onClick={onClick} data-tour={tour} data-ui="dock-item" data-active={active ? "" : undefined} className={itemClass(active, phone)}>
      <Icon className="h-[22px] w-[22px]" />
      <span className={dockLabelClass(label, phone)}>{label}</span>
      {count > 0 && <Badge count={count} />}
    </NavLink>
  );
}

function DockButton({ label, Icon, active, onClick, phone, expanded, tour }: { label: string; Icon: React.ElementType; active: boolean; onClick: () => void; phone: boolean; expanded: boolean; tour?: string }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={expanded} aria-haspopup="dialog" data-tour={tour} data-ui="dock-item" data-active={active ? "" : undefined} className={itemClass(active, phone)}>
      <Icon className="h-[22px] w-[22px]" />
      <span className={dockLabelClass(label, phone)}>{label}</span>
    </button>
  );
}

/** The last dock slot: your avatar, opening the account menu, with the unread notifications on it. */
function DockAccount({ active, open, onClick, phone }: { active: boolean; open: boolean; onClick: () => void; phone: boolean }) {
  const { user } = useAuth();
  const unread = useUnreadCount();
  const urgent = useUrgentCount();
  return (
    <button type="button" onClick={onClick} aria-expanded={open} aria-haspopup="dialog" data-tour="dock-account" data-ui="dock-item" data-active={active ? "" : undefined} className={itemClass(active, phone)}>
      <span className="relative">
        <Avatar name={user?.name ?? "?"} color={user?.avatarColor} size={26} />
        <UnreadBubble count={unread} urgent={urgent} className="-right-3.5 -top-2" />
      </span>
      <span className={DOCK_LABEL}>{t("Profile")}</span>
    </button>
  );
}

/**
 * Who you are signed in as, with Profile & settings and Sign out. It opens
 * just above the dock, at its right end under the avatar; the dock stays above
 * the scrim so the next tap on it still goes where it says.
 */
function AccountMenu({ phone, onClose }: { phone: boolean; onClose: () => void }) {
  const { user, logout, can } = useAuth();
  const unread = useUnreadCount();
  // The one admin screen offered on a touch screen: approving people for your sites.
  const people = can("users.manage") || can("users.manageSite");
  const reportsOnly = isReportsOnly(user);
  return (
    <>
      <button type="button" tabIndex={-1} aria-label={t("Close")} onClick={onClose} className="fixed inset-0 z-40 cursor-default" />
      <div
        role="dialog"
        aria-label={t("Account")}
        className={cn(
          "glass-sheet absolute bottom-full z-50 mb-2 w-[min(300px,calc(100vw-24px))] overflow-hidden rounded-panel",
          phone ? "right-3" : "right-6"
        )}
      >
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3">
          <Avatar name={user?.name ?? "?"} color={user?.avatarColor} />
          <span className="min-w-0">
            <span className="block truncate text-body font-bold text-ink">{user?.name}</span>
            <span className="block truncate text-micro text-muted">{user?.role?.name}</span>
          </span>
        </div>
        {!reportsOnly && <NavLink to="/notifications" onClick={onClose} className="flex min-h-[50px] items-center gap-3 border-b border-hairline px-4 text-body font-semibold text-ink active:bg-rowhover">
          <span className="flex-1">{t("Notifications")}</span>
          {unread > 0 && <CountBadge count={unread} max={99} label={t("{n} unread", { n: unread })} />}
          <ChevronRight className="h-4 w-4 text-muted" />
        </NavLink>}
        {!reportsOnly && <NavLink to="/help" onClick={onClose} className="flex min-h-[50px] items-center gap-3 border-b border-hairline px-4 text-body font-semibold text-ink active:bg-rowhover">
          <span className="flex-1">{t("Help")}</span>
          <ChevronRight className="h-4 w-4 text-muted" />
        </NavLink>}
        {can("reports.summary") && !reportsOnly && (
          <NavLink to="/reports" onClick={onClose} className="flex min-h-[50px] items-center gap-3 border-b border-hairline px-4 text-body font-semibold text-ink active:bg-rowhover">
            <span className="flex-1">{t("Reports")}</span>
            <ChevronRight className="h-4 w-4 text-muted" />
          </NavLink>
        )}
        {people && (
          <NavLink to="/admin/people" onClick={onClose} className="flex min-h-[50px] items-center gap-3 border-b border-hairline px-4 text-body font-semibold text-ink active:bg-rowhover">
            <span className="flex-1">{isSiteSettingsOnly(can) ? t("Site settings") : t("People & roles")}</span>
            <ChevronRight className="h-4 w-4 text-muted" />
          </NavLink>
        )}
        <NavLink to="/profile" onClick={onClose} className="flex min-h-[50px] items-center gap-3 border-b border-hairline px-4 text-body font-semibold text-ink active:bg-rowhover">
          <span className="flex-1">{t("Profile & settings")}</span>
          <ChevronRight className="h-4 w-4 text-muted" />
        </NavLink>
        <button type="button" onClick={() => void logout()} className="flex min-h-[50px] w-full items-center gap-3 px-4 text-left text-body font-semibold text-status-redText active:bg-rowhover">
          <LogOut className="h-[18px] w-[18px]" /> {t("Sign out")}
        </button>
      </div>
    </>
  );
}

function DockPin({ pin, active, phone, onClick }: { pin: NavForm; active: boolean; phone: boolean; onClick: () => void }) {
  const { form, Icon } = pin;
  const body = (
    <>
      <Icon className="h-[22px] w-[22px]" />
      <span className="max-w-full truncate">{shortFormName(form.title)}</span>
    </>
  );
  return isInternalForm(form.url) ? (
    <NavLink to={form.url} onClick={onClick} title={form.title} data-ui="dock-item" data-active={active ? "" : undefined} className={itemClass(active, phone)}>{body}</NavLink>
  ) : (
    <a href={form.url} target="_blank" rel="noopener noreferrer" onClick={onClick} title={t("{title} (opens in a new tab)", { title: form.title })} data-ui="dock-item" className={itemClass(false, phone)}>{body}</a>
  );
}

/**
 * Every form, as an app drawer: icon tiles grouped by category. It
 * rises out of the dock: on a phone a sheet that runs on down behind the dock
 * to the bottom of the screen, on a tablet a panel just above it. The dock stays
 * on top and usable, so "All forms" closes it again.
 *
 * Mounted while open and for the length of the closing animation.
 */
const LAUNCHER_MS = 280;

/** Caseload (case management) as a launcher tile: not a form, so never pinned. */
const CASELOAD_TILE: FormLink = { id: "caseload", categoryId: "", title: "Caseload", description: null, url: "/caseload", roles: [], keywords: null, badge: null, icon: null, sortOrder: 0, active: true };

export function Launcher({ device, open, onClose }: { device: "phone" | "tablet"; open: boolean; onClose: () => void }) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), LAUNCHER_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return mounted ? <LauncherPanel device={device} open={open} onClose={onClose} /> : null;
}

function LauncherPanel({ device, open, onClose }: { device: "phone" | "tablet"; open: boolean; onClose: () => void }) {
  // Mounts in its closed position; once that has been laid out (the forced
  // read below), flipping to open runs the transition from there. A read
  // rather than requestAnimationFrame, which never fires in a hidden tab.
  const [entered, setEntered] = useState(false);
  const shown = open && entered;
  const { categories, pinned } = useNavCatalog();
  const reviewCount = useReviewCount();
  const lit = useIsLit();
  const [q, setQ] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const phone = device === "phone";
  const showCaseload = useShowCaseload();
  const caseNav = useCaseManagementNav();
  const caseTile: FormLink = { ...CASELOAD_TILE, title: caseNav.board ? t("Case Management") : t("Caseload"), url: caseNav.to };
  const swipe = useSwipeDown(dialogRef, listRef, onClose);

  // Focus moves into the sheet (not the search: on a phone that would throw
  // the keyboard up over it) and back to where it was on close.
  useEffect(() => {
    void dialogRef.current?.offsetHeight;
    setEntered(true);
  }, []);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [onClose]);

  const results = searchForms(categories, q);
  const searching = q.trim() !== "";
  // Editing: tapping a tile pins or unpins it instead of opening it.
  const [editing, setEditing] = useState(false);
  const togglePin = usePinToggle();
  const pinnedIds = new Set(pinned.map((p) => p.form.id));
  const tile = (form: FormLink, Icon: React.ElementType, key: string, inPinRow = false) => (
    <AppTile
      key={key}
      form={form}
      Icon={Icon}
      lit={!editing && isInternalForm(form.url) && lit(form.url)}
      count={form.url === ROSTER_URL ? reviewCount : 0}
      onPick={onClose}
      editing={editing}
      pinned={pinnedIds.has(form.id)}
      markPinned={!inPinRow}
      onTogglePin={() => togglePin(form, pinnedIds.has(form.id))}
      onLongPress={() => setEditing(true)}
    />
  );

  return (
    <div
      className={cn("fixed inset-0 z-40 flex items-end justify-center", !phone && "px-6 pt-10")}
      style={{ paddingBottom: phone ? undefined : "calc(var(--dock-h, 96px) + 4px)" }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("Close")}
        onClick={onClose}
        className={cn("glass-scrim absolute inset-0 transition-opacity duration-[280ms] motion-reduce:transition-none", shown ? "opacity-100" : "opacity-0")}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("All forms")}
        tabIndex={-1}
        {...swipe.handlers}
        style={{
          ...(phone ? { paddingBottom: "var(--dock-h, 96px)" } : {}),
          // While a finger drags it down it follows the finger, no easing.
          ...(swipe.offset > 0 ? { transform: `translateY(${swipe.offset}px)`, transition: "none" } : {}),
        }}
        className={cn(
          "glass-sheet relative flex w-full flex-col overflow-hidden outline-none",
          "transition-[transform,opacity] duration-[280ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none",
          phone ? "max-h-[94%] rounded-t-sheet border-b-0" : "max-h-full max-w-[760px] origin-bottom rounded-sheet",
          // Phone: slides up from the bottom edge. Tablet: rises and grows out of the dock.
          shown ? "translate-y-0 scale-100 opacity-100" : phone ? "translate-y-full" : "translate-y-8 scale-[0.96] opacity-0"
        )}
      >
        <div className={cn("flex-none px-4 pb-3", phone ? "pt-2.5" : "pt-5 md:px-6")}>
          {phone && <span className="mx-auto mb-2.5 block h-[5px] w-10 rounded-pill bg-hairline" aria-hidden />}
          <div className="mb-3 flex items-center gap-2">
            <h2 className="flex-1 font-heading text-title-sm font-extrabold text-ink">{t("All forms")}</h2>
            <button
              type="button"
              onClick={() => setEditing((e) => !e)}
              aria-pressed={editing}
              className={cn(
                "flex h-10 items-center gap-1.5 rounded-input px-3.5 text-body font-semibold transition-colors touch:h-11",
                editing ? "bg-navy text-navy-fg" : "bg-ink/[0.06] text-ink hover:bg-ink/10"
              )}
            >
              {editing ? t("Done") : <><Pin className="h-4 w-4" /> {t("Edit pins")}</>}
            </button>
            <button type="button" onClick={onClose} aria-label={t("Close")} className="flex h-10 w-10 items-center justify-center rounded-input bg-ink/[0.06] text-ink hover:bg-ink/10 touch:h-11 touch:w-11">
              <X className="h-[18px] w-[18px]" />
            </button>
          </div>
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Find a form")} aria-label={t("Find a form")} />
        </div>

        <div ref={listRef} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 scroll-thin", !phone && "md:px-6")}>
          {searching ? (
            results.length > 0 ? (
              <div className={cn(TILE_GRID, "pt-1")}>{results.map((r) => tile(r.form, r.Icon, r.form.id))}</div>
            ) : (
              <p className="py-2 text-body text-muted">{t("No forms match. Try a shorter word.")}</p>
            )
          ) : (
            <div className="grid gap-y-6 pt-1">
              {/* The phone's dock has no room for Caseload, so it's the first tile here. */}
              {phone && showCaseload && (
                <Group title={t("Case management")} Icon={ClipboardList}>
                  <AppTile
                    form={caseTile}
                    Icon={ClipboardList}
                    lit={lit(caseTile.url)}
                    count={0}
                    onPick={onClose}
                    editing={false}
                    pinned={false}
                    markPinned={false}
                    onTogglePin={async () => false}
                    onLongPress={() => setEditing(true)}
                  />
                </Group>
              )}
              <PinRow count={pinned.length} editing={editing} phone={phone}>
                {pinned.slice(0, MAX_NAV_PINS).map((p) => tile(p.form, p.Icon, `pin-${p.form.id}`, true))}
              </PinRow>
              {categories.map((c) => (
                <Group key={c.category.id} title={c.category.name} Icon={c.Icon}>
                  {c.forms.map((f) => tile(f, formLinkIcon(f, c.category.icon || "folder"), f.id))}
                </Group>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The launcher's app-drawer grid: every tile the same width whatever its name,
 * as many to a row as fit (4 on a phone, 6–7 on a tablet).
 */
const TILE_GRID = "grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-x-2 gap-y-4";

/**
 * Swipe down to put the launcher away, like a system sheet: from anywhere on
 * it while its list is scrolled to the top (otherwise the swipe scrolls the
 * list). Far enough, or a quick flick, closes it; anything less springs back.
 */
function useSwipeDown(sheetRef: React.RefObject<HTMLDivElement | null>, listRef: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  const [offset, setOffset] = useState(0);
  const drag = useRef<{ y: number; t: number; armed: boolean; active: boolean } | null>(null);
  // Once the sheet is following the finger, the list mustn't rubber-band too.
  // React's touch listeners are passive, so this one is added by hand.
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, [sheetRef]);
  const handlers = {
    onTouchStart(e: React.TouchEvent) {
      if (e.touches.length !== 1) return;
      const inList = listRef.current?.contains(e.target as Node) ?? false;
      drag.current = { y: e.touches[0].clientY, t: e.timeStamp, armed: !inList || (listRef.current?.scrollTop ?? 0) <= 0, active: false };
    },
    onTouchMove(e: React.TouchEvent) {
      const d = drag.current;
      if (!d?.armed) return;
      const dy = e.touches[0].clientY - d.y;
      // Moving up first means scrolling the list: leave it to the browser.
      if (!d.active && dy < -4) {
        d.armed = false;
        return;
      }
      if (!d.active && dy > 8) d.active = true;
      if (d.active) setOffset(Math.max(0, dy));
    },
    onTouchEnd(e: React.TouchEvent) {
      const d = drag.current;
      drag.current = null;
      if (!d?.active) return;
      const dy = (e.changedTouches[0]?.clientY ?? d.y) - d.y;
      const speed = dy / Math.max(1, e.timeStamp - d.t);
      setOffset(0);
      if (dy > 110 || (dy > 30 && speed > 0.6)) onClose();
    },
    onTouchCancel() {
      drag.current = null;
      setOffset(0);
    },
  };
  return { offset, handlers };
}

function Group({ title, Icon, children }: { title: string; Icon?: React.ElementType; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-body font-extrabold text-ink">
        {Icon && (
          <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-navy text-navy-fg dark:bg-navsel">
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
        {title}
      </h3>
      <div className={TILE_GRID}>{children}</div>
    </section>
  );
}

/**
 * The launcher's top row: your pins, always there, in a tray of MAX_NAV_PINS
 * slots. Open slots show as dashed outlines while editing; with nothing pinned
 * and not editing, a line says how to pin.
 */
function PinRow({ count, editing, phone, children }: { count: number; editing: boolean; phone: boolean; children: React.ReactNode }) {
  const open = Math.max(0, MAX_NAV_PINS - count);
  return (
    <section className="rounded-card bg-[rgb(var(--glass-hover))] px-2 pb-2 pt-2.5 ring-1 ring-inset ring-ink/[0.06]">
      <h3 className="mb-2 flex items-center gap-1.5 px-1 text-body font-extrabold text-ink">
        <Pin className="h-3.5 w-3.5" />
        <span className="flex-1">{t("Pinned")}</span>
        <span className="font-bold normal-case tracking-normal">{t("{n} of {max}", { n: count, max: MAX_NAV_PINS })}</span>
      </h3>
      {count === 0 && !editing ? (
        <p className="px-1 pb-1.5 text-label text-muted">{t("Tap Edit pins, or press and hold a form, to keep it here and in the dock.")}</p>
      ) : (
        // A phone's five fill the width; a tablet's line up with the tiles below.
        <div className={phone ? "grid grid-cols-5 gap-x-1 gap-y-4" : TILE_GRID}>
          {children}
          {editing &&
            Array.from({ length: open }, (_, i) => (
              <span key={i} aria-hidden className="flex justify-center py-1">
                <span className="h-[56px] w-[56px] rounded-panel border-[1.5px] border-dashed border-muted/40" />
              </span>
            ))}
        </div>
      )}
    </section>
  );
}

/** How long a press has to be held to start editing pins. */
const LONG_PRESS_MS = 450;

/**
 * A form as a home-screen app: a square icon with its name underneath, at
 * most two lines. While editing pins it's a toggle instead of a link, with a
 * pin badge on its corner; pressing and holding it starts editing.
 */
function AppTile({ form, Icon, lit, count, onPick, editing, pinned, markPinned, onTogglePin, onLongPress }: {
  form: FormLink;
  Icon: React.ElementType;
  lit: boolean;
  count: number;
  onPick: () => void;
  editing: boolean;
  pinned: boolean;
  /** Out of edit mode, a small pin on a pinned tile (not needed in the pin row itself). */
  markPinned: boolean;
  onTogglePin: () => Promise<boolean>;
  onLongPress: () => void;
}) {
  const internal = isInternalForm(form.url);
  // A refused pin (already at the limit) shakes, once (see .pin-refused).
  const [refused, setRefused] = useState(false);
  const press = useLongPress(onLongPress);
  const className = "group flex min-w-0 flex-col items-center gap-1.5 rounded-panel px-0.5 py-1 text-center outline-none [-webkit-touch-callout:none] select-none focus-visible:ring-2 focus-visible:ring-accent";
  const body = (
    <>
      <span
        data-ui="tile-icon"
       
        onAnimationEnd={() => setRefused(false)}
        className={cn(
          "relative flex h-[56px] w-[56px] items-center justify-center rounded-panel transition-colors",
          lit ? "bg-navy text-navy-fg" : "bg-navsel text-accent group-hover:bg-navsel/70 group-active:scale-95 dark:text-white",
          refused && "pin-refused"
        )}
      >
        <Icon className="h-[26px] w-[26px]" />
        {count > 0 && (
          <span className="absolute -right-1.5 -top-1.5">
            <CountBadge count={count} max={99} label={t("{n} to review", { n: count })} />
          </span>
        )}
        {!internal && !editing && (
          <span className="absolute -bottom-1 -right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-hairline bg-surface text-muted" aria-hidden>
            <ExternalLink className="h-2.5 w-2.5" />
          </span>
        )}
        {(editing || (pinned && markPinned)) && (
          <span
            aria-hidden
            className={cn(
              "absolute -left-1.5 -top-1.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-colors",
              pinned ? "border-transparent bg-status-amberDot text-white" : "border-hairline bg-surface text-muted",
              // Out of edit mode the badge is only a small mark on a pinned tile.
              !editing && "scale-75"
            )}
          >
            <Pin className={cn("h-3 w-3", pinned && "fill-current")} />
          </span>
        )}
      </span>
      <span className={cn("line-clamp-2 w-full break-words text-caption leading-[15px] text-ink", lit ? "font-bold" : "font-semibold")}>
        {shortFormName(form.title)}
      </span>
    </>
  );
  if (editing) {
    return (
      <button
        type="button"
        onClick={async () => {
          if (!(await onTogglePin())) setRefused(true);
        }}
        aria-pressed={pinned}
        aria-label={pinned ? t("Unpin {title}", { title: form.title }) : t("Pin {title}", { title: form.title })}
        className={className}
      >
        {body}
      </button>
    );
  }
  return internal ? (
    <NavLink to={form.url} onClick={press.guard(onPick)} {...press.handlers} title={form.title} className={className}>{body}</NavLink>
  ) : (
    <a href={form.url} target="_blank" rel="noopener noreferrer" onClick={press.guard(onPick)} {...press.handlers} title={t("{title} (opens in a new tab)", { title: form.title })} className={className}>{body}</a>
  );
}

/**
 * Press and hold (touch, or a right click) to do something other than the
 * tap. A finger that moves is scrolling, and cancels it. The click that ends
 * a long press is swallowed by guard(), so the form doesn't open as well.
 */
function useLongPress(onLongPress: () => void) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  useEffect(() => cancel, []);
  return {
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        fired.current = false;
        if (e.pointerType !== "touch") return;
        start.current = { x: e.clientX, y: e.clientY };
        timer.current = window.setTimeout(() => {
          fired.current = true;
          cancel();
          onLongPress();
        }, LONG_PRESS_MS);
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = start.current;
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        if (!fired.current) onLongPress();
        fired.current = true;
      },
    },
    guard: (onClick: () => void) => (e: React.MouseEvent) => {
      if (fired.current) {
        e.preventDefault();
        fired.current = false;
        return;
      }
      onClick();
    },
  };
}
