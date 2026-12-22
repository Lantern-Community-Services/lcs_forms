import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { getSetting, setSetting } from "./settings.js";

/**
 * Which residents each entry's answers name (FormEntryResident), so a resident's page finds
 * the entries that mention them (an Encounter's attendees, a basic form's second resident
 * field) by index. Before 2026-12-21 it searched the text of every answer at their site, which
 * took seconds on prod and was the site's largest load by far.
 *
 * Whatever saves an entry's answers calls noteResidents (not a sign-off: signing can't answer a
 * resident question). An entry from before this existed, or
 * one whose note failed, is picked up by fillEntryResidents: every entry once, then at each
 * start the ones changed since the last pass. Until that first pass is done, residentActivity
 * keeps searching the answers, so nothing is ever missing from a resident's page.
 */

/** A roster id is a cuid, saved as a JSON string of its own. Quotes can be shared, so they aren't consumed. */
const QUOTED_ID = /"(?=(c[a-z0-9]{20,30})")/g;
/** Pairs written in one statement: two values each, and SQL Server takes 2,100 at most. */
const PAIRS = 900;
const BATCH = 100;
/** Between batches, so the first pass over years of entries leaves the database room for people. */
const PAUSE_MS = 150;
/** After a start: the version this one replaced can still be saving entries, without noting anyone. */
const SETTLE_MS = 5 * 60_000;
/** After a pass that failed. */
const RETRY_MS = 15 * 60_000;
/** A pass goes back this much further than the last one began, for clocks and saves under way. */
const OVERLAP_MS = 10 * 60_000;

/** Every id in an entry's saved answers that could be a resident's. */
export function idsNamed(json: string): string[] {
  return [...new Set([...json.matchAll(QUOTED_ID)].map((m) => m[1]))];
}

/** Note who these entries name now. `fresh`: just created, so nothing is noted for them yet. */
async function write(rows: { id: string; data: string }[], fresh: boolean): Promise<number> {
  const named = new Map(rows.map((r) => [r.id, new Set(idsNamed(r.data))]));
  if (!fresh) {
    const gone = new Map<string, string[]>();
    for (const h of await prisma.formEntryResident.findMany({ where: { entryId: { in: rows.map((r) => r.id) } } })) {
      // Still named: already noted. Otherwise an edit took them out.
      if (!named.get(h.entryId)?.delete(h.tenantId)) gone.set(h.entryId, [...(gone.get(h.entryId) ?? []), h.tenantId]);
    }
    for (const [entryId, ids] of gone) await prisma.formEntryResident.deleteMany({ where: { entryId, tenantId: { in: ids } } });
  }
  const pairs = [...named].flatMap(([entryId, ids]) => [...ids].map((tenantId) => Prisma.sql`(${entryId}, ${tenantId})`));
  let n = 0;
  for (let i = 0; i < pairs.length; i += PAIRS) {
    // Only real residents (answers hold other ids too: files, staff), and only entries that are still there.
    n += await prisma.$executeRaw`
      INSERT INTO FormEntryResident (entryId, tenantId)
      SELECT v.entryId, v.tenantId FROM (VALUES ${Prisma.join(pairs.slice(i, i + PAIRS))}) AS v(entryId, tenantId)
      WHERE EXISTS (SELECT 1 FROM Tenant t WHERE t.id = v.tenantId)
        AND EXISTS (SELECT 1 FROM FormEntry e WHERE e.id = v.entryId)
        AND NOT EXISTS (SELECT 1 FROM FormEntryResident r WHERE r.entryId = v.entryId AND r.tenantId = v.tenantId)`;
  }
  return n;
}

/**
 * After an entry's answers are saved. Never throws: the entry is saved either way, and one
 * that couldn't be noted is picked up at the next start.
 */
export async function noteResidents(entryId: string, json: string, opts: { fresh?: boolean } = {}): Promise<void> {
  const rows = [{ id: entryId, data: json }];
  try {
    await write(rows, Boolean(opts.fresh));
  } catch {
    // Noted at the same moment by a pass or another save, most likely: look again.
    await write(rows, false).catch((err) => console.error(`[forms] could not note who entry ${entryId} names:`, err));
  }
}

/** Go through entries in batches. Returns how many residents were newly noted. */
async function pass(where: Prisma.FormEntryWhereInput, pauseMs: number): Promise<number> {
  let n = 0;
  let after = "";
  for (;;) {
    const rows = await prisma.formEntry.findMany({ where: { AND: [where, { id: { gt: after } }] }, orderBy: { id: "asc" }, take: BATCH, select: { id: true, data: true } });
    if (!rows.length) return n;
    after = rows[rows.length - 1].id;
    n += await write(rows, false).catch(() => write(rows, false));
    if (rows.length < BATCH) return n;
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
}

/** After entries were brought in together (an import), where each one's id isn't at hand. Never throws. */
export async function noteFormResidents(formId: string, entryIds?: string[]): Promise<void> {
  try {
    if (!entryIds) await pass({ formId }, 0);
    else for (let i = 0; i < entryIds.length; i += 1000) await pass({ formId, id: { in: entryIds.slice(i, i + 1000) } }, 0);
  } catch (err) {
    console.error(`[forms] could not note who form ${formId}'s imported entries name:`, err);
  }
}

/** Every entry the first time; after that, those changed since the last pass began. */
export async function fillEntryResidents(pauseMs = PAUSE_MS): Promise<number> {
  const began = new Date();
  const last = Date.parse(await getSetting("entryResidentsUpTo"));
  const n = await pass(Number.isNaN(last) ? {} : { updatedAt: { gte: new Date(last - OVERLAP_MS) } }, pauseMs);
  await setSetting("entryResidentsUpTo", began.toISOString());
  return n;
}

let filled = false;
/** The first pass is done, so the notes cover every entry. */
export async function entryResidentsReady(): Promise<boolean> {
  return (filled ||= Boolean(await getSetting("entryResidentsUpTo")));
}

/** At start-up, once the version this one replaced has stopped. A pass that fails (a busy database) is tried again. */
export function startEntryResidents(wait = SETTLE_MS) {
  setTimeout(() => {
    fillEntryResidents()
      .then((n) => n && console.log(`  Forms: noted ${n} residents named in entries.`))
      .catch((err) => {
        console.error("[forms] could not note the residents named in entries (trying again shortly):", err);
        startEntryResidents(RETRY_MS);
      });
  }, wait).unref();
}
