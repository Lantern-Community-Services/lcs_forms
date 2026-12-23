import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, Loader2, MessageSquare, Sheet as SheetIcon, SlidersHorizontal, Star, X } from "lucide-react";
import { Page } from "@/components/shell/AppShell";
import { BUILT_FORM_HEADER_WIDTH, BuiltFormHeader } from "./FormHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { ToneBadge } from "@/components/ui/badge";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { fillApi, useEntries, type EntryRow } from "@/lib/builder";
import { formatValue, isInputField, type Field } from "@/lib/formEngine";
import { cn, errorMessage, formatDateTime } from "@/lib/utils";
import { numberFormat, t, tKey } from "@/lib/i18n";

const PAGE = 50;
/** Keep in step with PDF_MAX_ENTRIES on the server. */
const PDF_MAX = 200;
const SELECT_MAX = 1000;

type Range = "any" | "today" | "7" | "30" | "month" | "custom";
type Status = "active" | "voided" | "all";
type FollowUp = "" | "open" | "done";
type Format = "csv" | "xlsx" | "pdf";
interface Sort { key: string; dir: "asc" | "desc" }
const NEWEST: Sort = { key: "createdAt", dir: "desc" };

const RANGES: { value: Range; label: string }[] = [
  { value: "any", label: tKey("Any time") },
  { value: "today", label: tKey("Today") },
  { value: "7", label: tKey("Last 7 days") },
  { value: "30", label: tKey("Last 30 days") },
  { value: "month", label: tKey("This month") },
  { value: "custom", label: tKey("Custom dates…") },
];

const FORMATS: { format: Format; Icon: typeof FileText; label: string; hint: string }[] = [
  { format: "xlsx", Icon: FileSpreadsheet, label: "Excel", hint: tKey("One row per entry, with filters") },
  { format: "csv", Icon: SheetIcon, label: "CSV", hint: tKey("Plain spreadsheet data") },
  { format: "pdf", Icon: FileText, label: "PDF", hint: tKey("Each entry laid out as its form") },
];

/** A count as shown (1,234), in the site's language. */
const num = (n: number) => numberFormat().format(n);

/** "12 voided entries match": how many entries the list holds, in one sentence per case. */
function countText(n: number, voided: boolean, matching: boolean): string {
  const one = n === 1;
  if (voided && matching) return one ? t("1 voided entry matches") : t("{n} voided entries match", { n: num(n) });
  if (voided) return one ? t("1 voided entry") : t("{n} voided entries", { n: num(n) });
  if (matching) return one ? t("1 entry matches") : t("{n} entries match", { n: num(n) });
  return one ? t("1 entry") : t("{n} entries", { n: num(n) });
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** A preset's From/To (local days; the server reads them as New York days). */
function rangeDates(range: Range, from: string, to: string): { from: string; to: string } {
  const today = new Date();
  const back = (days: number) => iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
  switch (range) {
    case "today": return { from: iso(today), to: "" };
    case "7": return { from: back(6), to: "" };
    case "30": return { from: back(29), to: "" };
    case "month": return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: "" };
    case "custom": return { from, to };
    default: return { from: "", to: "" };
  }
}

/** A built form's entries: search, filter, sort, tick, export. */
export function BuiltFormEntriesPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [range, setRange] = useState<Range>("any");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [site, setSite] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [starred, setStarred] = useState(false);
  const [followUp, setFollowUp] = useState<FollowUp>("");
  // Sign-off: waiting for a signature (a supervisor's), or signed off.
  const [signOff, setSignOff] = useState<"" | "waiting" | "done">("");
  // Archived entries: hidden unless asked for.
  const [archived, setArchived] = useState<"hide" | "only" | "all">("hide");
  const [archiving, setArchiving] = useState(false);
  const qc = useQueryClient();
  const [sort, setSort] = useState<Sort>(NEWEST);
  const [page, setPage] = useState(0);
  // Ticked entries (kept across pages), or every entry the filters match.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [busy, setBusy] = useState<Format | null>(null);

  const { from, to } = rangeDates(range, customFrom, customTo);
  const filterQs = useMemo(() => {
    const p = new URLSearchParams({ status });
    if (q.trim()) p.set("q", q.trim());
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (site) p.set("site", site);
    if (starred) p.set("starred", "1");
    if (followUp) p.set("followUp", followUp);
    if (signOff) p.set("signOff", signOff);
    if (archived !== "hide") p.set("archived", archived);
    if (sort.key !== NEWEST.key || sort.dir !== NEWEST.dir) {
      p.set("sort", sort.key);
      p.set("dir", sort.dir);
    }
    return p.toString();
  }, [q, from, to, site, status, starred, followUp, signOff, archived, sort]);
  const qs = `${filterQs}&take=${PAGE}&skip=${page * PAGE}`;
  const { data, isLoading, error } = useEntries(slug, qs);

  // A different set of entries: start the ticks and the page over (a new order keeps the ticks).
  const filterKey = filterQs.replace(/&?(sort|dir)=[^&]*/g, "");
  useEffect(() => {
    setSelected(new Set());
    setAllMatching(false);
    setPage(0);
  }, [filterKey]);

  const columns: Field[] = useMemo(() => {
    const doc = data?.doc;
    // A form that doesn't ask for its site up front takes the entry's site from its first Site
    // question (backend forms/entries.ts), which the Site column already shows.
    const entrySite = doc && !doc.settings.requireSite ? doc.fields.find((f) => f.type === "site") : undefined;
    const fields = (doc?.fields ?? []).filter((f) => f !== entrySite && isInputField(f) && !["signature", "file", "code", "repeater", "likert", "hidden", "consent"].includes(f.type));
    // Questions every entry answers come first: one that only shows for some answers ("Explain why"),
    // or sits on a page or in a section that does, is blank in most rows. They fill in only when a
    // form hasn't four of the others.
    const sometimes = new Set<string>();
    let pageIf = false;
    let sectionIf = false;
    for (const f of doc?.fields ?? []) {
      const own = Boolean(f.conditional?.rules?.length);
      if (f.type === "page") { pageIf = own; sectionIf = false; continue; }
      if (f.type === "section") { sectionIf = own; continue; }
      if (own || pageIf || sectionIf) sometimes.add(f.id);
    }
    const chosen = new Set([...fields.filter((f) => !sometimes.has(f.id)), ...fields.filter((f) => sometimes.has(f.id))].slice(0, 4));
    return fields.filter((f) => chosen.has(f));
  }, [data?.doc]);
  const siteOptions = data?.sites ?? [];
  const hasSites = siteOptions.length > 0 || data?.items.some((e) => e.site);
  // What was filled in when follow-ups were marked done (IT's new account, say): a column each, passwords never.
  const doneColumns = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of data?.items ?? []) for (const v of e.followUp?.values ?? []) if (!v.emailed && !seen.has(v.id)) seen.set(v.id, v.label);
    return [...seen].slice(0, 3).map(([id, label]) => ({ id, label }));
  }, [data?.items]);

  const sortOptions = useMemo(() => {
    const opts = [
      { value: "createdAt:desc", label: t("Newest first") },
      { value: "createdAt:asc", label: t("Oldest first") },
      ...(hasSites ? [{ value: "site:asc", label: t("Site (A–Z)") }] : []),
      { value: "by:asc", label: t("Submitted by (A–Z)") },
      ...columns.map((c) => ({ value: `field:${c.id}:asc`, label: t("{name} (A–Z)", { name: c.label || c.id }) })),
    ];
    const current = `${sort.key}:${sort.dir}`;
    if (!opts.some((o) => o.value === current)) opts.push({ value: current, label: t("{name} (Z–A)", { name: sortLabel(sort.key, columns) }) });
    return opts;
  }, [hasSites, columns, sort]);

  const moreCount = (status !== "active" ? 1 : 0) + (starred ? 1 : 0) + (followUp ? 1 : 0) + (signOff ? 1 : 0) + (archived !== "hide" ? 1 : 0);
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (range !== "any") chips.push({ key: "range", label: range === "custom" ? `${from || "…"} – ${to || "…"}` : t(RANGES.find((r) => r.value === range)!.label), clear: () => setRange("any") });
  if (site) chips.push({ key: "site", label: siteOptions.find((s) => s.id === site)?.name ?? t("Site"), clear: () => setSite("") });
  if (status !== "active") chips.push({ key: "status", label: status === "voided" ? t("Voided only") : t("Active and voided"), clear: () => setStatus("active") });
  if (followUp) chips.push({ key: "followUp", label: followUp === "open" ? t("Follow-up open") : t("Follow-up done"), clear: () => setFollowUp("") });
  if (signOff) chips.push({ key: "signOff", label: signOff === "waiting" ? t("Needs signature") : t("Signed off"), clear: () => setSignOff("") });
  if (starred) chips.push({ key: "starred", label: t("Starred"), clear: () => setStarred(false) });
  if (archived !== "hide") chips.push({ key: "archived", label: archived === "only" ? t("Archived only") : t("With archived"), clear: () => setArchived("hide") });
  const filtered = Boolean(q.trim()) || chips.length > 0;
  function clearAll() {
    setQ("");
    setRange("any");
    setCustomFrom("");
    setCustomTo("");
    setSite("");
    setStatus("active");
    setStarred(false);
    setFollowUp("");
    setSignOff("");
    setArchived("hide");
  }

  function sortBy(key: string) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "createdAt" ? "desc" : "asc" }));
    setPage(0);
  }

  const pageIds = data?.items.map((e) => e.id) ?? [];
  const pageTicked = pageIds.filter((id) => allMatching || selected.has(id)).length;
  const total = data?.total ?? 0;
  const chosen = allMatching ? total : selected.size;

  function toggle(id: string, on: boolean) {
    if (allMatching) {
      // Unticking one of "all": fall back to this page's entries less that one.
      setAllMatching(false);
      setSelected(new Set(pageIds.filter((x) => x !== id)));
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) {
        if (next.size >= SELECT_MAX) {
          toast(t("Tick up to {n} entries, or export everything the filters match.", { n: num(SELECT_MAX) }), "error");
          return prev;
        }
        next.add(id);
      } else next.delete(id);
      return next;
    });
  }
  function togglePage(on: boolean) {
    if (allMatching && !on) {
      setAllMatching(false);
      setSelected(new Set());
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) on ? next.add(id) : next.delete(id);
      return next;
    });
  }
  function clearSelection() {
    setSelected(new Set());
    setAllMatching(false);
  }

  /** Archive what's ticked (or every match), or bring archived ones back. */
  async function archiveChosen(on: boolean) {
    setArchiving(true);
    try {
      const out = await fillApi.archive(slug, on, allMatching ? undefined : [...selected], filterQs);
      clearSelection();
      await qc.invalidateQueries({ queryKey: ["fill", slug] });
      toast(
        out.count
          ? on
            ? out.count === 1 ? t("Archived 1 entry.") : t("Archived {n} entries.", { n: num(out.count) })
            : out.count === 1 ? t("Brought back 1 entry.") : t("Brought back {n} entries.", { n: num(out.count) })
          : on ? t("Those are archived already.") : t("None of those are archived.")
      );
    } catch (e) {
      toast(errorMessage(e, t("Couldn't change that.")), "error");
    } finally {
      setArchiving(false);
    }
  }

  async function exportAs(format: Format) {
    const count = chosen || total;
    if (format === "pdf" && count > PDF_MAX) {
      toast(t("A PDF can hold up to {n} entries. Tick the ones you need, or narrow the filters.", { n: PDF_MAX }), "error");
      return;
    }
    setBusy(format);
    try {
      await fillApi.exportFile(slug, filterQs, format, !allMatching && selected.size ? [...selected] : undefined);
    } catch (e) {
      toast(errorMessage(e, t("Export failed.")), "error");
    } finally {
      setBusy(null);
    }
  }

  const header = <BuiltFormHeader slug={slug} fallback={data ? { title: data.form.title, id: data.form.id, isAdmin: data.isAdmin, canReadEntries: true } : undefined} />;
  if (error) return <>{header}<Page className={BUILT_FORM_HEADER_WIDTH}><Card><EmptyState title={errorMessage(error, t("Couldn't load entries."))} /></Card></Page></>;
  if (isLoading || !data) return <>{header}<LoadingState /></>;
  const pages = Math.max(1, Math.ceil(data.total / PAGE));

  const exportMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={chosen ? "primary" : "secondary"} disabled={busy !== null || !total}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {chosen ? t("Export {n}", { n: num(chosen) }) : t("Export")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[250px]">
        <DropdownMenuLabel>{chosen ? t("The {n} selected", { n: num(chosen) }) : filtered ? t("All {n} that match", { n: num(total) }) : t("All {n} entries", { n: num(total) })}</DropdownMenuLabel>
        {FORMATS.map(({ format, Icon, label, hint }) => {
          const tooMany = format === "pdf" && (chosen || total) > PDF_MAX;
          return (
            <DropdownMenuItem key={format} onSelect={() => exportAs(format)} disabled={busy !== null} className="min-h-[44px] md:min-h-0">
              <Icon className="h-4 w-4 text-muted" />
              <span className="flex-1">
                <span className="block">{label}</span>
                <span className="block text-micro text-muted">{tooMany ? t("Up to {n} entries — tick the ones you need", { n: PDF_MAX }) : t(hint)}</span>
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // An answer's heading may wrap onto two lines, so a long question doesn't widen the table.
  const SortHead = ({ k, children, className, wrap }: { k: string; children: React.ReactNode; className?: string; wrap?: boolean }) => {
    const on = sort.key === k;
    return (
      <th className={cn("px-3 py-2.5", !wrap && "whitespace-nowrap", className)} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => sortBy(k)} className={cn("inline-flex max-w-full items-center gap-1 text-left uppercase tracking-[0.04em] hover:text-ink", on && "text-ink")}>
          <span className={wrap ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}>{children}</span>
          {on && (sort.dir === "asc" ? <ArrowUp className="h-3 w-3 shrink-0" /> : <ArrowDown className="h-3 w-3 shrink-0" />)}
        </button>
      </th>
    );
  };

  return (
    <>
    {header}
    <Page className={BUILT_FORM_HEADER_WIDTH}>
      {/* Search and filters */}
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput wrapperClassName="min-w-[220px] flex-[2_1_260px]" placeholder={t("Search answers or who submitted…")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="min-w-[140px] flex-1 md:w-[150px] md:flex-none">
          <Select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label={t("When")} options={RANGES.map((r) => ({ value: r.value, label: t(r.label) }))} />
        </div>
        {hasSites && (
          <div className="min-w-[160px] flex-1 md:w-[190px] md:flex-none">
            <Select
              value={site}
              onChange={(e) => setSite(e.target.value)}
              aria-label={t("Site")}
              options={[{ value: "", label: t("All sites") }, ...siteOptions.map((s) => ({ value: s.id, label: `${s.name} (${num(s.count)})` }))]}
            />
          </div>
        )}
        <div className="min-w-[160px] flex-1 md:w-[190px] md:flex-none">
          <Select
            value={`${sort.key}:${sort.dir}`}
            onChange={(e) => {
              const v = e.target.value;
              const at = v.lastIndexOf(":");
              setSort({ key: v.slice(0, at), dir: v.slice(at + 1) as "asc" | "desc" });
              setPage(0);
            }}
            aria-label={t("Sort")}
            options={sortOptions}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={t("More filters")}>
              <SlidersHorizontal className="h-4 w-4" /> {t("Filters")}
              {moreCount > 0 && <span className="ml-0.5 rounded-pill bg-navy px-1.5 text-micro font-bold text-navy-fg">{moreCount}</span>}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[220px]">
            <DropdownMenuLabel>{t("Status")}</DropdownMenuLabel>
            {([["active", t("[entries] Active")], ["voided", t("Voided")], ["all", t("Active and voided")]] as const).map(([v, label]) => (
              <DropdownMenuCheckboxItem key={v} checked={status === v} onCheckedChange={() => setStatus(v)}>
                <Check className={cn("h-4 w-4", status === v ? "text-accent" : "invisible")} /> {label}
              </DropdownMenuCheckboxItem>
            ))}
            {data.followUp && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t("Follow-up")}</DropdownMenuLabel>
                {([["", t("Any")], ["open", t("[follow-up] Open")], ["done", t("Done")]] as const).map(([v, label]) => (
                  <DropdownMenuCheckboxItem key={v || "any"} checked={followUp === v} onCheckedChange={() => setFollowUp(v)}>
                    <Check className={cn("h-4 w-4", followUp === v ? "text-accent" : "invisible")} /> {label}
                  </DropdownMenuCheckboxItem>
                ))}
              </>
            )}
            {data.doc.fields.some((f) => f.signOff) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t("Sign-off")}</DropdownMenuLabel>
                {([["", t("Any")], ["waiting", t("Needs signature")], ["done", t("Signed off")]] as const).map(([v, label]) => (
                  <DropdownMenuCheckboxItem key={v || "any"} checked={signOff === v} onCheckedChange={() => setSignOff(v)}>
                    <Check className={cn("h-4 w-4", signOff === v ? "text-accent" : "invisible")} /> {label}
                  </DropdownMenuCheckboxItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("Archived")}</DropdownMenuLabel>
            {([["hide", t("Hide archived")], ["only", t("Archived only")], ["all", t("Show them too")]] as const).map(([v, label]) => (
              <DropdownMenuCheckboxItem key={v} checked={archived === v} onCheckedChange={() => setArchived(v)}>
                <Check className={cn("h-4 w-4", archived === v ? "text-accent" : "invisible")} /> {label}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={starred} onCheckedChange={(on) => setStarred(on === true)}>
              <Check className={cn("h-4 w-4", starred ? "text-accent" : "invisible")} /> {t("Starred only")}
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {range === "custom" && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-label text-muted">
          <label className="flex items-center gap-1.5">{t("From")} <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="w-[160px]" /></label>
          <label className="flex items-center gap-1.5">{t("to")} <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="w-[160px]" /></label>
        </div>
      )}

      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <span key={c.key} className="inline-flex min-h-[28px] items-center gap-1 rounded-pill border border-hairline bg-subtle pl-2.5 pr-1 text-label text-ink">
              {c.label}
              <button type="button" onClick={c.clear} aria-label={t("Remove {name}", { name: c.label })} className="rounded-pill p-0.5 text-muted hover:bg-rowhover hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
          <button type="button" onClick={clearAll} className="px-1.5 text-label font-semibold text-accent hover:underline">{t("Clear all")}</button>
        </div>
      )}

      {/* Count, or what's ticked; and Export */}
      <div className={cn("mb-3 mt-4 flex min-h-[40px] flex-wrap items-center gap-x-3 gap-y-2 rounded-card px-0", chosen > 0 && "border border-navy/30 bg-navsel px-3 py-1.5")}>
        {chosen > 0 ? (
          <p className="min-w-0 flex-1 text-body text-ink">
            <span className="font-semibold">{t("[entries] {n} selected", { n: num(chosen) })}</span>
            {!allMatching && selected.size < total && total <= SELECT_MAX * 50 && (
              <button type="button" onClick={() => { setAllMatching(true); setSelected(new Set()); }} className="ml-3 font-semibold text-accent hover:underline">
                {filtered ? t("Select all {n} that match", { n: num(total) }) : t("Select all {n}", { n: num(total) })}
              </button>
            )}
            <button type="button" onClick={clearSelection} className="ml-3 font-semibold text-accent hover:underline">{t("Clear")}</button>
          </p>
        ) : (
          <p className="min-w-0 flex-1 text-body text-muted">
            {countText(total, status === "voided", filtered)}
            {data.reach === "own" ? ` · ${t("yours, and any you were told about")}` : data.reach === "site" ? ` · ${t("your sites' and your own")}` : ""}
          </p>
        )}
        {chosen > 0 && data.canArchive && (
          <>
            {archived !== "only" && (
              <Button variant="secondary" disabled={archiving} onClick={() => void archiveChosen(true)}>
                <Archive className="h-4 w-4" /> {t("Archive")}
              </Button>
            )}
            {archived !== "hide" && (
              <Button variant="secondary" disabled={archiving} onClick={() => void archiveChosen(false)}>
                <ArchiveRestore className="h-4 w-4" /> {t("Bring back")}
              </Button>
            )}
          </>
        )}
        {exportMenu}
      </div>

      {!data.items.length ? (
        <Card>
          <EmptyState
            title={t("No entries")}
            hint={filtered || status !== "active" ? t("Nothing matches these filters.") : t("When people fill in the form, their answers show up here.")}
            action={!filtered && status === "active" ? <Link to={`/f/${slug}`}><Button variant="secondary">{t("Fill in the form")}</Button></Link> : undefined}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-label">
              <thead className="border-b border-hairline bg-subtle text-micro font-bold uppercase tracking-[0.04em] text-muted">
                <tr>
                  {/* A tap anywhere in the cell ticks, not only on the 20px box itself (see the rows). */}
                  <th className="w-10 cursor-pointer px-3 py-2.5 touch:px-4" onClick={(ev) => { if (ev.target === ev.currentTarget) togglePage(pageTicked !== pageIds.length); }}>
                    <Checkbox
                      aria-label={t("Select this page")}
                      checked={pageTicked === 0 ? false : pageTicked === pageIds.length ? true : "indeterminate"}
                      onCheckedChange={(on) => togglePage(on === true)}
                    />
                  </th>
                  <SortHead k="createdAt">{t("Submitted")}</SortHead>
                  <SortHead k="by">{t("By")}</SortHead>
                  {hasSites && <SortHead k="site">{t("Site")}</SortHead>}
                  {columns.map((c) => <SortHead key={c.id} k={`field:${c.id}`} wrap>{c.label || c.id}</SortHead>)}
                  {doneColumns.map((c) => (
                    <th key={`done:${c.id}`} className="px-3 py-2.5" title={t("Filled in when the follow-up was marked done")}>
                      <span className="line-clamp-2 [overflow-wrap:anywhere]">{c.label}</span>
                    </th>
                  ))}
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {data.items.map((e) => {
                  const ticked = allMatching || selected.has(e.id);
                  return (
                    <tr key={e.id} onClick={() => navigate(`/f/${slug}/entries/${e.id}`)} className={cn("cursor-pointer border-b border-hairline last:border-0 hover:bg-rowhover", ticked && "bg-navsel/60", e.status === "voided" && "opacity-60")}>
                      {/* The whole cell is the tick box's target: a near miss on an iPad used to do nothing
                          (the box itself is 20px). Taps on the box are the box's own; the rest of the cell toggles here. */}
                      <td
                        className="cursor-pointer px-3 py-2.5 touch:px-4"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (ev.target === ev.currentTarget) toggle(e.id, !ticked);
                        }}
                      >
                        <Checkbox aria-label={t("Select entry")} checked={ticked} onCheckedChange={(on) => toggle(e.id, on === true)} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink">
                        {formatDateTime(e.createdAt)}
                        {e.starred && <Star className="ml-1.5 inline h-3.5 w-3.5 -translate-y-px fill-[#f5a524] text-[#f5a524]" aria-label={t("Starred")} />}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink">{e.createdByName}</td>
                      {hasSites && <td className="whitespace-nowrap px-3 py-2.5 text-ink">{e.site?.name ?? "—"}</td>}
                      {columns.map((c) => <AnswerCell key={c.id} value={formatValue(c, e.values[c.id])} />)}
                      {doneColumns.map((c) => <AnswerCell key={`done:${c.id}`} value={e.followUp?.values?.find((x) => x.id === c.id)?.value} />)}
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-muted">
                        {e.status === "voided" && <ToneBadge tone="red">{t("Void")}</ToneBadge>}
                        {e.archivedAt && <span className="ml-2"><ToneBadge tone="neutral">{t("Archived")}</ToneBadge></span>}
                        {e.followUp && <span className="ml-2"><ToneBadge tone={e.followUp.status === "open" ? "amber" : "green"}>{followUpText(e.followUp)}</ToneBadge></span>}
                        {e.signOff && <span className="ml-2"><SignOffBadge s={e.signOff} /></span>}
                        {(e.noteCount ?? 0) > 0 && <span className="ml-2 inline-flex items-center gap-1 text-micro"><MessageSquare className="h-3.5 w-3.5" />{e.noteCount}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="md:hidden">
            {data.items.map((e) => {
              const ticked = allMatching || selected.has(e.id);
              return (
                <li key={e.id} className={cn("flex items-start border-b border-hairline last:border-0", ticked && "bg-navsel/60")}>
                  <label className="flex min-h-[44px] items-center py-3 pl-4 pr-1">
                    <Checkbox aria-label={t("Select entry")} checked={ticked} onCheckedChange={(on) => toggle(e.id, on === true)} />
                  </label>
                  <Link to={`/f/${slug}/entries/${e.id}`} className={cn("block min-w-0 flex-1 py-3 pl-2 pr-4", e.status === "voided" && "opacity-60")}>
                    <div className="flex items-center gap-2">
                      {e.starred && <Star className="h-3.5 w-3.5 fill-[#f5a524] text-[#f5a524]" />}
                      <span className="flex-1 truncate text-body font-semibold text-ink">{columns[0] ? formatValue(columns[0], e.values[columns[0].id]) || "—" : e.createdByName}</span>
                      {e.status === "voided" && <ToneBadge tone="red">{t("Void")}</ToneBadge>}
                      {e.archivedAt && <ToneBadge tone="neutral">{t("Archived")}</ToneBadge>}
                      {e.followUp && <ToneBadge tone={e.followUp.status === "open" ? "amber" : "green"}>{followUpText(e.followUp)}</ToneBadge>}
                      {e.signOff && <SignOffBadge s={e.signOff} />}
                    </div>
                    <p className="mt-0.5 text-micro text-muted">{formatDateTime(e.createdAt)} · {e.createdByName}{e.site ? ` · ${e.site.name}` : ""}</p>
                    {doneColumns.some((c) => e.followUp?.values?.some((x) => x.id === c.id && x.value)) && (
                      <p className="mt-0.5 truncate text-micro text-ink">
                        {doneColumns.map((c) => ({ c, v: e.followUp?.values?.find((x) => x.id === c.id)?.value })).filter((x) => x.v).map((x) => `${x.c.label}: ${x.v}`).join(" · ")}
                      </p>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-label text-muted">
          <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={t("Previous page")}><ChevronLeft className="h-4 w-4" /></Button>
          {t("Page {page} of {pages}", { page: page + 1, pages })}
          <Button variant="secondary" size="sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label={t("Next page")}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      )}
    </Page>
    </>
  );
}

/**
 * One answer in the entries table: up to two lines, long words (an email
 * address) broken anywhere, so the table fits the page instead of scrolling
 * sideways. Longer than two lines ends in "…", with the whole answer on hover.
 */
function AnswerCell({ value }: { value: string | null | undefined }) {
  return (
    <td className="min-w-[7rem] px-3 py-2.5 text-ink">
      {value ? <span className="line-clamp-2 [overflow-wrap:anywhere]" title={value}>{value}</span> : <span className="text-muted">—</span>}
    </td>
  );
}

function sortLabel(key: string, columns: Field[]) {
  if (key === "createdAt") return t("Submitted");
  if (key === "by") return t("Submitted by");
  if (key === "site") return t("Site");
  const c = columns.find((x) => `field:${x.id}` === key);
  return c ? c.label || c.id : t("Column");
}

/** An entry's sign-off: waiting for a signature (a supervisor's), or signed off. */
function SignOffBadge({ s }: { s: NonNullable<EntryRow["signOff"]> }) {
  return s.status === "waiting" ? <ToneBadge tone="amber">{t("Needs signature")}</ToneBadge> : <ToneBadge tone="green">{t("Signed off")}</ToneBadge>;
}

/** An entry's follow-up badge: Open or Done, with how far its checklist has got ("Open · 2 of 4"). */
function followUpText(f: NonNullable<EntryRow["followUp"]>) {
  if (f.status !== "open") return t("Done");
  return f.checkTotal ? t("Open · {done} of {total}", { done: f.checked ?? 0, total: f.checkTotal }) : t("[follow-up] Open");
}
