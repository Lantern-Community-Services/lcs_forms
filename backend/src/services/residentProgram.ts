import { prisma } from "../prisma.js";
import { caseManagementEnabled } from "./settings.js";

/**
 * The funded program a resident lives under, as forms see it on a Resident
 * answer ({client.program}): their current stay's program (picked at move-in,
 * else their unit's then), else their unit's program now. A form's rules read it —
 * the Service Plan has two monthly check-ins under HASA funding, five otherwise.
 *
 * Roster-level, like the unit's program on Roster → Units. The client
 * information's own Program question is not used: that's behind clients.view.
 * Case management only: with it off, nobody has one (and nothing is looked up).
 */

/** Ids per query: well under SQL Server's 2,100 parameters. */
const CHUNK = 1000;

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

/** Each resident's program, for those who have one (residents without one are left out). */
export async function residentPrograms(people: { id: string; unitId: string | null }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!people.length || !(await caseManagementEnabled())) return out;
  for (const ids of chunks(people.map((p) => p.id))) {
    const stays = await prisma.stay.findMany({
      where: { tenantId: { in: ids }, endKind: null, program: { not: null } },
      select: { tenantId: true, program: true },
      orderBy: { moveInDate: "desc" },
    });
    for (const s of stays) if (s.program && !out.has(s.tenantId)) out.set(s.tenantId, s.program);
  }
  const unitIds = [...new Set(people.filter((p) => p.unitId && !out.has(p.id)).map((p) => p.unitId!))];
  const byUnit = new Map<string, string>();
  for (const ids of chunks(unitIds)) {
    const units = await prisma.unit.findMany({ where: { id: { in: ids }, program: { not: null } }, select: { id: true, program: true } });
    for (const u of units) if (u.program) byUnit.set(u.id, u.program);
  }
  for (const p of people) if (!out.has(p.id) && p.unitId && byUnit.has(p.unitId)) out.set(p.id, byUnit.get(p.unitId)!);
  return out;
}

/** One resident's program, or undefined. */
export async function residentProgram(person: { id: string; unitId: string | null }): Promise<string | undefined> {
  return (await residentPrograms([person])).get(person.id);
}
