// Each code form's main flow, run through its real page (inside the form's
// frame) with clicks, typing and a drawn signature, with a picture at every step.
//
//   node design/glass-tools/appflows.mjs [--base http://localhost:5235] [--devices desktop,ipad-port] [--themes light] [--only hot-foods,events]
//
// LOCAL site only. What it records (meals, an incident, an event request…) stays
// in the local test database, against made-up residents.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVICES, launch, openPage } from "./cdp.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]] : acc), []));
const BASE = args.base ?? "http://localhost:5233";
if (!/^http:\/\/localhost:\d+$/.test(BASE)) throw new Error("Local only");
const OUT = resolve(root, args.out ?? "glass-shots");
const devices = (args.devices ?? "desktop").split(",");
const themes = (args.themes ?? "light").split(",");
const only = args.only ? args.only.split(",") : null;
const USER = args.user ?? "cmwp8qtm90000bh933if2q4yb";
const SITE = args.site ?? "Amber Hall";

const port = Number(args.port ?? 9341);
const browser = await launch({ port, profile: resolve(process.env.LOCALAPPDATA ?? root, "glass-shoot-edge-profile-appflows-" + port) });
const page = await openPage(browser, { base: BASE });
await page.setDevice("desktop");
await page.signIn(USER);
console.log("form tutorials quieted:", await page.quietTours());

// ── Helpers that work inside the form's frame ───────────────────────────────
const q = JSON.stringify;
/** Set a native <select> (by aria-label, or the first one under a label starting with it) to the option whose words include `option` (or its first real option). */
const pick = (label, option = "") =>
  page.frameEval(`(() => {
    const want = ${q(option.toLowerCase())}, name = ${q(label.toLowerCase())};
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const sels = [...document.querySelectorAll("select")].filter(vis);
    let sel = sels.find((s) => (s.getAttribute("aria-label") || "").toLowerCase().startsWith(name));
    if (!sel) {
      const lab = [...document.querySelectorAll("label, p, span, legend")].filter(vis).find((l) => (l.innerText || "").trim().toLowerCase().startsWith(name));
      for (let up = lab; up && !sel; up = up.parentElement) sel = [...up.querySelectorAll("select")].filter(vis)[0];
    }
    if (!sel) return "no select: " + name;
    const opt = [...sel.options].find((o) => o.value && (!want || o.text.toLowerCase().includes(want))) ?? [...sel.options].find((o) => o.value);
    if (!opt) return "no option in " + name;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, opt.value);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return opt.text;
  })()`);
const has = (text) => page.frameEval(`document.body.innerText.toLowerCase().includes(${q(text.toLowerCase())})`).catch(() => false);
async function until(text, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await has(text)) return true;
    await page.wait(250);
  }
  throw new Error(`never said “${text}”`);
}
async function fill(target, text) {
  await page.frameClick(target);
  await page.type(text);
}
async function sign(target) {
  const pad = await page.waitFor(`${target} canvas`);
  await page.scribble(pad, { w: Math.min(220, pad.w * 0.55), h: Math.min(40, pad.h * 0.3) });
}
/** Click every visible element in the frame that matches `selector` and whose words are exactly `text` (all the "No" answers on a screen). Returns how many. */
async function clickAll(selector, text) {
  const pts = await page.frameEval(`(() => {
    const want = ${q(text.toLowerCase())};
    return [...document.querySelectorAll(${q(selector)})]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (e.innerText || "").trim().toLowerCase() === want; })
      .map((e) => { const r = e.getBoundingClientRect(); return { top: r.top + window.scrollY + r.height / 2, left: r.left + r.width / 2 }; });
  })()`);
  let n = 0;
  for (let i = 0; i < pts.length; i++) {
    // One at a time: answering can add questions and move the rest.
    const at = await page.frameEval(`(() => {
      const want = ${q(text.toLowerCase())};
      const all = [...document.querySelectorAll(${q(selector)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (e.innerText || "").trim().toLowerCase() === want; });
      const el = all[${i}];
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, on: el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true" };
    })()`);
    if (!at) break;
    if (at.on) continue;
    const { box } = await page.appFrame();
    await page.clickAt(box.x + at.x, box.y + at.y);
    n++;
  }
  return n;
}
/** Type into the resident search and take the first person it offers. */
async function firstResident(placeholderStart, letters = "a") {
  await fill(`field:${placeholderStart}`, letters);
  await page.wait(900);
  const row = await page.frameEval(`(() => {
    const i = [...document.querySelectorAll("input")].find((x) => (x.placeholder || "").toLowerCase().startsWith(${q(placeholderStart.toLowerCase())}));
    for (let box = i, n = 0; box && n < 5; box = box.parentElement, n++) {
      const b = [...box.querySelectorAll("button")].find((x) => /\\b(room|unit|apartment|bed)\\b/i.test(x.innerText));
      if (b) { b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, who: b.innerText.split("\\n")[0] }; }
    }
    return null;
  })()`);
  if (!row) throw new Error("no resident matches");
  const { box } = await page.appFrame();
  await page.clickAt(box.x + row.x, box.y + row.y);
  return row.who;
}
/** The centre of the nth visible element matching a selector inside the frame, in page coordinates. */
async function nth(selector, i) {
  const at = await page.frameEval(`(() => { const all = [...document.querySelectorAll(${q(selector)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); const el = all[${i}]; if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!at) throw new Error(`no ${selector} #${i}`);
  const { box } = await page.appFrame();
  return { x: box.x + at.x, y: box.y + at.y };
}
const clickNth = async (selector, i) => {
  const at = await nth(selector, i);
  await page.clickAt(at.x, at.y);
};
const typeNth = async (selector, i, text) => {
  await clickNth(selector, i);
  await page.type(text);
};
let stepDir = "";
let stepName = "";
let stepNo = 0;
async function snap(label) {
  stepNo += 1;
  await page.wait(450);
  await page.shot(resolve(stepDir, `flow-${stepName}-${stepNo}-${label}.jpg`));
}
const open = async (path) => {
  await page.route(path, { settle: 900 });
  await page.waitFor("#root > *", { timeout: 15000 });
  await page.wait(700);
};

const flows = {
  async "hot-foods"() {
    await open("/apps/hot-foods/record");
    await snap("meal");
    // Carry on from an open service, or start one.
    if (!(await has("search name or room"))) await page.frameClick('[data-tour="start-serving"] button');
    await page.wait(500);
    const site = await pick("site", SITE);
    await page.waitFor('[data-tour="resident-list"] li button');
    await snap("residents");
    await page.frameClick('[data-tour="resident-list"] li button');
    await page.waitFor('[data-tour="signature"] canvas');
    await snap("sign");
    await sign('[data-tour="signature"]');
    await snap("signed");
    await page.frameClick('[data-tour="save"] button');
    await until("Saved");
    await snap("saved");
    await page.frameClick('[data-tour="done-serving"]', { optional: true });
    await page.wait(600);
    await snap("service-done");
    await open("/apps/hot-foods/entries");
    await snap("entries");
    await open("/apps/hot-foods/reports");
    await snap("reports");
    return `site ${site}`;
  },
  async incentives() {
    await open("/apps/incentives/record");
    const site = await pick("site", SITE);
    await page.wait(600);
    await firstResident("Search by name or room");
    await fill("field:e.g. Gift card", "Gift card");
    await fill("field:Why they're getting it", "Came to the wellness workshop");
    await snap("details");
    await page.frameClick('[data-tour="continue"]');
    await page.waitFor('[data-tour="signature"] canvas');
    await snap("sign");
    await sign('[data-tour="signature"]');
    await page.frameClick('[data-tour="save"]');
    await until("Saved");
    await snap("saved");
    await open("/apps/incentives/entries");
    await snap("entries");
    return `site ${site}`;
  },
  async "content-release"() {
    await open("/apps/content-release/sign");
    const site = await pick("site", SITE);
    await page.waitFor('[data-tour="resident-list"] button');
    await snap("residents");
    await page.frameClick('[data-tour="resident-list"] button');
    await page.waitFor('[data-tour="signature"] canvas');
    await snap("release");
    await sign('[data-tour="signature"]');
    await snap("signed");
    await page.frameClick('[data-tour="submit"]');
    await until("Thanks");
    await snap("thanks");
    await page.wait(2200);
    await open("/apps/content-release/status");
    await pick("site", SITE);
    await page.wait(900);
    await snap("on-file");
    return `site ${site}`;
  },
  async encounters() {
    await open("/apps/encounters/record");
    await page.frameClick("text:Throw it away", { optional: true });
    const site = await pick("site", SITE);
    await page.wait(700);
    await snap("event");
    await page.frameClick('[data-tour="enter-manual"]');
    await until("Details");
    await typeNth('input[maxlength="140"]', 0, "Movie night (design check)");
    const dept = await pick("department");
    await page.wait(300);
    const kind = await pick("kind of encounter").catch(() => "no kinds");
    await snap("details");
    await page.frameClick('[data-tour="details-next"]');
    await page.waitFor('[data-tour="attendance-list"] li button');
    await snap("sign-in");
    await page.frameClick('[data-tour="attendance-list"] li button');
    await page.waitFor('[data-tour="sign-pad"] canvas');
    await snap("sign-sheet");
    await sign('[data-tour="sign-pad"]');
    await page.frameClick('[data-tour="sign-in"]');
    await page.wait(2600);
    await snap("one-signed");
    await page.frameClick('[data-tour="save-encounter"]');
    await page.wait(900);
    if (await has("Already recorded")) {
      await fill("field:e.g. Second room", "Second group");
      await page.frameClick("text:Save anyway");
    }
    await until("Saved");
    await snap("saved");
    await open("/apps/encounters/entries");
    await snap("entries");
    return `site ${site}; ${dept}; ${kind}`;
  },
  async events() {
    await open("/apps/events/new");
    await fill("field:e.g. Halloween party", "Winter open house (design check)");
    await page.frameClick("text:Meeting", { optional: true });
    await page.frameClick("text:Resident event", { optional: true });
    await fill("field:What's happening", "Hot cocoa, tours of the building and a short welcome from the team.");
    await snap("the-event");
    await page.frameClick('[data-tour="wizard-next"]');
    await until("When is it?");
    await page.frameClick('[aria-label="Day"]');
    await page.wait(400);
    await snap("day-picker");
    await page.frameClick("text:In a week");
    await page.frameClick('[aria-label="Starts"]');
    await page.wait(400);
    await snap("time-picker");
    await page.frameClick('[data-time="10:00"]');
    await page.frameClick('[aria-label="Ends"]');
    await page.wait(400);
    await page.frameClick('[data-time="11:00"]');
    await snap("when");
    await page.frameClick('[data-tour="wizard-next"]');
    await until("Where is it?");
    const site = await pick("site", SITE);
    await page.wait(900);
    await snap("where");
    await page.frameClick('[data-tour="wizard-next"]');
    await until("What does it need?");
    await snap("support");
    await page.frameClick('[data-tour="wizard-next"]');
    await until("Check and send");
    await page.wait(900);
    await snap("review");
    await page.frameClick('[data-tour="send"]');
    await page.wait(2500);
    await snap("sent");
    await open("/apps/events/overview");
    await snap("overview");
    return `site ${site}`;
  },
  async "supportive-incidents"() {
    await open("/apps/supportive-incidents/report");
    await page.frameClick("text:Start over", { optional: true });
    const site = await pick("site", SITE);
    await page.wait(700);
    const who = await firstResident("Search by name or room");
    await clickAll("button", "Now");
    await page.frameClick("text:Onsite");
    await page.frameClick("text:Lantern Staff");
    await snap("where-and-who");
    await page.frameClick('[data-tour="next-step"]');
    await until("What kind of incident?");
    await snap("type");
    await page.frameClick("text:Noise Complaints");
    await page.frameClick('[data-tour="next-step"]');
    await until("Who else was involved?");
    await page.frameClick("text:None");
    await snap("people");
    await page.frameClick('[data-tour="next-step"]');
    await until("What happened?");
    await fill('[data-tour="description"] textarea', "Loud music from the unit after midnight. Staff knocked and asked for it to be turned down, and it was. (A test report for the design check.)");
    await page.frameClick("text:No further action needed");
    await snap("what-happened");
    await page.frameClick('[data-tour="next-step"]');
    await until("Check and file");
    await page.wait(700);
    await snap("review");
    await page.frameClick('[data-tour="file"]');
    await page.wait(1500);
    if (await has("Already reported?")) {
      await fill("field:e.g. a second incident", "A second incident later that evening");
      await page.frameClick("text:File it anyway");
    }
    await until("Report filed");
    await snap("filed");
    await open("/apps/supportive-incidents/incidents");
    await snap("list");
    await open("/apps/supportive-incidents/reports");
    await snap("reports");
    return `site ${site}; about ${who}`;
  },
  async "shelter-incidents"() {
    await open("/apps/shelter-incidents/report");
    await page.frameClick("text:Start over", { optional: true });
    const site = await pick("site");
    await page.wait(600);
    await clickAll("button", "Now");
    await clickAll('[data-tour="aware"] [role="radio"]', "Yes");
    await page.frameClick("text:Onsite");
    await typeNth("input:not([type=hidden]):not([type=search])", 0, "Third-floor hallway").catch(() => {});
    await page.frameClick("text:Shelter Staff");
    await fill("field:e.g. Case Manager", "Shift Supervisor").catch(() => {});
    await snap("when-and-where");
    await page.frameClick('[data-tour="next"]');
    await page.wait(700);
    if (!(await has("What kind of incident?"))) {
      // Say where exactly, wherever that box is, and try again.
      const where = await page.frameEval(`(() => { const lab = [...document.querySelectorAll("label, p, span")].find((l) => /^exactly where/i.test((l.innerText || "").trim())); for (let up = lab; up; up = up.parentElement) { const i = up.querySelector("input"); if (i) { i.scrollIntoView({ block: "center" }); const r = i.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; } } return null; })()`);
      if (where) {
        const { box } = await page.appFrame();
        await page.clickAt(box.x + where.x, box.y + where.y);
        await page.type("Third-floor hallway");
      }
      await snap("when-and-where-again");
      await page.frameClick('[data-tour="next"]');
    }
    await until("What kind of incident?");
    await snap("type");
    await page.frameClick("text:Fire");
    await page.wait(500);
    if (await page.frameLocate('[data-tour="category"] [role="radio"]')) await page.frameClick('[data-tour="category"] [role="radio"]');
    await snap("category");
    await page.frameClick('[data-tour="next"]');
    await until("mandatory questions");
    const answered = await clickAll('[data-tour="questions"] [role="radio"]', "No");
    await snap("dhs-questions");
    await page.frameClick('[data-tour="next"]');
    await until("Who was involved?");
    await snap("people");
    await page.frameClick('[data-tour="next"]');
    await until("What happened?");
    await typeNth("textarea", 0, "The smoke alarm went off in a third-floor unit: burnt food on the stove, no fire. Staff checked the unit and aired it out. (A test report for the design check.)");
    await typeNth("textarea", 1, "Staff reset the alarm and spoke with the client about cooking safety. Nothing further is needed.");
    await snap("what-happened");
    await page.frameClick('[data-tour="next"]');
    await until("Reporting status");
    await clickAll('[role="radio"]', "Not yet");
    await snap("reporting");
    await page.frameClick('[data-tour="file"]');
    await page.wait(1500);
    if (await has("Already reported?")) {
      await fill("field:e.g. a second incident", "A second incident later that night");
      await page.frameClick("text:File it anyway");
    }
    await until("Report filed");
    await snap("filed");
    await open("/apps/shelter-incidents/incidents");
    await snap("list");
    return `shelter ${site}; ${answered} DHS answers`;
  },
  async "wellness-assessments"() {
    await open("/apps/wellness-assessments/new");
    const site = await pick("site", SITE);
    await page.wait(700);
    const who = await firstResident("Search by name or apartment");
    await page.frameClick("text:Home visit");
    await page.frameClick("text:No prior concerns");
    await snap("visit");
    await page.frameClick("text:No concerns observed or reported", { optional: true });
    await fill('[data-tour="narrative"] textarea', "Visited at home. The unit was tidy, the client was in good spirits and had no concerns. (A test assessment for the design check.)");
    await page.frameClick("text:Stable");
    await page.frameClick("text:No action required");
    await snap("status");
    await sign('[data-tour="signature"]');
    await snap("signed");
    await page.frameClick('[data-tour="file"]');
    await until("Assessment filed");
    await snap("filed");
    await open("/apps/wellness-assessments/assessments");
    await snap("list");
    await open("/apps/wellness-assessments/reports");
    await snap("reports");
    return `site ${site}; client ${who}`;
  },
  async "petty-cash"() {
    // A fund has to be switched on for a site, and a past quarter opened, before a report is due.
    await open("/apps/petty-cash/settings");
    // --fund N: which site's fund to use (each set of pictures files its own site's report).
    const N = Number(args.fund ?? 0);
    const fund = await page.frameEval(`(() => {
      const sw = [...document.querySelectorAll('[role="switch"]')][${N}];
      if (!sw) return null;
      let row = sw;
      for (let up = sw; up && up !== document.body; up = up.parentElement) { row = up; if ((up.innerText || "").trim().split("\\n").length > 1 && up.querySelectorAll('[role="switch"]').length === 1) break; }
      return { on: sw.getAttribute("aria-checked"), site: (row.innerText || "").trim().split("\\n")[0] };
    })()`);
    if (!fund) throw new Error("no fund #" + N);
    if (fund.on === "false") await clickNth('[role="switch"]', N);
    await page.wait(500);
    const first = await page.frameEval(`(() => {
      const sw = [...document.querySelectorAll('[role="switch"]')][${N}];
      for (let up = sw; up && up !== document.body; up = up.parentElement) {
        if (up.querySelectorAll('[role="switch"]').length > 1) break;
        const lab = [...up.querySelectorAll("label, p, span")].find((l) => /^first quarter filed here/i.test((l.innerText || "").trim()));
        if (!lab) continue;
        for (let box = lab; box && box !== up.parentElement; box = box.parentElement) { const i = box.querySelector("input"); if (i) { i.scrollIntoView({ block: "center" }); const r = i.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, value: i.value }; } }
      }
      return null;
    })()`);
    if (first && first.value !== "Q1 FY27") {
      const { box } = await page.appFrame();
      await page.clickAt(box.x + first.x, box.y + first.y);
      await page.key("a", "KeyA", 65, 2);
      await page.type("Q1 FY27");
    }
    await snap("settings-funds");
    await page.frameClick("text:Save funds", { optional: true });
    await page.wait(1200);
    await open("/apps/petty-cash/file");
    await snap("reports-due");
    // This site's Start, not just the first on the page (another size may be filing its own at the same time).
    const start = await page.frameEval(`(() => {
      const site = ${q(fund.site)};
      const btns = [...document.querySelectorAll("button, a")].filter((b) => /^start\b/i.test((b.innerText || "").trim()) && b.getBoundingClientRect().width > 0);
      const mine = btns.find((b) => { for (let up = b.parentElement, n = 0; up && n < 6; up = up.parentElement, n++) { if ((up.innerText || "").includes(site)) return up.querySelectorAll("button, a").length < 8; } return false; }) ?? (btns.length === 1 ? btns[0] : null);
      if (!mine) return null;
      mine.scrollIntoView({ block: "center" });
      const r = mine.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!start) throw new Error("no Start for " + fund.site);
    { const { box } = await page.appFrame(); await page.clickAt(box.x + start.x, box.y + start.y); }
    await until("Let's file");
    await snap("welcome");
    await page.frameClick("text:Let's start");
    await until("Who's on this report?");
    await snap("people");
    await page.frameClick("text:Continue");
    await page.wait(900);
    await snap("last-quarter");
    if (await page.frameLocate('input[placeholder="0.00"]')) {
      await fill('input[placeholder="0.00"]', "800");
      await page.frameClick("text:Continue");
    } else await page.frameClick("text:Yes, that's right");
    await until("Count the cash");
    await clickAll('[role="switch"]', "").catch(() => 0);
    if (!(await page.frameLocate('input[placeholder="0.00"]'))) await page.frameClick("text:Type the total instead");
    await fill('input[placeholder="0.00"]', "800");
    await snap("count");
    await page.frameClick("text:Continue");
    await until("Who counted it with you?");
    await fill("field:Search", "a");
    await page.wait(900);
    await snap("counted-with");
    const staff = await page.frameEval(`(() => { const i = [...document.querySelectorAll("input")].find((x) => (x.placeholder || "").toLowerCase().startsWith("search")); for (let box = i, n = 0; box && n < 6; box = box.parentElement, n++) { const b = [...box.querySelectorAll("button")].find((x) => (x.innerText || "").trim().length > 3 && !/continue|back|save/i.test(x.innerText)); if (b) { b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, who: b.innerText.split("\\n")[0] }; } } return null; })()`);
    if (!staff) throw new Error("no second counter to pick (nobody else is assigned to the site)");
    const { box } = await page.appFrame();
    await page.clickAt(box.x + staff.x, box.y + staff.y);
    await page.frameClick("text:Continue");
    await page.wait(900);
    if (await has("other than a pickup")) await clickAll("button", "No");
    await page.wait(700);
    await snap("spent");
    await page.frameClick("text:No, nothing this quarter");
    await page.wait(900);
    await snap("balance");
    await page.frameClick("text:Continue");
    await page.wait(900);
    await snap("review");
    const pad = await page.waitFor("canvas");
    await page.scribble(pad, { w: Math.min(220, pad.w * 0.55), h: 36 });
    await snap("signed");
    await page.frameClick("text:Sign and file");
    await until("Report filed");
    await snap("filed");
    await open("/apps/petty-cash/dashboard");
    await snap("dashboard");
    return `second counter ${staff.who}`;
  },
};

const log = [];
mkdirSync(OUT, { recursive: true });
for (const device of devices) {
  for (const theme of themes) {
    await page.setDevice(device, { dark: theme === "dark" });
    await page.goto("/home", { settle: 900 });
    stepDir = resolve(OUT, `${device}-${theme}`);
    for (const [name, run] of Object.entries(flows)) {
      if (only && !only.includes(name)) continue;
      stepName = name;
      stepNo = 0;
      try {
        const note = await run();
        log.push({ device, theme, flow: name, ok: true, steps: stepNo, note });
        console.log(`  ${device}-${theme}/${name}   ok, ${stepNo} steps   ${note ?? ""}`);
      } catch (e) {
        log.push({ device, theme, flow: name, ok: false, steps: stepNo, note: String(e.message ?? e) });
        console.log(`  ${device}-${theme}/${name}   STOPPED after ${stepNo} steps: ${e.message ?? e}`);
        try {
          await page.shot(resolve(stepDir, `flow-${name}-STOPPED.jpg`));
        } catch {
          /* keep going */
        }
      }
    }
    writeFileSync(resolve(OUT, args.log ?? "appflows.json"), JSON.stringify(log, null, 1));
  }
}
await browser.close();
console.log("done →", OUT);
