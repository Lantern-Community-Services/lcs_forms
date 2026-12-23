/**
 * Checks what a case note does around its filing:
 *   - a question filled in from the resident (engine.ts fillFromResident): the choice that matches
 *     their program, kept when somebody answered it themselves, and the program on GET /tenants/:id
 *     for a form opened for them;
 *   - a sign-off signed by whoever filed the entry (`by` a submitter): only after the others have
 *     signed, only by them, with the supervisors' comments asked where the entry shows them; nobody
 *     else's own entry rule changes;
 *   - dates on calendars (services/entryDates.ts): on the filer's own calendar and in their own
 *     Outlook, seen by nobody else (Admins, shared mailboxes and other forms' code included), with
 *     no name in what Outlook gets; moved, taken off and put back with the entry; a past date isn't
 *     added; reminded the day before and that day, once a day.
 * Against a throwaway database and a fake Graph kept in memory: any other network call fails the
 * check, so nothing leaves this computer.
 *
 *   DEV_AUTH=true DATABASE_URL=<throwaway db> npx tsx scripts/entry-dates-check.ts --db <its name>
 *
 * --db must repeat the database's name, on localhost, so this can't be pointed at a real one by
 * accident. Names are invented. Exits non-zero on the first failed check.
 */
import type { AddressInfo } from "node:net";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const url = process.env.DATABASE_URL ?? "";
const dbName = /database=([^;]+)/i.exec(url)?.[1];
if (!dbName || dbName !== arg("db") || !/sqlserver:\/\/(localhost|127\.0\.0\.1)[:;]/i.test(url)) {
  console.error("Refusing: pass --db <name> matching DATABASE_URL's database, on localhost (a throwaway database).");
  process.exit(2);
}

const { prisma } = await import("../src/prisma.js");
const { createApp } = await import("../src/app.js");
const { fillFromResident } = await import("../src/forms/engine.js");
const { createForm, deleteForm, publishForm } = await import("../src/forms/service.js");
const { setSetting } = await import("../src/services/settings.js");
const { addDays, todayNY } = await import("../src/services/checklist.js");
const { runDateReminders } = await import("../src/services/entryDates.js");
const { mailboxesFor, runQueue, syncEvent, useGraphForTests } = await import("../src/services/outlookSync.js");

let passed = 0;
function check(cond: unknown, what: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${what}`);
}

// ── Filled in from the resident ──────────────────────────────────────────────

const fill = {
  fields: [
    { id: "client", type: "resident" as const, label: "Client" },
    { id: "program", type: "select" as const, label: "Program", fillFrom: "client.program", choices: [{ label: "Alder Hall - HASA-CoC Single Adults (85)", value: "744" }, { label: "Alder Hall - Families (6)", value: "745" }] },
    { id: "unit", type: "text" as const, label: "Unit", fillFrom: "client.unit" },
  ],
};
const ana = { id: "1", name: "Ana", unit: "2B", program: "Alder Hall - HASA/CoC Single Adults" };
const ben = { id: "2", name: "Ben", unit: "3C", program: "Alder Hall - Families" };
const cal = { id: "3", name: "Cal", program: "Somewhere Else - Families" };
let v = fillFromResident(fill, "client", {}, { client: ana });
check(v.program === "744" && v.unit === "2B", "picking a resident answers with their program (matched by its label) and unit");
v = fillFromResident(fill, "client", v, { ...v, client: ben });
check(v.program === "745" && v.unit === "3C", "picking someone else changes them");
const own = { ...v, program: "744" };
v = fillFromResident(fill, "client", own, { ...own, client: cal });
check(v.program === "744" && v.unit === undefined, "an answer somebody changed is left alone; one with nothing on file is cleared");
v = fillFromResident(fill, "client", { client: ana, program: "744", unit: "2B" }, { program: "744", unit: "2B" });
check(v.program === undefined && v.unit === undefined, "taking the resident out takes what they filled in");
v = fillFromResident(fill, "client", {}, { client: cal });
check(v.program === undefined, "a program that isn't a choice fills in nothing");

// ── A fake Graph: each person's calendar, in memory ─────────────────────────

const calendars = new Map<string, Map<string, any>>();
const calendarOf = (id: string) => calendars.get(id) ?? calendars.set(id, new Map()).get(id)!;
const signedOut = new Set<string>();
let n = 0;
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
useGraphForTests(
  (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (u.origin !== "https://graph.microsoft.com" || !u.pathname.startsWith("/v1.0/me/")) throw new Error(`Unexpected network call: ${method} ${u.href}`);
    const who = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer token-", "");
    const path = u.pathname.slice("/v1.0/me".length);
    const mine = calendarOf(who);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path === "/events" && method === "GET") return json(200, { value: [...mine.values()] });
    if (path === "/events" && method === "POST") {
      const it = { id: `item-${++n}`, ...body };
      mine.set(it.id, it);
      return json(201, it);
    }
    const m = /^\/events\/([^/]+)$/.exec(path);
    const it = m && mine.get(decodeURIComponent(m[1]));
    if (m && !it) return json(404, { error: { message: "Not found" } });
    if (it && method === "GET") return json(200, { id: it.id, extensions: (it.extensions ?? []).map((e: any) => ({ id: `Microsoft.OutlookServices.OpenTypeExtension.${e.extensionName}`, ...e })) });
    if (it && method === "PATCH") return json(200, Object.assign(it, body));
    if (it && method === "DELETE") return mine.delete(it.id), json(204);
    throw new Error(`Unexpected Graph call: ${method} ${u.href}`);
  }) as typeof fetch,
  async (userId) => (signedOut.has(userId) ? null : `token-${userId}`)
);

// ── People, a resident and the form ─────────────────────────────────────────

const stamp = Date.now().toString(36);
const today = todayNY();
const SIG = `data:image/png;base64,${"A".repeat(200)}`;
await setSetting("caseManagement", "true");
const site = await prisma.site.create({ data: { code: `ed-a-${stamp}`, name: `Alder Hall ${stamp}`, siteType: "supportive" } });
const person = (name: string, roleKey: string, extra: Record<string, unknown> = {}) =>
  prisma.user.create({ data: { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${stamp}@example.org`, roleKey, status: "active", ...extra, sites: { create: [{ siteId: site.id, approved: true }] } } });
const people = {
  admin: await person("Ada Admin", "admin"),
  manager: await person("Mona Manager", "site_manager"),
  staff: await person("Casey Staff", "site_staff"),
  other: await person("Sid Staff", "site_staff"),
};
type Who = keyof typeof people;
const RESIDENT = "Arden Sample";
const unit = await prisma.unit.create({ data: { siteId: site.id, label: "4C", program: "Alder Hall - HASA/CoC Single Adults" } as never });
const resident = await prisma.tenant.create({ data: { siteId: site.id, firstName: "Arden", lastName: "Sample", unit: "4C", unitId: unit.id, moveInDate: new Date(`${addDays(today, -40)}T00:00:00Z`) } });

const wellness = { action: "show", match: "all", rules: [{ field: "kind", op: "is", value: "wellness" }] };
const actor = { id: null, name: "Entry dates check" };
const doc = {
  format: "lcs-form",
  version: 1,
  title: `Case Note ${stamp}`,
  description: "",
  fields: [
    { id: "site", type: "site", label: "Site", required: true },
    { id: "client", type: "resident", label: "Client", required: true, siteField: "site" },
    { id: "kind", type: "radio", label: "Kind", required: true, choices: [{ label: "General", value: "general" }, { label: "Wellness", value: "wellness" }] },
    { id: "next", type: "date", label: "Next appointment", calendar: { title: "Next client appointment" } },
    { id: "visit", type: "date", label: "Follow-up visit", calendar: {}, conditional: wellness },
    {
      id: "appts",
      type: "repeater",
      label: "Upcoming appointments",
      fields: [
        { id: "kind", type: "text", label: "Kind" },
        { id: "on", type: "date", label: "Appointment date", calendar: { title: "Upcoming appointment" }, conditional: { action: "hide", match: "all", rules: [{ field: "kind", op: "is", value: "none" }] } },
      ],
    },
    { id: "sup", type: "signature", label: "Supervisor signature", signOff: { by: [{ kind: "role", role: "site_manager" }], fields: ["sup_comments"] } },
    { id: "sup_comments", type: "textarea", label: "Supervisor comments", conditional: wellness },
    { id: "extra", type: "signature", label: "Second signature", signOff: { by: [{ kind: "role", role: "site_manager" }], after: "sup" }, conditional: { action: "show", match: "all", rules: [{ field: "kind", op: "is", value: "never" }] } },
    { id: "mine", type: "signature", label: "Staff signature", conditional: wellness, signOff: { by: [{ kind: "submitter" }], after: "extra" } },
  ],
  settings: { access: { mode: "signed_in" } },
};
const form = await publishForm((await createForm({ doc: doc as never }, actor)).id, actor);

const server = createApp().listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const jars = {} as Record<Who, string>;
for (const who of Object.keys(people) as Who[]) {
  const res = await fetch(`${base}/api/auth/dev-login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: people[who].id }) });
  check(res.status === 200, `${people[who].name} signs in (DEV_AUTH=true)`);
  jars[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
async function call(who: Who, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, { method, headers: { cookie: jars[who], "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

check((await call("staff", "GET", `/tenants/${resident.id}`)).body?.program === "Alder Hall - HASA/CoC Single Adults", "a resident's page gives their program, for a form opened for them");

const eventsOf = (entryId: string) => prisma.calendarEvent.findMany({ where: { sourceRef: entryId }, orderBy: { startDate: "asc" } });
const file = async (who: Who, values: Record<string, unknown>) => {
  const r = await call(who, "POST", `/f/${form.slug}/submit`, { values: { site: site.code, client: { id: resident.id, name: RESIDENT }, ...values } });
  if (r.status !== 200 && r.status !== 201) console.error(r.status, r.body);
  const e = await prisma.formEntry.findFirst({ where: { formId: form.id, createdById: people[who].id }, orderBy: { createdAt: "desc" } });
  check(r.status < 300 && e, `${people[who].name} files a note`);
  return e;
};

// ── Signing: supervisors first, then whoever filed it ───────────────────────

const note = await file("staff", { kind: "wellness", next: addDays(today, 7), visit: addDays(today, 1) });
const view = async (who: Who, id: string) => ((await call(who, "GET", `/f/${form.slug}/entries/${id}`)).body?.signOffs ?? []) as any[];
let s = await view("staff", note.id);
check(s.map((x) => x.id).join() === "sup,mine", "the note needs the supervisor's signature, then the filer's (the one it doesn't call for is left out)");
check(!s[0].canSign && /someone else signs/.test(s[0].cantSignWhy ?? ""), "whoever filed it can't sign as the supervisor");
check(!s[1].canSign && s[1].state === "waiting" && s[1].after === "Supervisor signature", "and signs their own only after the supervisor");
const sign = (who: Who, id: string, field: string, values?: Record<string, unknown>) => call(who, "POST", `/f/${form.slug}/entries/${id}/sign`, { field, signature: SIG, ...(values ? { values } : {}) });
check((await sign("staff", note.id, "mine")).status === 400, "signing first is refused");
s = await view("manager", note.id);
check(s[0].canSign && s[0].fields.map((f: any) => f.id).join() === "sup_comments", "the supervisor can sign, and is asked for comments");
check((await sign("manager", note.id, "sup", { sup_comments: "Good follow-up." })).status === 200, "the supervisor signs, with a comment");
const asked = await prisma.notification.findMany({ where: { userId: people.staff.id, title: { startsWith: "Ready for you to sign" } } });
check(asked.length === 1 && !asked[0].title.includes("Arden"), "the filer is told it's ready for them to sign, with no name in the title");
check(!(await view("manager", note.id))[1].canSign && (await sign("manager", note.id, "mine")).status === 403, "nobody else at the site can sign the filer's");
s = await view("staff", note.id);
check(s[1].canSign && s[1].who === "whoever filed it", "now the filer can");
check((await sign("staff", note.id, "mine")).status === 200, "and does");
const signed = await prisma.formEntry.findUniqueOrThrow({ where: { id: note.id } });
check(signed.signOff === "done" && JSON.parse(signed.data).sup_comments === "Good follow-up.", "the note is signed off, comments kept");

const plain = await file("staff", { kind: "general" });
s = await view("manager", plain.id);
check(s.map((x) => x.id).join() === "sup" && s[0].fields.length === 0, "a general note needs only the supervisor, with no comments asked");
const byManager = await file("manager", { kind: "wellness" });
check(!(await view("manager", byManager.id))[0].canSign && (await sign("manager", byManager.id, "sup")).status === 403, "a supervisor still can't sign off their own note");

// ── Dates on the filer's own calendar ───────────────────────────────────────

let ev = await eventsOf(note.id);
check(ev.length === 2 && ev.every((e) => e.privateToId === people.staff.id && e.allDay), "the note's two dates are on the filer's calendar, all day");
check(ev[0].title === `Follow-up visit (Case Note ${stamp})` && ev[1].title === `Next client appointment (Case Note ${stamp})`, "called what the form says, or the question's label");
check(ev.every((e) => !e.title.includes("Arden") && e.description!.includes(RESIDENT)), "who it's with is in the app's description, not the title");
check((await eventsOf(plain.id)).length === 0, "a note with no dates adds nothing");
const range = `from=${addDays(today, -5)}&to=${addDays(today, 60)}`;
const seen = async (who: Who, site_ = "") => ((await call(who, "GET", `/calendar?${range}${site_ ? `&site=${site_}` : ""}`)).body?.items ?? []).filter((o: any) => o.source?.slug === form.slug);
const mineSeen = await seen("staff");
check(mineSeen.length === 2 && mineSeen.every((o: any) => o.onlyMe && !o.canEdit && o.source.ref === note.id), "they see them on the calendar, from their entry, not to be edited there");
check((await seen("staff", site.code)).length === 2, "and with their site picked");
for (const who of ["admin", "manager", "other"] as Who[]) {
  check((await seen(who)).length === 0 && (await seen(who, site.code)).length === 0, `${people[who].name} doesn't see them`);
  check((await call(who, "GET", `/calendar/events/${ev[0].id}`)).status === 404, "nor by asking for one");
}
const gone = await call("admin", "DELETE", `/calendar/events/${ev[0].id}`);
check(gone.status >= 400 && (await eventsOf(note.id)).length === 2, "an Admin can't delete one");
check((await call("staff", "DELETE", `/calendar/events/${ev[0].id}`)).status === 403, "and its owner changes it on the form, not the calendar");

// ── Dates in a repeater's rows ──────────────────────────────────────────────

const rows = await file("other", { kind: "general", appts: [{ kind: "Dentist", on: addDays(today, 4) }, { kind: "none", on: addDays(today, 5) }, { kind: "Court", on: addDays(today, -2) }, { kind: "HRA", on: addDays(today, 6) }] });
let re = await eventsOf(rows.id);
check(re.map((e) => `${e.sourceField} ${e.startDate}`).join() === `appts.on.0 ${addDays(today, 4)},appts.on.3 ${addDays(today, 6)}`, "each row's date still to come is one of its own; a hidden or past one isn't added");
check(re.every((e) => e.title === `Upcoming appointment (Case Note ${stamp})` && e.privateToId === people.other.id), "called what the form says (not what's typed in the row), on the filer's calendar");
check((await call("admin", "PATCH", `/f/${form.slug}/entries/${rows.id}`, { values: { appts: [{ kind: "HRA", on: addDays(today, 6) }] } })).status === 200, "an Admin takes rows out");
re = await eventsOf(rows.id);
check(re.length === 1 && re[0].startDate === addDays(today, 6), "and only what's left stays on the calendar");
check((await call("admin", "DELETE", `/f/${form.slug}/entries/${rows.id}`)).status < 300 && (await eventsOf(rows.id)).length === 0, "deleted with the entry");

// ── Their own Outlook, and nobody else's ────────────────────────────────────

await prisma.user.updateMany({ where: { id: { in: [people.manager.id, people.other.id, people.admin.id] } }, data: { calendarSyncSetAt: new Date(), calendarSyncEverySite: true } });
await prisma.calendarFollow.createMany({ data: [people.manager, people.other].map((p) => ({ userId: p.id, siteId: site.id })) });
await runQueue();
const outlook = () => [...calendarOf(people.staff.id).values()].sort((a, b) => a.start.dateTime.localeCompare(b.start.dateTime));
check(outlook().length === 2, "both are in the filer's Outlook, without them choosing any site there");
check(outlook().every((i) => i.isAllDay && i.isReminderOn && i.reminderMinutesBeforeStart === 900 && !i.attendees?.length && !i.isOnlineMeeting), "as their own all-day events with a reminder, not meetings");
check(!JSON.stringify(outlook()).includes("Arden") && outlook()[0].body.content.includes(`/f/${form.slug}/entries/${note.id}`), "with no name in them, and a link to the entry");
check((["manager", "other", "admin"] as Who[]).every((w) => calendarOf(people[w].id).size === 0), "nobody else's Outlook gets them, whatever sites they follow");
const loaded = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev[0].id }, include: { sites: true } });
check(mailboxesFor({ ...loaded, room: null }, [{ mailbox: "team@example.org", feed: "all" }]).length === 0, "nor a shared mailbox");

const edit = (values: Record<string, unknown>) => call("admin", "PATCH", `/f/${form.slug}/entries/${note.id}`, { values });
check((await edit({ next: addDays(today, 9) })).status === 200, "an Admin moves the next appointment on the entry");
ev = await eventsOf(note.id);
check(ev.length === 2 && ev[1].startDate === addDays(today, 9) && ev[1].privateToId === people.staff.id, "it moves on the filer's calendar");
await runQueue();
check(outlook().length === 2 && outlook()[1].start.dateTime.startsWith(addDays(today, 9)), "and in their Outlook, as the same event");
await edit({ next: "" });
await runQueue();
check((await eventsOf(note.id)).length === 1 && outlook().length === 1, "a date taken off the entry comes off both");
await edit({ next: addDays(today, -1) });
check((await eventsOf(note.id)).length === 1, "a date already past isn't added");

signedOut.add(people.staff.id);
await edit({ next: addDays(today, 3) });
const late = (await eventsOf(note.id))[1];
await syncEvent(late.id);
check(outlook().length === 1 && (["manager", "other", "admin"] as Who[]).every((w) => calendarOf(people[w].id).size === 0), "without their sign-in it waits, and nobody is invited instead");
signedOut.clear();
await prisma.calendarEvent.update({ where: { id: late.id }, data: { outlookDirty: true } });
await runQueue();
check(outlook().length === 2, "once they're back it's written");

// ── Reminders ───────────────────────────────────────────────────────────────

await prisma.setting.deleteMany({ where: { key: "calendar.remindedOn" } });
const nine = new Date(`${today}T14:30:00Z`);
const early = new Date(`${today}T11:00:00Z`);
check(!(await runDateReminders(early)).ran, "no reminders before 8 in the morning");
await runDateReminders(nine);
const reminders = () => prisma.notification.findMany({ where: { userId: people.staff.id, type: "calendar.reminder" }, orderBy: { createdAt: "asc" } });
let r = await reminders();
check(r.length === 1 && r[0].title === `Tomorrow: Follow-up visit (Case Note ${stamp})` && r[0].body!.includes(RESIDENT) && r[0].link === `/f/${form.slug}/entries/${note.id}`, "reminded the day before, with who it's with only inside the app");
await runDateReminders(nine);
check((await reminders()).length === 1, "once a day");
await runDateReminders(new Date(nine.getTime() + 24 * 60 * 60_000));
r = await reminders();
check(r.length === 2 && r[1].title.startsWith("Today: Follow-up visit"), "and again that day");
check((await prisma.notification.count({ where: { type: "calendar.reminder", userId: { in: [people.admin.id, people.manager.id, people.other.id] } } })) === 0, "nobody else is reminded");

// ── Voided, restored, deleted ───────────────────────────────────────────────

check((await call("admin", "POST", `/f/${form.slug}/entries/${note.id}/void`, { reason: "Wrong person" })).status < 300, "the note is voided");
await runQueue();
check((await eventsOf(note.id)).length === 0 && outlook().length === 0, "its dates come off the calendar and Outlook");
check((await call("admin", "POST", `/f/${form.slug}/entries/${note.id}/void`, { restore: true })).status < 300 && (await eventsOf(note.id)).length === 2, "and come back when it's restored");
await runQueue();
check((await call("admin", "DELETE", `/f/${form.slug}/entries/${note.id}`)).status < 300 && (await eventsOf(note.id)).length === 0, "deleted, they go for good");
const last = await file("staff", { kind: "general", next: addDays(today, 5) });
check((await eventsOf(last.id)).length === 1, "another note's date is added");
await deleteForm(form.id, actor, { withEntries: true });
await runQueue();
check((await eventsOf(last.id)).length === 0 && outlook().length === 0, "and goes with the form");

console.log(`\nAll ${passed} checks passed.`);
server.close();
await prisma.$disconnect();
process.exit(0);
