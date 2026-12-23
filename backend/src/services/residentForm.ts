import { badRequest, HttpError } from "../http.js";
import { clientInfoSections } from "./applicants.js";
import { clientField, ClientFieldError, fieldApplies, parseClientValue, type ClientField, type ClientValues } from "./clientFields.js";
import { caseLeadChoices } from "./clientProfile.js";

/**
 * Client information sent with a new resident at a supportive site while case
 * management is on (POST /api/tenants `client`, and the connector's add_resident).
 * On the screen everyone comes in as an applicant and gets theirs from the
 * application (services/applicants.ts); this is for people who live there already.
 * The SSN isn't taken: it's added on their profile, where it's encrypted and
 * every look is logged.
 *
 * Who: anyone who adds residents (roster.edit) sends the basics. Emergency
 * contacts, demographics, veteran status and data quality are client
 * information: only for people who can change it on a resident's page (clients.edit).
 */
const BASICS = [
  "middleName", "dateOfBirth", "nameSuffix", "phone", "email",
  "program", "caseLead", "population", "unitType", "supportiveServicesFunder", "projectBasedRentalAssistance", "tenantBasedRentalAssistance",
  "referralDate", "referralSource", "referralSystem", "referralAgency", "repeatReferral",
];
const RESTRICTED_KEYS = new Set(clientInfoSections().flatMap((s) => s.fields.map((f) => f.key)));
const CLIENT_KEYS = new Set([...BASICS, ...RESTRICTED_KEYS]);

/**
 * The client information sent with a new resident, checked: every problem at once
 * as { key: message }, or the answers to save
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
