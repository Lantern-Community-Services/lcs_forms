import { prisma } from "../prisma.js";
import { testSite } from "../env.js";
import { badRequest, HttpError } from "../http.js";
import { day, todayNY, ymd } from "./checklist.js";
import { INTERNAL_TRANSFER, LEAVING_REASONS } from "./residency.js";
import { caseManagementEnabled } from "./settings.js";
import {
  addMonths, countUp, endsQuarter, exactly, HIDE_UP_TO, isMonth, isOne, monthsBetween, percent, periodsOf, quarterMonths, quarterOf, shares, tell, yearOf,
  type Counts, type Fact, type Told,
} from "./smallNumbers.js";

/**
 * The Reports page (Board Viewers, and Admins): five fixed reports, totals only.
 *
 * Everything sent to the browser is made here, already masked: there is no
 * "full" version behind it. A report is a few headline numbers and tables whose
 * cells are counts (rounded, the small ones hidden: services/smallNumbers.ts),
 * percents, days or fixed words from this file. Nothing here may return a name,
 * an id, a unit, a day something happened, or anything somebody typed: a type,
 * reason or priority that isn't on this file's lists is "Other".
 *
 * Only finished months are counted, and only whole ones can be asked for.
 */

export const REPORT_KEYS = ["occupancy", "moves", "length-of-stay", "checklist", "incidents"] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export const REPORT_TITLES: Record<ReportKey, string> = {
  occupancy: "Occupancy",
  moves: "Move-ins and move-outs",
  "length-of-stay": "Length of stay",
  checklist: "Checklist completion",
  incidents: "Incidents",
};

export type Cell = { told: Told } | { percent: number | null } | { days: number | null } | { text: string };
export interface ReportTable {
  key: string;
  title: string;
  /** What the first column holds, then what each cell in a row is. */
  columns: string[];
  rows: { label: string; period?: string; cells: Cell[] }[];
  /** Said under the table. */
  note?: string;
}
export interface ReportSection {
  key: string;
  /** Null when the report has only one. */
  title: string | null;
  tiles: { label: string; cell: Cell }[];
  tables: ReportTable[];
  notes: string[];
  /** Why there's nothing here, instead of tiles and tables. */
  empty?: string;
}
export interface Report {
  report: ReportKey;
  title: string;
  /** "All sites", or the one it's about. */
  site: { code: string; name: string } | null;
  /** The months covered, or null for a report about one day (`asOf`). */
  from: string | null;
  to: string | null;
  asOf: string | null;
  sections: ReportSection[];
}

// ── Sites ────────────────────────────────────────────────────────────────

/** `closed`: turned off since. Its past still counts, but it isn't a site to pick. */
type SiteRow = { id: string; code: string; name: string; siteType: string; closed: boolean };
/** Demo and test sites on the live site hold nothing real, so they aren't in any total. A test site is all made up. */
const PRACTICE = /-demo$|^test-|^zz-/;

async function reportSites(): Promise<SiteRow[]> {
  const sites = await prisma.site.findMany({
    where: { siteType: { in: ["supportive", "shelter"] } },
    select: { id: true, code: true, name: true, siteType: true, active: true },
    orderBy: { name: "asc" },
  });
  return sites.filter((s) => testSite || !PRACTICE.test(s.code)).map(({ active, ...s }) => ({ ...s, closed: !active }));
}
const open = (sites: SiteRow[]) => sites.filter((s) => !s.closed);
const practiceSites = async () => (testSite ? [] : (await prisma.site.findMany({ select: { id: true, code: true } })).filter((s) => PRACTICE.test(s.code)).map((s) => s.id));

/** The last finished month in New York. */
export const lastMonth = () => addMonths(todayNY().slice(0, 7), -1);
/** Nothing earlier is counted: before this the records weren't kept here. */
const EARLIEST = "2025-01";

// ── Working out what may be told ─────────────────────────────────────────

interface Counted {
  counts: Counts;
  sites: SiteRow[];
}
/** Records that belong to no site on the list (one of another kind now, or none was recorded). Its name can't be a site id. */
const ELSEWHERE = "-";

/** Records from finished months, counted. null: fewer than 5 of them, none included, so there's nothing to tell yet. */
function count(about: string, sites: SiteRow[], facts: Fact[]): Counted | null {
  const last = lastMonth();
  const inTime = facts.filter((f) => f.month >= EARLIEST && f.month <= last);
  if (inTime.length <= HIDE_UP_TO) return null;
  const known = new Set(sites.map((s) => s.id));
  const placed = inTime.map((f) => (known.has(f.site) ? f : { ...f, site: ELSEWHERE }));
  const elsewhere = { id: ELSEWHERE, code: ELSEWHERE, name: "Another site, or none recorded", siteType: "", closed: true };
  return { counts: countUp(about, placed, EARLIEST, last), sites: [...sites, elsewhere] };
}
/** A closed site, and "Another site", has a row only where one of its numbers is 5 or more: a row of its own would say it had something. */
const hasRow = (s: SiteRow, ...totals: (Told | undefined)[]) => !s.closed || totals.some((t) => t && isOne(t));

const month = (d: Date) => ymd(d).slice(0, 7);
const supportive = (sites: SiteRow[]) => sites.filter((s) => s.siteType === "supportive");

const NOT_RECORDED = "Other or not recorded";
const REASONS = [...LEAVING_REASONS, NOT_RECORDED];

/**
 * Remove (off the roster) is for duplicates and mistakes, and those stays count as never having been.
 * But it offers these reasons too (routes/tenants.ts ARCHIVE_REASONS), and then someone did live here
 * and leave. What each is among the move-out reasons:
 */
const REMOVED_BUT_LEFT = new Map([
  ["Moved out", NOT_RECORDED],
  ["Transferred", NOT_RECORDED],
  ["Hospitalized", "Hospital"],
  ["Incarcerated", "Jail/Prison"],
  ["Deceased", "Deceased"],
]);
type Ended = { endKind: string | null; endReason: string | null };
/** Without the note that may follow it ("Moved out — ..."). */
const removedFor = (s: Ended) => (s.endReason ?? "").split(" — ")[0];
const neverWas = (s: Ended) => s.endKind === "removed" && !REMOVED_BUT_LEFT.has(removedFor(s));
const reasonOf = (s: Ended) => {
  const r = s.endKind === "removed" ? REMOVED_BUT_LEFT.get(removedFor(s)) : s.endReason;
  return r && r !== INTERNAL_TRANSFER && LEAVING_REASONS.includes(r) ? r : NOT_RECORDED;
};

/**
 * Everyone who has left a supportive site, closed ones included. (Only supportive sites have stays:
 * residency.ts residencyOnFor. One at a site of another kind now is from before that changed.)
 */
const departures = async () =>
  (
    await prisma.stay.findMany({
      where: { siteId: { notIn: await practiceSites() }, endKind: { in: ["moved_out", "removed"] }, moveOutDate: { not: null } },
      select: { id: true, siteId: true, startKind: true, moveInDate: true, moveOutDate: true, endKind: true, endReason: true, tenant: { select: { moveInDate: true } } },
    })
  ).filter((s) => !neverWas(s));

/**
 * Stays that began with a move-in recorded here. Someone already living at a site when its units were
 * set up has a stay too, dated from the roster, or from the day they were put on it when it doesn't say.
 * Only a move-in recorded here starts the first-days paperwork (checklist.ts tasksForStay), so that's
 * what tells them apart.
 */
const recordedMoveIns = async () =>
  new Set((await prisma.tenantTask.findMany({ where: { key: "initial_assessment", stayId: { not: null } }, select: { stayId: true } })).map((t) => t.stayId));

async function moveIns(all: SiteRow[]) {
  const stays = await prisma.stay.findMany({
    where: { siteId: { notIn: await practiceSites() }, startKind: "moved_in" },
    select: { id: true, siteId: true, moveInDate: true, endKind: true, endReason: true },
  });
  const recorded = await recordedMoveIns();
  return count("move-ins", supportive(all), stays.filter((s) => recorded.has(s.id) && !neverWas(s)).map((s) => ({ month: month(s.moveInDate), site: s.siteId, cats: {} })));
}

async function moveOuts(all: SiteRow[]) {
  return count("move-outs", supportive(all), (await departures()).map((s) => ({ month: month(s.moveOutDate!), site: s.siteId, cats: { reason: reasonOf(s) } })));
}

const STATUSES = ["On time", "Late", "Missing"] as const;

/** An item that was due. Who it's for is only ever counted: how many people are behind a percent. */
interface Item { month: string; site: string; who: string; status: (typeof STATUSES)[number] }

async function checklist(all: SiteRow[]): Promise<{ all: Counted; items: Item[] } | null> {
  const tasks = await prisma.tenantTask.findMany({
    where: { siteId: { notIn: await practiceSites() }, status: { in: ["open", "done"] }, dueOn: { gte: day(`${EARLIEST}-01`), lt: day(`${addMonths(lastMonth(), 1)}-01`) } },
    select: { siteId: true, tenantId: true, dueOn: true, status: true, doneOn: true },
  });
  const statusOf = (t: (typeof tasks)[number]) => (t.status === "open" ? "Missing" : t.doneOn && t.doneOn > t.dueOn ? "Late" : "On time");
  const items = tasks.map((t): Item => ({ month: month(t.dueOn), site: t.siteId, who: t.tenantId, status: statusOf(t) }));
  const counted = count("checklist", supportive(all), items.map((t) => ({ month: t.month, site: t.site, cats: { status: t.status } })));
  return counted && { all: counted, items };
}

/** The incident forms' own type lists (their lib/kinds.ts and lib/dhs.ts), fixed here so nothing typed can come through. */
const SUPPORTIVE_TYPES: readonly string[] = [
  "Medical Emergency", "Medical Non-Emergency", "Psychiatric Emergency", "Suspected Overdose/Overdose", "Attempted Suicide", "Death", "Missing Persons",
  "Assault (non-NYPD Involvement/Arrest)", "Assault (NYPD Involvement/Arrest)", "Attempted Homicide", "Firearms/Weapons (Use and/or possession)",
  "Threatening Behavior (Life Threatening)", "Threatening Behavior (non-Life Threatening)", "Hostage Situation", "Riot", "Bomb Threat", "Non-Violent Disputes",
  "Allegations of Assault/Sexual Assault (No Arrest)", "Allegations Domestic Violence/Intimate Partner", "Allegations of Child Abuse", "Allegations of Staff Misconduct", "Allegations of Theft",
  "Destruction of Property (Fire-related)", "Destruction of Property (Water-related)", "Destruction of Property (Other)", "Environmental Emergency/Disaster", "Vandalism", "Minor Property Damage", "Lockout",
  "Unauthorized Visitor", "Unauthorized Visitor (under the age of 18)", "Restricted Visitor", "Loitering", "Noise Complaints", "Indecent Exposure", "Unauthorized Animals", "Substance Possession", "Purchase/Selling of Stolen Merchandise",
  "NYPD - Other", "NYPD - Pursuit", "NYPD - Warrant", "Offsite Incidents", "Unexpected Presence of Elected Official/Media",
];
const SHELTER_TYPES: Record<string, string> = {
  accident: "Accidents / Health Concerns / Hospitalizations",
  acs: "ACS Incident",
  bomb: "Bomb Threat",
  death: "Death",
  domestic: "Domestic Fights / Disputes (Intimate Partners)",
  drugs: "Drugs / Alcohol",
  facilities: "Facilities Incidents",
  fights: "Fights / Disputes",
  fire: "Fire",
  firearm: "Firearm",
  missing: "Missing Person",
  other: "Other / Offsite / Notification Without Details",
  press: "Press",
  psych: "Psychiatric Response",
  qol: "Quality of Life Incidents",
  sex: "Sex Offenses",
  theft: "Theft",
};
const OTHER = "Other";
const PRIORITIES = ["Priority 1", "Priority 2", "Priority 3", "No priority"] as const;

const INCIDENTS = {
  // The live site has reports from before December 2025 only for the sites whose paper ones were typed in.
  supportive: { slug: "supportive-incidents", title: "Supportive housing", someSitesBefore: testSite ? null : "2025-12", types: [...SUPPORTIVE_TYPES, OTHER], typeOf: (t: string | null) => (t && SUPPORTIVE_TYPES.includes(t) ? t : OTHER) },
  shelter: { slug: "shelter-incidents", title: "Shelters", someSitesBefore: null, types: [...Object.values(SHELTER_TYPES), OTHER], typeOf: (t: string | null) => (t && Object.hasOwn(SHELTER_TYPES, t) ? SHELTER_TYPES[t] : OTHER) },
};
type IncidentKind = keyof typeof INCIDENTS;

/** "no form": the incident form isn't on this site, which isn't the same as no incidents. */
async function incidents(all: SiteRow[], kind: IncidentKind): Promise<Counted | null | "no form"> {
  const { slug, typeOf } = INCIDENTS[kind];
  const form = await prisma.builtForm.findFirst({ where: { kind: "code", slug }, select: { id: true } });
  if (!form) return "no form";
  // The day it happened is the form's own answer; occurredAt is when it was filed. The database groups
  // them, so no report is ever read here. (A derived table: GROUP BY can't repeat a JSON_VALUE.)
  const rows = await prisma.$queryRaw<{ siteId: string | null; month: string | null; type: string | null; priority: string | null; n: number | bigint }[]>`
    SELECT x.siteId, x.month, x.type, x.priority, COUNT(*) AS n FROM (
      SELECT siteId, LEFT(JSON_VALUE(data, '$.when.date'), 7) AS month, JSON_VALUE(data, '$.type') AS type, JSON_VALUE(data, '$.priority') AS priority
      FROM FormEntry
      WHERE formId = ${form.id} AND status = 'active' AND source <> 'preview' AND ISJSON(data) = 1
    ) x
    GROUP BY x.siteId, x.month, x.type, x.priority`;
  const practice = new Set(await practiceSites());
  const facts: Fact[] = [];
  for (const r of rows) {
    if (!isMonth(r.month) || (r.siteId && practice.has(r.siteId))) continue;
    const priority = ["1", "2", "3"].includes(r.priority ?? "") ? PRIORITIES[Number(r.priority) - 1] : PRIORITIES[3];
    const fact = { month: r.month, site: r.siteId ?? ELSEWHERE, cats: { type: typeOf(r.type), priority } };
    for (let i = 0; i < Number(r.n); i++) facts.push(fact);
  }
  return count(`${kind} incidents`, all.filter((s) => s.siteType === kind), facts);
}

// ── Length of stay ───────────────────────────────────────────────────────

/** Someone's days shouldn't be an average of one: at least 5 people, or it isn't said. */
const ENOUGH = HIDE_UP_TO + 1;
interface Lengths {
  /** "2026" or "2026-Q1" for everyone; "2026|<site id>" for a site's year. Missing: fewer than 5 moved out. */
  told: Map<string, { median: number; average: number }>;
  years: string[];
  quarters: string[];
  sites: SiteRow[];
}

/**
 * Days for groups of 5 or more: everyone's by finished quarter and year, and each site's by finished year.
 * Medians, which can't be added up or taken from each other. An average times a count is a total, and
 * totals subtract, so only one is ever shown for the same people: everyone's, for a year.
 */
async function lengthOfStay(all: SiteRow[]): Promise<Lengths | null> {
  const last = lastMonth();
  // Left out: anyone whose real move-in nobody recorded. Their stay starts the day they were put on the roster,
  // which isn't the roster's own move-in date (it had none, or was given one later).
  const recorded = await recordedMoveIns();
  const stays = (await departures())
    .filter((s) => s.startKind !== "moved_in" || recorded.has(s.id) || (s.tenant.moveInDate && ymd(s.tenant.moveInDate) === ymd(s.moveInDate)))
    .map((s) => ({ site: s.siteId, month: month(s.moveOutDate!), days: Math.round((s.moveOutDate!.getTime() - s.moveInDate.getTime()) / 86_400_000) }))
    .filter((s) => s.days >= 0 && s.month >= EARLIEST && s.month <= last);
  if (stays.length < ENOUGH) return null;
  const finished = monthsBetween(EARLIEST, last);
  const quarters = finished.filter(endsQuarter).map(quarterOf);
  const years = finished.filter((m) => m.endsWith("-12")).map(yearOf);
  const told = lengthsToTell(stays, quarters, years, supportive(all).map((s) => s.id));
  return { told, years, quarters, sites: supportive(all).filter((s) => !s.closed || years.some((y) => told.has(`${y}|${s.id}`))) };
}

export function lengthsToTell(stays: { site: string; month: string; days: number }[], quarters: string[], years: string[], siteIds: string[]): Lengths["told"] {
  const out: Lengths["told"] = new Map();
  /** To the nearest 10 days: the middle one is somebody's. */
  const tens = (n: number) => Math.round(n / 10) * 10;
  const say = (key: string, group: typeof stays) => {
    if (group.length < ENOUGH) return;
    const d = group.map((s) => s.days).sort((a, b) => a - b);
    const mid = d.length >> 1;
    out.set(key, { median: tens(d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2), average: tens(d.reduce((a, b) => a + b, 0) / d.length) });
  };
  for (const q of quarters) say(q, stays.filter((s) => quarterOf(s.month) === q));
  for (const y of years) {
    const mine = stays.filter((s) => yearOf(s.month) === y);
    say(y, mine);
    for (const id of siteIds) say(`${y}|${id}`, mine.filter((s) => s.site === id));
  }
  return out;
}

// ── Occupancy ────────────────────────────────────────────────────────────

interface Occupied {
  /** The end of the last finished quarter. */
  asOf: string;
  sites: { site: SiteRow; units: number; occupied: Told }[];
  units: number;
  occupied: Told;
}

/**
 * A site's occupied units, within 5 ("45 to 49"). Read month after month, exact ones less the
 * move-outs would say how many moved in. Counted down from full, so a full building says no more
 * than one with a few units empty; the lowest group takes in everything that could be under 5.
 */
export function within5(n: number, units: number): Told {
  const step = HIDE_UP_TO + 1;
  const empty = units - n;
  const most = units - (empty - (empty % step));
  if (most >= 2 * step - 1) return { min: most - HIDE_UP_TO, max: most };
  const low = 2 * step - 2;
  return { min: 0, max: units <= low ? units : units - step * Math.ceil((units - low) / step) };
}

/** Everyone's: the empty units are what's rounded, so there's never more lived in than there are. */
const fullLess = (units: number, vacant: Told): Told => ({ min: Math.max(0, units - vacant.max), max: Math.max(0, units - vacant.min) });

/**
 * Units lived in at the end of the last finished quarter, from the stays. Not of every month: a quiet building's
 * band moving from one month to the next would say someone came or went in that month. Units are the ones in use
 * now: when one was retired isn't kept.
 */
async function occupancy(all: SiteRow[]): Promise<Occupied | null> {
  const sites = open(supportive(all));
  const ids = sites.map((s) => s.id);
  const quarter = quarterOf(addMonths(lastMonth(), -2));
  const next = day(`${addMonths(quarterMonths(quarter)[2], 1)}-01`);
  const [units, stays] = await Promise.all([
    prisma.unit.findMany({ where: { siteId: { in: ids }, active: true }, select: { id: true, siteId: true } }),
    prisma.stay.findMany({
      where: {
        siteId: { in: ids },
        unitId: { not: null },
        moveInDate: { lt: next },
        OR: [{ moveOutDate: null, tenant: { status: "active" } }, { moveOutDate: { gte: next } }],
      },
      select: { unitId: true, endKind: true, endReason: true },
    }),
  ]);
  if (!units.length) return null;
  const livedIn = new Set(stays.filter((s) => !neverWas(s)).map((s) => s.unitId));
  const rows = sites.map((site) => {
    const mine = units.filter((u) => u.siteId === site.id);
    return { site, units: mine.length, n: mine.filter((u) => livedIn.has(u.id)).length };
  });
  return {
    asOf: ymd(new Date(next.getTime() - 86_400_000)),
    sites: rows.map(({ site, units: u, n }) => ({ site, units: u, occupied: within5(n, u) })),
    units: units.length,
    occupied: fullLess(units.length, tell(units.length - rows.reduce((a, r) => a + r.n, 0), `vacant|${quarter}`)),
  };
}

// ── Kept for a while ─────────────────────────────────────────────────────

const MAKERS = {
  occupancy,
  moveIns,
  moveOuts,
  lengthOfStay,
  checklist,
  supportive: (s: SiteRow[]) => incidents(s, "supportive"),
  shelter: (s: SiteRow[]) => incidents(s, "shelter"),
};
type Made = { [K in keyof typeof MAKERS]: Awaited<ReturnType<(typeof MAKERS)[K]>> };

/** Working one out takes a few seconds, and asks nothing new of anyone reading it twice. */
const FRESH_MS = 10 * 60_000;
const kept = new Map<string, { at: number; for: string; value: Promise<unknown> }>();

function made<K extends keyof Made>(key: K, sites: SiteRow[]): Promise<Made[K]> {
  // A new month, or a site added, renamed or closed, starts it over.
  const about = JSON.stringify([lastMonth(), sites]);
  const old = kept.get(key);
  if (old && old.for === about && Date.now() - old.at < FRESH_MS) return old.value as Promise<Made[K]>;
  // Twice: someone deleted while their stays are being read fails the first one.
  const make = () => MAKERS[key](sites) as Promise<Made[K]>;
  const value = make().catch(make);
  const entry = { at: Date.now(), for: about, value };
  kept.set(key, entry);
  value.catch(() => kept.get(key) === entry && kept.delete(key));
  return value;
}

/** For scripts and after made-up data is replaced. */
export const forgetSummaryReports = () => kept.clear();

// ── The reports ──────────────────────────────────────────────────────────

export interface ReportList {
  reports: { key: ReportKey; title: string; about: string; types: string[] }[];
  /** Reports that need the units, moves and checklists, which aren't in use here yet. */
  notYet: string[];
  sites: { code: string; name: string; siteType: string }[];
  first: string;
  last: string;
}

const ABOUT: Record<ReportKey, string> = {
  occupancy: "Units, and how many were lived in at the end of last quarter",
  moves: "By month and site, and why people left",
  "length-of-stay": "Median and average days, for people who moved out",
  checklist: "Residents' paperwork done on time, late or missing",
  incidents: "By month, site, type and priority",
};

export async function reportList(): Promise<ReportList> {
  const on = await caseManagementEnabled();
  const usable = REPORT_KEYS.filter((k) => on || k === "incidents");
  const sites = open(await reportSites());
  return {
    reports: usable.map((key) => ({ key, title: REPORT_TITLES[key], about: ABOUT[key], types: key === "incidents" ? ["supportive", "shelter"] : ["supportive"] })),
    notYet: REPORT_KEYS.filter((k) => !usable.includes(k)).map((k) => REPORT_TITLES[k]),
    sites: sites.filter((s) => on || s.siteType).map(({ code, name, siteType }) => ({ code, name, siteType })),
    first: EARLIEST,
    last: lastMonth(),
  };
}

export interface Asked {
  report: ReportKey;
  /** Whole months, both included. Left out for occupancy, which is one day's (the end of the last finished quarter). */
  from?: string;
  to?: string;
  /** A site's code; left out for all of them. */
  site?: string;
}

export async function runReport(asked: Asked): Promise<Report> {
  const { report } = asked;
  if (report !== "incidents" && !(await caseManagementEnabled())) throw new HttpError(404, "This report needs the units and moves, which aren't in use yet.");
  const sites = await reportSites();
  const last = lastMonth();
  const to = asked.to ?? last;
  const from = asked.from ?? addMonths(to, -11);
  if (from > to) throw badRequest("The first month is after the last one.");
  if (to > last) throw badRequest("Only finished months can be reported on.");
  const site = asked.site ? open(sites).find((s) => s.code === asked.site) : undefined;
  if (asked.site && !site) throw badRequest("Pick a site from the list.");
  if (site && report !== "incidents" && site.siteType !== "supportive") throw badRequest("This report is about supportive housing sites.");

  const base = { report, title: REPORT_TITLES[report], site: site ? { code: site.code, name: site.name } : null };
  const months = { from: from < EARLIEST ? EARLIEST : from, to, asOf: null };
  if (report === "occupancy") {
    const o = await made("occupancy", sites);
    return { ...base, from: null, to: null, asOf: o?.asOf ?? null, sections: [occupancySection(o, site)] };
  }
  if (months.from > to) throw badRequest("There are no records from then.");
  if (report === "moves") return { ...base, ...months, sections: [movesSection(await made("moveIns", sites), await made("moveOuts", sites), months, site)] };
  if (report === "length-of-stay") return { ...base, ...months, sections: [lengthSection(await made("lengthOfStay", sites), months, site)] };
  if (report === "checklist") return { ...base, ...months, sections: [checklistSection(await made("checklist", sites), months, site)] };
  const kinds = (["supportive", "shelter"] as const).filter((k) => !site || site.siteType === k);
  const sections: ReportSection[] = [];
  for (const kind of kinds) sections.push(incidentSection(kind, await made(kind, sites), months, site, kinds.length > 1));
  return { ...base, ...months, sections };
}

// ── Laying them out ──────────────────────────────────────────────────────

type Months = { from: string; to: string };
const told = (t: Told): Cell => ({ told: t });
const nothing = (key: string, title: string | null, empty: string): ReportSection => ({ key, title, tiles: [], tables: [], notes: [], empty });
const monthRows = (first: string, m: Months) => monthsBetween(m.from < first ? first : m.from, m.to);

function occupancySection(o: Occupied | null, site?: SiteRow): ReportSection {
  if (!o) return nothing("occupancy", null, "No units have been set up yet.");
  const labels = ["Units", "Occupied", "Vacant", "Occupied, percent"];
  const cells = (units: number, occupied: Told): Cell[] => {
    const vacant = { min: units - occupied.max, max: units - occupied.min };
    // Everyone's from the rounded number, a site's from the middle of its range: neither says more than it does.
    return [told(exactly(units)), told(occupied), told(vacant), { percent: isOne(occupied) ? Math.round((occupied.min / units) * 100) : percent((occupied.min + occupied.max) / 2, units) }];
  };
  const mine = site ? o.sites.filter((s) => s.site.id === site.id) : o.sites;
  if (site && !mine[0]?.units) return nothing("occupancy", null, "This site's units haven't been set up yet.");
  const top = site ? cells(mine[0].units, mine[0].occupied) : cells(o.units, o.occupied);
  return {
    key: "occupancy",
    title: null,
    tiles: labels.map((label, i) => ({ label, cell: top[i] })),
    tables: site
      ? []
      : [{
          key: "sites", title: "By site", columns: ["Site", ...labels],
          rows: mine.map((s) => ({ label: s.site.name, cells: s.units ? cells(s.units, s.occupied) : [{ text: "Not set up" }, { text: "" }, { text: "" }, { text: "" }] })),
        }],
    notes: [
      "A unit counts as occupied when someone lived there at the end of the quarter. A family in one unit is one occupied unit.",
      "Units are exact. A site's occupied units are given within 5: exact ones, read quarter after quarter, would show how many people moved in or out.",
    ],
  };
}

function movesSection(ins: Counted | null, outs: Counted | null, m: Months, site?: SiteRow): ReportSection {
  if (!ins && !outs) return nothing("moves", null, "There's nothing to show until 5 or more moves have been recorded.");
  const of = site ? { site: site.id } : {};
  const total = (c: Counted | null, series: { site?: string }, a = m.from, b = m.to): Cell => told(c ? c.counts.total(series, a, b) : { min: 0, max: HIDE_UP_TO });
  const first = [ins?.counts.first, outs?.counts.first].filter((x): x is string => Boolean(x)).sort()[0];
  const tables: ReportTable[] = [{
    key: "months", title: "By month", columns: ["Month", "Move-ins", "Move-outs"],
    rows: monthRows(first, m).map((x) => ({ label: x, period: x, cells: [total(ins, of, x, x), total(outs, of, x, x)] })),
  }];
  if (!site) {
    const sites = (ins ?? outs)!.sites.filter((s) => hasRow(s, ...[ins, outs].map((c) => c?.counts.total({ site: s.id }, m.from, m.to))));
    tables.push({ key: "sites", title: "By site", columns: ["Site", "Move-ins", "Move-outs"], rows: sites.map((s) => ({ label: s.name, cells: [total(ins, { site: s.id }), total(outs, { site: s.id })] })) });
  }
  if (outs) tables.push(categoryTable(outs, "reason", REASONS, "Why people moved out", ["Reason", "Move-outs"], m, site));
  return {
    key: "moves", title: null,
    tiles: [{ label: "Move-ins", cell: total(ins, of) }, { label: "Move-outs", cell: total(outs, of) }],
    tables,
    notes: ["Moves between two of our own units aren't counted. People already living at a site when its units were set up aren't counted as move-ins."],
  };
}

/** Each value of a category with a count that can be told. The rest aren't named: that there was a death, say, is already too much. */
function categoryTable(c: Counted, cat: string, values: readonly string[], title: string, columns: [string, string], m: Months, site?: SiteRow): ReportTable {
  const rows = values
    .map((value) => ({ value, n: c.counts.total({ ...(site ? { site: site.id } : {}), cat, value }, m.from, m.to) }))
    .filter((r) => r.n.min > HIDE_UP_TO)
    .sort((a, b) => b.n.min - a.n.min || values.indexOf(a.value) - values.indexOf(b.value));
  return { key: cat, title, columns, rows: rows.map((r) => ({ label: r.value, cells: [told(r.n)] })), note: "Ones with only small counts aren't listed." };
}

function lengthSection(l: Lengths | null, m: Months, site?: SiteRow): ReportSection {
  if (!l) return nothing("length-of-stay", null, "There's nothing to show until 5 or more people have moved out.");
  const [y1, y2] = [yearOf(m.from), yearOf(m.to)];
  const median = (key: string): Cell => ({ days: l.told.get(key)?.median ?? null });
  const picked = l.years.filter((y) => y >= y1 && y <= y2);
  // One site has years only: with none finished in the months asked for, the finished ones there are.
  const years = picked.length || !site ? picked : l.years;
  // Quarters the months asked for touch, or the latest finished one.
  const touched = l.quarters.filter((q) => quarterMonths(q)[2] >= m.from && quarterMonths(q)[0] <= m.to);
  const quarters = touched.length ? touched : l.quarters.slice(-1);
  const tables: ReportTable[] = [];
  if (site) tables.push({ key: "years", title: "By year", columns: ["Year", "Median days"], rows: years.map((y) => ({ label: y, period: y, cells: [median(`${y}|${site.id}`)] })) });
  else {
    tables.push({ key: "years", title: "By year", columns: ["Year", "Median days", "Average days"], rows: years.map((y) => ({ label: y, period: y, cells: [median(y), { days: l.told.get(y)?.average ?? null }] })) });
    tables.push({ key: "quarters", title: "By quarter", columns: ["Quarter", "Median days"], rows: quarters.map((q) => ({ label: q, period: q, cells: [median(q)] })) });
    for (const y of [...years].reverse()) tables.push({ key: `sites-${y}`, title: `By site, ${y}`, columns: ["Site", "Median days"], rows: l.sites.map((s) => ({ label: s.name, cells: [median(`${y}|${s.id}`)] })) });
  }
  return {
    key: "length-of-stay", title: null, tiles: [], tables: tables.filter((t) => t.rows.length),
    notes: [
      "For people who moved out, counted from the day they moved into their last unit, to the nearest 10 days. The median is the middle one: half stayed longer.",
      "Given for finished quarters and years, the nearest to the months picked; one site's is by finished year only. Not shown when fewer than 5 people moved out.",
      "People whose move-in date isn't recorded are left out.",
    ],
  };
}

/** Everyone's items are counted; a site's are a share, because each new resident brings the same few and the number would give away how many came. */
function checklistSection(c: { all: Counted; items: Item[] } | null, m: Months, site?: SiteRow): ReportSection {
  if (!c) return nothing("checklist", null, "There's nothing to show until 5 or more checklist items have been due.");
  const { counts, sites } = c.all;
  const known = new Set(sites.map((s) => s.id));
  /** Worked out from the counts as they'd be told, never from the real ones, and only when they're 5 people's or more. */
  const percents = (id: string, a: string, b: string): Cell[] => {
    const people = new Set(c.items.filter((t) => t.month >= a && t.month <= b && (id === ELSEWHERE ? !known.has(t.site) : t.site === id)).map((t) => t.who)).size;
    const due = counts.total({ site: id }, a, b);
    const each = shares(STATUSES.map((value) => counts.total({ site: id, cat: "status", value }, a, b)), due);
    return each.map((n) => ({ percent: people > HIDE_UP_TO ? n : null }));
  };
  const labels = ["On time, percent", "Late, percent", "Missing, percent"];
  const months = monthRows(counts.first, m);
  const notes = [
    "Items staff marked as skipped, or that were called off when someone moved out, aren't counted. A late item was done after it was due; a missing one still isn't done.",
    "Percents are worked out from the rounded counts, to the nearest 5. One isn't shown when its count is a small one, or is for fewer than 5 people.",
  ];
  if (site) {
    const top = percents(site.id, m.from, m.to);
    return {
      key: "checklist", title: null, notes,
      tiles: labels.map((label, i) => ({ label, cell: top[i] })),
      tables: [{ key: "months", title: "By month due", columns: ["Month", ...labels], rows: months.map((x) => ({ label: x, period: x, cells: percents(site.id, x, x) })) }],
    };
  }
  const line = (a: string, b: string): Cell[] => {
    const due = counts.total({}, a, b);
    const each = STATUSES.map((value) => counts.total({ cat: "status", value }, a, b));
    return [told(due), ...each.map(told), { percent: shares(each, due)[0] }];
  };
  const columns = ["Due", ...STATUSES, labels[0]];
  return {
    key: "checklist", title: null, notes,
    tiles: line(m.from, m.to).map((cell, i) => ({ label: columns[i], cell })),
    tables: [
      { key: "months", title: "By month due", columns: ["Month", ...columns], rows: months.map((x) => ({ label: x, period: x, cells: line(x, x) })) },
      { key: "sites", title: "By site", columns: ["Site", ...labels], rows: sites.filter((s) => hasRow(s, counts.total({ site: s.id }, m.from, m.to))).map((s) => ({ label: s.name, cells: percents(s.id, m.from, m.to) })) },
    ],
  };
}

function incidentSection(kind: IncidentKind, c: Counted | null | "no form", m: Months, site: SiteRow | undefined, named: boolean): ReportSection {
  const { title, types, someSitesBefore } = INCIDENTS[kind];
  const heading = named ? title : null;
  if (c === "no form") return nothing(kind, heading, "These incident reports aren't kept here.");
  if (!c) return nothing(kind, heading, "There's nothing to show until 5 or more incidents have been reported.");
  const line = (series: { site?: string }, a = m.from, b = m.to) => [c.counts.total(series, a, b), ...PRIORITIES.map((value) => c.counts.total({ ...series, cat: "priority", value }, a, b))].map(told);
  const labels = ["Incidents", ...PRIORITIES];
  const of = site ? { site: site.id } : {};
  const months = monthRows(c.counts.first, m);
  const tables: ReportTable[] = [{ key: "months", title: "By month", columns: ["Month", ...labels], rows: months.map((x) => ({ label: x, period: x, cells: line(of, x, x) })) }];
  if (!site) tables.push({ key: "sites", title: "By site", columns: ["Site", ...labels], rows: c.sites.filter((s) => hasRow(s, c.counts.total({ site: s.id }, m.from, m.to))).map((s) => ({ label: s.name, cells: line({ site: s.id }) })) });
  tables.push(categoryTable(c, "type", types, "By type", ["Type", "Incidents"], m, site));
  const notes = ["By the day it happened. Priority 1 is the most serious."];
  if (c.counts.first > m.from) notes.push("The list starts with the first month that had 5 or more.");
  if (someSitesBefore && m.from < someSitesBefore) notes.push("Before December 2025, only some sites' reports are here, so there were more incidents in those months than shown.");
  return { key: kind, title: heading, tiles: line(of).map((cell, i) => ({ label: labels[i], cell })), tables, notes };
}

/** Said on every report and download. */
export const HOW_HIDDEN = "Totals only. To keep people from being picked out, counts of people and records are rounded up or down to a multiple of 5, so they may not add up. A small one is shown only as “fewer than 5”, or as “fewer than 10” or more when several periods are added up.";
