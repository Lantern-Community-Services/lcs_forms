// A tiny driver for headless Edge over the DevTools protocol: enough to open
// the local site at a device's size, sign in with the dev account, click and
// type, and take screenshots. No dependencies (Node 22+ has WebSocket).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const EDGE = process.env.EDGE_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const DEVICES = {
  desktop: { width: 1280, height: 800, kind: "desktop", touch: false },
  "ipad-land": { width: 1180, height: 820, kind: "tablet", touch: true },
  "ipad-port": { width: 820, height: 1180, kind: "tablet", touch: true },
  phone: { width: 390, height: 844, kind: "phone", touch: true },
};

export async function launch({ port = 9333, profile }) {
  mkdirSync(profile, { recursive: true });
  const proc = spawn(EDGE, [
    "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--force-color-profile=srgb", "--window-size=1280,800", "about:blank",
  ], { stdio: "ignore" });
  let version;
  for (let i = 0; i < 80; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      break;
    } catch {
      await sleep(250);
    }
  }
  if (!version) throw new Error("Edge did not start");
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data ?? ""}`));
      else resolve(msg.result);
    } else for (const fn of listeners) fn(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params, sessionId }));
    });
  const close = async () => {
    try {
      await send("Browser.close");
    } catch {
      /* already gone */
    }
    try {
      proc.kill();
    } catch {
      /* already gone */
    }
  };
  return { send, listeners, close };
}

/** One tab, with the helpers the shoot scripts use. */
export async function openPage(browser, { base }) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  let inflight = 0;
  let lastActivity = Date.now();
  const errors = [];
  browser.listeners.add((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Network.requestWillBeSent") {
      inflight++;
      lastActivity = Date.now();
    } else if (msg.method === "Network.loadingFinished" || msg.method === "Network.loadingFailed") {
      inflight = Math.max(0, inflight - 1);
      lastActivity = Date.now();
    } else if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      errors.push(`${d.text} ${d.exception?.description ?? ""}`.slice(0, 400));
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400));
    }
  });

  let initScripts = [];
  const page = {
    send,
    errors,
    base,
    /** Size, touch, forced device kind and dark mode, applied to every later load. */
    async setDevice(name, { dark = false, extraInit = "" } = {}) {
      const d = DEVICES[name];
      for (const s of initScripts) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: s });
      initScripts = [];
      await send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: 1, mobile: d.kind === "phone" });
      await send("Emulation.setTouchEmulationEnabled", d.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
      const init = `
        try {
          if (window.top === window) window.name = ${JSON.stringify(d.kind === "desktop" ? "" : `lcs-device:${d.kind}`)};
          localStorage.setItem("ln.dark", ${JSON.stringify(dark ? "1" : "0")});
          ${extraInit}
        } catch (e) {}
        // Still frames: nothing mid-animation in a screenshot.
        addEventListener("DOMContentLoaded", () => {
          if (window.__noAnim === false) return;
          const s = document.createElement("style");
          s.textContent = "*,*::before,*::after{animation-delay:0s!important;animation-duration:0.001s!important;transition-duration:0.001s!important;transition-delay:0s!important;caret-color:transparent!important}";
          document.head.appendChild(s);
        });`;
      const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: init });
      initScripts.push(identifier);
      page.device = { name, ...d, dark };
    },
    async goto(path, { settle = 700, timeout = 25000 } = {}) {
      const url = path.startsWith("http") ? path : base + path;
      errors.length = 0;
      await send("Page.navigate", { url });
      await page.idle({ settle, timeout });
    },
    /** Network quiet for `settle` ms (and fonts in). */
    async idle({ settle = 700, timeout = 25000 } = {}) {
      const start = Date.now();
      await sleep(250);
      while (Date.now() - start < timeout) {
        if (inflight === 0 && Date.now() - lastActivity > settle) break;
        // A stuck long-poll shouldn't hold a shot up for ever.
        if (Date.now() - lastActivity > 6000) {
          inflight = 0;
          break;
        }
        await sleep(100);
      }
      try {
        await page.eval("document.fonts.ready.then(() => 1)");
      } catch {
        /* navigating */
      }
      await sleep(150);
    },
    async eval(expression) {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async signIn(userId) {
      await send("Page.navigate", { url: base + "/signin" });
      await sleep(1500);
      const ok = await page.eval(`fetch("/api/auth/dev-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: ${JSON.stringify(userId)} }) }).then(r => r.status)`);
      if (ok !== 200) throw new Error("dev sign-in failed: " + ok);
    },
    async api(path) {
      return page.eval(`fetch(${JSON.stringify("/api" + path)}).then(r => r.ok ? r.json() : { __status: r.status })`);
    },
    /** Centre of the first visible element matching a CSS selector, or whose text matches `text:…`. */
    async locate(target) {
      const expr = `(() => {
        const t = ${JSON.stringify(target)};
        const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
        let el = null;
        if (t.startsWith("text:")) {
          const want = t.slice(5).trim().toLowerCase();
          const all = [...document.querySelectorAll("button, a, [role=button], [role=tab], [role=menuitem], [role=option], label, summary")].filter(vis);
          el = all.find((e) => (e.innerText || e.getAttribute("aria-label") || "").trim().toLowerCase() === want)
            ?? all.find((e) => (e.innerText || e.getAttribute("aria-label") || "").trim().toLowerCase().startsWith(want))
            ?? all.find((e) => (e.innerText || "").trim().toLowerCase().includes(want));
        } else el = [...document.querySelectorAll(t)].find(vis) ?? null;
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`;
      return page.eval(expr);
    },
    async click(target, { optional = false } = {}) {
      const at = await page.locate(target);
      if (!at) {
        if (optional) return false;
        throw new Error("nothing to click: " + target);
      }
      await page.clickAt(at.x, at.y);
      return true;
    },
    async clickAt(x, y) {
      if (page.device?.touch) {
        await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      }
      await sleep(250);
    },
    async type(text) {
      await send("Input.insertText", { text });
      await sleep(120);
    },
    async key(key, code = key, keyCode = 0, modifiers = 0) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, modifiers });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, modifiers });
      await sleep(150);
    },
    async wait(ms) {
      await sleep(ms);
    },
    async shot(file, { quality = 84 } = {}) {
      mkdirSync(dirname(file), { recursive: true });
      const png = file.endsWith(".png");
      const { data } = await send("Page.captureScreenshot", png ? { format: "png" } : { format: "jpeg", quality });
      writeFileSync(file, Buffer.from(data, "base64"));
    },
    /**
     * The whole of a long screen in one picture: the window grows until the
     * page's own scroller (the shell's <main>) has nothing left to scroll.
     * Returns false when the screen already fits.
     */
    async tallShot(file, { max = 3600 } = {}) {
      const d = page.device;
      const extra = await page.eval(`(() => {
        const m = document.querySelector('[data-ui~="main"]') ?? document.scrollingElement;
        let more = m.scrollHeight - m.clientHeight;
        // A screen that scrolls a pane of its own inside <main>.
        for (const el of m.querySelectorAll("*")) {
          const s = getComputedStyle(el);
          if ((s.overflowY === "auto" || s.overflowY === "scroll") && el.scrollHeight - el.clientHeight > more && el.clientHeight > 200) more = el.scrollHeight - el.clientHeight;
        }
        return more;
      })()`);
      if (extra < 60) return false;
      const height = Math.min(max, d.height + extra + 8);
      await send("Emulation.setDeviceMetricsOverride", { width: d.width, height, deviceScaleFactor: 1, mobile: d.kind === "phone" });
      await sleep(500);
      await page.shot(file);
      await send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: 1, mobile: d.kind === "phone" });
      await sleep(200);
      return true;
    },
    async close() {
      await browser.send("Target.closeTarget", { targetId });
    },
  };
  return page;
}
