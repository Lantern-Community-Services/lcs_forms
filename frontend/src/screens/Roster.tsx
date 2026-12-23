import { Fragment, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Building2, CheckCircle2, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardList, Plus, UserPlus, Users } from "lucide-react";
import { Page } from "@/components/shell/AppShell";
import { PhoneHeader } from "@/components/shell/PhoneHeader";
import { PageHelp } from "@/components/PageHelp";
import { applicantMatches, floorOf, parseRosterSearch, tenantMatches, unitMatches, type RosterSearch, type SearchView } from "@/lib/rosterSearch";
import { candidatesFor, suggest, tally, type Suggestion, type Tally } from "@/lib/rosterSuggest";
import { RosterSearchBox } from "@/components/roster/RosterSearchBox";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { rosterWords, TenantStatusBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { AddResident } from "@/components/roster/AddResident";
import { HighAcuityFlag } from "@/components/roster/HighAcuity";
import { RosterExportButtons, RosterExportMenu } from "@/components/roster/RosterExport";
import { RemoveDialog } from "@/components/roster/RemoveDialog";
import { RemoveResidentIcon } from "@/components/roster/RemoveResidentIcon";
import { useRosterActions } from "@/components/roster/useRosterActions";
import { MoveOutDialog } from "@/components/residency/Dialogs";
import { applyingWords, VacantUnitDialog, vacancyWords } from "@/components/residency/VacantUnit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ApplicantDialog, DetailsDialog as ApplicantDetailsDialog } from "@/screens/residency/Applicants";
import { useApplicants, useApplicantsMeta, useVacancyMatches, type Applicant, type VacancyMatch } from "@/lib/applicants";
import { useTenants } from "@/lib/queries";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { useAuth, useCaseManagement } from "@/lib/auth";
import { fmtDay, shortRelation, todayLocal, useResidencyFor, useUnits, type UnitRow } from "@/lib/residency";
import { readStoredJson, writeStorage } from "@/lib/storage";
import { useSearchParam } from "@/lib/useSearchParam";
import { cn, formatDate, formatDay, relativeTime, tintFor, toggled } from "@/lib/utils";
import type { Tenant } from "@/lib/types";

/**
 * The Residents tab's filter row (?tab=), one at a time: Active ("active", "On
 * roster" without case management), Discharged ("archived", "Removed"), and with
 * case management at supportive sites, where people are assigned to units:
 * Applicants (open ones, each for a unit) and Vacant (each unit's status and who's
 * applying for it). Add adds an applicant there, and a resident at a shelter. Old
 * links: ?tab=all is Active, ?tab=attention the Review tab (the same people, one at
 * a time), ?tab=ready (the old Can be moved in) Applicants.
 */
type Tab = "active" | "applicants" | "vacant" | "archived";

/** A line of the list: a resident, a unit nobody lives in, or someone referred for one. */
type Row =
  | { kind: "tenant"; key: string; siteId: string; siteName: string; t: Tenant }
  | { kind: "vacant"; key: string; siteId: string; siteName: string; u: UnitRow }
  | { kind: "applicant"; key: string; siteId: string; siteName: string; a: Applicant };

type SiteGroup = { count: number; attention: number };

/** left: "removed", or "discharged" with case management on (components/ui/badge.tsx rosterWords). */
const placeholderFor = (tab: Tab, left: string) =>
  ({
    active: "Search or filter residents",
    applicants: "Search or filter applicants",
    vacant: "Search or filter vacant units",
    archived: `Search or filter ${left} residents`,
  })[tab];

/** What a site's heading counts, by filter. */
const NOUNS: Record<Tab, [string, string]> = {
  active: ["resident", "residents"],
  applicants: ["applicant", "applicants"],
  vacant: ["vacant", "vacant"],
  archived: ["resident", "residents"],
};

/** The list's empty state, by filter. */
const emptyFor = (tab: Tab, left: string) =>
  ({
    active: "Nobody on this roster",
    applicants: "No open applicants",
    vacant: "No vacant units",
    archived: `Nobody ${left} yet`,
  })[tab];

/** The desktop table's third and fourth columns, by filter. */
const columnsFor = (tab: Tab, off: string): [string, string] =>
  ({
    active: ["Last on a form", "Moved in"],
    applicants: ["Referred", "At this status"],
    vacant: ["Unit type", "Vacant since"],
    archived: [off, "Reason"],
  } satisfies Record<Tab, [string, string]>)[tab];

/** Due to move in (or on the roster already, from before everyone moved in as an applicant). */
const movingSoon = (a: Applicant) => a.stage === "move_in_scheduled" || a.stage === "accepted";

/**
 * The ones with a move-in scheduled first, soonest first; then the rest, longest
 * at their status first: they're the ones to chase.
 */
const byWait = (a: Applicant, b: Applicant) => {
  if (movingSoon(a) !== movingSoon(b)) return movingSoon(a) ? -1 : 1;
  if (movingSoon(a)) {
    const pa = a.moveInPlanned ?? "";
    const pb = b.moveInPlanned ?? "";
    if (Boolean(pa) !== Boolean(pb)) return pa ? -1 : 1;
    if (pa !== pb) return pa.localeCompare(pb);
  }
  return b.daysInStage - a.daysInStage || a.displayName.localeCompare(b.displayName);
};

const unitCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const COLLAPSED_KEY = "ln.roster.collapsed";

/**
 * Rendering ~1,900 rows in one go blocked the main thread for half a second.
 * Instead the first screenful renders immediately (and slides in), and the rest
 * are appended a batch per frame, but only while the end of the list is within
 * reach of the screen (see useProgressiveCount). Building all of them anyway
 * came to ~46,000 elements: on an iPad that kept every tap waiting while it ran,
 * and made leaving the Roster slow.
 */
const FIRST_BATCH = 40;
const BATCH = 120;
/** How many of the first rows get the staggered entrance. More would just delay the last of them. */
const STAGGERED = 24;
const STAGGER_MS = 16;
const REVEAL_WIDTH = 88;
const FULL_SWIPE = 164;
const openSwipeRowClosers = new Map<string, () => void>();

function closeOpenSwipeRows(exceptId?: string) {
  for (const [id, close] of openSwipeRowClosers) if (id !== exceptId) close();
}

/** How close to the screen (px) the end of the list has to be for the next batch to be built. */
const BUILD_AHEAD = 1600;

/** `layout` changes when the list's height can change without a scroll (sites folded or unfolded): time to measure again. */
function useProgressiveCount(total: number, resetKey: string, sentinel: HTMLElement | null, layout: unknown) {
  const [state, setState] = useState({ key: resetKey, count: 1 });
  // Reset during render, not in an effect: an effect would let one full-size
  // render through first (the old count against the new list) — the very
  // freeze this exists to avoid.
  const count = state.key === resetKey ? state.count : 1;
  if (state.key !== resetKey) setState({ key: resetKey, count: 1 });

  // Paused while the end of what's built is far below the screen; scrolling
  // towards it (or the list or window changing size) resumes. Measured directly rather than with an
  // IntersectionObserver, whose callbacks wait for a rendered frame, and a
  // backgrounded or throttled page may not render one for a long time.
  const [paused, setPaused] = useState(false);
  const near = () => {
    if (!sentinel) return true;
    const root = sentinel.closest("main");
    const bottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
    return sentinel.getBoundingClientRect().top - bottom < BUILD_AHEAD;
  };
  useEffect(() => {
    if (count >= total) return;
    if (!near()) {
      setPaused(true);
      return;
    }
    if (paused) setPaused(false);
    return nextTask(() => setState((st) => ({ ...st, count: Math.min(total, st.count + 1) })));
  }, [count, total, paused, sentinel, layout]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!paused || !sentinel) return;
    const root = sentinel.closest("main") ?? window;
    const check = () => {
      if (near()) setPaused(false);
    };
    root.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    // Folding sites shrinks the list without any scroll: watch its size too.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    if (sentinel.parentElement) ro?.observe(sentinel.parentElement);
    return () => {
      root.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
      ro?.disconnect();
    };
  }, [paused, sentinel]); // eslint-disable-line react-hooks/exhaustive-deps
  return Math.min(count, total);
}

/**
 * Run `fn` as its own task, after the browser has had a chance to paint.
 * A MessageChannel message, like React's scheduler uses: timers and rAF are
 * throttled to ~1/s in a background tab, which would leave the list half-built
 * for seconds when somebody switches back to it. Returns a canceller.
 */
function nextTask(fn: () => void): () => void {
  let live = true;
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    if (live) fn();
  };
  channel.port2.postMessage(null);
  return () => {
    live = false;
    channel.port1.close();
  };
}

/** Placeholder rows while the roster downloads — the shape of the list, shimmering. */
function RosterSkeleton() {
  return (
    <div className="border-y border-hairline bg-surface lg:rounded-card lg:border-x" aria-busy="true" aria-label="Loading roster">
      {Array.from({ length: 9 }, (_, i) => (
        <div
          key={i}
          className="page-list-item-enter flex items-center gap-3 border-b border-hairline px-4 py-3 last:border-0"
          style={{ animationDelay: `${i * 35}ms` }}
        >
          <span className="bill-skeleton-shimmer h-4 w-10 shrink-0 rounded-input" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <span className="bill-skeleton-shimmer block h-3.5 rounded-input" style={{ width: `${46 + ((i * 37) % 30)}%` }} />
            <span className="bill-skeleton-shimmer block h-2.5 w-24 rounded-input" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Which site groups are folded, remembered per device. */
function useCollapsedSites() {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    const raw = readStoredJson(COLLAPSED_KEY);
    return new Set(Array.isArray(raw) ? raw : []);
  });
  useEffect(() => writeStorage(COLLAPSED_KEY, JSON.stringify([...collapsed])), [collapsed]);
  const toggle = useCallback((siteId: string) => setCollapsed((c) => toggled(c, siteId)), []);
  return { collapsed, setCollapsed, toggle };
}

/**
 * The living roster for whichever of my sites are selected — All by default.
 * The whole selection comes down in one request (every Lantern site together
 * is ~2,000 people) and search filters in memory, so typing is instant on a
 * phone with a weak signal in a stairwell. With more than one site in view the
 * list is grouped under a heading per site.
 */
export function RosterPage() {
  const { can } = useAuth();
  const { codes, setCodes, selected, param, isLoading: sitesLoading } = useSiteSelection();
  const multiSite = selected.length > 1;
  // Case management at supportive sites: units, vacancies, move-ins.
  const residencyFor = useResidencyFor();
  const unitsMode = selected.some((s) => residencyFor(s));
  const words = rosterWords(useCaseManagement());
  const left = words.off.toLowerCase();
  const [tabParam, setTab] = useSearchParam("tab");
  // Applicants, at supportive sites (case management): roster managers add and move
  // them along, people who see client information see them.
  const applicantSites = selected.filter((s) => residencyFor(s));
  const applicantsOn = applicantSites.length > 0 && (can("roster.edit") || can("clients.view"));
  // A filter that doesn't apply here (Vacant where there are no units), or anything
  // unknown (an old ?tab=all), is Active. The old Can be moved in (?tab=ready) is Applicants.
  const tab: Tab =
    tabParam === "archived"
      ? "archived"
      : unitsMode && tabParam === "vacant"
        ? "vacant"
        : applicantsOn && (tabParam === "applicants" || tabParam === "ready")
          ? "applicants"
          : "active";
  // Needs check-in was a view here; it's the Review tab now, for the people who can act on it.
  const toReview = tabParam === "attention" && can("roster.archive");
  const [q, setQ] = useState("");
  const query = useDeferredValue(q.trim().toLowerCase());
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Tenant | null>(null);
  const [movingOut, setMovingOut] = useState<Tenant | null>(null);
  const [vacantId, setVacantId] = useState<string | null>(null);
  const { remove, restore, keep } = useRosterActions();
  // Rows are memoised (see RosterRow), so what they're handed must be stable —
  // a fresh function per render would re-render every row on every batch.
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const onRestore = useCallback((t: Tenant) => void restoreRef.current(t), []);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  // "Still here" straight from the row, for someone who needs a check-in.
  const onKeep = useCallback((t: Tenant) => void keepRef.current(t), []);
  const { collapsed, setCollapsed, toggle: toggleSite } = useCollapsedSites();
  const siteById = useMemo(() => new Map(selected.map((s) => [s.id, s])), [selected]);
  // Someone living in a unit moves out; anyone else is removed (a duplicate, a mistake).
  const unitsRef = useRef({ residencyFor, siteById });
  unitsRef.current = { residencyFor, siteById };
  const onRemove = useCallback((t: Tenant) => {
    const { residencyFor: on, siteById: by } = unitsRef.current;
    if (t.unitId && on(by.get(t.siteId))) setMovingOut(t);
    else setRemoving(t);
  }, []);

  // The roster itself always loads (it's the device's own copy): every filter's count comes from it.
  const { data, isLoading: activeLoading } = useTenants(param, "active", selected.length > 0);
  const { data: removedData, isLoading: removedLoading } = useTenants(param, "archived", selected.length > 0 && tab === "archived");
  const active = useMemo(() => data?.items ?? [], [data]);
  const removed = useMemo(() => removedData?.items ?? [], [removedData]);
  // Units load with the roster where there are any: the count on the Vacant filter.
  const { data: unitData, isLoading: unitsLoading } = useUnits(param, unitsMode);
  const vacantUnits = useMemo(() => (unitData?.units ?? []).filter((u) => u.vacant && siteById.has(u.siteId)), [unitData, siteById]);

  const openVacant = vacantId ? vacantUnits.find((u) => u.id === vacantId) ?? null : null;

  // Open applications. Ones due to move in get a Move in button.
  const { data: applicantData, isLoading: applicantsLoading } = useApplicants(param, "open", applicantsOn);
  const { data: applicantMeta } = useApplicantsMeta(applicantsOn);
  const manageApplicants = applicantsOn && (applicantData?.can.manage ?? can("roster.edit"));
  const applicants = useMemo(() => (applicantData?.items ?? []).filter((a) => siteById.has(a.siteId)), [applicantData, siteById]);
  const [addingApplicant, setAddingApplicant] = useState(false);
  const [applicantOpen, setApplicantOpen] = useState<{ id: string; start?: "movein" } | null>(null);
  const setApplicantId = useCallback((id: string) => setApplicantOpen({ id }), []);
  const openApplicant = applicantOpen ? applicantData?.items.find((a) => a.id === applicantOpen.id) ?? null : null;
  const onMoveInApplicant = useCallback((a: Applicant) => setApplicantOpen({ id: a.id, start: "movein" }), []);
  // Who's applying for each vacant unit.
  const { data: matchData } = useVacancyMatches(param, applicantsOn && tab === "vacant");
  const matches = useMemo(() => new Map((matchData?.units ?? []).map((m) => [m.unitId, m])), [matchData]);

  // The search, read as plain language (lib/rosterSearch.ts): a name or unit as ever, and
  // phrases about what the roster knows. Words naming a filter pick it.
  const programs = useMemo(
    () => [...new Set([...active.map((t) => t.program), ...(unitData?.units ?? []).map((u) => u.program), ...applicants.map((a) => a.program)].filter((p): p is string => Boolean(p)))],
    [active, unitData, applicants]
  );
  const searchViews = useMemo<SearchView[]>(
    () => ["active", "archived", ...(applicantsOn ? (["applicants"] as const) : []), ...(unitsMode ? (["vacant"] as const) : [])],
    [applicantsOn, unitsMode]
  );
  const searchCtx = useMemo(() => ({ sites: selected, programs, views: searchViews }), [selected, programs, searchViews]);
  const search = useMemo(() => parseRosterSearch(query, searchCtx), [query, searchCtx]);
  const lastSearchView = useRef<SearchView | undefined>(undefined);
  useEffect(() => {
    if (search.view && search.view !== lastSearchView.current && search.view !== tab) setTab(search.view === "active" ? null : search.view);
    lastSearchView.current = search.view;
  }, [search.view, tab, setTab]);
  const unitTypeById = useMemo(() => new Map((unitData?.units ?? []).map((u) => [u.id, u.unitType])), [unitData]);
  const headIds = useMemo(() => new Set(active.map((t) => t.householdHeadId).filter((id): id is string => Boolean(id))), [active]);
  const matchEnv = useMemo(
    () => ({
      siteName: (id: string) => siteById.get(id)?.name ?? "",
      unitType: (id: string | null | undefined) => (id ? unitTypeById.get(id) ?? null : null),
      isHead: (id: string) => headIds.has(id),
    }),
    [siteById, unitTypeById, headIds]
  );

  // Filters to offer under the search box (lib/rosterSuggest.ts), for the filter in view, each with
  // how many it finds there. Removed people only load on Removed, so it's only counted there.
  const countFor = useCallback(
    (s: RosterSearch): Tally | null => {
      const view = s.view ?? tab;
      const name = (id: string, fallback?: string | null) => siteById.get(id)?.name ?? fallback ?? "";
      if (view === "archived") return tab === "archived" ? tally(removed, (t) => tenantMatches(t, s, matchEnv)) : null;
      if (view === "applicants") return tally(applicants, (a) => applicantMatches(a, s, name(a.siteId, a.siteName)));
      if (view === "vacant") return tally(vacantUnits, (u) => unitMatches(u, s, name(u.siteId)));
      return tally(active, (t) => tenantMatches(t, s, matchEnv));
    },
    [tab, removed, applicants, vacantUnits, active, siteById, matchEnv]
  );
  const candidates = useMemo(() => {
    const occupied = (unitData?.units ?? []).filter((u) => !u.vacant && siteById.has(u.siteId));
    return candidatesFor({
      view: tab,
      sites: multiSite ? selected.map((s) => s.name) : [],
      unitTypes: (tab === "vacant" ? vacantUnits : occupied).map((u) => u.unitType),
      floors: (tab === "vacant" ? vacantUnits.map((u) => u.label) : active.map((t) => t.unit)).map(floorOf).filter((f): f is string => Boolean(f)),
      programs,
      agencies: [...new Set(applicants.map((a) => a.referralAgency).filter((a): a is string => Boolean(a)))],
      units: unitsMode,
      // unitsMode: case management is on, so a supportive site here keeps units (and households where it says so).
      households: unitsMode && selected.some((s) => s.households && s.siteType === "supportive"),
      leftWord: left,
    });
  }, [tab, unitData, siteById, multiSite, selected, vacantUnits, active, programs, applicants, unitsMode, left]);
  const typedForSuggestions = useDeferredValue(q);
  // The people what's typed finds come first (a name, a unit), then filters: ones that tell them apart when there are several.
  const suggestions = useMemo(() => {
    const read = (text: string) => parseRosterSearch(text, searchCtx);
    const s = read(typedForSuggestions.trim());
    const people: Suggestion[] = [];
    if (s.words.length) {
      const view = s.view ?? tab;
      const siteName = (id: string, fallback?: string | null) => (multiSite ? siteById.get(id)?.name ?? fallback ?? "" : "");
      // Names that start with what's typed first, then ones with a word that does.
      const first = s.words[0];
      const rank = (n: string) => {
        const l = n.toLowerCase();
        return l.startsWith(first) ? 0 : l.split(/[\s'-]+/).some((w) => w.startsWith(first)) ? 1 : 2;
      };
      const best = <T,>(list: T[], nameOf: (x: T) => string) =>
        list.sort((a, b) => rank(nameOf(a)) - rank(nameOf(b)) || nameOf(a).localeCompare(nameOf(b))).slice(0, 3);
      const detail = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");
      if (view === "applicants") {
        const found = applicants.filter((a) => applicantMatches(a, s, siteById.get(a.siteId)?.name ?? a.siteName ?? ""));
        for (const a of best(found, (x) => x.displayName))
          people.push({ query: "", label: a.displayName, person: { id: a.id, kind: "applicant", detail: detail(a.stageLabel, siteName(a.siteId, a.siteName)) } });
      } else if (view !== "vacant") {
        // Removed people load only on Removed.
        const list = view === "archived" ? (tab === "archived" ? removed : []) : active;
        const found = list.filter((t) => tenantMatches(t, s, matchEnv));
        for (const t of best(found, (x) => x.displayName))
          people.push({ query: "", label: t.displayName, person: { id: t.id, kind: "tenant", detail: detail(t.unit ?? t.bed, siteName(t.siteId, t.site?.name)) } });
      }
    }
    return [...people, ...suggest(typedForSuggestions, candidates, read, countFor, people.length ? 4 : 6)];
  }, [typedForSuggestions, candidates, searchCtx, countFor, tab, multiSite, siteById, applicants, removed, active, matchEnv]);
  const navigate = useNavigate();
  const openPerson = useCallback(
    (p: NonNullable<Suggestion["person"]>) => (p.kind === "applicant" ? setApplicantId(p.id) : navigate(`/tenants/${p.id}`)),
    [navigate, setApplicantId]
  );

  const rows = useMemo<Row[]>(() => {
    const siteName = (id: string, fallback?: string | null) => siteById.get(id)?.name ?? fallback ?? "";
    const env = matchEnv;
    const people = (list: Tenant[]) =>
      list
        // An old name finds them too (formerNames, kept on each rename).
        // So does a shelter resident's CARES number, and their bed.
        .filter((t) => tenantMatches(t, search, env))
        .map((t): Row => ({ kind: "tenant", key: t.id, siteId: t.siteId, siteName: t.site?.name ?? siteName(t.siteId), t }));
    if (tab === "archived") return people(removed);
    if (tab === "active" && !unitsMode) return people(active);
    if (tab === "applicants") {
      return applicants
        .filter((a) => applicantMatches(a, search, siteName(a.siteId, a.siteName)))
        .sort((a, b) => unitCollator.compare(siteName(a.siteId, a.siteName), siteName(b.siteId, b.siteName)) || byWait(a, b))
        .map((a): Row => ({ kind: "applicant", key: `applicant:${a.id}`, siteId: a.siteId, siteName: siteName(a.siteId, a.siteName), a }));
    }
    const list =
      tab === "vacant"
        ? vacantUnits
            .filter((u) => unitMatches(u, search, siteName(u.siteId)))
            .map((u): Row => ({ kind: "vacant", key: `unit:${u.id}`, siteId: u.siteId, siteName: siteName(u.siteId), u }))
        : people(active);
    // Where people live in units: by site, then unit (anyone without one last),
    // a head of household before their household, then by name.
    const unitOf = (r: Row) => (r.kind === "vacant" ? r.u.label : r.kind === "tenant" ? r.t.unit : null);
    return list.sort(
      (a, b) =>
        unitCollator.compare(a.siteName, b.siteName) ||
        Number(!unitOf(a)) - Number(!unitOf(b)) ||
        unitCollator.compare(unitOf(a) ?? "", unitOf(b) ?? "") ||
        (a.kind === "tenant" && b.kind === "tenant"
          ? Number(Boolean(a.t.householdHeadId)) - Number(Boolean(b.t.householdHeadId)) || a.t.displayName.localeCompare(b.t.displayName)
          : Number(a.kind === "tenant") - Number(b.kind === "tenant"))
    );
  }, [active, removed, tab, search, vacantUnits, siteById, unitsMode, applicants, matchEnv]);

  // Grouped by site whenever more than one is in view. The archived tab is
  // sorted by removal date across sites, so it stays one flat list.
  const grouped = multiSite && tab !== "archived";
  const groups = useMemo(() => {
    const m = new Map<string, SiteGroup>();
    for (const r of rows) {
      const g = m.get(r.siteId) ?? { count: 0, attention: 0 };
      g.count++;
      if (r.kind === "tenant" && r.t.needsAttention) g.attention++;
      m.set(r.siteId, g);
    }
    return m;
  }, [rows]);
  const allFolded = grouped && [...groups.keys()].every((id) => collapsed.has(id));

  // The list, cut into chunks: the first screenful, then fixed-size batches.
  // Each chunk is a memoised component with a stable slice, so adding one makes
  // React compare a dozen chunks rather than ~1,900 rows. Site headings are
  // decided here, across chunk boundaries.
  const chunks = useMemo(() => {
    const out: { r: Row; heading: boolean; index: number }[][] = [];
    let size = FIRST_BATCH;
    for (let i = 0; i < rows.length; i += size, size = BATCH) {
      out.push(
        rows.slice(i, i + size).map((r, j) => ({
          r,
          index: i + j,
          heading: grouped && r.siteId !== rows[i + j - 1]?.siteId,
        }))
      );
    }
    return out;
  }, [rows, grouped]);
  // A search looks through folded sites too — hiding a match would read as "not found".
  const folded = useMemo(() => (grouped && !query ? collapsed : NO_SITES), [grouped, query, collapsed]);
  // Restart the progressive render whenever the list itself changes.
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const shownChunks = useProgressiveCount(chunks.length, `${param ?? "all"}|${tab}|${query}`, sentinel, folded);

  const onRoster = selected.reduce((n, s) => n + s.activeCount, 0);

  // Everyone at a supportive site with case management on comes as an applicant; the
  // other sites here (shelters) add residents.
  const residentSites = selected.filter((s) => !residencyFor(s));
  const canAdd = can("roster.edit") && residentSites.length > 0;
  // Adding, retiring and re-typing units: the people who keep the roster (or set up sites).
  const canEditUnits = unitsMode && (can("roster.archive") || can("sites.manage"));
  // Exports and printouts are of the selection and search: Discharged exports people who left, every other filter the roster.
  // The server applies the same search (backend services/rosterFilter.ts), so a file matches the screen.
  const exportView = {
    site: param,
    status: tab === "archived" ? ("archived" as const) : ("active" as const),
    q,
    search: search.raw ? JSON.stringify({ raw: search.raw, view: search.view, conds: search.conds, words: search.words, tz: search.tz }) : undefined,
  };

  // The filter row: one at a time. A count shows once it's known, and only when there's something.
  const filters: { key: Tab; label: string; count?: number }[] = [
    { key: "active", label: words.on, count: onRoster },
    ...(applicantsOn ? [{ key: "applicants" as const, label: "Applicants", count: applicantData ? applicants.length : undefined }] : []),
    ...(unitsMode
      ? [
          { key: "vacant" as const, label: "Vacant", count: unitData ? vacantUnits.length : undefined },
        ]
      : []),
    { key: "archived", label: words.off },
  ];
  const filterRow = (
    <div role="radiogroup" aria-label="Show" className="flex flex-wrap gap-1.5">
      {filters.map((f) => {
        const on = tab === f.key;
        return (
          <button
            key={f.key}
            type="button"
            role="radio"
            aria-checked={on}
            data-tour={`roster-filter-${f.key}`}
            onClick={() => {
              setTab(f.key === "active" ? null : f.key);
              closeOpenSwipeRows();
            }}
            className={cn(
              "inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3.5 text-label font-semibold transition-colors md:min-h-9 touch:min-h-11",
              on ? "border-navy bg-navsel text-accent dark:text-white" : "border-hairline text-muted hover:bg-rowhover hover:text-ink"
            )}
          >
            {f.label}
            {f.count !== undefined && f.count > 0 && <span className={cn("text-micro tabular", on ? "opacity-75" : "text-muted")}>{f.count.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );

  // One Add: an applicant where units are kept, a resident elsewhere, a choice with both in view.
  const addLabel = (phone: boolean) => (
    <>
      <Plus className={phone ? "h-5 w-5" : "h-4 w-4"} /> {phone || (manageApplicants && canAdd) ? "Add" : manageApplicants ? "Add applicant" : "Add resident"}
    </>
  );
  const addButton = (phone: boolean) => {
    const size = phone ? "min-h-[44px] px-3.5" : undefined;
    if (!manageApplicants || !canAdd) {
      if (!manageApplicants && !canAdd) return null;
      return (
        <Button
          onClick={() => (manageApplicants ? setAddingApplicant(true) : setAdding(true))}
          className={size}
          aria-label={phone ? (manageApplicants ? "Add applicant" : "Add resident") : undefined}
        >
          {addLabel(phone)}
        </Button>
      );
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button className={size} aria-label="Add an applicant or a shelter resident">
            {addLabel(phone)}
            <ChevronDown className="h-4 w-4 opacity-80" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[250px]">
          <DropdownMenuItem onSelect={() => setAddingApplicant(true)} className="min-h-[44px] items-start">
            <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
            <span>
              <span className="block font-semibold">Applicant</span>
              <span className="block text-micro text-muted">Someone referred for a unit at a supportive site</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAdding(true)} className="min-h-[44px] items-start">
            <UserPlus className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
            <span>
              <span className="block font-semibold">{residentSites.every((s) => s.siteType === "shelter") ? "Shelter resident" : "Resident"}</span>
              <span className="block text-micro text-muted">
                {residentSites.length === 1 ? `At ${residentSites[0].name}` : "At a site without units"}
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const help = { article: "roster", text: "The residents at your sites. Search by name or unit, and open someone for their details." };
  const searchBox = (className: string) => (
    <RosterSearchBox
      value={q}
      onChange={setQ}
      placeholder={placeholderFor(tab, left)}
      suggestions={suggestions}
      onOpenPerson={openPerson}
      className={className}
    />
  );
  // Edit units on Vacant: the Units screen, not a tab of its own.
  const editUnits = tab === "vacant" && canEditUnits && (
    <Link to="/roster/units" className={cn(buttonVariants({ variant: "secondary" }), "min-h-[44px] md:min-h-0")}>
      <Building2 className="h-4 w-4" /> Edit units
    </Link>
  );
  const toggleAll = () =>
    setCollapsed((c) => {
      const next = new Set(c);
      for (const id of groups.keys()) allFolded ? next.delete(id) : next.add(id);
      return next;
    });
  // On the filter line under 1280px it's just the icon, so the line doesn't wrap.
  const collapseAll = (iconBelowXl: boolean) => (
    <button
      type="button"
      onClick={toggleAll}
      aria-label={allFolded ? "Expand all sites" : "Collapse all sites"}
      title={allFolded ? "Expand all" : "Collapse all"}
      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 rounded-input px-2 text-label font-semibold text-accent hover:bg-subtle2 dark:text-white touch:min-h-11"
    >
      {allFolded ? <ChevronsUpDown className="h-4 w-4" /> : <ChevronsDownUp className="h-4 w-4" />}
      <span className={iconBelowXl ? "hidden xl:inline" : undefined}>{allFolded ? "Expand all" : "Collapse all"}</span>
    </button>
  );
  const showFold = grouped && rows.length > 0;
  if (toReview) return <Navigate to={{ pathname: "/roster/review", search: param ? `?site=${encodeURIComponent(param)}` : "" }} replace />;
  return (
    <div className="flex min-h-full flex-col">
      <PhoneHeader
        title="Roster"
        help={help}
        actions={
          <div className="ml-auto flex gap-2">
            <RosterExportMenu view={exportView} disabled={selected.length === 0} />
            {addButton(true)}
          </div>
        }
      >
        <div className="mt-3 flex flex-col gap-2.5">
          <SitePicker codes={codes} onChange={setCodes} />
          {searchBox("min-w-0")}
          {filterRow}
          {editUnits}
        </div>
      </PhoneHeader>

      <Page className="w-full flex-1 !px-0 md:!px-7">
        {/* Two lines, each square to both edges: where and who (sites, search) with
            what to do (print, export, add); then which people (the filters) with
            how the list is laid out (fold the sites) and the help. */}
        <div className="mb-4 hidden space-y-3 md:block">
          <div className="flex flex-wrap items-center gap-2">
            {/* As wide as the site's name needs, from the 260px the other Roster tabs use up to 340px:
                at 200px the count badge cut "Cedar Demo House" to "Cedar Dem…". */}
            <SitePicker codes={codes} onChange={setCodes} className="w-auto min-w-[260px] max-w-[340px] shrink-0" />
            {searchBox("min-w-[180px] max-w-[440px] flex-1")}
            <div className="ml-auto flex items-center gap-2">
              {/* A wide computer screen gets Print and Export side by side; an iPad, or a window
                  under 1280px (the sidebar takes ~240px of it), one "…" for both, so the line doesn't wrap. */}
              <span className="contents touch:hidden">
                <span className="hidden xl:contents"><RosterExportButtons view={exportView} disabled={selected.length === 0} /></span>
                <span className="contents xl:hidden"><RosterExportMenu view={exportView} disabled={selected.length === 0} /></span>
              </span>
              <span className="hidden touch:contents"><RosterExportMenu view={exportView} disabled={selected.length === 0} /></span>
              {addButton(false)}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {filterRow}
            <div className="ml-auto flex items-center gap-2">
              {editUnits}
              {showFold && (
                <span className="hidden text-micro text-muted xl:inline">
                  {groups.size} {groups.size === 1 ? "site" : "sites"}
                  {query ? " · matches in every site" : ""}
                </span>
              )}
              {showFold && collapseAll(true)}
              <PageHelp article={help.article}>{help.text}</PageHelp>
            </div>
          </div>
        </div>

        {sitesLoading ||
        (tab === "vacant" ? unitsLoading : tab === "archived" ? removedLoading : tab === "applicants" ? applicantsLoading : activeLoading) ? (
          <RosterSkeleton />
        ) : selected.length === 0 ? (
          <EmptyState title="No sites assigned" hint="You aren't assigned to any sites yet, so there's no roster to show. Ask an administrator to add you to one." icon={<Users className="h-8 w-8" />} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={query ? "Nobody matches" : emptyFor(tab, left)}
            hint={
              query
                ? "Try a unit number or part of a name."
                : tab === "active" && canAdd
                  ? "Tap Add to put the first person on."
                  : tab === "active" && manageApplicants
                    ? "People go on it when they move in. Add an applicant when a referral comes in."
                    : tab === "applicants" && manageApplicants
                      ? "Add someone when a referral comes in."
                      : undefined
            }
          />
        ) : (
          <>
          {/* A phone keeps the site count and Collapse all over the list; a wider screen has them on the filter line. */}
          {grouped && (
            <div className="mb-2 flex items-center justify-between px-4 md:hidden">
              <span className="text-micro text-muted">
                {groups.size} {groups.size === 1 ? "site" : "sites"}{query ? " · showing matches in every site" : ""}
              </span>
              {collapseAll(false)}
            </div>
          )}
          <Card className="rounded-none border-x-0 md:rounded-card md:border-x">
            {/* The table layout needs ~1000px; below that (phones and iPads in
                portrait) each row is the stacked list form. */}
            <div className="hidden grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] gap-3 border-b border-hairline px-4 py-2.5 text-caption font-semibold text-muted lg:grid">
              <span>Unit</span>
              <span>{tab === "vacant" ? "Status" : "Name"}</span>
              <span>{columnsFor(tab, words.off)[0]}</span>
              <span>{columnsFor(tab, words.off)[1]}</span>
              <span>{tab === "vacant" ? "Weekly update" : "Status"}</span>
              <span />
            </div>
            <ul>
              {chunks.slice(0, shownChunks).map((chunk) => (
                <RosterChunk
                  key={chunk[0].r.key}
                  entries={chunk}
                  folded={folded}
                  groups={groups}
                  tab={tab}
                  multiSite={multiSite}
                  query={search.conds.length ? search.words.join(" ") : query}
                  canRestore={can("roster.restore")}
                  canArchive={can("roster.archive")}
                  onToggleSite={toggleSite}
                  onRemove={onRemove}
                  onRestore={onRestore}
                  onKeep={can("roster.edit") ? onKeep : undefined}
                  offWord={words.off}
                  matches={matches}
                  onOpenVacant={setVacantId}
                  onMoveInApplicant={can("roster.edit") ? onMoveInApplicant : undefined}
                  onOpenApplicant={setApplicantId}
                />
              ))}
            </ul>
            {/* The end of what's built: more is built as this nears the screen. */}
            <div ref={setSentinel} aria-hidden className="h-px" />
          </Card>
          </>
        )}
      </Page>

      {residentSites.length > 0 && <AddResident open={adding} onOpenChange={setAdding} sites={residentSites} />}
      {addingApplicant && (
        <ApplicantDetailsDialog sites={applicantSites} meta={applicantMeta} onClose={() => setAddingApplicant(false)} onSaved={(a) => setApplicantId(a.id)} />
      )}
      {openApplicant && (
        <ApplicantDialog
          a={openApplicant}
          meta={applicantMeta}
          sites={applicantSites}
          manage={manageApplicants}
          start={applicantOpen?.start}
          onClose={() => setApplicantOpen(null)}
        />
      )}
      {openVacant && siteById.get(openVacant.siteId) && <VacantUnitDialog site={siteById.get(openVacant.siteId)!} unit={openVacant} onClose={() => setVacantId(null)} />}
      {movingOut && (
        <MoveOutDialog
          open
          onOpenChange={(o) => !o && setMovingOut(null)}
          tenant={movingOut}
          awaySince={movingOut.awaySince}
          household={
            (unitData?.units ?? []).find((u) => u.id === movingOut.unitId)?.occupants ??
            [{ id: movingOut.id, displayName: movingOut.displayName, head: true, relation: null, away: false, highAcuity: false }]
          }
        />
      )}
      <RemoveDialog
        tenant={removing}
        onCancel={() => setRemoving(null)}
        onConfirm={async (reason, note) => {
          const t = removing!;
          setRemoving(null);
          await remove(t, reason, note);
        }}
      />
    </div>
  );
}

const NO_SITES: Set<string> = new Set();

/** One batch of the list. Re-renders only when its own rows, the folds or the tab change. */
const RosterChunk = memo(function RosterChunk({
  entries, folded, groups, tab, multiSite, query, canRestore, canArchive, offWord, matches, onToggleSite, onRemove, onRestore, onKeep, onOpenVacant, onMoveInApplicant, onOpenApplicant,
}: {
  entries: { r: Row; heading: boolean; index: number }[];
  folded: Set<string>;
  groups: Map<string, SiteGroup>;
  tab: Tab;
  multiSite: boolean;
  /** The search, lower-cased, to say which old name a row matched. */
  query: string;
  canRestore: boolean;
  canArchive: boolean;
  /** "Removed" or "Discharged". */
  offWord: string;
  /** Who's applying for each vacant unit, by unit id. */
  matches: Map<string, VacancyMatch>;
  onToggleSite: (siteId: string) => void;
  onRemove: (t: Tenant) => void;
  onRestore: (t: Tenant) => void;
  /** Confirm someone is still here, from their row (roster editors). */
  onKeep?: (t: Tenant) => void;
  /** Open a vacant unit: its status, and who's applying for it. */
  onOpenVacant: (id: string) => void;
  /** Move in an applicant who's due to, from their row (roster editors). */
  onMoveInApplicant?: (a: Applicant) => void;
  /** Open an applicant: their application, and moving them along. */
  onOpenApplicant: (id: string) => void;
}) {
  return (
    <>
      {entries.map(({ r, heading, index }) => (
        <Fragment key={r.key}>
          {heading && (
            <SiteHeading
              siteId={r.siteId}
              name={r.siteName}
              folded={folded.has(r.siteId)}
              count={groups.get(r.siteId)?.count ?? 0}
              attention={tab === "active" && canArchive ? groups.get(r.siteId)?.attention ?? 0 : 0}
              noun={NOUNS[tab][(groups.get(r.siteId)?.count ?? 0) === 1 ? 0 : 1]}
              onToggle={onToggleSite}
            />
          )}
          {!folded.has(r.siteId) && r.kind === "vacant" && (
            <VacantRow u={r.u} m={matches.get(r.u.id)} enterDelay={index < STAGGERED ? index * STAGGER_MS : null} onOpen={onOpenVacant} />
          )}
          {!folded.has(r.siteId) && r.kind === "applicant" && (
            <ApplicantRow a={r.a} enterDelay={index < STAGGERED ? index * STAGGER_MS : null} onOpen={onOpenApplicant} onMoveIn={onMoveInApplicant} />
          )}
          {!folded.has(r.siteId) && r.kind === "tenant" && (
            <RosterRow
              t={r.t}
              tab={tab}
              multiSite={multiSite}
              formerly={query ? r.t.formerNames?.find((n) => n.toLowerCase().includes(query)) : undefined}
              // Only the first screenful slides in; rows appended after it are
              // below the fold and simply appear.
              enterDelay={index < STAGGERED ? index * STAGGER_MS : null}
              canRestore={canRestore}
              canArchive={canArchive}
              offWord={offWord}
              onRemove={onRemove}
              onRestore={onRestore}
              onKeep={onKeep}
            />
          )}
        </Fragment>
      ))}
    </>
  );
});

/** A site's heading in a grouped roster. Memoised for the same reason as RosterRow. */
const SiteHeading = memo(function SiteHeading({
  siteId, name, folded, count, attention, noun, onToggle,
}: {
  siteId: string;
  name: string;
  folded: boolean;
  count: number;
  attention: number;
  noun: string;
  onToggle: (siteId: string) => void;
}) {
  return (
    <li className="sticky top-0 z-[1] border-b border-hairline bg-subtle">
      <button
        type="button"
        onClick={() => onToggle(siteId)}
        aria-expanded={!folded}
        className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left hover:bg-subtle2 lg:min-h-[34px] touch:min-h-11"
      >
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform", folded && "-rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-label font-bold text-ink">{name}</span>
        {attention > 0 && (
          <span className="shrink-0 rounded-pill bg-status-amberBg px-2 py-px text-micro font-bold text-status-amberText">{attention} to check</span>
        )}
        <span className="shrink-0 text-caption tabular text-muted">{count} {noun}</span>
      </button>
    </li>
  );
});

/**
 * One resident. Memoised: the list grows a batch at a time, and without this
 * every batch re-rendered every row already on screen — work that grew with the
 * square of the list and took seconds at ~1,900 people.
 */
const RosterRow = memo(function RosterRow({
  t, tab, multiSite, formerly, enterDelay, canRestore, canArchive, offWord, onRemove, onRestore, onKeep,
}: {
  t: Tenant;
  tab: Tab;
  multiSite: boolean;
  /** The old name the search matched, shown so it's clear why they're listed. */
  formerly?: string;
  enterDelay: number | null;
  canRestore: boolean;
  canArchive: boolean;
  offWord: string;
  onRemove: (t: Tenant) => void;
  onRestore: (t: Tenant) => void;
  onKeep?: (t: Tenant) => void;
}) {
  const [offset, setOffset] = useState(0);
  // Someone who needs a check-in gets "Still here" on their row (phone and iPad list),
  // unless they're away or not moved in yet (out of review).
  const quickKeep = Boolean(onKeep) && t.needsAttention && canArchive && tab !== "archived" && t.movedIn !== false && !t.awaySince;
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ x: number; y: number; base: number; id: number; axis: "x" | "y" | null } | null>(null);
  const offsetRef = useRef(0);
  const suppressClick = useRef(false);
  const swipable = tab !== "archived" && canArchive;

  function setSlide(value: number) {
    offsetRef.current = value;
    setOffset(value);
  }
  useEffect(() => {
    const close = () => setSlide(0);
    openSwipeRowClosers.set(t.id, close);
    return () => { if (openSwipeRowClosers.get(t.id) === close) openSwipeRowClosers.delete(t.id); };
  }, [t.id]);
  function pointerDown(event: React.PointerEvent<HTMLLIElement>) {
    if (!swipable || window.matchMedia("(min-width: 1024px)").matches) return;
    // Close any other revealed action as soon as the next row is pressed,
    // without waiting to decide whether the gesture becomes a swipe.
    closeOpenSwipeRows(t.id);
    if ((event.target as HTMLElement).closest("button")) return;
    gesture.current = { x: event.clientX, y: event.clientY, base: offsetRef.current, id: event.pointerId, axis: null };
  }
  function pointerMove(event: React.PointerEvent<HTMLLIElement>) {
    const g = gesture.current;
    if (!g || event.pointerId !== g.id) return;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (!g.axis) {
      if (Math.hypot(dx, dy) < 10) return;
      g.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
      if (g.axis === "x") {
        setDragging(true);
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Browser may decline capture. */ }
      }
    }
    if (g.axis !== "x") return;
    suppressClick.current = true;
    setSlide(Math.max(-220, Math.min(0, g.base + dx)));
  }
  function pointerEnd(event: React.PointerEvent<HTMLLIElement>, cancelled = false) {
    const g = gesture.current;
    if (!g || event.pointerId !== g.id) return;
    gesture.current = null;
    setDragging(false);
    if (g.axis !== "x") return;
    const distance = offsetRef.current;
    const fullySwiped = !cancelled && distance <= -FULL_SWIPE;
    const reveal = !cancelled && !fullySwiped && distance <= -REVEAL_WIDTH / 2;
    if (reveal || fullySwiped) closeOpenSwipeRows(t.id);
    setSlide(cancelled ? g.base : fullySwiped ? 0 : reveal ? -REVEAL_WIDTH : 0);
    if (fullySwiped) onRemove(t);
    // A pointer gesture can synthesize a click on the resident link afterward.
    window.setTimeout(() => { suppressClick.current = false; }, 0);
  }

  return (
    <li
      className={cn("roster-row relative overflow-hidden border-b border-hairline last:border-0", swipable && "select-none lg:select-text", enterDelay !== null && "page-list-item-enter")}
      style={enterDelay !== null ? { animationDelay: `${enterDelay}ms` } : undefined}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={(event) => pointerEnd(event)}
      onPointerCancel={(event) => pointerEnd(event, true)}
      onDragStart={(event) => event.preventDefault()}
      onClickCapture={(event) => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}
    >
      {swipable && <button type="button" onClick={() => { closeOpenSwipeRows(); setSlide(0); onRemove(t); }} aria-label={`Remove ${t.displayName} from roster`} aria-hidden={offset > -REVEAL_WIDTH / 2} tabIndex={offset > -REVEAL_WIDTH / 2 ? -1 : 0} className={cn("absolute inset-y-0 right-0 flex w-[88px] items-center justify-center bg-status-redBg text-caption font-bold text-status-redText lg:hidden", offset > -REVEAL_WIDTH / 2 && "pointer-events-none")}>
        Remove
      </button>}
      <div className="group relative flex items-center gap-3 bg-surface px-4 py-2.5 hover:bg-rowhover lg:grid lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] touch:lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_124px] lg:py-2" style={{ transform: `translateX(${offset}px)`, transition: dragging ? "none" : "transform 180ms ease-out", touchAction: swipable ? "pan-y" : undefined }}>
        {/* Below lg the unit sits in a pill (the column reads at a glance); the desktop table keeps plain text. */}
        {quickKeep && <span className="pointer-events-none absolute inset-0 -z-10 bg-status-amberBg/45 lg:hidden" aria-hidden />}
        <span className="flex w-[44px] shrink-0 justify-center lg:block lg:w-auto">
          {t.householdHeadId && tab !== "archived" ? (
            <span className="font-heading text-body font-extrabold text-muted">↳</span>
          ) : (
            <span className="inline-flex h-7 min-w-[40px] items-center justify-center rounded-[6px] bg-subtle px-1.5 font-heading text-label font-extrabold tabular text-ink lg:h-auto lg:min-w-0 lg:justify-start lg:bg-transparent lg:p-0 lg:text-body">
              {t.unit ?? "—"}
            </span>
          )}
        </span>
        <Link to={`/tenants/${t.id}`} draggable={false} className="flex min-w-0 flex-1 items-center gap-3 after:absolute after:inset-0 lg:flex-none lg:gap-2.5">
          <Avatar name={t.displayName} color={tintFor(t.id)} size={34} className="hidden md:inline-flex lg:hidden" />
          <Avatar name={t.displayName} color={tintFor(t.id)} size={30} className="hidden lg:inline-flex" />
          <span className="min-w-0">
            {/* On a phone the tags drop under the name rather than cutting it short ("Emeka Ok…"). */}
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 lg:flex-nowrap">
              <span className="max-w-full truncate text-body-lg font-semibold text-ink lg:text-body">{t.displayName}</span>
              {t.highAcuity && <HighAcuityFlag />}
              {tab !== "archived" && t.movedIn === false && <span className="shrink-0 rounded-pill bg-status-amberBg px-1.5 py-px text-micro font-bold text-status-amberText">Not moved in</span>}
              {tab !== "archived" && t.awaySince && <span className="shrink-0 rounded-pill bg-subtle2 px-1.5 py-px text-micro font-bold text-ink" title={t.awayReason ?? undefined}>Away</span>}
              {t.needsAttention && canArchive && <span className="h-2 w-2 shrink-0 rounded-full bg-status-amberDot lg:hidden" aria-label="Needs check-in" />}
            </span>
            {tab !== "archived" && t.householdHeadId && (
              <span className="block truncate text-micro text-muted">{shortRelation(t.householdRelation) ?? "Household member"}</span>
            )}
            <span className={cn("block truncate text-caption lg:hidden", quickKeep ? "font-semibold text-status-amberText" : "text-muted")}>
              {quickKeep
                ? "Needs a check-in"
                : tab === "archived"
                ? `${multiSite ? `${t.site?.name} · ` : ""}${offWord} ${formatDate(t.archivedAt)} · ${t.archiveReason ?? ""}`
                : t.lastActivityAt
                  ? `On a form ${relativeTime(t.lastActivityAt)}`
                  : t.preferredName
                    ? `${t.firstName} ${t.lastName}`
                    : t.moveInDate && t.movedIn !== false
                      ? `Moved in ${formatDay(t.moveInDate)}`
                      : `Added ${formatDate(t.createdAt)}`}
            </span>
            {t.preferredName && <span className="hidden truncate text-micro text-muted lg:block">{t.firstName} {t.lastName}</span>}
            {(t.caresId || t.bed) && (
              <span className="block truncate text-micro tabular text-muted">{[t.bed && `Bed ${t.bed}`, t.caresId && `CARES # ${t.caresId}`].filter(Boolean).join(" · ")}</span>
            )}
            {formerly && <span className="block truncate text-micro text-muted">Formerly {formerly}</span>}
          </span>
        </Link>
        <span className="hidden truncate text-label text-muted lg:block">
          {tab === "archived" ? formatDate(t.archivedAt) : t.lastActivityAt ? relativeTime(t.lastActivityAt) : "—"}
        </span>
        <span className="hidden truncate text-label text-muted lg:block">
          {tab === "archived" ? t.archiveReason : t.movedIn === false ? "—" : formatDay(t.moveInDate)}
        </span>
        <span className="hidden lg:flex lg:items-center">
          <TenantStatusBadge status={t.status} needsAttention={t.needsAttention && canArchive} />
        </span>
        <span className="relative z-[1] flex shrink-0 items-center gap-1">
          {tab === "archived" ? (
            canRestore && (
              <Button size="sm" variant="ghost" onClick={() => onRestore(t)} className="min-h-[40px] lg:min-h-0">
                Restore
              </Button>
            )
          ) : (
            <>
              {/* Phone and iPad list: "Still here" when they need a check-in, else a plain way in.
                  Removing is a swipe, or the resident's page: not a trash can on every row. */}
              {quickKeep ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => { closeOpenSwipeRows(); onKeep!(t); }}
                  aria-label={`${t.displayName} is still here`}
                  className="min-h-[40px] border-status-greenDot/40 bg-status-greenBg text-status-greenText hover:bg-status-greenBg lg:hidden touch:min-h-11 touch:lg:inline-flex"
                >
                  <CheckCircle2 className="h-4 w-4" /> Still here
                </Button>
              ) : (
                <ChevronRight className="h-4 w-4 text-muted lg:hidden" aria-hidden />
              )}
              {/* Desktop table: Remove on hover. A touch screen has no hover, so it gets the arrow instead. */}
              {canArchive ? (
                <button
                  onClick={() => { closeOpenSwipeRows(); onRemove(t); }}
                  title="Remove from roster"
                  aria-label={`Remove ${t.displayName} from roster`}
                  className="hidden h-8 w-8 items-center justify-center rounded-input text-muted opacity-0 transition-opacity hover:bg-status-redBg hover:text-status-redText group-hover:opacity-100 lg:flex touch:hidden"
                >
                  <RemoveResidentIcon className="h-5 w-5" />
                </button>
              ) : (
                <ChevronRight className="hidden h-4 w-4 text-muted lg:block touch:hidden" aria-hidden />
              )}
              {!quickKeep && <ChevronRight className="hidden h-4 w-4 text-muted touch:lg:block" aria-hidden />}
            </>
          )}
        </span>
      </div>
    </li>
  );
});

/** A unit nobody lives in: how it stands, who's applying for it, and whether its weekly update is due. The row opens it. */
const VacantRow = memo(function VacantRow({ u, m, enterDelay, onOpen }: { u: UnitRow; m?: VacancyMatch; enterDelay: number | null; onOpen: (id: string) => void }) {
  const applying = applyingWords(m);
  const v = u.vacancy;
  return (
    <li
      className={cn("border-b border-hairline last:border-0", enterDelay !== null && "page-list-item-enter")}
      style={enterDelay !== null ? { animationDelay: `${enterDelay}ms` } : undefined}
    >
      <div className="relative flex items-center gap-3 bg-surface px-4 py-2.5 hover:bg-rowhover lg:grid lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] touch:lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_124px] lg:py-2">
        <span className="w-[44px] shrink-0 text-center font-heading text-label font-extrabold tabular text-ink lg:w-auto lg:text-left lg:text-body">{u.label}</span>
        <button type="button" onClick={() => onOpen(u.id)} aria-label={`Vacant unit ${u.label}: ${vacancyWords(u)}`} className="min-w-0 flex-1 text-left after:absolute after:inset-0 lg:flex-none">
          <span className={cn("block truncate text-body-lg lg:text-body", v?.status ? "font-semibold text-ink" : "italic text-muted")}>{vacancyWords(u)}</span>
          <span className="block truncate text-micro text-muted lg:hidden">
            {[u.unitType, u.vacantSince ? `vacant since ${fmtDay(u.vacantSince)}` : null].filter(Boolean).join(" · ") || "Nobody lives here"}
          </span>
          {applying && <span className="block truncate text-micro text-muted">Applying: {applying}</span>}
        </button>
        <span className="hidden truncate text-label text-muted lg:block">{u.unitType ?? "—"}</span>
        <span className="hidden truncate text-label text-muted lg:block">{u.vacantSince ? fmtDay(u.vacantSince) : "—"}</span>
        <span className="flex shrink-0 items-center">
          {v?.updateDue ? (
            <span className="whitespace-nowrap rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-bold text-status-amberText" title="Vacant units are updated every 7 days">Update due</span>
          ) : (
            v?.updatedOn && <span className="hidden truncate text-micro text-muted lg:block">Updated {fmtDay(v.updatedOn)}</span>
          )}
        </span>
        <ChevronRight className="pointer-events-none h-4 w-4 shrink-0 text-muted" aria-hidden />
      </div>
    </li>
  );
});

/**
 * Someone referred for a unit: the unit, their referral status and how long
 * they've been at it (amber after 30 days). Ones with a move-in scheduled show
 * the day (amber once it's due) and, for roster editors, a Move in button. The
 * row opens their application.
 */
const ApplicantRow = memo(function ApplicantRow({
  a, enterDelay, onOpen, onMoveIn,
}: {
  a: Applicant;
  enterDelay: number | null;
  onOpen: (id: string) => void;
  onMoveIn?: (a: Applicant) => void;
}) {
  const soon = movingSoon(a);
  const planned = soon ? a.moveInPlanned : null;
  const due = Boolean(planned && planned <= todayLocal());
  const status = soon
    ? planned
      ? `${due ? "Due to move in" : "Moving in"} ${fmtDay(planned)}`
      : "Not moved in"
    : a.stage === "viewing_scheduled" && a.viewingDate
      ? `Viewing ${fmtDay(a.viewingDate)}`
      : a.stageLabel;
  const days = a.daysInStage === 0 ? "Today" : `${a.daysInStage} ${a.daysInStage === 1 ? "day" : "days"}`;
  const stale = !soon && a.daysInStage > 30;
  const canMoveIn = Boolean(onMoveIn) && soon && !a.unit?.problem;
  const needs = a.unit?.problem
    ? a.unit.problem === "filled" ? "Their unit was filled" : "Their unit was retired"
    : !a.unit ? "No unit picked" : a.documents.missing.length ? `Missing ${a.documents.missing.map((k) => `${k} packet`).join(" and ")}` : null;
  return (
    <li
      className={cn("border-b border-hairline last:border-0", enterDelay !== null && "page-list-item-enter")}
      style={enterDelay !== null ? { animationDelay: `${enterDelay}ms` } : undefined}
    >
      <div className="group relative flex items-center gap-3 bg-surface px-4 py-2.5 hover:bg-rowhover lg:grid lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] touch:lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_124px] lg:py-2">
        <span className="flex w-[44px] shrink-0 justify-center lg:block lg:w-auto">
          <span
            className={cn(
              "inline-flex h-7 min-w-[40px] items-center justify-center rounded-[6px] bg-subtle px-1.5 font-heading text-label font-extrabold tabular lg:h-auto lg:min-w-0 lg:justify-start lg:bg-transparent lg:p-0 lg:text-body",
              a.unit?.problem ? "text-status-amberText line-through" : a.unit ? "text-ink" : "text-muted"
            )}
          >
            {a.unit?.label ?? "—"}
          </span>
        </span>
        {/* The whole row opens the application (the button's ::after covers it); Move in sits above. */}
        <button type="button" onClick={() => onOpen(a.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left after:absolute after:inset-0 lg:flex-none lg:gap-2.5">
          <Avatar name={a.displayName} color={tintFor(a.id)} size={34} className="hidden md:inline-flex lg:hidden" />
          <Avatar name={a.displayName} color={tintFor(a.id)} size={30} className="hidden lg:inline-flex" />
          <span className="min-w-0">
            <span className="block truncate text-body-lg font-semibold text-ink lg:text-body">{a.displayName}</span>
            <span className={cn("block truncate text-caption lg:hidden", due || stale ? "font-semibold text-status-amberText" : "text-muted")}>
              {planned ? status : `${status} · ${days}`}
            </span>
            {/* The Move in button takes the Status column, so the day goes here. */}
            {canMoveIn && <span className={cn("hidden truncate text-micro lg:block", due ? "font-semibold text-status-amberText" : "text-muted")}>{status}</span>}
            {needs ? (
              <span className="block truncate text-micro font-semibold text-status-amberText">{needs}</span>
            ) : (
              !canMoveIn && a.program && <span className="hidden truncate text-micro text-muted lg:block">{a.program}</span>
            )}
          </span>
        </button>
        <span className="hidden truncate text-label text-muted lg:block">{a.referralDate ? fmtDay(a.referralDate) : "—"}</span>
        <span className={cn("hidden truncate text-label lg:block", stale ? "font-semibold text-status-amberText" : "text-muted")}>{days}</span>
        {!canMoveIn && (
          <span className="hidden min-w-0 lg:flex lg:items-center">
            {/* The longer ones ("Accepted, pending funder approval") take a second line. */}
            <span className="rounded-[10px] bg-navsel px-2 py-0.5 text-micro font-bold leading-tight text-accent dark:text-white">{status}</span>
          </span>
        )}
        <span className={cn("relative z-[1] flex shrink-0 items-center gap-1", canMoveIn ? "lg:col-span-2" : "pointer-events-none")}>
          {canMoveIn ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onMoveIn!(a)}
              aria-label={`Move ${a.displayName} into ${a.unit ? a.unit.label : "a unit"}`}
              className="min-h-[40px] lg:min-h-0 touch:min-h-11"
            >
              Move in
            </Button>
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          )}
        </span>
      </div>
    </li>
  );
});
