import { useEffect, useMemo, useState } from "react";
import { ChevronRight, FileText } from "lucide-react";
import { app, entries, useApp, useData, useDevice, type Entry } from "@lcs/sdk";
import { Button, EmptyState, LoadingState, SearchInput, ToneBadge, cn } from "@lcs/ui";
import { SiteFilter, useSiteSelection } from "@lcs/components/SiteFilter";
import { DateFilter, startRange, type DateRange } from "@lcs/components/DateFilter";
import { MultiFilter } from "@lcs/components/MultiFilter";
import { ExportControls } from "@lcs/components/ExportControls";
import { Filters } from "@lcs/components/ListFilters";
import { MotionStyles, stagger } from "@lcs/components/Motion";
import { DOC, DOCS, isDocId } from "../lib/docs";
import { numDay } from "../lib/text";
import type { Signed } from "../lib/types";

/** Every signed client form at the sites picked: newest first, filter by form, open one. */

type Row = Pick<Signed, "doc" | "docTitle" | "name" | "unit" | "lang" | "signedOn" | "expiresOn" | "summary" | "clientRefused" | "siteName">;
const FIELDS: (keyof Row)[] = ["doc", "docTitle", "name", "unit", "lang", "signedOn", "expiresOn", "summary", "clientRefused", "siteName"];
const PAGE = 50;

export default function Records() {
  const { today } = useApp();
  const device = useDevice();
  const { codes, setCodes, sites } = useSiteSelection();
  const [range, setRange] = useState<DateRange>(() => startRange("90d"));
  const [docs, setDocs] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setLimit(PAGE), [codes.join(","), range.from, range.to, docs.join(","), search]);

  // The doc filter is applied here (the list can't filter on a field); search narrows on the server.
  const { data, loading, error } = useData(
    () => entries.list<Row>({ site: codes.length ? codes : undefined, from: range.from || undefined, to: range.to || undefined, search: search || undefined, fields: FIELDS, limit: docs.length ? 2000 : limit }),
    [codes.join(","), range.from, range.to, search, docs.length ? "all" : limit],
  );
  const items = useMemo(() => {
    const all = (data?.items ?? []).filter((e) => isDocId(e.data.doc));
    return docs.length ? all.filter((e) => docs.includes(e.data.doc)) : all;
  }, [data, docs]);
  const shown = docs.length ? items.slice(0, limit) : items;
  const total = docs.length ? items.length : data?.total ?? 0;

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of data?.items ?? []) c[e.data.doc] = (c[e.data.doc] ?? 0) + 1;
    return c;
  }, [data]);
  const open = (e: Entry<Row>) => app.navigate("entry", { id: e.id });
  const phone = device.kind === "phone";
  const active = (codes.length ? 1 : 0) + (docs.length ? 1 : 0) + (range.preset !== "90d" ? 1 : 0);
  const controls = (
    <>
      <SiteFilter codes={codes} sites={sites} onChange={setCodes} />
      <DateFilter value={range} onChange={setRange} today={today} />
      <MultiFilter label="All forms" options={DOCS.map((d) => ({ value: d.id, label: d.title.en, count: counts[d.id] ?? 0 }))} value={docs} onChange={setDocs} icon={<FileText className="h-4 w-4" />} />
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 px-4 py-5 md:px-6 md:py-7">
      <MotionStyles />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-[24px] font-extrabold text-ink md:text-[28px]">Records</h1>
          <p className="mt-0.5 text-[14px] text-muted">Every signed client form. Open one to read it or print it as the paper copy.</p>
        </div>
        <ExportControls entries={{ from: range.from, to: range.to, sites: codes, search: search || undefined, filters: docs.length ? { doc: docs } : undefined }} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by client, agency…" wrapperClassName="w-full sm:w-[280px]" className="min-h-[44px]" />
        {phone ? (
          <Filters active={active} open={filtersOpen} onOpenChange={setFiltersOpen}>
            {controls}
          </Filters>
        ) : (
          controls
        )}
      </div>

      {error ? (
        <EmptyState title="Couldn't load the records" hint={error.message} />
      ) : loading && !data ? (
        <LoadingState />
      ) : !shown.length ? (
        <EmptyState title="No signed forms" hint="Nothing matches these dates and filters." />
      ) : phone ? (
        <ul className="flex flex-col gap-2">
          {shown.map((e, i) => (
            <li key={e.id} className="lcs-rise" style={stagger(i)}>
              <button type="button" onClick={() => open(e)} className="flex min-h-[64px] w-full items-center gap-3 rounded-card border border-hairline bg-surface px-3.5 py-2.5 text-left shadow-card">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold text-ink">{e.data.name}</span>
                  <span className="block truncate text-[13px] text-muted">{DOC[e.data.doc].short} · {numDay(e.data.signedOn)}{e.site ? ` · ${e.site.name}` : ""}</span>
                </span>
                <RowBadges e={e} today={today} />
                <ChevronRight className="h-4 w-4 flex-none text-muted" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-hidden rounded-card border border-hairline bg-surface shadow-card">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-hairline bg-subtle text-[12px] font-semibold text-muted">
                <th className="px-4 py-2.5">Signed</th>
                <th className="px-3 py-2.5">Client</th>
                <th className="px-3 py-2.5">Form</th>
                <th className="hidden px-3 py-2.5 lg:table-cell">Details</th>
                <th className="hidden px-3 py-2.5 xl:table-cell">Recorded by</th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} onClick={() => open(e)} className={cn("cursor-pointer border-b border-hairline last:border-0 hover:bg-rowhover", e.status === "voided" && "opacity-60")}>
                  <td className="whitespace-nowrap px-4 py-3 text-[14px] text-ink">{numDay(e.data.signedOn)}</td>
                  <td className="px-3 py-3">
                    <span className="block text-[14.5px] font-bold text-ink">{e.data.name}</span>
                    <span className="block text-[12.5px] text-muted">{[e.site?.name, e.data.unit ? `Apt ${e.data.unit}` : ""].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-3 py-3 text-[14px] text-ink">{e.data.docTitle}</td>
                  <td className="hidden max-w-[320px] truncate px-3 py-3 text-[13.5px] text-muted lg:table-cell">{e.data.summary || "—"}</td>
                  <td className="hidden px-3 py-3 text-[13.5px] text-muted xl:table-cell">{e.createdByName}</td>
                  <td className="px-3 py-3 text-right"><RowBadges e={e} today={today} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {shown.length < total && (
        <Button variant="secondary" className="min-h-[44px] self-center" onClick={() => setLimit((l) => l + PAGE)}>
          Show more ({total - shown.length} left)
        </Button>
      )}
    </div>
  );
}

function RowBadges({ e, today }: { e: Entry<Row>; today: string }) {
  return (
    <span className="inline-flex flex-wrap justify-end gap-1.5">
      {e.status === "voided" && <ToneBadge tone="neutral">Voided</ToneBadge>}
      {e.data.lang === "es" && <ToneBadge tone="blue">Español</ToneBadge>}
      {e.data.clientRefused && <ToneBadge tone="amber">Refused to sign</ToneBadge>}
      {e.data.expiresOn && (e.data.expiresOn < today ? <ToneBadge tone="red" dot>Ended</ToneBadge> : <ToneBadge tone="neutral">Until {numDay(e.data.expiresOn)}</ToneBadge>)}
    </span>
  );
}
