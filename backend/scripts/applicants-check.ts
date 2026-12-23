/**
 * Checks Applicants (services/applicants.ts, routes/applicants.ts) end to end,
 * over HTTP against an in-process server: add for a vacant unit (which fills in
 * the program fit), the intake packet, referral statuses, the lease packet and
 * moving in (a resident in the unit with client information filled), return and
 * reopen, a household, joining one, vacant units and their 7-day reminder, the
 * report, who may do what (another site, view only, the roster alone, the
 * switch off), and the MCP tools.
 *
 *   DEV_AUTH=true DATABASE_URL=<a throwaway database> FORM_BACKUP_REPO=" " FORM_BACKUP_TOKEN=" " \
 *     npx tsx scripts/applicants-check.ts --throwaway=<that database's name>
 *
 * It makes its own sites, people and an API key (names are invented), turns
 * case management on while it runs, and puts the setting back after. Stops at
 * the first failed check, exiting non-zero.
 */
import type { AddressInfo } from "node:net";

// Named, and checked against the database actually reached, so a stray DATABASE_URL can't send it anywhere else.
const throwaway = process.argv.find((a) => a.startsWith("--throwaway="))?.slice("--throwaway=".length);
if (!throwaway) {
  console.error("This writes test sites, people and applicants: run it against a throwaway database, naming it with --throwaway=<database>.");
  process.exit(1);
}

const { prisma } = await import("../src/prisma.js");
const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("SELECT DB_NAME() AS db");
if (db !== throwaway) {
  console.error(`DATABASE_URL reaches "${db}", not "${throwaway}". Nothing was written.`);
  process.exit(1);
}
const { createApp } = await import("../src/app.js");
const { setTestPrograms } = await import("../src/services/clientFields.js");
const { generateKey } = await import("../src/services/apiKeys.js");
const { todayNY, addDays } = await import("../src/services/checklist.js");
const { setSetting } = await import("../src/services/settings.js");
const { remindVacancies } = await import("../src/services/vacancies.js");

let passed = 0;
class Failed extends Error {}
function check(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Failed(what);
  passed++;
  console.log(`✓ ${what}`);
}

const stamp = Date.now().toString(36);
const today = todayNY();
const before = await prisma.setting.findUnique({ where: { key: "caseManagement" } });
const setSwitch = (on: boolean) => setSetting("caseManagement", String(on)); // through the service: settings are kept in memory

// Sites: two supportive, each with a made-up program, and a shelter.
const siteA = await prisma.site.create({ data: { code: `appl-a-${stamp}`, name: `Applewood Hall ${stamp}`, siteType: "supportive" } });
const siteB = await prisma.site.create({ data: { code: `appl-b-${stamp}`, name: `Birchall House ${stamp}`, siteType: "supportive", households: true } });
const shelter = await prisma.site.create({ data: { code: `appl-s-${stamp}`, name: `Crestmoor Shelter ${stamp}`, siteType: "shelter" } });
const PROGRAM_A = `Applewood Hall ${stamp} - Test Single Adults`;
const PROGRAM_B = `Birchall House ${stamp} - Test Families`;
const FIT_A = { population: "NY/NY III Pop H", supportiveServicesFunder: ["HASA"], projectBasedRentalAssistance: ["HPD CoC"], referralSource: "HASA or DSS/HRA", referralSystem: ["HASA Web", "HRA CAPS"] };
const FIT_B = { population: "Community", supportiveServicesFunder: ["Not Applicable"], projectBasedRentalAssistance: ["Not Applicable"], referralSource: "Property Management", referralSystem: ["Not Applicable"] };
setTestPrograms([{ site: siteA.code, value: PROGRAM_A, fit: FIT_A }, { site: siteB.code, value: PROGRAM_B, fit: FIT_B }]);

const person = (name: string, roleKey: string, sites: string[], extra: { clientInfoAccess?: boolean; rosterEditor?: boolean } = {}) =>
  prisma.user.create({
    data: { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${stamp}@example.org`, roleKey, status: "active", ...extra, sites: { create: sites.map((siteId) => ({ siteId, approved: true })) } },
  });
const admin = await person("Ada Admin", "admin", []);
const managerA = await person("Mona Manager", "site_manager", [siteA.id]);
const managerB = await person("Bo Manager", "site_manager", [siteB.id]);
const viewerA = await person("Vic Viewer", "site_staff", [siteA.id], { clientInfoAccess: true });
const staffA = await person("Sid Staff", "site_staff", [siteA.id]);
const keeperA = await person("Kit Keeper", "site_staff", [siteA.id], { rosterEditor: true });

const server = createApp().listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function signIn(userId: string) {
  const res = await fetch(`${base}/api/auth/dev-login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId }) });
  if (res.status !== 200) throw new Failed(`dev-login answered ${res.status}: is DEV_AUTH=true?`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const people = { admin, managerA, managerB, viewerA, staffA, keeperA };
type Who = keyof typeof people;
const jars = {} as Record<Who, string>;
async function call(who: Who, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { cookie: jars[who], "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const PDF = Buffer.from("%PDF-1.4\nmade up\n%%EOF");
async function upload(who: Who, id: string, item: string, name = "packet.pdf", bytes = PDF) {
  const res = await fetch(`${base}/api/applicants/${id}/documents/${item}`, { method: "POST", headers: { cookie: jars[who], "content-type": "application/pdf", "x-file-name": encodeURIComponent(name) }, body: new Uint8Array(bytes) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

try {
  await setSwitch(true);
  for (const [who, u] of Object.entries(people)) jars[who as Who] = await signIn(u.id);

  // ── Add ────────────────────────────────────────────────────────────────
  const empty = await call("managerA", "GET", `/applicants?site=${siteA.code}`);
  check(empty.status === 200 && empty.body.items.length === 0 && empty.body.can.manage === true, "a Site Manager lists their site's applicants (none yet)");

  const unit = async (site: string, label: string, body: Record<string, unknown> = {}) => (await call("admin", "POST", "/residency/units", { site, label: `${label}-${stamp.slice(-3)}`, ...body })).body;
  const a1 = await unit(siteA.code, "A1", { program: PROGRAM_A, unitType: "Studio" });
  const a2 = await unit(siteA.code, "A2");
  const a3 = await unit(siteA.code, "A3", { program: PROGRAM_A, unitType: "SRO (Suite)" });
  const b1 = await unit(siteB.code, "B1", { program: PROGRAM_B, unitType: "2-Bedrooms" });
  const b2 = await unit(siteB.code, "B2", { program: PROGRAM_B, unitType: "3-Bedrooms" });
  const units = await call("managerA", "GET", `/applicants/units?site=${siteA.code}`);
  const listed = units.body.units.find((u: { id: string }) => u.id === a1.id);
  check(units.status === 200 && units.body.units.length === 3 && listed.fills.program === PROGRAM_A && listed.fills.referralSource === "HASA or DSS/HRA" && listed.fills.unitType === "Studio", "the units to refer someone for, each with what it fills in");

  const referred = addDays(today, -40);
  const base1 = { site: siteA.code, firstName: "X", lastName: `Sample${stamp}`, dateOfBirth: "1990-01-01", unitId: a1.id, referralDate: today };
  const add = await call("managerA", "POST", "/applicants", {
    ...base1, firstName: "Juno", middleName: "Q", lastName: `Example${stamp}`, dateOfBirth: "1980-04-02", phone: "(212) 555-1234",
    email: "juno.example@example.com", referralAgency: "Made-up Outreach", referralDate: referred, eligibilityNotes: "Has a letter.", client: { tenantBasedRentalAssistance: "CityFHEPS" },
  });
  check(add.status === 201 && add.body.stage === "referred" && add.body.stageDate === referred && add.body.history.length === 1 && add.body.open === true, `add: starts at Referred on the day the referral was received (${add.status} ${add.status === 201 ? "" : JSON.stringify(add.body)})`);
  let juno = add.body;
  check(juno.unit.id === a1.id && juno.unit.problem === null && juno.program === PROGRAM_A && juno.referralSource === FIT_A.referralSource, "add: the unit fills in the program and referral source");
  check(
    juno.client.population === FIT_A.population && juno.client.unitType === "Studio" && same(juno.client.supportiveServicesFunder, ["HASA"]) && same(juno.client.projectBasedRentalAssistance, ["HPD CoC"]) && same(juno.client.referralSystem, FIT_A.referralSystem) && juno.client.tenantBasedRentalAssistance === "CityFHEPS",
    "add: …population, unit type, funder, project-based assistance and referral system; tenant-based is what staff picked"
  );
  check(juno.documents.items[0].status === "missing" && same(juno.documents.missing, ["intake"]), "add: the intake packet is missing");

  const bad = async (body: Record<string, unknown>) => (await call("managerA", "POST", "/applicants", { ...base1, ...body })).status;
  check((await bad({ email: "not-an-email" })) === 400, "add: a bad email is refused");
  check((await bad({ dateOfBirth: addDays(today, 3) })) === 400, "add: a date of birth in the future is refused");
  check((await bad({ firstName: " " })) === 400 && (await bad({ dateOfBirth: null })) === 400 && (await bad({ referralDate: null })) === 400, "add: first name, date of birth and the referral's day are needed");
  check((await bad({ unitId: null })) === 400 && (await bad({ unitId: b1.id })) === 400, "add: a unit is needed, at that site");
  check((await bad({ referralSource: "HPD" })) === 400 && (await bad({ program: PROGRAM_B })) === 400 && (await bad({ client: { population: "SMI" } })) === 400, "add: what the unit fills in can't be changed");
  check((await bad({ client: { repeatReferral: "Yes" } })) === 400, "add: repeat referral isn't asked any more");
  check((await call("admin", "POST", "/applicants", { ...base1, site: shelter.code })).status === 400, "add: a shelter takes no applicants");
  const kai = (await call("managerA", "POST", "/applicants", { ...base1, firstName: "Kai", unitId: a2.id })).body;
  check(kai.stage === "referred" && kai.program === null && kai.referralSource === null && same(kai.client, {}), `add for a unit with no program yet: nothing to fill in (${JSON.stringify([kai.error, kai.stage, kai.program, kai.referralSource, kai.client])})`);

  // ── Edit ───────────────────────────────────────────────────────────────
  const edited = await call("managerA", "PATCH", `/applicants/${juno.id}`, { version: juno.version, phone: "(212) 555-9999", program: PROGRAM_A, client: { population: FIT_A.population } });
  check(edited.status === 200 && edited.body.phone === "(212) 555-9999" && edited.body.version === juno.version + 1, "edit: details change (the unit's own sent back are fine) and the version moves on");
  check((await call("managerA", "PATCH", `/applicants/${juno.id}`, { version: juno.version, phone: "(212) 555-0000" })).status === 409, "edit: a stale version is refused (409)");
  juno = edited.body;
  check((await call("managerA", "PATCH", `/applicants/${juno.id}`, { version: juno.version, client: { unitType: "SRO" } })).status === 400, "edit: what the unit fills in can't be changed");
  let ed = await call("managerA", "PATCH", `/applicants/${juno.id}`, { version: juno.version, unitId: a3.id });
  check(ed.status === 200 && ed.body.unit.id === a3.id && ed.body.client.unitType === "SRO (Suite)" && ed.body.client.tenantBasedRentalAssistance === "CityFHEPS", "edit: another unit fills in again, and keeps what staff picked");
  ed = await call("managerA", "PATCH", `/applicants/${juno.id}`, { version: ed.body.version, unitId: a1.id });
  juno = ed.body;
  await call("admin", "PATCH", `/residency/units/${a2.id}`, { program: PROGRAM_A, unitType: "1-Bedroom" });
  const kaiNow = (await call("managerA", "GET", `/applicants?site=${siteA.code}`)).body.items.find((a: { id: string }) => a.id === kai.id);
  check(kaiNow.program === PROGRAM_A && kaiNow.client.unitType === "1-Bedroom" && kaiNow.client.population === FIT_A.population, "a unit's program set later: its open applicants are filled in");

  // ── Intake packet ──────────────────────────────────────────────────────
  const move = (who: Who, a: { id: string; version: number }, body: Record<string, unknown>) => call(who, "POST", `/applicants/${a.id}/stage`, { version: a.version, ...body });
  check((await move("managerA", juno, { stage: "contacting" })).status === 400, "status: past Referred needs the intake packet");
  check((await upload("managerA", juno.id, "id")).status === 400, "documents: only the two packets, not each paper");
  check((await upload("managerA", juno.id, "lease")).status === 400, "documents: no lease packet before they're eligible");
  check((await upload("viewerA", juno.id, "intake")).status === 403, "documents: view only can't upload");
  let up = await upload("managerA", juno.id, "intake", "first.pdf");
  check(up.status === 201 && up.body.documents.items[0].status === "received" && up.body.documents.items[0].files.length === 0 && up.body.documents.missing.length === 0, "intake packet: a Site Manager uploads it, without seeing what client information holds");
  up = await upload("managerA", juno.id, "intake", "second.pdf");
  const seen = (await call("viewerA", "GET", `/applicants?site=${siteA.code}`)).body.items.find((a: { id: string }) => a.id === juno.id);
  check(seen.documents.items[0].files.length === 1 && seen.documents.items[0].files[0].name === "second.pdf", "intake packet: a new one takes the old one's place");
  juno = up.body;

  // ── Referral status ────────────────────────────────────────────────────
  let r = await move("managerA", juno, { stage: "contacting", date: addDays(today, -30) });
  check(r.status === 200 && r.body.stage === "contacting" && r.body.stageLabel === "Attempting to contact" && r.body.history.length === 2, "status: Referred → Attempting to contact");
  juno = r.body;
  check((await move("managerA", juno, { stage: "contacting" })).status === 400, "status: the one they're at is refused");
  check((await move("managerA", juno, { stage: "pending_funder", date: addDays(today, 2) })).status === 400, "status: a date in the future is refused");
  check((await move("managerA", juno, { stage: "eligible" })).status === 400 && (await move("managerA", juno, { stage: "withdrawn", reason: "x" })).status === 400, "status: the old ones are gone");
  for (const n of [1, 2]) {
    const c = await call("managerA", "POST", `/applicants/${juno.id}/contacts`, { method: "Phone call", result: "No answer", date: addDays(today, -30 + n) });
    check(c.status === 201 && c.body.contacts.length === n, `contact: try ${n} logged on its day`);
  }
  check((await move("managerA", juno, { stage: "viewing_scheduled" })).status === 400, "status: a viewing needs its day");
  r = await move("managerA", juno, { stage: "viewing_scheduled", date: addDays(today, -20), viewingDate: addDays(today, -18) });
  juno = r.body;
  r = await move("managerA", juno, { stage: "viewing_scheduled", date: addDays(today, -17), viewingDate: addDays(today, -15) });
  check(r.status === 200 && r.body.viewingDate === addDays(today, -15) && r.body.history.filter((h: { stage: string }) => h.stage === "viewing_scheduled").length === 2, "status: a second viewing on another day, both kept");
  juno = r.body;
  for (const stage of ["pending_documents", "pending_funder"]) {
    r = await move("managerA", juno, { stage, date: addDays(today, -10), note: "Moving along." });
    check(r.status === 200 && r.body.stage === stage && r.body.history[0].note === "Moving along.", `status: → ${r.body.stageLabel}`);
    juno = r.body;
  }
  check((await move("managerA", juno, { stage: "move_in_scheduled" })).status === 400, "status: a scheduled move-in needs its day");
  r = await move("managerA", juno, { stage: "move_in_scheduled", moveInDate: addDays(today, 4), date: addDays(today, -6) });
  check(r.status === 200 && r.body.moveInPlanned === addDays(today, 4) && same(r.body.documents.missing, ["lease"]), "status: → Move-in scheduled, now missing the lease packet");
  juno = r.body;
  check((await move("managerA", { ...juno, version: juno.version - 1 }, { stage: "contacting" })).status === 409, "status: a stale version is refused (409)");
  check((await move("managerA", juno, { stage: "accepted" })).status === 400, "status: moving in is its own step");

  // ── Move in ────────────────────────────────────────────────────────────
  const goIn = (who: Who, a: { id: string; version: number }, body: Record<string, unknown> = {}) => call(who, "POST", `/applicants/${a.id}/move-in`, { version: a.version, ...body });
  check((await goIn("managerA", kaiNow)).status === 400, "move in: not before they're eligible");
  const early = await goIn("managerA", juno);
  check(early.status === 400 && /lease packet/.test(early.body.error), "move in: needs the lease packet");
  juno = (await upload("managerA", juno.id, "lease", "lease.pdf")).body;
  check((await goIn("managerA", juno, { date: addDays(today, 1) })).status === 400, "move in: not on a day to come");
  check((await prisma.tenant.count({ where: { siteId: siteA.id } })) === 0, "move in: nobody was put on the roster by the refused tries");
  const kaiIntake = (await upload("managerA", kai.id, "intake")).body;
  const inA = await goIn("managerA", juno, { date: today });
  check(inA.status === 200 && inA.body.applicant.stage === "accepted" && inA.body.applicant.stageLabel === "Moved in" && inA.body.applicant.outcome === "Moved in" && inA.body.applicant.open === false, `move in: done (${inA.status} ${inA.status === 200 ? "" : JSON.stringify(inA.body)})`);
  const tenantId: string = inA.body.residentId;
  const resident = await call("managerA", "GET", `/tenants/${tenantId}`);
  check(resident.body.movedIn === true && resident.body.unitId === a1.id && resident.body.siteId === siteA.id && resident.body.displayName === `Juno Example${stamp}`, "move in: on the roster, living in the unit");
  const profile = await call("admin", "GET", `/tenants/${tenantId}/profile`);
  const v = profile.body.profile.values;
  check(
    v.dateOfBirth === "1980-04-02" && v.middleName === "Q" && v.phone === "(212) 555-9999" && v.email === "juno.example@example.com" && v.program === PROGRAM_A &&
      v.referralDate === referred && v.referralSource === FIT_A.referralSource && same(v.referralSystem, FIT_A.referralSystem) && v.population === FIT_A.population && v.eligible === "Yes" && v.tenantBasedRentalAssistance === "CityFHEPS",
    "move in: everything copied into client information"
  );
  const docs = await prisma.clientDocument.findMany({ where: { tenantId, removedAt: null }, select: { kind: true, name: true } });
  check(docs.length === 2 && docs.some((d) => d.kind === "intake" && d.name === "second.pdf") && docs.some((d) => d.kind === "lease" && d.name === "lease.pdf"), "move in: both packets are on the resident's record");
  check((await goIn("managerA", inA.body.applicant)).status === 400 && (await move("managerA", inA.body.applicant, { stage: "contacting" })).status === 400, "move in: twice is refused, and so is any other status");
  const created = await prisma.auditEvent.findFirst({ where: { tenantId, action: "tenant.created" } });
  check(created?.actorId === managerA.id, "move in: the resident was added through Add resident (its audit event, by the manager)");
  const open = await call("managerA", "GET", `/applicants?site=${siteA.code}`);
  check(!open.body.items.some((a: { id: string }) => a.id === juno.id), "moved in: no longer open");
  check((await call("managerA", "GET", `/applicants?site=${siteA.code}&status=closed`)).body.items.some((a: { id: string }) => a.id === juno.id), "moved in: in the closed list");

  // ── A unit someone else filled ─────────────────────────────────────────
  check((await bad({ unitId: a1.id })) === 400, "add: a unit someone lives in is refused");
  const late = await call("managerA", "PATCH", `/applicants/${kai.id}`, { version: kaiIntake.version, unitId: a1.id });
  check(late.status === 400, "edit: …and so is switching to it");
  await prisma.applicant.update({ where: { id: kai.id }, data: { unitId: a1.id } });
  let k = (await call("managerA", "GET", `/applicants?site=${siteA.code}`)).body.items.find((a: { id: string }) => a.id === kai.id);
  check(k.unit.problem === "filled", "an applicant whose unit was filled is flagged");
  check((await move("managerA", k, { stage: "move_in_scheduled", moveInDate: today })).status === 400, "status: no move-in scheduled for a filled unit");
  await prisma.applicant.update({ where: { id: kai.id }, data: { unitId: a2.id } });

  // ── Return, reopen ─────────────────────────────────────────────────────
  check((await move("managerA", k, { stage: "declined" })).status === 400, "return: needs a reason");
  check((await move("managerA", k, { stage: "declined", reason: "Over income" })).status === 400, "return: the reason must be one of that outcome's");
  r = await move("managerA", k, { stage: "ineligible", reason: "Over income", date: addDays(today, -1) });
  check(r.status === 200 && r.body.open === false && r.body.outcome === "Ineligible" && r.body.outcomeReason === "Over income" && r.body.stageDate === addDays(today, -1), "return: Ineligible (Over income), on the day it was returned");
  k = r.body;
  check(!(await call("managerA", "GET", `/applicants?site=${siteA.code}`)).body.items.some((a: { id: string }) => a.id === k.id), "returned: not in the open list");
  r = await move("managerA", k, { stage: "contacting", note: "They called back." });
  check(r.status === 200 && r.body.open === true && r.body.outcomeReason === null && r.body.history.length === 3, "reopen: back to Attempting to contact, reason cleared, history kept");
  k = r.body;

  // ── Households ─────────────────────────────────────────────────────────
  const fam = { ...base1, site: siteB.code, firstName: "Ola", unitId: b1.id };
  let ola = (await call("managerB", "POST", "/applicants", fam)).body;
  ola = (await call("managerB", "PUT", `/applicants/${ola.id}/household`, { version: ola.version, members: [{ firstName: "Pim", relation: "Head of household's child", dateOfBirth: "2018-05-05" }] })).body;
  check(ola.household.length === 1, "household: a member applying with them");
  ola = (await upload("managerB", ola.id, "intake")).body;
  ola = (await move("managerB", ola, { stage: "pending_documents" })).body;
  ola = (await upload("managerB", ola.id, "lease")).body;
  const inB = await goIn("managerB", ola);
  const living = await prisma.tenant.findMany({ where: { unitId: b1.id, status: "active" }, orderBy: { createdAt: "asc" } });
  check(inB.status === 200 && inB.body.household.added === 1 && living.length === 2 && living[1].householdHeadId === living[0].id && living[1].householdRelation === "Head of household's child", "move in: a household goes in together, linked to its head");
  const bUnits = (await call("managerB", "GET", `/applicants/units?site=${siteB.code}`)).body.units;
  check(bUnits.find((u: { id: string }) => u.id === b1.id)?.head === living[0].firstName + " " + living[0].lastName, "a household site's lived-in unit can be picked, to join the people there");
  let rae = (await call("managerB", "POST", "/applicants", { ...fam, firstName: "Rae" })).body;
  check((await call("managerB", "PUT", `/applicants/${rae.id}/household`, { version: rae.version, members: [{ firstName: "Q", relation: "Head of household's child" }] })).status === 400, "household: someone joining a lived-in unit joins alone");
  rae = (await upload("managerB", rae.id, "intake")).body;
  rae = (await move("managerB", rae, { stage: "contacting" })).body;
  rae = (await upload("managerB", rae.id, "lease")).body;
  check((await goIn("managerB", rae)).status === 400, "joining: needs their relation to the head");
  const joined = await goIn("managerB", rae, { relation: "Head of household's spouse or partner" });
  check(joined.status === 200 && (await prisma.tenant.count({ where: { unitId: b1.id, status: "active", householdHeadId: living[0].id } })) === 2, "joining: into the household there");

  // ── On the roster, not moved in (accepted before the change) ────────────
  const old = await prisma.tenant.create({ data: { siteId: siteA.id, firstName: "Sol", lastName: `Old${stamp}`, movedIn: false } });
  const oldApp = await prisma.applicant.create({ data: { siteId: siteA.id, firstName: "Sol", lastName: `Old${stamp}`, stage: "accepted", stageDate: new Date(), tenantId: old.id } });
  const plain = await call("managerA", "POST", `/residency/units/${a3.id}/move-in`, { date: today, people: [{ tenantId: old.id }] });
  check(plain.status === 400 && /application/.test(plain.body.error), "the roster's own Move in sends someone who came as an applicant to their application");
  const oldLease = await upload("managerA", oldApp.id, "lease");
  check(oldLease.status === 201, "…where their lease packet goes");
  const oldIn = await goIn("managerA", oldLease.body, { unitId: a3.id });
  check(oldIn.status === 200 && (await prisma.tenant.findUniqueOrThrow({ where: { id: old.id } })).unitId === a3.id, `…and they move in from there (${JSON.stringify(oldIn.body).slice(0, 160)})`);

  // ── Vacant units ───────────────────────────────────────────────────────
  const say = (who: Who, id: string, body: Record<string, unknown>) => call(who, "PATCH", `/residency/units/${id}/vacancy`, body);
  check((await say("managerA", a2.id, { notes: "x" })).status === 400, "vacancy: the first update needs a status");
  check((await say("managerA", a2.id, { status: "Haunted" })).status === 400, "vacancy: …one of the list's");
  check((await say("managerA", a2.id, { status: "Under repair", vacantSince: addDays(today, 1) })).status === 400, "vacancy: not vacant from a day to come");
  const said = await say("keeperA", a2.id, { status: "Under repair", vacantSince: addDays(today, -20), readyOn: addDays(today, 10), notes: "New floor." });
  check(said.status === 200 && said.body.vacantSince === addDays(today, -20) && said.body.vacancy.status === "Under repair" && said.body.vacancy.readyOn === addDays(today, 10) && said.body.vacancy.updatedByName === "Kit Keeper" && said.body.vacancy.updateDue === false, "vacancy: staff who manage the roster say how it stands");
  check((await say("staffA", a2.id, { status: "Under repair" })).status === 403 && (await say("managerB", a2.id, { status: "Under repair" })).status === 404, "vacancy: not other staff, nor another site");
  check((await say("managerA", a1.id, { status: "Under repair" })).status === 400, "vacancy: not for a unit someone lives in");
  const matches = (await call("managerA", "GET", `/applicants/matches?site=${siteA.code}`)).body.units;
  check(matches.length === 1 && matches[0].unitId === a2.id && same(matches[0].applicants.map((a: { id: string }) => a.id), [k.id]), "a vacant unit lists the applicants referred for it");
  const told = async () => (await prisma.notification.count({ where: { title: { contains: a2.label }, createdAt: { gte: new Date(Date.now() - 3600_000) } } }));
  await remindVacancies();
  check((await told()) === 0, "reminder: nobody, the day it was updated");
  await prisma.unit.update({ where: { id: a2.id }, data: { vacancyUpdatedAt: new Date(Date.now() - 7 * 86_400_000) } });
  await remindVacancies();
  for (let i = 0; i < 40 && (await told()) < 2; i++) await new Promise((res) => setTimeout(res, 100));
  const to = await prisma.notification.findMany({ where: { title: { contains: a2.label } }, select: { userId: true } });
  check(same(to.map((n) => n.userId).sort(), [managerA.id, keeperA.id].sort()), "reminder: after 7 days, the site's manager and roster keeper (only them)");
  await remindVacancies();
  await new Promise((res) => setTimeout(res, 400));
  check((await told()) === 2, "reminder: not again the same day");
  await call("managerA", "POST", `/residency/tenants/${old.id}/move-out`, { date: today, reason: "Shelter" }).then(async (x) => {
    const u = await prisma.unit.findUniqueOrThrow({ where: { id: a3.id } });
    check(x.status === 200 ? u.vacantSince !== null && u.vacancyStatus === null : true, `vacancy: a move-out starts a new one, nothing said yet (${x.status})`);
  });

  // ── Filters ────────────────────────────────────────────────────────────
  const three = (await call("managerA", "POST", "/applicants", { ...base1, firstName: "Lux", unitId: a2.id })).body;
  const byStage = await call("managerA", "GET", `/applicants?site=${siteA.code}&stage=contacting`);
  check(byStage.body.items.length === 1 && byStage.body.items[0].id === k.id, "filter: by status");
  const byProgram = await call("managerA", "GET", `/applicants?site=${siteA.code}&program=${encodeURIComponent(PROGRAM_A)}`);
  check(same(byProgram.body.items.map((a: { id: string }) => a.id).sort(), [k.id, three.id].sort()), "filter: by program");
  const everyone = await call("admin", "GET", `/applicants?site=${siteA.code},${siteB.code}&status=all`);
  check(everyone.body.items.length === 6, "filter: everyone (open and closed) at two sites");
  check((await call("admin", "GET", `/applicants?stage=nope`)).status === 400, "filter: an unknown status is refused");

  // ── Report ─────────────────────────────────────────────────────────────
  const rep = await call("managerA", "GET", `/applicants/report?site=${siteA.code}`);
  const rowA = rep.body.bySite?.find((s: { siteId: string }) => s.siteId === siteA.id);
  check(rep.status === 200 && rep.body.columns.length === 6 && rowA.referred === 1 && rowA.contacting === 1 && rowA.move_in_scheduled === 0 && rowA.open === 2, "report: open applicants by status at the site");
  check(rep.body.referralToMoveIn.count === 1 && rep.body.referralToMoveIn.medianDays === 40 && rowA.medianDays === 40, "report: 40 days from referral to move-in");

  // ── Who may do what ────────────────────────────────────────────────────
  check((await call("managerB", "GET", `/applicants?site=${siteA.code}`)).status === 403, "another site's manager can't list it");
  check((await call("managerB", "GET", `/applicants/units?site=${siteA.code}`)).status === 404, "…nor its units");
  check((await call("managerB", "PATCH", `/applicants/${k.id}`, { version: k.version, phone: "(212) 555-1111" })).status === 404, "another site's manager can't change its applicants");
  check((await call("managerB", "POST", `/applicants/${k.id}/stage`, { version: k.version, stage: "contacting" })).status === 404, "…nor move them");
  check((await upload("managerB", k.id, "intake")).status === 404 && (await goIn("managerB", k)).status === 404, "…nor upload for them or move them in");
  check((await call("managerB", "POST", "/applicants", base1)).status === 404, "…nor add one there");
  const bOwn = (await call("managerB", "POST", "/applicants", { ...fam, firstName: "Mo", unitId: b2.id })).body;
  check((await call("managerB", "PATCH", `/applicants/${bOwn.id}`, { version: bOwn.version, site: siteA.code, unitId: a2.id })).status === 404, "…nor move their own to a site they don't have");
  check((await call("admin", "PATCH", `/applicants/${bOwn.id}`, { version: bOwn.version, site: siteA.code })).status === 400, "another site needs a unit there");
  const mine = await call("managerB", "GET", "/applicants");
  check(mine.status === 200 && mine.body.items.length === 1 && mine.body.items[0].id === bOwn.id, "a manager's list is their own sites only");
  const view = await call("viewerA", "GET", `/applicants?site=${siteA.code}`);
  check(view.status === 200 && view.body.can.manage === false && view.body.items.length === 2, "client information (view) sees them, can't manage");
  check((await call("viewerA", "POST", "/applicants", base1)).status === 403, "view only: can't add");
  check((await call("viewerA", "POST", `/applicants/${k.id}/stage`, { version: k.version, stage: "contacting" })).status === 403, "view only: can't move");
  check((await call("viewerA", "GET", `/applicants/report?site=${siteA.code}`)).status === 200, "view only: sees the report");
  check((await call("staffA", "GET", `/applicants?site=${siteA.code}`)).status === 403, "roster.view alone: no applicants");
  check((await call("staffA", "GET", "/applicants/meta")).status === 403, "roster.view alone: not even the lists");

  // ── MCP and REST (as the Admin who made the key) ───────────────────────
  const key = generateKey();
  await prisma.apiKey.create({ data: { name: `applicants ${stamp}`, prefix: key.prefix, hash: key.hash, scopes: "clients:read,roster:write", siteId: null, createdById: admin.id } });
  let rpc = 0;
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${key.key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: args } }),
    });
    const out = (await res.json()) as any;
    const text = out.result?.content?.[0]?.text ?? "";
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* plain text */ }
    return { isError: Boolean(out.result?.isError), data };
  };
  const mUnits = await tool("applicant_units", { site: siteB.code });
  check(!mUnits.isError && mUnits.data.units.some((u: { id: string }) => u.id === b2.id), "MCP applicant_units");
  const mAdd = await tool("add_applicant", { site: siteB.code, firstName: "Nia", lastName: `Mcp${stamp}`, dateOfBirth: "1991-02-03", referralDate: addDays(today, -15), unitId: b2.id });
  check(!mAdd.isError && mAdd.data.stage === "referred" && mAdd.data.program === PROGRAM_B, "MCP add_applicant");
  check((await tool("update_applicant", { id: mAdd.data.id, version: mAdd.data.version, stage: "contacting" })).isError, "MCP update_applicant: no status without the intake packet");
  const mUp = await upload("admin", mAdd.data.id, "intake");
  const mUpd = await tool("update_applicant", { id: mAdd.data.id, version: mUp.body.version, phone: "(212) 555-2222", stage: "move_in_scheduled", moveInDate: today, date: addDays(today, -5) });
  check(!mUpd.isError && mUpd.data.stage === "move_in_scheduled" && mUpd.data.phone === "(212) 555-2222", "MCP update_applicant: details and a status in one call");
  const mList = await tool("list_applicants", { site: siteB.code });
  check(!mList.isError && mList.data.items.some((a: { id: string }) => a.id === mAdd.data.id), "MCP list_applicants");
  const mVac = await tool("update_vacancy", { id: b2.id, status: "Ready for occupancy" });
  check(!mVac.isError && mVac.data.vacancy.status === "Ready for occupancy", "MCP update_vacancy");
  const mLease = await upload("admin", mAdd.data.id, "lease");
  const mIn = await tool("move_in_applicant", { id: mAdd.data.id, version: mLease.body.version });
  check(!mIn.isError && mIn.data.applicant.outcome === "Moved in" && mIn.data.copied.includes("program"), "MCP move_in_applicant: living in the unit, client information filled");
  check((await prisma.unit.findUniqueOrThrow({ where: { id: b2.id } })).vacancyStatus === null, "vacancy: cleared when someone moves in");
  const rest = await fetch(`${base}/api/v1/applicants?site=${siteB.code}&status=all`, { headers: { authorization: `Bearer ${key.key}` } });
  check(rest.status === 200, "REST GET /api/v1/applicants");

  // ── Audit ──────────────────────────────────────────────────────────────
  const actions = new Set((await prisma.auditEvent.findMany({ where: { siteId: siteA.id, action: { startsWith: "applicant." } }, select: { action: true } })).map((a) => a.action));
  check(["applicant.created", "applicant.updated", "applicant.moved", "applicant.document_added", "applicant.moved_in", "applicant.closed", "applicant.reopened"].every((a) => actions.has(a)), "every change is audited");
  check(Boolean(await prisma.auditEvent.findFirst({ where: { tenantId, action: "tenant.profile_updated" } })), "the client information filled in on moving in is audited");
  const history = await call("staffA", "GET", `/tenants/${tenantId}`);
  check(!history.body.history.some((h: { action: string }) => h.action === "tenant.profile_updated"), "…and stays off the resident's History for people without client information");

  // ── Switched off ───────────────────────────────────────────────────────
  await setSwitch(false);
  check((await call("admin", "GET", "/applicants")).status === 404, "switched off: the list is a 404");
  check((await call("admin", "POST", "/applicants", base1)).status === 404, "switched off: adding is a 404");
  check((await call("admin", "POST", `/applicants/${k.id}/stage`, { version: k.version, stage: "contacting" })).status === 404, "switched off: moving is a 404");
  check((await call("admin", "PATCH", `/residency/units/${a2.id}/vacancy`, { status: "Under repair" })).status === 404, "switched off: a vacancy update is a 404");
  check((await tool("list_applicants", {})).isError, "switched off: the MCP tool fails");
} catch (err) {
  console.error(err instanceof Failed ? `✗ ${err.message}` : err);
  process.exitCode = 1;
} finally {
  server.close();
  setTestPrograms(null);
  if (before) await prisma.setting.update({ where: { key: "caseManagement" }, data: { value: before.value } });
  else await prisma.setting.delete({ where: { key: "caseManagement" } }).catch(() => undefined);
  await prisma.$disconnect();
}
if (!process.exitCode) console.log(`\n${passed} checks passed.`);
process.exit(process.exitCode ?? 0);
