import type { Applicant, ApplicantContact, ApplicantMember, ApplicantStep, Prisma, Site } from "@prisma/client";
import { checkFile, DOCUMENT_ACCEPT } from "./clientDocuments.js";
import { blobConfigured, deleteBlobs, fileBytes, putBlob } from "./fileStore.js";
import { prisma } from "../prisma.js";
import { badRequest, HttpError } from "../http.js";
import { audit, diff, type Actor } from "./audit.js";
import { clientField, ClientFieldError, fieldApplies, maskSsn, parseClientValue, programs, type ClientField, type ClientValue, type ClientValues } from "./clientFields.js";
import { ageOn, caseLeadChoices, fieldWords, saveProfile } from "./clientProfile.js";
import { applicantSsnColumns, applicantSsnView, openApplicantSsn, ssnEncryptionAvailable, ssnKeyMissing } from "./ssnCrypto.js";
import { displayName, type TenantDTO } from "./roster.js";
import { HEAD, HOUSEHOLD_RELATIONS, moveDate, unitsAt } from "./residency.js";
import { addDays, day, todayNY, ymd } from "./checklist.js";

/**
 * Applicants (case management): people referred for a unit at a supportive
 * site, from the referral to the day they're accepted — PlanStreet's Applicants
 * tab and its intake form's Applicant section. Each is at one stage; every move
 * is kept as a step (stage, day, note, who). Accepting puts them on the roster
 * as not moved in yet, through the same route as Add resident, and starts their
 * client information from what the referral said; moving in is then the
 * residency move-in. The routes (routes/applicants.ts) check the switch, the
 * permission and the site.
 */

// ── Stages ───────────────────────────────────────────────────────────────

export const OPEN_STAGES = ["referred", "eligibility_review", "eligible", "viewing_scheduled"] as const;
export const CLOSED_STAGES = ["ineligible", "rejected", "declined", "withdrawn"] as const;
export const STAGES = [...OPEN_STAGES, "accepted", ...CLOSED_STAGES] as const;
/** The stages a move can go to: accepting is its own step (acceptApplicant). */
export const MOVE_STAGES = [...OPEN_STAGES, ...CLOSED_STAGES] as const;

export type OpenStage = (typeof OPEN_STAGES)[number];
export type ClosedStage = (typeof CLOSED_STAGES)[number];
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  referred: "Referred",
  eligibility_review: "Eligibility review",
  eligible: "Eligible",
  viewing_scheduled: "Viewing scheduled",
  accepted: "Accepted",
  ineligible: "Ineligible",
  rejected: "Rejected",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

const STAGE_HINTS: Record<Stage, string> = {
  referred: "A referral came in.",
  eligibility_review: "Checking their documents and eligibility.",
  eligible: "Eligible for the program.",
  viewing_scheduled: "Seeing the unit on a set day.",
  accepted: "On the roster, waiting to move in.",
  ineligible: "Doesn't meet the program's criteria.",
  rejected: "We turned the application down.",
  declined: "They turned the unit down.",
  withdrawn: "They stopped the application.",
};

/** Accepting needs them found eligible first (a viewing is optional). */
export const ACCEPT_FROM: readonly Stage[] = ["eligible", "viewing_scheduled"];

const OTHER = "Other";
/** PlanStreet's reasons (the intake form's, as client information lists them), and Other. */
const reasonsFrom = (key: string) => [...(clientField(key)?.options ?? []), OTHER];
export const CLOSE_REASONS: Record<ClosedStage, readonly string[]> = {
  ineligible: reasonsFrom("ineligibleReason"),
  rejected: reasonsFrom("rejectedReason"),
  declined: reasonsFrom("declinedReason"),
  withdrawn: ["Found other housing", "No longer interested", "Moved away", OTHER],
};

const isOpen = (s: string): s is OpenStage => (OPEN_STAGES as readonly string[]).includes(s);
const isClosed = (s: string): s is ClosedStage => (CLOSED_STAGES as readonly string[]).includes(s);
export const isStage = (s: unknown): s is Stage => typeof s === "string" && (STAGES as readonly string[]).includes(s);

export function applicantMeta(canSeeClient = false, canSeeSsn = false) {
  return {
    form: applicantForm(canSeeClient),
    canSeeClient,
    /** Whether "Show" on an SSN shows this person the whole number (clients.ssn). */
    canSeeSsn: canSeeClient && canSeeSsn,
    stages: STAGES.map((key) => ({ key, label: STAGE_LABELS[key], hint: STAGE_HINTS[key], group: isOpen(key) ? "open" : key === "accepted" ? "accepted" : "closed" })),
    closeReasons: CLOSE_REASONS,
    waitingOn: Object.entries(WAITING_ON).map(([key, w]) => ({ key, label: w.label, hint: w.hint })),
    contactMethods: CONTACT_METHODS,
    contactResults: CONTACT_RESULTS,
    acceptFrom: ACCEPT_FROM,
    /** The file picker's types, for the document checklist. */
    documentAccept: DOCUMENT_ACCEPT,
    referralSources: clientField("referralSource")?.options ?? [],
    programs: programs(),
  };
}

// ── The intake ───────────────────────────────────────────────────────────

/**
 * Everything an application asks, laid out the way the shelter intake is
 * (services/shelterIntake.ts IntakeSection, drawn by the same questions on the
 * screen). Fields marked `own` are the applicant's own columns (names, date of
 * birth, contact, program, referral); the rest are client information
 * questions (services/clientFields.ts), kept in Applicant.client by the same
 * keys so Accept copies them to the resident as they are.
 *
 * Program fit (population, unit type, funders, rental assistance) is for
 * everyone who sees applicants: it's what matches someone to a unit. The rest
 * (demographics, veteran status, emergency contacts, HMIS data quality) is
 * client information: only people with clients.view see or change it, as on a
 * resident's page. So is the SSN: encrypted like a resident's (services/ssnCrypto.ts),
 * shown as its last four, the whole number only for clients.ssn (each look
 * audited), and moved to their profile when they're accepted.
 */
type FormFieldType = "text" | "textarea" | "date" | "select" | "multi" | "yesno" | "check" | "phone" | "email" | "contacts" | "ssn";
export interface ApplicantFormField {
  key: string;
  label: string;
  type: FormFieldType;
  options?: readonly string[];
  exclusive?: readonly string[];
  hint?: string;
  placeholder?: string;
  required?: boolean;
  showIf?: { key: string; in: readonly string[] };
  attach?: boolean;
  span?: 3 | 4 | 6 | 8 | 12;
  column?: "dateOfBirth";
  /** The applicant's own column, not client information. */
  own?: boolean;
  /** The program list: the chosen site's programs, filled in on the screen. */
  programs?: boolean;
  /** The case lead list: the site's staff, filled in on the screen (Add resident, services/residentForm.ts). */
  staff?: boolean;
}
export interface ApplicantFormSection {
  key: string;
  title: string;
  description?: string;
  /** Client information: only for clients.view. */
  restricted: boolean;
  /** The shelter intake's flag, always false here (the screens share one type). */
  sensitive: false;
  fields: ApplicantFormField[];
}

/** In a tick-all-that-apply question, answers that can't sit beside another ("Not Applicable", HUD's "Client doesn't know"…). */
const ALONE = new Set(["Not Applicable", "Client doesn't know", "Client prefers not to answer", "Data not collected"]);

/** A client information question as a form field. */
export function asked(key: string, extra: Partial<ApplicantFormField> = {}): ApplicantFormField {
  const f = clientField(key)!;
  const yesNo = f.type === "select" && f.options?.length === 2 && f.options[0] === "Yes" && f.options[1] === "No";
  const type: FormFieldType = yesNo ? "yesno" : f.type === "year" ? "text" : (f.type as FormFieldType);
  const alone = f.type === "multi" ? (f.options ?? []).filter((o) => ALONE.has(o)) : [];
  return {
    key: f.key,
    label: f.label,
    type,
    ...(f.options ? { options: f.options } : {}),
    ...(alone.length ? { exclusive: alone } : {}),
    ...(f.hint ? { hint: f.hint } : {}),
    ...(f.showIf ? { showIf: f.showIf, attach: true } : {}),
    ...(f.type === "year" ? { placeholder: "YYYY", span: 3 as const } : {}),
    ...(f.wide || f.type === "multi" || f.type === "contacts" ? { span: 12 as const } : {}),
    ...extra,
  };
}

export const own = (key: string, label: string, type: FormFieldType, extra: Partial<ApplicantFormField> = {}): ApplicantFormField => ({ key, label, type, own: true, ...extra });

const FORM: readonly ApplicantFormSection[] = [
  {
    key: "person",
    title: "Person",
    restricted: false,
    sensitive: false,
    fields: [
      own("firstName", "First name", "text", { required: true, span: 4 }),
      own("middleName", "Middle name", "text", { span: 4 }),
      own("lastName", "Last name", "text", { required: true, span: 4 }),
      own("preferredName", "Goes by", "text", { span: 4 }),
      own("dateOfBirth", "Date of birth", "date", { column: "dateOfBirth", required: true, span: 4 }),
      asked("nameSuffix", { span: 4 }),
    ],
  },
  {
    key: "contact",
    title: "Contact",
    restricted: false,
    sensitive: false,
    fields: [own("phone", "Mobile number", "phone"), own("email", "Email", "email")],
  },
  {
    key: "referral",
    title: "Referral",
    restricted: false,
    sensitive: false,
    fields: [
      own("program", "Program", "select", { programs: true, span: 12 }),
      own("referralDate", "Referral date", "date", { span: 4 }),
      own("referralSource", "Referral source", "select", { options: clientField("referralSource")?.options ?? [], span: 8 }),
      own("referralAgency", "Referred by", "text", { hint: "The agency, worker or contact.", span: 12 }),
      asked("repeatReferral"),
      own("eligibilityNotes", "Eligibility notes", "textarea"),
    ],
  },
  {
    key: "fit",
    title: "Program fit",
    description: "What they're applying for: what matches them to a unit.",
    restricted: false,
    sensitive: false,
    fields: [
      asked("population", { span: 12 }),
      asked("unitType", { span: 12 }),
      asked("supportiveServicesFunder"),
      asked("projectBasedRentalAssistance"),
      asked("tenantBasedRentalAssistance", { span: 12 }),
    ],
  },
  {
    key: "emergency",
    title: "Emergency contacts",
    description: "Client information: only people who can see client information see this.",
    restricted: true,
    sensitive: false,
    fields: [asked("emergencyContacts", { label: "Who to call" })],
  },
  {
    key: "demographics",
    title: "Demographics",
    description: "As the person describes themselves; every question can be left blank. Client information: only people who can see client information see this.",
    restricted: true,
    sensitive: false,
    fields: [
      asked("sex", { span: 12 }),
      asked("genderIdentity", { span: 12 }),
      asked("genderIdentityOther"),
      asked("pronouns", { span: 12 }),
      asked("pronounsOther"),
      asked("sexualOrientation", { span: 12 }),
      asked("sexualOrientationOther"),
      asked("raceEthnicity"),
      asked("raceEthnicityDetail"),
      asked("preferredLanguage", { span: 12 }),
      asked("preferredLanguageOther"),
    ],
  },
  {
    key: "veteran",
    title: "Veteran status",
    description: "Client information: only people who can see client information see this.",
    restricted: true,
    sensitive: false,
    fields: [
      asked("veteranStatus", { span: 12 }),
      asked("militaryEntryYear"),
      asked("militarySeparationYear"),
      asked("theatersOfOperation"),
      asked("militaryBranch", { span: 12 }),
      asked("dischargeStatus", { span: 12 }),
    ],
  },
  {
    key: "ssn",
    title: "Social Security Number",
    description: "Client information: only people who can see client information see this.",
    restricted: true,
    sensitive: false,
    fields: [
      own("ssn", "Social Security Number", "ssn", {
        span: 6,
        hint: "Kept encrypted and shown as its last four digits. Only Admins can see the whole number, and each look is logged.",
      }),
    ],
  },
  {
    key: "dataQuality",
    title: "HMIS data quality",
    description: "Tick each one that's complete. Client information: only people who can see client information see this.",
    restricted: true,
    sensitive: false,
    fields: [asked("nameDataQuality", { span: 4 }), asked("ssnDataQuality", { span: 4 }), asked("dobDataQuality", { span: 4 })],
  },
];

/** The application's sections this person sees. */
export function applicantForm(canSeeClient: boolean): ApplicantFormSection[] {
  return FORM.filter((s) => canSeeClient || !s.restricted);
}

/**
 * The client information sections (emergency contacts, demographics, veteran status, data quality):
 * Add resident asks them too. Not the SSN, an application's own column: a resident's goes on their profile.
 */
export function clientInfoSections(): readonly ApplicantFormSection[] {
  return FORM.filter((s) => s.restricted && s.fields.some((f) => !f.own));
}

/** The client information keys an application holds, and the ones only clients.view sees. */
const CLIENT_KEYS = new Set(FORM.flatMap((s) => s.fields.filter((f) => !f.own).map((f) => f.key)));
const RESTRICTED_KEYS = new Set(FORM.filter((s) => s.restricted).flatMap((s) => s.fields.map((f) => f.key)));

/** The intake answers on file. A row that won't parse reads as empty rather than breaking the page. */
export function clientOf(a: Pick<Applicant, "client">): ClientValues {
  if (!a.client) return {};
  try {
    const v = JSON.parse(a.client);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as ClientValues) : {};
  } catch {
    return {};
  }
}

/** The answers this person may see: client information only with clients.view. */
export function clientFor(values: ClientValues, canSeeClient: boolean): ClientValues {
  return canSeeClient ? values : Object.fromEntries(Object.entries(values).filter(([k]) => !RESTRICTED_KEYS.has(k)));
}

/**
 * Apply the intake answers sent to the ones on file: each key sent is set (null
 * or "" clears it), the rest are kept, and answers that stop applying (an
 * "Other" box once Other is unticked) go. Client information is changed only
 * with clients.view. Returns the JSON to store and the labels of what changed.
 */
function nextClient(raw: unknown, before: ClientValues, canSeeClient: boolean): { json: string | null; changed: string[] } | null {
  if (raw === undefined) return null;
  if (raw !== null && (typeof raw !== "object" || Array.isArray(raw))) throw badRequest("client: expected the answers as { key: value }.");
  const sent = (raw ?? {}) as Record<string, unknown>;
  const next: ClientValues = { ...before };
  for (const [key, value] of Object.entries(sent)) {
    if (!CLIENT_KEYS.has(key)) throw badRequest(`"${key}" isn't asked of applicants.`);
    if (RESTRICTED_KEYS.has(key) && !canSeeClient) throw new HttpError(403, "Only people who can see client information can change demographics, veteran status, emergency contacts or data quality.");
    // Sent back as it was: kept, even an answer that's no longer a choice (veteran status
    // once offered HUD's "Client doesn't know"; data quality was a list before it was a box).
    if (JSON.stringify(value ?? null) === JSON.stringify(before[key] ?? null)) continue;
    let parsed: ClientValue | null;
    try {
      parsed = parseClientValue(clientField(key)!, value);
    } catch (e) {
      if (e instanceof ClientFieldError) throw badRequest(e.message);
      throw e;
    }
    if (parsed === null) delete next[key];
    else next[key] = parsed;
  }
  for (const key of Object.keys(next)) {
    const f = clientField(key);
    if (!f || !CLIENT_KEYS.has(key) || !fieldApplies(f as ClientField, next)) delete next[key];
  }
  const changed = [...new Set([...Object.keys(before), ...Object.keys(next)])]
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(next[k] ?? null))
    .map((k) => clientField(k)?.label ?? k);
  return { json: Object.keys(next).length ? JSON.stringify(next) : null, changed };
}

// ── Details ──────────────────────────────────────────────────────────────

type Ctx = { actor: Actor; userId: string | null; byName: string; canSeeClient?: boolean };
type SiteRow = Pick<Site, "id" | "code" | "name">;
/** An application document's columns without its bytes. */
export const APPLICANT_DOC_SELECT = { id: true, item: true, name: true, mime: true, size: true, createdAt: true, createdByName: true } satisfies Prisma.ApplicantDocumentSelect;
type DocRow = Prisma.ApplicantDocumentGetPayload<{ select: typeof APPLICANT_DOC_SELECT }>;
type WithSteps = Applicant & { steps: ApplicantStep[]; contacts: ApplicantContact[]; members: ApplicantMember[]; documents: DocRow[] };
const WITH_ALL = { steps: true, contacts: true, members: true, documents: { where: { removedAt: null }, select: APPLICANT_DOC_SELECT } } as const;

const conflict = () => new HttpError(409, "Someone else changed this applicant while you were working on it. Reload and try again.");

/** The fields people fill in, as the API takes them. */
export interface ApplicantDetails {
  firstName?: unknown;
  middleName?: unknown;
  lastName?: unknown;
  preferredName?: unknown;
  dateOfBirth?: unknown;
  phone?: unknown;
  email?: unknown;
  program?: unknown;
  referralSource?: unknown;
  referralAgency?: unknown;
  referralDate?: unknown;
  eligibilityNotes?: unknown;
  /** Intake answers by client information key (APPLICANT_FORM): only the keys sent change. */
  client?: unknown;
  /** Their SSN (nine digits, dashes or not): left out keeps the one on file, null clears it. Client information. */
  ssn?: unknown;
}

const DETAIL_KEYS = [
  "firstName", "middleName", "lastName", "preferredName", "dateOfBirth", "phone", "email", "program",
  "referralSource", "referralAgency", "referralDate", "eligibilityNotes",
] as const satisfies readonly (keyof ApplicantDetails)[];

/** How an edit's summary names each field. */
const FIELD_WORDS: Record<string, string> = {
  firstName: "first name", middleName: "middle name", lastName: "last name", preferredName: "preferred name", dateOfBirth: "date of birth",
  phone: "phone", email: "email", program: "program", referralSource: "referral source", referralAgency: "referred by",
  referralDate: "referral date", eligibilityNotes: "eligibility notes", siteId: "site", ssn: "Social Security Number",
};

/**
 * The SSN sent: undefined when it wasn't (or is the one on file), else nine digits or
 * null to clear it. Client information, so only with clients.view; and saving one
 * needs the encryption key, checked before anything is written.
 */
function nextSsn(raw: unknown, a: Pick<Applicant, "id" | "ssn"> | null, canSeeClient: boolean): string | null | undefined {
  if (raw === undefined) return undefined;
  if (!canSeeClient) throw new HttpError(403, "Only people who can see client information can add or change a Social Security Number.");
  let digits: string | null;
  try {
    digits = parseClientValue(clientField("ssn")!, raw) as string | null;
  } catch (e) {
    if (e instanceof ClientFieldError) throw badRequest(e.message);
    throw e;
  }
  if (digits === null) return a?.ssn ? null : undefined;
  if (a?.ssn && openApplicantSsn(a) === digits) return undefined;
  if (!ssnEncryptionAvailable()) throw ssnKeyMissing();
  return digits;
}

const text = (raw: unknown, max: number) => (typeof raw === "string" && raw.trim() ? raw.trim().slice(0, max) : null);

/** A program at this site, or null. */
const programAt = (site: Pick<Site, "code">, value: string | null | undefined) =>
  Boolean(value && programs().some((p) => p.value === value && p.site === site.code));

/**
 * Check what was sent. Contact, date of birth, program and referral source are
 * checked as client information checks them, so accepting can copy them over
 * as they are. `partial`: only the fields sent change; null or "" clears one.
 */
function cleanDetails(input: ApplicantDetails, site: SiteRow, partial: boolean): Prisma.ApplicantUncheckedUpdateInput {
  const out: Prisma.ApplicantUncheckedUpdateInput = {};
  const has = (k: keyof ApplicantDetails) => !partial || input[k] !== undefined;
  const asClient = (key: string, raw: unknown) => {
    try {
      return parseClientValue(clientField(key)!, raw);
    } catch (e) {
      if (e instanceof ClientFieldError) throw badRequest(e.message);
      throw e;
    }
  };
  if (has("firstName")) {
    const v = text(input.firstName, 80);
    if (!v) throw badRequest("First name is required.");
    out.firstName = v;
  }
  if (has("lastName")) {
    const v = text(input.lastName, 80);
    if (!v) throw badRequest("Last name is required.");
    out.lastName = v;
  }
  if (has("middleName")) out.middleName = text(input.middleName, 80);
  if (has("preferredName")) out.preferredName = text(input.preferredName, 80);
  if (has("dateOfBirth")) {
    const v = asClient("dateOfBirth", input.dateOfBirth) as string | null;
    if (!v) throw badRequest("Date of birth is required.");
    if (v > todayNY()) throw badRequest("Date of birth can't be in the future.");
    out.dateOfBirth = v ? day(v) : null;
  }
  if (has("phone")) out.phone = asClient("phone", input.phone) as string | null;
  if (has("email")) out.email = asClient("email", input.email) as string | null;
  if (has("program")) {
    const v = asClient("program", input.program) as string | null;
    if (v && !programAt(site, v)) throw badRequest(`"${v}" isn't one of ${site.name}'s programs.`);
    out.program = v;
  }
  if (has("referralSource")) out.referralSource = asClient("referralSource", input.referralSource) as string | null;
  if (has("referralAgency")) out.referralAgency = text(input.referralAgency, 255);
  if (has("referralDate")) {
    const raw = input.referralDate;
    out.referralDate = raw === null || raw === undefined || raw === "" ? null : day(moveDate(raw, "Referral date"));
  }
  if (has("eligibilityNotes")) out.eligibilityNotes = text(input.eligibilityNotes, 4000);
  return out;
}

// ── What the screens get ─────────────────────────────────────────────────

type ResidentRow = { id: string; firstName: string; lastName: string; preferredName: string | null; status: string; movedIn: boolean; moveInDate: Date | null };

const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 86_400_000);

/**
 * Where they stand: still in the pipeline, or done. Someone accepted stays open
 * until they move in (PlanStreet's outcome "Moved In"), or leaves the roster first.
 */
function outcomeOf(a: Applicant, resident: ResidentRow | null): { open: boolean; outcome: string | null } {
  if (isOpen(a.stage)) return { open: true, outcome: null };
  if (a.stage !== "accepted") return { open: false, outcome: STAGE_LABELS[a.stage as Stage] ?? a.stage };
  if (!resident || resident.status !== "active") return { open: false, outcome: "Removed from the roster" };
  return resident.movedIn ? { open: false, outcome: "Moved in" } : { open: true, outcome: "Waiting to move in" };
}

export function applicantOut(a: WithSteps, extra: { siteName?: string; resident?: ResidentRow | null; lead?: LeadRow | null } = {}) {
  const today = day(todayNY());
  const resident = extra.resident ?? null;
  const dob = a.dateOfBirth ? ymd(a.dateOfBirth) : null;
  const outcome = outcomeOf(a, resident);
  // Once they've moved in or left, nothing is pending: a tag left from before doesn't count.
  const waiting = outcome.open && a.waitingOn ? a.waitingOn : null;
  return {
    id: a.id,
    siteId: a.siteId,
    siteName: extra.siteName ?? null,
    program: a.program,
    firstName: a.firstName,
    middleName: a.middleName,
    lastName: a.lastName,
    preferredName: a.preferredName,
    displayName: displayName(a),
    dateOfBirth: dob,
    age: ageOn(dob),
    phone: a.phone,
    email: a.email,
    referralSource: a.referralSource,
    referralAgency: a.referralAgency,
    referralDate: a.referralDate ? ymd(a.referralDate) : null,
    eligibilityNotes: a.eligibilityNotes,
    /** The SSN as { last4, masked }, never whole: client information, so the routes leave it out without clients.view. */
    ssn: applicantSsnView(a),
    /** Every intake answer: the routes leave out client information for people without clients.view (clientFor). */
    client: clientOf(a),
    stage: a.stage,
    stageLabel: STAGE_LABELS[a.stage as Stage] ?? a.stage,
    stageDate: ymd(a.stageDate),
    daysInStage: Math.max(0, daysBetween(a.stageDate, today)),
    viewingDate: a.viewingDate ? ymd(a.viewingDate) : null,
    outcomeReason: a.outcomeReason,
    ...outcome,
    /** What they're held up by (WAITING_ON), and since when: only while they're open. */
    waitingOn: waiting,
    waitingLabel: waiting && isWaitingOn(waiting) ? WAITING_ON[waiting].label : null,
    waitingSince: waiting && a.waitingSince ? ymd(a.waitingSince) : null,
    waitingDays: waiting && a.waitingSince ? Math.max(0, daysBetween(a.waitingSince, today)) : null,
    /** Accepted: the day they're due to move in (kept after, as the plan they had). */
    moveInPlanned: a.moveInPlanned ? ymd(a.moveInPlanned) : null,
    caseLead: extra.lead
      ? { id: extra.lead.id, name: extra.lead.name, active: extra.lead.status === "active" }
      : a.caseLeadId
        ? { id: a.caseLeadId, name: "Removed account", active: false }
        : null,
    /** Tries at reaching them, newest first. */
    contacts: [...a.contacts]
      .sort((x, y) => y.date.getTime() - x.date.getTime() || y.createdAt.getTime() - x.createdAt.getTime())
      .map((c) => ({ id: c.id, date: ymd(c.date), method: c.method, result: c.result, note: c.note, byName: c.byName, at: c.createdAt })),
    /** The document checklist (APPLICANT_DOCUMENTS). */
    documents: checklistOut(a, a.documents),
    /** Who's applying with them (household sites), in order; residentId once accepted. */
    household: [...a.members]
      .sort((x, y) => x.sortOrder - y.sortOrder)
      .map((m) => {
        const born = m.dateOfBirth ? ymd(m.dateOfBirth) : null;
        return { id: m.id, firstName: m.firstName, lastName: m.lastName, displayName: displayName({ ...m, preferredName: null }), dateOfBirth: born, age: ageOn(born), relation: m.relation, residentId: m.tenantId };
      }),
    tenantId: a.tenantId,
    resident: resident
      ? { id: resident.id, displayName: displayName(resident), status: resident.status, movedIn: resident.movedIn, moveInDate: resident.moveInDate ? ymd(resident.moveInDate) : null }
      : null,
    history: [...a.steps]
      .sort((x, y) => y.date.getTime() - x.date.getTime() || y.createdAt.getTime() - x.createdAt.getTime())
      .map((s) => ({
        id: s.id,
        kind: s.kind,
        detail: s.detail,
        stage: s.stage,
        label: stepLabel(s),
        date: ymd(s.date),
        viewingDate: s.viewingDate ? ymd(s.viewingDate) : null,
        reason: s.reason,
        note: s.note,
        byName: s.byName,
        at: s.createdAt,
      })),
    version: a.version,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** A history line's headline: the stage it moved to, or what changed beside it. */
function stepLabel(s: ApplicantStep): string {
  switch (s.kind) {
    case "waiting":
      return s.detail ? `Waiting on ${waitingWords(s.detail)}` : "No longer waiting";
    case "plan":
      return s.detail ? "Move-in planned" : "Planned move-in cleared";
    case "lead":
      return s.detail ? `Case lead: ${s.detail}` : "Case lead removed";
    case "household":
      return s.detail && s.detail !== "0" ? `Household: ${Number(s.detail) + 1} people` : "Applying on their own";
    default:
      return STAGE_LABELS[s.stage as Stage] ?? s.stage;
  }
}

export type ApplicantView = ReturnType<typeof applicantOut>;
type LeadRow = { id: string; name: string; status: string };

/** The case leads of these applicants, by user id. */
async function leadsFor(rows: Applicant[]) {
  const ids = [...new Set(rows.map((r) => r.caseLeadId).filter((x): x is string => Boolean(x)))];
  const found = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, status: true } }) : [];
  return new Map(found.map((u) => [u.id, u]));
}

const RESIDENT_SELECT = { id: true, firstName: true, lastName: true, preferredName: true, status: true, movedIn: true, moveInDate: true } as const;

async function residentsFor(rows: Applicant[]) {
  const ids = [...new Set(rows.map((r) => r.tenantId).filter((x): x is string => Boolean(x)))];
  const found = ids.length ? await prisma.tenant.findMany({ where: { id: { in: ids } }, select: RESIDENT_SELECT }) : [];
  return new Map(found.map((t) => [t.id, t]));
}

/** One applicant as the screens get it. */
export async function viewOf(id: string) {
  const a = await prisma.applicant.findUniqueOrThrow({ where: { id }, include: WITH_ALL });
  const [site, residents, leads] = await Promise.all([prisma.site.findUnique({ where: { id: a.siteId }, select: { name: true } }), residentsFor([a]), leadsFor([a])]);
  return applicantOut(a, {
    siteName: site?.name,
    resident: a.tenantId ? residents.get(a.tenantId) ?? null : null,
    lead: a.caseLeadId ? leads.get(a.caseLeadId) ?? null : null,
  });
}

/** The most listed at once: far more than all of Lantern's (84 in PlanStreet when it moved). */
const LIST_CAP = 1000;

/** Applicants at these sites: open (still in the pipeline, or accepted and not moved in yet), closed, or all. */
export async function listApplicants(sites: SiteRow[], filters: { stage?: Stage | null; program?: string | null; status: "open" | "closed" | "all" }) {
  if (!sites.length) return { items: [], truncated: false };
  const where: Prisma.ApplicantWhereInput = { siteId: { in: sites.map((s) => s.id) } };
  if (filters.stage) where.stage = filters.stage;
  if (filters.program) where.program = filters.program;
  // Closed ones only ever grow: leave them out of the query when they aren't wanted.
  if (filters.status === "open" && !filters.stage) where.stage = { in: [...OPEN_STAGES, "accepted"] };
  const rows = await prisma.applicant.findMany({ where, include: WITH_ALL, orderBy: [{ stageDate: "asc" }, { createdAt: "asc" }], take: LIST_CAP + 1 });
  const truncated = rows.length > LIST_CAP;
  const [residents, leads] = await Promise.all([residentsFor(rows), leadsFor(rows)]);
  const names = new Map(sites.map((s) => [s.id, s.name]));
  const items = rows
    .slice(0, LIST_CAP)
    .map((a) =>
      applicantOut(a, {
        siteName: names.get(a.siteId),
        resident: a.tenantId ? residents.get(a.tenantId) ?? null : null,
        lead: a.caseLeadId ? leads.get(a.caseLeadId) ?? null : null,
      })
    )
    .filter((a) => filters.status === "all" || a.open === (filters.status === "open"));
  return { items, truncated };
}

// ── Changes ──────────────────────────────────────────────────────────────

export async function createApplicant(ctx: Ctx, site: SiteRow, input: ApplicantDetails) {
  const data = cleanDetails(input, site, false) as Prisma.ApplicantUncheckedCreateInput;
  const answers = nextClient(input.client, {}, Boolean(ctx.canSeeClient));
  if (answers) data.client = answers.json;
  const ssn = nextSsn(input.ssn, null, Boolean(ctx.canSeeClient));
  // The referral's day is the day they were referred; without one, today.
  const on = data.referralDate instanceof Date ? data.referralDate : day(todayNY());
  // The SSN is bound to the row it's on, so it's sealed once the row has its id.
  const a = await prisma.$transaction(async (tx) => {
    const made = await tx.applicant.create({
      data: {
        ...data,
        siteId: site.id,
        stage: "referred",
        stageDate: on,
        createdById: ctx.userId,
        updatedById: ctx.userId,
        steps: { create: { stage: "referred", date: on, byId: ctx.userId, byName: ctx.byName } },
      },
    });
    if (ssn) await tx.applicant.update({ where: { id: made.id }, data: applicantSsnColumns(made.id, ssn) });
    return made;
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.created",
    siteId: site.id,
    summary: `Added applicant ${displayName(a)} at ${site.name}${a.referralSource ? `, referred by ${a.referralSource}` : ""}`,
  });
  return viewOf(a.id);
}

/** Change their details, or the site they're applying to. */
export async function updateApplicant(ctx: Ctx, a: Applicant & { site: SiteRow }, version: number, input: ApplicantDetails, toSite?: SiteRow) {
  if (a.version !== version) throw conflict();
  const moving = Boolean(toSite && toSite.id !== a.siteId);
  if (moving && a.stage === "accepted") throw badRequest(`${displayName(a)} is on ${a.site.name}'s roster already. Use Transfer on their page to move them.`);
  const site = moving ? toSite! : a.site;
  const data = cleanDetails(input, site, true);
  if (moving) {
    data.siteId = site.id;
    // A program belongs to a building: one that isn't the new site's goes.
    if (data.program === undefined && a.program && !programAt(site, a.program)) data.program = null;
  }
  const changes: Record<string, unknown> = diff(a as unknown as Record<string, unknown>, data as Record<string, unknown>, [...DETAIL_KEYS, "siteId"]);
  // The intake answers: which changed, never what they say (client information stays off the audit log).
  const answers = nextClient(input.client, clientOf(a), Boolean(ctx.canSeeClient));
  if (answers?.changed.length) {
    data.client = answers.json;
    changes.intakeAnswers = answers.changed;
  }
  // The SSN: encrypted, and named on the log by its last four at most.
  const ssn = nextSsn(input.ssn, a, Boolean(ctx.canSeeClient));
  if (ssn !== undefined) {
    Object.assign(data, applicantSsnColumns(a.id, ssn));
    changes.ssn = { from: maskSsn(a.ssnLast4), to: maskSsn(ssn) };
  }
  if (!Object.keys(changes).length) return viewOf(a.id);
  const saved = await prisma.applicant.updateMany({ where: { id: a.id, version }, data: { ...data, updatedById: ctx.userId, version: { increment: 1 } } });
  if (!saved.count) throw conflict();
  const name = displayName({ firstName: (data.firstName as string | undefined) ?? a.firstName, lastName: (data.lastName as string | undefined) ?? a.lastName, preferredName: data.preferredName !== undefined ? (data.preferredName as string | null) : a.preferredName });
  // Not on the resident's History (no tenantId): the changes hold client
  // information, which that page shows only to people with clients.view.
  await audit({
    actor: ctx.actor,
    action: "applicant.updated",
    siteId: site.id,
    summary: moving
      ? `Moved applicant ${name} from ${a.site.name} to ${site.name}`
      : `Updated applicant ${name} (${[...Object.keys(changes).filter((k) => k !== "intakeAnswers").map((k) => FIELD_WORDS[k] ?? k), ...(answers?.changed ?? []).map((l) => l.toLowerCase())].join(", ")})`,
    changes,
  });
  return viewOf(a.id);
}

/** A day the viewing can be on: not long past, not more than a year ahead. */
function viewingDay(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(day(raw).getTime())) throw badRequest("Viewing: pick the day they're seeing the unit.");
  const today = todayNY();
  if (raw < addDays(today, -365) || raw > addDays(today, 365)) throw badRequest("Viewing: pick a day within a year of today.");
  return raw;
}

/**
 * Move them to another stage: forward, back (a mistake), closed with a reason,
 * or reopened from closed. Once accepted they're a resident, and their page is
 * where things change.
 */
export async function moveApplicant(
  ctx: Ctx,
  a: Applicant & { site: SiteRow },
  input: { version: number; stage: unknown; date?: unknown; viewingDate?: unknown; reason?: unknown; note?: unknown }
) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (a.stage === "accepted") throw badRequest(`${name} was accepted and is on the roster. Anything else happens on their resident page.`);
  const stage = input.stage;
  if (stage === "accepted") throw badRequest("Use Accept to put them on the roster.");
  if (!isStage(stage)) throw badRequest("Pick a stage.");
  // Rescheduling a viewing is a move to the same stage; nothing else is.
  if (stage === a.stage && stage !== "viewing_scheduled") throw badRequest(`${name} is already at ${STAGE_LABELS[stage]}.`);
  const date = moveDate(input.date === undefined || input.date === null || input.date === "" ? todayNY() : input.date, "Date");
  const viewing = stage === "viewing_scheduled" ? viewingDay(input.viewingDate) : null;
  const note = text(input.note, 2000);
  let reason: string | null = null;
  if (isClosed(stage)) {
    reason = typeof input.reason === "string" ? input.reason : "";
    if (!CLOSE_REASONS[stage].includes(reason)) throw badRequest(`Pick why they're ${STAGE_LABELS[stage].toLowerCase()}.`);
    if (reason === OTHER && !note) throw badRequest("Say why in the note.");
  }

  await prisma.$transaction(async (tx) => {
    const saved = await tx.applicant.updateMany({
      where: { id: a.id, version: input.version },
      data: {
        stage,
        stageDate: day(date),
        viewingDate: viewing ? day(viewing) : null,
        outcomeReason: reason,
        // A closed application waits on nothing.
        ...(isClosed(stage) ? { waitingOn: null, waitingSince: null } : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });
    if (!saved.count) throw conflict();
    await tx.applicantStep.create({
      data: { applicantId: a.id, stage, date: day(date), viewingDate: viewing ? day(viewing) : null, reason, note, byId: ctx.userId, byName: ctx.byName },
    });
  });

  const reopened = isClosed(a.stage) && isOpen(stage);
  await audit({
    actor: ctx.actor,
    action: isClosed(stage) ? "applicant.closed" : reopened ? "applicant.reopened" : "applicant.moved",
    siteId: a.siteId,
    summary: `${reopened ? "Reopened" : "Moved"} applicant ${name} at ${a.site.name}: ${STAGE_LABELS[a.stage as Stage] ?? a.stage} → ${STAGE_LABELS[stage]}${viewing ? ` (viewing ${viewing})` : ""}${reason ? ` — ${reason}` : ""}`,
    changes: { stage: [a.stage, stage], date, ...(viewing ? { viewingDate: viewing } : {}), ...(reason ? { reason } : {}), ...(note ? { note } : {}) },
  });
  return viewOf(a.id);
}

/**
 * What their client information starts with: everything the application
 * asked (program fit, demographics, veteran status, emergency contacts, data
 * quality), then date of birth, middle name, contact, program and the referral
 * (services/clientFields.ts keys). A value
 * that no longer passes (a program renamed since) is left out rather than
 * stopping the accept.
 */
function clientInfoFrom(a: Applicant, caseLead: string | null): Record<string, unknown> {
  const wanted: Record<string, unknown> = {
    // The intake's answers first (program fit, demographics…), then the applicant's own fields.
    ...clientOf(a),
    dateOfBirth: a.dateOfBirth ? ymd(a.dateOfBirth) : null,
    middleName: a.middleName,
    phone: a.phone,
    email: a.email,
    program: a.program,
    referralDate: a.referralDate ? ymd(a.referralDate) : null,
    referralSource: a.referralSource,
    referralAgency: a.referralAgency,
    referralProgram: a.program,
    eligible: "Yes",
    caseLead,
  };
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(wanted)) {
    if (raw === null || raw === undefined || raw === "") continue;
    try {
      if (parseClientValue(clientField(key)!, raw) !== null) out[key] = raw;
    } catch {
      // Left out: see above.
    }
  }
  return out;
}

/** How Accept adds the resident: the Add resident route, as the person accepting (routes/applicants.ts). */
export type AddResident = (body: { site: string; firstName: string; lastName: string; preferredName: string | null }) => Promise<TenantDTO>;

/**
 * Accept them: they go on the site's roster as not moved in yet (Add resident,
 * so the roster's own checks, audit and webhooks apply), their client
 * information is filled from the application, and the applicant points at the
 * resident. Moving in is next, on the roster.
 */
export async function acceptApplicant(
  ctx: Ctx,
  a: Applicant & { site: SiteRow },
  input: { version: number; date?: unknown; note?: unknown; moveInPlanned?: unknown },
  addResident: AddResident
) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (a.stage === "accepted") throw badRequest(`${name} was accepted already.`);
  if (!ACCEPT_FROM.includes(a.stage as Stage)) throw badRequest(`Mark ${name} eligible first: only eligible applicants, or ones who've seen the unit, can be accepted.`);
  const date = moveDate(input.date === undefined || input.date === null || input.date === "" ? todayNY() : input.date, "Accepted on");
  const note = text(input.note, 2000);
  const planned = input.moveInPlanned === undefined || input.moveInPlanned === null || input.moveInPlanned === "" ? null : plannedDay(input.moveInPlanned);
  // Their case lead carries over while they still work at the site (the profile would refuse anyone else).
  const lead = a.caseLeadId ? (await caseLeadChoices(a.siteId)).find((u) => u.id === a.caseLeadId) ?? null : null;
  const copy = clientInfoFrom(a, lead?.id ?? null);
  // Their SSN goes to their profile, encrypted again for the resident (services/ssnCrypto.ts).
  // One that can't be decrypted stays on the application, to type in on their page.
  const ssn = openApplicantSsn(a);
  if (ssn) copy.ssn = ssn;

  // Claimed first, so two people accepting at once don't put them on the roster twice.
  const claimed = await prisma.applicant.updateMany({
    where: { id: a.id, version: input.version, stage: { in: [...ACCEPT_FROM] }, tenantId: null },
    data: { version: { increment: 1 } },
  });
  if (!claimed.count) throw conflict();
  let resident: TenantDTO;
  try {
    resident = await addResident({ site: a.siteId, firstName: a.firstName, lastName: a.lastName, preferredName: a.preferredName });
  } catch (err) {
    // Nothing was made: hand the applicant back as it was.
    await prisma.applicant.updateMany({ where: { id: a.id, version: input.version + 1 }, data: { version: input.version } });
    throw err;
  }

  await prisma.$transaction([
    prisma.applicant.update({
      where: { id: a.id },
      data: {
        stage: "accepted",
        stageDate: day(date),
        outcomeReason: null,
        tenantId: resident.id,
        moveInPlanned: planned ? day(planned) : null,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    }),
    prisma.applicantStep.create({ data: { applicantId: a.id, stage: "accepted", date: day(date), note, byId: ctx.userId, byName: ctx.byName } }),
    ...(planned ? [prisma.applicantStep.create({ data: { ...trackStep(ctx, { ...a, stage: "accepted" }, "plan", planned) } })] : []),
  ]);


  // What they brought for the application goes on their record.
  let movedDocs: string[] = [];
  try {
    movedDocs = await moveDocumentsToResident(ctx, a, resident.id);
  } catch (err) {
    console.warn(`[applicants] documents for ${a.id} not moved`, err);
  }
  if (movedDocs.length) {
    await audit({
      actor: ctx.actor,
      action: "client.document_added",
      tenantId: resident.id,
      siteId: a.siteId,
      summary: `Added ${movedDocs.length} ${movedDocs.length === 1 ? "document" : "documents"} to ${displayName(resident)}'s record from their application (${movedDocs.join(", ")})`,
      changes: { documents: movedDocs },
    });
  }

  // Their household goes on the roster with them, linked to them as head of household.
  const members = await prisma.applicantMember.findMany({ where: { applicantId: a.id }, orderBy: { sortOrder: "asc" } });
  const added: string[] = [];
  const missed: string[] = [];
  for (const m of members) {
    const who = displayName({ ...m, preferredName: null });
    try {
      const r = await addResident({ site: a.siteId, firstName: m.firstName, lastName: m.lastName, preferredName: null });
      await prisma.tenant.update({ where: { id: r.id }, data: { householdHeadId: resident.id, householdRelation: m.relation, version: { increment: 1 } } });
      await prisma.applicantMember.update({ where: { id: m.id }, data: { tenantId: r.id } });
      if (m.dateOfBirth) {
        const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: r.id }, include: { site: { select: { id: true, code: true, name: true } } } });
        await saveProfile({ tenant, before: null, version: 0, changes: { dateOfBirth: ymd(m.dateOfBirth) }, userId: ctx.userId });
      }
      added.push(`${who} (${relationWords(m.relation)})`);
    } catch (err) {
      // One member who can't be added doesn't undo the acceptance: they're named, to add by hand.
      console.warn(`[applicants] household member ${m.id} not added`, err);
      missed.push(who);
    }
  }

  let copied: string[] = [];
  if (Object.keys(copy).length) {
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: resident.id }, include: { site: { select: { id: true, code: true, name: true } } } });
    const before = await prisma.tenantProfile.findUnique({ where: { tenantId: tenant.id } });
    const saved = await saveProfile({ tenant, before, version: before?.version ?? 0, changes: copy, userId: ctx.userId });
    if (saved) {
      copied = saved.changed;
      // On their profile now: not kept twice.
      if (copied.includes("ssn")) await prisma.applicant.update({ where: { id: a.id }, data: { ssn: null, ssnLast4: null } });
      await audit({
        actor: ctx.actor,
        action: "tenant.profile_updated",
        tenantId: tenant.id,
        siteId: tenant.siteId,
        summary: `Filled in client information for ${displayName(tenant)} from their application (${fieldWords(saved.changed)})`,
        changes: saved.diff,
      });
    }
  }
  await audit({
    actor: ctx.actor,
    action: "applicant.accepted",
    tenantId: resident.id,
    siteId: a.siteId,
    summary: `Accepted applicant ${name} at ${a.site.name}: on the roster, not moved in yet${planned ? `, moving in ${planned}` : ""}${added.length ? `, with ${added.join(", ")}` : ""}`,
    // On the resident's History, which everyone at the site reads: the day, not the note.
    changes: { date, ...(planned ? { moveInPlanned: planned } : {}), ...(added.length ? { household: added } : {}) },
  });
  return { applicant: await viewOf(a.id), resident, copied, household: { added: added.length, missed }, documents: movedDocs.length };
}

// ── Documents: the checklist of what's needed to move in ─────────────────

/**
 * What an application needs before move-in. kind: where the file lands on the
 * resident's record (services/clientDocuments.ts DOCUMENT_KINDS) when they're accepted.
 */
export const APPLICANT_DOCUMENTS = [
  { key: "id", label: "Photo ID", kind: "id", hint: "State ID, driver's license, passport or IDNYC." },
  { key: "ssn", label: "Social Security card", kind: "id", hint: null },
  { key: "income", label: "Proof of income", kind: "income", hint: "Benefits letter, pay stubs, or a letter saying there's none." },
  { key: "approval", label: "HRA approval letter", kind: "benefits", hint: "The supportive housing approval (2010e)." },
  { key: "eligibility", label: "Proof of disability or homelessness", kind: "medical", hint: "Whatever their program asks for." },
] as const;
export type DocumentItem = (typeof APPLICANT_DOCUMENTS)[number]["key"];
const docItem = (raw: unknown) => APPLICANT_DOCUMENTS.find((d) => d.key === raw) ?? null;
const DOCUMENT_MARKS = ["have", "not_needed"] as const;
type DocumentMark = (typeof DOCUMENT_MARKS)[number];
/** At most this many files on one application (removed ones not counted). */
const MAX_APPLICANT_FILES = 40;


function marksOf(raw: string | null): Partial<Record<DocumentItem, DocumentMark>> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(v ?? {}).filter(([k, m]) => docItem(k) && (DOCUMENT_MARKS as readonly unknown[]).includes(m))) as Partial<Record<DocumentItem, DocumentMark>>;
  } catch {
    return {};
  }
}

/**
 * The checklist: each item received (a file, or marked as seen), not needed, or
 * missing. missing / needed is what a card says. Files are listed for people with
 * client information; the routes leave them out for anyone else (fileCount stays).
 */
function checklistOut(a: Applicant, files: DocRow[]) {
  const marks = marksOf(a.documentStatus);
  const items = APPLICANT_DOCUMENTS.map((d) => {
    const mine = files
      .filter((f) => f.item === d.key)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
      .map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, createdAt: f.createdAt, createdByName: f.createdByName }));
    const mark = marks[d.key] ?? null;
    const status = mine.length || mark === "have" ? "received" : mark === "not_needed" ? "not_needed" : "missing";
    return { key: d.key, label: d.label, hint: d.hint, status, mark, fileCount: mine.length, files: mine };
  });
  return { items, missing: items.filter((i) => i.status === "missing").length, needed: items.filter((i) => i.status !== "not_needed").length };
}

const notWhileAccepted = (a: Applicant) =>
  badRequest(a.stage === "accepted" ? `${displayName(a)} is on the roster: their documents are on their record.` : `${displayName(a)}'s application is closed.`);

/** Keep a file for one checklist item (clients.edit, checked by the route). */
export async function addApplicantDocument(ctx: Ctx, a: Applicant & { site: SiteRow }, input: { item: unknown; name: string; data: unknown }) {
  const item = docItem(input.item);
  if (!item) throw badRequest(`Pick which document it is: ${APPLICANT_DOCUMENTS.map((d) => d.label).join(", ")}.`);
  if (!isOpen(a.stage)) throw notWhileAccepted(a);
  const file = checkFile(input.name, input.data);
  if ((await prisma.applicantDocument.count({ where: { applicantId: a.id, removedAt: null } })) >= MAX_APPLICANT_FILES) {
    throw badRequest(`An application holds up to ${MAX_APPLICANT_FILES} files. Remove one first.`);
  }
  const storageKey = blobConfigured() ? await putBlob(`applicants/${a.id}`, file.data, file.mime) : null;
  try {
    await prisma.applicantDocument.create({
      data: {
        applicantId: a.id, item: item.key, name: file.name, mime: file.mime, size: file.data.length,
        data: storageKey ? null : file.data, storageKey, createdById: ctx.userId, createdByName: ctx.byName.slice(0, 255),
      },
    });
  } catch (err) {
    if (storageKey) await deleteBlobs([storageKey]);
    throw err;
  }
  await audit({
    actor: ctx.actor,
    action: "applicant.document_added",
    siteId: a.siteId,
    summary: `Added ${item.label} (${file.name}) to applicant ${displayName(a)}'s application at ${a.site.name}`,
    changes: { item: item.key, name: file.name, size: file.data.length },
  });
  return viewOf(a.id);
}

/** One of their documents that hasn't been removed, with what's needed to read it. */
export async function applicantDocument(a: Applicant, docId: string) {
  const doc = await prisma.applicantDocument.findFirst({ where: { id: docId, applicantId: a.id, removedAt: null }, select: { ...APPLICANT_DOC_SELECT, storageKey: true } });
  if (!doc) throw new HttpError(404, "That document isn't on this application.");
  return doc;
}

export async function applicantDocumentBytes(doc: { id: string; storageKey: string | null }): Promise<Buffer> {
  if (doc.storageKey) return fileBytes({ id: doc.id, storageKey: doc.storageKey, data: null });
  return fileBytes(await prisma.applicantDocument.findUniqueOrThrow({ where: { id: doc.id }, select: { id: true, data: true, storageKey: true } }));
}

export const applicantDocumentWords = (d: { item: string; name: string }) => `${docItem(d.item)?.label ?? "Document"}: ${d.name}`;

/** Take one off the application. It's kept, marked removed, as on a resident's record. */
export async function removeApplicantDocument(ctx: Ctx, a: Applicant & { site: SiteRow }, docId: string) {
  if (!isOpen(a.stage)) throw notWhileAccepted(a);
  const doc = await applicantDocument(a, docId);
  await prisma.applicantDocument.update({ where: { id: doc.id }, data: { removedAt: new Date(), removedById: ctx.userId, removedByName: ctx.byName.slice(0, 255) } });
  await audit({
    actor: ctx.actor,
    action: "applicant.document_removed",
    siteId: a.siteId,
    summary: `Removed ${applicantDocumentWords(doc)} from applicant ${displayName(a)}'s application at ${a.site.name}`,
    changes: { documentId: doc.id },
  });
  return viewOf(a.id);
}

/**
 * Mark a checklist item: "have" (seen, no copy kept here), "not_needed", or null
 * to clear the mark. While they're open, accepted and not moved in included.
 */
export async function markApplicantDocument(ctx: Ctx, a: Applicant & { site: SiteRow }, input: { version: number; item: unknown; mark: unknown }) {
  if (a.version !== input.version) throw conflict();
  const item = docItem(input.item);
  if (!item) throw badRequest("Pick a document on the checklist.");
  const mark = input.mark === null || input.mark === "" ? null : (DOCUMENT_MARKS as readonly unknown[]).includes(input.mark) ? (input.mark as DocumentMark) : undefined;
  if (mark === undefined) throw badRequest('Mark it "have" or "not_needed", or clear it.');
  if (!(await stillOpen(a))) throw badRequest(`${displayName(a)} has moved in or left: the checklist is done.`);
  const marks = marksOf(a.documentStatus);
  if ((marks[item.key] ?? null) === mark) return viewOf(a.id);
  if (mark) marks[item.key] = mark;
  else delete marks[item.key];
  const saved = await prisma.applicant.updateMany({
    where: { id: a.id, version: input.version },
    data: { documentStatus: JSON.stringify(marks), updatedById: ctx.userId, version: { increment: 1 } },
  });
  if (!saved.count) throw conflict();
  await audit({
    actor: ctx.actor,
    action: "applicant.document_marked",
    siteId: a.siteId,
    summary: `${item.label} for applicant ${displayName(a)} at ${a.site.name}: ${mark === "have" ? "seen, no copy kept" : mark === "not_needed" ? "not needed" : "back to missing"}`,
    changes: { item: item.key, mark },
  });
  return viewOf(a.id);
}

/**
 * Accept: their documents move to the resident's record, under the kind each
 * checklist item maps to (the bytes, or the blob, go with them), and the items
 * they covered stay received on the application.
 */
async function moveDocumentsToResident(ctx: Ctx, a: Applicant, residentId: string): Promise<string[]> {
  const docs = await prisma.applicantDocument.findMany({ where: { applicantId: a.id, removedAt: null }, orderBy: { createdAt: "asc" } });
  const moved: string[] = [];
  const covered = new Set<DocumentItem>();
  for (const d of docs) {
    const item = docItem(d.item);
    await prisma.$transaction([
      prisma.clientDocument.create({
        data: {
          tenantId: residentId, siteId: a.siteId, kind: item?.kind ?? "other", label: item?.label ?? null, name: d.name, mime: d.mime, size: d.size,
          data: d.data, storageKey: d.storageKey, createdById: d.createdById, createdByName: d.createdByName,
        },
      }),
      prisma.applicantDocument.delete({ where: { id: d.id } }),
    ]);
    moved.push(applicantDocumentWords(d));
    if (item) covered.add(item.key);
  }
  if (covered.size) {
    const marks = marksOf(a.documentStatus);
    for (const k of covered) marks[k] = "have";
    await prisma.applicant.update({ where: { id: a.id }, data: { documentStatus: JSON.stringify(marks) } });
  }
  return moved;
}

// ── Household: who's applying with them ──────────────────────────────────

const MAX_MEMBERS = 12;
const MEMBER_RELATIONS: readonly string[] = HOUSEHOLD_RELATIONS.filter((r) => r !== HEAD);
/** "Head of household's child" → "child". */
const relationWords = (r: string) => r.replace(/^Head of household's /, "").replace(/^Other: /, "").toLowerCase();

/**
 * Who's applying with them, at a household site: the whole list, replaced.
 * Each needs a first name and how they're related to the applicant (who'll be
 * head of household); a date of birth is optional. Once they're accepted the
 * members are residents, changed on the roster.
 */
export async function setHousehold(ctx: Ctx, a: Applicant & { site: SiteRow & { households: boolean } }, input: { version: number; members: unknown }) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (!isOpen(a.stage)) throw badRequest(a.stage === "accepted" ? `${name} is on the roster: change their household there.` : `${name}'s application is closed.`);
  if (!Array.isArray(input.members)) throw badRequest("List the household members.");
  if (input.members.length && !a.site.households) {
    throw badRequest(`Units at ${a.site.name} hold one person. Mark ${a.site.name} as a household site (Admin → Sites) to take household applications.`);
  }
  if (input.members.length > MAX_MEMBERS) throw badRequest(`List up to ${MAX_MEMBERS} people besides ${name}.`);
  const rows = input.members.map((raw, i) => {
    const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const firstName = text(m.firstName, 80);
    if (!firstName) throw badRequest(`Household member ${i + 1}: enter a first name.`);
    let dateOfBirth: Date | null = null;
    if (m.dateOfBirth !== undefined && m.dateOfBirth !== null && m.dateOfBirth !== "") {
      let v: string | null;
      try {
        v = parseClientValue(clientField("dateOfBirth")!, m.dateOfBirth) as string | null;
      } catch (e) {
        if (e instanceof ClientFieldError) throw badRequest(`${firstName}: ${e.message}`);
        throw e;
      }
      if (v && v > todayNY()) throw badRequest(`${firstName}: date of birth can't be in the future.`);
      dateOfBirth = v ? day(v) : null;
    }
    const relation = typeof m.relation === "string" ? m.relation : "";
    if (!MEMBER_RELATIONS.includes(relation)) throw badRequest(`${firstName}: say how they're related to ${name}.`);
    return { applicantId: a.id, firstName, lastName: text(m.lastName, 80) ?? "", dateOfBirth, relation, sortOrder: i };
  });
  const before = await prisma.applicantMember.findMany({ where: { applicantId: a.id }, orderBy: { sortOrder: "asc" } });
  const words = (list: { firstName: string; lastName: string; relation: string }[]) => list.map((m) => `${displayName({ ...m, preferredName: null })} (${relationWords(m.relation)})`);
  await prisma.$transaction(async (tx) => {
    const saved = await tx.applicant.updateMany({ where: { id: a.id, version: input.version }, data: { updatedById: ctx.userId, version: { increment: 1 } } });
    if (!saved.count) throw conflict();
    await tx.applicantMember.deleteMany({ where: { applicantId: a.id } });
    if (rows.length) await tx.applicantMember.createMany({ data: rows });
    await tx.applicantStep.create({ data: trackStep(ctx, a, "household", String(rows.length)) });
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.household",
    siteId: a.siteId,
    summary: rows.length
      ? `Applicant ${name} at ${a.site.name} is applying with ${words(rows).join(", ")}`
      : `Applicant ${name} at ${a.site.name} is applying on their own`,
    changes: { household: [words(before), words(rows)] },
  });
  return viewOf(a.id);
}

// ── Vacancy matching ─────────────────────────────────────────────────────

/** Open applicants for a vacancy, furthest along first. */
const MATCH_ORDER: Record<string, number> = { viewing_scheduled: 0, eligible: 1, eligibility_review: 2, referred: 3 };

function unitTypeOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    return v && typeof v.unitType === "string" ? v.unitType : null;
  } catch {
    return null;
  }
}

/**
 * Who fits each vacant unit at these sites, by the unit type their client
 * information asks for: first the people on the roster waiting to move in
 * (accepted applicants, people added without a unit), longest waiting first, who
 * can be moved in now; then open applicants, furthest along first. A unit with a
 * program only fits people for that program or with none yet; a unit with no
 * type fits nobody (there's nothing to match on).
 */
export async function vacancyMatches(siteIds: string[]) {
  const units = (await unitsAt(siteIds)).filter((u) => u.vacant && u.unitType);
  if (!units.length) return [];
  const [waiting, open] = await Promise.all([
    prisma.tenant.findMany({
      where: { siteId: { in: siteIds }, status: "active", movedIn: false, unitId: null },
      select: { id: true, siteId: true, firstName: true, lastName: true, preferredName: true, createdAt: true, profile: { select: { data: true, program: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.applicant.findMany({
      where: { siteId: { in: siteIds }, stage: { in: [...OPEN_STAGES] } },
      select: { id: true, siteId: true, firstName: true, lastName: true, preferredName: true, stage: true, referralDate: true, program: true, client: true },
    }),
  ]);
  // An accepted applicant's planned move-in, by their resident.
  const planned = new Map(
    (
      await prisma.applicant.findMany({
        where: { stage: "accepted", tenantId: { in: waiting.map((t) => t.id) }, moveInPlanned: { not: null } },
        select: { tenantId: true, moveInPlanned: true },
      })
    ).map((a) => [a.tenantId!, ymd(a.moveInPlanned!)])
  );
  const fits = (u: { siteId: string; unitType: string | null; program: string | null }, siteId: string, type: string | null, program: string | null) =>
    u.siteId === siteId && type === u.unitType && (!u.program || !program || program === u.program);
  const ready = waiting.map((t) => ({ t, type: unitTypeOf(t.profile?.data), program: t.profile?.program ?? null }));
  const applying = open
    .map((a) => ({ a, type: unitTypeOf(a.client) }))
    .sort((x, y) => (MATCH_ORDER[x.a.stage] ?? 9) - (MATCH_ORDER[y.a.stage] ?? 9) || (x.a.referralDate?.getTime() ?? 0) - (y.a.referralDate?.getTime() ?? 0));
  return units.map((u) => ({
    unitId: u.id,
    siteId: u.siteId,
    label: u.label,
    unitType: u.unitType,
    program: u.program,
    vacantSince: u.vacantSince,
    ready: ready
      .filter((r) => fits(u, r.t.siteId, r.type, r.program))
      .map((r) => ({ tenantId: r.t.id, name: displayName(r.t), moveInPlanned: planned.get(r.t.id) ?? null })),
    applicants: applying
      .filter((x) => fits(u, x.a.siteId, x.type, x.a.program))
      .map((x) => ({ id: x.a.id, name: displayName(x.a), stage: x.a.stage, stageLabel: STAGE_LABELS[x.a.stage as Stage] ?? x.a.stage })),
  }));
}
export type VacancyMatch = Awaited<ReturnType<typeof vacancyMatches>>[number];

// ── Tracking: what they're waiting on, the case lead, the planned move-in, contact tries ──

/**
 * What an open applicant can be held up by, apart from their stage: PlanStreet's
 * "Trying to contact", "Pending documentation" and "Pending funder approval".
 * They aren't steps in order (someone can wait on documents, then on the funder,
 * then be hard to reach again), so they're a tag on the card, not board columns.
 */
export const WAITING_ON = {
  contact: { label: "Contact", hint: "Trying to reach them." },
  documents: { label: "Documents", hint: "Waiting for their documents." },
  funder: { label: "Funder approval", hint: "Waiting for the funder to approve them." },
} as const;
export type WaitingOn = keyof typeof WAITING_ON;
const isWaitingOn = (v: unknown): v is WaitingOn => typeof v === "string" && v in WAITING_ON;
const waitingWords = (v: string) => (isWaitingOn(v) ? WAITING_ON[v].label.toLowerCase() : v);

export const CONTACT_METHODS = ["Phone call", "Text", "Email", "In person", "Through the referral source"] as const;
export const CONTACT_RESULTS = ["Reached them", "No answer", "Left a message", "Wrong or disconnected number", "No reply yet"] as const;

/** Open, as tracking needs it: in the pipeline, or accepted and still not moved in (and on the roster). */
async function stillOpen(a: Applicant): Promise<boolean> {
  if (isOpen(a.stage)) return true;
  if (a.stage !== "accepted" || !a.tenantId) return false;
  const t = await prisma.tenant.findUnique({ where: { id: a.tenantId }, select: { status: true, movedIn: true } });
  return Boolean(t && t.status === "active" && !t.movedIn);
}

/** One step on their history that isn't a stage move: the stage stays as it is. */
const trackStep = (ctx: Ctx, a: Applicant, kind: "waiting" | "plan" | "lead" | "household", detail: string | null, note: string | null = null) => ({
  applicantId: a.id,
  kind,
  detail,
  stage: a.stage,
  date: day(todayNY()),
  note,
  byId: ctx.userId,
  byName: ctx.byName,
});

/** What they're waiting on now (contact, documents, funder), or null when nothing. */
export async function setWaiting(ctx: Ctx, a: Applicant & { site: SiteRow }, input: { version: number; waitingOn: unknown; note?: unknown }) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  const next = input.waitingOn === null || input.waitingOn === "" ? null : input.waitingOn;
  if (next !== null && !isWaitingOn(next)) throw badRequest("Pick what they're waiting on: contact, documents or funder approval.");
  if (!(await stillOpen(a))) throw badRequest(`${name}'s application is done: there's nothing to wait on.`);
  if (next === a.waitingOn) return viewOf(a.id);
  const note = text(input.note, 2000);
  await prisma.$transaction(async (tx) => {
    const saved = await tx.applicant.updateMany({
      where: { id: a.id, version: input.version },
      data: { waitingOn: next, waitingSince: next ? day(todayNY()) : null, updatedById: ctx.userId, version: { increment: 1 } },
    });
    if (!saved.count) throw conflict();
    await tx.applicantStep.create({ data: trackStep(ctx, a, "waiting", next, note) });
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.waiting",
    siteId: a.siteId,
    summary: next ? `Applicant ${name} at ${a.site.name} is waiting on ${waitingWords(next)}` : `Applicant ${name} at ${a.site.name} is no longer waiting on ${waitingWords(a.waitingOn ?? "")}`,
    changes: { waitingOn: [a.waitingOn, next] },
  });
  return viewOf(a.id);
}

/** A day they can be due to move in: not long past, not more than a year ahead. */
function plannedDay(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(day(raw).getTime())) throw badRequest("Planned move-in: pick a day.");
  const today = todayNY();
  if (raw < addDays(today, -30) || raw > addDays(today, 365)) throw badRequest("Planned move-in: pick a day within a year of today.");
  return raw;
}

/** The day an accepted applicant is due to move in (PlanStreet's "Move-in scheduled"), or null to clear it. */
export async function planMoveIn(ctx: Ctx, a: Applicant & { site: SiteRow }, input: { version: number; date: unknown }) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (a.stage !== "accepted") throw badRequest(`Accept ${name} first: a move-in is planned once they're on the roster.`);
  if (!(await stillOpen(a))) throw badRequest(`${name} has moved in or left the roster.`);
  const next = input.date === null || input.date === "" ? null : plannedDay(input.date);
  const before = a.moveInPlanned ? ymd(a.moveInPlanned) : null;
  if (next === before) return viewOf(a.id);
  await prisma.$transaction(async (tx) => {
    const saved = await tx.applicant.updateMany({
      where: { id: a.id, version: input.version },
      data: { moveInPlanned: next ? day(next) : null, updatedById: ctx.userId, version: { increment: 1 } },
    });
    if (!saved.count) throw conflict();
    await tx.applicantStep.create({ data: trackStep(ctx, a, "plan", next) });
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.move_in_planned",
    tenantId: a.tenantId,
    siteId: a.siteId,
    summary: next ? `Planned ${name}'s move-in at ${a.site.name} for ${next}` : `Cleared ${name}'s planned move-in at ${a.site.name}`,
    changes: { moveInPlanned: [before, next] },
  });
  return viewOf(a.id);
}

/** Who can work an applicant: the staff who can be a resident's case lead at that site. */
export const applicantLeadChoices = (a: Pick<Applicant, "siteId">) => caseLeadChoices(a.siteId);

/** The staff member working them, or null. On Accept they become the resident's case lead. */
export async function setCaseLead(ctx: Ctx, a: Applicant & { site: SiteRow }, input: { version: number; caseLead: unknown }) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (!(await stillOpen(a))) throw badRequest(`${name}'s application is done.`);
  const next = input.caseLead === null || input.caseLead === "" ? null : input.caseLead;
  if (next !== null && typeof next !== "string") throw badRequest("Case lead: pick someone from the list.");
  if (next === a.caseLeadId) return viewOf(a.id);
  const lead = next ? (await caseLeadChoices(a.siteId)).find((u) => u.id === next) : null;
  if (next && !lead) throw badRequest(`Case lead: pick someone who works at ${a.site.name}.`);
  await prisma.$transaction(async (tx) => {
    const saved = await tx.applicant.updateMany({ where: { id: a.id, version: input.version }, data: { caseLeadId: next, updatedById: ctx.userId, version: { increment: 1 } } });
    if (!saved.count) throw conflict();
    await tx.applicantStep.create({ data: trackStep(ctx, a, "lead", lead?.name ?? null) });
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.case_lead",
    siteId: a.siteId,
    summary: lead ? `Made ${lead.name} case lead for applicant ${name} at ${a.site.name}` : `Removed the case lead from applicant ${name} at ${a.site.name}`,
    changes: { caseLead: [a.caseLeadId, next] },
  });
  return viewOf(a.id);
}

/** A day a try happened: today or before, within the last year. */
function contactDay(raw: unknown): string {
  const today = todayNY();
  const v = raw === undefined || raw === null || raw === "" ? today : raw;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(day(v).getTime())) throw badRequest("When: pick a day.");
  if (v > today) throw badRequest("When: a try can't be in the future.");
  if (v < addDays(today, -365)) throw badRequest("When: pick a day in the last year.");
  return v;
}

/**
 * Log one try at reaching them. stopWaiting: they were reached, so they're no
 * longer waiting on contact (only when that's what they were waiting on).
 */
export async function logContact(
  ctx: Ctx,
  a: Applicant & { site: SiteRow },
  input: { date?: unknown; method: unknown; result: unknown; note?: unknown; stopWaiting?: unknown }
) {
  const name = displayName(a);
  if (!(await stillOpen(a))) throw badRequest(`${name}'s application is done.`);
  const date = contactDay(input.date);
  if (typeof input.method !== "string" || !(CONTACT_METHODS as readonly string[]).includes(input.method)) throw badRequest("How: pick how you tried.");
  if (typeof input.result !== "string" || !(CONTACT_RESULTS as readonly string[]).includes(input.result)) throw badRequest("Result: pick what happened.");
  const note = text(input.note, 2000);
  const stop = input.stopWaiting === true && a.waitingOn === "contact";
  await prisma.$transaction(async (tx) => {
    await tx.applicantContact.create({
      data: { applicantId: a.id, date: day(date), method: input.method as string, result: input.result as string, note, byId: ctx.userId, byName: ctx.byName },
    });
    if (stop) {
      // Only if it's still contact they're waiting on: someone may have changed it meanwhile.
      const saved = await tx.applicant.updateMany({
        where: { id: a.id, waitingOn: "contact" },
        data: { waitingOn: null, waitingSince: null, updatedById: ctx.userId, version: { increment: 1 } },
      });
      if (saved.count) await tx.applicantStep.create({ data: trackStep(ctx, a, "waiting", null, `${input.result} (${(input.method as string).toLowerCase()})`) });
    }
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.contact_logged",
    siteId: a.siteId,
    // The try, not the note: notes can say things about the person.
    summary: `Logged a try at reaching applicant ${name} at ${a.site.name}: ${input.method}, ${(input.result as string).toLowerCase()}${stop ? "; no longer waiting on contact" : ""}`,
    changes: { date, method: input.method, result: input.result },
  });
  return viewOf(a.id);
}

/** Take back a try logged by mistake, while the application is open. */
export async function removeContact(ctx: Ctx, a: Applicant & { site: SiteRow }, contactId: string) {
  const c = await prisma.applicantContact.findFirst({ where: { id: contactId, applicantId: a.id } });
  if (!c) throw new HttpError(404, "That try isn't on this applicant.");
  // Once it's done the tries are the record behind how it ended (Rejected: No contact): they stay.
  if (!(await stillOpen(a))) throw badRequest(`${displayName(a)}'s application is done: its tries stay as they are.`);
  await prisma.applicantContact.delete({ where: { id: c.id } });
  await audit({
    actor: ctx.actor,
    action: "applicant.contact_removed",
    siteId: a.siteId,
    summary: `Removed a try at reaching applicant ${displayName(a)} at ${a.site.name} (${ymd(c.date)}, ${c.method}, ${c.result.toLowerCase()}, logged by ${c.byName})`,
  });
  return viewOf(a.id);
}

// ── Report ───────────────────────────────────────────────────────────────

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
};

/**
 * Open applicants by stage at each site (accepted ones waiting to move in
 * included), and how many days it took from referral to move-in for the people
 * who moved in over the last twelve months.
 */
export async function applicantReport(sites: SiteRow[]) {
  const to = todayNY();
  const from = addDays(to, -364);
  const ids = sites.map((s) => s.id);
  const rows = ids.length
    ? await prisma.applicant.findMany({
        where: { siteId: { in: ids }, stage: { in: [...OPEN_STAGES, "accepted"] } },
        select: { siteId: true, stage: true, referralDate: true, tenantId: true },
      })
    : [];
  const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((x): x is string => Boolean(x)))];
  const [tenants, stays] = tenantIds.length
    ? await Promise.all([
        prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, status: true, movedIn: true, moveInDate: true } }),
        prisma.stay.findMany({ where: { tenantId: { in: tenantIds } }, orderBy: { moveInDate: "asc" }, select: { tenantId: true, moveInDate: true } }),
      ])
    : [[], []];
  const tenantBy = new Map(tenants.map((t) => [t.id, t]));
  // Their first stay is the move-in (a later one is a transfer).
  const firstIn = new Map<string, Date>();
  for (const s of stays) if (!firstIn.has(s.tenantId)) firstIn.set(s.tenantId, s.moveInDate);

  const keys = [...OPEN_STAGES, "waiting"] as const;
  type Counts = Record<(typeof keys)[number], number>;
  const zero = (): Counts => ({ referred: 0, eligibility_review: 0, eligible: 0, viewing_scheduled: 0, waiting: 0 });
  const perSite = new Map(ids.map((id) => [id, { counts: zero(), days: [] as number[] }]));
  const all: number[] = [];
  for (const r of rows) {
    const site = perSite.get(r.siteId)!;
    if (isOpen(r.stage)) {
      site.counts[r.stage]++;
      continue;
    }
    const t = r.tenantId ? tenantBy.get(r.tenantId) : null;
    if (!t) continue;
    if (!t.movedIn) {
      // Taken off the roster before moving in: neither waiting nor moved in.
      if (t.status === "active") site.counts.waiting++;
      continue;
    }
    const movedIn = firstIn.get(t.id) ?? t.moveInDate;
    if (!movedIn || !r.referralDate) continue;
    const on = ymd(movedIn);
    if (on < from || on > to) continue;
    const days = daysBetween(r.referralDate, movedIn);
    if (days < 0) continue;
    site.days.push(days);
    all.push(days);
  }
  const bySite = sites.map((s) => {
    const x = perSite.get(s.id)!;
    return { siteId: s.id, siteName: s.name, ...x.counts, open: keys.reduce((n, k) => n + x.counts[k], 0), movedIn: x.days.length, medianDays: median(x.days) };
  });
  return {
    from,
    to,
    columns: keys.map((k) => ({ key: k, label: k === "waiting" ? "Waiting to move in" : STAGE_LABELS[k] })),
    bySite,
    open: bySite.reduce((n, s) => n + s.open, 0),
    referralToMoveIn: { count: all.length, medianDays: median(all) },
  };
}
