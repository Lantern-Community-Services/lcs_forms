import { PART_RECEIVED, wholeBody } from "../services/uploadChunks.js";
import express, { Router, type Request } from "express";
import { z } from "zod";
import type { BuiltForm } from "@prisma/client";
import { prisma } from "../prisma.js";
import { deleteFiles, fileBytes } from "../services/fileStore.js";
import { HttpError, asyncHandler, badRequest, forbidden, notFound, unauthorized } from "../http.js";
import { findForm, readDoc } from "../forms/service.js";
import { canUseBuiltForm } from "../services/staffGroups.js";
import { canFollowUp, checklistFor, doneFieldsFor, loadFollowUp, requireFollowUp, setFollowUp, setFollowUpItem, wasDoneBefore } from "../services/followUp.js";
import { fillMetaFields } from "../forms/fillMeta.js";
import { clientFillValues } from "../forms/clientFill.js";
import { signEntry, signOffView } from "../services/signOff.js";
import { linkUsed, resolveShare, type ShareContext } from "../services/shareLinks.js";
import { dropSubmittedDraft } from "../services/formDrafts.js";
import { formDraftsRouter } from "./formDrafts.js";
import { actorOf } from "../services/audit.js";
import { CLINICAL_REFUSAL, PART2_NOTICE, auditClinicalView, clinicalBlocked, isClinicalForm } from "../forms/clinical.js";
import {
  canSeeEntry, canArchiveEntries, docForViewer, canVoidEntries, closedReason, editRightsOn, entryReachOf, entryRevision, visibleWhere, docForEntry, entryRow, entryWhere, exportEntries,
  fillBlocker, isFormAdmin, canTryDraft, entryScope, inOrder, liveDoc, NEWEST, saveUpload, sortedEntryIds, submitEntry, updateEntry, type EntryFilter, type EntrySort,
} from "../forms/entries.js";

/**
 * Filling in a built form (/f/<slug>, or /p/<slug> when public) and reading
 * its entries. Mounted without requireAuth: a public form works signed out,
 * and every handler below decides for itself (see forms/entries.ts).
 */
export const fillRouter = Router();

async function liveForm(req: Request) {
  const form = await findForm(req.params.slug);
  // Admins may open a form that isn't live yet (to try it); nobody else can tell it exists.
  const doc = liveDoc(form) ?? (canTryDraft(req.user) ? readDoc(form.draftSchema) : null);
  if (!doc || (form.status === "archived" && !isFormAdmin(req.user))) throw notFound("This form isn't available.");
  return { form, doc };
}

/** The share link a request came through (?share= or the body's shareToken), checked: it must open this form. */
async function shareOf(form: BuiltForm, token: unknown): Promise<ShareContext | null> {
  if (typeof token !== "string" || !token) return null;
  const share = await resolveShare(token);
  if (share.form.id !== form.id) throw new HttpError(410, "This link doesn't work any more. Ask the person who shared it with you for a new one.");
  return share;
}

/**
 * Where a share link (/s/<token>) goes: the form's slug, and whose link it is.
 * A link that doesn't work answers 410, saying nothing about the form.
 */
fillRouter.get(
  "/share/:token",
  asyncHandler(async (req, res) => {
    const { link, form } = await resolveShare(req.params.token);
    // kind "code": the page is a code form's (routes/appShare.ts), not a built form to fill in here.
    res.json({ slug: form.slug, title: form.title, kind: form.kind, sharedBy: link.userName, expiresAt: link.expiresAt });
  })
);

fillRouter.get(
  "/:slug",
  asyncHandler(async (req, res) => {
    const { form, doc } = await liveForm(req);
    const share = await shareOf(form, req.query.share);
    const blocker = form.liveSchema ? fillBlocker(form, doc, req.user, Boolean(share)) : null;
    if (blocker && !isFormAdmin(req.user)) {
      if (blocker.status === 401) throw unauthorized(blocker.message);
      throw new HttpError(blocker.status, blocker.message);
    }
    res.json({
      form: { id: form.id, slug: form.slug, title: form.title, status: form.status, version: form.liveVersion, isDraft: !form.liveSchema },
      doc: docForViewer(doc, req.user),
      closed: form.liveSchema ? await closedReason(form, doc, req.user) : "This form hasn't been published yet — you're seeing the draft because you're an admin. Submitting is off.",
      user: req.user ? { name: req.user.name, email: req.user.email } : null,
      // Everyone signed in sees at least their own entries; entriesReach says how many more. A clinical record's: only with clients.view.
      canReadEntries: Boolean(req.user) && !clinicalBlocked(form, req.user),
      entriesReach: entryReachOf(form, doc, req.user),
      isAdmin: isFormAdmin(req.user),
      ...(share ? { share: { sharedBy: share.link.userName, expiresAt: share.link.expiresAt } } : {}),
    });
  })
);

/**
 * Answers filled in from the client a Resident question picked (forms/clientFill.ts), for the
 * questions whose fill names it: ?field=<the Resident question's id>&tenant=<their id>. Signed in,
 * someone who may fill the form in and see the roster, and a client at one of their sites.
 * Client information only with clients.view; nothing at all while case management is off.
 */
fillRouter.get(
  "/:slug/client-fill",
  asyncHandler(async (req, res) => {
    if (!req.user) throw unauthorized("Sign in to fill this in.");
    if (!req.user.permissions.includes("roster.view")) throw forbidden();
    const { form, doc } = await liveForm(req);
    const blocker = form.liveSchema ? fillBlocker(form, doc, req.user) : null;
    if (blocker && !isFormAdmin(req.user)) throw new HttpError(blocker.status, blocker.message);
    const seen = docForViewer(doc, req.user);
    const rf = seen.fields.find((f) => f.id === req.query.field && f.type === "resident");
    if (!rf) throw notFound("That question isn't on this form.");
    const tenant = typeof req.query.tenant === "string" && req.query.tenant ? await prisma.tenant.findUnique({ where: { id: req.query.tenant } }) : null;
    const sites = req.user.siteIds;
    if (!tenant || (sites !== null && !sites.includes(tenant.siteId))) throw notFound("Client not found.");
    res.json({ values: await clientFillValues(seen, rf.id, tenant, req.user) });
  })
);

const submitBody = z.object({
  values: z.record(z.unknown()),
  siteCode: z.string().max(80).nullable().optional(),
  /** Never import:<id>: those are the importer's (refused in submitEntry). */
  clientId: z.string().max(100).nullable().optional(),
  codeErrors: z.record(z.string().max(300)).optional(),
  /** The published version the page showed (forms/entries.ts SubmitInput.formVersion). */
  formVersion: z.number().int().positive().nullable().optional(),
  ...fillMetaFields,
  /** Honeypot: a hidden input real people never fill in. */
  website_hp: z.string().optional(),
  /** Came through an employee's share link (/s/<token>). */
  shareToken: z.string().max(64).optional(),
  /** The saved draft these answers were carried on from (routes/formDrafts.ts): removed once filed. */
  draftId: z.string().max(64).optional(),
});

// The person's unfinished answers, saved to their account.
fillRouter.use("/:slug/drafts", formDraftsRouter);

fillRouter.post(
  "/:slug/submit",
  asyncHandler(async (req, res) => {
    const body = submitBody.parse(req.body);
    const form = await findForm(req.params.slug);
    const doc = liveDoc(form);
    if (!doc) throw notFound("This form isn't available.");
    // A bot filled the trap: act as if it worked so it doesn't try harder.
    if (body.website_hp) return res.status(201).json({ id: "ok", confirmation: doc.settings.confirmation ?? null });
    const share = await shareOf(form, body.shareToken);
    const { entry, duplicate, mine } = await submitEntry({
      form,
      values: body.values,
      siteCode: body.siteCode,
      clientId: body.clientId,
      codeErrors: body.codeErrors,
      formVersion: body.formVersion,
      user: req.user,
      source: share ? "share" : req.user ? "app" : "public",
      share: share ? { linkId: share.link.id, userId: share.link.userId, userName: share.link.userName } : null,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
      deviceKind: body.deviceKind,
      fillSeconds: body.fillSeconds,
    });
    if (share && !duplicate) await linkUsed(share.link);
    if (!share) await dropSubmittedDraft(form, req.user, body.draftId);
    // A retry gets its entry back; a clientId someone else's entry holds gets only "it's in"
    // (no id, no answers), like a code form's guest (apps/runtime.ts guestReceipt).
    res.status(duplicate ? 200 : 201).json(mine ? { id: entry.id, duplicate, values: JSON.parse(entry.data) } : { id: "", duplicate });
  })
);

/** One file for a File field, sent as the raw request body (X-File-Name header). */
fillRouter.post(
  "/:slug/files",
  express.raw({ type: () => true, limit: "11mb" }),
  asyncHandler(async (req, res) => {
    const form = await findForm(req.params.slug);
    const doc = liveDoc(form) ?? (canTryDraft(req.user) ? readDoc(form.draftSchema) : null);
    if (!doc) throw notFound("This form isn't available.");
    const share = await shareOf(form, req.query.share);
    const blocker = form.liveSchema ? fillBlocker(form, doc, req.user, Boolean(share)) : null;
    if (blocker && !isFormAdmin(req.user)) throw new HttpError(blocker.status, blocker.message);
    const field = String(req.query.field ?? "");
    const name = decodeURIComponent(String(req.headers["x-file-name"] ?? "upload"));
    // A big file comes in parts (services/uploadChunks.ts); its type rides in X-File-Type then.
    const data = await wholeBody(req, form.id, req.user?.userId ?? null);
    if (!data) return res.status(202).json(PART_RECEIVED);
    const mime = req.headers["x-file-type"] ? decodeURIComponent(String(req.headers["x-file-type"])) : String(req.headers["content-type"] ?? "");
    const row = await saveUpload(form, doc, field, { name, mime, data });
    res.status(201).json(row);
  })
);

// ── Entries ──────────────────────────────────────────────────────────────

/** The form's entries as this person may see them: whom it's open to, then its "Who sees entries". */
async function readable(req: Request) {
  if (!req.user) throw unauthorized();
  const form = await findForm(req.params.slug);
  const doc = liveDoc(form) ?? readDoc(form.draftSchema);
  if (!canUseBuiltForm(req.user, form.id)) throw forbidden("You can't see this form's entries.");
  // A clinical record (forms/clinical.ts): said plainly here; canSeeEntry and visibleWhere keep to it too.
  if (clinicalBlocked(form, req.user)) throw forbidden(CLINICAL_REFUSAL);
  return { form, doc, reach: entryReachOf(form, doc, req.user)! };
}

/** The list's filters, from the query string (and, for an export of ticked entries, `ids` in the body). */
function filterOf(req: Request): EntryFilter {
  const q = req.query;
  const bodyIds = req.method === "POST" && Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]) : null;
  const ids = bodyIds ? bodyIds.filter((x): x is string => typeof x === "string" && x.length <= 64) : undefined;
  if (ids && ids.length > 1000) throw badRequest("Tick up to 1,000 entries at a time, or export everything the filters match.");
  return {
    q: typeof q.q === "string" ? q.q : undefined,
    from: typeof q.from === "string" && q.from ? q.from : undefined,
    to: typeof q.to === "string" && q.to ? q.to : undefined,
    status: q.status === "voided" || q.status === "all" ? q.status : "active",
    starred: q.starred === "1",
    site: typeof q.site === "string" && q.site ? q.site : undefined,
    followUp: q.followUp === "open" || q.followUp === "done" ? q.followUp : undefined,
    signOff: q.signOff === "waiting" || q.signOff === "done" ? q.signOff : undefined,
    archived: q.archived === "only" || q.archived === "all" ? q.archived : "hide",
    ids,
  };
}

/** ?sort=createdAt|by|site|field:<id> and ?dir=asc|desc; newest first otherwise. */
function sortOf(req: Request): EntrySort {
  const key = typeof req.query.sort === "string" && /^(createdAt|by|site|field:[\w-]{1,64})$/.test(req.query.sort) ? req.query.sort : NEWEST.key;
  const dir = req.query.dir === "asc" ? "asc" : req.query.dir === "desc" ? "desc" : key === NEWEST.key ? "desc" : "asc";
  return { key, dir };
}

async function siteNames() {
  const sites = await prisma.site.findMany({ select: { id: true, name: true, code: true } });
  return new Map(sites.map((s) => [s.id, { name: s.name, code: s.code }]));
}

fillRouter.get(
  "/:slug/entries",
  asyncHandler(async (req, res) => {
    const { form, doc, reach } = await readable(req);
    const filter = filterOf(req);
    const visible = await visibleWhere(form, req.user, reach);
    const where = { AND: [entryWhere(form, req.user, filter), visible] };
    const take = Math.min(200, Math.max(1, Number(req.query.take) || 50));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [ids, total, sites, bySite] = await Promise.all([
      sortedEntryIds(doc, where, sortOf(req), { skip, take }),
      prisma.formEntry.count({ where }),
      siteNames(),
      // The Site filter's choices: every site with an entry under the other filters, with how many.
      prisma.formEntry.groupBy({ by: ["siteId"], where: { AND: [entryWhere(form, req.user, { ...filter, site: undefined }), visible] }, _count: { _all: true } }),
    ]);
    const rows = inOrder(ids, ids.length ? await prisma.formEntry.findMany({ where: { id: { in: ids } }, include: { _count: { select: { notes: true } } } }) : []);
    const follow = await loadFollowUp(form);
    res.json({
      form: { id: form.id, slug: form.slug, title: form.title, status: form.status, version: form.liveVersion },
      doc: docForViewer(doc, req.user),
      total,
      items: rows.map((e) => entryRow({ ...e, site: e.siteId ? sites.get(e.siteId) ?? null : null }, follow)),
      sites: bySite
        .filter((g) => g.siteId && sites.has(g.siteId))
        .map((g) => ({ id: g.siteId!, name: sites.get(g.siteId!)!.name, count: g._count._all }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      canVoid: canVoidEntries(form, doc, req.user),
      canArchive: canArchiveEntries(form, doc, req.user, reach),
      isAdmin: isFormAdmin(req.user),
      followUp: follow.enabled,
      // all: every entry; site: their sites' and their own; own: their own and the ones they were told about.
      reach,
    });
  })
);

/** Export what the filters match (GET), or just the ticked entries (POST, ids in the body). csv, xlsx or pdf. */
const exportHandler = asyncHandler(async (req, res) => {
  const { form, doc, reach } = await readable(req);
  const format = req.query.format === "xlsx" ? "xlsx" : req.query.format === "pdf" ? "pdf" : "csv";
  const where = { AND: [entryWhere(form, req.user, filterOf(req)), await visibleWhere(form, req.user, reach)] };
  const file = await exportEntries(form, doc, where, format, { sort: sortOf(req), by: req.user?.name, user: req.user, actor: actorOf(req) });
  res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
  res.type(file.mime).send(file.body);
});
fillRouter.get("/:slug/entries-export", exportHandler);
fillRouter.post("/:slug/entries-export", express.json({ limit: "1mb" }), exportHandler);

/** One entry, if this person may see it: their sites, then the form's "Who sees entries". */
async function entryIn(req: Request, form: BuiltForm, reach: "all" | "site" | "own") {
  const entry = await prisma.formEntry.findFirst({ where: { id: req.params.id, formId: form.id } });
  if (!entry) throw notFound("No such entry.");
  const ids = req.user?.siteIds;
  if (ids && entry.siteId && !ids.includes(entry.siteId) && entry.createdById !== req.user?.userId) throw forbidden("This entry is for a site you aren't assigned to.");
  if (!(await canSeeEntry(form, req.user, reach, entry))) throw forbidden("You can only see your own entries on this form.");
  return entry;
}

fillRouter.get(
  "/:slug/entries/:id",
  asyncHandler(async (req, res) => {
    const { form, doc: liveOrDraft, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    // Who opened a clinical record, and when (never its answers).
    if (isClinicalForm(form)) await auditClinicalView(actorOf(req), form, entry);
    const follow = entry.followUp ? await loadFollowUp(form) : null;
    const [doc, notes, sites, neighbours] = await Promise.all([
      docForEntry(form, entry.formVersion),
      prisma.formEntryNote.findMany({ where: { entryId: entry.id }, orderBy: { createdAt: "asc" } }),
      siteNames(),
      Promise.all([
        prisma.formEntry.findFirst({ where: { formId: form.id, status: entry.status, createdAt: { gt: entry.createdAt }, ...entryScope(req.user) }, orderBy: { createdAt: "asc" }, select: { id: true } }),
        prisma.formEntry.findFirst({ where: { formId: form.id, status: entry.status, createdAt: { lt: entry.createdAt }, ...entryScope(req.user) }, orderBy: { createdAt: "desc" }, select: { id: true } }),
      ]),
    ]);
    res.json({
      form: { id: form.id, slug: form.slug, title: form.title },
      doc: docForViewer(doc, req.user),
      entry: entryRow({ ...entry, site: entry.siteId ? sites.get(entry.siteId) ?? null : null }),
      notes,
      newerId: neighbours[0]?.id ?? null,
      olderId: neighbours[1]?.id ?? null,
      // Whether this person can mark the entry's follow-up done (or reopen it).
      canFollowUp: await canFollowUp(form, req.user, entry),
      // What they fill in when they mark it done.
      followUpFields: follow ? doneFieldsFor(follow, entry, doc?.fields ?? []) : [],
      // The things to tick off one by one, as they stand on this entry.
      followUpChecklist: follow ? checklistFor(follow, entry) : [],
      // Marked done before and opened again: marking it done again tells nobody unless they ask to.
      followUpDoneBefore: entry.followUp === "open" ? await wasDoneBefore(entry.id) : false,
      // Signatures signed after filing: each one it needs, and whether this person can sign it now.
      signOffs: entry.signOff ? await signOffView(form, doc, entry, req.user) : [],
      // A clinical record: printed with the 42 CFR Part 2 notice (forms/clinical.ts).
      clinicalNotice: isClinicalForm(form) ? PART2_NOTICE : null,
      canVoid: canVoidEntries(form, liveOrDraft, req.user),
      canArchive: canArchiveEntries(form, liveOrDraft, req.user, reach),
      isAdmin: isFormAdmin(req.user),
      // Whether this person can change its answers: as an Admin, or adding to it later (settings.editLater).
      editAs: editRightsOn(form, req.user, entry),
      // Sent back with an edit: answers changed by someone else since then refuse it (409).
      revision: entryRevision(entry),
    });
  })
);

fillRouter.patch(
  "/:slug/entries/:id",
  asyncHandler(async (req, res) => {
    const { form, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    const as = editRightsOn(form, req.user, entry);
    if (!as) {
      if (!liveDoc(form)?.settings.editLater) throw forbidden("Only admins can edit entries on this form.");
      throw forbidden(entry.status !== "active" || entry.archivedAt ? "This entry is voided or archived, so it can't be changed." : "You can't fill in this form, so you can't change its entries.");
    }
    const { values, revision } = z.object({ values: z.record(z.unknown()), revision: z.string().max(64).optional() }).parse(req.body);
    const updated = await updateEntry(form, entry, values, { name: req.user!.name, as, revision });
    res.json({ ...entryRow(updated), revision: entryRevision(updated) });
  })
);

fillRouter.post(
  "/:slug/entries/:id/void",
  asyncHandler(async (req, res) => {
    const { form, doc, reach } = await readable(req);
    if (!canVoidEntries(form, doc, req.user)) throw forbidden("You can't void entries.");
    const entry = await entryIn(req, form, reach);
    const { reason, restore } = z.object({ reason: z.string().trim().max(500).optional(), restore: z.boolean().optional() }).parse(req.body);
    if (restore) {
      if (!isFormAdmin(req.user)) throw forbidden("Only admins can restore a voided entry.");
      await prisma.formEntry.update({ where: { id: entry.id }, data: { status: "active", voidedAt: null, voidedByName: null, voidReason: null } });
      await prisma.formEntryNote.create({ data: { entryId: entry.id, kind: "system", authorName: req.user!.name, body: "Restored (no longer void)." } });
    } else {
      if (!reason) throw badRequest("Say why this entry is being voided.");
      await prisma.formEntry.update({ where: { id: entry.id }, data: { status: "voided", voidedAt: new Date(), voidedByName: req.user!.name, voidReason: reason } });
      await prisma.formEntryNote.create({ data: { entryId: entry.id, kind: "system", authorName: req.user!.name, body: `Voided: ${reason}` } });
    }
    res.json({ ok: true });
  })
);

/** Mark an entry's follow-up done, with what was done, or open it again. Its people and Admins only. */
fillRouter.post(
  "/:slug/entries/:id/follow-up",
  asyncHandler(async (req, res) => {
    const body = z.object({ done: z.boolean(), note: z.string().max(2000).optional(), values: z.record(z.string().max(4000)).optional(), tellAgain: z.boolean().optional() }).parse(req.body);
    const { form, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    await requireFollowUp(form, req.user, entry);
    const updated = await setFollowUp(form, entry, { userId: req.user!.userId, name: req.user!.name }, body);
    const sites = await siteNames();
    res.json(entryRow({ ...updated, site: updated.siteId ? sites.get(updated.siteId) ?? null : null }));
  })
);

/** Sign one of an entry's sign-offs (a supervisor's signature): the people it names, and Admins; never whoever filed it. */
fillRouter.post(
  "/:slug/entries/:id/sign",
  asyncHandler(async (req, res) => {
    if (!req.user) throw unauthorized("Sign in to sign it.");
    const body = z.object({ field: z.string().min(1).max(64), signature: z.string().max(700_000), values: z.record(z.unknown()).optional() }).parse(req.body);
    const { form, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    const doc = await docForEntry(form, entry.formVersion);
    const updated = await signEntry(form, doc, entry, req.user, body);
    const sites = await siteNames();
    res.json({ entry: entryRow({ ...updated, site: updated.siteId ? sites.get(updated.siteId) ?? null : null }), signOffs: await signOffView(form, doc, updated, req.user) });
  })
);

/**
 * Archive entries (put dealt-with ones away) or bring them back: the ticked
 * ones (ids in the body), or every one the filters match. Admins, people who
 * can void, and anyone who sees every entry of the form.
 */
fillRouter.post(
  "/:slug/entries-archive",
  asyncHandler(async (req, res) => {
    const { archived } = z.object({ archived: z.boolean(), ids: z.array(z.string().max(64)).max(1000).optional() }).parse(req.body);
    const { form, doc, reach } = await readable(req);
    if (!canArchiveEntries(form, doc, req.user, reach)) throw forbidden("You can't archive this form's entries.");
    const filter = filterOf(req);
    // Archiving acts on what isn't archived yet, bringing back on what is, whatever the list was showing.
    const where = { AND: [entryWhere(form, req.user, { ...filter, archived: archived ? "hide" : "only" }), await visibleWhere(form, req.user, reach)] };
    const rows = await prisma.formEntry.findMany({ where, select: { id: true }, take: 5000 });
    if (!rows.length) return res.json({ count: 0 });
    const ids = rows.map((r) => r.id);
    const by = req.user!.name.slice(0, 255);
    await prisma.formEntry.updateMany({ where: { id: { in: ids } }, data: archived ? { archivedAt: new Date(), archivedByName: by } : { archivedAt: null, archivedByName: null } });
    await prisma.formEntryNote.createMany({ data: ids.map((entryId) => ({ entryId, kind: "system", authorName: by, body: archived ? "Archived." : "Brought back from the archive." })) });
    res.json({ count: ids.length });
  })
);

/** Tick one of an entry's follow-up checklist items off, or untick it. Its people and Admins only. */
fillRouter.post(
  "/:slug/entries/:id/follow-up/items",
  asyncHandler(async (req, res) => {
    const body = z.object({ item: z.string().min(1).max(40), done: z.boolean().optional(), removed: z.boolean().optional() }).parse(req.body);
    const { form, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    await requireFollowUp(form, req.user, entry);
    const updated = await setFollowUpItem(form, entry, { userId: req.user!.userId, name: req.user!.name }, body);
    const sites = await siteNames();
    res.json(entryRow({ ...updated, site: updated.siteId ? sites.get(updated.siteId) ?? null : null }));
  })
);

fillRouter.post(
  "/:slug/entries/:id/star",
  asyncHandler(async (req, res) => {
    const { form, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    const { starred } = z.object({ starred: z.boolean() }).parse(req.body);
    await prisma.formEntry.update({ where: { id: entry.id }, data: { starred } });
    res.json({ ok: true });
  })
);

fillRouter.post(
  "/:slug/entries/:id/notes",
  asyncHandler(async (req, res) => {
    const { form, reach } = await readable(req);
    const entry = await entryIn(req, form, reach);
    const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
    const note = await prisma.formEntryNote.create({ data: { entryId: entry.id, kind: "note", authorName: req.user!.name, body } });
    res.status(201).json(note);
  })
);

fillRouter.delete(
  "/:slug/entries/:id",
  asyncHandler(async (req, res) => {
    const { form, reach } = await readable(req);
    if (!isFormAdmin(req.user)) throw forbidden("Only admins can delete entries.");
    const entry = await entryIn(req, form, reach);
    await deleteFiles({ entryId: entry.id });
    await prisma.formEntry.delete({ where: { id: entry.id } });
    res.json({ ok: true });
  })
);

fillRouter.get(
  "/:slug/files/:fileId",
  asyncHandler(async (req, res) => {
    const { form, reach } = await readable(req);
    const file = await prisma.formFile.findFirst({ where: { id: req.params.fileId, formId: form.id } });
    if (!file) throw notFound("No such file.");
    if (file.entryId) {
      req.params.id = file.entryId;
      const entry = await entryIn(req, form, reach);
      if (isClinicalForm(form)) await auditClinicalView(actorOf(req), form, entry, { fileId: file.id });
    } else if (reach !== "all") throw forbidden("You can't see this file.");
    const inline = /^(image\/|application\/pdf$)/.test(file.mime) && req.query.download !== "1";
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(file.name)}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    // Uploaded content is shown as a file, never as a page of this site.
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    res.type(inline ? file.mime : "application/octet-stream").send(await fileBytes(file));
  })
);
