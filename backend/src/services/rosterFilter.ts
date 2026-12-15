import { z } from "zod";
import { prisma } from "../prisma.js";
import type { TenantDTO } from "./roster.js";

/**
 * The roster screen's search, applied to Print and Export, so a file holds the
 * people the screen showed. The screen reads what was typed (frontend
 * lib/rosterSearch.ts: "high acuity at Amber Hall", "no forms in 2 weeks") and
 * sends the conditions it understood, dates already turned into days on the
 * searcher's calendar; this applies them. tenantMatches is kept in step with the
 * frontend's.
 *
 * It only narrows the rows the caller may already see (loadRoster has scoped
 * them), so a hand-made `search` can hide people, never show more.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = z.string().max(200);
const condSchema = z.discriminatedUnion("k", [
  z.object({ k: z.literal("highAcuity"), not: z.boolean().optional() }),
  z.object({ k: z.literal("checkIn"), not: z.boolean().optional() }),
  z.object({ k: z.literal("sentToReview") }),
  z.object({ k: z.literal("away"), not: z.boolean().optional() }),
  z.object({ k: z.literal("movedIn"), not: z.boolean().optional() }),
  z.object({ k: z.literal("reason"), away: text.optional(), removed: text.optional() }),
  z.object({ k: z.literal("unit"), label: text }),
  z.object({ k: z.literal("noUnit"), not: z.boolean().optional() }),
  z.object({ k: z.literal("bed"), label: text }),
  z.object({ k: z.literal("floor"), floor: text }),
  z.object({ k: z.literal("unitType"), type: text }),
  z.object({ k: z.literal("household"), role: z.enum(["head", "member", "any", "none"]) }),
  z.object({ k: z.literal("relation"), word: text }),
  z.object({ k: z.literal("program"), text }),
  z.object({ k: z.literal("site"), ids: z.array(text).max(100) }),
  z.object({
    k: z.literal("date"),
    field: z.enum(["default", "moveIn", "moveOut", "added", "lastForm", "referred", "vacantSince", "awaySince"]),
    range: z.object({ from: day.optional(), to: day.optional() }),
    not: z.boolean().optional(),
  }),
  z.object({ k: z.literal("stage"), stage: text }),
  z.object({ k: z.literal("referredBy"), text }),
  z.object({ k: z.literal("age"), min: z.number().optional(), max: z.number().optional() }),
]);
const searchSchema = z.object({
  raw: z.string().max(500),
  /** The filter the words named, if any ("applicants", "not moved in"). */
  view: z.enum(["active", "applicants", "ready", "vacant", "archived"]).optional(),
  conds: z.array(condSchema).max(50),
  words: z.array(z.string().max(100)).max(50),
  tz: z.number().int().min(-900).max(900),
});
export type RosterSearch = z.infer<typeof searchSchema>;
type Cond = z.infer<typeof condSchema>;

/** The `search` query parameter, or null when there's none (or it isn't one the screen sent). */
export function parseSearchParam(value: unknown): RosterSearch | null {
  if (typeof value !== "string" || !value || value.length > 20_000) return null;
  try {
    const parsed = searchSchema.safeParse(JSON.parse(value));
    return parsed.success && parsed.data.raw ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Floors from unit labels: 3B and 3 are the 3rd floor, 301 and 1204 the 3rd and 12th. */
function floorOf(unit: string | null | undefined): string | null {
  const m = unit ? /^(\d+)([a-z]?)/i.exec(unit.trim()) : null;
  if (!m) return null;
  const [, digits, letter] = m;
  if (digits.length >= 3) return String(Number(digits.slice(0, -2)));
  return letter ? String(Number(digits)) : null;
}
const normType = (t: string | null | undefined) => (t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/s$/, "");

/** A day key: date-only fields as stored, timestamps on the searcher's calendar (tz: their getTimezoneOffset). */
function dayKey(value: Date | string | null | undefined, tz: number, dateOnly: boolean): string | null {
  if (!value) return null;
  const t = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(t)) return null;
  return new Date(dateOnly ? t : t - tz * 60_000).toISOString().slice(0, 10);
}
function dateTest(value: Date | string | null | undefined, dateOnly: boolean, c: Extract<Cond, { k: "date" }>, tz: number) {
  const key = dayKey(value, tz, dateOnly);
  const inRange = (k: string) => (!c.range.from || k >= c.range.from) && (!c.range.to || k < c.range.to);
  return c.not ? !key || !inRange(key) : Boolean(key) && inRange(key!);
}
const has = (v: string | null | undefined, t: string) => Boolean(v) && v!.toLowerCase().includes(t);

interface Env {
  siteName: (siteId: string) => string;
  unitType: (unitId: string | null | undefined) => string | null;
  isHead: (id: string) => boolean;
}

function tenantMatches(t: TenantDTO, s: RosterSearch, env: Env): boolean {
  for (const c of s.conds) {
    let ok: boolean;
    switch (c.k) {
      case "highAcuity": ok = t.highAcuity !== Boolean(c.not); break;
      case "checkIn": ok = t.needsAttention !== Boolean(c.not); break;
      case "sentToReview": ok = Boolean(t.sentToReview); break;
      case "away": ok = Boolean(t.awaySince) !== Boolean(c.not); break;
      case "movedIn": ok = c.not ? t.movedIn === false : t.movedIn !== false; break;
      case "reason":
        ok = t.status === "archived" ? Boolean(c.removed) && t.archiveReason === c.removed : Boolean(c.away) && Boolean(t.awaySince) && (t.awayReason ?? "").startsWith(c.away!);
        break;
      case "unit": ok = (t.unit ?? "").toLowerCase() === c.label; break;
      case "noUnit": ok = !t.unit !== Boolean(c.not); break;
      case "bed": ok = (t.bed ?? "").toLowerCase() === c.label; break;
      case "floor": ok = floorOf(t.unit) === c.floor; break;
      case "unitType": ok = normType(env.unitType(t.unitId)) === c.type; break;
      case "household": {
        const inOne = Boolean(t.householdHeadId) || env.isHead(t.id);
        ok = c.role === "head" ? env.isHead(t.id) : c.role === "member" ? Boolean(t.householdHeadId) : c.role === "any" ? inOne : !inOne;
        break;
      }
      case "relation": ok = has(t.householdRelation, c.word); break;
      case "program": ok = has(t.program, c.text); break;
      case "site": ok = c.ids.includes(t.siteId); break;
      case "date": {
        const f = c.field;
        // [value, date-only?]
        const [value, dateOnly]: [Date | string | null | undefined, boolean] =
          f === "default"
            ? t.status === "archived" ? [t.archivedAt, false] : t.movedIn === false ? [t.createdAt, false] : t.moveInDate ? [t.moveInDate, true] : [t.createdAt, false]
            : f === "moveIn" ? [t.moveInDate, true]
            : f === "moveOut" ? (t.moveOutDate ? [t.moveOutDate, true] : [t.archivedAt, false])
            : f === "added" ? [t.createdAt, false]
            : f === "lastForm" ? [t.lastActivityAt, false]
            : f === "awaySince" ? [t.awaySince, true]
            : [undefined, false];
        ok = value === undefined ? false : dateTest(value, dateOnly, c, s.tz);
        break;
      }
      // Applicants' and units' own: nobody on the roster has them.
      case "stage": case "referredBy": case "age": ok = false; break;
      default: ok = true;
    }
    if (!ok) return false;
  }
  const vals = [t.displayName, t.firstName, t.lastName, t.preferredName, t.unit, t.bed, t.caresId, env.siteName(t.siteId), t.program, t.householdRelation, t.awayReason, t.archiveReason, ...(t.formerNames ?? [])]
    .filter((v): v is string => Boolean(v))
    .map((v) => v.toLowerCase());
  const understood = s.conds.length > 0 || Boolean(s.view);
  if (!understood && vals.some((v) => v.includes(s.raw))) return true;
  if (!understood && !s.words.length) return false;
  return s.words.every((w) => vals.some((v) => v.includes(w)));
}

/** The people of `items` the search keeps. */
export async function filterRoster(items: TenantDTO[], s: RosterSearch, sites: { id: string; name: string }[]): Promise<TenantDTO[]> {
  const siteNames = new Map(sites.map((x) => [x.id, x.name]));
  const heads = new Set(items.map((t) => t.householdHeadId).filter((id): id is string => Boolean(id)));
  // Unit types only when asked for: one small query.
  const types = new Map<string, string | null>();
  if (s.conds.some((c) => c.k === "unitType")) {
    const ids = [...new Set(items.map((t) => t.unitId).filter((id): id is string => Boolean(id)))];
    for (let i = 0; i < ids.length; i += 2000) {
      const units = await prisma.unit.findMany({ where: { id: { in: ids.slice(i, i + 2000) } }, select: { id: true, unitType: true } });
      for (const u of units) types.set(u.id, u.unitType);
    }
  }
  const env: Env = {
    siteName: (id) => siteNames.get(id) ?? "",
    unitType: (id) => (id ? types.get(id) ?? null : null),
    isHead: (id) => heads.has(id),
  };
  return items.filter((t) => tenantMatches(t, s, env));
}
