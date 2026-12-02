import { NavLink, useLocation } from "react-router-dom";
import { Bell, CalendarDays, ChevronRight, ClipboardList, Contact, Home, LayoutGrid, Search, Settings, Sun } from "lucide-react";
import { ADMIN_AREA, isSiteSettingsOnly, useAuth } from "@/lib/auth";
import { useCaseManagementNav, useShowCaseload } from "@/lib/caseload";
import { useUnreadCount, useUrgentCount } from "@/lib/notifications";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { openLabPalette, type LayoutId } from "@/lib/styleLab";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { CountBadge, UnreadBubble } from "@/components/ui/badge";
import { ThemedLogo } from "@/components/shell/ThemedLogo";
import { isFormPath, isRosterPath, ROSTER_URL, useNavCatalog, useReviewCount } from "@/components/shell/navData";

/**
 * Style lab redesigns: navigation across the top instead of the sidebar, on a
 * computer (phones and iPads keep the dock).
 *   topbar  GitHub / Stripe: logo, site switcher, search, then a row of tabs
 *   sites   Airbnb: one row, the main places as a pill group in the middle
 *   guided  Typeform: just Today, Check-in and Forms
 */
interface Item {
  to: string;
  label: string;
  Icon: React.ElementType;
  lit: boolean;
  count?: number;
}

function useItems(layout: LayoutId): Item[] {
  const { can } = useAuth();
  const { pathname } = useLocation();
  const reviewCount = useReviewCount();
  const showCaseload = useShowCaseload();
  const caseNav = useCaseManagementNav();
  const rosterLit = isRosterPath(pathname);
  const formsLit = pathname === "/forms" || (isFormPath(pathname) && !rosterLit);
  const items: Item[] = [{ to: "/home", label: layout === "guided" ? "Today" : "Home", Icon: layout === "guided" ? Sun : Home, lit: pathname === "/home" }];
  if (can("roster.view")) {
    if (layout === "guided") {
      const review = can("roster.archive");
      items.push({ to: review ? "/roster/review" : ROSTER_URL, label: review ? "Check-in" : "Roster", Icon: Contact, lit: rosterLit, count: reviewCount });
    } else {
      items.push({ to: ROSTER_URL, label: layout === "sites" ? "Sites" : "Roster", Icon: Contact, lit: rosterLit, count: reviewCount });
    }
  }
  if (showCaseload && layout === "topbar") items.push({ to: caseNav.to, label: caseNav.label, Icon: ClipboardList, lit: pathname.startsWith(caseNav.to) });
  items.push({ to: "/forms", label: "Forms", Icon: LayoutGrid, lit: formsLit });
  if (can("calendar.view") && layout !== "guided") items.push({ to: "/calendar", label: "Calendar", Icon: CalendarDays, lit: pathname.startsWith("/calendar") });
  return items;
}

function RightSide({ layout }: { layout: LayoutId }) {
  const { user, can } = useAuth();
  const unread = useUnreadCount();
  const urgent = useUrgentCount();
  const isAdmin = ADMIN_AREA.some(can);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {layout === "topbar" ? (
        <button type="button" onClick={openLabPalette} className="lab-topsearch mr-1 hidden h-8 w-[260px] items-center gap-2 rounded-input border border-hairline bg-subtle px-2.5 text-label text-muted lg:flex">
          <Search className="h-4 w-4" /> Search residents and forms <kbd className="ml-auto rounded border border-hairline bg-surface px-1 text-micro font-semibold">Ctrl K</kbd>
        </button>
      ) : (
        <button type="button" onClick={openLabPalette} aria-label="Search residents and forms (Ctrl K)" title="Search (Ctrl K)" className="lab-iconbtn grid h-10 w-10 place-items-center rounded-pill text-muted hover:bg-subtle2 hover:text-ink">
          <Search className="h-[18px] w-[18px]" />
        </button>
      )}
      <NavLink to="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} title="Notifications" className={({ isActive }) => cn("lab-iconbtn relative grid h-10 w-10 place-items-center rounded-pill text-muted hover:bg-subtle2 hover:text-ink", isActive && "bg-navsel text-ink")}>
        <Bell className="h-[18px] w-[18px]" />
        <UnreadBubble count={unread} urgent={urgent} className="right-1 top-1 ring-surface" />
      </NavLink>
      {isAdmin && (
        <NavLink to={isSiteSettingsOnly(can) ? "/admin/people" : "/admin"} aria-label="Admin" title="Admin" className={({ isActive }) => cn("lab-iconbtn grid h-10 w-10 place-items-center rounded-pill text-muted hover:bg-subtle2 hover:text-ink", isActive && "bg-navsel text-ink")}>
          <Settings className="h-[18px] w-[18px]" />
        </NavLink>
      )}
      <NavLink to="/profile" title="Profile & settings" className={cn("lab-me flex items-center gap-2 rounded-pill", layout === "sites" && "border border-hairline py-1 pl-3 pr-1 shadow-card")}>
        {layout === "sites" && <span className="text-label font-semibold text-ink">{user?.name.split(" ")[0]}</span>}
        <Avatar name={user?.name ?? "?"} color={user?.avatarColor} size={30} />
      </NavLink>
    </div>
  );
}

export function LabTopNav({ layout }: { layout: LayoutId }) {
  const items = useItems(layout);
  const { can } = useAuth();
  const sel = useSiteSelection();

  if (layout === "topbar") {
    return (
      <header data-ui="lab-top" className="lab-top lab-top-bar shrink-0 border-b border-hairline bg-surface">
        <div className="flex h-14 items-center gap-3 px-5">
          <NavLink to="/home" className="flex items-center gap-2.5">
            <span className="flex h-9 w-8 items-center justify-center"><ThemedLogo /></span>
            <span className="font-heading text-body-lg font-bold text-ink">Lantern Forms</span>
          </NavLink>
          {can("roster.view") && sel.sites.length > 1 && (
            <>
              <span className="text-title-sm font-light text-strongline">/</span>
              <SitePicker codes={sel.codes} onChange={sel.setCodes} className="lab-sitepick" />
            </>
          )}
          <span className="flex-1" />
          <RightSide layout={layout} />
        </div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 [scrollbar-width:none]">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} className={cn("lab-tab flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-body font-medium", i.lit ? "border-teal font-semibold text-ink" : "border-transparent text-muted hover:text-ink")}>
              <i.Icon className="h-4 w-4" /> {i.label}
              {(i.count ?? 0) > 0 && <CountBadge count={i.count!} max={999} />}
            </NavLink>
          ))}
        </nav>
      </header>
    );
  }

  return (
    <header data-ui="lab-top" className={cn("lab-top shrink-0", layout === "sites" ? "lab-top-sites border-b border-hairline bg-surface" : "lab-top-guided")}>
      <div className={cn("flex items-center gap-3", layout === "sites" ? "h-[72px] px-8" : "h-16 px-8")}>
        <NavLink to="/home" className="flex items-center gap-2.5">
          <span className="flex h-11 w-10 items-center justify-center"><ThemedLogo /></span>
          {layout === "sites" && <span className="font-heading text-lead font-bold text-accent dark:text-white">Lantern Forms</span>}
        </NavLink>
        <span className="flex-1" />
        <nav aria-label="Main" className={cn("flex items-center gap-1", layout === "guided" && "rounded-[12px] bg-surface p-1 shadow-card ring-1 ring-hairline")}>
          {items.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              className={cn(
                "lab-pill flex h-10 items-center gap-2 px-4 text-body font-semibold",
                layout === "guided" ? "rounded-[9px]" : "rounded-pill",
                i.lit ? (layout === "guided" ? "bg-navy text-navy-fg" : "bg-navsel text-ink") : "text-muted hover:bg-subtle2 hover:text-ink"
              )}
            >
              {i.label}
              {(i.count ?? 0) > 0 && <CountBadge count={i.count!} max={999} />}
            </NavLink>
          ))}
        </nav>
        <span className="flex-1" />
        <RightSide layout={layout} />
      </div>
    </header>
  );
}

/** Workspace: where you are, as a path ("Forms / Hot Foods / Entries"), with search at the end. */
export function LabCrumbs() {
  const { pathname } = useLocation();
  const { categories } = useNavCatalog();
  const titleOf = (url: string) => categories.flatMap((c) => c.forms).find((f) => f.url === url)?.title;
  const seg = pathname.split("/").filter(Boolean);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, " ");
  let trail: { label: string; to?: string }[] = [];
  if (seg[0] === "f" || seg[0] === "apps") {
    const base = `/${seg[0]}/${seg[1]}`;
    trail = [{ label: "Forms", to: "/forms" }, { label: titleOf(base) ?? cap(seg[1] ?? "Form"), to: base }];
    if (seg[2]) trail.push({ label: cap(seg[2]) });
  } else if (seg[0] === "roster") {
    trail = [{ label: "Roster", to: "/roster" }, { label: seg[1] ? cap(seg[1]) : "Residents" }];
  } else if (seg[0] === "tenants") {
    trail = [{ label: "Roster", to: "/roster" }, { label: "Resident" }];
  } else if (seg[0] === "admin") {
    trail = [{ label: "Admin", to: "/admin" }, ...seg.slice(1, 2).map((s) => ({ label: cap(s) }))];
  } else {
    trail = [{ label: seg[0] ? cap(seg[0]) : "Home" }];
  }
  return (
    <div className="lab-crumbs flex h-11 shrink-0 items-center gap-1.5 px-4 text-label text-muted">
      {trail.map((t, i) => (
        <span key={`${t.label}-${i}`} className="flex min-w-0 items-center gap-1.5">
          {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />}
          {t.to && i < trail.length - 1 ? (
            <NavLink to={t.to} className="truncate rounded px-1 hover:bg-subtle2 hover:text-ink">{t.label}</NavLink>
          ) : (
            <span className="truncate px-1 font-semibold text-ink">{t.label}</span>
          )}
        </span>
      ))}
      <span className="flex-1" />
      <button type="button" onClick={openLabPalette} className="flex h-8 items-center gap-2 rounded-input px-2 hover:bg-subtle2 hover:text-ink">
        <Search className="h-4 w-4" /> Search <kbd className="rounded border border-hairline px-1 text-micro font-semibold">Ctrl K</kbd>
      </button>
    </div>
  );
}
