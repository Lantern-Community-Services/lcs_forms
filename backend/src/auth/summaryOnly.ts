import type { NextFunction, Request, Response } from "express";
import { forbidden } from "../http.js";
import { isSummaryOnly } from "../services/permissions.js";

/**
 * A totals-only role (Board Viewer) opens the Reports page and nothing else.
 *
 * Most of the API asks only for a sign-in and then narrows by site or by form,
 * and this role is at every site; so rather than teaching every route about it,
 * everything is closed to them here, before any router, except the short list
 * below. A route added later is closed to them until it is listed.
 *
 * Refused with 403, never 401: the web app reads a 401 as a lost session.
 *
 * What doesn't come through here refuses them itself: a Claude connection
 * (forms/mcp.ts, oauth/), routes run in-process (ops/callRoute.ts), and who is
 * told about things (services/notifications.ts, services/mailer.ts,
 * services/outlookSync.ts).
 */
const OPEN: [method: string, path: RegExp][] = [
  // Signing in and out, and who they are.
  ["GET", /^\/api\/auth\/(me|config|microsoft|microsoft\/callback)$/],
  ["POST", /^\/api\/auth\/logout$/],
  // Local development's sign-in (404 anywhere else).
  ["GET", /^\/api\/auth\/dev-users$/],
  ["POST", /^\/api\/auth\/dev-(login|newcomer)$/],
  // Their own colour and language, and the site's words in it.
  ["PATCH", /^\/api\/users\/me\/profile$/],
  ["GET", /^\/api\/users\/languages(\/[^/]+\/site)?$/],
  // The web app reporting its own slow pages and errors.
  ["POST", /^\/api\/devlog\/client$/],
  // Only a redirect to the Connect Claude page, which then says why not.
  ["GET", /^\/api\/oauth\/authorize$/],
  // The reports themselves: read only.
  ["GET", /^\/api\/summary-reports(\/[a-z-]+)?$/],
];

/** While an Admin views the site as them: switching person, acting as them, and getting back out. */
const VIEW_AS = /^\/api\/auth\/view-as(\/people|\/forms)?$/;

export function mayReach(req: Pick<Request, "method" | "path" | "user">): boolean {
  const method = req.method === "HEAD" ? "GET" : req.method;
  // Express matches routes whatever their case, and with a slash on the end; so does this.
  const path = req.path.toLowerCase().replace(/\/+$/, "");
  return OPEN.some(([m, r]) => m === method && r.test(path)) || (Boolean(req.user?.viewAs) && VIEW_AS.test(path));
}

export function summaryOnlyGate(req: Request, _res: Response, next: NextFunction) {
  if (!isSummaryOnly(req.user?.roleKey) || mayReach(req)) return next();
  // `reportsOnly` tells an app that was open before the change to start again (frontend lib/api.ts). Not for an
  // Admin viewing as one: their other tabs would start again too, and lose whatever was being filled in there.
  next(forbidden("Your account only opens the Reports page.", req.user?.viewAs ? undefined : { reportsOnly: true }));
}
