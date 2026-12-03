// Screenshots of every screen, at each device size, light and dark.
//
//   node design/glass-tools/shoot.mjs                       everything
//   node design/glass-tools/shoot.mjs --devices desktop --themes light --only "roster|home"
//   node design/glass-tools/shoot.mjs --set forms           one group: shell, roster, forms, apps, admin, public
//
// Needs the local site running (frontend 5233, backend 4233, DEV_AUTH on).
// Writes glass-shots/<device>-<theme>/<name>.jpg (and <name>__tall.jpg for a
// screen longer than the window), plus glass-shots/report.json with console
// errors and any sideways scrolling found.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVICES, launch, openPage } from "./cdp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]] : acc), []));
const BASE = args.base ?? "http://localhost:5233";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error("Local only: " + BASE); // never the Azure dev site or production
const OUT = resolve(root, args.out ?? "glass-shots");
const devices = (args.devices ?? "desktop,ipad-land,ipad-port,phone").split(",");
const themes = (args.themes ?? "light,dark").split(",");
const only = args.only ? new RegExp(args.only, "i") : null;
const sets = args.set ? args.set.split(",") : null;
const USER = args.user ?? "cmwp8qtm90000bh933if2q4yb"; // Collin (Super Admin) in the local demo list
const port = Number(args.port ?? 9333);

const browser = await launch({ port, profile: resolve(process.env.LOCALAPPDATA ?? root, "glass-shoot-edge-profile-" + port) });
const page = await openPage(browser, { base: BASE });
await page.setDevice("desktop");
await page.signIn(USER);
console.log("form tutorials quieted:", await page.quietTours());

/** Every screen worth a picture: { set, name, path, desktopOnly?, steps? }. */
async function screens() {
  const list = [];
  const add = (set, name, path, extra = {}) => list.push({ set, name, path, ...extra });

  // Shell and everyday screens.
  add("shell", "home", "/home");
  add("shell", "forms", "/forms");
  add("shell", "calendar", "/calendar");
  add("shell", "calendar-month", "/calendar?view=month");
  add("shell", "notifications", "/notifications");
  add("shell", "profile", "/profile");
  add("shell", "help", "/help");
  add("shell", "help-article", "/help/getting-around");
  add("shell", "help-role", "/help/role/admin");
  add("shell", "more", "/more");
  add("shell", "connect-claude", "/connect/claude");

  // Roster.
  add("roster", "roster", "/roster");
  add("roster", "roster-review", "/roster/review");
  add("roster", "roster-attendance", "/roster/attendance");
  add("roster", "roster-activity", "/roster/activity");
  add("roster", "roster-overview", "/roster/overview");
  add("roster", "roster-units", "/roster/units");
  add("roster", "roster-checklist", "/roster/checklist");
  add("roster", "roster-moves", "/roster/moves");
  add("roster", "roster-applicants", "/roster/applicants");
  add("roster", "caseload", "/caseload");
  add("roster", "caseload-tasks", "/caseload/tasks");
  add("roster", "caseload-unassigned", "/caseload/unassigned");
  const tenants = await page.api("/tenants?status=active");
  const tenant = tenants.items?.[0];
  if (tenant) add("roster", "resident", `/tenants/${tenant.id}`);
  const att = await page.api("/attendance?limit=1");
  if (att.items?.[0]) add("roster", "attendance-entry", `/roster/attendance/${att.items[0].id}`);

  // Basic (builder) forms.
  const built = await page.api("/builder/forms");
  for (const f of Array.isArray(built) ? built : []) {
    add("forms", `f-${f.slug}`, `/f/${f.slug}`);
    add("forms", `f-${f.slug}-entries`, `/f/${f.slug}/entries`);
  }
  const first = (Array.isArray(built) ? built : [])[0];
  if (first) {
    add("forms", `f-${first.slug}-share`, `/f/${first.slug}/share`);
    add("forms", `f-${first.slug}-notifications`, `/f/${first.slug}/notifications`, { desktopOnly: true });
    add("forms", `f-${first.slug}-preview`, `/f/${first.slug}/preview`, { desktopOnly: true });
  }

  // Code forms: every page of every form.
  const projects = await page.api("/apps/projects");
  for (const p of Array.isArray(projects) ? projects : []) {
    const detail = await page.api(`/apps/projects/${p.id}`);
    let manifest = { pages: [] };
    try {
      manifest = JSON.parse(detail.files["form.json"]);
    } catch {
      /* listed without pages */
    }
    for (const pg of manifest.pages ?? []) {
      if (pg.hidden) continue;
      add("apps", `app-${p.slug}-${pg.id}`, `/apps/${p.slug}/${pg.id}`, { frame: true });
    }
    add("admin", `admin-app-editor-${p.slug}`, `/admin/apps/${p.id}`, { desktopOnly: true, once: p.slug !== "hot-foods" });
  }

  // Admin.
  for (const [name, path] of [
    ["admin", "/admin"], ["admin-forms", "/admin/forms"], ["admin-external-forms", "/admin/external-forms"], ["admin-builder", "/admin/builder"],
    ["admin-ai", "/admin/ai"], ["admin-notifications", "/admin/notifications"], ["admin-notifications-types", "/admin/notifications/types"],
    ["admin-notifications-templates", "/admin/notifications/templates"], ["admin-notifications-system", "/admin/notifications/system"],
    ["admin-notifications-look", "/admin/notifications/look"], ["admin-notifications-sent", "/admin/notifications/sent"], ["admin-apps", "/admin/apps"],
    ["admin-sites", "/admin/sites"], ["admin-import", "/admin/import"], ["admin-sign-in", "/admin/sign-in"], ["admin-groups", "/admin/groups"],
    ["admin-settings", "/admin/settings"], ["admin-api-keys", "/admin/api-keys"], ["admin-webhooks", "/admin/webhooks"], ["admin-wordpress", "/admin/wordpress"],
    ["admin-devlog", "/admin/devlog"],
  ]) add("admin", name, path, { desktopOnly: true });
  add("admin", "admin-people", "/admin/people");
  if (first) {
    add("admin", "admin-builder-editor", `/admin/builder/${first.id}`, { desktopOnly: true });
    add("admin", "admin-routing-form", `/admin/notifications/forms/${first.id}`, { desktopOnly: true });
  }
  const users = await page.api("/users");
  if (Array.isArray(users) && users[0]) add("admin", "admin-person-records", `/admin/people/${users[0].id}/records`);

  // Signed-out and no-chrome pages are shot by their own pass (publicPass).
  return list.filter((s) => !s.once);
}

const all = await screens();
const wanted = all.filter((s) => (!sets || sets.includes(s.set)) && (!only || only.test(s.name)));
console.log(`${wanted.length} screens × ${devices.length} sizes × ${themes.length} themes`);

const reportFile = resolve(OUT, args.report ?? "report.json"); // --report: one file per run when several run side by side
const report = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, "utf8")) : {};
mkdirSync(OUT, { recursive: true });

for (const device of devices) {
  for (const theme of themes) {
    await page.setDevice(device, { dark: theme === "dark" });
    // One real load per size and theme; after that, screens change the way a click would.
    await page.goto("/home", { settle: 900 });
    const dir = resolve(OUT, `${device}-${theme}`);
    for (const s of wanted) {
      // Admin's desk screens aren't offered on a phone or tablet.
      if (s.desktopOnly && DEVICES[device].kind !== "desktop") continue;
      const key = `${device}-${theme}/${s.name}`;
      try {
        await page.route(s.path, { settle: s.frame ? 900 : 500 });
        if (s.frame) await page.wait(900);
        for (const step of s.steps ?? []) await step(page);
        const where = await page.eval("location.pathname + location.search");
        await page.shot(resolve(dir, `${s.name}.jpg`));
        const tall = await page.tallShot(resolve(dir, `${s.name}__tall.jpg`));
        const sideways = await page.eval(`(() => {
          const out = [];
          const w = innerWidth;
          if (document.documentElement.scrollWidth > w + 1) out.push("page " + document.documentElement.scrollWidth);
          const m = document.querySelector('[data-ui~="main"]');
          if (m && m.scrollWidth > m.clientWidth + 1) out.push("main " + m.scrollWidth + ">" + m.clientWidth);
          return out;
        })()`);
        report[key] = { path: s.path, landed: where, tall, sideways, errors: [...new Set(page.errors)].slice(0, 6) };
        const flags = [where.split("?")[0] !== s.path.split("?")[0] ? `→ ${where}` : "", sideways.length ? `SIDEWAYS ${sideways.join(",")}` : "", page.errors.length ? `${page.errors.length} errors` : ""].filter(Boolean).join("  ");
        console.log(`  ${key}${flags ? "   " + flags : ""}`);
      } catch (e) {
        report[key] = { path: s.path, failed: String(e.message ?? e) };
        console.log(`  ${key}   FAILED ${e.message ?? e}`);
      }
    }
    writeFileSync(reportFile, JSON.stringify(report, null, 1));
  }
}

// Signed-out pages: sign-in, the first-sign-in welcome, a public form, a shared link.
if (!sets || sets.includes("public")) {
  const pub = await openPage(browser, { base: BASE, signedOut: true });
  const publicForm = args["public-form"];
  const shareToken = args["share-token"];
  const appShareToken = args["app-share-token"];
  const list = [
    ["signin", "/signin", null],
    ["welcome", "/welcome", `fetch("/api/auth/dev-newcomer", { method: "POST" }).then(r => r.status)`],
    ...(publicForm ? [["public-form", `/p/${publicForm}`, null]] : []),
    ...(shareToken ? [["shared-form", `/s/${shareToken}`, null]] : []),
    ...(appShareToken ? [["shared-code-form", `/s/${appShareToken}`, null]] : []),
  ].filter(([name]) => !only || only.test(name));
  for (const device of devices) {
    for (const theme of themes) {
      await pub.setDevice(device, { dark: theme === "dark" });
      const dir = resolve(OUT, `${device}-${theme}`);
      for (const [name, path, before] of list) {
        const key = `${device}-${theme}/${name}`;
        try {
          if (before) {
            await pub.goto("/signin");
            await pub.eval(before);
          }
          await pub.goto(path, { settle: 1200 });
          await pub.shot(resolve(dir, `${name}.jpg`));
          const tall = await pub.tallShot(resolve(dir, `${name}__tall.jpg`));
          report[key] = { path, landed: await pub.eval("location.pathname"), tall, errors: [...new Set(pub.errors)].slice(0, 6) };
          console.log(`  ${key}   → ${report[key].landed}`);
        } catch (e) {
          report[key] = { path, failed: String(e.message ?? e) };
          console.log(`  ${key}   FAILED ${e.message ?? e}`);
        }
      }
    }
  }
  writeFileSync(reportFile, JSON.stringify(report, null, 1));
}

await browser.close();
console.log("done →", OUT);
