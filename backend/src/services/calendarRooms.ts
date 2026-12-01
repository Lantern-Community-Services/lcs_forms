import type { Request } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { badRequest } from "../http.js";
import { today as nyToday } from "../apps/time.js";
import { addDays, dayNumber, daysApart, daysBetween, firstDay, isDay, isOccurrence, type Recurrence } from "../calendar/recurrence.js";
import { roomCalendarsReadable, roomOutlookBookings, type OutlookBooking } from "./outlookSync.js";

/**
 * Rooms that calendar events book: the Main Office's conference rooms. An event
 * that books a room holds it for every occurrence's times, waiting on approval
 * or not, so nobody else can have it then: not another event request, not an
 * event added on the calendar, not one added through the API.
 *
 * A room with its own Outlook mailbox also counts what's booked in its Outlook
 * calendar by other means (someone inviting the room): that's taken too.
 *
 * Only what's still to come is checked (from today on, up to two years ahead),
 * so changing an old event never fails over something long past.
 * Days and times are New York wall-clock text, like the rest of the calendar.
 */

/** How far ahead a repeating booking is checked. */
const HORIZON_DAYS = 730;

export const roomBody = z.object({
  siteId: z.string().min(1, "Choose the site the room is at."),
  name: z.string().trim().min(1, "Give the room a name.").max(80, "Keep the name under 80 characters."),
  /** The room's own Outlook mailbox (an Exchange room resource), or null for none. */
  mailbox: z
    .string()
    .trim()
    .toLowerCase()
    .email("The room's Outlook mailbox is an email address.")
    .max(320)
    .nullish()
    .or(z.literal("").transform(() => null))
    .describe("The room's own Outlook mailbox (an Exchange room resource), or null for none: bookings are written into its calendar, and what's booked there in Outlook counts as taken."),
});

export interface RoomInfo {
  id: string;
  name: string;
  /** Its own Outlook mailbox, if it has one. */
  mailbox: string | null;
  site: { id: string; code: string; name: string };
}

const ROOM_SELECT = { id: true, name: true, mailbox: true, sortOrder: true, site: { select: { id: true, code: true, name: true } } } as const;

/** Every room, by site then in their order. `siteIds` narrows it to those sites. */
export async function listRooms(siteIds?: string[]): Promise<RoomInfo[]> {
  const rows = await prisma.calendarRoom.findMany({
    where: siteIds ? { siteId: { in: siteIds } } : {},
    select: ROOM_SELECT,
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows
    .sort((a, b) => a.site.name.localeCompare(b.site.name) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(({ sortOrder: _s, ...r }) => r);
}

/** "Large conference room (Main Office)". */
export const roomLabel = (room: { name: string; site: { name: string } }) => `${room.name} (${room.site.name})`;

/**
 * The room an event will book, checked against its sites: it must be at one of
 * them (any room, for an event for every site). `required`: when one of its sites
 * has rooms, the event has to say which (a room, or null for Other).
 */
export async function resolveRoom(input: { roomId?: string | null; allSites: boolean }, siteIds: string[], current: string | null, required: boolean) {
  const roomId = input.roomId === undefined ? current : input.roomId;
  // An event for every site may book a room but needn't: it isn't "at" any one site.
  if (required && input.roomId === undefined && !current && !input.allSites) {
    const atSite = await prisma.calendarRoom.findFirst({ where: { siteId: { in: siteIds } }, select: { site: { select: { name: true } } } });
    if (atSite) throw badRequest(`Choose a room at ${atSite.site.name}, or Other.`);
  }
  if (!roomId) return null;
  const room = await prisma.calendarRoom.findUnique({ where: { id: roomId }, select: { id: true, siteId: true, name: true, site: { select: { name: true } } } });
  if (!room) throw badRequest("That room no longer exists. Choose another.");
  if (!input.allSites && !siteIds.includes(room.siteId)) throw badRequest(`${room.name} is at ${room.site.name}. Choose a room at the event's site, or Other.`);
  return room.id;
}

// ── When a room is taken ──────────────────────────────────────────────────

/** An event's times, as far as booking a room goes. */
export interface Bookable {
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
  allDay: boolean;
  recurrence: Recurrence | null;
  exceptions: {
    originalDate: string;
    cancelled: boolean;
    allDay: boolean | null;
    startDate: string | null;
    startTime: string | null;
    endDate: string | null;
    endTime: string | null;
  }[];
}

interface Span {
  /** Minutes on a running clock (days × 1440 + minutes), New York wall time. */
  start: number;
  end: number;
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
}

const minutes = (time: string | null) => (time ? +time.slice(0, 2) * 60 + +time.slice(3, 5) : 0);

function spanOf(allDay: boolean, startDate: string, startTime: string | null, endDate: string, endTime: string | null): Span {
  const start = dayNumber(startDate) * 1440 + (allDay ? 0 : minutes(startTime));
  // All day holds the room until midnight after its last day.
  const end = allDay ? (dayNumber(endDate) + 1) * 1440 : dayNumber(endDate) * 1440 + minutes(endTime);
  return { start, end: Math.max(end, start + 1), allDay, startDate, startTime: allDay ? null : startTime, endDate, endTime: allDay ? null : endTime };
}

/** Each occurrence touching `from`–`to`, as calendar.ts's expand() lays them out (cancelled days left out, moved ones moved). */
function spansOf(ev: Bookable, from: string, to: string): Span[] {
  const span = daysApart(ev.startDate, ev.endDate);
  const changed = new Map(ev.exceptions.map((x) => [x.originalDate, x]));
  const out: Span[] = [];
  for (const day of daysBetween(ev.startDate, ev.recurrence, addDays(from, -span), to)) {
    if (!changed.has(day)) out.push(spanOf(ev.allDay, day, ev.startTime, addDays(day, span), ev.endTime));
  }
  for (const x of ev.exceptions) {
    if (x.cancelled || !isOccurrence(ev.startDate, ev.recurrence, x.originalDate)) continue;
    const moved = x.startDate && x.endDate;
    const s = moved
      ? spanOf(Boolean(x.allDay), x.startDate!, x.startTime, x.endDate!, x.endTime)
      : spanOf(ev.allDay, x.originalDate, ev.startTime, addDays(x.originalDate, span), ev.endTime);
    if (s.startDate <= to && s.endDate >= from) out.push(s);
  }
  return out;
}

const parseRule = (text: string | null): Recurrence | null => {
  if (!text) return null;
  try {
    return JSON.parse(text) as Recurrence;
  } catch {
    return null;
  }
};

export interface Clash {
  room: { id: string; name: string; siteName: string };
  /** The event here that has it; null when it's booked in the room's Outlook calendar. */
  eventId: string | null;
  /** Booked straight in Outlook (someone invited the room), not through this calendar. */
  outlook: boolean;
  /** Null for a private Outlook meeting. */
  title: string | null;
  pending: boolean;
  allSites: boolean;
  siteIds: string[];
  /** The other event's occurrence that's in the way. */
  when: Pick<Span, "allDay" | "startDate" | "startTime" | "endDate" | "endTime">;
}

/**
 * The first time (from today on) another event has this room while `mine`
 * would, or null. `exclude`: the event's own ids, so it doesn't clash with itself.
 * `fresh`: read the room's Outlook calendar now (a save); false lets a read from the
 * last 30 seconds do (showing which rooms are free while someone types).
 */
export async function findClash(roomId: string, mine: Bookable, exclude: string[], fresh = true): Promise<Clash | null> {
  const today = nyToday();
  const horizon = addDays(today, HORIZON_DAYS);
  const own = spansOf(mine, today, horizon).filter((s) => s.endDate >= today);
  if (!own.length) return null;
  const from = own.reduce((d, s) => (s.startDate < d ? s.startDate : d), horizon);
  const to = own.reduce((d, s) => (s.endDate > d ? s.endDate : d), today);

  const room = await prisma.calendarRoom.findUnique({ where: { id: roomId }, select: { id: true, name: true, mailbox: true, site: { select: { name: true } } } });
  if (!room) return null;
  const others = await prisma.calendarEvent.findMany({
    where: {
      roomId,
      id: { notIn: exclude.filter(Boolean) },
      OR: [
        { firstDate: { lte: to }, OR: [{ lastDate: null }, { lastDate: { gte: from } }] },
        { exceptions: { some: { startDate: { lte: to }, endDate: { gte: from } } } },
      ],
    },
    include: { exceptions: true, sites: { select: { siteId: true } } },
  });

  // What's booked in the room's own Outlook calendar by other means. If Outlook can't
  // be read just now, the booking goes ahead on this calendar's own events (and it's logged).
  let outlook: OutlookBooking[] = [];
  if (room.mailbox && roomCalendarsReadable()) {
    try {
      outlook = await roomOutlookBookings(room.mailbox, from, to, fresh);
    } catch (e) {
      console.error(`[rooms] couldn't read ${room.mailbox}'s Outlook calendar: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // One pass in start order: whatever of mine is still running when one of
  // theirs starts (or the other way round) is a clash.
  type Other = { eventId: string | null; outlook: boolean; title: string | null; pending: boolean; allSites: boolean; siteIds: string[] };
  type Mark = Span & { other: Other | null };
  const marks: Mark[] = own.map((s) => ({ ...s, other: null }));
  for (const ev of others) {
    const other: Other = { eventId: ev.id, outlook: false, title: ev.title, pending: ev.pending, allSites: ev.allSites, siteIds: ev.sites.map((x) => x.siteId) };
    for (const s of spansOf({ ...ev, recurrence: parseRule(ev.recurrence) }, from, to)) marks.push({ ...s, other });
  }
  for (const b of outlook) {
    // Anyone can see a room's Outlook bookings in Outlook's room finder: its subject shows (private ones have none).
    const other: Other = { eventId: null, outlook: true, title: b.subject, pending: b.tentative, allSites: true, siteIds: [] };
    marks.push({ ...spanOf(b.allDay, b.startDate, b.startTime, b.endDate, b.endTime), other });
  }
  marks.sort((a, b) => a.start - b.start || Number(a.other === null) - Number(b.other === null));
  let mineOpen: Mark | null = null;
  let theirsOpen: Mark | null = null;
  for (const m of marks) {
    const hit = m.other ? (mineOpen && mineOpen.end > m.start ? m : null) : theirsOpen && theirsOpen.end > m.start ? theirsOpen : null;
    if (hit?.other) {
      return {
        room: { id: room.id, name: room.name, siteName: room.site.name },
        ...hit.other,
        when: { allDay: hit.allDay, startDate: hit.startDate, startTime: hit.startTime, endDate: hit.endDate, endTime: hit.endTime },
      };
    }
    if (m.other) {
      if (!theirsOpen || m.end > theirsOpen.end) theirsOpen = m;
    } else if (!mineOpen || m.end > mineOpen.end) mineOpen = m;
  }
  return null;
}

/** Can this person see that event on the calendar (it's for every site or one of theirs)? */
function seesEvent(req: Request, c: Pick<Clash, "allSites" | "siteIds">): boolean {
  const mine = req.user?.siteIds;
  return c.allSites || mine === null || mine === undefined || c.siteIds.some((id) => mine.includes(id));
}

const clock = (t: string) => {
  const h = +t.slice(0, 2);
  const m = t.slice(3, 5);
  return `${h % 12 || 12}${m === "00" ? "" : `:${m}`}${h < 12 ? "am" : "pm"}`;
};
const dayWords = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** "Tue, Dec 8, 2pm – 3pm", "Tue, Dec 8 (all day)". */
export function clashWhen(w: Clash["when"]): string {
  if (w.allDay) return w.startDate === w.endDate ? `${dayWords(w.startDate)} (all day)` : `${dayWords(w.startDate)} – ${dayWords(w.endDate)} (all day)`;
  if (w.startDate === w.endDate) return `${dayWords(w.startDate)}, ${clock(w.startTime!)} – ${clock(w.endTime!)}`;
  return `${dayWords(w.startDate)} ${clock(w.startTime!)} – ${dayWords(w.endDate)} ${clock(w.endTime!)}`;
}

/** What's in the way, as this person may see it: the title only when the event is one they can see. */
export function clashView(req: Request, c: Clash) {
  const visible = seesEvent(req, c);
  return { title: visible ? c.title : null, pending: c.pending, eventId: visible ? c.eventId : null, outlook: c.outlook, ...c.when, text: clashWhen(c.when) };
}

/** Refuse a booking that clashes, saying with what and when. */
export async function assertRoomFree(req: Request, roomId: string | null, mine: Bookable, exclude: string[]) {
  if (!roomId) return;
  const clash = await findClash(roomId, mine, exclude);
  if (!clash) return;
  const what = clash.outlook
    ? `${clash.title ? `“${clash.title}”` : "a private meeting"}${clash.pending ? " (tentative)" : ""} in Outlook`
    : seesEvent(req, clash)
      ? `“${clash.title}”${clash.pending ? " (waiting on approval)" : ""}`
      : clash.pending
        ? "an event waiting on approval"
        : "another event";
  throw badRequest(`The ${clash.room.name} at ${clash.room.siteName} is already booked then: ${what}, ${clashWhen(clash.when)}. Choose another room or time.`);
}

/**
 * One booking at a time, so two people saving at once can't both get the same
 * room: the check and the save happen together. (One server process; the
 * calendar sees few writes, so one queue for every room is plenty.)
 */
let queue: Promise<unknown> = Promise.resolve();
export function withRoomLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

// ── Asking ahead (the editor and code forms) ──────────────────────────────

export const availabilityQuery = z.object({
  allDay: z.boolean(),
  startDate: z.string(),
  startTime: z.string().nullish(),
  endDate: z.string().nullish(),
  endTime: z.string().nullish(),
  recurrence: z.any().nullish(),
  /** The event being changed (and anything else of its own) so it doesn't clash with itself. */
  exclude: z.union([z.string(), z.array(z.string())]).nullish(),
  /** Site ids or codes: only those sites' rooms. None: every room. */
  sites: z.array(z.string()).max(500).nullish(),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuery>;

/** The proposed times as a Bookable, or null while they don't make sense yet (no day, ends before it starts). */
function proposed(q: AvailabilityQuery): Bookable | null {
  if (!isDay(q.startDate)) return null;
  const endDate = q.endDate && isDay(q.endDate) ? q.endDate : q.startDate;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!q.allDay && (!q.startTime || !q.endTime || !time.test(q.startTime) || !time.test(q.endTime))) return null;
  const startTime = q.allDay ? null : q.startTime!;
  const endTime = q.allDay ? null : q.endTime!;
  if (`${endDate} ${endTime ?? ""}` < `${q.startDate} ${startTime ?? ""}`) return null;
  const rule = (q.recurrence && typeof q.recurrence === "object" ? q.recurrence : null) as Recurrence | null;
  let startDate = q.startDate;
  let end = endDate;
  if (rule) {
    try {
      // As the save would: a weekly-on-Monday event entered on a Thursday starts the next Monday.
      const first = firstDay(startDate, rule);
      if (!first) return null;
      end = addDays(first, daysApart(startDate, endDate));
      startDate = first;
    } catch {
      return null;
    }
  }
  return { allDay: q.allDay, startDate, startTime, endDate: end, endTime, recurrence: rule, exceptions: [] };
}

/** Each room (of the sites asked about), and whether it's free for those times: with what's in the way when it isn't. */
export async function roomAvailability(req: Request, q: AvailabilityQuery) {
  let siteIds: string[] | undefined;
  if (q.sites?.length) {
    const sites = await prisma.site.findMany({ where: { OR: [{ id: { in: q.sites } }, { code: { in: q.sites } }] }, select: { id: true } });
    siteIds = sites.map((s) => s.id);
  }
  const rooms = await listRooms(siteIds);
  const mine = proposed(q);
  const exclude = q.exclude ? (Array.isArray(q.exclude) ? q.exclude : [q.exclude]) : [];
  // Changing a series: its days cancelled or moved on their own stay that way while the
  // rule still falls on them (as the save keeps them), so a cancelled day isn't a clash.
  if (mine?.recurrence && exclude.length) {
    const own = await prisma.calendarEvent.findFirst({ where: { id: { in: exclude } }, select: { exceptions: true } });
    try {
      mine.exceptions = (own?.exceptions ?? []).filter((x) => isOccurrence(mine.startDate, mine.recurrence, x.originalDate));
    } catch {
      mine.exceptions = [];
    }
  }
  const out = [];
  for (const room of rooms) {
    if (!mine) {
      out.push({ ...room, free: null, booked: null });
      continue;
    }
    let clash: Clash | null = null;
    try {
      clash = await findClash(room.id, mine, exclude, false);
    } catch {
      // A repeat rule that doesn't make sense yet: nothing to say about this room.
      out.push({ ...room, free: null, booked: null });
      continue;
    }
    out.push({ ...room, free: !clash, booked: clash ? clashView(req, clash) : null });
  }
  return out;
}
