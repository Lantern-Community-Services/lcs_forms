import { Router } from "express";
import { prisma } from "../prisma.js";
import { asyncHandler, forbidden, notFound } from "../http.js";
import { requireAuth } from "../auth/middleware.js";
import { actorOf } from "../services/audit.js";
import { findAnyForm as findForm } from "../forms/service.js";
import { isFormAdmin } from "../forms/entries.js";
import { canShare, formLinks, linkView, loadSharing, makeLink, myLink, saveSharing, sharedByLinkIn, turnOffLink } from "../services/shareLinks.js";

/**
 * Share links (services/shareLinks.ts): an employee's own link and QR code for
 * a form anyone can fill in through a link, and the form's sharing settings
 * and everyone's links for Admins (forms.manage).
 */
export const shareRouter = Router();
shareRouter.use(requireAuth);

/** My link for this form (if I have one that works), whether I can have one, and the form's settings. */
shareRouter.get(
  "/:form",
  asyncHandler(async (req, res) => {
    const form = await findForm(req.params.form);
    const can = await canShare(form, req.user);
    const link = await myLink(form, req.user!.userId);
    const settings = await loadSharing(form.id);
    const fromMine = await prisma.formEntry.count({ where: { formId: form.id, sharedById: req.user!.userId, status: "active" } });
    res.json({
      form: { id: form.id, slug: form.slug, title: form.title, kind: form.kind },
      canShare: can.ok,
      why: can.ok ? null : can.why,
      settings,
      link: link ? linkView(link) : null,
      entriesFromMyLinks: fromMine,
      isAdmin: isFormAdmin(req.user),
    });
  })
);

/** Make my link, or refresh it (the old one stops working): { length: { days } | { until } | { never: true } }. */
shareRouter.post(
  "/:form",
  asyncHandler(async (req, res) => {
    const form = await findForm(req.params.form);
    res.status(201).json(linkView(await makeLink(form, req.user!, req.body?.length)));
  })
);

/** Turn my link off. */
shareRouter.delete(
  "/:form/mine",
  asyncHandler(async (req, res) => {
    const form = await findForm(req.params.form);
    const link = await myLink(form, req.user!.userId);
    if (link) await turnOffLink(link, form, actorOf(req));
    res.json({ ok: true });
  })
);

// ── Admins ───────────────────────────────────────────────────────────────

/**
 * Admin → Share links: every form shared by link (live, or being set up in a
 * draft), each with its settings and everyone's links. Before "/:form" so
 * "all" isn't read as a form.
 */
shareRouter.get(
  "/all/forms",
  asyncHandler(async (req, res) => {
    if (!isFormAdmin(req.user)) throw forbidden("Only Admins see every form's share links.");
    // Code forms' schemas are whole projects: skip the ones that can't mention shareLink (see /mine/forms).
    const forms = await prisma.builtForm.findMany({
      where: {
        status: { not: "archived" },
        OR: [{ kind: { not: "code" } }, { liveSchema: { contains: "shareLink" } }, { draftSchema: { contains: "shareLink" } }],
      },
      orderBy: { title: "asc" },
    });
    const rows = await Promise.all(forms.map(async (f) => {
      const live = sharedByLinkIn(f, f.liveSchema);
      const draft = sharedByLinkIn(f, f.draftSchema);
      if (!live && !draft) return null;
      const [links, entries, settings] = await Promise.all([
        formLinks(f),
        prisma.formEntry.count({ where: { formId: f.id, status: "active", shareLinkId: { not: null } } }),
        loadSharing(f.id),
      ]);
      return {
        form: { id: f.id, slug: f.slug, title: f.title, status: f.status, kind: f.kind },
        live,
        settings,
        working: links.filter((l) => linkView(l).live).length,
        entries,
        mine: links.some((l) => l.userId === req.user!.userId && linkView(l).live),
      };
    }));
    res.json({ forms: rows.filter((r) => r !== null) });
  })
);

/**
 * The forms this person can share by link right now (published, sharing on,
 * open to them), each with whether they already have a working link: the
 * Forms screen lists them so nobody has to find "Share it" on each form.
 */
shareRouter.get(
  "/mine/forms",
  asyncHandler(async (req, res) => {
    // A code form's schema is its whole project: only fetch the ones whose saved form.json can
    // mention shareLink (sharedByLinkIn below still decides exactly). Basic forms are small.
    const forms = await prisma.builtForm.findMany({
      where: { status: { not: "archived" }, OR: [{ kind: { not: "code" } }, { liveSchema: { contains: "shareLink" } }] },
      orderBy: { title: "asc" },
    });
    const shared = forms.filter((f) => sharedByLinkIn(f, f.liveSchema));
    // Each form's checks are independent: run them together, keep the title order.
    const rows = await Promise.all(shared.map(async (f) => {
      if (!(await canShare(f, req.user)).ok) return null;
      return { id: f.id, slug: f.slug, title: f.title, hasLink: Boolean(await myLink(f, req.user!.userId)) };
    }));
    res.json({ forms: rows.filter((r) => r !== null) });
  })
);

shareRouter.get(
  "/:form/links",
  asyncHandler(async (req, res) => {
    if (!isFormAdmin(req.user)) throw forbidden("Only Admins see everyone's links.");
    const form = await findForm(req.params.form);
    res.json({ settings: await loadSharing(form.id), links: (await formLinks(form)).map(linkView) });
  })
);

shareRouter.put(
  "/:form/settings",
  asyncHandler(async (req, res) => {
    if (!isFormAdmin(req.user)) throw forbidden("Only Admins change how a form is shared.");
    const form = await findForm(req.params.form);
    res.json(await saveSharing(form, req.body, actorOf(req)));
  })
);

/** Turn off anyone's link (Admins), or your own. */
shareRouter.delete(
  "/links/:id",
  asyncHandler(async (req, res) => {
    const link = await prisma.formShareLink.findUnique({ where: { id: req.params.id } });
    if (!link) throw notFound("No such link.");
    if (link.userId !== req.user!.userId && !isFormAdmin(req.user)) throw forbidden("Only Admins turn off someone else's link.");
    const form = await findForm(link.formId);
    res.json(linkView(await turnOffLink(link, form, actorOf(req))));
  })
);
