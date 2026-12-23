import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Circle, ClipboardList, FileText, Plus, Trash2, Upload, UserRound } from "lucide-react";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, SearchInput, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { useToast } from "@/components/ui/toast";
import { fileSize, packetProblem, PacketPicker } from "@/components/residency/PacketPicker";
import { IntakeQuestions, intakeApplies, intakeOut, intakeProblems, type IntakeDraft } from "@/components/roster/ShelterIntake";
import { SsnValue } from "@/components/roster/ClientInfo";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { useAuth } from "@/lib/auth";
import { fmtDay, optionLabel, shortRelation, todayLocal, useResidencyFor, useResidencyMeta, useResidencyRefresh } from "@/lib/residency";
import {
  applicantDocumentUrl, applicantsApi, uploadApplicantDocument, useApplicantLeadChoices, useApplicantReport, useApplicants, useApplicantsMeta, useApplicantUnits,
  type Applicant, type ApplicantDetails, type ApplicantFile, type ApplicantMember, type ApplicantReport, type ApplicantsMeta, type ApplicantStatus, type ApplicantUnit, type PacketKey,
} from "@/lib/applicants";
import { useSearchParam } from "@/lib/useSearchParam";
import { cn, errorMessage } from "@/lib/utils";
import type { ContactRow, IntakeField, IntakeSection, IntakeValue, Site } from "@/lib/types";
import { t, tKey, tx } from "@/lib/i18n";

/**
 * Applicants (case management, under the Roster's Reports): people referred for a vacant unit at a
 * supportive site, by referral status — a board on a wide screen, a list on a phone or iPad. Each is
 * added for a unit, which fills in the program fit, with one intake packet; staff say whether they're
 * eligible, then keep the status up to date until they move in (with one lease packet), when they go on
 * the roster. Returned ones (ineligible, rejected, declined) and people who moved in are under Closed.
 * Roster managers add and move them; people with client information see them. A small report sits
 * underneath. Open ones are listed on the Roster too, and under their vacant unit: the dialogs below
 * are shared with both.
 */

const OPEN_COLUMNS = ["referred", "contacting", "viewing_scheduled", "pending_documents", "pending_funder", "move_in_scheduled"] as const;
/** Accepted onto the roster before Dec 2026 and not moved in yet: beside the ones with a move-in scheduled. */
const columnOf = (a: Applicant) => (a.stage === "accepted" ? "move_in_scheduled" : a.stage);
const STATUSES: [ApplicantStatus, string][] = [
  ["open", tKey("[applicants] Open")],
  ["closed", tKey("[applicants] Closed")],
  ["all", tKey("Everyone")],
];
const big = "min-h-[44px]";
const footBtn = "min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none";
type SiteChoice = Pick<Site, "id" | "code" | "name"> & { households?: boolean };

const statusLabel = (meta: ApplicantsMeta | undefined, key: string) => meta?.stages.find((s) => s.key === key)?.label ?? key;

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
  const [mineParam, setMine] = useSearchParam("mine");
  const mine = mineParam === "1";
  const [q, setQ] = useState("");
  const { data, isLoading } = useApplicants(param, status, on);
  const { data: meta } = useApplicantsMeta(on);
  const { data: report } = useApplicantReport(param, on);
  const manage = data?.can.manage ?? can("roster.edit");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const items = useMemo(() => {
    const query = q.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (a) =>
        (!stageParam || a.stage === stageParam) &&
        (!programParam || a.program === programParam) &&
        (!mine || a.caseLead?.id === user?.id) &&
        (!query || [a.displayName, a.firstName, a.lastName, a.unit?.label, a.referralAgency, a.phone, a.caseLead?.name].some((v) => v?.toLowerCase().includes(query)))
    );
  }, [data, stageParam, programParam, mine, user?.id, q]);
  const filtered = Boolean(q || stageParam || programParam || mine);
  const programs = (meta?.programs ?? []).filter((p) => sites.some((s) => s.code === p.site));
  const multiSite = sites.length > 1;
  const showing = items.find((a) => a.id === openId) ?? (data?.items ?? []).find((a) => a.id === openId) ?? null;
  // Withdrawn is only on older applications: offered when there are some.
  const statuses = (meta?.stages ?? []).filter((s) => s.key !== "withdrawn" || data?.items.some((a) => a.stage === "withdrawn"));

  return (
    <Page className="max-w-[1280px]">
      <PageHeader
        title={t("Applicants")}
        subtitle={t("People referred for a unit, from the referral to moving in.")}
        actions={
          <>
            <SitePicker codes={codes} onChange={setCodes} className="w-full md:w-[260px]" />
            {on && manage && (
              <Button onClick={() => setAdding(true)} className="min-h-[44px] md:min-h-0">
                <Plus className="h-4 w-4" /> {t("Add applicant")}
              </Button>
            )}
          </>
        }
      />
      {!on ? (
        <EmptyState
          title={t("No applicants here")}
          hint={
            allowed
              ? t("Applicants are for supportive sites while case management is on. Pick a supportive site.")
              : t("Applicants are for people who manage the roster or see client information.")
          }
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
                  {t(label)}
                </button>
              ))}
            </div>
            <Select
              value={stageParam ?? ""}
              onChange={(e) => setStage(e.target.value || null)}
              placeholder={t("Every status")}
              aria-label={t("Referral status")}
              className="min-h-[40px] md:w-[260px]"
              options={statuses.map((s) => ({ value: s.key, label: s.key === "accepted" ? t("Moved in") : s.label }))}
            />
            {programs.length > 0 && (
              <Select
                value={programParam ?? ""}
                onChange={(e) => setProgram(e.target.value || null)}
                placeholder={t("Every program")}
                aria-label={t("Program")}
                className="min-h-[40px] md:w-[260px]"
                options={programs.map((p) => ({ value: p.value, label: p.value }))}
              />
            )}
            <button
              type="button"
              aria-pressed={mine}
              onClick={() => setMine(mine ? null : "1")}
              className={cn(
                "inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-input border px-3 text-label font-semibold",
                mine ? "border-navy bg-navsel text-accent dark:text-white" : "border-hairline text-ink hover:bg-rowhover"
              )}
              title={t("Applicants you're the case lead for")}
            >
              <UserRound className="h-4 w-4" /> {t("Mine")}
            </button>
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search name, unit, who referred them or case lead")} wrapperClassName="min-w-0 md:min-w-[280px] md:flex-1" />
          </div>

          {isLoading || !data ? (
            <LoadingState />
          ) : items.length === 0 ? (
            <EmptyState
              title={filtered ? t("Nobody matches") : status === "closed" ? t("Nobody closed yet") : t("No open applicants")}
              hint={!filtered && status === "open" && manage ? t("Add someone when a referral comes in.") : undefined}
            />
          ) : (
            <>
              {data.truncated && <p className="mb-2 text-micro text-status-amberText">{t("Showing the first 1,000. Pick a site or a status to see the rest.")}</p>}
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
        />
      )}
    </Page>
  );
}

// ── Board and list ───────────────────────────────────────────────────────

/** Longest at their status first: they're the ones to chase. */
const byWait = (a: Applicant, b: Applicant) => b.daysInStage - a.daysInStage || a.displayName.localeCompare(b.displayName);

function Board({ items, meta, multiSite, onOpen, className }: { items: Applicant[]; meta?: ApplicantsMeta; multiSite: boolean; onOpen: (id: string) => void; className?: string }) {
  return (
    <div className={cn("mb-4 grid-cols-6 gap-2", className)}>
      {OPEN_COLUMNS.map((key) => {
        const list = items.filter((a) => columnOf(a) === key).sort(byWait);
        return (
          <div key={key} className="min-w-0 overflow-hidden rounded-card bg-subtle p-2">
            {/* The longer ones ("Accepted, pending funder approval") take two lines. */}
            <p className="mb-2 flex min-h-[2.4em] items-start justify-between gap-2 px-1 text-caption font-bold text-muted">
              <span className="min-w-0">{statusLabel(meta, key)}</span>
              <span className="tabular">{list.length}</span>
            </p>
            <div className="grid min-w-0 gap-2">
              {list.map((a) => (
                <button key={a.id} type="button" onClick={() => onOpen(a.id)} className="min-w-0 rounded-input border border-hairline bg-surface p-2.5 text-left hover:border-strongline hover:bg-rowhover">
                  <span className="block truncate text-body font-semibold text-ink">{a.displayName}</span>
                  <CardLines a={a} multiSite={multiSite} />
                </button>
              ))}
              {!list.length && <p className="px-1 py-2 text-micro text-muted">{t("Nobody")}</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const PACKET_WORDS: Record<PacketKey, string> = { intake: tKey("intake packet"), lease: tKey("lease packet") };
/** "intake packet and lease packet": the packets still to come. */
const packetList = (keys: PacketKey[]) =>
  keys.length > 1 ? t("{list} and {last}", { list: keys.slice(0, -1).map((k) => t(PACKET_WORDS[k])).join(", "), last: t(PACKET_WORDS[keys[keys.length - 1]]) }) : keys.map((k) => t(PACKET_WORDS[k])).join("");
const UNIT_PROBLEMS = { filled: tKey("filled by someone else"), retired: tKey("retired") } as const;
/** "Unit 3B · Studio", or what's wrong with it. */
const unitWords = (u: NonNullable<Applicant["unit"]>) =>
  u.problem === "filled"
    ? t("Unit {unit} was filled by someone else", { unit: u.label })
    : u.problem === "retired"
      ? t("Unit {unit} was retired", { unit: u.label })
      : [t("Unit {unit}", { unit: u.label }), u.unitType].filter(Boolean).join(" · ");

/** What a card or row says under the name. */
function CardLines({ a, multiSite }: { a: Applicant; multiSite: boolean }) {
  const stale = a.open && a.daysInStage > 30;
  return (
    <>
      {a.open &&
        (a.unit ? (
          <span className={cn("block truncate text-micro font-semibold", a.unit.problem ? "text-status-amberText" : "text-ink")}>{unitWords(a.unit)}</span>
        ) : (
          <span className="block text-micro font-semibold text-status-amberText">{t("No unit picked")}</span>
        ))}
      {(multiSite || a.program) && <span className="block truncate text-micro text-muted">{[multiSite ? a.siteName : null, a.program].filter(Boolean).join(" · ")}</span>}
      <span className="block truncate text-micro text-muted">
        {a.referralDate ? t("Referred {day}", { day: fmtDay(a.referralDate) }) : t("Referred")}
        {a.referralSource ? ` · ${a.referralSource}` : ""}
      </span>
      {a.stage === "viewing_scheduled" && a.viewingDate && <span className="block text-micro font-semibold text-ink">{t("Viewing {day}", { day: fmtDay(a.viewingDate) })}</span>}
      {a.open && a.moveInPlanned && (
        <span className={cn("block text-micro font-semibold", a.moveInPlanned < todayLocal() ? "text-status-amberText" : "text-ink")}>
          {a.moveInPlanned < todayLocal() ? t("Was due to move in {day}", { day: fmtDay(a.moveInPlanned) }) : t("Moving in {day}", { day: fmtDay(a.moveInPlanned) })}
        </span>
      )}
      {a.household.length > 0 && <span className="block truncate text-micro text-muted">{t("Household of {n}", { n: a.household.length + 1 })}</span>}
      {a.open && a.documents.missing.length > 0 && (
        <span className="block truncate text-micro font-semibold text-status-amberText">{t("Missing {packets}", { packets: packetList(a.documents.missing) })}</span>
      )}
      {a.open && a.stage === "accepted" && <span className="block truncate text-micro text-muted">{t("On the roster, not moved in")}</span>}
      {a.open && a.caseLead && <span className="block truncate text-micro text-muted">{t("Lead: {name}", { name: a.caseLead.name })}</span>}
      {a.open && a.contacts.length > 0 && (
        <span className="block truncate text-micro text-muted">
          {a.contacts.length === 1
            ? t("1 try, last {day}", { day: fmtDay(a.contacts[0].date) })
            : t("{n} tries, last {day}", { n: a.contacts.length, day: fmtDay(a.contacts[0].date) })}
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
          {a.daysInStage === 0
            ? t("Today at this status")
            : a.daysInStage === 1
              ? t("1 day at this status")
              : t("{n} days at this status", { n: a.daysInStage })}
        </span>
      )}
    </>
  );
}

/** Phones, and closed ones: a list headed by status (or outcome), with counts. */
function Grouped({ items, meta, multiSite, onOpen, className }: { items: Applicant[]; meta?: ApplicantsMeta; multiSite: boolean; onOpen: (id: string) => void; className?: string }) {
  const groups = useMemo(() => {
    const keyOf = (a: Applicant) => (a.open ? columnOf(a) : a.stage === "accepted" ? `accepted:${a.outcome}` : a.stage);
    const order = (meta?.stages ?? []).map((s) => s.key);
    const m = new Map<string, Applicant[]>();
    for (const a of items) m.set(keyOf(a), [...(m.get(keyOf(a)) ?? []), a]);
    return [...m.entries()]
      .map(([key, list]) => ({
        key,
        label: key.startsWith("accepted:") ? key.slice("accepted:".length) : statusLabel(meta, key),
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
  const scheduled = r.bySite.reduce((n, s) => n + Number(s.move_in_scheduled ?? 0), 0);
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
      <Tile label={t("Open applicants")} value={r.open} />
      <Tile label={t("Move-ins scheduled")} value={scheduled} />
      <Tile
        className="col-span-2 md:col-span-1"
        label={t("Referral to move-in")}
        value={r.referralToMoveIn.medianDays === null ? "—" : r.referralToMoveIn.medianDays === 1 ? t("1 day") : t("{n} days", { n: r.referralToMoveIn.medianDays })}
        hint={r.referralToMoveIn.count ? t("Median, {n} moved in this past year", { n: r.referralToMoveIn.count }) : t("Nobody moved in from here this past year")}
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
  const head = [t("Site"), ...r.columns.map((c) => c.label), t("[applicants] Open"), t("Days to move in")];
  return (
    <Card className="p-4">
      <p className="kicker mb-1">{t("Open applicants by site")}</p>
      <p className="mb-2 text-micro text-muted">
        {t("Days to move in: the median from referral to moving in, for people who moved in from {from} to {to}.", { from: fmtDay(r.from), to: fmtDay(r.to) })}
      </p>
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

type Mode = null | "edit" | "status" | "return" | "ineligible" | "movein";

export function ApplicantDialog({ a, meta, sites, manage, onClose, start = null }: {
  a: Applicant;
  meta?: ApplicantsMeta;
  sites: SiteChoice[];
  manage: boolean;
  onClose: () => void;
  /** Straight to moving them in (the Roster's Move in button). */
  start?: "movein" | null;
}) {
  const [mode, setMode] = useState<Mode>(start);
  // On the roster: moved in, or (accepted before Dec 2026) still to.
  const accepted = a.stage === "accepted";
  const closed = !a.open && !accepted;
  const deciding = a.stage === "referred";
  const canMoveIn = a.open && !deciding && a.stage !== "contacting";
  const householdSite = Boolean(sites.find((s) => s.id === a.siteId)?.households);

  if (mode === "edit") return <DetailsDialog a={a} sites={sites} meta={meta} onClose={() => setMode(null)} />;
  if (mode === "status" || mode === "return" || mode === "ineligible")
    return <StatusDialog a={a} meta={meta} returning={mode !== "status"} start={mode === "ineligible" ? "ineligible" : ""} onClose={() => setMode(null)} />;
  if (mode === "movein") return <ApplicantMoveIn a={a} meta={meta} onClose={() => (start ? onClose() : setMode(null))} onDone={onClose} />;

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
            {!accepted && <Button variant="secondary" onClick={() => setMode("edit")} className={footBtn}>{t("Edit")}</Button>}
            {a.open && !accepted && <Button variant="outlineDanger" onClick={() => setMode("return")} className={footBtn}>{t("Return referral…")}</Button>}
            {!accepted && !deciding && <Button variant={canMoveIn || closed ? "secondary" : "primary"} onClick={() => setMode("status")} className={footBtn}>{closed ? t("Reopen…") : t("Update status…")}</Button>}
            {canMoveIn && <Button onClick={() => setMode("movein")} className={cn(footBtn, accepted && "col-span-2")}>{t("Move in…")}</Button>}
          </div>
        ) : undefined
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-2 text-label">
          <span className={cn("rounded-pill px-2 py-0.5 text-micro font-bold", a.open ? "bg-navsel text-accent dark:text-white" : accepted ? "bg-status-greenBg text-status-greenText" : "bg-status-redBg text-status-redText")}>
            {a.open ? (accepted ? t("On the roster, not moved in") : a.stageLabel) : a.outcome}
          </span>
          <span className="text-muted">
            {t("since {day}", { day: fmtDay(accepted && a.resident?.movedIn ? a.resident.moveInDate : a.stageDate) })}
            {a.outcomeReason ? ` · ${a.outcomeReason}` : ""}
            {a.stage === "viewing_scheduled" && a.viewingDate ? ` · ${t("viewing {day}", { day: fmtDay(a.viewingDate) })}` : ""}
            {a.stage === "move_in_scheduled" && a.moveInPlanned ? ` · ${t("moving in {day}", { day: fmtDay(a.moveInPlanned) })}` : ""}
          </span>
        </div>
        {a.resident && (
          <p className="text-label">
            {(() => {
              const name = <Link key="name" to={`/tenants/${a.resident.id}`} className="font-semibold text-accent hover:underline">{a.resident.displayName}</Link>;
              return a.resident.status !== "active"
                ? tx("On the roster as {name} (discharged).", { name })
                : a.resident.movedIn
                  ? tx("On the roster as {name}, moved in {day}.", { name, day: fmtDay(a.resident.moveInDate) })
                  : tx("On the roster as {name}, not moved in yet.", { name });
            })()}
          </p>
        )}
        {!manage && a.open && !accepted && <p className="text-micro text-muted">{t("Only people who manage the roster move applicants along.")}</p>}
        {a.unit?.problem && (
          <p className="rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
            {unitWords(a.unit)}. {manage ? t("Edit the application to pick another unit, or return the referral.") : t("They need another unit.")}
          </p>
        )}
        {manage && deciding && a.documents.missing.includes("intake") && (
          <p className="rounded-input bg-navsel/50 px-3 py-2 text-label text-ink">{t("Upload their intake packet below, then say whether they're eligible.")}</p>
        )}
        {manage && deciding && !a.documents.missing.includes("intake") && (
          <section className="flex flex-wrap items-center gap-3 rounded-card border border-navy/40 bg-navsel/50 p-3" aria-label={t("Eligibility")}>
            <span className="min-w-0 flex-1 basis-[14rem]">
              <span className="block text-body font-semibold text-ink">{t("Is {name} eligible?", { name: a.displayName })}</span>
              <span className="block text-micro text-muted">{t("Go by their intake packet. Yes sets their referral status; No returns the referral with a reason.")}</span>
            </span>
            <span className="flex gap-2">
              <Button variant="secondary" onClick={() => setMode("ineligible")} className="min-h-[44px] min-w-[72px] md:min-h-9">{t("No")}</Button>
              <Button onClick={() => setMode("status")} className="min-h-[44px] min-w-[72px] md:min-h-9">{t("Yes")}</Button>
            </span>
          </section>
        )}
        {(a.open || a.contacts.length > 0) && <Tracking a={a} meta={meta} manage={manage} />}
        {(a.household.length > 0 || (householdSite && a.open && !accepted)) && <Household a={a} edit={manage && householdSite && a.open && !accepted} />}
        {(a.open || a.documents.earlier.length > 0 || a.documents.items.some((i) => i.status === "received")) && <Documents a={a} meta={meta} manage={manage} />}
        <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label">
          <dt className="text-muted">{t("Site")}</dt>
          <dd className="min-w-0 break-words text-ink">{a.siteName ?? "—"}</dd>
          <dt className="text-muted">{t("Unit")}</dt>
          <dd className="min-w-0 break-words text-ink">
            {a.unit
              ? [a.unit.label, a.unit.unitType, optionLabel(a.unit.status), a.unit.readyOn && a.open ? t("ready about {day}", { day: fmtDay(a.unit.readyOn) }) : null].filter(Boolean).join(" · ")
              : "—"}
          </dd>
        </dl>
        <ApplicationView sections={meta?.form ?? []} answers={answers} age={a.age} ssn={a.ssn ? <SsnValue masked={a.ssn.masked} canSeeSsn={Boolean(meta?.canSeeSsn)} reveal={() => applicantsApi.revealSsn(a.id)} /> : null} />
        <div>
          <p className="kicker mb-1.5">{t("History")}</p>
          <ol className="grid gap-2 border-l border-hairline pl-3">
            {a.history.map((h) => (
              <li key={h.id} className="text-label">
                <span className="font-semibold text-ink">{h.label}</span>
                <span className="text-muted"> · {fmtDay(h.date)} · {h.byName}</span>
                {(h.viewingDate || h.reason || h.note || dayOf(h)) && (
                  <span className="block text-micro text-muted">
                    {[h.viewingDate ? t("Viewing {day}", { day: fmtDay(h.viewingDate) }) : null, dayOf(h) ? t("For {day}", { day: fmtDay(dayOf(h)) }) : null, h.reason, h.note]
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

/** The move-in day a history line set, if it did. */
const dayOf = (h: Applicant["history"][number]) => (h.kind === "plan" || (h.kind === "stage" && h.stage === "move_in_scheduled") ? h.detail : null);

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
    unitId: a?.unitId,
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
    .map((s) => ({ s, fields: s.fields.filter((f) => !f.units && (f.type === "ssn" ? Boolean(ssn) : intakeApplies(f, answers) && !blankAnswer(answers[f.key]))) }))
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

/** The intake packet's own box, after Program fit: a file rather than questions. */
const PACKET_SECTION: IntakeSection = { key: "packet", title: tKey("Intake packet"), sensitive: false, fields: [] };

/** A unit as a choice: where it stands, and how many are applying for it already. */
function unitChoice(u: ApplicantUnit): string {
  const standing = u.head
    ? t("join {name}'s household", { name: u.head })
    : u.status === "Ready for occupancy"
      ? t("ready")
      : u.status
        ? optionLabel(u.status).toLowerCase()
        : t("vacant");
  return [u.label, u.unitType, standing, u.applicants ? t("{n} applying", { n: u.applicants }) : null].filter(Boolean).join(" · ");
}

/**
 * Add an applicant, or change one's application: everything PlanStreet's intake
 * asked, a section at a time, laid out like a shelter's Add resident (the same
 * questions, components/roster/ShelterIntake.tsx). It starts with the site, their
 * full name and date of birth, the day the referral came, the unit they're
 * referred for (which fills in the program, referral source and program fit)
 * and their intake packet; the rest fills in as the application goes. It all goes
 * to their client information when they move in. On a computer a list of the
 * sections sits beside the form, showing how much of each is answered.
 */
export function DetailsDialog({ a, sites, meta, onClose, onSaved, unit: startUnit }: {
  a?: Applicant;
  sites: SiteChoice[];
  meta?: ApplicantsMeta;
  onClose: () => void;
  onSaved?: (a: Applicant) => void;
  /** A new applicant for this vacant unit (at the one site given). */
  unit?: { id: string; label: string };
}) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const startSite = a ? sites.find((s) => s.id === a.siteId)?.code ?? "" : sites.length === 1 ? sites[0].code : "";
  const [site, setSite] = useState(startSite);
  const [typed, setTyped] = useState<IntakeDraft>(() => ({ ...answersOf(a), ...(startUnit ? { unitId: startUnit.id } : {}) }));
  const [packet, setPacket] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: units, isLoading: unitsLoading } = useApplicantUnits(site || undefined);
  const unit = units?.find((u) => u.id === typed.unitId);
  // Their own unit stays a choice while someone else is in it: changing it is up to them.
  const mine = a?.unit && site === startSite && !units?.some((u) => u.id === a.unit!.id) ? a.unit : null;

  // What the unit fills in stands in for whatever was there (backend unitFacts).
  const answers = useMemo<IntakeDraft>(() => {
    if (!unit) return typed;
    const next = { ...typed };
    for (const s of meta?.form ?? []) for (const f of s.fields) if (f.auto) next[f.key] = unit.fills[f.key] ?? undefined;
    return next;
  }, [typed, unit, meta]);

  const sections = useMemo(() => {
    const choices = [
      ...(mine ? [{ value: mine.id, label: `${mine.label} · ${mine.problem ? t(UNIT_PROBLEMS[mine.problem]) : t("their unit")}` }] : []),
      ...(units ?? []).map((u) => ({ value: u.id, label: unitChoice(u) })),
    ];
    const asked = (meta?.form ?? []).map((s) => ({
      ...s,
      fields: s.fields.map((f) =>
        f.units
          ? { ...f, choices, placeholder: !site ? t("Pick a site first") : unitsLoading ? t("Loading units…") : choices.length ? t("Pick a unit") : t("No vacant units at this site") }
          : f.auto
            ? { ...f, placeholder: typed.unitId ? t("Not set for this unit yet") : t("Filled in from the unit") }
            : f
      ),
    }));
    if (a) return asked;
    const at = asked.findIndex((s) => s.key === "fit") + 1;
    return [...asked.slice(0, at), { ...PACKET_SECTION, title: t(PACKET_SECTION.title) }, ...asked.slice(at)];
  }, [meta, units, unitsLoading, mine, site, typed.unitId, a]);
  const progress = sections.map((s) => {
    if (s.key === PACKET_SECTION.key) return { section: s, asked: 1, answered: packet ? 1 : 0 };
    const asked = s.fields.filter((f) => !f.auto && intakeApplies(f, answers));
    return { section: s, asked: asked.length, answered: asked.filter((f) => (f.type === "ssn" && a?.ssn) || !blankAnswer(answers[f.key])).length };
  });

  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const n = Object.keys(found).length;
    setError(n === 1 ? t("One question needs an answer or a fix.") : t("{n} questions need an answer or a fix.", { n }));
    window.setTimeout(() => {
      const first = [...document.querySelectorAll<HTMLElement>("[data-intake-key]")].find((el) => found[el.dataset.intakeKey!]);
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 0);
  }

  async function save() {
    if (!site) return setError(t("Pick a site."));
    const found = intakeProblems(sections, answers, { ssnOnFile: Boolean(a?.ssn) });
    if (!a) {
      const wrong = packet ? packetProblem(packet) : t("Upload their intake packet.");
      if (wrong) found["packet-intake"] = wrong;
    }
    if (Object.keys(found).length) return showErrors(found);
    // The application's own fields at the top; the intake's answers under client (a blank clears one).
    const body: Record<string, unknown> = {};
    const client: Record<string, unknown> = {};
    for (const s of sections) {
      for (const f of s.fields) {
        // The unit's to say.
        if (f.auto) continue;
        const v = intakeApplies(f, answers) ? intakeOut(f, answers[f.key]) : null;
        // The SSN is sent only when one is typed: left empty keeps the number on file.
        if (f.type === "ssn") {
          if (v) body.ssn = v;
        } else if (f.own) body[f.key] = v ?? (f.key === "lastName" ? "" : null);
        else client[f.key] = v;
      }
    }
    body.client = client;
    setBusy(true);
    setError(null);
    try {
      const details = body as unknown as ApplicantDetails;
      let saved = a ? await applicantsApi.update(a.id, { ...details, version: a.version, site }) : await applicantsApi.add({ ...details, site });
      let lost: string | null = null;
      if (!a && packet) {
        // They're added either way: without the packet, their application asks for it again.
        try {
          saved = await uploadApplicantDocument(saved.id, "intake", packet);
        } catch (e) {
          lost = errorMessage(e, t("Something went wrong."));
        }
      }
      await refresh();
      if (lost)
        toast(t("Added {name}, but their intake packet didn't upload: {problem} Upload it on their application.", { name: saved.displayName, problem: lost }), "error", {
          duration: 10_000,
        });
      else toast(a ? t("Saved.") : t("Added {name}.", { name: saved.displayName }));
      onClose();
      onSaved?.(saved);
    } catch (e) {
      setError(errorMessage(e, t("Could not save.")));
    } finally {
      setBusy(false);
    }
  }

  const siteChoice =
    sites.length > 1 ? (
      <Field label={<>{t("Site")}<span className="text-status-redText" aria-hidden> *</span></>}>
        <Select
          value={site}
          onChange={(e) => {
            setSite(e.target.value);
            // A unit belongs to a building.
            setTyped((x) => ({ ...x, unitId: undefined }));
          }}
          placeholder={t("Pick a site")}
          className={cn(big, "font-semibold sm:max-w-sm md:min-h-9")}
          options={sites.map((s) => ({ value: s.code, label: s.name }))}
        />
      </Field>
    ) : undefined;

  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={
        a
          ? t("Edit {name}", { name: a.displayName })
          : startUnit
            ? sites.length === 1
              ? t("Add an applicant for {unit}, {site}", { unit: startUnit.label, site: sites[0].name })
              : t("Add an applicant for {unit}", { unit: startUnit.label })
            : t("Add an applicant")
      }
      dialogClassName="w-[min(1040px,calc(100vw-2rem))]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy} className={footBtn}>{t("Cancel")}</Button>
          <Button onClick={() => void save()} disabled={busy || !meta} className={footBtn}>{busy ? t("Saving…") : a ? t("Save") : t("Add")}</Button>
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
          <nav aria-label={t("Application sections")} className="hidden md:block">
            <ol className="sticky top-0 space-y-0.5">
              {progress.map(({ section: s, asked, answered }) => (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => document.getElementById(`${FORM_ID}-${s.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                    className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-label text-ink hover:bg-navsel/60"
                  >
                    {asked > 0 && answered === asked ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-label={t("All answered")} />
                    ) : (
                      <Circle className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    )}
                    <span className={cn("min-w-0 flex-1 truncate", asked > 0 && answered === asked ? "font-semibold" : "font-medium")}>{s.title}</span>
                    {answered < asked && (
                      <span className="text-micro tabular text-muted" title={t("{n} of {total} answered", { n: answered, total: asked })}>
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
              {a
                ? t("All of it goes to their client information when they move in.")
                : t(
                    "Their name, date of birth, unit, the day the referral came and their intake packet are needed to start; fill in the rest as the application goes. All of it goes to their client information when they move in."
                  )}
              {!meta.canSeeClient &&
                ` ${t("Emergency contacts, demographics, veteran status and the Social Security Number are client information: people who can see client information fill those in.")}`}
            </p>
            <IntakeQuestions
              sections={sections}
              values={answers}
              onChange={(k, v) => {
                setTyped((x) => ({ ...x, [k]: v }));
                setErrors((e) => (e[k] ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
              }}
              errors={errors}
              ssnOnFile={a?.ssn?.masked ?? null}
              idPrefix={FORM_ID}
              extra={{
                ...(siteChoice ? { person: siteChoice } : {}),
                [PACKET_SECTION.key]: (
                  <PacketPicker
                    packet="intake"
                    meta={meta}
                    file={packet}
                    onChange={(f) => {
                      setPacket(f);
                      setErrors((e) => Object.fromEntries(Object.entries(e).filter(([x]) => x !== "packet-intake")));
                    }}
                    error={errors["packet-intake"]}
                    disabled={busy}
                  />
                ),
              }}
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

// ── Tracking: case lead, tries at reaching them ──────────────────────────

/**
 * Who's working an open applicant, and the tries at reaching them. Each change
 * saves at once (the history keeps it); people who don't manage the roster read it.
 */
function Tracking({ a, meta, manage }: { a: Applicant; meta?: ApplicantsMeta; manage: boolean }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const { data: staff } = useApplicantLeadChoices(a.id, manage && a.open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);

  async function run(what: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await what();
      await refresh();
      toast(done);
    } catch (e) {
      setError(errorMessage(e, t("Could not save.")));
    } finally {
      setBusy(false);
    }
  }

  const leadOptions = [...(staff ?? [])];
  // Someone no longer on the list (moved sites, account removed) still shows as the lead.
  if (a.caseLead && !leadOptions.some((u) => u.id === a.caseLead!.id)) leadOptions.unshift({ id: a.caseLead.id, name: a.caseLead.name, title: null });

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-card border border-hairline p-3">
      {a.open && (
        <Field label={t("Case lead")}>
          {manage ? (
            <Select
              value={a.caseLead?.id ?? ""}
              disabled={busy}
              onChange={(e) => {
                const v = e.target.value || null;
                const name = leadOptions.find((u) => u.id === v)?.name;
                void run(() => applicantsApi.caseLead(a.id, { version: a.version, caseLead: v }), v ? t("{name} is their case lead.", { name }) : t("Case lead removed."));
              }}
              placeholder={t("Nobody yet")}
              className={big}
              options={leadOptions.map((u) => ({ value: u.id, label: u.title ? `${u.name} · ${u.title}` : u.name }))}
            />
          ) : (
            <p className="text-label text-ink">{a.caseLead?.name ?? t("Nobody yet")}</p>
          )}
        </Field>
      )}

      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-label font-semibold text-ink">
            {t("Tries at reaching them")}
            {a.contacts.length > 0 && <span className="font-normal text-muted"> · {a.contacts.length}</span>}
          </p>
          {manage && a.open && !logging && (
            <Button variant="secondary" size="sm" onClick={() => setLogging(true)}>
              <Plus className="h-3.5 w-3.5" /> {t("Log a try")}
            </Button>
          )}
        </div>
        {logging && <LogContact a={a} meta={meta} onDone={() => setLogging(false)} />}
        {a.contacts.length === 0 ? (
          !logging && <p className="text-micro text-muted">{t("None logged yet.")}</p>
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
                    aria-label={t("Remove the {day} try", { day: fmtDay(c.date) })}
                    title={t("Remove (logged by mistake)")}
                    onClick={() => void run(() => applicantsApi.removeContact(a.id, c.id), t("Removed."))}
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!method) return setError(t("Pick how you tried."));
    if (!result) return setError(t("Pick what happened."));
    setBusy(true);
    setError(null);
    try {
      await applicantsApi.logContact(a.id, { date, method, result, note: note.trim() || null });
      await refresh();
      toast(t("Logged."));
      onDone();
    } catch (e) {
      setError(errorMessage(e, t("Could not save.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 rounded-input bg-subtle p-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Field label={t("When")}>
          <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className={big} />
        </Field>
        <Field label={t("How")}>
          <Select value={method} onChange={(e) => setMethod(e.target.value)} placeholder={t("Pick one")} className={big} options={(meta?.contactMethods ?? []).map((m) => ({ value: m, label: m }))} />
        </Field>
      </div>
      <div className="grid gap-1.5">
        <p className="text-label font-semibold text-ink">{t("What happened")}</p>
        <StageChips label={t("What happened")} options={(meta?.contactResults ?? []).map((r) => ({ key: r, label: r }))} value={result} onChange={setResult} />
      </div>
      <Field label={t("Note")}>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder={t("Optional")} />
      </Field>
      <ErrorLine error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone} disabled={busy}>{t("Cancel")}</Button>
        <Button onClick={() => void save()} disabled={busy}>{busy ? t("Saving…") : t("Log it")}</Button>
      </div>
    </div>
  );
}

/**
 * Set their referral status (each viewing and each move-in day is kept), reopen
 * a returned one, or return the referral with a reason (the Referral Intake doc).
 */
function StatusDialog({ a, meta, returning, start, onClose }: { a: Applicant; meta?: ApplicantsMeta; returning: boolean; start: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  // Another viewing, or another move-in day: the status they're at can be set again.
  const again = ["viewing_scheduled", "move_in_scheduled"];
  const options = (meta?.stages ?? [])
    .filter((s) => (returning ? s.group === "closed" && s.key !== "withdrawn" : s.group === "open" && (s.key !== a.stage || again.includes(s.key))))
    .map((s) => (s.key !== a.stage ? s : { ...s, label: s.key === "viewing_scheduled" ? t("Another viewing") : t("Change the move-in day") }));
  const [stage, setStage] = useState(start);
  const [date, setDate] = useState(todayLocal());
  const [viewingDate, setViewingDate] = useState("");
  const [moveInDate, setMoveInDate] = useState(a.moveInPlanned ?? "");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasons = returning && stage ? meta?.closeReasons[stage] ?? [] : [];
  const hint = meta?.stages.find((s) => s.key === stage)?.hint;

  async function save() {
    if (!stage) return setError(returning ? t("Pick how it ended.") : t("Pick a status."));
    if (stage === "viewing_scheduled" && !viewingDate) return setError(t("Pick the day they're seeing the unit."));
    if (stage === "move_in_scheduled" && !moveInDate) return setError(t("Pick the day they're moving in."));
    if (returning && !reason) return setError(t("Pick why."));
    setBusy(true);
    setError(null);
    try {
      const saved = await applicantsApi.move(a.id, {
        version: a.version,
        stage,
        date,
        viewingDate: stage === "viewing_scheduled" ? viewingDate : null,
        moveInDate: stage === "move_in_scheduled" ? moveInDate : null,
        reason: returning ? reason : null,
        note: note.trim() || null,
      });
      await refresh();
      toast(`${saved.displayName}: ${saved.open ? saved.stageLabel : saved.outcome}.`);
      onClose();
    } catch (e) {
      setError(errorMessage(e, t("Could not save.")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={
        returning
          ? t("Return referral: {name}", { name: a.displayName })
          : a.open
            ? t("Referral status: {name}", { name: a.displayName })
            : t("Reopen: {name}", { name: a.displayName })
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className={footBtn}>{t("Cancel")}</Button>
          <Button variant={returning ? "danger" : "primary"} onClick={() => void save()} disabled={busy} className={footBtn}>
            {busy ? t("Saving…") : returning ? t("Return referral") : t("Save")}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-label text-muted">{t("Now: {status}, since {day}.", { status: a.open ? a.stageLabel : a.outcome, day: fmtDay(a.stageDate) })}</p>
        <StageChips options={options} value={stage} onChange={(v) => { setStage(v); setReason(""); setError(null); }} label={returning ? t("How it ended") : t("Referral status")} />
        {hint && <p className="text-micro text-muted">{hint}</p>}
        {reasons.length > 0 && (
          <Field label={t("Why *")}>
            <Select value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("Pick a reason")} className={big} options={reasons.map((r) => ({ value: r, label: r }))} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={returning ? t("Referral returned on") : t("As of")} className="col-span-2 sm:col-span-1">
            <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className={big} />
          </Field>
          {stage === "viewing_scheduled" && (
            <Field label={t("Viewing on *")} className="col-span-2 sm:col-span-1">
              <Input type="date" value={viewingDate} onChange={(e) => setViewingDate(e.target.value)} className={big} />
            </Field>
          )}
          {stage === "move_in_scheduled" && (
            <Field label={t("Moving in on *")} className="col-span-2 sm:col-span-1">
              <Input type="date" value={moveInDate} onChange={(e) => setMoveInDate(e.target.value)} className={big} />
            </Field>
          )}
        </div>
        <Field label={t("Note")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} />
        </Field>
        <ErrorLine error={error} />
      </div>
    </ResponsiveDialog>
  );
}

/**
 * They moved in: their lease packet, the day, and they go on the roster living
 * in their unit, household and all. Someone put on the roster before Dec 2026
 * without a unit picks one here too.
 */
export function ApplicantMoveIn({ a: opened, meta, onClose, onDone }: { a: Applicant; meta?: ApplicantsMeta; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const refresh = useResidencyRefresh();
  const { data: rmeta } = useResidencyMeta();
  const { sites } = useSiteSelection();
  // Kept here once the packet is in, so a move-in that's refused doesn't ask for it again.
  const [a, setA] = useState(opened);
  useEffect(() => setA(opened), [opened]);
  const pickUnit = !a.unit;
  const { data: units } = useApplicantUnits(sites.find((s) => s.id === a.siteId)?.code, pickUnit);
  const [unitId, setUnitId] = useState(a.unitId ?? "");
  const unit = a.unit ?? units?.find((u) => u.id === unitId) ?? null;
  const joining = Boolean(unit && !unit.vacant && !a.unit?.problem);
  const [file, setFile] = useState<File | null>(null);
  const [date, setDate] = useState(a.moveInPlanned && a.moveInPlanned <= todayLocal() ? a.moveInPlanned : todayLocal());
  const [relation, setRelation] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsLease = a.documents.items.find((i) => i.key === "lease")?.status !== "received";
  const missing = a.documents.items.find((i) => i.key === "intake")?.status !== "received" && a.stage !== "accepted";

  async function save() {
    setFileError(null);
    if (needsLease) {
      const wrong = file ? packetProblem(file) : t("Upload their signed lease packet.");
      if (wrong) return setFileError(wrong);
    }
    if (!unit) return setError(t("Pick the unit they're moving into."));
    if (joining && !relation) return setError(t("Say how they're related to the head of household."));
    setBusy(true);
    setError(null);
    try {
      let now = a;
      if (needsLease && file) {
        now = await uploadApplicantDocument(a.id, "lease", file);
        setA(now);
      }
      const r = await applicantsApi.moveIn(a.id, { version: now.version, date, relation: joining ? relation : null, ...(pickUnit ? { unitId } : {}) });
      await refresh();
      const moved = !r.household.added
        ? t("{name} moved into {unit}.", { name: a.displayName, unit: unit.label })
        : r.household.added === 1
          ? t("{name} and 1 household member moved into {unit}.", { name: a.displayName, unit: unit.label })
          : t("{name} and {n} household members moved into {unit}.", { name: a.displayName, n: r.household.added, unit: unit.label });
      toast(moved, "success", { action: { label: t("Open their page"), onClick: () => navigate(`/tenants/${r.residentId}`) } });
      if (r.household.missed.length) toast(t("Couldn't add {names}: add them on {name}'s page.", { names: r.household.missed.join(", "), name: a.displayName }), "error");
      onDone();
    } catch (e) {
      setError(errorMessage(e, t("Could not move them in.")));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t("Move in: {name}", { name: a.displayName })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy} className={footBtn}>{t("Cancel")}</Button>
          <Button onClick={() => void save()} disabled={busy || missing || Boolean(a.unit?.problem)} className={footBtn}>{busy ? t("Moving in…") : t("Move in")}</Button>
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {(missing || a.unit?.problem) && (
          <p className="rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
            {a.unit?.problem ? `${unitWords(a.unit)}. ${t("Edit the application to pick another unit first.")}` : t("Upload their intake packet on the application first.")}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          {pickUnit ? (
            <Field label={t("Unit *")} className="col-span-2 sm:col-span-1">
              <Select value={unitId} onChange={(e) => setUnitId(e.target.value)} placeholder={t("Pick a unit")} className={big} options={(units ?? []).map((u) => ({ value: u.id, label: unitChoice(u) }))} />
            </Field>
          ) : (
            <div className="col-span-2 sm:col-span-1">
              <p className="mb-1.5 text-label font-semibold text-ink">{t("Unit")}</p>
              <p className="flex min-h-[44px] items-center rounded-input border border-dashed border-hairline bg-subtle px-3 text-body text-ink">
                {[a.unit!.label, a.unit!.unitType].filter(Boolean).join(" · ")}
              </p>
            </div>
          )}
          <Field label={t("Moved in on *")} className="col-span-2 sm:col-span-1">
            <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} className={big} />
          </Field>
        </div>
        {joining && (
          <Field label={t("Relation to the head of household there *")}>
            <Select
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
              placeholder={t("Pick one")}
              className={big}
              options={(rmeta?.relations ?? []).filter((r) => r !== rmeta?.head).map((r) => ({ value: r, label: shortRelation(r) ?? r }))}
            />
          </Field>
        )}
        {needsLease ? (
          <PacketPicker packet="lease" meta={meta} file={file} onChange={(f) => { setFile(f); setFileError(null); }} error={fileError} disabled={busy} />
        ) : (
          <p className="flex items-center gap-2 text-label text-ink">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-hidden /> {t("Their lease packet is in.")}
          </p>
        )}
        {a.household.length > 0 && !a.tenantId && (
          <p className="text-label text-muted">
            {t("Their household moves in with them: {list}.", { list: a.household.map((m) => `${m.displayName} (${shortRelation(m.relation)?.toLowerCase()})`).join(", ") })}
          </p>
        )}
        <p className="text-micro text-muted">
          {a.tenantId
            ? t("They're on the roster already; this puts them in the unit.")
            : t("They go on {site}'s roster, with everything on their application in their client information and both packets on their record.", { site: a.siteName })}{" "}
          {t("Moving in starts their checklist: Initial Assessment and Face Sheet in 3 days, HMIS Project Start, Psychosocial and Benefits in 30, then Benefits again every 90 days.")}
        </p>
        <ErrorLine error={error} />
      </div>
    </ResponsiveDialog>
  );
}

// ── Household ────────────────────────────────────────────────────────────

type MemberDraft = { firstName: string; lastName: string; dateOfBirth: string; relation: string };
const toDraft = (m: ApplicantMember): MemberDraft => ({ firstName: m.firstName, lastName: m.lastName, dateOfBirth: m.dateOfBirth ?? "", relation: m.relation });

/**
 * Who's applying with them, at a household site. They move in together: each goes on
 * the roster linked to the applicant as head of household. Changed here until then;
 * on the roster after.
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
    if (missing >= 0) return setError(t("Household member {n}: enter a first name and how they're related to {name}.", { n: missing + 1, name: a.displayName }));
    setBusy(true);
    setError(null);
    try {
      await applicantsApi.household(a.id, {
        version: a.version,
        members: list.map((r) => ({ firstName: r.firstName.trim(), lastName: r.lastName.trim(), dateOfBirth: r.dateOfBirth || null, relation: r.relation })),
      });
      await refresh();
      toast(list.length ? t("Household saved: {n} people.", { n: list.length + 1 }) : t("{name} is applying on their own.", { name: a.displayName }));
      setRows(null);
    } catch (e) {
      setError(errorMessage(e, t("Could not save the household.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-card border border-hairline p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-label font-semibold text-ink">
          {t("Household")}
          <span className="font-normal text-muted"> · {a.household.length ? t("{n} people", { n: a.household.length + 1 }) : t("applying on their own")}</span>
        </p>
        {edit && !rows && (
          <Button size="sm" variant="secondary" onClick={() => setRows(a.household.length ? a.household.map(toDraft) : [{ firstName: "", lastName: "", dateOfBirth: "", relation: "" }])}>
            {a.household.length ? t("Change") : t("Add people")}
          </Button>
        )}
      </div>
      {rows ? (
        <>
          <p className="text-micro text-muted">{t("{name} is head of household. Everyone here goes on the roster with them when they move in.", { name: a.displayName })}</p>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-input bg-subtle p-2">
              <div className="col-span-2 flex items-center justify-between">
                <span className="text-micro font-semibold text-muted">{t("Household member {n}", { n: i + 1 })}</span>
                <Button variant="ghost" size="sm" onClick={() => setRows((rs) => rs!.filter((_, j) => j !== i))} aria-label={t("Remove household member {n}", { n: i + 1 })} className="h-7 px-2">
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
              <Input value={r.firstName} onChange={(e) => set(i, "firstName", e.target.value)} placeholder={t("First name")} aria-label={t("Household member {n} first name", { n: i + 1 })} maxLength={80} className={big} />
              <Input value={r.lastName} onChange={(e) => set(i, "lastName", e.target.value)} placeholder={t("Last name")} aria-label={t("Household member {n} last name", { n: i + 1 })} maxLength={80} className={big} />
              <Input type="date" value={r.dateOfBirth} max={todayLocal()} onChange={(e) => set(i, "dateOfBirth", e.target.value)} aria-label={t("Household member {n} date of birth", { n: i + 1 })} className={big} />
              <Select value={r.relation} onChange={(e) => set(i, "relation", e.target.value)} placeholder={t("Relation")} options={relations} aria-label={t("Household member {n} relation", { n: i + 1 })} className={big} />
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setRows((rs) => [...rs!, { firstName: "", lastName: "", dateOfBirth: "", relation: "" }])} disabled={rows.length >= 12}>
              <Plus className="h-3.5 w-3.5" /> {t("Add someone")}
            </Button>
            <span className="flex-1" />
            <Button size="sm" variant="secondary" onClick={() => { setRows(null); setError(null); }} disabled={busy}>{t("Cancel")}</Button>
            <Button size="sm" onClick={() => void save()} disabled={busy}>{busy ? t("Saving…") : t("Save household")}</Button>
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

/**
 * Their two packets (backend APPLICANT_DOCUMENTS), one file each: a new one takes
 * the old one's place. Roster managers upload them; only people with client
 * information see the files, which go on the resident's record when they move
 * in. Papers uploaded one by one before Dec 2026 are listed under them.
 */
function Documents({ a, meta, manage }: { a: Applicant; meta?: ApplicantsMeta; manage: boolean }) {
  const { can } = useAuth();
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const seeFiles = can("clients.view");
  const accepted = a.stage === "accepted";
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const forPacket = useRef<PacketKey>("intake");
  const d = a.documents;
  // The lease packet is for moving in: once they're eligible, and until they have.
  const canUpload = (key: PacketKey) => manage && a.open && (key === "intake" ? !accepted : a.stage !== "referred");
  // An eligible applicant keeps an intake packet: another takes its place.
  const canRemove = (key?: PacketKey) => manage && can("clients.edit") && a.open && !accepted && (key !== "intake" || a.stage === "referred");

  async function run(key: string, what: () => Promise<unknown>, done: string) {
    setBusy(key);
    setError(null);
    try {
      await what();
      await refresh();
      toast(done);
    } catch (e) {
      setError(errorMessage(e, t("Could not save.")));
    } finally {
      setBusy(null);
    }
  }

  const line = (f: ApplicantFile, removable: boolean) => (
    <li key={f.id} className="flex items-center gap-2 text-micro">
      <FileText className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
      <a href={applicantDocumentUrl(a.id, f.id)} target="_blank" rel="noreferrer" className="min-w-0 truncate font-semibold text-accent hover:underline">{f.name}</a>
      <span className="shrink-0 text-muted">{fileSize(f.size)} · {f.createdByName}</span>
      {removable && (
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-7 px-2"
          disabled={Boolean(busy)}
          aria-label={t("Remove {file}", { file: f.name })}
          onClick={() => {
            if (window.confirm(t("Remove {file} from the application?", { file: f.name }))) void run(f.id, () => applicantsApi.removeDocument(a.id, f.id), t("File removed."));
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      )}
    </li>
  );

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-card border border-hairline p-3">
      <p className="text-label font-semibold text-ink">
        {t("Documents")}
        {d.missing.length > 0 && <span className="font-normal text-status-amberText"> · {t("missing {packets}", { packets: packetList(d.missing) })}</span>}
      </p>
      {accepted && a.resident && (
        <p className="text-micro text-muted">
          {tx("What's in is on {record}.", {
            record: (
              <Link key="record" to={`/tenants/${a.resident.id}`} className="text-accent hover:underline">
                {t("their record")}
              </Link>
            ),
          })}
        </p>
      )}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        {d.items.map((i) => {
          const about = meta?.packets.find((p) => p.key === i.key);
          const got = i.status === "received";
          const wanted = d.missing.includes(i.key);
          return (
            <li key={i.key} className="grid grid-cols-[minmax(0,1fr)] gap-1 rounded-input bg-subtle px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                {got ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-label={t("Received")} />
                ) : (
                  <Circle className={cn("h-4 w-4 shrink-0", wanted ? "text-status-amberText" : "text-muted")} aria-label={wanted ? t("Missing") : t("Not in yet")} />
                )}
                <span className="min-w-0 flex-1 basis-[12rem]">
                  <span className="block text-label font-semibold text-ink">{i.label}</span>
                  <span className="block text-micro text-muted">
                    {got
                      ? seeFiles || accepted
                        ? t("Received")
                        : t("Received. Only people with client information open it.")
                      : i.key === "lease" && !wanted
                        ? t("Needed to move in.")
                        : about?.contains.length
                          ? t("One file with: {list}.", { list: about.contains.join(", ") })
                          : about?.hint}
                  </span>
                </span>
                {canUpload(i.key) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      forPacket.current = i.key;
                      fileRef.current?.click();
                    }}
                    aria-label={got ? t("Replace the {packet}", { packet: i.label.toLowerCase() }) : t("Upload the {packet}", { packet: i.label.toLowerCase() })}
                    className="min-h-[40px] md:min-h-8"
                  >
                    <Upload className="h-3.5 w-3.5" /> {busy === i.key ? t("Uploading…") : got ? t("Replace") : t("Upload")}
                  </Button>
                )}
              </div>
              {seeFiles && i.files.length > 0 && <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 pl-6">{i.files.map((f) => line(f, canRemove(i.key)))}</ul>}
            </li>
          );
        })}
      </ul>
      {seeFiles && d.earlier.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <p className="text-micro font-semibold text-muted">{t("Uploaded one by one, before packets")}</p>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">{d.earlier.map((f) => line(f, canRemove()))}</ul>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={meta?.documentAccept}
        className="hidden"
        aria-label={t("Packet file")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          const key = forPacket.current;
          e.target.value = "";
          if (!file) return;
          const wrong = packetProblem(file);
          if (wrong) return setError(wrong);
          void run(key, () => uploadApplicantDocument(a.id, key, file), key === "intake" ? t("Intake packet in.") : t("Lease packet in."));
        }}
      />
      <ErrorLine error={error} />
    </section>
  );
}
