// Code forms and library components live in the database, not in git. This
// reads and writes them on the LOCAL site only (http://localhost:4233), through
// the site's own API, so a redesign can be tried here and released later on
// purpose.
//
//   node design/glass-tools/forms.mjs pull <dir>                  every form's files and every component, to a folder
//   node design/glass-tools/forms.mjs push-form <slug> <dir>      save a form's changed files as its draft, then build
//   node design/glass-tools/forms.mjs publish <slug> "<note>"     publish the form's draft (locally)
//   node design/glass-tools/forms.mjs push-component <name> <dir> "<note>"   save a new version of a component
//   node design/glass-tools/forms.mjs status                      every form and component, with its local revision
//
// It refuses any address that isn't this computer.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const API = process.env.LOCAL_API ?? "http://localhost:4233";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(API)) throw new Error("Local only: " + API);
const USER = process.env.LOCAL_USER ?? "cmwp8qtm90000bh933if2q4yb";
const KEY_FILE = resolve(process.env.LOCALAPPDATA ?? ".", "glass-local-mcp-key.txt");

let cookie = "";
async function signIn() {
  const r = await fetch(API + "/api/auth/dev-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: USER }) });
  if (!r.ok) throw new Error("dev sign-in failed " + r.status);
  cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
async function api(method, path, body) {
  if (!cookie) await signIn();
  const r = await fetch(API + "/api" + path, { method, headers: { cookie, "content-type": "application/json", origin: API }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${text.slice(0, 600)}`), { status: r.status, body: json });
  return json;
}

/** A local API key for the site's MCP tools (components have no other API), made once and kept in %LOCALAPPDATA%. */
async function mcpKey() {
  if (existsSync(KEY_FILE)) return readFileSync(KEY_FILE, "utf8").trim();
  const made = await api("POST", "/admin/api-keys", { name: "Glass redesign (local)", scopes: ["forms:build", "apps:build"] });
  writeFileSync(KEY_FILE, made.key);
  return made.key;
}
let rpcId = 0;
async function mcp(name, args = {}) {
  const key = await mcpKey();
  const r = await fetch(API + "/mcp", {
    method: "POST",
    headers: { authorization: "Bearer " + key, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: name === "tools/list" ? "tools/list" : "tools/call", params: name === "tools/list" ? {} : { name, arguments: args } }),
  });
  const out = await r.json();
  if (out.error) throw new Error(`${name}: ${out.error.message}`);
  if (name === "tools/list") return out.result.tools;
  const text = (out.result?.content ?? []).map((c) => c.text ?? "").join("\n");
  if (out.result?.isError) throw new Error(`${name}: ${text.slice(0, 800)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function walk(dir, base = dir, out = {}) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, base, out);
    else out[relative(base, p).replace(/\\/g, "/")] = readFileSync(p, "utf8");
  }
  return out;
}
function save(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    const p = join(dir, path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
}

const [cmd, a, b, c] = process.argv.slice(2);

if (cmd === "tools") {
  for (const t of await mcp("tools/list")) console.log(t.name);
} else if (cmd === "call") {
  console.log(JSON.stringify(await mcp(a, b ? JSON.parse(b) : {}), null, 1).slice(0, 20000));
} else if (cmd === "pull") {
  const dir = resolve(a);
  const projects = await api("GET", "/apps/projects");
  for (const p of projects) {
    const d = await api("GET", `/apps/projects/${p.id}`);
    save(join(dir, "forms", p.slug), d.files);
    console.log(`form ${p.slug}  rev ${d.revision}  live v${d.liveVersion}  ${Object.keys(d.files).length} files`);
  }
  const comps = await mcp("list_components");
  const list = Array.isArray(comps) ? comps : comps.components ?? [];
  for (const cmp of list) {
    const full = await mcp("get_component", { name: cmp.name });
    save(join(dir, "components", cmp.name), full.files ?? {});
    console.log(`component ${cmp.name}  v${full.version ?? cmp.version}`);
  }
  const built = await api("GET", "/builder/forms");
  for (const f of built) {
    const d = await api("GET", `/builder/forms/${f.id}`);
    save(join(dir, "basic"), { [`${f.slug}.json`]: JSON.stringify(d.draft ?? d.doc ?? d, null, 1) });
  }
} else if (cmd === "status") {
  const projects = await api("GET", "/apps/projects");
  for (const p of projects) console.log(`form       ${p.slug.padEnd(24)} rev ${String(p.revision).padEnd(4)} live v${p.liveVersion}${p.unpublishedChanges ? "  (unpublished changes)" : ""}`);
  const comps = await mcp("list_components");
  for (const cmp of Array.isArray(comps) ? comps : comps.components ?? []) console.log(`component  ${cmp.name.padEnd(24)} v${cmp.version}`);
} else if (cmd === "push-form") {
  const projects = await api("GET", "/apps/projects");
  const p = projects.find((x) => x.slug === a);
  if (!p) throw new Error("no form " + a);
  const now = await api("GET", `/apps/projects/${p.id}`);
  const local = walk(resolve(b));
  const files = { ...now.files };
  const changed = [];
  for (const [path, text] of Object.entries(local)) {
    if (path.startsWith("_components/")) continue;
    // Compare without regard to line endings; keep the form's own.
    const norm = (s) => s.replace(/\r\n/g, "\n");
    if (now.files[path] === undefined || norm(now.files[path]) !== norm(text)) {
      files[path] = now.files[path]?.includes("\r\n") ? norm(text).replace(/\n/g, "\r\n") : norm(text);
      changed.push(path);
    }
  }
  if (!changed.length) {
    console.log(`${a}: nothing changed (rev ${now.revision})`);
  } else {
    const saved = await api("PUT", `/apps/projects/${p.id}`, { files, revision: now.revision });
    const build = await api("POST", `/apps/projects/${p.id}/build`, {}).catch((e) => ({ failed: e.message }));
    console.log(`${a}: saved rev ${saved.revision}  (${changed.join(", ")})  build: ${build.failed ? "FAILED " + build.failed : build.ok === false ? "FAILED " + JSON.stringify(build.problems).slice(0, 800) : "ok"}`);
  }
} else if (cmd === "publish") {
  const projects = await api("GET", "/apps/projects");
  const p = projects.find((x) => x.slug === a);
  if (!p) throw new Error("no form " + a);
  const out = await api("POST", `/apps/projects/${p.id}/publish`, { note: b ?? "Glass redesign (local)" });
  console.log(`${a}: published v${out.liveVersion} (rev ${out.revision})`);
} else if (cmd === "push-component") {
  const files = walk(resolve(b));
  const before = await mcp("get_component", { name: a });
  const norm = (s) => s.replace(/\r\n/g, "\n");
  const same = Object.keys(files).length === Object.keys(before.files ?? {}).length && Object.entries(files).every(([k, v]) => before.files?.[k] !== undefined && norm(before.files[k]) === norm(v));
  if (same) console.log(`${a}: nothing changed (v${before.version})`);
  else {
    const out = await mcp("save_component", { name: a, files, note: c ?? "Glass redesign (local)", description: before.description, category: before.category });
    console.log(`${a}: saved`, typeof out === "string" ? out.slice(0, 300) : JSON.stringify(out).slice(0, 300));
  }
} else {
  console.log("commands: pull <dir> | status | push-form <slug> <dir> | publish <slug> [note] | push-component <name> <dir> [note] | tools | call <tool> <json>");
}
