import type { Tenant } from "@prisma/client";
import { prisma } from "../prisma.js";
import { valuesOf } from "../services/clientProfile.js";
import { residentProgram } from "../services/residentProgram.js";
import { caseManagementEnabled } from "../services/settings.js";
import { parseFill, type Field, type FormDoc, type Values } from "./engine.js";

/**
 * Answers filled in from the client a Resident question picked (Field.fill, e.g. "client.phone"):
 * their client information (phone, emergency contacts, race and ethnicity) for people with
 * clients.view, and their roster record (move-in date, household relation, program) for anyone
 * who can see them on the roster. The fill page asks for these when the client is picked
 * (routes/fill.ts GET /:slug/client-fill) and puts them in questions that are still empty.
 * Never the SSN or anything else the form doesn't ask for. Case management only.
 */

type Who = { permissions: string[] };

/** Matching words: lower case, letters and digits only, a trailing count dropped ("… Adults (85)"). */
const key = (s: string) => s.replace(/\s*\(\d+\)\s*$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The choice a client's answer stands for: same value, same label, or the same words. */
function choiceFor(f: Field, text: string): string | undefined {
  const choices = f.choices ?? [];
  const lower = text.trim().toLowerCase();
  return (
    choices.find((c) => c.value === text)?.value ??
    choices.find((c) => c.label.trim().toLowerCase() === lower)?.value ??
    choices.find((c) => key(c.label) === key(text) && key(text) !== "")?.value
  );
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

type Contact = { name?: string; relationship?: string; phone?: string; email?: string };

function contactsOf(raw: unknown): Contact[] {
  return Array.isArray(raw) ? raw.filter((c): c is Contact => Boolean(c) && typeof c === "object") : [];
}

/**
 * The filled-in answers for one client, by question id: only questions whose fill names this
 * Resident question, and only what the person may see. A source with nothing on file is left out.
 */
export async function clientFillValues(doc: Pick<FormDoc, "fields">, residentFieldId: string, tenant: Tenant, who: Who): Promise<Values> {
  const out: Values = {};
  if (!(await caseManagementEnabled())) return out;
  const asks = doc.fields.flatMap((f) => {
    const fill = parseFill(f.fill);
    return fill && fill.residentField === residentFieldId ? [{ f, source: fill.source }] : [];
  });
  if (!asks.length) return out;

  const seesProfile = who.permissions.includes("clients.view");
  const needsProfile = seesProfile && asks.some((a) => a.source.from === "profile");
  const profile = needsProfile ? valuesOf(await prisma.tenantProfile.findUnique({ where: { tenantId: tenant.id } })) : {};
  const needsStay = asks.some((a) => a.source.key === "moveInDate") && !tenant.moveInDate;
  const stay = needsStay
    ? await prisma.stay.findFirst({ where: { tenantId: tenant.id, endKind: null }, orderBy: { moveInDate: "desc" }, select: { moveInDate: true } })
    : null;
  const program = asks.some((a) => a.source.key === "program") ? await residentProgram(tenant) : undefined;

  for (const { f, source } of asks) {
    if (source.from === "profile" && !seesProfile) continue;
    let v: unknown;
    switch (source.key) {
      case "phone":
      case "email": {
        const s = profile[source.key];
        if (typeof s === "string" && s) v = s;
        break;
      }
      case "emergencyContacts": {
        const subIds = new Set((f.fields ?? []).map((sf) => sf.id));
        const rows = contactsOf(profile.emergencyContacts)
          .map((c) => Object.fromEntries((["name", "relationship", "phone", "email"] as const).filter((k) => subIds.has(k) && c[k]).map((k) => [k, c[k]])))
          .filter((row) => Object.keys(row).length);
        if (rows.length) v = f.maxRows ? rows.slice(0, f.maxRows) : rows;
        break;
      }
      case "hasEmergencyContact":
        // No contacts on file isn't the client saying they have none: left for staff to ask.
        if (contactsOf(profile.emergencyContacts).length) v = choiceFor(f, "Yes");
        break;
      case "raceEthnicity": {
        const picked = Array.isArray(profile.raceEthnicity) ? profile.raceEthnicity : [];
        const matched = picked.flatMap((p) => (typeof p === "string" ? [choiceFor(f, p)] : [])).filter((x): x is string => Boolean(x));
        if (matched.length) v = [...new Set(matched)];
        break;
      }
      case "moveInDate": {
        const d = tenant.moveInDate ?? stay?.moveInDate;
        if (d) v = ymd(d);
        break;
      }
      case "householdRelation":
        if (tenant.householdRelation) v = choiceFor(f, tenant.householdRelation);
        break;
      case "program":
        if (program) v = f.type === "text" ? program : choiceFor(f, program);
        break;
    }
    if (v !== undefined) out[f.id] = v;
  }
  return out;
}
