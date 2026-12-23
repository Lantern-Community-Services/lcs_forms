import crypto from "node:crypto";
import { Prisma, type BuiltForm, type FormEntry, type Site, type Tenant } from "@prisma/client";
import { prisma } from "../prisma.js";
import { fileBytes } from "../services/fileStore.js";
import { HttpError, badRequest, forbidden, notFound } from "../http.js";
import type { CurrentUser } from "../auth/middleware.js";
import { displayName, recordActivity } from "../services/roster.js";
import { profileView } from "../services/clientProfile.js";
import { completeForForm } from "../services/checklist.js";
import { clientInfoEnabled } from "../services/settings.js";
import { isDuplicateClientId, readsEntriesFor } from "../forms/entries.js";
import { readDoc } from "../forms/service.js";
import { buildProject, type Build } from "./compile.js";
import { runInSandbox, type HostHandler, type SandboxResult } from "./sandbox.js";
import { DEFAULT_ENTRY_READERS, readManifest, roleAllowed, type Files, type Manifest } from "./project.js";
import * as time from "./time.js";
import { appBaseUrl } from "../env.js";
import { keepAppFiles, releaseAppFiles, attachFiles, filesToAttach } from "./files.js";
import { queueEmail } from "./email.js";
import { routeFromApp, sendNotification } from "./notify.js";
import { entryInput, routeQuietly } from "../services/routing.js";
import type { Request } from "express";
import { createEvent, deleteEvent, eventInput, feedsSchema, formEvents, inviteesSchema, loadOccurrences, scopeSchema, setEventPending, setEventPeople, updateEvent, type FormOwner } from "../services/calendar.js";
import { availabilityQuery, roomAvailability } from "../services/calendarRooms.js";
import { noteCalendarChange } from "../services/outlookSync.js";
import { OFFICE, formIncludesOffice, isOffice, notOffice } from "../services/officeSites.js";
import { SUMMARY_ONLY_ROLE_KEYS, roleFor } from "../services/permissions.js";
import { enqueueJob, jobsFor, retryJob } from "./jobs.js";
import { canUseBuiltForm, entryReach } from "../services/staffGroups.js";
import { fillMeta } from "../forms/fillMeta.js";
import { noteResidents } from "../services/entryResidents.js";
import { caseloadApplicants, caseloadAssignLead, caseloadLeadChoices, caseloadLeads, caseloadResidents, caseloadSettleTask, caseloadSignOffs, caseloadTenant, caseloadTimeline, caseloadUnassigned } from "./caseload.js";

/**
 * A code form at runtime: who can do what (from form.json), entries,
 * collections and server actions. The REST routes (routes/apps.ts) and the MCP
 * server call these; pages reach them through the SDK in the browser.
 */

export interface LoadedApp {
  form: BuiltForm;
  files: Files;
  manifest: Manifest;
  build: Build;
  draft: boolean;
}

export class BuildError extends HttpError {
  constructor(problems: unknown) {
    super(422, "The code form doesn't build — fix the errors and try again.", { problems });
  }
}

export const isDeveloper = (u: CurrentUser | undefined) => Boolean(u && (u.permissions.includes("apps.develop") || u.permissions.includes("forms.manage")));

export async function findCodeForm(slugOrId: string): Promise<BuiltForm> {
  const form = await prisma.builtForm.findFirst({ where: { kind: "code", OR: [{ slug: slugOrId }, { id: slugOrId }] } });
  if (!form) throw notFound("No such code form.");
  return form;
}

/** The draft (developers, built on demand) or the published version. */
export async function loadApp(form: BuiltForm, draft: boolean): Promise<LoadedApp> {
  if (draft || !form.liveSchema) {
    if (!draft) throw notFound("This form hasn't been published yet.");
    const files = (JSON.parse(form.draftSchema) as { files: Files }).files;
    const res = await buildProject(files);
    if (!res.ok) throw new BuildError(res.problems);
    return { form, files, manifest: readManifest(files).manifest!, build: res.build, draft: true };
  }
  const live = JSON.parse(form.liveSchema) as { files: Files; build: Build };
  return { form, files: live.files, manifest: readManifest(live.files).manifest!, build: live.build, draft: false };
}

/** Every BuiltForm column but the two big documents (the sources and the build). */
const FORM_LIGHT = {
  id: true, kind: true, slug: true, title: true, status: true, liveVersion: true, revision: true, catalogLinkId: true, homeAction: true,
  createdById: true, createdByName: true, updatedByName: true, publishedAt: true, createdAt: true, updatedAt: true,
} satisfies Prisma.BuiltFormSelect;

const liveApps = new Map<string, { stamp: number; app: LoadedApp }>();

/**
 * The published version of a code form, parsed once per change rather than on
 * every request: each page call, save and action reads it, and the build is
 * hundreds of KB. Keyed on updatedAt, which every publish, draft save and
 * status change moves, so another server's change is picked up on the next call.
 */
export async function loadLiveApp(slugOrId: string): Promise<LoadedApp> {
  const light = await prisma.builtForm.findFirst({ where: { kind: "code", OR: [{ slug: slugOrId }, { id: slugOrId }] }, select: FORM_LIGHT });
  if (!light) throw notFound("No such code form.");
  const stamp = light.updatedAt.getTime();
  const hit = liveApps.get(light.id);
  if (hit && hit.stamp === stamp) return hit.app;
  const app = await loadApp(await findCodeForm(light.id), false);
  liveApps.set(light.id, { stamp, app });
  return app;
}

// ── Access ───────────────────────────────────────────────────────────────

/**
 * Someone filling a code form in through an employee's share link
 * (services/shareLinks.ts), not signed in. They stand in for nobody: no id, no
 * email, no permissions, and the sites of whoever shared the link, so the
 * form's server code and the site checks below treat them as narrowly as that
 * employee at most. access() gives them the form.json "shareLink" page, one
 * new entry and its photos — never anything to read back.
 */
export function guestFor(owner: CurrentUser): CurrentUser {
  return {
    userId: "",
    name: "Guest",
    email: "",
    roleKey: "guest",
    roleName: "Guest",
    permissions: [],
    siteIds: owner.siteIds,
    groupIds: [],
    title: null,
    guest: true,
    sharedBy: { id: owner.userId, name: owner.name },
  };
}

/** A guest never reads entries, history or collections, and never changes an entry. */
function noGuests(user: CurrentUser) {
  if (user.guest) throw forbidden("Sign in to see this.");
}

export function access(app: LoadedApp, user: CurrentUser) {
  const m = app.manifest;
  if (user.guest) {
    const page = m.shareLink ? m.pages.find((p) => p.id === m.shareLink!.page) : undefined;
    const live = !app.draft && app.form.status !== "archived" && app.form.status !== "draft";
    return {
      canOpen: Boolean(page) && live,
      pages: page ? [page] : [],
      readAll: false,
      create: Boolean(page) && live && app.form.status !== "closed",
      voidAny: false,
      undoMinutes: 0,
      editAny: false,
      editOwnMinutes: 0,
      collection: (_name: string, _mode: "read" | "write") => false,
    };
  }
  const dev = isDeveloper(user);
  const role = user.roleKey;
  const e = m.entries ?? {};
  // Its roles (form.json), and, when an admin limited it (or its category) to some groups, positions or people,
  // them too. Only Admins pass that limit, as everywhere else; a Developer outside it doesn't.
  const canOpen =
    (app.form.status !== "archived" || dev) && roleAllowed(m.access?.roles, role, dev) && canUseBuiltForm(user, app.form.id);
  return {
    canOpen,
    pages: m.pages.filter((p) => roleAllowed(p.roles, role, dev)),
    // Everyone's entries (still only their own sites'), by the form's "Who sees entries" (staffGroups.ts),
    // or its form.json entries.read until that's set. Developers building it always can.
    readAll: dev || entryReach(app.form.id, e.read ?? DEFAULT_ENTRY_READERS, user) !== "own",
    create: app.form.status !== "closed" && roleAllowed(e.create, role, dev),
    voidAny: e.void ? roleAllowed(e.void, role, dev) : dev || user.permissions.includes("entries.void"),
    undoMinutes: e.undoMinutes ?? 10,
    /** Edit anyone's entry: form.json entries.edit (only admins and developers when it's left out). */
    editAny: app.form.status !== "closed" && (e.edit ? roleAllowed(e.edit, role, dev) : dev),
    editOwnMinutes: e.editOwnMinutes ?? 0,
    collection(name: string, mode: "read" | "write") {
      const rule = m.collections?.[name];
      if (mode === "read") return roleAllowed(rule?.read ?? ["*"], role, dev);
      return rule?.write ? roleAllowed(rule.write, role, dev) : dev || user.permissions.includes("forms.manage");
    },
  };
}

export function requireOpen(app: LoadedApp, user: CurrentUser) {
  const a = access(app, user);
  if (!a.canOpen) throw forbidden("This form is only open to some people. Ask an administrator if you need it.");
  return a;
}

// ── Entries ──────────────────────────────────────────────────────────────

type Sites = Map<string, Pick<Site, "id" | "code" | "name">>;

async function siteMap(): Promise<Sites> {
  return new Map((await prisma.site.findMany({ select: { id: true, code: true, name: true } })).map((s) => [s.id, s]));
}

export function entryOut(e: FormEntry, sites: Sites, fields?: string[]) {
  return {
    id: e.id,
    data: pick(JSON.parse(e.data), fields),
    site: e.siteId ? sites.get(e.siteId) ?? null : null,
    siteId: e.siteId,
    tenantId: e.tenantId,
    occurredAt: e.occurredAt.toISOString(),
    createdAt: e.createdAt.toISOString(),
    createdById: e.createdById,
    createdByName: e.createdByName,
    status: e.status,
    overrideReason: e.overrideReason,
    voidReason: e.voidReason,
    voidedByName: e.voidedByName,
    voidedAt: e.voidedAt?.toISOString() ?? null,
    source: e.source,
    clientId: e.clientId,
    deviceKind: e.deviceKind,
    fillSeconds: e.fillSeconds,
    language: e.language,
    updatedAt: e.updatedAt.toISOString(),
    updatedByName: e.updatedByName,
  };
}

/** Every FormEntry column but `data`. */
const ENTRY_META = {
  id: true, formId: true, formVersion: true, siteId: true, source: true, status: true, occurredAt: true, tenantId: true, overrideReason: true,
  clientId: true, createdById: true, createdByName: true, ip: true, userAgent: true, deviceKind: true, fillSeconds: true, language: true, voidedAt: true, voidedByName: true, voidReason: true, archivedAt: true, archivedByName: true,
  starred: true, updatedByName: true, createdAt: true, updatedAt: true,
  followUp: true, followUpDoneAt: true, followUpDoneByName: true, followUpNote: true, followUpValues: true, followUpChecks: true, followUpRemindedAt: true, followUpReminders: true,
  signOff: true, signOffs: true, signOffRemindedAt: true, signOffReminders: true, signOffBackupAt: true,
  shareLinkId: true, sharedById: true, sharedByName: true,
} satisfies Prisma.FormEntrySelect;

/** An entry's data up to this size (bytes, as stored: 2 a character) is sent whole and trimmed here. */
const SMALL_ENTRY_BYTES = 16_000;

const bigEntryCheck = new Map<string, { at: number; big: boolean }>();

/** Does this form have any entry over SMALL_ENTRY_BYTES? Asked at most every 10 minutes per form. */
async function hasBigEntries(formId: string): Promise<boolean> {
  const hit = bigEntryCheck.get(formId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.big;
  const rows = await prisma.$queryRaw<unknown[]>`SELECT TOP 1 1 AS x FROM FormEntry WHERE formId = ${formId} AND DATALENGTH(data) > ${SMALL_ENTRY_BYTES}`;
  bigEntryCheck.set(formId, { at: Date.now(), big: rows.length > 0 });
  return rows.length > 0;
}

/** OPENJSON's [type]: how each projected value comes back as text. */
function jsonValue(v: string | undefined, t: number): unknown {
  if (t === 0 || v === undefined) return null;
  if (t === 1) return v;
  if (t === 2) return Number(v);
  if (t === 3) return v === "true";
  return JSON.parse(v);
}

/**
 * Entries read lately, without their big values, so a list that's opened again only asks the
 * database for the ones that changed: picking fields out of a thousand big entries took it a
 * second or more on prod, for every Wellness list, Hot Foods screen and dashboard card.
 * An entry's updatedAt moves with every save of its answers, so a kept copy is used only while
 * it's exactly the entry as it is now. Which entries someone gets is still asked every time.
 */
type LightEntry = { at: number; size: number; fields: Record<string, unknown>; /** Fields too big to keep: read when asked for. */ big: Set<string> };
const light = new Map<string, LightEntry>();
let lightSize = 0;
/** All the kept entries together, in characters. The least recently read go first. */
const LIGHT_MAX = 16_000_000;
/** A longer value (a signature, a photo) isn't kept. */
const LIGHT_VALUE = 4000;
/** Entries asked about in one query, and how many such queries go at once. */
const LIGHT_BATCH = 500;
const LIGHT_AT_ONCE = 3;

function keepLight(id: string, e: LightEntry) {
  const old = light.get(id);
  if (old) lightSize -= old.size;
  light.delete(id);
  light.set(id, e);
  lightSize += e.size;
  for (const [k, v] of light) {
    if (lightSize <= LIGHT_MAX) break;
    light.delete(k);
    lightSize -= v.size;
  }
}

/** For the checks: start from nothing kept. */
export function forgetLightEntries() {
  light.clear();
  lightSize = 0;
}

/** These entries (id → updatedAt) with their small fields, from what's kept or the database. */
async function lightEntries(rows: { id: string; updatedAt: Date }[]): Promise<Map<string, LightEntry>> {
  const out = new Map<string, LightEntry>();
  const ask: { id: string; updatedAt: Date }[] = [];
  for (const r of rows) {
    const kept = light.get(r.id);
    if (kept?.at === r.updatedAt.getTime()) {
      out.set(r.id, kept);
      // Read just now: last to be dropped.
      light.delete(r.id);
      light.set(r.id, kept);
    } else ask.push(r);
  }
  const batches: (typeof ask)[] = [];
  for (let i = 0; i < ask.length; i += LIGHT_BATCH) batches.push(ask.slice(i, i + LIGHT_BATCH));
  const work = async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) {
      const at = new Map(batch.map((r) => [r.id, r.updatedAt.getTime()]));
      // Small entries come back whole (cheaper than parsing them in the database); only big ones are picked apart there.
      const got = await prisma.$queryRaw<{ id: string; d: string | null; p: string | null }[]>`
        SELECT id,
          CASE WHEN DATALENGTH(data) <= ${SMALL_ENTRY_BYTES} THEN data END AS d,
          CASE WHEN DATALENGTH(data) > ${SMALL_ENTRY_BYTES} AND ISJSON(data) = 1
            THEN (SELECT [key] AS k, CASE WHEN LEN([value]) <= ${LIGHT_VALUE} THEN [value] END AS v, [type] AS t, CASE WHEN LEN([value]) > ${LIGHT_VALUE} THEN 1 END AS b FROM OPENJSON(data) FOR JSON PATH) END AS p
        FROM FormEntry WHERE id IN (${Prisma.join(batch.map((r) => r.id))})`;
      for (const g of got) {
        const text = g.d ?? g.p ?? "";
        const e: LightEntry = { at: at.get(g.id)!, size: text.length + 200, fields: {}, big: new Set() };
        if (g.d !== null) e.fields = JSON.parse(g.d) as Record<string, unknown>;
        else for (const { k, v, t, b } of JSON.parse(g.p ?? "[]") as { k: string; v?: string; t: number; b?: number }[]) b ? e.big.add(k) : (e.fields[k] = jsonValue(v, t));
        out.set(g.id, e);
        keepLight(g.id, e);
      }
    }
  };
  await Promise.all(Array.from({ length: LIGHT_AT_ONCE }, work));
  return out;
}

/**
 * Entries with only some top-level `data` fields, picked out by the database
 * (OPENJSON) so the rest of each entry — a signature, a photo, a long list —
 * never leaves it. Same rows and order as findMany(args); `data` holds just
 * `keys` (none for []).
 */
async function findEntriesWith(formId: string, args: { where: Prisma.FormEntryWhereInput; orderBy: Prisma.FormEntryOrderByWithRelationInput; take: number; skip?: number }, keys: string[]): Promise<FormEntry[]> {
  // A form whose entries are all small: one ordinary query, trimmed here (two passes would cost the database more).
  if (!(await hasBigEntries(formId))) return prisma.formEntry.findMany(args);
  const rows = await prisma.formEntry.findMany({ ...args, select: ENTRY_META });
  const wanted = [...new Set(keys)].slice(0, 100);
  if (!wanted.length) return rows.map((r) => ({ ...r, data: "{}" }));
  const kept = await lightEntries(rows);
  // Asked for something too big to keep (a signature, for an export): those values are read now.
  const bigIds = rows.filter((r) => wanted.some((k) => kept.get(r.id)?.big.has(k))).map((r) => r.id);
  const bigKeys = wanted.filter((k) => bigIds.some((id) => kept.get(id)!.big.has(k)));
  const big = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < bigIds.length; i += 1000) {
    const got = await prisma.$queryRaw<{ id: string; p: string | null }[]>`
      SELECT id, CASE WHEN ISJSON(data) = 1
        THEN (SELECT [key] AS k, [value] AS v, [type] AS t FROM OPENJSON(data) WHERE [key] IN (${Prisma.join(bigKeys)}) FOR JSON PATH) END AS p
      FROM FormEntry WHERE id IN (${Prisma.join(bigIds.slice(i, i + 1000))})`;
    for (const g of got) big.set(g.id, Object.fromEntries((JSON.parse(g.p ?? "[]") as { k: string; v?: string; t: number }[]).filter((x) => bigKeys.includes(x.k)).map((x) => [x.k, jsonValue(x.v, x.t)])));
  }
  return rows.map((r) => {
    const small = kept.get(r.id)?.fields ?? {};
    return { ...r, data: JSON.stringify({ ...Object.fromEntries(wanted.filter((k) => k in small).map((k) => [k, small[k]])), ...big.get(r.id) }) };
  });
}

export function dateWhere(from?: string, to?: string): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  const w: Prisma.DateTimeFilter = {};
  try {
    if (from) w.gte = time.lowerBound(from);
    if (to) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) w.lt = time.upperBound(to);
      else w.lte = new Date(to);
    }
  } catch (e) {
    throw badRequest(e instanceof Error ? e.message : "Bad date.");
  }
  return w;
}

export interface ClientEntryQuery {
  site?: string | string[];
  tenantId?: string;
  from?: string;
  to?: string;
  status?: "active" | "voided" | "all";
  search?: string;
  mine?: boolean;
  fields?: string[];
  order?: "newest" | "oldest";
  limit?: number;
  offset?: number;
}

/** Entries as a page sees them: limited by role (everyone's, or only mine) and by the person's sites. */
export async function listEntries(app: LoadedApp, user: CurrentUser, q: ClientEntryQuery) {
  noGuests(user);
  const a = requireOpen(app, user);
  if (!a.readAll && !q.mine) throw forbidden("You can only see your own entries on this form (pass mine: true).");
  const and: Prisma.FormEntryWhereInput[] = [{ formId: app.form.id }];
  if (!app.draft) and.push({ source: { not: "preview" } });
  if (q.mine) and.push({ createdById: user.userId });
  if (user.siteIds) and.push({ OR: [{ siteId: null }, { siteId: { in: user.siteIds } }] });
  if (q.site) {
    const codes = Array.isArray(q.site) ? q.site : String(q.site).split(",");
    const sites = await prisma.site.findMany({ where: { code: { in: codes } }, select: { id: true } });
    and.push({ siteId: { in: sites.map((s) => s.id) } });
  }
  if (q.tenantId) and.push({ tenantId: q.tenantId });
  const occurred = dateWhere(q.from, q.to);
  if (occurred) and.push({ occurredAt: occurred });
  if (q.status !== "all") and.push({ status: q.status ?? "active" });
  if (q.search?.trim()) and.push({ OR: [{ data: { contains: q.search.trim() } }, { createdByName: { contains: q.search.trim() } }] });
  const where = { AND: and };
  const take = Math.min(2000, Math.max(1, Number(q.limit) || 100));
  const page = { where, orderBy: { occurredAt: q.order === "oldest" ? "asc" : "desc" } as const, take, skip: Math.max(0, Number(q.offset) || 0) };
  const [rows, total, sites] = await Promise.all([
    q.fields ? findEntriesWith(app.form.id, page, q.fields) : prisma.formEntry.findMany(page),
    prisma.formEntry.count({ where }),
    siteMap(),
  ]);
  return { items: rows.map((e) => entryOut(e, sites, q.fields)), total };
}

export async function getEntry(app: LoadedApp, user: CurrentUser, id: string) {
  noGuests(user);
  const a = requireOpen(app, user);
  const e = await prisma.formEntry.findFirst({ where: { id, formId: app.form.id } });
  if (!e) throw notFound("No such entry.");
  if (!a.readAll && e.createdById !== user.userId) throw forbidden("You can't see this entry.");
  if (user.siteIds && e.siteId && !user.siteIds.includes(e.siteId)) throw forbidden("This entry is for a site you aren't assigned to.");
  return entryOut(e, await siteMap());
}

export interface NewEntryInput {
  data: unknown;
  site?: string | null;
  tenantId?: string | null;
  occurredAt?: string | null;
  clientId?: string | null;
  override?: string | null;
  /** The device it was filled on and the seconds it took (forms/fillMeta.ts); the page's runtime sends them. */
  deviceKind?: string | null;
  fillSeconds?: number | null;
  /** The language the page was shown in (form.json "languages"). */
  language?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/** The share link a guest's entry came through (services/shareLinks.ts): recorded on the entry, as a built form's are. */
export interface ShareVia {
  linkId: string;
  userId: string;
  userName: string;
}

const siteAllowed = (user: CurrentUser | null, siteId: string, machineSiteId?: string | null) =>
  user ? user.siteIds === null || user.siteIds.includes(siteId) : !machineSiteId || machineSiteId === siteId;

export type CreateOutcome =
  | { status: "saved"; entry: ReturnType<typeof entryOut>; logs: string[] }
  | { status: "needs_override"; problems: string[]; logs: string[] }
  | { status: "invalid"; errors: Record<string, string>; message: string; logs: string[] };

/**
 * Save an entry, after the form's own server rules (beforeCreate) have their say.
 * `user` null = an API key / the MCP server.
 */
export async function createEntry(app: LoadedApp, user: CurrentUser | null, input: NewEntryInput, opts: { actorName?: string; machineSiteId?: string | null; source?: string; viaForm?: boolean; share?: ShareVia } = {}): Promise<CreateOutcome> {
  // A guest only through the link they came by, and never about a resident they picked (they can't see the roster).
  if (user?.guest && (!opts.share || opts.viaForm)) throw forbidden("Sign in to fill in this form.");
  if (user?.guest && input.tenantId) throw badRequest("Someone using a shared link can't pick a resident from the roster.");
  // viaForm: made by another form's server code that this form accepts (apps/jobs.ts) — the person needn't
  // be able to open this form, but its rules and their sites still apply.
  if (user && !opts.viaForm) {
    const a = requireOpen(app, user);
    if (!a.create) throw forbidden(app.form.status === "closed" ? "This form isn't taking entries right now." : "You can't add entries to this form.");
  }
  // import:<externalId> is the importer's (apps/importEntries.ts): an entry made here taking one
  // would make a later import or inbound hook skip the real record.
  if (input.clientId?.startsWith("import:")) throw badRequest("That clientId is reserved for imported entries.");
  if (input.clientId) {
    const dup = await prisma.formEntry.findFirst({ where: { formId: app.form.id, clientId: input.clientId } });
    // Sending the same entry twice gets it back; anyone else whose clientId matches an entry
    // (a guest, or someone who didn't make it) is told it's in, not shown it.
    if (dup) return { status: "saved", entry: !user || (!user.guest && dup.createdById === user.userId) ? entryOut(dup, await siteMap()) : guestReceipt(dup), logs: [] };
  }
  if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) throw badRequest("data must be an object.");
  const dataJson = JSON.stringify(input.data);
  if (dataJson.length > 1_000_000) throw new HttpError(413, "That entry is too big (1 MB max).");

  let site: Site | null = null;
  let tenant: Tenant | null = null;
  if (input.site) {
    site = await prisma.site.findFirst({ where: { OR: [{ code: input.site }, { id: input.site }] } });
    if (!site || !site.active) throw badRequest("That site doesn't exist.");
    if (isOffice(site)) {
      // The Main Office: only for forms that include it, and then anyone using the form may pick it.
      if (!(await formIncludesOffice(app.form.id))) throw badRequest("This form isn't for that site.");
    } else if (!siteAllowed(user, site.id, opts.machineSiteId)) throw forbidden("You aren't assigned to that site.");
  }
  if (input.tenantId) {
    tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId } });
    if (!tenant) throw badRequest("That resident isn't on the roster.");
    if (!siteAllowed(user, tenant.siteId, opts.machineSiteId)) throw forbidden("That resident is at a site you aren't assigned to.");
    if (site && tenant.siteId !== site.id) throw badRequest("That resident isn't at that site.");
    site ??= await prisma.site.findUnique({ where: { id: tenant.siteId } });
  }
  let occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) throw badRequest("occurredAt isn't a time.");
  if (occurredAt.getTime() > Date.now()) occurredAt = new Date();
  if (occurredAt.getTime() < Date.now() - 14 * 86_400_000) throw badRequest("That entry is more than 14 days old.");

  let data = input.data as Record<string, unknown>;
  let logs: string[] = [];
  if (app.build.server) {
    const incoming = {
      data,
      site: site && { id: site.id, code: site.code, name: site.name, siteType: site.siteType },
      resident: tenant && { id: tenant.id, siteId: tenant.siteId, name: displayName(tenant), unit: tenant.unit, status: tenant.status },
      occurredAt: occurredAt.toISOString(),
      clientId: input.clientId ?? null,
      override: input.override?.trim() || null,
    };
    const r = await runHook(app, user, "beforeCreate", incoming);
    logs = r.logs;
    if (!r.ok) {
      if (r.userError) return { status: "invalid", errors: {}, message: r.error ?? "Refused.", logs };
      throw new HttpError(500, `The form's server code failed: ${r.error}`, { logs, stack: app.draft ? r.stack : undefined });
    }
    const res = (r.value ?? {}) as { errors?: Record<string, string>; needsOverride?: string[]; data?: Record<string, unknown> };
    if (res.errors && Object.keys(res.errors).length) return { status: "invalid", errors: res.errors, message: Object.values(res.errors)[0], logs };
    if (res.needsOverride?.length && !input.override?.trim()) return { status: "needs_override", problems: res.needsOverride, logs };
    if (res.data && typeof res.data === "object") data = res.data;
  }
  const attach = await filesToAttach(app, user, data);

  let entry: FormEntry;
  try {
    entry = await prisma.formEntry.create({
      data: {
        formId: app.form.id,
        formVersion: app.draft ? 0 : app.form.liveVersion,
        data: JSON.stringify(data),
        siteId: site?.id ?? null,
        tenantId: tenant?.id ?? null,
        occurredAt,
        source: app.draft ? "preview" : opts.source ?? "app",
        clientId: input.clientId ?? crypto.randomUUID(),
        overrideReason: input.override?.trim().slice(0, 500) || null,
        createdById: user?.guest ? null : user?.userId ?? null,
        createdByName: user?.guest && opts.share ? `Shared link (${opts.share.userName})`.slice(0, 255) : user?.name ?? opts.actorName ?? "System",
        ip: input.ip?.slice(0, 64) ?? null,
        userAgent: input.userAgent?.slice(0, 300) ?? null,
        ...fillMeta(input),
        ...(opts.share ? { shareLinkId: opts.share.linkId, sharedById: opts.share.userId, sharedByName: opts.share.userName.slice(0, 255) } : {}),
      },
    });
  } catch (e) {
    // The same upload sent twice at once: both passed the check above, and the database let one in.
    const dup = input.clientId && isDuplicateClientId(e) ? await prisma.formEntry.findFirst({ where: { formId: app.form.id, clientId: input.clientId } }) : null;
    if (dup) return { status: "saved", entry: user?.guest ? guestReceipt(dup) : entryOut(dup, await siteMap()), logs };
    throw e;
  }
  // Who else it names, for their pages; alongside the steps below, and waited for before answering.
  const noted = noteResidents(entry.id, entry.data, { fresh: true });
  await attachFiles(entry.id, attach);
  if (tenant && app.manifest.entries?.rosterActivity !== false && !app.draft) {
    await recordActivity({ tenantId: tenant.id, source: "form", label: app.form.title, externalRef: entry.id, occurredAt, recordedBy: entry.createdByName }).catch((err) =>
      console.error(`[apps] roster activity for ${entry.id} failed:`, err)
    );
  }
  // The move-in checklist: this form's task for them is done (services/checklist.ts).
  if (tenant && !app.draft) await completeForForm({ tenantId: tenant.id, formSlug: app.form.slug, entryId: entry.id, at: occurredAt, byName: entry.createdByName ?? "Someone", answers: data });
  await noted;
  const out = entryOut(entry, await siteMap());
  if (app.build.server) {
    void runHook(app, user, "afterCreate", out).then((r) => {
      if (!r.ok) console.error(`[apps] ${app.form.slug} afterCreate failed:`, r.error);
    });
  }
  // The form's "entry.created" routes (Admin → Notification routing). The draft routes nothing on its own.
  if (!app.draft) void entryInput(app.form, entry).then((i) => routeQuietly(app.form, i, { id: user?.guest ? null : user?.userId ?? null, name: entry.createdByName }, app.manifest));
  return { status: "saved", entry: user?.guest ? guestReceipt(entry) : out, logs };
}

/**
 * Entries another system put in (an inbound hook with "notify": true): what createEntry does after saving,
 * as nobody — the form's afterCreate, then its "entry.created" routes. Never throws; problems are logged.
 */
export async function afterImport(app: LoadedApp, entries: FormEntry[]) {
  if (app.draft || !entries.length) return;
  const sites = await siteMap();
  for (const entry of entries) {
    if (app.build.server) {
      const r = await runHook(app, null, "afterCreate", entryOut(entry, sites)).catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      if (!r.ok) console.error(`[apps] ${app.form.slug} afterCreate for imported ${entry.id} failed:`, r.error);
    }
    await entryInput(app.form, entry)
      .then((i) => routeQuietly(app.form, i, { id: null, name: entry.createdByName }, app.manifest))
      .catch((err: unknown) => console.error(`[apps] routing imported ${entry.id} failed:`, err));
  }
}

/** All a guest gets back for their entry: that it's in, and when. Nothing they wrote, nothing the server added. */
function guestReceipt(e: FormEntry) {
  return { id: "", data: {}, createdAt: e.createdAt.toISOString(), status: e.status } as unknown as ReturnType<typeof entryOut>;
}

export async function voidEntry(app: LoadedApp, user: CurrentUser, id: string, reason: string) {
  noGuests(user);
  const a = requireOpen(app, user);
  const e = await prisma.formEntry.findFirst({ where: { id, formId: app.form.id } });
  if (!e) throw notFound("No such entry.");
  const ownUndo = e.createdById === user.userId && Date.now() - e.createdAt.getTime() < a.undoMinutes * 60_000;
  if (!(a.voidAny && a.readAll) && !ownUndo) throw forbidden("You can't void this entry.");
  if (user.siteIds && e.siteId && !user.siteIds.includes(e.siteId)) throw forbidden("This entry is for a site you aren't assigned to.");
  if (!reason.trim()) throw badRequest("Say why.");
  await prisma.formEntry.update({ where: { id: e.id }, data: { status: "voided", voidedAt: new Date(), voidedByName: user.name, voidReason: reason.trim().slice(0, 500) } });
  await historyNote(e.id, user.name, { kind: "void", reason: reason.trim().slice(0, 500) });
}

export async function restoreEntry(app: LoadedApp, user: CurrentUser, id: string) {
  noGuests(user);
  const a = requireOpen(app, user);
  if (!a.voidAny || !a.readAll) throw forbidden("You can't restore entries.");
  const e = await prisma.formEntry.findFirst({ where: { id, formId: app.form.id } });
  if (!e) throw notFound("No such entry.");
  await prisma.formEntry.update({ where: { id: e.id }, data: { status: "active", voidedAt: null, voidedByName: null, voidReason: null } });
  await historyNote(e.id, user.name, { kind: "restore" });
}

// ── Editing and history ──────────────────────────────────────────────────

type HistoryBody =
  | { kind: "edit"; reason: string | null; changes: { field: string; from: unknown; to: unknown }[] }
  | { kind: "void"; reason: string }
  | { kind: "restore" };

/** A code form's entry history: FormEntryNote rows of kind "history", body JSON. */
async function historyNote(entryId: string, by: string, body: HistoryBody) {
  await prisma.formEntryNote.create({ data: { entryId, kind: "history", authorName: by, body: JSON.stringify(body).slice(0, 60_000) } });
}

/** Top-level fields that changed, values cut short so a photo or signature doesn't bloat the history. */
function changesBetween(before: Record<string, unknown>, after: Record<string, unknown>) {
  const short = (v: unknown) => {
    const s = JSON.stringify(v ?? null);
    return s.length > 500 ? `${s.slice(0, 500)}…` : v ?? null;
  };
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys.filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).map((k) => ({ field: k, from: short(before[k]), to: short(after[k]) }));
}

export type UpdateOutcome =
  | { status: "saved"; entry: ReturnType<typeof entryOut>; logs: string[] }
  | { status: "invalid"; errors: Record<string, string>; message: string; logs: string[] };

/**
 * Change an entry's data. Allowed for form.json entries.edit roles, or for the
 * person who made it within entries.editOwnMinutes. The server's beforeUpdate
 * (if any) can refuse or rewrite; every change is kept in the entry's history.
 */
export async function updateEntry(app: LoadedApp, user: CurrentUser, id: string, input: { data: unknown; reason?: string | null }): Promise<UpdateOutcome> {
  noGuests(user);
  const a = requireOpen(app, user);
  const e = await prisma.formEntry.findFirst({ where: { id, formId: app.form.id } });
  if (!e) throw notFound("No such entry.");
  const own = e.createdById === user.userId && a.editOwnMinutes > 0 && Date.now() - e.createdAt.getTime() < a.editOwnMinutes * 60_000;
  if (!a.editAny && !own) throw forbidden("You can't edit this entry.");
  if (!a.readAll && e.createdById !== user.userId) throw forbidden("You can only change your own entries on this form.");
  if (user.siteIds && e.siteId && !user.siteIds.includes(e.siteId)) throw forbidden("This entry is for a site you aren't assigned to.");
  if (e.status !== "active") throw badRequest("Restore the entry before editing it.");
  if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) throw badRequest("data must be an object.");
  if (JSON.stringify(input.data).length > 1_000_000) throw new HttpError(413, "That entry is too big (1 MB max).");
  const before = JSON.parse(e.data) as Record<string, unknown>;
  let data = input.data as Record<string, unknown>;
  let logs: string[] = [];
  if (app.build.server) {
    const r = await runHook(app, user, "beforeUpdate", { entry: serverEntry(e), data, reason: input.reason?.trim() || null });
    logs = r.logs;
    if (!r.ok) {
      if (r.userError) return { status: "invalid", errors: {}, message: r.error ?? "Refused.", logs };
      throw new HttpError(500, `The form's server code failed: ${r.error}`, { logs, stack: app.draft ? r.stack : undefined });
    }
    const res = (r.value ?? {}) as { errors?: Record<string, string>; data?: Record<string, unknown> };
    if (res.errors && Object.keys(res.errors).length) return { status: "invalid", errors: res.errors, message: Object.values(res.errors)[0], logs };
    if (res.data && typeof res.data === "object") data = res.data;
  }
  const changes = changesBetween(before, data);
  if (!changes.length) return { status: "saved", entry: entryOut(e, await siteMap()), logs };
  const attach = await filesToAttach(app, user, data, e.id);
  const saved = await prisma.formEntry.update({ where: { id: e.id }, data: { data: JSON.stringify(data), updatedByName: user.name } });
  await Promise.all([attachFiles(e.id, attach), noteResidents(e.id, saved.data)]);
  await historyNote(e.id, user.name, { kind: "edit", reason: input.reason?.trim().slice(0, 500) || null, changes });
  return { status: "saved", entry: entryOut(saved, await siteMap()), logs };
}

/** What happened to an entry after it was made: edits (with what changed), voids, restores. */
export async function entryHistory(app: LoadedApp, user: CurrentUser, id: string) {
  noGuests(user);
  await getEntry(app, user, id);
  const notes = await prisma.formEntryNote.findMany({ where: { entryId: id, kind: "history" }, orderBy: { createdAt: "asc" } });
  return notes.map((n) => ({ at: n.createdAt.toISOString(), byName: n.authorName, ...(JSON.parse(n.body) as HistoryBody) }));
}

// ── Collections ──────────────────────────────────────────────────────────

const COLLECTION_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

const docOut = (r: { docId: string; data: string; updatedAt: Date; updatedByName: string | null }) => ({ id: r.docId, data: JSON.parse(r.data), updatedAt: r.updatedAt.toISOString(), updatedByName: r.updatedByName });

/**
 * Collections the platform keeps a form's own settings in, in the same table as the form's
 * collections: "Who sees entries" and Main Office (access), share links (sharing), email
 * reports (email), follow-up (followup) and old rules (routing). Pages and server code never
 * read or write them: the settings screens do, with their checks and audit. (The "__" ones
 * are kept out by COLLECTION_RE.) Compared lowercased, as the database compares them.
 */
const PLATFORM_COLLECTIONS = new Set(["access", "sharing", "email", "followup", "routing"]);

function checkName(name: string) {
  if (!COLLECTION_RE.test(name)) throw badRequest("Collection names start with a letter and use letters, digits, - and _.");
  if (PLATFORM_COLLECTIONS.has(name.toLowerCase())) {
    throw badRequest(`"${name}" holds the form's own settings (who sees entries, sharing, email reports, follow-up), so a form's code can't use it. Pick another collection name.`);
  }
}

export async function collectionList(formId: string, name: string) {
  checkName(name);
  const rows = await prisma.formRecord.findMany({ where: { formId, collection: name }, orderBy: { createdAt: "asc" }, take: 5000 });
  return rows.map(docOut);
}

export async function collectionGet(formId: string, name: string, id: string) {
  checkName(name);
  const r = await prisma.formRecord.findUnique({ where: { formId_collection_docId: { formId, collection: name, docId: id } } });
  return r ? docOut(r) : null;
}

export async function collectionPut(formId: string, name: string, id: string | null, data: unknown, byName: string) {
  checkName(name);
  const json = JSON.stringify(data ?? null);
  if (json.length > 256_000) throw new HttpError(413, "That document is too big (256 KB max).");
  const docId = id?.trim() || crypto.randomUUID().slice(0, 12);
  if (docId.length > 100) throw badRequest("Document ids are at most 100 characters.");
  const r = await prisma.formRecord.upsert({
    where: { formId_collection_docId: { formId, collection: name, docId } },
    create: { formId, collection: name, docId, data: json, updatedByName: byName },
    update: { data: json, updatedByName: byName },
  });
  return docOut(r);
}

export async function collectionRemove(formId: string, name: string, id: string) {
  checkName(name);
  await prisma.formRecord.deleteMany({ where: { formId, collection: name, docId: id } });
}

// ── Server code ──────────────────────────────────────────────────────────

interface ServerQuery {
  siteId?: string;
  tenantId?: string;
  from?: string;
  to?: string;
  status?: "active" | "voided" | "all";
  where?: Record<string, unknown>;
  fields?: string[];
  order?: "newest" | "oldest";
  limit?: number;
}

/** Only these top-level fields; [] = none, leaving it out = all. */
function pick(data: Record<string, unknown>, fields?: string[]) {
  if (!fields) return data;
  return Object.fromEntries(fields.filter((f) => f in data).map((f) => [f, data[f]]));
}

function serverEntry(e: FormEntry, fields?: string[]) {
  return {
    id: e.id,
    data: pick(JSON.parse(e.data), fields),
    siteId: e.siteId,
    tenantId: e.tenantId,
    occurredAt: e.occurredAt.toISOString(),
    createdAt: e.createdAt.toISOString(),
    createdById: e.createdById,
    createdByName: e.createdByName,
    status: e.status,
    overrideReason: e.overrideReason,
    deviceKind: e.deviceKind,
    fillSeconds: e.fillSeconds,
    language: e.language,
    updatedAt: e.updatedAt.toISOString(),
  };
}

/**
 * Server code replacing one of its own form's entries' data (ctx.db.entries.update), e.g. to record
 * an approval. The server is the authority, so entries.edit roles and beforeUpdate don't apply; the
 * change is kept in the entry's history like any edit. `ifUpdatedAt` refuses it if someone saved the
 * entry since it was read, so two approvers at once can't overwrite each other.
 */
async function serverUpdate(app: LoadedApp, user: CurrentUser | null, args: { id?: unknown; data?: unknown; opts?: { reason?: unknown; ifUpdatedAt?: unknown } }) {
  const e = await prisma.formEntry.findFirst({ where: { id: String(args.id), formId: app.form.id } });
  if (!e) throw new Error("No such entry.");
  if (e.status !== "active") throw new Error("That entry is voided; restore it before changing it.");
  if (!app.draft && e.source === "preview") throw new Error("That entry was made in the preview.");
  const data = args.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("data must be an object.");
  const json = JSON.stringify(data);
  if (json.length > 1_000_000) throw new Error("That entry is too big (1 MB max).");
  const changes = changesBetween(JSON.parse(e.data), data as Record<string, unknown>);
  if (!changes.length) return serverEntry(e);
  const by = user?.name ?? app.manifest.title;
  const attach = await filesToAttach(app, user, data, e.id);
  const since = typeof args.opts?.ifUpdatedAt === "string" ? new Date(args.opts.ifUpdatedAt) : null;
  const res = await prisma.formEntry.updateMany({
    where: { id: e.id, ...(since && !Number.isNaN(since.getTime()) ? { updatedAt: since } : {}) },
    data: { data: json, updatedByName: by },
  });
  if (!res.count) throw new Error("CONFLICT: someone else changed this entry a moment ago. Read it again and retry.");
  await Promise.all([attachFiles(e.id, attach), noteResidents(e.id, json)]);
  const reason = typeof args.opts?.reason === "string" ? args.opts.reason.trim().slice(0, 500) || null : null;
  await historyNote(e.id, by, { kind: "edit", reason, changes });
  return serverEntry((await prisma.formEntry.findUnique({ where: { id: e.id } }))!);
}

/**
 * onlySites: another form's entries read for a person — only their sites' ones; null = no limit.
 * siteless: site-less entries too (someone who reads every entry); not for someone who reads their sites' entries.
 */
async function queryForServer(formId: string, q: ServerQuery, includePreview: boolean, mode: "find" | "count", onlySites: string[] | null = null, siteless = true) {
  const where: Prisma.FormEntryWhereInput = { formId };
  if (onlySites) where.AND = [siteless ? { OR: [{ siteId: null }, { siteId: { in: onlySites } }] } : { siteId: { in: onlySites } }];
  if (!includePreview) where.source = { not: "preview" };
  if (q.siteId) where.siteId = q.siteId;
  if (q.tenantId) where.tenantId = q.tenantId;
  const occurred = dateWhere(q.from, q.to);
  if (occurred) where.occurredAt = occurred;
  if (q.status !== "all") where.status = q.status ?? "active";
  const filters = Object.entries(q.where ?? {});
  const matches = (e: FormEntry) => {
    if (!filters.length) return true;
    const d = JSON.parse(e.data) as Record<string, unknown>;
    return filters.every(([k, v]) => d[k] === v);
  };
  if (mode === "count" && !filters.length) return prisma.formEntry.count({ where });
  // Up to 20,000 when the caller asks only for some fields (the reply stays small); 5,000 otherwise.
  const limit = Math.min(q.fields ? 20_000 : 5000, Math.max(1, Number(q.limit) || 500));
  const page = { where, orderBy: { occurredAt: q.order === "oldest" ? "asc" : "desc" } as const, take: filters.length ? 20_000 : limit };
  // With `fields`, the database picks them out (plus what `where` compares), so big values never load.
  const rows = q.fields ? await findEntriesWith(formId, page, [...q.fields, ...filters.map(([k]) => k)]) : await prisma.formEntry.findMany(page);
  const hits = rows.filter(matches);
  return mode === "count" ? hits.length : hits.slice(0, limit).map((e) => serverEntry(e, q.fields));
}

/**
 * ctx.calendar.form: the form's own calendar events (form.json "calendar": { "ownEvents": true }).
 * In the draft nothing reaches the real calendar: creates hand back a "preview:" id and the rest
 * do nothing, so a whole approval can be tried out in the preview.
 */
/** sendFrom: user ids or emails, in order, as the user ids of people with an account. */
async function senderIds(list: unknown): Promise<string[]> {
  const items = (Array.isArray(list) ? list : [list]).filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()).slice(0, 20);
  if (!items.length) return [];
  const users = await prisma.user.findMany({
    // Only people who still have an active account send anything in their name.
    where: { status: "active", OR: [{ id: { in: items } }, { email: { in: items.filter((x) => x.includes("@")) } }] },
    select: { id: true, email: true },
  });
  const ids = items.map((x) => users.find((u) => u.id === x || u.email.toLowerCase() === x.toLowerCase())?.id).filter((x): x is string => Boolean(x));
  return [...new Set(ids)];
}

/** The invitees / sendFrom / feeds a create or update gave (each left out when not given). */
async function formEventPeople(o: any): Promise<Pick<FormOwner, "invitees" | "sendFrom" | "feeds">> {
  const out: Pick<FormOwner, "invitees" | "sendFrom" | "feeds"> = {};
  if (o?.invitees !== undefined) out.invitees = o.invitees === null ? null : inviteesSchema.parse(o.invitees);
  if (o?.sendFrom !== undefined) out.sendFrom = o.sendFrom === null ? null : await senderIds(o.sendFrom);
  if (o?.feeds !== undefined) out.feeds = o.feeds === null ? null : feedsSchema.parse(o.feeds);
  return out;
}

async function formCalendar(app: LoadedApp, user: CurrentUser | null, op: string, args: any) {
  if (!app.manifest.calendar?.ownEvents) throw new Error(`Add "calendar": { "ownEvents": true } to form.json to use ctx.calendar.form.`);
  const req = { user: user ?? undefined } as unknown as Request;
  const owner = (extra: Partial<FormOwner> = {}): FormOwner => ({ formId: app.form.id, ...extra });
  const preview = (id: unknown) => typeof id === "string" && id.startsWith("preview:");
  const scope = scopeSchema.parse(args.change?.scope ?? args.opts?.scope ?? "all");
  const pendingOpt = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  switch (op) {
    case "list":
      return app.draft ? [] : formEvents(app.form.id, typeof args.ref === "string" ? args.ref : null);
    case "create": {
      const input = eventInput.parse(args.event ?? {});
      const ref = typeof args.opts?.ref === "string" ? args.opts.ref.slice(0, 200) : null;
      const people = await formEventPeople(args.opts);
      if (app.draft) return { id: `preview:${crypto.randomUUID()}`, preview: true };
      return { id: await createEvent(req, input, owner({ ref, pending: pendingOpt(args.opts?.pending) ?? false, ...people })) };
    }
    case "update": {
      if (preview(args.id) || app.draft) return { id: String(args.id), preview: true };
      const change = args.change ?? {};
      const pending = pendingOpt(change.pending);
      const people = await formEventPeople(change);
      if (!change.event) {
        if (pending === undefined && !Object.keys(people).length) throw new Error("Give the event (and scope/date), pending, invitees, sendFrom or feeds.");
        if (Object.keys(people).length) await setEventPeople(req, String(args.id), owner(people));
        if (pending !== undefined) await setEventPending(req, String(args.id), pending, owner());
        return { id: String(args.id) };
      }
      const id = await updateEvent(req, String(args.id), scope, change.date, eventInput.parse(change.event), owner({ pending, ...people }));
      if (pending !== undefined) await noteCalendarChange([id]);
      return { id };
    }
    case "setPending":
      if (preview(args.id) || app.draft) return null;
      await setEventPending(req, String(args.id), Boolean(args.pending), owner());
      return null;
    case "remove":
      if (preview(args.id) || app.draft) return null;
      await deleteEvent(req, String(args.id), scope, args.opts?.date, owner());
      return null;
  }
  throw new Error(`Unknown call calendar.form.${op}.`);
}

/**
 * ctx.directory: staff, for choosing approvers and emailing them. Names, emails,
 * roles and sites only. Active accounts plus pending ones (invited, not signed
 * in yet) so someone can be put in an approval chain before their first day;
 * a pending person's name is their email until they sign in.
 */
async function directory(q: { search?: unknown; roles?: unknown; site?: unknown; ids?: unknown; limit?: unknown }) {
  const and: Prisma.UserWhereInput[] = [{ status: { in: ["active", "invited"] } }];
  if (typeof q.search === "string" && q.search.trim()) {
    const s = q.search.trim();
    and.push({ OR: [{ name: { contains: s } }, { email: { contains: s } }] });
  }
  if (Array.isArray(q.roles) && q.roles.length) and.push({ roleKey: { in: q.roles.map(String) } });
  if (Array.isArray(q.ids)) and.push({ id: { in: q.ids.map(String).slice(0, 500) } });
  // Nobody picks a Board Viewer as an approver or a recipient. One already named on an old entry still shows by id.
  else and.push({ roleKey: { notIn: SUMMARY_ONLY_ROLE_KEYS } });
  let siteId: string | null = null;
  if (typeof q.site === "string" && q.site) {
    const site = await prisma.site.findFirst({ where: { OR: [{ id: q.site }, { code: q.site }] }, select: { id: true } });
    if (!site) return [];
    siteId = site.id;
  }
  const rows = await prisma.user.findMany({
    where: { AND: and },
    select: { id: true, name: true, email: true, roleKey: true, status: true, avatarColor: true, sites: { where: { approved: true }, select: { site: { select: { id: true, code: true } } } } },
    orderBy: { name: "asc" },
    take: 2000,
  });
  const out = rows
    .map((u) => {
      const role = roleFor(u.roleKey);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        roleKey: role.key,
        roleName: role.name,
        avatarColor: u.avatarColor ?? null,
        /** Invited but hasn't signed in yet. */
        pending: u.status === "invited",
        /** Null = every site (their role sees them all). */
        sites: role.allSites ? null : u.sites.map((s) => s.site.code),
        siteIds: role.allSites ? null : u.sites.map((s) => s.site.id),
      };
    })
    .filter((u) => !siteId || u.siteIds === null || u.siteIds.includes(siteId))
    .map(({ siteIds: _s, ...u }) => u);
  return out.slice(0, Math.min(500, Math.max(1, Number(q.limit) || 200)));
}

/**
 * What a guest's server code may not do (ctx.user.guest): it may still look things up (beforeCreate's
 * duplicate check, who'll be told) and tell people, but never hands out residents or acts as a person.
 */
const GUEST_BLOCKED = new Set([
  "roster.resident", "roster.residents", "roster.clientInfo", "roster.logActivity", "caseload.residents", "caseload.tenant", "caseload.timeline", "caseload.leads", "caseload.applicants", "caseload.signOffs", "caseload.settleTask", "caseload.assignLead", "caseload.unassigned", "caseload.leadChoices", "calendar.create", "calendar.form.create", "calendar.form.update",
  "calendar.form.remove", "calendar.form.setPending", "entries.update", "entries.create", "jobs.retry", "collections.put", "collections.remove",
]);

/**
 * What server code may not do while someone views the site as another person (ctx.user is that person),
 * read only: anything that changes something or tells someone. Reads still run, so the pages look as they
 * would for them. Acting as them, it all runs.
 */
const VIEW_AS_BLOCKED = new Set([
  "collections.put", "collections.remove", "roster.logActivity", "email.send", "notify.send", "notify.route", "calendar.create", "caseload.settleTask", "caseload.assignLead",
  "entries.update", "entries.create", "jobs.retry", "calendar.form.create", "calendar.form.update", "calendar.form.remove", "calendar.form.setPending",
]);

/** Answers the server code's ctx.* calls, on behalf of `user` (null = an API key / MCP). */
function hostFor(app: LoadedApp, user: CurrentUser | null) {
  const canSite = (siteId: string) => !user || user.siteIds === null || user.siteIds.includes(siteId);
  const siteOut = (s: Site) => ({ id: s.id, code: s.code, name: s.name, siteType: s.siteType, address: s.address ?? null });
  const residentOut = (t: Tenant) => ({
    id: t.id, siteId: t.siteId, name: displayName(t), firstName: t.firstName, lastName: t.lastName, preferredName: t.preferredName, unit: t.unit, status: t.status,
    moveInDate: t.moveInDate?.toISOString().slice(0, 10) ?? null, lastActivityAt: t.lastActivityAt?.toISOString() ?? null,
    highAcuity: t.highAcuity, caresId: t.caresId ?? null, bed: t.bed ?? null,
  });

  async function otherForm(slug: string) {
    if (!(app.manifest.reads ?? []).includes(slug)) throw new Error(`Add "${slug}" to "reads" in form.json to read its entries.`);
    const other = await prisma.builtForm.findUnique({ where: { slug } });
    if (!other) throw new Error(`No form "${slug}".`);
    const loaded = other.kind === "code" ? await loadApp(other, false).catch(() => null) : null;
    // A code form that shares with this one ("share": { "forms": [...] }) is readable whoever is asking:
    // this form's server code decides what of it to show (e.g. only the person's own sites).
    if (loaded?.manifest.share?.forms?.includes(app.form.slug)) return { id: other.id, onlySites: null, siteless: true };
    if (!user) throw new Error("Reading other forms needs a signed-in person.");
    let reach: "all" | "site" | null = null;
    if (other.kind === "code") {
      reach = loaded && access(loaded, user).canOpen && access(loaded, user).readAll ? "all" : null;
    } else if (canUseBuiltForm(user, other.id)) {
      // A basic form: everyone's entries ("all"), or everyone's at their own sites ("site", its "Who sees entries").
      reach = readsEntriesFor(other, readDoc(other.liveSchema ?? other.draftSchema), user);
    }
    if (!reach) throw new Error(`${user.name} can't read the entries of "${slug}".`);
    // Reading everyone's entries is still only at their own sites (access().readAll, listEntries); someone who
    // reads their sites' entries doesn't get the site-less ones either (forms/entries.ts visibleWhere).
    return { id: other.id, onlySites: user.siteIds, siteless: reach === "all" };
  }

  /** Another form's collections, read-only: only a code form that shares with this one. */
  async function sharedForm(slug: string) {
    if (!(app.manifest.reads ?? []).includes(slug)) throw new Error(`Add "${slug}" to "reads" in form.json to read its collections.`);
    const other = await prisma.builtForm.findUnique({ where: { slug } });
    const loaded = other?.kind === "code" ? await loadApp(other, false).catch(() => null) : null;
    if (!other || !loaded?.manifest.share?.forms?.includes(app.form.slug)) throw new Error(`"${slug}" doesn't share with this form ("share": { "forms": ["${app.form.slug}"] }).`);
    return other.id;
  }
  // Counts entries queued for other forms in one call.
  const callKey = {};

  return async (name: string, args: any): Promise<unknown> => {
    if (user?.guest && GUEST_BLOCKED.has(name)) throw new Error(`${name} isn't open to someone filling the form in through a share link (ctx.user.guest).`);
    if (user?.viewAs && !user.viewAs.act && VIEW_AS_BLOCKED.has(name)) {
      throw Object.assign(new Error(`You're viewing the site as ${user.name}, so nothing can be changed. Turn on "Act as them" in the bar along the top, or stop viewing as them.`), { userError: true });
    }
    switch (name) {
      case "entries.find":
      case "entries.count": {
        const t = args.form ? await otherForm(args.form) : { id: app.form.id, onlySites: null, siteless: true };
        return queryForServer(t.id, args.q ?? {}, app.draft, name === "entries.count" ? "count" : "find", t.onlySites, t.siteless);
      }
      case "entries.get": {
        const t = args.form ? await otherForm(args.form) : { id: app.form.id, onlySites: null, siteless: true };
        const e = await prisma.formEntry.findFirst({ where: { id: String(args.id), formId: t.id } });
        if (e && t.onlySites && (e.siteId ? !t.onlySites.includes(e.siteId) : !t.siteless)) return null;
        return e ? serverEntry(e) : null;
      }
      case "collections.list":
        return (await collectionList(args.form ? await sharedForm(args.form) : app.form.id, args.name)).map((d) => ({ id: d.id, data: d.data }));
      case "collections.get": {
        const d = await collectionGet(args.form ? await sharedForm(args.form) : app.form.id, args.name, args.id);
        return d && { id: d.id, data: d.data };
      }
      case "collections.put": {
        const d = await collectionPut(app.form.id, args.name, args.id, args.data, user?.name ?? "Server code");
        return { id: d.id, data: d.data };
      }
      case "collections.remove":
        await collectionRemove(app.form.id, args.name, args.id);
        return null;
      case "roster.site": {
        const s = await prisma.site.findFirst({ where: { OR: [{ id: String(args.x) }, { code: String(args.x) }] } });
        return s && canSite(s.id) ? siteOut(s) : null;
      }
      case "roster.sites": {
        // all: every active site's name and code (to choose where something happens), not just the person's own.
        // Office sites (the Main Office) only when the form includes them, and then for everyone.
        const office = await formIncludesOffice(app.form.id);
        const mine = user?.siteIds && !args?.all ? user.siteIds : null;
        const rows = await prisma.site.findMany({
          where: { active: true, ...(mine ? (office ? { OR: [{ id: { in: mine } }, { siteType: OFFICE }] } : { id: { in: mine } }) : {}), ...(office ? {} : notOffice) },
          orderBy: { name: "asc" },
        });
        return rows.map(siteOut);
      }
      case "roster.resident": {
        const t = await prisma.tenant.findUnique({ where: { id: String(args.id) } });
        return t && canSite(t.siteId) ? residentOut(t) : null;
      }
      case "roster.residents": {
        const s = await prisma.site.findFirst({ where: { OR: [{ id: String(args.x) }, { code: String(args.x) }] } });
        if (!s || !canSite(s.id)) return [];
        const status = args.opts?.includeArchived ? {} : { status: "active" };
        // Not moved in yet (case management): on the roster, but not someone a form is about.
        return (await prisma.tenant.findMany({ where: { siteId: s.id, movedIn: true, ...status }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] })).map(residentOut);
      }
      case "roster.clientInfo": {
        // A resident's client information, for a person who may see it (services/clientFields.ts):
        // the setting on, clients.view, and the resident at one of their sites. Never the whole SSN.
        if (!user || !user.permissions.includes("clients.view") || !(await clientInfoEnabled())) return null;
        const t = await prisma.tenant.findUnique({ where: { id: String(args.id) }, include: { site: { select: { id: true, code: true, name: true, siteType: true } }, profile: true } });
        if (!t || !canSite(t.siteId)) return null;
        const { profile, ...tenant } = t;
        // A shelter resident's SSN is sensitive client information: not even its last four without clients.sensitive.
        return profileView(tenant, profile, { hideSsn: tenant.site.siteType === "shelter" && !user.permissions.includes("clients.sensitive") });
      }
      // Case management (apps/caseload.ts): what Caseload, the Checklist, Applicants and a resident's Timeline show, read only.
      case "caseload.residents":
        return caseloadResidents(user, args ?? {});
      case "caseload.tenant":
        return caseloadTenant(user, args ?? {});
      case "caseload.timeline":
        return caseloadTimeline(user, args ?? {});
      case "caseload.leads":
        return caseloadLeads(user, args ?? {});
      case "caseload.applicants":
        return caseloadApplicants(user, args ?? {});
      case "caseload.signOffs":
        return caseloadSignOffs(user);
      case "caseload.settleTask":
      case "caseload.assignLead":
        // Real changes to residents' records: never from the draft (the preview), like the calendar.
        if (app.draft) throw Object.assign(new Error("The draft (preview) doesn't change the checklist or case leads. Publish to try it for real."), { userError: true });
        return name === "caseload.settleTask" ? caseloadSettleTask(user, args ?? {}) : caseloadAssignLead(user, args ?? {});
      case "caseload.unassigned":
        return caseloadUnassigned(user, args ?? {});
      case "caseload.leadChoices":
        return caseloadLeadChoices(user, args ?? {});
      case "roster.logActivity": {
        // Counts as the resident being seen (resets their review clock), like an entry about them does.
        const t = await prisma.tenant.findUnique({ where: { id: String(args.tenantId) } });
        if (!t || !canSite(t.siteId)) throw new Error("That resident isn't at one of your sites.");
        if (app.draft) return { logged: false, reason: "The draft (preview) doesn't log roster activity." };
        const label = typeof args.label === "string" && args.label.trim() ? args.label.trim().slice(0, 120) : app.manifest.title;
        const occurredAt = args.occurredAt ? new Date(String(args.occurredAt)) : new Date();
        if (Number.isNaN(occurredAt.getTime())) throw new Error("occurredAt isn't a time.");
        await recordActivity({ tenantId: t.id, source: "form", label, occurredAt: occurredAt > new Date() ? new Date() : occurredAt, recordedBy: user?.name ?? "Server code" });
        return { logged: true };
      }
      case "calendar.events": {
        // The calendar service speaks Express requests; it only reads req.user.
        const asker = (user ?? { userId: "", name: "Server code", permissions: [], siteIds: null }) as CurrentUser;
        const q = args?.q ?? {};
        const site = q.site ? (Array.isArray(q.site) ? q.site.join(",") : String(q.site)) : undefined;
        return (await loadOccurrences({ user: asker } as unknown as Request, { from: q.from, to: q.to, site })).items
          // Dates only the person asking sees aren't for a form's server code.
          .filter((o) => !o.onlyMe)
          .map(({ canEdit: _c, onlyMe: _m, ...o }) => o);
      }
      case "people": {
        // Staff names and profile colors, for charts and lists that show who did what.
        // Only people who exist; nothing else about them.
        const ids = [...new Set<string>((Array.isArray(args?.ids) ? (args.ids as unknown[]) : []).map(String))].slice(0, 500);
        if (!ids.length) return [];
        const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, avatarColor: true } });
        return rows.map((u) => ({ id: u.id, name: u.name, avatarColor: u.avatarColor ?? null }));
      }
      case "email.send":
        return queueEmail(app, user, args ?? {});
      case "notify.send":
        return sendNotification(app, user, args ?? {});
      case "notify.route":
        return routeFromApp(app, user, String(args?.event ?? ""), args?.message ?? {});
      case "calendar.rooms": {
        // Read-only, so the draft may ask too. Titles of what's in the way only when the person can see it.
        const asker = (user ?? { userId: "", name: "Server code", permissions: [], siteIds: null }) as CurrentUser;
        const q = args?.q ?? {};
        const ev = q.event && typeof q.event === "object" ? q.event : null;
        return roomAvailability({ user: asker } as unknown as Request, availabilityQuery.parse({
          allDay: Boolean(ev?.allDay),
          startDate: typeof ev?.startDate === "string" ? ev.startDate : "",
          startTime: ev?.startTime ?? null,
          endDate: ev?.endDate ?? null,
          endTime: ev?.endTime ?? null,
          recurrence: ev?.recurrence ?? null,
          exclude: q.exclude ?? null,
          sites: q.site ? (Array.isArray(q.site) ? q.site : [q.site]).map(String) : null,
        }));
      }
      case "calendar.categories":
        return prisma.calendarCategory.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, colorSlot: true } });
      case "calendar.create": {
        if (!user) throw new Error("Adding a calendar event needs a signed-in person (not an API key).");
        if (app.draft) throw new Error("The draft (preview) doesn't add calendar events — publish to try it for real.");
        return { id: await createEvent({ user } as unknown as Request, eventInput.parse(args?.event ?? {})) };
      }
      case "entries.update":
        return serverUpdate(app, user, args ?? {});
      case "entries.create":
        return enqueueJob(app, user, { form: args?.form, entry: args?.entry, sourceEntryId: args?.entry?.sourceEntryId, callKey });
      case "jobs.list":
        return jobsFor(app.form.id, String(args?.entryId ?? ""));
      case "jobs.retry":
        return retryJob(app.form.id, String(args?.id ?? ""), typeof args?.override === "string" ? args.override : null);
      case "files.read": {
        // One of this form's own files, as a data: URL (e.g. a signature another form wants inline).
        const id = String(args?.fileId ?? args?.ref?.fileId ?? "");
        const f = await prisma.formFile.findFirst({ where: { id, formId: app.form.id } });
        if (!f) throw new Error("No such file on this form.");
        if (f.size > 600_000) throw new Error("That file is too big to read here (600 KB max).");
        return `data:${f.mime};base64,${(await fileBytes(f)).toString("base64")}`;
      }
      case "files.keep":
        // Uploads a draft holds (apps/files.ts keepAppFiles): kept past the day-old sweep, readable by the form's people.
        return keepAppFiles(app, args?.ids, { forever: args?.forever === true });
      case "files.release":
        // Photos a form's list stopped using (apps/files.ts releaseAppFiles): kept 180 days from upload, then swept.
        return releaseAppFiles(app, args?.ids);
      case "calendar.form.list":
      case "calendar.form.create":
      case "calendar.form.update":
      case "calendar.form.remove":
      case "calendar.form.setPending":
        return formCalendar(app, user, name.slice("calendar.form.".length), args ?? {});
      case "directory":
        return directory(args?.q ?? {});
      case "time.dayOf":
        return time.dayOf(String(args.iso));
      case "time.startOfDay":
        return time.startOfDay(String(args.day)).toISOString();
      case "time.partsOf":
        return time.partsOf(String(args.iso));
      case "time.addDays":
        return time.addDays(String(args.day), Number(args.n));
      default:
        throw new Error(`Unknown call ${name}.`);
    }
  };
}

function baseCtx(app: LoadedApp, user: CurrentUser | null) {
  return {
    user: user && {
      id: user.userId, name: user.name, email: user.email, roleKey: user.roleKey, permissions: user.permissions, siteIds: user.siteIds,
      ...(user.guest ? { guest: true, sharedBy: user.sharedBy } : {}),
    },
    now: new Date().toISOString(),
    today: time.today(),
    draft: app.draft,
    url: `${appBaseUrl}/apps/${app.form.slug}`,
  };
}

function friendly(r: SandboxResult): SandboxResult {
  if (!r.ok && r.error && /^interrupted$/i.test(r.error)) return { ...r, error: "The server code ran too long (3 s) and was stopped." };
  return r;
}

async function runHook(app: LoadedApp, user: CurrentUser | null, hook: "beforeCreate" | "afterCreate" | "beforeUpdate", arg: unknown) {
  const call = `__settle((async () => { const d = globalThis.__serverDef; if (!d || typeof d.${hook} !== "function") return null; return d.${hook}(${JSON.stringify(arg)}, __makeCtx(${JSON.stringify(baseCtx(app, user))})); })())`;
  return friendly(await runInSandbox({ bundle: app.build.server!, call, onHost: hostFor(app, user) }));
}

/** Calls that only read, and answer the same again within one run (hostFor's own writes start it over). */
const READS = new Set([
  "entries.find", "entries.count", "entries.get", "collections.list", "collections.get", "roster.site", "roster.sites", "roster.resident", "roster.residents",
  "caseload.residents", "caseload.tenant", "caseload.timeline", "caseload.leads", "caseload.applicants", "caseload.signOffs", "caseload.unassigned", "caseload.leadChoices",
  "calendar.events", "calendar.rooms", "calendar.categories", "calendar.form.list", "people", "directory", "jobs.list",
]);

/**
 * The same question asked twice in one run is answered from the first: a form that
 * reads its settings once per site (Petty Cash, 20 times for an Admin) costs one trip
 * to the database. Anything but a known read forgets what's kept, so a run always
 * sees its own changes. For the dashboard's cards only (apps/home.ts), which only read.
 */
export function readOnce(onHost: HostHandler): HostHandler {
  const kept = new Map<string, Promise<unknown>>();
  return (name, args) => {
    if (!READS.has(name)) {
      kept.clear();
      return onHost(name, args);
    }
    const key = `${name} ${JSON.stringify(args ?? null)}`;
    let answer = kept.get(key);
    if (!answer) kept.set(key, (answer = onHost(name, args)));
    return answer;
  };
}

/**
 * Run a server action for a page (or the MCP server). `forCards`: a dashboard asking
 * for the form's cards, which waits behind saves and pages and reads each thing once.
 */
export async function runAction(app: LoadedApp, user: CurrentUser | null, name: string, args: unknown, { forCards = false } = {}) {
  if (user) requireOpen(app, user);
  if (user?.guest && !(app.manifest.shareLink?.actions ?? []).includes(name)) throw forbidden("Sign in to do that.");
  if (!app.build.server) throw notFound("This form has no server code.");
  if (!/^[A-Za-z_$][\w$]{0,63}$/.test(name)) throw badRequest("Bad action name.");
  const call = `__settle((async () => { const d = globalThis.__serverDef; const a = d && d.actions && d.actions[${JSON.stringify(name)}]; if (typeof a !== "function") throw new Error("No action named ${name}."); return a(${JSON.stringify(args ?? null)}, __makeCtx(${JSON.stringify(baseCtx(app, user))})); })())`;
  const onHost = hostFor(app, user);
  return friendly(await runInSandbox({ bundle: app.build.server, call, onHost: forCards ? readOnce(onHost) : onHost, background: forCards }));
}
