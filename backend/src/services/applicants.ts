import type { Applicant, ApplicantContact, ApplicantMember, ApplicantStep, Prisma, Site, Unit } from "@prisma/client";
import { checkFile, DOCUMENT_ACCEPT } from "./clientDocuments.js";
import { blobConfigured, deleteBlobs, fileBytes, putBlob } from "./fileStore.js";
import { CASE_TX, prisma } from "../prisma.js";
import { badRequest, HttpError } from "../http.js";
import { audit, diff, type Actor } from "./audit.js";
import { clientField, ClientFieldError, fieldApplies, maskSsn, parseClientValue, programFit, programs, type ClientField, type ClientValue, type ClientValues } from "./clientFields.js";
import { ageOn, caseLeadChoices, fieldWords, saveProfile } from "./clientProfile.js";
import { applicantSsnColumns, applicantSsnView, openApplicantSsn, ssnEncryptionAvailable, ssnKeyMissing } from "./ssnCrypto.js";
import { displayName, type TenantDTO } from "./roster.js";
import { HEAD, HOUSEHOLD_RELATIONS, moveDate, moveIn, unitsAt } from "./residency.js";
import { addDays, day, todayNY, ymd } from "./checklist.js";

/**
 * Applicants (case management): people referred for a unit at a supportive
 * site, from the referral to the day they move in (the Referral Intake doc,
 * 2026-12-06; PlanStreet's Applicants tab before it). Everyone is linked to the
 * unit they're referred for, which fills in the program, the referral source
 * and system and the program fit. Each is at one referral status (a stage);
 * every move is kept as a step (stage, day, note, who). Moving in puts them on
 * the roster, through the same route as Add resident, starts their client
 * information from the application and moves them into the unit in one go. The
 * routes (routes/applicants.ts) check the switch, the permission and the site.
 */

// ── Stages ───────────────────────────────────────────────────────────────

/** Referred: eligibility isn't decided yet. The rest are the referral statuses of someone eligible. */
export const OPEN_STAGES = ["referred", "contacting", "viewing_scheduled", "pending_documents", "pending_funder", "move_in_scheduled"] as const;
/** withdrawn: only on applicants closed before 2026-12-22; "withdrawn" is a reason under Declined now. */
export const CLOSED_STAGES = ["ineligible", "rejected", "declined", "withdrawn"] as const;
export const STAGES = [...OPEN_STAGES, "accepted", ...CLOSED_STAGES] as const;
/** The stages a move can go to: moving in is its own step (moveInApplicant). */
export const MOVE_STAGES = [...OPEN_STAGES, "ineligible", "rejected", "declined"] as const;

export type OpenStage = (typeof OPEN_STAGES)[number];
export type ClosedStage = (typeof CLOSED_STAGES)[number];
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  referred: "Referred",
  contacting: "Attempting to contact",
  viewing_scheduled: "Unit viewing scheduled",
  pending_documents: "Accepted, pending documentation",
  pending_funder: "Accepted, pending funder approval",
  move_in_scheduled: "Move-in scheduled",
  // On the roster. Someone accepted before 2026-12-22 may not have moved in yet (outcomeOf).
  accepted: "Accepted",
  ineligible: "Ineligible",
  rejected: "Rejected",
  declined: "Declined",
  withdrawn: "Withdrawn",
};
/** Stages applicants had before 2026-12-22, as their history still names them. */
const OLD_STAGE_LABELS: Record<string, string> = { eligibility_review: "Eligibility review", eligible: "Eligible" };
const stageLabel = (s: string) => STAGE_LABELS[s as Stage] ?? OLD_STAGE_LABELS[s] ?? s;

const STAGE_HINTS: Record<Stage, string> = {
  referred: "A referral came in. Next: are they eligible?",
  contacting: "Trying to reach them. Log each try.",
  viewing_scheduled: "Seeing the unit on a set day.",
  pending_documents: "Accepted, waiting for their documents.",
  pending_funder: "Accepted, waiting for the funder to approve them.",
  move_in_scheduled: "Moving in on a set day.",
  accepted: "On the roster.",
  ineligible: "Doesn't meet the program's criteria.",
  rejected: "We returned the referral.",
  declined: "They turned the unit down.",
  withdrawn: "They stopped the application.",
};

/** The Referral Intake doc's reasons for each way a referral is returned. */
export const CLOSE_REASONS: Record<Exclude<ClosedStage, "withdrawn">, readonly string[]> = {
  ineligible: ["Not chronically homeless", "No qualifying disability", "Over income", "Not a permanent resident", "Incorrect household composition", "Incorrect population"],
  rejected: ["Unable to contact", "Incomplete unit viewing", "Missing required documentation", "Vacancy filled by another applicant"],
  declined: [
    "Already housed",
    "Prefer independent housing",
    "Prefer alternative neighborhood",
    "Prefer private bathroom",
    "Prefer larger unit",
    "Referral withdrawn for undisclosed reasons",
  ],
};

const isOpen = (s: string): s is OpenStage => (OPEN_STAGES as readonly string[]).includes(s);
const isClosed = (s: string): s is ClosedStage => (CLOSED_STAGES as readonly string[]).includes(s);
export const isStage = (s: unknown): s is Stage => typeof s === "string" && (STAGES as readonly string[]).includes(s);
const canMoveTo = (s: unknown): s is (typeof MOVE_STAGES)[number] => typeof s === "string" && (MOVE_STAGES as readonly string[]).includes(s);

export function applicantMeta(canSeeClient = false, canSeeSsn = false) {
  return {
    form: applicantForm(canSeeClient),
    canSeeClient,
    /** Whether "Show" on an SSN shows this person the whole number (clients.ssn). */
    canSeeSsn: canSeeClient && canSeeSsn,
    stages: STAGES.map((key) => ({ key, label: STAGE_LABELS[key], hint: STAGE_HINTS[key], group: isOpen(key) ? "open" : key === "accepted" ? "accepted" : "closed" })),
    closeReasons: CLOSE_REASONS,
    contactMethods: CONTACT_METHODS,
    contactResults: CONTACT_RESULTS,
    /** The two packets, and the file picker's types for them. */
    packets: APPLICANT_DOCUMENTS.map(({ key, label, hint, contains }) => ({ key, label, hint, contains })),
    documentAccept: DOCUMENT_ACCEPT,
    programs: programs(),
  };
}

// ── The intake ───────────────────────────────────────────────────────────

/**
 * Everything an application asks, laid out the way the shelter intake is
 * (services/shelterIntake.ts IntakeSection, drawn by the same questions on the
 * screen). Fields marked `own` are the applicant's own columns (names, date of
 * birth, contact, unit, referral); the rest are client information
 * questions (services/clientFields.ts), kept in Applicant.client by the same
 * keys so moving in copies them to the resident as they are.
 *
 * Fields marked `auto` come from the unit (unitFacts) and can't be edited: the
 * program, the referral source and system, population, unit type, funder and
 * project-based rental assistance. Staff pick only tenant-based rental
 * assistance. Program fit is for everyone who sees applicants. The rest
 * (demographics, veteran status, emergency contacts, HMIS data quality) is
 * client information: only people with clients.view see or change it, as on a
 * resident's page. So is the SSN: encrypted like a resident's (services/ssnCrypto.ts),
 * shown as its last four, the whole number only for clients.ssn (each look
 * audited), and moved to their profile when they move in.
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
  /** The unit picker: the chosen site's units (applicantUnits), filled in on the screen. */
  units?: boolean;
  /** Filled in from the unit (unitFacts): shown, never edited. */
  auto?: boolean;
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
function asked(key: string, extra: Partial<ApplicantFormField> = {}): ApplicantFormField {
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

const own = (key: string, label: string, type: FormFieldType, extra: Partial<ApplicantFormField> = {}): ApplicantFormField => ({ key, label, type, own: true, ...extra });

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
      own("preferredName", "Preferred name", "text", { span: 4 }),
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
      own("unitId", "Unit", "select", { units: true, required: true, span: 12, hint: "The vacant unit they're referred for. It fills in the program, referral source and program fit." }),
      own("program", "Program", "text", { auto: true, span: 12 }),
      own("referralSource", "Referral source", "text", { auto: true, span: 6 }),
      asked("referralSystem", { auto: true, span: 6, hint: undefined }),
      own("referralDate", "Referral received", "date", { required: true, span: 4 }),
      own("referralAgency", "Referred by", "text", { hint: "The agency, worker or contact.", span: 8 }),
      own("eligibilityNotes", "Eligibility notes", "textarea"),
    ],
  },
  {
    key: "fit",
    title: "Program fit",
    description: "Filled in from the unit. Pick tenant-based rental assistance if they have it.",
    restricted: false,
    sensitive: false,
    fields: [
      asked("population", { auto: true, span: 6 }),
      asked("unitType", { auto: true, span: 6 }),
      asked("supportiveServicesFunder", { auto: true, span: 6 }),
      asked("projectBasedRentalAssistance", { auto: true, span: 6 }),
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
 * the ones only people with client information fill in. Not the SSN, an application's own column: a resident's goes on their profile.
 */
export function clientInfoSections(): readonly ApplicantFormSection[] {
  return FORM.filter((s) => s.restricted && s.fields.some((f) => !f.own));
}

/** The client information keys an application holds, and the ones only clients.view sees. */
const CLIENT_KEYS = new Set(FORM.flatMap((s) => s.fields.filter((f) => !f.own).map((f) => f.key)));
const RESTRICTED_KEYS = new Set(FORM.filter((s) => s.restricted).flatMap((s) => s.fields.map((f) => f.key)));
/** Asked before 2026-12-22: an answer on file is kept (and goes to the resident), but can't be set any more. */
const RETIRED_KEYS = new Set(["repeatReferral"]);

// ── The unit, and what it fills in ───────────────────────────────────────

type UnitRow = Pick<Unit, "id" | "siteId" | "label" | "unitType" | "program" | "active">;
/** The client information keys a unit fills in (the `auto` ones that aren't columns). */
const AUTO_KEYS = FORM.flatMap((s) => s.fields.filter((f) => f.auto && !f.own).map((f) => f.key));

/** A value as client information stores it, or null when it isn't one of its choices any more. */
function storable(key: string, raw: unknown): ClientValue | null {
  if (raw === null || raw === undefined) return null;
  try {
    return parseClientValue(clientField(key)!, raw);
  } catch {
    return null;
  }
}

/**
 * What a unit says about anyone referred for it: its program and type, and
 * what the program means (clientFields ProgramFit, from the SH Units workbook).
 * A unit with no program yet leaves the rest blank until it's set (Units page).
 */
export function unitFacts(u: Pick<Unit, "unitType" | "program">): { program: string | null; referralSource: string | null; client: ClientValues } {
  const fit = programFit(u.program);
  const client: ClientValues = {};
  const facts: Record<string, unknown> = {
    unitType: u.unitType,
    population: fit?.population,
    supportiveServicesFunder: fit?.supportiveServicesFunder,
    projectBasedRentalAssistance: fit?.projectBasedRentalAssistance,
    referralSystem: fit?.referralSystem,
  };
  for (const key of AUTO_KEYS) {
    const v = storable(key, facts[key]);
    if (v !== null) client[key] = v;
  }
  return { program: u.program, referralSource: storable("referralSource", fit?.referralSource) as string | null, client };
}
type UnitFacts = ReturnType<typeof unitFacts>;

const livedIn = (unitId: string) => prisma.tenant.count({ where: { unitId, status: "active" } });

/** The unit someone is being referred for: at this site, in use, and vacant (or a household site's, to join the people there). */
async function unitFor(site: UnitSite, raw: unknown): Promise<UnitRow> {
  if (typeof raw !== "string" || !raw) throw badRequest("Pick the unit they're referred for.");
  const unit = await prisma.unit.findFirst({ where: { id: raw, siteId: site.id } });
  if (!unit) throw badRequest(`That unit isn't at ${site.name}. Pick one that is.`);
  if (!unit.active) throw badRequest(`Unit ${unit.label} is retired. Pick another.`);
  if (!site.households && (await livedIn(unit.id))) throw badRequest(`Someone lives in ${unit.label}. Pick a vacant unit.`);
  return unit;
}

/**
 * The units someone can be referred for at a site, each with what it fills in:
 * the vacant ones and, at a household site, the ones lived in too (to join that
 * household). `applicants`: how many open applicants it has already.
 */
export async function applicantUnits(site: UnitSite) {
  const [units, counts] = await Promise.all([
    unitsAt([site.id]),
    prisma.applicant.groupBy({ by: ["unitId"], where: { siteId: site.id, stage: { in: [...OPEN_STAGES] }, unitId: { not: null } }, _count: true }),
  ]);
  const applying = new Map(counts.map((c) => [c.unitId, c._count]));
  return units
    .filter((u) => u.vacant || site.households)
    .map((u) => {
      const f = unitFacts(u);
      return {
        id: u.id,
        label: u.label,
        unitType: u.unitType,
        program: u.program,
        vacant: u.vacant,
        vacantSince: u.vacantSince,
        status: u.vacancy?.status ?? null,
        readyOn: u.vacancy?.readyOn ?? null,
        /** Lived in: whose household they'd join. */
        head: u.vacant ? null : u.occupants[0].displayName,
        applicants: applying.get(u.id) ?? 0,
        fills: { program: f.program, referralSource: f.referralSource, ...f.client } as Record<string, ClientValue | null>,
      };
    });
}

/** A unit's program or type changed: its open applicants' answers follow. */
export async function refreshApplicantsOf(unitId: string): Promise<void> {
  const unit = await prisma.unit.findUnique({ where: { id: unitId } });
  if (!unit) return;
  const facts = unitFacts(unit);
  for (const { id } of await prisma.applicant.findMany({ where: { unitId, stage: { in: [...OPEN_STAGES] } }, select: { id: true } })) {
    // Again if someone saved the application in between.
    for (let tries = 0; tries < 3; tries++) {
      const a = await prisma.applicant.findUniqueOrThrow({ where: { id } });
      const client = withFacts(clientOf(a), facts);
      const json = Object.keys(client).length ? JSON.stringify(client) : null;
      if (a.program === facts.program && a.referralSource === facts.referralSource && a.client === json) break;
      const saved = await prisma.applicant.updateMany({
        where: { id, version: a.version },
        data: { program: facts.program, referralSource: facts.referralSource, client: json, version: { increment: 1 } },
      });
      if (saved.count) break;
    }
  }
}

/** Answers with the unit's in place of whatever they said before. */
function withFacts(values: ClientValues, facts: UnitFacts): ClientValues {
  const next = { ...values };
  for (const key of AUTO_KEYS) {
    if (facts.client[key] === undefined) delete next[key];
    else next[key] = facts.client[key];
  }
  return next;
}

/** The unit's own fields can be sent back as they are (or blank), never as something else. */
function refuseChanged(label: string, sent: unknown, fact: unknown) {
  if (sent === undefined || sent === null || sent === "" || (Array.isArray(sent) && !sent.length)) return;
  if (JSON.stringify(sent) !== JSON.stringify(fact ?? null)) throw badRequest(`${label} comes from the unit, so it can't be changed here. Pick another unit, or change this one on the Units page.`);
}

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
 * with clients.view. What the unit fills in (`facts`) replaces whatever was
 * there; without a unit it stays as it is. Returns the JSON to store and the
 * labels of what changed.
 */
function nextClient(raw: unknown, before: ClientValues, canSeeClient: boolean, facts: UnitFacts | null): { json: string | null; changed: string[] } {
  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) throw badRequest("client: expected the answers as { key: value }.");
  const sent = (raw ?? {}) as Record<string, unknown>;
  const next: ClientValues = facts ? withFacts(before, facts) : { ...before };
  for (const [key, value] of Object.entries(sent)) {
    if (AUTO_KEYS.includes(key)) {
      if (facts || JSON.stringify(value ?? null) !== JSON.stringify(before[key] ?? null)) refuseChanged(clientField(key)!.label, value, facts?.client[key]);
      continue;
    }
    if (RETIRED_KEYS.has(key) && JSON.stringify(value ?? null) === JSON.stringify(before[key] ?? null)) continue;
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
    if (RETIRED_KEYS.has(key)) continue;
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
/** A site as adding, moving and moving in need it: whether its units hold households. */
type UnitSite = SiteRow & { households: boolean };
/** An application document's columns without its bytes. */
export const APPLICANT_DOC_SELECT = { id: true, item: true, name: true, mime: true, size: true, createdAt: true, createdByName: true } satisfies Prisma.ApplicantDocumentSelect;
type DocRow = Prisma.ApplicantDocumentGetPayload<{ select: typeof APPLICANT_DOC_SELECT }>;
const UNIT_SELECT = {
  id: true, label: true, unitType: true, program: true, active: true, vacancyStatus: true, readyOn: true,
  site: { select: { households: true } },
  _count: { select: { tenants: { where: { status: "active" } } } },
} satisfies Prisma.UnitSelect;
type LinkedUnit = Prisma.UnitGetPayload<{ select: typeof UNIT_SELECT }>;
type WithSteps = Applicant & { steps: ApplicantStep[]; contacts: ApplicantContact[]; members: ApplicantMember[]; documents: DocRow[]; unit: LinkedUnit | null };
const WITH_ALL = { steps: true, contacts: true, members: true, documents: { where: { removedAt: null }, select: APPLICANT_DOC_SELECT }, unit: { select: UNIT_SELECT } } as const;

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
  /** The unit they're referred for: fills in program, referralSource and the client keys marked auto. */
  unitId?: unknown;
  /** From the unit: may be sent back as it is, not changed. */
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
  phone: "phone", email: "email", unit: "unit", program: "program", referralSource: "referral source", referralAgency: "referred by",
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

/**
 * Check what was sent. Contact and date of birth are checked as client
 * information checks them, so moving in can copy them over as they are; the
 * program and referral source are the unit's (`facts`). `partial`: only the
 * fields sent change; null or "" clears one that isn't required.
 */
function cleanDetails(input: ApplicantDetails, facts: UnitFacts | null, partial: boolean): Prisma.ApplicantUncheckedUpdateInput {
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
  if (facts) {
    refuseChanged("Program", input.program, facts.program);
    refuseChanged("Referral source", input.referralSource, facts.referralSource);
    out.program = facts.program;
    out.referralSource = facts.referralSource;
  }
  if (has("referralAgency")) out.referralAgency = text(input.referralAgency, 255);
  if (has("referralDate")) {
    if (input.referralDate === null || input.referralDate === undefined || input.referralDate === "") throw badRequest("Referral received: pick the day it came in.");
    out.referralDate = day(moveDate(input.referralDate, "Referral received"));
  }
  if (has("eligibilityNotes")) out.eligibilityNotes = text(input.eligibilityNotes, 4000);
  return out;
}

// ── What the screens get ─────────────────────────────────────────────────

type ResidentRow = { id: string; firstName: string; lastName: string; preferredName: string | null; status: string; movedIn: boolean; moveInDate: Date | null };

const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 86_400_000);

/**
 * Where they stand: still in the pipeline, or done. They go on the roster when
 * they move in; someone accepted before 2026-12-22 (or whose unit was taken as
 * they were moving in) is on it and still open until they do.
 */
function outcomeOf(a: Applicant, resident: ResidentRow | null): { open: boolean; outcome: string | null } {
  if (isOpen(a.stage)) return { open: true, outcome: null };
  if (a.stage !== "accepted") return { open: false, outcome: stageLabel(a.stage) };
  if (!resident || resident.status !== "active") return { open: false, outcome: "Discharged" };
  return resident.movedIn ? { open: false, outcome: "Moved in" } : { open: true, outcome: "Waiting to move in" };
}

export function applicantOut(a: WithSteps, extra: { siteName?: string; resident?: ResidentRow | null; lead?: LeadRow | null } = {}) {
  const today = day(todayNY());
  const resident = extra.resident ?? null;
  const dob = a.dateOfBirth ? ymd(a.dateOfBirth) : null;
  const outcome = outcomeOf(a, resident);
  return {
    id: a.id,
    siteId: a.siteId,
    siteName: extra.siteName ?? null,
    unitId: a.unitId,
    /** The unit they're referred for. problem: it can't be theirs any more, while they're still applying. */
    unit: a.unit
      ? {
          id: a.unit.id,
          label: a.unit.label,
          unitType: a.unit.unitType,
          vacant: a.unit._count.tenants === 0,
          status: a.unit._count.tenants ? null : a.unit.vacancyStatus,
          readyOn: a.unit._count.tenants || !a.unit.readyOn ? null : ymd(a.unit.readyOn),
          problem: !isOpen(a.stage) ? null : !a.unit.active ? ("retired" as const) : a.unit._count.tenants && !a.unit.site.households ? ("filled" as const) : null,
        }
      : null,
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
    stageLabel: a.stage === "accepted" && resident?.movedIn ? "Moved in" : stageLabel(a.stage),
    stageDate: ymd(a.stageDate),
    daysInStage: Math.max(0, daysBetween(a.stageDate, today)),
    viewingDate: a.viewingDate ? ymd(a.viewingDate) : null,
    outcomeReason: a.outcomeReason,
    ...outcome,
    /** Move-in scheduled: the day they're due to move in (kept after, as the plan they had). */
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
    /** The intake and lease packets (APPLICANT_DOCUMENTS). */
    documents: packetsOut(a, a.documents),
    /** Who's applying with them (household sites), in order; residentId once they've moved in. */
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
      return s.detail ? `Waiting on ${WAITING_WORDS[s.detail] ?? s.detail}` : "No longer waiting";
    case "plan":
      return s.detail ? "Move-in planned" : "Planned move-in cleared";
    case "lead":
      return s.detail ? `Case lead: ${s.detail}` : "Case lead removed";
    case "household":
      return s.detail && s.detail !== "0" ? `Household: ${Number(s.detail) + 1} people` : "Applying on their own";
    default:
      return s.stage === "accepted" && s.detail === "moved_in" ? "Moved in" : stageLabel(s.stage);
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

export async function createApplicant(ctx: Ctx, site: UnitSite, input: ApplicantDetails) {
  const unit = await unitFor(site, input.unitId);
  const facts = unitFacts(unit);
  const data = cleanDetails(input, facts, false) as Prisma.ApplicantUncheckedCreateInput;
  data.unitId = unit.id;
  data.client = nextClient(input.client, {}, Boolean(ctx.canSeeClient), facts).json;
  const ssn = nextSsn(input.ssn, null, Boolean(ctx.canSeeClient));
  const on = data.referralDate as Date;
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
    summary: `Added applicant ${displayName(a)} for ${unit.label} at ${site.name}${a.referralSource ? `, referred by ${a.referralSource}` : ""}`,
  });
  return viewOf(a.id);
}

/** Change their details, the unit they're referred for, or the site. */
export async function updateApplicant(ctx: Ctx, a: Applicant & { site: UnitSite }, version: number, input: ApplicantDetails, toSite?: UnitSite) {
  if (a.version !== version) throw conflict();
  const moving = Boolean(toSite && toSite.id !== a.siteId);
  if (moving && a.stage === "accepted") throw badRequest(`${displayName(a)} is on ${a.site.name}'s roster already. Use Transfer on their page to move them.`);
  const site = moving ? toSite! : a.site;
  // Another site means another unit; the one they have needs no second check.
  const before = a.unitId ? await prisma.unit.findUnique({ where: { id: a.unitId } }) : null;
  const switching = moving || (input.unitId !== undefined && (input.unitId || null) !== a.unitId);
  if (switching && a.stage === "accepted") throw badRequest(`${displayName(a)} is on the roster already: their unit is changed there.`);
  if (switching && !input.unitId) throw badRequest(`Pick the unit they're referred for at ${site.name}.`);
  const unit = switching ? await unitFor(site, input.unitId) : before;
  if (switching && (await livedIn(unit!.id)) && (await prisma.applicantMember.count({ where: { applicantId: a.id } }))) throw joinsAlone(displayName(a), unit!.label);
  const facts = unit ? unitFacts(unit) : null;
  if (!facts) {
    refuseChanged("Program", input.program, a.program);
    refuseChanged("Referral source", input.referralSource, a.referralSource);
  }
  const data = cleanDetails(input, facts, true);
  if (moving) data.siteId = site.id;
  const changes: Record<string, unknown> = diff(a as unknown as Record<string, unknown>, data as Record<string, unknown>, [...DETAIL_KEYS, "siteId"]);
  if (switching) {
    data.unitId = unit!.id;
    changes.unit = { from: before?.label ?? null, to: unit!.label };
  }
  // The intake answers: which changed, never what they say (client information stays off the audit log).
  const answers = nextClient(input.client, clientOf(a), Boolean(ctx.canSeeClient), facts);
  if (answers.changed.length) {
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
      : `Updated applicant ${name} (${[...Object.keys(changes).filter((k) => k !== "intakeAnswers").map((k) => FIELD_WORDS[k] ?? k), ...answers.changed.map((l) => l.toLowerCase())].join(", ")})`,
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

/** A day they can be due to move in: not long past, not more than a year ahead. */
function plannedDay(raw: unknown): string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(day(raw).getTime())) throw badRequest("Move-in: pick the day they're due to move in.");
  const today = todayNY();
  if (raw < addDays(today, -30) || raw > addDays(today, 365)) throw badRequest("Move-in: pick a day within a year of today.");
  return raw;
}

/** Statuses that hold a day of their own, so moving to the one they're at sets a new day (another viewing). */
const DATED: readonly Stage[] = ["viewing_scheduled", "move_in_scheduled"];

/**
 * Change their referral status: any of the open ones once they're eligible (in
 * any order: a mistake goes back the same way), returned with a reason, or
 * reopened. Past Referred they need their intake packet on file. Once they've
 * moved in they're a resident, and their page is where things change.
 */
export async function moveApplicant(
  ctx: Ctx,
  a: Applicant & { site: UnitSite },
  input: { version: number; stage: unknown; date?: unknown; viewingDate?: unknown; moveInDate?: unknown; reason?: unknown; note?: unknown }
) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (a.stage === "accepted") throw badRequest(`${name} is on the roster. Anything else happens on their resident page.`);
  const stage = input.stage;
  if (stage === "accepted") throw badRequest("Use Move in to put them in their unit.");
  if (!canMoveTo(stage)) throw badRequest("Pick a referral status.");
  if (stage === a.stage && !DATED.includes(stage)) throw badRequest(`${name} is already at ${STAGE_LABELS[stage]}.`);
  if (isOpen(stage) && stage !== "referred" && !(await hasPacket(a, "intake"))) throw badRequest(`Upload ${name}'s intake packet first.`);
  if (stage === "move_in_scheduled") {
    if (!a.unitId) throw badRequest(`Pick ${name}'s unit first.`);
    await unitFor(a.site, a.unitId);
  }
  const date = moveDate(input.date === undefined || input.date === null || input.date === "" ? todayNY() : input.date, "Date");
  const viewing = stage === "viewing_scheduled" ? viewingDay(input.viewingDate) : null;
  const movingIn = stage === "move_in_scheduled" ? plannedDay(input.moveInDate) : null;
  const note = text(input.note, 2000);
  let reason: string | null = null;
  if (isClosed(stage)) {
    reason = typeof input.reason === "string" ? input.reason : "";
    if (!CLOSE_REASONS[stage].includes(reason)) throw badRequest(`Pick why they're ${STAGE_LABELS[stage].toLowerCase()}.`);
  }

  await prisma.$transaction(async (tx) => {
    const saved = await tx.applicant.updateMany({
      where: { id: a.id, version: input.version },
      data: {
        stage,
        stageDate: day(date),
        viewingDate: viewing ? day(viewing) : null,
        moveInPlanned: movingIn ? day(movingIn) : null,
        outcomeReason: reason,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });
    if (!saved.count) throw conflict();
    await tx.applicantStep.create({
      data: { applicantId: a.id, stage, detail: movingIn, date: day(date), viewingDate: viewing ? day(viewing) : null, reason, note, byId: ctx.userId, byName: ctx.byName },
    });
  });

  const reopened = isClosed(a.stage) && isOpen(stage);
  await audit({
    actor: ctx.actor,
    action: isClosed(stage) ? "applicant.closed" : reopened ? "applicant.reopened" : "applicant.moved",
    siteId: a.siteId,
    summary: `${reopened ? "Reopened" : "Moved"} applicant ${name} at ${a.site.name}: ${stageLabel(a.stage)} → ${STAGE_LABELS[stage]}${viewing ? ` (viewing ${viewing})` : ""}${movingIn ? ` (${movingIn})` : ""}${reason ? ` — ${reason}` : ""}`,
    changes: { stage: [a.stage, stage], date, ...(viewing ? { viewingDate: viewing } : {}), ...(movingIn ? { moveInDate: movingIn } : {}), ...(reason ? { reason } : {}), ...(note ? { note } : {}) },
  });
  return viewOf(a.id);
}

/**
 * What their client information starts with: everything the application
 * asked (program fit, demographics, veteran status, emergency contacts, data
 * quality), then date of birth, middle name, contact, program and the referral
 * (services/clientFields.ts keys). A value that no longer passes (a program
 * renamed since) is left out rather than stopping the move-in.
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

/** How moving in adds the resident: the Add resident route, as the person doing it (routes/applicants.ts). */
export type AddResident = (body: { site: string; firstName: string; lastName: string; preferredName: string | null }) => Promise<TenantDTO>;

const joinsAlone = (name: string, label: string) =>
  badRequest(`People already live in ${label}, so ${name} would join their household alone. Add each person moving in as their own applicant, or pick a vacant unit.`);

/**
 * Put them on the roster as not moved in yet: the resident is added, their
 * packets go on their record, their household is added with them and their
 * client information is filled in from the application. The move into the unit
 * is right after (moveInApplicant).
 */
async function putOnRoster(ctx: Ctx, a: Applicant & { site: SiteRow }, date: string, addResident: AddResident) {
  // Their case lead carries over while they still work at the site (the profile would refuse anyone else).
  const lead = a.caseLeadId ? (await caseLeadChoices(a.siteId)).find((u) => u.id === a.caseLeadId) ?? null : null;
  const copy = clientInfoFrom(a, lead?.id ?? null);
  // Their SSN goes to their profile, encrypted again for the resident (services/ssnCrypto.ts).
  // One that can't be decrypted stays on the application, to type in on their page.
  const ssn = openApplicantSsn(a);
  if (ssn) copy.ssn = ssn;

  // Claimed first, so two people moving them in at once don't put them on the roster twice.
  const claimed = await prisma.applicant.updateMany({
    where: { id: a.id, version: a.version, stage: a.stage, tenantId: null },
    data: { version: { increment: 1 } },
  });
  if (!claimed.count) throw conflict();
  let resident: TenantDTO;
  try {
    resident = await addResident({ site: a.siteId, firstName: a.firstName, lastName: a.lastName, preferredName: a.preferredName });
  } catch (err) {
    // Nothing was made: hand the applicant back as it was.
    await prisma.applicant.updateMany({ where: { id: a.id, version: a.version + 1 }, data: { version: a.version } });
    throw err;
  }
  await prisma.applicant.update({
    where: { id: a.id },
    data: { stage: "accepted", stageDate: day(date), outcomeReason: null, tenantId: resident.id, updatedById: ctx.userId, version: { increment: 1 } },
  });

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
      // One member who can't be added doesn't stop the move-in: they're named, to add by hand.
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
  return { residentId: resident.id, copied, added, missed };
}

/**
 * Move them in, with their lease packet on file: onto the roster and into their
 * unit on a day (today or before), household and all. `relation`: joining
 * people who live there (household sites), how they're related to the head.
 *
 * Someone on the roster already (accepted before 2026-12-22, or whose unit was
 * taken in the moment between being added and moving in) only moves into the
 * unit; they may have none linked, so `unitId` picks it.
 */
export async function moveInApplicant(
  ctx: Ctx,
  a: Applicant & { site: UnitSite },
  input: { version: number; date?: unknown; relation?: unknown; unitId?: unknown },
  addResident: AddResident,
  canAccessSite: (siteId: string) => boolean
) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  const onRoster = a.stage === "accepted";
  if (onRoster ? !(await stillOpen(a)) : !isOpen(a.stage)) throw badRequest(onRoster ? `${name} has moved in or left the roster.` : `${name}'s referral was returned. Reopen it first.`);
  if (a.stage === "referred") throw badRequest(`Say whether ${name} is eligible first.`);
  if (!onRoster && !(await hasPacket(a, "intake"))) throw badRequest(`Upload ${name}'s intake packet first.`);
  if (!(await hasPacket(a, "lease"))) throw badRequest(`Upload ${name}'s lease packet first.`);
  const picked = onRoster && input.unitId ? input.unitId : a.unitId ?? input.unitId;
  const unit = await unitFor(a.site, picked);
  const date = moveDate(input.date === undefined || input.date === null || input.date === "" ? todayNY() : input.date, "Move-in date");

  // Joining a household that's there: everything the move-in would refuse, before anyone is added.
  const joining = (await livedIn(unit.id)) > 0;
  const relation = joining ? (typeof input.relation === "string" ? input.relation : "") : null;
  if (joining && !MEMBER_RELATIONS.includes(relation!)) throw badRequest(`Say how ${name} is related to the head of household in ${unit.label}.`);
  const withThem = onRoster
    ? await prisma.tenant.count({ where: { householdHeadId: a.tenantId, status: "active", unitId: null } })
    : await prisma.applicantMember.count({ where: { applicantId: a.id } });
  if (joining && withThem) throw joinsAlone(name, unit.label);

  const put = onRoster ? { residentId: a.tenantId!, copied: [] as string[], added: [] as string[], missed: [] as string[] } : await putOnRoster(ctx, a, date, addResident);

  // Their packets go on their record.
  let movedDocs: string[] = [];
  try {
    movedDocs = await moveDocumentsToResident(ctx, a, put.residentId);
  } catch (err) {
    console.warn(`[applicants] documents for ${a.id} not moved`, err);
  }
  if (movedDocs.length) {
    await audit({
      actor: ctx.actor,
      action: "client.document_added",
      tenantId: put.residentId,
      siteId: a.siteId,
      summary: `Added ${movedDocs.length} ${movedDocs.length === 1 ? "document" : "documents"} to ${name}'s record from their application (${movedDocs.join(", ")})`,
      changes: { documents: movedDocs },
    });
  }

  const household = await prisma.tenant.findMany({ where: { householdHeadId: put.residentId, status: "active", unitId: null }, select: { id: true, householdRelation: true } });
  try {
    await moveIn(ctx, {
      unitId: unit.id,
      date,
      people: [{ tenantId: put.residentId, relation }, ...household.map((h) => ({ tenantId: h.id, relation: h.householdRelation }))],
      canAccessSite,
    });
  } catch (err) {
    // On the roster but not in the unit: their application says so, and Move in finishes it.
    if (!onRoster) await prisma.applicantStep.create({ data: { applicantId: a.id, stage: "accepted", date: day(date), byId: ctx.userId, byName: ctx.byName } });
    if (err instanceof HttpError) throw new HttpError(409, `${name} is on the roster but not moved in: ${err.message} Reload, then use Move in again.`);
    throw err;
  }
  await prisma.$transaction([
    prisma.applicant.update({
      where: { id: a.id },
      data: { unitId: unit.id, stageDate: day(date), updatedById: ctx.userId, version: { increment: 1 } },
    }),
    prisma.applicantStep.create({ data: { applicantId: a.id, stage: "accepted", detail: "moved_in", date: day(date), byId: ctx.userId, byName: ctx.byName } }),
  ]);
  await audit({
    actor: ctx.actor,
    action: "applicant.moved_in",
    tenantId: put.residentId,
    siteId: a.siteId,
    summary: `Applicant ${name} moved into ${unit.label} at ${a.site.name}${put.added.length ? `, with ${put.added.join(", ")}` : ""}`,
    changes: { date, unit: unit.label, ...(put.added.length ? { household: put.added } : {}) },
  });
  return { applicant: await viewOf(a.id), residentId: put.residentId, copied: put.copied, household: { added: put.added.length, missed: put.missed }, documents: movedDocs.length };
}

/**
 * Before the roster's own Move in: someone who came as an applicant goes in from
 * their application, which asks for the lease packet. (Anyone who has lived in
 * a unit before is past that.)
 */
export async function assertLeasePackets(tenantIds: string[]): Promise<void> {
  if (!tenantIds.length) return;
  const came = await prisma.applicant.findMany({ where: { tenantId: { in: tenantIds }, stage: "accepted" } });
  for (const a of came) {
    if (marksOf(a.documentStatus).has("lease") || (await prisma.stay.count({ where: { tenantId: a.tenantId! } }))) continue;
    throw badRequest(`Move ${displayName(a)} in from their application (Roster → Applicants), where their lease packet is uploaded.`);
  }
}

// ── Documents: the intake and lease packets ──────────────────────────────

/**
 * The two files an application holds (2026-12-19): one intake packet, asked
 * for as the referral is added, and one lease packet, for moving in. kind: where
 * the file lands on the resident's record (services/clientDocuments.ts
 * DOCUMENT_KINDS) when they move in. contains: what must be in it.
 */
export const APPLICANT_DOCUMENTS = [
  {
    key: "intake",
    label: "Intake packet",
    kind: "intake",
    hint: "One file with all five documents.",
    contains: ["Photo ID", "Social Security card", "Proof of income", "HRA approval letter", "Proof of disability or homelessness"],
  },
  { key: "lease", label: "Lease packet", kind: "lease", hint: "One file with the signed lease and everything signed with it.", contains: [] },
] as const satisfies readonly { key: string; label: string; kind: string; hint: string; contains: readonly string[] }[];
export type Packet = (typeof APPLICANT_DOCUMENTS)[number]["key"];
/** Before 2026-12-22 the packet's papers were uploaded one by one: those files stay on the application, and go with them. */
const OLD_DOCUMENTS = [
  { key: "id", label: "Photo ID", kind: "id" },
  { key: "ssn", label: "Social Security card", kind: "id" },
  { key: "income", label: "Proof of income", kind: "income" },
  { key: "approval", label: "HRA approval letter", kind: "benefits" },
  { key: "eligibility", label: "Proof of disability or homelessness", kind: "medical" },
] as const;
const packetOf = (raw: unknown) => APPLICANT_DOCUMENTS.find((d) => d.key === raw) ?? null;
const docItem = (raw: unknown) => packetOf(raw) ?? OLD_DOCUMENTS.find((d) => d.key === raw) ?? null;

/** The packets that have gone to the resident's record (Applicant.documentStatus). */
function marksOf(raw: string | null): Set<Packet> {
  if (!raw) return new Set();
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return new Set(APPLICANT_DOCUMENTS.map((d) => d.key).filter((k) => v?.[k] === "have"));
  } catch {
    return new Set();
  }
}

/** Whether a packet is on file: on the application, or gone to the resident's record. */
const hasPacket = async (a: Applicant, key: Packet) =>
  marksOf(a.documentStatus).has(key) || (await prisma.applicantDocument.count({ where: { applicantId: a.id, item: key, removedAt: null } })) > 0;

/**
 * The packets, each received or missing, and any papers uploaded one by one
 * before (`earlier`). Files are listed for people with client information; the
 * routes leave them out for anyone else. `missing`: what's holding them up now,
 * the intake packet from the start and the lease packet once a move-in is scheduled.
 */
function packetsOut(a: Applicant, files: DocRow[]) {
  const gone = marksOf(a.documentStatus);
  const newest = (list: DocRow[]) =>
    [...list]
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
      .map((f) => ({ id: f.id, label: docItem(f.item)?.label ?? "Document", name: f.name, mime: f.mime, size: f.size, createdAt: f.createdAt, createdByName: f.createdByName }));
  const items = APPLICANT_DOCUMENTS.map((d) => {
    const mine = files.filter((f) => f.item === d.key);
    return { key: d.key, label: d.label, status: mine.length || gone.has(d.key) ? ("received" as const) : ("missing" as const), files: newest(mine) };
  });
  const lacks = (key: Packet) => items.find((i) => i.key === key)!.status === "missing";
  const missing: Packet[] = [...(isOpen(a.stage) && lacks("intake") ? (["intake"] as const) : []), ...((a.stage === "move_in_scheduled" || a.stage === "accepted") && lacks("lease") ? (["lease"] as const) : [])];
  return { items, earlier: newest(files.filter((f) => !packetOf(f.item))), missing };
}

const notWhileAccepted = (a: Applicant) =>
  badRequest(a.stage === "accepted" ? `${displayName(a)} is on the roster: their documents are on their record.` : `${displayName(a)}'s application is closed.`);

/** Keep a packet: one file each, so a new one takes the place of the one before (kept, marked removed). */
export async function addApplicantDocument(ctx: Ctx, a: Applicant & { site: SiteRow }, input: { item: unknown; name: string; data: unknown }) {
  const item = packetOf(input.item);
  if (!item) throw badRequest(`Pick which packet it is: ${APPLICANT_DOCUMENTS.map((d) => d.label).join(" or ")}.`);
  if (item.key === "lease" ? !(await stillOpen(a)) : !isOpen(a.stage)) throw notWhileAccepted(a);
  if (item.key === "lease" && a.stage === "referred") throw badRequest(`Say whether ${displayName(a)} is eligible first: the lease packet is for moving in.`);
  const file = checkFile(input.name, input.data);
  const storageKey = blobConfigured() ? await putBlob(`applicants/${a.id}`, file.data, file.mime) : null;
  let replaced = 0;
  try {
    replaced = await prisma.$transaction(async (tx) => {
      const old = await tx.applicantDocument.updateMany({
        where: { applicantId: a.id, item: item.key, removedAt: null },
        data: { removedAt: new Date(), removedById: ctx.userId, removedByName: ctx.byName.slice(0, 255) },
      });
      await tx.applicantDocument.create({
        data: {
          applicantId: a.id, item: item.key, name: file.name, mime: file.mime, size: file.data.length,
          data: storageKey ? null : file.data, storageKey, createdById: ctx.userId, createdByName: ctx.byName.slice(0, 255),
        },
      });
      return old.count;
    }, CASE_TX);
  } catch (err) {
    if (storageKey) await deleteBlobs([storageKey]);
    throw err;
  }
  await audit({
    actor: ctx.actor,
    action: "applicant.document_added",
    siteId: a.siteId,
    summary: `${replaced ? "Replaced" : "Added"} the ${item.label.toLowerCase()} (${file.name}) on applicant ${displayName(a)}'s application at ${a.site.name}`,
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
  if (doc.item === "intake" && a.stage !== "referred") throw badRequest("An eligible applicant needs an intake packet. Upload the right one and it takes this one's place.");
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
 * Moving in: their files move to the resident's record, under the kind each maps
 * to (the bytes, or the blob, go with them), and the packets stay received on
 * the application.
 */
async function moveDocumentsToResident(ctx: Ctx, a: Applicant, residentId: string): Promise<string[]> {
  const docs = await prisma.applicantDocument.findMany({ where: { applicantId: a.id, removedAt: null }, orderBy: { createdAt: "asc" } });
  const moved: string[] = [];
  const gone = marksOf(a.documentStatus);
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
    const packet = packetOf(d.item);
    if (packet) gone.add(packet.key);
  }
  if (docs.length) await prisma.applicant.update({ where: { id: a.id }, data: { documentStatus: JSON.stringify(Object.fromEntries([...gone].map((k) => [k, "have"]))) } });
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
 * head of household); a date of birth is optional. Once they've moved in the
 * members are residents, changed on the roster.
 */
export async function setHousehold(ctx: Ctx, a: Applicant & { site: UnitSite }, input: { version: number; members: unknown }) {
  if (a.version !== input.version) throw conflict();
  const name = displayName(a);
  if (!isOpen(a.stage)) throw badRequest(a.stage === "accepted" ? `${name} is on the roster: change their household there.` : `${name}'s application is closed.`);
  if (!Array.isArray(input.members)) throw badRequest("List the household members.");
  if (input.members.length && !a.site.households) {
    throw badRequest(`Units at ${a.site.name} hold one person. Mark ${a.site.name} as a household site (Admin → Sites) to take household applications.`);
  }
  if (input.members.length && a.unitId && (await livedIn(a.unitId))) {
    throw joinsAlone(name, (await prisma.unit.findUniqueOrThrow({ where: { id: a.unitId }, select: { label: true } })).label);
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
const furthest = (stage: string) => -(OPEN_STAGES as readonly string[]).indexOf(stage);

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
 * Each vacant unit at these sites with the applicants referred for it, furthest
 * along first, and who could move in now from the roster: people on it without
 * a unit (added before everyone came as an applicant, or restored), by the unit
 * type their client information asks for, longest waiting first. A unit with a
 * program only fits people for that program or with none yet; a unit with no
 * type fits nobody on the roster (there's nothing to match on).
 */
export async function vacancyMatches(siteIds: string[]) {
  const units = (await unitsAt(siteIds)).filter((u) => u.vacant);
  if (!units.length) return [];
  const [waiting, open] = await Promise.all([
    prisma.tenant.findMany({
      where: { siteId: { in: siteIds }, status: "active", movedIn: false, unitId: null, householdHeadId: null },
      select: { id: true, siteId: true, firstName: true, lastName: true, preferredName: true, createdAt: true, profile: { select: { data: true, program: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.applicant.findMany({
      where: { unitId: { in: units.map((u) => u.id) }, stage: { in: [...OPEN_STAGES] } },
      select: { id: true, unitId: true, firstName: true, lastName: true, preferredName: true, stage: true, referralDate: true, viewingDate: true, moveInPlanned: true },
    }),
  ]);
  // The ones who came as applicants move in from their application.
  const came = new Map(
    (await prisma.applicant.findMany({ where: { stage: "accepted", tenantId: { in: waiting.map((t) => t.id) } }, select: { id: true, tenantId: true } })).map((a) => [a.tenantId!, a.id])
  );
  const fits = (u: { siteId: string; unitType: string | null; program: string | null }, siteId: string, type: string | null, program: string | null) =>
    u.siteId === siteId && Boolean(type) && type === u.unitType && (!u.program || !program || program === u.program);
  const ready = waiting.map((t) => ({ t, type: unitTypeOf(t.profile?.data), program: t.profile?.program ?? null }));
  const applying = open.sort((x, y) => furthest(x.stage) - furthest(y.stage) || (x.referralDate?.getTime() ?? 0) - (y.referralDate?.getTime() ?? 0));
  return units.map((u) => ({
    unitId: u.id,
    siteId: u.siteId,
    label: u.label,
    unitType: u.unitType,
    program: u.program,
    vacantSince: u.vacantSince,
    ready: ready
      .filter((r) => fits(u, r.t.siteId, r.type, r.program))
      .map((r) => ({ tenantId: r.t.id, name: displayName(r.t), applicantId: came.get(r.t.id) ?? null })),
    applicants: applying
      .filter((x) => x.unitId === u.id)
      .map((x) => ({
        id: x.id, name: displayName(x), stage: x.stage, stageLabel: stageLabel(x.stage),
        viewingDate: x.viewingDate ? ymd(x.viewingDate) : null, moveInPlanned: x.moveInPlanned ? ymd(x.moveInPlanned) : null,
      })),
  }));
}
export type VacancyMatch = Awaited<ReturnType<typeof vacancyMatches>>[number];

// ── Tracking: the case lead and contact tries ────────────────────────────

/** What applicants could be waiting on before 2026-12-22 (it's the referral status now), as their history still says it. */
const WAITING_WORDS: Record<string, string> = { contact: "contact", documents: "documents", funder: "funder approval" };

export const CONTACT_METHODS = ["Phone call", "Text", "Email", "In person", "Through the referral source"] as const;
export const CONTACT_RESULTS = ["Reached them", "No answer", "Left a message", "Wrong or disconnected number", "No reply yet"] as const;

/** Open, as tracking needs it: in the pipeline, or on the roster and still not moved in. */
async function stillOpen(a: Applicant): Promise<boolean> {
  if (isOpen(a.stage)) return true;
  if (a.stage !== "accepted" || !a.tenantId) return false;
  const t = await prisma.tenant.findUnique({ where: { id: a.tenantId }, select: { status: true, movedIn: true } });
  return Boolean(t && t.status === "active" && !t.movedIn);
}

/** One step on their history that isn't a stage move: the stage stays as it is. */
const trackStep = (ctx: Ctx, a: Applicant, kind: "lead" | "household", detail: string | null, note: string | null = null) => ({
  applicantId: a.id,
  kind,
  detail,
  stage: a.stage,
  date: day(todayNY()),
  note,
  byId: ctx.userId,
  byName: ctx.byName,
});

/** Who can work an applicant: the staff who can be a resident's case lead at that site. */
export const applicantLeadChoices = (a: Pick<Applicant, "siteId">) => caseLeadChoices(a.siteId);

/** The staff member working them, or null. When they move in, they become the resident's case lead. */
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

/** Log one try at reaching them: as many as it takes, each on its day. */
export async function logContact(
  ctx: Ctx,
  a: Applicant & { site: SiteRow },
  input: { date?: unknown; method: unknown; result: unknown; note?: unknown }
) {
  const name = displayName(a);
  if (!(await stillOpen(a))) throw badRequest(`${name}'s application is done.`);
  const date = contactDay(input.date);
  if (typeof input.method !== "string" || !(CONTACT_METHODS as readonly string[]).includes(input.method)) throw badRequest("How: pick how you tried.");
  if (typeof input.result !== "string" || !(CONTACT_RESULTS as readonly string[]).includes(input.result)) throw badRequest("Result: pick what happened.");
  const note = text(input.note, 2000);
  await prisma.applicantContact.create({
    data: { applicantId: a.id, date: day(date), method: input.method, result: input.result, note, byId: ctx.userId, byName: ctx.byName },
  });
  await audit({
    actor: ctx.actor,
    action: "applicant.contact_logged",
    siteId: a.siteId,
    // The try, not the note: notes can say things about the person.
    summary: `Logged a try at reaching applicant ${name} at ${a.site.name}: ${input.method}, ${input.result.toLowerCase()}`,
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
 * Open applicants by referral status at each site (anyone on the roster still
 * waiting to move in counts under Move-in scheduled), and how many days it took from referral to move-in for the people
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

  const zero = () => Object.fromEntries(OPEN_STAGES.map((k) => [k, 0])) as Record<OpenStage, number>;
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
      if (t.status === "active") site.counts.move_in_scheduled++;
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
    return { siteId: s.id, siteName: s.name, ...x.counts, open: OPEN_STAGES.reduce((n, k) => n + x.counts[k], 0), movedIn: x.days.length, medianDays: median(x.days) };
  });
  return {
    from,
    to,
    columns: OPEN_STAGES.map((k) => ({ key: k, label: STAGE_LABELS[k] })),
    bySite,
    open: bySite.reduce((n, s) => n + s.open, 0),
    referralToMoveIn: { count: all.length, medianDays: median(all) },
  };
}
