/**
 * Checks the note of which residents each entry names (services/entryResidents.ts), which a
 * resident's page finds other people's entries by, and the entries' small fields kept in memory
 * for lists (apps/runtime.ts lightEntries):
 *   - until every entry has been gone through once, residents' pages search the answers, and
 *     afterwards they show exactly the same;
 *   - each way answers are saved keeps the note: a code form's entry made and edited, its server
 *     code's update, a basic form's entry made, signed and edited, imports of either kind
 *     (new and updated), a form's entries all at once; deleting an entry takes its note away;
 *   - only real residents are noted, once each, wherever in the answers they are;
 *   - a note that couldn't be kept doesn't stop the save, and the next pass picks it up;
 *   - a list asking for some fields gets the entry as it is now, big values included.
 *
 *   DATABASE_URL=<a throwaway database> npx tsx scripts/entry-residents-check.ts --throwaway=<that database's name>
 *
 * It writes invented people, forms and entries there. Exits non-zero on the first failed check.
 */
const url = process.env.DATABASE_URL ?? "";
const db = /database=([^;]+)/i.exec(url)?.[1] ?? "";
if (!db || !process.argv.includes(`--throwaway=${db}`) || !/sqlserver:\/\/(localhost|127\.0\.0\.1)[:;]/i.test(url)) {
  console.error("Refusing: pass --throwaway=<name> matching DATABASE_URL's database, on localhost.");
  process.exit(2);
}

const { prisma } = await import("../src/prisma.js");
const { createProject, publishProject } = await import("../src/apps/service.js");
const { starterProject } = await import("../src/apps/project.js");
const { createEntry, forgetLightEntries, listEntries, loadLiveApp, runAction, updateEntry } = await import("../src/apps/runtime.js");
const { importEntries: importCode } = await import("../src/apps/importEntries.js");
const { createForm, publishForm } = await import("../src/forms/service.js");
const { importEntries: importBasic } = await import("../src/forms/entryImport.js");
const { submitEntry, updateEntry: updateBasic } = await import("../src/forms/entries.js");
const { signEntry } = await import("../src/services/signOff.js");
const { emptyForm, newField } = await import("../src/forms/engine.js");
const { residentActivity } = await import("../src/services/residentActivity.js");
const { entryResidentsReady, fillEntryResidents, idsNamed, noteFormResidents, noteResidents } = await import("../src/services/entryResidents.js");
const { accessReady, ensureStartingGroups } = await import("../src/services/staffGroups.js");
const { currentUserById } = await import("../src/auth/middleware.js");

let passed = 0;
function check(cond: unknown, what: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${what}`);
}

// ── People, residents and forms ─────────────────────────────────────────────

await ensureStartingGroups();
await accessReady();
await prisma.setting.deleteMany({ where: { key: "entryResidentsUpTo" } });
const stamp = Date.now().toString(36);
const actor = { id: null, name: "Entry residents check" };
const site = await prisma.site.create({ data: { code: `er-a-${stamp}`, name: `Alder Court ${stamp}`, siteType: "supportive" } });
const other = await prisma.site.create({ data: { code: `er-b-${stamp}`, name: `Birch Court ${stamp}`, siteType: "supportive" } });
const admin = (await currentUserById((await prisma.user.create({ data: { name: "Ada Check", email: `ada.${stamp}@example.org`, roleKey: "admin", status: "active" } })).id))!;
const staff = (await currentUserById(
  (await prisma.user.create({ data: { name: "Sol Check", email: `sol.${stamp}@example.org`, roleKey: "site_staff", status: "active", sites: { create: [{ siteId: site.id, approved: true }] } } })).id
))!;
const resident = (firstName: string, siteId = site.id) => prisma.tenant.create({ data: { siteId, firstName, lastName: `Check ${stamp}` } });
const [ann, ben, cal, dee] = await Promise.all(["Ann", "Ben", "Cal", "Dee"].map((n) => resident(n)));

const files = starterProject(`Events ${stamp}`);
const manifest = JSON.parse(files["form.json"]);
manifest.server = "server/index.ts";
manifest.entries = { ...(manifest.entries ?? {}), read: ["admin"], edit: ["admin"] };
files["form.json"] = JSON.stringify(manifest);
files["server/index.ts"] = `import { defineServer } from "@lcs/server";
export default defineServer({ actions: {
  name(args: any, ctx: any) { const e = ctx.db.entries.get(args.id); return ctx.db.entries.update(args.id, { ...e.data, attendees: args.ids.map((id: string) => ({ id })) }, { reason: "check" }).id; },
  list(args: any, ctx: any) { return ctx.db.entries.find({ fields: args.fields, where: args.where, limit: 100 }).map((e: any) => ({ id: e.id, data: e.data })); },
} });`;
const code = await publishProject((await createProject({ title: `Events ${stamp}`, files }, actor)).id, actor);
const app = await loadLiveApp(code.id);
const unwrap = (r: any) => r?.value ?? r;

const who = newField("resident", [], "Resident");
const second = newField("resident", [who.id], "Second resident");
const sign = newField("signature", [who.id, second.id], "Supervisor");
Object.assign(sign, { signOff: { by: [{ kind: "role", role: "admin", siteOnly: false }] } });
const doc = emptyForm(`Visit ${stamp}`);
doc.settings.requireSite = true;
doc.fields = [who, second, sign];
const basic = await publishForm((await createForm({ doc }, actor)).id, actor);

const noted = async (entryId: string) => (await prisma.formEntryResident.findMany({ where: { entryId } })).map((r) => r.tenantId).sort();
const same = (a: string[], b: { id: string }[]) => JSON.stringify(a) === JSON.stringify(b.map((x) => x.id).sort());
const attendees = (...people: { id: string }[]) => ({ attendees: people.map((p) => ({ id: p.id, name: "x" })) });
const codeEntry = async (data: Record<string, unknown>, tenantId: string | null = null, siteCode = site.code) => {
  const r = await createEntry(app, admin, { data, site: siteCode, tenantId } as never);
  if (r.status !== "saved") throw new Error(`Not saved: ${JSON.stringify(r)}`);
  return (r.entry as { id: string }).id;
};

// ── 1. What counts as naming someone ────────────────────────────────────────

check(
  JSON.stringify(idsNamed(JSON.stringify({ a: ann.id, list: [ann.id, ben.id], [cal.id]: true, deep: { x: [{ id: dee.id }] }, text: `see ${ann.id} here` }))) === JSON.stringify([ann.id, ben.id, cal.id, dee.id]),
  "an id counts once, in a value, a list or a key, side by side or not"
);

// ── 2. Before and after the first pass ──────────────────────────────────────

// An entry as they were before any of this: saved with nothing noted.
const before = await prisma.formEntry.create({ data: { formId: code.id, formVersion: 1, siteId: site.id, source: "app", data: JSON.stringify(attendees(ann, ben)), createdByName: "Earlier", occurredAt: new Date(Date.now() - 86_400_000) } });
const elsewhere = await prisma.formEntry.create({ data: { formId: code.id, formVersion: 1, siteId: other.id, source: "app", data: JSON.stringify(attendees(ann)), createdByName: "Earlier" } });
const voided = await prisma.formEntry.create({ data: { formId: code.id, formVersion: 1, siteId: site.id, source: "app", status: "voided", data: JSON.stringify(attendees(ann)), createdByName: "Earlier" } });
const own = await codeEntry({ note: "about Ann", ...attendees(ann, cal) }, ann.id);
const page = async (t: { id: string; siteId: string }) => JSON.stringify(await residentActivity(t, admin));
check(!(await entryResidentsReady()), "nothing says the entries have been gone through yet");
const searched = [await page(ann), await page(ben), await page(cal), await page(dee)];
check(searched[1].includes(before.id) && (await noted(before.id)).length === 0, "until then a resident's page searches the answers");
check((await fillEntryResidents(0)) >= 4 && same(await noted(before.id), [ann, ben]), "the first pass notes who older entries name");
check(await entryResidentsReady(), "and says so");
const looked = [await page(ann), await page(ben), await page(cal), await page(dee)];
check(JSON.stringify(looked) === JSON.stringify(searched), "every page is exactly as the search had it");
check(looked[0].includes(own) && !looked[0].includes(elsewhere.id) && !looked[0].includes(voided.id), "their own entry shows once; another site's and a voided one don't");
check((await fillEntryResidents(0)) === 0, "going over them again adds nothing");

// ── 3. Every way answers are saved ──────────────────────────────────────────

const e1 = await codeEntry(attendees(ann, ben));
check(same(await noted(e1), [ann, ben]) && (await page(ben)).includes(e1), "a code form's new entry");
await updateEntry(app, admin, e1, { data: attendees(ben, cal), reason: "check" });
check(same(await noted(e1), [ben, cal]) && !(await page(ann)).includes(e1) && (await page(cal)).includes(e1), "an edit: someone taken out, someone added");
const ran = unwrap(await runAction(app, admin, "name", { id: e1, ids: [dee.id] }));
check(ran === e1 && same(await noted(e1), [dee]), "its server code's update");
const ghost = await codeEntry({ attendees: [{ id: "cabcdefghijklmnopqrstuvwx" }, { id: ann.id }, { id: site.id }, { id: admin.userId }] });
check(same(await noted(ghost), [ann]), "only residents: not a site, a staff account or an id nobody has");

const sent = await submitEntry({ form: basic, values: { [who.id]: { id: ann.id }, [second.id]: { id: ben.id } }, siteCode: site.code, user: staff, source: "app" } as never);
const b1 = sent.entry.id;
check(same(await noted(b1), [ann, ben]) && (await page(ben)).includes(b1), "a basic form's entry, its second resident too");
const row = () => prisma.formEntry.findUniqueOrThrow({ where: { id: b1 } });
await signEntry(basic, doc, await row(), admin, { field: sign.id, signature: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" });
check(same(await noted(b1), [ann, ben]), "still so once it's signed");
await updateBasic(basic, await row(), { [who.id]: { id: ann.id }, [second.id]: { id: cal.id } }, { name: "Ada Check", as: "admin" });
check(same(await noted(b1), [ann, cal]), "a basic form's edit");

const put = await importCode(code, [{ externalId: `x1-${stamp}`, data: attendees(ann, cal), site: site.code } as never, { externalId: `x2-${stamp}`, data: attendees(ben), site: site.code } as never]);
const [x1, x2] = [put.ids![`x1-${stamp}`], put.ids![`x2-${stamp}`]];
check(same(await noted(x1), [ann, cal]) && same(await noted(x2), [ben]), "entries imported into a code form");
await importCode(code, [{ externalId: `x1-${stamp}`, data: attendees(dee), site: site.code } as never], { update: true });
check(same(await noted(x1), [dee]) && same(await noted(x2), [ben]), "and an import that updates one");
const got = await importBasic(basic, [{ externalId: `y1-${stamp}`, site: site.code, values: { [who.id]: { id: ann.id, name: "Ann" }, [second.id]: { id: ben.id, name: "Ben" } } } as never], { dryRun: false });
const y1 = ((got as any).ids ?? []).find((x: { externalId: string }) => x.externalId === `y1-${stamp}`)?.id;
check(y1 && same(await noted(y1), [ann, ben]), `entries imported into a basic form${y1 ? "" : `: ${JSON.stringify(got)}`}`);

// A whole form brought in with its entries is refused on a test copy (services/testData.ts), so
// this is the step both of those imports end with, on entries saved the way they save them.
const brought = await publishProject((await createProject({ title: `Events copy ${stamp}`, files }, actor)).id, actor);
await prisma.formEntry.createMany({
  data: [attendees(ann, dee), { note: "nobody" }].map((data) => ({ formId: brought.id, formVersion: 0, siteId: site.id, source: "import", data: JSON.stringify(data), createdByName: "Imported" })),
});
await noteFormResidents(brought.id);
check(same((await prisma.formEntryResident.findMany({ where: { entry: { formId: brought.id } } })).map((r) => r.tenantId).sort(), [ann, dee]), "a form's entries all noted at once, as when it's brought in with them");

await prisma.formEntry.delete({ where: { id: x2 } });
check((await noted(x2)).length === 0, "deleting an entry takes its note away");

// ── 4. A note that couldn't be kept ─────────────────────────────────────────

const quiet = console.error;
let said = 0;
console.error = () => void said++;
await noteResidents("not-an-entry", JSON.stringify(attendees(ann)));
await prisma.$executeRawUnsafe("EXEC sp_rename 'dbo.FormEntryResident', 'FormEntryResidentAway'");
let missed = "";
try {
  missed = await codeEntry(attendees(ann, ben));
} finally {
  await prisma.$executeRawUnsafe("EXEC sp_rename 'dbo.FormEntryResidentAway', 'FormEntryResident'");
  console.error = quiet;
}
check(missed && said > 0 && (await noted(missed)).length === 0, "an entry is saved even when who it names can't be, and the problem is logged");
await fillEntryResidents(0);
check(same(await noted(missed), [ann, ben]), "and the next pass picks it up");

// ── 5. Lists that ask for some fields ───────────────────────────────────────

const photo = "p".repeat(30_000);
const big = await codeEntry({ kind: "first", n: 3, on: true, none: null, list: [1, { a: "é" }], photo });
const listed = async (fields: string[], where?: Record<string, unknown>) => (unwrap(await runAction(app, admin, "list", { fields, where })) as { id: string; data: Record<string, unknown> }[]).find((e) => e.id === big)?.data;
forgetLightEntries();
// A form's big entries are looked for every 10 minutes: this process hasn't asked about this form yet.
const small = JSON.stringify({ kind: "first", n: 3, on: true, none: null, list: [1, { a: "é" }] });
const wanted = ["kind", "n", "on", "none", "list", "missing"];
check(JSON.stringify(await listed(wanted)) === small && JSON.stringify(await listed(wanted)) === small, "a big entry's small fields, read and then remembered");
check((await listed(["kind", "photo"]))?.photo === photo, "a big value is still there when asked for");
check((await listed(["n"], { kind: "first" }))?.n === 3 && !(await listed(["n"], { kind: "second" })), "filtering by a field");
await updateEntry(app, admin, big, { data: { kind: "second", n: 4, photo }, reason: "check" });
check(JSON.stringify(await listed(wanted)) === JSON.stringify({ kind: "second", n: 4 }), "after an edit, the entry as it is now");
const viaPage = (await listEntries(app, admin, { fields: ["kind"], status: "all", limit: 100 } as never)).items.find((e: { id: string }) => e.id === big);
check((viaPage as { data?: { kind?: string } } | undefined)?.data?.kind === "second", "and the same for a page's own list");
await prisma.formEntry.delete({ where: { id: big } });
check(!(await listed(["kind"])), "a deleted entry is gone from the list");

console.log(`\nAll ${passed} checks passed.`);
process.exit(0);
