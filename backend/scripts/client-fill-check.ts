/**
 * Checks questions filled in from the client (Field.fill, forms/clientFill.ts): which sources a
 * form can name and on which question types (lintForm), what each source fills in, that client
 * information goes only to people with clients.view while roster answers go to anyone on the
 * roster, that nothing comes while case management is off, and that the SSN never does.
 *
 *   DATABASE_URL=<a throwaway database> FORM_BACKUP_REPO=" " FORM_BACKUP_TOKEN=" " \
 *     npx tsx scripts/client-fill-check.ts --throwaway=<that database's name>
 *
 * It makes its own site, people, residents and form (names are invented) and leaves them there;
 * case management is put back as it was. Stops at the first failed check, exiting non-zero.
 */
const throwaway = process.argv.find((a) => a.startsWith("--throwaway="))?.slice("--throwaway=".length);
if (!throwaway) {
  console.error("This writes a test site, people and residents: run it against a throwaway database, naming it with --throwaway=<database>.");
  process.exit(1);
}

const { prisma } = await import("../src/prisma.js");
const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("SELECT DB_NAME() AS db");
if (db !== throwaway) {
  console.error(`DATABASE_URL reaches "${db}", not "${throwaway}". Nothing was written.`);
  process.exit(1);
}
const { currentUserById } = await import("../src/auth/middleware.js");
const { clientFillValues } = await import("../src/forms/clientFill.js");
const { lintForm } = await import("../src/forms/engine.js");
const { createForm, publishForm } = await import("../src/forms/service.js");
const { setSetting } = await import("../src/services/settings.js");
type Field = import("../src/forms/engine.js").Field;

let passed = 0;
class Failed extends Error {}
function check(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Failed(what);
  passed++;
  console.log(`✓ ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const stamp = Date.now().toString(36);
const before = await prisma.setting.findUnique({ where: { key: "caseManagement" } });
const setSwitch = (on: boolean) => setSetting("caseManagement", String(on));
const actor = { id: null, name: "Client fill check" };
const yesNo = [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }];

// A Face Sheet / Psychosocial / HMIS-like form: one question per source.
const fields: Field[] = [
  { id: "site", type: "site", label: "Site" },
  { id: "client", type: "resident", label: "Client", siteField: "site" },
  { id: "client_phone", type: "phone", label: "Client contact number", fill: "client.phone" },
  {
    id: "emergency_contacts", type: "repeater", label: "Emergency contacts", fill: "client.emergencyContacts",
    fields: [
      { id: "name", type: "text", label: "Name" },
      { id: "relationship", type: "text", label: "Relationship" },
      { id: "phone", type: "phone", label: "Phone number" },
    ],
  },
  { id: "has_emergency_contact", type: "radio", label: "Do you have an emergency contact?", choices: yesNo, fill: "client.hasEmergencyContact" },
  {
    id: "ethnicity", type: "multiselect", label: "Ethnicity (HUD)", fill: "client.raceEthnicity",
    choices: [
      { label: "Black, African American, or African", value: "black_african_american_or_african" },
      { label: "Hispanic/Latina/e/o", value: "hispanic_latina_e_o" },
      { label: "White", value: "white" },
    ],
  },
  { id: "move_in_date", type: "date", label: "Move-in date", fill: "client.moveInDate" },
  {
    id: "relationship_to_hoh", type: "select", label: "Relationship to the head of household", fill: "client.householdRelation",
    choices: [
      { label: "Self (head of household)", value: "1" },
      { label: "Head of household's child", value: "2" },
    ],
  },
  {
    id: "program_id", type: "select", label: "Enrollment", fill: "client.program",
    choices: [
      { label: "Ashgrove Hall - HASA-CoC Single Adults (85)", value: "744" },
      { label: "Ashgrove Hall - DOHMH Families (22)", value: "747" },
    ],
  },
  { id: "notes", type: "textarea", label: "Notes" },
];
const doc = { format: "lcs-form" as const, version: 1 as const, title: `Client fill check ${stamp}`, description: "", fields, settings: { saveDrafts: true } };

try {
  // ── Which fills a form may name ──
  check(lintForm(doc).length === 0, "a form filling one question from each source lints clean");
  const lintOf = (f: Partial<Field>) => lintForm({ ...doc, fields: [...fields.slice(0, 2), { id: "q", type: "text", label: "Q", ...f } as Field] }).map((p) => p.message).join(" ");
  check(/the sources are/.test(lintOf({ fill: "client.ssn" })), "the SSN (or any unknown source) isn't a source");
  check(/the sources are/.test(lintOf({ fill: "phone" })), "a fill must name the Resident question");
  check(/isn't a Resident question/.test(lintOf({ fill: "site.phone" })), "a fill naming a question that isn't a Resident question is refused");
  check(/can fill a repeater question, not a text/.test(lintOf({ fill: "client.emergencyContacts" })), "a source only fills the question types it fits");
  check(/inside a repeater/.test(lintOf({ type: "repeater", fields: [{ id: "x", type: "text", label: "X", fill: "client.phone" }] })), "a question inside a repeater can't be filled");

  // ── People, a site, residents ──
  const site = await prisma.site.create({ data: { code: `cf-${stamp}`, name: `Ashgrove Hall ${stamp}`, siteType: "supportive", households: true } });
  const person = (name: string, roleKey: string, extra: Record<string, unknown> = {}) =>
    prisma.user.create({ data: { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${stamp}@example.org`, roleKey, status: "active", ...extra, sites: { create: [{ siteId: site.id, approved: true }] } } });
  const casey = await currentUserById((await person("Casey Lead", "site_staff", { clientInfoAccess: true })).id);
  const sid = await currentUserById((await person("Sid Staff", "site_staff")).id);
  check(casey?.permissions.includes("clients.view") && casey.permissions.includes("roster.view"), "Casey sees client information");
  check(sid && !sid.permissions.includes("clients.view") && sid.permissions.includes("roster.view"), "Sid sees the roster but not client information");

  const unit = await prisma.unit.create({ data: { siteId: site.id, label: "4B", program: "Ashgrove Hall - HASA-CoC Single Adults" } });
  const arden = await prisma.tenant.create({
    data: { siteId: site.id, firstName: "Arden", lastName: `Sample ${stamp}`, unit: "4B", unitId: unit.id, moveInDate: new Date("2025-03-14"), householdRelation: "Self (head of household)" },
  });
  await prisma.tenantProfile.create({
    data: {
      tenantId: arden.id,
      ssn: "123456789",
      data: JSON.stringify({
        phone: "(718) 555-0142",
        email: "arden@example.org",
        raceEthnicity: ["Black, African American, or African", "Hispanic/Latina/e/o", "Client doesn't know"],
        emergencyContacts: [
          { name: "Bea Sample", relationship: "Sister", phone: "(917) 555-0100", email: "bea@example.org" },
          { name: "Cal Sample", relationship: "Friend" },
        ],
      }),
    },
  });
  const blair = await prisma.tenant.create({ data: { siteId: site.id, firstName: "Blair", lastName: `Sample ${stamp}`, unit: "5C" } });

  // ── Off: nothing ──
  await setSwitch(false);
  check(same(await clientFillValues(doc, "client", arden, casey!), {}), "with case management off nothing is filled in");
  await setSwitch(true);

  // ── On ──
  const got = await clientFillValues(doc, "client", arden, casey!);
  check(got.client_phone === "(718) 555-0142", "the mobile number fills the contact number");
  check(
    same(got.emergency_contacts, [{ name: "Bea Sample", relationship: "Sister", phone: "(917) 555-0100" }, { name: "Cal Sample", relationship: "Friend" }]),
    "emergency contacts fill the repeater, one row each, only the sub-questions it has (no email here)"
  );
  check(got.has_emergency_contact === "yes", "having a contact on file answers Yes");
  check(same(got.ethnicity, ["black_african_american_or_african", "hispanic_latina_e_o"]), "race and ethnicity pick the matching choices (an answer with no choice is left out)");
  check(got.move_in_date === "2025-03-14", "the move-in date comes from the roster");
  check(got.relationship_to_hoh === "1", "the household relation picks its choice");
  check(got.program_id === "744", "the program picks its enrollment, matched without the count");
  check(!("notes" in got) && !("client" in got) && !("site" in got), "questions without a fill are left alone");
  check(!JSON.stringify(got).includes("6789"), "the SSN is never in it");

  const sidGot = await clientFillValues(doc, "client", arden, sid!);
  check(
    same(Object.keys(sidGot).sort(), ["move_in_date", "program_id", "relationship_to_hoh"]),
    "without client information only the roster's answers come (move-in date, household relation, program)"
  );

  const blairGot = await clientFillValues(doc, "client", blair, casey!);
  check(same(blairGot, {}), "a client with nothing on file fills nothing in (no contacts isn't a No)");
  check(same(await clientFillValues(doc, "someone_else", arden, casey!), {}), "only questions filling from the Resident question asked about");

  // A form that can be opened for the browser check: published, filled for Arden.
  const form = await publishForm((await createForm({ slug: `client-fill-${stamp}`, doc }, actor)).id, actor);
  check(form.liveSchema, `published /f/${form.slug} for a look in the browser (Arden ${arden.id})`);
} catch (e) {
  await setSwitch(before?.value === "true");
  if (e instanceof Failed) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
  throw e;
}
await setSwitch(before?.value === "true");
console.log(`\nAll ${passed} checks passed.`);
await prisma.$disconnect();
process.exit(0);
