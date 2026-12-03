// Check the drifting colour field: it moves on a computer, stays off on a phone and an iPad,
// and stays still when the device asks for reduced motion. LOCAL only.
import { resolve } from "node:path";
import { launch, openPage } from "./cdp.mjs";
const base = process.argv[2] ?? "http://localhost:5233";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) throw new Error("Local only: " + base);
const browser = await launch({ port: 9397, profile: resolve(process.env.LOCALAPPDATA, "glass-shoot-edge-profile-drift") });
const page = await openPage(browser, { base });
const read = `(() => { const b = getComputedStyle(document.body, "::before"), a = getComputedStyle(document.body, "::after"); return { device: document.documentElement.dataset.device, field: document.documentElement.dataset.field ?? null, before: b.transform, after: a.content === "none" ? "no layer" : a.transform, anim: b.animationName, sideways: document.documentElement.scrollWidth > innerWidth }; })()`;
const look = async (label, wait = 6000) => {
  await page.eval(`localStorage.removeItem("ln.drift")`);
  await page.goto("/home", { settle: 1500 });
  await page.wait(2500);
  const t0 = await page.eval(read);
  await page.wait(wait);
  const t1 = await page.eval(read);
  console.log(label, JSON.stringify({ device: t1.device, field: t1.field, anim: t1.anim, at2s: t0.before, later: t1.before, layer2: t1.after, moved: t0.before !== t1.before, sideways: t1.sideways }));
};
await page.setDevice("desktop");
await page.signIn("cmwp8qtm90000bh933if2q4yb");
await look("computer         ");
await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await look("reduce motion    ", 3000);
await page.send("Emulation.setEmulatedMedia", { features: [] });
await page.setDevice("ipad-land");
await look("iPad             ", 3000);
await page.setDevice("phone");
await look("phone            ", 3000);
await page.setDevice("desktop");
await page.shot(resolve(process.env.LOCALAPPDATA, "glass-build", "drift-desktop.jpg"));
await browser.close();
