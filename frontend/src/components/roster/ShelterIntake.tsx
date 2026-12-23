import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Eye, EyeOff, FileDown, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckTile } from "./CheckTile";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { BirthDateInput } from "@/components/ui/birth-date-input";
import { SuggestInput } from "@/components/ui/suggest-input";
import { Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { HighAcuityFlag, HighAcuityToggle } from "@/components/roster/HighAcuity";
import { ClientInfoCard } from "@/components/roster/ClientInfo";
import { ApiError } from "@/lib/api";
import { useAuth, useCaseManagement } from "@/lib/auth";
import { mobileBrowser } from "@/lib/exportPipeline";
import {
  caresProblem,
  emailProblem,
  MONTH_NAMES,
  monthWords,
  pastDateProblem,
  pastMonthProblem,
  phoneProblem,
  ssnProblem,
  tidyEmail,
  tidyLanguage,
  typeCares,
  typeEmail,
  typePhone,
  typeSsn,
} from "@/lib/formats";
import { intakeApi, qk, rosterApi, useIntakeFields, useShelterIntake, useShelterIntakeSensitive } from "@/lib/queries";
import { cn, errorMessage, formatDateInput, formatDateTime } from "@/lib/utils";
import { dateFormat, t } from "@/lib/i18n";
import type { ContactRow, IntakeContact, IntakeField, IntakeMedication, IntakeSection, IntakeValue, Tenant, TenantDetail } from "@/lib/types";

/**
 * A shelter resident's profile (backend services/shelterIntake.ts): the paper
 * Intake Form's questions plus the roster's own details (CARES #, names, unit,
 * bed…), laid out together a section at a time. IntakeQuestions draws them as
 * inputs (Add resident asks all of them; the profile one section at a time) and
 * ShelterProfileCard is the one card on a shelter resident's page.
 *
 * The sensitive sections (SSN, citizenship, housing and income, health) are
 * read through their own request, kept in memory only, and shown only to
 * people with clients.sensitive. Everyone else sees that they exist and who can
 * see them, nothing more.
 */

export type IntakeDraft = Record<string, IntakeValue | undefined>;

export const intakeApplies = (f: IntakeField, v: IntakeDraft) => {
  if (!f.showIf) return true;
  const x = v[f.showIf.key];
  if (Array.isArray(x)) return (x as string[]).some((o) => f.showIf!.in.includes(o));
  return typeof x === "string" && f.showIf.in.includes(x);
};

const isEmpty = (v: IntakeValue | undefined) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
const same = (a: IntakeValue | undefined, b: IntakeValue | undefined) => JSON.stringify(isEmpty(a) ? null : a) === JSON.stringify(isEmpty(b) ? null : b);

/** Medication rows with nothing typed in are dropped, the way the server keeps them. */
const cleanMeds = (rows: IntakeMedication[]) => rows.filter((m) => m.name?.trim() || m.dose?.trim() || m.frequency?.trim());
/** Contact rows (a "contacts" list) with nothing typed in, likewise. */
const cleanContacts = (rows: ContactRow[]) => rows.filter((c) => c.name?.trim() || c.relationship?.trim() || c.phone?.trim() || c.email?.trim());

/** A mistake in the shape of an answer (a phone number one digit short, an email with no @), or null. */
export function formatProblem(f: IntakeField, v: IntakeValue | undefined): string | null {
  if (isEmpty(v) || (f.none && v === f.none)) return null;
  switch (f.type) {
    case "phone":
      return phoneProblem(String(v));
    case "email":
      return emailProblem(String(v));
    case "ssn":
      return ssnProblem(String(v));
    case "cares":
      return caresProblem(String(v));
    case "date":
      return pastDateProblem(String(v));
    case "month":
      return pastMonthProblem(String(v));
    case "contact": {
      if (!v || typeof v !== "object" || Array.isArray(v)) return null;
      const p = phoneProblem((v as IntakeContact).phone);
      return p ? t("Their phone: {problem}", { problem: `${p.charAt(0).toLowerCase()}${p.slice(1)}` }) : null;
    }
    case "contacts": {
      const rows = Array.isArray(v) ? cleanContacts(v as ContactRow[]) : [];
      if (rows.some((c) => !c.name?.trim())) return t("Each contact needs a name.");
      for (const c of rows) {
        const p = c.phone?.trim() ? phoneProblem(c.phone) : c.email?.trim() ? emailProblem(c.email) : null;
        if (p) return `${c.name.trim()}: ${p.charAt(0).toLowerCase()}${p.slice(1)}`;
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * The answers a person still owes or got wrong, before asking the server (which
 * checks the same and more). `ssnOnFile`: an SSN already saved counts as
 * answered. `required: false` checks only the shape of what's there (editing a
 * section of an older record that never had the whole intake).
 */
export function intakeProblems(sections: IntakeSection[], v: IntakeDraft, opts: { ssnOnFile?: boolean; required?: boolean } = {}): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const s of sections) {
    for (const f of s.fields) {
      if (f.auto || !intakeApplies(f, v)) continue;
      const x = v[f.key];
      const shape = formatProblem(f, x);
      if (shape) {
        errors[f.key] = shape;
        continue;
      }
      if (opts.required === false || !f.required || f.type === "flag") continue;
      if (f.type === "ssn" && opts.ssnOnFile && isEmpty(x)) continue;
      if (f.type === "contact" && x && typeof x === "object" && !Array.isArray(x)) {
        const c = x as IntakeContact;
        if (!c.name?.trim() || !c.relationship?.trim() || !c.phone?.trim()) errors[f.key] = t("Add their name, how they're related and a phone number.");
        continue;
      }
      if (f.type === "medications" && Array.isArray(x)) {
        const rows = cleanMeds(x as IntakeMedication[]);
        if (!rows.length) errors[f.key] = t("Add at least one medication.");
        else if (rows.some((m) => !m.name?.trim())) errors[f.key] = t("Each medication needs a name.");
        continue;
      }
      if (typeof x === "string" ? !x.trim() : isEmpty(x)) errors[f.key] = t("Required.");
    }
  }
  return errors;
}

/** What to send for one intake answer: tidied, medication rows cleaned, blank contact parts dropped. */
export function intakeOut(f: IntakeField, v: IntakeValue | undefined): IntakeValue | null {
  if (isEmpty(v)) return null;
  if (f.none && v === f.none) return v as string;
  if (f.type === "medications" && Array.isArray(v)) {
    const rows = cleanMeds(v as IntakeMedication[]).map((m) => ({ name: m.name.trim(), dose: m.dose?.trim() || undefined, frequency: m.frequency?.trim() || undefined }));
    return rows.length ? rows : null;
  }
  if (f.type === "contacts" && Array.isArray(v)) {
    const rows = cleanContacts(v as ContactRow[]).map((c) => {
      const row: ContactRow = { name: c.name.trim() };
      if (c.relationship?.trim()) row.relationship = c.relationship.trim();
      if (c.phone?.trim()) row.phone = c.phone.trim();
      if (c.email?.trim()) row.email = tidyEmail(c.email);
      return row;
    });
    return rows.length ? rows : null;
  }
  if (f.type === "contact" && v && typeof v === "object" && !Array.isArray(v)) {
    const c = v as IntakeContact;
    return { name: c.name.trim(), relationship: c.relationship.trim(), phone: c.phone.trim(), ...(c.address?.trim() ? { address: c.address.trim() } : {}) };
  }
  if (typeof v === "string") {
    if (f.type === "email") return tidyEmail(v) || null;
    if (f.type === "language") return tidyLanguage(v) || null;
    if (f.type === "text" || f.type === "phone") return v.replace(/\s+/g, " ").trim() || null;
    if (f.type === "textarea" || f.type === "describe") return v.trim() || null;
  }
  return v as IntakeValue;
}

/** The roster's own fields (roster: true), as answers. High Acuity is "Yes" or nothing. */
export function rosterValuesOf(tenant: Tenant): IntakeDraft {
  return {
    moveInDate: tenant.moveInDate ? formatDateInput(tenant.moveInDate) : undefined,
    unit: tenant.unit ?? undefined,
    bed: tenant.bed ?? undefined,
    highAcuity: tenant.highAcuity ? "Yes" : undefined,
    externalId: tenant.externalId ?? undefined,
    notes: tenant.notes ?? undefined,
    caresId: tenant.caresId ?? undefined,
    firstName: tenant.firstName,
    lastName: tenant.lastName || undefined,
    preferredName: tenant.preferredName ?? undefined,
  };
}

/** What to send to the roster (POST/PATCH /api/tenants) for one of its fields. */
export function rosterOut(f: IntakeField, v: IntakeValue | undefined): string | boolean | null {
  if (f.type === "flag") return v === "Yes";
  if (typeof v !== "string") return null;
  if (f.type === "cares") return v.replace(/\D/g, "") || null;
  if (f.type === "textarea") return v.trim() || null;
  return v.replace(/\s+/g, " ").trim() || null;
}

/** Sections without the fields that are left out while empty (hideEmpty), judged by what's on file. */
export function withoutHiddenEmpty(sections: IntakeSection[], onFile: IntakeDraft): IntakeSection[] {
  return sections.map((s) => ({ ...s, fields: s.fields.filter((f) => !(f.hideEmpty && isEmpty(onFile[f.key]))) }));
}

// ── Questions ────────────────────────────────────────────────────────────

const inputCls = "min-h-[44px] md:min-h-9";

/** Widths in twelfths on a wide screen; the whole row on a phone. */
const SPAN: Record<number, string> = { 3: "sm:col-span-3", 4: "sm:col-span-4", 6: "sm:col-span-6", 8: "sm:col-span-8", 12: "sm:col-span-12" };
const WHOLE_ROW = new Set(["contact", "contacts", "medications", "textarea", "describe", "multi"]);
const spanOf = (f: IntakeField) => (WHOLE_ROW.has(f.type) ? 12 : f.span ?? 6);

export function SensitiveTag() {
  return (
    <span className="inline-flex items-center gap-1 rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-bold text-status-amberText" title={t("Only Admins, Site Managers and people allowed to see sensitive client information")}>
      <Lock className="h-3 w-3" /> {t("Sensitive")}
    </span>
  );
}

const Star = () => <span className="text-status-redText" aria-hidden> *</span>;

/** A choice as shown: Yes and No in the person's language, the stored answer unchanged. Other choices are the intake's own words. */
const choiceWords = (o: string) => (o === "Yes" ? t("Yes") : o === "No" ? t("No") : o);

function Problem({ text, className }: { text: string | null | undefined; className?: string }) {
  if (!text) return null;
  return <p role="alert" className={cn("mt-1 text-micro font-semibold text-status-redText", className)}>{text}</p>;
}

type QuestionsCtx = {
  values: IntakeDraft;
  onChange: (key: string, v: IntakeValue | undefined) => void;
  problemFor: (f: IntakeField) => string | null;
  touch: (key: string) => void;
  ssnOnFile?: string | null;
  languages: string[];
};

/**
 * Some sections' questions as inputs, laid out like the paper form: a grid of
 * boxes sized to their answers, yes/no questions as rows, follow-up questions
 * under the one they follow. Answers that stop applying (a showIf) are hidden,
 * and dropped on save. Each answer is formatted as it's typed and checked when
 * the person leaves it.
 */
export function IntakeQuestions({ sections, values, onChange, errors, ssnOnFile, boxed = true, languages = [], idPrefix, extra }: {
  sections: IntakeSection[];
  values: IntakeDraft;
  onChange: (key: string, v: IntakeValue | undefined) => void;
  errors?: Record<string, string>;
  /** The masked SSN already on file, when editing. */
  ssnOnFile?: string | null;
  /** Each section in its own box with its title (Add resident); false inside the profile's own section. */
  boxed?: boolean;
  /** Suggested as someone types a language. */
  languages?: string[];
  /** Gives each boxed section the id `${idPrefix}-${key}`, to jump to. */
  idPrefix?: string;
  /** Something to put at the top of a section, by its key (Add resident's choice of shelter). */
  extra?: Record<string, React.ReactNode>;
}) {
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const ctx: QuestionsCtx = {
    values,
    onChange,
    ssnOnFile,
    languages,
    touch: (k) => setTouched((s) => (s.has(k) ? s : new Set(s).add(k))),
    problemFor: (f) => errors?.[f.key] ?? (touched.has(f.key) ? formatProblem(f, values[f.key]) : null),
  };
  return (
    <div className="space-y-5">
      {sections.map((s) =>
        boxed ? (
          <fieldset key={s.key} id={idPrefix ? `${idPrefix}-${s.key}` : undefined} className="min-w-0 scroll-mt-2 rounded-card border border-hairline bg-surface">
            <legend className="sr-only">{s.title}</legend>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-hairline px-4 py-3">
              <h3 className="font-heading text-body font-bold text-ink">{s.title}</h3>
              {s.sensitive && <SensitiveTag />}
              {s.description && <p className="w-full text-micro text-muted">{s.description}</p>}
            </div>
            <div className="p-4">
              <SectionFields section={s} ctx={ctx} extra={extra?.[s.key]} />
            </div>
          </fieldset>
        ) : (
          <SectionFields key={s.key} section={s} ctx={ctx} extra={extra?.[s.key]} />
        )
      )}
    </div>
  );
}

function SectionFields({ section, ctx, extra }: { section: IntakeSection; ctx: QuestionsCtx; extra?: React.ReactNode }) {
  const fields = section.fields;
  const top = fields.filter((f) => !f.attach && intakeApplies(f, ctx.values));
  const followUps = (p: IntakeField) => fields.filter((c) => c.attach && c.showIf?.key === p.key && intakeApplies(c, ctx.values));
  // Yes/no questions one after another sit together, as rows of one list.
  const blocks: (IntakeField | IntakeField[])[] = [];
  for (const f of top) {
    const last = blocks[blocks.length - 1];
    if (f.type === "yesno" && Array.isArray(last)) last.push(f);
    else blocks.push(f.type === "yesno" ? [f] : f);
  }
  return (
    <div className="grid grid-cols-12 gap-x-4 gap-y-4">
      {extra && <div className="col-span-12">{extra}</div>}
      {blocks.map((b) =>
        Array.isArray(b) ? (
          <div key={b[0].key} className="col-span-12 overflow-hidden rounded-input border border-hairline">
            {b.map((f, i) => {
              const kids = followUps(f);
              return (
                <div key={f.key} data-intake-key={f.key} onBlur={() => ctx.touch(f.key)} className={cn(i > 0 && "border-t border-hairline")}>
                  <YesNoLine field={f} value={ctx.values[f.key]} onChange={(v) => ctx.onChange(f.key, v)} className="px-3 py-2" />
                  <Problem text={ctx.problemFor(f)} className="-mt-1 px-3 pb-2" />
                  {kids.length > 0 && (
                    <div className="space-y-3 border-t border-dashed border-hairline bg-subtle px-3 py-3 sm:pl-6">
                      {kids.map((c) => <FollowUp key={c.key} field={c} ctx={ctx} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <QuestionCell key={b.key} field={b} ctx={ctx} followUps={followUps(b)} />
        )
      )}
    </div>
  );
}

function hintFor(f: IntakeField, ssnOnFile?: string | null) {
  return f.type === "ssn" && ssnOnFile ? t("Leave it empty to keep the number on file, or type a new one to replace it.") : f.hint;
}

/** An answer the application's unit fills in: read, not typed. */
function AutoValue({ field, value }: { field: IntakeField; value: IntakeValue | undefined }) {
  const said = Array.isArray(value) ? (value as string[]).join(", ") : typeof value === "string" ? value : "";
  return (
    <p className={cn("flex items-center rounded-input border border-dashed border-hairline bg-subtle px-3 py-2 text-body", inputCls, said ? "text-ink" : "text-muted")}>
      {said || field.placeholder || "—"}
    </p>
  );
}

function QuestionCell({ field: f, ctx, followUps }: { field: IntakeField; ctx: QuestionsCtx; followUps: IntakeField[] }) {
  if (f.auto) {
    return (
      <div data-intake-key={f.key} className={cn("col-span-12 min-w-0", SPAN[f.span ?? 6])}>
        <Field label={f.label} hint={f.hint}>
          <AutoValue field={f} value={ctx.values[f.key]} />
        </Field>
      </div>
    );
  }
  return (
    <div data-intake-key={f.key} onBlur={() => ctx.touch(f.key)} className={cn("col-span-12 min-w-0", SPAN[spanOf(f)])}>
      {f.type === "flag" ? (
        <HighAcuityToggle checked={ctx.values[f.key] === "Yes"} onChange={(on) => ctx.onChange(f.key, on ? "Yes" : undefined)} />
      ) : f.type === "check" ? (
        <CheckTile label={f.options?.[0] ?? f.label} title={f.hint} checked={ctx.values[f.key] === (f.options?.[0] ?? "Yes")} onChange={(on) => ctx.onChange(f.key, on ? f.options?.[0] ?? "Yes" : undefined)} />
      ) : (
        <Field label={<>{f.label}{f.required && <Star />}</>} hint={hintFor(f, ctx.ssnOnFile)}>
          <IntakeInput field={f} value={ctx.values[f.key]} onChange={(v) => ctx.onChange(f.key, v)} ssnOnFile={ctx.ssnOnFile} languages={ctx.languages} />
        </Field>
      )}
      <Problem text={ctx.problemFor(f)} />
      {followUps.length > 0 && (
        <div className="mt-3 space-y-3 border-l-2 border-hairline pl-3">
          {followUps.map((c) => <FollowUp key={c.key} field={c} ctx={ctx} />)}
        </div>
      )}
    </div>
  );
}

/** A question drawn under the one it depends on. */
function FollowUp({ field: c, ctx }: { field: IntakeField; ctx: QuestionsCtx }) {
  return (
    <div data-intake-key={c.key} onBlur={() => ctx.touch(c.key)} className="min-w-0">
      {c.type === "yesno" ? (
        <YesNoLine field={c} value={ctx.values[c.key]} onChange={(v) => ctx.onChange(c.key, v)} />
      ) : (
        <Field label={<>{c.label}{c.required && <Star />}</>} hint={c.hint}>
          <IntakeInput field={c} value={ctx.values[c.key]} onChange={(v) => ctx.onChange(c.key, v)} languages={ctx.languages} />
        </Field>
      )}
      <Problem text={ctx.problemFor(c)} />
    </div>
  );
}

function YesNoLine({ field, value, onChange, className }: { field: IntakeField; value: IntakeValue | undefined; onChange: (v: IntakeValue | undefined) => void; className?: string }) {
  const id = useId();
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5", className)}>
      <span id={id} className="min-w-0 flex-1 text-label font-semibold text-ink">
        {field.label}
        {field.required && <Star />}
      </span>
      <Segmented options={field.options ?? ["Yes", "No"]} value={typeof value === "string" ? value : undefined} onChange={onChange} labelledBy={id} />
    </div>
  );
}

/** A handful of short choices side by side; tapping the chosen one again clears it. */
function Segmented({ options, value, onChange, labelledBy, block }: {
  options: string[];
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  labelledBy?: string;
  /** As wide as its box, the choices sharing it (a question of its own rather than a row). */
  block?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className={cn("gap-0.5 rounded-input border border-hairline bg-surface p-0.5", block ? "grid w-full auto-cols-fr grid-flow-col" : "inline-flex shrink-0")}
    >
      {options.map((o) => {
        const on = value === o;
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(on ? undefined : o)}
            className={cn(
              "min-h-[40px] min-w-[64px] rounded-[6px] px-3 text-label transition-colors md:min-h-8 touch:min-h-11",
              on ? "bg-navsel font-bold text-accent ring-1 ring-inset ring-accent/50 dark:text-white" : "font-medium text-ink hover:bg-navsel/60"
            )}
          >
            {choiceWords(o)}
          </button>
        );
      })}
    </div>
  );
}

/** Longer lists of choices as a tidy grid of tiles: radio buttons, or tick boxes for a "multi". */
/**
 * Each tile's chrome around its label: the border (2), padding (24), the box (16)
 * and the space after it (10), plus 2 to spare for rounding.
 */
const TILE_CHROME = 54;

/**
 * Choices as tiles. Every label stays on one line: the columns are as wide as
 * the longest label (measured in the bold a picked tile uses), and the grid
 * fits as many as that allows, up to `cols`. Where even one label is too wide
 * for the row (a phone), that list's labels shrink to fit, to 85% at most; past
 * that (a very small phone) a label wraps rather than being cut off.
 */
function ChoiceGrid({ options, picked, multi, onPick, cols, label }: {
  options: string[];
  picked: string[];
  multi?: boolean;
  onPick: (o: string) => void;
  /** The most columns, however short the labels. */
  cols: 2 | 3;
  label: string;
}) {
  const ruler = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [widest, setWidest] = useState(0);
  // The row's width: on a screen narrower than the longest label plus its tile
  // (a phone), the labels get just small enough to stay on one line, down to 85%.
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const key = options.join("|");
  // Measured again when the row changes size: the label text is larger on a phone than on wider screens.
  useLayoutEffect(() => {
    const el = ruler.current;
    if (!el) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      setWidest(Math.ceil(Math.max(0, ...Array.from(el.children, (c) => c.getBoundingClientRect().width))));
    };
    measure();
    // The web font can arrive after the first paint; measure again with it.
    document.fonts?.ready.then(measure).catch(() => {});
    return () => {
      live = false;
    };
  }, [key, room]);
  const shrink = widest && room && widest + TILE_CHROME > room ? Math.max(0.85, (room - TILE_CHROME) / widest) : 1;
  const gap = "0.375rem"; // gap-1.5
  const tile = widest ? `${widest + TILE_CHROME}px` : "12rem";
  // At least one label wide (or the whole row on a narrow screen), and never more than `cols` across.
  const column = `minmax(max(min(100%, ${tile}), calc((100% - ${cols - 1} * ${gap}) / ${cols})), 1fr)`;
  return (
    <div ref={frame} className="relative">
      <div ref={ruler} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 h-0 overflow-hidden whitespace-nowrap text-label font-semibold">
        {options.map((o) => (
          <span key={o} className="inline-block">
            {choiceWords(o)}
          </span>
        ))}
      </div>
      <div
        role={multi ? "group" : "radiogroup"}
        aria-label={label}
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(auto-fill, ${column})` }}
      >
        {options.map((o) => {
          const on = picked.includes(o);
          return (
            <button
              key={o}
              type="button"
              role={multi ? "checkbox" : "radio"}
              aria-checked={on}
              onClick={() => onPick(o)}
              className={cn(
                "flex min-h-[44px] items-center gap-2.5 rounded-input border px-3 py-1.5 text-left text-label transition-colors md:min-h-9",
                on ? "border-accent/50 bg-navsel font-semibold text-accent dark:text-white" : "border-hairline bg-surface text-ink hover:bg-navsel/60"
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid h-4 w-4 shrink-0 place-items-center border",
                  multi ? "rounded-[4px]" : "rounded-full",
                  on ? "border-accent bg-accent text-white" : "border-ink/30 bg-surface"
                )}
              >
                {on && (multi ? <Check className="h-3 w-3" strokeWidth={3} /> : <span className="h-1.5 w-1.5 rounded-full bg-white" />)}
              </span>
              <span className="min-w-0" style={shrink < 1 ? { fontSize: `${shrink}em` } : undefined}>
                {choiceWords(o)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function NoneBox({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="mt-1.5 flex min-h-[36px] w-fit cursor-pointer items-center gap-2 text-label text-ink">
      <Checkbox checked={on} onCheckedChange={(c) => onChange(c === true)} />
      {label}
    </label>
  );
}

function IntakeInput({ field, value, onChange, ssnOnFile, languages = [] }: {
  field: IntakeField;
  value: IntakeValue | undefined;
  onChange: (v: IntakeValue | undefined) => void;
  ssnOnFile?: string | null;
  languages?: string[];
}) {
  const none = Boolean(field.none) && value === field.none;
  const str = typeof value === "string" && !none ? value : "";
  const noneBox = field.none ? <NoneBox label={field.none} on={none} onChange={(on) => onChange(on ? field.none : undefined)} /> : null;
  const text = (v: string) => onChange(v === "" ? undefined : v);
  switch (field.type) {
    case "textarea":
      return <Textarea value={str} onChange={(e) => text(e.target.value)} placeholder={field.placeholder} rows={3} />;
    case "describe":
      return (
        <>
          <Textarea value={str} onChange={(e) => text(e.target.value)} placeholder={field.placeholder} disabled={none} rows={2} />
          {noneBox}
        </>
      );
    case "date":
      // A date of birth is typed, or picked year → month → day; other dates (admission) are recent.
      if (field.column === "dateOfBirth") return <BirthDateInput value={str || undefined} onChange={onChange} label={field.label} />;
      return <Input type="date" value={str} min="1900-01-01" max={formatDateInput(new Date())} onChange={(e) => text(e.target.value)} className={inputCls} />;
    case "month":
      return <MonthInput field={field} value={value} onChange={onChange} />;
    case "phone":
      return (
        <>
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={str}
            onChange={(e) => text(typePhone(e.target.value))}
            disabled={none}
            placeholder="(212) 555-0100"
            className={cn(inputCls, "tabular")}
          />
          {noneBox}
        </>
      );
    case "email":
      return (
        <Input
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={str}
          onChange={(e) => text(typeEmail(e.target.value))}
          onBlur={() => str && str !== tidyEmail(str) && text(tidyEmail(str))}
          placeholder="name@example.com"
          className={inputCls}
        />
      );
    case "ssn":
      return (
        <>
          <Input
            value={str}
            onChange={(e) => text(typeSsn(e.target.value))}
            disabled={none}
            placeholder={ssnOnFile ? t("{ssn} on file", { ssn: ssnOnFile }) : "123-45-6789"}
            inputMode="numeric"
            autoComplete="off"
            className={cn(inputCls, "font-mono")}
          />
          {noneBox}
        </>
      );
    case "cares":
      return <Input value={str} onChange={(e) => text(typeCares(e.target.value))} inputMode="numeric" autoComplete="off" placeholder={t("Digits only")} className={cn(inputCls, "font-mono")} />;
    case "language":
      return (
        <SuggestInput
          value={str}
          suggestions={languages}
          onChange={text}
          onBlur={() => str && str !== tidyLanguage(str) && text(tidyLanguage(str))}
          label={field.label}
        />
      );
    case "yesno":
      return <Segmented block options={field.options ?? ["Yes", "No"]} value={str || undefined} onChange={onChange} />;
    case "select": {
      // A long list (an application's unit): a dropdown, its value the id behind the name.
      if (field.choices) {
        return <Select value={str} onChange={(e) => text(e.target.value)} placeholder={field.placeholder ?? t("Pick one")} options={field.choices} className={inputCls} />;
      }
      const options = field.options ?? [];
      // A few short choices side by side (one tap on an iPad); longer ones as a grid of tiles.
      if (options.length <= 4 && options.every((o) => o.length <= 12)) return <Segmented block options={options} value={str || undefined} onChange={onChange} />;
      return <ChoiceGrid options={options} picked={str ? [str] : []} onPick={(o) => onChange(o === str ? undefined : o)} cols={spanOf(field) >= 12 && options.length !== 4 ? 3 : 2} label={field.label} />;
    }
    case "multi": {
      const picked = Array.isArray(value) ? (value as string[]) : [];
      const pick = (o: string) => {
        if (picked.includes(o)) return onChange(picked.filter((p) => p !== o));
        // "No income" / "Client declined" stand alone.
        if (field.exclusive?.includes(o)) return onChange([o]);
        onChange([...picked.filter((p) => !field.exclusive?.includes(p)), o]);
      };
      return <ChoiceGrid multi options={field.options ?? []} picked={picked} onPick={pick} cols={(field.options?.length ?? 0) === 4 ? 2 : 3} label={field.label} />;
    }
    case "contact": {
      const c: IntakeContact = value && typeof value === "object" && !Array.isArray(value) ? (value as IntakeContact) : { name: "", relationship: "", phone: "" };
      const set = (patch: Partial<IntakeContact>) => onChange({ ...c, ...patch });
      return (
        <>
          <div className={cn("grid grid-cols-1 gap-2 sm:grid-cols-[3fr_2fr_2fr]", none && "opacity-50")}>
            <Input placeholder={t("Name")} value={none ? "" : c.name} onChange={(e) => set({ name: e.target.value })} disabled={none} autoComplete="off" className={inputCls} aria-label={t("Emergency contact's name")} />
            <Input placeholder={t("Relationship")} value={none ? "" : c.relationship} onChange={(e) => set({ relationship: e.target.value })} disabled={none} autoComplete="off" className={inputCls} aria-label={t("Relationship")} />
            <Input
              placeholder="(212) 555-0100"
              type="tel"
              inputMode="tel"
              value={none ? "" : c.phone}
              onChange={(e) => set({ phone: typePhone(e.target.value) })}
              disabled={none}
              autoComplete="off"
              className={cn(inputCls, "tabular")}
              aria-label={t("Emergency contact's phone")}
            />
            <Input placeholder={t("Address (if known)")} value={none ? "" : c.address ?? ""} onChange={(e) => set({ address: e.target.value })} disabled={none} autoComplete="off" className={cn(inputCls, "sm:col-span-3")} aria-label={t("Emergency contact's address")} />
          </div>
          {noneBox}
        </>
      );
    }
    case "contacts":
      return <ContactRows value={Array.isArray(value) ? (value as ContactRow[]) : []} onChange={(rows) => onChange(rows)} />;
    case "medications": {
      const rows: IntakeMedication[] = Array.isArray(value) && value.length ? (value as IntakeMedication[]) : [{ name: "" }];
      const update = (i: number, patch: Partial<IntakeMedication>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
      return (
        <div className="space-y-2">
          <div className="hidden grid-cols-[2fr_1fr_1fr_2.25rem] gap-2 px-0.5 text-micro font-semibold text-muted sm:grid">
            <span>{t("Medication")}</span>
            <span>{t("Dose")}</span>
            <span>{t("How often")}</span>
          </div>
          {rows.map((m, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 rounded-input border border-hairline p-2 sm:grid-cols-[2fr_1fr_1fr_2.25rem] sm:border-0 sm:p-0">
              <Input placeholder={t("Medication")} value={m.name} onChange={(e) => update(i, { name: e.target.value })} className={cn(inputCls, "col-span-2 sm:col-span-1")} aria-label={t("Medication name")} />
              <Input placeholder={t("Dose")} value={m.dose ?? ""} onChange={(e) => update(i, { dose: e.target.value })} className={cn(inputCls, "order-3 sm:order-none")} aria-label={t("Dose")} />
              <Input placeholder={t("How often")} value={m.frequency ?? ""} onChange={(e) => update(i, { frequency: e.target.value })} className={cn(inputCls, "order-4 sm:order-none")} aria-label={t("How often")} />
              <Button variant="ghost" size="icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={t("Remove this medication")} className="order-2 justify-self-end sm:order-none">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {rows.length < 30 && (
            <Button variant="secondary" size="sm" onClick={() => onChange([...rows, { name: "" }])}>
              <Plus className="h-3.5 w-3.5" /> {t("Add a medication")}
            </Button>
          )}
        </div>
      );
    }
    default:
      return (
        <Input
          value={str}
          onChange={(e) => text(e.target.value)}
          placeholder={field.placeholder}
          autoComplete="off"
          autoCapitalize={field.key === "firstName" || field.key === "lastName" || field.key === "preferredName" ? "words" : undefined}
          className={inputCls}
        />
      );
  }
}

/** People to call (an application's emergency contacts): a row each, name, relationship, phone and email. */
function ContactRows({ value, onChange }: { value: ContactRow[]; onChange: (rows: ContactRow[]) => void }) {
  const rows = value.length ? value : [{ name: "" }];
  const update = (i: number, patch: Partial<ContactRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      <div className="hidden grid-cols-[3fr_2fr_2fr_3fr_2.25rem] gap-2 px-0.5 text-micro font-semibold text-muted sm:grid">
        <span>{t("Name")}</span>
        <span>{t("Relationship")}</span>
        <span>{t("Phone")}</span>
        <span>{t("Email")}</span>
      </div>
      {rows.map((c, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 rounded-input border border-hairline p-2 sm:grid-cols-[3fr_2fr_2fr_3fr_2.25rem] sm:border-0 sm:p-0">
          <Input placeholder={t("Name")} value={c.name} onChange={(e) => update(i, { name: e.target.value })} autoComplete="off" autoCapitalize="words" className={cn(inputCls, "col-span-2 sm:col-span-1")} aria-label={t("Contact's name")} />
          <Input placeholder={t("Relationship")} value={c.relationship ?? ""} onChange={(e) => update(i, { relationship: e.target.value })} autoComplete="off" className={cn(inputCls, "order-3 sm:order-none")} aria-label={t("Relationship")} />
          <Input
            placeholder="(212) 555-0100"
            type="tel"
            inputMode="tel"
            value={c.phone ?? ""}
            onChange={(e) => update(i, { phone: typePhone(e.target.value) })}
            autoComplete="off"
            className={cn(inputCls, "order-4 col-span-2 tabular sm:order-none sm:col-span-1")}
            aria-label={t("Contact's phone")}
          />
          <Input
            placeholder="name@example.com"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={c.email ?? ""}
            onChange={(e) => update(i, { email: typeEmail(e.target.value) })}
            autoComplete="off"
            className={cn(inputCls, "order-5 col-span-3 sm:order-none sm:col-span-1")}
            aria-label={t("Contact's email")}
          />
          <Button variant="ghost" size="icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={t("Remove this contact")} className="order-2 justify-self-end sm:order-none">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {rows.length < 10 && (
        <Button variant="secondary" size="sm" onClick={() => onChange([...rows, { name: "" }])}>
          <Plus className="h-3.5 w-3.5" /> {t("Add a contact")}
        </Button>
      )}
    </div>
  );
}

/** A month and a year ("2024-03"), or the field's "not sure" box. */
function MonthInput({ field, value, onChange }: { field: IntakeField; value: IntakeValue | undefined; onChange: (v: IntakeValue | undefined) => void }) {
  const none = Boolean(field.none) && value === field.none;
  const parsed = typeof value === "string" && /^\d{4}-\d{2}$/.test(value) ? value.split("-") : null;
  const [year, setYear] = useState(parsed?.[0] ?? "");
  const [month, setMonth] = useState(parsed?.[1] ?? "");
  useEffect(() => {
    if (parsed) {
      setYear(parsed[0]);
      setMonth(parsed[1]);
    }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = new Date();
  const thisYear = now.getFullYear();
  const set = (y: string, m: string) => {
    setYear(y);
    setMonth(m);
    onChange(y && m ? `${y}-${m}` : undefined);
  };
  const years = Array.from({ length: thisYear - 1939 }, (_, i) => String(thisYear - i));
  return (
    <>
      <div className={cn("grid grid-cols-[1fr_7rem] gap-2", none && "opacity-50")}>
        <Select value={none ? "" : month} onChange={(e) => set(year, e.target.value)} disabled={none} placeholder={t("Month")} className={inputCls} aria-label={t("{field}: month", { field: field.label })}>
          {MONTH_NAMES.map((_, i) => {
            const v = String(i + 1).padStart(2, "0");
            // The month's name in the person's language (the value stays its number).
            const name = dateFormat({ month: "long" }).format(new Date(2000, i, 15));
            return (
              <option key={v} value={v} disabled={year === String(thisYear) && i > now.getMonth()}>
                {name.charAt(0).toUpperCase() + name.slice(1)}
              </option>
            );
          })}
        </Select>
        <Select
          value={none ? "" : year}
          onChange={(e) => set(e.target.value, month)}
          disabled={none}
          placeholder={t("Year")}
          className={cn(inputCls, "tabular")}
          aria-label={t("{field}: year", { field: field.label })}
          options={years.map((y) => ({ value: y, label: y }))}
        />
      </div>
      {field.none && <NoneBox label={field.none} on={none} onChange={(on) => onChange(on ? field.none : year && month ? `${year}-${month}` : undefined)} />}
    </>
  );
}

// ── Reading ──────────────────────────────────────────────────────────────

const Blank = () => <span className="text-muted">—</span>;

function fmtYmd(v: string): string {
  const [y, m, d] = v.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? v : dateFormat({ month: "short", day: "numeric", year: "numeric" }).format(date);
}

function IntakeValueView({ field, value, tenantId, ssnMasked, age }: { field: IntakeField; value: IntakeValue | undefined; tenantId: string; ssnMasked: string | null; age?: number | null }) {
  if (field.type === "ssn") return ssnMasked ? <SsnValue tenantId={tenantId} masked={ssnMasked} /> : isEmpty(value) ? <Blank /> : <>{String(value)}</>;
  if (field.type === "flag") return value === "Yes" ? <HighAcuityFlag /> : <>{t("No")}</>;
  if (isEmpty(value)) return <Blank />;
  if (field.none && value === field.none) return <span className="text-muted">{field.none}</span>;
  switch (field.type) {
    case "date":
      return (
        <>
          {fmtYmd(String(value))}
          {field.key === "dateOfBirth" && age != null && <span className="text-muted"> · {t("age {n}", { n: age })}</span>}
        </>
      );
    case "month":
      return <>{monthWords(String(value))}</>;
    case "phone":
      return <a href={`tel:${String(value).replace(/[^\d+]/g, "")}`} className="tabular text-accent hover:underline">{String(value)}</a>;
    case "email":
      return <a href={`mailto:${String(value)}`} className="break-all text-accent hover:underline">{String(value)}</a>;
    case "cares":
      return <span className="font-mono">{String(value)}</span>;
    case "multi":
      return <>{(value as string[]).join(", ")}</>;
    case "contact": {
      const c = value as IntakeContact;
      return (
        <>
          <span className="font-semibold">{c.name}</span>
          {c.relationship && <span className="text-muted"> · {c.relationship}</span>}
          <span className="block text-micro text-muted">
            {c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="tabular text-accent hover:underline">{c.phone}</a>}
            {c.phone && c.address && " · "}
            {c.address}
          </span>
        </>
      );
    }
    case "medications":
      return (
        <ul className="space-y-1">
          {(value as IntakeMedication[]).map((m, i) => (
            <li key={i}>
              <span className="font-semibold">{m.name}</span>
              {(m.dose || m.frequency) && <span className="text-muted"> · {[m.dose, m.frequency].filter(Boolean).join(", ")}</span>}
            </li>
          ))}
        </ul>
      );
    default:
      return <span className="whitespace-pre-wrap">{String(value)}</span>;
  }
}

function SsnValue({ tenantId, masked }: { tenantId: string; masked: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [full, setFull] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function reveal() {
    setBusy(true);
    try {
      const { ssn } = await intakeApi.revealSsn(tenantId);
      setFull(ssn);
      // The look is in the resident's History now.
      void qc.invalidateQueries({ queryKey: qk.tenant(tenantId) });
      // Back to the last four after half a minute.
      window.setTimeout(() => setFull(null), 30_000);
    } catch (e) {
      toast(errorMessage(e, t("Could not show the number.")), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{full ?? masked}</span>
      <button
        type="button"
        onClick={() => (full ? setFull(null) : void reveal())}
        disabled={busy}
        className="inline-flex items-center gap-1 text-micro font-semibold text-accent hover:underline"
        title={full ? t("Hide") : t("Show the whole number (recorded in the audit log)")}
      >
        {full ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        {full ? t("Hide") : t("Show")}
      </button>
    </span>
  );
}

// ── The resident page's card ─────────────────────────────────────────────

/** Case management's client information that the profile already asks: left out of it when both are shown. */
const ASKED_HERE = [
  "dateOfBirth",
  "ssn",
  "phone",
  "email",
  "emergencyContacts",
  "sex",
  "genderIdentity",
  "genderIdentityOther",
  "pronouns",
  "pronounsOther",
  "raceEthnicity",
  "raceEthnicityDetail",
  "preferredLanguage",
  "preferredLanguageOther",
  "veteranStatus",
  "militaryEntryYear",
  "militarySeparationYear",
  "theatersOfOperation",
  "militaryBranch",
  "dischargeStatus",
];

/**
 * Everything about a shelter resident in one place: their roster details and
 * the intake, a section at a time in the order of the paper form, then (when
 * case management is on) the rest of their client information. Each section
 * is edited on its own; Export DHS form prints it as the paper form.
 */
export function ShelterProfileCard({ tenant }: { tenant: TenantDetail }) {
  const { can } = useAuth();
  const caseManagement = useCaseManagement();
  const { data, isError } = useShelterIntake(tenant.id, true);
  const intakeOn = data?.enabled ? data : null;
  const { data: meta, isError: metaError } = useIntakeFields(true);
  const seesSensitive = Boolean(intakeOn?.canSeeSensitive);
  const sensitive = useShelterIntakeSensitive(tenant.id, seesSensitive);
  const [open, setOpen] = useState<Set<string>>(() => new Set(["admission", "identity", "contact"]));
  const [editing, setEditing] = useState<string | null>(null);

  if (!meta) {
    return (
      <Card className="mb-4 flex items-center gap-2 p-5 text-label text-muted">
        {metaError ? t("Couldn't load the client profile. It needs a connection the first time.") : <><Spinner className="h-4 w-4" /> {t("Loading the client profile…")}</>}
      </Card>
    );
  }
  const intake = intakeOn?.intake ?? null;
  const active = tenant.status === "active";
  const canEditRoster = active && can("roster.edit");
  const canEdit = Boolean(intakeOn?.canEdit) && canEditRoster;
  const onFile = { ...rosterValuesOf(tenant), ...(intake?.values ?? {}) };
  const standard = withoutHiddenEmpty(meta.sections.filter((s) => !s.sensitive), onFile);
  const locked = meta.sections.filter((s) => s.sensitive);
  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const block = (s: IntakeSection, values: IntakeDraft, version: number, ssnMasked: string | null, editable: boolean) => (
    <SectionBlock
      key={s.key}
      section={s}
      tenant={tenant}
      values={values}
      version={version}
      ssnMasked={ssnMasked}
      age={intake?.age ?? null}
      languages={meta.languages}
      canEdit={editable && editing === null}
      open={open.has(s.key) || editing === s.key}
      onToggle={() => toggle(s.key)}
      editing={editing === s.key}
      onEdit={(e) => setEditing(e ? s.key : null)}
    />
  );

  return (
    <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "35ms" }}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-heading text-lead font-extrabold text-ink">{t("Client profile")}</h2>
          <p className="text-micro text-muted">
            {intake?.age != null && <span className="font-semibold text-ink">{t("Age {n}", { n: intake.age })}</span>}
            {intake?.age != null && intake.updatedAt && " · "}
            {intake?.updatedAt
              ? intake.updatedBy
                ? t("Intake updated {when} by {who}", { when: formatDateTime(intake.updatedAt), who: intake.updatedBy })
                : t("Intake updated {when}", { when: formatDateTime(intake.updatedAt) })
              : null}
          </p>
        </div>
        {intakeOn && <DhsExportButton tenant={tenant} />}
      </div>
      {isError && !intakeOn && (
        <p className="mb-3 rounded-input bg-subtle px-3 py-2 text-label text-muted">{t("Couldn't load the intake answers. They need a connection.")}</p>
      )}
      {intake && !intake.recorded && (
        <p className="mb-3 rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
          {t("No intake on file: they were added before shelters recorded it here.")}{canEdit ? ` ${t("Fill it in a section at a time with Edit.")}` : ""}
        </p>
      )}
      <div className="divide-y divide-hairline rounded-card border border-hairline">
        {standard.map((s) => block(s, onFile, intake?.version ?? 0, null, intakeOn ? canEdit : false))}
        {intakeOn &&
          (seesSensitive ? (
            sensitive.data ? (
              locked.map((s) => block(s, sensitive.data!.values, sensitive.data!.version, sensitive.data!.ssn?.masked ?? null, Boolean(intakeOn.canEditSensitive)))
            ) : (
              <p className="flex items-center gap-2 px-3 py-3 text-label text-muted">
                {sensitive.isError ? t("Couldn't load the sensitive information. It needs a connection.") : <><Spinner className="h-4 w-4" /> {t("Loading the sensitive information…")}</>}
              </p>
            )
          ) : (
            <div className="flex items-start gap-2.5 px-3 py-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <p className="text-label text-muted">
                <span className="font-semibold text-ink">{t("Sensitive information")}</span> ({locked.map((s) => s.title).join(", ")}). {t("Only Admins, Site Managers and people an Admin allows can see it.")}
              </p>
            </div>
          ))}
        {caseManagement && can("clients.view") && <ClientInfoCard tenant={tenant} embedded omit={ASKED_HERE} />}
      </div>
    </Card>
  );
}

/** Export DHS form: the profile printed as the shelters' paper intake form (a PDF; each one is in the audit log). */
function DhsExportButton({ tenant }: { tenant: TenantDetail }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function go() {
    // A phone or iPad opens the PDF in its own tab (its share sheet has Print and Save):
    // the tab is opened now, while the tap still counts, and filled once the PDF is ready.
    const tab = mobileBrowser() ? window.open("", "_blank") : null;
    setBusy(true);
    try {
      const { blob, name } = await intakeApi.dhsPdf(tenant.id);
      const url = URL.createObjectURL(blob);
      if (tab) tab.location.href = url;
      else {
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      // The printout is in their History now.
      void qc.invalidateQueries({ queryKey: qk.tenant(tenant.id) });
    } catch (e) {
      tab?.close();
      toast(errorMessage(e, t("Could not make the DHS form.")), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="secondary" size="sm" onClick={() => void go()} disabled={busy} title={t("The profile on the shelters' DHS intake form, as a PDF")}>
      {busy ? <Spinner className="h-3.5 w-3.5" /> : <FileDown className="h-3.5 w-3.5" />}
      {busy ? t("Making the PDF…") : t("Export DHS form")}
    </Button>
  );
}

type BlockProps = {
  section: IntakeSection;
  tenant: TenantDetail;
  values: IntakeDraft;
  version: number;
  ssnMasked: string | null;
  age: number | null;
  languages: string[];
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
  editing: boolean;
  onEdit: (on: boolean) => void;
};

function SectionBlock(props: BlockProps) {
  const { section, values, editing } = props;
  const shown = section.fields.filter((f) => intakeApplies(f, values) && f.type !== "flag");
  const answered = shown.filter((f) => (f.type === "ssn" ? Boolean(props.ssnMasked) || !isEmpty(values[f.key]) : !isEmpty(values[f.key]))).length;
  return (
    <section>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={props.onToggle} disabled={editing} className="flex min-h-[36px] flex-1 flex-wrap items-center gap-2 text-left" aria-expanded={props.open}>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform", !props.open && "-rotate-90")} />
          <span className="font-heading text-body font-bold text-ink">{section.title}</span>
          {section.sensitive && <SensitiveTag />}
          <span className="text-micro text-muted">{t("{n} of {total}", { n: answered, total: shown.length })}</span>
        </button>
        {props.canEdit && !editing && (
          <Button size="sm" variant="ghost" onClick={() => props.onEdit(true)} aria-label={t("Edit {section}", { section: section.title })}>
            <Pencil className="h-3.5 w-3.5" /> {t("Edit")}
          </Button>
        )}
      </div>
      {props.open && (
        <div className="px-3 pb-4">
          {section.description && <p className="mb-3 text-micro text-muted">{section.description}</p>}
          {editing ? <SectionEditor {...props} /> : <SectionView {...props} />}
        </div>
      )}
    </section>
  );
}

/** The read view: the same grid as the questions, so a section looks the same read and edited. */
function SectionView({ section, tenant, values, ssnMasked, age }: BlockProps) {
  const fields = section.fields.filter((f) => intakeApplies(f, values));
  const parentSpan = (f: IntakeField) => {
    const p = f.attach ? section.fields.find((x) => x.key === f.showIf?.key) : undefined;
    return p && !WHOLE_ROW.has(f.type) ? (p.type === "yesno" ? 6 : spanOf(p)) : spanOf(f);
  };
  return (
    <dl className="grid grid-cols-12 gap-x-4 gap-y-3 text-label">
      {fields.map((f) => (
        <div key={f.key} className={cn("col-span-12 min-w-0", SPAN[f.type === "yesno" ? 6 : parentSpan(f)])}>
          <dt className="text-micro font-semibold text-muted">{f.label}</dt>
          <dd className="mt-0.5 break-words text-ink">
            <IntakeValueView field={f} value={values[f.key]} tenantId={tenant.id} ssnMasked={ssnMasked} age={age} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SectionEditor({ section, tenant, values, version, ssnMasked, languages, onEdit }: BlockProps) {
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<IntakeDraft>(() => ({ ...values }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const found = intakeProblems([section], draft, { ssnOnFile: Boolean(ssnMasked), required: false });
    const has = (key: string) => section.fields.some((f) => f.key === key);
    if (has("firstName") && !String(draft.firstName ?? "").trim()) found.firstName = t("Required.");
    if (has("caresId") && values.caresId && !String(draft.caresId ?? "").trim()) found.caresId = t("A CARES # can be corrected but not removed.");
    if (Object.keys(found).length) {
      setErrors(found);
      setFormError(null);
      return;
    }

    const roster: Record<string, unknown> = {};
    const changes: Record<string, unknown> = {};
    for (const f of section.fields) {
      const next = intakeApplies(f, draft) ? draft[f.key] : undefined;
      if (f.roster) {
        const out = rosterOut(f, next);
        if (out !== rosterOut(f, values[f.key])) roster[f.key] = out;
        continue;
      }
      // The SSN box starts empty: empty means "keep the number on file".
      if (f.type === "ssn") {
        if (!isEmpty(next) && !same(next, values[f.key])) changes[f.key] = next;
        else if (isEmpty(next) && !isEmpty(values[f.key]) && !ssnMasked) changes[f.key] = null;
        continue;
      }
      if (!same(intakeOut(f, next) ?? undefined, values[f.key])) changes[f.key] = intakeOut(f, next);
    }
    if (Object.keys(roster).length === 0 && Object.keys(changes).length === 0) return onEdit(false);

    setBusy(true);
    setFormError(null);
    let rosterSaved = false;
    try {
      // The roster's own fields with the resident (checked against the version this page loaded), the rest with the intake.
      if (Object.keys(roster).length) {
        await rosterApi.update(tenant.id, { version: tenant.version, ...roster });
        rosterSaved = true;
      }
      if (Object.keys(changes).length) await intakeApi.update(tenant.id, { version, changes });
      await qc.invalidateQueries({ queryKey: ["roster"] });
      toast(t("Saved."));
      onEdit(false);
    } catch (e) {
      if (rosterSaved) void qc.invalidateQueries({ queryKey: ["roster"] });
      const fieldErrors = e instanceof ApiError ? (e.details as { errors?: Record<string, string> } | undefined)?.errors : undefined;
      if (e instanceof ApiError && e.status === 409 && (e.details as { current?: unknown } | undefined)?.current !== undefined) {
        toast(t("Someone else changed this resident while you were editing. Their version is loaded; make your change again."), "error");
        await qc.invalidateQueries({ queryKey: ["roster"] });
        onEdit(false);
      } else if (e instanceof ApiError && e.status === 409 && !rosterSaved && "caresId" in roster) {
        // Someone else on the roster has that CARES number.
        setErrors({ caresId: e.message });
      } else if (e instanceof ApiError && e.status === 409) {
        toast(e.message, "error");
        await qc.invalidateQueries({ queryKey: ["roster"] });
        onEdit(false);
      } else if (fieldErrors && Object.keys(fieldErrors).length) {
        setErrors(fieldErrors);
      } else setFormError(errorMessage(e, t("Could not save.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <IntakeQuestions
        sections={[section]}
        values={draft}
        onChange={(k, v) => {
          setDraft((d) => ({ ...d, [k]: v }));
          setErrors((e) => (e[k] ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
        }}
        errors={errors}
        ssnOnFile={ssnMasked}
        boxed={false}
        languages={languages}
      />
      {formError && <p role="alert" className="mt-3 rounded-input bg-status-redBg px-3 py-2 text-label text-status-redText">{formError}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onEdit(false)} disabled={busy} className="min-h-[44px] md:h-9 md:min-h-0">{t("Cancel")}</Button>
        <Button onClick={() => void save()} disabled={busy} className="min-h-[44px] md:h-9 md:min-h-0">
          {busy ? t("Saving…") : t("Save")}
        </Button>
      </div>
    </div>
  );
}
