import { Prisma, type Site, type Tenant, type TenantProfile } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { badRequest, HttpError } from "../http.js";
import { EMAIL_HINT, normalizeEmail, normalizePhone, oneLine, PHONE_HINT } from "./formats.js";
import { ageOn } from "./clientProfile.js";
import { ssnColumns, ssnDiffers, ssnView } from "./ssnCrypto.js";

/**
 * Shelter intake: the questions on the shelters' paper intake form (Intake
 * Form, pages 1 and 2: identity, demographics, emergency contact and the brief
 * needs assessment), asked when a shelter adds someone to the roster and kept
 * on their page afterwards.
 *
 * Shelters only (Site.siteType "shelter"), on every Lantern Forms site:
 * this is not behind the case management setting.
 *
 * Who sees what:
 *   - Standard sections: anyone with roster.intake at the resident's site
 *     (every role but Arete Staff).
 *   - Sensitive sections (the SSN, citizenship, homelessness and income, health):
 *     only clients.sensitive — Admins, Site Managers, and anyone an Admin has
 *     given "Can see sensitive client information". Read through their own route
 *     (never cached on a device), and never in exports, forms, notifications or
 *     the audit log's change list. The SSN shows as its last four; the whole
 *     number is one click more, and each look is audited.
 *   - Changing it: roster.edit; a sensitive section needs clients.sensitive too.
 *     Adding someone takes the whole intake (whoever adds them asks the questions).
 *
 * Storage: TenantProfile (a resident's client information). The date of birth and
 * SSN are its columns, shared with case management's client information; the
 * other standard answers are TenantProfile.intake and the sensitive ones
 * TenantProfile.intakeSensitive, both JSON. The CARES number is Tenant.caresId,
 * since forms and the roster look people up by it.
 */

export type IntakeFieldType =
  | "text"
  | "textarea"
  | "date"
  /** A month and year, "YYYY-MM" (when they became homeless). */
  | "month"
  | "select"
  | "multi"
  | "yesno"
  /** A US number, kept as "(212) 555-0100"; one starting with + is kept as typed. */
  | "phone"
  | "email"
  /** Text, with the common languages offered as they type. */
  | "language"
  /** Nine digits, kept in TenantProfile.ssn. */
  | "ssn"
  /** One person: { name, relationship, phone, address }. */
  | "contact"
  /** Rows of { name, dose, frequency }. */
  | "medications"
  /** Free text, or the field's `none` answer ("Denies"). */
  | "describe"
  /** The roster's CARES number (Tenant.caresId): digits only. */
  | "cares"
  /** The roster's High Acuity flag. */
  | "flag";

export interface IntakeField {
  key: string;
  label: string;
  type: IntakeFieldType;
  options?: readonly string[];
  /** Options that can't be picked together with any other (a "multi"'s "No income"). */
  exclusive?: readonly string[];
  hint?: string;
  placeholder?: string;
  /** Must be answered when someone is added (while it applies). */
  required?: boolean;
  /** A tick box meaning "has none / denies": counts as an answer and is stored as this text. */
  none?: string;
  /** Asked (and kept) only while another field holds one of these values (or, for a "multi", includes one). */
  showIf?: { key: string; in: readonly string[] };
  /** Drawn under the question it depends on (showIf), in the same place, rather than as a question of its own. */
  attach?: boolean;
  /** Width on wide screens, in twelfths (default 6). Yes/no questions are always a whole row. */
  span?: 3 | 4 | 6 | 8 | 12;
  /** Kept in a TenantProfile column rather than the JSON. */
  column?: "dateOfBirth" | "ssn";
  /**
   * The roster's own field: the Tenant column of the same name (CARES #, names,
   * unit, bed…). Saved with the resident (POST/PATCH /api/tenants), never in the
   * intake; listed here so every screen and the DHS printout lay them out together.
   */
  roster?: boolean;
  /** Left out of the page while empty (an outside ID only imported residents have). */
  hideEmpty?: boolean;
}

export interface IntakeSection {
  key: string;
  title: string;
  description?: string;
  /** Only for clients.sensitive. */
  sensitive: boolean;
  fields: IntakeField[];
}

const YES_NO = ["Yes", "No"] as const;

export const NOT_STATED = "Prefer not to state";
export const SEX_NOT_LISTED = "A sex not listed here";
export const GENDER_NOT_LISTED = "A gender identity not listed here";
const BIRTH_SEX = ["Female", "Male", "Intersex", SEX_NOT_LISTED, NOT_STATED] as const;
const GENDER_IDENTITY = ["Woman", "Man", "Non-binary", "Genderqueer", GENDER_NOT_LISTED, NOT_STATED] as const;

/** Offered as someone types a language (any other is fine too). */
export const COMMON_LANGUAGES = [
  "English", "Spanish", "Haitian Creole", "French", "Russian", "Ukrainian", "Polish", "Yiddish", "Hebrew", "Arabic",
  "Bengali", "Urdu", "Hindi", "Punjabi", "Chinese (Mandarin)", "Chinese (Cantonese)", "Korean", "Japanese", "Vietnamese",
  "Tagalog", "Italian", "Portuguese", "Greek", "Albanian", "Wolof", "Fulani", "Twi", "Amharic", "Somali", "Swahili",
  "American Sign Language",
] as const;

/**
 * The shelter profile, in the order of the paper form: the resident's roster
 * details (roster: true) and the intake's questions, a section at a time.
 */
export const INTAKE_SECTIONS: readonly IntakeSection[] = [
  {
    key: "admission",
    title: "Admission",
    sensitive: false,
    fields: [
      { key: "moveInDate", label: "Date of admission", type: "date", required: true, roster: true, span: 4 },
      { key: "unit", label: "Unit", type: "text", roster: true, span: 4, placeholder: "e.g. 3B" },
      { key: "bed", label: "Bed", type: "text", roster: true, span: 4, placeholder: "e.g. 12" },
      { key: "highAcuity", label: "High Acuity", type: "flag", roster: true, span: 12 },
      { key: "externalId", label: "Outside ID", type: "text", roster: true, span: 6, hideEmpty: true, hint: "Their ID in another system, from an import." },
      { key: "notes", label: "Staff notes", type: "textarea", roster: true, span: 12, hint: "Staff only: never sent outside Lantern Forms." },
    ],
  },
  {
    key: "identity",
    title: "Identity",
    sensitive: false,
    fields: [
      { key: "caresId", label: "CARES #", type: "cares", required: true, roster: true, span: 4, hint: "Their ID on every DHS form." },
      { key: "firstName", label: "First name", type: "text", required: true, roster: true, span: 4 },
      { key: "lastName", label: "Last name", type: "text", required: true, roster: true, span: 4 },
      {
        key: "preferredName",
        label: "Preferred name / AKA",
        type: "text",
        roster: true,
        span: 6,
        hint: "What they like to be called, or another name they go by. Shown first everywhere.",
      },
      { key: "dateOfBirth", label: "Date of birth", type: "date", required: true, column: "dateOfBirth", span: 6 },
      { key: "pronouns", label: "Preferred pronouns", type: "select", required: true, span: 6, options: ["He/him", "She/her", "They/them", "Other"] },
      { key: "pronounsOther", label: "Their pronouns", type: "text", required: true, attach: true, showIf: { key: "pronouns", in: ["Other"] } },
      {
        key: "birthSex",
        label: "Birth sex",
        type: "select",
        required: true,
        span: 12,
        hint: "What sex were they assigned at birth?",
        options: BIRTH_SEX,
      },
      { key: "birthSexOther", label: "Birth sex, in their words", type: "text", required: true, attach: true, showIf: { key: "birthSex", in: [SEX_NOT_LISTED] } },
      {
        key: "genderIdentity",
        label: "Current gender identity",
        type: "multi",
        required: true,
        span: 12,
        hint: "What is their current gender identity? Choose all that apply.",
        options: GENDER_IDENTITY,
        exclusive: [NOT_STATED],
      },
      { key: "genderIdentityOther", label: "Gender identity, in their words", type: "text", required: true, attach: true, showIf: { key: "genderIdentity", in: [GENDER_NOT_LISTED] } },
    ],
  },
  {
    key: "contact",
    title: "Contact",
    sensitive: false,
    fields: [
      { key: "cellPhone", label: "Cell phone", type: "phone", required: true, none: "No phone", span: 6 },
      { key: "email", label: "Email", type: "email", span: 6 },
      { key: "emergencyContact", label: "Emergency contact", type: "contact", required: true, none: "No emergency contact", span: 12 },
    ],
  },
  {
    key: "background",
    title: "Background",
    sensitive: false,
    fields: [
      {
        key: "race",
        label: "Race",
        type: "multi",
        required: true,
        span: 12,
        hint: "Choose all that apply.",
        options: ["American Indian or Alaska Native", "Asian", "Black or African American", "Native Hawaiian or Other Pacific Islander", "White", "Client declined"],
        exclusive: ["Client declined"],
      },
      { key: "ethnicity", label: "Ethnicity", type: "select", required: true, span: 12, options: ["Hispanic/Latino", "Not Hispanic/Not Latino", "Client declined"] },
      { key: "primaryLanguage", label: "Primary language", type: "language", required: true, span: 4 },
      { key: "secondLanguage", label: "Second language", type: "language", span: 4 },
      { key: "englishProficiency", label: "English proficiency", type: "select", required: true, span: 4, options: ["Good", "Fair", "Poor"] },
      {
        key: "maritalStatus",
        label: "Marital status",
        type: "select",
        required: true,
        span: 12,
        options: ["Never married", "Now married", "Widowed", "Divorced", "Separated", "Common law / domestic partnership"],
      },
      { key: "veteran", label: "Veteran", type: "yesno", required: true, options: YES_NO },
      { key: "honorableDischarge", label: "Honorably discharged", type: "yesno", required: true, attach: true, options: YES_NO, showIf: { key: "veteran", in: ["Yes"] } },
    ],
  },
  {
    key: "daily",
    title: "Daily living",
    description: "From the functional assessment. Everyone at the site can see this, so staff on any shift know who needs help (in an evacuation, too).",
    sensitive: false,
    fields: [
      {
        key: "functionalNeeds",
        label: "Needs help walking, eating or with other activities",
        type: "describe",
        required: true,
        none: "No help needed",
        span: 12,
        placeholder: "What they need help with",
      },
    ],
  },
  {
    key: "ssn",
    title: "SSN & citizenship",
    sensitive: true,
    fields: [
      {
        key: "ssn",
        label: "Social Security Number",
        type: "ssn",
        required: true,
        none: "No SSN given",
        column: "ssn",
        span: 6,
        hint: "Shown as its last four digits. The whole number is one more click, and each look is logged.",
      },
      { key: "usCitizen", label: "U.S. citizen", type: "yesno", required: true, options: YES_NO },
      { key: "greenCard", label: "Has a green card", type: "yesno", required: true, attach: true, options: YES_NO, showIf: { key: "usCitizen", in: ["No"] } },
    ],
  },
  {
    key: "homelessness",
    title: "Housing & income",
    sensitive: true,
    fields: [
      { key: "homelessSince", label: "When they became homeless", type: "month", required: true, none: "Not sure", span: 6 },
      { key: "homelessReason", label: "Reason for homelessness", type: "textarea", required: true, span: 12 },
      {
        key: "income",
        label: "Income",
        type: "multi",
        required: true,
        span: 12,
        hint: "Choose all that apply.",
        options: ["SSI / SSD / Social Security", "Employment", "Public Assistance", "Other", "No income"],
        exclusive: ["No income"],
      },
      { key: "incomeOther", label: "Other income", type: "text", required: true, attach: true, showIf: { key: "income", in: ["Other"] } },
      { key: "snap", label: "Receives SNAP (food stamps)", type: "yesno", required: true, options: YES_NO },
    ],
  },
  {
    key: "health",
    title: "Health",
    sensitive: true,
    fields: [
      { key: "primaryCare", label: "Has a primary care provider", type: "yesno", required: true, options: YES_NO },
      { key: "mentalHealthProvider", label: "Has a mental health provider", type: "yesno", required: true, options: YES_NO },
      { key: "prescribedMedication", label: "Prescribed medication", type: "yesno", required: true, options: YES_NO },
      { key: "medications", label: "Current medications", type: "medications", required: true, attach: true, showIf: { key: "prescribedMedication", in: ["Yes"] } },
      { key: "sevenDaySupply", label: "Enough medication for the next 7 days", type: "yesno", required: true, attach: true, options: YES_NO, showIf: { key: "prescribedMedication", in: ["Yes"] } },
      { key: "physicalIllness", label: "Known physical illnesses", type: "describe", required: true, none: "Denies", span: 12, placeholder: "Describe" },
      { key: "mentalIllness", label: "Known mental health illnesses", type: "describe", required: true, none: "Denies", span: 12, placeholder: "Describe" },
    ],
  },
];

/** The intake's own questions: everything above but the roster's fields. */
export const INTAKE_FIELDS: readonly (IntakeField & { sensitive: boolean })[] = INTAKE_SECTIONS.flatMap((s) =>
  s.fields.filter((f) => !f.roster).map((f) => ({ ...f, sensitive: s.sensitive }))
);
const BY_KEY = new Map(INTAKE_FIELDS.map((f) => [f.key, f]));

export const intakeField = (key: string) => BY_KEY.get(key);

/** What the browser needs to draw the profile and the intake (GET /api/tenants/meta/intake-fields). */
export const intakeFieldsView = () => ({ sections: INTAKE_SECTIONS, languages: COMMON_LANGUAGES });

export const isShelter = (site: Pick<Site, "siteType"> | null | undefined) => site?.siteType === "shelter";

// ── Values ──────────────────────────────────────────────────────────────

export type Contact = { name: string; relationship: string; phone: string; address?: string };
export type Medication = { name: string; dose?: string; frequency?: string };
export type IntakeValue = string | string[] | Contact | Medication[];
export type IntakeValues = Record<string, IntakeValue>;

export class IntakeFieldError extends Error {
  constructor(public key: string, message: string) {
    super(message);
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const today = () => new Date().toISOString().slice(0, 10);

/** "english" → "English"; anything with a capital in it is left as typed. */
const capitalized = (v: string) => (v === v.toLowerCase() ? v.replace(/(^|[\s(])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()) : v);

const line = (max: number) => z.string().transform(oneLine).pipe(z.string().max(max));
const contactSchema = z.object({
  name: line(120).pipe(z.string().min(1, "add their name")),
  relationship: line(80).pipe(z.string().min(1, "add how they're related")),
  phone: z.string().max(40),
  address: line(300).optional(),
});
const medicationSchema = z.object({ name: line(120), dose: line(80).optional(), frequency: line(80).optional() });

/**
 * Check one answer. Returns the value to keep, or null to clear it. Throws
 * IntakeFieldError with a message for the person (the key says which field).
 */
export function parseIntakeValue(field: IntakeField, raw: unknown): IntakeValue | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const bad = (why: string) => new IntakeFieldError(field.key, `${field.label}: ${why}`);
  if (field.none && raw === field.none) return field.none;
  switch (field.type) {
    case "text":
    case "language": {
      if (typeof raw !== "string") throw bad("expected text.");
      const v = oneLine(raw);
      if (v.length > 300) throw bad("too long.");
      return v ? (field.type === "language" ? capitalized(v) : v) : null;
    }
    case "textarea":
    case "describe": {
      if (typeof raw !== "string") throw bad("expected text.");
      const v = raw.trim();
      if (v.length > 4000) throw bad("too long.");
      return v || null;
    }
    case "date": {
      if (typeof raw !== "string" || !DATE_RE.test(raw) || Number.isNaN(new Date(`${raw}T00:00:00Z`).getTime())) throw bad("expected a date.");
      if (Number(raw.slice(0, 4)) < 1900 || raw > today()) throw bad("that date is out of range.");
      return raw;
    }
    case "month": {
      const m = typeof raw === "string" ? MONTH_RE.exec(raw) : null;
      if (!m) throw bad("choose a month and a year.");
      if (Number(m[1]) < 1900 || raw > today().slice(0, 7)) throw bad("that month is out of range.");
      return raw as string;
    }
    case "select":
    case "yesno": {
      if (typeof raw !== "string" || !field.options?.includes(raw)) throw bad(`"${String(raw)}" isn't one of the choices.`);
      return raw;
    }
    case "multi": {
      if (!Array.isArray(raw)) throw bad("expected a list.");
      const picked = [...new Set(raw.map(String))];
      const wrong = picked.find((v) => !field.options?.includes(v));
      if (wrong) throw bad(`"${wrong}" isn't one of the choices.`);
      const alone = picked.find((v) => field.exclusive?.includes(v));
      if (alone && picked.length > 1) throw bad(`"${alone}" can't be picked with anything else.`);
      return picked.length ? picked : null;
    }
    case "phone": {
      const v = typeof raw === "string" ? normalizePhone(raw) : null;
      if (!v) throw bad(PHONE_HINT);
      return v;
    }
    case "email": {
      const v = typeof raw === "string" ? normalizeEmail(raw) : null;
      if (!v) throw bad(EMAIL_HINT);
      return v;
    }
    case "ssn": {
      const digits = String(raw).replace(/\D/g, "");
      if (digits.length !== 9) throw bad("needs nine digits.");
      if (/^(000|666|9)/.test(digits) || digits.slice(3, 5) === "00" || digits.slice(5) === "0000") throw bad("that isn't a valid number.");
      return digits;
    }
    case "contact": {
      const r = contactSchema.safeParse(raw);
      if (!r.success) throw bad(r.error.issues[0]?.message ?? "check the contact.");
      const c = r.data;
      const phone = normalizePhone(c.phone);
      if (!phone) throw bad("enter their 10-digit phone number, like (212) 555-0100.");
      return { name: c.name, relationship: c.relationship, phone, ...(c.address ? { address: c.address } : {}) };
    }
    case "medications": {
      const r = z.array(medicationSchema).max(30, "at most 30 medications").safeParse(raw);
      if (!r.success) throw bad(r.error.issues[0]?.message ?? "check the medications.");
      const rows = r.data
        .filter((m) => m.name || m.dose || m.frequency)
        .map((m) => {
          if (!m.name) throw bad("each medication needs a name.");
          return { name: m.name, ...(m.dose ? { dose: m.dose } : {}), ...(m.frequency ? { frequency: m.frequency } : {}) };
        });
      return rows.length ? rows : null;
    }
    case "cares":
    case "flag":
      // The roster's own fields: checked by routes/tenants.ts, never stored in the intake.
      throw bad("is saved with the resident, not the intake.");
  }
}

/** Whether a field is asked, given the other answers. A field that isn't asked isn't kept. */
export function intakeFieldApplies(field: IntakeField, values: Record<string, unknown>): boolean {
  if (!field.showIf) return true;
  const v = values[field.showIf.key];
  if (Array.isArray(v)) return v.some((x) => field.showIf!.in.includes(String(x)));
  return typeof v === "string" && field.showIf.in.includes(v);
}

const answered = (v: unknown) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);

/**
 * The CARES number: digits only (spaces and dashes dropped), 4 to 12 of them.
 * Null for an empty answer. Throws a 400 for anything else.
 */
export function parseCaresId(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const v = String(raw).replace(/[\s-]/g, "");
  if (!v) return null;
  if (!/^\d{4,12}$/.test(v)) throw badRequest("CARES #: digits only (4 to 12 of them).");
  return v;
}

/** An active resident (other than `except`) who already has this CARES number, or null. */
export async function caresHolder(caresId: string, except?: string) {
  return prisma.tenant.findFirst({
    where: { caresId, status: "active", ...(except ? { id: { not: except } } : {}) },
    select: { id: true, firstName: true, lastName: true, preferredName: true, siteId: true, site: { select: { name: true } } },
  });
}

/**
 * Refuse a CARES number another active resident has. Names them and their site
 * only when the person can see that site.
 */
export async function assertCaresFree(caresId: string, canSeeSite: (siteId: string) => boolean, except?: string) {
  const holder = await caresHolder(caresId, except);
  if (!holder) return;
  const who = canSeeSite(holder.siteId)
    ? `${holder.preferredName || holder.firstName} ${holder.lastName}`.trim() + ` at ${holder.site.name}`
    : "someone at another site";
  throw new HttpError(409, `CARES # ${caresId} is already on the roster: ${who}. Check the number, or remove the other record first.`);
}

// ── Reading ─────────────────────────────────────────────────────────────

function parseJson(text: string | null | undefined): IntakeValues {
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as IntakeValues) : {};
  } catch {
    return {}; // A row that won't parse reads as empty rather than breaking the page.
  }
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Intakes recorded before the December 2026 change answered one gender question
 * from the paper form's list (Male, Trans Male, Gender Nonconforming, Other).
 * Read them as today's questions so nothing recorded is lost: Male → Man;
 * Trans Male → Man, and Female at birth when that isn't answered; Gender
 * Nonconforming → not listed, in their words; Other → not listed, with the words
 * they gave. Saved this way the next time the section is saved.
 */
export function upgradeGender(v: IntakeValues): IntakeValues {
  const g = v.genderIdentity;
  if (typeof g !== "string") return v;
  if (g === "Male" || g === "Trans Male") {
    v.genderIdentity = ["Man"];
    if (g === "Trans Male" && !v.birthSex) v.birthSex = "Female";
  } else {
    v.genderIdentity = [GENDER_NOT_LISTED];
    if (g === "Gender Nonconforming") v.genderIdentityOther = "Gender nonconforming";
    else if (g !== "Other" && !v.genderIdentityOther) v.genderIdentityOther = g;
  }
  return v;
}

/** The standard answers, with the date of birth. Never anything sensitive. */
export function standardValues(p: TenantProfile | null): IntakeValues {
  const v = upgradeGender(parseJson(p?.intake));
  for (const k of Object.keys(v)) if (intakeField(k)?.sensitive !== false) delete v[k];
  if (p?.dateOfBirth) v.dateOfBirth = ymd(p.dateOfBirth);
  return v;
}

/** The sensitive answers. The SSN itself is never in it: just the "No SSN given" answer, if that was it. */
export function sensitiveValues(p: TenantProfile | null): IntakeValues {
  const v = parseJson(p?.intakeSensitive);
  for (const k of Object.keys(v)) if (intakeField(k)?.sensitive !== true) delete v[k];
  return v;
}

/** Whether anything has been recorded yet (an intake on file). */
export const hasIntake = (p: TenantProfile | null) => Boolean(p && (p.intake || p.intakeSensitive));

/** What the resident page gets for the standard sections. */
export async function intakeView(p: TenantProfile | null) {
  const values = standardValues(p);
  const editor = p?.updatedById ? await prisma.user.findUnique({ where: { id: p.updatedById }, select: { name: true } }) : null;
  return {
    /** 0 = no client information row yet. A save presents it. */
    version: p?.version ?? 0,
    recorded: hasIntake(p),
    values,
    age: ageOn(values.dateOfBirth as string | undefined),
    updatedAt: p?.updatedAt ?? null,
    updatedBy: editor?.name ?? null,
  };
}

/** What clients.sensitive gets for the sensitive sections. */
export function sensitiveView(p: TenantProfile | null) {
  return {
    version: p?.version ?? 0,
    values: sensitiveValues(p),
    ssn: ssnView(p),
  };
}

// ── Checking and saving ─────────────────────────────────────────────────

export type IntakeChanges = {
  standard: IntakeValues;
  sensitive: IntakeValues;
  dateOfBirth?: string | null;
  /** Nine digits, null to clear, undefined to leave alone. */
  ssn?: string | null;
};

/**
 * Check a whole intake for someone being added: every answer valid, and every
 * required question that applies answered. Returns what to store, or throws a
 * 400 whose details.errors says what's wrong with which field.
 */
export function checkNewIntake(raw: unknown): IntakeChanges {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw badRequest("Fill in the intake.");
  const input = raw as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const values: Record<string, IntakeValue> = {};
  for (const [key, v] of Object.entries(input)) {
    const field = intakeField(key);
    if (!field) {
      errors[key] = `There is no intake question called "${key}".`;
      continue;
    }
    try {
      const parsed = parseIntakeValue(field, v);
      if (parsed !== null) values[key] = parsed;
    } catch (e) {
      if (e instanceof IntakeFieldError) errors[key] = e.message;
      else throw e;
    }
  }
  for (const f of INTAKE_FIELDS) {
    if (!intakeFieldApplies(f, values)) {
      delete values[f.key];
      delete errors[f.key];
      continue;
    }
    if (f.required && !answered(values[f.key]) && !errors[f.key]) errors[f.key] = `${f.label}: required.`;
  }
  const keys = Object.keys(errors);
  if (keys.length) {
    throw new HttpError(400, keys.length === 1 ? errors[keys[0]] : `${keys.length} intake questions need an answer or a fix.`, { errors });
  }
  return split(values);
}

/** Answers (already checked) into where they're kept. */
function split(values: IntakeValues): IntakeChanges {
  const out: IntakeChanges = { standard: {}, sensitive: {} };
  for (const [key, v] of Object.entries(values)) {
    const f = intakeField(key)!;
    if (f.column === "dateOfBirth") out.dateOfBirth = v as string;
    else if (f.column === "ssn") {
      if (v === f.none) out.sensitive.ssn = v;
      else out.ssn = v as string;
    } else if (f.sensitive) out.sensitive[key] = v;
    else out.standard[key] = v;
  }
  return out;
}

/** The columns and JSON for a new resident's TenantProfile (the SSN encrypted for that resident). */
export function newIntakeRow(tenantId: string, c: IntakeChanges, userId: string | null) {
  return {
    dateOfBirth: c.dateOfBirth ? new Date(`${c.dateOfBirth}T00:00:00Z`) : null,
    ...ssnColumns(tenantId, c.ssn ?? null),
    intake: JSON.stringify(c.standard),
    intakeSensitive: JSON.stringify(c.sensitive),
    updatedById: userId,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Save changes to someone's intake. `changes` holds only the fields being
 * changed (null or "" clears one). Answers that stop applying are cleared too.
 * Required questions aren't enforced here: a resident added before the intake
 * existed gets theirs filled in a section at a time. `canSensitive` says whether
 * this person may change (and so see) the sensitive sections.
 *
 * Optimistic: `version` must be the TenantProfile version read (0 for none yet),
 * else 409. Returns the saved row and what changed (field keys; the change list
 * holds values only for standard fields), or null when nothing changed.
 */
export async function saveIntake(opts: {
  tenant: Tenant;
  before: TenantProfile | null;
  version: number;
  changes: Record<string, unknown>;
  canSensitive: boolean;
  userId: string | null;
}): Promise<{ row: TenantProfile; changed: string[]; diff: Record<string, { from: unknown; to: unknown }> } | null> {
  const { before } = opts;
  if ((before?.version ?? 0) !== opts.version) throw conflict();

  const prevStd = standardValues(before);
  const prevSens = sensitiveValues(before);
  const next: IntakeValues = { ...prevStd, ...prevSens };
  let ssn: string | null | undefined;

  try {
    for (const [key, raw] of Object.entries(opts.changes)) {
      const field = intakeField(key);
      if (!field) throw new IntakeFieldError(key, `There is no intake question called "${key}".`);
      if (field.sensitive && !opts.canSensitive) throw new HttpError(403, `Only people who can see sensitive client information can change "${field.label}".`);
      const value = parseIntakeValue(field, raw);
      if (field.type === "ssn") {
        // The digits go to the column; "No SSN given" stays an answer.
        if (value === field.none) {
          ssn = null;
          next.ssn = value;
        } else {
          ssn = value as string | null;
          delete next.ssn;
        }
        continue;
      }
      if (value === null) delete next[key];
      else next[key] = value;
    }
  } catch (e) {
    if (e instanceof IntakeFieldError) throw new HttpError(400, e.message, { errors: { [e.key]: e.message } });
    throw e;
  }

  for (let pass = 0; pass < 2; pass++) for (const f of INTAKE_FIELDS) if (f.key in next && !intakeFieldApplies(f, next)) delete next[f.key];

  const parts = split(next);
  // split() reads a kept SSN answer; the digits themselves are `ssn` above.
  const nextDob = parts.dateOfBirth ?? null;
  const prevDob = (prevStd.dateOfBirth as string | undefined) ?? null;

  const diff: Record<string, { from: unknown; to: unknown }> = {};
  const changed: string[] = [];
  for (const f of INTAKE_FIELDS) {
    if (f.type === "ssn") continue;
    const from = f.column === "dateOfBirth" ? prevDob : f.sensitive ? prevSens[f.key] : prevStd[f.key];
    const to = f.column === "dateOfBirth" ? nextDob : f.sensitive ? parts.sensitive[f.key] : parts.standard[f.key];
    if (same(from, to)) continue;
    changed.push(f.key);
    // Sensitive answers are named in the summary, never written into the change list.
    if (!f.sensitive) diff[f.key] = { from: from ?? null, to: to ?? null };
  }
  const digitsChanged = ssn !== undefined && ssnDiffers(before, ssn);
  const ssnChanged = digitsChanged || !same(prevSens.ssn, parts.sensitive.ssn);
  if (ssnChanged) changed.push("ssn");
  if (changed.length === 0) return null;

  const fields = {
    dateOfBirth: nextDob ? new Date(`${nextDob}T00:00:00Z`) : null,
    // Encrypted, with its last four beside it (services/ssnCrypto.ts); only written when it changed.
    ...(digitsChanged ? ssnColumns(opts.tenant.id, ssn ?? null) : {}),
    intake: JSON.stringify(parts.standard),
    intakeSensitive: JSON.stringify(parts.sensitive),
    updatedById: opts.userId,
  };

  if (!before) {
    try {
      const row = await prisma.tenantProfile.create({ data: { tenantId: opts.tenant.id, ...fields } });
      return { row, changed, diff };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict();
      throw e;
    }
  }
  const result = await prisma.tenantProfile.updateMany({
    where: { tenantId: opts.tenant.id, version: opts.version },
    data: { ...fields, version: { increment: 1 } },
  });
  if (result.count === 0) throw conflict();
  return { row: await prisma.tenantProfile.findUniqueOrThrow({ where: { tenantId: opts.tenant.id } }), changed, diff };
}

function conflict() {
  return new HttpError(409, "Someone else changed this intake while you were editing. Reload it and try again.");
}

/** "date of birth, cell phone" — how an audit summary names the changed fields. */
export function intakeWords(keys: string[]): string {
  return keys
    .map((k) => (intakeField(k)?.label ?? k).toLowerCase().replace("u.s.", "U.S.").replace("snap", "SNAP"))
    .join(", ");
}

/** Audit actions for the intake. A resident's History shows them only with roster.intake. */
export const INTAKE_AUDIT_ACTIONS = ["tenant.intake_updated", "tenant.intake_exported"] as const;
