import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { testSite } from "../env.js";
import { HttpError } from "../http.js";
import { audit, type Actor } from "./audit.js";
import { addDays, day, todayNY } from "./checklist.js";
import { LEAVING_REASONS } from "./residency.js";
import { caseManagementEnabled } from "./settings.js";
import { addMonths, monthsBetween } from "./smallNumbers.js";
import { forgetSummaryReports } from "./summaryReports.js";

/**
 * A made-up year and a half for a test site: people who moved in and out, their
 * paperwork, and incident reports, so the Reports page (services/summaryReports.ts)
 * has something to count. Some sites are busy and some have one or two a month,
 * so there's plenty that has to be hidden.
 *
 * Added beside what's there, and run again it replaces only what it added
 * (residents and entries it marked). Nobody is told: these are rows, not
 * reports being filed.
 */

const MONTHS = 18;
const RESIDENT = "TESTPAST-";
const ENTRY = "made-up:";

const pick = <T>(list: readonly T[]) => list[crypto.randomInt(list.length)];
const chance = (p: number) => crypto.randomInt(1000) < p * 1000;
/** Around `n`, sometimes none. */
const about = (n: number) => Math.max(0, Math.round(n * (0.4 + crypto.randomInt(121) / 100)));

const FIRST = ["Alder", "Briony", "Caspian", "Dahlia", "Everett", "Fern", "Grover", "Hazel", "Ives", "Jolie", "Kestrel", "Linus", "Maeve", "Noor", "Orson", "Petra"];
const LAST = ["Sampleton", "Mockridge", "Testerman", "Pretendo", "Exampler", "Fauxley", "Notrealis", "Madeupham", "Placeholt", "Standinova"];

/** Type and priority, commonest first (the supportive form's lib/kinds.ts). */
const SUPPORTIVE: [type: string, priority: 1 | 2 | 3, weight: number][] = [
  ["Medical Emergency", 1, 26], ["Medical Non-Emergency", 3, 12], ["Non-Violent Disputes", 2, 10], ["Noise Complaints", 3, 8], ["Psychiatric Emergency", 1, 7],
  ["Unauthorized Visitor", 3, 6], ["Destruction of Property (Water-related)", 1, 5], ["Threatening Behavior (non-Life Threatening)", 2, 5], ["Lockout", 3, 4],
  ["Assault (non-NYPD Involvement/Arrest)", 1, 3], ["NYPD - Other", 2, 3], ["Minor Property Damage", 3, 3], ["Suspected Overdose/Overdose", 1, 2], ["Vandalism", 2, 2],
  ["Offsite Incidents", 3, 2], ["Death", 1, 1], ["Attempted Suicide", 1, 1], ["Other", 3, 4],
];
/** Type, category and priority (the shelter form's lib/dhs.ts). */
const SHELTER: [type: string, category: string, priority: 1 | 2 | 3, weight: number][] = [
  ["accident", "Health issue - resulting in EMS transport to hospital", 3, 20], ["accident", "Accident - injury resulting in EMS transport to hospital", 1, 6],
  ["fights", "Dispute - no serious injury or weapon used", 3, 12], ["psych", "Mental health concern", 3, 7], ["qol", "Disorderly conduct", 3, 8],
  ["theft", "Theft of property - $1,500 or less", 2, 4], ["drugs", "Drug overdose", 1, 2], ["fire", "Alarm - no evacuation, no cause", 3, 4],
  ["facilities", "Heating/water/electrical failure - 4 hours or less", 3, 3], ["missing", "Missing person - 18 or older", 1, 1],
];
function weighted<T extends readonly unknown[]>(list: readonly T[]): T {
  let n = crypto.randomInt(list.reduce((a, r) => a + (r[r.length - 1] as number), 0));
  for (const r of list) if ((n -= r[r.length - 1] as number) < 0) return r;
  return list[0];
}

const NOTE = "Made up for a test site. Nothing like this happened.";
const person = { id: "", name: "Made-up staff", email: "" };

function supportiveReport(site: { code: string; name: string }, date: string, at: string) {
  const [type, priority] = weighted(SUPPORTIVE);
  return {
    site: { code: site.code, name: site.name }, preparer: { type: "Other", name: person.name }, aboutKind: "other", client: null, aboutOther: "A made-up person",
    when: { date, start: "14:00", end: "14:30" }, where: { kind: "onsite", place: "Lobby" }, type, typeOther: type === "Other" ? "Made-up type" : "",
    participants: { staff: null, visitors: null, tenants: null }, securityCalled: "no",
    responders: { services: [], none: true, details: {}, called: "", arrived: "", left: "", ambulance: "no" },
    results: [], description: NOTE, photos: [], v: 1, priority, arete: false, violent: false, overdose: false, state: "reviewed",
    review: { by: person.name, at, outcome: NOTE }, log: [], submittedBy: person, submittedAt: at,
  };
}

function shelterReport(site: { code: string; name: string }, date: string, at: string) {
  const [type, category, priority] = weighted(SHELTER);
  const no = "no";
  return {
    site: { code: site.code, name: site.name }, preparer: { type: "Shelter Staff", name: person.name, title: "", email: "" },
    when: { date, time: "14:00", notifiedAtTime: "yes", notifiedDate: "", notifiedTime: "" }, where: { kind: "onsite", place: "Lobby" }, type, category,
    questions: { emergency: no, arrest: no, hospitalized: no, staff: no, weapon: no, minor: no, acs: no, acsHospital: null, safetyTransfer: no, dv: no },
    client: null, people: [], otherClients: "", staffInvolved: "", witnesses: "", responders: { services: [], details: "", hospital: "" },
    details: { history: "", repairStatus: "", elevatorOut: null, mobilityPlan: "", narcanDoses: null, personFound: null, missingFollowup: "" },
    misconduct: { employeeStatus: [], investigation: "" }, description: NOTE, resolution: NOTE, photos: [], signature: null,
    status: { siu: "notrequired", siuTime: "", siuStaff: "", cares: "notyet", caresNumber: "", logbook: "yes" },
    v: 1, priority, basePriority: priority, escalated: null, violent: false, awareAt: at, tasks: [], state: "complete", log: [], submittedBy: person, submittedAt: at, review: null,
  };
}

export interface HistorySummary {
  residents: number;
  tasks: number;
  incidents: number;
  shelterIncidents: number;
}

export async function addMadeUpHistory(actor: Actor): Promise<HistorySummary> {
  if (!testSite) throw new HttpError(403, "This is the live site: nothing made up goes here.");
  const sites = await prisma.site.findMany({ where: { active: true, siteType: { in: ["supportive", "shelter"] } }, select: { id: true, code: true, name: true, siteType: true }, orderBy: { name: "asc" } });
  const last = addMonths(todayNY().slice(0, 7), -1);
  const months = monthsBetween(addMonths(last, -(MONTHS - 1)), last);
  const start = `${months[0]}-01`;
  const someDay = (month: string) => `${month}-${String(1 + crypto.randomInt(28)).padStart(2, "0")}`;

  // What an earlier run added; their stays and paperwork go with them.
  await prisma.tenant.deleteMany({ where: { externalId: { startsWith: RESIDENT } } });
  await prisma.formEntry.deleteMany({ where: { clientId: { startsWith: ENTRY } } });

  const summary: HistorySummary = { residents: 0, tasks: 0, incidents: 0, shelterIncidents: 0 };

  if (await caseManagementEnabled()) {
    for (const [i, site] of sites.filter((s) => s.siteType === "supportive").entries()) {
      const tenants: Prisma.TenantCreateManyInput[] = [];
      const stays: Prisma.StayCreateManyInput[] = [];
      const tasks: Prisma.TenantTaskCreateManyInput[] = [];
      // A few busy sites, the rest with one or two a month.
      const busy = i % 5 === 0 ? 7 : i % 5 === 1 ? 3 : 1.2;
      for (const month of months) {
        for (let k = about(busy); k > 0; k--) {
          const out = someDay(month);
          // Some came during these months, most long before.
          const came = addDays(out, -(chance(0.45) ? 20 + crypto.randomInt(330) : 400 + crypto.randomInt(2600)));
          const id = crypto.randomUUID();
          const stayId = crypto.randomUUID();
          const reason = pick(LEAVING_REASONS);
          const [firstName, lastName] = [pick(FIRST), pick(LAST)];
          tenants.push({
            id, siteId: site.id, firstName, lastName, unit: null, movedIn: true, status: "archived", moveInDate: day(came), moveOutDate: day(out), archivedAt: day(out),
            archiveReason: `Moved out — ${reason}`, externalId: `${RESIDENT}${crypto.randomBytes(4).toString("hex").toUpperCase()}`, notes: "Made-up resident (test site).",
          });
          stays.push({ id: stayId, tenantId: id, siteId: site.id, unitLabel: "Made up", moveInDate: day(came), moveOutDate: day(out), endKind: "moved_out", endReason: reason });
          const task = (key: string, label: string, due: string) => {
            if (due < start || due > out) return;
            const done = addDays(due, chance(0.7) ? -crypto.randomInt(6) : 1 + crypto.randomInt(20));
            tasks.push({ tenantId: id, siteId: site.id, stayId, key, label, dueOn: day(due), status: "done", doneOn: day(done), doneByName: person.name });
          };
          task("initial_assessment", "Initial Assessment", addDays(came, 3));
          task("face_sheet", "Face Sheet", addDays(came, 3));
          task("psychosocial", "Psychosocial", addDays(came, 30));
          for (let due = addDays(came, 90); due <= out; due = addDays(due, 90)) task("benefits_check", "Benefits Check", due);
        }
      }
      if (tenants.length) await prisma.tenant.createMany({ data: tenants });
      if (stays.length) await prisma.stay.createMany({ data: stays });
      for (let k = 0; k < tasks.length; k += 100) await prisma.tenantTask.createMany({ data: tasks.slice(k, k + 100) });
      summary.residents += tenants.length;
      summary.tasks += tasks.length;
    }
  }

  for (const kind of ["supportive", "shelter"] as const) {
    const form = await prisma.builtForm.findFirst({ where: { kind: "code", slug: `${kind}-incidents` }, select: { id: true, liveVersion: true } });
    if (!form) continue;
    const entries: Prisma.FormEntryCreateManyInput[] = [];
    for (const [i, site] of sites.filter((s) => s.siteType === kind).entries()) {
      const busy = [14, 6, 2, 9, 1][i % 5];
      for (const month of months) {
        for (let k = about(busy); k > 0; k--) {
          const date = someDay(month);
          const at = `${date}T19:00:00.000Z`;
          entries.push({
            formId: form.id, formVersion: form.liveVersion, siteId: site.id, source: "import", occurredAt: new Date(at), clientId: `${ENTRY}${crypto.randomUUID()}`,
            createdByName: person.name, data: JSON.stringify((kind === "shelter" ? shelterReport : supportiveReport)(site, date, at)),
          });
        }
      }
    }
    for (let k = 0; k < entries.length; k += 50) await prisma.formEntry.createMany({ data: entries.slice(k, k + 50) });
    summary[kind === "shelter" ? "shelterIncidents" : "incidents"] = entries.length;
  }

  forgetSummaryReports();
  await audit({
    actor,
    action: "testdata.history",
    summary: `Added a made-up year and a half to this test site: ${summary.residents} people who moved out, ${summary.tasks} checklist items, ${summary.incidents + summary.shelterIncidents} incident reports`,
  });
  return summary;
}
