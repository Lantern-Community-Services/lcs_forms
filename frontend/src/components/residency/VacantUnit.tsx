import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { MoveInDialog } from "@/components/residency/Dialogs";
import { ApplicantDialog, DetailsDialog } from "@/screens/residency/Applicants";
import { useApplicants, useApplicantsMeta, useVacancyMatches, type VacancyMatch } from "@/lib/applicants";
import { useAuth } from "@/lib/auth";
import { fmtDay, optionLabel, residencyApi, todayLocal, useResidencyMeta, useResidencyRefresh, type UnitRow } from "@/lib/residency";
import { errorMessage } from "@/lib/utils";
import type { Site } from "@/lib/types";
import { t } from "@/lib/i18n";

const big = "min-h-[44px]";
const footBtn = "min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none";

/** "Under repair · ready about Jan 4, 2027", or that nobody has said yet. */
export function vacancyWords(u: UnitRow): string {
  const v = u.vacancy;
  if (!v?.status) return t("No status yet");
  return [optionLabel(v.status), v.readyOn && v.status !== "Ready for occupancy" ? t("ready about {day}", { day: fmtDay(v.readyOn) }) : null].filter(Boolean).join(" · ");
}

/** "Juno Example (viewing Dec 28), Kai Sample (referred)", or a count past three. */
export function applyingWords(m: VacancyMatch | undefined): string | null {
  if (!m?.applicants.length) return null;
  const said = m.applicants.slice(0, 3).map((a) => `${a.name} (${standing(a)})`).join(", ");
  return m.applicants.length > 3 ? t("{list} and {n} more", { list: said, n: m.applicants.length - 3 }) : said;
}
const standing = (a: VacancyMatch["applicants"][number]) =>
  a.stage === "viewing_scheduled" && a.viewingDate
    ? t("viewing {day}", { day: fmtDay(a.viewingDate) })
    : a.stage === "move_in_scheduled" && a.moveInPlanned
      ? t("moving in {day}", { day: fmtDay(a.moveInPlanned) })
      : a.stageLabel.charAt(0).toLowerCase() + a.stageLabel.slice(1);

/**
 * A vacant unit (Roster → Vacant, and Units): its status, estimated ready date
 * and notes, which staff keep up to date every 7 days (the Vacant Unit
 * Management doc), and the applicants referred for it, with a way to add one.
 */
export function VacantUnitDialog({ site, unit, onClose }: { site: Site; unit: UnitRow; onClose: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const { data: rmeta } = useResidencyMeta();
  const seesApplicants = can("roster.edit") || can("clients.view");
  const { data: matches } = useVacancyMatches(site.code, seesApplicants);
  const { data: list } = useApplicants(site.code, "open", seesApplicants);
  const { data: meta } = useApplicantsMeta(seesApplicants);
  const m = matches?.units.find((x) => x.unitId === unit.id);
  const manage = can("roster.edit");
  const canUpdate = manage || can("roster.archive");
  const v = unit.vacancy;
  const [view, setView] = useState<null | "add" | "movein" | { applicant: string }>(null);
  const [status, setStatus] = useState(v?.status ?? "");
  const [vacantSince, setVacantSince] = useState(unit.vacantSince ?? "");
  const [readyOn, setReadyOn] = useState(v?.readyOn ?? "");
  const [notes, setNotes] = useState(v?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applicant = view && typeof view === "object" ? list?.items.find((a) => a.id === view.applicant) : undefined;
  if (applicant) return <ApplicantDialog a={applicant} meta={meta} sites={[site]} manage={list?.can.manage ?? manage} onClose={() => setView(null)} />;
  if (view === "add") return <DetailsDialog sites={[site]} meta={meta} unit={unit} onClose={() => setView(null)} onSaved={(a) => setView({ applicant: a.id })} />;
  if (view === "movein") return <MoveInDialog open onOpenChange={(o) => !o && onClose()} site={site} unit={unit} />;

  // Someone on the roster without a unit (added before everyone came as an applicant, or restored) who'd fit here.
  const onRoster = m?.ready.filter((r) => !r.applicantId) ?? [];
  const ready = status === "Ready for occupancy";

  async function save() {
    if (!status) return setError(t("Pick the unit's status."));
    setBusy(true);
    setError(null);
    try {
      await residencyApi.updateVacancy(unit.id, { status, readyOn: readyOn || null, notes: notes.trim() || null, ...(vacantSince ? { vacantSince } : {}) });
      await refresh();
      toast(t("Unit {unit} updated.", { unit: unit.label }));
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
      title={t("Vacant unit {unit}", { unit: unit.label })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className={footBtn}>{canUpdate ? t("Cancel") : t("Close")}</Button>
          {canUpdate && <Button onClick={() => void save()} disabled={busy} className={footBtn}>{busy ? t("Saving…") : t("Save")}</Button>}
        </>
      }
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <p className="text-label text-muted">{[site.name, unit.unitType, unit.program].filter(Boolean).join(" · ")}</p>
        {v?.updateDue && canUpdate && (
          <p className="rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
            {v.updatedOn ? t("Last updated {day}.", { day: fmtDay(v.updatedOn) }) : t("Not updated since it became vacant.")} {t("Vacant units are updated every 7 days.")}
            {v.status ? ` ${t("If nothing has changed, save it as it is.")}` : ""}
          </p>
        )}
        {canUpdate ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Status *")} className="col-span-2">
              <Select value={status} onChange={(e) => { setStatus(e.target.value); setError(null); }} placeholder={t("Pick one")} className={big} options={(rmeta?.vacancyStatuses ?? []).map((s) => ({ value: s, label: optionLabel(s) }))} />
            </Field>
            <Field label={t("Vacant since")} className="col-span-2 sm:col-span-1">
              <Input type="date" value={vacantSince} max={todayLocal()} onChange={(e) => setVacantSince(e.target.value)} className={big} />
            </Field>
            <Field label={ready ? t("Ready since") : t("Estimated ready date")} className="col-span-2 sm:col-span-1">
              <Input type="date" value={readyOn} onChange={(e) => setReadyOn(e.target.value)} className={big} />
            </Field>
            <Field label={t("Notes")} className="col-span-2">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={3} />
            </Field>
          </div>
        ) : (
          <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label">
            <dt className="text-muted">{t("Status")}</dt>
            <dd className="text-ink">{optionLabel(v?.status) ?? t("No status yet")}</dd>
            <dt className="text-muted">{t("Vacant since")}</dt>
            <dd className="text-ink">{unit.vacantSince ? fmtDay(unit.vacantSince) : "—"}</dd>
            <dt className="text-muted">{t("Estimated ready date")}</dt>
            <dd className="text-ink">{v?.readyOn ? fmtDay(v.readyOn) : "—"}</dd>
            {v?.notes && (
              <>
                <dt className="text-muted">{t("Notes")}</dt>
                <dd className="whitespace-pre-line break-words text-ink">{v.notes}</dd>
              </>
            )}
          </dl>
        )}
        {v?.updatedOn && !v.updateDue && (
          <p className="text-micro text-muted">
            {v.updatedByName ? t("Updated {day} by {name}.", { day: fmtDay(v.updatedOn), name: v.updatedByName }) : t("Updated {day}.", { day: fmtDay(v.updatedOn) })}
          </p>
        )}
        {error && <p role="alert" className="rounded-input bg-status-redBg px-3 py-2 text-label text-status-redText">{error}</p>}

        {seesApplicants && (
          <section className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-hairline pt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-label font-semibold text-ink">
                {t("Applicants for this unit")}
                {m && m.applicants.length > 0 && <span className="font-normal text-muted"> · {m.applicants.length}</span>}
              </p>
              {manage && (
                <Button size="sm" variant="secondary" onClick={() => setView("add")} className="min-h-[40px] md:min-h-8">
                  <Plus className="h-3.5 w-3.5" /> {t("Add applicant")}
                </Button>
              )}
            </div>
            {m && !m.applicants.length && <p className="text-micro text-muted">{t("Nobody has been referred for it yet.")}</p>}
            {m && m.applicants.length > 0 && (
              <ul className="overflow-hidden rounded-input border border-hairline">
                {m.applicants.map((a) => (
                  <li key={a.id} className="border-b border-hairline last:border-0">
                    <button type="button" onClick={() => setView({ applicant: a.id })} className="flex min-h-[44px] w-full items-center gap-2 px-3 py-2 text-left hover:bg-rowhover">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-label font-semibold text-ink">{a.name}</span>
                        <span className="block truncate text-micro text-muted">{standing(a).replace(/^./, (c) => c.toUpperCase())}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {manage && onRoster.length > 0 && (
              <p className="text-micro text-muted">
                {t("On the roster without a unit, and this one fits: {names}.", { names: onRoster.map((r) => r.name).join(", ") })}{" "}
                <button type="button" onClick={() => setView("movein")} className="font-semibold text-accent hover:underline">{t("Move someone in")}</button>
              </p>
            )}
          </section>
        )}
      </div>
    </ResponsiveDialog>
  );
}
