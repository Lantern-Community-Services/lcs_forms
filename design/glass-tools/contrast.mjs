// Text contrast on what is really painted. For each screen it saves a PNG and
// the box, colour and size of every piece of text on it; contrast.py then reads
// the pixels behind each piece (glass over a colour field can't be worked out
// from CSS alone) and lists anything under WCAG AA.
//
//   node design/glass-tools/contrast.mjs [--base http://localhost:5235] [--devices …] [--themes …]
//   python design/glass-tools/contrast.py glass-shots/contrast
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, openPage } from "./cdp.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]] : acc), []));
const BASE = args.base ?? "http://localhost:5233";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error("Local only: " + BASE); // never the Azure dev site or production
const OUT = resolve(root, "glass-shots/contrast");
const devices = (args.devices ?? "desktop,ipad-port,phone").split(",");
const themes = (args.themes ?? "light,dark").split(",");
const USER = args.user ?? "cmwp8qtm90000bh933if2q4yb";

const browser = await launch({ port: Number(args.port ?? 9338), profile: resolve(process.env.LOCALAPPDATA ?? root, "glass-shoot-edge-profile-contrast") });
const page = await openPage(browser, { base: BASE });
await page.setDevice("desktop");
await page.signIn(USER);
console.log("form tutorials quieted:", await page.quietTours());
const tenants = await page.api("/tenants?status=active");
const tenant = tenants.items?.[0];

const SCREENS = [
  ["home", "/home"], ["forms", "/forms"], ["roster", "/roster"], ["roster-review", "/roster/review"], ["roster-attendance", "/roster/attendance"],
  ["roster-overview", "/roster/overview"], ["roster-activity", "/roster/activity"], ["roster-units", "/roster/units"], ["roster-applicants", "/roster/applicants"],
  ["caseload", "/caseload"], ["resident", tenant ? `/tenants/${tenant.id}` : "/roster"], ["calendar", "/calendar"], ["calendar-month", "/calendar?view=month"],
  ["notifications", "/notifications"], ["profile", "/profile"], ["help", "/help"], ["help-article", "/help/getting-around"],
  ["f-rent-collection", "/f/rent-collection"], ["f-unit-inspection", "/f/unit-inspection"], ["f-laundry-entries", "/f/laundry-assistance-log/entries"],
  ["app-hot-foods-record", "/apps/hot-foods/record"], ["app-hot-foods-settings", "/apps/hot-foods/settings"], ["app-events-overview", "/apps/events/overview"],
  ["app-events-new", "/apps/events/new"], ["app-shelter-incidents-incidents", "/apps/shelter-incidents/incidents"], ["app-shelter-incidents-report", "/apps/shelter-incidents/report"],
  ["app-wellness-new", "/apps/wellness-assessments/new"], ["app-petty-cash-dashboard", "/apps/petty-cash/dashboard"], ["app-incentives-record", "/apps/incentives/record"],
  ["admin-forms", "/admin/forms"], ["admin-people", "/admin/people"], ["admin-settings", "/admin/settings"], ["admin-apps", "/admin/apps"], ["admin-notifications", "/admin/notifications"],
];

// Every element that directly holds text, with its box and its computed colour.
const TEXTS = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const text = n.nodeValue.trim();
    const el = n.parentElement;
    if (text.length < 2 || !el || seen.has(el)) continue;
    seen.add(el);
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 4 || r.height < 6 || r.right < 0 || r.bottom < 0 || r.left > W || r.top > H) continue;
    // Opacity an ancestor applies (a disabled button, a faded row).
    let alpha = 1;
    let disabled = false;
    for (let a = el; a; a = a.parentElement) {
      alpha *= Number(getComputedStyle(a).opacity);
      if (a.matches?.(":disabled, [aria-disabled=true]")) disabled = true;
    }
    out.push({ x: r.left, y: r.top, w: r.width, h: r.height, color: s.color, size: parseFloat(s.fontSize), weight: Number(s.fontWeight) || 400, alpha, disabled, placeholder: false, text: text.slice(0, 50), cls: (el.className?.baseVal ?? el.className ?? "").toString().slice(0, 90) });
  }
  return out;
})()`;

for (const device of devices) {
  for (const theme of themes) {
    await page.setDevice(device, { dark: theme === "dark" });
    await page.goto("/home", { settle: 900 });
    const dir = resolve(OUT, `${device}-${theme}`);
    mkdirSync(dir, { recursive: true });
    for (const [name, path] of SCREENS) {
      try {
        await page.route(path, { settle: 600 });
        const frame = path.startsWith("/apps/");
        if (frame) await page.wait(1000);
        let texts = await page.eval(TEXTS);
        if (frame) {
          try {
            const { box } = await page.appFrame();
            const inner = await page.frameEval(TEXTS);
            texts = texts.concat(inner.map((t) => ({ ...t, x: t.x + box.x, y: t.y + box.y, inFrame: true })));
          } catch {
            /* the frame's text goes unchecked */
          }
        }
        await page.shot(resolve(dir, `${name}.png`));
        writeFileSync(resolve(dir, `${name}.json`), JSON.stringify(texts));
        console.log(`  ${device}-${theme}/${name}  ${texts.length} pieces of text`);
      } catch (e) {
        console.log(`  ${device}-${theme}/${name}  FAILED ${e.message}`);
      }
    }
  }
}
await browser.close();
