// Where the dock, its items and the status pill sit, per device (for placing the pill clear of controls).
import { resolve } from "node:path";
import { launch, openPage } from "./cdp.mjs";
const base = process.argv[2] ?? "http://localhost:5233";
const path = process.argv[3] ?? "/apps/events/new";
const devices = (process.argv[4] ?? "phone,ipad-port,ipad-land").split(",");
const browser = await launch({ port: 9341, profile: resolve(process.env.LOCALAPPDATA, "glass-shoot-edge-profile-geom") });
const page = await openPage(browser, { base });
for (const d of devices) {
  await page.setDevice(d);
  await page.signIn("cmwp8qtm90000bh933if2q4yb");
  await page.quietTours?.();
  await page.goto(path, { settle: 1500 });
  await page.wait(1500);
  const out = await page.eval(`(() => {
    const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
    const q = (s) => document.querySelector(s);
    return {
      vw: innerWidth, vh: innerHeight,
      dock: r(q('[data-ui="dock"]')),
      bar: r(q('[data-ui~="dock-bar"]')),
      pill: r(q('[data-ui="status-pill"]')),
      items: [...document.querySelectorAll('[data-ui="dock-item"]')].map((e) => ({ t: e.textContent.trim().slice(0, 14), box: r(e), icon: r(e.querySelector("svg, [class*=rounded-full], span")), kids: [...e.querySelectorAll("*")].filter((k) => getComputedStyle(k).position === "absolute").map((k) => r(k)) })),
      main: r(q('[data-ui~="main"]')),
      frame: r(q("iframe")),
    };
  })()`);
  console.log(d, JSON.stringify(out));
}
await browser.close();
