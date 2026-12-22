import type { Tenant } from "./types";
import type { Applicant } from "./applicants";
import type { UnitRow } from "./residency";

/**
 * The roster's search box, read as plain language. A name, unit, bed or CARES
 * number finds people as it always did; phrases about what the roster knows
 * narrow the list too: "high acuity at Amber Hall", "moved in last month",
 * "away in hospital", "no forms in 2 weeks", "studios vacant over 60 days",
 * "referred by BRC", "heads of household on the 3rd floor". Words naming one of
 * the filters ("applicants", "vacant", "removed", "not moved in") pick it.
 * Whatever isn't understood is searched as text, every word somewhere.
 *
 * It runs on the device: instant while typing, offline too, and nothing typed
 * leaves it. Print and Export send the conditions (not the words typed) to the
 * server, which applies the same tests (backend services/rosterFilter.ts, kept in
 * step with tenantMatches below), so a file matches the screen.
 */

export type SearchView = "active" | "applicants" | "vacant" | "archived";

/** Which date a date phrase is about. "default" is the row's own: moved in, on the roster since, at this stage, vacant since, removed. */
export type DateField = "default" | "moveIn" | "moveOut" | "added" | "lastForm" | "referred" | "vacantSince" | "awaySince";

/** Day keys ("YYYY-MM-DD", on the searcher's own calendar): from inclusive, to exclusive. Neither = any date at all. */
export interface DayRange {
  from?: string;
  to?: string;
}

export type Cond =
  | { k: "highAcuity"; not?: boolean }
  | { k: "checkIn"; not?: boolean }
  | { k: "sentToReview" }
  | { k: "away"; not?: boolean }
  | { k: "movedIn"; not?: boolean }
  /** Away for this reason (on the roster), or removed for that one. */
  | { k: "reason"; away?: string; removed?: string }
  | { k: "unit"; label: string }
  | { k: "noUnit"; not?: boolean }
  | { k: "bed"; label: string }
  | { k: "floor"; floor: string }
  /** Normalised: "studio", "sro", "1bedroom". */
  | { k: "unitType"; type: string }
  | { k: "household"; role: "head" | "member" | "any" | "none" }
  | { k: "relation"; word: string }
  | { k: "program"; text: string }
  | { k: "site"; ids: string[] }
  /** not: outside the range, or no date at all ("no forms in 2 weeks"). */
  | { k: "date"; field: DateField; range: DayRange; not?: boolean }
  | { k: "stage"; stage: string }
  | { k: "referredBy"; text: string }
  | { k: "age"; min?: number; max?: number };

export interface RosterSearch {
  /** As typed, trimmed and lower-cased. */
  raw: string;
  /** A filter the words named, if it's one this person has. */
  view?: SearchView;
  conds: Cond[];
  /** What's left: each word has to be found in the row's text. */
  words: string[];
  /** The searcher's offset from UTC (Date.getTimezoneOffset), for timestamps on the server. */
  tz: number;
}

export interface SearchContext {
  sites: { id: string; name: string; code?: string }[];
  /** Program names seen in this roster, so typing one finds its people. */
  programs: string[];
  /** The filters this person has. */
  views: SearchView[];
  now?: Date;
}

// ── Reading the words ─────────────────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  "a couple of": 2, "a couple": 2, "a few": 3, several: 5,
};
const NUM = String.raw`(\d+|a couple of|a couple|a few|several|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
const UNIT = String.raw`(days?|weeks?|wks?|months?|mos?|years?|yrs?)`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;

const toNum = (s: string) => (/^\d+$/.test(s) ? Number(s) : NUMBER_WORDS[s] ?? 1);
const unitOf = (s: string): "d" | "w" | "m" | "y" => (s.startsWith("d") ? "d" : s.startsWith("w") ? "w" : s.startsWith("m") ? "m" : "y");

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function shift(base: Date, n: number, u: "d" | "w" | "m" | "y") {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  if (u === "d") d.setDate(d.getDate() + n);
  else if (u === "w") d.setDate(d.getDate() + 7 * n);
  else if (u === "m") d.setMonth(d.getMonth() + n);
  else d.setFullYear(d.getFullYear() + n);
  return d;
}

/** A date phrase found in the text: where it is, and the days it means. */
interface Found {
  start: number;
  end: number;
  range: DayRange;
  /** A length of time ("2 weeks"), kept so "no forms for 2 weeks" can turn it round. */
  dur?: { n: number; u: "d" | "w" | "m" | "y" };
}

/**
 * Verbs that say which date a phrase is about. neg: "no forms", "not seen" — outside the
 * range, or never. view: the filter whose rows have that date.
 */
const VERBS: { re: RegExp; field: DateField; neg?: boolean; view?: SearchView }[] = [
  { re: /\b(?:no|not on an?|not on any|without an?|never on an?|hasn'?t been on an?|haven'?t been on an?)\s+forms?\b|\b(?:not|hasn'?t been|haven'?t been|never)\s+seen\b|\bno activity\b|\bquiet\b|\binactive\b/g, field: "lastForm", neg: true },
  { re: /\blast (?:on an? )?form\b|\blast (?:seen|activity|active)\b|\bon an? form\b|\bseen\b/g, field: "lastForm" },
  // "moved" alone just before the date: the date took its "in" ("moved in 2024").
  { re: /\bmov(?:ed|e|ing)[ -]?ins?\b|\bmov(?:ed|e|ing)(?=\s*$)/g, field: "moveIn" },
  { re: /\bmov(?:ed|e|ing)[ -]?outs?\b|\bwho left\b|\bremoved\b|\barchived\b|\bexited\b|\bdischarged\b/g, field: "moveOut", view: "archived" },
  { re: /\badded\b|\bjoined\b|\bon the roster since\b|\bnew\b/g, field: "added" },
  { re: /\breferred\b|\breferrals?\b/g, field: "referred", view: "applicants" },
  { re: /\bvacant\b|\bempty\b|\bvacancies\b/g, field: "vacantSince", view: "vacant" },
  { re: /\baway\b/g, field: "awaySince" },
  { re: /\bwaiting\b|\bstuck\b|\b(?:in|at) (?:this |their |the )?stage\b/g, field: "default" },
];

const STOPWORDS = new Set(
  ("a an the at in on of for from to by with who whose whom that which and or are is was were be been being has have had " +
    "all any every everyone anyone everybody people person persons resident residents tenant tenants client clients " +
    "show me find list get give see please only just currently still those them their they there than not no " +
    "since before after during over under more less within until till ago last past this move moved moving " +
    "unit units apartment apartments apt apts room rooms bed beds").split(" ")
);

/** Floors from unit labels: 3B and 3 are the 3rd floor, 301 and 1204 the 3rd and 12th. */
export function floorOf(unit: string | null | undefined): string | null {
  const m = unit ? /^(\d+)([a-z]?)/i.exec(unit.trim()) : null;
  if (!m) return null;
  const [, digits, letter] = m;
  if (digits.length >= 3) return String(Number(digits.slice(0, -2)));
  return letter ? String(Number(digits)) : null;
}

/** "2-Bedrooms" → "2bedroom", "Studio" → "studio". */
export const normType = (t: string | null | undefined) => (t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");

const ORDINAL_FLOORS: Record<string, string> = { ground: "1", first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10" };
const SITE_WORDS = /\s+(hall|house|residences?|apartments|apts|homes?|place|center|centre|shelter|court|gardens|manor|street|st)$/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function parseRosterSearch(input: string, ctx: SearchContext): RosterSearch {
  const raw = input.trim().toLowerCase();
  const now = ctx.now ?? new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const views = new Set(ctx.views);
  const out: RosterSearch = { raw, conds: [], words: [], tz: now.getTimezoneOffset() };
  if (!raw) return out;

  // Padded so every phrase has a word boundary either side; blanked (not cut) as
  // phrases are understood, so positions keep lining up.
  let rest = ` ${raw.replace(/[,;!?()"]/g, " ").replace(/’/g, "'")} `;
  const blank = (start: number, end: number) => {
    rest = rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end);
  };
  /** Every match of re: fn decides (false leaves it for later). */
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    const hits: RegExpExecArray[] = [];
    for (let m = g.exec(rest); m; m = g.exec(rest)) {
      hits.push(m);
      if (m[0].length === 0) g.lastIndex++;
    }
    for (const m of hits) if (fn(m) !== false) blank(m.index, m.index + m[0].length);
  };
  const add = (c: Cond) => void out.conds.push(c);
  const pick = (v: SearchView) => {
    if (!views.has(v)) return false;
    out.view ??= v;
    return true;
  };

  // Phrases that hold words used elsewhere go first.
  take(/\bpassed away\b|\bdied\b|\bdeceased\b/, () => {
    pick("archived");
    add({ k: "reason", removed: "Deceased" });
  });
  // Waiting to move in: applicants with a move-in scheduled (with their Move in button).
  take(/\b(?:can|could) be mov(?:e|ed)[ -]?in\b|\b(?:ready|waiting) to (?:be )?mov(?:e|ed)[ -]?in\b|\b(?:yet )?to be mov(?:e|ed)[ -]?in\b|\bawaiting (?:a )?move[ -]?in\b|\bready for (?:a )?move[ -]?in\b|\bpending move[ -]?ins?\b|\bwaiting (?:for|on) (?:an? )?units?\b|\bmove[ -]?ins? (?:scheduled|booked|planned|set)\b|\b(?:scheduled|planned) (?:for )?(?:an? )?move[ -]?ins?\b/, () => {
    if (pick("applicants")) add({ k: "stage", stage: "move_in_scheduled" });
    else add({ k: "movedIn", not: true });
  });
  take(/\b(?:not yet|haven'?t|hasn'?t|have not|has not|not)\s+(?:been\s+)?mov(?:e|ed)[ -]?in\b/, () => add({ k: "movedIn", not: true }));
  take(/\breferred (?:by|from|through|via)\s+(.+?)(?=\s+(?:in|on|last|this|since|before|after|at|over|under|within|who|and|with|for)\b|\s*$)/, (m) => {
    add({ k: "referredBy", text: m[1].trim() });
  });

  // Ages (applicants): before dates, which would read "over 60 years" as a date.
  take(/\b(?:aged?|ages)\s*(over|above|under|below|at least|older than|younger than)?\s*(\d{1,3})(?:\s*(?:-|to|and)\s*(\d{1,3}))?(?:\s*(?:years? old|yrs? old|y\/?o))?\b/, (m) => {
    const n = Number(m[2]);
    if (m[3]) add({ k: "age", min: n, max: Number(m[3]) });
    else if (!m[1]) add({ k: "age", min: n, max: n });
    else add(/over|above|older|at least/.test(m[1]) ? { k: "age", min: m[1] === "at least" ? n : n + 1 } : { k: "age", max: n - 1 });
  });
  take(/\b(over|above|under|below|older than|younger than|at least)\s+(\d{1,3})\s*(?:years? old|yrs? old|y\/?o)\b/, (m) => {
    const n = Number(m[2]);
    add(/over|above|older|at least/.test(m[1]) ? { k: "age", min: m[1] === "at least" ? n : n + 1 } : { k: "age", max: n - 1 });
  });
  take(/\b(\d{1,3})\s*(?:-|to)\s*(\d{1,3})\s*(?:years? old|yrs? old|y\/?o)\b/, (m) => add({ k: "age", min: Number(m[1]), max: Number(m[2]) }));
  take(/\b(\d{1,3})\s*(?:\+|or older|and up|and over)\s*(?:years? old)?\b(?!\s*(?:days?|weeks?|months?|years?)\b)/, (m) => {
    // "60+" is an age only next to one ("age", "years old"); otherwise leave it for dates.
    if (!/years? old|older|and up/.test(m[0])) return false;
    add({ k: "age", min: Number(m[1]) });
  });
  take(/\bseniors?\b|\belderly\b|\bolder adults?\b/, () => add({ k: "age", min: 62 }));
  take(/\byouths?\b|\byoung adults?\b/, () => add({ k: "age", min: 18, max: 24 }));

  // ── Dates ──
  const found: Found[] = [];
  const findDates = (re: RegExp, toRange: (m: RegExpExecArray) => (Omit<Found, "start" | "end">) | null) =>
    take(re, (m) => {
      const r = toRange(m);
      if (!r) return false;
      found.push({ start: m.index, end: m.index + m[0].length, ...r });
    });
  const within = (n: number, u: "d" | "w" | "m" | "y") => ({ range: { from: keyOf(shift(today, -n, u)) }, dur: { n, u } });
  const older = (n: number, u: "d" | "w" | "m" | "y") => ({ range: { to: keyOf(shift(shift(today, -n, u), 1, "d")) }, dur: { n, u } });
  const span = (from: Date, to: Date, prefix: string | undefined): DayRange =>
    prefix === "since" || prefix === "from"
      ? { from: keyOf(from) }
      : prefix === "after"
        ? { from: keyOf(to) }
        : prefix === "before" || prefix === "until" || prefix === "till"
          ? { to: keyOf(from) }
          : { from: keyOf(from), to: keyOf(to) };
  // A month or a year on its own may be a name ("May") or a unit ("2024"): only after a word that makes it a date.
  const verbBefore = (index: number) => /(?:mov(?:ed|e|ing)(?:[ -]?(?:in|out))?|referred|added|joined|left|removed|vacant|away|seen|forms?)\s*$/.test(rest.slice(0, index));
  const PREFIX = String.raw`(?:(since|before|after|from|until|till|in|during|on)\s+)?`;

  findDates(new RegExp(String.raw`\b${NUM}\s*${UNIT}\s+ago\b`), (m) => older(toNum(m[1]), unitOf(m[2])));
  findDates(new RegExp(String.raw`\b(?:over|more than|longer than|at least|older than|beyond)\s+${NUM}\s*${UNIT}(?:\s+ago)?\b`), (m) => older(toNum(m[1]), unitOf(m[2])));
  findDates(new RegExp(String.raw`\b${NUM}\s*\+\s*${UNIT}\b|\b${NUM}\s*${UNIT}\s+(?:or more|or longer|plus)\b`), (m) =>
    m[1] ? older(toNum(m[1]), unitOf(m[2])) : older(toNum(m[3]), unitOf(m[4]))
  );
  findDates(new RegExp(String.raw`\b(?:in |within |during |over )?(?:the )?(?:last|past|previous)\s+${NUM}\s*${UNIT}\b`), (m) => within(toNum(m[1]), unitOf(m[2])));
  // "In the last month", "past week": the time up to today. "Last month" alone is the calendar month (below).
  findDates(new RegExp(String.raw`\b(?:in |within |during |over )?(?:the (?:last|past|previous)|past|previous)\s+${UNIT}\b`), (m) => within(1, unitOf(m[1])));
  findDates(new RegExp(String.raw`\b(?:within|under|less than|fewer than|in under|inside of|inside)\s+${NUM}\s*${UNIT}\b`), (m) => within(toNum(m[1]), unitOf(m[2])));
  findDates(new RegExp(String.raw`\bfor\s+${NUM}\s*${UNIT}\b`), (m) => older(toNum(m[1]), unitOf(m[2])));
  findDates(new RegExp(String.raw`\bin\s+${NUM}\s*${UNIT}\b`), (m) => within(toNum(m[1]), unitOf(m[2])));
  findDates(/\btoday\b/, () => ({ range: { from: keyOf(today) } }));
  findDates(/\byesterday\b/, () => ({ range: { from: keyOf(shift(today, -1, "d")), to: keyOf(today) } }));
  findDates(new RegExp(String.raw`\b${PREFIX}(this|last|next) (week|month|year)\b`), (m) => {
    const [, prefix, which, size] = m;
    if (which === "next") return null;
    const start =
      size === "week" ? shift(today, -today.getDay(), "d") : size === "month" ? new Date(today.getFullYear(), today.getMonth(), 1) : new Date(today.getFullYear(), 0, 1);
    const u = size === "week" ? "w" : size === "month" ? "m" : "y";
    const from = which === "last" ? shift(start, -1, u) : start;
    const to = which === "last" ? start : shift(start, 1, u);
    return { range: span(from, to, prefix) };
  });
  findDates(new RegExp(String.raw`\b${PREFIX}${MONTH}(?:\s+(\d{4}))?\b`), (m) => {
    const [, prefix, name, year] = m;
    if (!prefix && !year && !verbBefore(m.index)) return null;
    const mi = MONTHS.indexOf(name.slice(0, 3));
    // No year: the latest one that's begun.
    const y = year ? Number(year) : mi > today.getMonth() ? today.getFullYear() - 1 : today.getFullYear();
    return { range: span(new Date(y, mi, 1), new Date(y, mi + 1, 1), prefix) };
  });
  findDates(new RegExp(String.raw`\b${PREFIX}((?:19|20)\d{2})\b`), (m) => {
    const [, prefix, year] = m;
    if (!prefix && !verbBefore(m.index)) return null;
    const y = Number(year);
    return { range: span(new Date(y, 0, 1), new Date(y + 1, 0, 1), prefix) };
  });
  findDates(new RegExp(String.raw`\b${PREFIX}(\d{4})-(\d{1,2})-(\d{1,2})\b|\b${PREFIX}(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b`), (m) => {
    const prefix = m[1] ?? m[5];
    const y = m[2] ? Number(m[2]) : m[8] ? (m[8].length === 2 ? 2000 + Number(m[8]) : Number(m[8])) : today.getFullYear();
    const mo = Number(m[3] ?? m[6]) - 1;
    const d = Number(m[4] ?? m[7]);
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
    const day = new Date(y, mo, d);
    return { range: span(day, shift(day, 1, "d"), prefix) };
  });

  // Each date belongs to the nearest verb before it (else just after it): "moved in last month", "no forms in 2 weeks".
  found.sort((a, b) => a.start - b.start);
  let from = 0;
  for (const f of found) {
    type Verb = (typeof VERBS)[number] & { start: number; end: number };
    let best: Verb | null = null;
    for (const v of VERBS) {
      for (const m of rest.slice(from, f.start).matchAll(v.re)) {
        const start = from + m.index!;
        const end = start + m[0].length;
        if (!best || end > best.end) best = { ...v, start, end };
      }
    }
    if (!best) {
      const after = rest.slice(f.end, f.end + 30);
      for (const v of VERBS) {
        const m = new RegExp(v.re.source).exec(after);
        if (m && m.index < 12 && !best) best = { ...v, start: f.end + m.index, end: f.end + m.index + m[0].length };
      }
    }
    if (best) {
      // Used up here, so it isn't read again on its own below ("referred" alone is a stage).
      blank(best.start, best.end);
      if (best.view) pick(best.view);
    }
    const field = best?.field ?? "default";
    if (best?.neg) add({ k: "date", field, range: f.dur ? within(f.dur.n, f.dur.u).range : f.range, not: true });
    else add({ k: "date", field, range: f.range });
    from = f.end;
  }

  // ── The filters, by name ──
  if (views.has("vacant")) take(/\bvacan(?:t|cy|cies)\b|\b(?:empty|open|available|free)\s+(?:units?|apartments?|rooms?)\b|\bempty\b/, () => void pick("vacant"));
  if (views.has("applicants")) take(/\bapplicants?\b|\breferrals\b|\bwait[ -]?list(?:ed)?\b|\bapplications?\b|\bpipeline\b/, () => void pick("applicants"));
  take(/\bremoved\b|\barchived\b|\b(?:former|past|previous|old)\s+(?:residents?|tenants?|clients?)\b|\bmov(?:ed|e)[ -]?outs?\b|\bwho (?:have |has )?left\b|\bdischarged\b|\bexited\b/, () => void pick("archived"));
  take(/\bon (?:the )?roster\b|\bcurrent(?:ly)?\s+(?:residents?|tenants?|living here)\b|\bliving here\b/, () => void pick("active"));

  // ── Why they're away, or were removed ──
  take(/\bhospitali[sz](?:ed|ation)\b|\b(?:the )?hospital\b/, () => add({ k: "reason", away: "Hospital", removed: "Hospitalized" }));
  take(/\brehab\b|\bdetox\b/, () => add({ k: "reason", away: "Detox/Rehab" }));
  take(/\bjail\b|\bprison\b|\bincarcerated\b|\blocked up\b/, () => add({ k: "reason", away: "Jail/Prison", removed: "Incarcerated" }));
  take(/\bnursing home\b/, () => add({ k: "reason", away: "Nursing Home" }));
  take(/\bvacation\b|\btrip\b|\btravel(?:l?ing)?\b/, () => add({ k: "reason", away: "Vacation/Trip" }));
  take(/\bno contact\b/, () => add({ k: "reason", away: "No Contact" }));
  take(/\bdomestic violence\b|\bdv\b|\bipv\b/, () => add({ k: "reason", away: "Domestic Violence" }));
  if (/\baway\b/.test(rest)) take(/\b(?:with |visiting |staying with |at )?(?:family|friends?|(?:a |their )?partner)\b/, () => add({ k: "reason", away: "Family/Friends" }));
  take(/\bduplicates?(?: entr(?:y|ies))?\b/, () => {
    pick("archived");
    add({ k: "reason", removed: "Duplicate entry" });
  });
  take(/\btransferred\b|\btransfers?\b/, () => {
    pick("archived");
    add({ k: "reason", removed: "Transferred" });
  });

  // ── Flags ──
  take(/\b(?:not|non|no)[ -]?high[ -]?acuity\b|\blow[ -]acuity\b/, () => add({ k: "highAcuity", not: true }));
  take(/\b(?:high[ -]?)?acuity\b|\bhigh[ -]needs?\b/, () => add({ k: "highAcuity" }));
  take(/\bsent (?:back )?(?:to|for) review\b|\bsent back\b/, () => add({ k: "sentToReview" }));
  take(/\bchecked[ -]in\b|\bup to date\b|\bdon'?t need (?:a )?check[ -]?ins?\b|\bno check[ -]?ins? needed\b/, () => add({ k: "checkIn", not: true }));
  take(/\b(?:needs?|needing|due(?: for)?|overdue(?: for)?|awaiting|waiting for)?\s*(?:an?\s+)?check[ -]?ins?\b|\bneeds? (?:a )?(?:review|reviewing|checking|to be checked)\b|\b(?:to|for) (?:check|review)\b|\boverdue\b|\bin review\b/, () => add({ k: "checkIn" }));
  take(/\bnot away\b|\b(?:in|at) the building\b|\bback home\b/, () => add({ k: "away", not: true }));
  take(/\baway\b|\bout of (?:the )?building\b|\bnot (?:here|home|in the building)\b/, () => add({ k: "away" }));
  take(/\b(?:no|without(?: an?)?|not in an?|missing(?: an?)?|needs? an?)\s+units?\b|\bunassigned\b/, () => add({ k: "noUnit" }));
  take(/\b(?:with|has|in) an? units?\b/, () => add({ k: "noUnit", not: true }));

  // Verbs that came without a date mean what they say on their own.
  take(/\b(?:no|never on an?|not on an?|not on any|without an?)\s+forms?\b/, () => add({ k: "date", field: "lastForm", range: {}, not: true }));
  take(/\bquiet\b|\binactive\b|\b(?:not|hasn'?t been|haven'?t been)\s+seen\b|\bno activity\b/, () => add({ k: "checkIn" }));
  take(/\breferred\b(?!\s+(?:by|from))/, () => add({ k: "stage", stage: "referred" }));
  take(/\bmov(?:ed|e|ing)[ -]?ins?\b|\badded\b|\bjoined\b|\bnew\b|\blast (?:on an? )?form\b|\blast (?:seen|activity|active)\b|\bon an? form\b|\bseen\b|\bwaiting\b|\bstuck\b/, () => undefined);

  // ── Where ──
  take(/\b(?:floor|fl)\s*#?\s*(\d+)\b|\b(\d+)(?:st|nd|rd|th)?\s+(?:floor|fl)\b|\b(ground|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+floor\b/, (m) => {
    add({ k: "floor", floor: m[1] ? String(Number(m[1])) : m[2] ? String(Number(m[2])) : ORDINAL_FLOORS[m[3]] });
  });
  take(/\bstudios?\b/, () => add({ k: "unitType", type: "studio" }));
  take(/\bsros?\b|\bsingle room occupancy\b/, () => add({ k: "unitType", type: "sro" }));
  take(/\b(1|one|2|two|3|three)[ -]?(?:bed(?:room)?s?|br|bdrms?|bd)\b/, (m) => {
    const n = { one: 1, two: 2, three: 3 }[m[1] as "one"] ?? Number(m[1]);
    add({ k: "unitType", type: `${n}bedroom` });
  });
  take(/\b(?:unit|apt|apartment|room|rm|suite)(?:\s*#\s*|\s+)([a-z]{0,3}\d+[a-z0-9-]*|[a-z])\b|#\s*([a-z]{0,3}\d+[a-z0-9-]*)\b/, (m) => add({ k: "unit", label: m[1] ?? m[2] }));
  take(/\bbed\s+#?\s*([a-z]?\d+[a-z]?|[a-z])\b|\bbed#?(\d+)\b/, (m) => add({ k: "bed", label: m[1] ?? m[2] }));

  // Programs, by name: before sites, since a program's name may hold its site's ("Amber Hall - HASA Single Adult").
  for (const p of ctx.programs) {
    const name = p.toLowerCase();
    if (name.length < 3) continue;
    take(new RegExp(String.raw`(?<![a-z0-9])${escape(name)}(?![a-z0-9])`), () => add({ k: "program", text: name }));
  }
  take(/\bprogram\s+([a-z0-9][a-z0-9 &'-]*?)(?=\s{2,}|\s*$)/, (m) => add({ k: "program", text: m[1].trim() }));

  // Sites: by full name anywhere, or its first word after "at"/"in" ("at Amber"), since "Amber" alone may be a name.
  const siteIds: string[] = [];
  for (const s of ctx.sites) {
    const name = s.name.toLowerCase();
    const core = name.replace(SITE_WORDS, "");
    const res = [new RegExp(String.raw`(?<![a-z0-9])${escape(name)}(?![a-z0-9])`)];
    if (s.code) res.push(new RegExp(String.raw`(?<![a-z0-9])${escape(s.code.toLowerCase())}(?![a-z0-9])`));
    if (core !== name && core.length >= 3) res.push(new RegExp(String.raw`\b(?:at|in|from|for)\s+${escape(core)}(?![a-z0-9])`));
    for (const re of res) take(re, () => void (siteIds.includes(s.id) || siteIds.push(s.id)));
  }
  if (siteIds.length) add({ k: "site", ids: siteIds });

  // Households.
  take(/\bheads? of (?:the )?(?:households?|famil(?:y|ies))\b|\bhohs?\b/, () => add({ k: "household", role: "head" }));
  take(/\b(?:not in an?|no|without an?)\s+(?:household|family)\b|\b(?:living |lives )?alone\b|\bsingles?\b|\bon their own\b/, () => add({ k: "household", role: "none" }));
  take(/\bhousehold members?\b|\bmembers? of (?:an? )?households?\b|\bdependents?\b/, () => add({ k: "household", role: "member" }));
  take(/\b(?:children|child|kids?|sons?|daughters?)\b/, () => add({ k: "relation", word: "child" }));
  take(/\b(?:spouses?|partners?|wife|wives|husbands?)\b/, () => add({ k: "relation", word: "spouse or partner" }));
  take(/\b(?:relatives?|parents?|mothers?|fathers?|siblings?|brothers?|sisters?|grand\w+|aunts?|uncles?|nieces?|nephews?|cousins?)\b/, () => add({ k: "relation", word: "other relation" }));
  take(/\b(?:roommates?|non[ -]?relations?|unrelated)\b/, () => add({ k: "relation", word: "non-relation" }));
  take(/\b(?:in an? |with an? |has an? )?(?:households?|famil(?:y|ies))\b/, () => add({ k: "household", role: "any" }));

  // Applicants' stages.
  take(/\b(?:accepted[, ]+)?(?:pending|waiting (?:for|on)|awaiting) (?:the )?(?:doc(?:ument)?s?|documentation|paperwork)\b/, () => add({ k: "stage", stage: "pending_documents" }));
  take(/\b(?:accepted[, ]+)?(?:pending|waiting (?:for|on)|awaiting) (?:the )?funder(?:'?s)?(?: approval)?\b/, () => add({ k: "stage", stage: "pending_funder" }));
  take(/\battempting(?: to contact)?\b|\btrying to (?:contact|reach)\b|\bcontacting\b/, () => add({ k: "stage", stage: "contacting" }));
  take(/\baccepted\b/, () => add({ k: "stage", stage: "accepted" }));
  take(/\b(?:viewings?|tours?)(?: (?:scheduled|booked|set))?\b|\bscheduled (?:for )?an? (?:viewing|tour)\b/, () => add({ k: "stage", stage: "viewing_scheduled" }));


  out.words = rest
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9#]+|[^a-z0-9]+$/g, ""))
    .filter((w) => w && !STOPWORDS.has(w));
  return out;
}

// ── Testing a row ─────────────────────────────────────────────────────────

/** A date field's day: date-only values as they are, timestamps on the searcher's calendar. */
export function dayKey(value: string | null | undefined, tz: number): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z?)?$/.test(value)) return value.slice(0, 10);
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t - tz * 60_000).toISOString().slice(0, 10);
}
const inRange = (key: string, r: DayRange) => (!r.from || key >= r.from) && (!r.to || key < r.to);
function dateTest(value: string | null | undefined, c: Extract<Cond, { k: "date" }>, tz: number) {
  const key = dayKey(value, tz);
  return c.not ? !key || !inRange(key, c.range) : Boolean(key) && inRange(key!, c.range);
}
const has = (v: string | null | undefined, text: string) => Boolean(v) && v!.toLowerCase().includes(text);
/**
 * Every word somewhere in the row. With nothing understood, the phrase as typed may
 * match too (a name with "the" in it), and a phrase of filler words alone finds only that.
 */
function wordsMatch(fields: (string | null | undefined)[], s: RosterSearch) {
  const vals = fields.filter((v): v is string => Boolean(v)).map((v) => v.toLowerCase());
  const understood = s.conds.length > 0 || Boolean(s.view);
  if (!understood && vals.some((v) => v.includes(s.raw))) return true;
  if (!understood && !s.words.length) return false;
  return s.words.every((w) => vals.some((v) => v.includes(w)));
}

export interface TenantEnv {
  siteName: (siteId: string) => string;
  unitType: (unitId: string | null | undefined) => string | null;
  /** Heads of a household (someone's householdHeadId). */
  isHead: (id: string) => boolean;
}

/** Kept in step with backend services/rosterFilter.ts, which applies the same tests to Print and Export. */
export function tenantMatches(t: Tenant, s: RosterSearch, env: TenantEnv): boolean {
  if (!s.raw) return true;
  for (const c of s.conds) {
    let ok: boolean;
    switch (c.k) {
      case "highAcuity": ok = t.highAcuity !== Boolean(c.not); break;
      case "checkIn": ok = t.needsAttention !== Boolean(c.not); break;
      case "sentToReview": ok = Boolean(t.sentToReview); break;
      case "away": ok = Boolean(t.awaySince) !== Boolean(c.not); break;
      case "movedIn": ok = c.not ? t.movedIn === false : t.movedIn !== false; break;
      case "reason":
        ok = t.status === "archived" ? Boolean(c.removed) && t.archiveReason === c.removed : Boolean(c.away) && Boolean(t.awaySince) && (t.awayReason ?? "").startsWith(c.away!);
        break;
      case "unit": ok = (t.unit ?? "").toLowerCase() === c.label; break;
      case "noUnit": ok = !t.unit !== Boolean(c.not); break;
      case "bed": ok = (t.bed ?? "").toLowerCase() === c.label; break;
      case "floor": ok = floorOf(t.unit) === c.floor; break;
      case "unitType": ok = normType(env.unitType(t.unitId)) === c.type; break;
      case "household": {
        const inOne = Boolean(t.householdHeadId) || env.isHead(t.id);
        ok = c.role === "head" ? env.isHead(t.id) : c.role === "member" ? Boolean(t.householdHeadId) : c.role === "any" ? inOne : !inOne;
        break;
      }
      case "relation": ok = has(t.householdRelation, c.word); break;
      case "program": ok = has(t.program, c.text); break;
      case "site": ok = c.ids.includes(t.siteId); break;
      case "date": {
        const f = c.field;
        const value =
          f === "default"
            ? t.status === "archived" ? t.archivedAt : t.movedIn === false ? t.createdAt : t.moveInDate ?? t.createdAt
            : f === "moveIn" ? t.moveInDate
            : f === "moveOut" ? t.moveOutDate ?? t.archivedAt
            : f === "added" ? t.createdAt
            : f === "lastForm" ? t.lastActivityAt
            : f === "awaySince" ? t.awaySince
            : undefined;
        ok = value === undefined ? false : dateTest(value, c, s.tz);
        break;
      }
      // Applicants' and units' own: nobody on the roster has them.
      case "stage": case "referredBy": case "age": ok = false; break;
      default: ok = true;
    }
    if (!ok) return false;
  }
  return wordsMatch(
    [t.displayName, t.firstName, t.lastName, t.preferredName, t.unit, t.bed, t.caresId, env.siteName(t.siteId), t.program, t.householdRelation, t.awayReason, t.archiveReason, ...(t.formerNames ?? [])],
    s
  );
}

/**
 * Stages a search for another takes in. "accepted" itself is only people put on
 * the roster before everyone moved in from their application (Dec 2026).
 */
const ALSO_STAGE: Record<string, string[]> = {
  move_in_scheduled: ["accepted"],
  accepted: ["pending_documents", "pending_funder"],
};

export function applicantMatches(a: Applicant, s: RosterSearch, siteName: string): boolean {
  if (!s.raw) return true;
  for (const c of s.conds) {
    let ok: boolean;
    switch (c.k) {
      case "site": ok = c.ids.includes(a.siteId); break;
      case "program": ok = has(a.program, c.text); break;
      case "stage": ok = a.stage === c.stage || Boolean(ALSO_STAGE[c.stage]?.includes(a.stage)); break;
      case "unit": ok = (a.unit?.label ?? "").toLowerCase() === c.label; break;
      case "noUnit": ok = !a.unit !== Boolean(c.not); break;
      case "floor": ok = floorOf(a.unit?.label) === c.floor; break;
      case "unitType": ok = normType(a.unit?.unitType ?? null) === c.type; break;
      // Nobody open has moved in yet.
      case "movedIn": ok = Boolean(c.not); break;
      case "referredBy": ok = has(a.referralAgency, c.text) || has(a.referralSource, c.text); break;
      case "age": ok = a.age !== null && (c.min === undefined || a.age >= c.min) && (c.max === undefined || a.age <= c.max); break;
      case "date": {
        const value = c.field === "default" ? a.stageDate : c.field === "referred" ? a.referralDate ?? a.createdAt : c.field === "added" ? a.createdAt : undefined;
        ok = value === undefined ? false : dateTest(value, c, s.tz);
        break;
      }
      default: ok = false;
    }
    if (!ok) return false;
  }
  return wordsMatch([a.displayName, a.firstName, a.lastName, a.preferredName, a.referralAgency, a.referralSource, a.stageLabel, a.unit?.label, a.program, siteName], s);
}

export function unitMatches(u: UnitRow, s: RosterSearch, siteName: string): boolean {
  if (!s.raw) return true;
  for (const c of s.conds) {
    let ok: boolean;
    switch (c.k) {
      case "site": ok = c.ids.includes(u.siteId); break;
      case "program": ok = has(u.program, c.text); break;
      case "unit": ok = u.label.toLowerCase() === c.label; break;
      case "floor": ok = floorOf(u.label) === c.floor; break;
      case "unitType": ok = normType(u.unitType) === c.type; break;
      case "date": ok = c.field === "default" || c.field === "vacantSince" ? dateTest(u.vacantSince, c, s.tz) : false; break;
      default: ok = false;
    }
    if (!ok) return false;
  }
  return wordsMatch([u.label, "vacant", u.unitType, u.program, siteName], s);
}
