import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { CASE_TX, prisma } from "../prisma.js";
import type { Actor } from "./audit.js";
import { addDays, addExitTask, todayNY } from "./checklist.js";
import { programs as programList } from "./clientFields.js";
import { caseLeadChoices } from "./clientProfile.js";
import { CLOSE_REASONS, OPEN_STAGES, unitFacts, type Stage } from "./applicants.js";
import { AWAY_REASONS, EXIT_DESTINATIONS, LEAVING_REASONS, markAway, moveIn, residencyOnFor, seedUnits } from "./residency.js";
import { HOLD_CLOCK } from "./roster.js";
import { makeUpPrograms } from "./testDataSites.js";
import { VACANCY_READY, VACANCY_STATUSES } from "./vacancies.js";

/**
 * Made-up case management for a test site (services/testData.ts), after its
 * made-up roster is in: units at every supportive site set up from the roster,
 * each with a program and a type, a few vacant (the people who moved out left
 * them, with their stays) at different standings, a recent move-in with its
 * first-month checklist, someone away, someone on the roster without a unit,
 * families at two household sites, last month's housing assessments done, client
 * information for most residents, and a few applicants at each site for its
 * vacant units (the recent move-in among them). Nothing when case management is off.
 */

type Ctx = { actor: Actor; userId: string | null; byName: string };

const pick = <T>(list: readonly T[]) => list[crypto.randomInt(list.length)];
const chance = (p: number) => crypto.randomInt(1000) < p * 1000;
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

const KIDS = ["Amara", "Bodhi", "Cleo", "Dante", "Esme", "Felix", "Gia", "Hugo", "Iris", "Jonah", "Kira", "Leo", "Mila", "Nico", "Opal", "Remy"];
const PARTNERS = ["Adrian", "Beatriz", "Colette", "Desmond", "Eliza", "Frank", "Greta", "Harold", "Imani", "Julian"];
const WAITING = ["Anselm", "Bettina", "Corwin", "Dagny", "Ezra", "Fenna", "Garrick", "Honora", "Isidore", "Juno", "Kasimir", "Linnea"];
const LAST = ["Applewood", "Birchall", "Crestmoor", "Dovecote", "Elderberry", "Fernsby", "Glenhollow", "Hazelton", "Ivydale", "Juniperton"];
const APPLYING = ["Aurelio", "Brielle", "Cassius", "Delphine", "Emrys", "Florian", "Gwendolyn", "Hollis", "Isadora", "Jethro", "Katrin", "Lucian", "Marisol", "Nestor"];
const REFERRERS = ["Made-up Outreach Team", "Sample Shelter Intake", "Example Hospital Social Work", "Test Drop-in Center"];

const SINGLE_TYPES = ["Studio", "1-Bedroom", "SRO"] as const;
const FAMILY_TYPES = ["2-Bedrooms", "3-Bedrooms"] as const;

/** Made-up client information: never an SSN (any nine digits could be someone's). */
function clientInfo(t: { firstName: string; lastName: string | null }, opts: { program: string | null; unitType: string | null; caseLeadId: string | null; family: boolean }) {
  const age = 22 + crypto.randomInt(50);
  const dob = new Date(Date.UTC(new Date().getUTCFullYear() - age, crypto.randomInt(12), 1 + crypto.randomInt(28)));
  const sex = pick(["Female", "Male"] as const);
  const veteran = chance(0.08) ? "Yes" : "No";
  const data: Record<string, unknown> = {
    nameDataQuality: "Full name reported",
    dobDataQuality: "Full DOB reported",
    sex,
    genderIdentity: chance(0.9) ? "Cisgender" : pick(["Transgender", "Non-Binary"]),
    pronouns: sex === "Female" ? "She/Her/Hers" : "He/Him/His",
    raceEthnicity: [pick(["Black, African American, or African", "Hispanic/Latina/e/o", "White", "Asian or Asian American"])],
    preferredLanguage: chance(0.8) ? "English" : "Spanish",
    veteranStatus: veteran,
    ...(veteran === "Yes" ? { militaryBranch: pick(["Army", "Navy", "Marines", "Air Force"]), militaryEntryYear: 1985 + crypto.randomInt(20) } : {}),
    phone: `(555) 01${crypto.randomInt(10)}-${String(crypto.randomInt(10000)).padStart(4, "0")}`,
    email: `${t.firstName}.${t.lastName ?? "resident"}`.toLowerCase().replace(/[^a-z.]/g, "") + "@example.com",
    emergencyContacts: [{ name: `${pick(PARTNERS)} ${pick(LAST)}`, relationship: pick(["Sister", "Brother", "Friend", "Cousin", "Parent"]), phone: `(555) 01${crypto.randomInt(10)}-${String(crypto.randomInt(10000)).padStart(4, "0")}` }],
    // What their unit says about them, as an applicant's would (someone without one: what they need).
    ...unitFacts({ program: opts.program, unitType: opts.unitType ?? pick(opts.family ? FAMILY_TYPES : SINGLE_TYPES) }).client,
  };
  return { dateOfBirth: dob, program: opts.program, caseLeadId: opts.caseLeadId, data: JSON.stringify(data) };
}

export interface CaseManagementSummary {
  sites: number;
  units: number;
  householdSites: string[];
  families: number;
  waiting: number;
  away: number;
  movedOut: number;
  profiles: number;
  applicants: number;
}

export async function addCaseManagementData(ctx: Ctx): Promise<CaseManagementSummary | null> {
  const sites = await prisma.site.findMany({
    where: { active: true, siteType: "supportive" },
    select: { id: true, code: true, name: true, siteType: true, households: true },
    orderBy: { name: "asc" },
  });
  if (!sites.length || !(await residencyOnFor(sites[0]))) return null;

  const today = todayNY();
  const summary: CaseManagementSummary = { sites: 0, units: 0, householdSites: [], families: 0, waiting: 0, away: 0, movedOut: 0, profiles: 0, applicants: 0 };

  // Two sites hold families; everywhere else one person per unit.
  const familySites = new Set(sites.slice(1, 3).map((s) => s.id));
  await prisma.site.updateMany({ where: { id: { in: sites.map((s) => s.id) } }, data: { households: false } });
  await prisma.site.updateMany({ where: { id: { in: [...familySites] } }, data: { households: true } });
  await makeUpPrograms();

  for (const s of sites) {
    const site = { ...s, households: familySites.has(s.id) };
    if (site.households) summary.householdSites.push(site.name);
    const programs = programList().filter((p) => p.site === site.code).map((p) => p.value);
    const leads = (await caseLeadChoices(site.id)).map((u) => u.id);
    const active = await prisma.tenant.findMany({ where: { siteId: site.id, status: "active" }, orderBy: { moveInDate: "asc" } });

    // Families: a partner and children in some units, sharing the head's unit number.
    if (site.households) {
      for (const head of active.filter((_, i) => i % 4 === 0)) {
        const headIn = head.moveInDate ? ymdOf(head.moveInDate) : addDays(today, -400);
        const members: { firstName: string; relation: string }[] = [];
        if (chance(0.6)) members.push({ firstName: pick(PARTNERS), relation: "Head of household's spouse or partner" });
        for (let k = 0, n = 1 + crypto.randomInt(3); k < n; k++) members.push({ firstName: pick(KIDS), relation: "Head of household's child" });
        await prisma.tenant.createMany({
          data: members.map((m) => ({
            siteId: site.id, firstName: m.firstName, lastName: head.lastName, unit: head.unit, householdRelation: m.relation,
            // After the head, so set-up-from-roster makes the head the head.
            moveInDate: new Date(`${addDays(headIn, 1 + crypto.randomInt(60))}T00:00:00Z`),
            externalId: `TEST-${crypto.randomBytes(3).toString("hex").toUpperCase()}`, notes: "Made-up resident (test site).",
          })),
        });
        summary.families++;
      }
    }

    // Units from the roster, then the ones the made-up move-outs left.
    const seeded = await seedUnits(ctx, site);
    summary.units += seeded.unitsAdded;
    const gone = await prisma.tenant.findMany({ where: { siteId: site.id, status: "archived", unit: { not: null } } });
    for (const t of gone) {
      const label = t.unit!.trim();
      let unit = await prisma.unit.findFirst({ where: { siteId: site.id, label } });
      if (!unit) unit = await prisma.unit.create({ data: { siteId: site.id, label } });
      else if (await prisma.tenant.count({ where: { unitId: unit.id, status: "active" } })) continue; // someone lives there now
      const out = t.moveOutDate ? ymdOf(t.moveOutDate) : addDays(today, -10);
      const inOn = t.moveInDate && ymdOf(t.moveInDate) < out ? ymdOf(t.moveInDate) : addDays(out, -365);
      await prisma.$transaction(async (tx) => {
        const stay = await tx.stay.create({
          data: {
            tenantId: t.id, siteId: site.id, unitId: unit!.id, unitLabel: label, moveInDate: new Date(`${inOn}T00:00:00Z`), moveOutDate: new Date(`${out}T00:00:00Z`),
            endKind: "moved_out", endReason: pick(LEAVING_REASONS), exitDestination: pick(EXIT_DESTINATIONS), createdById: ctx.userId, endedById: ctx.userId,
          },
        });
        await tx.tenant.update({ where: { id: t.id }, data: { archiveReason: `Moved out — ${stay.endReason}` } });
        await addExitTask(tx, { tenantId: t.id, siteId: site.id, stayId: stay.id, moveOut: out });
        await tx.unit.update({ where: { id: unit!.id }, data: { vacantSince: new Date(`${out}T00:00:00Z`) } });
      }, CASE_TX);
      summary.movedOut++;
      summary.units++;
    }

    // A program and a type for every unit: what fills in an application for it.
    const all = await prisma.unit.findMany({ where: { siteId: site.id }, select: { id: true }, orderBy: { label: "asc" } });
    const types = site.households ? FAMILY_TYPES : SINGLE_TYPES;
    const kinds = new Map<string, string[]>();
    for (const u of all) {
      const key = JSON.stringify([programs.length ? pick(programs) : null, pick(types)]);
      kinds.set(key, [...(kinds.get(key) ?? []), u.id]);
    }
    for (const [key, ids] of kinds) {
      const [program, unitType] = JSON.parse(key) as [string | null, string];
      await prisma.unit.updateMany({ where: { id: { in: ids } }, data: { program, unitType } });
    }

    // Two added without a unit; one of them moved in last week, into a vacant one.
    await prisma.tenant.createMany({
      data: [0, 1].map(() => ({
        siteId: site.id, firstName: pick(WAITING), lastName: pick(LAST), movedIn: false, attentionClockAt: HOLD_CLOCK,
        externalId: `TEST-${crypto.randomBytes(3).toString("hex").toUpperCase()}`, notes: "Made-up resident (test site).",
      })),
    });
    const vacant = await prisma.unit.findFirst({ where: { siteId: site.id, active: true, tenants: { none: { status: "active" } } } });
    const newcomer = await prisma.tenant.findFirst({ where: { siteId: site.id, status: "active", movedIn: false } });
    let movedInOn: string | null = null;
    if (vacant && newcomer) {
      movedInOn = addDays(today, -(4 + crypto.randomInt(10)));
      await moveIn(ctx, { unitId: vacant.id, date: movedInOn, people: [{ tenantId: newcomer.id }], canAccessSite: () => true });
      summary.waiting += 1;
    } else summary.waiting += 2;

    // The vacant units: most with a standing someone gave, some due an update; one more if everything's taken.
    if (!(await prisma.unit.count({ where: { siteId: site.id, active: true, tenants: { none: { status: "active" } } } }))) {
      let label = "V1";
      for (let n = 2; await prisma.unit.count({ where: { siteId: site.id, label } }); n++) label = `V${n}`;
      await prisma.unit.create({ data: { siteId: site.id, label, program: programs.length ? pick(programs) : null, unitType: pick(types), vacantSince: new Date(`${addDays(today, -12)}T00:00:00Z`) } });
      summary.units++;
    }
    const empty = await prisma.unit.findMany({ where: { siteId: site.id, active: true, tenants: { none: { status: "active" } } }, orderBy: { label: "asc" } });
    for (const u of empty.filter(() => chance(0.75))) {
      const status = pick(VACANCY_STATUSES);
      await prisma.unit.update({
        where: { id: u.id },
        data: {
          vacancyStatus: status,
          readyOn: status === VACANCY_READY ? null : new Date(`${addDays(today, 5 + crypto.randomInt(40))}T00:00:00Z`),
          vacancyNotes: chance(0.5) ? "Made-up note (test site)." : null,
          vacancyUpdatedAt: new Date(Date.now() - crypto.randomInt(11) * 86_400_000),
          vacancyUpdatedByName: "Made-up staff",
        },
      });
    }

    // Someone away: in hospital a couple of weeks, or out of contact over a month.
    const linked = await prisma.tenant.findMany({ where: { siteId: site.id, status: "active", movedIn: true, unitId: { not: null }, householdHeadId: null }, include: { site: { select: { id: true, code: true, name: true, siteType: true, households: true } } } });
    const awayOne = linked[crypto.randomInt(Math.max(1, linked.length))];
    if (awayOne) {
      const long = chance(0.5);
      await markAway(ctx, awayOne, { lastSeen: addDays(today, long ? -(31 + crypto.randomInt(20)) : -(3 + crypto.randomInt(14))), reason: long ? "No Contact" : pick(AWAY_REASONS.filter((r) => r !== "Other")) });
      summary.away++;
    }

    // Last month's housing assessments: most done, a few not.
    const lastMonth = await prisma.tenant.findMany({ where: { siteId: site.id, status: "active", movedIn: true, unitId: { not: null } }, select: { id: true, stays: { where: { moveOutDate: null }, select: { id: true }, take: 1 } } });
    const done: Prisma.TenantTaskCreateManyInput[] = [];
    for (const t of lastMonth) {
      const due = addDays(today, -(20 + crypto.randomInt(10)));
      const doneOn = chance(0.85) ? addDays(due, crypto.randomInt(9) - 4) : null;
      done.push({
        tenantId: t.id, siteId: site.id, stayId: t.stays[0]?.id ?? null, key: "housing_assessment", label: "Housing Assessment", dueOn: new Date(`${due}T00:00:00Z`),
        status: doneOn ? "done" : "skipped", doneOn: doneOn ? new Date(`${doneOn}T00:00:00Z`) : null, doneByName: doneOn ? "Made-up staff" : null, note: doneOn ? null : "Made-up: resident unavailable",
      });
    }
    if (done.length) await prisma.tenantTask.createMany({ data: done });

    // Client information for most people here, waiting list included.
    const people = await prisma.tenant.findMany({ where: { siteId: site.id, status: "active", profile: null } });
    const unitBy = new Map((await prisma.unit.findMany({ where: { siteId: site.id }, select: { id: true, program: true, unitType: true } })).map((u) => [u.id, u]));
    const profiles = people
      .filter(() => chance(0.85))
      .map((t) => ({ tenantId: t.id, updatedById: ctx.userId, ...clientInfo(t, { program: (t.unitId ? unitBy.get(t.unitId)?.program : null) ?? (programs.length ? pick(programs) : null), unitType: (t.unitId ? unitBy.get(t.unitId)?.unitType : null) ?? null, caseLeadId: leads.length ? pick(leads) : null, family: site.households }) }));
    if (profiles.length) await prisma.tenantProfile.createMany({ data: profiles });
    summary.profiles += profiles.length;

    // Applicants for the vacant units: three in the pipeline (or returned), and the person who moved in last week.
    summary.applicants += await madeUpApplicants(ctx, site.id, empty, newcomer && movedInOn && vacant ? { tenant: newcomer, movedInOn, unit: unitBy.get(vacant.id)! } : null);
    summary.sites++;
  }
  return summary;
}

type StepPlan = { stage: Stage; date: string; viewingDate?: string; detail?: string; reason?: string };

/** The statuses someone went through, each on its day, from the referral to `last` `span` days later. */
function stepsTo(referred: string, span: number, last: Stage): StepPlan[] {
  const path: Stage[] = [...OPEN_STAGES];
  const reasons = (CLOSE_REASONS as Partial<Record<Stage, readonly string[]>>)[last];
  // A returned one stopped somewhere on the way (an ineligible one at the start); someone who moved in went all the way.
  const before = reasons ? path.slice(0, last === "ineligible" ? 1 : 2 + crypto.randomInt(2)) : last === "accepted" ? path : path.slice(0, path.indexOf(last));
  const stages = [...before, last];
  return stages.map((stage, i) => {
    const date = addDays(referred, Math.round((span * i) / Math.max(1, stages.length - 1)));
    return {
      stage,
      date,
      ...(stage === "viewing_scheduled" ? { viewingDate: addDays(date, 2 + crypto.randomInt(8)) } : {}),
      ...(stage === "move_in_scheduled" ? { detail: addDays(date, 3 + crypto.randomInt(10)) } : {}),
      ...(stage === "accepted" ? { detail: "moved_in" } : {}),
      ...(reasons && stage === last ? { reason: pick(reasons) } : {}),
    };
  });
}

/** A one-page PDF saying what it is: made-up applicants' intake packets. */
const PACKET = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n" +
    "4 0 obj<</Length 62>>stream\nBT /F1 18 Tf 72 700 Td (Made-up intake packet, test site) Tj ET\nendstream endobj\n" +
    "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
);

/**
 * Made-up applicants at a site: three referred for its vacant units, still going
 * or returned, and the resident who moved in lately, so the Applicants report
 * has a referral-to-move-in time.
 */
async function madeUpApplicants(
  ctx: Ctx,
  siteId: string,
  vacant: { id: string; program: string | null; unitType: string | null }[],
  movedIn: { tenant: { id: string; firstName: string; lastName: string }; movedInOn: string; unit: { id: string; program: string | null; unitType: string | null } } | null
): Promise<number> {
  const today = todayNY();
  const at = (d: string) => new Date(`${d}T00:00:00Z`);
  const lasts: Stage[] = [
    "referred",
    pick<Stage>(["contacting", "viewing_scheduled", "pending_documents"]),
    pick<Stage>(["pending_funder", "move_in_scheduled", "declined", "ineligible", "rejected"]),
  ];
  const plans = lasts.map((last) => {
    const span = 5 + crypto.randomInt(40);
    return { firstName: pick(APPLYING), lastName: pick(LAST), tenantId: null as string | null, unit: pick(vacant), steps: stepsTo(addDays(today, -(span + crypto.randomInt(10))), span, last) };
  });
  if (movedIn) {
    // Referred one to four months before moving in.
    const span = 30 + crypto.randomInt(90);
    plans.push({ firstName: movedIn.tenant.firstName, lastName: movedIn.tenant.lastName, tenantId: movedIn.tenant.id, unit: movedIn.unit, steps: stepsTo(addDays(movedIn.movedInOn, -span), span, "accepted") });
  }
  for (const p of plans) {
    const last = p.steps[p.steps.length - 1];
    const facts = unitFacts(p.unit);
    await prisma.applicant.create({
      data: {
        siteId,
        unitId: p.unit.id,
        program: facts.program,
        firstName: p.firstName,
        lastName: p.lastName,
        dateOfBirth: new Date(Date.UTC(new Date().getUTCFullYear() - (20 + crypto.randomInt(50)), crypto.randomInt(12), 1 + crypto.randomInt(28))),
        phone: `(555) 01${crypto.randomInt(10)}-${String(crypto.randomInt(10000)).padStart(4, "0")}`,
        email: chance(0.6) ? `${p.firstName}.${p.lastName}`.toLowerCase().replace(/[^a-z.]/g, "") + "@example.com" : null,
        referralSource: facts.referralSource,
        referralAgency: pick(REFERRERS),
        referralDate: at(p.steps[0].date),
        eligibilityNotes: chance(0.5) ? "Made-up applicant (test site)." : null,
        client: JSON.stringify(facts.client),
        stage: last.stage,
        stageDate: at(last.date),
        viewingDate: last.viewingDate ? at(last.viewingDate) : null,
        moveInPlanned: last.stage === "move_in_scheduled" ? at(last.detail!) : null,
        outcomeReason: last.reason ?? null,
        tenantId: p.tenantId,
        // Whoever moved in: both packets are on their record.
        documentStatus: p.tenantId ? JSON.stringify({ intake: "have", lease: "have" }) : null,
        createdById: ctx.userId,
        updatedById: ctx.userId,
        steps: {
          create: p.steps.map((st) => ({ stage: st.stage, detail: st.detail ?? null, date: at(st.date), viewingDate: st.viewingDate ? at(st.viewingDate) : null, reason: st.reason ?? null, byId: ctx.userId, byName: "Made-up staff" })),
        },
        ...(p.tenantId ? {} : { documents: { create: { item: "intake", name: "intake-packet.pdf", mime: "application/pdf", size: PACKET.length, data: PACKET, createdById: ctx.userId, createdByName: "Made-up staff" } } }),
      },
    });
  }
  return plans.length;
}
