import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Eye, EyeOff, IdCard, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input, Textarea } from "@/components/ui/input";
import { BirthDateInput } from "@/components/ui/birth-date-input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { clientApi, rosterApi, useCaseLeadChoices, useClientFields, useClientProfile } from "@/lib/queries";
import { emailProblem, pastDateProblem, phoneProblem, tidyEmail, typeEmail, typePhone } from "@/lib/formats";
import { cn, errorMessage, formatDateTime } from "@/lib/utils";
import { dateFormat, t } from "@/lib/i18n";
import type { ClientField, ClientFieldsMeta, ClientProfile, ClientSection, ClientValue, ContactRow, TenantDetail } from "@/lib/types";
import { CheckTile } from "./CheckTile";
import { HighAcuityToggle } from "./HighAcuity";

/**
 * Client information on a resident's page: what PlanStreet keeps on a case
 * (backend services/clientFields.ts draws the sections). Shown only while the
 * clientInfo setting is on and to people with clients.view; each section opens
 * on its own and is edited on its own, so a long record never turns into one
 * giant form and two people editing different sections rarely collide.
 */
export function ClientInfoCard({ tenant, embedded, omit, withRoster, fallback }: {
  tenant: TenantDetail;
  /** Sections only, inside another card (a shelter resident's profile), under a "Case management" line. */
  embedded?: boolean;
  /** Fields the other card already asks: left out here, and a section with none left is dropped. */
  omit?: string[];
  /**
   * A supportive resident's Client profile, in place of Details: the roster's own
   * fields (names, Yardi ID, High Acuity, staff notes) sit in the sections they
   * belong to, as in a shelter resident's profile (ShelterIntake.tsx).
   */
  withRoster?: boolean;
  /** withRoster: shown instead if client information turns out to be off for them (Details). */
  fallback?: React.ReactNode;
}) {
  const { can } = useAuth();
  const allowed = can("clients.view");
  const { data, isLoading } = useClientProfile(tenant.id, allowed);
  const on = Boolean(data?.enabled);
  const { data: fullMeta } = useClientFields(allowed && on);
  const [open, setOpen] = useState<Set<string>>(() => new Set(embedded ? [] : ["identity", "program"]));
  const [editing, setEditing] = useState<string | null>(null);
  const meta = useMemo(() => {
    if (!fullMeta) return fullMeta;
    let sections = fullMeta.sections;
    if (omit?.length) {
      sections = sections
        .map((s) => ({ ...s, fields: s.fields.filter((f) => !omit.includes(f.key)) }))
        .filter((s) => s.fields.length > 0);
    }
    if (withRoster) sections = withRosterFields(sections);
    return sections === fullMeta.sections ? fullMeta : { ...fullMeta, sections };
  }, [fullMeta, omit, withRoster]);
  // What's on file: the client information, and (withRoster) the roster's own fields from the resident.
  const values = useMemo<Values>(
    () => (data?.enabled ? { ...data.profile.values, ...(withRoster ? rosterValues(tenant) : {}) } : {}),
    [data, withRoster, tenant]
  );

  if (!allowed || (!isLoading && !on)) return withRoster ? <>{fallback}</> : null;
  if (!data || !data.enabled || !meta) {
    if (embedded) {
      return (
        <p className="flex items-center gap-2 px-3 py-3 text-label text-muted">
          <Spinner className="h-4 w-4" /> {t("Loading case management…")}
        </p>
      );
    }
    return (
      <Card className="mb-4 flex items-center gap-2 p-5 text-label text-muted">
        <Spinner className="h-4 w-4" /> {withRoster ? t("Loading the client profile…") : t("Loading client information…")}
      </Card>
    );
  }
  const { profile, canEdit, canSeeSsn } = data;
  // The roster's own fields change with roster.edit, as on Details; the rest with clients.edit.
  const canEditRoster = Boolean(withRoster) && can("roster.edit") && tenant.status === "active";

  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  const blocks = meta.sections.map((section) => (
    <SectionBlock
      key={section.key}
      section={section}
      meta={meta}
      tenant={tenant}
      profile={profile}
      values={values}
      canEdit={canEdit}
      canEditRoster={canEditRoster}
      canSeeSsn={canSeeSsn}
      open={open.has(section.key) || editing === section.key}
      onToggle={() => toggle(section.key)}
      editing={editing === section.key}
      onEdit={(on) => setEditing(on ? section.key : null)}
    />
  ));

  if (embedded) {
    return (
      <>
        <p className="kicker flex items-center gap-1.5 bg-subtle px-3 py-2"><IdCard className="h-3.5 w-3.5" /> {t("Case management")}</p>
        {blocks}
      </>
    );
  }

  const stamp = (
    <>
      {profile.age !== null && <span className="font-semibold text-ink">{t("Age {n}", { n: profile.age })}</span>}
      {profile.age !== null && profile.updatedAt && " · "}
      {profile.updatedAt
        ? profile.updatedBy
          ? t("Updated {when} by {who}", { when: formatDateTime(profile.updatedAt), who: profile.updatedBy })
          : t("Updated {when}", { when: formatDateTime(profile.updatedAt) })
        : t("Nothing recorded yet")}
    </>
  );

  if (withRoster) {
    return (
      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "35ms" }}>
        <div className="mb-3 min-w-0">
          <h2 className="font-heading text-lead font-extrabold text-ink">{t("Client profile")}</h2>
          <p className="text-micro text-muted">{stamp}</p>
        </div>
        <div className="divide-y divide-hairline rounded-card border border-hairline">{blocks}</div>
      </Card>
    );
  }

  return (
    <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "50ms" }}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="kicker flex items-center gap-1.5"><IdCard className="h-3.5 w-3.5" /> {t("Client information")}</p>
        <p className="text-micro text-muted">{stamp}</p>
      </div>
      <div className="divide-y divide-hairline rounded-card border border-hairline">{blocks}</div>
    </Card>
  );
}

// ── The roster's own fields (withRoster) ─────────────────────────────────

/** Built while rendering (withRosterFields, in a useMemo), so the labels are in the person's language. */
const rosterFields = (): Record<string, ClientField> => ({
  firstName: { key: "firstName", label: t("First name"), type: "text", roster: true },
  lastName: { key: "lastName", label: t("Last name"), type: "text", roster: true },
  preferredName: { key: "preferredName", label: t("Goes by"), type: "text", roster: true, hint: t("Shown first everywhere, form dropdowns included.") },
  externalId: { key: "externalId", label: t("Yardi ID"), type: "text", roster: true, hint: t("The property-management ID, if there is one.") },
  highAcuity: { key: "highAcuity", label: t("High Acuity"), type: "flag", roster: true },
  notes: { key: "notes", label: t("Staff notes"), type: "textarea", roster: true, wide: true, hint: t("Staff only: never sent outside Lantern Forms.") },
});

/** Identity's names and IDs in the order a person reads them; the rest of the section after. */
const IDENTITY_ORDER = ["firstName", "middleName", "lastName", "nameSuffix", "preferredName", "dateOfBirth", "ssn", "externalId"];

/**
 * The client information sections with the roster's own fields put in:
 * names, Goes by and Yardi ID under Identity, High Acuity under Program
 * (after the case lead), and Staff notes a section of its own at the end.
 */
function withRosterFields(sections: ClientSection[]): ClientSection[] {
  const ROSTER = rosterFields();
  const placed = new Set<string>();
  const out = sections.map((s) => {
    if (s.key === "identity") {
      const own = new Map(s.fields.map((f) => [f.key, f]));
      const first = IDENTITY_ORDER.map((k) => ROSTER[k] ?? own.get(k)).filter((f): f is ClientField => Boolean(f));
      first.forEach((f) => f.roster && placed.add(f.key));
      return { ...s, fields: [...first, ...s.fields.filter((f) => !first.includes(f))] };
    }
    if (s.key === "program") {
      const at = s.fields.findIndex((f) => f.key === "caseLead") + 1 || s.fields.length;
      placed.add("highAcuity");
      return { ...s, fields: [...s.fields.slice(0, at), ROSTER.highAcuity, ...s.fields.slice(at)] };
    }
    return s;
  });
  // Should Identity or Program ever be missing, their roster fields still show, first.
  const left = ["firstName", "lastName", "preferredName", "externalId", "highAcuity"].filter((k) => !placed.has(k)).map((k) => ROSTER[k]);
  return [
    ...(left.length ? [{ key: "details", title: t("Details"), fields: left }] : []),
    ...out,
    { key: "staffNotes", title: t("Staff notes"), fields: [ROSTER.notes] },
  ];
}

/** The roster's own fields as answers. High Acuity is "Yes" or nothing. */
function rosterValues(tenant: TenantDetail): Values {
  return {
    firstName: tenant.firstName,
    lastName: tenant.lastName || undefined,
    preferredName: tenant.preferredName ?? undefined,
    externalId: tenant.externalId ?? undefined,
    highAcuity: tenant.highAcuity ? "Yes" : undefined,
    notes: tenant.notes ?? undefined,
  };
}

/** What PATCH /api/tenants takes for one of them. */
function rosterOut(f: ClientField, v: ClientValue | undefined): string | boolean | null {
  if (f.type === "flag") return v === "Yes";
  if (typeof v !== "string") return null;
  if (f.type === "textarea") return v.trim() || null;
  return v.replace(/\s+/g, " ").trim() || null;
}

// ── One section ──────────────────────────────────────────────────────────

type Values = Record<string, ClientValue | undefined>;

const applies = (f: ClientField, v: Values) => !f.showIf || (typeof v[f.showIf.key] === "string" && f.showIf.in.includes(v[f.showIf.key] as string));
const isEmpty = (v: ClientValue | undefined) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
const same = (a: ClientValue | undefined, b: ClientValue | undefined) => JSON.stringify(isEmpty(a) ? null : a) === JSON.stringify(isEmpty(b) ? null : b);

type BlockProps = {
  section: ClientSection;
  meta: ClientFieldsMeta;
  tenant: TenantDetail;
  profile: ClientProfile;
  /** What's on file for these fields (the roster's own ones included, withRoster). */
  values: Values;
  /** Client information (clients.edit). */
  canEdit: boolean;
  /** The roster's own fields (roster.edit, withRoster). */
  canEditRoster: boolean;
  canSeeSsn: boolean;
  open: boolean;
  onToggle: () => void;
  editing: boolean;
  onEdit: (on: boolean) => void;
};

const mayChange = (f: ClientField, p: Pick<BlockProps, "canEdit" | "canEditRoster">) => (f.roster ? p.canEditRoster : p.canEdit);

function SectionBlock(props: BlockProps) {
  const { section, profile, values, editing } = props;
  // A yes/no flag (High Acuity) is always answered, so it isn't counted.
  const shown = section.fields.filter((f) => applies(f, values) && f.type !== "flag");
  const counted = profile.ssnHidden ? shown.filter((f) => f.type !== "ssn") : shown;
  const answered = counted.filter((f) => (f.type === "ssn" ? Boolean(profile.ssn) : !isEmpty(values[f.key]))).length;
  const canEditHere = section.fields.some((f) => mayChange(f, props));

  return (
    <section>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button type="button" onClick={props.onToggle} disabled={editing} className="flex min-h-[36px] flex-1 items-center gap-2 text-left" aria-expanded={props.open}>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted transition-transform", !props.open && "-rotate-90")} />
          <span className="font-heading text-body font-bold text-ink">{section.title}</span>
          <span className="text-micro text-muted">
            {t("{n} of {total}", { n: answered, total: counted.length })}
          </span>
        </button>
        {canEditHere && !editing && (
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

// ── Reading ──────────────────────────────────────────────────────────────

function SectionView({ section, tenant, profile, values, canSeeSsn }: BlockProps) {
  const fields = section.fields.filter((f) => applies(f, values));
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-label sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.key} className={cn("min-w-0", f.wide && "sm:col-span-2")}>
            {/* A section that is its one field (Staff notes) doesn't name it twice. */}
            <dt className={cn("text-micro font-semibold text-muted", fields.length === 1 && f.label === section.title && "sr-only")}>{f.label}</dt>
            <dd className={cn("break-words text-ink", !(fields.length === 1 && f.label === section.title) && "mt-0.5", f.type === "textarea" && "whitespace-pre-wrap")}>
              <FieldValue field={f} tenant={tenant} profile={profile} values={values} canSeeSsn={canSeeSsn} />
            </dd>
          </div>
        ))}
      </dl>
  );
}

const Blank = () => <span className="text-muted">—</span>;

/** A shelter resident's SSN is sensitive: only Admins, Site Managers and people an Admin allows see or change it. */
const SensitiveHidden = () => (
  <span className="inline-flex items-center gap-1.5 text-muted">
    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
    {t("Sensitive. Only Admins, Site Managers and people an Admin allows can see it.")}
  </span>
);

function FieldValue({ field, tenant, profile, values, canSeeSsn }: { field: ClientField; tenant: TenantDetail; profile: ClientProfile; values: Values; canSeeSsn: boolean }) {
  const v = values[field.key];
  switch (field.type) {
    case "flag":
      return <>{v === "Yes" ? t("Yes") : t("No")}</>;
    case "ssn":
      if (profile.ssnHidden) return <SensitiveHidden />;
      return profile.ssn ? <SsnValue masked={profile.ssn.masked} canSeeSsn={canSeeSsn} reveal={() => clientApi.revealSsn(tenant.id)} /> : <Blank />;
    case "staff":
      return profile.caseLead ? (
        <>
          {profile.caseLead.name}
          {profile.caseLead.title && <span className="text-muted"> · {profile.caseLead.title}</span>}
          {!profile.caseLead.active && <span className="text-muted"> ({t("no longer active")})</span>}
        </>
      ) : <Blank />;
    case "date":
      return typeof v === "string" ? <>{fmtYmd(v)}{field.key === "dateOfBirth" && profile.age !== null ? <span className="text-muted"> · {t("age {n}", { n: profile.age })}</span> : null}</> : <Blank />;
    case "multi":
      return Array.isArray(v) && v.length ? <>{(v as string[]).join(", ")}</> : <Blank />;
    case "contacts":
      return Array.isArray(v) && v.length ? (
        <ul className="space-y-1.5">
          {(v as ContactRow[]).map((c, i) => (
            <li key={i}>
              <span className="font-semibold">{c.name}</span>
              {c.relationship && <span className="text-muted"> · {c.relationship}</span>}
              {(c.phone || c.email) && <span className="block text-micro text-muted">{[c.phone, c.email].filter(Boolean).join(" · ")}</span>}
            </li>
          ))}
        </ul>
      ) : <Blank />;
    default:
      return isEmpty(v) ? <Blank /> : <>{String(v)}</>;
  }
}

/** An SSN's last four, and for someone allowed (clients.ssn) a Show that asks for the whole number: logged, hidden again after half a minute. */
export function SsnValue({ masked, canSeeSsn, reveal: ask }: { masked: string; canSeeSsn: boolean; reveal: () => Promise<{ ssn: string }> }) {
  const toast = useToast();
  const [full, setFull] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function reveal() {
    setBusy(true);
    try {
      const { ssn } = await ask();
      setFull(ssn);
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
      {canSeeSsn && (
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
      )}
    </span>
  );
}

function fmtYmd(v: string): string {
  const [y, m, d] = v.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? v : dateFormat({ month: "short", day: "numeric", year: "numeric" }).format(date);
}

// ── Editing ──────────────────────────────────────────────────────────────

function SectionEditor(props: BlockProps) {
  const { section, meta, tenant, profile, values, canEdit, canEditRoster, canSeeSsn, onEdit } = props;
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Values>(() => ({ ...values }));
  /** A new SSN typed in; "" leaves the one on file alone. */
  const [ssn, setSsn] = useState("");
  const [clearSsn, setClearSsn] = useState(false);
  const [saving, setSaving] = useState(false);

  const fields = section.fields.filter((f) => applies(f, draft));
  const set = (key: string, value: ClientValue | undefined) => setDraft((d) => ({ ...d, [key]: value }));

  // Only this section's fields, only those this person may change, and only those that changed:
  // client information here, the roster's own fields (withRoster) in `roster`.
  const changes = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const f of section.fields) {
      if (f.type === "ssn" || f.roster || !canEdit) continue;
      let next = applies(f, draft) ? draft[f.key] : undefined;
      if (f.type === "contacts" && Array.isArray(next)) next = cleanContacts(next as ContactRow[]);
      if (!same(next, values[f.key])) out[f.key] = isEmpty(next) ? null : next;
    }
    if (canEdit && ssn.trim()) out.ssn = ssn.trim();
    else if (canEdit && clearSsn) out.ssn = null;
    return out;
  }, [draft, ssn, clearSsn, section, values, canEdit]);
  const roster = useMemo(() => {
    const out: Record<string, unknown> = {};
    if (!canEditRoster) return out;
    for (const f of section.fields) {
      if (!f.roster) continue;
      const next = rosterOut(f, draft[f.key]);
      if (next !== rosterOut(f, values[f.key])) out[f.key] = next;
    }
    return out;
  }, [draft, section, values, canEditRoster]);
  const dirty = Object.keys(changes).length > 0 || Object.keys(roster).length > 0;

  async function save() {
    if ("firstName" in roster && !roster.firstName) return toast(t("First name is required."), "error");
    const problem = changeProblem(section, changes);
    if (problem) return toast(problem, "error");
    setSaving(true);
    let rosterSaved = false;
    try {
      // The roster's own fields with the resident (checked against the version this page has), the rest with the client information.
      if (Object.keys(roster).length) {
        await rosterApi.update(tenant.id, { version: tenant.version, ...roster });
        rosterSaved = true;
      }
      if (Object.keys(changes).length) {
        const res = await clientApi.update(tenant.id, { version: profile.version, changes });
        qc.setQueryData(["roster", "client", tenant.id], res);
      }
      // The resident (names on the roster, their History) picks up the change.
      void qc.invalidateQueries({ queryKey: rosterSaved ? ["roster"] : ["roster", "tenant", tenant.id] });
      toast(t("Saved."));
      onEdit(false);
    } catch (e) {
      if (rosterSaved) void qc.invalidateQueries({ queryKey: ["roster"] });
      if (e instanceof ApiError && e.status === 409) {
        toast(
          rosterSaved || !Object.keys(roster).length
            ? t("Someone else saved this client information while you were editing. Their version is loaded; make your change again.")
            : t("Someone else changed this resident while you were editing. Their version is loaded; make your change again."),
          "error"
        );
        void qc.invalidateQueries({ queryKey: ["roster"] });
        onEdit(false);
      } else toast(errorMessage(e, rosterSaved ? t("The names saved, but not the rest. Try again.") : t("Could not save.")), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((f) =>
          f.type === "flag" && mayChange(f, props) ? (
            <HighAcuityToggle key={f.key} className="sm:col-span-2" checked={draft[f.key] === "Yes"} onChange={(on) => set(f.key, on ? "Yes" : undefined)} />
          ) : (
          <Field key={f.key} label={f.label} hint={mayChange(f, props) ? f.hint : undefined} className={cn((f.wide || f.type === "contacts" || f.type === "multi") && "sm:col-span-2")}>
            {!mayChange(f, props) ? (
              // Shown, not changed: their roster fields without roster.edit, or the reverse.
              <p className="flex min-h-[44px] items-center break-words text-body text-ink md:min-h-9">
                <FieldValue field={f} tenant={tenant} profile={profile} values={values} canSeeSsn={canSeeSsn} />
              </p>
            ) : f.type === "ssn" && profile.ssnHidden ? (
              <SensitiveHidden />
            ) : f.type === "ssn" ? (
              <SsnInput current={profile.ssn?.masked ?? null} value={ssn} onChange={setSsn} cleared={clearSsn} onClear={setClearSsn} />
            ) : (
              <FieldInput field={f} value={draft[f.key]} onChange={(v) => set(f.key, v)} meta={meta} tenant={tenant} />
            )}
          </Field>
          )
        )}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onEdit(false)} disabled={saving} className="min-h-[44px] md:h-9 md:min-h-0">{t("Cancel")}</Button>
        <Button onClick={() => void save()} disabled={!dirty || saving} className="min-h-[44px] md:h-9 md:min-h-0">
          {saving ? t("Saving…") : t("Save")}
        </Button>
      </div>
    </div>
  );
}

const inputCls = "min-h-[44px] md:min-h-9";

/** The first phone number or email address among the changes that isn't one (lib/formats.ts), as a sentence. */
function changeProblem(section: ClientSection, changes: Record<string, unknown>): string | null {
  for (const f of section.fields) {
    const v = changes[f.key];
    if (v === null || v === undefined) continue;
    const p =
      f.type === "phone" ? phoneProblem(String(v)) : f.type === "email" ? emailProblem(String(v)) : f.column === "dateOfBirth" && v !== "" ? pastDateProblem(String(v)) : null;
    if (p) return `${f.label}: ${p}`;
    if (f.type === "contacts" && Array.isArray(v)) {
      for (const c of v as ContactRow[]) {
        const cp = (c.phone && phoneProblem(c.phone)) || (c.email && emailProblem(c.email));
        if (cp) return `${c.name || t("A contact")}: ${cp}`;
      }
    }
  }
  return null;
}

/** Blank rows dropped and blank parts left out, the way the server stores them. */
function cleanContacts(rows: ContactRow[]): ContactRow[] {
  return rows
    .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]).filter(([, v]) => v !== "" && v !== undefined)) as ContactRow)
    .filter((r) => Object.keys(r).length > 0);
}

function FieldInput({ field, value, onChange, meta, tenant }: { field: ClientField; value: ClientValue | undefined; onChange: (v: ClientValue | undefined) => void; meta: ClientFieldsMeta; tenant: TenantDetail }) {
  const str = typeof value === "string" || typeof value === "number" ? String(value) : "";
  switch (field.type) {
    case "textarea":
      return <Textarea value={str} onChange={(e) => onChange(e.target.value)} />;
    case "date":
      if (field.column === "dateOfBirth") return <BirthDateInput value={str || undefined} onChange={(v) => onChange(v ?? "")} label={field.label} />;
      return <Input type="date" value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} />;
    case "year":
      return <Input type="number" inputMode="numeric" min={1900} max={new Date().getFullYear()} value={str} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)} className={inputCls} />;
    case "phone":
      return <Input type="tel" inputMode="tel" autoComplete="off" value={str} onChange={(e) => onChange(typePhone(e.target.value) || undefined)} placeholder="(212) 555-0100" className={cn(inputCls, "tabular")} />;
    case "email":
      return (
        <Input
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={str}
          onChange={(e) => onChange(typeEmail(e.target.value) || undefined)}
          onBlur={() => str && onChange(tidyEmail(str))}
          placeholder="name@example.com"
          className={inputCls}
        />
      );
    case "check": {
      const on = field.options?.[0] ?? "Yes";
      return <CheckTile label={on} checked={value === on} onChange={(c) => onChange(c ? on : undefined)} />;
    }
    case "select":
      return (
        <Select value={str} onChange={(e) => onChange(e.target.value || undefined)} placeholder="—" className={inputCls}
          options={(field.options ?? []).map((o) => ({ value: o, label: o }))} />
      );
    case "multi": {
      const picked = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {(field.options ?? []).map((o) => (
            <Chip key={o} active={picked.includes(o)} onClick={() => onChange(picked.includes(o) ? picked.filter((p) => p !== o) : [...picked, o])} className="whitespace-normal text-left">
              {o}
            </Chip>
          ))}
        </div>
      );
    }
    case "program":
      return <ProgramSelect field={field} value={str} onChange={onChange} meta={meta} siteCode={tenant.site?.code} />;
    case "staff":
      return <StaffSelect tenantId={tenant.id} value={str} onChange={onChange} />;
    case "contacts":
      return <ContactsInput value={Array.isArray(value) ? (value as ContactRow[]) : []} onChange={(rows) => onChange(rows)} />;
    default:
      return <Input value={str} onChange={(e) => onChange(e.target.value)} className={inputCls} />;
  }
}

function SsnInput({ current, value, onChange, cleared, onClear }: { current: string | null; value: string; onChange: (v: string) => void; cleared: boolean; onClear: (v: boolean) => void }) {
  return (
    <div className="space-y-1.5">
      <Input
        value={value}
        onChange={(e) => { onChange(e.target.value); onClear(false); }}
        placeholder={current && !cleared ? t("{ssn} — type a new number to replace it", { ssn: current }) : "123-45-6789"}
        inputMode="numeric"
        autoComplete="off"
        className={cn(inputCls, "font-mono")}
      />
      {current && !value && (
        <button type="button" onClick={() => onClear(!cleared)} className="text-micro font-semibold text-accent hover:underline">
          {cleared ? t("Keep the number on file") : t("Remove the number on file")}
        </button>
      )}
    </div>
  );
}

function ProgramSelect({ field, value, onChange, meta, siteCode }: { field: ClientField; value: string; onChange: (v: string | undefined) => void; meta: ClientFieldsMeta; siteCode?: string }) {
  const [everywhere, setEverywhere] = useState(Boolean(field.allSites));
  const own = meta.programs.filter((p) => p.site === siteCode);
  // Their own building's programs first; every building's when asked (or when the value is elsewhere).
  const showAll = everywhere || own.length === 0 || (value !== "" && !own.some((p) => p.value === value));
  const list = showAll ? meta.programs : own;
  const groups = [...new Set(list.map((p) => p.value.split(" - ")[0]))];
  return (
    <div className="space-y-1.5">
      <Select value={value} onChange={(e) => onChange(e.target.value || undefined)} placeholder="—" className={inputCls}>
        {showAll
          ? groups.map((g) => (
              <optgroup key={g} label={g}>
                {list.filter((p) => p.value.split(" - ")[0] === g).map((p) => <option key={p.value} value={p.value}>{p.value}</option>)}
              </optgroup>
            ))
          : list.map((p) => <option key={p.value} value={p.value}>{p.value}</option>)}
      </Select>
      {!field.allSites && own.length > 0 && (
        <button type="button" onClick={() => setEverywhere(!everywhere)} className="text-micro font-semibold text-accent hover:underline">
          {showAll && everywhere ? t("Only this building's programs") : t("Show every building's programs")}
        </button>
      )}
    </div>
  );
}

function StaffSelect({ tenantId, value, onChange }: { tenantId: string; value: string; onChange: (v: string | undefined) => void }) {
  const { data, isLoading } = useCaseLeadChoices(tenantId, true);
  const options = (data ?? []).map((p) => ({ value: p.id, label: p.title ? `${p.name} — ${p.title}` : p.name }));
  if (value && !options.some((o) => o.value === value)) options.unshift({ value, label: t("Current case lead (not at this site now)") });
  return <Select value={value} onChange={(e) => onChange(e.target.value || undefined)} placeholder={isLoading ? t("Loading staff…") : "—"} options={options} className={inputCls} />;
}

function ContactsInput({ value, onChange }: { value: ContactRow[]; onChange: (rows: ContactRow[]) => void }) {
  const update = (i: number, patch: Partial<ContactRow>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {value.map((row, i) => (
        <div key={i} className="grid grid-cols-1 gap-2 rounded-input border border-hairline p-2 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
          <Input placeholder={t("Name")} value={row.name} onChange={(e) => update(i, { name: e.target.value })} className={inputCls} aria-label={t("Contact name")} />
          <Input placeholder={t("Relationship")} value={row.relationship ?? ""} onChange={(e) => update(i, { relationship: e.target.value })} className={inputCls} aria-label={t("Relationship")} />
          <Input placeholder={t("Phone")} type="tel" inputMode="tel" value={row.phone ?? ""} onChange={(e) => update(i, { phone: typePhone(e.target.value) })} className={cn(inputCls, "tabular")} aria-label={t("Phone")} />
          <Input placeholder={t("Email")} type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={row.email ?? ""} onChange={(e) => update(i, { email: typeEmail(e.target.value) })} onBlur={() => row.email && update(i, { email: tidyEmail(row.email) })} className={inputCls} aria-label={t("Email")} />
          <Button variant="ghost" size="icon" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={t("Remove this contact")} className="justify-self-end">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {value.length < 10 && (
        <Button variant="secondary" size="sm" onClick={() => onChange([...value, { name: "" }])}>
          <Plus className="h-3.5 w-3.5" /> {t("Add a contact")}
        </Button>
      )}
    </div>
  );
}
