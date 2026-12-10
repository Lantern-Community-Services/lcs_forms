/**
 * Checks for a notification email's link (/notifications/:id, routes/notifications.ts): it has to
 * keep opening the page after the notification is deleted or cleared, and for someone the email
 * was forwarded to. Over HTTP against a running local backend and its throwaway database:
 *
 *   DATABASE_URL=<throwaway db> npx tsx scripts/notification-links-check.ts --db <its name> --base http://localhost:4236
 *
 * The backend must run with DEV_AUTH=true on the same database (and, as always locally,
 * FORM_BACKUP_REPO / FORM_BACKUP_TOKEN blank). --db must repeat the database's name, on
 * localhost, so this can't be pointed at a real one by accident: it makes people (invented
 * names) with notifications and removes them again at the end.
 *
 * Exits non-zero on the first failed check.
 */
import { prisma } from "../src/prisma.js";
import { appBaseUrl } from "../src/env.js";
import { openUrl } from "../src/services/notifications.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const BASE = (arg("base") ?? "http://localhost:4236").replace(/\/$/, "");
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

/** A signed-in browser: keeps its cookies. */
class Person {
  cookies = new Map<string, string>();
  id = "";
  constructor(public label: string) {}
  async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const at = pair.indexOf("=");
      const value = pair.slice(at + 1);
      if (value) this.cookies.set(pair.slice(0, at), value);
      else this.cookies.delete(pair.slice(0, at));
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  }
}

const RUN = Date.now().toString(36);
const made: string[] = [];

async function person(label: string) {
  const u = await prisma.user.create({ data: { name: `Linkcheck ${label}`, email: `linkcheck.${label.toLowerCase()}.${RUN}@example.org`, roleKey: "site_staff", status: "active" } });
  made.push(u.id);
  const p = new Person(label);
  p.id = u.id;
  const r = await p.call("POST", "/auth/dev-login", { userId: u.id });
  check(r.status === 200, `${label} signs in (dev)`);
  return p;
}

const told = (who: Person, link: string | null, extra: Record<string, unknown> = {}) =>
  prisma.notification.create({
    data: { userId: who.id, type: "forms.message", title: `Link check ${RUN}`, body: "Words only its owner reads.", link, source: "form:link-check", sourceLabel: "Link check", emailStatus: "sent", emailDetail: JSON.stringify({ whatToDo: "Read it.", fields: [{ label: "Answer", value: "Private" }] }), ...extra },
  });

const PAGE = `/apps/link-check/incident?id=${RUN}`;
const listed = async (p: Person) => ((await p.call("GET", "/notifications?limit=100")).body.items as { id: string }[]).map((n) => n.id);

async function main() {
  const avery = await person("Avery");
  const blake = await person("Blake");
  const casey = await person("Casey");

  // ── The email's own link names the page ──
  check(openUrl("abc", PAGE) === `${appBaseUrl}/notifications/abc?to=${encodeURIComponent(PAGE)}`, "an email's link names its page (?to=)");
  check(openUrl("abc", null) === `${appBaseUrl}/notifications/abc`, "a notification with no page has a plain link");

  // ── Whose it is, and a forwarded email ──
  const n1 = await told(avery, PAGE);
  let r = await avery.call("GET", `/notifications/${n1.id}`);
  check(r.status === 200 && r.body.id === n1.id && r.body.link === PAGE && r.body.body, "its owner opens it, words and all");
  r = await blake.call("GET", `/notifications/${n1.id}`);
  check(r.status === 200 && r.body.forwarded === true && r.body.link === PAGE, "someone it was forwarded to gets where it points");
  check(Object.keys(r.body).sort().join() === "forwarded,link", "and nothing else: no title, no words");

  // ── Told about the same thing themselves: their own is the one opened ──
  await told(casey, PAGE, { createdAt: new Date(Date.now() - 60_000) });
  const caseys = await told(casey, PAGE);
  r = await casey.call("GET", `/notifications/${n1.id}`);
  check(r.status === 200 && r.body.id === caseys.id && !("forwarded" in r.body), "someone told about it too gets their own (newest) notification");
  r = await casey.call("POST", `/notifications/${r.body.id}/read`, { read: true });
  check(r.status === 200 && (await prisma.notification.findUnique({ where: { id: caseys.id } }))?.readAt, "which they can mark read");
  check(!(await prisma.notification.findUnique({ where: { id: n1.id } }))?.readAt, "the owner's stays unread");

  // ── Not theirs to change ──
  check((await blake.call("POST", `/notifications/${n1.id}/read`, { read: true })).status === 404, "someone else can't mark it read");
  check((await blake.call("DELETE", `/notifications/${n1.id}`)).status === 404, "or delete it");

  // ── Clear read: off the list, the link still works ──
  const unread = await told(avery, `${PAGE}&other=1`);
  check((await avery.call("POST", `/notifications/${n1.id}/read`, { read: true })).status === 200, "the owner reads it");
  r = await avery.call("DELETE", "/notifications/read");
  check(r.status === 200 && r.body.count === 1, "Clear read takes the one read notification");
  const ids = await listed(avery);
  check(!ids.includes(n1.id) && ids.includes(unread.id), "it's off their list; the unread one stays");
  const kept = await prisma.notification.findUnique({ where: { id: n1.id } });
  check(kept && kept.inApp === false && kept.link === PAGE, "the row stays, off the list, with where it points");
  check(kept.body === null && kept.emailDetail === null, "without its words or its email's answers");
  r = await avery.call("GET", `/notifications/${n1.id}`);
  check(r.status === 200 && r.body.link === PAGE, "the owner's email link still opens the page");
  r = await blake.call("GET", `/notifications/${n1.id}`);
  check(r.status === 200 && r.body.forwarded === true && r.body.link === PAGE, "and so does a forwarded copy");
  check((await avery.call("DELETE", "/notifications/read")).body.count === 0, "Clear read again finds nothing");

  // ── Delete one: the same, and an email still waiting isn't sent ──
  const waiting = await told(avery, `${PAGE}&waiting=1`, { emailStatus: "digest" });
  const before = (await avery.call("GET", "/notifications/unread")).body.unread;
  check((await avery.call("DELETE", `/notifications/${waiting.id}`)).status === 200, "the owner deletes an unread one");
  const gone = await prisma.notification.findUnique({ where: { id: waiting.id } });
  check(gone && gone.inApp === false && gone.emailStatus === "skipped", "it's off the list and out of the daily summary");
  check((await avery.call("GET", "/notifications/unread")).body.unread === before - 1, "and no longer counted as unread");
  check((await avery.call("DELETE", `/notifications/${waiting.id}`)).status === 404, "deleting it twice is a 404");
  check((await prisma.notification.findUnique({ where: { id: unread.id } }))?.inApp === true, "the others are untouched");

  // ── Nothing to give away ──
  check((await blake.call("GET", "/notifications/nothing-here")).status === 404, "an id that was never a notification is a 404");
  const noPage = await told(avery, null);
  check((await blake.call("GET", `/notifications/${noPage.id}`)).status === 404, "someone else's with no page is a 404");
  const elsewhere = await told(avery, "//example.org/x");
  check((await blake.call("GET", `/notifications/${elsewhere.id}`)).status === 404, "and so is one pointing off this site");
  check((await new Person("nobody").call("GET", `/notifications/${n1.id}`)).status === 401, "signed out: 401");
}

async function cleanUp() {
  // Their notifications go with them (onDelete: Cascade).
  for (const id of made) await prisma.user.delete({ where: { id } }).catch(() => undefined);
}

main()
  .then(async () => {
    await cleanUp();
    console.log(`\n${passed} checks passed.`);
  })
  .catch(async (err) => {
    await cleanUp();
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
