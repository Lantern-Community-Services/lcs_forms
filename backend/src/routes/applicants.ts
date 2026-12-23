import express, { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { asyncHandler, badRequest, contentDisposition, forbidden, HttpError, notFound } from "../http.js";
import { formatSsn } from "../services/clientFields.js";
import { openApplicantSsn } from "../services/ssnCrypto.js";
import { canAccessSite, requireAuth, requirePermission } from "../auth/middleware.js";
import { actorOf, audit, fromRequest } from "../services/audit.js";
import { sitesInScope } from "../services/siteScope.js";
import { caseManagementEnabled } from "../services/settings.js";
import type { TenantDTO } from "../services/roster.js";
import { callRouteOk } from "../ops/callRoute.js";
import { tenantsRouter } from "./tenants.js";
import { MAX_DOCUMENT_BYTES, opensInBrowser } from "../services/clientDocuments.js";
import {
  acceptApplicant,
  addApplicantDocument,
  applicantDocument,
  applicantDocumentBytes,
  applicantDocumentWords,
  applicantLeadChoices,
  applicantMeta,
  applicantReport,
  clientFor,
  createApplicant,
  isStage,
  listApplicants,
  logContact,
  markApplicantDocument,
  moveApplicant,
  planMoveIn,
  removeApplicantDocument,
  removeContact,
  setCaseLead,
  setWaiting,
  setHousehold,
  updateApplicant,
  vacancyMatches,
  type AddResident,
  type ApplicantView,
} from "../services/applicants.js";

/**
 * Applicants (services/applicants.ts): people referred for a unit at a
 * supportive site, up to the day they're accepted onto the roster. Case
 * management only: with it off every route answers 404.
 *
 * Who: people who manage a site's roster (roster.edit: Site Managers, anyone
 * with the "Can manage the roster" switch) add and move applicants at their
 * sites; people with client information (clients.view) see them; Admins both,
 * everywhere. Anyone else at the site doesn't see them at all.
 */
export const applicantsRouter = Router();
applicantsRouter.use(requireAuth);
applicantsRouter.use(
  asyncHandler(async (_req, _res, next) => {
    if (!(await caseManagementEnabled())) throw notFound("Applicants are part of case management, which is turned off.");
    next();
  })
);

const SEE = requirePermission("roster.edit", "clients.view");
const MANAGE = requirePermission("roster.edit");
const SITE_SELECT = { id: true, code: true, name: true, siteType: true, households: true } as const;
/** Client information (an application's demographics, veteran status, emergency contacts, data quality): clients.view, as on a resident's page. */
const canSeeClient = (req: Request) => Boolean(req.user?.permissions.includes("clients.view"));
const ctxOf = (req: Request) => ({ actor: actorOf(req), userId: req.user?.userId ?? null, byName: req.user?.name ?? "Someone", canSeeClient: canSeeClient(req) });
/**
 * An applicant as this person may see them: client information and the document
 * files (names and all) only with clients.view; the checklist's statuses for everyone.
 */
const outFor = (req: Request, a: ApplicantView): ApplicantView => {
  const see = canSeeClient(req);
  return { ...a, client: clientFor(a.client, see), ssn: see ? a.ssn : null, documents: see ? a.documents : { ...a.documents, items: a.documents.items.map((i) => ({ ...i, files: [] })) } };
};

/** Documents are client information: seeing and opening them needs clients.view, adding and removing clients.edit. */
function needClient(req: Request, need: "clients.view" | "clients.edit") {
  if (!req.user?.permissions.includes(need)) {
    throw forbidden(need === "clients.edit" ? "Only people who can change client information add or remove documents." : "Only people with client information see documents.");
  }
}

/** Applicants are for supportive housing: shelters and offices have none. */
async function siteFor(req: Request, raw: unknown) {
  if (typeof raw !== "string" || !raw) throw badRequest("Choose a site.");
  const site = await prisma.site.findFirst({ where: { OR: [{ code: raw }, { id: raw }] }, select: SITE_SELECT });
  if (!site || !canAccessSite(req, site.id)) throw notFound("Site not found.");
  if (site.siteType !== "supportive") throw badRequest(`${site.name} isn't a supportive site, so it takes no applicants.`);
  return site;
}

async function applicantFor(req: Request, id: string) {
  const a = await prisma.applicant.findUnique({ where: { id } });
  if (!a || !canAccessSite(req, a.siteId)) throw notFound("Applicant not found.");
  const site = await prisma.site.findUniqueOrThrow({ where: { id: a.siteId }, select: SITE_SELECT });
  return { ...a, site };
}

const optional = (max: number) => z.string().max(max).nullable().optional();
const details = {
  firstName: z.string().max(80),
  middleName: optional(80),
  lastName: z.string().max(80).optional(),
  preferredName: optional(80),
  dateOfBirth: optional(10),
  phone: optional(40),
  email: optional(200),
  program: optional(255),
  referralSource: optional(80),
  referralAgency: optional(255),
  referralDate: optional(10),
  eligibilityNotes: optional(4000),
  /** Intake answers by client information key (services/applicants.ts FORM); only the keys sent change. */
  client: z.record(z.unknown()).nullable().optional(),
  /** Their SSN: left out keeps the one on file, null clears it (clients.view; encrypted, services/ssnCrypto.ts). */
  ssn: optional(20),
};

// ── Lists ────────────────────────────────────────────────────────────────

applicantsRouter.get(
  "/meta",
  SEE,
  asyncHandler(async (req, res) => res.json(applicantMeta(canSeeClient(req), req.user!.permissions.includes("clients.ssn"))))
);

/** ?site= (codes), ?status=open|closed|all (open by default), ?stage=, ?program=. */
applicantsRouter.get(
  "/",
  SEE,
  asyncHandler(async (req, res) => {
    const sites = (await sitesInScope(req, req.query.site)).filter((s) => s.siteType === "supportive");
    const status = req.query.status === "closed" || req.query.status === "all" ? req.query.status : "open";
    const stage = typeof req.query.stage === "string" && req.query.stage ? req.query.stage : null;
    if (stage && !isStage(stage)) throw badRequest("That isn't a stage.");
    const program = typeof req.query.program === "string" && req.query.program ? req.query.program : null;
    const { items, truncated } = await listApplicants(sites, { status, stage: stage as never, program });
    res.json({
      status,
      sites: sites.map((s) => ({ id: s.id, code: s.code, name: s.name })),
      items: items.map((a) => outFor(req, a)),
      truncated,
      can: { manage: req.user!.permissions.includes("roster.edit") },
    });
  })
);

applicantsRouter.get(
  "/report",
  SEE,
  asyncHandler(async (req, res) => {
    const sites = (await sitesInScope(req, req.query.site)).filter((s) => s.siteType === "supportive");
    res.json({ ...(await applicantReport(sites)), sites: sites.map((s) => ({ id: s.id, code: s.code, name: s.name })) });
  })
);

/**
 * Who fits each vacant unit (services/applicants.ts vacancyMatches): people on the
 * roster waiting to move in, then open applicants, by the unit type they need.
 */
applicantsRouter.get(
  "/matches",
  SEE,
  asyncHandler(async (req, res) => {
    const sites = (await sitesInScope(req, req.query.site)).filter((s) => s.siteType === "supportive");
    res.json({ units: await vacancyMatches(sites.map((s) => s.id)) });
  })
);

// ── Changes ──────────────────────────────────────────────────────────────

applicantsRouter.post(
  "/",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z.object({ site: z.string(), ...details }).parse(req.body);
    const site = await siteFor(req, body.site);
    res.status(201).json(outFor(req, await createApplicant(ctxOf(req), site, body)));
  })
);

applicantsRouter.patch(
  "/:id",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z
      .object({ version: z.number().int(), site: z.string().optional(), ...details, firstName: details.firstName.optional() })
      .parse(req.body);
    const a = await applicantFor(req, req.params.id);
    const { version, site, ...input } = body;
    const toSite = site ? await siteFor(req, site) : undefined;
    res.json(outFor(req, await updateApplicant(ctxOf(req), a, version, input, toSite)));
  })
);

/**
 * Their whole SSN, decrypted for this request only: clients.ssn (Admins), as on a
 * resident's page, and each look written to the audit log.
 */
applicantsRouter.post(
  "/:id/ssn",
  SEE,
  asyncHandler(async (req, res) => {
    if (!req.user!.permissions.includes("clients.ssn")) throw forbidden("Only Admins can see the whole Social Security Number.");
    const a = await applicantFor(req, req.params.id);
    if (!a.ssn) throw notFound("No Social Security Number on file.");
    const ssn = openApplicantSsn(a);
    if (!ssn) throw new HttpError(503, "The Social Security Number on file couldn't be decrypted. Tell IT: the SSN encryption key may be missing or changed.");
    await audit({
      actor: actorOf(req),
      action: "applicant.ssn_viewed",
      siteId: a.siteId,
      summary: `Viewed the full Social Security Number of applicant ${[a.preferredName || a.firstName, a.lastName].filter(Boolean).join(" ")}`,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ ssn: formatSsn(ssn) });
  })
);

/** Move to a stage: { stage, date, viewingDate (viewing scheduled), reason (closed), note }. */
applicantsRouter.post(
  "/:id/stage",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        version: z.number().int(),
        stage: z.string().max(30),
        date: optional(10),
        viewingDate: optional(10),
        reason: optional(120),
        note: optional(2000),
      })
      .parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await moveApplicant(ctxOf(req), a, body)));
  })
);

// ── Tracking ─────────────────────────────────────────────────────────────

/** What they're waiting on: { version, waitingOn: contact | documents | funder | null, note }. */
applicantsRouter.post(
  "/:id/waiting",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z.object({ version: z.number().int(), waitingOn: z.string().max(20).nullable(), note: optional(2000) }).parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await setWaiting(ctxOf(req), a, body)));
  })
);

/** Accepted, not moved in: the day they're due to move in, or null. */
applicantsRouter.post(
  "/:id/move-in-plan",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z.object({ version: z.number().int(), date: z.string().max(10).nullable() }).parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await planMoveIn(ctxOf(req), a, body)));
  })
);

/** Who can be their case lead: active staff approved for the applicant's site. */
applicantsRouter.get(
  "/:id/staff",
  MANAGE,
  asyncHandler(async (req, res) => {
    const a = await applicantFor(req, req.params.id);
    res.json(await applicantLeadChoices(a));
  })
);

/** Their case lead: { version, caseLead: user id | null }. */
applicantsRouter.post(
  "/:id/case-lead",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z.object({ version: z.number().int(), caseLead: z.string().max(64).nullable() }).parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await setCaseLead(ctxOf(req), a, body)));
  })
);

/** Log a try at reaching them: { date, method, result, note, stopWaiting }. */
applicantsRouter.post(
  "/:id/contacts",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z
      .object({ date: optional(10), method: z.string().max(40), result: z.string().max(40), note: optional(2000), stopWaiting: z.boolean().optional() })
      .parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.status(201).json(outFor(req, await logContact(ctxOf(req), a, body)));
  })
);

applicantsRouter.delete(
  "/:id/contacts/:contactId",
  MANAGE,
  asyncHandler(async (req, res) => {
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await removeContact(ctxOf(req), a, req.params.contactId)));
  })
);

// ── Documents ────────────────────────────────────────────────────────────

/**
 * Add a file for one checklist item: the file as the raw body, its name in
 * X-File-Name (URI-encoded), as a resident's documents are sent. Permission is
 * checked before the body is read.
 */
applicantsRouter.post(
  "/:id/documents/:item",
  MANAGE,
  (req, _res, next) => {
    try {
      needClient(req, "clients.edit");
      next();
    } catch (err) {
      next(err);
    }
  },
  express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES + 1024 * 1024 }),
  asyncHandler(async (req, res) => {
    const a = await applicantFor(req, req.params.id);
    let name: string;
    try {
      name = decodeURIComponent(String(req.headers["x-file-name"] ?? ""));
    } catch {
      throw badRequest("The x-file-name header isn't readable.");
    }
    if (!Buffer.isBuffer(req.body)) throw badRequest("Send the file as the request body.");
    res.status(201).json(outFor(req, await addApplicantDocument(ctxOf(req), a, { item: req.params.item, name, data: req.body })));
  })
);

/** Open one (PDFs and photos in the browser) or, with ?download=1, save it. Every one is audited. */
applicantsRouter.get(
  "/:id/documents/:docId",
  SEE,
  asyncHandler(async (req, res) => {
    needClient(req, "clients.view");
    const a = await applicantFor(req, req.params.id);
    const doc = await applicantDocument(a, req.params.docId);
    const bytes = await applicantDocumentBytes(doc);
    const inline = opensInBrowser(doc.mime) && req.query.download !== "1";
    await audit({
      actor: actorOf(req),
      action: "applicant.document_opened",
      siteId: a.siteId,
      summary: `${inline ? "Opened" : "Downloaded"} ${applicantDocumentWords(doc)} on applicant ${a.firstName} ${a.lastName}'s application`.replace(/ +/g, " "),
      changes: { documentId: doc.id },
    });
    res.setHeader("Content-Disposition", contentDisposition(inline ? "inline" : "attachment", doc.name));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    res.type(inline ? doc.mime : "application/octet-stream").send(bytes);
  })
);

applicantsRouter.delete(
  "/:id/documents/:docId",
  MANAGE,
  asyncHandler(async (req, res) => {
    needClient(req, "clients.edit");
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await removeApplicantDocument(ctxOf(req), a, req.params.docId)));
  })
);

/** Mark a checklist item: have (seen, no copy kept), not_needed, or null to clear. */
applicantsRouter.post(
  "/:id/document-status",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z.object({ version: z.number().int(), item: z.string().max(40), mark: z.enum(["have", "not_needed"]).nullable() }).parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await markApplicantDocument(ctxOf(req), a, body)));
  })
);

/** Who's applying with them, at a household site: the whole list. */
applicantsRouter.put(
  "/:id/household",
  MANAGE,
  asyncHandler(async (req, res) => {
    const member = z.object({ firstName: z.string().max(80), lastName: optional(80), dateOfBirth: optional(10), relation: z.string().max(80) });
    const body = z.object({ version: z.number().int(), members: z.array(member).max(12) }).parse(req.body);
    const a = await applicantFor(req, req.params.id);
    res.json(outFor(req, await setHousehold(ctxOf(req), a, body)));
  })
);

/**
 * Accept: onto the roster, not moved in yet. The resident is added through the
 * roster's own Add resident route, as this person, so it checks and records
 * exactly what adding them by hand would.
 */
applicantsRouter.post(
  "/:id/accept",
  MANAGE,
  asyncHandler(async (req, res) => {
    const body = z.object({ version: z.number().int(), date: optional(10), note: optional(2000), moveInPlanned: optional(10) }).parse(req.body);
    const a = await applicantFor(req, req.params.id);
    // Only a supportive site's roster has "not moved in": anywhere else they'd count as living there.
    if (a.site.siteType !== "supportive") throw badRequest(`${a.site.name} isn't a supportive site any more. Move the applicant to one first.`);
    const addResident: AddResident = async (resident) =>
      (await callRouteOk(tenantsRouter, { method: "POST", path: "/", body: resident }, { user: req.user!, apiKey: req.apiKey, from: fromRequest(req) })) as TenantDTO;
    const done = await acceptApplicant(ctxOf(req), a, body, addResident);
    res.json({ ...done, applicant: outFor(req, done.applicant) });
  })
);
