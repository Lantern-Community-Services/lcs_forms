/**
 * Checks that one calendar event never becomes more than one Outlook meeting
 * (services/outlookSync.ts syncEvent):
 *   - a send Exchange answers 409 to, after making the meeting, is carried on with next
 *     time, not sent a second time. What Exchange leaves then has NO tag of the app's
 *     (seen for real on 2026-11-30 and 2026-12-07, when the weekly review went out twice),
 *     so it's known by its body's link and words;
 *   - the same after a timeout (there the meeting has its tag);
 *   - while the calendar can't be looked through, a send that failed isn't sent again;
 *   - extra meetings already sent for the event, tagged or not, are called off when it's next sent;
 *   - the organizer's meeting that lost the app's tag is tagged again and kept;
 *   - one deleted in Outlook is still sent afresh (once);
 *   - nothing that isn't this event's meeting is touched: another event's, a copy, and the
 *     organizer's own meetings that only look like it;
 *   - the same for quiet copies written into someone's own calendar: a write Exchange answers
 *     409 to (or that times out) after making the copy is carried on with, not written twice
 *     (seen for real on 2026-12-10); a copy that lost its tag is tagged again and kept; extras
 *     come out when a copy is next written; look-alikes are left alone; a change to an event
 *     only copies carry (no meeting) reaches the copies (its fingerprint used to miss it).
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
  start: { dateTime: string; timeZone: string };
  body: { contentType: string; content: string };
  isOrganizer: boolean;
  isCancelled: boolean;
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
const t0 = Date.now();
let n = 0;
/** What the next meeting POST does after Exchange has made it: answer 409, or never answer (a timeout). */
let failNextCreate: "409" | "timeout" | null = null;
/** The same for the next quiet copy written. */
let failNextCopy: "409" | "timeout" | null = null;
/** Exchange can't list the calendar just now. */
let failList = false;
/** The last meeting the app sent, as it sent it. */
let lastSent: any = null;

/**
 * A body as Exchange hands it back: the app's HTML inside its own page, and the Teams
 * block it adds to an online meeting (the shape read from a real one on 2026-12-08).
 */
const asExchangeKeeps = (sent: string, joinUrl: string | null) =>
  `<html>\r\n<head>\r\n<meta http-equiv="Content-Type" content="text/html; charset=utf-8">\r\n</head>\r\n<body>\r\n` +
  sent.replace(/<\/p>/g, "</p>\r\n") +
  (joinUrl
    ? `<br>\r\n<div class="me-email-text" lang="en-US">\r\n<div aria-hidden="true">________________</div>\r\n<div><span class="me-email-text">Microsoft Teams meeting</span></div>\r\n` +
      `<div><span class="me-email-text">Join: </span><a href="${joinUrl}" id="meet_invite_block.action.join_link">${joinUrl}</a></div>\r\n</div>\r\n`
    : "") +
  `</body>\r\n</html>\r\n`;

function makeItem(userId: string, body: any, over: Partial<Item> = {}): Item {
  n++;
  const joinUrl = body.isOnlineMeeting ? `https://teams.example/meet-${n}` : null;
  const it: Item = {
    id: `item-${n}`,
    subject: body.subject,
    createdDateTime: new Date(t0 + n * 1000).toISOString(),
    start: { dateTime: `${body.start?.dateTime ?? "2026-12-14T11:00:00"}.0000000`, timeZone: "Eastern Standard Time" },
    body: { contentType: "html", content: asExchangeKeeps(body.body?.content ?? "", joinUrl) },
    isOrganizer: true,
    isCancelled: false,
    isOnlineMeeting: Boolean(body.isOnlineMeeting),
    attendees: body.attendees ?? [],
    onlineMeeting: joinUrl ? { joinUrl } : null,
    extensions: (body.extensions ?? []).map((e: any) => ({ extensionName: e.extensionName, calendarEventId: e.calendarEventId, kind: e.kind })),
    ...over,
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
    const meeting = Boolean(body.isOnlineMeeting) || (body.attendees ?? []).length > 0;
    const fail = meeting ? failNextCreate : failNextCopy;
    if (meeting) failNextCreate = null;
    else failNextCopy = null;
    if (meeting) lastSent = body;
    // A 409 as Exchange gave it for real: the meeting is made and everyone is emailed, and the save
    // that fails is the one that would have written the app's tag. So what's left has none.
    const it = makeItem(userId, fail === "409" ? { ...body, extensions: [] } : body);
    if (fail === "409") return json(409, { error: { code: "ErrorIrresolvableConflict", message: "Conflicts occurred during saving data to store (saveresult: IrresolvableConflict, properties: ). Please retry the request." } });
    if (fail === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return json(201, shown(it));
  }
  if (method === "GET" && path === "/events") {
    if (failList) return json(503, { error: { code: "ServiceUnavailable", message: "The service is unavailable." } });
    const filter = u.searchParams.get("$filter") ?? "";
    const expand = u.searchParams.get("$expand") ?? "";
    const select = (u.searchParams.get("$select") ?? "").split(",");
    if (!/start\/dateTime ge '\d{4}-\d\d-\d\dT00:00:00' and start\/dateTime lt '\d{4}-\d\d-\d\dT00:00:00'/.test(filter) || !expand.includes(`id eq '${EXT_ID}'`)) {
      return json(400, { error: { message: `Unexpected list query: ${u.search}` } });
    }
    // Graph hands back only what's asked for: an untagged meeting can't be told without these.
    const kept = (it: Item) => Object.fromEntries(Object.entries(shown(it)).filter(([k]) => k === "id" || k === "extensions" || select.includes(k)));
    return json(200, { value: [...cal.values()].map(kept) });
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

// ── The people and the events ───────────────────────────────────────────────

const stamp = Date.now().toString(36);
const host = await prisma.user.create({ data: { name: "Host Person", email: `host.${stamp}@example.org`, roleKey: "admin", status: "active" } });
const guestA = await prisma.user.create({ data: { name: "Guest A", email: `guest.a.${stamp}@example.org`, status: "active" } });
const guestB = await prisma.user.create({ data: { name: "Guest B", email: `guest.b.${stamp}@example.org`, status: "active" } });
const invite = (...people: { email: string; name: string }[]) => JSON.stringify(people.map((p) => ({ email: p.email, name: p.name })));

// The weekly review, as the Event Requests form makes it: people invited by name, sent from a host.
const form = await prisma.builtForm.create({ data: { kind: "code", slug: `events-check-${stamp}`, title: "Event Requests (check)", draftSchema: "{}", createdByName: "A check" } });
const TITLE = "Event requests review";
const reviewData = {
  title: TITLE,
  allSites: false,
  startDate: "2026-12-14",
  startTime: "11:00",
  endDate: "2026-12-14",
  endTime: "12:00",
  teamsMeeting: true,
  invitees: invite(guestA),
  sendFromIds: JSON.stringify([host.id]),
  sourceFormId: form.id,
  sourceRef: "meeting:2026-12-14",
  firstDate: "2026-12-14",
  lastDate: "2026-12-14",
  createdByName: "A form",
};
const ev = await prisma.calendarEvent.create({ data: reviewData });
const row = (id = ev.id) => prisma.calendarEvent.findUniqueOrThrow({ where: { id } });
const hostCal = () => calendarOf(host.id);
const all = () => [...hostCal().values()];
/** The host's meetings carrying the app's tag for an event. */
const taggedFor = (eventId: string) => all().filter((x) => x.extensions[0]?.calendarEventId === eventId && x.extensions[0]?.kind !== "copy");
/** The host's meetings with no tag at all. */
const untagged = (subject = TITLE) => all().filter((x) => !x.extensions.length && x.subject === subject && (x.isOnlineMeeting || x.attendees.length));
const count = (method: string, re: RegExp) => calls.filter((c) => c.method === method && re.test(c.path)).length;
const posts = () => count("POST", /^\/events$/);
const cancels = (id: string) => count("POST", new RegExp(`^/events/${id}/cancel$`));
/** A change to an event (who's invited), as the form makes. */
const change = (invitees: string, id = ev.id) => prisma.calendarEvent.update({ where: { id }, data: { invitees, outlookDirty: true } });
const fails = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return false;
  } catch {
    return true;
  }
};
/** What the queue notes on an event whose send failed (runQueue). */
const noteFailure = (id = ev.id) =>
  prisma.calendarEvent.update({ where: { id }, data: { outlookError: "Outlook answered 409: Conflicts occurred during saving data to store (saveresult: IrresolvableConflict, properties: ). Please retry the request." } });
/** Start over: nothing sent, nothing known. */
const forget = async (...ids: string[]) => {
  for (const id of ids) hostCal().delete(id);
  await prisma.calendarEvent.update({ where: { id: ev.id }, data: { outlookEventId: null, outlookOrganizerId: null, teamsJoinUrl: null, outlookHash: null, outlookError: null, outlookDirty: true } });
};
/** A meeting in the host's calendar just like one the app sent, but with no tag (what a 409 leaves). */
const strayOf = (sent: any, over: Partial<Item> = {}) => makeItem(host.id, { ...sent, extensions: [] }, over);

// Things in the host's calendar that aren't this meeting: another event's meeting, and a copy of this one.
const other = makeItem(host.id, { subject: "Something else", isOnlineMeeting: true, attendees: [{}], extensions: [{ extensionName: EXTENSION, calendarEventId: "another-event", kind: "meeting" }] });
const copyOfThis = makeItem(host.id, { subject: "A quiet copy", extensions: [{ extensionName: EXTENSION, calendarEventId: ev.id, kind: "copy" }] });

// ── 1. Exchange answers 409 after making the meeting: what happened for real ─

failNextCreate = "409";
check(await fails(() => syncEvent(ev.id)), "a 409 from Exchange on the first send fails the run (it's tried again)");
check(lastSent.body.content.includes(`/apps/${form.slug}?ref=meeting%3A2026-12-14`), "the invite's link opens the review in its form");
check(untagged().length === 1 && taggedFor(ev.id).length === 0 && !(await row()).outlookEventId, "Exchange made the meeting anyway, without the app's tag, and the app doesn't know its id");
const made = untagged()[0];
await noteFailure();

let sent = posts();
await syncEvent(ev.id);
let r = await row();
check(posts() === sent, "the retry sends no second meeting");
check(r.outlookEventId === made.id && r.teamsJoinUrl === made.onlineMeeting?.joinUrl, "it carries on with the one Exchange made, and its Teams link");
check(made.extensions[0]?.calendarEventId === ev.id && made.extensions[0]?.kind === "meeting", "and gives it the tag it never got");
check(all().filter((x) => x.subject === TITLE).length === 1 && !r.outlookError && !r.outlookDirty, "one meeting, sent, no problem left");

// ── 2. The calendar can't be looked through after a send that failed ────────

await forget(made.id);
failNextCreate = "409";
check(await fails(() => syncEvent(ev.id)), "another first send that Exchange answers 409 to");
await noteFailure();
const left = untagged()[0];
failList = true;
sent = posts();
check((await fails(() => syncEvent(ev.id))) && posts() === sent, "while the calendar can't be looked through, the send that failed isn't sent again");
failList = false;
await syncEvent(ev.id);
r = await row();
check(posts() === sent && r.outlookEventId === left.id, "once it can be, the meeting Exchange made is carried on with");

// ── 3. The same after a timeout (there the meeting has its tag) ─────────────

await forget(left.id);
failNextCreate = "timeout";
check((await fails(() => syncEvent(ev.id))) && taggedFor(ev.id).length === 1 && !(await row()).outlookEventId, "a send that times out after Exchange made the meeting fails the run");
const madeOnTimeout = taggedFor(ev.id)[0];
sent = posts();
await syncEvent(ev.id);
r = await row();
check(posts() === sent && r.outlookEventId === madeOnTimeout.id, "after a timeout too, the retry carries on with the meeting Exchange made");
const kept = madeOnTimeout;

// ── 4. Extra meetings already sent, tagged or not: called off at the next send

// As in Camryn's calendar on 2026-12-08: the one the app keeps (renamed in Outlook), and the one a 409 left.
kept.subject = "Event Requests Review";
const stray = strayOf(lastSent);
const extra1 = makeItem(host.id, { ...lastSent, extensions: [{ extensionName: EXTENSION, calendarEventId: ev.id, kind: "meeting" }] });
// One tagged before kinds were.
const extra2 = makeItem(host.id, { ...lastSent, extensions: [{ extensionName: EXTENSION, calendarEventId: ev.id }] });
check(all().filter((x) => x.onlineMeeting && x.body.content.includes(form.slug)).length === 4, "four meetings for the event in the host's calendar, one of them with no tag");
await change(invite(guestA, guestB));
sent = posts();
await syncEvent(ev.id);
r = await row();
check(posts() === sent, "no new meeting sent");
check(r.outlookEventId === kept.id && hostCal().has(kept.id), "the one the app knows is kept");
check(!hostCal().has(stray.id) && cancels(stray.id) === 1, "the one a 409 left, with no tag, is called off with a cancellation");
check(!hostCal().has(extra1.id) && !hostCal().has(extra2.id) && cancels(extra1.id) === 1 && cancels(extra2.id) === 1, "the two tagged extras are called off too");
check(hostCal().has(other.id) && hostCal().has(copyOfThis.id), "another event's meeting and a copy of this one are left alone");

// ── 5. Meetings of the host's own that only look like it: never touched ─────

const evRow = await row();
const lookalikes = {
  "their own meeting with the same title and time": makeItem(host.id, { subject: TITLE, start: lastSent.start, isOnlineMeeting: true, attendees: [{}], body: { content: "<p>Agenda attached.</p>" } }),
  "one with the app's link at another time": strayOf({ ...lastSent, start: { dateTime: "2026-12-14T15:00:00" } }),
  "one made before the event was": strayOf(lastSent, { createdDateTime: new Date(evRow.createdAt.getTime() - 24 * 60 * 60_000).toISOString() }),
  "an invite they were sent": strayOf(lastSent, { isOrganizer: false }),
  "one already cancelled": strayOf(lastSent, { isCancelled: true }),
  "an appointment with nobody invited": strayOf({ ...lastSent, isOnlineMeeting: false, attendees: [] }),
};
// A second event of the same form and ref, whose own meeting has lost its tag: it's that event's.
const twinsMeeting = strayOf(lastSent);
const twin = await prisma.calendarEvent.create({ data: { ...reviewData, outlookEventId: twinsMeeting.id, outlookOrganizerId: host.id, outlookDirty: false } });
await change(invite(guestA));
sent = posts();
await syncEvent(ev.id);
r = await row();
check(posts() === sent && r.outlookEventId === kept.id, "with look-alikes about, the meeting is changed where it is");
for (const [what, it] of Object.entries(lookalikes)) check(hostCal().has(it.id) && cancels(it.id) === 0, `left alone: ${what}`);
check(hostCal().has(twinsMeeting.id) && cancels(twinsMeeting.id) === 0, "left alone: another event's meeting that lost its tag");

// ── 6. The meeting lost the app's tag: tagged again and kept ────────────────

kept.extensions = [];
await change(invite(guestB));
sent = posts();
await syncEvent(ev.id);
r = await row();
check(posts() === sent && r.outlookEventId === kept.id, "a meeting that lost its tag isn't sent again");
check(kept.extensions[0]?.calendarEventId === ev.id, "it's tagged again");
check(r.teamsJoinUrl === kept.onlineMeeting?.joinUrl, "the Teams link stays the same");

// ── 7. Deleted in Outlook, nothing else sent: sent afresh, once ─────────────

hostCal().delete(kept.id);
await change(invite(guestA));
sent = posts();
await syncEvent(ev.id);
r = await row();
check(posts() === sent + 1 && taggedFor(ev.id).length === 1, "a meeting deleted in Outlook is sent afresh, once (no look-alike is taken for it)");
check(r.outlookEventId === taggedFor(ev.id)[0].id, "and the new one is the one the app keeps");
await syncEvent(ev.id);
check(posts() === sent + 1, "an unchanged event isn't sent again");

// ── 8. A calendar event: its link only names the day, so the title counts ───

const lunch = await prisma.calendarEvent.create({
  data: { ...reviewData, title: "Staff lunch", startDate: "2026-12-16", endDate: "2026-12-16", firstDate: "2026-12-16", lastDate: "2026-12-16", sourceFormId: null, sourceRef: null },
});
failList = true;
sent = posts();
await syncEvent(lunch.id);
failList = false;
check(posts() === sent + 1 && (await row(lunch.id)).outlookEventId, "a first send still goes out when the calendar can't be looked through");
check(lastSent.body.content.includes("/calendar?view=day&amp;date=2026-12-16"), "its link is to the day on the calendar");
const lunchStray = strayOf(lastSent);
// Exchange rewraps what it keeps: here a line break stands inside the app's closing line.
lunchStray.body.content = lunchStray.body.content.replace("From the Lantern", "From the\r\nLantern");
check(lunchStray.body.content.includes("From the\r\nLantern Forms calendar"), "a meeting whose closing line Exchange has rewrapped");
const lunchNotes = strayOf({ ...lastSent, subject: "Staff lunch: what to bring" });
await change(invite(guestA, guestB), lunch.id);
sent = posts();
await syncEvent(lunch.id);
check(posts() === sent && !hostCal().has(lunchStray.id) && cancels(lunchStray.id) === 1, "it's still known by its title, time and link, and called off");
check(hostCal().has(lunchNotes.id) && cancels(lunchNotes.id) === 0, "one with another title is left alone");

// ── 9. Quiet copies: written once, whatever Exchange answers ────────────────

const site = await prisma.site.create({ data: { code: `dups-${stamp}`, name: `Dups Hall ${stamp}` } });
// Follows the site and wants everything added quietly, with their own Microsoft sign-in.
const quietOne = await prisma.user.create({
  data: {
    name: "Quiet Person", email: `quiet.${stamp}@example.org`, roleKey: "admin", status: "active",
    calendarSyncSetAt: new Date(), calendarEmailTeams: false, calendarEmailOther: false, calendarFollows: { create: { siteId: site.id } },
  },
});
const audit = await prisma.calendarEvent.create({
  data: {
    title: "FY27 RD1 Internal Audit - Audubon", allSites: false, startDate: "2026-12-18", startTime: "10:00", endDate: "2026-12-18", endTime: "12:00",
    firstDate: "2026-12-18", lastDate: "2026-12-18", createdByName: "Someone", sites: { create: { siteId: site.id } }, createdById: host.id,
  },
});
const quietCal = () => calendarOf(quietOne.id);
const copyRow = () => prisma.calendarCopy.findFirst({ where: { eventId: audit.id, userId: quietOne.id } });
const copiesOf = (title = audit.title) => [...quietCal().values()].filter((x) => x.subject === title && !x.attendees.length && !x.isOnlineMeeting);
const retitle = (title: string) => prisma.calendarEvent.update({ where: { id: audit.id }, data: { title, outlookDirty: true } });
/** As when the event changes in some way its copy doesn't show: written again, not skipped as unchanged. */
const nudge = async () => {
  await prisma.calendarEvent.update({ where: { id: audit.id }, data: { outlookHash: null, outlookDirty: true } });
  await prisma.calendarCopy.updateMany({ where: { eventId: audit.id, userId: quietOne.id }, data: { hash: "stale" } });
};

failNextCopy = "409";
sent = posts();
await syncEvent(audit.id);
let c = await copyRow();
check(posts() === sent + 1 && copiesOf().length === 1 && !copiesOf()[0].extensions.length, "a copy Exchange answers 409 to is made anyway, without the app's tag");
check(c && c.error && !c.outlookEventId, "the app notes the failure and doesn't know the copy's id");
const madeCopy = copiesOf()[0];
check(madeCopy.body.content.includes("/calendar?view=day&amp;date=2026-12-18"), "its link is to the day on the calendar");
sent = posts();
await syncEvent(audit.id);
c = await copyRow();
check(posts() === sent, "the retry writes no second copy");
check(c?.outlookEventId === madeCopy.id && !c.error, "it carries on with the one Exchange made");
check(madeCopy.extensions[0]?.calendarEventId === audit.id && madeCopy.extensions[0]?.kind === "copy", "and gives it the tag it never got");
check(copiesOf().length === 1, "one copy in their calendar");

// The same after a timeout (there the copy has its tag), and while their calendar can't be looked through.
quietCal().delete(madeCopy.id);
await prisma.calendarCopy.deleteMany({ where: { eventId: audit.id } });
await nudge();
failNextCopy = "timeout";
await syncEvent(audit.id);
check(copiesOf().length === 1 && !(await copyRow())?.outlookEventId, "a copy write that times out after Exchange made it is noted as failed");
const timedOut = copiesOf()[0];
failList = true;
sent = posts();
await syncEvent(audit.id);
check(posts() === sent && copiesOf().length === 1 && (await copyRow())?.error, "while their calendar can't be looked through, the failed copy isn't written again");
failList = false;
await syncEvent(audit.id);
c = await copyRow();
check(posts() === sent && c?.outlookEventId === timedOut.id && !c.error, "once it can be, the copy Exchange made is carried on with");

// ── 10. A copy that lost the app's tag: tagged again and kept ───────────────

timedOut.extensions = [];
await retitle("FY27 RD1 Internal Audit - Audubon (moved)");
sent = posts();
await syncEvent(audit.id);
c = await copyRow();
check(posts() === sent && c?.outlookEventId === timedOut.id, "a copy that lost its tag isn't written again beside it (it was before)");
check(timedOut.extensions[0]?.calendarEventId === audit.id && timedOut.subject === "FY27 RD1 Internal Audit - Audubon (moved)", "it's tagged again and changed where it is");

// ── 11. Extra copies already written: one kept, the rest out ────────────────

const afterChange = (await prisma.calendarEvent.findUniqueOrThrow({ where: { id: audit.id } })).title;
const copyBody = { subject: afterChange, start: { dateTime: "2026-12-18T10:00:00" }, body: { content: timedOut.body.content } };
const strayCopy = makeItem(quietOne.id, { ...copyBody, extensions: [] });
const taggedExtra = makeItem(quietOne.id, { ...copyBody, extensions: [{ extensionName: EXTENSION, calendarEventId: audit.id, kind: "copy" }] });
// Look-alikes: their own appointment at the same time, a copy with another title, a copy of the event at another time,
// another event's copy that lost its tag (the app tracks it as that event's), and an invite they were sent.
const otherEvent = await prisma.calendarEvent.create({
  data: { title: afterChange, allSites: false, startDate: "2026-12-18", startTime: "10:00", endDate: "2026-12-18", endTime: "12:00", firstDate: "2026-12-18", lastDate: "2026-12-18", createdByName: "Someone" },
});
const copyLooks = {
  "their own appointment with the same title and time": makeItem(quietOne.id, { ...copyBody, body: { content: "<p>Bring the binder.</p>" } }),
  "a copy with another title on that day": makeItem(quietOne.id, { ...copyBody, subject: "Staff lunch" }),
  "one at another time": makeItem(quietOne.id, { ...copyBody, start: { dateTime: "2026-12-18T15:00:00" } }),
  "an invite they were sent": makeItem(quietOne.id, copyBody, { isOrganizer: false }),
  "another event's copy that lost its tag": makeItem(quietOne.id, copyBody),
};
await prisma.calendarCopy.create({ data: { eventId: otherEvent.id, userId: quietOne.id, mailbox: quietOne.email, outlookEventId: copyLooks["another event's copy that lost its tag"].id, hash: "h" } });
// The copy the app knows is deleted in Outlook: the next write looks before writing.
quietCal().delete(timedOut.id);
await nudge();
sent = posts();
await syncEvent(audit.id);
c = await copyRow();
const keptCopy = [strayCopy, taggedExtra].sort((a, b) => a.createdDateTime.localeCompare(b.createdDateTime))[0];
check(posts() === sent, "no new copy written while one is already there");
check(c?.outlookEventId === keptCopy.id && quietCal().has(keptCopy.id), "the oldest copy already there is the one kept");
check(keptCopy.extensions[0]?.calendarEventId === audit.id, "with the app's tag on it");
check(!quietCal().has(strayCopy.id === keptCopy.id ? taggedExtra.id : strayCopy.id), "the extra copy comes out");
for (const [what, it] of Object.entries(copyLooks)) check(quietCal().has(it.id), `left alone: ${what}`);

// ── 12. Deleted in Outlook, nothing else there: written afresh, once ────────

quietCal().delete(keptCopy.id);
await nudge();
sent = posts();
await syncEvent(audit.id);
c = await copyRow();
check(posts() === sent + 1 && c?.outlookEventId && quietCal().get(c.outlookEventId)?.extensions[0]?.calendarEventId === audit.id, "a copy deleted in Outlook is written afresh, once");
for (const [what, it] of Object.entries(copyLooks)) check(quietCal().has(it.id), `still left alone: ${what}`);

// ── Clean up ────────────────────────────────────────────────────────────────

await prisma.calendarEvent.deleteMany({ where: { id: { in: [ev.id, twin.id, lunch.id, audit.id, otherEvent.id] } } });
await prisma.builtForm.delete({ where: { id: form.id } });
await prisma.user.deleteMany({ where: { id: { in: [host.id, guestA.id, guestB.id, quietOne.id] } } });
await prisma.site.delete({ where: { id: site.id } });
await prisma.$disconnect();
console.log(`\nAll ${passed} checks passed.`);
