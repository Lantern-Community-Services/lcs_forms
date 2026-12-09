import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ClipboardList, Eye, EyeOff, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip } from "@/components/ui/chip";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { intakeApi, qk, useIntakeFields, useShelterIntake, useShelterIntakeSensitive } from "@/lib/queries";
import { cn, errorMessage, formatDateTime } from "@/lib/utils";
import type { IntakeContact, IntakeField, IntakeMedication, IntakeSection, IntakeValue, TenantDetail } from "@/lib/types";

/**
 * A shelter resident's intake (backend services/shelterIntake.ts): the paper
 * Intake Form's questions. IntakeQuestions draws them as inputs (Add resident
 * asks all of them; the resident page one section at a time) and
 * ShelterIntakeCard shows them on the resident's page.
 *
 * The sensitive sections (SSN, citizenship, homelessness and income, health)
 * are read through their own request, kept in memory only, and shown only to
 * people with clients.sensitive. Everyone else sees that they exist and who
 * can see them, nothing more.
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

/**
 * The answers a person still owes, before asking the server (which checks the
 * same and more). `ssnOnFile`: an SSN already saved counts as answered.
 */
export function intakeProblems(sections: IntakeSection[], v: IntakeDraft, opts: { ssnOnFile?: boolean } = {}): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const s of sections) {
    for (const f of s.fields) {
      if (!f.required || !intakeApplies(f, v)) continue;
      const x = v[f.key];
      if (f.type === "ssn" && opts.ssnOnFile && isEmpty(x)) continue;
      if (f.type === "contact" && x && typeof x === "object" && !Array.isArray(x)) {
        const c = x as IntakeContact;
        if (!c.name?.trim() || !c.relationship?.trim() || !c.phone?.trim()) errors[f.key] = "Add their name, how they're related and a phone number.";
        continue;
      }
      if (f.type === "medications" && Array.isArray(x)) {
        const rows = cleanMeds(x as IntakeMedication[]);
        if (!rows.length) errors[f.key] = "Add at least one medication.";
        else if (rows.some((m) => !m.name?.trim())) errors[f.key] = "Each medication needs a name.";
        continue;
      }
      if (isEmpty(x)) errors[f.key] = "Required.";
    }
  }
  return errors;
}

/** What to send for one answer: medication rows tidied, blank contact parts dropped. */
export function intakeOut(f: IntakeField, v: IntakeValue | undefined): IntakeValue | null {
  if (isEmpty(v)) return null;
  if (f.type === "medications" && Array.isArray(v)) {
    const rows = cleanMeds(v as IntakeMedication[]).map((m) => ({ name: m.name.trim(), dose: m.dose?.trim() || undefined, frequency: m.frequency?.trim() || undefined }));
    return rows.length ? rows : null;
  }
  if (f.type === "contact" && v && typeof v === "object" && !Array.isArray(v)) {
    const c = v as IntakeContact;
    return { name: c.name.trim(), relationship: c.relationship.trim(), phone: c.phone.trim(), ...(c.address?.trim() ? { address: c.address.trim() } : {}) };
  }
  return v as IntakeValue;
}

// ── Questions ────────────────────────────────────────────────────────────

const inputCls = "min-h-[44px] md:min-h-9";

export function SensitiveTag() {
  return (
    <span className="inline-flex items-center gap-1 rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-bold text-status-amberText" title="Only Admins, Site Managers and people allowed to see sensitive client information">
      <Lock className="h-3 w-3" /> Sensitive
    </span>
  );
}

/** Some sections' questions as inputs. Answers that stop applying (a showIf) are hidden, and dropped on save. */
export function IntakeQuestions({ sections, values, onChange, errors, ssnOnFile, headings = true }: {
  sections: IntakeSection[];
  values: IntakeDraft;
  onChange: (key: string, v: IntakeValue | undefined) => void;
  errors?: Record<string, string>;
  /** The masked SSN already on file, when editing. */
  ssnOnFile?: string | null;
  headings?: boolean;
}) {
  return (
    <div className="space-y-5">
      {sections.map((s) => (
        <fieldset key={s.key} className="min-w-0">
          {headings && (
            <legend className="mb-2 flex flex-wrap items-center gap-2 font-heading text-body font-bold text-ink">
              {s.title}
              {s.sensitive && <SensitiveTag />}
            </legend>
          )}
          {headings && s.description && <p className="-mt-1 mb-2 text-micro text-muted">{s.description}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {s.fields.filter((f) => intakeApplies(f, values)).map((f) => (
              <div key={f.key} data-intake-key={f.key} className={cn("min-w-0", (f.wide || f.type === "contact" || f.type === "medications") && "sm:col-span-2")}>
                {/* Field ties the label and hint to the input for screen readers. */}
                <Field
                  label={<>{f.label}{f.required && <span className="text-status-redText"> *</span>}</>}
                  hint={f.type === "ssn" && ssnOnFile ? "Leave it empty to keep the number on file, or type a new one to replace it." : f.hint}
                >
                  <IntakeInput field={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} ssnOnFile={ssnOnFile} />
                </Field>
                {errors?.[f.key] && <p role="alert" className="mt-1 text-micro font-semibold text-status-redText">{errors[f.key]}</p>}
              </div>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function NoneBox({ field, value, onChange }: { field: IntakeField; value: IntakeValue | undefined; onChange: (v: IntakeValue | undefined) => void }) {
  if (!field.none) return null;
  const on = value === field.none;
  return (
    <label className="mt-1.5 flex min-h-[36px] cursor-pointer items-center gap-2 text-label text-ink">
      <Checkbox checked={on} onCheckedChange={(c) => onChange(c === true ? field.none : undefined)} />
      {field.none}
    </label>
  );
}

function IntakeInput({ field, value, onChange, ssnOnFile }: { field: IntakeField; value: IntakeValue | undefined; onChange: (v: IntakeValue | undefined) => void; ssnOnFile?: string | null }) {
  const none = Boolean(field.none) && value === field.none;
  const str = typeof value === "string" && !none ? value : "";
  switch (field.type) {
    case "textarea":
      return <Textarea value={str} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} />;
    case "describe":
      return (
        <>
          <Textarea value={str} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} disabled={none} rows={2} />
          <NoneBox field={field} value={value} onChange={onChange} />
        </>
      );
    case "date":
      return <Input type="date" value={str} max={new Date().toISOString().slice(0, 10)} onChange={(e) => onChange(e.target.value)} className={inputCls} />;
    case "phone":
      return (
        <>
          <Input type="tel" autoComplete="off" value={str} onChange={(e) => onChange(e.target.value)} disabled={none} placeholder="(212) 555-0100" className={inputCls} />
          <NoneBox field={field} value={value} onChange={onChange} />
        </>
      );
    case "ssn":
      return (
        <>
          <Input
            value={str}
            onChange={(e) => onChange(e.target.value)}
            disabled={none}
            placeholder={ssnOnFile ? `${ssnOnFile} on file` : "123-45-6789"}
            inputMode="numeric"
            autoComplete="off"
            className={cn(inputCls, "font-mono")}
          />
          <NoneBox field={field} value={value} onChange={onChange} />
        </>
      );
    case "yesno":
    case "select": {
      const options = field.options ?? [];
      // A few choices are chips (one tap on an iPad); a long list is a dropdown.
      if (options.length <= 4) {
        return (
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={field.label}>
            {options.map((o) => (
              <Chip key={o} active={value === o} onClick={() => onChange(value === o ? undefined : o)} className="min-w-[64px] justify-center">
                {o}
              </Chip>
            ))}
          </div>
        );
      }
      return <Select value={str} onChange={(e) => onChange(e.target.value || undefined)} placeholder="Choose…" className={inputCls} options={options.map((o) => ({ value: o, label: o }))} />;
    }
    case "multi": {
      const picked = Array.isArray(value) ? (value as string[]) : [];
      const pick = (o: string) => {
        if (picked.includes(o)) return onChange(picked.filter((p) => p !== o));
        // "No income" / "Client declined" stand alone.
        if (field.exclusive?.includes(o)) return onChange([o]);
        onChange([...picked.filter((p) => !field.exclusive?.includes(p)), o]);
      };
      return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={field.label}>
          {(field.options ?? []).map((o) => (
            <Chip key={o} active={picked.includes(o)} onClick={() => pick(o)} className="whitespace-normal text-left">
              {o}
            </Chip>
          ))}
        </div>
      );
    }
    case "contact": {
      const c: IntakeContact = value && typeof value === "object" && !Array.isArray(value) ? (value as IntakeContact) : { name: "", relationship: "", phone: "" };
      const set = (patch: Partial<IntakeContact>) => onChange({ ...c, ...patch });
      return (
        <>
          <div className={cn("grid grid-cols-1 gap-2 sm:grid-cols-3", none && "opacity-50")}>
            <Input placeholder="Name" value={none ? "" : c.name} onChange={(e) => set({ name: e.target.value })} disabled={none} className={inputCls} aria-label="Emergency contact's name" />
            <Input placeholder="Relationship" value={none ? "" : c.relationship} onChange={(e) => set({ relationship: e.target.value })} disabled={none} className={inputCls} aria-label="Relationship" />
            <Input placeholder="Phone" type="tel" value={none ? "" : c.phone} onChange={(e) => set({ phone: e.target.value })} disabled={none} className={inputCls} aria-label="Emergency contact's phone" />
            <Input placeholder="Address (if known)" value={none ? "" : c.address ?? ""} onChange={(e) => set({ address: e.target.value })} disabled={none} className={cn(inputCls, "sm:col-span-3")} aria-label="Emergency contact's address" />
          </div>
          <NoneBox field={field} value={value} onChange={onChange} />
        </>
      );
    }
    case "medications": {
      const rows: IntakeMedication[] = Array.isArray(value) && value.length ? (value as IntakeMedication[]) : [{ name: "" }];
      const update = (i: number, patch: Partial<IntakeMedication>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
      return (
        <div className="space-y-2">
          {rows.map((m, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 rounded-input border border-hairline p-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
              <Input placeholder="Medication" value={m.name} onChange={(e) => update(i, { name: e.target.value })} className={cn(inputCls, "col-span-2 sm:col-span-1")} aria-label="Medication name" />
              <Input placeholder="Dose" value={m.dose ?? ""} onChange={(e) => update(i, { dose: e.target.value })} className={cn(inputCls, "order-3 sm:order-none")} aria-label="Dose" />
              <Input placeholder="How often" value={m.frequency ?? ""} onChange={(e) => update(i, { frequency: e.target.value })} className={cn(inputCls, "order-4 sm:order-none")} aria-label="How often" />
              <Button variant="ghost" size="icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove this medication" className="order-2 justify-self-end sm:order-none">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {rows.length < 30 && (
            <Button variant="secondary" size="sm" onClick={() => onChange([...rows, { name: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Add a medication
            </Button>
          )}
        </div>
      );
    }
    default:
      return <Input value={str} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} className={inputCls} />;
  }
}

// ── The resident page's card ─────────────────────────────────────────────

export function ShelterIntakeCard({ tenant }: { tenant: TenantDetail }) {
  const { can } = useAuth();
  const allowed = can("roster.intake");
  const { data, isLoading } = useShelterIntake(tenant.id, allowed);
  const on = Boolean(data?.enabled);
  const { data: meta } = useIntakeFields(allowed && on);
  const seesSensitive = Boolean(data?.enabled && data.canSeeSensitive);
  const sensitive = useShelterIntakeSensitive(tenant.id, seesSensitive);
  const [open, setOpen] = useState<Set<string>>(() => new Set(["identity", "emergency", "daily"]));
  const [editing, setEditing] = useState<string | null>(null);

  if (!allowed || (!isLoading && !on)) return null;
  if (!data || !data.enabled || !meta) {
    return (
      <Card className="mb-4 flex items-center gap-2 p-5 text-label text-muted">
        <Spinner className="h-4 w-4" /> Loading the intake…
      </Card>
    );
  }
  const { intake, canEdit, canEditSensitive } = data;
  const standard = meta.sections.filter((s) => !s.sensitive);
  const locked = meta.sections.filter((s) => s.sensitive);
  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "50ms" }}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="kicker flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5" /> Intake</p>
        <p className="text-micro text-muted">
          {intake.age !== null && <span className="font-semibold text-ink">Age {intake.age}</span>}
          {intake.age !== null && intake.updatedAt && " · "}
          {intake.updatedAt ? `Updated ${formatDateTime(intake.updatedAt)}${intake.updatedBy ? ` by ${intake.updatedBy}` : ""}` : null}
        </p>
      </div>
      {!intake.recorded && (
        <p className="mb-3 rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
          No intake on file: they were added before shelters recorded it here.{canEdit ? " Fill it in a section at a time with Edit." : ""}
        </p>
      )}
      <div className="divide-y divide-hairline rounded-card border border-hairline">
        {standard.map((s) => (
          <SectionBlock
            key={s.key}
            section={s}
            tenant={tenant}
            values={intake.values}
            version={intake.version}
            ssnMasked={null}
            canEdit={canEdit}
            open={open.has(s.key) || editing === s.key}
            onToggle={() => toggle(s.key)}
            editing={editing === s.key}
            onEdit={(e) => setEditing(e ? s.key : null)}
          />
        ))}
        {seesSensitive ? (
          sensitive.data ? (
            locked.map((s) => (
              <SectionBlock
                key={s.key}
                section={s}
                tenant={tenant}
                values={sensitive.data!.values}
                version={sensitive.data!.version}
                ssnMasked={sensitive.data!.ssn?.masked ?? null}
                canEdit={canEditSensitive}
                open={open.has(s.key) || editing === s.key}
                onToggle={() => toggle(s.key)}
                editing={editing === s.key}
                onEdit={(e) => setEditing(e ? s.key : null)}
              />
            ))
          ) : (
            <p className="flex items-center gap-2 px-3 py-3 text-label text-muted">
              {sensitive.isError ? "Couldn't load the sensitive information. It needs a connection." : <><Spinner className="h-4 w-4" /> Loading the sensitive information…</>}
            </p>
          )
        ) : (
          <div className="flex items-start gap-2.5 px-3 py-3">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
            <p className="text-label text-muted">
              <span className="font-semibold text-ink">Sensitive information</span> ({locked.map((s) => s.title).join(", ")}). Only Admins, Site Managers and people an Admin allows can see it.
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}

function SectionBlock(props: {
  section: IntakeSection;
  tenant: TenantDetail;
  values: Record<string, IntakeValue>;
  version: number;
  ssnMasked: string | null;
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
  editing: boolean;
  onEdit: (on: boolean) => void;
}) {
  const { section, values, editing } = props;
  const shown = section.fields.filter((f) => intakeApplies(f, values));
  const answered = shown.filter((f) => (f.type === "ssn" ? Boolean(props.ssnMasked) || !isEmpty(values[f.key]) : !isEmpty(values[f.key]))).length;
  return (
    <section>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={props.onToggle} disabled={editing} className="flex min-h-[36px] flex-1 flex-wrap items-center gap-2 text-left" aria-expanded={props.open}>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform", !props.open && "-rotate-90")} />
          <span className="font-heading text-body font-bold text-ink">{section.title}</span>
          {section.sensitive && <SensitiveTag />}
          <span className="text-micro text-muted">{answered} of {shown.length}</span>
        </button>
        {props.canEdit && !editing && (
          <Button size="sm" variant="ghost" onClick={() => props.onEdit(true)} aria-label={`Edit ${section.title}`}>
            <Pencil className="h-3.5 w-3.5" /> Edit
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

function SectionView({ section, tenant, values, ssnMasked }: { section: IntakeSection; tenant: TenantDetail; values: Record<string, IntakeValue>; ssnMasked: string | null }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-label sm:grid-cols-2">
      {section.fields.filter((f) => intakeApplies(f, values)).map((f) => (
        <div key={f.key} className={cn("min-w-0", (f.wide || f.type === "contact" || f.type === "medications") && "sm:col-span-2")}>
          <dt className="text-micro font-semibold text-muted">{f.label}</dt>
          <dd className="mt-0.5 break-words text-ink">
            <IntakeValueView field={f} value={values[f.key]} tenantId={tenant.id} ssnMasked={ssnMasked} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

const Blank = () => <span className="text-muted">—</span>;

function fmtYmd(v: string): string {
  const [y, m, d] = v.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? v : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function IntakeValueView({ field, value, tenantId, ssnMasked }: { field: IntakeField; value: IntakeValue | undefined; tenantId: string; ssnMasked: string | null }) {
  if (field.type === "ssn") return ssnMasked ? <SsnValue tenantId={tenantId} masked={ssnMasked} /> : isEmpty(value) ? <Blank /> : <>{String(value)}</>;
  if (isEmpty(value)) return <Blank />;
  if (field.none && value === field.none) return <span className="text-muted">{field.none}</span>;
  switch (field.type) {
    case "date":
      return <>{fmtYmd(String(value))}</>;
    case "multi":
      return <>{(value as string[]).join(", ")}</>;
    case "contact": {
      const c = value as IntakeContact;
      return (
        <>
          <span className="font-semibold">{c.name}</span>
          {c.relationship && <span className="text-muted"> · {c.relationship}</span>}
          <span className="block text-micro text-muted">{[c.phone, c.address].filter(Boolean).join(" · ")}</span>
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
      toast(errorMessage(e, "Could not show the number."), "error");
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
        title={full ? "Hide" : "Show the whole number (recorded in the audit log)"}
      >
        {full ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        {full ? "Hide" : "Show"}
      </button>
    </span>
  );
}

function SectionEditor({ section, tenant, values, version, ssnMasked, onEdit }: {
  section: IntakeSection;
  tenant: TenantDetail;
  values: Record<string, IntakeValue>;
  version: number;
  ssnMasked: string | null;
  onEdit: (on: boolean) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<IntakeDraft>(() => ({ ...values }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    const changes: Record<string, unknown> = {};
    for (const f of section.fields) {
      const next = intakeApplies(f, draft) ? draft[f.key] : undefined;
      // The SSN box starts empty: empty means "keep the number on file".
      if (f.type === "ssn") {
        if (!isEmpty(next) && !same(next, values[f.key])) changes[f.key] = next;
        else if (isEmpty(next) && !isEmpty(values[f.key]) && !ssnMasked) changes[f.key] = null;
        continue;
      }
      if (!same(intakeOut(f, next) ?? undefined, values[f.key])) changes[f.key] = intakeOut(f, next);
    }
    if (Object.keys(changes).length === 0) return onEdit(false);
    setBusy(true);
    try {
      await intakeApi.update(tenant.id, { version, changes });
      await qc.invalidateQueries({ queryKey: ["roster", "intake", tenant.id] });
      void qc.invalidateQueries({ queryKey: qk.tenant(tenant.id) });
      toast("Saved.");
      onEdit(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        toast(e.message, "error");
        await qc.invalidateQueries({ queryKey: ["roster", "intake", tenant.id] });
        onEdit(false);
      } else if (e instanceof ApiError && (e.details as { errors?: Record<string, string> } | undefined)?.errors) {
        setErrors((e.details as { errors: Record<string, string> }).errors);
      } else toast(errorMessage(e, "Could not save."), "error");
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
        headings={false}
      />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onEdit(false)} disabled={busy}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy} className="min-h-[44px] md:h-9 md:min-h-0">
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}
