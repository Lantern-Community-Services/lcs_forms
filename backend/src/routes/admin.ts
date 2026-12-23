import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { HttpError, asyncHandler, badRequest, forbidden, notFound } from "../http.js";
import { allGroups, everythingGroupIds, reloadAccess } from "../services/staffGroups.js";
import { refuseWhileActingAs, requireAuth, requirePermission } from "../auth/middleware.js";
import { actorOf, audit } from "../services/audit.js";
import { getAllSettings, setSetting } from "../services/settings.js";
import { API_SCOPES, generateKey } from "../services/apiKeys.js";
import { SCOPE_GRANTS } from "../ops/principal.js";
import { ROSTER_EVENTS, deliver, generateSecret } from "../services/webhooks.js";
import { decodeCsv, importTenants, readRows } from "../services/tenantImport.js";
import { backupStatus, formsToSync, queueBackupJobs } from "../services/formBackup.js";
import { replaceWithMadeUpData, type ReplaceSummary } from "../services/testData.js";
import { addMadeUpHistory, type HistorySummary } from "../services/testDataHistory.js";
import { testSite } from "../env.js";

export const adminRouter = Router();
adminRouter.use(requireAuth);

// ── Test site data ───────────────────────────────────────────────────────

/**
 * A test site (env.ts testSite) only: wipe residents, entries and everything
 * made from them, rename real sites to made-up ones, and start over with
 * made-up data (services/testData.ts). Super Admins, typing REPLACE to confirm.
 *
 * It takes minutes on a small database, longer than the web app's proxy waits,
 * so it runs in the background: POST starts it (202) and GET says how it's going.
 */
type ReplaceRun = { startedAt: string; by: string; finishedAt?: string; result?: ReplaceSummary; error?: string };
let replaceRun: ReplaceRun | null = null;

adminRouter.get(
  "/test-data/replace",
  requirePermission("admins.manage"),
  asyncHandler(async (_req, res) => res.json({ testSite, run: replaceRun }))
);

adminRouter.post(
  "/test-data/replace",
  requirePermission("admins.manage"),
  asyncHandler(async (req, res) => {
    const { confirm } = z.object({ confirm: z.string() }).parse(req.body);
    if (confirm !== "REPLACE") throw badRequest("Type REPLACE to confirm.");
    if (!testSite) throw forbidden("This is the live site: its residents and entries are real, and they stay.");
    const going = [replaceRun, historyRun].find((r) => r && !r.finishedAt);
    if (going) throw new HttpError(409, `Already changing this site's data (started by ${going.by}).`);
    const run: ReplaceRun = { startedAt: new Date().toISOString(), by: req.user!.name };
    replaceRun = run;
    replaceWithMadeUpData(actorOf(req), req.user!.userId)
      .then((result) => {
        run.result = result;
      })
      .catch((err: unknown) => {
        console.error("[test-data] replace failed:", err);
        run.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        run.finishedAt = new Date().toISOString();
      });
    res.status(202).json({ testSite, run });
  })
);

/** The same way: a made-up year and a half for the Reports page (services/testDataHistory.ts). Adds; removes only what it added before. */
type HistoryRun = { startedAt: string; by: string; finishedAt?: string; result?: HistorySummary; error?: string };
let historyRun: HistoryRun | null = null;

adminRouter.get(
  "/test-data/history",
  requirePermission("admins.manage"),
  asyncHandler(async (_req, res) => res.json({ testSite, run: historyRun }))
);

adminRouter.post(
  "/test-data/history",
  requirePermission("admins.manage"),
  asyncHandler(async (req, res) => {
    if (!testSite) throw forbidden("This is the live site: nothing made up goes here.");
    const going = [replaceRun, historyRun].find((r) => r && !r.finishedAt);
    if (going) throw new HttpError(409, `Already changing this site's data (started by ${going.by}).`);
    const run: HistoryRun = { startedAt: new Date().toISOString(), by: req.user!.name };
    historyRun = run;
    addMadeUpHistory(actorOf(req))
      .then((result) => {
        run.result = result;
      })
      .catch((err: unknown) => {
        console.error("[test-data] history failed:", err);
        run.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        run.finishedAt = new Date().toISOString();
      });
    res.status(202).json({ testSite, run });
  })
);

// ── Settings ─────────────────────────────────────────────────────────────

adminRouter.get(
  "/settings",
  requirePermission("settings.manage", "users.manage", "sites.manageRules"),
  asyncHandler(async (_req, res) => res.json({ ...(await getAllSettings()), seeEverythingGroupIds: everythingGroupIds() }))
);

adminRouter.patch(
  "/settings",
  requirePermission("settings.manage"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        attentionHours: z.number().int().min(1).max(24 * 60).optional(),
        guestDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Not a domain")).optional(),
        undoSeconds: z.number().int().min(3).max(60).optional(),
        welcomeTour: z.boolean().optional(),
        /** The case management rework (services/settings.ts caseManagement): off hides it everywhere. */
        caseManagement: z.boolean().optional(),
        /** The old name for caseManagement, still taken from older callers. */
        clientInfo: z.boolean().optional(),
        /** Groups whose members see every form and every entry. Super Admins only. */
        seeEverythingGroups: z.array(z.string().max(64)).max(20).optional(),
      })
      .parse(req.body);
    if (body.seeEverythingGroups !== undefined) {
      if (!req.user!.permissions.includes("admins.manage")) throw forbidden("Only Super Admins choose which groups see every form and every entry.");
      const known = new Set(allGroups().map((g) => g.id));
      const bad = body.seeEverythingGroups.filter((g) => !known.has(g));
      if (bad.length) throw badRequest(`No staff group ${bad.map((b) => `"${b}"`).join(", ")}.`);
    }
    if (body.attentionHours !== undefined) await setSetting("attentionHours", String(body.attentionHours));
    if (body.guestDomains !== undefined) await setSetting("guestDomains", [...new Set(body.guestDomains)].join(","));
    if (body.undoSeconds !== undefined) await setSetting("undoSeconds", String(body.undoSeconds));
    if (body.welcomeTour !== undefined) await setSetting("welcomeTour", String(body.welcomeTour));
    const caseManagement = body.caseManagement ?? body.clientInfo;
    if (caseManagement !== undefined) await setSetting("caseManagement", String(caseManagement));
    if (body.seeEverythingGroups !== undefined) {
      await setSetting("seeEverythingGroups", [...new Set(body.seeEverythingGroups)].join(","));
      await reloadAccess();
    }
    await audit({ actor: actorOf(req), action: "settings.updated", summary: `Updated settings: ${Object.keys(body).join(", ")}`, changes: body });
    res.json({ ...(await getAllSettings()), seeEverythingGroupIds: everythingGroupIds() });
  })
);

// ── API keys ─────────────────────────────────────────────────────────────

adminRouter.get(
  "/api-keys",
  requirePermission("integrations.manage"),
  asyncHandler(async (_req, res) => {
    const keys = await prisma.apiKey.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, prefix: true, scopes: true, siteId: true, site: { select: { name: true } }, lastUsedAt: true, revokedAt: true, createdAt: true },
    });
    res.json(keys);
  })
);

adminRouter.post(
  "/api-keys",
  requirePermission("integrations.manage"),
  asyncHandler(async (req, res) => {
    refuseWhileActingAs(req);
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        scopes: z.array(z.enum(API_SCOPES)).min(1),
        siteId: z.string().nullable().optional(),
      })
      .parse(req.body);
    // Building forms and the org-wide delegated scopes reach every site whatever a pin says
    // (ops/principal.ts), so a key limited to one site can't be given them at all.
    if (body.siteId) {
      const wide = body.scopes.filter((s) => s === "forms:build" || s === "apps:build" || (SCOPE_GRANTS[s] && SCOPE_GRANTS[s]!.all.length > 0 && SCOPE_GRANTS[s]!.pinned.length === 0));
      if (wide.length) throw badRequest(`A key limited to one site can't have ${wide.join(", ")}: they reach every site. Make a key without a site for those.`);
    }
    const { key, prefix, hash } = generateKey();
    const row = await prisma.apiKey.create({
      data: { name: body.name, prefix, hash, scopes: body.scopes.join(","), siteId: body.siteId || null, createdById: req.user!.userId },
    });
    await audit({ actor: actorOf(req), action: "apikey.created", summary: `Created API key “${row.name}” (${row.scopes})` });
    // The only time the plaintext ever leaves the server.
    res.status(201).json({ id: row.id, name: row.name, prefix, key });
  })
);

adminRouter.delete(
  "/api-keys/:id",
  requirePermission("integrations.manage"),
  asyncHandler(async (req, res) => {
    const row = await prisma.apiKey.update({ where: { id: req.params.id }, data: { revokedAt: new Date() } });
    await audit({ actor: actorOf(req), action: "apikey.revoked", summary: `Revoked API key “${row.name}”` });
    res.json({ ok: true });
  })
);

// ── Webhooks ─────────────────────────────────────────────────────────────

adminRouter.get(
  "/webhooks",
  requirePermission("integrations.manage"),
  asyncHandler(async (_req, res) => {
    const hooks = await prisma.webhook.findMany({
      orderBy: { createdAt: "desc" },
      include: { deliveries: { orderBy: { createdAt: "desc" }, take: 8 } },
    });
    // Secret is revealed on create only; after that just a hint.
    res.json({ events: ROSTER_EVENTS, items: hooks.map(({ secret, ...h }) => ({ ...h, secretHint: `${secret.slice(0, 10)}…` })) });
  })
);

const hookBody = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().url().refine((u) => /^https?:\/\//.test(u), "http(s) only"),
  events: z.array(z.string()).min(1),
  active: z.boolean().optional(),
});

adminRouter.post(
  "/webhooks",
  requirePermission("integrations.manage"),
  asyncHandler(async (req, res) => {
    const body = hookBody.parse(req.body);
    const secret = generateSecret();
    const hook = await prisma.webhook.create({ data: { ...body, events: body.events.join(","), secret } });
    await audit({ actor: actorOf(req), action: "webhook.created", summary: `Added webhook “${hook.name}” → ${hook.url}` });
    res.status(201).json({ ...hook, secret });
  })
);

adminRouter.patch(
  "/webhooks/:id",
  requirePermission("integrations.manage"),
  asyncHandler(async (req, res) => {
    const body = hookBody.partial().parse(req.body);
    const hook = await prisma.webhook.update({
      where: { id: req.params.id },
      data: { ...body, events: body.events ? body.events.join(",") : undefined },
    });
    res.json({ ...hook, secret: undefined });
  })
);

adminRouter.delete(
  "/webhooks/:id",
  requirePermission("integrations.manage"),
  asyncHandler(async (req, res) => {
    const hook = await prisma.webhook.delete({ where: { id: req.params.id } });
    await audit({ actor: actorOf(req), action: "webhook.deleted", summary: `Removed webhook “${hook.name}”` });
    res.json({ ok: true });
  })
);

adminRouter.post(
  "/webhooks/:id/test",
  requirePermission("integrations.manage"),
  asyncHandler(async (req, res) => {
    const hook = await prisma.webhook.findUnique({ where: { id: req.params.id } });
    if (!hook) throw notFound();
    res.json(await deliver(hook, "webhook.test", { message: "Test delivery from Lantern Forms", by: req.user!.name }));
  })
);

// ── Tenant list import ───────────────────────────────────────────────────

/**
 * Upload a property-management CSV as the raw request body (text/csv).
 * ?commit=1 writes; without it the response is a dry-run preview.
 * Big files come in parts (?part=2&parts=5 labels the audit event); later
 * parts may leave off the header row.
 */
adminRouter.post(
  "/import/tenants",
  requirePermission("sites.manage"),
  express.raw({ type: ["text/csv", "application/octet-stream", "text/plain"], limit: "10mb" }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest("Upload a CSV file.");
    const rows = readRows(decodeCsv(req.body));
    if (rows.length === 0) throw badRequest("That file has no rows. Expected columns: Property, Unit, Tenant.");
    const index = Number(req.query.part);
    const total = Number(req.query.parts);
    const part = Number.isInteger(index) && Number.isInteger(total) && index >= 1 && index <= total ? { index, total } : undefined;
    const summary = await importTenants(rows, { commit: req.query.commit === "1", actor: actorOf(req), part });
    res.json({ committed: req.query.commit === "1", ...summary });
  })
);

// ── Form backup (services/formBackup.ts) ─────────────────────────────────

const formBuilders = requirePermission("forms.manage", "apps.develop");

adminRouter.get("/form-backup", formBuilders, (_req, res) => res.json(backupStatus()));

// Everything below queues a job and answers at once; the jobs run one at a time in the background
// (GET /form-backup shows them in jobs, and how they went in results), so several can be clicked in a row.

/** Back up now: saves forms changed here, never over a newer version from another site. */
adminRouter.post(
  "/form-backup",
  formBuilders,
  asyncHandler(async (req, res) => {
    res.json(queueBackupJobs("backup", [null], actorOf(req)));
  })
);

const formKeyBody = z.object({ key: z.string().regex(/^(basic|code|components)\/[^/]+$/) });

/** Basic forms need forms.manage, code forms and components apps.develop. */
const canChange = (req: express.Request) => (key: string) => (req.user?.permissions ?? []).includes(key.startsWith("basic/") ? "forms.manage" : "apps.develop");

/** Bring forms in from the backup: { keys: ["basic/<slug>", "code/<slug>"] } or { all: true } (everything that differs from the backup: the backup's newest wins). */
adminRouter.post(
  "/form-backup/sync",
  formBuilders,
  asyncHandler(async (req, res) => {
    const body = z.object({ keys: z.array(formKeyBody.shape.key).max(200).optional(), all: z.boolean().optional() }).parse(req.body);
    if (!body.all && !body.keys?.length) throw badRequest("Say which forms to sync, or all.");
    const can = canChange(req);
    if (body.keys && !body.keys.every(can)) throw forbidden("You can't change one of those forms.");
    res.json(queueBackupJobs("sync", body.all ? formsToSync(can) : body.keys!, actorOf(req)));
  })
);

/** For a form that differs from the backup: this site's version wins. */
adminRouter.post(
  "/form-backup/keep",
  formBuilders,
  asyncHandler(async (req, res) => {
    const { key } = formKeyBody.parse(req.body);
    if (!canChange(req)(key)) throw forbidden("You can't change that form.");
    res.json(queueBackupJobs("keep", [key], actorOf(req)));
  })
);

/** Take a form that's only in the backup out of it. */
adminRouter.post(
  "/form-backup/remove",
  formBuilders,
  asyncHandler(async (req, res) => {
    const { key } = formKeyBody.parse(req.body);
    if (!canChange(req)(key)) throw forbidden("You can't change that form.");
    res.json(queueBackupJobs("remove", [key], actorOf(req)));
  })
);
