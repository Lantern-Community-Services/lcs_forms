import { resolve } from "node:path";
import { launch, openPage } from "./cdp.mjs";
const browser = await launch({ port: 9340, profile: resolve(process.env.LOCALAPPDATA, "glass-shoot-edge-profile-quiet") });
const page = await openPage(browser, { base: "http://localhost:5235" });
await page.setDevice("desktop");
await page.signIn("cmwp8qtm90000bh933if2q4yb");
console.log("quieted", await page.quietTours());
await browser.close();
