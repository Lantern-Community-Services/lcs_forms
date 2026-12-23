/**
 * Checks what a Board Viewer can reach (auth/summaryOnly.ts, services/summaryOnly.ts,
 * routes/summaryReports.ts), by signing in as one over HTTP:
 *   - every address the server has is asked for, not a list kept here: a route added
 *     later that opens for them fails this;
 *   - the same with every per-person switch, staff group and given form forced on in the database;
 *   - nothing from the reports (page, CSV, PDF) names anyone or any record, or gives a count that isn't rounded;
 *   - people taken off the roster, closed sites and unknown move-in dates are counted the way the notes say;
 *   - Claude, in-process routes and notifications leave them out too;
 *   - someone moved from Arete Staff loses the roster and incidents on their next request;
 *   - only an Admin gives the role out, and running or downloading a report is in the audit log.
 *
 *   DATABASE_URL=<a throwaway database> npx tsx scripts/board-viewer-check.ts --throwaway=<that database's name>
 *   … --part=addresses | reports | others      one part (they don't depend on each other)
 *
 * It makes its own people, residents and records, and takes them away again.
 * With made-up history in the database (Settings, test sites) the reports have more to hide.
 * Exits non-zero if anything failed.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const throwaway = process.argv.find((a) => a.startsWith("--throwaway="))?.slice("--throwaway=".length);
if (!throwaway) {
  console.error("This writes test people and records: run it against a throwaway database, naming it with --throwaway=<database>.");
  process.exit(1);
}
const { prisma } = await import("../src/prisma.js");
const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("SELECT DB_NAME() AS db");
if (db !== throwaway) {
  console.error(`DATABASE_URL reaches "${db}", not "${throwaway}". Nothing was written.`);
  process.exit(1);
}
const { createApp } = await import("../src/app.js");
const { AUTH_COOKIE, signSession } = await import("../src/auth/auth.js");
const { currentUserById } = await import("../src/auth/middleware.js");
const { hashKey } = await import("../src/services/apiKeys.js");
const { notify, resolveAudience } = await import("../src/services/notifications.js");
const { sendLogged } = await import("../src/services/mailer.js");
const { reloadAccess } = await import("../src/services/staffGroups.js");
const { callRoute } = await import("../src/ops/callRoute.js");
const { tenantsRouter } = await import("../src/routes/tenants.js");
const { ROLES, roleFor } = await import("../src/services/permissions.js");
const { REPORT_KEYS, forgetSummaryReports } = await import("../src/services/summaryReports.js");
const { HIDE_UP_TO, addMonths } = await import("../src/services/smallNumbers.js");
const { SITE_TEXT } = await import("../src/services/siteText.js");

const part = process.argv.find((a) => a.startsWith("--part="))?.slice("--part=".length);
const doing = (p: string) => !part || part === p;
let passed = 0;
let failed = 0;
function check(cond: unknown, what: string, detail?: unknown) {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "✓" : "✗"} ${what}${cond || detail === undefined ? "" : `\n    ${JSON.stringify(detail).slice(0, 900)}`}`);
}

// ── People and records made for this, each with words that must never come back ─────

const stamp = `${Date.now().toString(36)}${process.pid.toString(36)}`;
const MARK = `zq${stamp}`;
const lastMonth = addMonths(new Date().toISOString().slice(0, 7), -1);
const made = { users: [] as string[], sites: [] as string[], groups: [] as string[], clients: [] as string[], entries: [] as string[] };

const cleanUp = async () => {
  await prisma.formEntry.deleteMany({ where: { id: { in: made.entries } } });
  await prisma.tenant.deleteMany({ where: { siteId: { in: made.sites } } });
  await prisma.unit.deleteMany({ where: { siteId: { in: made.sites } } });
  await prisma.user.deleteMany({ where: { id: { in: made.users } } });
  await prisma.oAuthClient.deleteMany({ where: { id: { in: made.clients } } });
  await prisma.staffGroup.deleteMany({ where: { id: { in: made.groups } } });
  await prisma.site.deleteMany({ where: { id: { in: made.sites } } });
};
for (const oops of ["uncaughtException", "unhandledRejection"] as const) {
  process.once(oops, async (err) => {
    console.error("✗ It stopped:", err);
    await cleanUp().catch((e) => console.error("Not everything was taken away:", e));
    process.exit(1);
  });
}

const person = async (name: string, roleKey: string, extra: object = {}) => {
  const u = await prisma.user.create({ data: { name: `${name} ${MARK}`, email: `${name.toLowerCase()}.${MARK}@example.org`, roleKey, status: "active", ...extra } as never });
  made.users.push(u.id);
  return u;
};
const site = await prisma.site.create({ data: { code: `check-${stamp}`, name: `Check Hall ${stamp}`, siteType: "supportive" } as never });
made.sites.push(site.id);
const everySwitch = { calendarEditor: true, rosterEditor: true, clientInfoAccess: true, sensitiveInfoAccess: true, viewAsEnabled: true };
const admin = await person("Adminfor", "admin", { globalAdmin: true });
const manager = await person("Managerfor", "site_manager", { sites: { create: [{ siteId: site.id, approved: true }] } });
const board = await person("Boardfor", "board_viewer");
const arete = await person("Aretefor", "arete_staff", { sites: { create: [{ siteId: site.id, approved: true }] } });

const group = await prisma.staffGroup.create({ data: { name: `Check group ${stamp}` } });
made.groups.push(group.id);
const unit = await prisma.unit.create({ data: { siteId: site.id, label: `U${MARK}` } });
const resident = await prisma.tenant.create({
  data: {
    siteId: site.id, firstName: `First${MARK}`, lastName: `Last${MARK}`, externalId: `EXT${MARK}`, notes: `Note${MARK}`, movedIn: true, status: "archived",
    moveInDate: new Date(`${addMonths(lastMonth, -8)}-13`), moveOutDate: new Date(`${lastMonth}-17`), archivedAt: new Date(`${lastMonth}-17`),
  },
});
const stay = await prisma.stay.create({ data: { tenantId: resident.id, siteId: site.id, unitLabel: unit.label, moveInDate: resident.moveInDate!, moveOutDate: resident.moveOutDate!, endKind: "moved_out", endReason: `Reason${MARK}` } });
const task = await prisma.tenantTask.create({ data: { tenantId: resident.id, siteId: site.id, stayId: stay.id, key: "initial_assessment", label: `Task${MARK}`, dueOn: new Date(`${addMonths(lastMonth, -8)}-16`), status: "done", doneOn: new Date(`${addMonths(lastMonth, -8)}-15`), doneByName: `Doneby${MARK}` } });
const form =
  (await prisma.builtForm.findFirst({ where: { slug: "supportive-incidents" } })) ??
  (await prisma.builtForm.create({ data: { slug: "supportive-incidents", title: "Supportive incidents", kind: "code", status: "published", liveVersion: 1, draftSchema: "{}", createdByName: "check" } as never }));
const entry = await prisma.formEntry.create({
  data: {
    formId: form.id, formVersion: form.liveVersion, siteId: site.id, createdById: board.id, createdByName: `Writer${MARK}`, occurredAt: new Date(`${lastMonth}-17T19:00:00Z`),
    data: JSON.stringify({
      site: { code: site.code, name: site.name }, type: `Kind${MARK}`, typeOther: `Other${MARK}`, priority: 2, state: "reviewed", description: `Story${MARK}`, preparer: { name: `Prep${MARK}` },
      client: { id: resident.id, name: `First${MARK} Last${MARK}` }, when: { date: `${lastMonth}-17`, start: "14:07", end: "14:30" }, photos: [`photo${MARK}.jpg`], submittedBy: { id: board.id, name: `Writer${MARK}` },
    }),
  },
});
made.entries.push(entry.id);

/** Everything on: what an earlier role could have left, put straight into the database. */
const forceEverythingOn = async (userId: string, on: boolean) => {
  await prisma.user.update({ where: { id: userId }, data: { ...Object.fromEntries(Object.keys(everySwitch).map((k) => [k, on])), title: on ? "Director of IT" : null } });
  await prisma.userSite.deleteMany({ where: { userId } });
  await prisma.staffGroupMember.deleteMany({ where: { userId } });
  await prisma.personForm.deleteMany({ where: { userId } });
  if (on) {
    await prisma.userSite.create({ data: { userId, siteId: site.id, approved: true } });
    await prisma.staffGroupMember.createMany({ data: (await prisma.staffGroup.findMany({ select: { id: true } })).map((g) => ({ userId, groupId: g.id, include: true })) });
    await prisma.personForm.create({ data: { userId, formKey: `built:${form.id}`, include: true } });
  }
  await reloadAccess();
};

const app = createApp();
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const ask = async (who: { id: string; name: string; email: string } | null, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + url, {
    method, redirect: "manual",
    headers: { ...(who ? { cookie: `${AUTH_COOKIE}=${signSession({ userId: who.id, name: who.name, email: who.email })}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = Buffer.from(await res.arrayBuffer());
  return { status: res.status, raw, text: raw.toString("utf8"), type: res.headers.get("content-type") ?? "" };
};

// ── Every address the server has ────────────────────────────────────────────

interface Layer { regexp: RegExp & { fast_slash?: boolean }; keys: { name: string }[]; route?: { path: string | string[]; methods: Record<string, boolean> }; handle: { stack?: Layer[] }; name: string }
/** Where a router is mounted, read back from Express's pattern for it. */
function mountOf(l: Layer): string {
  if (l.regexp.fast_slash) return "";
  let k = 0;
  return l.regexp.source
    .replace("\\/?(?=\\/|$)", "").replace(/^\^/, "").replace(/\$$/, "")
    .replace(/\(\?:\\?\/?\(\[\^\\?\/\]\+\?\)\)/g, () => `/:${l.keys[k++]?.name ?? "p"}`)
    .replace(/\\(.)/g, "$1");
}
function routesOf(stack: Layer[], at = ""): { method: string; path: string }[] {
  return stack.flatMap((l) => {
    if (l.route) return [l.route.path].flat().flatMap((p) => Object.keys(l.route!.methods).map((m) => ({ method: m === "_all" ? "GET" : m.toUpperCase(), path: at + (p === "/" ? "" : p) || "/" })));
    return l.handle?.stack ? routesOf(l.handle.stack, at + mountOf(l)) : [];
  });
}
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const all = routesOf((app as unknown as { _router: { stack: Layer[] } })._router.stack).filter((r) => METHODS.has(r.method));
const routes = [...new Map(all.map((r) => [`${r.method} ${r.path}`, r])).values()];
const real: Record<string, string> = { slug: form.slug, key: form.slug, tenantId: resident.id, entryId: entry.id, userId: board.id, siteId: site.id, code: "es", report: "incidents", formId: form.id, taskId: task.id, unitId: unit.id, stayId: stay.id };
const idFor = (p: string) => (/tenants|clients|caseload|residency/.test(p) ? resident.id : /units/.test(p) ? unit.id : /entries/.test(p) ? entry.id : /users|person/.test(p) ? board.id : /sites/.test(p) ? site.id : form.id);
const fill = (p: string) => p.replace(/:([A-Za-z]+)(\([^)]*\))?\??/g, (_, n: string) => real[n] ?? idFor(p)).replace(/\*/g, "x");

/** The only ones that answer: health, signing in and out, their own colour and language, and the reports. */
const ANSWERS = [
  /^GET \/api\/health(\/(live|ready|deploy))?$/, /^GET \/api\/auth\/(me|config|dev-users|microsoft|microsoft\/callback)$/, /^POST \/api\/auth\/(logout|dev-login|dev-newcomer)$/,
  /^PATCH \/api\/users\/me\/profile$/, /^GET \/api\/users\/languages(\/:code\/site)?$/, /^POST \/api\/devlog\/client$/, /^GET \/api\/oauth\/authorize$/,
  /^GET \/api\/summary-reports(\/:report)?$/,
];
const shouldAnswer = (r: { method: string; path: string }) => ANSWERS.some((a) => a.test(`${r.method} ${r.path}`));

async function walk(label: string) {
  const open: string[] = [];
  const lost: string[] = [];
  const told: string[] = [];
  for (let i = 0; i < routes.length; i += 24) {
    await Promise.all(routes.slice(i, i + 24).map(async (r) => {
      if (shouldAnswer(r)) return;
      const res = await ask(board, r.method, fill(r.path), ["GET", "HEAD"].includes(r.method) ? undefined : {}, { origin: base });
      const line = `${r.method} ${r.path} → ${res.status}`;
      if (res.status === 401) lost.push(line);
      else if (res.status !== 403) open.push(line);
      if (res.text.toLowerCase().includes(MARK)) told.push(line);
    }));
  }
  check(!open.length, `${label}: refused at every address but the few they need (${routes.length} addresses)`, open);
  check(!lost.length, `${label}: refused with 403, never 401 (the web app would sign them out)`, lost);
  check(!told.length, `${label}: no refusal says anything about anyone`, told);
}
if (doing("addresses")) {
check(routes.length > 300 && routes.some((r) => r.path === "/api/tenants/:id") && routes.some((r) => /^\/api\/builder\//.test(r.path)), `found the server's addresses (${routes.length})`, routes.slice(0, 30));
await forceEverythingOn(board.id, false);
await walk("A Board Viewer");
await forceEverythingOn(board.id, true);
await walk("With every switch, group, site and a form forced on");
const sealed = await currentUserById(board.id);
check(JSON.stringify(sealed?.permissions) === '["reports.summary"]' && !sealed?.groupIds.length, "…and still has the one permission and no staff group", sealed);
for (const sneaky of ["/API/Tenants", "/api/tenants/", "/api//tenants", "/api/summary-reports/../tenants", "/api/summary-reports%2f..%2ftenants", "/api/auth/me/../../tenants", "/api/summary-reports/incidents/entries"]) {
  const res = await fetch(base + sneaky, { headers: { cookie: `${AUTH_COOKIE}=${signSession({ userId: board.id, name: board.name, email: board.email })}` } });
  const text = await res.text();
  check(res.status >= 400 && !text.toLowerCase().includes(MARK), `${sneaky} is refused (${res.status})`, text);
}
for (const [method, url] of [["POST", "/api/summary-reports"], ["DELETE", "/api/summary-reports/incidents"], ["POST", "/api/summary-reports/incidents"]]) check((await ask(board, method, url, {}, { origin: base })).status === 403, `${method} ${url} is refused`);
}

// ── The reports ─────────────────────────────────────────────────────────────

const me = (await currentUserById(board.id))!;
if (doing("reports")) {
forgetSummaryReports();
const list = JSON.parse((await ask(board, "GET", "/api/summary-reports")).text) as { reports: { key: string }[]; sites: { code: string }[]; first: string; last: string };
check(list.sites.some((s) => s.code === site.code), "the site list has the new site");
const get = async (q: string) => {
  for (let i = 0; i < 6; i++) {
    const res = await ask(board, "GET", `/api/summary-reports/${q}`);
    if (res.status !== 202) return res;
  }
  throw new Error(`${q} never finished`);
};
const names = (await prisma.tenant.findMany({ select: { id: true, externalId: true } })).flatMap((t) => [t.id, t.externalId]).filter((x): x is string => Boolean(x && x.length > 5));
const ids = new Set([...names, ...(await prisma.formEntry.findMany({ select: { id: true, clientId: true } })).flatMap((e) => [e.id, e.clientId]).filter((x): x is string => Boolean(x))]);
const staff = (await prisma.user.findMany({ select: { id: true, name: true, email: true } })).filter((u) => u.id !== board.id).flatMap((u) => [u.id, u.name, u.email]).filter((x): x is string => Boolean(x));
const found = (text: string, own: boolean) => {
  const low = text.toLowerCase().replaceAll(board.name.toLowerCase(), "");
  const out: string[] = [];
  if (low.includes(MARK)) out.push(`marker near ${low.slice(Math.max(0, low.indexOf(MARK) - 30), low.indexOf(MARK) + 10)}`);
  for (const word of text.split(/[\s",:;()[\]{}]+/)) if (ids.has(word)) out.push(`id ${word}`);
  for (const s of staff) if (low.includes(s.toLowerCase())) out.push(`staff ${s}`);
  if (/https?:|\/(entries|residents|apps|roster)\//.test(low)) out.push("a link");
  // An exact day: only the day it was made, and occupancy's month end.
  if (!own && /\d{4}-\d{2}-\d{2}/.test(low)) out.push(`a date ${/\d{4}-\d{2}-\d{2}/.exec(low)![0]}`);
  return out;
};
type Told = { min: number; max: number };
interface Sent { title: string; asOf: string | null; sections: { title: string | null; empty?: string; notes: string[]; tiles: { label: string; cell: { told?: Told } }[]; tables: { key: string; title: string; note?: string; columns: string[]; rows: { label: string; period?: string; cells: { told?: Told }[] }[] }[] }[] }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-"));
const pdfText = (raw: Buffer) => {
  const file = path.join(tmp, `${Math.random()}.pdf`);
  fs.writeFileSync(file, raw);
  try {
    return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
  } catch {
    return null;
  }
};
let small = 0;
let readPdfs = true;
const leaks: string[] = [];
const bare: string[] = [];
const differ: string[] = [];
const words = new Set<string>();
const [y] = lastMonth.split("-");
const ranges = [`from=${addMonths(lastMonth, -11)}&to=${lastMonth}`, `from=${lastMonth}&to=${lastMonth}`, `from=${Number(y) - 1}-01&to=${Number(y) - 1}-12`];
const sites = ["all", site.code, ...list.sites.map((s) => s.code).filter((c) => !c.startsWith("check-"))];
let ran = 0;
for (const report of REPORT_KEYS) {
  for (const range of report === "occupancy" ? [""] : ranges) {
    await Promise.all(sites.map(async (s) => {
      const q = `${report}?${range}&site=${s}`;
      const json = await get(q);
      if (json.status === 400 && /This report is about/.test(json.text)) return; // a report that isn't kept for this kind of site
      if (json.status !== 200) return void leaks.push(`${q} → ${json.status} ${json.text.slice(0, 200)}`);
      ran++;
      const body = JSON.parse(json.text) as Sent;
      leaks.push(...found(JSON.stringify({ ...body, asOf: null }), false).map((x) => `${q}: ${x}`));
      words.add(body.title);
      for (const sec of body.sections) {
        for (const w of [sec.title, sec.empty, ...sec.notes, ...sec.tiles.map((t) => t.label), ...sec.tables.flatMap((t) => [t.title.replace(/, \d{4}$/, ", {year}"), t.note, ...t.columns, ...t.rows.filter((r) => !r.period && !(t.key.startsWith("sites") && !/^Another site/.test(r.label))).map((r) => r.label)])]) if (w) words.add(w);
        for (const [where, cell] of [...sec.tiles.map((t) => [t.label, t.cell] as const), ...sec.tables.flatMap((t) => t.rows.flatMap((r) => r.cells.map((c) => [`${t.title}/${r.label}`, c] as const)))]) {
          if (!cell.told || report === "occupancy") continue; // units, not people
          const { min, max } = cell.told;
          if (min === 0 && max === HIDE_UP_TO) small++;
          // One number: a multiple of 5, and never 0. A few added up: from one multiple of 5 to another, or fewer than one.
          else if (min === max ? min < 5 || min % 5 : min % 5 || (max + (min ? 0 : 1)) % 5 || max - min < HIDE_UP_TO) bare.push(`${q} ${where} ${min}–${max}`);
        }
      }
      if (s !== "all" && s !== site.code) return;
      const csv = await get(`${q}&format=csv`);
      const pdf = await get(`${q}&format=pdf`);
      if (csv.status !== 200 || pdf.status !== 200 || !/csv/.test(csv.type) || pdf.text.slice(0, 5) !== "%PDF-") return void leaks.push(`${q}: downloads ${csv.status}, ${pdf.status}`);
      const printed = pdfText(pdf.raw);
      if (printed === null) readPdfs = false;
      for (const [as, text] of [["CSV", csv.text], ["PDF", printed ?? ""]]) leaks.push(...found(text, true).map((x) => `${q} ${as}: ${x}`));
      // The same rows and figures in both files.
      const figures = body.sections.flatMap((x) => x.tables.flatMap((t) => t.rows.map((r) => r.label))).filter((l) => !/^\d{4}(-(\d{2}|Q\d))?$/.test(l) && !(l.startsWith("Check Hall") && l !== site.name));
      const flat = (x: string) => x.replace(/\s+/g, "");
      for (const l of figures) for (const [as, text] of [["CSV", csv.text], ...(printed ? [["PDF", printed]] : [])]) if (!flat(text).includes(flat(l)) && !(as === "PDF" && flat(l).length > 24)) differ.push(`${q} ${as} lacks ${l}`);
      if ((csv.text.match(/Fewer than 5/g)?.length ?? 0) !== body.sections.flatMap((x) => [...x.tiles.map((t) => t.cell), ...x.tables.flatMap((t) => t.rows.flatMap((r) => r.cells))]).filter((c) => c.told?.max === HIDE_UP_TO && c.told.min === 0).length) differ.push(`${q}: the CSV hides a different number of cells`);
    }));
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
check(ran > sites.length, `every report ran for all sites and each site (${ran} reports)`);
check(!leaks.length, "nothing in them names a resident, a record, a unit, a day, or staff, or links to one (page, CSV and PDF)", leaks.slice(0, 12));
check(readPdfs, "the PDFs' words could be read (pdftotext)");
check(!bare.length, `every count is rounded, and one of ${HIDE_UP_TO} or less is "fewer than 5" (${small} of them)`, bare.slice(0, 12));
const known = new Set<string>(SITE_TEXT);
check(![...words].some((w) => !known.has(w)), `every heading, label and note can be translated (${words.size} of them; frontend/src/lib/reports.ts REPORT_WORDS)`, [...words].filter((w) => !known.has(w)));
check(!differ.length, "the downloads hold what the page shows, hidden the same", differ.slice(0, 12));
for (const bad of ["incidents?from=2025-01-05&to=2025-02", `incidents?groupBy=description`, `incidents?site=${site.code}&unit=1`, "incidents?format=xlsx", "residents", `incidents?site=nowhere`, `incidents?from=${addMonths(lastMonth, 1)}&to=${addMonths(lastMonth, 1)}`, "incidents?from=2025-06&to=2025-01"]) {
  const res = await ask(board, "GET", `/api/summary-reports/${bad}`);
  check(res.status >= 400 && res.status < 500, `asking for ${bad} is refused (${res.status})`, res.text);
}
check((await ask(manager, "GET", "/api/summary-reports")).status === 403, "a Site Manager doesn't have the Reports page");
check((await ask(null, "GET", "/api/summary-reports/incidents")).status === 401, "nor does someone who isn't signed in");

// ── What's counted ───────────────────────────────────────────────────────
interface Page extends Sent { version: string }
const page = async (q: string) => {
  const res = await get(q);
  return res.status === 200 ? (JSON.parse(res.text) as Page) : null;
};
const lastYear = Number(y) - 1;
const newSite = async (name: string) => {
  const s = await prisma.site.create({ data: { code: `check-${name}-${stamp}`, name: `Check ${name} ${stamp}`, siteType: "supportive" } as never });
  made.sites.push(s.id);
  return s;
};
/** Seven people who lived there 400 days and were gone last May. */
const seven = async (s: { id: string }, end: { endKind: string; endReason: string }, opts: { recorded?: boolean; rosterDate?: string | null } = {}) => {
  const out = new Date(`${lastYear}-05-20`), moveInDate = new Date(out.getTime() - 400 * 86_400_000);
  for (let i = 0; i < 7; i++) {
    const p = await prisma.tenant.create({ data: { siteId: s.id, firstName: `F${i}${MARK}`, lastName: `L${MARK}`, movedIn: true, status: "archived", archivedAt: out, moveOutDate: out, moveInDate: opts.rosterDate === null ? null : opts.rosterDate ? new Date(opts.rosterDate) : moveInDate } });
    const st = await prisma.stay.create({ data: { tenantId: p.id, siteId: s.id, unitLabel: `X${i}`, moveInDate, moveOutDate: out, ...end } });
    if (opts.recorded) await prisma.tenantTask.create({ data: { tenantId: p.id, siteId: s.id, stayId: st.id, key: "initial_assessment", label: "x", dueOn: new Date(moveInDate.getTime() + 3 * 86_400_000), status: "cancelled" } as never });
  }
};
const may = `from=${lastYear}-05&to=${lastYear}-05`, year = `from=${lastYear}-01&to=${lastYear}-12`;
const outsOf = (p: Page | null) => p?.sections[0].tiles.find((t) => t.label === "Move-outs")?.cell.told;
const medianOf = (p: Page | null) => (p?.sections[0].tables.find((t) => t.key === "years")?.rows.find((r) => r.label === String(lastYear))?.cells[0] as { days?: number | null } | undefined)?.days;
const isSmall = (x?: Told) => x?.min === 0 && x.max === HIDE_UP_TO;
const about7 = (x?: Told) => Boolean(x && x.min === x.max && (x.min === 5 || x.min === 10));

const [gone, mistakes, undated, later] = [await newSite("gone"), await newSite("mistakes"), await newSite("undated"), await newSite("later")];
await seven(gone, { endKind: "removed", endReason: "Moved out — to family" }, { recorded: true });
await seven(mistakes, { endKind: "removed", endReason: "Duplicate" }, { recorded: true });
await seven(undated, { endKind: "moved_out", endReason: "Eviction" }, { rosterDate: null });
await seven(later, { endKind: "moved_out", endReason: "Eviction" }, { rosterDate: `${lastYear - 1}-01-02` });
forgetSummaryReports();
check(about7(outsOf(await page(`moves?${may}&site=${gone.code}`))), "someone removed from the roster because they moved out counts as a move-out");
check(isSmall(outsOf(await page(`moves?${may}&site=${mistakes.code}`))), "one removed as a duplicate doesn't");
check(medianOf(await page(`length-of-stay?${year}&site=${gone.code}`)) === 400, "a length of stay runs from the recorded move-in");
check(medianOf(await page(`length-of-stay?${year}&site=${undated.code}`)) === null && about7(outsOf(await page(`moves?${may}&site=${undated.code}`))), "without a known move-in date there's a move-out but no length of stay");
check(medianOf(await page(`length-of-stay?${year}&site=${later.code}`)) === null, "nor when the roster's date was put in later and isn't the stay's");

const everyone = await page(`moves?${year}&site=all`);
const months = (p: Page | null) => JSON.stringify([p?.sections[0].tiles, p?.sections[0].tables.filter((t) => t.key === "months")]);
await prisma.site.update({ where: { id: gone.id }, data: { active: false } });
forgetSummaryReports();
const closed = await page(`moves?${year}&site=all`);
check(months(closed) === months(everyone) && closed?.sections[0].tables.some((t) => t.key === "sites" && t.rows.some((r) => r.label === gone.name)), "closing a site changes no total, and its past keeps its row");
await prisma.site.update({ where: { id: gone.id }, data: { active: true, siteType: "shelter" } });
forgetSummaryReports();
const retyped = await page(`moves?${year}&site=all`);
check(months(retyped) === months(everyone) && retyped?.sections[0].tables.some((t) => t.rows.some((r) => /^Another site/.test(r.label))), "nor does making it another kind of site");

const before = (await page(`moves?${may}&site=${undated.code}`))!;
check((await get(`moves?${may}&site=${undated.code}&format=csv&version=${before.version}`)).status === 200, "a download that matches the page is given");
check((await get(`moves?${may}&site=${undated.code}&format=csv&version=${"0".repeat(16)}`)).status === 409, "one whose numbers changed since the page loaded isn't: the page loads again first");

const logged = await prisma.auditEvent.findMany({ where: { actorId: board.id, action: { in: ["reports.viewed", "reports.exported"] } }, select: { action: true, summary: true, changes: true } });
const line = logged.find((l) => l.action === "reports.exported" && l.summary.includes(site.name));
check(logged.some((l) => l.action === "reports.viewed") && line && /"from"/.test(line.changes ?? "") && /"to"/.test(line.changes ?? "") && /"sites"/.test(line.changes ?? ""), `runs and downloads are in the audit log with dates and site (${logged.length} lines)`, line);
}

if (doing("others")) {

// ── What doesn't come through the web app ───────────────────────────────────

const token = `lca_${MARK}${"x".repeat(30)}`;
const { looksLikeAccessToken } = await import("../src/oauth/provider.js");
const prefix = fs.readFileSync(new URL("../src/oauth/provider.ts", import.meta.url), "utf8").match(/ACCESS_PREFIX = "([^"]+)"/)?.[1] ?? "";
const access = prefix + token;
await prisma.oAuthClient.create({ data: { id: `client-${stamp}`, name: "Check", info: "{}" } });
made.clients.push(`client-${stamp}`);
await prisma.oAuthGrant.create({ data: { clientId: `client-${stamp}`, userId: board.id, scope: "read", accessHash: hashKey(access), accessExpiresAt: new Date(Date.now() + 3_600_000), refreshHash: hashKey(`r${token}`), refreshExpiresAt: new Date(Date.now() + 3_600_000) } });
check(looksLikeAccessToken(access), "the made-up Claude connection's token is a real one's shape");
for (const url of ["/mcp", "/api/mcp"]) {
  for (const [method, params] of [["tools/list", {}], ["tools/call", { name: "whoami", arguments: {} }], ["tools/call", { name: "list_residents", arguments: {} }]] as const) {
    const res = await ask(null, "POST", url, { jsonrpc: "2.0", id: 1, method, params }, { authorization: `Bearer ${access}`, accept: "application/json, text/event-stream" });
    check(res.status === 403 && !res.text.toLowerCase().includes(MARK), `Claude, connected as them: ${method} ${"name" in params ? params.name : ""} at ${url} is refused (${res.status})`, res.text);
  }
}
for (const url of ["/api/tenants", "/api/v1/residents"]) check((await ask(null, "GET", url, undefined, { authorization: `Bearer ${access}` })).status >= 400, `their Claude token doesn't open ${url}`);
const viaTools = await callRoute(tenantsRouter, { method: "GET", path: "/" } as never, { user: me }).then(() => "it answered", (err: { status?: number }) => err.status);
check(viaTools === 403, "a route run in-process refuses them", viaTools);

// Notices: named every way there is.
const audiences: Record<string, object> = {
  everyone: { everyone: true }, "their role": { roles: ["board_viewer"] }, "their address": { users: [board.email] }, "their id": { users: [board.id] }, "a group they're in": { groups: [group.id] },
  "a permission a switch gives": { permissions: ["roster.view"] }, "their own permission": { permissions: ["reports.summary"] }, "their site": { everyone: true, sites: [site.id] },
};
for (const [how, to] of Object.entries(audiences)) {
  const { people, unknown } = await resolveAudience(to as never);
  check(!people.some((p) => p.id === board.id) && !unknown.some((u) => u === board.email || u === board.id), `not told when the notice is for ${how}`);
}
await notify({ type: "incident", title: "Check", to: { users: [board.email, admin.email] }, link: "/home" } as never).catch(() => null);
check(!(await prisma.notification.count({ where: { userId: board.id } })), "a new incident's notice makes nothing for them");
await notify({ type: "account", title: "Your account", to: { users: [board.id] }, link: "/reports" } as never);
check((await prisma.notification.count({ where: { userId: board.id } })) === 1, "a notice about their own account does reach them");
const before = await prisma.emailLog.count({ where: { to: board.email, status: "sent" } });
await sendLogged({ to: [board.email], subject: "Check", html: "x", kind: "notification" } as never).catch(() => null);
check((await prisma.emailLog.count({ where: { to: board.email, status: "sent" } })) === before && (await prisma.emailLog.count({ where: { to: board.email, status: "skipped" } })) > 0, "an email typed straight into a form's rule is dropped and logged");

// ── Giving out the role ─────────────────────────────────────────────────────

const change = (by: typeof admin, id: string, body: object) => ask(by, "PATCH", `/api/users/${id}`, body, { origin: base });
await forceEverythingOn(board.id, false);
for (const k of Object.keys(everySwitch)) check((await change(admin, board.id, { [k]: true })).status === 400, `an Admin can't turn on ${k} for them`);
check((await change(admin, board.id, { siteIds: [site.id] })).status === 400, "or put them at a site");
check((await ask(admin, "PUT", `/api/groups/${group.id}/people/${board.id}`, { include: true }, { origin: base })).status === 400, "or in a staff group");
check((await ask(admin, "PUT", `/api/groups/person/${board.id}/forms`, { added: [`built:${form.id}`], hidden: [] }, { origin: base })).status === 400, "or give them a form");
const colleague = await person("Stafffor", "site_staff", { sites: { create: [{ siteId: site.id, approved: true }] } });
for (const p of [colleague, arete]) {
  const byManager = await change(manager, p.id, { roleKey: "board_viewer" });
  const still = await prisma.user.findUniqueOrThrow({ where: { id: p.id }, select: { roleKey: true } });
  // 404 for Arete's people: they aren't a Site Manager's to see.
  check([403, 404].includes(byManager.status) && still.roleKey === p.roleKey, `a Site Manager can't make ${roleFor(p.roleKey).name} a Board Viewer (${byManager.status})`, [byManager.text, still]);
}
const waiting = await person("Waitingfor", "site_staff", { sites: { create: [{ siteId: site.id, approved: false }] } });
const letIn = await ask(manager, "POST", `/api/users/${waiting.id}/approve`, { siteIds: [site.id], roleKey: "board_viewer" }, { origin: base });
const inAs = await prisma.user.findUniqueOrThrow({ where: { id: waiting.id }, select: { roleKey: true, status: true } });
check(letIn.status === 403 && inAs.roleKey === "site_staff", "or make them one while approving a site", [letIn.status, letIn.text, inAs]);
check((await ask(manager, "POST", "/api/users", { email: `new.${MARK}@example.org`, roleKey: "board_viewer", siteIds: [site.id] }, { origin: base })).status === 403, "or invite one");
check(roleFor("board_viewer").key === "board_viewer" && ROLES.filter((r) => r.permissions.includes("reports.summary")).map((r) => r.key).sort().join() === "admin,board_viewer", "only Admins and Board Viewers have the Reports page");

await prisma.user.update({ where: { id: arete.id }, data: { rosterEditor: true, clientInfoAccess: true, calendarEditor: true } });
await prisma.staffGroupMember.create({ data: { userId: arete.id, groupId: group.id, include: true } });
await prisma.personForm.create({ data: { userId: arete.id, formKey: `built:${form.id}`, include: true } });
await prisma.oAuthGrant.create({ data: { clientId: `client-${stamp}`, userId: arete.id, scope: "read", accessHash: hashKey(`a${access}`), accessExpiresAt: new Date(Date.now() + 3_600_000), refreshHash: hashKey(`ra${token}`), refreshExpiresAt: new Date(Date.now() + 3_600_000) } });
await reloadAccess();
const sees = async () => Promise.all(["/api/tenants", `/api/tenants/${resident.id}`, "/api/home", "/api/forms"].map(async (u) => (await ask(arete, "GET", u)).status));
const had = await sees();
check(had[0] === 200 && had[1] === 200, `an Arete Staff account sees the roster (${had.join(", ")})`);
const moved = await change(admin, arete.id, { roleKey: "board_viewer" });
check(moved.status === 200, "an Admin makes them a Board Viewer", moved.text);
const has = await sees();
check(has.every((s) => s === 403), `their next request for the roster, a resident, Home and forms is refused (${has.join(", ")})`);
check((await ask(arete, "GET", "/api/summary-reports")).status === 200, "and the Reports page opens, on the same sign-in");
const left = await prisma.user.findUniqueOrThrow({ where: { id: arete.id }, include: { sites: true, groupOverrides: true } });
const leftovers = { switches: Object.keys(everySwitch).filter((k) => left[k as keyof typeof left]), sites: left.sites.length, groups: left.groupOverrides.length, forms: await prisma.personForm.count({ where: { userId: arete.id } }), claude: await prisma.oAuthGrant.count({ where: { userId: arete.id, revokedAt: null } }) };
check(!leftovers.switches.length && !leftovers.sites && !leftovers.groups && !leftovers.forms && !leftovers.claude, "nothing is left from before: switches, sites, groups, forms, Claude connection", leftovers);
check((await prisma.auditEvent.count({ where: { action: "user.updated", summary: { contains: "taken off" }, actorId: admin.id } })) > 0, "and the audit log says what was taken off");

}

// ── Put back ────────────────────────────────────────────────────────────────

server.close();
await cleanUp();
console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nAll ${passed} checks passed`);
process.exit(failed ? 1 : 0);
