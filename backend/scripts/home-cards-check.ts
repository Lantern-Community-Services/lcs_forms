/**
 * Checks code forms' cards on the home dashboard (apps/home.ts, GET /api/home/apps):
 *   - with ?partial=1 quick forms answer at once, slow ones are named in `waiting` and join when ready;
 *   - what's kept is shown at once after a minute, while the form is asked again behind it;
 *   - without partial (an older copy of the site) the answer is whole and up to date;
 *   - access is checked before anything kept is used, and someone whose sites or role changed
 *     (or who's seen through View as) is never shown what was kept from before;
 *   - a form that fails is left out, and not asked again straight away;
 *   - two tabs asking together run a form once;
 *   - a run reads each thing once, but always sees its own writes (runtime.ts readOnce);
 *   - dashboards never take every sandbox worker: a save goes first (sandbox.ts BACKGROUND_MAX).
 *
 *   DATABASE_URL=<a throwaway database> npx tsx scripts/home-cards-check.ts --throwaway=<that database's name>
 *
 * It makes its own site, people and forms. Takes about 20 seconds. Stops at the first failed check, exiting non-zero.
 */
const throwaway = process.argv.find((a) => a.startsWith("--throwaway="))?.slice("--throwaway=".length);
if (!throwaway) {
  console.error("This writes test people and forms: run it against a throwaway database, naming it with --throwaway=<database>.");
  process.exit(1);
}
const { prisma } = await import("../src/prisma.js");
const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("SELECT DB_NAME() AS db");
if (db !== throwaway) {
  console.error(`DATABASE_URL reaches "${db}", not "${throwaway}". Nothing was written.`);
  process.exit(1);
}
const { currentUserById } = await import("../src/auth/middleware.js");
const { createProject, publishProject } = await import("../src/apps/service.js");
const { starterProject } = await import("../src/apps/project.js");
const { appHomeCards } = await import("../src/apps/home.js");
const { readOnce } = await import("../src/apps/runtime.js");
const { runInSandbox } = await import("../src/apps/sandbox.js");
type User = NonNullable<Awaited<ReturnType<typeof currentUserById>>>;

let passed = 0;
function check(cond: unknown, what: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${what}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const realNow = Date.now.bind(Date);
/** Move the clock on, for how old an answer is (timers keep their own time). */
let ahead = 0;
Date.now = () => realNow() + ahead;
const timed = async <T>(p: Promise<T>) => {
  const t = performance.now();
  const value = await p;
  return { value, ms: performance.now() - t };
};

// ── 1. Workers: a save never waits for dashboards ───────────────────────────

const slowCall = (ms: number, background: boolean) =>
  runInSandbox({ bundle: "", call: `JSON.parse(__hostCall("x", "null")); globalThis.__out = JSON.stringify({ ok: true, value: 1 });`, background, onHost: async () => (await sleep(ms), 1) });
await Promise.all(Array.from({ length: 4 }, () => slowCall(10, false))); // the workers are started
const t0 = performance.now();
const ends: number[] = [];
const cards = Array.from({ length: 6 }, () => slowCall(700, true).then(() => ends.push(performance.now() - t0)));
await sleep(50);
const save = await timed(slowCall(10, false));
check(save.ms < 350, `with 6 forms' cards running or queued, a save starts at once (${Math.round(save.ms)} ms)`);
await Promise.all(cards);
check(ends[2] < 1300 && ends[3] >= 1300, `the cards go three at a time (${ends.map((x) => Math.round(x)).join(", ")} ms)`);
const [a, b, c, d] = await Promise.all(Array.from({ length: 4 }, () => timed(slowCall(500, false))));
check([a, b, c, d].every((x) => x.ms < 900), "and afterwards all four are free again");

// ── 2. One run reads each thing once ────────────────────────────────────────

let asked: string[] = [];
const once = readOnce(async (name, args) => (asked.push(name), `${name}:${JSON.stringify(args)}:${asked.length}`));
const first = await once("collections.get", { name: "settings", id: "funds" });
check((await once("collections.get", { name: "settings", id: "funds" })) === first && asked.length === 1, "the same read twice is one trip");
await once("collections.get", { name: "settings", id: "team" });
check(asked.length === 2, "a different one isn't mistaken for it");
await once("collections.put", { name: "settings", id: "funds", data: 1 });
check((await once("collections.get", { name: "settings", id: "funds" })) !== first, "a write starts it over");
asked = [];

// ── Forms and people ────────────────────────────────────────────────────────

const stamp = realNow().toString(36);
const actor = { id: null, name: "Home cards check" };
const site = await prisma.site.create({ data: { code: `hc-a-${stamp}`, name: `Ashgrove Hall ${stamp}`, siteType: "supportive" } });
const other = await prisma.site.create({ data: { code: `hc-b-${stamp}`, name: `Brindle House ${stamp}`, siteType: "supportive" } });
const person = async (name: string, roleKey: string) =>
  (await prisma.user.create({
    data: { name, email: `${name.toLowerCase()}.${stamp}@example.org`, roleKey, status: "active", sites: { create: [{ siteId: site.id, approved: true }] } },
  })).id;
const as = async (id: string): Promise<User> => (await currentUserById(id))!;

/** A form whose home action is `body`. It counts its runs in the "runs" collection. */
const makeForm = async (title: string, body: string, roles?: string[]) => {
  const files = starterProject(`${title} ${stamp}`);
  const manifest = JSON.parse(files["form.json"]);
  manifest.home = { action: "home", ...(roles ? { roles } : {}) };
  manifest.server = "server/index.ts";
  files["form.json"] = JSON.stringify(manifest);
  files["server/index.ts"] = `import { defineServer } from "@lcs/server";
export default defineServer({ actions: { home(_a: any, ctx: any) {
  const id = ctx.user.id;
  const n = (ctx.db.collections.get("runs", id)?.data?.n ?? 0) + 1;
  ctx.db.collections.put("runs", id, { n });
  const said = ctx.db.collections.get("settings", "says")?.data;
  ${body}
} } });`;
  return publishProject((await createProject({ title: `${title} ${stamp}`, files }, actor)).id, actor);
};
const say = (formId: string, data: unknown) =>
  prisma.formRecord.upsert({
    where: { formId_collection_docId: { formId, collection: "settings", docId: "says" } },
    create: { formId, collection: "settings", docId: "says", data: JSON.stringify(data) },
    update: { data: JSON.stringify(data) },
  });
const runs = async (formId: string, userId: string) => {
  const row = await prisma.formRecord.findUnique({ where: { formId_collection_docId: { formId, collection: "runs", docId: userId } } });
  return row ? (JSON.parse(row.data).n as number) : 0;
};
const quick = await makeForm("Quick", `if (said && said.fail) throw new Error("broken");
  return { tiles: [{ label: "Open", value: said ? said.value : 1 }], attention: [{ title: "Sites " + (ctx.user.siteIds || []).length }] };`);
const slow = await makeForm("Slow", `const until = Date.now() + 1500; while (Date.now() < until) {} return { tiles: [{ label: "Slow", value: 7 }] };`);
const broken = await makeForm("Broken", `throw new Error("always broken");`);
const managers = await makeForm("Managers", `return { tiles: [{ label: "For managers", value: 3 }] };`, ["site_manager"]);

const mona = await person("Mona", "site_manager");
const sam = await person("Sam", "site_staff");
type Answer = Awaited<ReturnType<typeof appHomeCards>>;
const value = (r: Answer, slug: string) => r.tiles.find((t) => t.form === slug)?.value;
const settle = async (user: User) => {
  for (let i = 0; i < 40; i++) {
    const r = await appHomeCards(user, { partial: true });
    if (r.again === null) return r;
    check(r.again >= 500 && r.again <= 2000, `asked to come back in ${r.again} ms`);
    await sleep(r.again);
  }
  throw new Error("It never settled.");
};

// ── 3. Cards join as they're ready ──────────────────────────────────────────

await appHomeCards(await as(sam)); // the forms are read and parsed once, as on a server that's been up a while
const m = await as(mona);
const start = await timed(appHomeCards(m, { partial: true }));
check(start.ms < 900, `the first answer doesn't wait for the slow form (${Math.round(start.ms)} ms)`);
check(value(start.value, quick.slug) === "1", "a quick form's card is in it");
check(start.value.waiting.includes(slow.slug) && start.value.forms.some((f) => f.slug === slow.slug), "the slow one is named as on its way");
check(start.value.again !== null, "and it says when to ask again");
const all = await settle(m);
check(value(all, slow.slug) === "7" && !all.waiting.length, "then the slow one's card joins, and there's no more to wait for");
check(!all.forms.some((f) => f.slug === broken.slug), "a broken form is left out");
check(value(all, managers.slug) === "3", "a manager gets the managers' form");

// ── 4. Kept, then refreshed behind ──────────────────────────────────────────

await say(quick.id, { value: 5 });
const before = await runs(quick.id, mona);
const brokenBefore = await runs(broken.id, mona);
const again = await timed(appHomeCards(m, { partial: true }));
check(value(again.value, quick.slug) === "1" && again.value.again === null && (await runs(quick.id, mona)) === before, "within a minute the same answer is used, nothing runs");
check((await runs(broken.id, mona)) === brokenBefore, "nor is the broken form asked again and again");
ahead += 61_000;
const stale = await timed(appHomeCards(m, { partial: true }));
check(stale.ms < 300 && value(stale.value, quick.slug) === "1" && value(stale.value, slow.slug) === "7" && !stale.value.waiting.length, `after a minute what's kept is shown at once, the slow form's too (${Math.round(stale.ms)} ms)`);
check(stale.value.again !== null, "while they're asked again");
const fresh = await settle(m);
check(value(fresh, quick.slug) === "5", "and the new count takes its place");

// ── 5. An older copy of the site: one whole answer ──────────────────────────

await say(quick.id, { value: 6 });
ahead += 61_000;
const whole = await timed(appHomeCards(m));
check(value(whole.value, quick.slug) === "6" && value(whole.value, slow.slug) === "7" && whole.value.again === null && !whole.value.waiting.length, `without ?partial everything is waited for and up to date (${Math.round(whole.ms)} ms)`);

// ── 6. Two tabs at once run a form once ─────────────────────────────────────

ahead += 61_000;
const n = await runs(slow.id, mona);
await Promise.all([appHomeCards(m), appHomeCards(m), appHomeCards(m, { partial: true })]);
check((await runs(slow.id, mona)) === n + 1, "three requests together ran the slow form once");

// ── 7. Access first, and nothing kept from who they were ────────────────────

const title = (r: Answer) => r.attention.find((x) => x.id.startsWith(`app:${quick.slug}:`))?.title;
check(title(await settle(m)) === "Sites 1", "Mona's card is about her one site");
ahead += 61_000;
await prisma.user.update({ where: { id: mona }, data: { sites: { create: [{ siteId: other.id, approved: true }] } } });
const moved = await as(mona);
check(moved.siteIds?.length === 2, "Mona is given another site");
const movedAnswer = await appHomeCards(moved, { partial: true });
check(title(movedAnswer) !== "Sites 1", "she isn't shown the card kept from before");
check(title(await settle(moved)) === "Sites 2", "but a new one");
const demoted: User = { ...moved, roleKey: "site_staff" };
check(!(await settle(demoted)).forms.some((f) => f.slug === managers.slug), "no longer a manager: the managers' card is gone");
const through = (act: boolean): User => ({ ...moved, viewAs: { userId: sam, name: "Sam", email: "sam@example.org", permissions: [], act } });
const acting = await appHomeCards(through(true), { partial: true });
check(acting.waiting.includes(slow.slug), "seen through View as, her cards are worked out separately");
await settle(through(true));
// These forms count their runs, which only looking doesn't allow: they fail, rather than showing what was kept for her.
check(!(await settle(through(false))).tiles.length, "and separately again for someone only looking");
await prisma.builtForm.update({ where: { id: quick.id }, data: { status: "archived" } });
check(!(await appHomeCards(moved, { partial: true })).forms.some((f) => f.slug === quick.slug), "a form taken down is gone at once, whatever was kept");
await prisma.builtForm.update({ where: { id: quick.id }, data: { status: "published" } });

// ── 8. A form that starts failing ───────────────────────────────────────────

await say(quick.id, { fail: true });
ahead += 61_000;
await appHomeCards(moved, { partial: true });
check(!(await settle(moved)).forms.some((f) => f.slug === quick.slug), "a form that starts failing drops out rather than showing an old count");
await say(quick.id, { value: 9 });
ahead += 61_000;
await appHomeCards(moved, { partial: true });
check(value(await settle(moved), quick.slug) === "9", "and is back once it works");

// ── Clean up ────────────────────────────────────────────────────────────────

const formIds = [quick, slow, broken, managers].map((f) => f.id);
await prisma.builtForm.deleteMany({ where: { id: { in: formIds } } });
await prisma.user.deleteMany({ where: { id: { in: [mona, sam] } } });
await prisma.site.deleteMany({ where: { id: { in: [site.id, other.id] } } });
await prisma.$disconnect();
console.log(`\nAll ${passed} checks passed.`);
process.exit(0);
