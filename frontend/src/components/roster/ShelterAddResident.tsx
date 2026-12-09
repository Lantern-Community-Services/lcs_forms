import { useEffect, useState } from "react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/misc";
import { HighAcuityToggle } from "@/components/roster/HighAcuity";
import { IntakeQuestions, intakeApplies, intakeOut, intakeProblems, SensitiveTag, type IntakeDraft } from "@/components/roster/ShelterIntake";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { rosterApi, useIntakeFields, useRosterMutation } from "@/lib/queries";
import { cn, errorMessage, formatDateInput } from "@/lib/utils";
import type { SiteRef } from "@/lib/types";

const blank = () => ({ caresId: "", firstName: "", lastName: "", preferredName: "", unit: "", admissionDate: formatDateInput(new Date()), highAcuity: false });
const inputCls = "min-h-[44px] md:min-h-9";

/**
 * Adding someone at a shelter: the shelters' paper Intake Form, all of it,
 * before they go on the roster (backend services/shelterIntake.ts). The CARES
 * number is their ID on every DHS form, so it comes first and is checked
 * against everyone already on the roster. Needs a connection: nothing here is
 * kept on the device.
 */
export function ShelterAddResident({ open, onOpenChange, sites, siteCode, onSiteCode }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  sites: SiteRef[];
  siteCode: string;
  onSiteCode: (code: string) => void;
}) {
  const toast = useToast();
  const { data: meta } = useIntakeFields(open);
  const [basics, setBasics] = useState(blank);
  const [answers, setAnswers] = useState<IntakeDraft>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const create = useRosterMutation((body: Record<string, unknown>) => rosterApi.create(body));
  const site = sites.find((s) => s.code === siteCode);

  useEffect(() => {
    if (open) {
      setBasics(blank());
      setAnswers({});
      setErrors({});
      setFormError(null);
    }
  }, [open]);

  const clearError = (key: string) => setErrors((e) => (e[key] ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)) : e));
  const setBasic = (k: keyof ReturnType<typeof blank>) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setBasics((b) => ({ ...b, [k]: e.target.value }));
    clearError(k === "admissionDate" ? "moveInDate" : k);
  };

  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const n = Object.keys(found).length;
    setFormError(n === 1 ? "One question needs an answer or a fix." : `${n} questions need an answer or a fix.`);
    // The first one, in the order the form asks them.
    window.setTimeout(() => {
      const first = [...document.querySelectorAll<HTMLElement>("[data-intake-key]")].find((el) => found[el.dataset.intakeKey!]);
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 0);
  }

  async function save() {
    if (!meta) return;
    const found: Record<string, string> = {};
    const cares = basics.caresId.replace(/[\s-]/g, "");
    if (!cares) found.caresId = "Required.";
    else if (!/^\d{4,12}$/.test(cares)) found.caresId = "Digits only (4 to 12 of them).";
    if (!basics.firstName.trim()) found.firstName = "Required.";
    if (!basics.lastName.trim()) found.lastName = "Required.";
    if (!basics.admissionDate) found.moveInDate = "Required.";
    Object.assign(found, intakeProblems(meta.sections, answers));
    if (Object.keys(found).length) return showErrors(found);

    const intake: Record<string, unknown> = {};
    for (const s of meta.sections) {
      for (const f of s.fields) {
        if (!intakeApplies(f, answers)) continue;
        const v = intakeOut(f, answers[f.key]);
        if (v !== null) intake[f.key] = v;
      }
    }
    setFormError(null);
    try {
      const t = await create.mutateAsync({
        site: siteCode,
        unit: basics.unit.trim() || null,
        firstName: basics.firstName.trim(),
        lastName: basics.lastName.trim(),
        preferredName: basics.preferredName.trim() || null,
        caresId: cares,
        moveInDate: basics.admissionDate,
        highAcuity: basics.highAcuity,
        intake,
      });
      toast(`Added ${t.displayName}${t.unit ? ` to ${t.unit}` : ""}, with their intake.`);
      onOpenChange(false);
    } catch (e) {
      const fromServer = e instanceof ApiError ? (e.details as { errors?: Record<string, string> } | undefined)?.errors : undefined;
      if (fromServer && Object.keys(fromServer).length) return showErrors(fromServer);
      // Someone else on the roster has that CARES number.
      if (e instanceof ApiError && e.status === 409) {
        setErrors({ caresId: e.message });
        setFormError(e.message);
        return;
      }
      setFormError(errorMessage(e, "Could not add them."));
    }
  }

  const q = (key: string, label: string, required: boolean, control: React.ReactNode, className?: string, hint?: string) => (
    <div data-intake-key={key} className={cn("min-w-0", className)}>
      <Field label={<>{label}{required && <span className="text-status-redText"> *</span>}</>} hint={hint}>
        {control}
      </Field>
      {errors[key] && <p role="alert" className="mt-1 text-micro font-semibold text-status-redText">{errors[key]}</p>}
    </div>
  );

  const body = !meta ? (
    <p className="flex items-center gap-2 text-label text-muted"><Spinner className="h-4 w-4" /> Loading the intake…</p>
  ) : (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-6"
    >
      <p className="text-label text-muted">
        The shelter intake. Every question marked <span className="text-status-redText">*</span> needs an answer; where they have none or decline, tick that instead.
        Sections marked <SensitiveTag /> are seen later only by Admins, Site Managers and people an Admin allows.
      </p>
      <fieldset className="min-w-0">
        <legend className="mb-2 font-heading text-body font-bold text-ink">Admission</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {sites.length > 1 &&
            q("site", "Shelter", true,
              <Select value={siteCode} onChange={(e) => onSiteCode(e.target.value)} options={sites.map((s) => ({ value: s.code, label: s.name }))} className={cn(inputCls, "font-semibold")} />,
              "sm:col-span-2")}
          {q("caresId", "CARES #", true,
            <Input value={basics.caresId} onChange={setBasic("caresId")} inputMode="numeric" autoComplete="off" className={cn(inputCls, "font-mono")} />,
            undefined, "Their ID on every DHS form.")}
          {q("moveInDate", "Date of admission", true, <Input type="date" value={basics.admissionDate} onChange={setBasic("admissionDate")} className={inputCls} />)}
          {q("firstName", "First name", true, <Input value={basics.firstName} onChange={setBasic("firstName")} autoComplete="off" autoCapitalize="words" className={inputCls} />)}
          {q("lastName", "Last name", true, <Input value={basics.lastName} onChange={setBasic("lastName")} autoComplete="off" autoCapitalize="words" className={inputCls} />)}
          {q("preferredName", "Name they like to be called", false,
            <Input value={basics.preferredName} onChange={setBasic("preferredName")} autoComplete="off" className={inputCls} />,
            undefined, "Shown first everywhere, including form dropdowns.")}
          {q("unit", "Unit / bed", false, <Input value={basics.unit} onChange={setBasic("unit")} placeholder="e.g. 3B" className={inputCls} />)}
        </div>
      </fieldset>
      <IntakeQuestions
        sections={meta.sections}
        values={answers}
        onChange={(k, v) => {
          setAnswers((a) => ({ ...a, [k]: v }));
          clearError(k);
        }}
        errors={errors}
      />
      <HighAcuityToggle checked={basics.highAcuity} onChange={(v) => setBasics((b) => ({ ...b, highAcuity: v }))} />
      {formError && <p role="alert" className="rounded-input bg-status-redBg px-3 py-2 text-label text-status-redText">{formError}</p>}
      <button type="submit" hidden />
    </form>
  );

  const footer = (
    <>
      <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={create.isPending} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
        Cancel
      </Button>
      <Button onClick={() => void save()} disabled={create.isPending || !meta} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
        {create.isPending ? "Adding…" : "Add to roster"}
      </Button>
    </>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Intake · ${site?.name ?? "Shelter"}`}
      footer={footer}
      dialogClassName="w-[min(780px,calc(100vw-2rem))]"
    >
      {body}
    </ResponsiveDialog>
  );
}
