import { Router, type Request } from "express";
import { isOffice } from "../services/officeSites.js";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { asyncHandler, badRequest, forbidden, HttpError, notFound } from "../http.js";
import { canAccessSite, requireAuth, requirePermission } from "../auth/middleware.js";
import { resolveSite, sitesInScope } from "../services/siteScope.js";
import { loadRoster } from "../services/rosterQuery.js";
import { filterRoster, parseSearchParam } from "../services/rosterFilter.js";
import { residentPrograms } from "../services/residentProgram.js";
import { exportFilename, scopeLabel, toCsv, toPdf, toXlsx, type ExportContext } from "../services/rosterExport.js";
import { actorOf, audit, auditView, diff } from "../services/audit.js";
import { attentionHours, clientInfoEnabled } from "../services/settings.js";
import { clientFieldsView, formatSsn, programs } from "../services/clientFields.js";
import { checkNewClient, residentForm } from "../services/residentForm.js";
import { caseLeadChoices, fieldWords, PROFILE_AUDIT_ACTIONS, profileView, saveProfile } from "../services/clientProfile.js";
import {
  assertCaresFree,
  checkNewIntake,
  INTAKE_AUDIT_ACTIONS,
  intakeFieldsView,
  intakeView,
  intakeWords,
  isShelter,
  newIntakeRow,
  parseCaresId,
  saveIntake,
  sensitiveView,
  type IntakeChanges,
} from "../services/shelterIntake.js";
import { intakeDhsPdf } from "../services/shelterIntakePdf.js";
import { openSsn } from "../services/ssnCrypto.js";
import { clockFrom, cutoff, displayName, HOLD_CLOCK, isOnHold, isSentToReview, publicTenant, REVIEW_CLOCK, serializeTenant } from "../services/roster.js";
import { formerNamesAfter, nameHistory, parseFormerNames } from "../services/nameHistory.js";
import { reviewsRoster } from "../services/permissions.js";
import { residentActivity } from "../services/residentActivity.js";
import { afterRestore, moveIn, releaseForRemoval, residencyOnFor } from "../services/residency.js";

export const tenantsRouter = Router();
tenantsRouter.use(requireAuth);

const SITE_SELECT = { id: true, code: true, name: true, attentionHours: true, siteType: true } as const;

/** Audit action for "Send back to review" (see the routes near the end). */
const SENT_TO_REVIEW = "tenant.sent_to_review";

async function loadTenant(req: Request, id: string) {
  const t = await prisma.tenant.findUnique({ where: { id }, include: { site: { select: SITE_SELECT } } });
  if (!t || !canAccessSite(req, t.siteId)) throw notFound("Resident not found.");
  return t;
}

/** Natural sort for units: "2B" < "10A", "B404-C" groups by building. */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// ── List ─────────────────────────────────────────────────────────────────

tenantsRouter.get(
  "/",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    // Sent whole so the phone filters instantly. Every Lantern site together
    // is ~2,000 people; the cap is a backstop, reported as `truncated`.
    const { sites, items, hours, truncated } = await loadRoster(req, req.query);
    res.json({ items, truncated, attentionHours: sites.length === 1 ? sites[0].attentionHours ?? hours : hours });
  })
);

// ── Sync (the device's own copy) ─────────────────────────────────────────

const SYNC_PAGE = 2000;

/**
 * GET /api/tenants/sync?site=a,b[&since=ISO]
 *
 * Feeds the roster copy an iPad keeps for its sites (frontend lib/rosterStore.ts),
 * so the list opens instantly and offline, and then only changes travel.
 *
 * Without `since`: every active resident at those sites (all of mine when
 * `site` is empty), exactly as the list endpoint returns them.
 *
 * With `since`: everyone at ANY of my sites changed since then — archived
 * included, so the device drops people who left, and regardless of `site`, so
 * someone moved away from a site the device keeps is dropped there too.
 *
 * `next` goes back as `since`. It is taken before reading, a couple of seconds
 * early, so a write landing mid-read is fetched again rather than missed
 * (applying a row twice is harmless). Every write to a Tenant row moves its
 * updatedAt — activity, keep, archive, a move, an edit — and nothing in the
 * app hard-deletes one.
 */
tenantsRouter.get(
  "/sync",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const startedAt = new Date(Date.now() - 2000).toISOString();
    const hours = await attentionHours();
    const raw = typeof req.query.since === "string" ? new Date(req.query.since) : null;
    if (raw && Number.isNaN(raw.getTime())) throw badRequest("since must be an ISO time.");

    if (!raw) {
      const { sites, items, truncated } = await loadRoster(req, { site: req.query.site, status: "active" });
      res.json({
        full: true,
        items,
        truncated,
        next: startedAt,
        hasMore: false,
        sites: sites.map((s) => ({ id: s.id, code: s.code, name: s.name, attentionHours: s.attentionHours })),
        attentionHours: hours,
      });
      return;
    }

    const mine = await sitesInScope(req, undefined);
    const siteById = new Map(mine.map((s) => [s.id, s]));
    const rows = mine.length
      ? await prisma.tenant.findMany({ where: { siteId: { in: mine.map((s) => s.id) }, updatedAt: { gt: raw } }, orderBy: { updatedAt: "asc" }, take: SYNC_PAGE })
      : [];
    const hasMore = rows.length === SYNC_PAGE;
    // Their funded program, as in the list (a form's resident picker keeps it with the answer).
    const programs = await residentPrograms(rows.filter((t) => t.status === "active"));
    res.json({
      full: false,
      // Staff notes stay on the resident's own page, as in the list.
      items: rows.map((t) => ({ ...serializeTenant({ ...t, site: siteById.get(t.siteId), program: programs.get(t.id) ?? null }, hours), notes: undefined })),
      // A full page: resume just before its last row, so rows sharing that
      // timestamp aren't skipped.
      next: hasMore ? new Date(rows[rows.length - 1].updatedAt.getTime() - 1).toISOString() : startedAt,
      hasMore,
      sites: mine.map((s) => ({ id: s.id, code: s.code, name: s.name, attentionHours: s.attentionHours })),
      attentionHours: hours,
    });
  })
);

// ── Export ───────────────────────────────────────────────────────────────

/**
 * GET /api/tenants/export?format=csv|xlsx|pdf&site=…&status=…&q=…[&search=…][&inline=1]
 *
 * Same selection, tab and search as the roster screen, so the file matches what
 * was on it. `inline=1` serves the PDF for the browser to display/print rather
 * than download. Every export is audited: it's resident data leaving the app.
 */
const EXPORT_TYPES = {
  csv: { mime: "text/csv; charset=utf-8", ext: "csv" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" },
  pdf: { mime: "application/pdf", ext: "pdf" },
} as const;

tenantsRouter.get(
  "/export",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? "csv") as keyof typeof EXPORT_TYPES;
    if (!(format in EXPORT_TYPES)) throw badRequest("format must be csv, xlsx or pdf.");
    // The screen's search as it read it (services/rosterFilter.ts): applied here instead of
    // matching q as text, which a phrase like "high acuity" never would. q is still what was typed.
    const search = parseSearchParam(req.query.search);
    const loaded = await loadRoster(req, search ? { ...req.query, q: undefined } : req.query);
    const { sites, status } = loaded;
    const q = search ? String(req.query.q ?? "").trim() : loaded.q;
    const items = search ? await filterRoster(loaded.items, search, sites) : loaded.items;
    const ctx: ExportContext = {
      sites,
      isAll: typeof req.query.site !== "string" || req.query.site.trim() === "",
      status,
      q,
      items,
      generatedBy: req.user!.name,
      generatedAt: new Date(),
    };
    const body = format === "csv" ? toCsv(ctx) : format === "xlsx" ? await toXlsx(ctx) : await toPdf(ctx);
    const type = EXPORT_TYPES[format];
    const filename = exportFilename(ctx, type.ext);

    const printing = req.query.inline === "1";
    await audit({
      actor: actorOf(req),
      action: "roster.exported",
      siteId: sites.length === 1 ? sites[0].id : null,
      summary: `${printing ? "Printed" : `Exported ${format.toUpperCase()} of`} ${scopeLabel(ctx)} (${items.length} ${items.length === 1 ? "person" : "people"})`,
      changes: { format, status, q: q || undefined, sites: sites.map((s) => s.code), count: items.length },
    });

    res.setHeader("Content-Type", type.mime);
    res.setHeader("Content-Disposition", `${printing && format === "pdf" ? "inline" : "attachment"}; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(body);
  })
);

// ── Review queue ─────────────────────────────────────────────────────────

tenantsRouter.get(
  "/review",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const sites = await sitesInScope(req, req.query.site);
    const orgHours = await attentionHours();
    // Looking residents up only: the review queue isn't theirs to see.
    if (sites.length === 0 || !reviewsRoster(req.user!.permissions)) return res.json({ items: [], attentionHours: orgHours });
    // Per-site thresholds, so one OR per site. Oldest silence first.
    const rows = await prisma.tenant.findMany({
      where: {
        status: "active",
        OR: sites.map((s) => ({ siteId: s.id, attentionClockAt: { lt: cutoff(s.attentionHours ?? orgHours) } })),
      },
      include: { site: { select: SITE_SELECT } },
      orderBy: { attentionClockAt: "asc" },
      take: 500,
    });
    res.json({
      items: rows.map((t) => serializeTenant(t, orgHours)),
      attentionHours: sites.length === 1 ? sites[0].attentionHours ?? orgHours : orgHours,
    });
  })
);

// ── Detail ───────────────────────────────────────────────────────────────

tenantsRouter.get(
  "/:id",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const t = await loadTenant(req, req.params.id);
    // Changes to client information are history only for people who may see it.
    const perms = req.user?.permissions ?? [];
    const seesClientInfo = perms.includes("clients.view");
    // Who looked at the whole SSN: also for people who may see it (clients.sensitive).
    const hidden: string[] = [
      ...(seesClientInfo ? [] : PROFILE_AUDIT_ACTIONS.filter((a) => !(a === "tenant.ssn_viewed" && perms.includes("clients.sensitive")))),
      ...(perms.includes("roster.intake") ? [] : INTAKE_AUDIT_ACTIONS),
    ];
    const [{ activities, formSummary }, history, names] = await Promise.all([
      // Every form's entries about them, plus the activity log (services/residentActivity.ts).
      residentActivity(t, req.user),
      prisma.auditEvent.findMany({
        where: { tenantId: t.id, ...(hidden.length ? { action: { notIn: hidden } } : {}) },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      // Every rename, however long ago: History above stops at 40 events.
      nameHistory(t),
    ]);
    res.json({
      ...serializeTenant(t, await attentionHours()),
      activities,
      formSummary,
      history: history.map((h) => auditView(h, req.user?.permissions.includes("audit.view") ?? false)),
      nameHistory: names,
    });
  })
);

// ── Client information (services/clientFields.ts) ───────────────────────
//
// Needs the clientInfo setting on, clients.view (an Admin, or the per-person
// "Client information" switch) and, like everything here, the resident's site.
// A site with it off answers { enabled: false } so the page simply leaves the
// card out.

/** A shelter resident's SSN is sensitive (services/shelterIntake.ts): hidden without clients.sensitive. */
function shelterSsnHidden(req: Request, t: { site: { siteType: string } }) {
  return isShelter(t.site) && !req.user!.permissions.includes("clients.sensitive");
}

async function clientInfoGate(req: Request, need: "clients.view" | "clients.edit" | "clients.ssn") {
  if (!(await clientInfoEnabled())) throw notFound("Client information is turned off.");
  if (!req.user?.permissions.includes(need)) throw forbidden();
}

tenantsRouter.get(
  "/meta/client-fields",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    await clientInfoGate(req, "clients.view");
    res.json(clientFieldsView());
  })
);

/**
 * Add resident at a supportive site with case management on: the client profile
 * questions (services/residentForm.ts), the site's programs and who can be case
 * lead. Elsewhere { enabled: false }: the quick add.
 */
tenantsRouter.get(
  "/meta/resident-form",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const site = await resolveSite(req, typeof req.query.site === "string" ? req.query.site : "");
    if (!site) throw notFound("Site not found.");
    if (!(await residencyOnFor(site)) || !(await clientInfoEnabled())) return res.json({ enabled: false });
    const canEditClient = req.user!.permissions.includes("clients.edit");
    res.json({
      enabled: true,
      canEditClient,
      form: residentForm(canEditClient),
      programs: programs().filter((p) => p.site === site.code).map((p) => p.value),
      staff: await caseLeadChoices(site.id),
    });
  })
);

tenantsRouter.get(
  "/:id/profile",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    if (!(await clientInfoEnabled())) return res.json({ enabled: false });
    await clientInfoGate(req, "clients.view");
    const t = await loadTenant(req, req.params.id);
    const p = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id } });
    const hideSsn = shelterSsnHidden(req, t);
    res.json({
      enabled: true,
      canEdit: req.user!.permissions.includes("clients.edit"),
      canSeeSsn: !hideSsn && req.user!.permissions.includes("clients.ssn"),
      profile: await profileView(t, p, { hideSsn }),
    });
  })
);

/** Who can be picked as their case lead: active staff approved for the resident's site. */
tenantsRouter.get(
  "/:id/profile/staff",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    await clientInfoGate(req, "clients.edit");
    const t = await loadTenant(req, req.params.id);
    res.json(await caseLeadChoices(t.siteId));
  })
);

tenantsRouter.patch(
  "/:id/profile",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    await clientInfoGate(req, "clients.edit");
    const body = z
      .object({ version: z.number().int().min(0), changes: z.record(z.unknown()) })
      .parse(req.body);
    const t = await loadTenant(req, req.params.id);
    const before = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id } });
    const hideSsn = shelterSsnHidden(req, t);
    const saved = await saveProfile({
      tenant: t,
      before,
      version: body.version,
      changes: body.changes,
      userId: req.user!.userId,
      ...(isShelter(t.site) ? { sensitiveSsn: { canChange: !hideSsn } } : {}),
    });
    if (saved) {
      await audit({
        actor: actorOf(req),
        action: "tenant.profile_updated",
        tenantId: t.id,
        siteId: t.siteId,
        summary: `Updated client information for ${displayName(t)} (${fieldWords(saved.changed)})`,
        changes: saved.diff,
      });
    }
    res.json({
      enabled: true,
      canEdit: true,
      canSeeSsn: !hideSsn && req.user!.permissions.includes("clients.ssn"),
      profile: await profileView(t, saved?.row ?? before, { hideSsn }),
    });
  })
);

/** The whole SSN, for an Admin. Every look is written to the audit log. */
tenantsRouter.post(
  "/:id/profile/ssn",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    await clientInfoGate(req, "clients.ssn");
    const t = await loadTenant(req, req.params.id);
    const p = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id }, select: { tenantId: true, ssn: true } });
    if (!p?.ssn) throw notFound("No Social Security Number on file.");
    // Decrypted here, for this request only (services/ssnCrypto.ts).
    const ssn = openSsn(p);
    if (!ssn) throw new HttpError(503, "The Social Security Number on file couldn't be decrypted. Tell IT: the SSN encryption key may be missing or changed.");
    await audit({
      actor: actorOf(req),
      action: "tenant.ssn_viewed",
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Viewed the full Social Security Number of ${displayName(t)}`,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ ssn: formatSsn(ssn) });
  })
);

// ── Shelter intake (services/shelterIntake.ts) ──────────────────────────
//
// Shelter residents only, on every site (not behind the case management setting).
// The standard sections need roster.intake; the sensitive ones clients.sensitive,
// through their own GET that is never stored on a device (public/sw.js).

tenantsRouter.get(
  "/meta/intake-fields",
  requirePermission("roster.view"),
  asyncHandler(async (_req, res) => {
    res.json(intakeFieldsView());
  })
);

async function intakeOut(req: Request, t: { status: string }, p: Awaited<ReturnType<typeof prisma.tenantProfile.findUnique>>) {
  const perms = req.user!.permissions;
  const active = t.status === "active";
  const sensitive = perms.includes("clients.sensitive");
  return {
    enabled: true as const,
    canEdit: active && perms.includes("roster.edit"),
    canSeeSensitive: sensitive,
    canEditSensitive: active && sensitive && perms.includes("roster.edit"),
    intake: await intakeView(p),
  };
}

/** A shelter resident the person may see the intake of. */
async function intakeTenant(req: Request, need: "roster.intake" | "clients.sensitive" = "roster.intake") {
  const t = await loadTenant(req, req.params.id);
  if (!isShelter(t.site)) throw notFound("Only shelter residents have an intake.");
  if (!req.user?.permissions.includes("roster.intake") || !req.user.permissions.includes(need)) throw forbidden();
  return t;
}

tenantsRouter.get(
  "/:id/intake",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const t = await loadTenant(req, req.params.id);
    // Not a shelter, or someone who doesn't see intakes (Arete Staff): the page leaves the card out.
    if (!isShelter(t.site) || !req.user?.permissions.includes("roster.intake")) return res.json({ enabled: false });
    const p = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id } });
    res.json(await intakeOut(req, t, p));
  })
);

/** The sensitive sections. Never stored on a device: no-store here, and public/sw.js lets it by. */
tenantsRouter.get(
  "/:id/intake/sensitive",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const t = await intakeTenant(req, "clients.sensitive");
    const p = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id } });
    res.setHeader("Cache-Control", "no-store");
    res.json(sensitiveView(p));
  })
);

tenantsRouter.patch(
  "/:id/intake",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const body = z.object({ version: z.number().int().min(0), changes: z.record(z.unknown()) }).parse(req.body);
    const t = await intakeTenant(req);
    if (t.status !== "active") throw badRequest("Restore them to the roster before changing their intake.");
    const before = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id } });
    const saved = await saveIntake({
      tenant: t,
      before,
      version: body.version,
      changes: body.changes,
      canSensitive: req.user!.permissions.includes("clients.sensitive"),
      userId: req.user!.userId,
    });
    if (saved) {
      await audit({
        actor: actorOf(req),
        action: "tenant.intake_updated",
        tenantId: t.id,
        siteId: t.siteId,
        summary: `Updated the intake for ${displayName(t)} (${intakeWords(saved.changed)})`,
        // Standard answers only: sensitive ones are named in the summary, never written out.
        changes: saved.diff,
      });
    }
    res.json(await intakeOut(req, t, saved?.row ?? before));
  })
);

/** The whole SSN, for someone with clients.sensitive. Every look is written to the audit log. */
tenantsRouter.post(
  "/:id/intake/ssn",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const t = await intakeTenant(req, "clients.sensitive");
    const p = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id }, select: { tenantId: true, ssn: true } });
    if (!p?.ssn) throw notFound("No Social Security Number on file.");
    // Decrypted here, for this request only (services/ssnCrypto.ts).
    const ssn = openSsn(p);
    if (!ssn) throw new HttpError(503, "The Social Security Number on file couldn't be decrypted. Tell IT: the SSN encryption key may be missing or changed.");
    await audit({
      actor: actorOf(req),
      action: "tenant.ssn_viewed",
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Viewed the full Social Security Number of ${displayName(t)}`,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ ssn: formatSsn(ssn) });
  })
);

/**
 * The intake printed as the shelters' paper form (services/shelterIntakePdf.ts).
 * The sensitive answers, with the whole SSN, only for clients.sensitive; each
 * printout is written to the audit log. A POST: it records that, and the PDF is
 * never stored on a device.
 */
tenantsRouter.post(
  "/:id/intake/dhs-pdf",
  requirePermission("roster.view"),
  asyncHandler(async (req, res) => {
    const t = await intakeTenant(req);
    const sensitive = req.user!.permissions.includes("clients.sensitive");
    const p = await prisma.tenantProfile.findUnique({ where: { tenantId: t.id } });
    // The whole SSN is decrypted only for someone who may see it (services/ssnCrypto.ts).
    const fullSsn = sensitive ? openSsn(p) : null;
    const pdf = await intakeDhsPdf({ tenant: t, siteName: t.site.name, profile: p, sensitive, ssn: fullSsn, printedBy: req.user!.name, at: new Date() });
    await audit({
      actor: actorOf(req),
      action: "tenant.intake_exported",
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Printed the intake (DHS form) for ${displayName(t)}${fullSsn ? ", with the full Social Security Number" : sensitive ? "" : ", without the sensitive answers"}`,
    });
    const base = `Intake - ${t.lastName || t.firstName}${t.lastName ? `, ${t.firstName}` : ""}${t.caresId ? ` - CARES ${t.caresId}` : ""}`;
    const ascii = base.normalize("NFKD").replace(/[^ -~]/g, "").replace(/["\/:*?<>|]/g, "");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${ascii}.pdf"; filename*=UTF-8''${encodeURIComponent(`${base}.pdf`)}`);
    res.send(pdf);
  })
);

// ── Create ───────────────────────────────────────────────────────────────

const dateish = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v) : v === null ? null : undefined))
  .refine((d) => d === undefined || d === null || !Number.isNaN(d.getTime()), "Invalid date");

const tenantFields = {
  unit: z.string().trim().max(40).nullable().optional(),
  /** Shelters: the bed, beside the unit. */
  bed: z.string().trim().max(40).nullable().optional(),
  firstName: z.string().trim().min(1, "First name is required").max(80),
  lastName: z.string().trim().max(80).optional().default(""),
  preferredName: z.string().trim().max(80).nullable().optional(),
  moveInDate: dateish,
  notes: z.string().max(2000).nullable().optional(),
  externalId: z.string().trim().max(80).nullable().optional(),
  highAcuity: z.boolean().optional(),
  /** Shelters: the DHS CARES number (services/shelterIntake.ts parseCaresId). */
  caresId: z.string().max(40).nullable().optional(),
};

tenantsRouter.post(
  "/",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        site: z.string(),
        ...tenantFields,
        unitId: z.string().max(64).nullable().optional(),
        /** Shelters: the whole intake, { question key: answer } (services/shelterIntake.ts). */
        intake: z.record(z.unknown()).optional(),
        /** Supportive sites with case management on: their client profile, { client information key: answer } (services/residentForm.ts). */
        client: z.record(z.unknown()).optional(),
      })
      .parse(req.body);
    const site = await resolveSite(req, body.site);
    if (!site) throw badRequest("Choose a site.");
    if (isOffice(site)) throw badRequest(`${site.name} is an office: it has no roster.`);
    const { site: _s, unitId, intake: intakeRaw, client: clientRaw, ...data } = body;
    // Their client profile, checked before anything is saved: every problem comes back at once.
    let client: Record<string, unknown> | null = null;
    if (clientRaw && Object.keys(clientRaw).length) {
      if (!(await residencyOnFor(site)) || !(await clientInfoEnabled())) {
        throw badRequest("Client information is filled in when adding someone at a supportive site, with case management on.");
      }
      const checked = await checkNewClient(clientRaw, site.id, req.user!.permissions.includes("clients.edit"));
      const keys = Object.keys(checked.errors);
      if (keys.length) throw new HttpError(400, keys.length === 1 ? checked.errors[keys[0]] : `${keys.length} questions need an answer or a fix.`, { errors: checked.errors });
      if (Object.keys(checked.values).length) client = checked.values;
    }
    // A shelter adds someone with their CARES number and the whole intake; anywhere
    // else a CARES number is optional. Every problem comes back at once (details.errors).
    data.caresId = parseCaresId(data.caresId);
    let intake: IntakeChanges | null = null;
    if (isShelter(site)) {
      const errors: Record<string, string> = {};
      if (!data.caresId) errors.caresId = "CARES #: required.";
      if (!data.lastName) errors.lastName = "Last name: required.";
      if (data.moveInDate && data.moveInDate.getTime() > Date.now() + 864e5) errors.moveInDate = "Date of admission: can't be later than today.";
      try {
        intake = checkNewIntake(intakeRaw ?? {});
      } catch (e) {
        const found = e instanceof HttpError && e.status === 400 ? (e.details as { errors?: Record<string, string> } | undefined)?.errors : undefined;
        if (!found) throw e;
        Object.assign(errors, found);
      }
      const keys = Object.keys(errors);
      if (keys.length) throw new HttpError(400, keys.length === 1 ? errors[keys[0]] : `${keys.length} questions need an answer or a fix.`, { errors });
    }
    if (data.caresId) await assertCaresFree(data.caresId, (id) => canAccessSite(req, id));
    const now = new Date();
    // Case management at a supportive site: being on the roster isn't living in a
    // unit. Without a unit they're added as not moved in (kept out of pickers and
    // review); with one, they're moved in on the move-in date.
    const units = await residencyOnFor(site);
    if (!units && unitId) throw badRequest(`${site.name} has no units.`);
    // The resident and their intake together, or neither.
    let t = await prisma.$transaction(async (tx) => {
      const created = await tx.tenant.create({
        data: {
          ...data,
          unit: units ? null : data.unit || null,
          bed: data.bed || null,
          preferredName: data.preferredName || null,
          moveInDate: units ? null : data.moveInDate ?? now,
          siteId: site.id,
          createdById: req.user!.userId,
          attentionClockAt: units ? HOLD_CLOCK : now,
          movedIn: !units,
        },
        include: { site: { select: SITE_SELECT } },
      });
      if (intake) await tx.tenantProfile.create({ data: { tenantId: created.id, ...newIntakeRow(created.id, intake, req.user!.userId) } });
      return created;
    });
    let profile: Awaited<ReturnType<typeof saveProfile>> = null;
    if (client) {
      try {
        profile = await saveProfile({ tenant: t, before: null, version: 0, changes: client, userId: req.user!.userId });
      } catch (err) {
        // Checked above, so this is rare: don't leave a resident without the profile they were added with.
        await prisma.tenant.delete({ where: { id: t.id } });
        throw err;
      }
    }
    if (units && unitId) {
      try {
        await moveIn(
          { actor: actorOf(req), userId: req.user!.userId, byName: req.user!.name },
          {
            unitId,
            date: (data.moveInDate ?? now).toISOString().slice(0, 10),
            people: [{ tenantId: t.id }],
            canAccessSite: (id) => canAccessSite(req, id),
          }
        );
      } catch (err) {
        // The unit was taken or the date was wrong: don't leave half a resident behind.
        await prisma.tenant.delete({ where: { id: t.id } });
        throw err;
      }
      t = await prisma.tenant.findUniqueOrThrow({ where: { id: t.id }, include: { site: { select: SITE_SELECT } } });
    }
    await audit({
      actor: actorOf(req),
      action: "tenant.created",
      tenantId: t.id,
      siteId: site.id,
      summary: `Added ${displayName(t)}${t.caresId ? ` (CARES # ${t.caresId})` : ""}${t.unit ? ` to unit ${t.unit}` : ""}${t.bed ? `, bed ${t.bed}` : ""} at ${site.name}${t.highAcuity ? " (High Acuity)" : ""}${intake ? ", with their intake" : ""}${profile ? ", with their client information" : ""}`,
      webhook: { event: "tenant.created", data: publicTenant(t) },
    });
    if (profile?.changed.length) {
      await audit({
        actor: actorOf(req),
        action: "tenant.profile_updated",
        tenantId: t.id,
        siteId: site.id,
        summary: `Filled in client information for ${displayName(t)} as they were added (${fieldWords(profile.changed)})`,
        changes: profile.diff,
      });
    }
    res.status(201).json(serializeTenant(t, await attentionHours()));
  })
);

// ── Update (optimistic concurrency) ──────────────────────────────────────

const EDITABLE = ["unit", "bed", "firstName", "lastName", "preferredName", "moveInDate", "notes", "externalId", "highAcuity", "caresId", "siteId"] as const;
/** How an edit's summary names each field: "Updated Inez Ortiz (last name, unit)". */
const FIELD_WORDS: Record<string, string> = {
  unit: "unit", bed: "bed", firstName: "first name", lastName: "last name", preferredName: "preferred name", moveInDate: "move-in date",
  notes: "notes", externalId: "outside ID", highAcuity: "High Acuity", caresId: "CARES #", siteId: "site",
};

tenantsRouter.patch(
  "/:id",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        version: z.number().int(),
        ...Object.fromEntries(Object.entries(tenantFields).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])),
        site: z.string().optional(),
      })
      .parse(req.body) as Record<string, unknown> & { version: number; site?: string };

    const before = await loadTenant(req, req.params.id);
    if (body.moveInDate instanceof Date && isShelter(before.site) && body.moveInDate.getTime() > Date.now() + 864e5) {
      throw badRequest("Date of admission: can't be later than today.");
    }
    if ((("unit" in body && (body.unit || null) !== before.unit) || (body.site && body.site !== before.site.code && body.site !== before.siteId)) && (await residencyOnFor(before.site))) {
      throw badRequest("Units come from move-ins now: use Move in, or Transfer to move them to another unit or site.");
    }
    // The CARES number: digits only, no one else's, and a shelter resident's isn't taken away.
    if ("caresId" in body) {
      const cares = parseCaresId(body.caresId);
      if (!cares && before.caresId && isShelter(before.site)) throw badRequest("CARES #: a shelter resident's can be corrected but not removed.");
      if (cares && cares !== before.caresId) await assertCaresFree(cares, (id) => canAccessSite(req, id), before.id);
      body.caresId = cares;
    }
    const data: Record<string, unknown> = {};
    for (const k of EDITABLE) if (k in body && k !== "siteId") data[k] = body[k] === "" ? null : body[k];
    if (data.firstName === null) throw badRequest("First name is required.");
    if (data.lastName === null) data.lastName = "";

    // Moving someone between sites (a transfer) needs access to both.
    let transferTo: { id: string; name: string } | undefined;
    if (body.site) {
      const target = await resolveSite(req, body.site);
      if (target && target.id !== before.siteId) {
        data.siteId = target.id;
        transferTo = target;
      }
    }

    const changes = diff(before as unknown as Record<string, unknown>, data, [...EDITABLE]);
    if (Object.keys(changes).length === 0) {
      return res.json(serializeTenant(before, await attentionHours()));
    }
    // A rename keeps the old name for search (the audit log below keeps who and when).
    if ("firstName" in changes || "lastName" in changes || "preferredName" in changes) {
      const next = { firstName: (data.firstName as string | undefined) ?? before.firstName, lastName: (data.lastName as string | undefined) ?? before.lastName, preferredName: "preferredName" in data ? (data.preferredName as string | null) : before.preferredName };
      data.formerNames = JSON.stringify(formerNamesAfter(parseFormerNames(before.formerNames), before, next));
    }

    // The WHERE on version is the lock: if someone saved since this person
    // loaded the record, zero rows match and we report the conflict instead of
    // silently overwriting their colleague.
    const result = await prisma.tenant.updateMany({
      where: { id: before.id, version: body.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (result.count === 0) {
      const current = await loadTenant(req, before.id);
      throw new HttpError(409, "Someone else changed this resident while you were editing. Review their changes and try again.", {
        current: serializeTenant(current, await attentionHours()),
      });
    }

    const after = await loadTenant(req, before.id);
    await audit({
      actor: actorOf(req),
      action: "tenant.updated",
      tenantId: after.id,
      siteId: after.siteId,
      summary: transferTo
        ? `Moved ${displayName(after)} from ${before.site.name} to ${transferTo.name}`
        : Object.keys(changes).join() === "highAcuity"
          ? `${after.highAcuity ? "Flagged" : "Cleared High Acuity flag on"} ${displayName(after)}${after.highAcuity ? " as High Acuity" : ""}`
          : `Updated ${displayName(after)} (${Object.keys(changes).map((k) => FIELD_WORDS[k] ?? k).join(", ")})`,
      changes,
      webhook: { event: "tenant.updated", data: { ...publicTenant(after), changed: Object.keys(changes) } },
    });
    res.json(serializeTenant(after, await attentionHours()));
  })
);

// ── Archive / restore / keep ─────────────────────────────────────────────

export const ARCHIVE_REASONS = ["Moved out", "Transferred", "Hospitalized", "Incarcerated", "Deceased", "Duplicate entry", "Other"] as const;

tenantsRouter.post(
  "/:id/archive",
  requirePermission("roster.archive"),
  asyncHandler(async (req, res) => {
    const body = z
      .object({ reason: z.enum(ARCHIVE_REASONS), note: z.string().max(500).optional(), moveOutDate: dateish })
      .parse(req.body);
    const t = await loadTenant(req, req.params.id);
    if (t.status === "archived") throw badRequest(`${displayName(t)} is already removed from the roster.`);
    const now = new Date();
    const reason = body.note ? `${body.reason} — ${body.note}` : body.reason;
    const after = await prisma.tenant.update({
      where: { id: t.id },
      data: {
        status: "archived",
        archivedAt: now,
        archivedById: req.user!.userId,
        archiveReason: reason,
        moveOutDate: body.moveOutDate ?? now,
        version: { increment: 1 },
      },
      include: { site: { select: SITE_SELECT } },
    });
    await releaseForRemoval({ actor: actorOf(req), userId: req.user!.userId, byName: req.user!.name }, t, reason);
    await audit({
      actor: actorOf(req),
      action: "tenant.archived",
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Removed ${displayName(t)} from ${t.site.name} — ${reason}`,
      changes: { reason },
      webhook: { event: "tenant.archived", data: { ...publicTenant(after), reason: body.reason } },
    });
    res.json(serializeTenant(after, await attentionHours()));
  })
);

tenantsRouter.post(
  "/:id/restore",
  asyncHandler(async (req, res) => {
    const t = await loadTenant(req, req.params.id);
    if (t.status !== "archived") throw badRequest("This resident is already on the roster.");
    // Staff may undo their own removal for a short window (the Undo toast);
    // restoring anything older needs roster.restore.
    const recentOwn =
      t.archivedById === req.user!.userId && t.archivedAt && Date.now() - t.archivedAt.getTime() < 10 * 60_000;
    if (!recentOwn && !req.user!.permissions.includes("roster.restore")) throw forbidden();
    // Someone else on the roster has their CARES number now (a re-admission added fresh).
    if (t.caresId) await assertCaresFree(t.caresId, (id) => canAccessSite(req, id), t.id);
    const now = new Date();
    const after = await prisma.tenant.update({
      where: { id: t.id },
      data: {
        status: "active",
        archivedAt: null,
        archivedById: null,
        archiveReason: null,
        moveOutDate: null,
        // Undoing your own removal puts the record back exactly as it was — if
        // they were due for review, they still are. A manager restoring an
        // older removal is a fresh look, so that counts as a confirmation.
        ...(recentOwn
          ? {}
          : { lastKeptAt: now, lastKeptById: req.user!.userId, attentionClockAt: clockFrom({ ...t, lastKeptAt: now }) }),
        version: { increment: 1 },
      },
      include: { site: { select: SITE_SELECT } },
    });
    await audit({
      actor: actorOf(req),
      // Distinct action for an undo: it isn't a confirmation, and undo-keep
      // reads "tenant.restored" as one.
      action: recentOwn ? "tenant.remove_undone" : "tenant.restored",
      tenantId: t.id,
      siteId: t.siteId,
      summary: recentOwn ? `Undid removal of ${displayName(t)}` : `Restored ${displayName(t)} to ${t.site.name}`,
      webhook: { event: "tenant.restored", data: publicTenant(after) },
    });
    // Units: an undo puts them back in their unit; otherwise they come back not moved in.
    await afterRestore({ actor: actorOf(req), userId: req.user!.userId, byName: req.user!.name }, after, Boolean(recentOwn));
    res.json(serializeTenant(await loadTenant(req, t.id), await attentionHours()));
  })
);

tenantsRouter.post(
  "/:id/keep",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const t = await loadTenant(req, req.params.id);
    if (t.status !== "active") throw badRequest("Only people on the roster can be kept.");
    const now = new Date();
    const after = await prisma.tenant.update({
      where: { id: t.id },
      data: { lastKeptAt: now, lastKeptById: req.user!.userId, attentionClockAt: clockFrom({ ...t, lastKeptAt: now }) },
      include: { site: { select: SITE_SELECT } },
    });
    await audit({
      actor: actorOf(req),
      action: "tenant.kept",
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Confirmed ${displayName(t)} is still at ${t.site.name}`,
      webhook: { event: "tenant.kept", data: publicTenant(after) },
    });
    res.json(serializeTenant(after, await attentionHours()));
  })
);

/**
 * Undo your own recent Keep — the Review screen's Undo.
 *
 * The earlier "confirmed" time is rebuilt from the audit trail (the keep or
 * restore before this one), never taken from the client, so an undo can only
 * put the record back the way it was. Limited to the person who kept, within
 * ten minutes, and only while that keep is still the latest one.
 */
const UNDO_WINDOW_MS = 10 * 60_000;

tenantsRouter.post(
  "/:id/undo-keep",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const t = await loadTenant(req, req.params.id);
    // Walk the confirmation history newest-first, cancelling each keep that a
    // later undo already reversed, to find the live keep (the one being undone)
    // and the live confirmation before it.
    const events = await prisma.auditEvent.findMany({
      where: { tenantId: t.id, action: { in: ["tenant.kept", "tenant.restored", "tenant.keep_undone", SENT_TO_REVIEW] } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const live: typeof events = [];
    // Sent back to review between the keep being undone and the confirmation
    // before it: the undo puts them back in review, as they were.
    let wasSentToReview = false;
    let cancelled = 0;
    for (const e of events) {
      if (e.action === "tenant.keep_undone") cancelled++;
      else if (e.action === "tenant.kept" && cancelled > 0) cancelled--;
      else if (e.action === SENT_TO_REVIEW) {
        if (live.length === 1) wasSentToReview = true;
      } else live.push(e);
      if (live.length === 2) break;
    }
    const [latest, previous] = live;
    if (
      !latest ||
      latest.action !== "tenant.kept" ||
      latest.actorId !== req.user!.userId ||
      t.lastKeptById !== req.user!.userId ||
      Date.now() - latest.createdAt.getTime() > UNDO_WINDOW_MS
    ) {
      throw badRequest("That can't be undone any more.");
    }
    const lastKeptAt = previous?.createdAt ?? null;
    const after = await prisma.tenant.update({
      where: { id: t.id },
      data: {
        lastKeptAt,
        lastKeptById: previous?.actorId ?? null,
        attentionClockAt: wasSentToReview ? REVIEW_CLOCK : clockFrom({ ...t, lastKeptAt }),
      },
      include: { site: { select: SITE_SELECT } },
    });
    await audit({
      actor: actorOf(req),
      action: "tenant.keep_undone",
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Undid keep of ${displayName(t)} — back in review`,
      webhook: { event: "tenant.updated", data: { ...publicTenant(after), changed: ["lastKeptAt"] } },
    });
    res.json(serializeTenant(after, await attentionHours()));
  })
);

// ── Send back to review ──────────────────────────────────────────────────

/**
 * Put people back in the review queue even though they were confirmed
 * recently — e.g. a manager wants every resident at a site checked again.
 * They stay there (form activity doesn't take them out) until someone keeps or
 * removes them; see REVIEW_CLOCK. (SENT_TO_REVIEW is defined at the top.)
 */
tenantsRouter.post(
  "/:id/send-to-review",
  requirePermission("roster.edit"),
  asyncHandler(async (req, res) => {
    const t = await loadTenant(req, req.params.id);
    if (t.status !== "active") throw badRequest("Only people on the roster can be sent to review.");
    if (isOnHold(t)) throw badRequest(t.awaySince ? `${displayName(t)} is away. Mark them back first.` : `${displayName(t)} hasn't moved in yet.`);
    if (isSentToReview(t)) return res.json(serializeTenant(t, await attentionHours()));
    const after = await prisma.tenant.update({
      where: { id: t.id },
      data: { attentionClockAt: REVIEW_CLOCK },
      include: { site: { select: SITE_SELECT } },
    });
    await audit({
      actor: actorOf(req),
      action: SENT_TO_REVIEW,
      tenantId: t.id,
      siteId: t.siteId,
      summary: `Sent ${displayName(t)} back to review`,
    });
    res.json(serializeTenant(after, await attentionHours()));
  })
);

/** Everyone active at one site, in one go. Managers only (roster.archive). */
tenantsRouter.post(
  "/send-to-review",
  requirePermission("roster.archive"),
  asyncHandler(async (req, res) => {
    const body = z.object({ site: z.string().min(1, "Choose a site.") }).parse(req.body ?? {});
    const site = await resolveSite(req, body.site);
    if (!site) throw badRequest("Choose a site.");
    if (isOffice(site)) throw badRequest(`${site.name} is an office: it has no roster.`);
    const actor = actorOf(req);
    const targets = await prisma.tenant.findMany({
      // People on hold (away, not moved in) stay out of review.
      where: { siteId: site.id, status: "active", attentionClockAt: { gt: REVIEW_CLOCK, lt: HOLD_CLOCK } },
      select: { id: true },
    });
    const ids = targets.map((t) => t.id);
    if (ids.length > 0) {
      await prisma.$transaction([
        prisma.tenant.updateMany({ where: { id: { in: ids } }, data: { attentionClockAt: REVIEW_CLOCK } }),
        // One history line per person, so their page (and an undo of a later
        // keep) knows they were sent back.
        prisma.auditEvent.createMany({
          data: ids.map((tenantId) => ({
            actorId: actor.id,
            actorName: actor.name,
            action: SENT_TO_REVIEW,
            summary: `Sent back to review with everyone at ${site.name}`,
            tenantId,
            siteId: site.id,
            changes: null,
          })),
        }),
      ]);
    }
    await audit({
      actor,
      action: "roster.sent_to_review",
      siteId: site.id,
      summary: `Sent everyone at ${site.name} back to review (${ids.length} ${ids.length === 1 ? "person" : "people"})`,
      changes: { count: ids.length },
    });
    const inReview = await prisma.tenant.count({ where: { siteId: site.id, status: "active", attentionClockAt: { lte: REVIEW_CLOCK } } });
    res.json({ site: { id: site.id, code: site.code, name: site.name }, sent: ids.length, inReview });
  })
);

tenantsRouter.get("/meta/archive-reasons", (_req, res) => {
  res.json(ARCHIVE_REASONS);
});
