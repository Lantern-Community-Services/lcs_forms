/**
 * Checks formsSharedByLink (services/shareLinks.ts), which the share-link lists
 * (GET /api/share/mine/forms and /all/forms) use: it must name exactly the forms
 * the old way did (every non-archived form read in full, sharedByLinkIn on its live
 * and draft schemas), keep up as forms change, and not read schemas again for
 * forms that haven't changed. Straight against a throwaway database:
 *
 *   DATABASE_URL=<throwaway db> npx tsx scripts/share-list-check.ts --db <its name>
 *
 * --db must repeat the database's name, on localhost, so this can't be pointed at
 * a real one by accident. It makes forms ("share-list-check-" slugs) and removes
 * them again at the end.
 *
 * Exits non-zero on the first failed check.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "../src/prisma.js";
import { formsSharedByLink, sharedByLinkIn } from "../src/services/shareLinks.js";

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

// Every query, so a check can see whether schemas were read.
const queries: string[] = [];
prisma.$on("query" as never, (e: Prisma.QueryEvent) => queries.push(e.query));
const schemaReads = () => queries.filter((q) => /FROM \[dbo\]\.\[BuiltForm\]/.test(q) && /\[liveSchema\]|\[draftSchema\]/.test(q)).length;

const PREFIX = "share-list-check-";

/** The old way: every non-archived form, read in full, by title. */
async function oldWay() {
  const forms = await prisma.builtForm.findMany({ where: { status: { not: "archived" } }, orderBy: { title: "asc" } });
  return forms
    .map((f) => ({ id: f.id, live: sharedByLinkIn(f, f.liveSchema), draft: sharedByLinkIn(f, f.draftSchema) }))
    .filter((f) => f.live || f.draft);
}

async function same(what: string) {
  const expected = await oldWay();
  const got = (await formsSharedByLink()).map(({ form, live, draft }) => ({ id: form.id, live, draft }));
  const key = (rows: { id: string; live: boolean; draft: boolean }[]) =>
    JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id)));
  check(key(got) === key(expected), `${what}: same forms and flags as reading every form (${got.length} shared)`);
}

const basic = (mode: string | null) => JSON.stringify({ title: "x", fields: [], settings: mode ? { access: { mode } } : {} });
const code = (shareLink: boolean) =>
  JSON.stringify({ files: { "form.json": JSON.stringify({ title: "x", ...(shareLink ? { shareLink: true } : {}) }), "pages/index.tsx": "x".repeat(50_000) } });

async function make(slug: string, data: { kind?: string; status: string; draftSchema: string; liveSchema?: string | null }) {
  return prisma.builtForm.create({ data: { slug: PREFIX + slug, title: `Share list check ${slug}`, createdByName: "share-list-check", ...data } });
}

async function cleanup() {
  await prisma.builtForm.deleteMany({ where: { slug: { startsWith: PREFIX } } });
}

try {
  await cleanup();
  const a = await make("basic-link", { status: "published", draftSchema: basic("link"), liveSchema: basic("link") });
  const b = await make("basic-closed", { status: "published", draftSchema: basic(null), liveSchema: basic(null) });
  const c = await make("basic-draft-link", { status: "draft", draftSchema: basic("link"), liveSchema: null });
  const d = await make("code-link", { kind: "code", status: "published", draftSchema: code(true), liveSchema: code(true) });
  const e = await make("code-plain", { kind: "code", status: "published", draftSchema: code(false), liveSchema: code(false) });
  await make("basic-archived", { status: "archived", draftSchema: basic("link"), liveSchema: basic("link") });
  await make("code-broken", { kind: "code", status: "published", draftSchema: "{not json", liveSchema: "{not json" });

  await same("first call");
  const got = await formsSharedByLink();
  const ids = got.map((f) => f.form.id);
  check(ids.includes(a.id) && ids.includes(c.id) && ids.includes(d.id), "names the basic link form, the draft-only one and the code form with shareLink");
  check(!ids.includes(b.id) && !ids.includes(e.id), "leaves out forms not shared by link");
  check(got.find((f) => f.form.id === c.id)?.live === false && got.find((f) => f.form.id === c.id)?.draft === true, "draft-only form: draft, not live");
  check(got.every((f, i) => i === 0 || got[i - 1].form.title.localeCompare(f.form.title) <= 0), "in title order");
  check(got.every((f) => typeof f.form.liveSchema === "string" || f.form.liveSchema === null), "returns whole rows");

  // Nothing changed: no schemas read apart from the shared forms' rows.
  const before = schemaReads();
  await formsSharedByLink();
  check(schemaReads() - before === 1, "second call reads schemas once (the shared forms' rows), not every form's");

  // A draft save turns sharing on: picked up on the next call.
  await prisma.builtForm.update({ where: { id: b.id }, data: { draftSchema: basic("link"), revision: { increment: 1 } } });
  await same("after a draft save turns sharing on");
  check((await formsSharedByLink()).find((f) => f.form.id === b.id)?.draft === true, "the changed form is in, as a draft");

  // A publish turns it off for the code form.
  await prisma.builtForm.update({ where: { id: d.id }, data: { draftSchema: code(false), liveSchema: code(false), liveVersion: { increment: 1 } } });
  await same("after a publish turns sharing off");
  check(!(await formsSharedByLink()).some((f) => f.form.id === d.id), "the code form is out");

  // Archiving drops it; un-archiving brings it back.
  await prisma.builtForm.update({ where: { id: a.id }, data: { status: "archived" } });
  await same("after archiving");
  check(!(await formsSharedByLink()).some((f) => f.form.id === a.id), "the archived form is out");
  await prisma.builtForm.update({ where: { id: a.id }, data: { status: "published" } });
  await same("after un-archiving");

  // Deleted forms drop out too.
  await prisma.builtForm.delete({ where: { id: c.id } });
  await same("after a delete");

  console.log(`\nAll ${passed} checks passed.`);
} finally {
  await cleanup();
  await prisma.$disconnect();
}
