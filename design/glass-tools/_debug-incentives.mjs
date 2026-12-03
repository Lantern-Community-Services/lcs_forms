// One-off: why does the Incentives save not land at phone size? Walks the flow and reports what the click hit.
import { resolve } from "node:path";
import { launch, openPage } from "./cdp.mjs";
const base = process.argv[2] ?? "http://localhost:5235";
const device = process.argv[3] ?? "phone";
const browser = await launch({ port: 9398, profile: resolve(process.env.LOCALAPPDATA, "glass-shoot-edge-profile-debug") });
const page = await openPage(browser, { base });
await page.setDevice(device);
await page.signIn("cmwp8qtm90000bh933if2q4yb");
await page.quietTours();
await page.goto("/apps/incentives/record", { settle: 1500 });
await page.waitFor("#root > *", { timeout: 15000 });
await page.wait(1500);
const q = JSON.stringify;
const fe = (s) => page.frameEval(s);
// Site.
console.log("site:", await fe(`(() => { const s = [...document.querySelectorAll("select")][0]; const o = [...s.options].find((o) => o.text.includes("Amber")); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, o.value); s.dispatchEvent(new Event("change", { bubbles: true })); return o.text; })()`));
await page.wait(1200);
// Resident.
await page.frameClick("field:Search by name or room");
await page.type("a");
await page.wait(1200);
const row = await fe(`(() => { const b = [...document.querySelectorAll("button")].find((x) => /\\b(room|unit|apartment|bed)\\b/i.test(x.innerText) && x.getBoundingClientRect().width > 0); if (!b) return null; b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, who: b.innerText.split("\\n")[0] }; })()`);
console.log("resident:", row);
const { box } = await page.appFrame();
console.log("frame box:", box);
await page.clickAt(box.x + row.x, box.y + row.y);
await page.wait(500);
await page.frameClick("field:e.g. Gift card");
await page.type("Gift card");
await page.frameClick("field:Why they're getting it");
await page.type("Design check");
await page.wait(400);
const where = async (sel) => {
  const at = await fe(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, text: e.innerText, disabled: e.disabled, hit: (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) || {}).outerHTML?.slice(0, 140) }; })()`);
  if (!at) return null;
  const px = box.x + at.x, py = box.y + at.y;
  const top = await page.eval(`(() => { const e = document.elementFromPoint(${px}, ${py}); return e ? e.tagName + "." + String(e.className).slice(0, 80) + " ui=" + (e.getAttribute("data-ui") || "") : null; })()`);
  return { ...at, pageX: px, pageY: py, topInPage: top };
};
console.log("continue:", await where('[data-tour="continue"]'));
await page.frameClick('[data-tour="continue"]');
await page.wait(1500);
const pad = await page.waitFor('[data-tour="signature"] canvas').catch(() => null);
console.log("pad:", pad);
if (pad) await page.scribble(pad, { w: Math.min(220, pad.w * 0.55), h: Math.min(40, pad.h * 0.3) });
await page.wait(600);
console.log("save before:", await where('[data-tour="save"]'));
await page.frameClick('[data-tour="save"]');
for (let i = 0; i < 8; i++) {
  await page.wait(1000);
  const t = await fe(`document.body.innerText.replace(/\\s+/g, " ").slice(0, 220)`);
  console.log(i, t);
  if (/Saved/.test(t)) break;
}
console.log("save after:", await where('[data-tour="save"]'));
await page.shot(resolve(process.env.LOCALAPPDATA, "glass-build", "debug-incentives.jpg"));
await browser.close();
