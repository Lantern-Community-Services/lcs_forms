import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/misc";
import { HighAcuityToggle } from "@/components/roster/HighAcuity";
import { IntakeQuestions, intakeApplies, intakeOut, intakeProblems, type IntakeDraft } from "@/components/roster/ShelterIntake";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { rosterApi, useResidentForm, useRosterMutation } from "@/lib/queries";
import { useUnits } from "@/lib/residency";
import { cn, errorMessage, formatDateInput } from "@/lib/utils";
import type { IntakeSection, IntakeValue, SiteRef } from "@/lib/types";

const FORM_ID = "add-resident";
const blankAnswer = (v: IntakeValue | undefined) => v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
/** The roster's own questions, in a box of their own after Person. */
const UNIT_SECTION: IntakeSection = { key: "unit", title: "Unit & move-in", sensitive: false, fields: [] };

/**
 * Adding someone at a supportive site while case management is on: their client
 * profile goes in with them (backend services/residentForm.ts), laid out like an
 * application, so someone added straight to the roster has what an accepted
 * applicant would. Only the first name is needed; the unit is optional (without
 * one they're on the roster, not moved in yet). On a computer a list of the
 * sections sits beside the form, showing how much of each is answered.
 */
export function SupportiveAddResident({ open, onOpenChange, sites, siteCode, onSiteCode }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  sites: (SiteRef & { id?: string })[];
  siteCode: string;
  onSiteCode: (code: string) => void;
}) {
  const toast = useToast();
  const site = sites.find((s) => s.code === siteCode);
  const { data: meta } = useResidentForm(siteCode || undefined, open);
  const { data: unitData } = useUnits(siteCode || undefined, open);
  const vacant = (unitData?.units ?? []).filter((u) => u.vacant && (!site?.id || u.siteId === site.id));
  const [answers, setAnswers] = useState<IntakeDraft>({});
  const [unitId, setUnitId] = useState("");
  const [moveInDate, setMoveInDate] = useState(formatDateInput(new Date()));
  const [highAcuity, setHighAcuity] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const create = useRosterMutation((body: Record<string, unknown>) => rosterApi.create(body));

  useEffect(() => {
    if (!open) return;
    setAnswers({});
    setUnitId("");
    setMoveInDate(formatDateInput(new Date()));
    setHighAcuity(false);
    setErrors({});
    setFormError(null);
  }, [open]);
  // Programs, staff and units belong to a building: a new site drops the old one's.
  useEffect(() => {
    setUnitId("");
    setAnswers((x) => ({ ...x, program: undefined, caseLead: undefined }));
  }, [siteCode]);

  // The program and case lead lists are the site's; a site with no programs isn't asked one.
  const sections = useMemo(() => {
    if (!meta?.enabled) return [];
    const staff = meta.staff.map((u) => ({ value: u.id, label: u.title ? `${u.name} · ${u.title}` : u.name }));
    const asked = meta.form.map((s) => ({
      ...s,
      fields: s.fields.flatMap((f) => {
        if (f.programs) return meta.programs.length ? [{ ...f, options: meta.programs }] : [];
        if (f.staff) return [{ ...f, choices: staff, placeholder: "Nobody yet" }];
        return [f];
      }),
    }));
    const at = asked.findIndex((s) => s.key === "person");
    return [...asked.slice(0, at + 1), UNIT_SECTION, ...asked.slice(at + 1)];
  }, [meta]);

  const progress = sections.map((s) => {
    if (s.key === "unit") return { section: s, asked: 1, answered: unitId ? 1 : 0 };
    const asked = s.fields.filter((f) => intakeApplies(f, answers));
    return { section: s, asked: asked.length, answered: asked.filter((f) => !blankAnswer(answers[f.key])).length };
  });

  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const n = Object.keys(found).length;
    setFormError(n === 1 ? "One question needs an answer or a fix." : `${n} questions need an answer or a fix.`);
    window.setTimeout(() => {
      const first = [...document.querySelectorAll<HTMLElement>("[data-intake-key]")].find((el) => found[el.dataset.intakeKey!]);
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 0);
  }

  async function save() {
    if (!siteCode) return setFormError("Choose a site.");
    const found = intakeProblems(sections, answers);
    if (Object.keys(found).length) return showErrors(found);
    // The resident's own fields at the top; the rest is their client information.
    const body: Record<string, unknown> = { site: siteCode, unitId: unitId || null, highAcuity };
    if (unitId) body.moveInDate = moveInDate || null;
    const client: Record<string, unknown> = {};
    for (const s of sections) {
      for (const f of s.fields) {
        if (!intakeApplies(f, answers)) continue;
        const v = intakeOut(f, answers[f.key]);
        if (f.own) body[f.key] = v ?? (f.key === "lastName" ? "" : null);
        else if (v !== null) client[f.key] = v;
      }
    }
    body.client = client;
    setFormError(null);
    try {
      const t = await create.mutateAsync(body);
      toast(unitId ? `Added ${t.displayName} and moved them in.` : `Added ${t.displayName}. Move them in when they get a unit.`);
      onOpenChange(false);
    } catch (e) {
      const fromServer = e instanceof ApiError ? (e.details as { errors?: Record<string, string> } | undefined)?.errors : undefined;
      if (fromServer && Object.keys(fromServer).length) return showErrors(fromServer);
      setFormError(errorMessage(e, "Could not add them."));
    }
  }

  const siteChoice =
    sites.length > 1 ? (
      <Field label={<>Site<span className="text-status-redText" aria-hidden> *</span></>}>
        <Select
          value={siteCode}
          onChange={(e) => onSiteCode(e.target.value)}
          options={sites.map((s) => ({ value: s.code, label: s.name }))}
          className="min-h-[44px] font-semibold sm:max-w-sm md:min-h-9"
        />
      </Field>
    ) : undefined;

  const unitQuestions = (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Unit" hint={vacant.length ? "Leave empty if they haven't moved in yet." : "No vacant units here: they go on the roster as not moved in yet."}>
        <Select
          value={unitId}
          onChange={(e) => setUnitId(e.target.value)}
          placeholder="Not moved in yet"
          disabled={!vacant.length}
          className="min-h-[44px] md:min-h-9"
          options={vacant.map((u) => ({ value: u.id, label: `${u.label}${u.unitType ? ` · ${u.unitType}` : ""}` }))}
        />
      </Field>
      <Field label="Move-in date">
        <Input type="date" value={moveInDate} max={formatDateInput(new Date())} onChange={(e) => setMoveInDate(e.target.value)} disabled={!unitId} className="min-h-[44px] md:min-h-9" />
      </Field>
      <HighAcuityToggle className="sm:col-span-2" checked={highAcuity} onChange={setHighAcuity} />
    </div>
  );

  const ready = meta?.enabled;
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Add to ${site?.name ?? "roster"}`}
      dialogClassName="w-[min(1040px,calc(100vw-2rem))]"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={create.isPending} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={create.isPending || !ready} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
            {create.isPending ? "Adding…" : "Add to roster"}
          </Button>
        </>
      }
    >
      {!ready ? (
        <LoadingState />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-6"
        >
          <nav aria-label="Sections" className="hidden md:block">
            <ol className="sticky top-0 space-y-0.5">
              {progress.map(({ section: s, asked, answered }) => {
                const done = asked > 0 && answered === asked;
                return (
                  <li key={s.key}>
                    <button
                      type="button"
                      onClick={() => document.getElementById(`${FORM_ID}-${s.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                      className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-label text-ink hover:bg-navsel/60"
                    >
                      {done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-label="All answered" /> : <Circle className="h-4 w-4 shrink-0 text-muted" aria-hidden />}
                      <span className={cn("min-w-0 flex-1 truncate", done ? "font-semibold" : "font-medium")}>{s.title}</span>
                      {!done && s.key !== "unit" && (
                        <span className="text-micro tabular text-muted" title={`${answered} of ${asked} answered`}>
                          {answered}/{asked}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
          <div className="min-w-0 space-y-4">
            <p className="text-label text-muted">
              Only the first name is needed; fill in what you know now and the rest later on their page. It all goes into their client information.
              {!meta.canEditClient && " Emergency contacts, demographics and veteran status are filled in by people who can change client information."}
            </p>
            <IntakeQuestions
              sections={sections}
              values={answers}
              onChange={(k, v) => {
                setAnswers((x) => ({ ...x, [k]: v }));
                setErrors((e) => (e[k] ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
              }}
              errors={errors}
              idPrefix={FORM_ID}
              extra={{ ...(siteChoice ? { person: siteChoice } : {}), unit: unitQuestions }}
            />
            {formError && <p role="alert" className="rounded-input bg-status-redBg px-3 py-2 text-label text-status-redText">{formError}</p>}
          </div>
          <button type="submit" hidden />
        </form>
      )}
    </ResponsiveDialog>
  );
}
