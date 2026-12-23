import { formulaSafe } from "../services/spreadsheetSafe.js";
import { excelRow } from "../services/excelSafe.js";
import crypto from "node:crypto";
import type { BuiltForm, FormEntry, Prisma, Tenant } from "@prisma/client";
import ExcelJS from "exceljs";
import { prisma } from "../prisma.js";
import { createFormFile, sweepUnattachedFiles } from "../services/fileStore.js";
import { HttpError, badRequest, forbidden, notFound } from "../http.js";
import type { CurrentUser } from "../auth/middleware.js";
import { appBaseUrl } from "../env.js";
import { displayName, recordActivity } from "../services/roster.js";
import { residentProgram } from "../services/residentProgram.js";
import { completeForForm } from "../services/checklist.js";
import { mailConfigured, sendLogged } from "../services/mailer.js";
import { isInternalAddress } from "../services/emailTemplate.js";
import { notify } from "../services/notifications.js";
import { emailValues, entryInput, outcomeNote, routeEmail, routeQuietly } from "../services/routing.js";
import { canFollowUp, checklistCount, checklistFor, loadFollowUp, openFollowUp, parseDoneValues, type FollowUpSettings } from "../services/followUp.js";
import { syncEntryDates } from "../services/entryDates.js";
import { askAfterEdit, isSignerOn, keepSignOffAnswers, openSignOffs, parseSigned, signOffsAfterEdit } from "../services/signOff.js";
import { movedRuleCheck } from "../services/ruleConversion.js";
import { TZ, stamp } from "../services/exportCommon.js";
import { canUseBuiltForm, entryReach, isBuiltFormLimited, notifiedCanOpen } from "../services/staffGroups.js";
import { isSummaryOnly } from "../services/permissions.js";
import { formIncludesOffice, isOffice } from "../services/officeSites.js";
import {
  baseLanguage, cleanValues, conditionPasses, editLocks, formatValue, isEmptyValue, isInputField, renderTemplate, translator, validateValues, visibleFieldIds,
  type Field, type FormDoc, type Values,
} from "./engine.js";
import { readDoc, versionDoc } from "./service.js";
import { buildExport } from "../apps/exports.js";
import type { ExportDocument } from "../apps/exportDocuments.js";
import { deviceLabel, fillMeta, fillMinutes } from "./fillMeta.js";
import { languageInfo } from "../services/languages.js";
import { entryTenantId } from "./entryTenant.js";
import { noteResidents } from "../services/entryResidents.js";
import { CLINICAL_REFUSAL, PART2_NOTICE, PART2_NOTICE_SHORT, auditClinicalExport, clinicalBlocked, isClinicalForm } from "./clinical.js";
import type { Actor } from "../services/audit.js";

/**
 * Filling in a built form and reading the entries back.
 *
 * Access, in one place:
 *   fill     — the form is live and: public, or anyone signed in, or the person's role is listed
 *   read     — Admin (forms.manage), or a role in the form's entriesRoles; entries made for a
 *              site are further limited to people assigned to that site
 *   void     — can read, and has entries.void (or forms.manage)
 *   edit / delete an entry — forms.manage only
 */

export const DEFAULT_ENTRIES_ROLES = ["main_office", "site_manager", "site_staff"];
/** The most any one file can be (a big one uploads in parts: services/uploadChunks.ts). */
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export type Viewer = CurrentUser | undefined;

export function isFormAdmin(user: Viewer) {
  return Boolean(user?.permissions.includes("forms.manage"));
}

/**
 * May this request see a form that isn't live yet (its draft)? A form admin may, and so may one viewing the
 * site as someone else (View as): the draft then opens as it would for that person, to try it out as them.
 */
export function canTryDraft(user: Viewer) {
  return isFormAdmin(user) || Boolean(user?.viewAs?.permissions.includes("forms.manage"));
}

export function liveDoc(form: BuiltForm): FormDoc | null {
  return form.liveSchema ? readDoc(form.liveSchema) : null;
}

/**
 * Why this person can't fill the form in, or null if they can. `shared`: they
 * came through a share link that works (services/shareLinks.ts resolveShare),
 * which is how anyone fills in a form shared by link.
 */
/**
 * The form as someone filling it in or reading its entries gets it: without its
 * notification rules, which hold webhook addresses and signing secrets, recipients
 * and message bodies. Those are the server's (runNotifications) and the builder's,
 * which only form admins open; nothing on the fill or entries pages uses them.
 */
export function docForViewer(doc: FormDoc, user: Viewer): FormDoc {
  if (isFormAdmin(user) || !doc.settings.notifications) return doc;
  const { notifications: _serverOnly, ...settings } = doc.settings;
  return { ...doc, settings };
}

/** The form is limited to some roles (access.mode "roles") and this person's isn't one (Admins pass). */
function outsideRoleLimit(doc: FormDoc, user: NonNullable<Viewer>): boolean {
  return doc.settings.access?.mode === "roles" && !isFormAdmin(user) && !(doc.settings.access?.roles ?? []).includes(user.roleKey);
}

export function fillBlocker(form: BuiltForm, doc: FormDoc, user: Viewer, shared = false): { status: number; message: string } | null {
  if (form.status === "archived" || form.status === "draft" || !form.liveSchema) return { status: 404, message: "This form isn't available." };
  // A Board Viewer fills in no forms, not even one anybody can through a link.
  if (isSummaryOnly(user?.roleKey)) return { status: 403, message: "Your account only opens the Reports page, so it can't fill in forms." };
  const mode = doc.settings.access?.mode ?? "signed_in";
  if (mode === "link" && shared) return null;
  if (mode === "link" && !user) return { status: 401, message: "This form is shared by link. Ask the person who told you about it for theirs, or sign in." };
  // Limited to some groups or people: never public, whatever its own setting says.
  const limited = isBuiltFormLimited(form.id);
  if ((mode !== "public" || limited) && !user) return { status: 401, message: "Sign in to fill in this form." };
  if (user && outsideRoleLimit(doc, user)) {
    return { status: 403, message: "This form is limited to other roles. Ask an administrator if you need it." };
  }
  if (user && !canUseBuiltForm(user, form.id)) {
    return { status: 403, message: "This form is only open to some people. Ask an administrator if you need it." };
  }
  return null;
}

/** Closed, not open yet, past closing, or full — the message to show instead of the form. */
export async function closedReason(form: BuiltForm, doc: FormDoc, user: Viewer): Promise<string | null> {
  const lim = doc.settings.limits ?? {};
  const closedMsg = lim.closedMessage || "This form isn't taking entries right now.";
  if (form.status === "closed") return closedMsg;
  const now = Date.now();
  if (lim.opensAt && now < Date.parse(lim.opensAt)) return lim.closedMessage || `This form opens ${stamp(new Date(lim.opensAt))}.`;
  if (lim.closesAt && now > Date.parse(lim.closesAt)) return closedMsg;
  if (lim.maxEntries) {
    const n = await prisma.formEntry.count({ where: { formId: form.id, status: "active" } });
    if (n >= lim.maxEntries) return lim.closedMessage || "This form has all the entries it needs.";
  }
  if (lim.perUser && user) {
    const since = periodStart(lim.perUser.period);
    const n = await prisma.formEntry.count({
      where: { formId: form.id, status: "active", createdById: user.userId, ...(since ? { createdAt: { gte: since } } : {}) },
    });
    if (n >= lim.perUser.count) {
      const per = { day: "today", week: "this week", month: "this month", ever: "" }[lim.perUser.period];
      return `You've already filled this in ${lim.perUser.count === 1 ? "" : `${lim.perUser.count} times `}${per}`.trim() + ".";
    }
  }
  return null;
}

/** Midnight at the start of the day / week (Monday) / month, New York time. */
function periodStart(period: "day" | "week" | "month" | "ever"): Date | null {
  if (period === "ever") return null;
  const now = new Date();
  const ny = new Date(now.toLocaleString("en-US", { timeZone: TZ }));
  const offset = now.getTime() - ny.getTime();
  const start = new Date(ny);
  start.setHours(0, 0, 0, 0);
  if (period === "week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (period === "month") start.setDate(1);
  return new Date(start.getTime() + offset);
}

/** A basic form's old reader roles: they see every entry until the form's "Who sees entries" is set. */
export const legacyReadersOf = (doc: FormDoc) => doc.settings.entriesRoles ?? DEFAULT_ENTRIES_ROLES;

/**
 * How much of a basic form's entries this person sees (services/staffGroups.ts
 * entryReach): "all", "site" (their sites' and their own) or "own" (their own
 * and the ones they were told about). Nobody signed out sees any.
 */
export function entryReachOf(form: BuiltForm, doc: FormDoc, user: Viewer): "all" | "site" | "own" | null {
  if (!user) return null;
  // A form limited to some roles: someone it isn't open to doesn't read everyone's entries
  // either, whatever its "Who sees entries" says — only their own and the ones they were told about.
  if (outsideRoleLimit(doc, user)) return "own";
  return entryReach(form.id, legacyReadersOf(doc), user);
}

/** Sees every entry (exports, voiding, reading it from another form). A clinical record's: only with clients.view (forms/clinical.ts). */
export function canReadEntries(form: BuiltForm, doc: FormDoc, user: Viewer): boolean {
  return entryReachOf(form, doc, user) === "all" && !clinicalBlocked(form, user);
}

/**
 * How much of a form's entries another form's server code may read for this person
 * (apps/runtime.ts ctx.db.form): "all" (every entry), "site" (everyone's at their own
 * sites, the form's "Who sees entries"), or null. Either way only at their sites.
 */
export function readsEntriesFor(form: BuiltForm, doc: FormDoc, user: Viewer): "all" | "site" | null {
  if (clinicalBlocked(form, user)) return null;
  const reach = entryReachOf(form, doc, user);
  return reach === "all" || reach === "site" ? reach : null;
}

/**
 * Whether this person may archive entries (put dealt-with ones away) and bring
 * them back: Admins, people who can void, and anyone who sees every entry of
 * the form (HR and IT on the HR forms).
 */
export function canArchiveEntries(form: BuiltForm, doc: FormDoc, user: Viewer, reach: "all" | "site" | "own") {
  return Boolean(user) && (isFormAdmin(user) || canVoidEntries(form, doc, user) || reach === "all");
}

export function canVoidEntries(form: BuiltForm, doc: FormDoc, user: Viewer) {
  return canReadEntries(form, doc, user) && Boolean(user && (user.permissions.includes("entries.void") || isFormAdmin(user)));
}

/** Entries of this form a notification, reminder or "done" message pointed this person at. */
async function notifiedEntryIds(form: BuiltForm, userId: string): Promise<string[]> {
  if (!notifiedCanOpen(form.id)) return [];
  const prefix = `/f/${form.slug}/entries/`;
  const rows = await prisma.notification.findMany({ where: { userId, formId: form.id, link: { startsWith: prefix } }, select: { link: true }, take: 500, orderBy: { createdAt: "desc" } });
  return [...new Set(rows.map((r) => (r.link ?? "").slice(prefix.length).split(/[/?#]/)[0]).filter(Boolean))];
}

/** The entries of a form this person may see, as a where (on top of their sites, entryScope). */
export async function visibleWhere(form: BuiltForm, user: Viewer, reach: "all" | "site" | "own"): Promise<Prisma.FormEntryWhereInput> {
  // A clinical record (forms/clinical.ts): none at all without clients.view, not even their own.
  if (clinicalBlocked(form, user)) return { id: { in: [] } };
  // A Board Viewer: none either, not what they filed or were told about in an earlier role.
  if (isSummaryOnly(user?.roleKey)) return { id: { in: [] } };
  if (!user || reach === "all") return {};
  // Their own, and what came through their share link.
  const mine: Prisma.FormEntryWhereInput[] = [{ createdById: user.userId }, { sharedById: user.userId }];
  const told = await notifiedEntryIds(form, user.userId);
  if (told.length) mine.push({ id: { in: told } });
  if (reach === "site" && user.siteIds) mine.push({ siteId: { in: user.siteIds } });
  if (reach === "site" && !user.siteIds) return {};
  return { OR: mine };
}

/** Whether this person may open this one entry: theirs, their site's (by the form's setting), told about it, or theirs to follow up. */
export async function canSeeEntry(
  form: BuiltForm,
  user: Viewer,
  reach: "all" | "site" | "own",
  entry: Pick<FormEntry, "id" | "createdById" | "siteId" | "followUp"> & { sharedById?: string | null } & Partial<Pick<FormEntry, "signOff" | "signOffs" | "data" | "formVersion" | "createdAt">>
): Promise<boolean> {
  if (!user) return false;
  // A clinical record (forms/clinical.ts): only Admins and people with clients.view, whatever else would let them in.
  if (clinicalBlocked(form, user)) return false;
  if (isSummaryOnly(user.roleKey)) return false;
  if (reach === "all" || entry.createdById === user.userId || (entry.sharedById && entry.sharedById === user.userId)) return true;
  if (reach === "site" && (!user.siteIds || (entry.siteId && user.siteIds.includes(entry.siteId)))) return true;
  if ((await notifiedEntryIds(form, user.userId)).includes(entry.id)) return true;
  if (entry.followUp && (await canFollowUp(form, user as CurrentUser, entry))) return true;
  // Asked to sign it (services/signOff.ts): they open it to sign, whether or not their notice has come.
  if (entry.signOff === "waiting" && entry.data !== undefined && entry.formVersion !== undefined) {
    return isSignerOn(form, await docForEntry(form, entry.formVersion), { ...entry, data: entry.data, signOffs: entry.signOffs ?? null }, user.userId);
  }
  return false;
}

/** Entries limited to the person's sites; entries not made for a site stay visible to readers. */
export function entryScope(user: Viewer): Prisma.FormEntryWhereInput {
  const ids = user?.siteIds;
  return ids ? { OR: [{ siteId: null }, { siteId: { in: ids } }] } : {};
}

// ── Submitting ───────────────────────────────────────────────────────────

export interface SubmitInput {
  form: BuiltForm;
  values: Values;
  siteCode?: string | null;
  clientId?: string | null;
  user: Viewer;
  /** Who, when there's no signed-in person (an API key, the MCP server). */
  actorName?: string;
  source: "app" | "public" | "share" | "api" | "mcp";
  /** Filled through an employee's share link (source "share"). */
  share?: { linkId: string; userId: string; userName: string } | null;
  ip?: string;
  userAgent?: string;
  /** The device it was filled on and the seconds it took (forms/fillMeta.ts), as the fill page measured them. */
  deviceKind?: string | null;
  fillSeconds?: number | null;
  /** The language the form was shown in: its answer checks speak it too (a refused answer's message). */
  language?: string | null;
  /** Messages from custom code blocks that reported themselves invalid. */
  codeErrors?: Record<string, string>;
  /** Machine callers with no person: the site ids they may use (null = every site). */
  machineSiteIds?: string[] | null;
  /**
   * The published version the person filled in (the fill page sends it). An
   * entry kept on a device offline can upload after the form is republished; it
   * is checked and stored against the fields the person saw, not the new ones.
   */
  formVersion?: number | null;
}

/** The database refused a second entry with this clientId: a retry that raced the first upload. */
export const isDuplicateClientId = (e: unknown) => (e as { code?: unknown } | null)?.code === "P2002";

/** The published version an entry was filled against: the one sent, if it's an older version that exists, else the live one. */
async function filledVersion(form: BuiltForm, live: FormDoc, sent: number | null | undefined): Promise<{ doc: FormDoc; version: number }> {
  if (sent && Number.isInteger(sent) && sent > 0 && sent < form.liveVersion) {
    const doc = await versionDoc(form.id, sent);
    if (doc) return { doc, version: sent };
  }
  return { doc: live, version: form.liveVersion };
}

type SiteAccess = { user: Viewer; machineSiteIds?: string[] | null };

function siteAllowed(who: SiteAccess, siteId: string) {
  if (!who.user) return who.machineSiteIds === null || (who.machineSiteIds?.includes(siteId) ?? false);
  const ids = who.user.siteIds;
  return ids === null || ids.includes(siteId);
}

/**
 * Check lookups the browser can't be trusted with: a site must be one the
 * person may use, a resident must exist on a roster they can see (and their
 * name and unit are taken from the roster, not the request), and files must
 * have been uploaded to this form's field and not used yet.
 */
async function resolveLookups(doc: FormDoc, form: BuiltForm, values: Values, who: SiteAccess, errors: Record<string, string>) {
  for (const f of doc.fields) {
    const v = values[f.id];
    if (isEmptyValue(v)) continue;
    if (f.type === "site") {
      const site = await prisma.site.findUnique({ where: { code: String(v) } });
      if (!site || !site.active) errors[f.id] = "That site doesn't exist.";
      else if (!siteAllowed(who, site.id)) errors[f.id] = "You aren't assigned to that site.";
    }
    if (f.type === "resident") {
      const id = (v as { id?: string }).id;
      const t = id ? await prisma.tenant.findUnique({ where: { id } }) : null;
      if (!t) errors[f.id] = "That resident isn't on the roster.";
      else if (!siteAllowed(who, t.siteId)) errors[f.id] = "That resident is at a site you aren't assigned to.";
      else values[f.id] = await residentAnswer(t);
    }
    if (f.type === "file") {
      const list = v as { id: string }[];
      const rows = await prisma.formFile.findMany({ where: { id: { in: list.map((x) => x.id) }, formId: form.id, fieldId: f.id, entryId: null } });
      if (rows.length !== list.length) errors[f.id] = "A file didn't finish uploading. Remove it and add it again.";
      else values[f.id] = rows.map((r) => ({ id: r.id, name: r.name, size: r.size, mime: r.mime }));
    }
  }
}

/**
 * A Resident answer as it's kept, from the roster (never the request): their name and unit, their
 * site (checkResidentSites), and the funded program they live under (services/residentProgram.ts),
 * which the form's rules read as {field}.program — the same the fill page's roster copy gave.
 */
async function residentAnswer(t: Tenant) {
  return { id: t.id, name: displayName(t), unit: t.unit ?? undefined, siteId: t.siteId, program: await residentProgram(t) };
}

/**
 * A resident must be at the site the form picked them from: their Resident
 * field's site question (siteField), else the entry's own site. The fill page
 * only offers that roster, but an API or MCP caller, an old draft, or a site
 * changed after picking could still send someone from another building.
 * Values hold the roster's siteId (resolveLookups puts it there).
 */
async function checkResidentSites(doc: FormDoc, values: Values, entrySiteId: string | null, errors: Record<string, string>, only?: (f: Field) => boolean) {
  for (const f of doc.fields) {
    if (f.type !== "resident" || errors[f.id] || (only && !only(f))) continue;
    const r = values[f.id] as { siteId?: string } | undefined;
    if (!r?.siteId) continue;
    let siteId = entrySiteId;
    if (f.siteField) {
      const code = values[f.siteField];
      if (isEmptyValue(code)) continue;
      siteId = (await prisma.site.findUnique({ where: { code: String(code) }, select: { id: true } }))?.id ?? null;
    }
    if (!siteId || r.siteId === siteId) continue;
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { name: true } });
    errors[f.id] = `That resident isn't at ${site?.name ?? "that site"}. Pick someone from its roster.`;
  }
}

export async function submitEntry(input: SubmitInput) {
  const { form, user } = input;
  const doc = liveDoc(form);
  if (!doc) throw notFound("This form isn't available.");
  // A person is held to the form's access rules; an API key or the MCP server
  // was already authorised for forms as a whole, so only needs the form live.
  if (input.source === "app" || input.source === "public" || input.source === "share") {
    const blocked = fillBlocker(form, doc, user, Boolean(input.share));
    if (blocked) throw new HttpError(blocked.status, blocked.message);
    // import:<externalId> is the importer's (forms/entryImport.ts): someone filling the form in
    // taking one would make a later import skip the real entry.
    if (input.clientId?.startsWith("import:")) throw badRequest("That clientId is reserved for imported entries.");
  } else if (form.status === "archived" || form.status === "draft") throw notFound("This form isn't live.");
  // Whether the person asking made `e`: only they get its answers back on a retry. Anyone
  // else holding the same clientId (it's the caller's to choose) hears only that it's in.
  const mine = (e: FormEntry) => Boolean(user && e.createdById === user.userId);
  // A retried upload gets back the entry it already made — before any limit
  // check, which that very entry would now trip.
  if (input.clientId) {
    const dup = await prisma.formEntry.findFirst({ where: { formId: form.id, clientId: input.clientId } });
    if (dup) return { entry: dup, duplicate: true, doc, mine: mine(dup) };
  }
  const closed = await closedReason(form, doc, user);
  if (closed) throw new HttpError(409, closed);

  // Who may fill it in and whether it's taking entries are today's rules (above);
  // the answers are judged by the fields the person was shown.
  const filled = await filledVersion(form, doc, input.formVersion);

  let siteId: string | null = null;
  if (filled.doc.settings.requireSite) {
    if (!input.siteCode) throw badRequest("Pick the site this entry is for.", { errors: { _site: "Pick a site." } });
    const site = await prisma.site.findUnique({ where: { code: input.siteCode } });
    if (!site || !site.active) throw badRequest("That site doesn't exist.");
    if (isOffice(site)) {
      if (!(await formIncludesOffice(form.id))) throw badRequest("This form isn't for that site.");
    } else if (!siteAllowed({ user, machineSiteIds: input.machineSiteIds }, site.id)) throw forbidden("You aren't assigned to that site.");
    siteId = site.id;
  }

  const values = cleanValues(filled.doc, input.values ?? {});
  // An answer refused here is shown to the person in the language they filled it in.
  const shownIn = input.language && input.language !== baseLanguage(filled.doc) ? (await languageInfo([input.language]))[0] : undefined;
  const errors = validateValues(filled.doc, values, { codeErrors: input.codeErrors, tr: translator(shownIn?.ui) });
  await resolveLookups(filled.doc, form, values, { user, machineSiteIds: input.machineSiteIds }, errors);
  // A form without a required site but with a Site field: the entry belongs to that site.
  if (!siteId) {
    const siteField = filled.doc.fields.find((f) => f.type === "site" && values[f.id]);
    if (siteField) siteId = (await prisma.site.findUnique({ where: { code: String(values[siteField.id]) }, select: { id: true } }))?.id ?? null;
  }
  await checkResidentSites(filled.doc, values, siteId, errors);
  if (Object.keys(errors).length) throw new HttpError(422, "Some answers need fixing.", { errors });

  const actorName = user?.name ?? input.actorName ?? (input.share ? `Visitor (shared by ${input.share.userName})` : "Public visitor");
  let entry: FormEntry;
  try {
    entry = await prisma.formEntry.create({
      data: {
        formId: form.id,
        formVersion: filled.version,
        data: JSON.stringify(values),
        siteId,
        tenantId: entryTenantId(filled.doc, values),
        source: input.source,
        // None sent (the MCP server): the database makes one.
        clientId: input.clientId || undefined,
        createdById: user?.userId ?? null,
        createdByName: actorName.slice(0, 255),
        ...(input.share ? { shareLinkId: input.share.linkId, sharedById: input.share.userId, sharedByName: input.share.userName } : {}),
        ip: input.ip?.slice(0, 64) ?? null,
        userAgent: input.userAgent?.slice(0, 300) ?? null,
        ...fillMeta(input),
      },
    });
  } catch (e) {
    // The same upload sent twice at once (a retry while the first was still
    // being saved): both passed the check above, and the database let one in.
    const dup = input.clientId && isDuplicateClientId(e) ? await prisma.formEntry.findFirst({ where: { formId: form.id, clientId: input.clientId } }) : null;
    if (dup) return { entry: dup, duplicate: true, doc, mine: mine(dup) };
    throw e;
  }
  // Who else it names, for their pages.
  const noted = noteResidents(entry.id, entry.data, { fresh: true });
  const fileIds = filled.doc.fields.filter((f) => f.type === "file").flatMap((f) => ((values[f.id] as { id: string }[] | undefined) ?? []).map((x) => x.id));
  if (fileIds.length) await prisma.formFile.updateMany({ where: { id: { in: fileIds } }, data: { entryId: entry.id } });
  // Tracked for follow-up when the form asks for it: open until someone it's for marks it done.
  await openFollowUp(form, entry.id);
  // Waits for its sign-offs (a supervisor's signature) when it needs any.
  await openSignOffs(form, filled.doc, entry);
  // Its dates marked for the calendar (a next appointment) go on theirs.
  await syncEntryDates(form, filled.doc, entry);

  // The roster hears that these residents were seen.
  for (const f of filled.doc.fields) {
    if (f.type !== "resident" || f.logActivity === false) continue;
    const r = values[f.id] as { id?: string } | undefined;
    if (r?.id) {
      await recordActivity({ tenantId: r.id, source: "form", label: form.title, externalRef: `${entry.id}:${f.id}`, occurredAt: entry.createdAt, recordedBy: actorName }).catch((err) =>
        console.error(`[forms] roster activity for entry ${entry.id} failed:`, err)
      );
      await completeForForm({ tenantId: r.id, formSlug: form.slug, entryId: entry.id, at: entry.createdAt, byName: actorName, answers: values });
    }
  }
  await noted;

  // Notifications go out after the response; their outcome is noted on the entry.
  // Today's notification settings, with the fields the answers belong to.
  const notifyDoc = filled.doc === doc ? doc : { ...doc, fields: filled.doc.fields };
  void runNotifications(form, notifyDoc, entry, values, user).catch((err) => console.error(`[forms] notifications for entry ${entry.id} failed:`, err));
  return { entry, duplicate: false, doc, mine: true };
}

export const entryUrl = (slug: string, id: string) => `${appBaseUrl}/f/${slug}/entries/${id}`;

/** Merge tags a subject may use: the form, entry, site, person and date. Answers ({field_id}, {all_fields}) are left out. */
const SUBJECT_TAGS = new Set(["form", "entry", "user", "site", "date"]);

function linkOnlySubject(tpl: string | undefined, ctx: Parameters<typeof renderTemplate>[1]) {
  const noAnswers = (tpl || "New entry: {form:title}").replace(/\{([a-z][a-z0-9_]*)(?:([.:])([a-z0-9_]+))?\}/gi, (whole, key: string, sep?: string, sub?: string) =>
    sep === ":" && SUBJECT_TAGS.has(key.toLowerCase()) && sub !== "value" ? whole : ""
  );
  return renderTemplate(noAnswers, { ...ctx, html: false }).replace(/\s{2,}/g, " ").trim().slice(0, 200) || `New entry: ${ctx.doc.title}`;
}

async function runNotifications(form: BuiltForm, doc: FormDoc, entry: FormEntry, values: Values, user: Viewer) {
  const site = entry.siteId ? await prisma.site.findUnique({ where: { id: entry.siteId }, select: { name: true, code: true } }) : null;
  // Rules moved into the form's routing stop here, even in a version published before the move.
  const moved = await movedRuleCheck(form.id);
  for (const n of doc.settings.notifications ?? []) {
    if (moved(n)) continue;
    if (!n.enabled || !conditionPasses(n.conditional, values)) continue;
    const ctx = { values, doc, user: user ? { name: user.name, email: user.email } : null, entry: { id: entry.id, createdAt: entry.createdAt }, site, entryUrl: entryUrl(form.slug, entry.id) };
    // The rule's chosen answers, for Lantern addresses only (checked again per address).
    const fields = emailValues(form, n.fields, { data: values, site, createdAt: entry.createdAt, byName: entry.createdByName });
    let note: string;
    try {
      if (n.kind === "webhook") {
        const body = JSON.stringify({
          event: "form.entry.created",
          form: { id: form.id, slug: form.slug, title: form.title, version: entry.formVersion },
          entry: {
            id: entry.id,
            createdAt: entry.createdAt,
            createdBy: entry.createdByName,
            site: site?.code ?? null,
            url: ctx.entryUrl,
            values,
            display: Object.fromEntries(doc.fields.filter((f) => isInputField(f) && values[f.id] !== undefined).map((f) => [f.label || f.id, formatValue(f, values[f.id])])),
          },
        });
        const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "LanternForms/1" };
        if (n.secret) headers["X-Lantern-Signature"] = `sha256=${crypto.createHmac("sha256", n.secret).update(body).digest("hex")}`;
        const res = await fetch(n.url!, { method: "POST", headers, body, signal: AbortSignal.timeout(8000) });
        note = res.ok ? `Webhook “${n.name}” delivered (${res.status}).` : `Webhook “${n.name}” failed: the server answered ${res.status}.`;
      } else if (n.kind === "notify") {
        // In the app, behind sign-in, so the body may carry answers. The title
        // may be emailed (each person's choice), so it gets the subject's rules.
        const users = renderTemplate(n.to, { ...ctx, html: false }).split(/[,;\s]+/).map((s) => s.trim()).filter((s) => s.includes("@"));
        const roles = n.roles ?? [];
        const groups = n.groups ?? [];
        const titles = n.titles ?? [];
        const anyByWho = roles.length + groups.length + titles.length > 0;
        if (!users.length && !anyByWho) note = `Notification “${n.name}” not sent: nobody to send it to.`;
        else {
          const out = await notify({
            to: { users, roles, groups, titles, sites: n.siteOnly && anyByWho && entry.siteId ? [entry.siteId] : undefined },
            type: "forms.entry",
            title: linkOnlySubject(n.subject, ctx),
            body: renderTemplate(n.body, { ...ctx, html: false }) || null,
            link: (n.link && renderTemplate(n.link, { ...ctx, html: false }).trim()) || ctx.entryUrl,
            source: `form:${form.slug}`,
            sourceLabel: form.title,
            formId: form.id,
            maxRecipients: 500,
            urgent: n.urgent,
            email: { whatToDo: n.whatToDo ?? null, fields },
          });
          note = `Notification “${n.name}” sent to ${out.sent} ${out.sent === 1 ? "person" : "people"}${out.muted ? ` (${out.muted} had turned these off)` : ""}${out.unknown?.length ? `; no account for ${out.unknown.join(", ")}` : ""}.`;
        }
      } else {
        const to = renderTemplate(n.to, ctx).split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
        if (!to.length) note = `Email “${n.name}” not sent: no valid address in “${n.to}”.`;
        else if (!mailConfigured()) note = `Email “${n.name}” to ${to.join(", ")} not sent: email isn't set up on this server (MAIL_FROM).`;
        else {
          // The rule's chosen answers go to Lantern addresses only; anyone else gets the link (a saved body is ignored).
          const subject = linkOnlySubject(n.subject, ctx);
          const intro = `There's a new entry in “${form.title}”${site ? ` for ${site.name}` : ""}.`;
          const inside = to.filter(isInternalAddress);
          const outside = to.filter((a) => !isInternalAddress(a));
          const reached: string[] = [];
          for (const group of [inside, outside]) {
            if (!group.length) continue;
            const mail = routeEmail(form, { whatToDo: n.whatToDo, urgent: Boolean(n.urgent) }, { subject, to: group[0], intro, url: ctx.entryUrl, fields });
            reached.push(...(await sendLogged({ to: group, subject, html: mail.html, replyTo: user?.email, kind: "rule", formId: form.id, withAnswers: mail.withAnswers })));
          }
          // A Board Viewer's address is left out (sendLogged).
          const held = to.filter((a) => !reached.includes(a));
          const bare = outside.filter((a) => reached.includes(a));
          note = [
            reached.length ? `Email “${n.name}” sent to ${reached.join(", ")}${fields.length && bare.length ? ` (without answers to ${bare.join(", ")})` : ""}.` : null,
            held.length ? `Email “${n.name}” not sent to ${held.join(", ")}: Board Viewers aren't told about forms.` : null,
          ].filter(Boolean).join(" ");
        }
      }
    } catch (err) {
      note = `${n.kind === "webhook" ? "Webhook" : n.kind === "notify" ? "Notification" : "Email"} “${n.name}” failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    await prisma.formEntryNote.create({ data: { entryId: entry.id, kind: "system", authorName: "System", body: note.slice(0, 2000) } });
  }

  // Then the form's notification routing (Admin → Notification routing), kept outside the form itself.
  const routed = outcomeNote(await routeQuietly(form, await entryInput(form, entry), { id: user?.userId ?? null, name: entry.createdByName }));
  if (routed) await prisma.formEntryNote.create({ data: { entryId: entry.id, kind: "system", authorName: "System", body: routed } });
}

// ── Files ────────────────────────────────────────────────────────────────

export async function saveUpload(form: BuiltForm, doc: FormDoc, fieldId: string, file: { name: string; mime: string; data: Buffer }) {
  const f = doc.fields.find((x) => x.id === fieldId && x.type === "file");
  if (!f) throw badRequest("That form has no such file field.");
  // Photos are shrunk on the device before they're sent, so the field's limit is for other files;
  // a photo that couldn't be shrunk (a format the browser can't draw) is only held to the overall cap.
  const cap = file.mime.toLowerCase().startsWith("image/") ? MAX_FILE_BYTES : Math.min(MAX_FILE_BYTES, (f.maxSizeMb ?? 10) * 1024 * 1024);
  if (file.data.length === 0) throw badRequest("That file is empty.");
  if (file.data.length > cap) throw new HttpError(413, `Files can be at most ${Math.round(cap / 1024 / 1024)} MB.`);
  if (f.accept && !acceptOk(f.accept, file.name, file.mime)) throw badRequest(`This field takes ${f.accept} files.`);
  // Anything uploaded but never submitted, after a day, is swept here — cheap and needs no scheduler.
  await sweepUnattachedFiles();
  return createFormFile({ formId: form.id, fieldId, name: file.name.slice(0, 200), mime: file.mime.slice(0, 100) || "application/octet-stream", data: file.data });
}

function acceptOk(accept: string, name: string, mime: string) {
  const lower = name.toLowerCase();
  return accept.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).some((a) => {
    if (a.startsWith(".")) return lower.endsWith(a);
    if (a.endsWith("/*")) return mime.toLowerCase().startsWith(a.slice(0, -1));
    return mime.toLowerCase() === a;
  });
}

// ── Reading ──────────────────────────────────────────────────────────────

export interface EntryFilter {
  q?: string;
  from?: string;
  to?: string;
  status?: "active" | "voided" | "all";
  starred?: boolean;
  site?: string;
  /** Follow-up: still open, or done. */
  followUp?: "open" | "done";
  /** Sign-off: still waiting for a signature, or all signed. */
  signOff?: "waiting" | "done";
  /** Archived entries: hidden (the entries list's default), only them, or all. Left out: no filter. */
  archived?: "hide" | "only" | "all";
  /** Only these entries (the ones ticked on the Entries screen). */
  ids?: string[];
}

/**
 * The order of an entries list: when it came in, who sent it, its site, or
 * one of the form's answers ("field:<id>"). Blank answers go last either way.
 */
export interface EntrySort {
  key: string;
  dir: "asc" | "desc";
}
export const NEWEST: EntrySort = { key: "createdAt", dir: "desc" };
/** Sorting by a site or an answer is done here, not in SQL; past this many matches it falls back to newest first. */
const SORT_IN_MEMORY_MAX = 20_000;

export function entryWhere(form: BuiltForm, user: Viewer, filter: EntryFilter): Prisma.FormEntryWhereInput {
  const and: Prisma.FormEntryWhereInput[] = [{ formId: form.id }, entryScope(user)];
  if (filter.status !== "all") and.push({ status: filter.status ?? "active" });
  if (filter.starred) and.push({ starred: true });
  if (filter.archived === "hide") and.push({ archivedAt: null });
  else if (filter.archived === "only") and.push({ archivedAt: { not: null } });
  if (filter.from) and.push({ createdAt: { gte: nyDayStart(filter.from) } });
  if (filter.to) and.push({ createdAt: { lt: new Date(nyDayStart(filter.to).getTime() + 86_400_000) } });
  if (filter.site) and.push({ siteId: filter.site });
  if (filter.followUp) and.push({ followUp: filter.followUp });
  if (filter.signOff) and.push({ signOff: filter.signOff });
  if (filter.ids) and.push({ id: { in: filter.ids } });
  if (filter.q?.trim()) {
    const q = filter.q.trim();
    // What a follow-up's done fields kept too (the account IT made): never a password, which isn't kept.
    and.push({ OR: [{ data: { contains: q } }, { createdByName: { contains: q } }, { followUpValues: { contains: q } }, { id: q }] });
  }
  return { AND: and };
}

type SortRow = { id: string; createdAt: Date; siteId: string | null; data?: string };

/** Site names and answers aren't columns, so those sorts are done here. Null when SQL can sort. */
async function memorySorter(doc: FormDoc, sort: EntrySort) {
  const field = sort.key.startsWith("field:") ? doc.fields.find((f) => f.id === sort.key.slice(6) && isInputField(f)) : undefined;
  if (sort.key !== "site" && !field) return null;
  const sites = field ? null : new Map((await prisma.site.findMany({ select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const keyOf = (r: SortRow) => {
    if (sites) return r.siteId ? sites.get(r.siteId) ?? "" : "";
    try {
      return formatValue(field!, (JSON.parse(r.data ?? "{}") as Values)[field!.id]);
    } catch {
      return "";
    }
  };
  const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
  return {
    needsData: Boolean(field),
    sort<T extends SortRow>(rows: T[]): T[] {
      const keyed = rows.map((r) => ({ r, k: keyOf(r) }));
      keyed.sort((a, b) => {
        // Blanks last, whichever way; ties newest first.
        if (!a.k !== !b.k) return a.k ? -1 : 1;
        const c = collator.compare(a.k, b.k);
        return c ? (sort.dir === "asc" ? c : -c) : b.r.createdAt.getTime() - a.r.createdAt.getTime();
      });
      return keyed.map((x) => x.r);
    },
  };
}

function sqlOrder(sort: EntrySort): Prisma.FormEntryOrderByWithRelationInput[] {
  if (sort.key === "by") return [{ createdByName: sort.dir }, { createdAt: "desc" }];
  return [{ createdAt: sort.key === "createdAt" ? sort.dir : "desc" }];
}

/** One page of matching entry ids, in the asked-for order (only what's sorted on is read). */
export async function sortedEntryIds(doc: FormDoc, where: Prisma.FormEntryWhereInput, sort: EntrySort, page: { skip: number; take: number }): Promise<string[]> {
  const sorter = await memorySorter(doc, sort);
  if (sorter && (await prisma.formEntry.count({ where })) <= SORT_IN_MEMORY_MAX) {
    const rows = await prisma.formEntry.findMany({ where, select: { id: true, createdAt: true, siteId: true, data: sorter.needsData } });
    return sorter.sort(rows).slice(page.skip, page.skip + page.take).map((r) => r.id);
  }
  const rows = await prisma.formEntry.findMany({ where, orderBy: sqlOrder(sort), skip: page.skip, take: page.take, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Every matching entry (up to `max`), in the asked-for order — for an export. */
async function sortedEntries(doc: FormDoc, where: Prisma.FormEntryWhereInput, sort: EntrySort, max: number): Promise<FormEntry[]> {
  const sorter = await memorySorter(doc, sort);
  if (sorter) return sorter.sort(await prisma.formEntry.findMany({ where, take: max }));
  return prisma.formEntry.findMany({ where, orderBy: sqlOrder(sort), take: max });
}

/** Rows fetched by id, put back in the order of `ids`. */
export function inOrder<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is T => Boolean(r));
}

function nyDayStart(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw badRequest("Dates are YYYY-MM-DD.");
  const probe = new Date(`${day}T12:00:00Z`);
  const ny = new Date(probe.toLocaleString("en-US", { timeZone: TZ }));
  const utc = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(Date.parse(`${day}T00:00:00Z`) + (utc.getTime() - ny.getTime()));
}

export function entryRow(e: FormEntry & { site?: { name: string; code: string } | null; _count?: { notes: number } }, follow?: FollowUpSettings) {
  return {
    id: e.id,
    formVersion: e.formVersion,
    values: JSON.parse(e.data) as Values,
    site: e.site ?? null,
    source: e.source,
    status: e.status,
    starred: e.starred,
    createdByName: e.createdByName,
    /** Filled through this employee's share link. */
    sharedByName: e.sharedByName,
    createdAt: e.createdAt,
    deviceKind: e.deviceKind,
    fillSeconds: e.fillSeconds,
    language: e.language,
    updatedAt: e.updatedAt,
    updatedByName: e.updatedByName,
    voidedAt: e.voidedAt,
    voidedByName: e.voidedByName,
    voidReason: e.voidReason,
    archivedAt: e.archivedAt,
    archivedByName: e.archivedByName,
    followUp: e.followUp
      ? {
          status: e.followUp,
          doneAt: e.followUpDoneAt,
          doneByName: e.followUpDoneByName,
          note: e.followUpNote,
          reminders: e.followUpReminders,
          values: parseDoneValues(e.followUpValues),
          // How far its checklist has got, when the form has one: "2 of 4 done" in the entries list.
          ...(follow ? checklistCount(follow, e) : {}),
        }
      : null,
    // Signatures signed after filing (services/signOff.ts): waiting for them, or all signed, and by whom.
    signOff: e.signOff ? { status: e.signOff, signed: Object.values(parseSigned(e.signOffs)).map((s) => s.byName) } : null,
    noteCount: e._count?.notes,
  };
}

/** The document an entry was filled against (falls back to the live one). */
export async function docForEntry(form: BuiltForm, version: number): Promise<FormDoc> {
  return (await versionDoc(form.id, version)) ?? liveDoc(form) ?? readDoc(form.draftSchema);
}

/** A short fingerprint of an entry's answers: an edit made on an older copy is refused (updateEntry). */
export function entryRevision(e: Pick<FormEntry, "data">): string {
  return crypto.createHash("sha256").update(e.data).digest("hex").slice(0, 16);
}

/**
 * Who may change an entry's answers, and how: an Admin ("admin": everything but sign-offs), or,
 * when the live form has settings.editLater, anyone who may fill it in ("staff": editLocks keeps
 * signatures, the site and the resident as they are) — on an active entry that isn't archived.
 * The caller has checked they can see the entry (routes/fill.ts entryIn).
 */
export function editRightsOn(form: BuiltForm, user: Viewer, entry: Pick<FormEntry, "status" | "archivedAt">): "admin" | "staff" | null {
  if (!user) return null;
  if (isFormAdmin(user)) return "admin";
  const live = liveDoc(form);
  if (!live?.settings.editLater || entry.status !== "active" || entry.archivedAt) return null;
  const mode = live.settings.access?.mode ?? "signed_in";
  if (mode === "public" || mode === "link") return null;
  return fillBlocker(form, live, user) ? null : "staff";
}

export interface EntryEditor {
  name: string;
  /** "staff": adding to it later (settings.editLater), so editLocks apply. "admin": everything but sign-offs. */
  as: "admin" | "staff";
  /** entryRevision of the copy the edit was made on: another one now means someone else changed it since. */
  revision?: string | null;
}

/** One answer an edit changed, as kept in the entry's history (a "history" note, as code forms keep theirs). */
export interface EntryChange {
  field: string;
  label: string;
  /** The section or heading it's under, to tell one goal's "SMART goal" from another's. */
  group?: string;
  from: unknown;
  to: unknown;
}

/** An answer as the history keeps it: in full, but a signature only as "signed" (never its image). */
function historyValue(f: Field, v: unknown): unknown {
  if (isEmptyValue(v) && v !== false && v !== 0) return null;
  return f.type === "signature" ? "signed" : v;
}

/** The heading each question sits under: its section, else the last heading (h1–h6) in a Content block. */
function headingsOf(doc: FormDoc): Map<string, string> {
  const out = new Map<string, string>();
  let heading = "";
  for (const f of doc.fields) {
    if (f.type === "section") heading = f.label || heading;
    else if (f.type === "html") {
      const h = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(f.content ?? "");
      const text = h?.[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").trim();
      if (text) heading = text;
    } else if (heading) out.set(f.id, heading);
  }
  return out;
}

const editConflict = () =>
  new HttpError(409, "Someone else changed this entry after you opened it. Reload it to see their changes, then make yours again.");

/**
 * Change an entry's answers: an Admin's edit, or a staff member adding to it later on a form
 * with settings.editLater (editLocks: signatures once given, the site and the resident stay).
 * Validated like a submission, but only where the edit made a difference — answers it changed,
 * and questions it brought into view (a month's check-in, a final review) — so a gap in an old
 * entry doesn't hold up a new answer. Files added are attached; a resident re-picked comes from
 * the roster. Every change is kept in the entry's history with who made it, when, and what each
 * answer was before and after (a "history" note). A sign-off the new answers call for is asked
 * for (signOffsAfterEdit). Refused (409) when someone else changed the answers in the meantime.
 */
export async function updateEntry(form: BuiltForm, entry: FormEntry, incoming: Values, editor: EntryEditor) {
  const doc = await docForEntry(form, entry.formVersion);
  if (editor.revision && editor.revision !== entryRevision(entry)) throw editConflict();
  for (let attempt = 0; ; attempt++) {
    const done = await saveEdit(form, doc, entry, incoming, editor);
    if (done) return done;
    // The guarded write missed: someone else's change to the answers is a conflict; anything
    // else (a reminder's or a backup's bookkeeping on the sign-offs) is worked out again.
    const fresh = await prisma.formEntry.findUnique({ where: { id: entry.id } });
    if (!fresh || fresh.data !== entry.data || attempt >= 2) throw editConflict();
    entry = fresh;
  }
}

/** One go at an edit: the saved entry, or null when the guarded write missed (updateEntry tries again). */
async function saveEdit(form: BuiltForm, doc: FormDoc, entry: FormEntry, incoming: Values, editor: EntryEditor): Promise<FormEntry | null> {
  const before = JSON.parse(entry.data) as Values;
  const staff = editor.as === "staff";
  const locked = staff ? editLocks(doc, before) : new Set<string>();
  // A staff edit never touches what's locked, whatever was sent.
  const sent: Values = {};
  for (const [k, v] of Object.entries(incoming)) if (!locked.has(k)) sent[k] = v;
  const values = cleanValues(doc, { ...before, ...sent }, { includeAdminOnly: true });
  // Files, residents and signatures keep what they were unless sent again.
  for (const f of doc.fields) if ((f.type === "file" || f.type === "resident" || f.type === "signature") && !(f.id in sent) && before[f.id] !== undefined) values[f.id] = before[f.id];
  for (const id of locked) {
    if (before[id] === undefined) delete values[id];
    else values[id] = before[id];
  }
  // Empty rows the form put in by itself (a repeater opens with one) aren't an answer.
  for (const f of doc.fields) {
    if (f.type === "repeater" && before[f.id] === undefined && Array.isArray(values[f.id]) && (values[f.id] as unknown[]).every(isEmptyValue)) delete values[f.id];
  }
  // Sign-offs change only by signing.
  keepSignOffAnswers(doc, before, values);

  const errors = validateValues(doc, values, { includeAdminOnly: true });
  // A resident picked in the edit comes from the roster (never the request), like a submission's.
  for (const f of doc.fields) {
    if (f.type !== "resident" || locked.has(f.id) || !(f.id in sent) || isEmptyValue(values[f.id])) continue;
    if ((values[f.id] as { id?: string }).id === (before[f.id] as { id?: string } | undefined)?.id) {
      values[f.id] = before[f.id];
      continue;
    }
    const id = (values[f.id] as { id?: string }).id;
    const t = id ? await prisma.tenant.findUnique({ where: { id } }) : null;
    if (!t) errors[f.id] = "That resident isn't on the roster.";
    else values[f.id] = await residentAnswer(t);
  }
  // Files added in the edit: uploaded to this form's question and not used yet, like a submission's.
  const attach: string[] = [];
  for (const f of doc.fields) {
    if (f.type !== "file" || !Array.isArray(values[f.id])) continue;
    const had = new Map(((before[f.id] as { id: string }[] | undefined) ?? []).map((x) => [x.id, x]));
    const list = values[f.id] as { id: string }[];
    const added = list.filter((x) => !had.has(x.id)).map((x) => x.id);
    if (!added.length) {
      values[f.id] = list.map((x) => had.get(x.id)!);
      continue;
    }
    const rows = await prisma.formFile.findMany({ where: { id: { in: added }, formId: form.id, fieldId: f.id, entryId: null } });
    if (rows.length !== added.length) {
      errors[f.id] = "A file didn't finish uploading. Remove it and add it again.";
      continue;
    }
    const fresh = new Map(rows.map((r) => [r.id, { id: r.id, name: r.name, size: r.size, mime: r.mime }]));
    values[f.id] = list.map((x) => had.get(x.id) ?? fresh.get(x.id)!);
    attach.push(...added);
  }
  // Only where the edit touched the resident or their site, so an old entry can still have other answers fixed.
  const touched = (f: Field) => f.id in sent || Boolean(f.siteField && f.siteField in sent);
  await checkResidentSites(doc, values, entry.siteId, errors, touched);

  const changed = doc.fields.filter((f) => isInputField(f) && JSON.stringify(before[f.id] ?? null) !== JSON.stringify(values[f.id] ?? null));
  // What has to be right: answers this edit changed, and questions it brought into view.
  const wasShown = visibleFieldIds(doc, before, { includeAdminOnly: true });
  const nowShown = visibleFieldIds(doc, values, { includeAdminOnly: true });
  const counts = new Set([...changed.map((f) => f.id), ...[...nowShown].filter((id) => !wasShown.has(id))]);
  for (const key of Object.keys(errors)) if (!counts.has(key.split(".")[0]) || locked.has(key.split(".")[0])) delete errors[key];
  if (Object.keys(errors).length) throw new HttpError(422, "Some answers need fixing.", { errors });
  if (!changed.length) return entry;

  const now = new Date();
  const signOff = signOffsAfterEdit(doc, entry, before, values, now);
  const saved = await prisma.formEntry.updateMany({
    // Only over the copy this edit was worked out from.
    where: { id: entry.id, data: entry.data, signOffs: entry.signOffs },
    data: {
      data: JSON.stringify(values),
      updatedByName: editor.name,
      tenantId: entryTenantId(doc, values),
      ...(signOff
        ? {
            signOff: signOff.signOff,
            signOffs: signOff.signOffs,
            signOffBackupAt: signOff.signOffBackupAt,
            // The people asked now get their reminders on the usual cadence, counted from now.
            ...(signOff.opened.length ? { signOffReminders: 0, signOffRemindedAt: now } : {}),
          }
        : {}),
    },
  });
  if (!saved.count) return null;
  await noteResidents(entry.id, JSON.stringify(values));
  if (attach.length) await prisma.formFile.updateMany({ where: { id: { in: attach }, entryId: null }, data: { entryId: entry.id } });

  const headings = headingsOf(doc);
  const changes: EntryChange[] = changed.map((f) => ({
    field: f.id,
    label: f.label || f.id,
    ...(headings.get(f.id) ? { group: headings.get(f.id) } : {}),
    from: historyValue(f, before[f.id]),
    to: historyValue(f, values[f.id]),
  }));
  await prisma.formEntryNote.create({ data: { entryId: entry.id, kind: "history", authorName: editor.name, body: JSON.stringify({ kind: "edit", changes }) } });

  const updated = (await prisma.formEntry.findUnique({ where: { id: entry.id } }))!;
  if (signOff?.opened.length) askAfterEdit(form, updated, signOff.opened);
  await syncEntryDates(form, doc, updated);
  return updated;
}

// ── Export ───────────────────────────────────────────────────────────────

/** Columns for an export: one per answer (name/address split into parts), then the record's own. */
function exportColumns(doc: FormDoc): { header: string; get: (v: Values) => string }[] {
  const cols: { header: string; get: (v: Values) => string }[] = [];
  for (const f of doc.fields) {
    if (!isInputField(f) || f.type === "signature") continue;
    const label = f.label || f.id;
    if (f.type === "name" || f.type === "address") {
      const parts = (f.type === "name" ? f.nameParts ?? ["first", "last"] : f.addressParts ?? ["line1", "line2", "city", "state", "zip"]) as string[];
      for (const p of parts) cols.push({ header: `${label} (${p})`, get: (v) => String(((v[f.id] ?? {}) as Record<string, unknown>)[p] ?? "") });
    } else if (f.type === "resident") {
      cols.push({ header: label, get: (v) => formatValue(f, v[f.id]) });
      cols.push({ header: `${label} (roster id)`, get: (v) => String((v[f.id] as { id?: string } | undefined)?.id ?? "") });
    } else cols.push({ header: label, get: (v) => formatValue(f as Field, v[f.id]) });
  }
  if (doc.fields.some((f) => f.type === "signature")) cols.push({ header: "Signed", get: (v) => (doc.fields.some((f) => f.type === "signature" && v[f.id]) ? "Yes" : "") });
  return cols;
}

/** A PDF lays every entry out on its own pages, so it's kept to a printable number. */
export const PDF_MAX_ENTRIES = 200;

export async function exportEntries(
  form: BuiltForm,
  doc: FormDoc,
  where: Prisma.FormEntryWhereInput,
  format: "csv" | "xlsx" | "pdf",
  opts: { sort?: EntrySort; by?: string; user: Viewer; actor: Actor }
) {
  // A clinical record (forms/clinical.ts): only for Admins and people with clients.view; each export is audited and carries the 42 CFR Part 2 notice.
  const clinical = isClinicalForm(form);
  if (clinical && clinicalBlocked(form, opts.user)) throw forbidden(CLINICAL_REFUSAL);
  if (format === "pdf" && (await prisma.formEntry.count({ where })) > PDF_MAX_ENTRIES) {
    throw badRequest(`A PDF can hold up to ${PDF_MAX_ENTRIES} entries. Tick the ones you need, or narrow the filters.`);
  }
  const rows = await sortedEntries(doc, where, opts.sort ?? NEWEST, 50_000);
  if (clinical) await auditClinicalExport(opts.actor, form, rows.map((e) => e.id), format);
  const sites = new Map((await prisma.site.findMany({ select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  if (format === "pdf") return entriesPdf(form, rows, sites, opts.by ?? "Lantern Forms", clinical);
  const cols = exportColumns(doc);
  // Follow-up: its state, and what was filled in when it was marked done (never a password).
  const tracked = rows.some((e) => e.followUp);
  const follow = tracked ? await loadFollowUp(form) : null;
  const doneCols = new Map<string, string>();
  for (const f of follow?.doneFields ?? []) if (f.type !== "password") doneCols.set(f.id, f.label);
  const doneOf = new Map(rows.map((e) => [e.id, parseDoneValues(e.followUpValues)]));
  for (const vals of doneOf.values()) for (const v of vals) if (!v.emailed && !doneCols.has(v.id)) doneCols.set(v.id, v.label);
  const checked = Boolean(follow && (follow.checklist.length || rows.some((e) => e.followUpChecks)));
  const followHeader = tracked ? ["Follow-up", "Done by", "Done at", "What was done", ...doneCols.values(), ...(checked ? ["Checklist"] : [])] : [];
  const header = ["Entry ID", "Submitted", "Submitted by", "Site", ...cols.map((c) => c.header), ...followHeader, "Status", "Void reason", "Device", "Time to fill (minutes)"];
  const data = rows.map((e) => {
    const v = JSON.parse(e.data) as Values;
    const dv = doneOf.get(e.id) ?? [];
    const followCells = tracked
      ? [
          e.followUp ?? "",
          e.followUpDoneByName ?? "",
          e.followUpDoneAt ? stamp(e.followUpDoneAt) : "",
          e.followUpNote ?? "",
          ...[...doneCols.keys()].map((id) => dv.find((x) => x.id === id)?.value ?? ""),
          // Each item, ticked or not, with who did it and when.
          ...(checked && follow && e.followUp ? [checklistFor(follow, e).map((c) => `${c.done ? "[x]" : c.removed ? "[-]" : "[ ]"} ${c.label}${c.done ? ` (${c.done.byName}, ${stamp(new Date(c.done.at))})` : c.removed ? ` (not needed, ${c.removed.byName})` : ""}`).join("; ")] : checked ? [""] : []),
        ]
      : [];
    return [e.id, stamp(e.createdAt), e.createdByName, e.siteId ? sites.get(e.siteId) ?? "" : "", ...cols.map((c) => c.get(v)), ...followCells, e.status, e.voidReason ?? "", deviceLabel(e.deviceKind), fillMinutes(e.fillSeconds)];
  });
  const base = `${form.slug}-entries-${new Date().toISOString().slice(0, 10)}`;
  if (format === "csv") {
    const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    // Answers are typed by whoever filled the form in (signed out, on a public form): text that
    // starts like a formula stays text (services/spreadsheetSafe.ts). Numbers stay numbers.
    // A leading BOM so Excel opens the UTF-8 correctly.
    // A clinical record's notice goes last, on a line of its own.
    const text = "﻿" + [header, ...data, ...(clinical ? [[], [PART2_NOTICE]] : [])].map((r) => r.map((c) => esc(typeof c === "string" ? formulaSafe(c) : String(c ?? ""))).join(",")).join("\r\n");
    return { filename: `${base}.csv`, mime: "text/csv; charset=utf-8", body: Buffer.from(text, "utf8") };
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = "Lantern Forms";
  const ws = wb.addWorksheet("Entries", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.addRow(excelRow(header));
  ws.getRow(1).font = { bold: true };
  for (const r of data) ws.addRow(excelRow(r));
  if (clinical) {
    ws.addRow([]);
    const notice = ws.addRow([PART2_NOTICE]);
    notice.font = { italic: true };
  }
  ws.columns.forEach((c, i) => (c.width = Math.min(50, Math.max(12, header[i].length + 2))));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return { filename: `${base}.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: buf };
}

// ── PDF ──────────────────────────────────────────────────────────────────

const SIGNATURE_URL = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
/** Answers that read better on a line of their own than half a row. */
const WIDE = new Set(["textarea", "address", "repeater", "likert", "multiselect", "checkbox", "file"]);

/** Each entry as its paper form: a title block, then its answers in labelled boxes under their sections. */
async function entriesPdf(form: BuiltForm, rows: FormEntry[], sites: Map<string, string>, by: string, clinical = false) {
  const docs = new Map<number, FormDoc>();
  const follow = rows.some((e) => e.followUp) ? await loadFollowUp(form) : null;
  const documents: ExportDocument[] = [];
  for (const e of rows) {
    if (!docs.has(e.formVersion)) docs.set(e.formVersion, await docForEntry(form, e.formVersion));
    const fdoc = docs.get(e.formVersion)!;
    const values = JSON.parse(e.data) as Values;
    const blocks: ExportDocument["blocks"] = [];
    let pending: { label: string; value: string; width: number; image?: string; lines?: number }[] = [];
    let section: { type: "section"; title: string } | null = null;
    const flush = () => {
      if (pending.length) blocks.push({ type: "fields", fields: pending });
      pending = [];
    };
    const add = (box: (typeof pending)[number], wide: boolean) => {
      if (section) {
        flush();
        blocks.push(section);
        section = null;
      }
      if (wide) {
        flush();
        blocks.push({ type: "fields", fields: [box] });
      } else {
        pending.push(box);
        if (pending.length === 2) flush();
      }
    };
    for (const f of fdoc.fields) {
      if (f.type === "section" || f.type === "page") {
        flush();
        // Only shown once something under it was answered.
        section = f.label ? { type: "section", title: f.label.slice(0, 160) } : null;
        continue;
      }
      if (!isInputField(f) || f.type === "hidden") continue;
      const raw = values[f.id];
      if (isEmptyValue(raw)) continue;
      const label = (f.label || f.id).slice(0, 120);
      if (f.type === "signature") {
        const url = typeof raw === "string" && raw.length <= 600_000 && SIGNATURE_URL.test(raw) ? raw : undefined;
        add({ label, value: url ? "" : "Signed", width: 1, image: url }, false);
        continue;
      }
      const value = formatValue(f, raw).slice(0, 8000);
      if (!value) continue;
      add({ label, value, width: 1 }, WIDE.has(f.type) || value.length > 60);
    }
    flush();
    if (e.followUp) {
      blocks.push({ type: "section", title: "Follow-up" });
      const done = parseDoneValues(e.followUpValues).filter((v) => !v.emailed && v.value);
      blocks.push({
        type: "fields",
        fields: [
          { label: "Status", value: e.followUp === "done" ? "Done" : "Open", width: 1 },
          { label: "Done by", value: e.followUpDoneByName ?? "", width: 1 },
          { label: "Done at", value: e.followUpDoneAt ? stamp(e.followUpDoneAt) : "", width: 1 },
        ],
      });
      if (e.followUpNote) blocks.push({ type: "fields", fields: [{ label: "What was done", value: e.followUpNote.slice(0, 8000), width: 1 }] });
      for (const v of done) blocks.push({ type: "fields", fields: [{ label: v.label.slice(0, 120), value: String(v.value).slice(0, 8000), width: 1 }] });
      for (const c of follow ? checklistFor(follow, e) : []) {
        blocks.push({ type: "fields", fields: [{ label: c.label.slice(0, 120), value: c.done ? `Done by ${c.done.byName}, ${stamp(new Date(c.done.at))}` : c.removed ? `Not needed (taken off by ${c.removed.byName})` : "Not done", width: 1 }] });
      }
    }
    if (!blocks.length) blocks.push({ type: "note", text: "No answers were filled in." });
    const site = e.siteId ? sites.get(e.siteId) : undefined;
    documents.push({
      title: form.title.slice(0, 160),
      org: "Lantern Community Services",
      intro: `Submitted ${stamp(e.createdAt)} by ${e.createdByName}${site ? ` · ${site}` : ""} · Entry ${e.id}`.slice(0, 600),
      stamp: e.status === "voided" ? `VOIDED${e.voidReason ? ` — ${e.voidReason}` : ""}`.slice(0, 80) : undefined,
      footer: `${form.title} · ${stamp(e.createdAt)}${site ? ` · ${site}` : ""}`.slice(0, 160),
      blocks,
    });
  }
  // One entry: named for it; several: for the form and the day.
  const filename = `${form.slug}-${rows.length === 1 ? rows[0].id : `entries-${new Date().toISOString().slice(0, 10)}`}`;
  // A clinical record: § 2.32's short notice at the foot of every page (forms/clinical.ts).
  const file = await buildExport({ format: "pdf", filename, title: form.title, sheets: [], documents, ...(clinical ? { notice: PART2_NOTICE_SHORT } : {}) }, by);
  return { filename: file.filename, mime: file.mime, body: file.body };
}
