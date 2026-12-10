import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { env } from "../env.js";
import { asyncHandler, badRequest, forbidden, notFound } from "../http.js";
import { SWEEP_DELAY_MS, lastCalendarLock, lockMailboxCalendars, mailboxesConfigured, markUpcomingDirty, meetingProvidersFor, noteCalendarChange, outlookConfigured, runQueue } from "../services/outlookSync.js";
import { availabilityQuery, listRooms, roomAvailability, roomBody } from "../services/calendarRooms.js";
import { graphTokensEnabled, withGraphToken } from "../services/graphTokens.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { actorOf, audit } from "../services/audit.js";
import { isDay } from "../calendar/recurrence.js";
import {
  categoryBody, createEvent, deleteEvent, eventInput, loadOccurrences, loadSeries, restoreOccurrence, scopeSchema, updateEvent,
} from "../services/calendar.js";

/**
 * The calendar. Reading is for everyone signed in (each sees the events for
 * every site and for their own sites). Categories need `calendar.manage`
 * (Admin). Events need that or `calendar.edit` (the per-person switch), and
 * services/calendar.ts then holds a calendar editor to their own sites.
 */
export const calendarRouter = Router();
calendarRouter.use(requireAuth);
// Every role reads the calendar but Arete Staff (a partner): nothing here is theirs, Outlook settings included.
calendarRouter.use(requirePermission("calendar.view"));
const MANAGE = requirePermission("calendar.manage");
const EDIT = requirePermission("calendar.manage", "calendar.edit");

// ── Categories ───────────────────────────────────────────────────────────

calendarRouter.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    const rows = await prisma.calendarCategory.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { events: true } } },
    });
    res.json(rows.map(({ _count, ...c }) => ({ ...c, eventCount: _count.events })));
  })
);

calendarRouter.post(
  "/categories",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = categoryBody.parse(req.body);
    const last = await prisma.calendarCategory.findFirst({ orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
    const row = await prisma.calendarCategory.create({ data: { ...body, sortOrder: (last?.sortOrder ?? -1) + 1 } });
    await audit({ actor: actorOf(req), action: "calendar.category_created", summary: `Added the calendar category "${row.name}"` });
    res.status(201).json(row);
  })
);

calendarRouter.put(
  "/categories/order",
  MANAGE,
  asyncHandler(async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.string()).max(200) }).parse(req.body);
    await prisma.$transaction(ids.map((id, i) => prisma.calendarCategory.update({ where: { id }, data: { sortOrder: i } })));
    res.json({ ok: true });
  })
);

calendarRouter.patch(
  "/categories/:id",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = categoryBody.partial().parse(req.body);
    const before = await prisma.calendarCategory.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFound("That category no longer exists.");
    const row = await prisma.calendarCategory.update({ where: { id: before.id }, data: body });
    await audit({ actor: actorOf(req), action: "calendar.category_updated", summary: `Changed the calendar category "${before.name}"${row.name !== before.name ? ` to "${row.name}"` : ""}` });
    // Its name and color are on people's Outlook copies.
    await markUpcomingDirty();
    res.json(row);
  })
);

calendarRouter.delete(
  "/categories/:id",
  MANAGE,
  asyncHandler(async (req, res) => {
    const row = await prisma.calendarCategory.findUnique({ where: { id: req.params.id } });
    if (!row) throw notFound("That category no longer exists.");
    // Its events stay on the calendar, uncategorized (onDelete: SetNull).
    await prisma.calendarCategory.delete({ where: { id: row.id } });
    await audit({ actor: actorOf(req), action: "calendar.category_deleted", summary: `Removed the calendar category "${row.name}"` });
    await markUpcomingDirty();
    res.json({ ok: true });
  })
);

// ── Events ───────────────────────────────────────────────────────────────

/** Occurrences from `from` to `to` (days, inclusive), for `?site=` (codes; none = all of mine). */
calendarRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await loadOccurrences(req, req.query));
  })
);

calendarRouter.get(
  "/events/:id",
  asyncHandler(async (req, res) => {
    res.json(await loadSeries(req, req.params.id));
  })
);

calendarRouter.post(
  "/events",
  EDIT,
  asyncHandler(async (req, res) => {
    // The calendar asks which room, at a site with rooms (or Other).
    const id = await createEvent(req, eventInput.parse(req.body), undefined, { requireRoom: true });
    res.status(201).json({ id });
  })
);

const changeBody = z.object({
  scope: scopeSchema.default("all"),
  /** Which occurrence, for "this" and "following": the day the series puts it on. */
  date: z.string().refine(isDay).optional(),
  event: eventInput,
});

/** Returns the id of the series that now holds the change: a new one after "this and following". */
calendarRouter.patch(
  "/events/:id",
  EDIT,
  asyncHandler(async (req, res) => {
    const body = changeBody.parse(req.body);
    // A change that leaves roomId out keeps the room as it is (the screens always send it).
    res.json({ id: await updateEvent(req, req.params.id, body.scope, body.date, body.event) });
  })
);

calendarRouter.delete(
  "/events/:id",
  EDIT,
  asyncHandler(async (req, res) => {
    const scope = scopeSchema.parse(req.query.scope ?? "all");
    const date = typeof req.query.date === "string" ? req.query.date : undefined;
    if (date !== undefined && !isDay(date)) throw badRequest("date is a day, YYYY-MM-DD.");
    await deleteEvent(req, req.params.id, scope, date);
    res.json({ ok: true });
  })
);

/** Put back one day of a series that was cancelled (the Undo after removing it). */
calendarRouter.post(
  "/events/:id/restore",
  EDIT,
  asyncHandler(async (req, res) => {
    const { date } = z.object({ date: z.string().refine(isDay, "date is a day, YYYY-MM-DD.") }).parse(req.body);
    await restoreOccurrence(req, req.params.id, date);
    res.json({ ok: true });
  })
);

// ── Rooms ────────────────────────────────────────────────────────────────

/**
 * A room's Outlook mailbox: one room each, and never a shared mailbox the calendar
 * already feeds (OUTLOOK_MAILBOXES), whose calendar is kept read-only.
 */
async function checkRoomMailbox(mailbox: string | null | undefined, roomId: string | null) {
  if (!mailbox) return;
  if (env.outlookMailboxes.some((m) => m.mailbox.toLowerCase() === mailbox)) throw badRequest(`${mailbox} is one of the shared calendars (OUTLOOK_MAILBOXES), not a room's.`);
  const taken = await prisma.calendarRoom.findFirst({ where: { mailbox, ...(roomId ? { id: { not: roomId } } : {}) }, select: { name: true } });
  if (taken) throw badRequest(`${mailbox} is already the ${taken.name}'s mailbox.`);
}

/** The rooms events can book (the Main Office's conference rooms), by site. Everyone signed in. */
calendarRouter.get(
  "/rooms",
  asyncHandler(async (_req, res) => {
    res.json(await listRooms());
  })
);

/**
 * Which rooms are free for some times (a repeat rule too): each room, free or not, and
 * what's in the way (its title only when the person can see that event). `exclude`:
 * the event being changed, so it doesn't clash with itself.
 */
calendarRouter.post(
  "/rooms/availability",
  asyncHandler(async (req, res) => {
    res.json(await roomAvailability(req, availabilityQuery.parse(req.body)));
  })
);

calendarRouter.post(
  "/rooms",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = roomBody.parse(req.body);
    const site = await prisma.site.findUnique({ where: { id: body.siteId }, select: { id: true, name: true } });
    if (!site) throw badRequest("That site no longer exists.");
    if (await prisma.calendarRoom.findFirst({ where: { siteId: site.id, name: body.name }, select: { id: true } })) throw badRequest(`${site.name} already has a room called that.`);
    const last = await prisma.calendarRoom.findFirst({ where: { siteId: site.id }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
    await checkRoomMailbox(body.mailbox, null);
    const row = await prisma.calendarRoom.create({ data: { siteId: site.id, name: body.name, mailbox: body.mailbox ?? null, sortOrder: (last?.sortOrder ?? -1) + 1 } });
    await audit({ actor: actorOf(req), action: "calendar.room_created", siteId: site.id, summary: `Added the room "${row.name}" at ${site.name} to the calendar` });
    res.status(201).json(row);
  })
);

calendarRouter.patch(
  "/rooms/:id",
  MANAGE,
  asyncHandler(async (req, res) => {
    // A new name, its Outlook mailbox (null takes it away), or both.
    const { name, mailbox } = roomBody.pick({ name: true, mailbox: true }).partial().parse(req.body);
    const before = await prisma.calendarRoom.findUnique({ where: { id: req.params.id }, include: { site: { select: { name: true } } } });
    if (!before) throw notFound("That room no longer exists.");
    if (name !== undefined && (await prisma.calendarRoom.findFirst({ where: { siteId: before.siteId, name, id: { not: before.id } }, select: { id: true } }))) throw badRequest(`${before.site.name} already has a room called that.`);
    if (mailbox !== undefined) await checkRoomMailbox(mailbox, before.id);
    const row = await prisma.calendarRoom.update({ where: { id: before.id }, data: { ...(name !== undefined ? { name } : {}), ...(mailbox !== undefined ? { mailbox } : {}) } });
    const said = [
      row.name !== before.name ? `renamed it to "${row.name}"` : "",
      row.mailbox !== before.mailbox ? (row.mailbox ? `its Outlook calendar is now ${row.mailbox}` : "it no longer has an Outlook calendar") : "",
    ].filter(Boolean);
    if (said.length) await audit({ actor: actorOf(req), action: "calendar.room_updated", siteId: before.siteId, summary: `Changed the room "${before.name}" at ${before.site.name}: ${said.join("; ")}` });
    // Its name is in the Outlook location of the events that book it, and they go to (or leave) its own calendar.
    const booked = await prisma.calendarEvent.findMany({ where: { roomId: row.id }, select: { id: true } });
    await noteCalendarChange(booked.map((e) => e.id));
    res.json(row);
  })
);

/** Remove a room. Events that booked it stay on the calendar, with no room. */
calendarRouter.delete(
  "/rooms/:id",
  MANAGE,
  asyncHandler(async (req, res) => {
    const row = await prisma.calendarRoom.findUnique({ where: { id: req.params.id }, include: { site: { select: { name: true } } } });
    if (!row) throw notFound("That room no longer exists.");
    const booked = await prisma.calendarEvent.findMany({ where: { roomId: row.id }, select: { id: true } });
    await prisma.$transaction([
      prisma.calendarEvent.updateMany({ where: { roomId: row.id }, data: { roomId: null } }),
      prisma.calendarRoom.delete({ where: { id: row.id } }),
    ]);
    await audit({ actor: actorOf(req), action: "calendar.room_deleted", siteId: row.siteId, summary: `Removed the room "${row.name}" at ${row.site.name} from the calendar (${booked.length} event${booked.length === 1 ? "" : "s"} had it)` });
    await noteCalendarChange(booked.map((e) => e.id));
    res.json({ ok: true });
  })
);

// ── In my Outlook ────────────────────────────────────────────────────────

/** The sites this person may follow: their own (every active site for an all-sites role). */
async function followableSites(req: import("express").Request) {
  const mine = req.user!.siteIds;
  return prisma.site.findMany({
    where: { active: true, ...(mine ? { id: { in: mine } } : {}) },
    select: { id: true, code: true, name: true },
    orderBy: { name: "asc" },
  });
}

/** What the "Add to my Outlook" popup shows: the choices, and what this person picked. */
calendarRouter.get(
  "/outlook/me",
  asyncHandler(async (req, res) => {
    const me = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: {
        email: true, calendarSyncEverySite: true, calendarSyncSetAt: true, calendarFollows: { select: { siteId: true } },
        calendarEmailTeams: true, calendarEmailOther: true, calendarReminderMinutes: true, calendarAllDayFree: true,
        calendarSkipUncategorized: true, calendarMutes: { select: { categoryId: true } },
      },
    });
    res.json({
      /** False until the server is set up to send to Outlook; choices are kept for then. */
      enabled: outlookConfigured(),
      /**
       * Whether the app can write to their own calendar: they've signed in with
       * Microsoft since Outlook was set up, and haven't signed out. Without it,
       * events come as invites, whatever they picked.
       */
      canWriteMine: (await withGraphToken([req.user!.userId])).has(req.user!.userId),
      /**
       * Whether they can give the app their Microsoft sign-in back from here, without signing out
       * (GET /api/auth/microsoft/reconnect): this server keeps sign-ins for Outlook, and it's them
       * signed in, not someone viewing the site as them.
       */
      canReconnect: graphTokensEnabled() && !req.user!.viewAs,
      email: me?.email ?? "",
      answered: Boolean(me?.calendarSyncSetAt),
      everySite: Boolean(me?.calendarSyncEverySite),
      siteIds: (me?.calendarFollows ?? []).map((f) => f.siteId),
      emailTeams: me?.calendarEmailTeams ?? true,
      emailOther: me?.calendarEmailOther ?? false,
      reminderMinutes: me === null ? 15 : me.calendarReminderMinutes,
      allDayFree: me?.calendarAllDayFree ?? true,
      /** Categories they left out; everything else (new categories too) comes. */
      mutedCategoryIds: (me?.calendarMutes ?? []).map((m) => m.categoryId),
      skipUncategorized: me?.calendarSkipUncategorized ?? false,
      sites: await followableSites(req),
    });
  })
);

calendarRouter.put(
  "/outlook/me",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        everySite: z.boolean(),
        siteIds: z.array(z.string()).max(500),
        // How they arrive; left out = unchanged.
        emailTeams: z.boolean().optional(),
        emailOther: z.boolean().optional(),
        reminderMinutes: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(120), z.literal(1440), z.null()]).optional(),
        allDayFree: z.boolean().optional(),
        mutedCategoryIds: z.array(z.string()).max(200).optional(),
        skipUncategorized: z.boolean().optional(),
      })
      .parse(req.body);
    const mutes = body.mutedCategoryIds
      ? (await prisma.calendarCategory.findMany({ where: { id: { in: body.mutedCategoryIds } }, select: { id: true } })).map((c) => c.id)
      : null;
    const allowed = new Set((await followableSites(req)).map((s) => s.id));
    const siteIds = [...new Set(body.siteIds)];
    if (siteIds.some((id) => !allowed.has(id))) throw forbidden("You can only add your own sites.");
    await prisma.$transaction([
      prisma.calendarFollow.deleteMany({ where: { userId: req.user!.userId } }),
      prisma.calendarFollow.createMany({ data: siteIds.map((siteId) => ({ userId: req.user!.userId, siteId })) }),
      ...(mutes
        ? [
            prisma.calendarCategoryMute.deleteMany({ where: { userId: req.user!.userId } }),
            prisma.calendarCategoryMute.createMany({ data: mutes.map((categoryId) => ({ userId: req.user!.userId, categoryId })) }),
          ]
        : []),
      prisma.user.update({
        where: { id: req.user!.userId },
        data: {
          calendarSyncEverySite: body.everySite,
          calendarSyncSetAt: new Date(),
          calendarEmailTeams: body.emailTeams,
          calendarEmailOther: body.emailOther,
          calendarReminderMinutes: body.reminderMinutes,
          calendarAllDayFree: body.allDayFree,
          calendarSkipUncategorized: body.skipUncategorized,
          // And a little later, their own Outlook is cleaned up: what they don't get any more comes out.
          calendarSweepAt: new Date(Date.now() + SWEEP_DELAY_MS),
        },
      }),
    ]);
    // Every upcoming event's invite list is checked again (unchanged ones aren't re-sent).
    await markUpcomingDirty();
    res.json({ ok: true });
  })
);

/** For Admins: is Outlook switched on, and is anything stuck. */
calendarRouter.get(
  "/outlook/status",
  MANAGE,
  asyncHandler(async (req, res) => {
    const [waiting, failing, sent, people, signedIn, trash, sweeps, mailboxCopies, mailboxFailing] = await Promise.all([
      prisma.calendarEvent.count({ where: { outlookDirty: true } }),
      prisma.calendarEvent.findMany({ where: { outlookError: { not: null } }, select: { id: true, title: true, outlookError: true }, take: 20 }),
      prisma.calendarEvent.count({ where: { outlookEventId: { not: null } } }),
      prisma.user.count({ where: { status: "active", calendarSyncSetAt: { not: null }, OR: [{ calendarSyncEverySite: true }, { calendarFollows: { some: {} } }] } }),
      prisma.userGraphToken.count(),
      prisma.calendarOutlookTrash.count(),
      prisma.user.count({ where: { calendarSweepAt: { not: null } } }),
      prisma.calendarMailboxCopy.groupBy({ by: ["mailbox"], where: { outlookEventId: { not: null } }, _count: { _all: true } }),
      prisma.calendarMailboxCopy.findMany({ where: { error: { not: null } }, select: { eventId: true, mailbox: true, error: true, event: { select: { title: true } } }, take: 20 }),
    ]);
    // Can the person asking host Teams meetings from their own Outlook (as an organizer would)?
    const mine = (await withGraphToken([req.user!.userId])).has(req.user!.userId)
      ? await meetingProvidersFor(req.user!.userId).catch((e: Error) => e.message)
      : null;
    res.json({
      enabled: outlookConfigured(),
      // People whose own Outlook the app can write to (signed in with Microsoft, not signed out).
      signedIn,
      // ["teamsForBusiness"] when your Outlook can host Teams meetings; null when the app has no sign-in of yours.
      myMeetingProviders: mine,
      waiting, sent, people, cancelsWaiting: trash, failing,
      // People whose own Outlook is due a clean-up (after a popup save; waiting on their sign-in, or not run yet).
      cleanUpsWaiting: sweeps,
      // Shared mailboxes (OUTLOOK_MAILBOXES): which feed each gets, how many events are in it, and what's failing.
      sharedMailboxes: {
        enabled: mailboxesConfigured(),
        mailboxes: env.outlookMailboxes.map((m) => ({ ...m, events: mailboxCopies.find((c) => c.mailbox === m.mailbox)?._count._all ?? 0 })),
        failing: mailboxFailing.map((f) => ({ eventId: f.eventId, title: f.event.title, mailbox: f.mailbox, error: f.error })),
        // The last read-only check of their calendars: who was turned down to read, and anything it couldn't change.
        readOnly: lastCalendarLock,
      },
      // Rooms with their own Outlook calendar: how many bookings are in each.
      roomCalendars: await Promise.all(
        (await prisma.calendarRoom.findMany({ where: { mailbox: { not: null } }, select: { name: true, mailbox: true } })).map(async (r) => ({
          room: r.name,
          mailbox: r.mailbox,
          events: await prisma.calendarMailboxCopy.count({ where: { mailbox: r.mailbox!, outlookEventId: { not: null } } }),
        }))
      ),
    });
  })
);

/** For Admins: check every upcoming event against Outlook now (unchanged ones aren't re-sent). */
calendarRouter.post(
  "/outlook/run",
  MANAGE,
  asyncHandler(async (_req, res) => {
    await markUpcomingDirty();
    const readOnly = mailboxesConfigured() ? await lockMailboxCalendars() : null;
    res.json({ ...(await runQueue()), readOnly });
  })
);
