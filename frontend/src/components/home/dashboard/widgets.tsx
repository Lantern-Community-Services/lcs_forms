import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Code2,
  ExternalLink,
  FilePlus2,
  History,
  Inbox,
  LayoutGrid,
  ListChecks,
  Send,
  Sparkles,
  UserCheck,
  UserRound,
  Users,
  UsersRound,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { ActivityPanel, AttentionPanel, PanelHeader, PanelLink, PanelNote, dayLabel } from "@/components/home/panels";
import { StartFormTiles, useStartForms } from "@/components/home/StartForms";
import { Tag } from "@/components/ui/badge";
import { useAuth } from "@/lib/auth";
import { formatTime, nyNowMinutes, nyToday, relativeDayName, shortDay } from "@/lib/calendar";
import { formIcon } from "@/lib/formIcons";
import { useNotificationList, useUnreadNotifications } from "@/lib/notifications";
import { useCalendar, useCalendarCategories, useDashboard } from "@/lib/queries";
import { addDays } from "@/lib/recurrence";
import { useSiteSelection } from "@/lib/site";
import type { CalendarOccurrence, FormCategory, FormLink, HomeAppForm, HomeAppTile, HomeData, PermissionKey } from "@/lib/types";
import { cn } from "@/lib/utils";
import { reloadHint } from "@/lib/device";
import { colorMap, colorOf } from "@/screens/calendar/colors";
import { dateFormat, t, tc, tKey } from "@/lib/i18n";
import { formCountsId, isFormCounts, type WidgetId, type WidgetSize } from "./layout";

const SIZES: WidgetSize[] = ["small", "medium", "large", "full"];

/**
 * Everything a home dashboard widget can show. Each definition carries its own
 * metadata (palette title, description, icon), the widths it offers, who may
 * have it, and how it draws, so adding a widget is one entry here (plus its id
 * in layout.ts).
 *
 * Widgets that need data of their own (the calendar, notifications, the roster
 * by site) fetch it inside their component, so nothing is requested for a
 * widget that isn't on the dashboard (or open in the palette's preview).
 */

export type FormEntry = { form: FormLink; category: FormCategory };

/** What Home already has loaded, handed to every widget. */
export interface WidgetCtx {
  home?: HomeData;
  homeLoading: boolean;
  homeFailed: boolean;
  appTiles: HomeAppTile[];
  /** Some forms haven't answered yet, so appForms may not be all of them. */
  appTilesLoading: boolean;
  /** Counts still on the way, by form: how many it had last time, so its card holds their room (lib/homeCards). */
  appTilesToCome: Record<string, number>;
  /** Some forms are still checking whether anything needs the person, and how many items they had last time. */
  checking: boolean;
  /** Asking the forms failed: don't say all is clear. */
  unchecked: boolean;
  attentionToCome: number;
  /** The code forms whose counts this person gets (each one a widget), even with nothing to count right now. */
  appForms: HomeAppForm[];
  /** Unread notifications, once known: the notifications list steps aside when there are none. */
  unread?: number;
  categories: FormCategory[];
  favoriteForms: FormEntry[];
  totalForms: number;
}

type Can = (p: PermissionKey) => boolean;

export interface WidgetDef {
  id: WidgetId;
  title: string;
  description: string;
  icon: LucideIcon;
  /** The widths it can draw at; the dashboard picks one from the column it's in (narrowest offered in the narrow column). */
  sizes: WidgetSize[];
  /** Left out of the palette (and dropped from a saved layout) when false. */
  allowed?: (can: Can) => boolean;
  /** Not offered in the panel (a retired widget a saved layout may still name). */
  hidden?: boolean;
  /** How many counts it holds, so it gets that much of the counts row (a form's counts card). */
  span?: (ctx: WidgetCtx) => number;
  /** A count: as tall as itself, not stretched to the tallest widget in its row. */
  compact?: boolean;
  /** Nothing to show right now: skipped outside the editor, so it leaves no gap. */
  isEmpty?: (ctx: WidgetCtx) => boolean;
  render: (ctx: WidgetCtx, size: WidgetSize) => React.ReactNode;
}

const STAT: WidgetSize[] = ["small", "medium"];
const roster = (can: Can) => can("roster.view");
const calendar = (can: Can) => can("calendar.view");

export const WIDGETS: WidgetDef[] = [
  {
    id: "stat_attention",
    title: tKey("Attention count"),
    description: tKey("How many things need you, and how many are urgent."),
    icon: AlertTriangle,
    sizes: STAT,
    compact: true,
    render: ({ home, checking, unchecked }) => {
      const s = home?.stats;
      return (
        <StatTile
          icon={AlertTriangle}
          label={t("Needs your attention")}
          value={s ? String(s.attention) : "–"}
          note={s && s.urgent > 0 ? <Tag className="text-caption">{s.urgent === 1 ? t("1 urgent") : t("{n} urgent", { n: s.urgent })}</Tag> : s?.attention ? t("items") : checking ? t("checking…") : unchecked ? t("forms not checked") : t("all clear")}
          href="#attention"
        />
      );
    },
  },
  {
    id: "stat_submissions",
    title: tKey("Your submissions"),
    description: tKey("Forms you've sent in the last 7 days."),
    icon: Send,
    sizes: STAT,
    compact: true,
    render: ({ home }) => <StatTile icon={Send} label={t("Your submissions")} value={home ? String(home.stats.submissionsWeek) : "–"} note={t("last 7 days")} />,
  },
  {
    id: "stat_residents",
    title: tKey("Residents"),
    description: tKey("Active residents across your sites."),
    icon: UsersRound,
    sizes: STAT,
    compact: true,
    allowed: roster,
    render: ({ home }) => {
      const s = home?.stats;
      return (
        <StatTile
          icon={UsersRound}
          label={t("Residents at your sites")}
          value={s?.residents != null ? String(s.residents) : "–"}
          note={s?.sites?.length === 1 ? t("across 1 site") : t("across {n} sites", { n: s?.sites?.length ?? 0 })}
          href="/roster"
        />
      );
    },
  },
  {
    id: "stat_forms",
    title: tKey("Forms count"),
    description: tKey("How many forms you can open from the catalog."),
    icon: LayoutGrid,
    sizes: STAT,
    compact: true,
    render: ({ totalForms }) => <StatTile icon={LayoutGrid} label={t("Forms you can open")} value={String(totalForms)} note={t("in the catalog")} href="/forms" />,
  },
  {
    id: "stat_unread",
    title: tKey("Unread notifications"),
    description: tKey("Notifications you haven't opened yet."),
    icon: Bell,
    sizes: STAT,
    compact: true,
    render: () => <UnreadStat />,
  },
  {
    id: "stat_today",
    title: tKey("Events today"),
    description: tKey("How many calendar events are on today."),
    icon: CalendarDays,
    sizes: STAT,
    compact: true,
    allowed: calendar,
    render: () => <TodayStat />,
  },
  {
    id: "stat_checkins",
    title: tKey("Check-ins due"),
    description: tKey("Residents at your sites due a check-in, to keep on the roster or remove."),
    icon: UserCheck,
    sizes: STAT,
    compact: true,
    allowed: (can) => can("roster.archive"),
    isEmpty: ({ home }) => home != null && !home.stats.checkins,
    render: ({ home }) => {
      const c = home?.stats.checkins;
      return (
        <StatTile
          icon={UserCheck}
          label={t("Check-ins due")}
          value={c ? String(c.people) : "–"}
          note={!c ? "" : c.people ? (c.sites === 1 ? t("across 1 site") : t("across {n} sites", { n: c.sites })) : t("everyone seen lately")}
          href="/roster/review"
        />
      );
    },
  },
  {
    // Retired: each form's counts are a widget of their own now (formCountsWidget). A saved
    // layout that still has it gets them in its place once the forms are known.
    id: "form_stats",
    title: tKey("Form counts"),
    description: tKey("Counts from your forms."),
    icon: Sparkles,
    sizes: STAT,
    compact: true,
    hidden: true,
    isEmpty: () => true,
    render: () => (
      <WidgetCard title={t("Form counts")} icon={Sparkles}>
        <PanelNote>{t("Loading your forms' counts…")}</PanelNote>
      </WidgetCard>
    ),
  },
  {
    id: "attention",
    title: tKey("Needs your attention"),
    description: tKey("Residents due a check-in, drafts to finish, anything a form flags for you."),
    icon: ListChecks,
    sizes: SIZES,
    render: ({ home, homeLoading, homeFailed, checking, unchecked, attentionToCome }, size) => (
      <AttentionPanel home={home} loading={homeLoading} failed={homeFailed} checking={checking} unchecked={unchecked} toCome={attentionToCome} compact={size === "small"} className="h-full" />
    ),
  },
  {
    id: "activity",
    title: tKey("Recent activity"),
    description: tKey("What happened lately: your own, or your sites' if you manage them."),
    icon: History,
    sizes: SIZES,
    render: ({ home, homeLoading, homeFailed }, size) => (
      <ActivityPanel home={home} loading={homeLoading} failed={homeFailed} limit={3} wideLimit={size === "small" ? 4 : size === "medium" ? 6 : 8} className="h-full" />
    ),
  },
  {
    // Pinned forms and Recently used were widgets of their own; they're this one now (layout.ts RETIRED).
    id: "start_forms",
    title: tKey("Start a form"),
    description: tKey("Big buttons for your pinned forms, then the ones you've used lately and the ones your role uses most."),
    icon: FilePlus2,
    sizes: SIZES,
    render: (ctx, size) => <StartFormsWidget ctx={ctx} size={size} />,
  },
  {
    id: "calendar",
    title: tKey("Upcoming events"),
    description: tKey("The next two weeks on the calendar, for your sites."),
    icon: CalendarDays,
    sizes: SIZES,
    allowed: calendar,
    render: (_ctx, size) => <CalendarWidget size={size} />,
  },
  {
    id: "notifications",
    title: tKey("Notifications"),
    description: tKey("Your unread notifications."),
    icon: Inbox,
    sizes: SIZES,
    // Nothing unread: no "You're all caught up" card taking a place on the page.
    isEmpty: ({ unread }) => unread === 0,
    render: (_ctx, size) => <NotificationsWidget size={size} />,
  },
  {
    id: "roster_sites",
    title: tKey("Roster by site"),
    description: tKey("Residents and check-ins due at each of your sites."),
    icon: Users,
    sizes: SIZES,
    allowed: roster,
    isEmpty: ({ home }) => home != null && !home.rosterSites?.length,
    render: (_ctx, size) => <RosterSitesWidget size={size} />,
  },
  {
    id: "quick_actions",
    title: tKey("Shortcuts"),
    description: tKey("Filled in for you: your sites' rosters and the screens your role works in (your forms are in Start a form)."),
    icon: ClipboardCheck,
    sizes: SIZES,
    render: (ctx, size) => <QuickActionsWidget ctx={ctx} size={size} />,
  },
];

export const WIDGET_BY_ID = new Map<WidgetId, WidgetDef>(WIDGETS.map((w) => [w.id, w]));

/** A widget's name in the person's language. A form's counts widget is named after the form, which stays as written. */
export const widgetTitle = (w: WidgetDef) => (isFormCounts(w.id) ? w.title : t(w.title));
/** A widget's line in the palette, in the person's language (a form's counts widget has its own, already translated). */
export const widgetDescription = (w: WidgetDef) => (isFormCounts(w.id) ? w.description : t(w.description));

/** One code form's counts that it posts for this person (none when there's nothing to count right now). */
export const tilesOf = (ctx: WidgetCtx, slug: string) => ctx.appTiles.filter((tile) => tile.form === slug);

/**
 * A code form's counts as a widget of its own ("Shelter Incident Reports":
 * open incidents, incidents this week), so someone who never deals with
 * incidents can leave them off and keep Petty Cash. Offered only for the forms
 * whose counts the person gets (the server checks the form's access and its
 * home roles). A form posts a count only when there's something to count, so
 * with nothing today the widget steps aside, leaving no gap, and comes back
 * when there is. While its counts are on the way it holds the room they took
 * last time, so the page doesn't move when they arrive.
 */
export function formCountsWidget(form: HomeAppForm): WidgetDef {
  return {
    id: formCountsId(form.slug),
    title: tc(form.title),
    // Built while rendering (HomeDashboard's useHomeLayout), so in the person's language.
    description: t("What {form} counts for you. Shows when there's something to count.", { form: tc(form.title) }),
    icon: formIcon(form.icon ?? "clipboard"),
    sizes: STAT,
    compact: true,
    span: (ctx) => Math.max(1, tilesOf(ctx, form.slug).length || (ctx.appTilesToCome[form.slug] ?? 0)),
    isEmpty: (ctx) => tilesOf(ctx, form.slug).length === 0 && !ctx.appTilesToCome[form.slug],
    render: (ctx) => <FormCountsCard form={form} tiles={tilesOf(ctx, form.slug)} toCome={ctx.appTilesToCome[form.slug]} loading={ctx.appTilesLoading} />,
  };
}

/** A count's label as a caption under its number ("open shelter incidents" → "Open shelter incidents"). */
function countLabel(label: string) {
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * One form's counts in one card: the form named once at the top with a button
 * that opens it (its words from the form: "Report an incident"; else "Open"),
 * then each count beside the next, each opening its own list. `toCome`: that many
 * counts are on their way, so it's drawn at the size it will be.
 */
export function FormCountsCard({ form, tiles, loading, toCome = 0 }: { form: HomeAppForm; tiles: HomeAppTile[]; loading: boolean; toCome?: number }) {
  const Icon = formIcon(form.icon ?? "clipboard");
  const action = tiles.find((tile) => tile.action)?.action ?? t("Open");
  return (
    <section className="enter-up flex h-full min-w-0 flex-col rounded-card border border-hairline bg-surface shadow-card">
      <div className="flex min-w-0 items-center gap-2 px-5 pt-3.5">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-label font-semibold text-muted">
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          <span className="truncate">{tc(form.title)}</span>
        </span>
        <PanelLink to={`/apps/${form.slug}`}>{action}</PanelLink>
      </div>
      {tiles.length === 0 && toCome > 0 ? (
        <div className="flex min-w-0 flex-1 divide-x divide-hairline pb-1" role="status" aria-label={t("Loading {form}", { form: tc(form.title) })}>
          {Array.from({ length: toCome }, (_, i) => (
            <div key={i} className="flex min-w-0 flex-1 flex-col justify-end px-5 pb-3 pt-1.5" aria-hidden>
              {/* The same lines of text as a count (an invisible character keeps their height), so nothing moves when it's in. */}
              <span className="flex items-center text-display font-heading font-extrabold leading-tight">&#8203;<span className="bill-skeleton-shimmer h-6 w-9 rounded-input" /></span>
              <span className="flex items-center text-label leading-snug">&#8203;<span className="bill-skeleton-shimmer h-3 w-28 max-w-full rounded-input" /></span>
            </div>
          ))}
        </div>
      ) : tiles.length === 0 ? (
        <p className="px-5 pb-4 pt-1.5 text-label text-muted">{loading ? t("Loading…") : t("Nothing to count right now. This shows when there is.")}</p>
      ) : (
        <div className="flex min-w-0 flex-1 divide-x divide-hairline pb-1">
          {tiles.map((tile) => (
            <Link key={tile.id} to={tile.href} className="group flex min-w-0 flex-1 flex-col justify-end px-5 pb-3 pt-1.5 hover:bg-rowhover/60">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="text-display font-heading font-extrabold leading-tight text-ink">{tile.value}</span>
                {tile.hint && <span className="truncate text-label text-muted">{tile.hint}</span>}
              </span>
              <span className="line-clamp-2 text-label leading-snug text-muted group-hover:text-ink">{countLabel(tile.label)}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

/** How many rows a list widget shows at each width. */
const ROWS: Record<WidgetSize, number> = { small: 3, medium: 5, large: 6, full: 6 };

// ── Shared pieces ────────────────────────────────────────────────────────

function WidgetCard({ title, icon: Icon, count, link, children, className }: {
  title: string;
  icon?: LucideIcon;
  count?: number;
  link?: { to: string; label: string };
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("enter-up flex h-full min-w-0 flex-col rounded-card border border-hairline bg-surface shadow-card", className)}>
      <PanelHeader title={title} count={count}>
        {link ? (
          <PanelLink to={link.to}>{link.label}</PanelLink>
        ) : Icon ? (
          <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        ) : null}
      </PanelHeader>
      {children}
    </section>
  );
}

function StatTile({ icon: Icon, label, value, note, href }: { icon: LucideIcon; label: string; value: string; note: React.ReactNode; href?: string }) {
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-label font-semibold text-muted">
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
      <span className="flex items-baseline gap-2.5">
        <span className="text-display font-heading font-extrabold leading-tight text-ink">{value}</span>
        <span className="text-label text-muted">{note}</span>
      </span>
    </>
  );
  const cls = "enter-up flex h-full flex-col justify-center gap-1 rounded-card border border-hairline bg-surface px-5 py-4 shadow-card";
  return href?.startsWith("/") ? (
    <Link to={href} className={cn(cls, "hover:border-strongline")}>{body}</Link>
  ) : href ? (
    <a href={href} className={cn(cls, "hover:border-strongline")}>{body}</a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function when(iso: string) {
  const d = new Date(iso);
  return `${dayLabel(d)}, ${dateFormat({ hour: "numeric", minute: "2-digit" }).format(d)}`;
}

// ── Stats with data of their own ─────────────────────────────────────────

function UnreadStat() {
  const { data } = useUnreadNotifications();
  const note = !data?.unread ? t("all read") : data.urgent ? (data.urgent === 1 ? t("1 urgent") : t("{n} urgent", { n: data.urgent })) : t("to read");
  return <StatTile icon={Bell} label={t("Unread notifications")} value={data ? String(data.unread) : "–"} note={note} href={data?.urgent ? "/notifications?show=urgent" : "/notifications"} />;
}

function useUpcoming(days: number) {
  const { param } = useSiteSelection();
  const today = nyToday();
  const q = useCalendar(today, addDays(today, days - 1), param);
  const now = nyNowMinutes();
  // Today's events that have already ended aren't "upcoming".
  const items = (q.data?.items ?? [])
    .filter((o) => !(o.endDate === today && !o.allDay && o.endTime && toMinutes(o.endTime) < now) && o.endDate >= today)
    .sort((a, b) => (a.startDate === b.startDate ? (a.allDay ? -1 : b.allDay ? 1 : (a.startTime ?? "").localeCompare(b.startTime ?? "")) : a.startDate.localeCompare(b.startDate)));
  return { ...q, items, today };
}

const toMinutes = (time: string) => +time.slice(0, 2) * 60 + +time.slice(3, 5);

function TodayStat() {
  const { items, isLoading, today } = useUpcoming(1);
  const n = items.filter((o) => o.startDate <= today).length;
  const next = items.find((o) => !o.allDay && o.startTime);
  return (
    <StatTile
      icon={CalendarDays}
      label={t("Events today")}
      value={isLoading ? "–" : String(n)}
      note={next?.startTime ? t("next at {time}", { time: formatTime(next.startTime) }) : t("on the calendar")}
      href="/calendar?view=day"
    />
  );
}

// ── List widgets ─────────────────────────────────────────────────────────

// One column of four in the narrow column; otherwise a row or two of the grid. The "All forms" tile comes after.
const START_COUNT: Record<WidgetSize, number> = { small: 4, medium: 3, large: 5, full: 7 };
const START_COLS: Record<WidgetSize, string> = {
  small: "grid-cols-1",
  medium: "grid-cols-2",
  large: "grid-cols-2 lg:grid-cols-3",
  full: "grid-cols-3 xl:grid-cols-4",
};

/**
 * "Start a form": pinned forms, then recently used ones, then the ones the
 * person's groups and role use most (the server's shortcutForms), as big tiles.
 * The phone's Home has the same.
 */
function StartFormsWidget({ ctx, size }: { ctx: WidgetCtx; size: WidgetSize }) {
  const items = useStartForms(ctx.favoriteForms, ctx.home?.recentForms, ctx.categories, START_COUNT[size], ctx.home?.shortcutForms);
  return (
    <WidgetCard title={t("Start a form")} link={{ to: "/forms", label: t("All forms") }}>
      <StartFormTiles items={items} allFormsCount={ctx.totalForms} columns={START_COLS[size]} className="p-3 xl:p-4" />
    </WidgetCard>
  );
}

/**
 * The same event put on several sites' calendars (a training, a holiday) is one
 * row, "6 sites", rather than six rows of the same thing. Same title, day and
 * start time counts as the same event.
 */
function groupRepeats(items: CalendarOccurrence[]) {
  const out: { o: CalendarOccurrence; n: number; sites: Set<string> }[] = [];
  const at = new Map<string, number>();
  for (const o of items) {
    const k = `${o.title.trim().toLowerCase()}|${o.startDate}|${o.allDay ? "all day" : (o.startTime ?? "")}`;
    const i = at.get(k);
    if (i == null) {
      at.set(k, out.length);
      out.push({ o, n: 1, sites: new Set(o.sites.map((s) => s.code)) });
    } else {
      out[i].n++;
      o.sites.forEach((s) => out[i].sites.add(s.code));
    }
  }
  return out.map(({ o, n, sites }) => ({ o, more: n < 2 ? null : sites.size > 1 ? t("{n} sites", { n: sites.size }) : t("{n} events", { n }) }));
}

function CalendarWidget({ size }: { size: WidgetSize }) {
  const { items, isLoading, isError, today } = useUpcoming(14);
  const { data: categories } = useCalendarCategories();
  const colors = colorMap(categories);
  const shown = groupRepeats(items).slice(0, ROWS[size] + 1);
  return (
    <WidgetCard title={t("Upcoming events")} link={{ to: "/calendar", label: t("Calendar") }}>
      {isLoading ? (
        <PanelNote>{t("Loading…")}</PanelNote>
      ) : isError ? (
        <PanelNote>{t("The calendar didn't load.")} {reloadHint()}</PanelNote>
      ) : shown.length === 0 ? (
        <PanelNote>{t("Nothing on the calendar for the next two weeks.")}</PanelNote>
      ) : (
        <ul className="py-1">
          {shown.map(({ o, more }) => (
            <li key={o.key}>
              <EventRow o={o} more={more} today={today} color={colorOf(colors, o.categoryId).solid} />
            </li>
          ))}
        </ul>
      )}
    </WidgetCard>
  );
}

/** "Mon" from "2026-11-23", in the person's language (the date as written, no time zone to shift it; shown in capitals). */
function weekdayShort(iso: string) {
  return dateFormat({ weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)).replace(/\.$/, "");
}

/** `more`: how many sites (or times) it's on, when several have the same event; said in place of its place. */
function EventRow({ o, more, today, color }: { o: CalendarOccurrence; more?: string | null; today: string; color: string }) {
  const day = o.startDate < today ? today : o.startDate;
  const dayName = relativeDayName(day, today) ?? shortDay(day);
  const time = o.allDay ? t("All day") : o.startTime ? formatTime(o.startTime) : "";
  return (
    <Link to={`/calendar?view=day&date=${day}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-rowhover xl:px-5">
      {/* A date block, the event's category colour as a dot under the day (no stripe down the side). */}
      <span className="flex w-11 shrink-0 flex-col items-center justify-center rounded-[9px] bg-subtle py-1.5" aria-hidden>
        <span className="text-micro font-extrabold uppercase text-muted">{weekdayShort(day)}</span>
        <span className="font-heading text-lead font-extrabold leading-none text-ink">{Number(day.slice(8, 10))}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-body font-bold text-ink">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
          <span className="truncate">{o.title}</span>
          {o.pending && <Tag className="shrink-0">{t("Pending")}</Tag>}
        </span>
        <span className="block truncate text-caption text-muted">{[`${dayName}${time ? ` · ${time}` : ""}`, more ?? o.location].filter(Boolean).join(" · ")}</span>
      </span>
    </Link>
  );
}

function NotificationsWidget({ size }: { size: WidgetSize }) {
  const { data, isLoading, isError } = useNotificationList("unread");
  // Urgent first, then newest.
  const all = data?.pages[0]?.items ?? [];
  const items = [...all.filter((n) => n.urgent), ...all.filter((n) => !n.urgent)].slice(0, ROWS[size]);
  const unread = data?.pages[0]?.unread ?? 0;
  return (
    <WidgetCard title={t("Notifications")} count={unread} link={{ to: "/notifications", label: t("See all") }}>
      {isLoading ? (
        <PanelNote>{t("Loading…")}</PanelNote>
      ) : isError ? (
        <PanelNote>{t("This didn't load.")} {reloadHint()}</PanelNote>
      ) : items.length === 0 ? (
        <PanelNote>{t("You're all caught up.")}</PanelNote>
      ) : (
        <ul className="py-1">
          {items.map((n) => (
            <li key={n.id}>
              <Link to={`/notifications/${n.id}`} className="flex items-start gap-3 px-4 py-2 hover:bg-rowhover xl:px-5">
                <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.urgent ? "bg-status-redDot" : "bg-accent")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-bold text-ink">
                    {n.urgent && <span className="mr-1 text-status-redText">{t("Urgent:")}</span>}
                    {n.title}
                  </span>
                  <span className="block truncate text-caption text-muted">{[n.sourceLabel, when(n.createdAt)].filter(Boolean).join(" · ")}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </WidgetCard>
  );
}

function RosterSitesWidget({ size }: { size: WidgetSize }) {
  const { data, isLoading, isError } = useDashboard();
  // The review bar is for people who can Keep or Remove; anyone else just sees head counts.
  const reviews = useAuth().can("roster.archive");
  const sites = [...(data?.sites ?? [])].sort((a, b) => b.attentionCount - a.attentionCount || b.activeCount - a.activeCount);
  const shown = sites.slice(0, ROWS[size] + 2);
  return (
    <WidgetCard title={t("Roster by site")} link={{ to: "/roster/overview", label: t("Overview") }}>
      {isLoading ? (
        <PanelNote>{t("Loading…")}</PanelNote>
      ) : isError ? (
        <PanelNote>{t("The roster didn't load.")} {reloadHint()}</PanelNote>
      ) : shown.length === 0 ? (
        <PanelNote>{t("No sites to show.")}</PanelNote>
      ) : (
        <>
          <ul className="py-1">
            {shown.map((s) => {
              const share = s.activeCount ? Math.min(1, s.attentionCount / s.activeCount) : 0;
              return (
                <li key={s.id}>
                  <Link
                    to={s.attentionCount ? `/roster/review?site=${encodeURIComponent(s.code)}` : `/roster?site=${encodeURIComponent(s.code)}`}
                    className="flex items-center gap-3 px-4 py-2 hover:bg-rowhover xl:px-5"
                  >
                    {/* A count pill rather than a bar: a column of bars full to the end read as stray dashes. */}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-bold text-ink">{s.name}</span>
                      <span className="block text-caption text-muted">
                        {s.activeCount === 1 ? t("1 resident") : t("{n} residents", { n: s.activeCount })}
                        {reviews && s.attentionCount > 0 && share < 1 ? ` · ${t("{n}% seen lately", { n: Math.round((1 - share) * 100) })}` : ""}
                      </span>
                    </span>
                    {reviews && (
                      s.attentionCount ? (
                        <Tag className="shrink-0">{t("{n} to check", { n: s.attentionCount })}</Tag>
                      ) : (
                        <span className="flex shrink-0 items-center gap-1 text-caption font-semibold text-status-greenText"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> {t("All seen")}</span>
                      )
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          {sites.length > shown.length && <p className="px-4 pb-3 text-caption text-muted xl:px-5">{sites.length - shown.length === 1 ? t("and 1 more site") : t("and {n} more sites", { n: sites.length - shown.length })}</p>}
        </>
      )}
    </WidgetCard>
  );
}

const SHORTCUT_COLS: Record<WidgetSize, string> = {
  small: "grid-cols-1 xl:grid-cols-2",
  medium: "grid-cols-2",
  large: "grid-cols-2 xl:grid-cols-3",
  full: "grid-cols-3 xl:grid-cols-5",
};

/** How many shortcuts each width shows: a full row or two of its grid. */
const SHORTCUT_COUNT: Record<WidgetSize, number> = { small: 4, medium: 6, large: 9, full: 10 };

type Shortcut = { to: string; label: string; icon: React.ElementType; external?: boolean };

/**
 * Shortcuts, filled in for the person rather than picked: each of their sites'
 * rosters when they have a few, then the screens their role works in. Forms
 * aren't here: pinned, recent and the ones their role uses most are all in
 * Start a form, so the two widgets never list the same form.
 */
function QuickActionsWidget({ ctx, size }: { ctx: WidgetCtx; size: WidgetSize }) {
  const { can } = useAuth();
  const sites = ctx.home?.rosterSites ?? [];
  // A site's roster is worth a shortcut when there are only a few; an Admin's twenty aren't.
  const siteLinks: Shortcut[] = sites.length > 1 && sites.length <= 3 ? sites.map((s) => ({ to: `/roster?site=${encodeURIComponent(s.code)}`, label: t("{site} roster", { site: s.name }), icon: Users })) : [];
  const screens: (Shortcut & { show: boolean })[] = [
    { to: "/roster/review", label: t("Review residents"), icon: ListChecks, show: can("roster.archive") },
    { to: "/roster/attendance", label: t("Attendance"), icon: ClipboardCheck, show: can("roster.edit") },
    { to: "/roster", label: t("Roster"), icon: Users, show: can("roster.view") && siteLinks.length === 0 },
    { to: "/admin/people", label: can("users.manage") ? t("People") : t("Site settings"), icon: UserRound, show: can("users.manage") || can("users.manageSite") },
    { to: "/admin/builder", label: t("Build a form"), icon: FilePlus2, show: can("forms.manage") },
    { to: "/admin/apps", label: t("Code forms"), icon: Code2, show: can("apps.develop") },
    { to: "/calendar", label: t("Calendar"), icon: CalendarDays, show: can("calendar.view") },
    { to: "/notifications", label: t("Notifications"), icon: Bell, show: true },
  ];
  const shown = [...siteLinks, ...screens.filter((s) => s.show)].slice(0, SHORTCUT_COUNT[size]);
  const className = "flex min-h-[44px] items-center gap-2.5 rounded-input bg-subtle px-3 py-2 text-label font-bold leading-snug text-ink hover:bg-subtle2";
  return (
    <WidgetCard title={t("Shortcuts")} icon={Zap}>
      <ul className={cn("grid gap-2 p-3 xl:p-4", SHORTCUT_COLS[size])}>
        {shown.map((a) => {
          const body = (
            <>
              <a.icon className="h-4 w-4 shrink-0 text-accent dark:text-white" />
              {/* Two lines before it's cut: "Laundry Ass…" told nobody which form it was. */}
              <span className="line-clamp-2 min-w-0 flex-1">{a.label}</span>
              {a.external && <ExternalLink className="h-3 w-3 shrink-0 opacity-50" aria-hidden />}
            </>
          );
          return (
            <li key={a.to}>
              {a.external ? (
                <a href={a.to} target="_blank" rel="noopener noreferrer" title={t("{title} (opens in a new tab)", { title: a.label })} className={className}>{body}</a>
              ) : (
                <Link to={a.to} title={a.label} className={className}>{body}</Link>
              )}
            </li>
          );
        })}
      </ul>
    </WidgetCard>
  );
}
