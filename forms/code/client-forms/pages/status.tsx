import { useEffect, useMemo, useState } from "react";
import { Check, Clock3, Minus, PenLine, X } from "lucide-react";
import { actions, app, local, roster, useApp, useData, useDevice } from "@lcs/sdk";
import { Button, Chip, EmptyState, LoadingState, SearchInput, ToneBadge, cn } from "@lcs/ui";
import { SiteSelect } from "@lcs/components/SitePicker";
import { Stats } from "@lcs/components/ListStats";
import { ResidentRow } from "@lcs/components/ResidentRow";
import { addDays } from "@lcs/components/DateText";
import { MotionStyles, stagger } from "@lcs/components/Motion";
import { ON_FILE, type DocDef } from "../lib/docs";
import { numDay } from "../lib/text";
import type { Status, StatusRow } from "../lib/types";

/**
 * Who has what on file at a site: every client against the forms kept on file. Green =
 * signed, amber = an information release ending within 30 days, red = missing or ended.
 * Tap a green box to open it; tap a missing one (or Sign) to sign it now.
 */

type Cell = "on" | "soon" | "ended" | "missing";

function cellOf(row: StatusRow, d: DocDef, today: string): Cell {
  const f = row.docs[d.id];
  if (f) return f.expiresOn && f.expiresOn <= addDays(today, 30) ? "soon" : "on";
  return row.lapsed[d.id] ? "ended" : "missing";
}
const missingOf = (row: StatusRow, today: string) => ON_FILE.filter((d) => cellOf(row, d, today) !== "on");

export default function OnFile() {
  const { params, today } = useApp();
  const device = useDevice();
  const { data: sites } = useData(() => roster.sites(), []);
  const [site, setSite] = useState(params.site ?? "");
  const [q, setQ] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);

  useEffect(() => {
    if (!params.site) void local.get("site").then((s) => s && setSite((cur) => cur || s));
  }, [params.site]);
  const usable = (sites ?? []).filter((s) => s.siteType !== "office");
  const code = usable.some((s) => s.code === site) ? site : usable.length === 1 ? usable[0].code : "";
  const pick = (c: string) => {
    setSite(c);
    void local.set("site", c);
  };

  const { data: status, loading, error } = useData(() => (code ? actions.call<Status>("status", { site: code }) : Promise.resolve(null)), [code]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (status?.rows ?? [])
      .filter((r) => !s || r.name.toLowerCase().includes(s) || (r.unit ?? "").toLowerCase() === s)
      .filter((r) => !onlyMissing || missingOf(r, today).length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [status, q, onlyMissing, today]);

  const all = status?.rows ?? [];
  const complete = all.filter((r) => missingOf(r, today).length === 0).length;
  const ending = all.filter((r) => ON_FILE.some((d) => cellOf(r, d, today) === "soon")).length;
  const sign = (r: StatusRow, doc?: string) => app.navigate("sign", { site: code, tenant: r.tenantId, ...(doc ? { doc } : {}) });
  const open = (entryId: string) => app.navigate("entry", { id: entryId });
  const phone = device.kind === "phone";

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 px-4 py-5 md:px-6 md:py-7">
      <MotionStyles />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-[24px] font-extrabold text-ink md:text-[28px]">On file</h1>
          <p className="mt-0.5 text-[14px] text-muted">Which forms each client has signed. Tap a box to open it, or a missing one to sign it.</p>
        </div>
        {usable.length > 1 && (
          <div className="w-full sm:w-[300px]">
            <SiteSelect sites={usable} value={code} onChange={pick} auto={!site && !params.site} placeholder="Choose the site…" />
          </div>
        )}
      </div>

      {!code ? (
        <EmptyState title="Choose a site" hint="Pick a site to see its clients." />
      ) : error ? (
        <EmptyState title="Couldn't load the site" hint={error.message} />
      ) : loading && !status ? (
        <LoadingState />
      ) : (
        <>
          <Stats
            items={[
              { label: "Clients", value: all.length },
              { label: "Everything on file", value: complete },
              { label: "Missing something", value: all.length - complete, alert: all.length - complete > 0 },
              { label: "Info release ending soon", value: ending, hint: "within 30 days" },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or apartment" wrapperClassName="w-full sm:w-[300px]" className="min-h-[44px]" />
            <Chip active={onlyMissing} onClick={() => setOnlyMissing(!onlyMissing)}>Missing something</Chip>
            {!phone && <Legend />}
          </div>

          {!rows.length ? (
            <EmptyState title={all.length ? "Nobody matches" : "No clients on this site's roster"} hint={all.length ? "Try another search or turn off the filter." : undefined} />
          ) : phone ? (
            <ul className="flex flex-col gap-2">
              {rows.map((r, i) => {
                const miss = missingOf(r, today);
                return (
                  <li key={r.tenantId} className="lcs-rise" style={stagger(i)}>
                    <ResidentRow
                      name={r.name}
                      sub={`${r.unit ? `Apt ${r.unit} · ` : ""}${miss.length ? `Missing: ${miss.map((d) => d.short).join(", ")}` : "Everything on file"}`}
                      trailing={miss.length ? <ToneBadge tone="red" dot>{ON_FILE.length - miss.length} of {ON_FILE.length}</ToneBadge> : <ToneBadge tone="green" dot>All</ToneBadge>}
                      chevron
                      onClick={() => sign(r)}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="overflow-x-auto rounded-card border border-hairline bg-surface shadow-card scroll-thin">
              <table className="w-full min-w-[860px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-hairline bg-subtle">
                    <th className="sticky left-0 z-10 bg-subtle px-4 py-2.5 text-[12px] font-semibold text-muted">Client</th>
                    {ON_FILE.map((d) => (
                      <th key={d.id} className="w-[84px] px-1 py-2.5 text-center text-[12px] font-semibold leading-tight text-muted">{d.short}</th>
                    ))}
                    <th className="w-[84px] px-1 py-2.5 text-center text-[12px] font-semibold leading-tight text-muted">Medical refusals</th>
                    <th className="w-[96px] px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.tenantId} className="border-b border-hairline last:border-0 hover:bg-rowhover">
                      <td className="sticky left-0 z-10 bg-surface px-4 py-2">
                        <span className="block max-w-[220px] truncate text-[14.5px] font-bold text-ink">{r.name}</span>
                        {r.unit && <span className="block text-[12.5px] text-muted">Apt {r.unit}</span>}
                      </td>
                      {ON_FILE.map((d) => {
                        const c = cellOf(r, d, today);
                        const f = r.docs[d.id];
                        const title =
                          c === "on" ? `${d.short}: signed ${numDay(f!.signedOn)}${f!.count > 1 ? ` (${f!.count} on file)` : ""}`
                          : c === "soon" ? `${d.short}: ends ${numDay(f!.expiresOn)}`
                          : c === "ended" ? `${d.short}: ended ${numDay(r.lapsed[d.id])}. Tap to sign a new one`
                          : `${d.short}: not on file. Tap to sign`;
                        return (
                          <td key={d.id} className="px-1 py-1.5 text-center">
                            <button type="button" title={title} aria-label={title} onClick={() => (f ? open(f.entryId) : sign(r, d.id))} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-input hover:bg-navsel">
                              <Mark c={c} count={f?.count ?? 0} />
                            </button>
                          </td>
                        );
                      })}
                      <td className="px-1 py-1.5 text-center text-[13px] text-muted" title={r.lastRefusal ? `Last: ${numDay(r.lastRefusal)}` : undefined}>
                        {r.refusals ? <span className="font-bold text-ink">{r.refusals}</span> : "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Button variant="secondary" size="sm" className="min-h-[40px]" onClick={() => sign(r)}>
                          <PenLine className="h-3.5 w-3.5" /> Sign
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Mark({ c, count }: { c: Cell; count: number }) {
  const base = "relative inline-flex h-7 w-7 items-center justify-center rounded-full";
  if (c === "on")
    return (
      <span className={cn(base, "bg-status-greenBg text-status-greenText")}>
        <Check className="h-4 w-4" strokeWidth={3} />
        {count > 1 && <span className="absolute -right-1.5 -top-1.5 rounded-full bg-navy px-1 text-[10px] font-bold leading-[15px] text-white">{count}</span>}
      </span>
    );
  if (c === "soon") return <span className={cn(base, "bg-status-amberBg text-status-amberText")}><Clock3 className="h-4 w-4" strokeWidth={2.5} /></span>;
  if (c === "ended") return <span className={cn(base, "bg-status-redBg text-status-redText")}><X className="h-4 w-4" strokeWidth={3} /></span>;
  return <span className={cn(base, "border border-dashed border-strongline text-muted")}><Minus className="h-3.5 w-3.5" /></span>;
}

function Legend() {
  return (
    <div className="ml-auto flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
      <span className="flex items-center gap-1.5"><Mark c="on" count={0} /> Signed</span>
      <span className="flex items-center gap-1.5"><Mark c="soon" count={0} /> Ends within 30 days</span>
      <span className="flex items-center gap-1.5"><Mark c="ended" count={0} /> Ended</span>
      <span className="flex items-center gap-1.5"><Mark c="missing" count={0} /> Not on file</span>
    </div>
  );
}
