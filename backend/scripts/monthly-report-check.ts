/**
 * Checks monthly summary reports (services/emailReports.ts): a report that goes on a day of the
 * month covers last calendar month by when entries happened, links to the form's page for that
 * month (and, split by site, that site), can be just the link, and goes once a month — no more.
 * Weekly reports still parse and behave as before.
 *
 *   DATABASE_URL=<throwaway db> npx tsx scripts/monthly-report-check.ts --db <its name>
 *
 * --db must repeat the database's name, on localhost, so this can't be pointed at a real one by
 * accident. Nothing is emailed: mail is switched off for the run (emails are logged as skipped).
 *
 * Exits non-zero on the first failed check.
 */

// Before anything reads env.ts: no mail, and a fixed site address for the links.
Object.assign(process.env, { MAIL_FROM: "", APP_BASE_URL: "https://forms.example.test" });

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

const { prisma } = await import("../src/prisma.js");
const { buildReport, checkReports, periodOf, reportSchema, runDueReports } = await import("../src/services/emailReports.js");
const { mailConfigured } = await import("../src/services/mailer.js");

let passed = 0;
function check(cond: unknown, what: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${what}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${what}`);
}

check(!mailConfigured(), "mail is off for this run");

const stamp = Date.now().toString(36);
const siteA = await prisma.site.create({ data: { code: `mr-a-${stamp}`, name: `Amberly Hall ${stamp}`, siteType: "supportive" } });
const siteB = await prisma.site.create({ data: { code: `mr-b-${stamp}`, name: `Birchmont Hall ${stamp}`, siteType: "supportive" } });
await prisma.site.create({ data: { code: `mr-c-${stamp}`, name: `Cobble Shelter ${stamp}`, siteType: "shelter" } });

const files = {
  "form.json": JSON.stringify({
    title: "Monthly check",
    pages: [
      { id: "entries", label: "Entries", file: "pages/entries.tsx" },
      { id: "entry", label: "Entry", file: "pages/entry.tsx", hidden: true },
      { id: "reports", label: "Reports", file: "pages/reports.tsx" },
    ],
  }),
  "pages/entries.tsx": "export default function P() { return null; }",
  "pages/entry.tsx": "export default function P() { return null; }",
  "pages/reports.tsx": "export default function P() { return null; }",
};
const form = await prisma.builtForm.create({
  data: { kind: "code", slug: `monthly-check-${stamp}`, title: "Monthly check", status: "published", draftSchema: JSON.stringify({ files }), liveSchema: JSON.stringify({ files }), liveVersion: 1, createdByName: "check" },
});
const basic = await prisma.builtForm.create({ data: { slug: `monthly-basic-${stamp}`, title: "Basic", draftSchema: JSON.stringify({ title: "Basic", fields: [] }), createdByName: "check" } });

// New York times: Nov 1 00:30 and Nov 30 23:30 are November; Oct 31 23:30 and Dec 1 00:10 aren't.
const entry = (siteId: string, occurredAt: string, extra: { createdAt?: string; status?: string } = {}) =>
  prisma.formEntry.create({
    data: { formId: form.id, siteId, data: "{}", occurredAt: new Date(occurredAt), createdAt: new Date(extra.createdAt ?? occurredAt), status: extra.status ?? "active", createdByName: "check", formVersion: 1 },
  });
await entry(siteA.id, "2026-11-01T04:30:00Z"); // Nov 1, 00:30 New York
await entry(siteA.id, "2026-11-15T17:00:00Z");
await entry(siteA.id, "2026-12-01T04:30:00Z"); // Nov 30, 23:30 New York
await entry(siteA.id, "2026-11-01T03:30:00Z"); // Oct 31, 23:30 New York: October
await entry(siteA.id, "2026-12-01T05:10:00Z"); // Dec 1, 00:10 New York: December
await entry(siteA.id, "2026-11-10T17:00:00Z", { status: "voided" });
await entry(siteB.id, "2026-11-20T17:00:00Z", { createdAt: "2026-12-02T15:00:00Z" }); // recorded offline, uploaded in December

const DEC1 = new Date("2026-12-01T13:00:00Z"); // Dec 1, 8:00 New York
const to = [{ kind: "person" as const, email: "check@lanterncommunity.org" }];

// ── The period ──
const p = periodOf({ every: "month" }, DEC1);
check(p.label === "November 2026" && p.fromDay === "2026-11-01" && p.toDay === "2026-11-30", `Dec 1 covers November (${p.label}, ${p.fromDay} – ${p.toDay})`);
const jan = periodOf({ every: "month" }, new Date("2027-01-01T13:00:00Z"));
check(jan.label === "December 2026" && jan.toDay === "2026-12-31", "Jan 1 covers last December (across the year)");
const mar = periodOf({ every: "month" }, new Date("2026-03-05T13:00:00Z"));
check(mar.fromDay === "2026-02-01" && mar.toDay === "2026-02-28", "March covers all of February");

// ── Old weekly reports still parse ──
const weekly = reportSchema.parse({ id: "w", name: "Weekly", day: 1, hour: 8, to });
check(weekly.every === "week" && !weekly.linkOnly && weekly.page === undefined, "a weekly report saved before monthly ones parses as weekly");

// ── Link-only, every site ──
const monthly = reportSchema.parse({ id: "m", name: "Hot Foods monthly report", every: "month", monthDay: 1, hour: 8, page: "reports", linkOnly: true, to });
const all = await buildReport(form, monthly, DEC1);
check(all.emails.length === 1, "one email for every site");
const e = all.emails[0];
check(e.entries === 4, `it counts November's entries by when they happened (4, got ${e.entries}): not October's, December's, voided, but the one uploaded in December`);
check(e.subject === "Hot Foods monthly report - All Sites - November 2026", `the subject names the month (${e.subject})`);
check(!e.withAnswers && !/<table[^>]*>[\s\S]*Entries in/i.test(e.html), "no answers in a link-only email");
check(e.html.includes("The November 2026 report is ready."), "it says the month's report is ready");
check(!/Entries (submitted )?in /.test(e.html), "no count in a link-only email");
check(e.html.includes(`https://forms.example.test/apps/${form.slug}/reports?from=2026-11-01&amp;to=2026-11-30`) || e.html.includes(`https://forms.example.test/apps/${form.slug}/reports?from=2026-11-01&to=2026-11-30`), "the button opens Reports on Nov 1 – 30");
check(e.html.includes("Open the November report"), "the button says which month");

// ── Per site: only sites with entries, each linking to its own site ──
const perSite = await buildReport(form, { ...monthly, split: "site" }, DEC1);
const sites = perSite.emails.map((x) => x.site).sort();
check(sites.length === 2 && sites[0] === siteA.name && sites[1] === siteB.name, `one per site with entries, none for the empty one (${sites.join(", ")})`);
const a = perSite.emails.find((x) => x.site === siteA.name)!;
check(a.entries === 3 && a.html.includes(`site=${siteA.code}`), "a site's email counts its own entries and links to its own site");
const withEmpty = await buildReport(form, { ...monthly, split: "site", includeEmpty: true }, DEC1);
check(withEmpty.emails.length === 3, "includeEmpty sends the empty site's too");

// ── Monthly with a count (not link-only) ──
const counted = await buildReport(form, { ...monthly, linkOnly: false, split: "site" }, DEC1);
check(counted.emails.find((x) => x.site === siteA.name)!.html.includes("Entries in November 2026: 3"), "a monthly report with a count says how many that month");

// ── Checks on saving ──
let refused = "";
await checkReports(form, [{ ...monthly, page: "nope" }]).catch((err: Error) => (refused = err.message));
check(/no page "nope"/.test(refused), "a page the form doesn't have is refused");
refused = "";
await checkReports(basic, [{ ...monthly }]).catch((err: Error) => (refused = err.message));
check(/only a code form/.test(refused), "a basic form's report can't open a page");
check((await checkReports(form, [monthly])).length === 1, "a good monthly report passes");

// ── The schedule: once on the 1st, not again until next month ──
await prisma.formRecord.create({
  data: { formId: form.id, collection: "email", docId: "reports", data: JSON.stringify({ reports: [{ ...monthly, lastSentAt: null, scheduledFrom: "2026-11-15T00:00:00.000Z" }], revision: 1 }), updatedByName: "check" },
});
const sentFor = async () => (await prisma.emailLog.count({ where: { formId: form.id, kind: "report" } }));
check((await runDueReports(new Date("2026-11-30T13:05:00Z"))) === 0, "nothing on Nov 30");
check((await runDueReports(new Date("2026-12-01T12:55:00Z"))) === 0, "nothing at 7:55 on Dec 1");
check((await runDueReports(new Date("2026-12-01T13:05:00Z"))) === 1, "it goes at 8:05 on Dec 1");
check((await sentFor()) === 1, "one email logged (skipped: mail is off)");
check((await runDueReports(new Date("2026-12-01T13:10:00Z"))) === 0, "not twice on Dec 1");
check((await runDueReports(new Date("2026-12-08T13:05:00Z"))) === 0, "not again a week later");
check((await runDueReports(new Date("2027-01-01T13:05:00Z"))) === 1, "again on Jan 1");

// ── Tidy up ──
await prisma.emailLog.deleteMany({ where: { formId: form.id } });
await prisma.formRecord.deleteMany({ where: { formId: { in: [form.id, basic.id] } } });
await prisma.formEntry.deleteMany({ where: { formId: form.id } });
await prisma.builtForm.deleteMany({ where: { id: { in: [form.id, basic.id] } } });
await prisma.site.deleteMany({ where: { code: { endsWith: stamp } } });
await prisma.$disconnect();
console.log(`\nAll ${passed} checks passed.`);
