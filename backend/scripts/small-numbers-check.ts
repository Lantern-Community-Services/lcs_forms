/**
 * Tries to work out the counts the summary reports hide (services/smallNumbers.ts), from everything
 * the reports would say about made-up records. No database, no server.
 *
 *   npx tsx scripts/small-numbers-check.ts            all of it, about half a minute
 *   npx tsx scripts/small-numbers-check.ts rounding|pages|years|others
 */
import { add, addMonths, countUp, HIDE_UP_TO, isOne, monthsBetween, periodsOf, say, tell, type Fact, type Told } from "../src/services/smallNumbers.js";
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
  const draws = Array.from({ length: 200 }, (_, i) => i / 200);
  let near = true, up = true, same = true, fives = true;
  for (const d of draws) {
    let before = 0;
    for (let n = 0; n < 400; n++) {
      const x = tell(n, "", () => d);
      if (small(n)) same &&= x.min === 0 && x.max === HIDE_UP_TO;
      else {
        fives &&= isOne(x) && x.min % 5 === 0 && x.min >= 5;
        near &&= Math.abs(x.min - n) <= 4;
        up &&= x.min >= before;
        before = x.min;
      }
    }
  }
  check("0 to 4 are all told the same way", same && say(tell(0, "a")) === "Fewer than 5" && say(tell(4, "a")) === "Fewer than 5");
  check("anything else is a multiple of 5, 4 or less away", fives && near);
  check("a year so far never goes down as it grows", up);
  check("16 is never told as 20", draws.every((d) => tell(16, "", () => d).min === 15 && tell(36, "", () => d).min === 35));
  check("the same count is told the same way every time", tell(23, "moves|x").min === tell(23, "moves|x").min);
  const told = Array.from({ length: 4000 }, (_, i) => tell(23, `n${i}`).min);
  check("23 is 25 about three times in five", Math.abs(told.filter((x) => x === 25).length / 4000 - 0.6) < 0.04);

  let covers = true, few = true;
  const all = monthsBetween("2025-01", "2027-12");
  for (const a of all) for (const b of all.filter((m) => m >= a)) {
    const parts = periodsOf(a, b);
    covers &&= parts.flatMap(([x, y]) => monthsBetween(x, y)).join() === monthsBetween(a, b).join();
    few &&= parts.every(([x, y]) => x === y || x.endsWith("-01") || (monthsBetween(x, y).length === 3 && Number(x.slice(5)) % 3 === 1));
  }
  check("any months are whole counted periods, each once", covers && few);
  const sum = add([{ min: 0, max: 4 }, { min: 0, max: 4 }, { min: 20, max: 20 }]);
  check("numbers added up come out as a range", say(sum) === "20 to 30" && say(add([{ min: 0, max: 4 }, { min: 0, max: 4 }])) === "Fewer than 10");
}

// ── A whole page, every way it could have come about ──────────────────────
/** Every page that some records could give, and for each the smallest and largest each count could be. */
if (!only || only === "pages") {
  for (const parts of [2, 3, 4]) {
    const top = 9;
    const pages = new Map<string, { lo: number[]; hi: number[] }>();
    const ways = (n: number): [Told, number][] => (small(n) ? [[tell(n, ""), 1]] : ([0, 0.999] as const).map((d) => tell(n, "", () => d)).filter((x, i, l) => !i || x.min !== l[0].min).map((x, _i, l) => [x, l.length === 1 ? 1 : x.min > n ? (n % 5) / 5 : 1 - (n % 5) / 5]));
    const each = (visit: (counts: number[], page: string, chance: number) => void) => {
      for (let i = 0; i < (top + 1) ** parts; i++) {
        const counts = Array.from({ length: parts }, (_, k) => Math.floor(i / (top + 1) ** k) % (top + 1));
        let made: [string, number][] = [["", 1]];
        for (const n of [...counts, counts.reduce((a, b) => a + b)]) made = made.flatMap(([p, c]) => ways(n).map(([x, w]) => [`${p}|${say(x)}`, c * w] as [string, number]));
        for (const [p, c] of made) visit(counts, p, c);
      }
    };
    each((counts, page) => {
      const p = pages.get(page);
      if (!p) return void pages.set(page, { lo: [...counts], hi: [...counts] });
      counts.forEach((n, k) => ((p.lo[k] = Math.min(p.lo[k], n)), (p.hi[k] = Math.max(p.hi[k], n))));
    });
    // How often a hidden count could be worked out, where about 3 of each happen: the worst there is.
    const often = (n: number) => (Math.exp(-3) * 3 ** n) / [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880][n];
    let hidden = 0, out = 0, allSmall = 0;
    each((counts, page, chance) => {
      const p = pages.get(page)!;
      const w = chance * counts.reduce((a, n) => a * often(n), 1);
      counts.forEach((n, k) => {
        if (!small(n)) return;
        hidden += w;
        if (p.lo[k] === p.hi[k] && n) {
          out += w;
          if (counts.every(small)) allSmall++;
        }
      });
    });
    check(`${parts} sites and their total: hidden counts stay hidden`, allSmall === 0 && out / hidden < 0.0005, `${pages.size} different pages; worked out ${((out / hidden) * 100).toFixed(4)}% of the time`);
  }
}

// ── Years of records, read every way ──────────────────────────────────────
/** Narrow every count down with all the sums it's part of, until nothing changes. */
if (!only || only === "years") {
  const months = monthsBetween("2025-01", "2026-11");
  let seen = 0, out = 0, most = 0, wrong = 0;
  const volumes = [0.2, 0.6, 1, 1.5, 2, 3, 4];
  for (let run = 0; run < 70; run++) {
    const mean = volumes[run % volumes.length];
    const sites = Array.from({ length: run % 3 ? 17 : 4 }, (_, i) => `s${i}`);
    const real = sites.map(() => months.map(() => some(mean * (0.4 + 1.2 * random()))));
    const facts: Fact[] = real.flatMap((row, s) => row.flatMap((n, m) => Array.from({ length: n }, () => ({ month: months[m], site: sites[s], cats: {} }))));
    const drawn = new Map<string, number>();
    const draw = (name: string) => drawn.get(name) ?? drawn.set(name, random()).get(name)!;
    const c = countUp("x", facts, months[0], months.at(-1)!, draw);
    const lo = real.map((r) => r.map(() => 0)), hi = real.map((r) => r.map(() => 1e6));
    /** A sum of counts, and the least and most it can be. */
    const rules: { cells: [number, number][]; lo: number; hi: number }[] = [];
    const told = (cells: [number, number][], t: Told) => rules.push({ cells, lo: small(t.min) ? 0 : Math.max(5, t.min - 4), hi: small(t.min) ? 4 : t.min + 4 });
    const at = (m: string) => months.indexOf(m);
    for (const who of [...sites.keys(), -1]) {
      const rows = who < 0 ? [...sites.keys()] : [who];
      const cellsOf = (a: string, b: string) => rows.flatMap((s) => monthsBetween(a, b).map((m) => [s, at(m)] as [number, number]));
      const series = who < 0 ? {} : { site: sites[who] };
      const soFar: { to: string; t: Told }[] = [];
      for (const m of months) {
        told(cellsOf(m, m), c.total(series, m, m));
        if (Number(m.slice(5)) % 3 === 0) told(cellsOf(addMonths(m, -2), m), c.total(series, addMonths(m, -2), m));
        const jan = `${m.slice(0, 4)}-01`;
        const t = c.total(series, jan, m);
        if (m !== jan) told(cellsOf(jan, m), t);
        // A year so far is rounded the same way every month: two of them say how much came between, within 4
        // (5 where one may be 16, 36 and so on, which are only ever rounded down).
        const odd = (x: Told) => (x.min % 20 === 15 ? 1 : 0);
        for (const e of soFar.filter((x) => x.to >= jan && isOne(x.t) && isOne(t)))
          rules.push({ cells: cellsOf(addMonths(e.to, 1), m), lo: Math.max(0, t.min - e.t.min - 4 - odd(e.t)), hi: t.min - e.t.min + 4 + odd(t) });
        soFar.push({ to: m, t });
      }
    }
    for (let changed = true, turn = 0; changed && turn < 60; turn++) {
      changed = false;
      for (const r of rules) {
        let a = 0, b = 0;
        for (const [s, m] of r.cells) (a += lo[s][m]), (b += hi[s][m]);
        for (const [s, m] of r.cells) {
          const l = Math.max(lo[s][m], r.lo - (b - hi[s][m])), h = Math.min(hi[s][m], r.hi - (a - lo[s][m]));
          if (l > lo[s][m]) (a += l - lo[s][m]), (lo[s][m] = l), (changed = true);
          if (h < hi[s][m]) (b -= hi[s][m] - h), (hi[s][m] = h), (changed = true);
        }
      }
    }
    real.forEach((row, s) => row.forEach((n, m) => {
      if (n < lo[s][m] || n > hi[s][m]) wrong++;
      if (!small(n) || !n) return;
      seen++;
      if (lo[s][m] === hi[s][m]) out++;
      if (lo[s][m] > 1) most++;
    }));
  }
  check("the reader's sums are right (the check itself works)", wrong === 0, `${wrong} wrong`);
  check("counts of 1 to 4 can't be worked out from years of months, quarters, years and sites", out / seen < 0.0005, `${out} of ${seen}; ${most} narrowed to 2 or more`);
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

  // Two months' occupancy, less the move-outs, for a month with a few move-ins.
  let pinned = 0, tried = 0;
  for (let i = 0; i < 200_000; i++) {
    const units = 20 + Math.floor(random() * 80), before = Math.max(0, units - some(4));
    const outs = Math.min(before, some(1.5)), ins = Math.min(units - before + outs, some(1.5));
    if (ins < 1 || ins > 4) continue;
    tried++;
    const [a, b] = [within5(before, units), within5(before - outs + ins, units)];
    const o = tell(outs, "o", random);
    const [oLo, oHi] = small(o.min) ? [0, 4] : [o.min - 4, o.min + 4];
    const lo = Math.max(0, b.min - a.max + oLo), hi = Math.min(4, b.max - a.min + oHi);
    if (lo === hi) pinned++;
  }
  check("move-ins can't be worked out from two months' occupancy", pinned / tried < 0.0005, `${pinned} of ${tried}`);

  const stays = Array.from({ length: 60 }, (_, i) => ({ site: i < 4 ? "few" : i < 9 ? "five" : "many", month: `2025-${String((i % 12) + 1).padStart(2, "0")}`, days: 100 + i * 37 }));
  const l = lengthsToTell(stays, ["2025-Q1", "2025-Q2"], ["2025"], ["few", "five", "many", "none"]);
  check("no days for fewer than 5 people", !l.has("2025|few") && !l.has("2025|none") && l.has("2025|five") && l.has("2025"));
  check("days are to the nearest 10", [...l.values()].every((x) => x.median % 10 === 0 && x.average % 10 === 0));
}

console.log(bad ? `\n${bad} FAILED` : "\nAll good.");
process.exit(bad ? 1 : 0);
