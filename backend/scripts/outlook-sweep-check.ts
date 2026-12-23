/**
 * Checks the clean-up of someone's own Outlook after they answer the "Add to my Outlook" popup
 * (services/outlookSync.ts sweepOutlook, run by the queue when User.calendarSweepAt is due):
 *   - someone who turned it off ("None for me") loses every quiet copy the app wrote, past
 *     events' and ones it lost track of included, and the app's invites Exchange left there as
 *     "Canceled: ...";
 *   - meetings they sent for others, invites still on, and anything else of theirs stay;
 *   - someone still following keeps their copies (past events' too), losing only lost ones;
 *   - nothing happens before it's due; without a sign-in it waits for one; a failure is tried later;
 *   - Exchange refusing the date filter falls back to the whole calendar, page by page;
 *   - copies the app wrote that never got its tag (Exchange answering 409 after making one, so
 *     the app wrote another: seen for real on 2026-12-10) come out too, known by the copy's own
 *     words; the copy the app keeps, meetings sent for others and anything else of theirs stay;
 *   - at most 20 clean-ups a run, longest waiting first, the rest on the next;
 *   - someone made a Board Viewer (no calendar) loses all of it, past events' and their own dates' too,
 *     a meeting sent from their Outlook is handed to the next sender, and only then is their Microsoft
 *     sign-in dropped; while the next sender's Outlook can't send it (or can't host its Teams call),
 *     theirs stays and nobody is told it's called off;
 *   - one due at a time a migration wrote (finer than a millisecond) is marked done like any other;
 *   - the calendar_sweep migration queues one for exactly the people who chose "None for me",
 *     and calendar_sweep_strays one for everyone the app may have written copies for.
 * Against a throwaway database and a fake Graph kept in memory: any other network call fails
 * the check, so nothing leaves this computer.
 *
 *   DATABASE_URL=<throwaway db> npx tsx scripts/outlook-sweep-check.ts --db <its name>
 *
 * --db must repeat the database's name, on localhost, so this can't be pointed at a real one by
 * accident. Exits non-zero on the first failed check.
 */
import { readFileSync } from "node:fs";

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
const { runQueue, useGraphForTests, EXTENSION } = await import("../src/services/outlookSync.js");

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
  isCancelled: boolean;
  isOnlineMeeting: boolean;
  attendees: unknown[];
  bodyPreview: string;
  extensions: Ext[];
};
const calendars = new Map<string, Map<string, Item>>();
const calendarOf = (userId: string) => {
  if (!calendars.has(userId)) calendars.set(userId, new Map());
  return calendars.get(userId)!;
};
const calls: { userId: string; method: string; path: string }[] = [];
let n = 0;
/** Exchange answering 400 to the createdDateTime filter, or 500 to any list, for these people. */
const refuseDateFilter = new Set<string>();
const failLists = new Set<string>();
/** Whose Outlook can't take a new event just now. */
const failSends = new Set<string>();
/** Whose calendar can host Teams meetings, and who has no calendar here at all. */
const canHostTeams = new Set<string>();
const noCalendar = new Set<string>();
/** Items per page the fake hands back, whatever $top asks, so paging is exercised. */
const PAGE = 3;

const OUR_BODY = "Open it in Lantern Forms for the details.From the Lantern Forms calendar. Changes made in Outlook aren't kept; change it in Lantern Forms.";
function put(userId: string, it: Partial<Item> & { subject: string }): Item {
  n++;
  const item: Item = {
    id: `item-${n}`,
    createdDateTime: "2026-11-15T12:00:00Z",
    isOrganizer: true,
    isCancelled: false,
    isOnlineMeeting: false,
    attendees: [],
    bodyPreview: "",
    extensions: [],
    ...it,
  };
  calendarOf(userId).set(item.id, item);
  return item;
}
const tag = (calendarEventId: string, kind?: "meeting" | "copy"): Ext[] => [{ extensionName: EXTENSION, calendarEventId, ...(kind ? { kind } : {}) }];
const shown = (it: Item) => ({ ...it, extensions: it.extensions.map((e) => ({ id: EXT_ID, ...e })) });
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const fakeGraph = (async (input: string | URL | Request, init?: RequestInit) => {
  const href = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const userId = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer token-", "");
  const u = new URL(href);
  if (u.origin !== "https://graph.microsoft.com" || !u.pathname.startsWith("/v1.0/me/")) throw new Error(`Unexpected network call: ${method} ${href}`);
  const path = u.pathname.slice("/v1.0/me".length);
  calls.push({ userId, method, path: `${path}${u.search}` });
  const cal = calendarOf(userId);
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  let m: RegExpExecArray | null;

  if (method === "GET" && path === "/events") {
    if (failLists.has(userId)) return json(500, { error: { message: "Something went wrong" } });
    const filter = u.searchParams.get("$filter");
    const expand = u.searchParams.get("$expand") ?? "";
    if (!expand.includes(`id eq '${EXT_ID}'`)) return json(400, { error: { message: `Unexpected list query: ${u.search}` } });
    let since = "";
    // What's on a day, asked before a meeting is sent: nothing here has a time, so nothing is.
    if (filter?.startsWith("start/dateTime ge ")) return json(200, { value: [] });
    if (filter !== null) {
      const f = /^createdDateTime ge (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(filter);
      if (!f) return json(400, { error: { message: `Unexpected filter: ${filter}` } });
      if (refuseDateFilter.has(userId)) return json(400, { error: { code: "ErrorInvalidProperty", message: "The property 'createdDateTime' does not support filtering." } });
      since = f[1];
    }
    const all = [...cal.values()].filter((x) => x.createdDateTime >= since);
    const skip = Number(u.searchParams.get("$skip") ?? 0);
    const value = all.slice(skip, skip + PAGE).map(shown);
    const next = new URL(href);
    next.searchParams.set("$skip", String(skip + PAGE));
    return json(200, { value, ...(skip + PAGE < all.length ? { "@odata.nextLink": next.toString() } : {}) });
  }
  if (method === "GET" && path === "/calendar") {
    return noCalendar.has(userId) ? json(404, { error: { message: "The mailbox is either inactive, soft-deleted, or is hosted on-premise." } }) : json(200, { allowedOnlineMeetingProviders: canHostTeams.has(userId) ? ["teamsForBusiness"] : [] });
  }
  if (method === "POST" && path === "/events") {
    if (failSends.has(userId)) return json(503, { error: { message: "Try again later" } });
    const it = put(userId, { subject: body.subject, attendees: body.attendees ?? [], extensions: (body.extensions ?? []).map((e: Ext) => ({ extensionName: e.extensionName, calendarEventId: e.calendarEventId, kind: e.kind })) });
    return json(201, shown(it));
  }
  if (method === "POST" && (m = /^\/events\/([^/]+)\/cancel$/.exec(path))) return json(cal.delete(decodeURIComponent(m[1])) ? 202 : 404, {});
  if ((m = /^\/events\/([^/]+)$/.exec(path))) {
    const it = cal.get(decodeURIComponent(m[1]));
    if (!it) return json(404, { error: { message: "Not found" } });
    if (method === "GET") return json(200, { id: it.id, extensions: u.searchParams.get("$expand")?.includes(EXT_ID) ? shown(it).extensions : undefined });
    if (method === "PATCH") {
      Object.assign(it, { subject: body.subject ?? it.subject });
      return json(200, shown(it));
    }
    if (method === "DELETE") {
      cal.delete(it.id);
      return json(204);
    }
  }
  throw new Error(`Unexpected Graph call: ${method} ${href}`);
}) as typeof fetch;

/** Who has a Microsoft sign-in the app can use. */
const signedIn = new Set<string>();
useGraphForTests(fakeGraph, async (userId) => (signedIn.has(userId) ? `token-${userId}` : null));

// ── The people, a site, the events ──────────────────────────────────────────

const stamp = Date.now().toString(36);
const site = await prisma.site.create({ data: { code: `sweep-${stamp}`, name: `Sweep Hall ${stamp}` } });
const person = (name: string, data: Record<string, unknown> = {}) =>
  prisma.user.create({ data: { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${stamp}@example.org`, roleKey: "admin", status: "active", calendarSyncSetAt: new Date(), ...data } });
// Turned it off ("None for me"): nothing followed. Signed in with Microsoft.
const mike = await person("Mike Off");
// Still follows the site.
const pat = await person("Pat Following", { calendarFollows: { create: { siteId: site.id } } });
// Turned it off, but signed out of Microsoft.
const nora = await person("Nora Signed Out");
// Never answered the popup: the migration leaves them be.
const una = await person("Una Unasked", { calendarSyncSetAt: null });
signedIn.add(mike.id);
signedIn.add(pat.id);

const event = (title: string, date: string, data: Record<string, unknown> = {}) =>
  prisma.calendarEvent.create({
    data: {
      title, allSites: false, startDate: date, startTime: "10:00", endDate: date, endTime: "11:00",
      firstDate: date, lastDate: date, createdByName: "Someone", sites: { create: { siteId: site.id } },
      // Sent to Outlook long ago: only what a test marks is re-sent.
      outlookDirty: false, ...data,
    },
  });
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const past = await event("Coffee & Talk (last month)", "2026-11-10");
const pastLost = await event("Arts & Crafts (last month)", "2026-11-12");
const upcoming = await event("Games Galore", inDays(7));
const weekly = await event("Weekly huddle", inDays(-30), { recurrence: JSON.stringify({ freq: "weekly", interval: 1, weekdays: [1], end: { kind: "never" } }), lastDate: null });

/** A quiet copy in someone's calendar, tracked by the app (CalendarCopy) or not (lost track of). */
async function copy(userId: string, ev: { id: string; title: string }, tracked: boolean, kind: "copy" | undefined = "copy") {
  const it = put(userId, { subject: ev.title, bodyPreview: OUR_BODY, extensions: tag(ev.id, kind) });
  if (tracked) await prisma.calendarCopy.create({ data: { eventId: ev.id, userId, mailbox: "x@example.org", outlookEventId: it.id, hash: "h" } });
  return it;
}

// Mike's calendar, as "None for me" left it.
const m = {
  pastCopy: await copy(mike.id, past, true),
  pastLost: await copy(mike.id, pastLost, false),
  upcomingCopy: await copy(mike.id, upcoming, true),
  upcomingLost: await copy(mike.id, upcoming, false),
  weeklyCopy: await copy(mike.id, weekly, true),
  legacyCopy: await copy(mike.id, past, false, undefined),
  meetingHeSent: put(mike.id, { subject: "Audit walkthrough", isOnlineMeeting: true, attendees: [{}], bodyPreview: OUR_BODY, extensions: tag("evt-he-sent", "meeting") }),
  legacyMeetingHeSent: put(mike.id, { subject: "Budget huddle", attendees: [{}], bodyPreview: OUR_BODY, extensions: tag("evt-he-sent-2") }),
  cancelledInvite: put(mike.id, { subject: "Canceled: FY27 RD1 Internal Audit - Leeward", isOrganizer: false, isCancelled: true, bodyPreview: OUR_BODY }),
  cancelledByRemoval: put(mike.id, { subject: "Canceled: Staff meeting", isOrganizer: false, isCancelled: true, bodyPreview: "Removed from the Lantern Forms calendar. Join the Teams meeting Open it in Lantern Forms for the details." }),
  cancelledTaggedInvite: put(mike.id, { subject: "Canceled: Weekly huddle", isOrganizer: false, isCancelled: true, bodyPreview: "", extensions: tag(weekly.id, "meeting") }),
  inviteStillOn: put(mike.id, { subject: "Board meeting", isOrganizer: false, bodyPreview: OUR_BODY }),
  someoneElsesCancelled: put(mike.id, { subject: "Canceled: Lunch with the auditors", isOrganizer: false, isCancelled: true, bodyPreview: "Sorry, need to move this." }),
  ownAppointment: put(mike.id, { subject: "Dentist", bodyPreview: "Bring the insurance card" }),
  oldOwnAppointment: put(mike.id, { subject: "Before the app", createdDateTime: "2026-06-01T09:00:00Z" }),
};
// Pat's: still following the site.
const p = {
  pastCopy: await copy(pat.id, past, true),
  upcomingCopy: await copy(pat.id, upcoming, true),
  lost: await copy(pat.id, upcoming, false),
  cancelledInvite: put(pat.id, { subject: "Canceled: Coffee & Talk", isOrganizer: false, isCancelled: true, bodyPreview: OUR_BODY }),
};
// Nora's: one copy she shouldn't have.
const noraCopy = await copy(nora.id, past, true);

// Copies the app wrote that never got its tag, as Outlook's preview has them (read from a real one on 2026-12-10).
const COPY_PREVIEW = "Open it in Lantern Forms for the details.\r\n\r\nFrom the Lantern Forms calendar. Changes made in Outlook aren't kept; change it in Lantern Forms.";
const s = {
  mikesStray: put(mike.id, { subject: "FY27 RD1 Internal Audit - Audubon", bodyPreview: COPY_PREVIEW }),
  mikesTeamsStray: put(mike.id, { subject: "Case review", bodyPreview: `Join the Teams meeting\r\n\r\n${COPY_PREVIEW}` }),
  // One the app tracks that lost its tag, of a past event he wouldn't get now.
  mikesUntaggedTracked: put(mike.id, { subject: pastLost.title, bodyPreview: COPY_PREVIEW }),
  mikesUntaggedMeeting: put(mike.id, { subject: "Audit walkthrough (sent, no tag)", attendees: [{}], bodyPreview: COPY_PREVIEW }),
  mikesUntaggedTeams: put(mike.id, { subject: "Teams huddle (sent, no tag)", isOnlineMeeting: true, bodyPreview: COPY_PREVIEW }),
  inviteWithCopyWords: put(mike.id, { subject: "Someone's invite quoting it", isOrganizer: false, bodyPreview: COPY_PREVIEW }),
  cancelledWithCopyWords: put(mike.id, { subject: "Cancelled appointment", isCancelled: true, bodyPreview: COPY_PREVIEW }),
  ownNoteQuotingIt: put(mike.id, { subject: "Notes", bodyPreview: "From the Lantern Forms calendar. Changes made in Outlook aren't kept; change it in Lantern Forms." }),
  patsStray: put(pat.id, { subject: upcoming.title, bodyPreview: COPY_PREVIEW }),
  // Pat's copy of the ongoing series, tracked, that lost its tag: still the one the app keeps.
  patsUntaggedTracked: put(pat.id, { subject: weekly.title, bodyPreview: COPY_PREVIEW }),
};
await prisma.calendarCopy.create({ data: { eventId: pastLost.id, userId: mike.id, mailbox: "x@example.org", outlookEventId: s.mikesUntaggedTracked.id, hash: "h" } });
await prisma.calendarCopy.create({ data: { eventId: weekly.id, userId: pat.id, mailbox: "x@example.org", outlookEventId: s.patsUntaggedTracked.id, hash: "h" } });

const has = (userId: string, it: Item) => calendarOf(userId).has(it.id);
const sweepAt = async (userId: string) => (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { calendarSweepAt: true } })).calendarSweepAt;
const due = (userIds: string[], at = new Date(Date.now() - 1000)) => prisma.user.updateMany({ where: { id: { in: userIds } }, data: { calendarSweepAt: at } });
const lists = (userId: string) => calls.filter((c) => c.userId === userId && c.method === "GET" && c.path.startsWith("/events?"));
const filterOf = (c: { path: string }) => new URL(`https://graph.microsoft.com${c.path}`).searchParams.get("$filter");

// ── 0. The migration queues a clean-up for those who chose "None for me" ───

const sql = readFileSync(new URL("../prisma/migrations/20261207180000_calendar_sweep/migration.sql", import.meta.url), "utf8");
const exec = /EXEC\('(.*)'\);/.exec(sql)?.[1]?.replace(/''/g, "'");
check(exec, "the migration has its UPDATE");
await prisma.user.updateMany({ where: { id: { in: [mike.id, pat.id, nora.id, una.id] } }, data: { calendarSweepAt: null } });
await prisma.$executeRawUnsafe(exec);
check((await sweepAt(mike.id)) && (await sweepAt(nora.id)), "it queues one for people who turned it off");
check(!(await sweepAt(pat.id)) && !(await sweepAt(una.id)), "not for someone still following, nor someone never asked");
await prisma.user.updateMany({ where: { id: { in: [mike.id, pat.id, nora.id, una.id] } }, data: { calendarSweepAt: null } });

// The calendar_sweep_strays migration: one for everyone who answered, or has copies the app wrote.
const strays = readFileSync(new URL("../prisma/migrations/20261210180000_calendar_sweep_strays/migration.sql", import.meta.url), "utf8");
const update = /(UPDATE u SET[\s\S]*?);\s*COMMIT/.exec(strays)?.[1];
check(update, "the strays migration has its UPDATE");
await prisma.$executeRawUnsafe(update);
check((await sweepAt(mike.id)) && (await sweepAt(pat.id)) && (await sweepAt(nora.id)), "it queues one for everyone who answered, following or not");
check(!(await sweepAt(una.id)), "not for someone never asked who has no copies");
await prisma.user.updateMany({ where: { id: { in: [mike.id, pat.id, nora.id, una.id] } }, data: { calendarSweepAt: null } });
const unasCopy = await prisma.calendarCopy.create({ data: { eventId: past.id, userId: una.id, mailbox: "x@example.org", outlookEventId: "una-item", hash: "h" } });
await prisma.$executeRawUnsafe(update);
check(await sweepAt(una.id), "but for someone never asked who has a copy the app wrote");
await prisma.calendarCopy.delete({ where: { id: unasCopy.id } });
await prisma.user.updateMany({ where: { id: { in: [mike.id, pat.id, nora.id, una.id] } }, data: { calendarSweepAt: null } });

// ── 1. Not due yet: the popup's save re-sends events first, nothing swept ──

await due([mike.id], new Date(Date.now() + 2 * 60_000));
await prisma.calendarEvent.update({ where: { id: upcoming.id }, data: { outlookDirty: true } });
await runQueue();
check(
  !(await prisma.calendarCopy.findFirst({ where: { userId: mike.id, eventId: upcoming.id } })) &&
    (await prisma.calendarOutlookTrash.count({ where: { ownerId: mike.id, outlookEventId: m.upcomingCopy.id } })) === 1,
  "the upcoming event's re-send lets go of his tracked copy, to be deleted on the next pass (as before)"
);
check(has(mike.id, m.pastCopy) && has(mike.id, m.cancelledInvite) && has(mike.id, m.upcomingLost), "nothing else is touched before the clean-up is due");
check(Boolean(await sweepAt(mike.id)), "and it's still waiting");

// ── 2. Due: Mike's Outlook is cleaned up ───────────────────────────────────

await due([mike.id]);
await runQueue();
check(!(await sweepAt(mike.id)), "done, nothing left due");
check(!has(mike.id, m.upcomingCopy), "the upcoming event's copy is gone");
check(!has(mike.id, m.pastCopy), "a past event's copy he wouldn't get now comes out");
check(!(await prisma.calendarCopy.findFirst({ where: { userId: mike.id, eventId: past.id } })), "and the app forgets it");
check(!has(mike.id, m.pastLost) && !has(mike.id, m.upcomingLost), "copies the app lost track of come out, past and upcoming");
check(!has(mike.id, m.legacyCopy), "a copy tagged before kinds were comes out");
check(has(mike.id, m.weeklyCopy), "an ongoing series' tracked copy is left to the event's own re-send");
check(!has(mike.id, m.cancelledInvite) && !has(mike.id, m.cancelledByRemoval) && !has(mike.id, m.cancelledTaggedInvite), "the app's cancelled invites come out");
check(has(mike.id, m.meetingHeSent) && has(mike.id, m.legacyMeetingHeSent), "meetings he sent for others stay (removing one would call it off)");
check(has(mike.id, m.inviteStillOn), "an invite that wasn't cancelled stays");
check(has(mike.id, m.someoneElsesCancelled) && has(mike.id, m.ownAppointment) && has(mike.id, m.oldOwnAppointment), "his own things stay, cancelled or not");
check(!has(mike.id, s.mikesStray) && !has(mike.id, s.mikesTeamsStray), "copies the app wrote that never got its tag come out (a Teams event's too)");
check(
  !has(mike.id, s.mikesUntaggedTracked) && !(await prisma.calendarCopy.findFirst({ where: { userId: mike.id, eventId: pastLost.id } })),
  "a tracked copy that lost its tag, of an event he wouldn't get now, comes out and is forgotten"
);
check(has(mike.id, s.mikesUntaggedMeeting) && has(mike.id, s.mikesUntaggedTeams), "meetings he sent in the app's words but without its tag stay");
check(has(mike.id, s.inviteWithCopyWords) && has(mike.id, s.cancelledWithCopyWords), "an invite to him and a cancelled item in the copy's words stay");
check(has(mike.id, s.ownNoteQuotingIt), "his own item with only part of the copy's words stays");
const mikeLists = lists(mike.id);
check(mikeLists.length > 1 && mikeLists.every((c) => filterOf(c) === "createdDateTime ge 2026-10-01T00:00:00Z"), "it looks only since the app began writing, page by page");
check(!calls.some((c) => c.userId === mike.id && c.method === "DELETE" && [m.meetingHeSent, m.inviteStillOn, m.ownAppointment].some((x) => c.path === `/events/${x.id}`)), "no delete was even tried on what stays");

// ── 3. Someone still following: keeps their copies, loses only lost ones ──

await due([pat.id]);
refuseDateFilter.add(pat.id);
await runQueue();
check(!(await sweepAt(pat.id)), "Pat's clean-up is done");
check(has(pat.id, p.pastCopy) && has(pat.id, p.upcomingCopy), "copies of events Pat still gets stay, past ones included");
check(!has(pat.id, p.lost) && !has(pat.id, p.cancelledInvite), "a lost copy and a cancelled invite come out");
check(!has(pat.id, s.patsStray), "an untagged copy beside the one the app keeps comes out");
check(has(pat.id, s.patsUntaggedTracked), "the copy the app tracks stays though it lost its tag (the event's next send tags it again)");
const patLists = lists(pat.id);
check(patLists.some((c) => filterOf(c) !== null) && patLists.some((c) => filterOf(c) === null), "Exchange refusing the date filter: the whole calendar is looked through instead");

// ── 4. No sign-in: waits for one; a failure is tried again later ───────────

await due([nora.id]);
let r = await runQueue();
check(Boolean(await sweepAt(nora.id)) && has(nora.id, noraCopy) && r.waiting >= 1, "without her sign-in Nora's clean-up waits");
signedIn.add(nora.id);
failLists.add(nora.id);
r = await runQueue();
const later = await sweepAt(nora.id);
check(r.failed >= 1 && later && later.getTime() > Date.now() + 50 * 60_000, "a clean-up that fails is put off an hour");
check(has(nora.id, noraCopy), "and nothing was deleted");
failLists.delete(nora.id);
await due([nora.id]);
await runQueue();
check(!(await sweepAt(nora.id)) && !has(nora.id, noraCopy), "once she can be reached, it's done");

// ── 5. Asked for again while running: not lost ─────────────────────────────

await due([mike.id]);
const resaved = new Date(Date.now() + 2 * 60_000);
const before = calls.length;
// The popup saved again between the queue reading who's due and finishing: simulated by
// changing it after the run reads it, via the first Graph call of Mike's clean-up.
let bumped = false;
const realFetch = fakeGraph;
useGraphForTests(
  (async (input: string | URL | Request, init?: RequestInit) => {
    if (!bumped && String((init?.headers as Record<string, string>)?.Authorization ?? "").endsWith(mike.id)) {
      bumped = true;
      await prisma.user.update({ where: { id: mike.id }, data: { calendarSweepAt: resaved } });
    }
    return realFetch(input, init);
  }) as typeof fetch,
  async (userId) => (signedIn.has(userId) ? `token-${userId}` : null)
);
await runQueue();
check(calls.length > before && (await sweepAt(mike.id))?.getTime() === resaved.getTime(), "a save during a clean-up keeps the next one due");

// ── 6. A crowd due at once: 20 a run, longest waiting first ─────────────────

useGraphForTests(fakeGraph, async (userId) => (signedIn.has(userId) ? `token-${userId}` : null));
const crowd = [];
for (let i = 0; i < 22; i++) crowd.push(await person(`Crowd ${i}`, { calendarSyncSetAt: null }));
for (const [i, c] of crowd.entries()) {
  signedIn.add(c.id);
  await due([c.id], new Date(Date.now() - (crowd.length - i) * 1000));
}
await runQueue();
const stillDue = [];
for (const c of crowd) if (await sweepAt(c.id)) stillDue.push(c.id);
check(stillDue.length === 2 && stillDue.includes(crowd[20].id) && stillDue.includes(crowd[21].id), "22 due at once: the 20 waiting longest are done in one run");
await runQueue();
let left = 0;
for (const c of crowd) if (await sweepAt(c.id)) left++;
check(left === 0, "the other 2 on the next");

// ── 7. Due times a migration wrote (SYSUTCDATETIME: seven decimals, read back with three) ──

// Before 2026-12-21 none of these was ever marked done: the 20 longest waiting were cleaned up again
// every minute, all day, and nobody after them ever was.
const ids = crowd.map((c) => `'${c.id}'`).join(",");
await prisma.$executeRawUnsafe(`UPDATE [dbo].[User] SET [calendarSweepAt] = DATEADD(nanosecond, 456700, CAST('2026-12-10T18:00:00.123' AS DATETIME2)) WHERE [id] IN (${ids})`);
const [{ n: fine }] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*) AS n FROM [dbo].[User] WHERE [id] IN (${ids}) AND DATEPART(nanosecond, [calendarSweepAt]) % 1000000 <> 0`);
check(Number(fine) === crowd.length, "22 due at times finer than a millisecond");
const countDue = async () => {
  let n = 0;
  for (const c of crowd) if (await sweepAt(c.id)) n++;
  return n;
};
failLists.add(crowd[0].id);
r = await runQueue();
const putOff = await sweepAt(crowd[0].id);
check(r.failed >= 1 && putOff && putOff.getTime() > Date.now() + 50 * 60_000, "one that fails is put off an hour");
check((await countDue()) === 3, "the first 20 are off the list after one run (19 done, one put off)");
failLists.delete(crowd[0].id);
await runQueue();
check((await countDue()) === 1, "the other 2 on the next, leaving only the one put off");
const looks = calls.length;
await runQueue();
check(!calls.slice(looks).some((c) => crowd.some((x) => x.id === c.userId)), "and nobody is cleaned up a second time");

// ── Someone becomes a Board Viewer ──────────────────────────────────────────

const { takeEverythingOff, afterTakingOff } = await import("../src/services/summaryOnly.js");
const { leftInOutlook } = await import("../src/services/outlookSync.js");
const token = (userId: string) => prisma.userGraphToken.create({ data: { userId, refreshToken: "x", scopes: "Calendars.ReadWrite" } });
const holds = async (userId: string) => (await prisma.userGraphToken.count({ where: { userId } })) > 0;
const bea = await person("Bea Board", { calendarFollows: { create: { siteId: site.id } } });
const hana = await person("Hana Host", { calendarFollows: { create: { siteId: site.id } }, calendarEmailOther: true });
const quietly = await person("Quinn Quiet", { calendarSyncSetAt: null });
for (const u of [bea, hana, quietly]) {
  signedIn.add(u.id);
  await token(u.id);
}
// A meeting Bea sent that Hana also changed, one only Bea ever touched, and her own date from a form.
const shared = await event("Open house", inDays(9), { createdById: hana.id, updatedById: bea.id, outlookOrganizerId: bea.id });
const only = await event("Bea's walkthrough", inDays(10), { createdById: bea.id, updatedById: bea.id, outlookOrganizerId: bea.id });
const ownDate = await event("A client's appointment", inDays(-5), { privateToId: bea.id });
const b = {
  past: await copy(bea.id, past, true),
  upcoming: await copy(bea.id, upcoming, true),
  ownDate: await copy(bea.id, ownDate, true),
  cancelled: put(bea.id, { subject: "Canceled: Staff meeting", isOrganizer: false, isCancelled: true, bodyPreview: OUR_BODY }),
  shared: put(bea.id, { subject: shared.title, attendees: [{}], bodyPreview: OUR_BODY, extensions: tag(shared.id, "meeting") }),
  only: put(bea.id, { subject: only.title, attendees: [{}], bodyPreview: OUR_BODY, extensions: tag(only.id, "meeting") }),
  dentist: put(bea.id, { subject: "Dentist" }),
};
await prisma.calendarEvent.update({ where: { id: shared.id }, data: { outlookEventId: b.shared.id } });
await prisma.calendarEvent.update({ where: { id: only.id }, data: { outlookEventId: b.only.id } });
const becomes = async (u: { id: string }) => {
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: u.id }, data: { roleKey: "board_viewer" } });
    await takeEverythingOff(tx, u.id);
  });
  await afterTakingOff(u.id);
  // What markUpcomingDirty does, for these events only.
  await prisma.calendarEvent.updateMany({ where: { id: { in: [upcoming.id, weekly.id, shared.id, only.id] } }, data: { outlookDirty: true } });
};
await becomes(quietly);
check(!(await holds(quietly.id)), "a new Board Viewer with nothing of the app's in Outlook: their sign-in is dropped at once");
await becomes(bea);
check((await holds(bea.id)) && (await sweepAt(bea.id)), "one with events there keeps it for now, with a clean-up due");
await due([bea.id]);
await runQueue();
await runQueue();
check(!has(bea.id, b.past) && !has(bea.id, b.upcoming) && !has(bea.id, b.ownDate) && !has(bea.id, b.cancelled), "the site's events come out of their Outlook: past, upcoming, their own dates, cancelled invites");
check(has(bea.id, b.dentist), "their own appointments stay");
const handed = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: shared.id } });
check(!has(bea.id, b.shared) && handed.outlookOrganizerId !== bea.id, "a meeting sent from their Outlook is handed to the next sender, and theirs called off");
check(has(bea.id, b.only) && (await holds(bea.id)), "one nobody else can send stays, with the sign-in, so changes still reach its people");
await prisma.calendarEvent.update({ where: { id: only.id }, data: { updatedById: hana.id, outlookDirty: true } });
await runQueue();
await runQueue();
check(!has(bea.id, b.only) && !(await holds(bea.id)) && !(await leftInOutlook(bea.id)), "until someone else changes it: then it goes too, and the sign-in is dropped");
check(await holds(hana.id), "nobody else's sign-in is");

// The next sender's Outlook is down, then lets them in no more, then is back.
const bo = await person("Bo Board", { calendarFollows: { create: { siteId: site.id } } });
const ivy = await person("Ivy Invited", { calendarFollows: { create: { siteId: site.id } }, calendarEmailOther: true });
signedIn.add(bo.id);
await token(bo.id);
const held = await event("Fire drill", inDays(11), { createdById: hana.id, updatedById: hana.id, outlookOrganizerId: bo.id });
const his = put(bo.id, { subject: held.title, attendees: [{}], bodyPreview: OUR_BODY, extensions: tag(held.id, "meeting") });
await prisma.calendarEvent.update({ where: { id: held.id }, data: { outlookEventId: his.id } });
const heldNow = () => prisma.calendarEvent.findUniqueOrThrow({ where: { id: held.id } });
const boBecomes = async () => {
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: bo.id }, data: { roleKey: "board_viewer" } });
    await takeEverythingOff(tx, bo.id);
  });
  await afterTakingOff(bo.id);
  await prisma.calendarEvent.update({ where: { id: held.id }, data: { outlookDirty: true } });
};
failSends.add(hana.id);
await boBecomes();
await due([bo.id]);
await runQueue();
await runQueue();
let after = await heldNow();
check(has(bo.id, his) && after.outlookEventId === his.id && after.outlookOrganizerId === bo.id && after.outlookDirty && (await holds(bo.id)), "the next sender's Outlook is down: the meeting stays where it is, nobody is told it's off, and it's tried again");
check(!(await prisma.calendarOutlookTrash.count({ where: { ownerId: bo.id } })), "and nothing is waiting to call it off");
signedIn.delete(hana.id);
await runQueue();
await runQueue();
check(has(bo.id, his) && (await holds(bo.id)), "the next sender has no working sign-in any more: it stays too");
const nell = await person("Nell Nocalendar");
signedIn.add(nell.id);
noCalendar.add(nell.id);
await prisma.calendarEvent.update({ where: { id: held.id }, data: { title: "Fire drill, moved", createdById: nell.id, updatedById: nell.id, outlookDirty: true } });
await runQueue();
after = await heldNow();
check(calendarOf(bo.id).get(his.id)?.subject === "Fire drill, moved" && after.outlookOrganizerId === bo.id && !after.outlookDirty, "or no calendar here: changes go on reaching people from the old one");
failSends.delete(hana.id);
signedIn.add(hana.id);
await prisma.calendarEvent.update({ where: { id: held.id }, data: { updatedById: hana.id, outlookDirty: true } });
const from = calls.length;
await runQueue();
await runQueue();
after = await heldNow();
const sentAt = calls.findIndex((c, i) => i >= from && c.userId === hana.id && c.method === "POST" && c.path === "/events");
const offAt = calls.findIndex((c, i) => i >= from && c.userId === bo.id && c.path.endsWith("/cancel"));
check(after.outlookOrganizerId === hana.id && !has(bo.id, his) && sentAt >= 0 && offAt > sentAt, "once they can send it: the new one goes first, then the old one is called off");
check(!(await holds(bo.id)), "and only then is the sign-in dropped");

// Teams, a next sender with no calendar here, and an old meeting Outlook has lost the app's tag of.
const tia = await person("Tia Teams", { calendarFollows: { create: { siteId: site.id } } });
const abe = await person("Abe Board");
for (const u of [tia, abe]) {
  signedIn.add(u.id);
  await token(u.id);
}
canHostTeams.add(tia.id);
canHostTeams.add(abe.id);
const call = await event("Budget call", inDays(12), { createdById: hana.id, updatedById: hana.id, outlookOrganizerId: abe.id, teamsMeeting: true, teamsJoinUrl: "https://teams.example/abe" });
const abes = put(abe.id, { subject: call.title, attendees: [{}], isOnlineMeeting: true, bodyPreview: OUR_BODY });
await prisma.calendarEvent.update({ where: { id: call.id }, data: { outlookEventId: abes.id, outlookDirty: true } });
await prisma.user.update({ where: { id: abe.id }, data: { roleKey: "board_viewer" } });
await prisma.user.update({ where: { id: ivy.id }, data: { calendarEmailTeams: true } });
const callNow = () => prisma.calendarEvent.findUniqueOrThrow({ where: { id: call.id } });
await runQueue();
await runQueue();
let c = await callNow();
check(has(abe.id, abes) && c.outlookOrganizerId === abe.id && c.teamsJoinUrl === "https://teams.example/abe", "a Teams meeting isn't handed to someone who can't host one: it stays, with its link");
await prisma.calendarEvent.update({ where: { id: call.id }, data: { createdById: tia.id, outlookDirty: true } });
abes.extensions = [];
await runQueue();
await runQueue();
c = await callNow();
check(c.outlookOrganizerId === tia.id && !has(abe.id, abes), "it goes to the next one who can, and the old one is called off even without the app's tag");
await prisma.calendarEvent.deleteMany({ where: { id: call.id } });
await prisma.user.deleteMany({ where: { id: { in: [tia.id, abe.id] } } });
await prisma.calendarEvent.deleteMany({ where: { id: { in: [shared.id, only.id, ownDate.id, held.id] } } });
await prisma.user.deleteMany({ where: { id: { in: [bea.id, bo.id, ivy.id, nell.id, hana.id, quietly.id] } } });

// ── Clean up ────────────────────────────────────────────────────────────────

await prisma.calendarEvent.deleteMany({ where: { id: { in: [past.id, pastLost.id, upcoming.id, weekly.id] } } });
await prisma.user.deleteMany({ where: { id: { in: [mike.id, pat.id, nora.id, una.id, ...crowd.map((c) => c.id)] } } });
await prisma.site.delete({ where: { id: site.id } });
await prisma.$disconnect();
console.log(`\nAll ${passed} checks passed.`);
// The queue may have set itself to come round again (kick): nothing's left for it here.
process.exit(0);
