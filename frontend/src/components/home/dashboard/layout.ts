import { readStoredJson, writeStorage } from "@/lib/storage";
import { t, tKey } from "@/lib/i18n";

/**
 * A home dashboard layout: which widgets, in what order, and where each sits.
 *
 * The page has three places, so it stays tidy whatever someone picks:
 *   top   counts (the stat tiles and each form's counts), in a row whose tiles
 *         grow to fill it, so a row is never left with a hole;
 *   main  the wide column, for lists that need the room;
 *   side  the narrow column beside it.
 * Each column is a stack, as tall as its widgets, so a short widget next to a
 * long one leaves no gap under it. On a narrower screen (an iPad upright) the
 * columns become one, main first.
 *
 * Kept per person and per device (localStorage): an iPad and a desktop have
 * different room, so each keeps its own arrangement. Nothing saved yet means
 * the layout suggested for the person's work (suggestedPreset): a Program
 * Director doesn't start on the same page as a Residential Aide.
 */

/**
 * Stored in saved layouts: never rename one. A widget's title can change
 * freely; its id can't.
 */
export type BuiltinWidgetId =
  | "stat_attention"
  | "stat_submissions"
  | "stat_residents"
  | "stat_forms"
  | "stat_unread"
  | "stat_today"
  | "stat_checkins"
  /** Retired: every code form's counts in one widget. Saved layouts that have it get each form's own widget instead (expandFormStats). */
  | "form_stats"
  | "attention"
  | "activity"
  | "start_forms"
  | "calendar"
  | "notifications"
  | "roster_sites"
  | "quick_actions";

/** One code form's counts ("form:shelter-incidents"), so each form's can be had or left off on its own. */
export type FormCountsId = `form:${string}`;

export type WidgetId = BuiltinWidgetId | FormCountsId;

export const isFormCounts = (id: string): id is FormCountsId => id.startsWith("form:");
export const formCountsId = (slug: string): FormCountsId => `form:${slug}`;
export const slugOf = (id: FormCountsId) => id.slice(5);
const FORM_ID = /^form:[a-z][a-z0-9-]{0,59}$/;

/** The width a widget draws itself at (widgets.tsx). Picked from where it sits, no longer by hand. */
export type WidgetSize = "small" | "medium" | "large" | "full";

export type Zone = "top" | "main" | "side";

export interface LayoutItem {
  id: WidgetId;
  zone: Zone;
}

/** Counts: they only go in the top row. */
const COUNTS = new Set<string>(["stat_attention", "stat_submissions", "stat_residents", "stat_forms", "stat_unread", "stat_today", "stat_checkins", "form_stats"]);
/** Lists that read best in the narrow column when added. */
const NARROW = new Set<string>(["calendar", "notifications", "quick_actions", "roster_sites"]);
/**
 * Retired widgets and what a saved layout gets in their place: "Pinned forms"
 * and "Recently used" are both part of "Start a form" now (pinned first, then
 * recent), so a page never lists the same form twice.
 */
const RETIRED: Partial<Record<string, BuiltinWidgetId>> = { pinned: "start_forms", recent_forms: "start_forms" };

/**
 * A count that says the same as a list: while the list is on the page, the
 * count steps aside ("Needs your attention 5" above "Needs your attention 5"
 * said it twice).
 */
export const COVERED_BY: Partial<Record<WidgetId, WidgetId>> = { stat_attention: "attention", stat_unread: "notifications" };

export const isCount = (id: WidgetId) => COUNTS.has(id) || isFormCounts(id);
export const zonesFor = (id: WidgetId): Zone[] => (isCount(id) ? ["top"] : ["main", "side"]);
/** Where a widget goes when it's added from the panel. */
export const defaultZone = (id: WidgetId): Zone => (isCount(id) ? "top" : NARROW.has(id) ? "side" : "main");

/** English, marked for translating: t(ZONE_LABEL[zone]) where it's shown. */
export const ZONE_LABEL: Record<Zone, string> = { top: tKey("Counts row"), main: tKey("Wide column"), side: tKey("Narrow column") };

const VERSION = 2;
const key = (userId: string) => `ln.home.dashboard.${userId}`;

/**
 * The saved layout, cleaned up: unknown or no-longer-allowed widgets and
 * repeats are dropped, and a widget in a place it can't go is moved to its
 * own. A layout saved before the columns (version 1: ids with S / M / L / Full)
 * is carried over: counts to the top row, small widgets to the narrow column,
 * large and full ones to the wide column, and medium ones shared between the
 * two. Null when nothing is saved, so the caller uses the suggested layout.
 */
export function loadLayout(userId: string, allowed: (id: WidgetId) => boolean): LayoutItem[] | null {
  return parseLayout(readStoredJson(key(userId)), allowed);
}

function parseLayout(raw: unknown, allowed: (id: WidgetId) => boolean): LayoutItem[] | null {
  if (!raw || typeof raw !== "object") return null;
  const { version, items } = raw as { version?: unknown; items?: unknown };
  if (!Array.isArray(items)) return null;
  if (version === 1) return clean(fromV1(items), allowed);
  if (version !== VERSION) return null;
  return clean(items, allowed);
}

function fromV1(items: unknown[]): unknown[] {
  let mediums = 0;
  return items.map((it) => {
    if (!it || typeof it !== "object") return it;
    const { id, size } = it as { id?: unknown; size?: unknown };
    if (typeof id !== "string") return it;
    const zone: Zone = COUNTS.has(id) ? "top" : size === "small" ? "side" : size === "medium" ? (mediums++ % 2 === 0 ? "main" : "side") : "main";
    return { id, zone };
  });
}

export function saveLayout(userId: string, items: LayoutItem[]) {
  writeStorage(key(userId), JSON.stringify({ version: VERSION, items }));
}

export function clean(items: unknown[], allowed: (id: WidgetId) => boolean): LayoutItem[] {
  const seen = new Set<string>();
  const out: LayoutItem[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const { id: saved, zone } = it as { id?: unknown; zone?: unknown };
    const id = typeof saved === "string" ? (RETIRED[saved] ?? saved) : saved;
    if (typeof id !== "string" || seen.has(id) || (isFormCounts(id) && !FORM_ID.test(id)) || !allowed(id as WidgetId)) continue;
    seen.add(id);
    const zones = zonesFor(id as WidgetId);
    out.push({ id: id as WidgetId, zone: zones.includes(zone as Zone) ? (zone as Zone) : defaultZone(id as WidgetId) });
  }
  return out;
}

/**
 * A layout from before each form's counts had a widget of their own has the
 * one "form_stats" widget: it becomes a counts widget for each of the forms
 * (not already on the page), where it was. Unchanged until the forms are known.
 */
export function expandFormStats(items: LayoutItem[], formSlugs: string[] | null): LayoutItem[] {
  const at = items.findIndex((x) => x.id === "form_stats");
  if (at < 0 || !formSlugs) return items;
  const have = new Set(items.map((x) => x.id));
  const add = formSlugs.map(formCountsId).filter((id) => !have.has(id)).map((id): LayoutItem => ({ id, zone: "top" }));
  return [...items.slice(0, at), ...add, ...items.slice(at + 1)];
}

export function sameLayout(a: LayoutItem[], b: LayoutItem[]) {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id && x.zone === b[i].zone);
}

/** The widgets in one place, in order. */
export const inZone = (items: LayoutItem[], zone: Zone) => items.filter((x) => x.zone === zone);

/**
 * Puts `id` in `zone`, just before `before` (another widget there), or at the
 * end of the zone when `before` is null. Order across the whole list is kept,
 * so each zone reads in list order.
 */
export function place(items: LayoutItem[], id: WidgetId, zone: Zone, before: WidgetId | null): LayoutItem[] {
  const me = items.find((x) => x.id === id);
  if (!me || !zonesFor(id).includes(zone)) return items;
  const rest = items.filter((x) => x.id !== id);
  const moved = { ...me, zone };
  let at: number;
  if (before) {
    at = rest.findIndex((x) => x.id === before);
    if (at < 0) at = rest.length;
  } else {
    // After the last widget already in that zone (or at the end).
    let last = -1;
    rest.forEach((x, i) => x.zone === zone && (last = i));
    at = last + 1 || rest.length;
  }
  const next = [...rest.slice(0, at), moved, ...rest.slice(at)];
  return sameLayout(next, items) ? items : next;
}

/** One step earlier (-1) or later (1) among the widgets in its own zone. */
export function nudge(items: LayoutItem[], id: WidgetId, by: -1 | 1): LayoutItem[] {
  const me = items.find((x) => x.id === id);
  if (!me) return items;
  const zone = inZone(items, me.zone);
  const i = zone.findIndex((x) => x.id === id);
  const j = i + by;
  if (j < 0 || j >= zone.length) return items;
  // Before the neighbour when going up; before the one after it when going down.
  const before = by < 0 ? zone[j].id : (zone[j + 1]?.id ?? null);
  return place(items, id, me.zone, before);
}

/** To the other column (wide ↔ narrow), at its end. Counts stay in their row. */
export function swapColumn(items: LayoutItem[], id: WidgetId): LayoutItem[] {
  const me = items.find((x) => x.id === id);
  if (!me || me.zone === "top") return items;
  return place(items, id, me.zone === "main" ? "side" : "main", null);
}

// ── Layouts for each kind of work ────────────────────────────────────────

/**
 * The kinds of work people do on the site, each with a layout of its own. The
 * roles are broad (most of the staff are Site Staff, from Residential Aides to
 * Case Managers and Shift Supervisors), so the person's job title says more.
 */
export type Work = "frontline" | "casework" | "shift" | "site" | "office" | "security" | "leadership";

export interface Preset {
  id: Work | "quick" | "everything";
  title: string;
  /** Who it's for, in a few words ("Program Directors and site managers"). */
  who: string;
  description: string;
  /** Widgets the person can't have (no roster, no calendar, a form they don't get) are skipped when it's applied. */
  items: LayoutItem[];
}

const T = (id: WidgetId): LayoutItem => ({ id, zone: "top" });
const M = (id: WidgetId): LayoutItem => ({ id, zone: "main" });
const S = (id: WidgetId): LayoutItem => ({ id, zone: "side" });
const F = (slug: string): LayoutItem => T(formCountsId(slug));

/** The code forms the layouts name (a form the person doesn't get is skipped). */
const INCIDENTS = ["shelter-incidents", "supportive-incidents"];

const LEADER = /\b(chief|vice president|vp|executive director|deputy)\b/;
const OFFICE_LEADER = /\b(chief|executive director)\b/;
const SECURITY = /\bsecurity\b/;
const CASEWORK = /case manag|social work|housing (stability )?(specialist|manager)|harm reduction|clinic|therap|counsel|lmsw|care coordinat|peer/;
const SHIFT = /shift|supervisor|team lead|operations manager|director/;

/** The person's kind of work, from their role, then their job title, then what they can do. */
export function workFor(person: { roleKey?: string; title?: string | null } | null | undefined, can: (p: "roster.archive") => boolean): Work {
  const role = person?.roleKey ?? "";
  const title = (person?.title ?? "").toLowerCase();
  if (role === "arete_staff" || SECURITY.test(title)) return "security";
  if (role === "admin") return "leadership";
  // A Vice President of Supportive Housing oversees many sites; a VP of Human Resources in the main office doesn't run them.
  if (role === "site_manager") return LEADER.test(title) ? "leadership" : "site";
  if (role === "main_office") return OFFICE_LEADER.test(title) ? "leadership" : "office";
  if (CASEWORK.test(title)) return "casework";
  if (SHIFT.test(title) || can("roster.archive")) return "shift";
  return "frontline";
}

/**
 * Every layout, given the forms whose counts the person gets (in order): the
 * ones for each kind of work first, then two general ones. Their words are in
 * the person's language, so call it while rendering (as useHomeLayout does), not at load.
 */
export function presets(formSlugs: string[]): Preset[] {
  const allForms = formSlugs.map(F);
  return [
    {
      id: "frontline",
      title: t("Front line"),
      who: t("Aides, associates and recreation staff"),
      description: t("Big buttons for the forms you fill in, what needs you, and what's coming up."),
      items: [M("start_forms"), M("attention"), S("calendar"), S("notifications")],
    },
    {
      id: "casework",
      title: t("Case work"),
      who: t("Case managers and social workers"),
      description: t("Residents due a check-in, what needs you, forms to start, and what's coming up."),
      items: [T("stat_checkins"), F("wellness-assessments"), M("attention"), M("start_forms"), S("notifications"), S("calendar")],
    },
    {
      id: "shift",
      title: t("Shift lead"),
      who: t("Shift supervisors and team leaders"),
      description: t("Your shift at a glance: open incidents, today's events, check-ins and the roster."),
      items: [...INCIDENTS.map(F), T("stat_today"), M("attention"), M("roster_sites"), M("start_forms"), S("calendar"), S("notifications"), S("activity")],
    },
    {
      id: "site",
      title: t("Site lead"),
      who: t("Program directors and site managers"),
      description: t("Residents, incidents and approvals at your sites, check-ins by site, and the week ahead."),
      items: [T("stat_residents"), ...INCIDENTS.map(F), F("events"), F("hot-foods"), M("attention"), M("roster_sites"), M("activity"), S("calendar"), S("notifications")],
    },
    {
      id: "office",
      title: t("Main office"),
      who: t("Main office staff"),
      description: t("Approvals and money waiting on you, forms to start, and the calendar."),
      items: [F("petty-cash"), F("events"), T("stat_today"), M("start_forms"), M("attention"), S("notifications"), S("calendar"), S("quick_actions")],
    },
    {
      id: "security",
      title: t("Security"),
      who: t("Security and Arete staff"),
      description: t("Incidents at your sites, what needs you, and the roster."),
      items: [...INCIDENTS.map(F), M("attention"), M("start_forms"), S("notifications"), S("roster_sites")],
    },
    {
      id: "leadership",
      title: t("Leadership"),
      who: t("Admins and senior leaders"),
      description: t("The whole picture: residents, every form's counts, what needs you, activity and the roster."),
      items: [T("stat_residents"), ...allForms, M("attention"), M("activity"), M("roster_sites"), S("notifications"), S("calendar"), S("quick_actions")],
    },
    {
      id: "quick",
      title: t("Quick launch"),
      who: t("Anyone who mostly fills in forms"),
      description: t("Your pinned and recent forms up top, then what needs you."),
      items: [M("start_forms"), M("attention"), M("activity"), S("quick_actions"), S("notifications"), S("calendar")],
    },
    {
      id: "everything",
      title: t("Everything"),
      who: t("A big screen"),
      description: t("Every count and every list you can have."),
      items: [
        T("stat_residents"),
        T("stat_checkins"),
        T("stat_today"),
        T("stat_submissions"),
        ...allForms,
        M("attention"),
        M("start_forms"),
        M("activity"),
        M("roster_sites"),
        S("notifications"),
        S("calendar"),
        S("quick_actions"),
      ],
    },
  ];
}

/** The layout suggested for the person's work: what they see until they arrange their own. */
export function suggestedPreset(list: Preset[], work: Work): Preset {
  return list.find((p) => p.id === work) ?? list[0];
}
