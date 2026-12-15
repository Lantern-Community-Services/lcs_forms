import type { BuiltForm, FormEntry, Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import type { CurrentUser } from "../auth/middleware.js";
import { caseManagementEnabled } from "../services/settings.js";
import { displayName } from "../services/roster.js";
import { SCHEDULE, day, listTasks, settleTask, todayNY, ymd } from "../services/checklist.js";
import { lastContacts, unassigned } from "../services/caseload.js";
import { caseLeadChoices, fieldWords, saveProfile } from "../services/clientProfile.js";
import { audit, type Actor } from "../services/audit.js";
import { HttpError } from "../http.js";
import { listApplicants } from "../services/applicants.js";
import { isSignerOn, parseSigned, signableSignOffs, type SignerCache } from "../services/signOff.js";
import { readDoc } from "../forms/service.js";
import { docForEntry } from "../forms/entries.js";
import type { FormDoc, Values } from "../forms/engine.js";
import type { TimelineEntry, TimelineItem } from "../services/clientTimeline.js";

/**
 * Case management for code forms (ctx.caseload.*): what the Caseload screen,
 * the Checklist tab and Applicants show, read only, so a form can be a case
 * manager's dashboard (the dev site's Case Management board). Each call is what
 * its screen allows: on only while case management is on (Admin → Settings), as
 * a signed-in person (never a share-link guest), at their own supportive sites.
 *
 * - residents: everyone living at the sites (and people who just left, while
 *   their exit assessment is open), with case lead, move-in, away, open
 *   checklist, the latest of each kind of item done or not needed, and last
 *   Contact Form. Like Caseload: client information (clients.view) or roster
 *   management (roster.archive).
 * - tenant: one resident there, as residents gives each one, with their whole
 *   checklist (done and not needed too), for a client's own dashboard. Same people.
 * - timeline: one resident's Timeline, as their roster page shows it
 *   (services/clientTimeline.ts), with the sign-offs each waiting entry can be
 *   signed on now. Like that page: client information (clients.view), the
 *   resident at any of the person's sites.
 * - leads: who leads someone there, for a "Case lead" filter. Same people.
 * - applicants: the open pipeline. Like Applicants: roster.edit or clients.view.
 * - signOffs: entries waiting for this person's signature (they're asked, or
 *   are its backup now). Anyone signed in; only what they'd be asked to sign.
 *
 * And the two changes Caseload made, so the board can replace it:
 * - settleTask: tick a checklist item off by hand (Done, or Not needed with a
 *   reason), like the Checklist tab: roster.edit or clients.edit.
 * - assignLead / unassigned / leadChoices: give residents a case lead (or
 *   change or clear it), like Caseload → Unassigned and client information:
 *   roster.archive (site managers) or clients.edit. Audited like those screens.
 */

/** Most residents one call returns: about twice every supportive site Lantern has (tested to fit a code form at this size). */
const RESIDENT_CAP = 2500;
/** Most waiting entries looked at for one person's sign-offs (oldest first). */
const SIGN_OFF_SCAN = 400;

const has = (u: CurrentUser, p: string) => u.permissions.includes(p as never);

class CaseloadError extends Error {
  userError = true;
}

async function requireCaseManagement(user: CurrentUser | null, what: string): Promise<CurrentUser> {
  if (!user) throw new CaseloadError(`${what} needs a signed-in person.`);
  if (!(await caseManagementEnabled())) throw new CaseloadError(`${what} is part of case management, which is turned off (Admin → Settings).`);
  return user;
}

function requireCaseload(user: CurrentUser) {
  if (!has(user, "roster.view") || (!has(user, "clients.view") && !has(user, "roster.archive"))) {
    throw new CaseloadError("The caseload is for people with client information or who manage a site's roster.");
  }
}

/**
 * The supportive sites asked for (codes or ids; all of the person's when none),
 * limited to their own. Supportive only: that's where caseloads, the checklist
 * and applicants are.
 */
async function sitesFor(user: CurrentUser, wanted: unknown) {
  const list = Array.isArray(wanted) ? wanted.map(String).filter(Boolean).slice(0, 200) : typeof wanted === "string" && wanted ? [wanted] : [];
  const rows = await prisma.site.findMany({
    where: {
      active: true,
      siteType: "supportive",
      ...(user.siteIds ? { id: { in: user.siteIds } } : {}),
      ...(list.length ? { OR: [{ id: { in: list } }, { code: { in: list } }] } : {}),
    },
    select: { id: true, code: true, name: true },
    orderBy: { name: "asc" },
  });
  return rows;
}

/** "me", a staff id, or anything else (everyone). */
function leadFilter(user: CurrentUser, lead: unknown): string | null {
  if (lead === "me") return user.userId;
  if (typeof lead === "string" && lead && lead !== "all" && lead !== "everyone") return lead;
  return null;
}

const FORMS_BY_KEY = new Map(SCHEDULE.map((s) => [s.key, s.forms]));
/** Where each kind of item is in the checklist, for items due the same day (Initial Assessment before Face Sheet). */
const SCHEDULE_ORDER = new Map(SCHEDULE.map((s, i) => [s.key, i]));

/** What residents() and tenant() read of each resident. */
const RESIDENT_SELECT = {
  id: true, firstName: true, lastName: true, preferredName: true, unit: true, siteId: true, status: true, movedIn: true,
  moveInDate: true, moveOutDate: true, awaySince: true, awayReason: true, highAcuity: true,
  profile: { select: { caseLeadId: true } },
  // Their stay now: the day they moved into the unit they live in.
  stays: { where: { endKind: null }, orderBy: { moveInDate: "desc" }, take: 1, select: { moveInDate: true } },
} satisfies Prisma.TenantSelect;
type ResidentRow = Prisma.TenantGetPayload<{ select: typeof RESIDENT_SELECT }>;
type OpenTask = { key: string; label: string; dueOn: string };
/** Each kind of checklist item (key) done or marked not needed: the latest one, and its day (done on, or due on when it has none). */
type Settled = Record<string, { status: "done" | "skipped"; on: string }>;

/** Puts an item in settled when it's done or not needed and newer than what's there for its key (on the same day, done wins). */
function settle(into: Settled, key: string, status: string, on: string) {
  if (status !== "done" && status !== "skipped") return;
  const had = into[key];
  if (!had || had.on < on || (had.on === on && status === "done")) into[key] = { status, on };
}

/**
 * What each of these residents has settled (see Settled), wherever it was done: a move to another site leaves
 * the done items at the site they were done at, as in tenant(). So a board can tick off what's done without
 * reading each resident's whole checklist.
 */
async function settledFor(tenantIds: string[]): Promise<Map<string, Settled>> {
  const out = new Map<string, Settled>();
  const chunks: string[][] = [];
  // Chunks keep each query's parameters under SQL Server's limit (2,100).
  for (let i = 0; i < tenantIds.length; i += 1000) chunks.push(tenantIds.slice(i, i + 1000));
  const groups = await Promise.all(
    chunks.map((ids) =>
      prisma.tenantTask.groupBy({
        by: ["tenantId", "key", "status"],
        where: { tenantId: { in: ids }, status: { in: ["done", "skipped"] } },
        _max: { doneOn: true, dueOn: true },
      })
    )
  );
  for (const g of groups.flat()) {
    const on = g._max.doneOn ?? g._max.dueOn;
    if (!on) continue;
    const into = out.get(g.tenantId) ?? {};
    settle(into, g.key, g.status, ymd(on));
    out.set(g.tenantId, into);
  }
  return out;
}

/** settled with its kinds in checklist order (SCHEDULE), the same however it was read. */
function inScheduleOrder(settled: Settled): Settled {
  const order = (key: string) => SCHEDULE_ORDER.get(key) ?? SCHEDULE.length;
  return Object.fromEntries(Object.entries(settled).sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b)));
}

/**
 * Residents as residents() and tenant() give each one: case lead, move-in, away, their open checklist
 * (tasksBy, soonest first), what they've settled (settledBy) and their last Contact Form. codeOf: each site's
 * code, by id.
 */
async function residentsOut(rows: ResidentRow[], tasksBy: Map<string, OpenTask[]>, settledBy: Map<string, Settled>, codeOf: Map<string, string>) {
  const leadIds = [...new Set(rows.map((t) => t.profile?.caseLeadId).filter((x): x is string => Boolean(x)))];
  const [contacts, leads] = await Promise.all([
    lastContacts(rows.map((t) => t.id)),
    leadIds.length ? prisma.user.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const leadName = new Map(leads.map((l) => [l.id, l.name]));
  return rows.map((t) => {
    const living = t.status === "active" && t.movedIn;
    const movedInOn = t.stays[0]?.moveInDate ?? (t.movedIn ? t.moveInDate : null);
    const lead = t.profile?.caseLeadId ?? null;
    const c = contacts.get(t.id);
    return {
      id: t.id,
      name: displayName(t),
      unit: t.unit,
      site: codeOf.get(t.siteId) ?? "",
      caseLead: lead ? { id: lead, name: leadName.get(lead) ?? "" } : null,
      movedInOn: movedInOn ? ymd(movedInOn) : null,
      /** They've left (in residents(), only their open exit assessment keeps them on the list). */
      movedOutOn: living ? null : t.moveOutDate ? ymd(t.moveOutDate) : null,
      living,
      away: t.awaySince ? { since: ymd(t.awaySince), reason: t.awayReason } : null,
      highAcuity: t.highAcuity,
      tasks: tasksBy.get(t.id) ?? [],
      settled: inScheduleOrder(settledBy.get(t.id) ?? {}),
      lastContact: c ? { at: c.at, byName: c.byName, entryId: c.entryId } : null,
    };
  });
}

export async function caseloadResidents(user0: CurrentUser | null, args: { sites?: unknown; lead?: unknown }) {
  const user = await requireCaseManagement(user0, "The caseload");
  requireCaseload(user);
  const today = todayNY();
  const sites = await sitesFor(user, args?.sites);
  if (!sites.length) return { today, sites: [], residents: [], taskForms: {}, truncated: false };
  const siteIds = sites.map((s) => s.id);
  const leadId = leadFilter(user, args?.lead);
  const byLead: Prisma.TenantWhereInput = leadId ? { profile: { is: { caseLeadId: leadId } } } : {};

  const [living, tasks] = await Promise.all([
    prisma.tenant.findMany({ where: { siteId: { in: siteIds }, status: "active", movedIn: true, ...byLead }, select: RESIDENT_SELECT, take: RESIDENT_CAP + 1 }),
    // Open checklist, the Checklist tab's way: people living here now, and the exit paperwork of people who just left.
    prisma.tenantTask.findMany({
      where: {
        siteId: { in: siteIds },
        status: "open",
        OR: [{ tenant: { status: "active", movedIn: true } }, { key: "hmis_project_exit" }],
        ...(leadId ? { tenant: { profile: { is: { caseLeadId: leadId } } } } : {}),
      },
      select: { id: true, tenantId: true, key: true, label: true, dueOn: true },
      orderBy: { dueOn: "asc" },
      take: 20_000,
    }),
  ]);
  const truncated = living.length > RESIDENT_CAP;
  const people = living.slice(0, RESIDENT_CAP);
  const seen = new Set(people.map((t) => t.id));
  // People who've left but still owe their exit assessment.
  const leftIds = [...new Set(tasks.map((t) => t.tenantId).filter((id) => !seen.has(id)))];
  const left = leftIds.length ? await prisma.tenant.findMany({ where: { id: { in: leftIds } }, select: RESIDENT_SELECT }) : [];

  // Lean, since an Admin's is every supportive site (thousands of tasks): which forms do each kind of task is
  // said once (taskForms), and each resident's site is its code (sites has the names).
  const tasksBy = new Map<string, OpenTask[]>();
  const taskForms: Record<string, string[]> = {};
  for (const t of tasks) {
    const list = tasksBy.get(t.tenantId) ?? [];
    list.push({ key: t.key, label: t.label, dueOn: ymd(t.dueOn) });
    tasksBy.set(t.tenantId, list);
    taskForms[t.key] ??= FORMS_BY_KEY.get(t.key) ?? [];
  }
  const everyone = [...people, ...left];
  const settledBy = await settledFor(everyone.map((t) => t.id));
  const residents = await residentsOut(everyone, tasksBy, settledBy, new Map(sites.map((s) => [s.id, s.code])));
  residents.sort((a, b) => a.name.localeCompare(b.name));
  return { today, sites, residents, taskForms, truncated };
}

/**
 * One resident at the person's supportive sites, for a client's own dashboard: as residents() gives each one
 * (whether they live there now, have left, or haven't moved in yet), plus their whole checklist (listTasks
 * "all"): every item open, done or not needed, by due date, never the ones cancelled when they moved out.
 * Same people as residents(). Null when there's no such resident at one of those sites.
 */
export async function caseloadTenant(user0: CurrentUser | null, args: { id?: unknown }) {
  const user = await requireCaseManagement(user0, "The caseload");
  requireCaseload(user);
  const id = typeof args?.id === "string" ? args.id : "";
  const t = id ? await prisma.tenant.findUnique({ where: { id }, select: RESIDENT_SELECT }) : null;
  const [site] = t ? await sitesFor(user, [t.siteId]) : [];
  if (!t || !site) return null;
  // Wherever each was done: a move to another site takes the open items along and leaves the done ones at the
  // site they were done at (services/residency.ts transfer). Their roster page shows them all too.
  const items = await listTasks(null, { view: "all", tenantId: t.id, take: 2000 });
  const order = (key: string) => SCHEDULE_ORDER.get(key) ?? SCHEDULE.length;
  items.sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : order(a.key) - order(b.key)));
  const open = items.filter((k) => k.status === "open").map((k) => ({ key: k.key, label: k.label, dueOn: k.dueOn }));
  const settled: Settled = {};
  for (const k of items) settle(settled, k.key, k.status, k.doneOn ?? k.dueOn);
  const [resident] = await residentsOut([t], new Map([[t.id, open]]), new Map([[t.id, settled]]), new Map([[site.id, site.code]]));
  return {
    ...resident,
    checklist: items.map((k) => ({
      key: k.key,
      label: k.label,
      forms: k.forms,
      dueOn: k.dueOn,
      status: k.status,
      doneOn: k.doneOn,
      doneByName: k.doneByName,
      note: k.note,
      entryRef: k.entryRef,
    })),
  };
}

/** A Timeline item as timeline() gives it: an entry's sign-off also says which sign-offs can be signed now. */
type CaseloadTimelineItem = Omit<TimelineItem, "entry"> & {
  entry?: Omit<TimelineEntry, "signOff"> & { signOff: (NonNullable<TimelineEntry["signOff"]> & { open: string[] }) | null };
};

/**
 * One resident's Timeline, newest first, as their roster page shows it to this person (routes/clientRecord.ts):
 * the entries about them that each form lets this person open, their moves, time away, checklist items done and
 * documents added, a page at a time (before: the last page's next; limit: up to 100, 30 by default). Like that
 * page: client information, the resident at any of the person's sites (null when they aren't). An entry waiting
 * for sign-off also says which sign-offs can be signed now (signOff.open), as caseloadSignOffs works them out.
 */
export async function caseloadTimeline(user0: CurrentUser | null, args: { id?: unknown; before?: unknown; limit?: unknown }) {
  const user = await requireCaseManagement(user0, "A resident's timeline");
  if (!has(user, "roster.view") || !has(user, "clients.view")) throw new CaseloadError("A resident's timeline is for people with client information.");
  const id = typeof args?.id === "string" ? args.id : "";
  const t = id ? await prisma.tenant.findUnique({ where: { id } }) : null;
  if (!t || (user.siteIds && !user.siteIds.includes(t.siteId))) return null;
  // Loaded here, not at the top: the timeline reads code forms' entries through apps/runtime.ts, which loads this file.
  const { clientTimeline } = await import("../services/clientTimeline.js");
  let page: Awaited<ReturnType<typeof clientTimeline>>;
  try {
    page = await clientTimeline(t, user, { before: args?.before, limit: args?.limit });
  } catch (e) {
    // A page link (before) that isn't one the timeline gave.
    if (e instanceof HttpError) throw new CaseloadError(e.message);
    throw e;
  }
  const waiting = await signableNow(page.items.flatMap((i) => (i.entry?.signOff?.status === "waiting" ? [i.entry.id] : [])));
  const items = page.items.map(({ entry, ...item }): CaseloadTimelineItem =>
    entry ? { ...item, entry: { ...entry, signOff: entry.signOff && { ...entry.signOff, open: waiting.get(entry.id) ?? [] } } } : item
  );
  return { items, next: page.next };
}

/** The sign-offs each of these entries can be signed on now (their labels), read against the version each was filed on. */
async function signableNow(entryIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!entryIds.length) return out;
  const rows = await prisma.formEntry.findMany({ where: { id: { in: entryIds } }, select: { id: true, formId: true, formVersion: true, data: true, signOffs: true } });
  const forms = new Map((await prisma.builtForm.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.formId))] } } })).map((f) => [f.id, f]));
  const docs = new Map<string, Promise<FormDoc>>();
  for (const e of rows) {
    const form = forms.get(e.formId);
    if (!form) continue;
    const k = `${form.id}:${e.formVersion}`;
    if (!docs.has(k)) docs.set(k, docForEntry(form, e.formVersion));
    const doc = await docs.get(k)!;
    out.set(e.id, signableSignOffs(doc, JSON.parse(e.data) as Values, parseSigned(e.signOffs)).map((f) => f.label || f.id));
  }
  return out;
}

/** Who leads someone at these sites now, with how many: the choices for a "Case lead" filter. */
export async function caseloadLeads(user0: CurrentUser | null, args: { sites?: unknown }) {
  const user = await requireCaseManagement(user0, "The caseload");
  requireCaseload(user);
  const sites = await sitesFor(user, args?.sites);
  if (!sites.length) return [];
  const counts = await prisma.tenantProfile.groupBy({
    by: ["caseLeadId"],
    where: { caseLeadId: { not: null }, tenant: { status: "active", movedIn: true, siteId: { in: sites.map((s) => s.id) } } },
    _count: { _all: true },
  });
  const ids = counts.map((c) => c.caseLeadId!);
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, title: true, status: true } }) : [];
  const countOf = new Map(counts.map((c) => [c.caseLeadId!, c._count._all]));
  return people
    .map((u) => ({ id: u.id, name: u.name, title: u.title, active: u.status === "active", residents: countOf.get(u.id) ?? 0, me: u.id === user.userId }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The open applicant pipeline at these sites, as the Applicants page lists it (no history). */
export async function caseloadApplicants(user0: CurrentUser | null, args: { sites?: unknown }) {
  const user = await requireCaseManagement(user0, "The applicant list");
  if (!has(user, "roster.edit") && !has(user, "clients.view")) throw new CaseloadError("Applicants are for people with client information or who edit the roster.");
  const sites = await sitesFor(user, args?.sites);
  const { items, truncated } = await listApplicants(sites, { status: "open" });
  const codeOf = new Map(sites.map((s) => [s.id, s.code]));
  return {
    truncated,
    items: items.map((a) => ({
      id: a.id,
      name: a.displayName,
      site: { id: a.siteId, code: codeOf.get(a.siteId) ?? "", name: a.siteName ?? "" },
      program: a.program,
      stage: a.stage,
      stageLabel: a.stageLabel,
      stageDate: a.stageDate,
      daysInStage: a.daysInStage,
      viewingDate: a.viewingDate,
      referralDate: a.referralDate,
      /** Accepted and waiting to move in: the resident they became. */
      residentId: a.resident?.id ?? null,
    })),
  };
}

/**
 * Entries waiting for this person's signature: sign-offs they're asked to sign
 * now (or, once it has waited long enough, are the backup for). Not every one an
 * Admin could sign: only what they'd be asked to. Oldest first.
 */
export async function caseloadSignOffs(user0: CurrentUser | null) {
  const user = await requireCaseManagement(user0, "The sign-off list");
  const rows = await prisma.formEntry.findMany({
    where: {
      signOff: "waiting",
      status: "active",
      source: { not: "preview" },
      NOT: { createdById: user.userId },
      ...(user.siteIds ? { OR: [{ siteId: null }, { siteId: { in: user.siteIds } }] } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: SIGN_OFF_SCAN,
  });
  if (!rows.length) return [];
  const forms = await prisma.builtForm.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.formId))] } } });
  const formOf = new Map<string, { form: BuiltForm; doc: FormDoc }>(forms.map((f) => [f.id, { form: f, doc: readDoc(f.liveSchema ?? f.draftSchema) }]));
  const now = new Date();
  // Who each sign-off names is worked out once per form and site, not once per entry.
  const cache: SignerCache = new Map();
  const mine: FormEntry[] = [];
  for (const e of rows) {
    const f = formOf.get(e.formId);
    if (f && (await isSignerOn(f.form, f.doc, e, user.userId, now, cache))) mine.push(e);
  }
  const tenantIds = [...new Set(mine.map((e) => e.tenantId).filter((x): x is string => Boolean(x)))];
  const siteIds = [...new Set(mine.map((e) => e.siteId).filter((x): x is string => Boolean(x)))];
  const [tenants, sites] = await Promise.all([
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, firstName: true, lastName: true, preferredName: true, unit: true } }) : Promise.resolve([]),
    siteIds.length ? prisma.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, code: true, name: true } }) : Promise.resolve([]),
  ]);
  const tenantOf = new Map(tenants.map((t) => [t.id, t]));
  const siteOf = new Map(sites.map((s) => [s.id, s]));
  return mine.map((e) => {
    const { form, doc } = formOf.get(e.formId)!;
    const t = e.tenantId ? tenantOf.get(e.tenantId) : undefined;
    const waiting = signableSignOffs(doc, JSON.parse(e.data) as Values, parseSigned(e.signOffs));
    return {
      entryId: e.id,
      form: { slug: form.slug, title: form.title },
      /** What to sign: the sign-off questions open now. */
      signOffs: waiting.map((f) => f.label || f.id),
      filedAt: e.createdAt.toISOString(),
      filedByName: e.createdByName,
      resident: t ? { id: t.id, name: displayName(t), unit: t.unit } : null,
      site: e.siteId ? siteOf.get(e.siteId) ?? null : null,
      /** The entry page, where the Sign-off panel is. */
      link: `/f/${form.slug}/entries/${e.id}`,
    };
  });
}

// ── Changes ──────────────────────────────────────────────────────────────

/** Who did it, for the audit log: the person, or "Admin (acting as them)". */
const actorFor = (u: CurrentUser): Actor => (u.viewAs ? { id: u.viewAs.userId, name: `${u.viewAs.name} (acting as ${u.name})` } : { id: u.userId, name: u.name });
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Tick an open checklist item off by hand: done (on a day, default today) or not
 * needed (with the reason). The item is named by resident, kind and due date, as
 * the board shows it. A monthly or yearly one makes its next, which is returned.
 */
export async function caseloadSettleTask(user0: CurrentUser | null, args: { tenantId?: unknown; key?: unknown; dueOn?: unknown; status?: unknown; doneOn?: unknown; note?: unknown }) {
  const user = await requireCaseManagement(user0, "Ticking off the checklist");
  if (!has(user, "roster.edit") && !has(user, "clients.edit")) throw new CaseloadError("Ticking off the checklist is for people who edit the roster or client information.");
  const status = args?.status === "done" || args?.status === "skipped" ? args.status : null;
  if (!status) throw new CaseloadError('status is "done" or "skipped".');
  const today = todayNY();
  const doneOn = typeof args.doneOn === "string" && YMD.test(args.doneOn) ? args.doneOn : today;
  if (doneOn > today) throw new CaseloadError("Done on can't be in the future.");
  const note = typeof args.note === "string" ? args.note.trim().slice(0, 2000) : "";
  if (status === "skipped" && !note) throw new CaseloadError("Say why it isn't needed.");
  const dueOn = typeof args.dueOn === "string" && YMD.test(args.dueOn) ? args.dueOn : null;
  const task = dueOn
    ? await prisma.tenantTask.findFirst({
        where: { tenantId: String(args.tenantId ?? ""), key: String(args.key ?? ""), dueOn: day(dueOn), status: "open" },
        include: { tenant: { select: { id: true, firstName: true, lastName: true, preferredName: true, siteId: true } } },
      })
    : null;
  if (!task || (user.siteIds && !user.siteIds.includes(task.siteId))) throw new CaseloadError("That checklist item isn't open any more. Reload the board.");
  const result = await settleTask(task, { status, doneOn, note: note || null, byName: user.name });
  await audit({
    actor: actorFor(user),
    action: "tenant.task",
    tenantId: task.tenantId,
    siteId: task.siteId,
    summary: `${status === "done" ? "Done" : "Not needed"}: ${task.label} for ${displayName(task.tenant)}`,
    changes: note ? { note } : undefined,
  });
  return { status, doneOn, next: result.next ? { key: result.next.key, label: result.next.label, dueOn: ymd(result.next.dueOn) } : null };
}

/**
 * Make someone case lead for residents (or, leadId null, clear it): saved as a
 * client information change and audited like one. Site managers, and people who
 * edit client information. One that can't be saved (the lead doesn't work at
 * that site, someone changed it meanwhile) is skipped with the reason.
 */
export async function caseloadAssignLead(user0: CurrentUser | null, args: { tenantIds?: unknown; leadId?: unknown }) {
  const user = await requireCaseManagement(user0, "Assigning case leads");
  if (!has(user, "roster.archive") && !has(user, "clients.edit")) throw new CaseloadError("Case leads are assigned by site managers and by people who edit client information.");
  const ids = [...new Set((Array.isArray(args?.tenantIds) ? args.tenantIds : []).map(String).filter(Boolean))].slice(0, 200);
  if (!ids.length) throw new CaseloadError("Pick at least one client.");
  const leadId = args.leadId === null || args.leadId === "" || args.leadId === undefined ? null : String(args.leadId);
  const lead = leadId ? await prisma.user.findUnique({ where: { id: leadId }, select: { id: true, name: true } }) : null;
  if (leadId && !lead) throw new CaseloadError("Pick a case lead.");
  const tenants = new Map(
    (await prisma.tenant.findMany({ where: { id: { in: ids } }, include: { site: { select: { id: true, code: true, name: true } }, profile: true } })).map((t) => [t.id, t])
  );
  const assigned: { tenantId: string; name: string }[] = [];
  const skipped: { tenantId: string; name: string | null; reason: string }[] = [];
  for (const id of ids) {
    const t = tenants.get(id);
    if (!t || (user.siteIds && !user.siteIds.includes(t.siteId))) {
      skipped.push({ tenantId: id, name: null, reason: "Client not found." });
      continue;
    }
    const name = displayName(t);
    if (t.status !== "active") {
      skipped.push({ tenantId: id, name, reason: "No longer on the roster." });
      continue;
    }
    if ((t.profile?.caseLeadId ?? null) === leadId) {
      skipped.push({ tenantId: id, name, reason: lead ? `${lead.name} is already their case lead.` : "They have no case lead." });
      continue;
    }
    try {
      const saved = await saveProfile({ tenant: t, before: t.profile, version: t.profile?.version ?? 0, changes: { caseLead: leadId }, userId: user.userId });
      if (!saved) continue;
      await audit({
        actor: actorFor(user),
        action: "tenant.profile_updated",
        tenantId: t.id,
        siteId: t.siteId,
        summary: `Updated client information for ${name} (${fieldWords(saved.changed)})`,
        changes: saved.diff,
      });
      assigned.push({ tenantId: t.id, name });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      skipped.push({ tenantId: id, name, reason: e.message });
    }
  }
  return { lead, assigned, skipped };
}

/** Residents at the person's supportive sites nobody leads yet, with who can lead at each site. Site managers and admins. */
export async function caseloadUnassigned(user0: CurrentUser | null, args: { sites?: unknown }) {
  const user = await requireCaseManagement(user0, "Assigning case leads");
  if (!has(user, "roster.archive")) throw new CaseloadError("Only site managers and admins see who has no case lead.");
  const sites = await sitesFor(user, args?.sites);
  const list = await unassigned(sites.map((s) => ({ ...s, siteType: "supportive" })));
  return list.map((s) => ({
    code: s.code,
    name: s.name,
    leads: s.leads.map((l) => ({ id: l.id, name: l.name, title: l.title })),
    residents: s.residents.map((r) => ({ id: r.id, name: r.displayName, unit: r.unit, movedInOn: r.movedInOn, away: r.away })),
  }));
}

/** Who can be case lead at one of the person's supportive sites (staff approved there). */
export async function caseloadLeadChoices(user0: CurrentUser | null, args: { site?: unknown }) {
  const user = await requireCaseManagement(user0, "Assigning case leads");
  if (!has(user, "roster.archive") && !has(user, "clients.edit")) throw new CaseloadError("Case leads are assigned by site managers and by people who edit client information.");
  const wanted = typeof args?.site === "string" ? args.site : "";
  const [site] = wanted ? await sitesFor(user, [wanted]) : [];
  if (!site) throw new CaseloadError("Pick one of your supportive sites.");
  return (await caseLeadChoices(site.id)).map((u) => ({ id: u.id, name: u.name, title: u.title }));
}
