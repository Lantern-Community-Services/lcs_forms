import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/misc";
import {
  IntakeQuestions,
  intakeApplies,
  intakeOut,
  intakeProblems,
  rosterOut,
  SensitiveTag,
  withoutHiddenEmpty,
  type IntakeDraft,
} from "@/components/roster/ShelterIntake";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { rosterApi, useIntakeFields, useRosterMutation } from "@/lib/queries";
import { cn, errorMessage, formatDateInput } from "@/lib/utils";
import { t, tx } from "@/lib/i18n";
import type { SiteRef } from "@/lib/types";

const blank = (): IntakeDraft => ({ moveInDate: formatDateInput(new Date()) });
const ID_PREFIX = "add-intake";

/**
 * Adding someone at a shelter: the shelters' paper Intake Form, all of it,
 * before they go on the roster (backend services/shelterIntake.ts lays out the
 * sections, the roster's own details included). The CARES number is their ID
 * on every DHS form and is checked against everyone already on the roster. On
 * a computer a list of the sections sits beside the form, ticked off as each
 * is finished. Needs a connection: nothing here is kept on the device.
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
  const [answers, setAnswers] = useState<IntakeDraft>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const create = useRosterMutation((body: Record<string, unknown>) => rosterApi.create(body));
  const site = sites.find((s) => s.code === siteCode);
  // An outside ID only comes from an import: not asked here.
  const sections = useMemo(() => (meta ? withoutHiddenEmpty(meta.sections, {}) : []), [meta]);

  useEffect(() => {
    if (open) {
      setAnswers(blank());
      setErrors({});
      setFormError(null);
    }
  }, [open]);

  /** Each section's state for the list beside the form: finished, or how many questions are left. */
  const progress = useMemo(
    () => sections.map((s) => ({ section: s, left: Object.keys(intakeProblems([s], answers)).length })),
    [sections, answers]
  );

  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const n = Object.keys(found).length;
    setFormError(n === 1 ? t("One question needs an answer or a fix.") : t("{n} questions need an answer or a fix.", { n }));
    // The first one, in the order the form asks them.
    window.setTimeout(() => {
      const first = [...document.querySelectorAll<HTMLElement>("[data-intake-key]")].find((el) => found[el.dataset.intakeKey!]);
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 0);
  }

  async function save() {
    if (!meta) return;
    const found = intakeProblems(sections, answers);
    if (Object.keys(found).length) return showErrors(found);

    // The roster's own fields go with the resident; the rest is the intake.
    const body: Record<string, unknown> = { site: siteCode };
    const intake: Record<string, unknown> = {};
    for (const s of sections) {
      for (const f of s.fields) {
        if (!intakeApplies(f, answers)) continue;
        if (f.roster) {
          const v = rosterOut(f, answers[f.key]);
          if (v !== null) body[f.key] = v;
          continue;
        }
        const v = intakeOut(f, answers[f.key]);
        if (v !== null) intake[f.key] = v;
      }
    }
    body.intake = intake;
    setFormError(null);
    try {
      const created = await create.mutateAsync(body);
      const words = { name: created.displayName, unit: created.unit, bed: created.bed };
      toast(
        created.unit && created.bed
          ? t("Added {name} to {unit}, bed {bed}, with their intake.", words)
          : created.unit
            ? t("Added {name} to {unit}, with their intake.", words)
            : created.bed
              ? t("Added {name}, bed {bed}, with their intake.", words)
              : t("Added {name}, with their intake.", words)
      );
      onOpenChange(false);
    } catch (e) {
      const fromServer = e instanceof ApiError ? (e.details as { errors?: Record<string, string> } | undefined)?.errors : undefined;
      if (fromServer && Object.keys(fromServer).length) return showErrors(fromServer);
      // Someone else on the roster has that CARES number.
      if (e instanceof ApiError && e.status === 409) {
        showErrors({ caresId: e.message });
        setFormError(e.message);
        return;
      }
      setFormError(errorMessage(e, t("Could not add them.")));
    }
  }

  const siteChoice =
    sites.length > 1 ? (
      <Field label={<>{t("Shelter")}<span className="text-status-redText" aria-hidden> *</span></>}>
        <Select
          value={siteCode}
          onChange={(e) => onSiteCode(e.target.value)}
          options={sites.map((s) => ({ value: s.code, label: s.name }))}
          className="min-h-[44px] font-semibold sm:max-w-sm md:min-h-9"
        />
      </Field>
    ) : undefined;

  const body = !meta ? (
    <p className="flex items-center gap-2 text-label text-muted"><Spinner className="h-4 w-4" /> {t("Loading the intake…")}</p>
  ) : (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-6"
    >
      <nav aria-label={t("Intake sections")} className="hidden md:block">
        <ol className="sticky top-0 space-y-0.5">
          {progress.map(({ section: s, left }) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => document.getElementById(`${ID_PREFIX}-${s.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-label text-ink hover:bg-navsel/60"
              >
                {left === 0 ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-status-greenText" aria-label={t("Done")} />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                )}
                <span className={cn("min-w-0 flex-1 truncate", left === 0 ? "font-semibold" : "font-medium")}>{s.title}</span>
                {left > 0 && <span className="text-micro tabular text-muted" title={t("{n} still to answer or fix", { n: left })}>{left}</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="min-w-0 space-y-4">
        <p className="text-label text-muted">
          {tx("Every question marked {star} needs an answer; where they have none or decline, tick that instead.", { star: <span className="text-status-redText">*</span> })}{" "}
          {tx("Sections marked {tag} are seen later only by Admins, Site Managers and people an Admin allows.", { tag: <SensitiveTag /> })}
        </p>
        <IntakeQuestions
          sections={sections}
          values={answers}
          onChange={(k, v) => {
            setAnswers((a) => ({ ...a, [k]: v }));
            setErrors((e) => (e[k] ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
          }}
          errors={errors}
          languages={meta.languages}
          idPrefix={ID_PREFIX}
          extra={siteChoice ? { admission: siteChoice } : undefined}
        />
        {formError && <p role="alert" className="rounded-input bg-status-redBg px-3 py-2 text-label text-status-redText">{formError}</p>}
      </div>
      <button type="submit" hidden />
    </form>
  );

  const footer = (
    <>
      <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={create.isPending} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
        {t("Cancel")}
      </Button>
      <Button onClick={() => void save()} disabled={create.isPending || !meta} className="min-h-[48px] flex-1 md:h-9 md:min-h-0 md:flex-none">
        {create.isPending ? t("Adding…") : t("Add to roster")}
      </Button>
    </>
  );

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("Intake · {site}", { site: site?.name ?? t("Shelter") })}
      footer={footer}
      dialogClassName="w-[min(1040px,calc(100vw-2rem))]"
    >
      {body}
    </ResponsiveDialog>
  );
}
