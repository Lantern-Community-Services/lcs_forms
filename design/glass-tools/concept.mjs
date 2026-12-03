// Pictures of the Glass concept (frontend/public/redesign-concepts.html), to hold the real screens up against.
//   node design/glass-tools/concept.mjs
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, openPage } from "./cdp.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(root, "glass-shots/concept");
const browser = await launch({ port: 9335, profile: resolve(process.env.LOCALAPPDATA ?? root, "glass-shoot-edge-profile-concept") });
const page = await openPage(browser, { base: "http://localhost:5233", signedOut: true });
const views = [
  ["home", "desktop", "desktop"], ["roster", "desktop", "desktop"], ["form", "desktop", "desktop"],
  ["home", "tablet", "ipad-land"], ["form", "tablet", "ipad-land"],
  ["home", "phone", "phone"], ["roster", "phone", "phone"], ["form", "phone", "phone"],
];
for (const [screen, dev, device] of views) {
  await page.setDevice(device);
  // The concept page lays a device out itself; the window just has to be that size.
  await page.goto(`/redesign-concepts.html?v=${Date.now()}#glass-${screen}-${dev}-full`, { settle: 1200 });
  await page.wait(800);
  await page.shot(resolve(OUT, `concept-${screen}-${dev}.jpg`));
  console.log("concept", screen, dev);
}
await browser.close();
