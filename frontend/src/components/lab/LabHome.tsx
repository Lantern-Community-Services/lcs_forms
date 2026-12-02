import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Check, CheckCircle2, ChevronRight, Clock, LayoutGrid, Plus, Search, Sun } from "lucide-react";
import { AttentionIcon } from "@/components/home/panels";
import { useStartForms, type StartItem } from "@/components/home/StartForms";
import { Avatar } from "@/components/ui/avatar";
import { useAuth } from "@/lib/auth";
import { formatTime, nyNowMinutes, nyToday, relativeDayName, shortDay } from "@/lib/calendar";
import { isInternalForm } from "@/lib/formIcons";
import { useCalendar, useHome, useHomeApps, useSites, useTenants } from "@/lib/queries";
import { addDays } from "@/lib/recurrence";
import { openLabPalette, type LayoutId } from "@/lib/styleLab";
import type { CalendarOccurrence, HomeAttentionItem, HomeData, Tenant } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useCatalogBrowser } from "@/screens/Forms";
import { SiteArt, artSlot } from "./SiteArt";

/**
 * Style lab redesigns: Home for each layout, on the same data as today's Home
 * (what needs you, your forms, your sites, the calendar, recent activity).
 * Glass keeps today's dashboard, restyled.
 */

const toMinutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const greetingWord = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

function useLabHome() {
  const { user, can } = useAuth();
  const homeOnly = useHome();
  const homeApps = useHomeApps();
  const home = useMemo(() => {
    if (!homeOnly.data || !homeApps.data?.attention.length) return homeOnly;
    const attention = [...homeOnly.data.attention, ...homeApps.data.attention];
    const data: HomeData = { ...homeOnly.data, attention, stats: { ...homeOnly.data.stats, attention: attention.length, urgent: attention.filter((a) => a.tone === "warn").length } };
    return { ...homeOnly, data };
  }, [homeOnly, homeApps.data]);
  const catalog = useCatalogBrowser();
  const start = useStartForms(catalog.favoriteForms, home.data?.recentForms, catalog.categories, 6, home.data?.shortcutForms);
  const sitesQ = useSites(false, can("roster.view"));
  const today = nyToday();
  const cal = useCalendar(today, addDays(today, 13), undefined, can("calendar.view"));
  const now = nyNowMinutes();
  const events = (cal.data?.items ?? [])
    .filter((o) => !(o.endDate === today && !o.allDay && o.endTime && toMinutes(o.endTime) < now) && o.endDate >= today)
    .sort((a, b) => (a.startDate === b.startDate ? (a.startTime ?? "").localeCompare(b.startTime ?? "") : a.startDate.localeCompare(b.startDate)))
    .slice(0, 5);
  const first = user?.name.split(" ")[0] ?? "";
  return {
    home: home.data,
    loading: home.isLoading,
    attention: home.data?.attention ?? [],
    activity: home.data?.activity ?? [],
    stats: home.data?.stats,
    start,
    totalForms: catalog.totalForms,
    sites: (sitesQ.data ?? []).filter((s) => s.active && s.siteType !== "office"),
    events,
    canCalendar: can("calendar.view"),
    first,
    greeting: `${greetingWord()}${first ? `, ${first}` : ""}`,
    dateLine: new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }),
  };
}
type D = ReturnType<typeof useLabHome>;

function FormLink({ url, className, children }: { url: string; className?: string; children: React.ReactNode }) {
  return isInternalForm(url) ? <Link to={url} className={className}>{children}</Link> : <a href={url} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>;
}

const eventWhen = (e: CalendarOccurrence) => `${relativeDayName(e.startDate) ?? shortDay(e.startDate)}${e.allDay ? " · All day" : e.startTime ? ` · ${formatTime(e.startTime)}` : ""}`;
const eventWhere = (e: CalendarOccurrence) => e.room?.name ?? e.location ?? (e.allSites ? "All sites" : e.sites.map((s) => s.name).join(", "));
const quiet = (t: Tenant) => (t.hoursQuiet >= 48 ? `${Math.floor(t.hoursQuiet / 24)} days` : `${Math.max(1, Math.round(t.hoursQuiet))} hours`);
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-6 text-body text-muted">{children}</p>;
}

// ── Command: an inbox you work through ────────────────────────────────────

function InboxDetail({ item }: { item: HomeAttentionItem }) {
  const code = item.kind === "roster" ? new URLSearchParams(item.href.split("?")[1] ?? "").get("site") : null;
  const q = useTenants(code ?? undefined, "attention", item.kind === "roster");
  const raw = q.data as unknown;
  const people: Tenant[] = Array.isArray(raw) ? raw : ((raw as { items?: Tenant[] } | undefined)?.items ?? []);
  return (
    <div className="px-6 pb-10 pt-4">
      <div className="flex items-center gap-2">
        <AttentionIcon item={item} size="sm" />
        <span className="text-label text-muted">{item.kind === "draft" ? "Unpublished draft" : item.formTitle ?? "Roster"}</span>
        <span className="flex-1" />
        <Link to={item.href} className="lab-btn lab-btn-primary">{item.action} <ArrowRight className="h-4 w-4" /></Link>
      </div>
      <h2 className="mt-5 max-w-[34ch] font-heading text-title-sm font-semibold text-ink">{item.title}</h2>
      <p className="mt-1 text-body text-muted">{item.detail}</p>
      {item.kind === "roster" && (
        <div className="mt-5 overflow-hidden rounded-card border border-hairline">
          <div className="grid grid-cols-[64px_minmax(0,1fr)_120px] gap-3 border-b border-hairline bg-subtle px-3 py-2 text-caption font-semibold text-muted">
            <span>Unit</span><span>Resident</span><span>Quiet for</span>
          </div>
          {q.isLoading && <Empty>Loading…</Empty>}
          {people.slice(0, 40).map((t) => (
            <Link key={t.id} to={`/tenants/${t.id}`} className="grid min-h-[42px] grid-cols-[64px_minmax(0,1fr)_120px] items-center gap-3 border-b border-hairline px-3 last:border-b-0 hover:bg-rowhover">
              <span className="text-label font-semibold tabular text-muted">{t.unit ?? "—"}</span>
              <span className="flex min-w-0 items-center gap-2 font-semibold text-ink"><Avatar name={t.displayName} size={22} /><span className="truncate">{t.displayName}</span>{t.highAcuity && <span className="lab-tag">High acuity</span>}</span>
              <span className="text-label text-muted">{quiet(t)}</span>
            </Link>
          ))}
          {people.length > 40 && <p className="px-3 py-2 text-label text-muted">And {people.length - 40} more. Open the review to work through them.</p>}
        </div>
      )}
    </div>
  );
}

function CommandHome({ d }: { d: D }) {
  const navigate = useNavigate();
  const [sel, setSel] = useState<string | null>(null);
  const item = d.attention.find((i) => i.id === sel) ?? d.attention[0];
  const pick = (i: HomeAttentionItem) => (window.matchMedia("(min-width: 768px)").matches ? setSel(i.id) : navigate(i.href));
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-hairline px-4 pb-3 pt-safe-top md:h-12 md:py-0">
        <h1 data-ui="page-title" className="font-heading text-lead font-semibold text-ink md:text-body-lg">Inbox</h1>
        <span className="hidden text-label text-muted sm:inline">{d.dateLine}</span>
        <span className="flex-1" />
        <button type="button" onClick={openLabPalette} className="lab-btn"><Search className="h-4 w-4" /><span className="hidden sm:inline">Search</span><kbd className="hidden md:inline">Ctrl K</kbd></button>
        <Link to="/forms" className="lab-btn lab-btn-primary"><Plus className="h-4 w-4" /> New form</Link>
      </header>
      <div className="grid min-h-0 flex-1 md:grid-cols-[380px_minmax(0,1fr)]">
        <div className="min-h-0 overflow-y-auto pb-6 md:border-r md:border-hairline">
          <div className="flex items-center gap-2 px-4 pb-1.5 pt-3 text-caption font-semibold text-muted">Needs you <span className="lab-count">{d.attention.length}</span></div>
          {d.loading && <Empty>Loading…</Empty>}
          {!d.loading && !d.attention.length && <Empty>Nothing needs you. You're all caught up.</Empty>}
          {d.attention.map((i) => (
            <button key={i.id} type="button" onClick={() => pick(i)} className={cn("lab-inbox-item flex w-full items-start gap-3 border-l-2 px-4 py-3 text-left", item?.id === i.id ? "md:border-navy md:bg-navsel/60" : "border-transparent hover:bg-rowhover")}>
              <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", i.tone === "warn" ? "bg-status-amberDot" : "bg-teal")} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold leading-snug text-ink">{i.title}</span>
                <span className="mt-0.5 block text-label text-muted">{i.detail}</span>
              </span>
            </button>
          ))}
          {d.activity.length > 0 && (
            <>
              <div className="flex items-center gap-2 px-4 pb-1.5 pt-5 text-caption font-semibold text-muted">Lately</div>
              {d.activity.slice(0, 6).map((a) => (
                <div key={a.id} className="flex items-center gap-3 px-4 py-1.5 text-label text-muted">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenDot" />
                  <span className="min-w-0 flex-1 truncate">{a.verb} {a.subject}</span>
                  <span className="shrink-0 text-caption">{ago(a.at)}</span>
                </div>
              ))}
            </>
          )}
        </div>
        <div className="hidden min-h-0 overflow-y-auto md:block">
          {item ? <InboxDetail key={item.id} item={item} /> : <div className="grid h-full place-items-center text-muted"><p>Pick something on the left.</p></div>}
        </div>
      </div>
    </div>
  );
}

// ── Workspace: today's page ───────────────────────────────────────────────

function WorkspaceHome({ d }: { d: D }) {
  const [done, setDone] = useState<string[]>([]);
  const n = d.attention.length;
  return (
    <div className="mx-auto max-w-[780px] px-5 pb-20 pt-safe-top md:px-12 md:pt-10">
      <div className="lab-doc-icon mb-3.5 mt-4 grid h-14 w-14 place-items-center rounded-[14px] md:mt-0"><Sun className="h-7 w-7" /></div>
      <h1 data-ui="page-title" className="lab-doc-title text-ink">{d.dateLine}</h1>
      <p className="mt-2 max-w-[56ch] text-body-lg text-muted">{d.greeting}. {n ? `${n} ${n === 1 ? "thing needs" : "things need"} you; tick them off as you go.` : "Nothing needs you right now."}</p>

      <h2 className="lab-doc-h">Needs you</h2>
      {!n && <p className="py-2 text-body text-muted">All caught up.</p>}
      {d.attention.map((i) => {
        const on = done.includes(i.id);
        return (
          <div key={i.id} className="flex items-start gap-3 rounded-input px-1 py-2 hover:bg-rowhover">
            <button type="button" aria-pressed={on} aria-label={`Mark “${i.title}” done`} onClick={() => setDone((s) => (on ? s.filter((x) => x !== i.id) : [...s, i.id]))} className={cn("lab-check mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded border-[1.5px]", on ? "border-teal bg-teal text-white" : "border-strongline")}>
              {on && <Check className="h-3 w-3" strokeWidth={3} />}
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("font-semibold text-ink", on && "text-muted line-through")}>{i.title}</p>
              <p className="text-label text-muted">{i.detail}</p>
            </div>
            <Link to={i.href} className="shrink-0 rounded px-1.5 py-0.5 text-label font-semibold text-teal hover:bg-subtle2">{i.action} →</Link>
          </div>
        );
      })}

      <h2 className="lab-doc-h">Start a form</h2>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {d.start.map((s) => (
          <FormLink key={s.key} url={s.url} className="flex items-center gap-3 rounded-input p-2 hover:bg-rowhover">
            <span className="lab-form-ic grid h-9 w-9 shrink-0 place-items-center rounded-input"><s.icon className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0"><span className="block truncate font-semibold text-ink">{s.title}</span><span className="block text-label text-muted">{s.meta}</span></span>
          </FormLink>
        ))}
        <Link to="/forms" className="flex items-center gap-3 rounded-input p-2 hover:bg-rowhover">
          <span className="lab-form-ic grid h-9 w-9 shrink-0 place-items-center rounded-input"><LayoutGrid className="h-[18px] w-[18px]" /></span>
          <span className="font-semibold text-ink">All {d.totalForms} forms</span>
        </Link>
      </div>

      {d.canCalendar && (
        <>
          <h2 className="lab-doc-h">Coming up</h2>
          {!d.events.length && <p className="py-2 text-body text-muted">Nothing on the calendar for the next two weeks.</p>}
          {d.events.map((e) => (
            <Link key={e.key} to="/calendar" className="grid grid-cols-[150px_minmax(0,1fr)] gap-3 border-b border-hairline py-2.5 hover:bg-rowhover sm:grid-cols-[170px_minmax(0,1fr)_minmax(0,1fr)]">
              <span className="text-label tabular text-muted">{eventWhen(e)}</span>
              <span className="truncate font-semibold text-ink">{e.title}</span>
              <span className="hidden truncate text-label text-muted sm:block">{eventWhere(e)}</span>
            </Link>
          ))}
        </>
      )}

      {d.activity.length > 0 && (
        <>
          <h2 className="lab-doc-h">Lately</h2>
          {d.activity.slice(0, 5).map((a) => (
            <p key={a.id} className="flex gap-3 py-1.5 text-body text-muted">
              <span className="min-w-0 flex-1"><b className="font-semibold text-ink">{a.mine ? "You" : a.actorName}</b> {a.verb.replace(/^You |^\S+ /, "")} {a.subject}</span>
              <span className="shrink-0 text-label">{ago(a.at)}</span>
            </p>
          ))}
        </>
      )}
    </div>
  );
}

// ── Top bar: an overview with totals and boxes ───────────────────────────

function Box({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="lab-box overflow-hidden rounded-card border border-hairline bg-surface">
      <div className="lab-box-h flex items-center gap-2 border-b border-hairline px-4 py-2.5 font-semibold text-ink">{title}{count !== undefined && <span className="lab-count">{count}</span>}</div>
      {children}
    </section>
  );
}

function TopbarHome({ d }: { d: D }) {
  const s = d.stats;
  const tiles: [string, string, string, string][] = [
    ...(s?.residents !== null && s?.residents !== undefined ? [["On the roster", String(s.residents), `${s.sites?.length ?? 0} sites`, "/roster"] as [string, string, string, string]] : []),
    ["Needs you", String(s?.attention ?? "–"), s?.urgent ? `${s.urgent} to do soon` : "nothing urgent", "/home"],
    ["Forms this week", String(s?.submissionsWeek ?? "–"), "by you and your sites", "/forms"],
    ["Coming up", String(d.events.length), d.events[0] ? `next: ${d.events[0].title}` : "nothing scheduled", "/calendar"],
  ];
  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-12 pt-safe-top md:px-6 md:pt-6">
      <div className="mb-4 mt-3 flex flex-wrap items-baseline gap-3 md:mt-0">
        <h1 data-ui="page-title" className="font-heading text-title font-semibold text-ink">Overview</h1>
        <span className="text-label text-muted">{d.dateLine}</span>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([l, v, note, to]) => (
          <Link key={l} to={to} className="lab-stat flex flex-col gap-1 rounded-card bg-surface px-4 py-3.5">
            <span className="text-label font-medium text-muted">{l}</span>
            <span className="font-heading text-[28px] font-semibold leading-tight tabular text-ink">{v}</span>
            <span className="truncate text-caption text-muted">{note}</span>
          </Link>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Box title="Needs you" count={d.attention.length}>
            {!d.attention.length && <Empty>Nothing needs you right now.</Empty>}
            {d.attention.map((i) => (
              <div key={i.id} className="flex items-center gap-3 border-t border-hairline px-4 py-3 first:border-t-0">
                <AttentionIcon item={i} size="sm" />
                <div className="min-w-0 flex-1"><p className="font-semibold text-ink">{i.title}</p><p className="text-label text-muted">{i.detail}</p></div>
                <Link to={i.href} className="lab-btn">{i.action}</Link>
              </div>
            ))}
          </Box>
          <Box title="Recent activity">
            {!d.activity.length && <Empty>Nothing yet.</Empty>}
            {d.activity.slice(0, 6).map((a) => (
              <div key={a.id} className="flex items-start gap-3 border-t border-hairline px-4 py-2.5 text-body first:border-t-0">
                <Avatar name={a.actorName} size={24} />
                <span className="min-w-0 flex-1 text-muted"><b className="font-semibold text-ink">{a.mine ? "You" : a.actorName}</b> {a.verb.replace(/^You |^\S+ /, "")} {a.subject}</span>
                <span className="shrink-0 text-caption text-muted">{ago(a.at)}</span>
              </div>
            ))}
          </Box>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Box title="Start a form">
            {d.start.map((s2) => (
              <FormLink key={s2.key} url={s2.url} className="flex items-center gap-3 border-t border-hairline px-4 py-2.5 first:border-t-0 hover:bg-rowhover">
                <span className="lab-form-ic grid h-8 w-8 shrink-0 place-items-center rounded-input"><s2.icon className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{s2.title}</span><span className="block text-caption text-muted">{s2.meta}</span></span>
                <ChevronRight className="h-4 w-4 text-muted" />
              </FormLink>
            ))}
            <Link to="/forms" className="flex items-center gap-2 border-t border-hairline px-4 py-2.5 text-label font-semibold text-teal hover:bg-rowhover">All {d.totalForms} forms <ArrowRight className="h-4 w-4" /></Link>
          </Box>
          {d.canCalendar && (
            <Box title="Coming up">
              {!d.events.length && <Empty>Nothing in the next two weeks.</Empty>}
              {d.events.map((e) => (
                <Link key={e.key} to="/calendar" className="flex items-center gap-3 border-t border-hairline px-4 py-2.5 first:border-t-0 hover:bg-rowhover">
                  <span className="lab-cal grid w-11 shrink-0 place-items-center rounded-input border border-hairline py-1 text-caption font-semibold uppercase text-muted">
                    <b className="font-heading text-body-lg leading-none text-ink">{+e.startDate.slice(8)}</b>{new Date(`${e.startDate}T12:00`).toLocaleDateString("en-US", { month: "short" })}
                  </span>
                  <span className="min-w-0"><span className="block truncate font-semibold text-ink">{e.title}</span><span className="block truncate text-caption text-muted">{eventWhen(e)} · {eventWhere(e)}</span></span>
                </Link>
              ))}
            </Box>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Site-first: start from your sites ─────────────────────────────────────

function SitesHome({ d }: { d: D }) {
  return (
    <div className="mx-auto max-w-[1180px] px-4 pb-16 pt-safe-top md:px-8 md:pt-6">
      <div className="flex flex-col items-center gap-3.5 pb-5 pt-4 md:pt-2">
        <p className="font-heading text-body-lg font-semibold text-muted">{d.greeting}</p>
        <div className="lab-pill-search flex w-full max-w-[780px] items-center rounded-pill border border-hairline bg-surface p-1.5">
          <button type="button" onClick={openLabPalette} className="flex min-w-0 flex-1 flex-col rounded-pill px-5 py-1.5 text-left hover:bg-subtle"><b className="text-caption font-bold text-ink">Resident</b><span className="truncate text-body text-muted">Name or unit</span></button>
          <span className="hidden h-8 w-px bg-hairline sm:block" />
          <Link to="/forms" className="hidden min-w-0 flex-1 flex-col rounded-pill px-5 py-1.5 hover:bg-subtle sm:flex"><b className="text-caption font-bold text-ink">Form</b><span className="truncate text-body text-muted">Any of {d.totalForms}</span></Link>
          <span className="hidden h-8 w-px bg-hairline sm:block" />
          <Link to="/roster" className="hidden min-w-0 flex-1 flex-col rounded-pill px-5 py-1.5 hover:bg-subtle sm:flex"><b className="text-caption font-bold text-ink">Site</b><span className="truncate text-body text-muted">{d.sites.length ? `${d.sites.length} sites` : "Your sites"}</span></Link>
          <button type="button" onClick={openLabPalette} aria-label="Search" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-navy text-navy-fg"><Search className="h-5 w-5" strokeWidth={2.4} /></button>
        </div>
      </div>

      {d.sites.length > 0 && (
        <section className="mt-6">
          <div className="mb-3 flex items-baseline justify-between"><h2 className="font-heading text-title-sm font-semibold text-ink">Your sites</h2><Link to="/roster" className="text-label font-semibold text-ink underline underline-offset-4">{d.sites.length > 10 ? `All ${d.sites.length} on the roster` : "Roster"}</Link></div>
          <div className="lab-sites grid grid-flow-col auto-cols-[72%] gap-4 overflow-x-auto pb-1 sm:auto-cols-[38%] md:grid-flow-row md:grid-cols-4 lg:grid-cols-5">
            {[...d.sites].sort((a, b) => b.attentionCount - a.attentionCount || a.name.localeCompare(b.name)).slice(0, 10).map((s) => (
              <Link key={s.code} to={`/roster?site=${encodeURIComponent(s.code)}`} className="flex min-w-0 flex-col gap-0.5">
                <span className="relative mb-2 block aspect-[20/17] overflow-hidden rounded-card">
                  <SiteArt slot={artSlot(s.name)} />
                  {s.attentionCount > 0 && <span className="absolute left-2.5 top-2.5 rounded-pill bg-white px-2.5 py-1 text-caption font-bold text-[#222738] shadow-card">{s.attentionCount} to check in</span>}
                </span>
                <span className="truncate text-body-lg font-bold text-ink">{s.name}</span>
                <span className="text-label text-muted">{s.siteType === "shelter" ? "Shelter" : s.siteType === "supportive" ? "Supportive housing" : "Site"} · {s.activeCount} residents</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className="mb-3 font-heading text-title-sm font-semibold text-ink">Needs you</h2>
        {!d.attention.length && <p className="text-body text-muted">Nothing right now.</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {d.attention.map((i) => (
            <Link key={i.id} to={i.href} className="lab-need flex flex-col items-start gap-2 rounded-card border border-hairline p-4 hover:shadow-panel">
              <AttentionIcon item={i} />
              <span className="font-bold text-ink">{i.short?.title ?? i.title}</span>
              <span className="text-label text-muted">{i.short?.detail ?? i.detail}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-heading text-title-sm font-semibold text-ink">Your forms</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {d.start.map((s) => (
            <FormLink key={s.key} url={s.url} className="lab-formtile flex min-w-0 flex-col items-start gap-1 rounded-card bg-subtle p-3.5 hover:bg-subtle2">
              <span className="mb-1.5 grid h-10 w-10 place-items-center rounded-[12px] bg-navy text-navy-fg"><s.icon className="h-5 w-5" /></span>
              <span className="w-full truncate font-bold text-ink">{s.title}</span>
              <span className="text-caption text-muted">{s.meta}</span>
            </FormLink>
          ))}
          <Link to="/forms" className="lab-formtile flex flex-col items-start gap-1 rounded-card bg-subtle p-3.5 hover:bg-subtle2">
            <span className="mb-1.5 grid h-10 w-10 place-items-center rounded-[12px] bg-surface text-ink ring-1 ring-hairline"><LayoutGrid className="h-5 w-5" /></span>
            <span className="font-bold text-ink">All forms</span>
            <span className="text-caption text-muted">{d.totalForms} forms</span>
          </Link>
        </div>
      </section>
    </div>
  );
}

// ── Guided: one thing at a time ───────────────────────────────────────────

const WORDS = ["Nothing", "One thing", "Two things", "Three things", "Four things", "Five things", "Six things", "Seven things", "Eight things", "Nine things", "Ten things"];
const KEYS = "ABCDEFGHIJ";

function GuidedHome({ d }: { d: D }) {
  const navigate = useNavigate();
  const [i, setI] = useState(0);
  const n = d.attention.length;
  const item = d.attention[i % Math.max(1, n)];
  const choices: (StartItem | { key: string; title: string; url: string })[] = [...d.start.slice(0, 5), { key: "all", title: `All ${d.totalForms} forms`, url: "/forms" }];
  const open = (url: string) => (isInternalForm(url) ? navigate(url) : window.open(url, "_blank", "noopener,noreferrer"));

  // A letter key starts that form, as the letters beside them say.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? "")) return;
      const k = KEYS.indexOf(e.key.toUpperCase());
      if (k >= 0 && k < choices.length) open(choices[k].url);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const headline = n ? `${WORDS[Math.min(n, 10)] ?? `${n} things`} ${n === 1 ? "needs" : "need"} you today${d.first ? `, ${d.first}` : ""}.` : `Nothing needs you right now${d.first ? `, ${d.first}` : ""}.`;
  return (
    <div className="mx-auto max-w-[720px] px-4 pb-16 pt-safe-top md:px-6 md:pt-8">
      <h1 data-ui="page-title" className="lab-big mt-4 text-ink md:mt-2">{headline}</h1>
      {item && (
        <div className="lab-focus mt-6 rounded-[18px] bg-surface p-5 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <span className="text-label font-bold text-muted">{(i % n) + 1} of {n}</span>
            <span className="flex gap-1.5">{d.attention.map((x, k) => <i key={x.id} className={cn("h-1 w-6 rounded-full", k === i % n ? "bg-navy" : "bg-hairline")} />)}</span>
          </div>
          <AttentionIcon item={item} />
          <h2 className="mt-3.5 font-heading text-title-sm font-semibold text-ink">{item.title}</h2>
          <p className="mt-1 text-body text-muted">{item.detail}</p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link to={item.href} className="lab-big-btn inline-flex h-12 items-center gap-2 rounded-[12px] bg-navy px-5 text-body-lg font-bold text-navy-fg">{item.action} <ArrowRight className="h-4 w-4" /></Link>
            {n > 1 && <button type="button" onClick={() => setI((k) => k + 1)} className="inline-flex h-12 items-center rounded-[12px] px-5 text-body-lg font-semibold text-ink ring-1 ring-inset ring-strongline">Later</button>}
          </div>
        </div>
      )}
      <h2 className="mb-3 mt-9 font-heading text-lead font-semibold text-ink">{n ? "Or start a form" : "Start a form"}</h2>
      <div className="flex flex-col gap-2">
        {choices.map((c, k) => (
          <FormLink key={c.key} url={c.url} className="lab-choice flex min-h-[56px] items-center gap-3.5 rounded-[12px] bg-surface px-4 text-body-lg font-semibold text-ink">
            <kbd className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] bg-navsel text-caption font-bold text-accent ring-1 ring-inset ring-hairline">{KEYS[k]}</kbd>
            <span className="min-w-0 flex-1 truncate">{c.title}</span>
            <ArrowRight className="h-4 w-4 text-muted" />
          </FormLink>
        ))}
      </div>
      <p className="mt-4 hidden text-label text-muted md:block"><Clock className="mr-1 inline h-3.5 w-3.5" /> Press a letter to start that form.</p>
    </div>
  );
}

export function LabHome({ layout }: { layout: LayoutId }) {
  const d = useLabHome();
  return (
    <div className={cn("lab-home min-h-full", `lab-home-${layout}`, layout === "command" && "h-full")}>
      {layout === "command" ? <CommandHome d={d} /> : layout === "workspace" ? <WorkspaceHome d={d} /> : layout === "topbar" ? <TopbarHome d={d} /> : layout === "sites" ? <SitesHome d={d} /> : <GuidedHome d={d} />}
    </div>
  );
}
