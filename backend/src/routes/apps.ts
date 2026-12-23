import { PART_RECEIVED, wholeBody } from "../services/uploadChunks.js";
import express, { Router, type Request } from "express";
import { z } from "zod";
import { asyncHandler, badRequest, contentDisposition, forbidden } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { actorOf, audit } from "../services/audit.js";
import { buildExport, exportSpec } from "../apps/exports.js";
import { exportCodeEntries, exportQueryOf } from "../apps/entryExport.js";
import { deleteForm, listVersions, setCatalog, setFormStatus } from "../forms/service.js";
import { buildProject } from "../apps/compile.js";
import { checkFiles, type Files, type Manifest } from "../apps/project.js";
import { pageAnchors } from "../apps/tutorialAnchors.js";
import type { FormTutorial } from "../forms/engine.js";
import { APP_GUIDE } from "../apps/guide.js";
import { SDK_TYPES } from "../apps/sdkText.js";
import { DESIGN_BRIEF } from "../apps/designBrief.js";
import {
  collectionGet, collectionList, collectionPut, collectionRemove, createEntry, findCodeForm, getEntry, isDeveloper, listEntries, loadApp,
  loadLiveApp, requireOpen, restoreEntry, runAction, voidEntry, updateEntry, entryHistory, type ClientEntryQuery,
} from "../apps/runtime.js";
import { readAppFile, uploadAppFile } from "../apps/files.js";
import { fileBytes } from "../services/fileStore.js";
import { allowReading, readReceipt, ReceiptError, receiptReaderReady } from "../services/receiptReader.js";
import { identifyProduct, readInvoice } from "../services/invoiceReader.js";
import { LookupError, lookupProduct, productLookupReady } from "../services/productLookup.js";
import { fillMetaFields } from "../forms/fillMeta.js";
import { appLanguages } from "../apps/languages.js";
import { noteActionFailure } from "../services/devlog.js";
import {
  createProject, draftFiles, duplicateProject, exportProject, importProject, listProjects, projectDetail, publishProject, restoreProjectVersion,
  saveProject, versionFiles,
} from "../apps/service.js";

/**
 * Code forms.
 *   /api/apps/projects/…   building them (apps.develop: Admins and Developers)
 *   /api/apps/:slug/…      using them — what the SDK in a page calls; access from the form's own form.json
 * `?draft=1` on a runtime call uses the unpublished draft (developers only, for the editor's preview).
 */
export const appsRouter = Router();
appsRouter.use(requireAuth);

// ── Building ─────────────────────────────────────────────────────────────

const dev = requirePermission("apps.develop", "forms.manage");

appsRouter.get("/guide", dev, (_req, res) => res.type("text/markdown").send(APP_GUIDE()));
appsRouter.get("/sdk.d.ts", dev, (_req, res) => res.type("text/plain").send(SDK_TYPES));
/** For design work (Claude Design and the handoff exports): tokens, components, layout rules. */
appsRouter.get("/design-brief", dev, (_req, res) => res.type("text/markdown").send(DESIGN_BRIEF()));

appsRouter.get("/projects", dev, asyncHandler(async (req, res) => res.json(await listProjects({ includeArchived: req.query.archived === "1" }))));

appsRouter.post(
  "/projects",
  dev,
  asyncHandler(async (req, res) => {
    const body = z.object({ title: z.string().max(200).optional(), files: z.unknown().optional(), slug: z.string().optional() }).parse(req.body);
    res.status(201).json(projectDetail(await createProject(body, actorOf(req))));
  })
);

appsRouter.post(
  "/import",
  dev,
  asyncHandler(async (req, res) => {
    const body = z.object({ payload: z.unknown(), withEntries: z.boolean().optional() }).parse(req.body);
    res.status(201).json(await importProject(body.payload, actorOf(req), { withEntries: body.withEntries }));
  })
);

appsRouter.get("/projects/:id", dev, asyncHandler(async (req, res) => res.json(projectDetail(await findCodeForm(req.params.id)))));

appsRouter.put(
  "/projects/:id",
  dev,
  asyncHandler(async (req, res) => {
    const body = z.object({ files: z.unknown(), revision: z.number().int().optional(), slug: z.string().optional() }).parse(req.body);
    res.json(projectDetail(await saveProject(req.params.id, { ...body, files: body.files }, actorOf(req))));
  })
);

/** Compile without saving (the given files, or the saved draft) — errors with file and line. */
appsRouter.post(
  "/projects/:id/build",
  dev,
  asyncHandler(async (req, res) => {
    const form = await findCodeForm(req.params.id);
    const files = req.body?.files ? checkFiles(req.body.files).files : draftFiles(form);
    if (!files) throw badRequest("Those files aren't valid.");
    const r = await buildProject(files);
    res.json(r.ok ? { ok: true, warnings: r.build.warnings, hash: r.build.hash } : r);
  })
);

/**
 * For the editor's tutorial panel: each page with the data-tour anchors written in
 * it (the given unsaved files, or the saved draft), and the live tutorial, so "show
 * it again" can go past its version. Lenient about the rest of form.json, so the
 * picker keeps working while something else in it is half-typed.
 */
appsRouter.post(
  "/projects/:id/tutorial",
  dev,
  asyncHandler(async (req, res) => {
    const form = await findCodeForm(req.params.id);
    const files = req.body?.files ? checkFiles(req.body.files).files : draftFiles(form);
    if (!files) throw badRequest("Those files aren't valid.");
    const json = (text: string | undefined): Record<string, unknown> | null => {
      try {
        const v = JSON.parse(text ?? "");
        return v && typeof v === "object" && !Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    };
    const raw = json(files["form.json"]);
    const pages = (Array.isArray(raw?.pages) ? (raw.pages as Record<string, unknown>[]) : [])
      .filter((p) => p && typeof p.id === "string" && typeof p.file === "string")
      .map((p) => ({
        id: p.id as string,
        label: typeof p.label === "string" ? p.label : (p.id as string),
        file: p.file as string,
        hidden: p.hidden === true,
        views: p.views && typeof p.views === "object" && !Array.isArray(p.views) ? (p.views as Record<string, string>) : undefined,
      }));
    const anchors = pageAnchors(files, { pages } as unknown as Manifest);
    let live: FormTutorial | null = null;
    if (form.liveSchema) {
      const published = json(form.liveSchema) as { files?: Files } | null;
      live = (json(published?.files?.["form.json"])?.tutorial as FormTutorial | undefined) ?? null;
    }
    res.json({ pages: pages.map(({ views: _v, ...p }) => ({ ...p, anchors: anchors[p.id] ?? [] })), live });
  })
);

appsRouter.post(
  "/projects/:id/publish",
  dev,
  asyncHandler(async (req, res) => {
    const { note } = z.object({ note: z.string().max(300).optional() }).parse(req.body ?? {});
    res.json(projectDetail(await publishProject(req.params.id, actorOf(req), note)));
  })
);

appsRouter.post(
  "/projects/:id/status",
  dev,
  asyncHandler(async (req, res) => {
    const { status } = z.object({ status: z.enum(["published", "closed", "archived", "draft"]) }).parse(req.body);
    const form = await findCodeForm(req.params.id);
    res.json(projectDetail(await setFormStatus(form.id, status, actorOf(req))));
  })
);

appsRouter.post("/projects/:id/duplicate", dev, asyncHandler(async (req, res) => res.status(201).json(projectDetail(await duplicateProject(req.params.id, actorOf(req))))));

appsRouter.put(
  "/projects/:id/catalog",
  dev,
  asyncHandler(async (req, res) => {
    const { categoryId } = z.object({ categoryId: z.string().nullable() }).parse(req.body);
    const form = await findCodeForm(req.params.id);
    await setCatalog(form.id, categoryId, actorOf(req));
    res.json(projectDetail(await findCodeForm(form.id)));
  })
);

appsRouter.get("/projects/:id/versions", dev, asyncHandler(async (req, res) => res.json(await listVersions((await findCodeForm(req.params.id)).id))));

appsRouter.get(
  "/projects/:id/versions/:version",
  dev,
  asyncHandler(async (req, res) => {
    const files = await versionFiles((await findCodeForm(req.params.id)).id, Number(req.params.version));
    if (!files) throw badRequest("No such version.");
    res.json({ files });
  })
);

appsRouter.post(
  "/projects/:id/versions/:version/restore",
  dev,
  asyncHandler(async (req, res) => res.json(projectDetail(await restoreProjectVersion(req.params.id, Number(req.params.version), actorOf(req)))))
);

appsRouter.get(
  "/projects/:id/export",
  dev,
  asyncHandler(async (req, res) => {
    const bundle = await exportProject(req.params.id, { data: req.query.data === "1" });
    res.setHeader("Content-Disposition", `attachment; filename="${bundle.slug}.lcsapp.json"`);
    res.type("application/json").send(JSON.stringify(bundle, null, 2));
  })
);

appsRouter.delete(
  "/projects/:id",
  dev,
  asyncHandler(async (req, res) => {
    const form = await findCodeForm(req.params.id);
    const { withEntries } = z.object({ withEntries: z.boolean().optional() }).parse(req.body ?? {});
    await deleteForm(form.id, actorOf(req), { withEntries });
    res.json({ ok: true });
  })
);

// ── Using ────────────────────────────────────────────────────────────────

async function appFor(req: Request) {
  const draft = req.query.draft === "1";
  // Viewing as someone (View as), a developer can still try a draft out as them: it opens, and answers as it would for them.
  const viewerDevelops = Boolean(req.user?.viewAs && isDeveloper({ ...req.user, permissions: req.user.viewAs.permissions }));
  if (draft && !isDeveloper(req.user) && !viewerDevelops) throw forbidden("Only developers can open a draft.");
  if (!draft) return loadLiveApp(req.params.slug);
  return loadApp(await findCodeForm(req.params.slug), true);
}

/** Everything the host needs to show a code form to this person. */
appsRouter.get(
  "/:slug/runtime",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    const a = requireOpen(app, req.user!);
    const u = req.user!;
    res.json({
      form: { id: app.form.id, slug: app.form.slug, title: app.manifest.title, status: app.form.status, version: app.form.liveVersion, draft: app.draft },
      pages: a.pages.map((p) => ({ id: p.id, label: p.label, fullHeight: Boolean(p.fullHeight), hidden: Boolean(p.hidden), nav: p.nav ?? "auto", width: p.width ?? "tablet" })),
      code: Object.fromEntries(Object.entries(app.build.pages).filter(([k]) => a.pages.some((p) => p.id === k.split("@")[0]))),
      css: app.build.css,
      hash: app.build.hash,
      user: { id: u.userId, name: u.name, email: u.email, roleKey: u.roleKey, roleName: u.roleName, permissions: u.permissions, siteIds: u.siteIds },
      canEdit: isDeveloper(u),
      // form.json "shareLink": staff can share it by link (/f/<slug>/share) for people without an account.
      shareable: Boolean(app.manifest.shareLink) && !app.draft,
      // Sees everyone's entries (else only their own): from the form's "Who sees entries".
      canReadAll: a.readAll,
      // The Export dialog (apps/entryExport.ts): the form lays entries out as their paper form, and what it offers.
      paperExport: Boolean(app.manifest.pdf?.action),
      exportSettings: app.manifest.export ?? null,
      offlineActions: app.manifest.offline?.actions ?? [],
      // form.json "links": the outside pages app.openLink may open.
      links: app.manifest.links ?? [],
      // The client picks this person's steps (tutorialStepsFor); roles aren't secret.
      tutorial: app.manifest.tutorial ?? null,
      // Optional platform features this site has switched on.
      ai: { receipts: receiptReaderReady() },
      products: productLookupReady(),
      // form.json "languages" the site has on, and their words (apps/languages.ts).
      ...(await appLanguages(app)),
    });
  })
);

const entryQuery = (q: Request["query"]): ClientEntryQuery => ({
  site: typeof q.site === "string" && q.site ? q.site : undefined,
  tenantId: typeof q.tenantId === "string" ? q.tenantId : undefined,
  from: typeof q.from === "string" && q.from ? q.from : undefined,
  to: typeof q.to === "string" && q.to ? q.to : undefined,
  status: q.status === "voided" || q.status === "all" ? q.status : "active",
  search: typeof q.search === "string" ? q.search : undefined,
  mine: q.mine === "1" || q.mine === "true",
  // "fields=" (an empty list) asks for no data fields; leaving it out asks for all of them.
  fields: typeof q.fields === "string" ? (q.fields ? q.fields.split(",").slice(0, 50) : []) : undefined,
  order: q.order === "oldest" ? "oldest" : "newest",
  limit: q.limit ? Number(q.limit) : undefined,
  offset: q.offset ? Number(q.offset) : undefined,
});

appsRouter.get("/:slug/entries", asyncHandler(async (req, res) => res.json(await listEntries(await appFor(req), req.user!, entryQuery(req.query)))));
appsRouter.get("/:slug/entries/:id", asyncHandler(async (req, res) => res.json(await getEntry(await appFor(req), req.user!, req.params.id))));

appsRouter.post(
  "/:slug/entries",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        data: z.record(z.unknown()),
        site: z.string().max(80).nullable().optional(),
        tenantId: z.string().max(60).nullable().optional(),
        occurredAt: z.string().max(40).nullable().optional(),
        clientId: z.string().max(100).nullable().optional(),
        override: z.string().max(500).nullable().optional(),
        ...fillMetaFields,
      })
      .parse(req.body);
    const app = await appFor(req);
    const out = await createEntry(app, req.user!, { ...body, ip: req.ip, userAgent: req.headers["user-agent"] });
    const status = out.status === "saved" ? 201 : out.status === "needs_override" ? 409 : 422;
    res.status(status).json({ ...out, logs: app.draft ? out.logs : undefined });
  })
);

appsRouter.put(
  "/:slug/entries/:id",
  asyncHandler(async (req, res) => {
    const body = z.object({ data: z.record(z.unknown()), reason: z.string().max(500).nullable().optional() }).parse(req.body);
    const app = await appFor(req);
    const out = await updateEntry(app, req.user!, req.params.id, body);
    res.status(out.status === "saved" ? 200 : 422).json({ ...out, logs: app.draft ? out.logs : undefined });
  })
);

appsRouter.get("/:slug/entries/:id/history", asyncHandler(async (req, res) => res.json(await entryHistory(await appFor(req), req.user!, req.params.id))));

/**
 * A photo or file, sent as the raw body (always application/octet-stream, so no
 * body parser touches it); its name, type and label ride in headers.
 */
appsRouter.post(
  "/:slug/files",
  express.raw({ type: () => true, limit: "11mb" }),
  asyncHandler(async (req, res) => {
    const header = (h: string) => decodeURIComponent(String(req.headers[h] ?? ""));
    const app = await appFor(req);
    requireOpen(app, req.user!);
    // A big file comes in parts (services/uploadChunks.ts).
    const data = await wholeBody(req, app.form.id, req.user!.userId);
    if (!data) return res.status(202).json(PART_RECEIVED);
    const ref = await uploadAppFile(app, req.user!, { name: header("x-file-name") || "file", mime: header("x-file-type"), label: header("x-file-label"), data });
    res.status(201).json(ref);
  })
);

appsRouter.get(
  "/:slug/files/:fileId",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    requireOpen(app, req.user!);
    const file = await readAppFile(app, req.user!, req.params.fileId, (entryId) => getEntry(app, req.user!, entryId));
    const inline = /^(image\/(png|jpe?g|gif|webp|heic|heif)|application\/pdf)$/.test(file.mime) && req.query.download !== "1";
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(file.name)}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=3600");
    // Uploaded content is shown as a file, never as a page of this site.
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    res.type(inline ? file.mime : "application/octet-stream").send(await fileBytes(file));
  })
);

/**
 * Read one of the form's uploaded files as a receipt with Claude (ai.readReceipt): date, store, total,
 * what was bought and a suggested program code from the page's list. Only files this person can read.
 */
appsRouter.post(
  "/:slug/ai/receipt",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        fileId: z.string().min(1).max(60),
        codes: z.array(z.object({ code: z.string().max(40), label: z.string().max(200) })).max(300).optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .parse(req.body);
    if (!receiptReaderReady()) return res.status(503).json({ error: "Receipt reading isn't set up on this site yet." });
    const app = await appFor(req);
    requireOpen(app, req.user!);
    if (!allowReading(req.user!.userId)) return res.status(429).json({ error: "That's a lot of receipts in an hour. Wait a little, then try again." });
    const file = await readAppFile(app, req.user!, body.fileId, (entryId) => getEntry(app, req.user!, entryId));
    try {
      const reading = await readReceipt({ bytes: await fileBytes(file), mime: file.mime, name: file.name }, { codes: body.codes, from: body.from, to: body.to });
      res.json(reading);
    } catch (e) {
      if (e instanceof ReceiptError) return res.status(e.status).json({ error: e.message });
      console.error("[receipt] failed", e);
      res.status(502).json({ error: "The receipt couldn't be read just now. Try again, or fill the row in by hand." });
    }
  })
);

/**
 * Read an invoice or packing slip with Claude (ai.readInvoice): one PDF, or photos of one invoice's pages
 * (up to 8, in order). Gives the header (supplier, number, date, ship-to and the matching site from the
 * page's list) and every product line, with the server's own arithmetic checks.
 */
appsRouter.post(
  "/:slug/ai/invoice",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        fileIds: z.array(z.string().min(1).max(60)).min(1).max(8),
        sites: z.array(z.object({ code: z.string().max(80), name: z.string().max(120), address: z.string().max(200).optional() })).max(100).optional(),
        categories: z.array(z.string().max(60)).max(60).optional(),
      })
      .parse(req.body);
    if (!receiptReaderReady()) return res.status(503).json({ error: "Reading with Claude isn't set up on this site yet." });
    const app = await appFor(req);
    requireOpen(app, req.user!);
    if (!allowReading(req.user!.userId)) return res.status(429).json({ error: "That's a lot of readings in an hour. Wait a little, then try again." });
    const files = await Promise.all(body.fileIds.map((id) => readAppFile(app, req.user!, id, (entryId) => getEntry(app, req.user!, entryId))));
    try {
      const reading = await readInvoice(
        await Promise.all(files.map(async (f) => ({ bytes: await fileBytes(f), mime: f.mime, name: f.name }))),
        { sites: body.sites, categories: body.categories }
      );
      res.json(reading);
    } catch (e) {
      if (e instanceof ReceiptError) return res.status(e.status).json({ error: e.message });
      console.error("[invoice] failed", e);
      res.status(502).json({ error: "The invoice couldn't be read just now. Try again, or enter the delivery by hand." });
    }
  })
);

/**
 * Say what a product photo shows and which of the page's items it could be (ai.identifyProduct), for an
 * item whose barcode the form doesn't know yet. choices: the form's item list (id, name, detail).
 */
appsRouter.post(
  "/:slug/ai/product",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        fileId: z.string().min(1).max(60),
        choices: z.array(z.object({ id: z.string().max(80), name: z.string().max(200), detail: z.string().max(200).optional() })).max(3000),
      })
      .parse(req.body);
    if (!receiptReaderReady()) return res.status(503).json({ error: "Reading with Claude isn't set up on this site yet." });
    const app = await appFor(req);
    requireOpen(app, req.user!);
    if (!allowReading(req.user!.userId)) return res.status(429).json({ error: "That's a lot of readings in an hour. Wait a little, then try again." });
    const file = await readAppFile(app, req.user!, body.fileId, (entryId) => getEntry(app, req.user!, entryId));
    try {
      res.json(await identifyProduct({ bytes: await fileBytes(file), mime: file.mime, name: file.name }, body.choices));
    } catch (e) {
      if (e instanceof ReceiptError) return res.status(e.status).json({ error: e.message });
      console.error("[product] failed", e);
      res.status(502).json({ error: "The photo couldn't be read just now. Pick the item by hand." });
    }
  })
);

/**
 * What a barcode is, from public product databases (products.lookup): name, brand, size and a photo as a
 * data URL. Only the number leaves the site (services/productLookup.ts). Signed-in people only.
 */
appsRouter.post(
  "/:slug/products/lookup",
  asyncHandler(async (req, res) => {
    const body = z.object({ barcode: z.string().min(1).max(40) }).parse(req.body);
    if (!productLookupReady()) return res.status(503).json({ error: "Looking up barcodes is switched off on this site." });
    const app = await appFor(req);
    requireOpen(app, req.user!);
    if (req.user!.guest) return res.status(403).json({ error: "Sign in to look up barcodes." });
    if (!allowReading(`lookup:${req.user!.userId}`, 600)) return res.status(429).json({ error: "That's a lot of lookups in an hour. Wait a little, then try again." });
    try {
      res.json(await lookupProduct(body.barcode));
    } catch (e) {
      if (e instanceof LookupError) return res.status(e.status).json({ error: e.message });
      console.error("[product-lookup] failed", e);
      res.status(502).json({ error: "The barcode couldn't be looked up just now. Take a photo instead." });
    }
  })
);

/**
 * The form's entries as a CSV, Excel or PDF file, without code in the form: the Export button in its
 * header, and Claude's export_entries (apps/entryExport.ts). ?format=csv|xlsx|pdf plus the filters
 * (from, to, site, search, resident, ids, mine, includeVoided); inline=1 for printing.
 */
appsRouter.get(
  "/:slug/entries-export",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    const q = exportQueryOf(req.query as Record<string, unknown>);
    const file = await exportCodeEntries(app, req.user!, q);
    const printing = req.query.inline === "1";
    await audit({
      actor: actorOf(req),
      action: "apps.exported",
      summary: `${printing ? "Printed" : `Exported ${q.format.toUpperCase()} of`} entries from code form “${app.manifest.title}”`,
      changes: { format: q.format, from: q.from, to: q.to, site: q.site, search: q.search ? "(text)" : undefined, resident: q.resident, ids: q.ids?.length, mine: q.mine || undefined, voided: q.includeVoided || undefined, filters: q.filters },
    });
    res.setHeader("Content-Disposition", contentDisposition(printing && q.format === "pdf" ? "inline" : "attachment", file.filename));
    res.setHeader("Cache-Control", "no-store");
    res.type(file.mime).send(file.body);
  })
);

/** An Excel / PDF / CSV file of what a page is showing (app.export). */
appsRouter.post(
  "/:slug/export",
  asyncHandler(async (req, res) => {
    const spec = exportSpec.parse(req.body);
    const app = await appFor(req);
    requireOpen(app, req.user!);
    const file = await buildExport(spec, req.user!.name);
    const verb = req.query.print === "1" ? "Printed" : "Exported";
    await audit({ actor: actorOf(req), action: "apps.exported", summary: `${verb} “${spec.title}” (${spec.format}) from code form “${app.manifest.title}”` });
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(file.filename)}"`);
    res.type(file.mime).send(file.body);
  })
);

appsRouter.post(
  "/:slug/entries/:id/void",
  asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().max(500) }).parse(req.body);
    await voidEntry(await appFor(req), req.user!, req.params.id, reason);
    res.json({ ok: true });
  })
);

appsRouter.post(
  "/:slug/entries/:id/restore",
  asyncHandler(async (req, res) => {
    await restoreEntry(await appFor(req), req.user!, req.params.id);
    res.json({ ok: true });
  })
);

appsRouter.get(
  "/:slug/collections/:name",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    if (!requireOpen(app, req.user!).collection(req.params.name, "read")) throw forbidden(`You can't read ${req.params.name}.`);
    res.json(await collectionList(app.form.id, req.params.name));
  })
);

appsRouter.get(
  "/:slug/collections/:name/:docId",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    if (!requireOpen(app, req.user!).collection(req.params.name, "read")) throw forbidden(`You can't read ${req.params.name}.`);
    res.json(await collectionGet(app.form.id, req.params.name, req.params.docId));
  })
);

appsRouter.put(
  ["/:slug/collections/:name", "/:slug/collections/:name/:docId"],
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    if (!requireOpen(app, req.user!).collection(req.params.name, "write")) throw forbidden(`You can't change ${req.params.name}.`);
    res.json(await collectionPut(app.form.id, req.params.name, req.params.docId ?? null, req.body?.data, req.user!.name));
  })
);

appsRouter.delete(
  "/:slug/collections/:name/:docId",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    if (!requireOpen(app, req.user!).collection(req.params.name, "write")) throw forbidden(`You can't change ${req.params.name}.`);
    await collectionRemove(app.form.id, req.params.name, req.params.docId);
    res.json({ ok: true });
  })
);

appsRouter.post(
  "/:slug/actions/:name",
  asyncHandler(async (req, res) => {
    const app = await appFor(req);
    const r = await runAction(app, req.user!, req.params.name, req.body?.args);
    const logs = app.draft ? r.logs : undefined;
    if (!r.ok && !r.userError) noteActionFailure(req, { slug: app.form.slug, version: app.form.liveVersion, draft: app.draft }, req.params.name, r);
    if (!r.ok) return res.status(r.userError ? 400 : 500).json({ error: r.userError ? r.error : `The form's server code failed: ${r.error}`, stack: app.draft ? r.stack : undefined, logs });
    res.json({ value: r.value, logs });
  })
);
