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
 *   - 5 or more: a multiple of 5 near it, picked by chance. The nearest is the likeliest, the next ones
 *     less so, and any other is possible. It's within 5 about nine times in ten. A rounding that is
 *     never off by more than 4 was tried: numbers at the very edge of that proved others exactly.
 *
 * The chance is drawn once for each number, from a secret of this server's: the same number is always
 * told the same way, so asking again gives nothing more, unless the records themselves were corrected in
 * between. It's drawn without looking at any other number, so what's hidden can't be guessed from what the
 * reports chose to say.
 *
 * Only calendar periods are counted: a month, a quarter, and a year up to the end of a quarter. Any
 * other stretch of months is added up from those, out of numbers already told, so picking overlapping
 * dates gives nothing new either.
 *
 * What this does and doesn't do: a hidden number is surely 0 to 4 and a shown one surely 5 or more, and
 * where many sit right at that edge together a hidden one can now and then be worked out. Someone who
 * knows this method and how much usually happens at each site is nearly sure of about 1 in 1,000, almost
 * always that it's a 4; of about 1 in 100 for a type of incident that only ever happens at one site.
 * scripts/small-numbers-check.ts measures it. Telling 0 to 4 by chance too would end that, but then things
 * that never happened would be listed. They may also guess that a quiet building had none or one, as
 * anyone could.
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

/**
 * What is said about a number. The same: that number, rounded. `min` 0: fewer than `max` + 1.
 * Otherwise (occupied units only) somewhere between them.
 */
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

/** Months as the fewest periods that are counted: a year up to the end of a quarter, whole quarters, single months. */
export function periodsOf(from: string, to: string): [from: string, to: string][] {
  const out: [string, string][] = [];
  for (let m = from; m <= to; ) {
    const ends = quarterMonths(quarterOf(m))[0] === m ? [2, ...(m.endsWith("-01") ? [5, 8, 11] : [])].map((n) => addMonths(m, n)).filter((e) => e <= to) : [];
    const end = ends.at(-1) ?? m;
    out.push([m, end]);
    m = addMonths(end, 1);
  }
  return out;
}

// ── Counting ─────────────────────────────────────────────────────────────

/** A number from 0 up to 1 that is always the same for the same name, and that nobody outside can work out. */
const chance = (name: string) => crypto.createHmac("sha256", env.jwtSecret).update(`summary reports|${name}`).digest().readUInt32BE(0) / 2 ** 32;

/** How much likelier the nearer of two numbers is: e times for every SPREAD closer. */
const SPREAD = 2;
/** Every multiple of 5 that a count of 5 or more could be told as, and how likely each is. Past 12 steps away it's as good as never. */
export function chances(n: number): { told: number; p: number }[] {
  const near = Math.round(n / STEP);
  const steps = Array.from({ length: 25 }, (_, i) => near - 12 + i).filter((k) => k >= 1);
  const weights = steps.map((k) => Math.exp(-Math.abs(k * STEP - n) / SPREAD));
  const all = weights.reduce((a, b) => a + b, 0);
  return steps.map((k, i) => ({ told: k * STEP, p: weights[i] / all }));
}

/** One count, as it's told. `name` says which one it is: the same name and count always come out the same. */
export function tell(n: number, name: string, draw = chance): Told {
  if (n <= HIDE_UP_TO) return { min: 0, max: HIDE_UP_TO };
  let left = draw(name);
  const list = chances(n);
  const { told } = list.find((c) => (left -= c.p) < 0) ?? list.at(-1)!;
  return { min: told, max: told };
}

/** Numbers already told, added up. A small one adds 2, the middle of what it could be; nothing but small ones stays "fewer than". */
export function add(all: Told[]): Told {
  if (all.length === 1) return all[0];
  const small = all.filter((t) => !isOne(t)).length;
  if (small === all.length) return { min: 0, max: small * STEP - 1 };
  return exactly(Math.round((all.reduce((a, t) => a + (isOne(t) ? t.min : 0), 0) + 2 * small) / STEP) * STEP);
}

export interface Counts {
  /** The first month to list, itself worked out from what's told: the first with 5 or more in all. And the last one covered. */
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
  const told = (series: Series, a: string, b: string) => {
    const k = key(series);
    const months = at.get(k);
    return tell(months ? monthsBetween(a, b).reduce((sum, m) => sum + (months.get(m) ?? 0), 0) : 0, `${about}|${k}|${a}|${b}`, draw);
  };
  const begins = monthsBetween(first, last).find((m) => isOne(told({}, m, m))) ?? first;
  return {
    first: begins,
    last,
    total(series, from, to) {
      // Periods over before the first month listed had next to nothing in them; adding 2 for each would be adding what never was.
      const all = periodsOf(from, to);
      const since = all.filter(([, b]) => b >= begins);
      return add((since.length ? since : all.slice(-1)).map(([a, b]) => told(series, a, b)));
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
export const percent = (part: number, whole: number) => Math.min(100, Math.round((part / whole) * 20) * 5);
/**
 * What share of a told number each of its told parts is. null for a small one: a percent of a number the page can't
 * give would give it. The parts are rounded by themselves, so when they come to more than the whole they're shares
 * of what they come to, and never add up to much over 100.
 */
export function shares(parts: Told[], whole: Told): (number | null)[] {
  const all = Math.max(whole.min, parts.reduce((a, p) => a + p.min, 0));
  return parts.map((p) => (isOne(p) && isOne(whole) ? percent(p.min, all) : null));
}
