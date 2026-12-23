import type { Prisma, Site, Unit } from "@prisma/client";
import { prisma } from "../prisma.js";
import { badRequest, HttpError } from "../http.js";
import { audit, type Actor } from "./audit.js";
import { addDays, day, todayNY, ymd } from "./checklist.js";
import { notifyQuietly } from "./notifications.js";

/**
 * Vacant units (case management, supportive sites): while nobody lives in a
 * unit, staff keep its vacancy date, status, estimated ready date and notes up
 * to date (the Vacant Unit Management doc, 2026-12-06). Every 7 days without
 * an update, the people who keep that site's roster are reminded. It's all
 * cleared when someone moves in; the audit log keeps what it said.
 */

export const VACANCY_STATUSES = ["Under repair", "Sealed by NYPD", "Offline due to property damage", "Temporarily housing another tenant", "Ready for occupancy"] as const;
export const VACANCY_READY = "Ready for occupancy";
export const VACANCY_EVERY_DAYS = 7;

const CLEAR = { readyOn: null, vacancyStatus: null, vacancyNotes: null, vacancyUpdatedAt: null, vacancyUpdatedByName: null, vacancyRemindedAt: null } as const;
/** What a unit's row becomes when someone lives in it. */
export const occupied = { vacantSince: null, ...CLEAR } as const;
/** …and when the last person leaves it on a day: a new vacancy, nothing said about it yet. */
export const vacatedOn = (date: string) => ({ ...CLEAR, vacantSince: day(date) });

type VacancyRow = Pick<Unit, "vacantSince" | "readyOn" | "vacancyStatus" | "vacancyNotes" | "vacancyUpdatedAt" | "vacancyUpdatedByName" | "vacancyRemindedAt" | "createdAt">;

/** The day staff last said how the vacancy stands: their last update, else the day it became vacant. */
const lastSaid = (u: VacancyRow) => (u.vacancyUpdatedAt ? todayNY(u.vacancyUpdatedAt) : u.vacantSince ? ymd(u.vacantSince) : todayNY(u.createdAt));
const dueBy = (from: string, today: string) => addDays(from, VACANCY_EVERY_DAYS) <= today;

/** A vacant unit's standing, as the screens get it. */
export function vacancyOut(u: VacancyRow) {
  return {
    status: u.vacancyStatus,
    readyOn: u.readyOn ? ymd(u.readyOn) : null,
    notes: u.vacancyNotes,
    updatedOn: u.vacancyUpdatedAt ? todayNY(u.vacancyUpdatedAt) : null,
    updatedByName: u.vacancyUpdatedByName,
    /** Seven days or more since anyone updated it. */
    updateDue: dueBy(lastSaid(u), todayNY()),
  };
}

type Ctx = { actor: Actor; byName: string };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const aDay = (raw: unknown, what: string): string => {
  if (typeof raw !== "string" || !DATE_RE.test(raw) || Number.isNaN(day(raw).getTime())) throw badRequest(`${what}: pick a date.`);
  return raw;
};

/**
 * Update a vacant unit: the fields sent change, the rest stay. Saving with
 * nothing changed counts too: it says the unit still stands as it did, so the
 * next reminder is 7 days off again.
 */
export async function updateVacancy(
  ctx: Ctx,
  unit: Unit & { site: Pick<Site, "id" | "name"> },
  body: { vacantSince?: unknown; status?: unknown; readyOn?: unknown; notes?: unknown }
): Promise<void> {
  if (!unit.active) throw badRequest(`Unit ${unit.label} is retired.`);
  if (await prisma.tenant.count({ where: { unitId: unit.id, status: "active" } })) throw badRequest(`Someone lives in ${unit.label}: it isn't vacant.`);
  const today = todayNY();
  const data: Prisma.UnitUpdateInput = {};
  if (body.vacantSince !== undefined) {
    const v = aDay(body.vacantSince, "Vacancy date");
    if (v > today) throw badRequest("Vacancy date can't be in the future.");
    if (v < "1990-01-01") throw badRequest("Vacancy date is too long ago.");
    data.vacantSince = day(v);
  }
  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !(VACANCY_STATUSES as readonly string[]).includes(body.status)) throw badRequest(`Status: pick one of ${VACANCY_STATUSES.join(", ")}.`);
    data.vacancyStatus = body.status;
  }
  if (!(data.vacancyStatus ?? unit.vacancyStatus)) throw badRequest("Pick the unit's status.");
  if (body.readyOn !== undefined) {
    if (body.readyOn === null || body.readyOn === "") data.readyOn = null;
    else {
      const v = aDay(body.readyOn, "Estimated ready date");
      if (v < addDays(today, -365) || v > addDays(today, 3 * 365)) throw badRequest("Estimated ready date: check the year.");
      data.readyOn = day(v);
    }
  }
  if (body.notes !== undefined) data.vacancyNotes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;

  // Only while it's still vacant: someone may have moved in since the count above.
  const saved = await prisma.unit.updateMany({
    where: { id: unit.id, active: true, tenants: { none: { status: "active" } } },
    data: { ...(data as Prisma.UnitUpdateManyMutationInput), vacancyUpdatedAt: new Date(), vacancyUpdatedByName: ctx.byName.slice(0, 255) },
  });
  if (!saved.count) throw new HttpError(409, `Someone moved into ${unit.label} while you were working on it. Reload and try again.`);
  const after = await prisma.unit.findUniqueOrThrow({ where: { id: unit.id } });
  const say = (u: Unit) => ({ vacantSince: u.vacantSince ? ymd(u.vacantSince) : null, status: u.vacancyStatus, readyOn: u.readyOn ? ymd(u.readyOn) : null, notes: u.vacancyNotes });
  const [was, now] = [say(unit), say(after)];
  const changes = Object.fromEntries((Object.keys(now) as (keyof typeof now)[]).filter((k) => was[k] !== now[k]).map((k) => [k, { from: was[k], to: now[k] }]));
  await audit({
    actor: ctx.actor,
    action: "unit.vacancy_updated",
    siteId: unit.siteId,
    summary: `${Object.keys(changes).length ? "Updated" : "Checked"} vacant unit ${unit.label} at ${unit.site.name}: ${now.status}${now.readyOn && now.status !== VACANCY_READY ? `, ready about ${now.readyOn}` : ""}`,
    changes: Object.keys(changes).length ? changes : undefined,
  });
}

/**
 * Remind each site's roster keepers (Site Managers, and staff who can manage the
 * roster there) about vacant units nobody has updated for 7 days, and again
 * every 7 days until someone does. Run once a day (services/checklist.ts
 * runDailyReminders). Returns how many sites and units were told about.
 */
export async function remindVacancies(now = new Date()): Promise<{ sites: number; units: number }> {
  const today = todayNY(now);
  const vacant = await prisma.unit.findMany({
    where: { active: true, site: { active: true, siteType: "supportive" }, tenants: { none: { status: "active" } } },
    include: { site: { select: { id: true, code: true, name: true } } },
  });
  const due = vacant.filter((u) => dueBy(lastSaid(u), today) && (!u.vacancyRemindedAt || dueBy(todayNY(u.vacancyRemindedAt), today)));
  const bySite = new Map<string, typeof due>();
  for (const u of due) bySite.set(u.siteId, [...(bySite.get(u.siteId) ?? []), u]);
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  for (const [siteId, units] of bySite) {
    const { code, name } = units[0].site;
    const keepers = await prisma.user.findMany({ where: { status: "active", rosterEditor: true, sites: { some: { siteId, approved: true } } }, select: { id: true } });
    const labels = units.map((u) => u.label).sort(collator.compare);
    notifyQuietly({
      to: { roles: ["site_manager"], sites: [siteId], users: keepers.map((k) => k.id) },
      type: "residents.moves",
      title: units.length === 1 ? `Update vacant unit ${labels[0]} at ${name}` : `Update ${units.length} vacant units at ${name}`,
      body: `${units.length === 1 ? "It hasn't" : `${labels.slice(0, 12).join(", ")}${labels.length > 12 ? ` and ${labels.length - 12} more` : ""} haven't`} been updated in 7 days: status, estimated ready date and notes.`,
      link: `/roster?tab=vacant&site=${encodeURIComponent(code)}`,
      source: "residency",
      sourceLabel: "Vacant units",
      onlySiteId: siteId,
    });
    await prisma.unit.updateMany({ where: { id: { in: units.map((u) => u.id) } }, data: { vacancyRemindedAt: now } });
  }
  return { sites: bySite.size, units: due.length };
}
