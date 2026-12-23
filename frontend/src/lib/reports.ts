import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { dateFormat, numberFormat, t, tKey } from "./i18n";

/**
 * The Reports page's data (backend services/summaryReports.ts): totals only, with small numbers
 * already hidden by the server. Nothing here works a number out; it only puts what came into words.
 */

/** A count as the server is willing to say it: one number (rounded) when both are the same, otherwise somewhere between them. */
export interface Told { min: number; max: number }
export type Cell = { told: Told } | { percent: number | null } | { days: number | null } | { text: string };

export interface ReportTable {
  key: string;
  title: string;
  columns: string[];
  /** `period`: the row is a month, a quarter or a year ("2026-01", "2026-Q1", "2026"). */
  rows: { label: string; period?: string; cells: Cell[] }[];
  note?: string;
}

export interface ReportSection {
  key: string;
  title: string | null;
  tiles: { label: string; cell: Cell }[];
  tables: ReportTable[];
  notes: string[];
  empty?: string;
}

export interface SummaryReport {
  report: string;
  title: string;
  site: { code: string; name: string } | null;
  from: string | null;
  to: string | null;
  /** Occupancy is one day's, not a range's. */
  asOf: string | null;
  sections: ReportSection[];
  /** Sent back with a download, so the file always says what the page does. */
  version: string;
}

export interface ReportList {
  reports: { key: string; title: string; about: string; types: string[] }[];
  /** Reports that need units and move-ins, which this site doesn't keep yet. */
  notYet: string[];
  sites: { code: string; name: string; siteType: string }[];
  /** The first and last months that can be asked for. */
  first: string;
  last: string;
}

export interface Asked { report: string; from: string | null; to: string | null; site: string | null }

export function reportUrl(a: Asked, format?: "pdf" | "csv", version?: string): string {
  const q = new URLSearchParams();
  if (a.from) q.set("from", a.from);
  if (a.to) q.set("to", a.to);
  q.set("site", a.site ?? "all");
  if (format) q.set("format", format);
  if (version) q.set("version", version);
  return `/summary-reports/${a.report}?${q}`;
}

// Every run is written in the audit log, so a report is asked for once and kept until something about it
// changes: not again when the window or the connection comes back, as other screens do ("static").
const ONCE = { staleTime: "static" } as const;

export function useReportList() {
  return useQuery({ queryKey: ["summary-reports"], queryFn: () => api.get<ReportList>("/summary-reports"), staleTime: 10 * 60_000 });
}

export function useSummaryReport(a: Asked | null) {
  return useQuery({
    queryKey: ["summary-report", a?.report, a?.from, a?.to, a?.site],
    enabled: Boolean(a),
    ...ONCE,
    queryFn: () => api.get<SummaryReport>(reportUrl(a!)),
  });
}

// ── In words ─────────────────────────────────────────────────────────────

const number = (n: number) => numberFormat().format(n);

/** The same words as the downloads (backend services/smallNumbers.ts say). */
export function say(told: Told): string {
  if (told.min === told.max) return number(told.min);
  return told.min === 0 ? t("Fewer than {n}", { n: number(told.max + 1) }) : t("{from} to {to}", { from: number(told.min), to: number(told.max) });
}

export function cellText(c: Cell): string {
  if ("text" in c) return t(c.text);
  if ("percent" in c) return c.percent === null ? t("Not shown") : `${c.percent}%`;
  if ("days" in c) return c.days === null ? t("Not shown") : number(c.days);
  return say(c.told);
}

/** Not a number but a stand-in for one: shown quieter. */
export function isHidden(c: Cell): boolean {
  if ("text" in c) return true;
  if ("percent" in c) return c.percent === null;
  if ("days" in c) return c.days === null;
  return c.told.min !== c.told.max;
}

const at = (month: string) => new Date(`${month}-15T12:00:00`);
export const monthName = (month: string) => dateFormat({ month: "long", year: "numeric" }).format(at(month));

/** "2026-03", "2026-Q1", "2026" or a day, as people say it. */
export function periodName(p: string): string {
  const quarter = /^(\d{4})-Q([1-4])$/.exec(p);
  if (quarter) {
    const last = Number(quarter[2]) * 3;
    const month = (m: number) => `${quarter[1]}-${String(m).padStart(2, "0")}`;
    return t("{from} to {to}", { from: dateFormat({ month: "long" }).format(at(month(last - 2))), to: monthName(month(last)) });
  }
  if (/^\d{4}-\d\d$/.test(p)) return monthName(p);
  if (/^\d{4}-\d\d-\d\d$/.test(p)) return dateFormat({ month: "long", day: "numeric", year: "numeric" }).format(new Date(`${p}T12:00:00`));
  return p;
}

export const rangeName = (from: string, to: string) => (from === to ? periodName(from) : t("{from} to {to}", { from: periodName(from), to: periodName(to) }));

/** A table's name: the server's own words, except the one with a year in it. */
export function tableTitle(table: ReportTable): string {
  const year = /^sites-(\d{4})$/.exec(table.key)?.[1];
  return year ? t("By site, {year}", { year }) : t(table.title);
}

// ── Months ───────────────────────────────────────────────────────────────

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

export interface Preset { key: string; label: string; from: string; to: string }

/**
 * Ready-made ranges, all of finished months. Whole years and quarters come first: one that lines up
 * with the calendar is a single count, and any other is a few rounded ones added up.
 */
export function presets(first: string, last: string): Preset[] {
  const year = last.slice(0, 4);
  const before = String(Number(year) - 1);
  const wholeYear = last.endsWith("-12");
  // The last quarter that has finished.
  const back = Number(last.slice(5)) % 3;
  const quarterEnd = addMonths(last, -back);
  const out: Preset[] = [
    { key: "year", label: wholeYear ? t("All of {year}", { year }) : t("{year} so far", { year }), from: `${year}-01`, to: last },
    { key: "quarter", label: periodName(`${quarterEnd.slice(0, 4)}-Q${Number(quarterEnd.slice(5)) / 3}`), from: addMonths(quarterEnd, -2), to: quarterEnd },
    { key: "before", label: t("All of {year}", { year: before }), from: `${before}-01`, to: `${before}-12` },
    { key: "twelve", label: t("Last 12 months"), from: addMonths(last, -11), to: last },
    { key: "all", label: t("Since {month}", { month: monthName(first) }), from: first, to: last },
  ];
  // Each range once: in January "All of 2026" is also the last 12 months.
  return out.filter((p, i) => p.from >= first && out.findIndex((x) => x.from === p.from && x.to === p.to) === i);
}

// ── The server's words, listed so they can be translated ─────────────────

/** Everything the reports themselves say (backend services/summaryReports.ts). board-viewer-check makes sure none is missing. */
export const REPORT_WORDS = [
  tKey("Occupancy"), tKey("Move-ins and move-outs"), tKey("Length of stay"), tKey("Checklist completion"), tKey("Incidents"),
  tKey("Units, and how many were lived in at the end of last quarter"),
  tKey("By month and site, and why people left"),
  tKey("Median and average days, for people who moved out"),
  tKey("Residents' paperwork done on time, late or missing"),
  tKey("By month, site, type and priority"),
  tKey("Supportive housing"), tKey("Shelters"),
  // Tiles, columns and table names
  tKey("Units"), tKey("Occupied"), tKey("Vacant"), tKey("Occupied, percent"), tKey("Site"), tKey("By site"), tKey("Not set up"),
  tKey("Month"), tKey("Move-ins"), tKey("Move-outs"), tKey("By month"), tKey("Why people moved out"), tKey("Reason"),
  tKey("Year"), tKey("Quarter"), tKey("By year"), tKey("By quarter"), tKey("Median days"), tKey("Average days"),
  tKey("Due"), tKey("By month due"), tKey("On time, percent"), tKey("Late, percent"), tKey("Missing, percent"), tKey("On time"), tKey("Late"), tKey("Missing"),
  tKey("Priority 1"), tKey("Priority 2"), tKey("Priority 3"), tKey("No priority"), tKey("By type"), tKey("Type"),
  tKey("Another site, or none recorded"), tKey("Other or not recorded"), tKey("Other"),
  // Notes, and what's said when there's nothing
  tKey("No units have been set up yet."), tKey("This site's units haven't been set up yet."), tKey("There's nothing to show until 5 or more moves have been recorded."),
  tKey("There's nothing to show until 5 or more people have moved out."), tKey("There's nothing to show until 5 or more checklist items have been due."), tKey("These incident reports aren't kept here."), tKey("There's nothing to show until 5 or more incidents have been reported."),
  tKey("A unit counts as occupied when someone lived there at the end of the quarter. A family in one unit is one occupied unit."),
  tKey("Moves between two of our own units aren't counted. People already living at a site when its units were set up aren't counted as move-ins."),
  tKey("Units are exact. A site's occupied units are given within 5: exact ones, read quarter after quarter, would show how many people moved in or out."),
  tKey("Ones with only small counts aren't listed."),
  tKey("For people who moved out, counted from the day they moved into their last unit, to the nearest 10 days. The median is the middle one: half stayed longer."),
  tKey("Given for finished quarters and years, the nearest to the months picked; one site's is by finished year only. Not shown when fewer than 5 people moved out."),
  tKey("Items staff marked as skipped, or that were called off when someone moved out, aren't counted. A late item was done after it was due; a missing one still isn't done."),
  tKey("By the day it happened. Priority 1 is the most serious."),
  tKey("The list starts with the first month that had 5 or more."),
  tKey("People whose move-in date isn't recorded are left out."),
  tKey("Percents are worked out from the rounded counts, to the nearest 5. One isn't shown when its count is a small one, or is for fewer than 5 people."),
  tKey("Before December 2025, only some sites' reports are here, so there were more incidents in those months than shown."),
  // Supportive housing's incident types
  tKey("Medical Emergency"), tKey("Medical Non-Emergency"), tKey("Psychiatric Emergency"), tKey("Suspected Overdose/Overdose"), tKey("Attempted Suicide"), tKey("Death"), tKey("Missing Persons"),
  tKey("Assault (non-NYPD Involvement/Arrest)"), tKey("Assault (NYPD Involvement/Arrest)"), tKey("Attempted Homicide"), tKey("Firearms/Weapons (Use and/or possession)"),
  tKey("Threatening Behavior (Life Threatening)"), tKey("Threatening Behavior (non-Life Threatening)"), tKey("Hostage Situation"), tKey("Riot"), tKey("Bomb Threat"), tKey("Non-Violent Disputes"),
  tKey("Allegations of Assault/Sexual Assault (No Arrest)"), tKey("Allegations Domestic Violence/Intimate Partner"), tKey("Allegations of Child Abuse"), tKey("Allegations of Staff Misconduct"), tKey("Allegations of Theft"),
  tKey("Destruction of Property (Fire-related)"), tKey("Destruction of Property (Water-related)"), tKey("Destruction of Property (Other)"), tKey("Environmental Emergency/Disaster"), tKey("Vandalism"), tKey("Minor Property Damage"), tKey("Lockout"),
  tKey("Unauthorized Visitor"), tKey("Unauthorized Visitor (under the age of 18)"), tKey("Restricted Visitor"), tKey("Loitering"), tKey("Noise Complaints"), tKey("Indecent Exposure"), tKey("Unauthorized Animals"), tKey("Substance Possession"), tKey("Purchase/Selling of Stolen Merchandise"),
  tKey("NYPD - Other"), tKey("NYPD - Pursuit"), tKey("NYPD - Warrant"), tKey("Offsite Incidents"), tKey("Unexpected Presence of Elected Official/Media"),
  // Shelters'
  tKey("Accidents / Health Concerns / Hospitalizations"), tKey("ACS Incident"), tKey("Domestic Fights / Disputes (Intimate Partners)"), tKey("Drugs / Alcohol"), tKey("Facilities Incidents"), tKey("Fights / Disputes"),
  tKey("Fire"), tKey("Firearm"), tKey("Missing Person"), tKey("Other / Offsite / Notification Without Details"), tKey("Press"), tKey("Psychiatric Response"), tKey("Quality of Life Incidents"), tKey("Sex Offenses"), tKey("Theft"),
] as const;
