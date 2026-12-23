import crypto from "node:crypto";
import { prisma } from "../prisma.js";
import { appBaseUrl, env, ssoConfigured } from "../env.js";
import { SUMMARY_ONLY_ROLE_KEYS, roleFor } from "./permissions.js";
import { NoGraphToken, dropGraphToken, graphAccessTokenFor, graphTokensEnabled, useTokensForTests, withGraphToken } from "./graphTokens.js";
import { graphToken as appGraphToken } from "./mailer.js";
import { addDays, toGraphRecurrence, type Recurrence } from "../calendar/recurrence.js";
import { isStaffDomain } from "../auth/entra.js";

/**
 * The calendar in people's own Outlook.
 *
 * Everyone who asked for an event's sites in the calendar's "Add to my Outlook"
 * popup (User.calendarSyncEverySite, CalendarFollow) gets it in their own
 * calendar, in the way they chose there (and a code form's event can also
 * invite people by name, CalendarEvent.invitees: they always get the invite):
 *   - as an invite: they're an attendee of a meeting in the organizer's
 *     calendar, and Exchange emails them the invite;
 *   - or quietly: a copy is written straight into their own calendar
 *     (CalendarCopy), no email, with their reminder and free/busy choices.
 *
 * People's calendars are never written with the app's own access. Everything
 * there is written with one person's own delegated Microsoft sign-in (Calendars.ReadWrite, kept by
 * services/graphTokens.ts), into that person's own calendar:
 *   - The organizer is whoever last changed the event when its meeting is first
 *     sent (or who made it). The meeting lives in their calendar and stays
 *     there; later changes are written with their sign-in.
 *   - A quiet copy is written with its owner's sign-in. Someone with no sign-in
 *     to use (never signed in with Microsoft, or signed out) is invited instead;
 *     a copy they already have stays, and catches up when they sign in again.
 *   - When a meeting's organizer has signed out, the next person to change the
 *     event sends a new one, and the old one is cancelled when the organizer
 *     signs in again (CalendarOutlookTrash).
 * Every item the app makes carries an open extension (EXTENSION), and nothing
 * without it is ever changed or deleted: the app only touches its own events.
 * (Three exceptions: an organizer's meeting whose id the app has from its own
 * send to that calendar, which has lost the tag, is tagged again and kept; a
 * clean-up removes an invite of the app's that was cancelled, known by its words;
 * and an organizer's meeting that never got the tag is known by what the app wrote
 * in it, sentWithoutTag.)
 *
 * One event, one meeting: before a meeting is sent, the organizer's calendar is
 * looked through for any the app already sent for it. A send can fail on its way
 * back (a timeout, Exchange answering 409) after Exchange made the meeting and
 * emailed everyone; that one is carried on with, and any extra is called off,
 * rather than everyone getting a second meeting with a different Teams link.
 * The meeting a 409 leaves behind has no tag (Exchange made it, then failed
 * while saving the rest), so it's found by its body's link and words instead.
 *
 * Saving the popup also cleans up that person's own Outlook a little later (sweepOutlook,
 * User.calendarSweepAt): the app's copies they don't get any more, past events' included, copies it
 * lost track of, and its invites Exchange left there as "Canceled: ...". Taking someone off a
 * meeting only sends them a cancellation; Outlook keeps it in their calendar until it's removed.
 *
 * Invites and copies carry a link to the event here, and the Teams link,
 * nothing else: no description, no form contents. This app stays the place
 * events are made and changed; Outlook only hears about it (one way).
 *
 * One person's own dates (CalendarEvent.privateToId: a client's next appointment they put on
 * a form) go to that person's Outlook only, always as a quiet copy, whatever sites they follow:
 * never an invite, never a shared mailbox. The copy waits while they have no sign-in to use.
 *
 * Shared mailboxes (OUTLOOK_MAILBOXES, e.g. a team's events calendar) get a
 * copy too, written with the app's own access, which Exchange's RBAC for
 * Applications fences to those mailboxes alone (CalendarMailboxCopy): a feed
 * "all" mailbox gets every event people can see on the calendar, others the
 * events a code form tags with their feed. Unlike personal invites these carry
 * the description, and requests still waiting on approval go in as Tentative,
 * "Needs approval: ...".
 *
 * Writes mark the event `outlookDirty`; a queue in this process sends it a few
 * seconds later (long enough for an Undo to cancel itself out), retries what
 * failed every few minutes, and re-checks every upcoming event's invite list a
 * few times a day, since people's sites change. One backend instance only: two
 * would send the same event twice.
 */

const GRAPH = "https://graph.microsoft.com/v1.0";
const TZ = "Eastern Standard Time";
/** The open extension on every event the app writes (Graph openTypeExtension). */
export const EXTENSION = "org.lanterncommunity.forms";
const EXTENSION_ID = `Microsoft.OutlookServices.OpenTypeExtension.${EXTENSION}`;
/** After a change, wait this long before sending, so quick edits and an Undo go as one. */
const SETTLE_MS = 15_000;
const RETRY_MS = 5 * 60_000;
const RECHECK_MS = 6 * 60 * 60_000;

export const outlookConfigured = () => graphTokensEnabled();
/** Shared mailboxes to keep up to date: OUTLOOK_MAILBOXES, and the app's own Microsoft credentials. */
export const mailboxesConfigured = () => env.outlookMailboxes.length > 0 && (forceConfigured || ssoConfigured);

// ── Talking to Graph (swappable for scripts that test without a tenant) ───

let graphFetch: typeof fetch = (input, init) => fetch(input, init);
let forceConfigured = false;
/** Test scripts: a fake Graph, and who has a sign-in (a token, or null for none). */
export function useGraphForTests(f: typeof fetch, tokens: (userId: string) => Promise<string | null> = async () => "test-token") {
  graphFetch = f;
  useTokensForTests(tokens);
  forceConfigured = true;
}
const configured = () => forceConfigured || outlookConfigured();
/** Anything to send at all: people's calendars, shared mailboxes, or rooms' own calendars. */
const anyConfigured = () => configured() || mailboxesConfigured() || roomCalendarsReadable();

class GraphError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Who a Graph call acts as: a person (user id, their own mailbox), or "mailbox:<address>" (a shared mailbox, as the app). */
const MAILBOX = "mailbox:";
const isMailbox = (who: string) => who.startsWith(MAILBOX);
const mailboxWho = (address: string) => `${MAILBOX}${address}`;

/**
 * Graph on one calendar: a person's own (/me, with their sign-in; throws
 * NoGraphToken if there's none to use), or a shared mailbox's (/users/<address>,
 * with the app's own access).
 */
async function graph<T = any>(who: string, method: string, path: string, body?: unknown): Promise<T | null> {
  const mailbox = isMailbox(who);
  // Test scripts hand out every token, the app's included (useGraphForTests).
  const token = mailbox && !forceConfigured ? await appGraphToken() : await graphAccessTokenFor(who);
  const base = mailbox ? `${GRAPH}/users/${encodeURIComponent(who.slice(MAILBOX.length))}` : `${GRAPH}/me`;
  const res = await graphFetch(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: `outlook.timezone="${TZ}"` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 204 || res.status === 202) return null;
  const text = await res.text();
  if (!res.ok) {
    let message = text.slice(0, 300);
    try {
      message = JSON.parse(text)?.error?.message ?? message;
    } catch {}
    throw new GraphError(res.status, `Outlook answered ${res.status}: ${message}`);
  }
  return text ? (JSON.parse(text) as T) : null;
}

const item = (outlookId: string) => `/events/${encodeURIComponent(outlookId)}`;

/**
 * The tag every event the app writes carries, added when it's made. `kind`: an organizer's
 * meeting, or a copy (a quiet copy, a shared mailbox's). Items tagged before kinds were have none.
 */
const tagOf = (eventId: string, kind: "meeting" | "copy") => ({
  "@odata.type": "microsoft.graph.openTypeExtension", extensionName: EXTENSION, app: "Lantern Forms", calendarEventId: eventId, kind,
});
const tagFor = (eventId: string, kind: "meeting" | "copy") => ({ extensions: [tagOf(eventId, kind)] });

/**
 * Is this item in the person's calendar one the app made? "gone" when it isn't
 * there any more (deleted in Outlook). Anything without the app's extension is
 * "notOurs", and is left alone.
 */
async function ownership(userId: string, outlookId: string): Promise<"ours" | "gone" | "notOurs"> {
  try {
    const found = await graph<{ extensions?: { id: string }[] }>(
      userId,
      "GET",
      `${item(outlookId)}?$select=id&$expand=${encodeURIComponent(`extensions($filter=id eq '${EXTENSION_ID}')`)}`
    );
    return found?.extensions?.length ? "ours" : "notOurs";
  } catch (e) {
    if (e instanceof GraphError && e.status === 404) return "gone";
    throw e;
  }
}

/**
 * Put the app's tag back on an item it made itself (its id came back from the app's own send to
 * this calendar) that has lost it. Best effort: the item is still used either way.
 */
async function retag(userId: string, outlookId: string, eventId: string, kind: "meeting" | "copy") {
  try {
    await graph(userId, "POST", `${item(outlookId)}/extensions`, tagOf(eventId, kind));
  } catch (e) {
    if (e instanceof GraphError && e.status === 409) return; // it's there after all
    console.warn(`[outlook] event ${eventId}: couldn't tag its Outlook item again: ${e instanceof Error ? e.message : String(e)}`);
  }
}

type Tagged = {
  id: string;
  subject?: string | null;
  createdDateTime?: string;
  start?: { dateTime?: string } | null;
  body?: { content?: string } | null;
  isCancelled?: boolean;
  isOrganizer?: boolean;
  isOnlineMeeting?: boolean;
  attendees?: unknown[];
  onlineMeeting?: { joinUrl?: string } | null;
  extensions?: { calendarEventId?: string; kind?: string }[];
};

/** What the app found of an event's meeting in its organizer's Outlook. `tagged`: false for one known only by what the app wrote in it. */
type SentMeeting = { id: string; joinUrl: string | null; tagged: boolean };

/** The line every invite the app writes ends with (bodyHtml). */
const OUR_INVITE_TEXT = "From the Lantern Forms calendar";
/** Exchange's clock and this server's needn't agree to the second. */
const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * Is this untagged item in the organizer's calendar the event's own meeting, as the app sent it?
 * Exchange can answer 409 to a send after it has made the meeting and emailed everyone, and what
 * it leaves has everything the app sent except the tag (seen in December 2026: the weekly review
 * went out twice, two Mondays running). So it's known by the rest: a meeting they organize, made
 * after the event was, at the event's time, whose body has the app's own closing line and its link
 * to the event. That link names the event when a form invites people by name; a calendar event's
 * link only names its day, so there the title has to match too.
 */
function sentWithoutTag(x: Tagged, ev: MeetingRow): boolean {
  if (x.extensions?.length || x.isCancelled || x.isOrganizer === false) return false;
  if (!(x.attendees?.length || x.isOnlineMeeting)) return false;
  return wroteFor(x, ev);
}

/**
 * Is this untagged item in someone's own calendar the quiet copy the app wrote for this event? A
 * copy's write can fail the same way a meeting's send does (Exchange answering 409 after making
 * it, or a timeout), leaving a copy with no tag whose id the app never heard. Known like a meeting
 * (sentWithoutTag), but with nobody invited and no Teams meeting of its own.
 */
function copyWithoutTag(x: Tagged, ev: MeetingRow): boolean {
  if (x.extensions?.length || x.isCancelled || x.isOrganizer === false) return false;
  if (x.attendees?.length || x.isOnlineMeeting) return false;
  return wroteFor(x, ev);
}

/** What the app writes in every invite and copy for this event: its closing line and link, the event's start, after the event was made (and its title, when the link only names the day). */
function wroteFor(x: Tagged, ev: MeetingRow): boolean {
  // Exchange rewraps the HTML it keeps, so a line break can stand where the app wrote a space.
  const html = (x.body?.content ?? "").replace(/\s+/g, " ");
  const link = linkOf(ev);
  if (!html.includes(OUR_INVITE_TEXT) || !(html.includes(esc(link)) || html.includes(link))) return false;
  if ((x.start?.dateTime ?? "").slice(0, 16) !== timesOf(ev).start.dateTime.slice(0, 16)) return false;
  const made = Date.parse(x.createdDateTime ?? "");
  if (Number.isFinite(made) && made < ev.createdAt.getTime() - CLOCK_SLACK_MS) return false;
  const same = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  return namesTheEvent(ev) || same(x.subject) === same(ev.title);
}

type MeetingRow = Parameters<typeof linkOf>[0] &
  Parameters<typeof timesOf>[0] & { id: string; title: string; createdAt: Date };

/**
 * The meetings for this event the app has sent from this person's Outlook, oldest first, around
 * the event's first day: found by the app's tag, or (sentWithoutTag) by what the app wrote in one
 * that never got the tag. More than the one the app knows about means a send failed on its way
 * back (a timeout, Exchange answering 409) after Exchange had already made the meeting and invited
 * everyone, so the app never heard its id. `skip`: the app's own items there that aren't this
 * meeting (quiet copies, ones waiting to be cancelled).
 * Never throws for Graph's sake: a failed look is logged, and `looked` is false.
 */
function meetingsSentFor(userId: string, ev: MeetingRow, skip: Set<string>): Promise<{ found: SentMeeting[]; looked: boolean }> {
  return sentFor(userId, ev, skip, "meeting");
}

/**
 * The quiet copies of this event the app has written into this person's own calendar, oldest
 * first: found by the app's tag, or (copyWithoutTag) by what the app wrote in one that never got
 * it. Looked for before a copy is written afresh, so a write that failed on its way back (after
 * Exchange made the copy) is carried on with, and extras come out, rather than a second copy
 * beside the first. `skip`: the app's items there that are on their way out.
 */
function copiesSentFor(userId: string, ev: MeetingRow, skip: Set<string>): Promise<{ found: SentMeeting[]; looked: boolean }> {
  return sentFor(userId, ev, skip, "copy");
}

async function sentFor(userId: string, ev: MeetingRow, skip: Set<string>, kind: "meeting" | "copy"): Promise<{ found: SentMeeting[]; looked: boolean }> {
  const meeting = kind === "meeting";
  // The window is in UTC to Graph and the day is New York's: a day either side.
  const filter = `start/dateTime ge '${addDays(ev.startDate, -1)}T00:00:00' and start/dateTime lt '${addDays(ev.startDate, 2)}T00:00:00'`;
  const select = "id,subject,createdDateTime,start,body,isCancelled,isOrganizer,isOnlineMeeting,attendees,onlineMeeting";
  const expand = `extensions($filter=id eq '${EXTENSION_ID}')`;
  const found: Tagged[] = [];
  try {
    let path: string | null = `/events?$filter=${encodeURIComponent(filter)}&$select=${select}&$expand=${encodeURIComponent(expand)}&$top=100`;
    for (let page = 0; path && page < 10; page++) {
      const res: { value?: Tagged[]; "@odata.nextLink"?: string } | null = await graph(userId, "GET", path);
      for (const x of res?.value ?? []) {
        if (x.isCancelled || x.isOrganizer === false || skip.has(x.id)) continue;
        const tag = x.extensions?.[0];
        if (!tag) {
          if (meeting ? sentWithoutTag(x, ev) : copyWithoutTag(x, ev)) found.push(x);
          continue;
        }
        if (tag.calendarEventId !== ev.id) continue;
        // The kind looked for: tagged so, or (tagged before kinds were) a meeting has people or a Teams link and a copy neither.
        const isMeeting = Boolean(x.attendees?.length || x.isOnlineMeeting);
        if (tag.kind ? tag.kind !== kind : isMeeting !== meeting) continue;
        found.push(x);
      }
      const next: string | undefined = res?.["@odata.nextLink"];
      path = next ? next.slice(next.indexOf("/events")) : null;
    }
  } catch (e) {
    if (e instanceof NoGraphToken) throw e;
    console.error(`[outlook] event ${ev.id}: couldn't look for ${meeting ? "meetings already sent" : "copies already written"}: ${e instanceof Error ? e.message : String(e)}`);
    return { found: [], looked: false };
  }
  // One without the tag that another event's meeting (or copy) is known by, which lost its tag, is that event's, not this one's.
  const untagged = found.filter((x) => !x.extensions?.length).map((x) => x.id);
  const others = !untagged.length
    ? new Set<string | null>()
    : meeting
      ? new Set((await prisma.calendarEvent.findMany({ where: { outlookEventId: { in: untagged }, NOT: { id: ev.id } }, select: { outlookEventId: true } })).map((r) => r.outlookEventId))
      : new Set((await prisma.calendarCopy.findMany({ where: { userId, outlookEventId: { in: untagged }, NOT: { eventId: ev.id } }, select: { outlookEventId: true } })).map((r) => r.outlookEventId));
  return {
    looked: true,
    found: found
      .filter((x) => !others.has(x.id))
      .sort((a, b) => (a.createdDateTime ?? "").localeCompare(b.createdDateTime ?? ""))
      .map((x) => ({ id: x.id, joinUrl: x.onlineMeeting?.joinUrl ?? null, tagged: Boolean(x.extensions?.length) })),
  };
}

// ── Who gets it, and how ─────────────────────────────────────────────────

/** Someone who asked for an event in Outlook, with how they want it to arrive. */
export interface Recipient {
  userId: string;
  name: string;
  email: string;
  emailTeams: boolean;
  emailOther: boolean;
  reminderMinutes: number | null;
  allDayFree: boolean;
}

/**
 * Everyone who asked for this event in Outlook and may still see it: an
 * every-site event goes to those who ticked "Events for every site"; a site
 * event to those who ticked one of its sites and are still at it. Only roles
 * that read the calendar (calendar.view: not Arete Staff). `onlyUserId`: whether that one person would.
 */
export async function recipientsFor(ev: { allSites: boolean; categoryId: string | null; sites: { siteId: string }[] }, onlyUserId?: string): Promise<Recipient[]> {
  const siteIds = ev.sites.map((s) => s.siteId);
  const people = await prisma.user.findMany({
    where: {
      ...(onlyUserId ? { id: onlyUserId } : {}),
      status: "active",
      calendarSyncSetAt: { not: null },
      ...(ev.allSites ? { calendarSyncEverySite: true } : { calendarFollows: { some: { siteId: { in: siteIds } } } }),
      // Not a category they left out.
      ...(ev.categoryId ? { calendarMutes: { none: { categoryId: ev.categoryId } } } : { calendarSkipUncategorized: false }),
    },
    select: {
      id: true, name: true, email: true, roleKey: true, sites: { where: { approved: true }, select: { siteId: true } },
      calendarEmailTeams: true, calendarEmailOther: true, calendarReminderMinutes: true, calendarAllDayFree: true,
    },
    orderBy: { email: "asc" },
  });
  return people
    // Only roles that read the calendar: an Arete Staff account (a partner) never gets Lantern's
    // events, whatever it ticked before the role lost the calendar. Taking them off sends them a cancellation.
    .filter((p) => roleFor(p.roleKey).permissions.includes("calendar.view"))
    .filter((p) => ev.allSites || roleFor(p.roleKey).allSites || p.sites.some((s) => siteIds.includes(s.siteId)))
    .map((p) => ({
      userId: p.id, name: p.name, email: p.email,
      emailTeams: p.calendarEmailTeams, emailOther: p.calendarEmailOther,
      reminderMinutes: p.calendarReminderMinutes, allDayFree: p.calendarAllDayFree,
    }));
}

/** Outlook's reminder for one of a person's own dates, which is all day: 9 in the morning the day before. */
const OWN_DATE_REMINDER = 15 * 60;

/** Whose own date it is (privateToId), as the one person who gets it: quietly, whatever they chose for the sites' events. */
async function ownerOf(userId: string): Promise<Recipient[]> {
  const p = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, status: true, roleKey: true, calendarAllDayFree: true } });
  if (!p || p.status !== "active" || !roleFor(p.roleKey).permissions.includes("calendar.view")) return [];
  return [{ userId: p.id, name: p.name, email: p.email, emailTeams: false, emailOther: false, reminderMinutes: OWN_DATE_REMINDER, allDayFree: p.calendarAllDayFree }];
}

/** JSON list text from the database, or [] when it's empty or unreadable. */
function jsonList(text: string | null | undefined): unknown[] {
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * The people a code form invited by name (ctx.calendar.form invitees), as
 * recipients. They're always sent the invite, so they never get a quiet copy.
 * Someone without an account here is invited by address alone. A Board Viewer
 * has no calendar, so isn't invited (and an invite they had is taken back).
 */
async function namedRecipients(text: string | null | undefined): Promise<Recipient[]> {
  const list = jsonList(text)
    .filter((p): p is { email: string; name?: string } => Boolean(p) && typeof (p as { email?: unknown }).email === "string")
    .map((p) => ({ email: p.email.toLowerCase(), name: p.name || p.email }));
  if (!list.length) return [];
  const users = await prisma.user.findMany({
    where: { email: { in: list.map((p) => p.email) }, status: { in: ["active", "invited"] } },
    select: { id: true, email: true, name: true, calendarReminderMinutes: true, calendarAllDayFree: true },
  });
  const boardViewers = new Set(
    (await prisma.user.findMany({ where: { email: { in: list.map((p) => p.email) }, roleKey: { in: SUMMARY_ONLY_ROLE_KEYS } }, select: { email: true } })).map((u) => u.email.toLowerCase())
  );
  return list.filter((p) => !boardViewers.has(p.email)).map((p) => {
    const u = users.find((x) => x.email.toLowerCase() === p.email);
    return {
      userId: u?.id ?? `invitee:${p.email}`,
      name: u && !u.name.includes("@") ? u.name : p.name,
      email: p.email,
      emailTeams: true,
      emailOther: true,
      reminderMinutes: u?.calendarReminderMinutes ?? 15,
      allDayFree: u?.calendarAllDayFree ?? true,
    };
  });
}

async function nameOf(userId: string | null | undefined): Promise<string> {
  if (!userId) return "Nobody";
  return (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? "Someone who's left";
}

// ── What Outlook is sent ─────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const at = (date: string, time: string | null) => ({ dateTime: `${date}T${time ?? "00:00"}:00`, timeZone: TZ });
const sha1 = (v: unknown) => crypto.createHash("sha1").update(JSON.stringify(v)).digest("hex");

type SyncRow = NonNullable<Awaited<ReturnType<typeof loadRow>>>;
function loadRow(id: string) {
  return prisma.calendarEvent.findUnique({
    where: { id },
    include: {
      exceptions: { orderBy: { originalDate: "asc" } },
      category: { select: { name: true } },
      sites: { select: { siteId: true } },
      sourceForm: { select: { slug: true } },
      room: { select: { name: true, mailbox: true, site: { select: { name: true } } } },
    },
  });
}

/** Where it is, for Outlook: the room it books (and its site), then the location as typed. */
export function placeOf(ev: { location: string | null; room?: { name: string; site: { name: string } } | null }): string {
  return [ev.room ? `${ev.room.name}, ${ev.room.site.name}` : null, ev.location].filter(Boolean).join(" · ");
}

/**
 * The body of an invite or a copy: a link to the event in Lantern Forms (and
 * the Teams link on a copy). Nothing else: what it's about stays in the app,
 * behind sign-in.
 */
type Linked = { startDate: string; invitees?: string | null; sourceRef?: string | null; sourceForm?: { slug: string } | null; privateToId?: string | null };
/** An event a form invites people to by name: its link opens that form at the event (they may not see it on the calendar). */
const namesTheEvent = (ev: Linked) => Boolean(ev.invitees && ev.sourceForm && ev.sourceRef);
/** Where an invite or a copy sends people: the entry their own date is on, the event in its form, or its day on the calendar. */
const linkOf = (ev: Linked) =>
  ev.privateToId && ev.sourceForm && ev.sourceRef
    ? `${appBaseUrl}/f/${ev.sourceForm.slug}/entries/${encodeURIComponent(ev.sourceRef)}`
    : namesTheEvent(ev) ? `${appBaseUrl}/apps/${ev.sourceForm!.slug}?ref=${encodeURIComponent(ev.sourceRef!)}` : `${appBaseUrl}/calendar?view=day&date=${ev.startDate}`;

function bodyHtml(ev: Linked, joinUrl?: string | null) {
  const link = linkOf(ev);
  return [
    joinUrl ? `<p><a href="${esc(joinUrl)}"><strong>Join the Teams meeting</strong></a></p>` : "",
    `<p><a href="${esc(link)}">Open it in Lantern Forms</a> for the details.</p>`,
    `<p style="color:#6b7280">From the Lantern Forms calendar. Changes made in Outlook aren't kept; change it in Lantern Forms.</p>`,
  ].join("");
}

function timesOf(w: { allDay: boolean; startDate: string; startTime: string | null; endDate: string; endTime: string | null }) {
  return w.allDay
    ? { isAllDay: true, start: at(w.startDate, null), end: at(addDays(w.endDate, 1), null) }
    : { isAllDay: false, start: at(w.startDate, w.startTime), end: at(w.endDate, w.endTime) };
}

// ── Sending one event ────────────────────────────────────────────────────

const done = (id: string, data: Record<string, unknown>) =>
  prisma.calendarEvent.update({ where: { id }, data: { outlookDirty: false, outlookSyncedAt: new Date(), ...data } });

const saveCopy = (eventId: string, userId: string, data: { mailbox: string; outlookEventId?: string | null; hash?: string | null; fallbackInvite?: boolean; error?: string | null }) =>
  prisma.calendarCopy.upsert({ where: { eventId_userId: { eventId, userId } }, create: { eventId, userId, ...data }, update: data });

/** For later, with its owner's sign-in: cancel a meeting, or delete a quiet copy. */
const toTrash = (ownerId: string, meeting: boolean, outlookEventId: string, title: string) =>
  prisma.calendarOutlookTrash.create({ data: { ownerId, meeting, outlookEventId, title } });

/**
 * A mailbox that isn't in this organization (a partner account): Graph has nowhere to write.
 * A partner signed in as a guest (e.g. aretenyc.com) has no mailbox in this tenant, and Graph
 * answers them 401 rather than 404; on a Lantern address a 401 stays a real failure.
 */
const noMailbox = (e: unknown, email: string) =>
  e instanceof GraphError &&
  (e.status === 404 || /MailboxNotEnabled|InvalidUser|not found/i.test(e.message) || (e.status === 401 && !isStaffDomain(email)));

/**
 * Bring one event in line with Outlook. People who want it as an invite are
 * attendees of the organizer's meeting (Exchange sends them the email);
 * everyone else gets a quiet copy written into their own calendar (no email).
 * A Teams event always has the meeting, even with no invitees, because the
 * Teams link comes from it; the quiet copies carry that link.
 * Throws on a Graph failure (the event stays dirty and is tried again).
 */
export async function syncEvent(id: string): Promise<void> {
  const ev = await loadRow(id);
  if (!ev) return;
  const copies = await prisma.calendarCopy.findMany({ where: { eventId: id } });

  let recurrence = null;
  if (ev.recurrence) {
    const mapped = toGraphRecurrence(ev.startDate, JSON.parse(ev.recurrence) as Recurrence);
    if (!mapped.ok) {
      // Can't go to Outlook as it is: take back anything sent before, and say why.
      if (ev.outlookEventId && ev.outlookOrganizerId) await toTrash(ev.outlookOrganizerId, true, ev.outlookEventId, ev.title);
      for (const c of copies) if (c.outlookEventId) await toTrash(c.userId, false, c.outlookEventId, ev.title);
      await prisma.calendarCopy.deleteMany({ where: { eventId: id } });
      await done(id, { outlookEventId: null, outlookOrganizerId: null, teamsJoinUrl: null, outlookHash: null, outlookError: `Not in Outlook: ${mapped.reason}` });
      kick(1_000);
      return;
    }
    recurrence = mapped.value;
  }

  // Waiting on approval: nobody gets it yet, which also takes back anything sent before.
  // Besides those following its sites, the people its form invited by name.
  const named = ev.pending ? [] : await namedRecipients(ev.invitees);
  const own = ev.privateToId;
  const following = ev.pending ? [] : own ? await ownerOf(own) : !ev.allSites && !ev.sites.length ? [] : await recipientsFor(ev);
  const namedIds = new Set(named.map((p) => p.userId));
  const people = [...following.filter((p) => !namedIds.has(p.userId)), ...named];
  // Who could send it: whoever its form asked for (in order), the last person to change it, then whoever made it.
  // A form that names who sends it (sendFrom) gets only them: its events are changed by whoever's
  // action touched them (a requester, an approver), and that mustn't make them the organizer.
  const namedSenders = jsonList(ev.sendFromIds).filter((x): x is string => typeof x === "string");
  const senders = [...new Set((namedSenders.length ? namedSenders : [ev.updatedById, ev.createdById]).filter((x): x is string => Boolean(x)))];
  const holders = await withGraphToken([...people.map((p) => p.userId), ...senders, ...(ev.outlookOrganizerId ? [ev.outlookOrganizerId] : [])]);
  // A Board Viewer has no calendar: a meeting sent from their Outlook before is handed on as if they'd
  // signed out. With nobody to hand it to it stays theirs, so changes still reach the people invited.
  const leaving = new Set(
    (await prisma.user.findMany({ where: { id: { in: [...senders, ...(ev.outlookOrganizerId ? [ev.outlookOrganizerId] : [])] }, roleKey: { in: SUMMARY_ONLY_ROLE_KEYS } }, select: { id: true } })).map((u) => u.id)
  );

  // The organizer: whoever's calendar already holds the meeting.
  let outlookId = ev.outlookEventId;
  let joinUrl = ev.teamsJoinUrl;
  let organizerId = outlookId ? ev.outlookOrganizerId : null;
  let stuck = false;
  // A meeting being handed on whose organizer can still be reached: it's called off only once its
  // replacement is in Outlook. If that can't be sent, it stays, and nobody is told it's cancelled.
  let replaced: { ownerId: string; outlookId: string } | null = null;
  if (outlookId && (!organizerId || !holders.has(organizerId) || leaving.has(organizerId))) {
    // They've signed out (or left): their meeting can't be reached. The next
    // sender takes over with a new one; theirs is cancelled when they're back.
    const reachable = Boolean(organizerId && holders.has(organizerId));
    let next: string | undefined;
    for (const s of senders) {
      if (s === organizerId || !holders.has(s) || leaving.has(s)) continue;
      // While the organizer can still be reached, only to someone whose Outlook can take it: better theirs than none.
      if (reachable && !(await canTakeOver(s, ev.teamsMeeting))) continue;
      next = s;
      break;
    }
    if (next) {
      if (organizerId && reachable) replaced = { ownerId: organizerId, outlookId };
      else {
        if (organizerId) await toTrash(organizerId, true, outlookId, ev.title);
        await prisma.calendarEvent.update({ where: { id }, data: { outlookEventId: null, outlookOrganizerId: null, teamsJoinUrl: null, outlookHash: null } });
      }
      outlookId = null;
      joinUrl = null;
      organizerId = next;
    } else {
      stuck = !organizerId || !holders.has(organizerId);
    }
  }
  if (!outlookId && !replaced) organizerId = senders.find((s) => holders.has(s) && !leaving.has(s)) ?? null;

  const fallback = new Set(copies.filter((c) => c.fallbackInvite).map((c) => c.userId));
  const hasCopy = new Set(copies.filter((c) => c.outlookEventId).map((c) => c.userId));
  const prefersQuiet = (p: Recipient) => !namedIds.has(p.userId) && !fallback.has(p.userId) && !(ev.teamsMeeting ? p.emailTeams : p.emailOther);
  // A quiet copy needs its owner's own sign-in. Without one they're invited,
  // unless they already have a copy: it stays, so nobody gets the event twice.
  const others = people.filter((p) => p.userId !== organizerId);
  // Someone's own date is never an invite: without their sign-in it waits.
  const quiet = others.filter((p) => prefersQuiet(p) && (own || holders.has(p.userId) || hasCopy.has(p.userId)));
  const invitees = own ? [] : others.filter((p) => !quiet.includes(p));
  const me = organizerId ? people.find((p) => p.userId === organizerId) : undefined;
  const needMeeting = invitees.length > 0 || (ev.teamsMeeting && (quiet.length > 0 || Boolean(me)));
  // The organizer's own calendar holds the meeting when there is one; otherwise they get a quiet copy like anyone else.
  // (Their own date, with no mailbox here to write into: nowhere to put it, and it's never an invite.)
  if (me && !needMeeting && !(own && fallback.has(me.userId))) quiet.push(me);

  const meeting = {
    subject: ev.title,
    ...timesOf(ev),
    location: { displayName: placeOf(ev) },
    recurrence,
    attendees: invitees.map((a) => ({ type: "required", emailAddress: { address: a.email, name: a.name } })),
    // Hundreds of yes/no replies in the organizer's inbox help nobody.
    responseRequested: false,
    allowNewTimeProposals: false,
    showAs: ev.allDay ? "free" : "busy",
    ...(ev.teamsMeeting ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" } : {}),
  };
  const body = { contentType: "HTML", content: bodyHtml(ev) };
  const exceptions = ev.exceptions.map((x) => ({ d: x.originalDate, c: x.cancelled, t: x.title, l: x.location, s: [x.allDay, x.startDate, x.startTime, x.endDate, x.endTime] }));
  // Whether each quiet person can be written to is in it, so a copy waiting on
  // its owner's sign-in catches up once they're back.
  const quietKey = quiet.map((p) => [p.userId, p.email, p.reminderMinutes, p.allDayFree, holders.has(p.userId)]);
  // Two fingerprints, kept as "meeting|everything": every re-send of the meeting
  // emails its invitees an "updated" notice, so it's re-sent only when the
  // meeting itself changed, not when a quiet copy did.
  // The Teams link isn't in either: it comes back from Outlook, it isn't sent.
  const meetingHash = needMeeting ? sha1({ organizerId, meeting, body, exceptions }) : "none";
  // A third fingerprint, the meeting without its attendees: when only who's invited
  // changed, Outlook is sent just the attendees, and Exchange then emails only the
  // people added or removed (any other change emails every attendee "updated").
  const { attendees: _attendees, ...withoutPeople } = meeting;
  const coreHash = needMeeting ? sha1({ organizerId, meeting: withoutPeople, body, exceptions }) : "none";
  // The middle has the event itself too (title, times, place), not only through meetingHash: with no
  // meeting that's "none", and a change to an event only quiet copies carry was taken for no change,
  // so their copies kept the old title and time. It's only the middle: the meeting isn't sent again for it.
  const hash = `${meetingHash}|${sha1({ meetingHash, event: withoutPeople, quietKey, fallback: [...fallback], category: ev.category?.name, exceptions, body })}|${coreHash}`;
  // Saved when the meeting went out as it should but something else needs another go (a quiet copy failed,
  // someone turned out to need the invite instead): the meeting's own fingerprints stay, so the next run
  // leaves the meeting alone, and the middle never matches, so the run isn't skipped as unchanged.
  // Clearing the whole hash instead would send the meeting again on every run, and Exchange emails
  // every invitee an "updated" invite each time.
  const retryHash = `${meetingHash}|retry|${coreHash}`;
  const [sentMeetingHash, , sentCoreHash] = (ev.outlookHash ?? "").split("|");

  // Unchanged: nothing to send. One still missing the Teams link it asked for is
  // sent again, but only once the organizer can host Teams meetings; before
  // that, a re-send would only mail attendees a pointless "updated" notice.
  if (!stuck && !replaced && hash === ev.outlookHash && (outlookId || !needMeeting)) {
    const retryTeams = needMeeting && ev.teamsMeeting && !joinUrl;
    if (!retryTeams) {
      await done(id, { outlookError: null });
      return;
    }
    if (!(await teamsAvailable(organizerId!))) {
      await done(id, { outlookError: await teamsMissing(organizerId) });
      return;
    }
  }

  // 1. The meeting, for invitees (and for the Teams link).
  const problems: string[] = [];
  type Created = { id: string; onlineMeeting?: { joinUrl?: string } | null };
  const retryTeams = ev.teamsMeeting && !joinUrl;
  // Whether Outlook now has the meeting it should (or none, when nobody wants the invite).
  let meetingInLine = true;
  if (needMeeting && stuck) {
    meetingInLine = false;
    problems.push(`It was sent from ${await nameOf(organizerId)}'s Outlook, and they've signed out of Lantern Forms, so changes can't reach it. They can sign in again, or anyone who can edit the event can save it to send it from their own Outlook.`);
  } else if (needMeeting && !organizerId) {
    meetingInLine = false;
    const who = senders.length ? await nameOf(senders[0]) : "Whoever changes it next";
    problems.push(`Not sent: invites go out from the Outlook of the person who changed the event, and ${who} hasn't signed in to Lantern Forms with Microsoft (or has signed out).`);
  } else if (needMeeting && outlookId && meetingHash === sentMeetingHash && !(retryTeams && (await teamsAvailable(organizerId!)))) {
    // The meeting is as sent (and a missing Teams link can't be had yet): leave it (and its invitees' inboxes) alone.
  } else if (needMeeting) {
    const sender = organizerId!;
    const create = async () => {
      const made = await graph<Created>(sender, "POST", "/events", { ...meeting, body, ...tagFor(id, "meeting") });
      return { id: made!.id, joinUrl: made!.onlineMeeting?.joinUrl ?? null };
    };
    if (outlookId) {
      const own = await ownership(sender, outlookId);
      // Deleted in Outlook: sent afresh, unless another one sent for it is still there (below).
      if (own === "gone") outlookId = null;
      // Its tag has gone, but its id came back from the app's own send to this calendar, so it's
      // still this event's meeting: tagged again, and kept. Taking it for someone else's would send
      // everyone a second meeting with its own Teams link and leave this one standing.
      else if (own === "notOurs") await retag(sender, outlookId, id, "meeting");
    }
    // Every meeting already sent for it from this calendar, the ones the app lost track of included:
    // the first is carried on with when the app has none, and the rest are called off, so everyone
    // ends up with one meeting and one Teams link.
    const trashed = await prisma.calendarOutlookTrash.findMany({ where: { ownerId: sender }, select: { outlookEventId: true } });
    const skip = new Set([...copies.flatMap((c) => (c.outlookEventId ? [c.outlookEventId] : [])), ...trashed.map((t) => t.outlookEventId)]);
    const { found: alreadySent, looked } = await meetingsSentFor(sender, ev, skip);
    // An earlier try at sending it failed, and the calendar can't be looked through now: Exchange may
    // well have made that meeting, so another isn't sent blind. It waits for a run that can look.
    if (!looked && !outlookId && ev.outlookError) {
      throw new Error(`Couldn't look in ${await nameOf(sender)}'s Outlook for the meeting an earlier try may have sent, so it isn't sent again yet. It's tried again.`);
    }
    const adopted = !outlookId && alreadySent.length > 0;
    if (adopted) {
      ({ id: outlookId, joinUrl } = alreadySent[0]);
      // The one Exchange made while answering that the send had failed: it never got the tag.
      if (!alreadySent[0].tagged) await retag(sender, alreadySent[0].id, id, "meeting");
    }
    const extras = alreadySent.filter((m) => m.id !== outlookId);
    if (!outlookId) {
      ({ id: outlookId, joinUrl } = await create());
    } else {
      try {
        // Only who's invited changed (same organizer, same everything else): send just that.
        // Not for one picked up again: what it holds isn't known, so it's sent whole.
        const onlyPeople = !adopted && Boolean(sentCoreHash) && sentCoreHash === coreHash && !retryTeams;
        // A Teams meeting's body holds its join details, which a new body would wipe out.
        const change = onlyPeople ? { attendees: meeting.attendees } : joinUrl || ev.teamsMeeting ? meeting : { ...meeting, body };
        const updated = await graph<Created>(sender, "PATCH", item(outlookId), change);
        joinUrl = updated?.onlineMeeting?.joinUrl ?? joinUrl;
      } catch (e) {
        if (!(e instanceof GraphError && e.status === 404)) throw e;
        ({ id: outlookId, joinUrl } = await create());
      }
    }
    // Save the id before the day-by-day changes, so a failure there can't send a second meeting.
    await prisma
      .$transaction([
        prisma.calendarEvent.update({ where: { id }, data: { outlookEventId: outlookId, outlookOrganizerId: sender, teamsJoinUrl: joinUrl } }),
        ...(replaced ? [toTrash(replaced.ownerId, true, replaced.outlookId, ev.title)] : []),
      ])
      .catch(async (e: { code?: string }) => {
        // The event was deleted here while it was being sent: call this one off too, or nothing here would know of it.
        if (e.code === "P2025") await toTrash(sender, true, outlookId!, ev.title);
        throw e;
      });
    for (const x of extras) await cancelMeeting(sender, x.id, true);
    if (adopted || extras.length) {
      console.warn(
        `[outlook] event ${id}: ${alreadySent.length} meeting${alreadySent.length === 1 ? "" : "s"} already sent from ${await nameOf(sender)}'s Outlook` +
          `${adopted ? ", one the app had lost track of: carried on with it" : ""}${extras.length ? `; called off ${extras.length} extra` : ""}.`
      );
    }
    if (recurrence) await applyExceptions(sender, outlookId!, ev, true);
  } else if (outlookId) {
    // Nobody wants the invite any more: call the meeting off (later, if the organizer has signed out).
    if (!stuck && organizerId) await cancelMeeting(organizerId, outlookId, true);
    else if (organizerId) await toTrash(organizerId, true, outlookId, ev.title);
    outlookId = null;
    joinUrl = null;
    await prisma.calendarEvent.update({ where: { id }, data: { outlookEventId: null, outlookOrganizerId: null, teamsJoinUrl: null } });
  } else if (replaced) {
    // Being handed on, and nobody wants the invite any more: only the old one to call off.
    await prisma.$transaction([
      prisma.calendarEvent.update({ where: { id }, data: { outlookEventId: null, outlookOrganizerId: null, teamsJoinUrl: null } }),
      toTrash(replaced.ownerId, true, replaced.outlookId, ev.title),
    ]);
  }

  // 2. Quiet copies, straight into each person's own calendar, with their own sign-in.
  let newFallback = false;
  let waiting = 0;
  for (const p of quiet) {
    const row = copies.find((c) => c.userId === p.userId);
    if (!holders.has(p.userId)) {
      // They've signed out: their copy stays as it is until they sign in again.
      waiting++;
      if (row && !row.error) await saveCopy(id, p.userId, { mailbox: row.mailbox, error: "Waiting for them to sign in to Lantern Forms again." });
      continue;
    }
    const copy = {
      subject: ev.title,
      ...timesOf(ev),
      location: { displayName: placeOf(ev) },
      recurrence,
      body: { contentType: "HTML", content: bodyHtml(ev, joinUrl) },
      isReminderOn: p.reminderMinutes !== null,
      reminderMinutesBeforeStart: p.reminderMinutes ?? 0,
      showAs: ev.allDay && p.allDayFree ? "free" : "busy",
      // The category's name. Its color would need access to their Outlook
      // settings, which the app doesn't ask for: Outlook colors it if they
      // have a category of that name.
      categories: ev.category ? [ev.category.name] : [],
    };
    const copyHash = sha1({ copy, exceptions });
    if (row?.outlookEventId && row.hash === copyHash && !row.error) continue;
    try {
      let copyId = row?.outlookEventId ?? null;
      if (copyId) {
        const own = await ownership(p.userId, copyId);
        // They deleted their copy: it's written again (below).
        if (own === "gone") copyId = null;
        // Its tag has gone, but its id came back from the app's own write to this calendar, so it's
        // still this event's copy: tagged again and kept. Taking it for theirs would write a second.
        else if (own === "notOurs") await retag(p.userId, copyId, id, "copy");
      }
      if (copyId) {
        try {
          await graph(p.userId, "PATCH", item(copyId), copy);
        } catch (e) {
          if (!(e instanceof GraphError && e.status === 404)) throw e;
          copyId = null;
        }
      }
      // The app has written here before (a write that failed, a copy they deleted): a copy it wrote
      // and never heard back about (Exchange answered 409 or timed out after making it, and what a 409
      // leaves has no tag) is carried on with, and any extras come out, rather than one more beside them.
      let extras: string[] = [];
      if (!copyId && row) {
        const trashed = await prisma.calendarOutlookTrash.findMany({ where: { ownerId: p.userId }, select: { outlookEventId: true } });
        const skip = new Set([...trashed.map((t) => t.outlookEventId), ...(outlookId ? [outlookId] : [])]);
        const { found, looked } = await copiesSentFor(p.userId, ev, skip);
        // An earlier write failed and their calendar can't be looked through now: Exchange may well have
        // made that copy, so another isn't written blind. It waits for a run that can look.
        if (!looked && row.error && !row.outlookEventId) {
          throw new Error("Couldn't look in their Outlook for the copy an earlier try may have written, so it isn't written again yet. It's tried again.");
        }
        if (found.length) {
          copyId = found[0].id;
          if (!found[0].tagged) await retag(p.userId, copyId, id, "copy");
          await graph(p.userId, "PATCH", item(copyId), copy);
          extras = found.slice(1).map((x) => x.id);
          console.warn(
            `[outlook] event ${id}: ${found.length} cop${found.length === 1 ? "y" : "ies"} already in ${p.email}'s Outlook the app had lost track of: carried on with one` +
              `${extras.length ? `, removed ${extras.length} extra` : ""}.`
          );
        }
      }
      if (!copyId) copyId = (await graph<{ id: string }>(p.userId, "POST", "/events", { ...copy, ...tagFor(id, "copy") }))!.id;
      await saveCopy(id, p.userId, { mailbox: p.email, outlookEventId: copyId, hash: null, error: null, fallbackInvite: false });
      for (const x of extras) {
        // Best effort: one left behind is the clean-up's (sweepOutlook) to take out.
        await deleteItem(p.userId, x, true).catch((e) => console.warn(`[outlook] event ${id}: couldn't remove an extra copy from ${p.email}'s Outlook: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (recurrence) await applyExceptions(p.userId, copyId, ev, false);
      await saveCopy(id, p.userId, { mailbox: p.email, hash: copyHash });
    } catch (e) {
      if (e instanceof NoGraphToken) {
        // Microsoft stopped honouring their sign-in just now: like signed out.
        waiting++;
        continue;
      }
      if (!row?.outlookEventId && noMailbox(e, p.email)) {
        // No mailbox here to write into (a partner account): they get the invite instead.
        await saveCopy(id, p.userId, { mailbox: p.email, outlookEventId: null, fallbackInvite: true, error: own ? "No mailbox in this organization." : "No mailbox in this organization; sent as an invite." });
        if (!own) newFallback = true;
        continue;
      }
      const message = e instanceof Error ? e.message : String(e);
      problems.push(`${p.email}: ${message}`);
      await saveCopy(id, p.userId, { mailbox: p.email, error: message });
    }
  }

  // 3. Quiet copies nobody should have any more (stopped following, now invited, left).
  const quietIds = new Set(quiet.map((p) => p.userId));
  const peopleIds = new Set(people.map((p) => p.userId));
  for (const c of copies) {
    if (quietIds.has(c.userId)) continue;
    if (c.fallbackInvite && peopleIds.has(c.userId)) continue; // keeps the "invite instead" note
    if (c.outlookEventId) {
      if (holders.has(c.userId)) await deleteItem(c.userId, c.outlookEventId);
      else await toTrash(c.userId, false, c.outlookEventId, ev.title);
    }
    await prisma.calendarCopy.delete({ where: { id: c.id } });
  }

  if (newFallback) {
    // Someone turned out to have no mailbox here: go round again so they're invited
    // (just them: the rest of the meeting is as sent, so only its attendees change).
    await prisma.calendarEvent.update({ where: { id }, data: { outlookDirty: true, outlookHash: meetingInLine ? retryHash : null } });
    kick(1_000);
    return;
  }
  if (problems.length) {
    // The failed copies are tried again at the next run; the meeting isn't sent again unless it changed.
    await done(id, { outlookError: problems.length === 1 ? problems[0] : `${problems.length} problems. First: ${problems[0]}`, outlookHash: meetingInLine ? retryHash : null });
    return;
  }
  if (needMeeting && ev.teamsMeeting && !joinUrl) {
    // Exchange takes the request and quietly leaves the Teams link off when the
    // organizer can't host Teams meetings. Say so. The next re-check (or "send now")
    // asks Exchange whether Teams works for that account now, and only then sends it
    // again (the unchanged check at the top); re-sending before that would only mail
    // every attendee a pointless "updated" notice.
    await done(id, { outlookError: await teamsMissing(organizerId), outlookHash: hash });
    return;
  }
  // Copies waiting on someone's sign-in aren't a fault; the hash notes who could be written to.
  await done(id, { outlookError: null, outlookHash: hash });
  if (waiting) console.log(`[outlook] event ${id}: ${waiting} quiet ${waiting === 1 ? "copy waits" : "copies wait"} for their owner to sign in again.`);
}

// ── Shared mailboxes ─────────────────────────────────────────────────────

/**
 * The shared mailboxes that should have this event: a feed "all" one when people
 * can see it on the calendar (every site, or some sites; not a form's event that
 * only invites people by name), and any other when the event is tagged with its feed.
 */
export function mailboxesFor(
  ev: { allSites: boolean; sites: unknown[]; feeds: string | null; privateToId?: string | null; room?: { mailbox: string | null } | null },
  mailboxes = env.outlookMailboxes
): { mailbox: string; feed: string }[] {
  // One person's own date is theirs alone.
  if (ev.privateToId) return [];
  const feeds = jsonList(ev.feeds).filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase());
  const seen = ev.allSites || ev.sites.length > 0;
  const shared = mailboxes.filter((m) => (m.feed === "all" ? seen : feeds.includes(m.feed)));
  // The room it books, in that room's own calendar (CalendarRoom.mailbox).
  const room = ev.room?.mailbox?.toLowerCase();
  return room && !shared.some((m) => m.mailbox.toLowerCase() === room) ? [...shared, { mailbox: room, feed: ROOM_FEED }] : shared;
}

/** The "feed" a room's own mailbox gets: the bookings of that room. */
export const ROOM_FEED = "room";

/**
 * A shared mailbox's copy: the title (marked while it waits on approval), times, place, the description and a link.
 * `room`: the copy in the booked room's own calendar, which is busy for the whole booking (all day included).
 */
export function mailboxCopyOf(ev: SyncRow, recurrence: unknown, room = false) {
  return {
    subject: ev.pending ? `Needs approval: ${ev.title}` : ev.title,
    ...timesOf(ev),
    location: { displayName: placeOf(ev) },
    recurrence,
    body: { contentType: "HTML", content: mailboxBodyHtml(ev) },
    isReminderOn: false,
    // Waiting on approval: tentative, so it reads as not settled yet.
    showAs: ev.pending ? "tentative" : ev.allDay && !room ? "free" : "busy",
    categories: ev.category ? [ev.category.name] : [],
  };
}

/** A shared calendar is the team's working copy, so it carries the description (personal invites don't). */
function mailboxBodyHtml(ev: SyncRow) {
  const text = (ev.description ?? "").trim();
  return [
    ev.pending ? `<p><strong>Needs approval.</strong> Not confirmed until every approval is in.</p>` : "",
    text ? `<p>${esc(text).replace(/\r?\n/g, "<br>")}</p>` : "",
    ev.teamsJoinUrl ? `<p><a href="${esc(ev.teamsJoinUrl)}"><strong>Join the Teams meeting</strong></a></p>` : "",
    bodyHtml(ev),
  ].join("");
}

/**
 * Bring the shared mailboxes in line with one event: write or update the copy in
 * each mailbox that should have it, and remove it from any that shouldn't any
 * more. Throws when one failed (the event stays marked, and is tried again).
 */
export async function syncMailboxes(id: string): Promise<void> {
  const ev = await loadRow(id);
  if (!ev) return;
  const copies = await prisma.calendarMailboxCopy.findMany({ where: { eventId: id } });
  let targets = mailboxesFor(ev);
  let recurrence = null;
  const problems: string[] = [];
  if (ev.recurrence) {
    const mapped = toGraphRecurrence(ev.startDate, JSON.parse(ev.recurrence) as Recurrence);
    if (mapped.ok) recurrence = mapped.value;
    // Can't go to Outlook as it is (the editor already says why): any copies come out, as for people's calendars.
    else targets = [];
  }
  const exceptions = ev.exceptions.map((x) => ({ d: x.originalDate, c: x.cancelled, t: x.title, l: x.location, s: [x.allDay, x.startDate, x.startTime, x.endDate, x.endTime] }));

  for (const m of targets) {
    const copy = mailboxCopyOf(ev, recurrence, m.feed === ROOM_FEED);
    const hash = sha1({ copy, exceptions });
    const who = mailboxWho(m.mailbox);
    const row = copies.find((c) => c.mailbox === m.mailbox);
    if (row?.outlookEventId && row.hash === hash && !row.error) continue;
    try {
      let outlookId = row?.outlookEventId ?? null;
      if (outlookId && (await ownership(who, outlookId)) !== "ours") outlookId = null; // deleted in Outlook: write it again
      if (outlookId) {
        try {
          await graph(who, "PATCH", item(outlookId), copy);
        } catch (e) {
          if (!(e instanceof GraphError && e.status === 404)) throw e;
          outlookId = null;
        }
      }
      if (!outlookId) outlookId = (await graph<{ id: string }>(who, "POST", "/events", { ...copy, ...tagFor(id, "copy") }))!.id;
      // The id first, so a failure on the days below can't make a second copy.
      await saveMailboxCopy(id, m.mailbox, { outlookEventId: outlookId, hash: null, error: null });
      if (recurrence) await applyExceptions(who, outlookId, ev, false);
      await saveMailboxCopy(id, m.mailbox, { hash });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      problems.push(`${m.mailbox}: ${message}`);
      await saveMailboxCopy(id, m.mailbox, { error: message });
    }
  }

  // Mailboxes that shouldn't have it any more (its feed or sites changed, or it can't go to Outlook).
  for (const c of copies) {
    if (targets.some((m) => m.mailbox === c.mailbox)) continue;
    try {
      if (c.outlookEventId) await deleteItem(mailboxWho(c.mailbox), c.outlookEventId);
      await prisma.calendarMailboxCopy.delete({ where: { id: c.id } });
    } catch (e) {
      problems.push(`${c.mailbox}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (problems.length) throw new Error(problems.length === 1 ? problems[0] : `${problems.length} shared-calendar problems. First: ${problems[0]}`);
}

// ── A room's own Outlook calendar, read for clashes ─────────────────────

/** Something booked in a room's Outlook calendar that the app didn't put there. */
export interface OutlookBooking {
  subject: string | null;
  /** Shown Tentative in Outlook (not confirmed). */
  tentative: boolean;
  allDay: boolean;
  /** New York wall clock. For all day: the first and the last day (inclusive). */
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
}

/** Can the app read rooms' calendars at all (its own Microsoft access is set up)? */
export const roomCalendarsReadable = () => forceConfigured || ssoConfigured;

const busyCache = new Map<string, { at: number; items: OutlookBooking[] }>();
const BUSY_TTL_MS = 30_000;

/**
 * What's booked in a room's Outlook calendar between two days (inclusive), apart
 * from the copies the app wrote itself (those are its own events, checked from the
 * database). Free and cancelled items don't count. Private meetings keep no subject.
 * Read with the app's own access. `fresh` false (showing which rooms are free as
 * someone types): what was read in the last 30 seconds will do. A save always reads it now.
 */
export async function roomOutlookBookings(mailbox: string, from: string, to: string, fresh = true): Promise<OutlookBooking[]> {
  const address = mailbox.toLowerCase();
  const key = `${address}|${from}|${to}`;
  const hit = busyCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < BUSY_TTL_MS) return hit.items;
  const who = mailboxWho(address);
  // The app's own copies in this calendar, and ones it's about to remove.
  const [copies, trash] = await Promise.all([
    prisma.calendarMailboxCopy.findMany({ where: { mailbox: address, outlookEventId: { not: null } }, select: { outlookEventId: true } }),
    prisma.calendarOutlookTrash.findMany({ where: { ownerId: who }, select: { outlookEventId: true } }),
  ]);
  const ours = new Set([...copies.map((c) => c.outlookEventId!), ...trash.map((t) => t.outlookEventId)]);
  // A day either side: the window is UTC to Graph, the times come back in New York time.
  const query = new URLSearchParams({
    startDateTime: `${addDays(from, -1)}T00:00:00`,
    endDateTime: `${addDays(to, 2)}T00:00:00`,
    $select: "subject,start,end,isAllDay,showAs,isCancelled,sensitivity,seriesMasterId,type",
    $top: "500",
  });
  const items: OutlookBooking[] = [];
  let path: string | null = `/calendar/calendarView?${query}`;
  for (let page = 0; path && page < 20; page++) {
    type View = { value: { id: string; seriesMasterId?: string | null; subject?: string; isAllDay?: boolean; showAs?: string; isCancelled?: boolean; sensitivity?: string; start: { dateTime: string }; end: { dateTime: string } }[]; "@odata.nextLink"?: string };
    const res: View | null = await graph<View>(who, "GET", path);
    for (const x of res?.value ?? []) {
      if (ours.has(x.id) || (x.seriesMasterId && ours.has(x.seriesMasterId))) continue;
      if (x.isCancelled || x.showAs === "free") continue;
      const start = x.start.dateTime;
      const end = x.end.dateTime;
      const allDay = Boolean(x.isAllDay);
      items.push({
        subject: x.sensitivity === "private" || x.sensitivity === "confidential" ? null : x.subject?.trim() || null,
        tentative: x.showAs === "tentative",
        allDay,
        startDate: start.slice(0, 10),
        startTime: allDay ? null : start.slice(11, 16),
        // Outlook's all-day end is the midnight after; the last day is the one before it.
        endDate: allDay ? addDays(end.slice(0, 10), -1) : end.slice(0, 10),
        endTime: allDay ? null : end.slice(11, 16),
      });
    }
    const next: string | undefined = res?.["@odata.nextLink"];
    path = next ? next.slice(next.indexOf("/calendar/calendarView")) : null;
  }
  busyCache.set(key, { at: Date.now(), items });
  return items;
}

/** Forget what was read from a room's calendar (after the app writes to it). */
export const forgetRoomBookings = (mailbox: string) => {
  for (const k of busyCache.keys()) if (k.startsWith(`${mailbox.toLowerCase()}|`)) busyCache.delete(k);
};

/** Calendar sharing roles that can change events. Anyone holding one is turned down to "read". */
const EDIT_ROLES = new Set(["write", "delegateWithoutPrivateEventAccess", "delegateWithPrivateEventAccess", "custom"]);

type Sharing = { id: string; role: string; isRemovable?: boolean; emailAddress?: { address?: string | null; name?: string | null } };

/** What the last read-only check found, for the Admin status page. */
export let lastCalendarLock: { at: string; mailboxes: { mailbox: string; changed: string[]; problems: string[] }[] } | null = null;

/**
 * Keep the shared mailboxes' calendars read-only for people (apart from anyone in
 * OUTLOOK_CALENDAR_EDITORS for that mailbox): the app is the main thing that writes them, so anything changed there would be overwritten (or
 * left wrong). Anyone the calendar is shared with, or delegated to, with a role
 * that can edit is turned down to "read": they still see every event. Graph
 * can't see mailbox-level Full Access (an Exchange permission, not calendar
 * sharing): IT removes that (README "Shared mailbox calendars").
 */
export async function lockMailboxCalendars(mailboxes = env.outlookMailboxes) {
  const out: { mailbox: string; changed: string[]; problems: string[] }[] = [];
  for (const m of mailboxes) {
    const who = mailboxWho(m.mailbox);
    const editors = env.outlookCalendarEditors[m.mailbox] ?? [];
    const changed: string[] = [];
    const problems: string[] = [];
    try {
      const list = await graph<{ value: Sharing[] }>(who, "GET", "/calendar/calendarPermissions");
      for (const p of list?.value ?? []) {
        if (!EDIT_ROLES.has(p.role)) continue;
        // Allowed to edit this calendar (OUTLOOK_CALENDAR_EDITORS): left as they are.
        if (p.emailAddress?.address && editors.includes(p.emailAddress.address.toLowerCase())) continue;
        const name = p.emailAddress?.address || p.emailAddress?.name || "Someone";
        const one = `/calendar/calendarPermissions/${encodeURIComponent(p.id)}`;
        try {
          await graph(who, "PATCH", one, { role: "read" });
          changed.push(`${name}: ${p.role} → read`);
        } catch (e) {
          // Some roles (a delegate's, "custom") can't be switched in place: share it again, read-only.
          if (!p.isRemovable || !p.emailAddress?.address) {
            problems.push(`${name} (${p.role}): ${e instanceof Error ? e.message : String(e)}`);
            continue;
          }
          try {
            await graph(who, "DELETE", one);
            await graph(who, "POST", "/calendar/calendarPermissions", { emailAddress: { address: p.emailAddress.address, name: p.emailAddress.name ?? p.emailAddress.address }, role: "read" });
            changed.push(`${name}: ${p.role} → read (shared again)`);
          } catch (e2) {
            problems.push(`${name} (${p.role}): ${e2 instanceof Error ? e2.message : String(e2)}`);
          }
        }
      }
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
    if (changed.length) console.log(`[outlook] ${m.mailbox}: calendar made read-only for ${changed.join("; ")}`);
    if (problems.length) console.error(`[outlook] ${m.mailbox}: couldn't make the calendar read-only: ${problems.join("; ")}`);
    out.push({ mailbox: m.mailbox, changed, problems });
  }
  lastCalendarLock = { at: new Date().toISOString(), mailboxes: out };
  return out;
}

const saveMailboxCopy = (eventId: string, mailbox: string, data: { outlookEventId?: string | null; hash?: string | null; error?: string | null }) =>
  prisma.calendarMailboxCopy.upsert({ where: { eventId_mailbox: { eventId, mailbox } }, create: { eventId, mailbox, ...data }, update: data });

async function teamsMissing(organizerId: string | null) {
  return `In Outlook, but without a Teams link: ${await nameOf(organizerId)}, whose Outlook sent it, can't host Teams meetings (Teams not in their license, or the Outlook add-in is off in their Teams meeting policy). It's tried again automatically.`;
}

const teamsChecks = new Map<string, { at: number; ok: boolean }>();
/** Can this organizer host Teams meetings now? Asked at most every 10 minutes per person. */
async function teamsAvailable(userId: string): Promise<boolean> {
  const check = teamsChecks.get(userId);
  if (check && Date.now() - check.at < 10 * 60_000) return check.ok;
  const ok = ((await meetingProvidersFor(userId)) ?? []).includes("teamsForBusiness");
  teamsChecks.set(userId, { at: Date.now(), ok });
  return ok;
}

/** Whether a meeting can be handed to them: their sign-in works, their calendar is here, and it can host Teams if that's needed. */
async function canTakeOver(userId: string, teams: boolean): Promise<boolean> {
  try {
    return (await teamsAvailable(userId)) || !teams;
  } catch (e) {
    if (e instanceof NoGraphToken || (e instanceof GraphError && [401, 403, 404].includes(e.status))) return false;
    throw e;
  }
}

/** Whether someone's calendar can host Teams meetings at all, as Exchange sees it. */
export async function meetingProvidersFor(userId: string): Promise<string[] | null> {
  if (!configured()) return null;
  const cal = await graph<{ allowedOnlineMeetingProviders?: string[] }>(userId, "GET", "/calendar?$select=allowedOnlineMeetingProviders");
  return cal?.allowedOnlineMeetingProviders ?? [];
}

/** Single days changed or cancelled here, on their Outlook occurrence (in the meeting, or a quiet copy). */
async function applyExceptions(userId: string, outlookId: string, ev: SyncRow, isMeeting: boolean) {
  for (const x of ev.exceptions) {
    const window = `startDateTime=${addDays(x.originalDate, -1)}T00:00:00&endDateTime=${addDays(x.originalDate, 2)}T00:00:00`;
    // Occurrences of a series the app made (the series was checked as the app's own just before).
    const list = await graph<{ value: { id: string; originalStart?: string }[] }>(userId, "GET", `${item(outlookId)}/instances?${window}`);
    const instance = list?.value.find((i) => i.originalStart && nyDay(i.originalStart) === x.originalDate);
    if (!instance) continue; // already cancelled, or not in Outlook's series
    if (x.cancelled) {
      if (isMeeting) await cancelMeeting(userId, instance.id, true);
      else await deleteItem(userId, instance.id, true);
      continue;
    }
    const moved = x.startDate && x.endDate;
    await graph(userId, "PATCH", item(instance.id), {
      ...(x.title !== null ? { subject: x.title } : {}),
      ...(x.location !== null ? { location: { displayName: placeOf({ location: x.location, room: ev.room }) } } : {}),
      ...(moved ? timesOf({ allDay: Boolean(x.allDay), startDate: x.startDate!, startTime: x.startTime, endDate: x.endDate!, endTime: x.endTime }) : {}),
    });
  }
}

const nyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const nyDay = (iso: string) => nyFormat.format(new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`));

/**
 * Call off a meeting (or one occurrence of the app's own series): attendees get
 * a cancellation. One with nobody invited is just deleted. Only ever one the
 * app made (`known`: its id is from the app's own send, or it's a day of such a
 * series); one that's gone already is fine.
 */
async function cancelMeeting(userId: string, outlookId: string, known = false) {
  if (!known && (await ownership(userId, outlookId)) !== "ours") return;
  try {
    await graph(userId, "POST", `${item(outlookId)}/cancel`, { comment: "Removed from the Lantern Forms calendar." });
  } catch (e) {
    if (e instanceof GraphError && e.status === 404) return;
    if (e instanceof GraphError && e.status === 400) return deleteItem(userId, outlookId, true);
    throw e;
  }
}

/** Delete an item from someone's own calendar (a quiet copy, or one of its days). Only the app's own; already gone is fine. */
async function deleteItem(userId: string, outlookId: string, checked = false) {
  if (!checked && (await ownership(userId, outlookId)) !== "ours") return;
  try {
    await graph(userId, "DELETE", item(outlookId));
  } catch (e) {
    if (!(e instanceof GraphError && e.status === 404)) throw e;
  }
}

// ── Cleaning up someone's own Outlook ────────────────────────────────────

/** After the popup is saved, wait this long: the events it changed are re-sent first, and Exchange has filed the cancellations that sends. */
export const SWEEP_DELAY_MS = 2 * 60_000;
/** A clean-up that failed is tried again after this long. */
const SWEEP_RETRY_MS = 60 * 60_000;
/** The app began writing to people's calendars in October 2026: nothing of its own there is older. */
const WROTE_SINCE = "2026-10-01T00:00:00Z";
/** Pages of 100 looked through at most, in one calendar. */
const SWEEP_PAGES = 500;
/** Words in the body of every invite and copy the app writes (bodyHtml), and of its cancellations (cancelMeeting). */
const OUR_TEXT = /From the Lantern Forms calendar|Removed from the Lantern Forms calendar|Open it in Lantern Forms/;
/**
 * A quiet copy's own words, both lines of them (bodyHtml), as Outlook's plain-text preview has them.
 * How a copy the app wrote is known when it never got the app's tag (copyWithoutTag, for the sweep).
 */
const OUR_COPY_TEXT = /Open it in Lantern Forms for the details\. ?From the Lantern Forms calendar\. Changes made in Outlook aren.t kept; change it in Lantern Forms\./;
/** Clean-ups done in one run of the queue, so a batch of them (calendar_sweep_strays) never holds up events for long. */
const SWEEPS_PER_RUN = 20;

type Listed = {
  id: string;
  isCancelled?: boolean;
  isOrganizer?: boolean;
  isOnlineMeeting?: boolean;
  attendees?: unknown[];
  bodyPreview?: string;
  extensions?: { calendarEventId?: string; kind?: string }[];
};

/**
 * Everything in someone's own calendar since the app began writing there: single events and
 * whole series (one item each). `complete`: false when it stopped at SWEEP_PAGES.
 */
async function listCalendar(userId: string): Promise<{ items: Listed[]; complete: boolean }> {
  const select = "id,isCancelled,isOrganizer,isOnlineMeeting,attendees,bodyPreview";
  const base = `/events?$select=${select}&$expand=${encodeURIComponent(`extensions($filter=id eq '${EXTENSION_ID}')`)}&$top=100`;
  const run = async (first: string) => {
    const items: Listed[] = [];
    let path: string | null = first;
    for (let page = 0; path; page++) {
      if (page === SWEEP_PAGES) return { items, complete: false };
      const res: { value?: Listed[]; "@odata.nextLink"?: string } | null = await graph(userId, "GET", path);
      items.push(...(res?.value ?? []));
      const next: string | undefined = res?.["@odata.nextLink"];
      path = next ? next.slice(next.indexOf("/events")) : null;
    }
    return { items, complete: true };
  };
  try {
    return await run(`${base}&$filter=${encodeURIComponent(`createdDateTime ge ${WROTE_SINCE}`)}`);
  } catch (e) {
    // Exchange won't take that filter: look through the whole calendar instead.
    if (!(e instanceof GraphError && e.status === 400)) throw e;
    return run(base);
  }
}

/**
 * An untagged item in someone's own calendar that is one of the app's quiet copies: theirs, nobody
 * invited, no Teams meeting, not cancelled, in the copy's own words. Exchange keeps paragraphs as
 * line breaks in the preview, and may rewrap a line, so whitespace is evened out first.
 */
function looksLikeOurCopy(x: Listed): boolean {
  if (x.isOrganizer === false || x.isCancelled || x.attendees?.length || x.isOnlineMeeting) return false;
  return OUR_COPY_TEXT.test((x.bodyPreview ?? "").replace(/\s+/g, " "));
}

/**
 * Clean up one person's own Outlook, with their own sign-in. Deleted:
 *   - the app's quiet copies they shouldn't have: ones it lost track of (a write that failed on
 *     its way back after Exchange made it, so it was written again), and copies of past events
 *     they wouldn't get now. Upcoming events' copies are syncEvent's: it keeps them in line, and
 *     re-checks each one after a popup save, so those it still tracks are left alone here;
 *   - the app's quiet copies that never got its tag: a write Exchange answered 409 (or timed out)
 *     after making the copy leaves one with everything but the tag, and the app wrote another.
 *     Known by the copy's own two lines (OUR_COPY_TEXT) on an item of theirs with nobody invited;
 *     the one the app keeps (tracked) stays, as above (seen for real on 2026-12-10);
 *   - the app's invites that were cancelled: taking someone off a meeting (or cancelling it)
 *     sends a cancellation, and Outlook keeps "Canceled: ..." in the calendar until it's removed.
 * Never a meeting they organized for others (it would be called off for everyone), and nothing
 * else of theirs: only items with the app's tag, copies in the app's own words, and cancelled
 * invites in the app's own words.
 * Throws NoGraphToken when there's no sign-in of theirs to use.
 */
export async function sweepOutlook(userId: string): Promise<{ copies: number; invites: number; complete: boolean }> {
  const { items, complete } = await listCalendar(userId);
  const rows = await prisma.calendarCopy.findMany({
    where: { userId, outlookEventId: { not: null } },
    select: { id: true, outlookEventId: true, event: { select: { lastDate: true, allSites: true, categoryId: true, pending: true, privateToId: true, sites: { select: { siteId: true } } } } },
  });
  const tracked = new Map(rows.map((r) => [r.outlookEventId!, r]));
  // Meetings sent from their Outlook, the app's or waiting to be called off: never taken for an untagged copy.
  const meetings = new Set(
    [
      ...(await prisma.calendarEvent.findMany({ where: { outlookOrganizerId: userId, outlookEventId: { not: null } }, select: { outlookEventId: true } })),
      ...(await prisma.calendarOutlookTrash.findMany({ where: { ownerId: userId, meeting: true }, select: { outlookEventId: true } })),
    ].map((m) => m.outlookEventId)
  );
  // A past event's copy stays while they'd still get the event (it's their history), and comes out once they wouldn't.
  const yesterday = addDays(new Date().toISOString().slice(0, 10), -1);
  const unwanted = new Set<string>();
  for (const r of rows) {
    const ev = r.event;
    if (ev.lastDate === null || ev.lastDate >= yesterday) continue;
    const still = ev.privateToId ? ev.privateToId === userId && (await ownerOf(userId)).length > 0 : !ev.pending && (ev.allSites || ev.sites.length > 0) && (await recipientsFor(ev, userId)).length > 0;
    if (!still) unwanted.add(r.id);
  }

  let copies = 0;
  let invites = 0;
  const listed = new Set<string>();
  for (const x of items) {
    listed.add(x.id);
    const tag = x.extensions?.[0];
    if (tag && x.isOrganizer !== false) {
      // A meeting they sent for others: tagged so, or (tagged before kinds were) one with people or a Teams link.
      if (tag.kind ? tag.kind !== "copy" : Boolean(x.attendees?.length || x.isOnlineMeeting)) continue;
      const row = tracked.get(x.id);
      if (row && !unwanted.has(row.id)) continue;
      await deleteItem(userId, x.id, true);
      if (row) await prisma.calendarCopy.deleteMany({ where: { id: row.id } });
      copies++;
    } else if (!tag && looksLikeOurCopy(x) && !meetings.has(x.id)) {
      // Kept while it's the copy the app tracks (it lost its tag; syncEvent tags it again) and they'd still get it.
      const row = tracked.get(x.id);
      if (row && !unwanted.has(row.id)) continue;
      await deleteItem(userId, x.id, true);
      if (row) await prisma.calendarCopy.deleteMany({ where: { id: row.id } });
      copies++;
    } else if (x.isCancelled && x.isOrganizer === false && (tag || OUR_TEXT.test(x.bodyPreview ?? ""))) {
      await deleteItem(userId, x.id, true);
      invites++;
    }
  }
  // Unwanted copies no longer in their calendar (they deleted them): forgotten too.
  const gone = rows.filter((r) => unwanted.has(r.id) && !listed.has(r.outlookEventId!)).map((r) => r.id);
  if (complete && gone.length) await prisma.calendarCopy.deleteMany({ where: { id: { in: gone } } });
  return { copies, invites, complete };
}

/**
 * Clean-ups that are due (User.calendarSweepAt), for those the app has a sign-in for; the rest wait for their next one.
 * At most SWEEPS_PER_RUN, longest waiting first; the queue comes round again soon for the rest.
 */
async function runSweeps(): Promise<{ done: number; failed: number; waiting: number }> {
  let done = 0;
  let failed = 0;
  let waiting = 0;
  const due = await prisma.user.findMany({ where: { calendarSweepAt: { lte: new Date() } }, select: { id: true, calendarSweepAt: true }, orderBy: { calendarSweepAt: "asc" } });
  if (!due.length) return { done, failed, waiting };
  const holders = await withGraphToken(due.map((u) => u.id));
  waiting = due.filter((u) => !holders.has(u.id)).length;
  const now = due.filter((u) => holders.has(u.id));
  // Whether anyone came off the list this run (cleaned up, or put off for an hour).
  let moved = false;
  for (const u of now.slice(0, SWEEPS_PER_RUN)) {
    // Settled only if it wasn't asked for again meanwhile (the popup saved once more). Matched to the
    // millisecond, not exactly: a due time a migration wrote (SYSUTCDATETIME) has seven decimals and is
    // read back with three, so an exact match never found it and the same 20 were cleaned up all day long.
    const read = u.calendarSweepAt!.getTime();
    const settle = async (at: Date | null) => {
      const r = await prisma.user.updateMany({ where: { id: u.id, calendarSweepAt: { gt: new Date(read - 1), lt: new Date(read + 1) } }, data: { calendarSweepAt: at } });
      if (r.count) moved = true;
    };
    try {
      const r = await sweepOutlook(u.id);
      if (r.copies || r.invites || !r.complete) {
        console.log(
          `[outlook] ${await nameOf(u.id)}'s Outlook cleaned up: ${r.copies} cop${r.copies === 1 ? "y" : "ies"} and ${r.invites} cancelled invite${r.invites === 1 ? "" : "s"} removed` +
            `${r.complete ? "" : ` (stopped after ${SWEEP_PAGES * 100} items)`}.`
        );
      }
      await settle(null);
      done++;
    } catch (e) {
      if (e instanceof NoGraphToken) {
        waiting++;
        continue;
      }
      failed++;
      console.error(`[outlook] ${await nameOf(u.id)}'s Outlook: couldn't clean up: ${e instanceof Error ? e.message : String(e)}`);
      await settle(new Date(Date.now() + SWEEP_RETRY_MS));
    }
  }
  // Round again soon for the rest, but only when this run got somewhere: otherwise it would be the same people again.
  if (moved && now.length > SWEEPS_PER_RUN) kick(SETTLE_MS);
  return { done, failed, waiting };
}

// ── The queue ────────────────────────────────────────────────────────────

/** An event was saved: send it to Outlook shortly. Called by services/calendar.ts. */
export async function noteCalendarChange(ids: string[]) {
  if (ids.length) await prisma.calendarEvent.updateMany({ where: { id: { in: ids } }, data: { outlookDirty: true } });
  kick();
}

/** An event is about to be deleted here: cancel its meeting and remove the quiet copies, later, with their owners' sign-ins. */
export async function queueOutlookCancel(ev: { id: string; outlookEventId: string | null; outlookOrganizerId: string | null; title: string }) {
  if (ev.outlookEventId && ev.outlookOrganizerId) await toTrash(ev.outlookOrganizerId, true, ev.outlookEventId, ev.title);
  const copies = await prisma.calendarCopy.findMany({ where: { eventId: ev.id, outlookEventId: { not: null } } });
  if (copies.length) await prisma.calendarOutlookTrash.createMany({ data: copies.map((c) => ({ ownerId: c.userId, meeting: false, outlookEventId: c.outlookEventId!, title: ev.title })) });
  // Shared mailboxes' copies: removed with the app's own access.
  const inMailboxes = await prisma.calendarMailboxCopy.findMany({ where: { eventId: ev.id, outlookEventId: { not: null } } });
  if (inMailboxes.length) await prisma.calendarOutlookTrash.createMany({ data: inMailboxes.map((c) => ({ ownerId: mailboxWho(c.mailbox), meeting: false, outlookEventId: c.outlookEventId!, title: ev.title })) });
  kick();
}

const upcoming = () => ({ OR: [{ lastDate: null }, { lastDate: { gte: addDays(new Date().toISOString().slice(0, 10), -1) } }] });

/** Who wants what changed (the popup, a person's sites): every upcoming event's invite list is checked again. */
export async function markUpcomingDirty() {
  await prisma.calendarEvent.updateMany({ where: upcoming(), data: { outlookDirty: true } });
  kick();
}

/** Whether the app still has something to take out of this person's Outlook: copies, meetings sent from it, a clean-up that's due. */
export async function leftInOutlook(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { calendarSweepAt: true } });
  if (user?.calendarSweepAt) return true;
  const counts = await Promise.all([
    prisma.calendarCopy.count({ where: { userId, outlookEventId: { not: null } } }),
    prisma.calendarOutlookTrash.count({ where: { ownerId: userId } }),
    prisma.calendarEvent.count({ where: { outlookOrganizerId: userId, outlookEventId: { not: null }, ...upcoming() } }),
  ]);
  return counts.some(Boolean);
}

/**
 * Someone became a Board Viewer, who has no calendar. What the app put in their Outlook comes out
 * (the queue does it: call markUpcomingDirty after). Only their own Microsoft sign-in can do that,
 * so it's kept until nothing is left there, then dropped (letGoOfBoardViewers); with nothing there, now.
 */
export async function leaveOutlook(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { calendarSyncSetAt: true } });
  if (!configured() || !user || !(user.calendarSyncSetAt || (await leftInOutlook(userId)))) return dropGraphToken(userId);
  // A little later, like the popup's: the cancellations of invites they had arrive first.
  await prisma.user.update({ where: { id: userId }, data: { calendarSweepAt: new Date(Date.now() + SWEEP_DELAY_MS) } });
}

/** Board Viewers whose Outlook has nothing of the app's any more: their sign-in isn't kept. */
async function letGoOfBoardViewers() {
  const kept = await prisma.userGraphToken.findMany({ where: { user: { roleKey: { in: SUMMARY_ONLY_ROLE_KEYS } } }, select: { userId: true } });
  for (const { userId } of kept) if (!(await leftInOutlook(userId))) await dropGraphToken(userId);
}

/**
 * Someone signed in with Microsoft and the app has a sign-in for them it didn't
 * have before: what was waiting on them (their copies, meetings sent from their
 * Outlook, cancellations) can go now.
 */
export async function noteGraphTokenArrived(userId: string, isNew: boolean) {
  if (!configured()) return;
  if (isNew) await markUpcomingDirty();
  else kick();
  void userId;
}

let timer: NodeJS.Timeout | null = null;
let running: Promise<void> | null = null;

function kick(delay = SETTLE_MS) {
  if (!anyConfigured()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runQueue();
  }, delay);
}

/** Send everything waiting, one at a time. Safe to call while it's already going. */
export async function runQueue(): Promise<{ sent: number; failed: number; waiting: number }> {
  if (!anyConfigured()) return { sent: 0, failed: 0, waiting: 0 };
  while (running) await running;
  let sent = 0;
  let failed = 0;
  let waiting = 0;
  running = (async () => {
    const trash = await prisma.calendarOutlookTrash.findMany({ orderBy: { createdAt: "asc" } });
    const owners = await withGraphToken(trash.filter((t) => !isMailbox(t.ownerId)).map((t) => t.ownerId));
    // A shared mailbox's copy goes with the app's own access, while that's set up.
    if (mailboxesConfigured() || roomCalendarsReadable()) for (const t of trash) if (isMailbox(t.ownerId)) owners.add(t.ownerId);
    for (const t of trash) {
      if (!owners.has(t.ownerId)) {
        // Only its owner's own sign-in can remove it.
        waiting++;
        const why = isMailbox(t.ownerId) ? "Waiting for the shared mailboxes (OUTLOOK_MAILBOXES) to be set up again." : `Waiting for ${await nameOf(t.ownerId)} to sign in to Lantern Forms again.`;
        if (!t.error) await prisma.calendarOutlookTrash.update({ where: { id: t.id }, data: { error: why } });
        continue;
      }
      try {
        // Its id came back from the app's own send, so it's the app's even if Outlook has lost its tag.
        if (t.meeting) await cancelMeeting(t.ownerId, t.outlookEventId, true);
        else await deleteItem(t.ownerId, t.outlookEventId);
        await prisma.calendarOutlookTrash.delete({ where: { id: t.id } });
      } catch (e) {
        failed++;
        await prisma.calendarOutlookTrash.update({ where: { id: t.id }, data: { error: e instanceof Error ? e.message : String(e) } });
      }
    }
    const dirty = await prisma.calendarEvent.findMany({ where: { outlookDirty: true }, select: { id: true }, orderBy: { updatedAt: "asc" } });
    for (const { id } of dirty) {
      let ok = true;
      if (configured()) {
        try {
          await syncEvent(id);
        } catch (e) {
          ok = false;
          const message = e instanceof NoGraphToken ? `${await nameOf(e.userId)} ${e.message}. It's tried again.` : e instanceof Error ? e.message : String(e);
          console.error(`[outlook] event ${id}: ${message}`);
          await prisma.calendarEvent.update({ where: { id }, data: { outlookError: message } }).catch(() => {});
        }
      }
      // Shared mailboxes, and the booked room's own calendar.
      if (mailboxesConfigured() || roomCalendarsReadable()) {
        try {
          await syncMailboxes(id);
          // Only the shared mailboxes are on: nothing else will mark it sent.
          if (ok && !configured()) await prisma.calendarEvent.updateMany({ where: { id }, data: { outlookDirty: false } });
        } catch (e) {
          ok = false;
          console.error(`[outlook] event ${id}, shared calendars: ${e instanceof Error ? e.message : String(e)}`);
          // Stays marked, so the next run tries again (the copy keeps the error).
          await prisma.calendarEvent.updateMany({ where: { id }, data: { outlookDirty: true } }).catch(() => {});
        }
      }
      if (ok) sent++;
      else failed++;
    }
    // Then people's own Outlook clean-ups that are due, once the events above are in line.
    if (configured()) {
      const swept = await runSweeps();
      failed += swept.failed;
      waiting += swept.waiting;
      await letGoOfBoardViewers();
    }
  })();
  try {
    await running;
  } finally {
    running = null;
  }
  return { sent, failed, waiting };
}

/** On boot: send what's waiting, retry failures every few minutes, re-check invite lists a few times a day. */
export function startOutlookSync() {
  if (!outlookConfigured() && !mailboxesConfigured()) return false;
  // Shared mailboxes: every upcoming event is checked once at start, so a mailbox just added fills up,
  // and their calendars are kept read-only for people (now, and with every re-check).
  if (mailboxesConfigured()) {
    void markUpcomingDirty();
    void lockMailboxCalendars().catch(() => {});
  } else kick(5_000);
  setInterval(() => void runQueue(), RETRY_MS).unref();
  setInterval(() => {
    void markUpcomingDirty();
    if (mailboxesConfigured()) void lockMailboxCalendars().catch(() => {});
  }, RECHECK_MS).unref();
  return true;
}
