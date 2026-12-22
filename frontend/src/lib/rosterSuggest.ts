import { normType, type RosterSearch, type SearchView } from "./rosterSearch";

/**
 * Filters the roster's search box offers (components/roster/RosterSearchBox.tsx):
 * phrases it understands (lib/rosterSearch.ts), for the filter in view, each
 * with how many it would find. On an empty box, the everyday ones; as they
 * type, the phrases their words start; once what's typed is understood, more
 * that narrow it further. Never one that finds nobody, nor one that changes
 * nothing.
 */

export interface Candidate {
  /** As it goes in the box: "high acuity", "at Amber Hall". */
  phrase: string;
  /** Only once they type toward it: sites, floors, programs and the like are too many to list unasked. */
  typed?: boolean;
}

export interface Suggestion {
  /** The search box after picking it (a filter). */
  query: string;
  label: string;
  count?: number;
  /** A person the box finds: picking them opens them instead. */
  person?: { id: string; kind: "tenant" | "applicant"; detail: string };
}

export interface CandidateData {
  view: SearchView;
  /** Site names, when more than one is in view. */
  sites: string[];
  /** Unit types in this view's units ("Studio", "2-Bedrooms"). */
  unitTypes: (string | null)[];
  /** Floors of this view's units ("3"). */
  floors: string[];
  programs: string[];
  /** Applicants' referral agencies. */
  agencies: string[];
  /** Units and households are kept (case management at supportive sites). */
  units: boolean;
  households: boolean;
  /** "removed" or "discharged": what this roster calls people who left it. */
  leftWord: string;
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const typePhrase = (t: string) => {
  const n = normType(t);
  if (n === "studio") return "studios";
  if (n === "sro") return "SROs";
  const m = /^(\d)bedroom$/.exec(n);
  return m ? `${m[1]} bedroom${m[1] === "1" ? "" : "s"}` : null;
};
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

export function candidatesFor(d: CandidateData): Candidate[] {
  const out: Candidate[] = [];
  const add = (phrase: string, typed?: boolean) => out.push({ phrase, typed });
  const sites = () => d.sites.forEach((s) => add(`at ${s}`, true));
  const types = (typed: boolean) =>
    uniq(d.unitTypes.filter((t): t is string => Boolean(t)).map(typePhrase).filter((p): p is string => Boolean(p)))
      .sort()
      .forEach((p) => add(p, typed));
  const floors = () =>
    uniq(d.floors)
      .sort((a, b) => Number(a) - Number(b))
      .forEach((f) => add(`${ordinal(Number(f))} floor`, true));
  const programs = () => d.programs.forEach((p) => add(p, true));

  switch (d.view) {
    case "active":
      add("high acuity");
      add("needs a check-in");
      add("no forms in 2 weeks");
      add("away");
      add("moved in this month");
      add("added this month");
      add("sent to review");
      add("not high acuity", true);
      add("no forms in 30 days", true);
      add("no forms", true);
      add("on a form this week", true);
      add("moved in last month", true);
      add("moved in this year", true);
      add("moved in last year", true);
      add("away in hospital", true);
      add("away in rehab", true);
      add("away on vacation", true);
      add("no unit", true);
      if (d.households) {
        add("heads of household", true);
        add("household members", true);
        add("children", true);
        add("living alone", true);
      }
      if (d.units) types(true);
      floors();
      sites();
      programs();
      break;
    case "applicants":
      add("waiting to move in");
      add("referred");
      add("attempting to contact");
      add("viewing scheduled");
      add("pending documentation");
      add("pending funder approval");
      add("waiting over 30 days");
      add("referred this month");
      add("referred last month", true);
      add("waiting over 90 days", true);
      add("seniors", true);
      d.agencies.forEach((a) => add(`referred by ${a}`, true));
      sites();
      programs();
      break;
    case "vacant":
      types(false);
      add("vacant over 30 days");
      add("vacant over 90 days");
      add("vacant this month", true);
      floors();
      sites();
      programs();
      break;
    case "archived":
      add(`${d.leftWord} this month`);
      add(`${d.leftWord} last month`);
      add(`${d.leftWord} this year`);
      add("deceased");
      add("transferred");
      add("hospitalized", true);
      add("incarcerated", true);
      add("duplicates", true);
      add(`${d.leftWord} last year`, true);
      sites();
      break;
  }
  return out;
}

export interface Tally {
  n: number;
  sig: string;
}

/** How many of list a search finds, and a signature of which. */
export function tally<T>(list: readonly T[], hit: (x: T) => boolean): Tally {
  let n = 0;
  let a = 0;
  let b = 0;
  list.forEach((x, i) => {
    if (!hit(x)) return;
    n++;
    a = (a + i + 1) % 2147483647;
    b = (b + (i + 1) * (i + 1)) % 2147483647;
  });
  return { n, sig: `${n}:${a}:${b}` };
}

const keyOf = (s: RosterSearch) => JSON.stringify([s.view, s.conds, s.words]);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What to offer for the box as it stands. read: the search a box would hold;
 * count: how many it finds in the filter in view, and which (sig: the same for the
 * same people); null when it can't tell here.
 */
export function suggest(
  typed: string,
  candidates: Candidate[],
  read: (q: string) => RosterSearch,
  count: (s: RosterSearch) => Tally | null,
  limit = 6
): Suggestion[] {
  const text = typed.replace(/\s+/g, " ").replace(/^ /, "");
  const trimmed = text.trim();
  const base = read(trimmed);
  const baseKey = keyOf(base);
  // How many the box finds now (everyone, when it's empty): a filter that keeps them all is no filter.
  const baseTally = count(base);
  const baseCount = baseTally?.n ?? null;
  // One suggestion per set of people: "no forms in 2 weeks" and "no forms in 30 days" may find the same 7.
  const seen = new Set(baseTally ? [baseTally.sig] : []);
  const words = trimmed ? trimmed.split(" ") : [];
  // A space after the last word: that word's done, so offer what comes next rather than finishing it.
  const midWord = Boolean(trimmed) && !text.endsWith(" ");
  const understood = base.words.length === 0;
  // More filters on top only after a word that did something ("high acuity", not a half-typed "at").
  const lastCounts = !midWord || keyOf(read(words.slice(0, -1).join(" "))) !== baseKey;
  // A name (or other words) finding more than one: filters that tell them apart, sites first.
  const splitting = !understood && trimmed.length >= 3 && (baseCount ?? 0) > 1;
  const ordered = splitting ? [...candidates.filter((c) => c.phrase.startsWith("at ")), ...candidates.filter((c) => !c.phrase.startsWith("at "))] : candidates;

  const finishing: Suggestion[] = [];
  const narrowing: Suggestion[] = [];
  // On an empty box, the ones kept for typing, in case the everyday ones narrow nothing here.
  const spare: Candidate[] = [];
  for (const c of ordered) {
    const phrase = c.phrase.toLowerCase();
    let next: string | null = null;
    let finish = false;
    if (midWord) {
      // The longest tail of the box this phrase starts with (or, while it isn't understood yet, has a word starting with).
      for (let n = Math.min(4, words.length); n >= 1; n--) {
        const tail = words.slice(-n).join(" ").toLowerCase();
        if (tail.length < 2 && !/\d/.test(tail)) continue;
        if (phrase === tail) break;
        if (phrase.startsWith(tail) || (!understood && phrase.includes(` ${tail}`))) {
          next = [...words.slice(0, -n), c.phrase].join(" ");
          finish = true;
          break;
        }
      }
    }
    if (!next) {
      // Not being typed toward: one more filter on what's understood, or on a name more than one has.
      if ((!understood && !splitting) || !lastCounts) continue;
      if (!trimmed && c.typed) {
        spare.push(c);
        continue;
      }
      next = trimmed ? `${trimmed} ${c.phrase}` : c.phrase;
    }
    const s = read(next);
    if (keyOf(s) === baseKey) continue;
    const t = count(s);
    if (!t?.n || seen.has(t.sig)) continue;
    const n = t.n;
    if (!finish && baseCount !== null && n >= baseCount) continue;
    seen.add(t.sig);
    (finish ? finishing : narrowing).push({ query: `${next} `, label: cap(c.phrase), count: n });
    if (finishing.length >= limit) break;
  }
  for (const c of spare) {
    if (narrowing.length >= 3) break;
    const t = count(read(c.phrase));
    if (!t?.n || seen.has(t.sig) || (baseCount !== null && t.n >= baseCount)) continue;
    seen.add(t.sig);
    narrowing.push({ query: `${c.phrase} `, label: cap(c.phrase), count: t.n });
  }
  return [...finishing, ...narrowing].slice(0, limit);
}
