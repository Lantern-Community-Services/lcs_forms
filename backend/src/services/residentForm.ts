import { badRequest, HttpError } from "../http.js";
import { asked, clientInfoSections, own, type ApplicantFormSection } from "./applicants.js";
import { clientField, ClientFieldError, fieldApplies, parseClientValue, type ClientField, type ClientValues } from "./clientFields.js";
import { caseLeadChoices } from "./clientProfile.js";

/**
 * Adding someone to a supportive site's roster while case management is on: their
 * client profile goes in with them, laid out like an application
 * (services/applicants.ts) and asking the same client information questions, so
 * someone added straight to the roster has what an accepted applicant would.
 *
 * firstName, lastName and preferredName are the resident's own columns; the
 * rest are client information (services/clientFields.ts), saved to their profile
 * as the resident is added. The unit and move-in date are the roster's, asked on
 * the screen. The SSN isn't asked: it's added on their profile, where it's
 * encrypted and every look is logged.
 *
 * Who: anyone who adds residents (roster.edit) fills in the basics: person,
 * contact, program, case lead, referral. Emergency contacts, demographics,
 * veteran status and data quality are client information: only for people who
 * can change it on a resident's page (clients.edit).
 */
const BASICS: readonly ApplicantFormSection[] = [
  {
    key: "person",
    title: "Person",
    restricted: false,
    sensitive: false,
    fields: [
      own("firstName", "First name", "text", { required: true, span: 4 }),
      asked("middleName", { span: 4 }),
      own("lastName", "Last name", "text", { span: 4 }),
      own("preferredName", "Goes by", "text", { span: 4, hint: "Shown first everywhere, form dropdowns included." }),
      asked("dateOfBirth", { type: "date", column: "dateOfBirth", span: 4 }),
      asked("nameSuffix", { span: 4 }),
    ],
  },
  {
    key: "contact",
    title: "Contact",
    restricted: false,
    sensitive: false,
    fields: [asked("phone"), asked("email")],
  },
  {
    key: "program",
    title: "Program & case lead",
    restricted: false,
    sensitive: false,
    fields: [
      asked("program", { type: "select", programs: true, span: 12 }),
      asked("caseLead", { type: "select", staff: true, span: 12, hint: "Anyone who works at the site." }),
      asked("population", { span: 12 }),
      asked("unitType", { span: 12 }),
      asked("supportiveServicesFunder"),
      asked("projectBasedRentalAssistance"),
      asked("tenantBasedRentalAssistance", { span: 12 }),
    ],
  },
  {
    key: "referral",
    title: "Referral",
    restricted: false,
    sensitive: false,
    fields: [
      asked("referralDate", { span: 4 }),
      asked("referralSource", { span: 8 }),
      asked("referralAgency", { span: 12 }),
      asked("repeatReferral"),
    ],
  },
];

/** The sections this person fills in when adding a resident. */
export function residentForm(canEditClient: boolean): ApplicantFormSection[] {
  return [...BASICS, ...(canEditClient ? clientInfoSections() : [])];
}

const CLIENT_KEYS = new Set([...BASICS, ...clientInfoSections()].flatMap((s) => s.fields.filter((f) => !f.own).map((f) => f.key)));
const RESTRICTED_KEYS = new Set(clientInfoSections().flatMap((s) => s.fields.map((f) => f.key)));

/**
 * The client information sent with a new resident, checked: every problem at once
 * as { key: message } (the screen marks each question), or the answers to save
 * to their profile. Answers that don't apply (an "Other" box with Other not
 * picked) are dropped; the case lead has to work at the site.
 */
export async function checkNewClient(
  raw: Record<string, unknown>,
  siteId: string,
  canEditClient: boolean
): Promise<{ values: ClientValues; errors: Record<string, string> }> {
  const values: ClientValues = {};
  const errors: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!CLIENT_KEYS.has(key)) throw badRequest(`"${key}" isn't asked when adding a resident.`);
    if (RESTRICTED_KEYS.has(key) && !canEditClient) {
      throw new HttpError(403, "Only people who can change client information can fill in emergency contacts, demographics, veteran status or data quality.");
    }
    try {
      const parsed = parseClientValue(clientField(key)!, value);
      if (parsed !== null) values[key] = parsed;
    } catch (e) {
      if (!(e instanceof ClientFieldError)) throw e;
      errors[key] = e.message;
    }
  }
  for (const key of Object.keys(values)) {
    if (!fieldApplies(clientField(key) as ClientField, values)) delete values[key];
  }
  if (typeof values.caseLead === "string" && !(await caseLeadChoices(siteId)).some((u) => u.id === values.caseLead)) {
    errors.caseLead = "Case lead: pick someone who works at this site.";
  }
  return { values, errors };
}
