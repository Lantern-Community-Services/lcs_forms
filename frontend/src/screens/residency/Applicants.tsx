import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Circle, ClipboardList, FileText, MinusCircle, Plus, Trash2, Upload, UserRound } from "lucide-react";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input, SearchInput, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { useToast } from "@/components/ui/toast";
import { MoveInDialog } from "@/components/residency/Dialogs";
import { IntakeQuestions, intakeApplies, intakeOut, intakeProblems, type IntakeDraft } from "@/components/roster/ShelterIntake";
import { SsnValue } from "@/components/roster/ClientInfo";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { useAuth } from "@/lib/auth";
import { fmtDay, shortRelation, todayLocal, useResidencyFor, useResidencyMeta, useResidencyRefresh } from "@/lib/residency";
import {
  applicantDocumentUrl, applicantsApi, uploadApplicantDocument, useApplicantLeadChoices, useApplicantReport, useApplicants, useApplicantsMeta, useVacancyMatches,
  type Applicant, type ApplicantDetails, type ApplicantMember, type ApplicantReport, type ApplicantsMeta, type ApplicantStatus,
} from "@/lib/applicants";
import { useSearchParam } from "@/lib/useSearchParam";
import { cn, errorMessage } from "@/lib/utils";
import type { ContactRow, IntakeField, IntakeSection, IntakeValue, Site, Tenant } from "@/lib/types";

/**
 * Applicants (case management, under the Roster's Reports): people referred for a unit at a supportive
 * site, by stage — a board on a wide screen, a list on a phone or iPad — from the referral
 * to Accepted, when they go on the roster as not moved in yet and Move in takes
 * over. Closed ones (ineligible, rejected, declined, withdrawn, moved in) are
 * under Closed. Roster managers add and move them; people with client
 * information see them. A small report sits underneath. Open ones are listed on
 * the Roster too, with the residents, and its Add button adds them: the dialogs
 * below are shared with it.
 */

const OPEN_COLUMNS = ["referred", "eligibility_review", "eligible", "viewing_scheduled", "accepted"] as const;
const STATUSES: [ApplicantStatus, string][] = [
  ["open", "Open"],
  ["closed", "Closed"],
  ["all", "Everyone"],
];
const big = "min-h-[44px]";
const footBtn = "min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none";
type SiteChoice = Pick<Site, "id" | "code" | "name"> & { households?: boolean };

/** Accepted and waiting reads as "Waiting to move in" on its card and list heading. */
const columnLabel = (meta: ApplicantsMeta | undefined, key: string) =>
  key === "accepted" ? "Accepted, waiting to move in" : meta?.stages.find((s) => s.key === key)?.label ?? key;

/** MoveInDialog reads only a resident's id and name. */
export const asResident = (r: { id: string; displayName: string }) => ({ id: r.id, displayName: r.displayName }) as Tenant;

export function ApplicantsPage() {
  const { can, user } = useAuth();
  const { codes, setCodes, selected, param } = useSiteSelection();
  const residencyFor = useResidencyFor();
  const sites = selected.filter((s) => residencyFor(s));
  const allowed = can("roster.edit") || can("clients.view");
  const on = sites.length > 0 && allowed;
  const [statusParam, setStatus] = useSearchParam("status");
  const status: ApplicantStatus = statusParam === "closed" || statusParam === "all" ? statusParam : "open";
  const [stageParam, setStage] = useSearchParam("stage");
  const [programParam, setProgram] = useSearchParam("program");
  // Waiting on: a WAITING_ON key, "any" (waiting on something) or "none".
  const [waitingParam, setWaiting] = useSearchParam("waiting");
  const [mineParam, setMine] = useSearchParam("mine");
  const mine = mineParam === "1";
  const [q, setQ] = useState("");
  const { data, isLoading } = useApplicants(param, status, on);
  const { data: meta } = useApplicantsMeta(on);
  const { data: report } = useApplicantReport(param, on);
  // Vacant units each open applicant (or accepted one, by their resident) would fit, for the cards.
  const { data: matchData } = useVacancyMatches(param, on && status !== "closed");
  const vacantFor = useMemo(() => {
    const m = new Map<string, string[]>();
    const add = (id: string, label: string) => m.set(id, [...(m.get(id) ?? []), label]);
    for (const u of matchData?.units ?? []) {
      const label = `${u.unitType ?? "Unit"} ${u.label}`;
      for (const a of u.applicants) add(a.id, label);
      for (const r of u.ready) add(r.tenantId, label);
    }
    return m;
  }, [matchData]);
  const manage = data?.can.manage ?? can("roster.edit");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [movingIn, setMovingIn] = useState<{ siteId: string; resident: Tenant; date?: string | null } | null>(null);

  const items = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (a) =>
        (!stageParam || a.stage === stageParam) &&
        (!programParam || a.program === programParam) &&
        (!waitingParam || (waitingParam === "any" ? Boolean(a.waitingOn) : waitingParam === "none" ? !a.waitingOn : a.waitingOn === waitingParam)) &&
        (!mine || a.caseLead?.id === user?.id) &&
        (!query || [a.displayName, a.firstName, a.lastName, a.referralAgency, a.phone, a.caseLead?.name].some((v) => v?.toLowerCase().includes(query)))
    );
  }, [data, stageParam, programParam, waitingParam, mine, user?.id, q]);
  const filtered = Boolean(q || stageParam || programParam || waitingParam || mine);
  const programs = (meta?.programs ?? []).filter((p) => sites.some((s) => s.code === p.site));
  const multiSite = sites.length > 1;
  const showing = items.find((a) => a.id === openId) ?? (data?.items ?? []).find((a) => a.id === openId) ?? null;
  const siteOf = (id: string) => sites.find((s) => s.id === id) ?? selected.find((s) => s.id === id);

  return (
    <VacantFor.Provider value={vacantFor}>
    <Page className="max-w-[1280px]">
      <PageHeader
        title="Applicants"
        subtitle="People referred for a unit, from the referral to moving in."
        actions={
          <>
            <SitePicker codes={codes} onChange={setCodes} className="w-full md:w-[260px]" />
            {on && manage && (
              <Button onClick={() => setAdding(true)} className="min-h-[44px] md:min-h-0">
                <Plus className="h-4 w-4" /> Add applicant
              </Button>
            )}
          </>
        }
      />
      {!on ? (
        <EmptyState
          title="No applicants here"
          hint={allowed ? "Applicants are for supportive sites while case management is on. Pick a supportive site." : "Applicants are for people who manage the roster or see client information."}
          icon={<ClipboardList className="h-8 w-8" />}
        />
      ) : (
        <>
          {report && <Tiles r={report} />}
          {/* A phone stacks the filters, full width; wider screens put them on one line. */}
          <div className="mb-3 grid gap-2 md:flex md:flex-wrap md:items-center">
            <div className="grid grid-cols-3 rounded-input bg-navsel/60 p-0.5" role="tablist">
              {STATUSES.map(([k, label]) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={status === k}
                  onClick={() => setStatus(k === "open" ? null : k)}
                  className={cn("min-h-[36px] rounded-[5px] px-3 text-label font-bold", status === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
                >
                  {label}
                </button>
              ))}
            </div>
            <Select
              value={stageParam ?? ""}
              onChange={(e) => setStage(e.target.value || null)}
              placeholder="Every stage"
              aria-label="Stage"
              className="min-h-[40px] md:w-[190px]"
              options={(meta?.stages ?? []).map((s) => ({ value: s.key, label: s.label }))}
            />
            {programs.length > 0 && (
              <Select
                value={programParam ?? ""}
                onChange={(e) => setProgram(e.target.value || null)}
                placeholder="Every program"
                aria-label="Program"
                className="min-h-[40px] md:w-[260px]"
                options={programs.map((p) => ({ value: p.value, label: p.value }))}
              />
            )}
            {/* Waiting on and Mine share a line, phone included. */}
            <div className="flex gap-2">
              {status !== "closed" && (
                <Select
                  value={waitingParam ?? ""}
                  onChange={(e) => setWaiting(e.target.value || null)}
                  placeholder="Waiting on anything or nothing"
                  aria-label="Waiting on"
                  className="min-h-[40px] min-w-0 flex-1 md:w-[230px] md:flex-none"
                  options={[
                    { value: "any", label: "Waiting on something" },
                    ...(meta?.waitingOn ?? []).map((w) => ({ value: w.key, label: `Waiting on ${w.label.toLowerCase()}` })),
                    { value: "none", label: "Not waiting" },
                  ]}
                />
              )}
              <button
                type="button"
                aria-pressed={mine}
                onClick={() => setMine(mine ? null : "1")}
                className={cn(
                  "inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-input border px-3 text-label font-semibold",
                  status === "closed" && "flex-1 md:flex-none",
                  mine ? "border-navy bg-navsel text-accent dark:text-white" : "border-hairline text-ink hover:bg-rowhover"
                )}
                title="Applicants you're the case lead for"
              >
                <UserRound className="h-4 w-4" /> Mine
              </button>
            </div>
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, who referred them or case lead" wrapperClassName="min-w-0 md:min-w-[280px] md:flex-1" />
          </div>

          {isLoading || !data ? (
            <LoadingState />
          ) : items.length === 0 ? (
            <EmptyState
              title={filtered ? "Nobody matches" : status === "closed" ? "Nobody closed yet" : "No open applicants"}
              hint={!filtered && status === "open" && manage ? "Add someone when a referral comes in." : undefined}
            />
          ) : (
            <>
              {data.truncated && <p className="mb-2 text-micro text-status-amberText">Showing the first 1,000. Pick a site or a stage to see the rest.</p>}
              {status === "open" && !stageParam && (
                <Board items={items} meta={meta} multiSite={multiSite} onOpen={setOpenId} className="hidden xl:grid" />
              )}
              <Grouped items={items} meta={meta} multiSite={multiSite} onOpen={setOpenId} className={status === "open" && !stageParam ? "xl:hidden" : undefined} />
            </>
          )}

          {report && <ReportTable r={report} />}
        </>
      )}

      {adding && <DetailsDialog sites={sites} meta={meta} onClose={() => setAdding(false)} onSaved={(a) => setOpenId(a.id)} />}
      {showing && (
        <ApplicantDialog
          a={showing}
          meta={meta}
          sites={sites}
          manage={manage}
          onClose={() => setOpenId(null)}
          onMoveIn={(resident, date) => {
            setOpenId(null);
            setMovingIn({ siteId: showing.siteId, resident, date: date ?? showing.moveInPlanned });
          }}
        />
      )}
      {movingIn && siteOf(movingIn.siteId) && (
        <MoveInDialog open onOpenChange={(o) => !o && setMovingIn(null)} site={siteOf(movingIn.siteId)!} tenant={movingIn.resident} date={movingIn.date} />
      )}
    </Page>
    </VacantFor.Provider>
  );
}

// ── Board and list ───────────────────────────────────────────────────────

/** Longest at their stage first: they're the ones to chase. */
const byWait = (a: Applicant, b: Applicant) => b.daysInStage - a.daysInStage || a.displayName.localeCompare(b.displayName);

function Board({ items, meta, multiSite, onOpen, className }: { items: Applicant[]; meta?: ApplicantsMeta; multiSite: boolean; onOpen: (id: string) => void; className?: string }) {
  return (
    <div className={cn("mb-4 grid-cols-5 gap-3", className)}>
      {OPEN_COLUMNS.map((key) => {
        const list = items.filter((a) => a.stage === key).sort(byWait);
        return (
          <div key={key} className="min-w-0 overflow-hidden rounded-card bg-subtle p-2">
            <p className="mb-2 flex items-center justify-between gap-2 px-1 text-caption font-bold uppercase tracking-[0.04em] text-muted">
              <span className="truncate" title={columnLabel(meta, key)}>{meta?.stages.find((s) => s.key === key)?.label ?? key}</span>
              <span className="tabular">{list.length}</span>
            </p>
            <div className="grid min-w-0 gap-2">
              {list.map((a) => (
                <button key={a.id} type="button" onClick={() => onOpen(a.id)} className="min-w-0 rounded-input border border-hairline bg-surface p-2.5 text-left hover:border-strongline hover:bg-rowhover">
                  <span className="block truncate text-body font-semibold text-ink">{a.displayName}</span>
                  <CardLines a={a} multiSite={multiSite} />
                </button>
              ))}
              {!list.length && <p className="px-1 py-2 text-micro text-muted">Nobody</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Vacant units by who'd fit them: applicant id, or an accepted applicant's resident id. */
const VacantFor = createContext<Map<string, string[]>>(new Map());

/** What a card or row says under the name. */
function CardLines({ a, multiSite }: { a: Applicant; multiSite: boolean }) {
  const stale = a.open && a.daysInStage > 30;
  const vacantFor = useContext(VacantFor);
  const fits = a.open ? (vacantFor.get(a.id) ?? (a.resident ? vacantFor.get(a.resident.id) : undefined)) : undefined;
  return (
    <>
      {(multiSite || a.program) && <span className="block truncate text-micro text-muted">{[multiSite ? a.siteName : null, a.program].filter(Boolean).join(" · ")}</span>}
      <span className="block truncate text-micro text-muted">
        {a.referralDate ? `Referred ${fmtDay(a.referralDate)}` : "Referred"}
        {a.referralSource ? ` · ${a.referralSource}` : ""}
      </span>
      {a.stage === "viewing_scheduled" && a.viewingDate && <span className="block text-micro font-semibold text-ink">Viewing {fmtDay(a.viewingDate)}</span>}
      {a.open && a.moveInPlanned && (
        <span className={cn("block text-micro font-semibold", a.moveInPlanned < todayLocal() ? "text-status-amberText" : "text-ink")}>
          {a.moveInPlanned < todayLocal() ? `Was due to move in ${fmtDay(a.moveInPlanned)}` : `Moving in ${fmtDay(a.moveInPlanned)}`}
        </span>
      )}
      {a.open && a.waitingOn && (
        <span className="mt-1 inline-flex max-w-full rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-semibold text-status-amberText">
          <span className="truncate">
            Waiting on {a.waitingLabel?.toLowerCase()}
            {a.waitingDays ? ` · ${a.waitingDays}d` : ""}
          </span>
        </span>
      )}
      {fits && (
        <span className="block truncate text-micro font-semibold text-status-greenText" title={`Vacant now: ${fits.join(", ")}`}>
          Vacant now: {fits.slice(0, 2).join(", ")}
          {fits.length > 2 ? ` +${fits.length - 2}` : ""}
        </span>
      )}
      {a.household.length > 0 && <span className="block truncate text-micro text-muted">Household of {a.household.length + 1}</span>}
      {a.open && a.documents.missing > 0 && (
        <span className="block truncate text-micro text-muted">
          Missing {a.documents.missing} of {a.documents.needed} documents
        </span>
      )}
      {a.open && a.caseLead && <span className="block truncate text-micro text-muted">Lead: {a.caseLead.name}</span>}
      {a.open && a.contacts.length > 0 && (
        <span className="block truncate text-micro text-muted">
          {a.contacts.length} {a.contacts.length === 1 ? "try" : "tries"}, last {fmtDay(a.contacts[0].date)}
        </span>
      )}
      {!a.open && (
        <span className="block truncate text-micro text-muted">
          {a.outcome}
          {a.outcomeReason ? `: ${a.outcomeReason}` : ""} · {fmtDay(a.outcome === "Moved in" ? a.resident?.moveInDate : a.stageDate)}
        </span>
      )}
      {a.open && (
        <span className={cn("block text-micro", stale ? "font-semibold text-status-amberText" : "text-muted")}>
          {a.daysInStage === 0 ? "Today" : `${a.daysInStage} ${a.daysInStage === 1 ? "day" : "days"}`} at this stage
        </span>
      )}
    </>
  );
}

/** Phones, and closed ones: a list headed by stage (or outcome), with counts. */
function Grouped({ items, meta, multiSite, onOpen, className }: { items: Applicant[]; meta?: ApplicantsMeta; multiSite: boolean; onOpen: (id: string) => void; className?: string }) {
  const groups = useMemo(() => {
    const keyOf = (a: Applicant) => (a.open ? a.stage : a.stage === "accepted" ? `accepted:${a.outcome}` : a.stage);
    const order = (meta?.stages ?? []).map((s) => s.key);
    const m = new Map<string, Applicant[]>();
    for (const a of items) m.set(keyOf(a), [...(m.get(keyOf(a)) ?? []), a]);
    return [...m.entries()]
      .map(([key, list]) => ({
        key,
        label: key.startsWith("accepted:") ? key.slice("accepted:".length) : columnLabel(meta, key),
        list: list.sort(list[0].open ? byWait : (x, y) => y.stageDate.localeCompare(x.stageDate)),
      }))
      .sort((x, y) => order.indexOf(x.key.split(":")[0]) - order.indexOf(y.key.split(":")[0]) || x.label.localeCompare(y.label));
  }, [items, meta]);
  return (
    <Card className={cn("mb-4 overflow-hidden", className)}>
      <ul>
        {groups.map((g) => (
          <li key={g.key}>
            <p className="flex items-center justify-between border-b border-hairline bg-subtle px-4 py-2 text-caption font-bold uppercase tracking-[0.04em] text-muted">
              <span>{g.label}</span>
              <span className="tabular">{g.list.length}</span>
            </p>
            <ul className="divide-y divide-hairline">
              {g.list.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => onOpen(a.id)} className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-rowhover">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-semibold text-ink">{a.displayName}</span>
                      <CardLines a={a} multiSite={multiSite} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── Report ───────────────────────────────────────────────────────────────

function Tiles({ r }: { r: ApplicantReport }) {
  const waiting = r.bySite.reduce((n, s) => n + Number(s.waiting ?? 0), 0);
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
      <Tile label="Open applicants" value={r.open} />
      <Tile label="Waiting to move in" value={waiting} />
      <Tile
        className="col-span-2 md:col-span-1"
        label="Referral to move-in"
        value={r.referralToMoveIn.medianDays === null ? "—" : `${r.referralToMoveIn.medianDays} days`}
        hint={r.referralToMoveIn.count ? `Median, ${r.referralToMoveIn.count} moved in this past year` : "Nobody moved in from here this past year"}
      />
    </div>
  );
}

function Tile({ label, value, hint, className }: { label: string; value: React.ReactNode; hint?: string; className?: string }) {
  return (
    <Card className={cn("min-w-0 p-3", className)}>
      <p className="text-micro font-semibold text-muted">{label}</p>
      <p className="mt-0.5 font-heading text-title-sm font-extrabold tabular text-ink">{value}</p>
      {hint && <p className="text-micro text-muted">{hint}</p>}
    </Card>
  );
}

function ReportTable({ r }: { r: ApplicantReport }) {
  if (!r.bySite.length) return null;
  const head = ["Site", ...r.columns.map((c) => c.label), "Open", "Days to move in"];
  return (
    <Card className="p-4">
      <p className="kicker mb-1">Open applicants by site</p>
      <p className="mb-2 text-micro text-muted">Days to move in: the median from referral to moving in, for people who moved in from {fmtDay(r.from)} to {fmtDay(r.to)}.</p>
      {/* No width of its own (w-0), so the table scrolls here on a phone instead of widening the page. */}
      <div className="mt-2 w-0 min-w-full overflow-x-auto">
        <table className="w-full text-left text-label">
          <thead>
            <tr className="border-b border-hairline text-micro uppercase tracking-[0.04em] text-muted">
              {head.map((h, i) => <th key={h} className={`py-1.5 pr-3 font-bold ${i > 0 ? "text-right" : ""}`}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {r.bySite.map((s) => (
              <tr key={s.siteId} className="border-b border-hairline last:border-0">
                <td className="py-1.5 pr-3 text-ink">{s.siteName}</td>
                {r.columns.map((c) => <td key={c.key} className="py-1.5 pr-3 text-right tabular">{s[c.key] ?? 0}</td>)}
                <td className="py-1.5 pr-3 text-right font-semibold tabular">{s.open}</td>
                <td className="py-1.5 pr-3 text-right tabular">{s.medianDays === null ? "—" : `${s.medianDays}${s.movedIn ? ` (${s.movedIn})` : ""}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ── One applicant ────────────────────────────────────────────────────────

type Mode = null | "edit" | "move" | "close" | "accept";

export function ApplicantDialog({
  a, meta, sites, manage, onClose, onMoveIn,
}: {
  a: Applicant;
  meta?: ApplicantsMeta;
  sites: SiteChoice[];
  manage: boolean;
  onClose: () => void;
  /** date: the day to start the move-in from (their planned move-in), when known. */
  onMoveIn: (resident: Tenant, date?: string | null) => void;
}) {
  const [mode, setMode] = useState<Mode>(null);
  const accepted = a.stage === "accepted";
  const closed = !a.open && !accepted;
  const canAccept = (meta?.acceptFrom ?? []).includes(a.stage);
  const waiting = accepted && a.resident?.status === "active" && !a.resident.movedIn;
  const householdSite = Boolean(sites.find((s) => s.id === a.siteId)?.households);

  if (mode === "edit") return <DetailsDialog a={a} sites={sites} meta={meta} onClose={() => setMode(null)} />;
  if (mode === "move" || mode === "close") return <StageDialog a={a} meta={meta} closing={mode === "close"} onClose={() => setMode(null)} />;
  if (mode === "accept") return <AcceptDialog a={a} onClose={() => setMode(null)} onMoveIn={onMoveIn} />;

  const answers = answersOf(a);
  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={a.displayName}
      footer={
        manage ? (
          // Up to four buttons: two by two on a phone.
          <div className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto md:justify-end">
            {!accepted && <Button variant="secondary" onClick={() => setMode("edit")} className={footBtn}>Edit</Button>}
            {a.open && !accepted && <Button variant="outlineDanger" onClick={() => setMode("close")} className={footBtn}>Close…</Button>}
            {!accepted && <Button variant="secondary" onClick={() => setMode("move")} className={footBtn}>{closed ? "Reopen…" : "Move to…"}</Button>}
            {a.open && !accepted && (
              <Button onClick={() => setMode("accept")} disabled={!canAccept} title={canAccept ? undefined : "Mark them eligible first"} className={footBtn}>Accept</Button>
            )}
            {waiting && a.resident && <Button onClick={() => onMoveIn(asResident(a.resident!), a.moveInPlanned)} className={cn(footBtn, "col-span-2")}>Move in</Button>}
          </div>
        ) : undefined
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-2 text-label">
          <span className={cn("rounded-pill px-2 py-0.5 text-micro font-bold", a.open ? "bg-navsel text-accent dark:text-white" : accepted ? "bg-status-greenBg text-status-greenText" : "bg-status-redBg text-status-redText")}>
            {a.open ? (accepted ? "Accepted, waiting to move in" : a.stageLabel) : a.outcome}
          </span>
          <span className="text-muted">
            since {fmtDay(accepted && a.resident?.movedIn ? a.resident.moveInDate : a.stageDate)}
            {a.outcomeReason ? ` · ${a.outcomeReason}` : ""}
            {a.stage === "viewing_scheduled" && a.viewingDate ? ` · viewing ${fmtDay(a.viewingDate)}` : ""}
          </span>
        </div>
        {a.resident && (
          <p className="text-label">
            On the roster as <Link to={`/tenants/${a.resident.id}`} className="font-semibold text-accent hover:underline">{a.resident.displayName}</Link>
            {a.resident.status !== "active" ? " (removed)" : a.resident.movedIn ? `, moved in ${fmtDay(a.resident.moveInDate)}` : ", not moved in yet"}.
          </p>
        )}
        {!manage && a.open && !accepted && <p className="text-micro text-muted">Only people who manage the roster move applicants along.</p>}
        {(a.open || a.contacts.length > 0) && <Tracking a={a} meta={meta} manage={manage} />}
        {(a.household.length > 0 || (householdSite && a.open && !accepted)) && <Household a={a} edit={manage && householdSite && a.open && !accepted} />}
        {(a.open || a.documents.items.some((i) => i.status !== "missing")) && <Documents a={a} meta={meta} manage={manage} />}
        <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label">
          <dt className="text-muted">Site</dt>
          <dd className="min-w-0 break-words text-ink">{a.siteName ?? "—"}</dd>
        </dl>
        <ApplicationView sections={meta?.form ?? []} answers={answers} age={a.age} ssn={a.ssn ? <SsnValue masked={a.ssn.masked} canSeeSsn={Boolean(meta?.canSeeSsn)} reveal={() => applicantsApi.revealSsn(a.id)} /> : null} />
        <div>
          <p className="kicker mb-1.5">History</p>
          <ol className="grid gap-2 border-l border-hairline pl-3">
            {a.history.map((h) => (
              <li key={h.id} className="text-label">
                <span className="font-semibold text-ink">{h.label}</span>
                <span className="text-muted"> · {fmtDay(h.date)} · {h.byName}</span>
                {(h.viewingDate || h.reason || h.note || (h.kind === "plan" && h.detail)) && (
                  <span className="block text-micro text-muted">
                    {[h.viewingDate ? `Viewing ${fmtDay(h.viewingDate)}` : null, h.kind === "plan" && h.detail ? `For ${fmtDay(h.detail)}` : null, h.reason, h.note]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </ResponsiveDialog>
  );
}

/** At the end of a long form: brought into view, or a phone would never show it. */
function ErrorLine({ error }: { error: string | null }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error]);
  return error ? <p ref={ref} role="alert" className="rounded-input bg-status-redBg px-3 py-2 text-label text-status-redText">{error}</p> : null;
}

/** What an application holds, as the questions name it: its own fields and its intake answers together. */
function answersOf(a?: Applicant): IntakeDraft {
  const draft: IntakeDraft = {};
  for (const [k, v] of Object.entries(a?.client ?? {})) draft[k] = typeof v === "number" ? String(v) : (v as IntakeValue);
  const own: Record<string, string | null | undefined> = {
    firstName: a?.firstName,
    middleName: a?.middleName,
    lastName: a?.lastName,
    preferredName: a?.preferredName,
    dateOfBirth: a?.dateOfBirth,
    phone: a?.phone,
    email: a?.email,
    program: a?.program,
    referralSource: a?.referralSource,
    referralAgency: a?.referralAgency,
    // A new referral came in today, unless they say otherwise.
    referralDate: a ? a.referralDate : todayLocal(),
    eligibilityNotes: a?.eligibilityNotes,
  };
  for (const [k, v] of Object.entries(own)) if (v) draft[k] = v;
  return draft;
}

const blankAnswer = (v: IntakeValue | undefined) => v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** An application read back: each section with an answer, its answered questions under it. `ssn`: the number on file, masked, as it's shown. */
function ApplicationView({ sections, answers, age, ssn }: { sections: IntakeSection[]; answers: IntakeDraft; age: number | null; ssn: React.ReactNode }) {
  const shown = sections
    .map((s) => ({ s, fields: s.fields.filter((f) => (f.type === "ssn" ? Boolean(ssn) : intakeApplies(f, answers) && !blankAnswer(answers[f.key]))) }))
    .filter((x) => x.fields.length > 0);
  if (!shown.length) return null;
  return (
    <div className="grid gap-4">
      {shown.map(({ s, fields }) => (
        <section key={s.key}>
          <p className="kicker mb-1.5">{s.title}</p>
          <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label">
            {fields.map((f) => (
              <div key={f.key} className="contents">
                <dt className="text-muted">{f.label}</dt>
                <dd className="min-w-0 whitespace-pre-line break-words text-ink">{f.type === "ssn" ? ssn : answerText(f, answers[f.key], age)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

function answerText(f: IntakeField, v: IntakeValue | undefined, age: number | null): string {
  if (f.type === "contacts" && Array.isArray(v)) {
    return (v as ContactRow[])
      .map((c) => [c.relationship ? `${c.name} (${c.relationship})` : c.name, c.phone, c.email].filter(Boolean).join(" · "))
      .join("\n");
  }
  if (Array.isArray(v)) return (v as string[]).join(", ");
  if (typeof v !== "string") return "";
  if (f.type === "date") return f.column === "dateOfBirth" && age !== null ? `${fmtDay(v)} (${age})` : fmtDay(v);
  return v;
}

const FORM_ID = "applicant-form";

/**
 * Add an applicant, or change one's application: everything PlanStreet's intake
 * asked, a section at a time, laid out like a shelter's Add resident (the same
 * questions, components/roster/ShelterIntake.tsx). The site, full name and date
 * of birth are needed to start; the rest fills in as the application goes, and all of it
 * goes to their client information when they're accepted. On a computer a list of
 * the sections sits beside the form, showing how much of each is answered.
 */
export function DetailsDialog({ a, sites, meta, onClose, onSaved }: { a?: Applicant; sites: SiteChoice[]; meta?: ApplicantsMeta; onClose: () => void; onSaved?: (a: Applicant) => void }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const startSite = a ? sites.find((s) => s.id === a.siteId)?.code ?? "" : sites.length === 1 ? sites[0].code : "";
  const [site, setSite] = useState(startSite);
  const [answers, setAnswers] = useState<IntakeDraft>(() => answersOf(a));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sitePrograms = useMemo(() => (meta?.programs ?? []).filter((p) => p.site === site).map((p) => p.value), [meta, site]);
  // A program belongs to a building: changing the site drops one that isn't the new site's.
  useEffect(() => {
    const p = answers.program;
    if (typeof p === "string" && !sitePrograms.includes(p)) setAnswers((x) => ({ ...x, program: undefined }));
  }, [sitePrograms]); // eslint-disable-line react-hooks/exhaustive-deps
  // The program question offers the site's programs (and isn't asked where the site has none).
  const sections = useMemo(
    () => (meta?.form ?? []).map((s) => ({ ...s, fields: s.fields.flatMap((f) => (f.programs ? (sitePrograms.length ? [{ ...f, options: sitePrograms }] : []) : [f])) })),
    [meta, sitePrograms]
  );
  const progress = sections.map((s) => {
    const asked = s.fields.filter((f) => intakeApplies(f, answers));
    return { section: s, asked: asked.length, answered: asked.filter((f) => (f.type === "ssn" && a?.ssn) || !blankAnswer(answers[f.key])).length };
  });

  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const n = Object.keys(found).length;
    setError(n === 1 ? "One question needs an answer or a fix." : `${n} questions need an answer or a fix.`);
    window.setTimeout(() => {
      const first = [...document.querySelectorAll<HTMLElement>("[data-intake-key]")].find((el) => found[el.dataset.intakeKey!]);
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 0);
  }

  async function save() {
    if (!site) return setError("Pick a site.");
    const found = intakeProblems(sections, answers, { ssnOnFile: Boolean(a?.ssn) });
    if (Object.keys(found).length) return showErrors(found);
    // The application's own fields at the top; the intake's answers under client (a blank clears one).
    const body: Record<string, unknown> = {};
    const client: Record<string, unknown> = {};
    for (const s of sections) {
      for (const f of s.fields) {
        const v = intakeApplies(f, answers) ? intakeOut(f, answers[f.key]) : null;
        // The SSN is sent only when one is typed: left empty keeps the number on file.
        if (f.type === "ssn") {
          if (v) body.ssn = v;
        } else if (f.own) body[f.key] = v ?? (f.key === "lastName" ? "" : null);
        else client[f.key] = v;
      }
    }
    // A site with no programs doesn't ask for one: clear any left from before.
    if (!("program" in body)) body.program = null;
    body.client = client;
    setBusy(true);
    setError(null);
    try {
      const details = body as unknown as ApplicantDetails;
      const saved = a ? await applicantsApi.update(a.id, { ...details, version: a.version, site }) : await applicantsApi.add({ ...details, site });
      await refresh();
      toast(a ? "Saved." : `Added ${saved.displayName}.`);
      onClose();
      onSaved?.(saved);
    } catch (e) {
      setError(errorMessage(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }

  const siteChoice =
    sites.length > 1 ? (
      <Field label={<>Site<span className="text-status-redText" aria-hidden> *</span></>}>
        <Select
          value={site}
          onChange={(e) => setSite(e.target.value)}
          placeholder="Pick a site"
          className={cn(big, "font-semibold sm:max-w-sm md:min-h-9")}
          options={sites.map((s) => ({ value: s.code, label: s.name }))}
        />
      </Field>
    ) : undefined;

  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={a ? `Edit ${a.displayName}` : "Add an applicant"}
      dialogClassName="w-[min(1040px,calc(100vw-2rem))]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy} className={footBtn}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy || !meta} className={footBtn}>{busy ? "Saving…" : a ? "Save" : "Add"}</Button>
        </>
      }
    >
      {!meta ? (
        <LoadingState />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-6"
        >
          <nav aria-label="Application sections" className="hidden md:block">
            <ol className="sticky top-0 space-y-0.5">
              {progress.map(({ section: s, asked, answered }) => (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => document.getElementById(`${FORM_ID}-${s.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                    className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-label text-ink hover:bg-navsel/60"
                  >
                    {asked > 0 && answered === asked ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-label="All answered" />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    )}
                    <span className={cn("min-w-0 flex-1 truncate", asked > 0 && answered === asked ? "font-semibold" : "font-medium")}>{s.title}</span>
                    {answered < asked && (
                      <span className="text-micro tabular text-muted" title={`${answered} of ${asked} answered`}>
                        {answered}/{asked}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className="min-w-0 space-y-4">
            <p className="text-label text-muted">
              The site, their full name and date of birth are needed to start; fill in the rest as the application goes. All of it goes to their client
              information when they&apos;re accepted.
              {!meta.canSeeClient && " Emergency contacts, demographics, veteran status and the Social Security Number are client information: people who can see client information fill those in."}
            </p>
            <IntakeQuestions
              sections={sections}
              values={answers}
              onChange={(k, v) => {
                setAnswers((x) => ({ ...x, [k]: v }));
                setErrors((e) => (e[k] ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
              }}
              errors={errors}
              ssnOnFile={a?.ssn?.masked ?? null}
              idPrefix={FORM_ID}
              extra={siteChoice ? { person: siteChoice } : undefined}
            />
            <ErrorLine error={error} />
          </div>
          <button type="submit" hidden />
        </form>
      )}
    </ResponsiveDialog>
  );
}

function StageChips({ options, value, onChange, label }: { options: { key: string; label: string; hint?: string }[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={value === o.key}
          title={o.hint}
          onClick={() => onChange(o.key)}
          className={cn(
            "min-h-[40px] rounded-pill border px-3.5 text-left text-label font-semibold transition-colors",
            value === o.key ? "border-navy bg-navsel text-accent dark:text-white" : "border-hairline text-ink hover:bg-rowhover"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── Tracking: waiting on, case lead, planned move-in, tries at reaching them ──

const NOT_WAITING = "";

/**
 * What's holding an open applicant up, who's working them, when they're due to
 * move in, and the tries at reaching them. Each change saves at once (the
 * history keeps it); people who don't manage the roster read it.
 */
function Tracking({ a, meta, manage }: { a: Applicant; meta?: ApplicantsMeta; manage: boolean }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const accepted = a.stage === "accepted";
  const { data: staff } = useApplicantLeadChoices(a.id, manage && a.open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planned, setPlanned] = useState(a.moveInPlanned ?? "");
  const [logging, setLogging] = useState(false);
  useEffect(() => setPlanned(a.moveInPlanned ?? ""), [a.moveInPlanned]);

  async function run(what: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await what();
      await refresh();
      toast(done);
    } catch (e) {
      setError(errorMessage(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }

  const waitingOptions = [{ key: NOT_WAITING, label: "Nothing" }, ...(meta?.waitingOn ?? [])];
  const leadOptions = [...(staff ?? [])];
  // Someone no longer on the list (moved sites, account removed) still shows as the lead.
  if (a.caseLead && !leadOptions.some((u) => u.id === a.caseLead!.id)) leadOptions.unshift({ id: a.caseLead.id, name: a.caseLead.name, title: null });

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-card border border-hairline p-3">
      {a.open && (
        <>
          <div className="grid gap-1.5">
            <p className="text-label font-semibold text-ink">
              Waiting on
              {a.waitingOn && a.waitingSince && (
                <span className="font-normal text-muted">
                  {" "}· since {fmtDay(a.waitingSince)} ({a.waitingDays === 0 ? "today" : `${a.waitingDays} ${a.waitingDays === 1 ? "day" : "days"}`})
                </span>
              )}
            </p>
            {manage ? (
              <StageChips
                label="Waiting on"
                options={waitingOptions}
                value={a.waitingOn ?? NOT_WAITING}
                onChange={(v) => {
                  if (busy || v === (a.waitingOn ?? NOT_WAITING)) return;
                  void run(
                    () => applicantsApi.waiting(a.id, { version: a.version, waitingOn: v || null }),
                    v ? `Waiting on ${(meta?.waitingOn.find((w) => w.key === v)?.label ?? v).toLowerCase()}.` : "No longer waiting."
                  );
                }}
              />
            ) : (
              <p className="text-label text-ink">{a.waitingLabel ?? "Nothing"}</p>
            )}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            <Field label="Case lead">
              {manage ? (
                <Select
                  value={a.caseLead?.id ?? ""}
                  disabled={busy}
                  onChange={(e) => {
                    const v = e.target.value || null;
                    const name = leadOptions.find((u) => u.id === v)?.name;
                    void run(() => applicantsApi.caseLead(a.id, { version: a.version, caseLead: v }), v ? `${name} is their case lead.` : "Case lead removed.");
                  }}
                  placeholder="Nobody yet"
                  className={big}
                  options={leadOptions.map((u) => ({ value: u.id, label: u.title ? `${u.name} · ${u.title}` : u.name }))}
                />
              ) : (
                <p className="text-label text-ink">{a.caseLead?.name ?? "Nobody yet"}</p>
              )}
            </Field>
            {accepted && (
              <Field label="Planned move-in">
                {manage ? (
                  <div className="flex gap-2">
                    <Input type="date" value={planned} onChange={(e) => setPlanned(e.target.value)} className={cn(big, "min-w-0 flex-1")} aria-label="Planned move-in" />
                    {planned !== (a.moveInPlanned ?? "") ? (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void run(() => applicantsApi.planMoveIn(a.id, { version: a.version, date: planned || null }), planned ? `Move-in planned for ${fmtDay(planned)}.` : "Planned move-in cleared.")}
                        className={big}
                      >
                        Save
                      </Button>
                    ) : (
                      a.moveInPlanned && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void run(() => applicantsApi.planMoveIn(a.id, { version: a.version, date: null }), "Planned move-in cleared.")}
                          className={big}
                        >
                          Clear
                        </Button>
                      )
                    )}
                  </div>
                ) : (
                  <p className="text-label text-ink">{a.moveInPlanned ? fmtDay(a.moveInPlanned) : "Not set"}</p>
                )}
              </Field>
            )}
          </div>
        </>
      )}

      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-label font-semibold text-ink">
            Tries at reaching them
            {a.contacts.length > 0 && <span className="font-normal text-muted"> · {a.contacts.length}</span>}
          </p>
          {manage && a.open && !logging && (
            <Button variant="secondary" size="sm" onClick={() => setLogging(true)}>
              <Plus className="h-3.5 w-3.5" /> Log a try
            </Button>
          )}
        </div>
        {logging && <LogContact a={a} meta={meta} onDone={() => setLogging(false)} />}
        {a.contacts.length === 0 ? (
          !logging && <p className="text-micro text-muted">None logged yet.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {a.contacts.map((c) => (
              <li key={c.id} className="flex items-start gap-2 py-1.5">
                <span className="min-w-0 flex-1 text-label">
                  <span className="font-semibold text-ink">{c.result}</span>
                  <span className="text-muted"> · {c.method} · {fmtDay(c.date)} · {c.byName}</span>
                  {c.note && <span className="block whitespace-pre-line break-words text-micro text-muted">{c.note}</span>}
                </span>
                {manage && a.open && (
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={`Remove the ${fmtDay(c.date)} try`}
                    title="Remove (logged by mistake)"
                    onClick={() => void run(() => applicantsApi.removeContact(a.id, c.id), "Removed.")}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ErrorLine error={error} />
    </section>
  );
}

/** One try at reaching them: when, how, what happened, and a note. */
function LogContact({ a, meta, onDone }: { a: Applicant; meta?: ApplicantsMeta; onDone: () => void }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const [date, setDate] = useState(todayLocal());
  const [method, setMethod] = useState("");
  const [result, setResult] = useState("");
  const [note, setNote] = useState("");
  const [stopWaiting, setStopWaiting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reached = result === "Reached them" && a.waitingOn === "contact";

  async function save() {
    if (!method) return setError("Pick how you tried.");
    if (!result) return setError("Pick what happened.");
    setBusy(true);
    setError(null);
    try {
      await applicantsApi.logContact(a.id, { date, method, result, note: note.trim() || null, stopWaiting: reached && stopWaiting });
      await refresh();
      toast("Logged.");
      onDone();
    } catch (e) {
      setError(errorMessage(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 rounded-input bg-subtle p-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Field label="When">
          <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className={big} />
        </Field>
        <Field label="How">
          <Select value={method} onChange={(e) => setMethod(e.target.value)} placeholder="Pick one" className={big} options={(meta?.contactMethods ?? []).map((m) => ({ value: m, label: m }))} />
        </Field>
      </div>
      <div className="grid gap-1.5">
        <p className="text-label font-semibold text-ink">What happened</p>
        <StageChips label="What happened" options={(meta?.contactResults ?? []).map((r) => ({ key: r, label: r }))} value={result} onChange={setResult} />
      </div>
      {reached && (
        <label className="flex items-center gap-2 text-label text-ink">
          <Checkbox checked={stopWaiting} onCheckedChange={(v) => setStopWaiting(v === true)} />
          No longer waiting on contact
        </label>
      )}
      <Field label="Note">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Optional" />
      </Field>
      <ErrorLine error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone} disabled={busy}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Log it"}</Button>
      </div>
    </div>
  );
}

/** Move along (or back), reopen, or close with a reason. */
function StageDialog({ a, meta, closing, onClose }: { a: Applicant; meta?: ApplicantsMeta; closing: boolean; onClose: () => void }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const options = (meta?.stages ?? []).filter((s) => (closing ? s.group === "closed" : s.group === "open" && (s.key !== a.stage || s.key === "viewing_scheduled")));
  const [stage, setStage] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [viewingDate, setViewingDate] = useState(a.viewingDate ?? "");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasons = closing && stage ? meta?.closeReasons[stage] ?? [] : [];
  const hint = meta?.stages.find((s) => s.key === stage)?.hint;

  async function save() {
    if (!stage) return setError(closing ? "Pick how it ended." : "Pick a stage.");
    if (stage === "viewing_scheduled" && !viewingDate) return setError("Pick the day they're seeing the unit.");
    if (closing && !reason) return setError("Pick why.");
    if (reason === "Other" && !note.trim()) return setError("Say why in the note.");
    setBusy(true);
    setError(null);
    try {
      const saved = await applicantsApi.move(a.id, { version: a.version, stage, date, viewingDate: stage === "viewing_scheduled" ? viewingDate : null, reason: closing ? reason : null, note: note.trim() || null });
      await refresh();
      toast(`${saved.displayName}: ${saved.open ? saved.stageLabel : saved.outcome}.`);
      onClose();
    } catch (e) {
      setError(errorMessage(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={closing ? `Close: ${a.displayName}` : `${a.open ? "Move" : "Reopen"}: ${a.displayName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className={footBtn}>Cancel</Button>
          <Button variant={closing ? "danger" : "primary"} onClick={() => void save()} disabled={busy} className={footBtn}>{busy ? "Saving…" : closing ? "Close application" : "Save"}</Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-label text-muted">Now: {a.open ? a.stageLabel : a.outcome}, since {fmtDay(a.stageDate)}.</p>
        <StageChips options={options} value={stage} onChange={(v) => { setStage(v); setReason(""); }} label={closing ? "How it ended" : "Stage"} />
        {hint && <p className="text-micro text-muted">{hint}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="On" className="col-span-2 sm:col-span-1">
            <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className={big} />
          </Field>
          {stage === "viewing_scheduled" && (
            <Field label="Viewing on *" className="col-span-2 sm:col-span-1">
              <Input type="date" value={viewingDate} onChange={(e) => setViewingDate(e.target.value)} className={big} />
            </Field>
          )}
          {closing && stage && (
            <Field label="Why *" className="col-span-2 sm:col-span-1">
              <Select value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Pick a reason" className={big} options={reasons.map((r) => ({ value: r, label: r }))} />
            </Field>
          )}
        </div>
        <Field label={reason === "Other" ? "Note *" : "Note"}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} />
        </Field>
        <ErrorLine error={error} />
      </div>
    </ResponsiveDialog>
  );
}

/** Accept: onto the roster, not moved in yet; then offer Move in. */
function AcceptDialog({ a, onClose, onMoveIn }: { a: Applicant; onClose: () => void; onMoveIn: (resident: Tenant, date?: string | null) => void }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const [date, setDate] = useState(todayLocal());
  const [planned, setPlanned] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resident, setResident] = useState<Tenant | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await applicantsApi.accept(a.id, { version: a.version, date, note: note.trim() || null, moveInPlanned: planned || null });
      await refresh();
      toast(r.household.added ? `${a.displayName} and ${r.household.added} household ${r.household.added === 1 ? "member are" : "members are"} on the roster.` : `${a.displayName} is on the roster.`);
      if (r.household.missed.length) toast(`Couldn't add ${r.household.missed.join(", ")}: add them on the roster by hand.`, "error");
      setResident(r.resident);
    } catch (e) {
      setError(errorMessage(e, "Could not accept them."));
    } finally {
      setBusy(false);
    }
  }
  if (resident) {
    return (
      <ResponsiveDialog
        open
        onOpenChange={(o) => !o && onClose()}
        title="Accepted"
        footer={
          <>
            <Button variant="secondary" onClick={onClose} className={footBtn}>Not yet</Button>
            <Button onClick={() => onMoveIn(resident, planned || null)} className={footBtn}>Move in now</Button>
          </>
        }
      >
        <p className="text-body text-ink">
          {a.displayName} is on {a.siteName}'s roster, not moved in yet. Move them into a unit now, or later from the roster or this page.
        </p>
      </ResponsiveDialog>
    );
  }
  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Accept ${a.displayName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className={footBtn}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy} className={footBtn}>{busy ? "Accepting…" : "Accept"}</Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-body text-ink">
          They go on {a.siteName}'s roster as not moved in yet. Everything on their application except the eligibility notes is copied into their client information.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Accepted on">
            <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className={big} />
          </Field>
          <Field label="Planned move-in" hint="If you know it. You can set it later.">
            <Input type="date" value={planned} min={date} onChange={(e) => setPlanned(e.target.value)} className={big} />
          </Field>
        </div>
        {a.caseLead && <p className="text-label text-muted">{a.caseLead.name} carries over as their case lead.</p>}
        {a.documents.items.some((i) => i.fileCount > 0) && (
          <p className="text-label text-muted">Their documents go on their record.</p>
        )}
        {a.household.length > 0 && (
          <p className="text-label text-muted">
            Their household goes on the roster with them, as household members: {a.household.map((m) => `${m.displayName} (${shortRelation(m.relation)?.toLowerCase()})`).join(", ")}.
          </p>
        )}
        <Field label="Note">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} />
        </Field>
        <ErrorLine error={error} />
      </div>
    </ResponsiveDialog>
  );
}

// ── Household ────────────────────────────────────────────────────────────

type MemberDraft = { firstName: string; lastName: string; dateOfBirth: string; relation: string };
const toDraft = (m: ApplicantMember): MemberDraft => ({ firstName: m.firstName, lastName: m.lastName, dateOfBirth: m.dateOfBirth ?? "", relation: m.relation });

/**
 * Who's applying with them, at a household site. On Accept each goes on the
 * roster linked to the applicant as head of household, and they move in together.
 * Changed here until they're accepted; on the roster after.
 */
function Household({ a, edit }: { a: Applicant; edit: boolean }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const { data: rmeta } = useResidencyMeta(edit);
  const [rows, setRows] = useState<MemberDraft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const relations = (rmeta?.relations ?? []).filter((r) => r !== rmeta?.head).map((r) => ({ value: r, label: shortRelation(r) ?? r }));
  const set = (i: number, k: keyof MemberDraft, v: string) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  async function save() {
    if (!rows) return;
    const list = rows.filter((r) => r.firstName.trim() || r.lastName.trim() || r.dateOfBirth || r.relation);
    const missing = list.findIndex((r) => !r.firstName.trim() || !r.relation);
    if (missing >= 0) return setError(`Household member ${missing + 1}: enter a first name and how they're related to ${a.displayName}.`);
    setBusy(true);
    setError(null);
    try {
      await applicantsApi.household(a.id, {
        version: a.version,
        members: list.map((r) => ({ firstName: r.firstName.trim(), lastName: r.lastName.trim(), dateOfBirth: r.dateOfBirth || null, relation: r.relation })),
      });
      await refresh();
      toast(list.length ? `Household saved: ${list.length + 1} people.` : `${a.displayName} is applying on their own.`);
      setRows(null);
    } catch (e) {
      setError(errorMessage(e, "Could not save the household."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-card border border-hairline p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-label font-semibold text-ink">
          Household
          <span className="font-normal text-muted"> · {a.household.length ? `${a.household.length + 1} people` : "applying on their own"}</span>
        </p>
        {edit && !rows && (
          <Button size="sm" variant="secondary" onClick={() => setRows(a.household.length ? a.household.map(toDraft) : [{ firstName: "", lastName: "", dateOfBirth: "", relation: "" }])}>
            {a.household.length ? "Change" : "Add people"}
          </Button>
        )}
      </div>
      {rows ? (
        <>
          <p className="text-micro text-muted">{a.displayName} is head of household. Everyone here goes on the roster with them when they're accepted.</p>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-input bg-subtle p-2">
              <div className="col-span-2 flex items-center justify-between">
                <span className="text-micro font-semibold text-muted">Household member {i + 1}</span>
                <Button variant="ghost" size="sm" onClick={() => setRows((rs) => rs!.filter((_, j) => j !== i))} aria-label={`Remove household member ${i + 1}`} className="h-7 px-2">
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
              <Input value={r.firstName} onChange={(e) => set(i, "firstName", e.target.value)} placeholder="First name" aria-label={`Household member ${i + 1} first name`} maxLength={80} className={big} />
              <Input value={r.lastName} onChange={(e) => set(i, "lastName", e.target.value)} placeholder="Last name" aria-label={`Household member ${i + 1} last name`} maxLength={80} className={big} />
              <Input type="date" value={r.dateOfBirth} max={todayLocal()} onChange={(e) => set(i, "dateOfBirth", e.target.value)} aria-label={`Household member ${i + 1} date of birth`} className={big} />
              <Select value={r.relation} onChange={(e) => set(i, "relation", e.target.value)} placeholder="Relation" options={relations} aria-label={`Household member ${i + 1} relation`} className={big} />
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setRows((rs) => [...rs!, { firstName: "", lastName: "", dateOfBirth: "", relation: "" }])} disabled={rows.length >= 12}>
              <Plus className="h-3.5 w-3.5" /> Add someone
            </Button>
            <span className="flex-1" />
            <Button size="sm" variant="secondary" onClick={() => { setRows(null); setError(null); }} disabled={busy}>Cancel</Button>
            <Button size="sm" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save household"}</Button>
          </div>
        </>
      ) : (
        a.household.length > 0 && (
          <ul className="grid gap-1 text-label">
            {a.household.map((m) => (
              <li key={m.id} className="flex flex-wrap gap-x-2">
                {m.residentId ? (
                  <Link to={`/tenants/${m.residentId}`} className="font-semibold text-accent hover:underline">{m.displayName}</Link>
                ) : (
                  <span className="font-semibold text-ink">{m.displayName}</span>
                )}
                <span className="text-muted">
                  {shortRelation(m.relation)}
                  {m.age !== null ? ` · ${m.age}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )
      )}
      <ErrorLine error={error} />
    </section>
  );
}

// ── Documents ────────────────────────────────────────────────────────────

const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/**
 * What's needed before move-in (backend APPLICANT_DOCUMENTS): each item received
 * (a file, or marked as seen), not needed, or missing. Files are added while
 * they're applying, by people who can change client information, and move to
 * their record on Accept; the marks can change until they move in. People
 * without client information see the statuses, not the files.
 */
function Documents({ a, meta, manage }: { a: Applicant; meta?: ApplicantsMeta; manage: boolean }) {
  const { can } = useAuth();
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const seeFiles = can("clients.view");
  const accepted = a.stage === "accepted";
  const addFiles = manage && can("clients.edit") && a.open && !accepted;
  const canMark = manage && a.open;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const forItem = useRef<string | null>(null);
  const d = a.documents;

  async function run(what: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await what();
      await refresh();
      toast(done);
    } catch (e) {
      setError(errorMessage(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }

  function pick(item: string) {
    forItem.current = item;
    fileRef.current?.click();
  }

  const files = d.items.reduce((n, i) => n + i.fileCount, 0);
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-card border border-hairline p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label font-semibold text-ink">
          Documents
          <span className={cn("font-normal", d.missing ? "text-status-amberText" : "text-muted")}> · {d.missing ? `missing ${d.missing} of ${d.needed}` : "everything's in"}</span>
        </p>
        {manage && a.open && a.waitingOn === "documents" && d.missing === 0 && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => applicantsApi.waiting(a.id, { version: a.version, waitingOn: null }), "No longer waiting on documents.")}>
            Stop waiting on documents
          </Button>
        )}
      </div>
      {accepted && a.resident && files === 0 && (
        <p className="text-micro text-muted">
          Their files are on <Link to={`/tenants/${a.resident.id}`} className="text-accent hover:underline">their record</Link>; add any more there.
        </p>
      )}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        {d.items.map((i) => (
          <li key={i.key} className="grid grid-cols-[minmax(0,1fr)] gap-1 rounded-input bg-subtle px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {i.status === "received" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-label="Received" />
              ) : i.status === "not_needed" ? (
                <MinusCircle className="h-4 w-4 shrink-0 text-muted" aria-label="Not needed" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-status-amberText" aria-label="Missing" />
              )}
              <span className="min-w-0 flex-1">
                <span className={cn("block text-label font-semibold", i.status === "not_needed" ? "text-muted line-through" : "text-ink")}>{i.label}</span>
                <span className="block text-micro text-muted">
                  {i.fileCount
                    ? `${i.fileCount} ${i.fileCount === 1 ? "file" : "files"}`
                    : i.mark === "have"
                      ? "Seen, no copy kept here"
                      : i.status === "not_needed"
                        ? "Not needed"
                        : i.hint ?? "Missing"}
                </span>
              </span>
              {(addFiles || (canMark && i.fileCount === 0)) && (
                // Its own line on a phone, beside the name on anything wider.
                <span className="flex basis-full gap-2 pl-6 sm:basis-auto sm:pl-0">
              {addFiles && (
                <Button size="sm" variant="secondary" onClick={() => pick(i.key)} disabled={busy} aria-label={`Add a file for ${i.label}`} className="h-8">
                  <Upload className="h-3.5 w-3.5" /> File
                </Button>
              )}
              {canMark && i.fileCount === 0 && (
                <Select
                  value={i.mark ?? ""}
                  onChange={(e) => {
                    const mark = (e.target.value || null) as "have" | "not_needed" | null;
                    void run(() => applicantsApi.markDocument(a.id, { version: a.version, item: i.key, mark }), mark === "have" ? `${i.label}: seen.` : mark === "not_needed" ? `${i.label}: not needed.` : `${i.label}: missing.`);
                  }}
                  disabled={busy}
                  aria-label={`${i.label} status`}
                  placeholder="Missing"
                  options={[
                    { value: "have", label: "Seen, no copy" },
                    { value: "not_needed", label: "Not needed" },
                  ]}
                  className="h-8 flex-1 text-micro sm:w-[140px] sm:flex-none"
                />
              )}
                </span>
              )}
            </div>
            {seeFiles && i.files.length > 0 && (
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 pl-6">
                {i.files.map((f) => (
                  <li key={f.id} className="flex items-center gap-2 text-micro">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                    <a href={applicantDocumentUrl(a.id, f.id)} target="_blank" rel="noreferrer" className="min-w-0 truncate font-semibold text-accent hover:underline">{f.name}</a>
                    <span className="shrink-0 text-muted">{fileSize(f.size)} · {f.createdByName}</span>
                    {addFiles && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto h-7 px-2"
                        disabled={busy}
                        aria-label={`Remove ${f.name}`}
                        onClick={() => {
                          if (window.confirm(`Remove ${f.name} from the application?`)) void run(() => applicantsApi.removeDocument(a.id, f.id), "File removed.");
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!seeFiles && i.fileCount > 0 && <p className="pl-6 text-micro text-muted">Only people with client information open the files.</p>}
          </li>
        ))}
      </ul>
      {addFiles && <p className="text-micro text-muted">PDFs, photos or Word files, up to 20 MB. They move to their record when they're accepted.</p>}
      <input
        ref={fileRef}
        type="file"
        accept={meta?.documentAccept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const item = forItem.current;
          e.target.value = "";
          if (file && item) void run(() => uploadApplicantDocument(a.id, item, file), `Added ${file.name}.`);
        }}
      />
      <ErrorLine error={error} />
    </section>
  );
}
