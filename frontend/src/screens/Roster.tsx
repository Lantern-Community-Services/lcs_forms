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
import { TenantStatusBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { AddResident } from "@/components/roster/AddResident";
import { HighAcuityFlag } from "@/components/roster/HighAcuity";
import { RosterExportButtons, RosterExportMenu } from "@/components/roster/RosterExport";
import { RemoveDialog } from "@/components/roster/RemoveDialog";
import { RemoveResidentIcon } from "@/components/roster/RemoveResidentIcon";
import { useRosterActions } from "@/components/roster/useRosterActions";
import { MoveInDialog, MoveOutDialog } from "@/components/residency/Dialogs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ApplicantDialog, asResident, DetailsDialog as ApplicantDetailsDialog } from "@/screens/residency/Applicants";
import { useApplicants, useApplicantsMeta, type Applicant } from "@/lib/applicants";
import { useTenants } from "@/lib/queries";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { useAuth } from "@/lib/auth";
import { fmtDay, shortRelation, todayLocal, useResidencyFor, useUnits, type UnitRow } from "@/lib/residency";
import { readStoredJson, writeStorage } from "@/lib/storage";
import { useSearchParam } from "@/lib/useSearchParam";
import { cn, formatDate, formatDay, relativeTime, tintFor, toggled } from "@/lib/utils";
import type { Tenant } from "@/lib/types";
import { numberFormat, t } from "@/lib/i18n";

/**
 * The Residents tab's filter row (?tab=), one at a time: On roster ("active"),
 * Removed ("archived"), and with case management at supportive sites, where
 * people are assigned to units: Applicants (open, including accepted ones
 * waiting to move in, who get a Move in button) and Vacant. Add adds a resident
 * or an applicant there. Old links: ?tab=all is On roster, ?tab=attention the
 * Review tab (the same people, one at a time), ?tab=ready (the old Can be moved
 * in) Applicants.
 */
type Tab = "active" | "applicants" | "vacant" | "archived";

/** A line of the list: a resident, a unit nobody lives in, or someone referred for one. */
type Row =
  | { kind: "tenant"; key: string; siteId: string; siteName: string; tenant: Tenant }
  | { kind: "vacant"; key: string; siteId: string; siteName: string; u: UnitRow }
  | { kind: "applicant"; key: string; siteId: string; siteName: string; a: Applicant };

type SiteGroup = { count: number; attention: number };

/* The helpers below are called while rendering, so t() gives the person's language. */
const placeholderFor = (tab: Tab) =>
  tab === "active"
    ? t("Search or filter residents")
    : tab === "applicants"
      ? t("Search or filter applicants")
      : tab === "vacant"
        ? t("Search or filter vacant units")
        : t("Search or filter removed residents");

/** What a site's heading counts, by filter. */
const countWords = (tab: Tab, n: number) =>
  tab === "applicants"
    ? n === 1 ? t("1 applicant") : t("{n} applicants", { n: numberFormat().format(n) })
    : tab === "vacant"
      ? n === 1 ? t("1 vacant") : t("{n} vacant", { n: numberFormat().format(n) })
      : n === 1 ? t("1 resident") : t("{n} residents", { n: numberFormat().format(n) });

/** The list's empty state, by filter. */
const emptyFor = (tab: Tab) =>
  tab === "active"
    ? t("Nobody on this roster")
    : tab === "applicants"
      ? t("No open applicants")
      : tab === "vacant"
        ? t("No vacant units")
        : t("Nobody removed yet");

/** The desktop table's third and fourth columns, by filter. */
const columnsFor = (tab: Tab): [string, string] =>
  tab === "active"
    ? [t("Last on a form"), t("Moved in")]
    : tab === "applicants"
      ? [t("Referred"), t("At this stage")]
      : tab === "vacant"
        ? [t("Unit type"), t("Vacant since")]
        : [t("Removed"), t("Reason")];

/**
 * Accepted and waiting to move in first, soonest planned move-in first (then
 * the ones with no date); then the rest, longest at their stage first: they're
 * the ones to chase.
 */
const byWait = (a: Applicant, b: Applicant) => {
  const accepted = (x: Applicant) => x.stage === "accepted";
  if (accepted(a) !== accepted(b)) return accepted(a) ? -1 : 1;
  if (accepted(a)) {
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
    <div className="border-y border-hairline bg-surface lg:rounded-card lg:border-x" aria-busy="true" aria-label={t("Loading roster")}>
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
  const { codes, setCodes, selected, sites, param, isLoading: sitesLoading } = useSiteSelection();
  const multiSite = selected.length > 1;
  // Case management at supportive sites: units, vacancies, move-ins.
  const residencyFor = useResidencyFor();
  const unitsMode = selected.some((s) => residencyFor(s));
  const [tabParam, setTab] = useSearchParam("tab");
  // Applicants, at supportive sites (case management): roster managers add and move
  // them along, people who see client information see them.
  const applicantSites = selected.filter((s) => residencyFor(s));
  const applicantsOn = applicantSites.length > 0 && (can("roster.edit") || can("clients.view"));
  // A filter that doesn't apply here (Vacant where there are no units), or anything
  // unknown (an old ?tab=all), is On roster. The old Can be moved in (?tab=ready) is Applicants.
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
  const [moveInto, setMoveInto] = useState<UnitRow | null>(null);
  const { remove, restore, keep } = useRosterActions();
  // Rows are memoised (see RosterRow), so what they're handed must be stable —
  // a fresh function per render would re-render every row on every batch.
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const onRestore = useCallback((tenant: Tenant) => void restoreRef.current(tenant), []);
  const keepRef = useRef(keep);
  keepRef.current = keep;
  // "Still here" straight from the row, for someone who needs a check-in.
  const onKeep = useCallback((tenant: Tenant) => void keepRef.current(tenant), []);
  const { collapsed, setCollapsed, toggle: toggleSite } = useCollapsedSites();
  const siteById = useMemo(() => new Map(selected.map((s) => [s.id, s])), [selected]);
  // Someone living in a unit moves out; anyone else is removed (a duplicate, a mistake).
  const unitsRef = useRef({ residencyFor, siteById });
  unitsRef.current = { residencyFor, siteById };
  const onRemove = useCallback((tenant: Tenant) => {
    const { residencyFor: on, siteById: by } = unitsRef.current;
    if (tenant.unitId && on(by.get(tenant.siteId))) setMovingOut(tenant);
    else setRemoving(tenant);
  }, []);

  // The roster itself always loads (it's the device's own copy): every filter's count comes from it.
  const { data, isLoading: activeLoading } = useTenants(param, "active", selected.length > 0);
  const { data: removedData, isLoading: removedLoading } = useTenants(param, "archived", selected.length > 0 && tab === "archived");
  const active = useMemo(() => data?.items ?? [], [data]);
  const removed = useMemo(() => removedData?.items ?? [], [removedData]);
  // Units load with the roster where there are any: the count on the Vacant filter.
  const { data: unitData, isLoading: unitsLoading } = useUnits(param, unitsMode);
  const vacantUnits = useMemo(() => (unitData?.units ?? []).filter((u) => u.vacant && siteById.has(u.siteId)), [unitData, siteById]);

  // Open applications, with the accepted ones still waiting to move in (they're on the roster
  // as not moved in yet, and get a Move in button here).
  const { data: applicantData, isLoading: applicantsLoading } = useApplicants(param, "open", applicantsOn);
  const { data: applicantMeta } = useApplicantsMeta(applicantsOn);
  const manageApplicants = applicantsOn && (applicantData?.can.manage ?? can("roster.edit"));
  const applicants = useMemo(() => (applicantData?.items ?? []).filter((a) => siteById.has(a.siteId)), [applicantData, siteById]);
  const [addingApplicant, setAddingApplicant] = useState(false);
  const [applicantId, setApplicantId] = useState<string | null>(null);
  const openApplicant = applicantId ? applicantData?.items.find((a) => a.id === applicantId) ?? null : null;
  // Moving in an accepted applicant (already on the roster): from their row, or their application.
  // The move-in day starts at the one planned for them.
  const [movingIn, setMovingIn] = useState<{ siteId: string; resident: Tenant; date: string | null } | null>(null);
  const onMoveInApplicant = useCallback(
    (a: Applicant) => a.resident && setMovingIn({ siteId: a.siteId, resident: asResident(a.resident), date: a.moveInPlanned }),
    []
  );

  // The search, read as plain language (lib/rosterSearch.ts): a name or unit as ever, and
  // phrases about what the roster knows. Words naming a filter pick it.
  const programs = useMemo(
    () => [...new Set([...active.map((tenant) => tenant.program), ...(unitData?.units ?? []).map((u) => u.program), ...applicants.map((a) => a.program)].filter((p): p is string => Boolean(p)))],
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
  const headIds = useMemo(() => new Set(active.map((tenant) => tenant.householdHeadId).filter((id): id is string => Boolean(id))), [active]);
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
      if (view === "archived") return tab === "archived" ? tally(removed, (tenant) => tenantMatches(tenant, s, matchEnv)) : null;
      if (view === "applicants") return tally(applicants, (a) => applicantMatches(a, s, name(a.siteId, a.siteName)));
      if (view === "vacant") return tally(vacantUnits, (u) => unitMatches(u, s, name(u.siteId)));
      return tally(active, (tenant) => tenantMatches(tenant, s, matchEnv));
    },
    [tab, removed, applicants, vacantUnits, active, siteById, matchEnv]
  );
  const candidates = useMemo(() => {
    const occupied = (unitData?.units ?? []).filter((u) => !u.vacant && siteById.has(u.siteId));
    return candidatesFor({
      view: tab,
      sites: multiSite ? selected.map((s) => s.name) : [],
      unitTypes: (tab === "vacant" ? vacantUnits : occupied).map((u) => u.unitType),
      floors: (tab === "vacant" ? vacantUnits.map((u) => u.label) : active.map((tenant) => tenant.unit)).map(floorOf).filter((f): f is string => Boolean(f)),
      programs,
      agencies: [...new Set(applicants.map((a) => a.referralAgency).filter((a): a is string => Boolean(a)))],
      units: unitsMode,
      // unitsMode: case management is on, so a supportive site here keeps units (and households where it says so).
      households: unitsMode && selected.some((s) => s.households && s.siteType === "supportive"),
    });
  }, [tab, unitData, siteById, multiSite, selected, vacantUnits, active, programs, applicants, unitsMode]);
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
        const found = list.filter((tenant) => tenantMatches(tenant, s, matchEnv));
        for (const tenant of best(found, (x) => x.displayName))
          people.push({ query: "", label: tenant.displayName, person: { id: tenant.id, kind: "tenant", detail: detail(tenant.unit ?? tenant.bed, siteName(tenant.siteId, tenant.site?.name)) } });
      }
    }
    return [...people, ...suggest(typedForSuggestions, candidates, read, countFor, people.length ? 4 : 6)];
  }, [typedForSuggestions, candidates, searchCtx, countFor, tab, multiSite, siteById, applicants, removed, active, matchEnv]);
  const navigate = useNavigate();
  const openPerson = useCallback(
    (p: NonNullable<Suggestion["person"]>) => (p.kind === "applicant" ? setApplicantId(p.id) : navigate(`/tenants/${p.id}`)),
    [navigate]
  );

  const rows = useMemo<Row[]>(() => {
    const siteName = (id: string, fallback?: string | null) => siteById.get(id)?.name ?? fallback ?? "";
    const env = matchEnv;
    const people = (list: Tenant[]) =>
      list
        // An old name finds them too (formerNames, kept on each rename).
        // So does a shelter resident's CARES number, and their bed.
        .filter((tenant) => tenantMatches(tenant, search, env))
        .map((tenant): Row => ({ kind: "tenant", key: tenant.id, siteId: tenant.siteId, siteName: tenant.site?.name ?? siteName(tenant.siteId), tenant }));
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
    const unitOf = (r: Row) => (r.kind === "vacant" ? r.u.label : r.kind === "tenant" ? r.tenant.unit : null);
    return list.sort(
      (a, b) =>
        unitCollator.compare(a.siteName, b.siteName) ||
        Number(!unitOf(a)) - Number(!unitOf(b)) ||
        unitCollator.compare(unitOf(a) ?? "", unitOf(b) ?? "") ||
        (a.kind === "tenant" && b.kind === "tenant"
          ? Number(Boolean(a.tenant.householdHeadId)) - Number(Boolean(b.tenant.householdHeadId)) || a.tenant.displayName.localeCompare(b.tenant.displayName)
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
      if (r.kind === "tenant" && r.tenant.needsAttention) g.attention++;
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

  const canAdd = can("roster.edit") && selected.length > 0;
  // Adding, retiring and re-typing units: the people who keep the roster (or set up sites).
  const canEditUnits = unitsMode && (can("roster.archive") || can("sites.manage"));
  // Exports and printouts are of the selection and search: Removed exports removed people, every other filter the roster.
  // The server applies the same search (backend services/rosterFilter.ts), so a file matches the screen.
  const exportView = {
    site: param,
    status: tab === "archived" ? ("archived" as const) : ("active" as const),
    q,
    search: search.raw ? JSON.stringify({ raw: search.raw, view: search.view, conds: search.conds, words: search.words, tz: search.tz }) : undefined,
  };

  // The filter row: one at a time. A count shows once it's known, and only when there's something.
  const filters: { key: Tab; label: string; count?: number }[] = [
    { key: "active", label: t("On roster"), count: onRoster },
    ...(applicantsOn ? [{ key: "applicants" as const, label: t("Applicants"), count: applicantData ? applicants.length : undefined }] : []),
    ...(unitsMode
      ? [
          { key: "vacant" as const, label: t("Vacant"), count: unitData ? vacantUnits.length : undefined },
        ]
      : []),
    { key: "archived", label: t("Removed") },
  ];
  const filterRow = (
    <div role="radiogroup" aria-label={t("Show")} className="flex flex-wrap gap-1.5">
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
            {f.count !== undefined && f.count > 0 && <span className={cn("text-micro tabular", on ? "opacity-75" : "text-muted")}>{numberFormat().format(f.count)}</span>}
          </button>
        );
      })}
    </div>
  );

  // One Add: a resident, or (where applicants are kept) a choice of resident or applicant.
  const addLabel = (phone: boolean) => (
    <>
      <Plus className={phone ? "h-5 w-5" : "h-4 w-4"} /> {phone || manageApplicants ? t("Add") : t("Add resident")}
    </>
  );
  const addButton = (phone: boolean) => {
    const size = phone ? "min-h-[44px] px-3.5" : undefined;
    if (!manageApplicants) {
      return canAdd ? (
        <Button onClick={() => setAdding(true)} className={size} aria-label={phone ? t("Add resident") : undefined}>
          {addLabel(phone)}
        </Button>
      ) : null;
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button className={size} aria-label={t("Add a resident or an applicant")}>
            {addLabel(phone)}
            <ChevronDown className="h-4 w-4 opacity-80" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[250px]">
          {canAdd && (
            <DropdownMenuItem onSelect={() => setAdding(true)} className="min-h-[44px] items-start">
              <UserPlus className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <span>
                <span className="block font-semibold">{t("Resident")}</span>
                <span className="block text-micro text-muted">{t("Someone living here now")}</span>
              </span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setAddingApplicant(true)} className="min-h-[44px] items-start">
            <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
            <span>
              <span className="block font-semibold">{t("Applicant")}</span>
              <span className="block text-micro text-muted">{t("Someone referred for a unit")}</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const help = { article: "roster", text: t("The residents at your sites. Search by name or unit, and open someone for their details.") };
  const searchBox = (className: string) => (
    <RosterSearchBox
      value={q}
      onChange={setQ}
      placeholder={placeholderFor(tab)}
      suggestions={suggestions}
      onOpenPerson={openPerson}
      className={className}
    />
  );
  // Edit units on Vacant: the Units screen, not a tab of its own.
  const editUnits = tab === "vacant" && canEditUnits && (
    <Link to="/roster/units" className={cn(buttonVariants({ variant: "secondary" }), "min-h-[44px] md:min-h-0")}>
      <Building2 className="h-4 w-4" /> {t("Edit units")}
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
      aria-label={allFolded ? t("Expand all sites") : t("Collapse all sites")}
      title={allFolded ? t("Expand all") : t("Collapse all")}
      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center gap-1.5 rounded-input px-2 text-label font-semibold text-accent hover:bg-subtle2 dark:text-white touch:min-h-11"
    >
      {allFolded ? <ChevronsUpDown className="h-4 w-4" /> : <ChevronsDownUp className="h-4 w-4" />}
      <span className={iconBelowXl ? "hidden xl:inline" : undefined}>{allFolded ? t("Expand all") : t("Collapse all")}</span>
    </button>
  );
  const showFold = grouped && rows.length > 0;
  if (toReview) return <Navigate to={{ pathname: "/roster/review", search: param ? `?site=${encodeURIComponent(param)}` : "" }} replace />;
  return (
    <div className="flex min-h-full flex-col">
      <PhoneHeader
        title={t("Roster")}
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
                  {groups.size === 1 ? t("1 site") : t("{n} sites", { n: groups.size })}
                  {query ? ` · ${t("matches in every site")}` : ""}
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
          <EmptyState title={t("No sites assigned")} hint={t("You aren't assigned to any sites yet, so there's no roster to show. Ask an administrator to add you to one.")} icon={<Users className="h-8 w-8" />} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={query ? t("Nobody matches") : emptyFor(tab)}
            hint={
              query
                ? t("Try a unit number or part of a name.")
                : tab === "active" && canAdd
                  ? t("Tap Add to put the first person on.")
                  : tab === "applicants" && manageApplicants
                      ? t("Add someone with Add, then Applicant, when a referral comes in.")
                      : undefined
            }
          />
        ) : (
          <>
          {/* A phone keeps the site count and Collapse all over the list; a wider screen has them on the filter line. */}
          {grouped && (
            <div className="mb-2 flex items-center justify-between px-4 md:hidden">
              <span className="text-micro text-muted">
                {groups.size === 1 ? t("1 site") : t("{n} sites", { n: groups.size })}
                {query ? ` · ${t("showing matches in every site")}` : ""}
              </span>
              {collapseAll(false)}
            </div>
          )}
          <Card className="rounded-none border-x-0 md:rounded-card md:border-x">
            {/* The table layout needs ~1000px; below that (phones and iPads in
                portrait) each row is the stacked list form. */}
            <div className="hidden grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] gap-3 border-b border-hairline px-4 py-2.5 text-caption font-semibold text-muted lg:grid">
              <span>{t("Unit")}</span>
              <span>{t("Name")}</span>
              <span>{columnsFor(tab)[0]}</span>
              <span>{columnsFor(tab)[1]}</span>
              <span>{t("Status")}</span>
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
                  onMoveIn={can("roster.edit") ? setMoveInto : undefined}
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

      {selected.length > 0 && <AddResident open={adding} onOpenChange={setAdding} sites={selected} />}
      {addingApplicant && (
        <ApplicantDetailsDialog sites={applicantSites} meta={applicantMeta} onClose={() => setAddingApplicant(false)} onSaved={(a) => setApplicantId(a.id)} />
      )}
      {openApplicant && (
        <ApplicantDialog
          a={openApplicant}
          meta={applicantMeta}
          sites={applicantSites}
          manage={manageApplicants}
          onClose={() => setApplicantId(null)}
          onMoveIn={(resident, date) => {
            setApplicantId(null);
            setMovingIn({ siteId: openApplicant.siteId, resident, date: date ?? openApplicant.moveInPlanned });
          }}
        />
      )}
      {movingIn && siteById.get(movingIn.siteId) && (
        <MoveInDialog open onOpenChange={(o) => !o && setMovingIn(null)} site={siteById.get(movingIn.siteId)!} tenant={movingIn.resident} date={movingIn.date} />
      )}
      {moveInto && siteById.get(moveInto.siteId) && (
        <MoveInDialog open onOpenChange={(o) => !o && setMoveInto(null)} site={siteById.get(moveInto.siteId)!} unit={moveInto} />
      )}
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
          const tenant = removing!;
          setRemoving(null);
          await remove(tenant, reason, note);
        }}
      />
    </div>
  );
}

const NO_SITES: Set<string> = new Set();

/** One batch of the list. Re-renders only when its own rows, the folds or the tab change. */
const RosterChunk = memo(function RosterChunk({
  entries, folded, groups, tab, multiSite, query, canRestore, canArchive, onToggleSite, onRemove, onRestore, onKeep, onMoveIn, onMoveInApplicant, onOpenApplicant,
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
  onToggleSite: (siteId: string) => void;
  onRemove: (tenant: Tenant) => void;
  onRestore: (tenant: Tenant) => void;
  /** Confirm someone is still here, from their row (roster editors). */
  onKeep?: (tenant: Tenant) => void;
  /** Move someone into a vacant unit (roster editors). */
  onMoveIn?: (u: UnitRow) => void;
  /** Move an accepted applicant into a unit, from their row (roster editors). */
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
              countLabel={countWords(tab, groups.get(r.siteId)?.count ?? 0)}
              attention={tab === "active" && canArchive ? groups.get(r.siteId)?.attention ?? 0 : 0}
              onToggle={onToggleSite}
            />
          )}
          {!folded.has(r.siteId) && r.kind === "vacant" && (
            <VacantRow u={r.u} enterDelay={index < STAGGERED ? index * STAGGER_MS : null} onMoveIn={onMoveIn} />
          )}
          {!folded.has(r.siteId) && r.kind === "applicant" && (
            <ApplicantRow a={r.a} enterDelay={index < STAGGERED ? index * STAGGER_MS : null} onOpen={onOpenApplicant} onMoveIn={onMoveInApplicant} />
          )}
          {!folded.has(r.siteId) && r.kind === "tenant" && (
            <RosterRow
              tenant={r.tenant}
              tab={tab}
              multiSite={multiSite}
              formerly={query ? r.tenant.formerNames?.find((n) => n.toLowerCase().includes(query)) : undefined}
              // Only the first screenful slides in; rows appended after it are
              // below the fold and simply appear.
              enterDelay={index < STAGGERED ? index * STAGGER_MS : null}
              canRestore={canRestore}
              canArchive={canArchive}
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
  siteId, name, folded, countLabel, attention, onToggle,
}: {
  siteId: string;
  name: string;
  folded: boolean;
  /** "12 residents", "1 applicant", "3 vacant". */
  countLabel: string;
  attention: number;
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
          <span className="shrink-0 rounded-pill bg-status-amberBg px-2 py-px text-micro font-bold text-status-amberText">{t("{n} to check", { n: attention })}</span>
        )}
        <span className="shrink-0 text-caption tabular text-muted">{countLabel}</span>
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
  tenant, tab, multiSite, formerly, enterDelay, canRestore, canArchive, onRemove, onRestore, onKeep,
}: {
  tenant: Tenant;
  tab: Tab;
  multiSite: boolean;
  /** The old name the search matched, shown so it's clear why they're listed. */
  formerly?: string;
  enterDelay: number | null;
  canRestore: boolean;
  canArchive: boolean;
  onRemove: (tenant: Tenant) => void;
  onRestore: (tenant: Tenant) => void;
  onKeep?: (tenant: Tenant) => void;
}) {
  const [offset, setOffset] = useState(0);
  // Someone who needs a check-in gets "Still here" on their row (phone and iPad list),
  // unless they're away or not moved in yet (out of review).
  const quickKeep = Boolean(onKeep) && tenant.needsAttention && canArchive && tab !== "archived" && tenant.movedIn !== false && !tenant.awaySince;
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
    openSwipeRowClosers.set(tenant.id, close);
    return () => { if (openSwipeRowClosers.get(tenant.id) === close) openSwipeRowClosers.delete(tenant.id); };
  }, [tenant.id]);
  function pointerDown(event: React.PointerEvent<HTMLLIElement>) {
    if (!swipable || window.matchMedia("(min-width: 1024px)").matches) return;
    // Close any other revealed action as soon as the next row is pressed,
    // without waiting to decide whether the gesture becomes a swipe.
    closeOpenSwipeRows(tenant.id);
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
    if (reveal || fullySwiped) closeOpenSwipeRows(tenant.id);
    setSlide(cancelled ? g.base : fullySwiped ? 0 : reveal ? -REVEAL_WIDTH : 0);
    if (fullySwiped) onRemove(tenant);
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
      {swipable && <button type="button" onClick={() => { closeOpenSwipeRows(); setSlide(0); onRemove(tenant); }} aria-label={t("Remove {name} from roster", { name: tenant.displayName })} aria-hidden={offset > -REVEAL_WIDTH / 2} tabIndex={offset > -REVEAL_WIDTH / 2 ? -1 : 0} className={cn("absolute inset-y-0 right-0 flex w-[88px] items-center justify-center bg-status-redBg text-caption font-bold text-status-redText lg:hidden", offset > -REVEAL_WIDTH / 2 && "pointer-events-none")}>
        {t("Remove")}
      </button>}
      <div className="group relative flex items-center gap-3 bg-surface px-4 py-2.5 hover:bg-rowhover lg:grid lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] touch:lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_124px] lg:py-2" style={{ transform: `translateX(${offset}px)`, transition: dragging ? "none" : "transform 180ms ease-out", touchAction: swipable ? "pan-y" : undefined }}>
        {/* Below lg the unit sits in a pill (the column reads at a glance); the desktop table keeps plain text. */}
        {quickKeep && <span className="pointer-events-none absolute inset-0 -z-10 bg-status-amberBg/45 lg:hidden" aria-hidden />}
        <span className="flex w-[44px] shrink-0 justify-center lg:block lg:w-auto">
          {tenant.householdHeadId && tab !== "archived" ? (
            <span className="font-heading text-body font-extrabold text-muted">↳</span>
          ) : (
            <span className="inline-flex h-7 min-w-[40px] items-center justify-center rounded-[6px] bg-subtle px-1.5 font-heading text-label font-extrabold tabular text-ink lg:h-auto lg:min-w-0 lg:justify-start lg:bg-transparent lg:p-0 lg:text-body">
              {tenant.unit ?? "—"}
            </span>
          )}
        </span>
        <Link to={`/tenants/${tenant.id}`} draggable={false} className="flex min-w-0 flex-1 items-center gap-3 after:absolute after:inset-0 lg:flex-none lg:gap-2.5">
          <Avatar name={tenant.displayName} color={tintFor(tenant.id)} size={34} className="hidden md:inline-flex lg:hidden" />
          <Avatar name={tenant.displayName} color={tintFor(tenant.id)} size={30} className="hidden lg:inline-flex" />
          <span className="min-w-0">
            {/* On a phone the tags drop under the name rather than cutting it short ("Emeka Ok…"). */}
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 lg:flex-nowrap">
              <span className="max-w-full truncate text-body-lg font-semibold text-ink lg:text-body">{tenant.displayName}</span>
              {tenant.highAcuity && <HighAcuityFlag />}
              {tab !== "archived" && tenant.movedIn === false && <span className="shrink-0 rounded-pill bg-status-amberBg px-1.5 py-px text-micro font-bold text-status-amberText">{t("Not moved in")}</span>}
              {tab !== "archived" && tenant.awaySince && <span className="shrink-0 rounded-pill bg-subtle2 px-1.5 py-px text-micro font-bold text-ink" title={tenant.awayReason ?? undefined}>{t("Away")}</span>}
              {tenant.needsAttention && canArchive && <span className="h-2 w-2 shrink-0 rounded-full bg-status-amberDot lg:hidden" aria-label={t("Needs check-in")} />}
            </span>
            {tab !== "archived" && tenant.householdHeadId && (
              <span className="block truncate text-micro text-muted">{shortRelation(tenant.householdRelation) ?? t("Household member")}</span>
            )}
            <span className={cn("block truncate text-caption lg:hidden", quickKeep ? "font-semibold text-status-amberText" : "text-muted")}>
              {quickKeep
                ? t("Needs a check-in")
                : tab === "archived"
                ? `${multiSite ? `${tenant.site?.name} · ` : ""}${t("Removed")} ${formatDate(tenant.archivedAt)} · ${tenant.archiveReason ? t(tenant.archiveReason) : ""}`
                : tenant.lastActivityAt
                  ? t("On a form {when}", { when: relativeTime(tenant.lastActivityAt) })
                  : tenant.preferredName
                    ? `${tenant.firstName} ${tenant.lastName}`
                    : tenant.moveInDate && tenant.movedIn !== false
                      ? t("Moved in {date}", { date: formatDay(tenant.moveInDate) })
                      : t("Added {date}", { date: formatDate(tenant.createdAt) })}
            </span>
            {tenant.preferredName && <span className="hidden truncate text-micro text-muted lg:block">{tenant.firstName} {tenant.lastName}</span>}
            {(tenant.caresId || tenant.bed) && (
              <span className="block truncate text-micro tabular text-muted">{[tenant.bed && t("Bed {bed}", { bed: tenant.bed }), tenant.caresId && t("CARES # {id}", { id: tenant.caresId })].filter(Boolean).join(" · ")}</span>
            )}
            {formerly && <span className="block truncate text-micro text-muted">{t("Formerly {name}", { name: formerly })}</span>}
          </span>
        </Link>
        <span className="hidden truncate text-label text-muted lg:block">
          {tab === "archived" ? formatDate(tenant.archivedAt) : tenant.lastActivityAt ? relativeTime(tenant.lastActivityAt) : "—"}
        </span>
        <span className="hidden truncate text-label text-muted lg:block">
          {/* Archive reasons are the fixed list in RemoveDialog (REASON_WORDS, marked with tKey). */}
          {tab === "archived" ? (tenant.archiveReason ? t(tenant.archiveReason) : null) : tenant.movedIn === false ? "—" : formatDay(tenant.moveInDate)}
        </span>
        <span className="hidden lg:flex lg:items-center">
          <TenantStatusBadge status={tenant.status} needsAttention={tenant.needsAttention && canArchive} />
        </span>
        <span className="relative z-[1] flex shrink-0 items-center gap-1">
          {tab === "archived" ? (
            canRestore && (
              <Button size="sm" variant="ghost" onClick={() => onRestore(tenant)} className="min-h-[40px] lg:min-h-0">
                {t("Restore")}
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
                  onClick={() => { closeOpenSwipeRows(); onKeep!(tenant); }}
                  aria-label={t("{name} is still here", { name: tenant.displayName })}
                  className="min-h-[40px] border-status-greenDot/40 bg-status-greenBg text-status-greenText hover:bg-status-greenBg lg:hidden touch:min-h-11 touch:lg:inline-flex"
                >
                  <CheckCircle2 className="h-4 w-4" /> {t("Still here")}
                </Button>
              ) : (
                <ChevronRight className="h-4 w-4 text-muted lg:hidden" aria-hidden />
              )}
              {/* Desktop table: Remove on hover. A touch screen has no hover, so it gets the arrow instead. */}
              {canArchive ? (
                <button
                  onClick={() => { closeOpenSwipeRows(); onRemove(tenant); }}
                  title={t("Remove from roster")}
                  aria-label={t("Remove {name} from roster", { name: tenant.displayName })}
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

/** A unit nobody lives in: vacant since when, and Move in. */
const VacantRow = memo(function VacantRow({ u, enterDelay, onMoveIn }: { u: UnitRow; enterDelay: number | null; onMoveIn?: (u: UnitRow) => void }) {
  return (
    <li
      className={cn("border-b border-hairline last:border-0", enterDelay !== null && "page-list-item-enter")}
      style={enterDelay !== null ? { animationDelay: `${enterDelay}ms` } : undefined}
    >
      <div className="flex items-center gap-3 bg-surface px-4 py-2.5 lg:grid lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] touch:lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_124px] lg:py-2">
        <span className="w-[44px] shrink-0 text-center font-heading text-label font-extrabold tabular text-muted lg:w-auto lg:text-left lg:text-body">{u.label}</span>
        <span className="min-w-0 flex-1 lg:flex-none">
          <span className="block truncate text-body-lg font-semibold italic text-muted lg:text-body">{t("[unit] Vacant")}</span>
          <span className="block truncate text-micro text-muted lg:hidden">
            {[u.unitType, u.vacantSince ? t("since {date}", { date: fmtDay(u.vacantSince) }) : null].filter(Boolean).join(" · ") || t("Nobody lives here")}
          </span>
        </span>
        <span className="hidden truncate text-label text-muted lg:block">{u.unitType ?? "—"}</span>
        <span className="hidden truncate text-label text-muted lg:block">{u.vacantSince ? fmtDay(u.vacantSince) : "—"}</span>
        {/* Status column: Move in for roster editors, otherwise a plain "Vacant". */}
        <span className="flex shrink-0 items-center lg:col-span-2">
          {onMoveIn ? (
            <Button size="sm" variant="secondary" onClick={() => onMoveIn(u)} className="min-h-[40px] lg:min-h-0" aria-label={t("Move someone into {unit}", { unit: u.label })}>
              {t("Move in")}
            </Button>
          ) : (
            <span className="rounded-pill border border-hairline px-2 py-0.5 text-micro font-bold text-muted">{t("[unit] Vacant")}</span>
          )}
        </span>
      </div>
    </li>
  );
});

/**
 * Someone referred for a unit: their stage and how long they've been at it
 * (amber after 30 days). Accepted ones are on the roster, not moved in yet: they
 * show their planned move-in (amber once it's due) and, for roster editors, a
 * Move in button. The row opens their application.
 */
const ApplicantRow = memo(function ApplicantRow({
  a, enterDelay, onOpen, onMoveIn,
}: {
  a: Applicant;
  enterDelay: number | null;
  onOpen: (id: string) => void;
  onMoveIn?: (a: Applicant) => void;
}) {
  const accepted = a.stage === "accepted";
  const planned = accepted ? a.moveInPlanned : null;
  const due = Boolean(planned && planned <= todayLocal());
  const stage = accepted
    ? planned
      ? due
        ? t("Due to move in {date}", { date: fmtDay(planned) })
        : t("Moving in {date}", { date: fmtDay(planned) })
      : t("Waiting to move in")
    : a.stage === "viewing_scheduled" && a.viewingDate
      ? t("Viewing {date}", { date: fmtDay(a.viewingDate) })
      : a.stageLabel;
  const days = a.daysInStage === 0 ? t("Today") : a.daysInStage === 1 ? t("1 day") : t("{n} days", { n: a.daysInStage });
  const amber = due || (!accepted && a.daysInStage > 30);
  const canMoveIn = Boolean(onMoveIn) && accepted && a.resident?.status === "active" && a.resident.movedIn === false;
  return (
    <li
      className={cn("border-b border-hairline last:border-0", enterDelay !== null && "page-list-item-enter")}
      style={enterDelay !== null ? { animationDelay: `${enterDelay}ms` } : undefined}
    >
      <div className="group relative flex items-center gap-3 bg-surface px-4 py-2.5 hover:bg-rowhover lg:grid lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_32px] touch:lg:grid-cols-[88px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_120px_124px] lg:py-2">
        <span className="flex w-[44px] shrink-0 justify-center lg:block lg:w-auto">
          <span className="inline-flex h-7 min-w-[40px] items-center justify-center rounded-[6px] bg-subtle px-1.5 font-heading text-label font-extrabold text-muted lg:h-auto lg:min-w-0 lg:justify-start lg:bg-transparent lg:p-0 lg:text-body">—</span>
        </span>
        {/* The whole row opens the application (the button's ::after covers it); Move in sits above. */}
        <button type="button" onClick={() => onOpen(a.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left after:absolute after:inset-0 lg:flex-none lg:gap-2.5">
          <Avatar name={a.displayName} color={tintFor(a.id)} size={34} className="hidden md:inline-flex lg:hidden" />
          <Avatar name={a.displayName} color={tintFor(a.id)} size={30} className="hidden lg:inline-flex" />
          <span className="min-w-0">
            <span className="block truncate text-body-lg font-semibold text-ink lg:text-body">{a.displayName}</span>
            <span className={cn("block truncate text-caption lg:hidden", amber ? "font-semibold text-status-amberText" : "text-muted")}>
              {planned ? stage : `${stage} · ${days}`}
            </span>
            {accepted ? (
              <span className={cn("hidden truncate text-micro lg:block", due ? "font-semibold text-status-amberText" : "text-muted")}>{stage}</span>
            ) : (
              a.program && <span className="hidden truncate text-micro text-muted lg:block">{a.program}</span>
            )}
          </span>
        </button>
        <span className="hidden truncate text-label text-muted lg:block">{a.referralDate ? fmtDay(a.referralDate) : "—"}</span>
        <span className={cn("hidden truncate text-label lg:block", !accepted && a.daysInStage > 30 ? "font-semibold text-status-amberText" : "text-muted")}>{days}</span>
        {/* Move in takes the Status column too. */}
        {!canMoveIn && (
          <span className="hidden min-w-0 lg:flex lg:items-center">
            <span className="truncate rounded-pill bg-navsel px-2 py-0.5 text-micro font-bold text-accent dark:text-white" title={accepted ? t("Accepted") : stage}>
              {accepted ? "Accepted" : stage}
            </span>
          </span>
        )}
        <span className={cn("relative z-[1] flex shrink-0 items-center gap-1", canMoveIn && "lg:col-span-2")}>
          {canMoveIn ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onMoveIn!(a)}
              aria-label={t("Move {name} into a unit", { name: a.displayName })}
              className="min-h-[40px] lg:min-h-0 touch:min-h-11"
            >
              {t("Move in")}
            </Button>
          ) : (
            <ChevronRight className="pointer-events-none h-4 w-4 shrink-0 text-muted" aria-hidden />
          )}
        </span>
      </div>
    </li>
  );
});
