import { Router } from "express";
import type { BuiltForm } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { asyncHandler, badRequest } from "../http.js";
import { requirePermission } from "../auth/middleware.js";
import { actorOf } from "../services/audit.js";
import { ROLES, SUMMARY_ONLY_ROLE_KEYS } from "../services/permissions.js";
import {
  emailableFields, eventsOf, loadRouting, manifestOf, planRoutes, rerouteEntry, resetRouting, routeEmailPreview, routingForm, routingLog, saveRouting,
} from "../services/routing.js";
import { routeSchema } from "../forms/routingSchema.js";
import { loadReports, reportSchema, saveReports, sendReport } from "../services/emailReports.js";
import { sentEmails } from "../services/mailer.js";
import { followUpView, saveFollowUp } from "../services/followUp.js";
import { convertRules, rulesToConvert } from "../services/ruleConversion.js";

/**
 * Admin → Notification routing: each form's routes (who's told about what),
 * what they'd reach, and what they've sent. Admins (forms.manage) only; the
 * MCP has the same through forms/routingTools.ts. See services/routing.ts.
 */
export const routingRouter = Router();
routingRouter.use(requirePermission("forms.manage"));

/** Every form, with how many routes it has and whether they're its defaults. */
routingRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const forms = await prisma.builtForm.findMany({
      where: { status: { not: "archived" } },
      orderBy: { title: "asc" },
      select: { id: true, slug: true, title: true, kind: true, status: true, liveSchema: true, draftSchema: true },
    });
    const saved = await prisma.formRecord.findMany({ where: { collection: "__routing", docId: "routes" }, select: { formId: true, data: true, updatedAt: true, updatedByName: true } });
    const byForm = new Map(saved.map((s) => [s.formId, s]));
    const items = await Promise.all(
      forms.map(async (f) => {
        const doc = byForm.has(f.id) ? null : await loadRouting(f as BuiltForm);
        const s = byForm.get(f.id);
        const routes = s ? ((JSON.parse(s.data) as { routes?: { enabled?: boolean }[] }).routes ?? []) : doc!.routes;
        return {
          id: f.id, slug: f.slug, title: f.title, kind: f.kind, status: f.status,
          routes: routes.length, enabled: routes.filter((r) => r.enabled !== false).length,
          usingDefaults: !s, updatedAt: s?.updatedAt ?? null, updatedByName: s?.updatedByName ?? null,
        };
      })
    );
    res.json({ items });
  })
);

/** Staff to put on a route: active and invited people, by name or address. */
routingRouter.get(
  "/people",
  asyncHandler(async (req, res) => {
    const q = String(req.query.q ?? "").trim().slice(0, 80);
    const rows = await prisma.user.findMany({
      where: { status: { in: ["active", "invited"] }, roleKey: { notIn: SUMMARY_ONLY_ROLE_KEYS }, ...(q ? { OR: [{ name: { contains: q } }, { email: { contains: q } }] } : {}) },
      orderBy: { name: "asc" },
      take: 25,
      select: { id: true, name: true, email: true, roleKey: true, status: true, avatarColor: true },
    });
    res.json(rows.map((u) => ({ ...u, roleName: ROLES.find((r) => r.key === u.roleKey)?.name ?? u.roleKey })));
  })
);

/**
 * The accounts behind the addresses on a form's routes, follow-ups and reports, as they are now:
 * name, profile color and status (active, invited = hasn't signed in yet, deactivated, ...).
 * Keyed by the lower-cased address; an address with no account is left out.
 */
routingRouter.post(
  "/accounts",
  asyncHandler(async (req, res) => {
    const { emails } = z.object({ emails: z.array(z.string().trim().max(320)).max(500) }).parse(req.body);
    const wanted = [...new Set(emails.map((e) => e.toLowerCase()).filter(Boolean))];
    if (!wanted.length) return void res.json({});
    const rows = await prisma.user.findMany({ where: { email: { in: wanted } }, select: { id: true, name: true, email: true, status: true, avatarColor: true } });
    res.json(Object.fromEntries(rows.map((u) => [u.email.toLowerCase(), { id: u.id, name: u.name, status: u.status, avatarColor: u.avatarColor }])));
  })
);

routingRouter.get(
  "/:form",
  asyncHandler(async (req, res) => {
    const form = await routingForm(req.params.form);
    res.json({
      form: { id: form.id, slug: form.slug, title: form.title, kind: form.kind, status: form.status, url: form.kind === "code" ? `/apps/${form.slug}` : `/f/${form.slug}` },
      // A code form's tabs, for a summary report's button to open one.
      pages: form.kind === "code" ? (manifestOf(form)?.pages ?? []).filter((p) => !p.hidden).map((p) => ({ id: p.id, label: p.label })) : [],
      events: eventsOf(form),
      // The answers a route may put in its email (Lantern addresses only).
      emailFields: emailableFields(form),
      // A builder form's own email and in-app rules not moved into routing yet.
      rulesToMove: (await rulesToConvert(form)).map((n) => ({ id: n.id, name: n.name, kind: n.kind, enabled: n.enabled })),
      // Board Viewers are never told about an entry, so they're not offered.
      roles: ROLES.filter((r) => !r.summaryOnly).map((r) => ({ key: r.key, name: r.name, everySite: r.allSites })),
      ...(await loadRouting(form)),
      log: await routingLog(form.id, { limit: 30 }),
    });
  })
);

routingRouter.put(
  "/:form",
  asyncHandler(async (req, res) => {
    const body = z.object({ routes: z.array(z.unknown()).max(100), revision: z.number().int().optional() }).parse(req.body);
    const form = await routingForm(req.params.form);
    res.json(await saveRouting(form, body.routes, actorOf(req), body.revision));
  })
);

routingRouter.post(
  "/:form/reset",
  asyncHandler(async (req, res) => {
    res.json(await resetRouting(await routingForm(req.params.form), actorOf(req)));
  })
);

/**
 * Who a route would tell for a site (and values), before saving it. People the
 * event names and the person who filed it are shown as placeholders.
 */
routingRouter.post(
  "/:form/preview",
  asyncHandler(async (req, res) => {
    const body = z.object({ route: z.unknown(), site: z.string().optional(), data: z.record(z.unknown()).optional() }).parse(req.body);
    const form = await routingForm(req.params.form);
    const parsed = routeSchema.safeParse(body.route);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => `${i.path.join(".") || "route"}: ${i.message}`).join("; "));
    const site = body.site ? await prisma.site.findFirst({ where: { OR: [{ id: body.site }, { code: body.site }] }, select: { id: true, code: true, name: true } }) : null;
    // Preview who's on it: the route's own conditions are left out (there are no answers yet).
    const route = { ...parsed.data, enabled: true, when: undefined };
    const [plan] = await planRoutes(form, [route], { event: route.event, title: "Preview", site });
    res.json(plan ?? { people: [], emails: [], notes: ["This route doesn't apply at that site."] });
  })
);

/**
 * The email one route would send, before saving it: for the form's latest
 * entry (or a chosen one), as a Lantern address would get it, and as anyone
 * else would. Nothing is sent.
 */
routingRouter.post(
  "/:form/email-preview",
  asyncHandler(async (req, res) => {
    const body = z.object({ route: z.unknown(), entryId: z.string().optional() }).parse(req.body);
    const form = await routingForm(req.params.form);
    const parsed = routeSchema.safeParse(body.route);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => `${i.path.join(".") || "route"}: ${i.message}`).join("; "));
    res.json(await routeEmailPreview(form, parsed.data, body.entryId));
  })
);


// ── Weekly summary reports ───────────────────────────────────────────────

routingRouter.get(
  "/:form/reports",
  asyncHandler(async (req, res) => res.json(await loadReports(await routingForm(req.params.form))))
);

routingRouter.put(
  "/:form/reports",
  asyncHandler(async (req, res) => {
    const body = z.object({ reports: z.array(z.unknown()).max(20), revision: z.number().int().optional() }).parse(req.body);
    res.json(await saveReports(await routingForm(req.params.form), body.reports, actorOf(req), body.revision));
  })
);

/** What a report (saved or not) would send now: who, per site, and the first email. Nothing is sent. */
routingRouter.post(
  "/:form/reports/preview",
  asyncHandler(async (req, res) => {
    const form = await routingForm(req.params.form);
    const parsed = reportSchema.safeParse(req.body?.report);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => `${i.path.join(".") || "report"}: ${i.message}`).join("; "));
    res.json(await sendReport(form, parsed.data, { actor: actorOf(req), dryRun: true }));
  })
);

/** Send a saved report now, on top of its weekly run. */
routingRouter.post(
  "/:form/reports/:id/send",
  asyncHandler(async (req, res) => {
    const form = await routingForm(req.params.form);
    const r = (await loadReports(form)).reports.find((x) => x.id === req.params.id);
    if (!r) throw badRequest(`No report "${req.params.id}".`);
    const { nextRun: _next, ...report } = r;
    res.json(await sendReport(form, report, { actor: actorOf(req) }));
  })
);

/** The emails this form has sent, newest first (who, subject, whether it went; never the body). */
routingRouter.get(
  "/:form/emails",
  asyncHandler(async (req, res) => {
    const form = await routingForm(req.params.form);
    res.json({ items: await sentEmails({ formId: form.id, limit: Number(req.query.limit) || 50, before: typeof req.query.before === "string" ? req.query.before : undefined }) });
  })
);

/** Move a builder form's own email and in-app rules into its routing (dryRun: say what would happen). */
routingRouter.post(
  "/:form/convert-rules",
  asyncHandler(async (req, res) => {
    const { dryRun } = z.object({ dryRun: z.boolean().optional() }).parse(req.body ?? {});
    res.json(await convertRules(await routingForm(req.params.form), actorOf(req), { dryRun }));
  })
);

// ── Follow-up ────────────────────────────────────────────────────────────

routingRouter.get(
  "/:form/follow-up",
  asyncHandler(async (req, res) => res.json(await followUpView(await routingForm(req.params.form))))
);

routingRouter.put(
  "/:form/follow-up",
  asyncHandler(async (req, res) => res.json(await saveFollowUp(await routingForm(req.params.form), req.body, actorOf(req))))
);

routingRouter.get(
  "/:form/log",
  asyncHandler(async (req, res) => {
    const form = await routingForm(req.params.form);
    res.json({ items: await routingLog(form.id, { limit: Number(req.query.limit) || 50, entryId: typeof req.query.entry === "string" ? req.query.entry : undefined }) });
  })
);

/** Send an entry's new-entry routes again (all, or one route). */
routingRouter.post(
  "/:form/entries/:entry/reroute",
  asyncHandler(async (req, res) => {
    const body = z.object({ route: z.string().optional(), dryRun: z.boolean().optional() }).parse(req.body ?? {});
    const form = await routingForm(req.params.form);
    res.json(await rerouteEntry(form, req.params.entry, actorOf(req), body));
  })
);
