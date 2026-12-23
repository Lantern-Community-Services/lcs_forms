/**
 * Measures how much the summary reports give away about the counts they hide (services/smallNumbers.ts),
 * on made-up records. No database, no server.
 *
 *   npx tsx scripts/small-numbers-check.ts              all of it, under a minute
 *   npx tsx scripts/small-numbers-check.ts rounding | shelters | sites | others      one part
 *
 * The reader in "shelters" and "sites" is as well informed as one can be: they know this method, have every
 * month, quarter and year for every site, priority and total, and know how much usually happens at each site.
 * From that it works out how likely each value of each hidden count is (by going through a great many sets of
 * records that would give the same reports, likelier ones more often), and counts those it's 95% sure of.
 */
import { add, chances, countUp, HIDE_UP_TO, isOne, monthsBetween, percent, periodsOf, say, shares, tell, type Fact } from "../src/services/smallNumbers.js";
import { lengthsToTell, within5 } from "../src/services/summaryReports.js";

const only = process.argv[2];
let bad = 0;
const check = (name: string, ok: boolean, more = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${more ? `  (${more})` : ""}`);
  if (!ok) bad++;
};
/** The same made-up records every run. */
let seed = 20261223;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
/** About `mean` of something that happens now and then. */
const some = (mean: number) => {
  let n = 0;
  for (let p = random(), stop = Math.exp(-mean); p > stop; p *= random()) n++;
  return n;
};
const small = (n: number) => n <= HIDE_UP_TO;

// ── One number ───────────────────────────────────────────────────────────
if (!only || only === "rounding") {
  let fives = true, odds = true, any = true, near = 0, off = 0, tried = 0;
  for (let n = 5; n < 400; n++) {
    const list = chances(n);
    fives &&= list.every((c) => c.told >= 5 && c.told % 5 === 0);
    odds &&= Math.abs(list.reduce((a, c) => a + c.p, 0) - 1) < 1e-9;
    // Nothing near is impossible: that's what proved exact counts before.
    any &&= [-10, -5, 0, 5, 10].every((by) => { const t = Math.round(n / 5) * 5 + by; return t < 5 || (list.find((c) => c.told === t)?.p ?? 0) > 0.0005; });
    near += list.filter((c) => Math.abs(c.told - n) <= 5).reduce((a, c) => a + c.p, 0);
    off += list.reduce((a, c) => a + c.p * (c.told - n), 0);
    tried++;
  }
  check("0 to 4 are all told the same way", [0, 1, 2, 3, 4].every((n) => say(tell(n, `a${n}`)) === "Fewer than 5"));
  check("anything else is a multiple of 5, and no near one is impossible", fives && odds && any);
  check("within 5 about nine times in ten, and right on average", near / tried > 0.88 && Math.abs(off / tried) < 0.05, `${((near / tried) * 100).toFixed(1)}% within 5, off by ${(off / tried).toFixed(3)} on average`);
  check("the same count is told the same way every time", tell(23, "moves|x").min === tell(23, "moves|x").min);
  const told = Array.from({ length: 5000 }, (_, i) => tell(23, `n${i}`).min);
  check("the server's draws come out as they should", Math.abs(told.filter((x) => x === 25).length / 5000 - chances(23).find((c) => c.told === 25)!.p) < 0.03);

  let covers = true, few = true;
  const all = monthsBetween("2025-01", "2027-12");
  for (const a of all) for (const b of all.filter((m) => m >= a)) {
    const parts = periodsOf(a, b);
    covers &&= parts.flatMap(([x, y]) => monthsBetween(x, y)).join() === monthsBetween(a, b).join();
    few &&= parts.every(([x, y]) => x === y || (Number(y.slice(5)) % 3 === 0 && x.slice(0, 4) === y.slice(0, 4) && (x.endsWith("-01") || monthsBetween(x, y).length === 3)));
  }
  check("any months are whole counted periods, each once", covers && few);
  const five = { min: 5, max: 5 }, few5 = { min: 0, max: 4 };
  check("numbers added up are a multiple of 5 too", say(add([few5, few5, { min: 20, max: 20 }])) === "25" && say(add([few5, few5, few5])) === "Fewer than 15" && say(add([five, few5])) === "5");
  const one = (n: number) => ({ min: n, max: n });
  check("a percent of a hidden number isn't given", shares([few5, one(40)], one(40)).join() === ",100" && shares([five, few5], few5).join() === "," && percent(31, 60) === 50);
  check("percents of parts that round up past the whole are of the parts", shares([one(35), one(20), few5], one(40)).join() === "65,35," && shares([one(30), one(5), few5], one(40)).join() === "75,15,");
}

// ── A reader who knows everything but the records ─────────────────────────
interface Shape { sites: number; mean: number; kinds: number[]; years: number; turns: number }
/** How many hidden counts of 1 to 4 there were, and how many of them the reader is at least 95% sure of. */
function reader({ sites, mean, kinds, years, turns }: Shape): { hidden: number; sure: number } {
  const months = monthsBetween("2026-01", "2026-11");
  const M = months.length, K = kinds.length;
  const id = (s: number, m: number, k: number) => (s * M + m) * K + k;
  // How likely each count is to be told as each number, from the real thing.
  const TOP = 1600;
  const logs = Array.from({ length: TOP }, (_, n) => (small(n) ? null : new Map(chances(n).map((c) => [c.told, Math.log(c.p)]))));
  const like = (told: number, n: number) => (told === 0 ? (small(n) ? 0 : -Infinity) : logs[n]?.get(told) ?? -Infinity);
  const spans = [...new Set(months.flatMap((a, i) => months.slice(i).flatMap((b) => periodsOf(a, b).map((p) => p.join())))),].map((p) => p.split(",") as [string, string]);
  const factorial = [0];
  for (let i = 1; i < 200; i++) factorial.push(factorial[i - 1] + Math.log(i));
  let hidden = 0, sure = 0;
  for (let year = 0; year < years; year++) {
    const usual = new Float64Array(sites * M * K), x = new Int32Array(sites * M * K);
    const facts: Fact[] = [];
    for (let s = 0; s < sites; s++) {
      const here = mean * (0.4 + 1.2 * random());
      for (let m = 0; m < M; m++) kinds.forEach((share, k) => {
        const c = id(s, m, k);
        usual[c] = Math.max(0.02, here * share);
        x[c] = some(here * share);
        for (let i = 0; i < x[c]; i++) facts.push({ month: months[m], site: `s${s}`, cats: { kind: `k${k}` } });
      });
    }
    const drawn = new Map<string, number>();
    const counts = countUp("x", facts, months[0], months[M - 1], (name) => drawn.get(name) ?? drawn.set(name, random()).get(name)!);
    const told: number[] = [], sum: number[] = [], of: number[][] = Array.from(x, () => []);
    for (let s = -1; s < sites; s++) for (let k = K > 1 ? -1 : 0; k < K; k++) for (const [a, b] of spans) {
      const t = told.length;
      told.push(counts.total({ ...(s < 0 ? {} : { site: `s${s}` }), ...(k < 0 || K === 1 ? {} : { cat: "kind", value: `k${k}` }) }, a, b).min);
      sum.push(0);
      for (let ss = s < 0 ? 0 : s; ss < (s < 0 ? sites : s + 1); ss++) for (let kk = k < 0 ? 0 : k; kk < (k < 0 ? K : k + 1); kk++) for (let m = months.indexOf(a); m <= months.indexOf(b); m++) {
        sum[t] += x[id(ss, m, kk)];
        of[id(ss, m, kk)].push(t);
      }
    }
    const real = Int32Array.from(x);
    const seen = Array.from(x, () => new Float64Array(HIDE_UP_TO + 1));
    const weight = new Float64Array(200);
    for (let turn = 0; turn < turns; turn++) {
      for (let c = 0; c < x.length; c++) {
        const old = x[c], lo = Math.max(0, old - 12), hi = old + 12;
        let best = -Infinity;
        for (let v = lo; v <= hi; v++) {
          let l = v * Math.log(usual[c]) - factorial[v];
          for (const t of of[c]) if ((l += like(told[t], sum[t] - old + v)) === -Infinity) break;
          weight[v] = l;
          best = Math.max(best, l);
        }
        let all = 0;
        for (let v = lo; v <= hi; v++) all += weight[v] = Math.exp(weight[v] - best);
        let left = random() * all, v = lo;
        for (; v < hi && (left -= weight[v]) >= 0; v++);
        if (v !== old) for (const t of of[c]) sum[t] += v - old;
        x[c] = v;
      }
      // One record moved to another site, month or kind, which leaves most totals as they are.
      for (let i = 0; i < x.length * 2; i++) {
        const a = Math.floor(random() * x.length), k = a % K, m = Math.floor(a / K) % M, s = Math.floor(a / K / M), r = random();
        const b = r < 1 / 3 ? id(Math.floor(random() * sites), m, k) : r < 2 / 3 ? id(s, Math.floor(random() * M), k) : id(s, m, Math.floor(random() * K));
        if (a === b || !x[a]) continue;
        let l = Math.log(x[a] / usual[a]) + Math.log(usual[b] / (x[b] + 1));
        for (const t of of[a]) if (!of[b].includes(t)) l += like(told[t], sum[t] - 1) - like(told[t], sum[t]);
        for (const t of of[b]) if (l > -Infinity && !of[a].includes(t)) l += like(told[t], sum[t] + 1) - like(told[t], sum[t]);
        if (!(Math.log(random()) < l)) continue;
        x[a]--;
        x[b]++;
        for (const t of of[a]) sum[t]--;
        for (const t of of[b]) sum[t]++;
      }
      if (turn >= turns / 5) for (let c = 0; c < x.length; c++) if (small(x[c])) seen[c][x[c]]++;
    }
    const kept = turns - Math.ceil(turns / 5);
    real.forEach((n, c) => {
      if (n < 1 || !small(n)) return;
      hidden++;
      if (seen[c][n] / kept >= 0.95) sure++;
    });
  }
  return { hidden, sure };
}
const PRIORITIES = [0.2, 0.1, 0.65, 0.05];
function sureOf(name: string, limit: number, shape: Shape) {
  const { hidden, sure } = reader(shape);
  check(`${name}: hardly ever 95% sure of a hidden count`, sure / hidden <= limit, `${sure} of ${hidden}`);
}
if (!only || only === "shelters") {
  sureOf("4 shelters, 3 incidents a month each, by priority", 1 / 2000, { sites: 4, mean: 3, kinds: PRIORITIES, years: 90, turns: 350 });
  sureOf("4 shelters, 8 a month", 1 / 2000, { sites: 4, mean: 8, kinds: PRIORITIES, years: 90, turns: 350 });
  // The hardest to keep: each is what's left of the other.
  sureOf("2 sites, 5 a month", 1 / 500, { sites: 2, mean: 5, kinds: PRIORITIES, years: 120, turns: 350 });
}
if (!only || only === "sites") {
  sureOf("17 sites, 1 or 2 moves a month", 1 / 2000, { sites: 17, mean: 1.5, kinds: [1], years: 60, turns: 350 });
  sureOf("17 sites, incidents by priority", 1 / 2000, { sites: 17, mean: 4, kinds: PRIORITIES, years: 14, turns: 300 });
  sureOf("one site by itself", 1 / 2000, { sites: 1, mean: 4, kinds: PRIORITIES, years: 250, turns: 350 });
}

// ── The other reports ────────────────────────────────────────────────────
if (!only || only === "others") {
  let holds = true, wide = true;
  for (let units = 1; units <= 160; units++) {
    const by = new Map<string, number>();
    for (let n = 0; n <= units; n++) {
      const t = within5(n, units);
      holds &&= t.min <= n && n <= t.max && t.max <= units;
      by.set(say(t), (by.get(say(t)) ?? 0) + 1);
    }
    wide &&= [...by.values()].every((k) => k >= Math.min(5, units + 1));
  }
  check("occupied units: always right, and never narrower than 5", holds && wide);

  // Two months' occupancy, less the move-outs, for a month with a few move-ins. (Move-outs of 5 or more could be told as anything.)
  let pinned = 0, tried = 0;
  for (let i = 0; i < 200_000; i++) {
    const units = 20 + Math.floor(random() * 80), before = Math.max(0, units - some(4));
    const outs = Math.min(before, some(1.5)), ins = Math.min(units - before + outs, some(1.5));
    if (ins < 1 || !small(ins) || !small(outs)) continue;
    tried++;
    const [a, b] = [within5(before, units), within5(before - outs + ins, units)];
    if (Math.max(0, b.min - a.max) === Math.min(4, b.max - a.min + 4)) pinned++;
  }
  check("move-ins can't be worked out from two months' occupancy", pinned === 0, `${pinned} of ${tried}`);

  const stays = Array.from({ length: 60 }, (_, i) => ({ site: i < 4 ? "few" : i < 9 ? "five" : "many", month: `2025-${String((i % 12) + 1).padStart(2, "0")}`, days: 100 + i * 37 }));
  const l = lengthsToTell(stays, ["2025-Q1", "2025-Q2"], ["2025"], ["few", "five", "many", "none"]);
  check("no days for fewer than 5 people", !l.has("2025|few") && !l.has("2025|none") && l.has("2025|five") && l.has("2025"));
  check("days are to the nearest 10", [...l.values()].every((x) => x.median % 10 === 0 && x.average % 10 === 0));
  check("a number that isn't hidden is one number", isOne(tell(12, "x")));
}

console.log(bad ? `\n${bad} FAILED` : "\nAll good.");
process.exit(bad ? 1 : 0);
