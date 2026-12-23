import type { NextFunction, Request, Response } from "express";
import { AUTH_COOKIE, VIEW_AS_COOKIE, verifySession, verifyViewAs, type SessionPayload } from "./auth.js";
import { prisma } from "../prisma.js";
import { forbidden, unauthorized } from "../http.js";
import { isSummaryOnly, permissionsFor, roleFor, roleNameFor, type PermissionKey } from "../services/permissions.js";
import { looksLikeApiKey, resolveApiKey, type ApiScope, type ResolvedKey } from "../services/apiKeys.js";
import { looksLikeAccessToken, resolveAccessToken, type ResolvedGrant } from "../oauth/provider.js";
import { accessReady, effectiveGroups } from "../services/staffGroups.js";

/** The signed-in person, with what their role currently grants. */
export interface CurrentUser extends SessionPayload {
  roleKey: string;
  roleName: string;
  permissions: PermissionKey[];
  /**
   * Null = every site (admins). Otherwise exactly the sites this person is
   * assigned to — possibly none, in which case they see no rosters at all.
   */
  siteIds: string[] | null;
  /**
   * Staff groups (services/staffGroups.ts): from the job title, plus an
   * admin's changes. Decide which limited forms this person sees.
   */
  groupIds: string[];
  /** Job title, from Microsoft at sign-in: a form can be limited to positions. */
  title: string | null;
  /**
   * Not a person with an account: someone filling a code form in through an
   * employee's share link (apps/runtime.ts guestFor). Never set on req.user.
   */
  guest?: boolean;
  /** With guest: whose share link it is. */
  sharedBy?: { id: string; name: string };
  /**
   * Set when someone with View as (a Super Admin, or an Admin they've let) is
   * seeing the site as this person: who's really behind the request. Everything else on the object is the
   * person being viewed, so every screen and check answers as it would for
   * them. Changes are refused meanwhile unless `act` (viewAsLimits below).
   */
  viewAs?: { userId: string; name: string; email: string; permissions: PermissionKey[]; act: boolean };
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: CurrentUser;
      apiKey?: ResolvedKey;
      /**
       * A Claude connection's access token (oauth/). It opens /api/mcp only,
       * which loads the person itself: req.user stays unset, so the token
       * can't be used on the site's own routes.
       */
      oauthGrant?: ResolvedGrant;
    }
  }
}

/**
 * Populate req.user from the session cookie, or req.apiKey from a key.
 *
 * The cookie proves who you are; role, status and site access are re-read from
 * the database on every request, so a change in Admin → People applies on the
 * person's next tap rather than when their week-long session expires.
 */
interface PersonRow {
  id: string; name: string; email: string; status: string; roleKey: string; title: string | null;
  calendarEditor: boolean; rosterEditor: boolean; clientInfoAccess: boolean; sensitiveInfoAccess: boolean; globalAdmin: boolean; viewAsEnabled: boolean;
  sites: string | null;
  groupOverrides: string | null;
}

/**
 * The person, their approved sites and their staff-group changes in ONE database round trip.
 * Every signed-in request runs this, and Prisma's findUnique with the two relations took three
 * (about 40 ms each on Azure SQL). The relations come back as JSON from FOR JSON PATH.
 */
async function loadPerson(id: string) {
  const rows = await prisma.$queryRaw<PersonRow[]>`
    SELECT u.[id], u.[name], u.[email], u.[status], u.[roleKey], u.[title],
      u.[calendarEditor], u.[rosterEditor], u.[clientInfoAccess], u.[sensitiveInfoAccess], u.[globalAdmin], u.[viewAsEnabled],
      (SELECT s.[siteId] FROM [dbo].[UserSite] s WHERE s.[userId] = u.[id] AND s.[approved] = 1 FOR JSON PATH) AS [sites],
      (SELECT g.[groupId], g.[include] FROM [dbo].[StaffGroupMember] g WHERE g.[userId] = u.[id] FOR JSON PATH) AS [groupOverrides]
    FROM [dbo].[User] u WHERE u.[id] = ${id}`;
  const r = rows[0];
  if (!r) return null;
  const sites = (r.sites ? JSON.parse(r.sites) : []) as { siteId: string }[];
  const groupOverrides = (r.groupOverrides ? JSON.parse(r.groupOverrides) : []) as { groupId: string; include: boolean | number }[];
  return {
    ...r,
    calendarEditor: Boolean(r.calendarEditor), rosterEditor: Boolean(r.rosterEditor), clientInfoAccess: Boolean(r.clientInfoAccess), sensitiveInfoAccess: Boolean(r.sensitiveInfoAccess),
    globalAdmin: Boolean(r.globalAdmin), viewAsEnabled: Boolean(r.viewAsEnabled),
    sites,
    groupOverrides: groupOverrides.map((g) => ({ groupId: g.groupId, include: Boolean(g.include) })),
  };
}

/** An active person as the request would see them (role, permissions, sites), or null. Also used for work queued on their behalf. */
export async function currentUserById(id: string): Promise<CurrentUser | null> {
  const user = await loadPerson(id);
  if (!user || user.status !== "active") return null;
  // Who sees which limited form is held in memory; never answer before it's loaded.
  await accessReady();
  const role = roleFor(user.roleKey);
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    roleKey: role.key,
    roleName: roleNameFor(role, user),
    permissions: permissionsFor(role, user),
    siteIds: role.allSites ? null : user.sites.map((s) => s.siteId),
    // A Board Viewer is on no team: a job title or a group (IT sees everything) must not open anything.
    groupIds: isSummaryOnly(role.key) ? [] : effectiveGroups(user.title, user.groupOverrides),
    title: isSummaryOnly(role.key) ? null : user.title,
  } as CurrentUser;
}

export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  try {
    const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const headerKey = req.headers["x-api-key"];
    const presented = looksLikeApiKey(bearer) ? bearer : looksLikeApiKey(headerKey) ? headerKey : null;
    if (presented) {
      const key = await resolveApiKey(presented);
      if (key) {
        // A key stands for the admin who made it. Once they're gone (deactivated) or no longer
        // manage integrations, none of its scopes work, on any door (REST /api/v1 and MCP alike),
        // including the ones that act as the key itself (roster:read, forms:build…).
        const creator = key.createdById ? await currentUserById(key.createdById) : null;
        if (!creator || !creator.permissions.includes("integrations.manage")) {
          return next(unauthorized("The admin who made this API key no longer has an active Admin account, so the key is off. Make a new key in Admin → API keys."));
        }
        req.apiKey = key;
      }
      return next();
    }
    if (looksLikeAccessToken(bearer)) {
      const grant = await resolveAccessToken(bearer);
      if (grant) req.oauthGrant = grant;
      return next();
    }

    const token = req.cookies?.[AUTH_COOKIE];
    if (!token) return next();
    const payload = verifySession(token);
    if (!payload) return next();

    const user = await currentUserById(payload.userId);
    if (user) req.user = (await viewingAs(req, user)) ?? user;
    next();
  } catch (err) {
    next(err);
  }
}

/** Can this person see the site as someone else? Super Admins, and Admins one has let (users.viewAs). */
export const canViewAs = (user: { permissions: PermissionKey[] }) => user.permissions.includes("users.viewAs");

/**
 * Whom: never someone who can view as others themselves (another Super Admin or
 * an Admin with View as), and an Admin only for a Super Admin.
 */
export function mayViewAs(viewer: { permissions: PermissionKey[] }, target: CurrentUser): string | null {
  if (canViewAs(target)) return "You can't view the site as someone who can view as others.";
  if (target.roleKey === "admin" && !viewer.permissions.includes("admins.manage")) return "Only a Super Admin can view the site as an Admin.";
  return null;
}

/**
 * The person being viewed as, from the View as cookie, or null. The cookie must
 * have been made for whoever is signed in, who must still have View as; the
 * person must be active and someone they may view as (mayViewAs).
 */
async function viewingAs(req: Request, real: CurrentUser): Promise<CurrentUser | null> {
  const pass = verifyViewAs(req.cookies?.[VIEW_AS_COOKIE]);
  if (!pass || pass.by !== real.userId || pass.as === real.userId || !canViewAs(real)) return null;
  const target = await currentUserById(pass.as);
  if (!target || mayViewAs(real, target)) return null;
  return { ...target, viewAs: { userId: real.userId, name: real.name, email: real.email, permissions: real.permissions, act: pass.act === true } };
}

/**
 * Viewing the site as another person, nothing is changed in their name: only
 * reads get through. The exceptions read too, or change nothing of the
 * person's: leaving View as and signing out; a code form's server actions,
 * whose writes the runtime refuses itself (apps/runtime.ts hostFor), since
 * pages load their data through them; exports and previews.
 *
 * Acting as them (IT support), everything goes through in their name, and the
 * audit log says who really did it (services/audit.ts actorOf), except handing
 * out credentials that would outlast the session: connecting Claude as them,
 * or making an API key.
 */
const VIEW_AS_OPEN: RegExp[] = [
  /^\/api\/auth\/(view-as|logout)(\/|$)/,
  /^\/api\/apps\/[^/]+\/(actions\/[^/]+|export)$/,
  /^\/api\/f\/[^/]+\/entries-export$/,
  /^\/api\/tenants\/[^/]+\/intake\/dhs-pdf$/,
  /\/(preview|email-preview|reports\/preview)$/,
];

const ACT_AS_CLOSED: RegExp[] = [/^\/api\/oauth\//, /^\/api\/admin\/api-keys(\/|$)/];

const actingAsRefusal = (name: string) => `You're acting as ${name}: that can't be done in their name. Stop acting as them first.`;

/**
 * For handlers that hand out credentials outlasting the session (an API key, a
 * Claude connection): refuses while acting as someone, whatever path got here.
 * viewAsLimits refuses these too; this is the second lock on the same door.
 */
export function refuseWhileActingAs(req: Request) {
  if (req.user?.viewAs) throw forbidden(actingAsRefusal(req.user.name));
}

export function viewAsLimits(req: Request, _res: Response, next: NextFunction) {
  const who = req.user?.viewAs && req.user;
  if (!who || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  // Express matches routes whatever their case (/api/OAuth reaches /api/oauth), so these do too.
  const path = req.path.toLowerCase();
  if (who.viewAs!.act) {
    if (ACT_AS_CLOSED.some((r) => r.test(path))) return next(forbidden(actingAsRefusal(who.name)));
    return next();
  }
  if (VIEW_AS_OPEN.some((r) => r.test(path))) return next();
  next(forbidden(`You're viewing the site as ${who.name}, so nothing can be changed. Turn on "Act as them" in the bar along the top, or stop viewing as them.`));
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  next();
}

/** Any one of the listed permissions. */
export function requirePermission(...permissions: PermissionKey[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (permissions.some((p) => req.user!.permissions.includes(p))) return next();
    next(forbidden());
  };
}

export function requireApiScope(scope: ApiScope) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.apiKey) return next(unauthorized("A valid API key is required (Authorization: Bearer lrk_…)."));
    if (!req.apiKey.scopes.includes(scope)) return next(forbidden(`This API key lacks the ${scope} scope.`));
    next();
  };
}

/** Can the signed-in person see / act on this site? */
export function canAccessSite(req: Request, siteId: string): boolean {
  const ids = req.user?.siteIds;
  return ids === null || ids === undefined ? Boolean(req.user) : ids.includes(siteId);
}

/** Prisma filter limiting a query to the caller's sites. */
export function siteScopeWhere(req: Request): { siteId?: { in: string[] } } {
  const ids = req.user?.siteIds;
  return ids ? { siteId: { in: ids } } : {};
}
