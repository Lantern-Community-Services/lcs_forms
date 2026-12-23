// Keeps the files the browser and the server must share identical.
//   backend/src/forms/engine.ts      → frontend/src/lib/formEngine.ts   (form rules)
//   backend/src/calendar/recurrence.ts → frontend/src/lib/recurrence.ts (which days a repeating event is on)
//   frontend/tailwind.theme.ts       → backend/src/apps/tailwindTheme.ts (design tokens for code forms' CSS)
//   backend/src/apps/sdk.d.ts        → frontend/public/app-runtime/lcs-sdk.d.ts (code-form SDK types)
//                                    → backend/src/apps/sdkText.ts (the same, as a string the server serves)
//   frontend/src + app-runtime (every t("…") / tx("…") / tKey("…") in files that import lib/i18n)
//                                    → backend/src/services/siteText.ts (the site's words a language can translate)
// `--check` exits 1 when a copy is out of date (for CI).
//   npm run sync:engine      write the copies
//   npm run check:engine     verify they match
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const NL = String.fromCharCode(10);
const CRLF = String.fromCharCode(13) + NL;
const unix = (s) => s.split(CRLF).join(NL);
const banner = (from) => "// GENERATED from " + from + " by `npm run sync:engine` (backend). Do not edit here." + NL;

const COPIES = [
  ["backend/src/forms/engine.ts", "frontend/src/lib/formEngine.ts", (from, text) => banner(from) + text],
  ["backend/src/calendar/recurrence.ts", "frontend/src/lib/recurrence.ts", (from, text) => banner(from) + text],
  ["frontend/tailwind.theme.ts", "backend/src/apps/tailwindTheme.ts", (from, text) => banner(from) + text],
  ["backend/src/apps/sdk.d.ts", "frontend/public/app-runtime/lcs-sdk.d.ts", (from, text) => banner(from) + text],
  ["backend/src/apps/sdk.d.ts", "backend/src/apps/sdkText.ts", (from, text) => banner(from) + "export const SDK_TYPES = " + JSON.stringify(text) + ";" + NL],
];

// A JS string literal's value ("…", '…' or `…` with no \${}): its escapes read the way JavaScript reads them.
const ESCAPES = { n: NL, t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };
function unquote(lit) {
  const body = lit.slice(1, -1);
  let out = "";
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") {
      out += body[i];
      continue;
    }
    const c = body[++i];
    if (c in ESCAPES) out += ESCAPES[c];
    else if (c === "x") {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (c === "u" && body[i + 1] === "{") {
      const end = body.indexOf("}", i);
      out += String.fromCodePoint(parseInt(body.slice(i + 2, end), 16));
      i = end;
    } else if (c === "u") {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 5), 16));
      i += 4;
    } else if (c === NL || c === "\r") {
      // A line continuation: nothing.
    } else out += c; // \\ \' \" \` and any other escaped character stand for themselves
  }
  return out;
}

// The site's own words: the first argument of t() / tKey() in every frontend file that imports
// lib/i18n. Only plain literals count ("…", '…', or `…` with no ${}), which is why pages pass literals.
function siteText() {
  // The code-form frame (frontend/app-runtime) shows some of the site's words too: the host sends it
  // the site's words in the page's language (src/apps/AppFrame.tsx).
  const dirs = [resolve(root, "frontend/src"), resolve(root, "frontend/app-runtime")];
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?)$/.test(name)) files.push(p);
    }
  };
  for (const dir of dirs) if (existsSync(dir)) walk(dir);
  const found = new Set();
  const call = /\b(?:t|tx|tKey)\(\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.)*`)/g;
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    if (!/from\s+["'](?:@\/lib\/i18n|(?:\.\.?\/)+(?:lib\/)?i18n)["']/.test(text)) continue;
    for (const m of text.matchAll(call)) {
      const value = unquote(m[1]);
      if (value.trim()) found.add(value);
    }
  }
  const list = [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return "// GENERATED from frontend/src and frontend/app-runtime (every t(\"…\") and tKey(\"…\") in files that import lib/i18n) by `npm run sync:engine` (backend). Do not edit here." + NL +
    "export const SITE_TEXT: readonly string[] = [" + NL + list.map((w) => "  " + JSON.stringify(w) + "," + NL).join("") + "];" + NL;
}

const check = process.argv.includes("--check");
let stale = 0;
for (const [from, to, make] of COPIES) {
  const src = resolve(root, from);
  if (!existsSync(src)) continue;
  const want = make(from, unix(readFileSync(src, "utf8")));
  const dest = resolve(root, to);
  if (check) {
    const have = existsSync(dest) ? unix(readFileSync(dest, "utf8")) : "";
    if (have !== want) {
      console.error(to + " is out of date. Run: npm run sync:engine (in backend/)");
      stale++;
    }
  } else {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, want);
    console.log("Wrote " + to);
  }
}
{
  const to = "backend/src/services/siteText.ts";
  const want = siteText();
  const dest = resolve(root, to);
  if (check) {
    const have = existsSync(dest) ? unix(readFileSync(dest, "utf8")) : "";
    if (have !== want) {
      console.error(to + " is out of date. Run: npm run sync:engine (in backend/)");
      stale++;
    }
  } else {
    writeFileSync(dest, want);
    console.log("Wrote " + to);
  }
}
if (check && stale) process.exit(1);
if (check) console.log("Shared copies match.");
