// A tiny driver for headless Edge over the DevTools protocol: enough to open
// the local site at a device's size, sign in with the dev account, click and
// type, and take screenshots. No dependencies (Node 22+ has WebSocket).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const EDGE = process.env.EDGE_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A value as a JavaScript literal to paste into code run in the page. JSON alone
 * leaves characters that can end a script or a line early (<, >, /, U+2028,
 * U+2029), so they're escaped too (CodeQL: improper code sanitization).
 */
const UNSAFE = { "<": "\\u003C", ">": "\\u003E", "/": "\\u002F", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\0": "\\0", "\u2028": "\\u2028", "\u2029": "\\u2029" };
export function lit(value) {
  const json = JSON.stringify(value);
  return json === undefined ? "undefined" : json.replace(/[<>/\b\f\n\r\t\0\u2028\u2029]/g, (c) => UNSAFE[c]);
}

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

/**
 * Script that finds the first visible element for a target and returns its
 * centre: a CSS selector, `text:Label` (a button, link, tab or option by its
 * words), or `field:Label` (the input, select or textarea a label names).
 */
const LOCATE = (target) => `(() => {
  const t = ${lit(target)};
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const words = (e) => (e.innerText || e.getAttribute("aria-label") || e.getAttribute("placeholder") || "").trim().toLowerCase();
  let el = null;
  if (t.startsWith("text:")) {
    const want = t.slice(5).trim().toLowerCase();
    const all = [...document.querySelectorAll("button, a, [role=button], [role=tab], [role=menuitem], [role=option], [role=radio], [role=checkbox], label, summary, li")].filter(vis);
    el = all.find((e) => words(e) === want) ?? all.find((e) => words(e).startsWith(want)) ?? all.find((e) => words(e).includes(want));
  } else if (t.startsWith("field:")) {
    const want = t.slice(6).trim().toLowerCase();
    const label = [...document.querySelectorAll("label")].filter(vis).find((l) => words(l).startsWith(want));
    if (label) {
      el = (label.htmlFor && document.getElementById(label.htmlFor)) || label.parentElement?.querySelector("input:not([type=hidden]), select, textarea, button[role=combobox], [role=radiogroup], canvas");
    }
    el ??= [...document.querySelectorAll("input, textarea")].filter(vis).find((i) => (i.getAttribute("placeholder") || i.getAttribute("aria-label") || "").toLowerCase().startsWith(want)) ?? null;
  } else el = [...document.querySelectorAll(t)].find(vis) ?? null;
  if (!el) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, tag: el.tagName };
})()`;

/** One tab, with the helpers the shoot scripts use. */
export async function openPage(browser, { base, signedOut = false }) {
  // A signed-out page gets its own cookie jar, so it can sit beside a signed-in one.
  const ctx = signedOut ? (await browser.send("Target.createBrowserContext")).browserContextId : undefined;
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId: ctx });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  // A code form's page runs in a sandboxed frame. Its scripts may live in this
  // page's process or one of their own, so every frame's context is tracked
  // with the session it answers on.
  const frames = new Map(); // session + context id → { id, session }
  const childSessions = new Set();
  browser.listeners.add((msg) => {
    if (msg.method === "Target.attachedToTarget" && msg.sessionId === sessionId && msg.params.targetInfo.type === "iframe") {
      const child = msg.params.sessionId;
      childSessions.add(child);
      browser.send("Runtime.enable", {}, child).catch(() => {});
      return;
    }
    const mine = msg.sessionId === sessionId || childSessions.has(msg.sessionId);
    if (!mine) return;
    if (msg.method === "Runtime.executionContextCreated") {
      const c = msg.params.context;
      if (c.auxData?.isDefault === false) return;
      frames.set(`${msg.sessionId}:${c.id}`, { id: c.id, session: msg.sessionId });
    } else if (msg.method === "Runtime.executionContextDestroyed") {
      frames.delete(`${msg.sessionId}:${msg.params.executionContextId}`);
    } else if (msg.method === "Runtime.executionContextsCleared") {
      for (const k of [...frames.keys()]) if (k.startsWith(`${msg.sessionId}:`)) frames.delete(k);
    }
  });
  await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });

  // Requests in flight, by id. A response counts as done (the body of a small
  // JSON answer follows at once), and anything older than a few seconds is a
  // stream or a lost event, not something to wait for.
  const inflight = new Map();
  const busy = () => {
    const now = Date.now();
    for (const [id, at] of inflight) if (now - at > 2500) inflight.delete(id);
    return inflight.size;
  };
  let lastActivity = Date.now();
  const errors = [];
  browser.listeners.add((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Network.requestWillBeSent") {
      inflight.set(msg.params.requestId, Date.now());
      lastActivity = Date.now();
    } else if (msg.method === "Network.responseReceived" || msg.method === "Network.loadingFinished" || msg.method === "Network.loadingFailed") {
      inflight.delete(msg.params.requestId);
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
          if (window.top === window) window.name = ${lit(d.kind === "desktop" ? "" : `lcs-device:${d.kind}`)};
          localStorage.setItem("ln.dark", ${lit(dark ? "1" : "0")});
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
    /**
     * Go to another screen the way a click in the app would (no reload), which is
     * several times quicker than loading the page again. Falls back to a full
     * load when the app isn't up yet.
     */
    async route(path, { settle = 500, timeout = 20000 } = {}) {
      const ready = await page.eval(`location.origin === ${lit(new URL(base).origin)} && !!document.querySelector('[data-ui~="shell"]')`).catch(() => false);
      if (!ready) return page.goto(path, { settle: Math.max(settle, 700), timeout });
      errors.length = 0;
      lastActivity = Date.now();
      await page.eval(`(() => { history.pushState({}, "", ${lit(path)}); dispatchEvent(new PopStateEvent("popstate", { state: {} })); const m = document.querySelector('[data-ui~="main"]'); if (m) m.scrollTop = 0; })()`);
      await page.idle({ settle, timeout });
    },
    /** Network quiet for `settle` ms (and fonts in). */
    async idle({ settle = 700, timeout = 25000 } = {}) {
      const start = Date.now();
      await sleep(250);
      while (Date.now() - start < timeout) {
        if (busy() === 0 && Date.now() - lastActivity > settle) break;
        await sleep(80);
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
      const ok = await page.eval(`fetch("/api/auth/dev-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: ${lit(userId)} }) }).then(r => r.status)`);
      if (ok !== 200) throw new Error("dev sign-in failed: " + ok);
    },
    /** Mark every form's tutorial as skipped for this person, so none starts by itself in the middle of a screenshot. */
    async quietTours() {
      return page.eval(`(async () => {
        const get = (p) => fetch("/api" + p).then((r) => (r.ok ? r.json() : []));
        const [basic, code] = await Promise.all([get("/builder/forms"), get("/apps/projects")]);
        const ids = [...(Array.isArray(basic) ? basic : []), ...(Array.isArray(code) ? code : [])].map((f) => f.id);
        let n = 0;
        for (const id of ids) {
          const r = await fetch("/api/tutorials/" + encodeURIComponent("form:" + id), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 9999, status: "skipped", step: null, steps: null }) });
          if (r.ok) n++;
        }
        return n + " of " + ids.length;
      })()`);
    },
    async api(path) {
      return page.eval(`fetch(${lit("/api" + path)}).then(r => r.ok ? r.json() : { __status: r.status })`);
    },
    /** Centre of the first visible element matching a CSS selector, or whose text matches `text:…`. */
    async locate(target) {
      return page.eval(LOCATE(target));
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
    // ── Inside a code form's frame ──────────────────────────────────────────
    /** The frame a code form's page is running in: its context, and where the frame sits on screen. */
    async appFrame() {
      const box = await page.eval(`(() => { const f = document.querySelector("iframe[sandbox]"); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
      if (!box) throw new Error("no code form frame on this screen");
      // The newest context that is a code form's document (it has #root and isn't this page).
      for (const ctx of [...frames.values()].reverse()) {
        try {
          const r = await browser.send("Runtime.evaluate", { expression: `!!document.getElementById("root") && window.top !== window`, contextId: ctx.id, returnByValue: true }, ctx.session);
          if (r.result?.value === true) return { ctx, box };
        } catch {
          /* a context that has gone */
        }
      }
      throw new Error("the code form's frame hasn't loaded");
    },
    async frameEval(expression) {
      const { ctx } = await page.appFrame();
      const r = await browser.send("Runtime.evaluate", { expression, contextId: ctx.id, awaitPromise: true, returnByValue: true }, ctx.session);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    /** Like locate(), inside the frame; the point comes back in this page's coordinates. */
    async frameLocate(target) {
      const { ctx, box } = await page.appFrame();
      const r = await browser.send("Runtime.evaluate", { expression: LOCATE(target), contextId: ctx.id, returnByValue: true }, ctx.session);
      const at = r.result?.value;
      return at ? { ...at, x: box.x + at.x, y: box.y + at.y } : null;
    },
    async frameClick(target, { optional = false } = {}) {
      const at = await page.frameLocate(target);
      if (!at) {
        if (optional) return false;
        throw new Error("nothing to click in the form: " + target);
      }
      await page.clickAt(at.x, at.y);
      return true;
    },
    /** Wait until something matching shows up in the frame (or the page, with `inPage`). */
    async waitFor(target, { timeout = 12000, inPage = false } = {}) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const at = await (inPage ? page.locate(target) : page.frameLocate(target)).catch(() => null);
        if (at) return at;
        await sleep(250);
      }
      throw new Error("never appeared: " + target);
    },
    /** A squiggle with the pointer held down, for a signature box. `at` is its centre. */
    async scribble(at, { w = 160, h = 40 } = {}) {
      const pts = [];
      for (let i = 0; i <= 12; i++) pts.push({ x: at.x - w / 2 + (w * i) / 12, y: at.y + Math.sin(i * 1.3) * (h / 2) });
      if (page.device?.touch) {
        await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pts[0]] });
        for (const p of pts.slice(1)) await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] });
        await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...pts[0] });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", ...pts[0], button: "left", clickCount: 1 });
        for (const p of pts.slice(1)) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...p, button: "left", buttons: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...pts[pts.length - 1], button: "left", clickCount: 1 });
      }
      await sleep(300);
    },
    /** Offline or back online, as the browser sees it. */
    async offline(on) {
      await send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(400);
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
        for (const el of m.querySelectorAll('[class*="overflow"], [class*="scroll"]')) {
          const s = getComputedStyle(el);
          if ((s.overflowY === "auto" || s.overflowY === "scroll") && s.maxHeight === "none" && el.scrollHeight - el.clientHeight > more && el.clientHeight > 200) more = el.scrollHeight - el.clientHeight;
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
