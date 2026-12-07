/**
 * Checks the form backup's timer runs (services/formBackup.ts runScheduledBackup): a run
 * reads the whole site only when something the backup keeps changed here, or the backup
 * moved on; otherwise it skips. And the scheduler's "already ran today" marks
 * (__schedule) aren't backed up any more. Against a throwaway database and a fake GitHub
 * kept in memory: any other network call fails the check, so nothing leaves this computer.
 *
 *   DATABASE_URL=<throwaway db> npx tsx scripts/backup-skip-check.ts --db <its name>
 *
 * --db must repeat the database's name, on localhost, so this can't be pointed at a real
 * one by accident. The database should be empty: the backup reads every form in it.
 *
 * Exits non-zero on the first failed check.
 */
import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";

// Before anything reads env.ts: a fake repository, and this run's own site name.
const REPO = "fake-owner/backup-skip-check";
Object.assign(process.env, { FORM_BACKUP_REPO: REPO, FORM_BACKUP_TOKEN: "fake-token", FORM_BACKUP_BRANCH: "main", FORM_BACKUP_SITE: "check-site" });

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const url = process.env.DATABASE_URL ?? "";
const dbName = /database=([^;]+)/i.exec(url)?.[1];
if (!dbName || dbName !== arg("db") || !/sqlserver:\/\/(localhost|127\.0\.0\.1)[:;]/i.test(url)) {
  console.error("Refusing: pass --db <name> matching DATABASE_URL's database, on localhost (a throwaway database).");
  process.exit(2);
}

let passed = 0;
function check(cond: unknown, what: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${what}`);
}

// ── A fake GitHub (the Git data API calls formBackup.ts makes), in memory ──

const sha1 = (s: string) => crypto.createHash("sha1").update(s).digest("hex");
const gitBlob = (text: string) => {
  const body = Buffer.from(text, "utf8");
  return crypto.createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex");
};
const fake = {
  blobs: new Map<string, string>(),
  trees: new Map<string, Map<string, string>>(),
  commits: new Map<string, { tree: string; parent: string | null; message: string }>(),
  head: null as string | null,
  calls: 0,
  failNext: 0,
};
function treeOf(files: Map<string, string>) {
  const sha = sha1(JSON.stringify([...files].sort()));
  fake.trees.set(sha, new Map(files));
  return sha;
}
function commitOf(files: Map<string, string>, message: string) {
  const tree = treeOf(files);
  const sha = sha1(`${tree} ${fake.head} ${message} ${fake.commits.size}`);
  fake.commits.set(sha, { tree, parent: fake.head, message });
  return sha;
}
/** What the branch holds now: path → text. */
function repoFiles() {
  const out = new Map<string, string>();
  if (!fake.head) return out;
  for (const [path, sha] of fake.trees.get(fake.commits.get(fake.head)!.tree)!) out.set(path, fake.blobs.get(sha)!);
  return out;
}
/** Another site saving to the backup. */
function pushFromElsewhere(changes: Record<string, string>, message: string) {
  const files = new Map(fake.head ? fake.trees.get(fake.commits.get(fake.head)!.tree)! : []);
  for (const [path, text] of Object.entries(changes)) {
    const sha = gitBlob(text);
    fake.blobs.set(sha, text);
    files.set(path, sha);
  }
  fake.head = commitOf(files, message);
}

const API = `https://api.github.com/repos/${REPO}`;
const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!href.startsWith(API)) throw new Error(`Unexpected network call: ${href}`);
  fake.calls++;
  const method = init?.method ?? "GET";
  const path = href.slice(API.length).replace(/\?.*$/, "");
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  if (fake.failNext > 0) {
    fake.failNext--;
    return reply(500, { message: "fake GitHub is down" });
  }
  let m: RegExpExecArray | null;
  if (method === "GET" && path === "") return reply(200, { permissions: { push: true } });
  if (method === "GET" && path === "/git/ref/heads/main") return fake.head ? reply(200, { object: { sha: fake.head } }) : reply(404, {});
  if (method === "GET" && (m = /^\/git\/commits\/(\w+)$/.exec(path))) return reply(200, { tree: { sha: fake.commits.get(m[1])!.tree } });
  if (method === "GET" && (m = /^\/git\/trees\/(\w+)$/.exec(path))) {
    return reply(200, { tree: [...fake.trees.get(m[1])!].map(([p, sha]) => ({ path: p, type: "blob", sha })), truncated: false });
  }
  if (method === "GET" && (m = /^\/git\/blobs\/(\w+)$/.exec(path))) return reply(200, { content: Buffer.from(fake.blobs.get(m[1])!, "utf8").toString("base64"), encoding: "base64" });
  if (method === "POST" && path === "/git/trees") {
    const files = new Map(fake.trees.get(body.base_tree)!);
    for (const e of body.tree as { path: string; content?: string; sha?: null }[]) {
      if (e.sha === null) files.delete(e.path);
      else {
        const sha = gitBlob(e.content!);
        fake.blobs.set(sha, e.content!);
        files.set(e.path, sha);
      }
    }
    return reply(201, { sha: treeOf(files) });
  }
  if (method === "POST" && path === "/git/commits") {
    const sha = sha1(`${body.tree} ${body.parents[0]} ${body.message} ${fake.commits.size}`);
    fake.commits.set(sha, { tree: body.tree, parent: body.parents[0], message: body.message });
    return reply(201, { sha });
  }
  if (method === "PATCH" && path === "/git/refs/heads/main") {
    if (fake.commits.get(body.sha)!.parent !== fake.head) return reply(422, { message: "not a fast forward" });
    fake.head = body.sha;
    return reply(200, {});
  }
  throw new Error(`Fake GitHub doesn't know ${method} ${path}`);
}) as typeof fetch;

// ── The site ─────────────────────────────────────────────────────────────

const { prisma } = await import("../src/prisma.js");
const { env } = await import("../src/env.js");
const { forgetBackupCheck, runFormBackup, runScheduledBackup } = await import("../src/services/formBackup.js");
const { forgetRosterNames } = await import("../src/services/rosterNames.js");
check(env.formBackup.repo === REPO && env.formBackup.site === "check-site", "talking to the fake repository, as check-site");

// Every query, to see whether a run read the whole site (the full read of published versions is the tell).
const queries: string[] = [];
prisma.$on("query" as never, (e: Prisma.QueryEvent) => queries.push(e.query));
const fullReads = () => queries.filter((q) => /FROM \[dbo\]\.\[BuiltFormVersion\]/.test(q) && /\[BuiltFormVersion\]\.\[schema\]/.test(q)).length;

/** One timer run: did it read the whole site, and did it commit? */
async function tick() {
  const reads = fullReads();
  const head = fake.head;
  const calls = fake.calls;
  const status = await runScheduledBackup();
  return { full: fullReads() > reads, committed: fake.head !== head, calls: fake.calls - calls, status };
}
async function skips(what: string) {
  const t = await tick();
  check(!t.full && !t.committed, `${what}: skipped (no full read, no commit, ${t.calls} GitHub call${t.calls === 1 ? "" : "s"})${t.full || t.committed ? ` — full read: ${t.full}, committed: ${t.committed}` : ""}`);
  return t;
}
async function runsFull(what: string, expect: { commit?: boolean } = {}) {
  const t = await tick();
  check(t.full, `${what}: read the whole site`);
  if (expect.commit !== undefined) check(t.committed === expect.commit, `${what}: ${expect.commit ? "committed" : "nothing to commit"}`);
  return t;
}

const SITE = "sites/check-site";
const basic = (title: string, extra = "") => JSON.stringify({ title, description: extra, fields: [{ id: "q1", type: "text", label: "Question" }] });
const codeFiles = { "form.json": JSON.stringify({ title: "Check code form", collections: { lists: { backup: true }, data: {} } }), "pages/index.tsx": "export default function Page() { return null; }\n" };

async function cleanup() {
  await prisma.formRecord.deleteMany({ where: { form: { slug: { startsWith: "backup-check-" } } } });
  await prisma.builtFormVersion.deleteMany({ where: { form: { slug: { startsWith: "backup-check-" } } } });
  await prisma.builtForm.deleteMany({ where: { slug: { startsWith: "backup-check-" } } });
  await prisma.formLink.deleteMany({ where: { title: { startsWith: "Backup check" } } });
  await prisma.formCategory.deleteMany({ where: { name: { startsWith: "Backup check" } } });
  await prisma.uiComponent.deleteMany({ where: { name: "BackupCheckThing" } });
  await prisma.tenant.deleteMany({ where: { site: { code: "BCK" } } });
  await prisma.site.deleteMany({ where: { code: "BCK" } });
}

try {
  await cleanup();
  check((await prisma.builtForm.count()) === 0, "the database has no other forms");
  const site = await prisma.site.create({ data: { code: "BCK", name: "Backup Check Site" } });
  await prisma.tenant.create({ data: { siteId: site.id, firstName: "Zebulon", lastName: "Quartermaine" } });
  const a = await prisma.builtForm.create({ data: { slug: "backup-check-a", title: "Backup check A", status: "published", draftSchema: basic("A"), liveSchema: basic("A"), liveVersion: 1, createdByName: "check" } });
  await prisma.builtFormVersion.create({ data: { formId: a.id, version: 1, schema: basic("A"), publishedByName: "check" } });
  const b = await prisma.builtForm.create({ data: { slug: "backup-check-b", title: "Backup check B", draftSchema: basic("B"), createdByName: "check" } });
  const c = await prisma.builtForm.create({
    data: { slug: "backup-check-c", title: "Backup check C", kind: "code", status: "published", draftSchema: JSON.stringify({ files: codeFiles }), liveSchema: JSON.stringify({ files: codeFiles, build: {} }), liveVersion: 1, createdByName: "check" },
  });
  const rec = (collection: string, docId: string, data: unknown) => prisma.formRecord.create({ data: { formId: c.id, collection, docId, data: JSON.stringify(data) } });
  const routing = await rec("__routing", "rules", { to: ["office"] });
  const schedule = await rec("__schedule", "nightly", { day: "2026-12-06", at: "2026-12-06T23:00:00.000Z" });
  const lists = await rec("lists", "options", ["one", "two"]);
  await rec("data", "row1", { note: "the form's own data" });
  const cat = await prisma.formCategory.create({ data: { name: "Backup check category" } });
  const card = await prisma.formLink.create({ data: { categoryId: cat.id, title: "Backup check card", url: "/f/backup-check-a" } });
  const comp = await prisma.uiComponent.create({ data: { name: "BackupCheckThing", title: "Thing", description: "A check component", category: "Helpers", files: JSON.stringify({ "index.tsx": "export const Thing = 1;\n" }), createdByName: "check" } });

  // The backup as it was: README, and an old __schedule mark this site saved before.
  pushFromElsewhere({ "README.md": "old\n", [`${SITE}/forms/code/backup-check-c/collections/__schedule.json`]: "[]\n" }, "start");

  // ── First run, then nothing changed ──
  let t = await runsFull("first run", { commit: true });
  let files = repoFiles();
  check(files.has("basic/backup-check-a/form.json") && files.has("code/backup-check-c/form.json") && files.has("components/BackupCheckThing/component.json"), "forms and the component are in the backup");
  check(files.has(`${SITE}/forms/code/backup-check-c/collections/__routing.json`) && files.has(`${SITE}/forms/code/backup-check-c/collections/lists.json`), "routing and the backed-up list are in it");
  check(!files.has(`${SITE}/forms/code/backup-check-c/collections/__schedule.json`), "__schedule marks aren't, and the old one was removed");
  check(!files.has(`${SITE}/forms/code/backup-check-c/collections/data.json`), "the form's own data isn't");
  check(t.status.lastFullCheckAt !== null && t.status.lastError === null, "status: last full check set, no error");
  const fullAt = t.status.lastFullCheckAt;

  t = await skips("nothing changed");
  check(t.calls === 1, "a skipped run asks GitHub one thing (the branch's head)");
  check(t.status.lastFullCheckAt === fullAt && t.status.lastCheckedAt !== fullAt, "status: checked again, last full check unchanged");

  // ── Changes the backup doesn't keep: still skipped ──
  await prisma.formRecord.update({ where: { id: schedule.id }, data: { data: JSON.stringify({ day: "2026-12-07", at: "2026-12-07T23:00:00.000Z" }) } });
  await skips("the scheduler marked a run (__schedule)");
  await rec("data", "row2", { note: "more of the form's own data" });
  await skips("the form saved its own data");

  // ── Changes it keeps: a full run, and a commit ──
  await prisma.builtForm.update({ where: { id: a.id }, data: { draftSchema: basic("A", "Ask Wilhelmina Fairweather"), revision: { increment: 1 } } });
  await runsFull("a draft save", { commit: true });
  check(repoFiles().get("basic/backup-check-a/form.json")!.includes("Wilhelmina Fairweather"), "the saved draft is in the backup");
  await skips("nothing changed since");

  await prisma.builtFormVersion.create({ data: { formId: a.id, version: 2, schema: basic("A v2"), publishedByName: "check" } });
  await runsFull("a new published version", { commit: true });
  check(repoFiles().has(`${SITE}/forms/basic/backup-check-a/versions/v2.json`), "v2 is in the backup");

  await prisma.formRecord.update({ where: { id: routing.id }, data: { data: JSON.stringify({ to: ["office", "manager"] }) } });
  await runsFull("routing changed", { commit: true });
  check(repoFiles().get(`${SITE}/forms/code/backup-check-c/collections/__routing.json`)!.includes("manager"), "the new routing is in the backup");

  await prisma.formRecord.update({ where: { id: lists.id }, data: { data: JSON.stringify(["one", "two", "three"]) } });
  await runsFull("a backed-up list changed", { commit: true });

  await prisma.formLink.update({ where: { id: card.id }, data: { title: "Backup check card, renamed" } });
  await runsFull("a catalog card renamed", { commit: true });
  check(repoFiles().get(`${SITE}/catalog.json`)!.includes("renamed"), "the catalog in the backup has it");

  await prisma.uiComponent.update({ where: { id: comp.id }, data: { files: JSON.stringify({ "index.tsx": "export const Thing = 2;\n" }) } });
  await runsFull("a component changed", { commit: true });

  await prisma.builtForm.delete({ where: { id: b.id } });
  t = await runsFull("a form deleted", { commit: true });
  // As before: the shared copy stays (another site may have it) until an admin removes it; this site's files go.
  check(![...repoFiles().keys()].some((p) => p.startsWith(`${SITE}/forms/basic/backup-check-b/`)), "this site's files for it are gone from the backup");
  check(t.status.forms.some((f) => f.key === "basic/backup-check-b" && f.state === "only_backup"), "and it shows as only in the backup");
  await skips("nothing changed since");

  // A new resident named in form A's definition: A is held, and its copy (which names her) comes out.
  await prisma.tenant.create({ data: { siteId: site.id, firstName: "Wilhelmina", lastName: "Fairweather" } });
  forgetRosterNames(); // the five-minute cache; on a server the next run after it expires sees her
  t = await runsFull("a resident added", { commit: true });
  check(t.status.forms.some((f) => f.key === "basic/backup-check-a" && f.state === "held"), "form A is held now");
  check(![...repoFiles().keys()].some((p) => p.startsWith("basic/backup-check-a/")), "and its copy naming her is out of the backup");
  await skips("nothing changed since");

  // ── The backup moved on: another site saved form C ──
  pushFromElsewhere({ "code/backup-check-c/form.json": JSON.stringify({ title: "C, edited on another site" }) }, "other-site: backup-check-c");
  t = await runsFull("another site saved to the backup", { commit: false });
  check(t.status.forms.some((f) => f.key === "code/backup-check-c" && f.state === "behind"), "form C needs sync here");
  t = await skips("nothing changed since");
  check(t.status.forms.some((f) => f.key === "code/backup-check-c" && f.state === "behind"), "and still shows it");

  // ── Always a full run ──
  forgetBackupCheck();
  await runsFull("after forgetBackupCheck (the test-site reset)", { commit: false });
  const reads = fullReads();
  await runFormBackup({ by: "check" });
  check(fullReads() > reads, "Back up now reads the whole site even when nothing changed");
  await skips("the timer after that");

  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60 * 60_000 + 1000;
  try {
    await runsFull("six hours on", { commit: false });
  } finally {
    Date.now = realNow;
  }

  // ── GitHub fails: the next runs read everything until one succeeds ──
  fake.failNext = 2;
  t = await tick();
  check(t.status.lastError !== null && !t.committed, "GitHub down: the run fails and says so");
  await runsFull("the run after a failure", { commit: false });
  t = await skips("and the one after that");
  check(t.status.lastError === null, "status: no error any more");

  // Someone changes a form while nothing else does: picked up on the next run.
  await prisma.builtForm.update({ where: { id: c.id }, data: { title: "Backup check C, renamed", revision: { increment: 1 } } });
  await runsFull("a form renamed", { commit: true });

  console.log(`\nAll ${passed} checks passed.`);
} finally {
  await cleanup();
  await prisma.$disconnect();
}
