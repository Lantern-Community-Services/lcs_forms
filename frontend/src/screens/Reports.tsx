import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, Download, Loader2, RotateCcw } from "lucide-react";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Field } from "@/components/ui/label";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import * as appQueue from "@/apps/queue";
import { API_BASE } from "@/lib/api";
import { isReportsOnly, useAuth } from "@/lib/auth";
import { useFileExport } from "@/lib/exportPipeline";
import * as fillQueue from "@/lib/fillQueue";
import {
  cellText, isHidden, monthName, monthsBetween, periodName, presets, rangeName, reportUrl, tableTitle, useReportList, useSummaryReport,
  type Asked, type Cell, type ReportList, type ReportSection, type ReportTable, type SummaryReport,
} from "@/lib/reports";
import { t } from "@/lib/i18n";
import { cn, errorMessage } from "@/lib/utils";

/**
 * Reports: totals for the board, and all a Board Viewer sees (backend services/summaryReports.ts). Pick a
 * report, the months and one site or all of them; look at it here or download the same thing as a PDF or CSV.
 * What's picked is in the address, so a reload or a bookmark opens the same report.
 */
export function ReportsPage() {
  const { data: list, error, refetch, isFetching } = useReportList();
  return (
    <Page className="max-w-[1120px]">
      <PageHeader title={t("Reports")} subtitle={t("Totals for our supportive housing and shelters. No names and no records, and counts are rounded.")} />
      <NeverSent />
      {list ? <Report list={list} /> : error ? (
        <Problem title={t("The reports didn't load")} error={error} onRetry={() => void refetch()} busy={isFetching} />
      ) : <LoadingState />}
    </Page>
  );
}

/**
 * Someone made a Board Viewer may have entries on this device that hadn't uploaded. The server won't take
 * them now, so they're told, rather than the entries sitting here unseen.
 */
function NeverSent() {
  const { user } = useAuth();
  const id = user && isReportsOnly(user) && !user.viewAs ? user.id : null;
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!id) return;
    let on = true;
    void Promise.all([appQueue.leftBehind(id), fillQueue.leftBehind(id)]).then((found) => on && setCount(found.flat().length));
    return () => {
      on = false;
    };
  }, [id]);
  if (!id || !count) return null;
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-input bg-status-amberBg px-4 py-3 text-label text-status-amberText">
      <p className="min-w-[240px] flex-1">
        {count === 1
          ? t("1 entry you filled in on this device was never sent, and it can't be now that your account only opens Reports. Tell the site it was for, so someone can fill it in again.")
          : t("{n} entries you filled in on this device were never sent, and they can't be now that your account only opens Reports. Tell the sites they were for, so someone can fill them in again.", { n: count })}
      </p>
      <Button variant="secondary" onClick={() => void Promise.all([appQueue.dropLeftBehind(id), fillQueue.dropLeftBehind(id)]).then(() => setCount(0))}>
        {t("Take off this device")}
      </Button>
    </div>
  );
}

function Report({ list }: { list: ReportList }) {
  const [params, setParams] = useSearchParams();
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) if (value === null) next.delete(key);
      else next.set(key, value);
    setParams(next, { replace: true });
  };

  // Whatever an old address asks for, only what's on offer is used.
  const report = list.reports.find((r) => r.key === params.get("report")) ?? list.reports[0];
  const ranges = presets(list.first, list.last);
  const months = monthsBetween(list.first, list.last);
  const [askedFrom, askedTo] = [params.get("from"), params.get("to")];
  const usable = askedFrom && askedTo && months.includes(askedFrom) && months.includes(askedTo) && askedFrom <= askedTo;
  const from = usable ? askedFrom : ranges[0].from;
  const to = usable ? askedTo : ranges[0].to;
  const choosing = params.get("months") === "choose";
  const preset = choosing ? undefined : ranges.find((p) => p.from === from && p.to === to);

  const sites = report ? list.sites.filter((s) => report.types.includes(s.siteType)) : [];
  const site = sites.find((s) => s.code === params.get("site"))?.code ?? null;
  // One day's report (the end of the last finished quarter) has no months to pick.
  const dated = report?.key !== "occupancy";

  const asked: Asked | null = report ? { report: report.key, from: dated ? from : null, to: dated ? to : null, site } : null;
  const { data, error, isFetching, refetch } = useSummaryReport(asked);
  const toast = useToast();
  const files = useFileExport((format) => `${API_BASE}${reportUrl(asked!, format as "pdf" | "csv", data?.version)}`, {
    // A record was added or corrected since: the page shows it first, so a file never says anything the page doesn't.
    onStale: () => {
      void refetch();
      toast(t("The numbers have changed since this page loaded. They're being updated; download it again once they show."), "info");
    },
  });

  // On a phone the row of reports scrolls sideways: bring the one that's open into view.
  const row = useRef<HTMLElement>(null);
  const open = report?.key;
  useEffect(() => {
    const el = row.current;
    const chip = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el && chip) el.scrollLeft += chip.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - chip.offsetWidth) / 2;
  }, [open]);

  if (!report) {
    return <EmptyState title={t("No reports yet")} hint={t("They'll be here once there's something to report on.")} icon={<BarChart3 className="h-8 w-8" />} />;
  }

  const group = (type: string) => sites.filter((s) => s.siteType === type);
  const both = report.types.length > 1;
  const monthOptions = [...months].reverse().map((m) => ({ value: m, label: monthName(m) }));

  return (
    <>
      <nav ref={row} aria-label={t("Choose a report")} className="glass-tabs mb-4">
        {list.reports.map((r) => (
          <Chip key={r.key} active={r.key === report.key} onClick={() => set({ report: r.key })}>
            {t(r.title)}
          </Chip>
        ))}
      </nav>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t("Site")} className="w-full sm:w-[250px]">
          <Select value={site ?? ""} onChange={(e) => set({ site: e.target.value || null })}>
            <option value="">{both ? t("All sites") : t("All supportive housing sites")}</option>
            {both ? (
              <>
                <optgroup label={t("Supportive housing")}>{group("supportive").map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</optgroup>
                <optgroup label={t("Shelters")}>{group("shelter").map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</optgroup>
              </>
            ) : sites.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </Select>
        </Field>
        {dated && (
          <Field label={t("Months")} className="w-full sm:w-[230px]">
            <Select
              value={preset?.key ?? "choose"}
              onChange={(e) => {
                const p = ranges.find((r) => r.key === e.target.value);
                set(p ? { from: p.from, to: p.to, months: null } : { from, to, months: "choose" });
              }}
              options={[...ranges.map((p) => ({ value: p.key, label: p.label })), { value: "choose", label: t("Choose the months…") }]}
            />
          </Field>
        )}
        {dated && !preset && (
          <div className="flex w-full gap-3 sm:w-auto">
            <Field label={t("First month")} className="min-w-0 flex-1 sm:w-[175px]">
              <Select value={from} onChange={(e) => set({ from: e.target.value, to: e.target.value > to ? e.target.value : to })} options={monthOptions} />
            </Field>
            <Field label={t("Last month")} className="min-w-0 flex-1 sm:w-[175px]">
              <Select value={to} onChange={(e) => set({ to: e.target.value, from: e.target.value < from ? e.target.value : from })} options={monthOptions} />
            </Field>
          </div>
        )}
        <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          {(["pdf", "csv"] as const).map((format) => (
            <Button key={format} variant="secondary" className="min-h-[44px] flex-1 sm:flex-none md:min-h-[40px]" disabled={!data || files.busy !== null} onClick={() => void files.download(format)}>
              {files.busy === format ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {format === "pdf" ? t("Download PDF") : t("Download CSV")}
            </Button>
          ))}
        </div>
      </div>

      {/* Always here, so a screen reader hears it change. */}
      <p role="status" className="sr-only">{data ? `${t(data.title)}, ${aboutOf(data)}` : isFetching ? t("Adding it up…") : ""}</p>
      {data ? <Shown report={data} /> : error && !isFetching ? (
        <Problem title={t("That report didn't load")} error={error} onRetry={() => void refetch()} busy={isFetching} />
      ) : <LoadingState label={t("Adding it up…")} />}

      {list.notYet.length > 0 && (
        <p className="mt-5 text-label text-muted">
          {t("Not here yet, because units and move-ins aren't kept in Lantern Forms so far: {reports}.", { reports: list.notYet.map((r) => t(r)).join(", ") })}
        </p>
      )}
    </>
  );
}

function Problem({ title, error, onRetry, busy }: { title: string; error: unknown; onRetry: () => void; busy: boolean }) {
  return (
    <EmptyState
      icon={<BarChart3 className="h-8 w-8" />}
      title={title}
      hint={errorMessage(error, t("Check your connection and try again."))}
      action={<Button variant="secondary" onClick={onRetry} disabled={busy}><RotateCcw className="h-4 w-4" /> {t("Try again")}</Button>}
    />
  );
}

/** The site and the months, or the day. */
const aboutOf = (r: SummaryReport) =>
  [r.site?.name ?? t("All sites"), r.asOf ? t("As of {day}", { day: periodName(r.asOf) }) : r.from && r.to ? rangeName(r.from, r.to) : ""].filter(Boolean).join(" · ");

function Shown({ report: r }: { report: SummaryReport }) {
  // The tab says so too: several reports open at once are told apart.
  const title = `${t(r.title)} · ${r.site?.name ?? t("All sites")}`;
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
  return (
    <div>
      <div className="mb-3">
        <h2 className="font-heading text-title-sm font-extrabold text-ink">{t(r.title)}</h2>
        <p className="mt-0.5 text-label text-muted">{aboutOf(r)}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {r.sections.map((s) => <Section key={s.key} section={s} />)}
      </div>
      <p className="mt-4 text-label text-muted">
        {t("Totals only. To keep people from being picked out, counts of people and records are rounded up or down to a multiple of 5, so they may not add up. A small one is shown only as “fewer than 5”, or as “fewer than 10” or more when several periods are added up.")}
      </p>
    </div>
  );
}

function Section({ section: s }: { section: ReportSection }) {
  if (s.empty) {
    return (
      <section>
        {s.title && <SectionTitle>{t(s.title)}</SectionTitle>}
        <Card className="p-5"><p className="text-body text-muted">{t(s.empty)}</p></Card>
      </section>
    );
  }
  return (
    <section>
      {s.title && <SectionTitle>{t(s.title)}</SectionTitle>}
      {s.tiles.length > 0 && (
        <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
          {s.tiles.map((x) => (
            <Card key={x.label} className="p-3 md:p-4">
              <dt className="text-micro font-semibold text-muted">{t(x.label)}</dt>
              <dd className={cn("mt-0.5 font-heading font-extrabold tabular", isHidden(x.cell) ? "text-body-lg text-muted" : "text-title-sm text-ink")}>{cellText(x.cell)}</dd>
            </Card>
          ))}
        </dl>
      )}
      {/* Narrow tables sit two to a row; one with several counts a row gets the whole width. */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        {s.tables.map((x) => <Table key={x.key} table={x} wide={x.columns.length > 3} />)}
      </div>
      {s.notes.length > 0 && (
        <ul className="mt-3 grid gap-1 text-label text-muted">{s.notes.map((n) => <li key={n}>{t(n)}</li>)}</ul>
      )}
    </section>
  );
}

const SectionTitle = ({ children }: { children: React.ReactNode }) => <h3 className="mb-3 font-heading text-body-lg font-extrabold text-ink">{children}</h3>;

/** Site names are shown as they are; everything else the server names is in the person's language. */
const rowName = (table: ReportTable, row: ReportTable["rows"][number]) =>
  row.period ? periodName(row.period) : /^sites/.test(table.key) && row.label !== "Another site, or none recorded" ? row.label : t(row.label);

function Table({ table, wide }: { table: ReportTable; wide: boolean }) {
  const id = useId();
  return (
    <Card className={cn("min-w-0 p-4 md:p-5", wide && "lg:col-span-2")}>
      <h4 id={id} className="kicker">{tableTitle(table)}</h4>
      {table.rows.length > 0 && (
        // Scrolls sideways on a phone, with the names staying put. Focusable, so a keyboard can scroll it too.
        <div className="mt-2 overflow-x-auto scroll-thin" tabIndex={0} role="region" aria-labelledby={id}>
          {/* Lines on the cells, not the rows: the names stay put when it scrolls, and would cover a row's line. */}
          <table className="w-full border-separate border-spacing-0 text-left text-label [&_td]:border-b [&_td]:border-hairline [&_th]:border-b [&_th]:border-hairline [&_tbody_tr:last-child>*]:border-b-0" aria-labelledby={id}>
            <thead>
              <tr className="text-micro text-muted">
                {table.columns.map((c, i) => (
                  <th key={i} scope="col" className={cn("whitespace-nowrap py-2 font-bold", i ? "pl-4 text-right" : "sticky left-0 bg-surface pr-3")}>{c ? t(c) : <span className="sr-only">{t("Group")}</span>}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => (
                <tr key={i}>
                  <th scope="row" className={cn("sticky left-0 max-w-[46vw] bg-surface py-2 pr-3 font-medium text-ink sm:max-w-none", row.period && "whitespace-nowrap")}>{rowName(table, row)}</th>
                  {row.cells.map((c, j) => <Value key={j} cell={c} />)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {table.note && <p className="mt-2 text-micro text-muted">{t(table.note)}</p>}
      {!table.rows.length && !table.note && <p className="mt-2 text-label text-muted">{t("None in these months.")}</p>}
    </Card>
  );
}

const Value = ({ cell }: { cell: Cell }) => (
  <td className={cn("whitespace-nowrap py-2 pl-4 text-right tabular", isHidden(cell) ? "text-muted" : "text-ink")}>{cellText(cell)}</td>
);
