import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { csrfProtection } from "./auth/csrf.js";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "./env.js";
import { prisma } from "./prisma.js";
import { clientIp, compressJson, errorHandler, requestId } from "./http.js";
import { loadUser, requireAuth, viewAsLimits } from "./auth/middleware.js";
import { summaryOnlyGate } from "./auth/summaryOnly.js";
import { summaryReportsRouter } from "./routes/summaryReports.js";
import { authRouter } from "./routes/auth.js";
import { tenantsRouter } from "./routes/tenants.js";
import { residencyRouter } from "./routes/residency.js";
import { applicantsRouter } from "./routes/applicants.js";
import { caseloadRouter } from "./routes/caseload.js";
import { clientRecordRouter } from "./routes/clientRecord.js";
import { attendanceRouter } from "./routes/attendance.js";
import { sitesRouter } from "./routes/sites.js";
import { activityRouter } from "./routes/activity.js";
import { usersRouter } from "./routes/users.js";
import { onboardingRouter } from "./routes/onboarding.js";
import { adminRouter } from "./routes/admin.js";
import { publicApiRouter } from "./routes/publicApi.js";
import { formsRouter } from "./routes/forms.js";
import { builderRouter } from "./routes/builder.js";
import { fillRouter } from "./routes/fill.js";
import { handleMcp } from "./forms/mcp.js";
import { appsRouter } from "./routes/apps.js";
import { downloadRouter } from "./routes/download.js";
import { homeRouter } from "./routes/home.js";
import { calendarRouter } from "./routes/calendar.js";
import { devlogRouter } from "./routes/devlog.js";
import { requestMetrics } from "./services/devlog.js";
import { notificationsRouter } from "./routes/notifications.js";
import { tutorialsRouter } from "./routes/tutorials.js";
import { routingRouter } from "./routes/routing.js";
import { emailRouter } from "./routes/emailTemplates.js";
import { shareRouter } from "./routes/share.js";
import { appShareRouter } from "./routes/appShare.js";
import { appInboundRouter } from "./routes/appInbound.js";
import { groupsRouter } from "./routes/groups.js";
import { oauthDiscoveryRouter, oauthRouter } from "./oauth/router.js";

/** Runaway-loop backstop for the sign-in round trip — generous on purpose. */
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false });

/** Public API: bounds a misbehaving integration, not normal WordPress traffic. */
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: "draft-7", legacyHeaders: false });

/** Built-form submissions and uploads: generous for a busy site, a wall for a script hammering a public form. */
const submitLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });

/**
 * The Forms page and sidebar (the catalog, pins): per person, not per IP, so
 * a whole site behind one office connection doesn't share a budget. Generous
 * for clicking around; a wall for a stuck loop or a script.
 */
const formsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `user:${req.user.userId}` : ipKeyGenerator(req.ip ?? "")),
});

/** File uploads carry their own raw body (routes/fill.ts); the JSON parser must leave them alone. */
const isUpload = (path: string) => /^\/api\/(f|s)\/[^/]+\/files$/.test(path);

/** A database check that's slow counts as down: the health probe mustn't hang. */
async function databaseUp(timeoutMs = 3000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      prisma.$queryRaw`SELECT 1`.then(() => true),
      new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), timeoutMs))),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The newest migration `prisma migrate deploy` has finished applying, or null
 * when there's no migrations table (a `db push` database) or no answer.
 */
async function latestMigration(): Promise<string | null> {
  try {
    const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT TOP 1 migration_name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY migration_name DESC`;
    return rows[0]?.migration_name ?? null;
  } catch {
    return null;
  }
}

export function createApp() {
  const app = express();
  // Behind App Service the client's address is in X-Forwarded-For, so the rate
  // limiters (and an entry's recorded IP) need to know how many proxies to look
  // past: TRUST_PROXY, 1 by default (see env.ts).
  app.set("trust proxy", env.trustProxy);
  app.use(requestId);
  app.use(requestMetrics);
  app.use(clientIp);
  // Health. App Service restarts a container whose health check fails, so the
  // probes answer 200 while the process is up, whatever the database is doing:
  // a moment without Azure SQL shouldn't become a restart loop.
  //   /api/health/live   the process answers (no database call)
  //   /api/health        200, with whether the database answered
  //   /api/health/ready  503 while the database doesn't answer (for a deploy check, not a restart probe)
  //   /api/health/deploy which build is answering and the newest applied migration
  //                      (the pipeline waits on both, see cd-forms.yml)
  app.get("/api/health/live", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/health", async (_req, res) => {
    res.json({ ok: true, database: (await databaseUp()) ? "up" : "unreachable" });
  });
  app.get("/api/health/ready", async (_req, res) => {
    const up = await databaseUp();
    res.status(up ? 200 : 503).json({ ok: up, database: up ? "up" : "unreachable" });
  });
  app.get("/api/health/deploy", async (_req, res) => {
    res.json({ ok: true, commit: env.commit || null, migration: await latestMigration() });
  });

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  app.use(compressJson);
  app.use(cookieParser());
  // Changes made with a sign-in cookie must come from this app's own pages (auth/csrf.ts).
  app.use(csrfProtection);
  app.use(loadUser);
  // Someone viewing the site as another person only reads, unless acting as them (auth/middleware.ts).
  app.use(viewAsLimits);
  // A Board Viewer opens the Reports page and nothing else (auth/summaryOnly.ts).
  app.use(summaryOnlyGate);
  // A session may contain many PNG signatures. Accept the larger body only
  // for an authenticated attendance write; all other JSON keeps the 1 MB cap.
  app.post("/api/attendance", requireAuth, express.json({ limit: "20mb" }));
  // A built form's entry can hold signatures and custom-code data; the MCP
  // server receives whole form documents.
  app.post("/api/f/:slug/submit", submitLimiter, express.json({ limit: "5mb" }));
  app.post("/api/f/:slug/files", submitLimiter);
  // Share links are unguessable; this keeps anyone from trying many.
  app.get("/api/f/share/:token", submitLimiter);
  // A code form filled in through a share link, not signed in (routes/appShare.ts).
  app.use("/api/s", submitLimiter);
  app.post("/api/s/:token/entries", express.json({ limit: "5mb" }));
  // Another system posting what was filed there to a code form (routes/appInbound.ts); tokens are unguessable.
  app.use("/api/hooks", submitLimiter);
  // Old Gravity Forms entries can carry photos inline (several MB); apps/inbound.ts drops the big ones.
  app.post("/api/hooks/:token", express.json({ limit: "15mb" }));
  // A key's calls may carry imported entries with their photos (import_entries):
  // the larger body only when a key is sent; the key itself is checked after.
  const keyed = express.json({ limit: "25mb" });
  app.post(["/mcp", "/api/mcp", "/api/v1/forms/:form/entries/import"], (req, res, next) => (req.headers.authorization ? keyed(req, res, next) : next()));
  app.use(["/api/builder", "/mcp", "/api/mcp", "/api/apps"], express.json({ limit: "5mb" }));
  const json = express.json({ limit: "1mb" });
  app.use((req, res, next) => (isUpload(req.path) ? next() : json(req, res, next)));

  app.use("/api/auth/microsoft", authLimiter);
  app.use("/api/auth", authRouter);
  app.use("/api/onboarding", onboardingRouter);
  app.use("/api/forms", formsLimiter, formsRouter);
  app.use("/api/home", homeRouter);
  app.use("/api/calendar", calendarRouter);
  app.use("/api/tenants", tenantsRouter);
  app.use("/api/tenants", clientRecordRouter);
  app.use("/api/residency", residencyRouter);
  app.use("/api/summary-reports", summaryReportsRouter);
  app.use("/api/applicants", applicantsRouter);
  app.use("/api/caseload", caseloadRouter);
  app.use("/api/attendance", attendanceRouter);
  app.use("/api/sites", sitesRouter);
  app.use("/api/activity", activityRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/groups", groupsRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/tutorials", tutorialsRouter);
  app.use("/api/routing", routingRouter);
  app.use("/api/email", emailRouter);
  app.use("/api/share", shareRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/v1", apiLimiter, publicApiRouter);
  app.use("/api/builder", builderRouter);
  app.use("/api/f", fillRouter);
  app.use("/api/apps", appsRouter);
  // A file Claude asked for, opened by the person who asked (services/exportLinks.ts).
  app.use("/api/download", formsLimiter, downloadRouter);
  app.use("/api/s", appShareRouter);
  app.use("/api/hooks", appInboundRouter);
  app.use("/api/devlog", devlogRouter);
  // Connecting Claude: sign-in for the MCP server below (oauth/).
  app.use("/api/oauth", authLimiter, oauthRouter);
  app.use(oauthDiscoveryRouter);
  // MCP server: a person's Claude connection (read only), or an API key (scope forms:build).
  app.all(["/mcp", "/api/mcp"], apiLimiter, (req, res, next) => {
    handleMcp(req, res).catch(next);
  });

  app.use(errorHandler);
  return app;
}
