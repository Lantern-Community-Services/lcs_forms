import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requirePermission } from "../auth/middleware.js";
import { HttpError, asyncHandler, contentDisposition } from "../http.js";
import { actorOf, audit } from "../services/audit.js";
import { isMonth } from "../services/smallNumbers.js";
import { coverage, reportFile } from "../services/summaryReportFiles.js";
import { REPORT_KEYS, REPORT_TITLES, reportList, runReport, type Asked, type Report } from "../services/summaryReports.js";

/**
 * The Reports page's API: five fixed reports, totals only and already masked
 * (services/summaryReports.ts). Board Viewers reach nothing else
 * (auth/summaryOnly.ts), so nothing else belongs on this router.
 */
export const summaryReportsRouter = Router();

summaryReportsRouter.use(requirePermission("reports.summary"), (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

summaryReportsRouter.get("/", asyncHandler(async (_req, res) => res.json(await reportList())));

const month = z.string().refine(isMonth, "Pick a month.");
/** Exactly these: what's counted and how it's grouped is never the browser's to say. */
const query = z
  .object({
    from: month.optional(),
    to: month.optional(),
    /** A site's code, or "all". */
    site: z.string().max(100).optional(),
    format: z.enum(["json", "pdf", "csv"]).default("json"),
    /** For a download: the version on the page, so the file never says something the page doesn't. */
    version: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  })
  .strict();

/** What a report says, as a short code: the same numbers, the same code. */
const versionOf = (r: Report) => crypto.createHash("sha256").update(JSON.stringify(r)).digest("hex").slice(0, 16);

summaryReportsRouter.get(
  "/:report",
  asyncHandler(async (req, res) => {
    const report = z.enum(REPORT_KEYS).parse(req.params.report);
    const { from, to, site, format, version } = query.parse(req.query);
    const asked: Asked = { report, ...(report === "occupancy" ? {} : { from, to }), site: !site || site === "all" ? undefined : site };

    const ready = await runReport(asked);

    const actor = actorOf(req);
    const about = `${REPORT_TITLES[report]}: ${coverage(ready).replace(" · ", ", ")}`;
    const changes = { report, from: ready.from ?? ready.asOf, to: ready.to ?? ready.asOf, sites: ready.site?.name ?? "All sites" };
    if (format === "json") {
      await audit({ actor, action: "reports.viewed", summary: `Ran a report. ${about}`, changes });
      return void res.json({ ...ready, version: versionOf(ready) });
    }
    // Records changed since the page was loaded: it loads the new numbers first (frontend screens/Reports.tsx).
    if (version && version !== versionOf(ready)) throw new HttpError(409, "The numbers have changed since this page loaded.");
    const file = await reportFile(ready, format, actor.name);
    // Written before it's sent: no download without its line in the log.
    await audit({ actor, action: "reports.exported", summary: `Downloaded a report as ${format.toUpperCase()}. ${about}`, changes: { ...changes, format } });
    res.setHeader("Content-Disposition", contentDisposition("attachment", file.filename));
    res.type(file.mime).send(file.body);
  })
);
