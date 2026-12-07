/**
 * Checks that one calendar event never becomes more than one Outlook meeting
 * (services/outlookSync.ts syncEvent):
 *   - a send that fails on its way back after Exchange made the meeting (a 409, a
 *     timeout) is carried on with next time, not sent a second time;
 *   - extra meetings already sent for the event are called off when it's next sent;
 *   - the organizer's meeting that lost the app's tag is tagged again and kept;
 *   - one deleted in Outlook is still sent afresh (once);
 *   - nothing that isn't this event's meeting is touched (another event's, a copy).
 * Against a throwaway database and a fake Graph kept in memory: any other network
 * call fails the check, so nothing leaves this computer.
 *
 *   DATABASE_URL=<throwaway db> npx tsx scripts/outlook-duplicates-check.ts --db <its name>
 *
 * --db must repeat the database's name, on localhost, so this can't be pointed at a real
 * one by accident. Exits non-zero on the first failed check.
 */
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
const { syncEvent, useGraphForTests, EXTENSION } = await import("../src/services/outlookSync.js");

let passed = 0;
function check(cond: unknown, what: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${what}`);
}

// ── A fake Graph: each person's calendar, in memory ─────────────────────────

const EXT_ID = `Microsoft.OutlookServices.OpenTypeExtension.${EXTENSION}`;
type Ext = { extensionName: string; calendarEventId: string; kind?: string };
type Item = {
  id: string;
  subject: string;
  createdDateTime: string;
  isOrganizer: boolean;
  isOnlineMeeting: boolean;
  attendees: unknown[];
  onlineMeeting: { joinUrl: string } | null;
  extensions: Ext[];
};
const calendars = new Map<string, Map<string, Item>>();
const calendarOf = (userId: string) => {
  if (!calendars.has(userId)) calendars.set(userId, new Map());
  return calendars.get(userId)!;
};
const calls: { method: string; path: string }[] = [];
let n = 0;
/** What the next meeting POST does after Exchange has made it: answer 409, or never answer (a timeout). */
let failNextCreate: "409" | "timeout" | null = null;

function makeItem(userId: string, body: any): Item {
  n++;
  const it: Item = {
    id: `item-${n}`,
    subject: body.subject,
    createdDateTime: new Date(Date.UTC(2026, 11, 1, 0, 0, n)).toISOString(),
    isOrganizer: true,
    isOnlineMeeting: Boolean(body.isOnlineMeeting),
    attendees: body.attendees ?? [],
    onlineMeeting: body.isOnlineMeeting ? { joinUrl: `https://teams.example/meet-${n}` } : null,
    extensions: (body.extensions ?? []).map((e: any) => ({ extensionName: e.extensionName, calendarEventId: e.calendarEventId, kind: e.kind })),
  };
  calendarOf(userId).set(it.id, it);
  return it;
}
const shown = (it: Item) => ({
  ...it,
  extensions: it.extensions.map((e) => ({ id: `Microsoft.OutlookServices.OpenTypeExtension.${e.extensionName}`, ...e })),
});
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const fakeGraph = (async (input: string | URL | Request, init?: RequestInit) => {
  const href = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const userId = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer token-", "");
  const u = new URL(href);
  if (u.origin !== "https://graph.microsoft.com" || !u.pathname.startsWith("/v1.0/me/")) throw new Error(`Unexpected network call: ${method} ${href}`);
  const path = u.pathname.slice("/v1.0/me".length);
  calls.push({ method, path: `${path}${u.search}` });
  const cal = calendarOf(userId);
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  let m: RegExpExecArray | null;

  if (method === "GET" && path === "/calendar") return json(200, { allowedOnlineMeetingProviders: ["teamsForBusiness"] });
  if (method === "POST" && path === "/events") {
    const it = makeItem(userId, body);
    const fail = it.isOnlineMeeting || it.attendees.length ? failNextCreate : null;
    if (fail) failNextCreate = null;
    if (fail === "409") return json(409, { error: { code: "ErrorIrresolvableConflict", message: "Conflicts occurred during saving data to store (saveresult: IrresolvableConflict, properties: ). Please retry the request." } });
    if (fail === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return json(201, shown(it));
  }
  if (method === "GET" && path === "/events") {
    const filter = u.searchParams.get("$filter") ?? "";
    const expand = u.searchParams.get("$expand") ?? "";
    if (!/start\/dateTime ge '\d{4}-\d\d-\d\dT00:00:00' and start\/dateTime lt '\d{4}-\d\d-\d\dT00:00:00'/.test(filter) || !expand.includes(`id eq '${EXT_ID}'`)) {
      return json(400, { error: { message: `Unexpected list query: ${u.search}` } });
    }
    return json(200, { value: [...cal.values()].map(shown) });
  }
  if ((m = /^\/events\/([^/]+)\/extensions$/.exec(path)) && method === "POST") {
    const it = cal.get(decodeURIComponent(m[1]));
    if (!it) return json(404, { error: { message: "Not found" } });
    if (it.extensions.length) return json(409, { error: { message: "already exists" } });
    it.extensions.push({ extensionName: body.extensionName, calendarEventId: body.calendarEventId, kind: body.kind });
    return json(201, body);
  }
  if ((m = /^\/events\/([^/]+)\/cancel$/.exec(path)) && method === "POST") {
    if (!cal.delete(decodeURIComponent(m[1]))) return json(404, { error: { message: "Not found" } });
    return json(202);
  }
  if ((m = /^\/events\/([^/]+)$/.exec(path))) {
    const it = cal.get(decodeURIComponent(m[1]));
    if (!it) return json(404, { error: { message: "Not found" } });
    if (method === "GET") {
      const s = shown(it);
      return json(200, { id: s.id, extensions: u.searchParams.get("$expand")?.includes(EXT_ID) ? s.extensions : undefined });
    }
    if (method === "PATCH") {
      Object.assign(it, { subject: body.subject ?? it.subject, attendees: body.attendees ?? it.attendees });
      return json(200, shown(it));
    }
    if (method === "DELETE") {
      cal.delete(it.id);
      return json(204);
    }
  }
  throw new Error(`Unexpected Graph call: ${method} ${href}`);
}) as typeof fetch;

useGraphForTests(fakeGraph, async (userId) => `token-${userId}`);

// ── The people and the event ────────────────────────────────────────────────

const stamp = Date.now().toString(36);
const host = await prisma.user.create({ data: { name: "Host Person", email: `host.${stamp}@example.org`, roleKey: "admin", status: "active" } });
const guestA = await prisma.user.create({ data: { name: "Guest A", email: `guest.a.${stamp}@example.org`, status: "active" } });
const guestB = await prisma.user.create({ data: { name: "Guest B", email: `guest.b.${stamp}@example.org`, status: "active" } });
const invite = (...people: { email: string; name: string }[]) => JSON.stringify(people.map((p) => ({ email: p.email, name: p.name })));

const ev = await prisma.calendarEvent.create({
  data: {
    title: "Event requests review",
    allSites: false,
    startDate: "2026-12-14",
    startTime: "11:00",
    endDate: "2026-12-14",
    endTime: "12:00",
    teamsMeeting: true,
    invitees: invite(guestA),
    sendFromIds: JSON.stringify([host.id]),
    firstDate: "2026-12-14",
    lastDate: "2026-12-14",
    createdByName: "A form",
  },
});
const row = () => prisma.calendarEvent.findUniqueOrThrow({ where: { id: ev.id } });
const hostCal = () => calendarOf(host.id);
const meetingsFor = (eventId: string) => [...hostCal().values()].filter((x) => x.extensions[0]?.calendarEventId === eventId && x.extensions[0]?.kind !== "copy");
const count = (method: string, re: RegExp) => calls.filter((c) => c.method === method && re.test(c.path)).length;
/** A change to the event (who's invited), as the form makes. */
const change = (invitees: string) => prisma.calendarEvent.update({ where: { id: ev.id }, data: { invitees, outlookDirty: true } });

// Things in the host's calendar that aren't this meeting: another event's meeting, and a copy of this one.
const other = makeItem(host.id, { subject: "Something else", isOnlineMeeting: true, attendees: [{}], extensions: [{ extensionName: EXTENSION, calendarEventId: "another-event", kind: "meeting" }] });
const copyOfThis = makeItem(host.id, { subject: "A quiet copy", extensions: [{ extensionName: EXTENSION, calendarEventId: ev.id, kind: "copy" }] });

// ── 1. A send that fails on its way back, after Exchange made the meeting ──

failNextCreate = "409";
let threw = false;
try {
  await syncEvent(ev.id);
} catch {
  threw = true;
}
check(threw, "a 409 from Exchange on the first send fails the run (it's tried again)");
check(meetingsFor(ev.id).length === 1 && !(await row()).outlookEventId, "Exchange made the meeting anyway, and the app doesn't know its id");
const made = meetingsFor(ev.id)[0];

let posts = count("POST", /^\/events$/);
await syncEvent(ev.id);
let r = await row();
check(count("POST", /^\/events$/) === posts, "the retry sends no second meeting");
check(r.outlookEventId === made.id && r.teamsJoinUrl === made.onlineMeeting?.joinUrl, "it carries on with the one Exchange made, and its Teams link");
check(meetingsFor(ev.id).length === 1 && !r.outlookError && !r.outlookDirty, "one meeting, sent, no problem left");

// The same after a timeout.
await prisma.calendarEvent.update({ where: { id: ev.id }, data: { outlookEventId: null, teamsJoinUrl: null, outlookHash: null, outlookDirty: true } });
hostCal().delete(made.id);
failNextCreate = "timeout";
threw = false;
try {
  await syncEvent(ev.id);
} catch {
  threw = true;
}
check(threw && meetingsFor(ev.id).length === 1 && !(await row()).outlookEventId, "a send that times out after Exchange made the meeting fails the run");
const madeOnTimeout = meetingsFor(ev.id)[0];
posts = count("POST", /^\/events$/);
await syncEvent(ev.id);
r = await row();
check(count("POST", /^\/events$/) === posts && r.outlookEventId === madeOnTimeout.id, "after a timeout too, the retry carries on with the meeting Exchange made");

// ── 2. Extra meetings already sent: called off at the next send ─────────────

const extra1 = makeItem(host.id, { subject: "Event requests review", isOnlineMeeting: true, attendees: [{}], extensions: [{ extensionName: EXTENSION, calendarEventId: ev.id, kind: "meeting" }] });
// One tagged before kinds were.
const extra2 = makeItem(host.id, { subject: "Event requests review", isOnlineMeeting: true, attendees: [{}], extensions: [{ extensionName: EXTENSION, calendarEventId: ev.id }] });
check(meetingsFor(ev.id).length === 3, "three meetings for the event in the host's calendar");
await change(invite(guestA, guestB));
posts = count("POST", /^\/events$/);
await syncEvent(ev.id);
r = await row();
check(count("POST", /^\/events$/) === posts, "no new meeting sent");
check(r.outlookEventId === madeOnTimeout.id && hostCal().has(madeOnTimeout.id), "the one the app knows is kept");
check(!hostCal().has(extra1.id) && !hostCal().has(extra2.id), "the two extra meetings are called off");
check(count("POST", new RegExp(`^/events/${extra1.id}/cancel$`)) === 1 && count("POST", new RegExp(`^/events/${extra2.id}/cancel$`)) === 1, "called off with a cancellation (so invitees hear)");
check(hostCal().has(other.id) && hostCal().has(copyOfThis.id), "another event's meeting and a copy of this one are left alone");

// ── 3. The meeting lost the app's tag: tagged again and kept ────────────────

hostCal().get(madeOnTimeout.id)!.extensions = [];
await change(invite(guestB));
posts = count("POST", /^\/events$/);
await syncEvent(ev.id);
r = await row();
check(count("POST", /^\/events$/) === posts && r.outlookEventId === madeOnTimeout.id, "a meeting that lost its tag isn't sent again");
check(hostCal().get(madeOnTimeout.id)!.extensions[0]?.calendarEventId === ev.id, "it's tagged again");
check(r.teamsJoinUrl === madeOnTimeout.onlineMeeting?.joinUrl, "the Teams link stays the same");

// ── 4. Deleted in Outlook, nothing else sent: sent afresh, once ─────────────

hostCal().delete(madeOnTimeout.id);
await change(invite(guestA));
posts = count("POST", /^\/events$/);
await syncEvent(ev.id);
r = await row();
check(count("POST", /^\/events$/) === posts + 1 && meetingsFor(ev.id).length === 1, "a meeting deleted in Outlook is sent afresh, once");
check(r.outlookEventId === meetingsFor(ev.id)[0].id, "and the new one is the one the app keeps");
await syncEvent(ev.id);
check(count("POST", /^\/events$/) === posts + 1, "an unchanged event isn't sent again");

// ── Clean up ────────────────────────────────────────────────────────────────

await prisma.calendarEvent.delete({ where: { id: ev.id } });
await prisma.user.deleteMany({ where: { id: { in: [host.id, guestA.id, guestB.id] } } });
await prisma.$disconnect();
console.log(`\nAll ${passed} checks passed.`);
