// The things a plain visit doesn't show: popups, menus, the launcher, the
// command menu, a tour, the offline bar, and a form filled in and sent.
//
//   node design/glass-tools/flows.mjs [--devices desktop,ipad-land,ipad-port,phone] [--themes light,dark] [--only palette,laundry]
//
// Local site only. The form it fills in is the Laundry Assistance Log, with a
// made-up resident; the entry stays in the local test database.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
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
const only = args.only ? args.only.split(",") : null;
const USER = args.user ?? "cmwp8qtm90000bh933if2q4yb";
const PUBLIC_FORM = args["public-form"] ?? "glass-test-public";
const SHARE_TOKEN = args["share-token"] ?? "";
const port = Number(args.port ?? 9337);

const browser = await launch({ port, profile: resolve(process.env.LOCALAPPDATA ?? root, "glass-shoot-edge-profile-" + port) });
const page = await openPage(browser, { base: BASE });
const guest = await openPage(browser, { base: BASE, signedOut: true });
await page.setDevice("desktop");
await page.signIn(USER);
console.log("form tutorials quieted:", await page.quietTours());

const log = [];
const logFile = resolve(OUT, args.log ?? "flows.json");
const tenants = await page.api("/tenants?status=active");
const tenant = tenants.items?.find((t) => t.site?.code) ?? tenants.items?.[0];

/** Set a native <select> by its option's words (or the first real option), the way React hears it. */
const selectIn = (p, target, option) =>
  p.eval(`(() => {
    const want = ${JSON.stringify(option ?? "")}.toLowerCase();
    const label = [...document.querySelectorAll("label")].find((l) => (l.innerText || "").trim().toLowerCase().startsWith(${JSON.stringify(target.toLowerCase())}));
    const sel = (label && ((label.htmlFor && document.getElementById(label.htmlFor)) || label.parentElement.querySelector("select"))) || null;
    if (!sel || sel.tagName !== "SELECT") return "no select for " + ${JSON.stringify(target)};
    const opt = [...sel.options].find((o) => o.value && (!want || o.text.toLowerCase().includes(want)));
    if (!opt) return "no option";
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, opt.value);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return "picked " + opt.text;
  })()`);

async function shot(p, dir, name) {
  await p.wait(350);
  await p.shot(resolve(dir, `${name}.jpg`));
}
const esc = (p) => p.key("Escape", "Escape", 27);

const flows = {
  // ── Shell ────────────────────────────────────────────────────────────────
  async palette(p, dir, d) {
    if (d.kind !== "desktop") return "desktop only";
    await p.route("/home");
    await p.click('[data-tour="nav-search"] button[aria-keyshortcuts]');
    await shot(p, dir, "x-palette");
    await p.type("han");
    await p.wait(900);
    await shot(p, dir, "x-palette-results");
    await esc(p);
  },
  async sidebar(p, dir, d) {
    if (d.kind !== "desktop") return "desktop only";
    await p.route("/roster");
    await p.click("text:Collapse");
    await p.wait(500);
    await shot(p, dir, "x-sidebar-collapsed");
    await p.click('[title="Expand"]');
    await p.wait(400);
  },
  async customize(p, dir, d) {
    if (d.kind === "phone") return "no dashboard on a phone";
    await p.route("/home");
    if (!(await p.click("text:Customize", { optional: true }))) return "no Customize";
    await p.wait(700);
    await shot(p, dir, "x-home-customize");
    (await p.click("text:Done", { optional: true })) || (await p.click("text:Cancel", { optional: true }));
  },
  async launcher(p, dir, d) {
    if (d.kind === "desktop") return "touch only";
    await p.route("/home");
    await p.click('[data-tour="dock-all"]');
    await p.wait(700);
    await shot(p, dir, "x-launcher");
    await p.click("text:Edit pins", { optional: true });
    await shot(p, dir, "x-launcher-edit");
    await p.click("text:Done", { optional: true });
    await p.click('[aria-label="Close"]', { optional: true });
    await p.wait(400);
    await p.click('[data-tour="dock-account"]');
    await p.wait(400);
    await shot(p, dir, "x-account-menu");
    await p.click('[data-tour="dock-account"]', { optional: true });
  },
  async offline(p, dir, d) {
    if (d.kind === "desktop") return "touch only";
    await p.route("/roster");
    await p.offline(true);
    await p.wait(1500);
    await shot(p, dir, "x-offline");
    await p.offline(false);
    await p.wait(800);
  },
  // ── Keyboard focus: tab through a few controls and look for the ring ─────
  async focus(p, dir, d) {
    if (d.kind !== "desktop") return "desktop only";
    const ring = () => p.eval(`(() => { const e = document.activeElement; if (!e || e === document.body) return "nothing focused"; const s = getComputedStyle(e); return (e.innerText || e.getAttribute("aria-label") || e.tagName).trim().slice(0, 30) + " → outline " + s.outlineStyle + " " + s.outlineWidth + " " + s.outlineColor + (s.boxShadow !== "none" ? " + shadow" : ""); })()`);
    const seen = [];
    await p.route("/roster");
    for (let i = 0; i < 6; i++) {
      await p.key("Tab", "Tab", 9);
      seen.push(await ring());
    }
    await shot(p, dir, "x-focus-sidebar");
    for (let i = 0; i < 14; i++) await p.key("Tab", "Tab", 9);
    seen.push(await ring());
    await shot(p, dir, "x-focus-page");
    await p.route("/f/laundry-assistance-log");
    await p.click("text:Start a new one", { optional: true });
    const first = await p.locate('[data-field="amount"] input');
    if (first) await p.clickAt(first.x, first.y);
    await p.key("Tab", "Tab", 9);
    seen.push(await ring());
    await shot(p, dir, "x-focus-form");
    return seen.filter((x, i, all) => all.indexOf(x) === i).slice(0, 8).join(" | ");
  },
  // ── The status pill: opened, offline, viewing as someone, locked to a form ──
  async status(p, dir) {
    const pill = '[data-ui="status-pill"] .status-pill-main';
    const out = [];
    const call = (method, body) =>
      p.eval(`(() => { const m = /(?:^|;\s*)lcs_csrf=([a-f0-9]{64})/.exec(document.cookie); return fetch("/api/auth/view-as", { method: ${JSON.stringify(method)}, headers: { "content-type": "application/json", ...(m ? { "X-CSRF-Token": m[1] } : {}) }${body ? `, body: JSON.stringify(${JSON.stringify(body)})` : ""} }).then((r) => r.status); })()`);
    await p.route("/roster");
    if (await p.click(pill, { optional: true })) {
      await p.wait(500);
      await shot(p, dir, "x-status-open");
      await esc(p);
    } else out.push("no pill");
    // Offline: the pill turns amber and says so.
    await p.offline(true);
    await p.wait(1600);
    await shot(p, dir, "x-status-offline");
    if (await p.click(pill, { optional: true })) {
      await p.wait(500);
      await shot(p, dir, "x-status-offline-open");
      await esc(p);
    }
    await p.offline(false);
    await p.wait(1200);
    // Viewing as someone (an admin's tool): the pill carries Stop.
    const people = await p.api("/auth/view-as/people?q=a").catch(() => null);
    const who = Array.isArray(people) ? people[0] : null;
    if (who) {
      out.push("view as → " + (await call("POST", { userId: who.id, act: false })));
      await p.goto("/home", { settle: 900 });
      await shot(p, dir, "x-status-viewing-as");
      if (await p.click(pill, { optional: true })) {
        await p.wait(500);
        await shot(p, dir, "x-status-viewing-as-open");
        await esc(p);
      }
      out.push("stop → " + (await call("DELETE")));
      await p.goto("/home", { settle: 900 });
    } else out.push("no one to view as");
    // Locked to a form: no sidebar or dock, so the pill floats at the top with the way back on it.
    await p.goto("/f/laundry-assistance-log", { settle: 900 });
    if (await p.click('[aria-label^="Hide"]', { optional: true })) {
      await p.wait(900);
      await shot(p, dir, "x-status-locked");
      (await p.click(".status-pill-quick", { optional: true })) || out.push("no Show button on the pill");
      await p.wait(700);
      await shot(p, dir, "x-status-unlocked");
    } else out.push("no Hide link");
    return out.join("; ") || "ok";
  },
  // ── Popups ───────────────────────────────────────────────────────────────
  async dialogs(p, dir, d) {
    await p.route("/roster");
    if ((await p.click("text:Add resident", { optional: true })) || (await p.click("text:Add", { optional: true }))) {
      await p.wait(500);
      await shot(p, dir, "x-add-resident");
      await esc(p);
    }
    if (await p.click("text:All my sites", { optional: true })) {
      await p.wait(400);
      await shot(p, dir, "x-site-picker");
      await esc(p);
      await p.clickAt(d.width - 6, 6);
    }
    if (await p.click("text:Export", { optional: true })) {
      await p.wait(400);
      await shot(p, dir, "x-export-menu");
      await esc(p);
    }
    await p.route("/roster/attendance");
    if (await p.click("text:Take attendance", { optional: true })) {
      await p.wait(600);
      await shot(p, dir, "x-take-attendance");
      await esc(p);
    }
    await p.route("/calendar");
    if ((await p.click("text:New event", { optional: true })) || (await p.click('[data-tour="calendar-new"]', { optional: true }))) {
      await p.wait(700);
      await shot(p, dir, "x-event-editor");
      await esc(p);
      await p.click("text:Discard", { optional: true });
    }
    if (tenant) {
      await p.route(`/tenants/${tenant.id}`);
      if (await p.click("text:Remove", { optional: true })) {
        await p.wait(500);
        await shot(p, dir, "x-remove-resident");
        await esc(p);
      }
      if (await p.click("text:Edit", { optional: true })) {
        await p.wait(500);
        await shot(p, dir, "x-resident-edit");
        (await p.click("text:Cancel", { optional: true })) || (await esc(p));
      }
    }
    await p.route("/f/this-form-does-not-exist");
    await p.wait(600);
    await shot(p, dir, "x-form-missing");
  },
  async tour(p, dir) {
    await p.route("/profile");
    if (!(await p.click("text:Take the tour", { optional: true }))) return "no tour button";
    await p.wait(1800);
    await shot(p, dir, "x-tour");
    (await p.click("text:Skip", { optional: true })) || (await p.click('[aria-label="Close the tour"]', { optional: true })) || (await esc(p));
    await p.wait(500);
    await p.click("text:End the tour", { optional: true });
  },
  async toast(p, dir) {
    await p.route("/profile");
    if (!(await p.click("text:Show form tutorials again", { optional: true })) && !(await p.click("text:Reset", { optional: true }))) return "no reset button";
    await p.wait(900);
    await shot(p, dir, "x-toast");
    // That button brought every form's tutorial back; put them away again.
    await p.quietTours();
  },
  // ── A basic form, filled in and sent ─────────────────────────────────────
  async laundry(p, dir, d) {
    await p.goto("/f/laundry-assistance-log", { settle: 900 });
    await p.click("text:Start a new one", { optional: true });
    await p.click('[data-tour="form-next"]');
    await p.wait(600);
    await shot(p, dir, "flow-laundry-1-needs-answers");
    await p.tallShot(resolve(dir, "flow-laundry-1-needs-answers__tall.jpg"));
    const picked = await selectIn(p, "site", tenant?.site?.name);
    await p.wait(900);
    // The resident question: a search box that lists the site's residents.
    const who = await p.locate('[data-field="tenant"] input');
    if (who) {
      await p.clickAt(who.x, who.y);
      await p.type((tenant?.displayName ?? "a").split(" ")[0].slice(0, 4));
      await p.wait(900);
      await p.click('[data-field="tenant"] [role="option"], [data-field="tenant"] li button, [data-field="tenant"] li', { optional: true });
    }
    const amount = await p.locate('[data-field="amount"] input');
    if (amount) {
      await p.clickAt(amount.x, amount.y);
      await p.type("12.50");
    }
    const notes = await p.locate('[data-field="notes"] textarea');
    if (notes) {
      await p.clickAt(notes.x, notes.y);
      await p.type("Two loads, detergent provided. (A test entry for the design check.)");
    }
    await shot(p, dir, "flow-laundry-2-filled");
    await p.click('[data-tour="form-next"]');
    await p.wait(900);
    await shot(p, dir, "flow-laundry-3-sign");
    const pad = await p.locate('[data-field="tenant_signature"] canvas');
    if (pad) await p.scribble(pad, { w: Math.min(220, pad.w * 0.6), h: 36 });
    await shot(p, dir, "flow-laundry-4-signed");
    await p.click('[data-tour="form-submit"]');
    await p.idle({ settle: 900 });
    await p.wait(900);
    await shot(p, dir, "flow-laundry-5-sent");
    const done = await p.eval(`document.body.innerText.includes("laundry assistance is recorded") || document.body.innerText.includes("Saved on this device")`);
    await p.route("/f/laundry-assistance-log/entries");
    await p.wait(700);
    await shot(p, dir, "flow-laundry-6-entries");
    const entries = await p.api("/builder/fill/laundry-assistance-log/entries?limit=1").catch(() => null);
    const row = (await p.locate('a[href*="/f/laundry-assistance-log/entries/"]')) ?? (await p.locate("tbody tr td:nth-child(2)"));
    if (row) {
      await p.clickAt(row.x, row.y);
      await p.idle({ settle: 700 });
      await shot(p, dir, "flow-laundry-7-entry");
      await p.tallShot(resolve(dir, "flow-laundry-7-entry__tall.jpg"));
    }
    return `site: ${picked}; sent: ${done}; entry opened: ${Boolean(row)}`;
  },
  // ── The public page and a shared link, signed out ────────────────────────
  async public(_p, dir, d, dark) {
    await guest.setDevice(d.name, { dark });
    const out = [];
    for (const [name, path] of [["public-form", `/p/${PUBLIC_FORM}`], ...(SHARE_TOKEN ? [["shared-form", `/s/${SHARE_TOKEN}`]] : [])]) {
      await guest.goto(path, { settle: 1000 });
      await shot(guest, dir, name);
      await guest.tallShot(resolve(dir, `${name}__tall.jpg`));
      await guest.click('[data-tour="form-next"]');
      await shot(guest, dir, `${name}-2-needs-answers`);
      for (const [sel, text] of [['[data-field="your_name"] input', "Avery"], ['[data-field="email"] input', "avery@example.org"]]) {
        const at = await guest.locate(sel);
        if (at) {
          await guest.clickAt(at.x, at.y);
          await guest.type(text);
        }
      }
      const last = await guest.eval(`(() => { const i = document.querySelectorAll('[data-field="your_name"] input'); if (i.length < 2) return null; i[1].scrollIntoView({block:"center"}); const r = i[1].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (last) {
        await guest.clickAt(last.x, last.y);
        await guest.type("Tester");
      }
      await guest.click("text:A tour", { optional: true });
      await guest.click("text:A call back", { optional: true });
      await shot(guest, dir, `${name}-3-filled`);
      await guest.click('[data-tour="form-next"]');
      await guest.wait(600);
      await shot(guest, dir, `${name}-4-step-2`);
      await guest.click('[data-tour="form-next"]');
      await guest.wait(600);
      await guest.click('[data-field="consent"] input, [data-field="consent"] [role="checkbox"], [data-field="consent"] label', { optional: true });
      const pad = await guest.locate('[data-field="signature"] canvas');
      if (pad) await guest.scribble(pad, { w: Math.min(200, pad.w * 0.6), h: 30 });
      await shot(guest, dir, `${name}-5-sign`);
      await guest.click('[data-tour="form-submit"]');
      await guest.idle({ settle: 900 });
      await guest.wait(700);
      await shot(guest, dir, `${name}-6-sent`);
      out.push(`${name}: ${await guest.eval(`document.body.innerText.includes("only a test")`)}`);
    }
    return out.join("; ");
  },
};

mkdirSync(OUT, { recursive: true });
for (const device of devices) {
  for (const theme of themes) {
    const d = { name: device, ...DEVICES[device] };
    await page.setDevice(device, { dark: theme === "dark" });
    await page.goto("/home", { settle: 900 });
    const dir = resolve(OUT, `${device}-${theme}`);
    for (const [name, run] of Object.entries(flows)) {
      if (only && !only.includes(name)) continue;
      try {
        const note = await run(page, dir, d, theme === "dark");
        log.push({ device, theme, flow: name, ok: true, note: note ?? "" });
        console.log(`  ${device}-${theme}/${name}${note ? "   " + note : ""}`);
      } catch (e) {
        log.push({ device, theme, flow: name, ok: false, note: String(e.message ?? e) });
        console.log(`  ${device}-${theme}/${name}   FAILED ${e.message ?? e}`);
        try {
          await page.shot(resolve(dir, `x-FAILED-${name}.jpg`));
          await page.key("Escape", "Escape", 27);
        } catch {
          /* keep going */
        }
      }
    }
    writeFileSync(logFile, JSON.stringify(log, null, 1));
  }
}
await browser.close();
console.log("done →", OUT);
