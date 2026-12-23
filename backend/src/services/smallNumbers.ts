import crypto from "node:crypto";
import { env } from "../env.js";

/**
 * Small numbers: what the summary reports (services/summaryReports.ts) may say about a set of
 * records without giving away a small count. Someone who reads these reports must not be able to tell
 * that one resident left a small building in March, however they pick sites and dates and subtract.
 *
 * Hiding the small numbers isn't enough by itself: January to March less January to February is
 * March, and all sites less every other site is the site left over. So no count is given exactly:
 *
 *   - under 5, none included: "Fewer than 5". Saying "none" would let a total be shared out among the
 *     rest, and saying it only for 1 to 4 would say there was at least one.
 *   - 5 or more: rounded up or down to a multiple of 5, by chance, the nearer one more often (21 is 20
 *     four times in five). It's never off by more than 4.
 *
 * The chance is drawn once for each number, from a secret of this server's: the same number is always
 * told the same way, so asking again gives nothing more. It's drawn without looking at any other
 * number, so what's hidden can't be guessed from what the reports chose to say. This is the random
 * rounding statistics offices use on census tables.
 *
 * Only calendar periods are counted: a month, a quarter, and the year so far (January to any month).
 * Any other stretch of months is added up from those, out of numbers already told, so picking
 * overlapping dates gives nothing new either.
 *
 * scripts/small-numbers-check.ts tries to work the hidden numbers out again.
 */

/** Counts up to this are never told apart: "Fewer than 5". */
export const HIDE_UP_TO = 4;
const STEP = HIDE_UP_TO + 1;

/** One thing that happened (a move-out, an incident): when, where, and one value per category. */
export interface Fact {
  /** "2026-03" */
  month: string;
  site: string;
  cats: Record<string, string>;
}

/** Which records a total is about: a site, a category's value, both, or neither (everything). */
export interface Series {
  site?: string;
  cat?: string;
  value?: string;
}

/** What is said about a number. The same: that number, rounded. `min` 0: fewer than `max` + 1. Otherwise somewhere between them. */
export interface Told {
  min: number;
  max: number;
}

// ── Months ───────────────────────────────────────────────────────────────

const num = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthAt = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
export const addMonths = (m: string, by: number) => monthAt(num(m) + by);
export const isMonth = (m: unknown): m is string => typeof m === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(m);

/** Every month from one to another, both included. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let n = num(from); n <= num(to); n++) out.push(monthAt(n));
  return out;
}

export const quarterOf = (m: string) => `${m.slice(0, 4)}-Q${Math.floor((Number(m.slice(5, 7)) - 1) / 3) + 1}`;
export const yearOf = (m: string) => m.slice(0, 4);
export const endsQuarter = (m: string) => Number(m.slice(5, 7)) % 3 === 0;
export const quarterMonths = (q: string) => {
  const first = `${q.slice(0, 4)}-${String((Number(q.slice(6)) - 1) * 3 + 1).padStart(2, "0")}`;
  return [first, addMonths(first, 1), addMonths(first, 2)];
};

/** Months as the fewest periods that are counted: the year so far, whole quarters, single months. */
export function periodsOf(from: string, to: string): [from: string, to: string][] {
  const out: [string, string][] = [];
  for (let m = from; m <= to; ) {
    const yearEnd = `${yearOf(m)}-12`;
    const last = to < yearEnd ? to : yearEnd;
    const quarterEnd = quarterMonths(quarterOf(m))[2];
    const end = m.endsWith("-01") ? last : quarterMonths(quarterOf(m))[0] === m && quarterEnd <= last ? quarterEnd : m;
    out.push([m, end]);
    m = addMonths(end, 1);
  }
  return out;
}

// ── Counting ─────────────────────────────────────────────────────────────

/** A number from 0 up to 1 that is always the same for the same name, and that nobody outside can work out. */
const chance = (name: string) => crypto.createHmac("sha256", env.jwtSecret).update(`summary reports|${name}`).digest().readUInt32BE(0) / 2 ** 32;

/** One count, as it's told. `name` says which one it is: the same name and count always come out the same. */
export function tell(n: number, name: string, draw = chance): Told {
  if (n <= HIDE_UP_TO) return { min: 0, max: HIDE_UP_TO };
  const over = n % STEP;
  // 16 is never told as 20: made of four hidden counts, it could only be 4 of each. (36 and nine of them, and so on.)
  const allHidden = over === 1 && n % HIDE_UP_TO === 0;
  const told = n - over + (!allHidden && draw(name) < over / STEP ? STEP : 0);
  return { min: told, max: told };
}

/** Numbers already told, added up: a small one adds anything from nothing to 5. */
export function add(all: Told[]): Told {
  if (all.length === 1) return all[0];
  const sum = all.filter(isOne).reduce((a, t) => a + t.min, 0);
  const small = all.filter((t) => !isOne(t)).length;
  return small && !sum ? { min: 0, max: small * STEP - 1 } : { min: sum, max: sum + small * STEP };
}

export interface Counts {
  /** The first month anything was recorded, and the last one covered. */
  first: string;
  last: string;
  total(series: Series, from: string, to: string): Told;
}

/** `about` names the records ("move-ins"): two sets of them are rounded apart. `draw` is for the check. */
export function countUp(about: string, facts: Fact[], first: string, last: string, draw = chance): Counts {
  const at = new Map<string, Map<string, number>>();
  const key = (s: Series) => JSON.stringify([s.site ?? null, s.cat ?? null, s.value ?? null]);
  for (const f of facts) {
    for (const site of [undefined, f.site]) {
      for (const s of [{ site }, ...Object.entries(f.cats).map(([cat, value]) => ({ site, cat, value }))]) {
        const k = key(s);
        const months = at.get(k) ?? at.set(k, new Map()).get(k)!;
        months.set(f.month, (months.get(f.month) ?? 0) + 1);
      }
    }
  }
  return {
    first,
    last,
    total(series, from, to) {
      const k = key(series);
      const months = at.get(k);
      return add(
        periodsOf(from, to).map(([a, b]) => {
          const n = months ? monthsBetween(a, b).reduce((sum, m) => sum + (months.get(m) ?? 0), 0) : 0;
          // A year so far shares one draw, so it never goes down from one month to the next.
          return tell(n, `${about}|${k}|${a.endsWith("-01") ? yearOf(a) : `${a}|${b}`}`, draw);
        })
      );
    },
  };
}

// ── Saying it ────────────────────────────────────────────────────────────

export const exactly = (n: number): Told => ({ min: n, max: n });
export const isOne = (t: Told) => t.min === t.max;

/** In words. The web page has the same (frontend/src/lib/reports.ts). */
export function say(t: Told): string {
  const n = (v: number) => v.toLocaleString("en-US");
  if (isOne(t)) return n(t.min);
  return t.min === 0 ? `Fewer than ${n(t.max + 1)}` : `${n(t.min)} to ${n(t.max)}`;
}

/** To the nearest 5 percent. */
export const percent = (part: number, whole: number) => Math.round((part / whole) * 20) * 5;
