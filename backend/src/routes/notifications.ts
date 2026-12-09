import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { asyncHandler, badRequest, notFound } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { EMAIL_MODES, EMAIL_WHEN, TYPE_CHOICES, notify, shapeNotification, unreadCount, urgentUnreadCount } from "../services/notifications.js";
import { prefsFor, savePrefs, saveSystemRules, typesOverview } from "../services/notificationTypes.js";
import { actorOf } from "../services/audit.js";

/**
 * The signed-in person's notifications (the bell, /notifications) and their
 * preferences (Profile → Notifications). Everyone sees only their own.
 * Notifications are made by services/notifications.ts, never through here.
 */
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

const mine = (req: { user?: { userId: string } }) => ({ userId: req.user!.userId, inApp: true });

/** Newest first, a page at a time: ?before=<createdAt of the last one>&unread=1. */
notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const q = z
      .object({
        before: z.string().datetime().optional(),
        unread: z.enum(["1", "true"]).optional(),
        urgent: z.enum(["1", "true"]).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(30),
      })
      .parse(req.query);
    const rows = await prisma.notification.findMany({
      where: { ...mine(req), ...(q.unread ? { readAt: null } : {}), ...(q.urgent ? { urgent: true } : {}), ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
    });
    const more = rows.length > q.limit;
    const items = rows.slice(0, q.limit).map(shapeNotification);
    const [unread, urgent] = await Promise.all([unreadCount(req.user!.userId), urgentUnreadCount(req.user!.userId)]);
    res.json({ items, nextBefore: more ? items[items.length - 1].createdAt : null, unread, urgent });
  })
);

/** Polled by the bell: how many are unread, and the newest (for a "new notification" toast). */
notificationsRouter.get(
  "/unread",
  asyncHandler(async (req, res) => {
    const [unread, urgent, latest] = await Promise.all([
      unreadCount(req.user!.userId),
      urgentUnreadCount(req.user!.userId),
      prisma.notification.findFirst({ where: { ...mine(req), readAt: null }, orderBy: { createdAt: "desc" } }),
    ]);
    res.json({ unread, urgent, latest: latest ? shapeNotification(latest) : null });
  })
);

notificationsRouter.get(
  "/prefs",
  asyncHandler(async (req, res) => {
    res.json(await prefsFor(req.user!));
  })
);

notificationsRouter.put(
  "/prefs",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        emailMode: z.enum(EMAIL_MODES).optional(),
        digestHour: z.number().int().min(0).max(23).nullable().optional(),
        prefs: z.array(z.object({ key: z.string().max(255), inApp: z.boolean(), email: z.boolean(), emailWhen: z.enum(EMAIL_WHEN).nullable().optional() }).strict()).max(500).optional(),
        reset: z.array(z.string().max(255)).max(500).optional(),
      })
      .strict()
      .parse(req.body);
    try {
      await savePrefs(req.user!.userId, body);
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : String(err));
    }
    res.json(await prefsFor(req.user!));
  })
);

/** Admin → Notifications → Types: every notification type, the site's and each form's. */
notificationsRouter.get(
  "/types",
  requirePermission("forms.manage"),
  asyncHandler(async (_req, res) => {
    res.json(await typesOverview());
  })
);

/** Change the site's own types: their defaults, and how much people may change them. Null puts one back. */
notificationsRouter.put(
  "/types",
  requirePermission("forms.manage"),
  asyncHandler(async (req, res) => {
    const rule = z
      .object({ inApp: z.boolean(), email: z.boolean(), emailWhen: z.enum(EMAIL_WHEN).nullable(), choice: z.enum(TYPE_CHOICES) })
      .partial()
      .strict();
    const body = z.object({ types: z.record(z.string(), rule.nullable()) }).strict().parse(req.body);
    res.json(await saveSystemRules(body.types, actorOf(req)));
  })
);

/** Send yourself one, to see how they look and that email reaches you. */
notificationsRouter.post(
  "/test",
  asyncHandler(async (req, res) => {
    const out = await notify({
      to: { users: [req.user!.userId] },
      type: "account",
      title: "This is a test notification",
      body: "You sent this to yourself from Profile → Notifications. If it reached you, notifications are working.",
      link: "/profile",
      sourceLabel: "Lantern Forms",
    });
    res.json(out);
  })
);

notificationsRouter.post(
  "/read-all",
  asyncHandler(async (req, res) => {
    const { count } = await prisma.notification.updateMany({ where: { ...mine(req), readAt: null }, data: { readAt: new Date() } });
    res.json({ ok: true, count });
  })
);

/**
 * Taken off their list (Delete, Clear read). The row stays, without its text, until the usual
 * clean-up (services/notifications.ts KEEP_DAYS), because its email is still in someone's inbox:
 * that email's link has to keep opening the page, for them and for anyone they forwarded it to.
 * And on forms where being told about an entry is what lets someone open it (forms/entries.ts
 * notifiedEntryIds), clearing the notification mustn't take the entry away.
 */
async function takeOffList(where: Prisma.NotificationWhereInput): Promise<number> {
  const [, hidden] = await prisma.$transaction([
    // Not emailed yet (waiting its turn, or for the daily summary): then it never is.
    prisma.notification.updateMany({ where: { ...where, emailStatus: { in: ["pending", "digest"] } }, data: { emailStatus: "skipped", emailError: "Deleted before it was emailed." } }),
    prisma.notification.updateMany({ where, data: { inApp: false, body: null, emailDetail: null } }),
  ]);
  return hidden.count;
}

/** Clear out the ones already read. */
notificationsRouter.delete(
  "/read",
  asyncHandler(async (req, res) => {
    const count = await takeOffList({ ...mine(req), readAt: { not: null } });
    res.json({ ok: true, count });
  })
);

/** A path of this site, never another site's address ("//host", "/\host"). */
const sitePath = (link: string | null) => (link && /^\/(?![/\\])/.test(link) ? link : null);

/**
 * One notification, for /notifications/:id (an email's link), which marks it read and opens its page.
 * Theirs even after they took it off their list: the email outlives that.
 * An email that was forwarded brings someone else to this link. If they were told about the same
 * thing themselves, their own notification is the one opened (and marked read). Otherwise they get
 * only where it points (forwarded: true), never its title or text, and that page checks what they
 * may see as always.
 */
notificationsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const userId = req.user!.userId;
    const n = await prisma.notification.findFirst({ where: { id: req.params.id, userId } });
    if (n) return void res.json(shapeNotification(n));
    const other = await prisma.notification.findUnique({ where: { id: req.params.id }, select: { link: true } });
    const link = sitePath(other?.link ?? null);
    if (!link) throw notFound("That notification isn't yours, or it's been cleared.");
    const own = await prisma.notification.findFirst({ where: { userId, link }, orderBy: { createdAt: "desc" } });
    if (own) return void res.json(shapeNotification(own));
    res.json({ forwarded: true, link });
  })
);

notificationsRouter.post(
  "/:id/read",
  asyncHandler(async (req, res) => {
    const read = z.object({ read: z.boolean().default(true) }).parse(req.body ?? {}).read;
    const { count } = await prisma.notification.updateMany({ where: { id: req.params.id, userId: req.user!.userId }, data: { readAt: read ? new Date() : null } });
    if (!count) throw notFound();
    res.json({ ok: true });
  })
);

notificationsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const count = await takeOffList({ id: req.params.id, ...mine(req) });
    if (!count) throw notFound();
    res.json({ ok: true });
  })
);
