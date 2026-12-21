import { Worker } from "node:worker_threads";

/**
 * Runs a code form's server code in isolation.
 *
 * Each call gets a fresh QuickJS interpreter (a separate JavaScript engine
 * compiled to WebAssembly) inside a worker thread: no Node APIs, no file
 * system, no network, no process — only the functions handed to it below, with
 * a memory cap and a deadline. The server code sees `ctx.db` and friends as
 * ordinary synchronous calls; each one is a message to the main thread (which
 * runs the real query with Prisma) while the worker waits on Atomics.wait.
 *
 * The worker source is a string so it runs the same under tsx (dev) and the
 * compiled build (Docker) with no extra file to copy.
 */

const WORKER_SOURCE = String.raw`
const { parentPort } = require("node:worker_threads");
const { newQuickJSWASMModule } = require("quickjs-emscripten");
const modP = newQuickJSWASMModule();
const decoder = new TextDecoder();
// Every host call this worker makes, across all its jobs, gets the next number: a reply carries
// the number of the call it answers, so one meant for an earlier call is never taken for this one.
let callSeq = 0;

parentPort.on("message", async (job) => {
  const logs = [];
  let result;
  try {
    const mod = await modP;
    // [0] reply ready, [1] its length, [2] the call it answers.
    const ctrl = new Int32Array(job.sab, 0, 4);
    const bytes = new Uint8Array(job.sab, 16);
    const rt = mod.newRuntime();
    rt.setMemoryLimit(job.memoryBytes);
    rt.setMaxStackSize(1024 * 1024);
    // The deadline is for the code itself: time spent waiting on the database moves it on, so a slow
    // query doesn't use up a report's budget. Waits have their own total (job.hostBudgetMs).
    let deadline = Date.now() + job.timeoutMs;
    let hostSpent = 0;
    rt.setInterruptHandler(() => Date.now() > deadline);
    const vm = rt.newContext();
    try {
      const hostCall = vm.newFunction("__hostCall", (nameH, argsH) => {
        const name = vm.getString(nameH);
        const args = vm.getString(argsH);
        if (hostSpent >= job.hostBudgetMs) return vm.newString(JSON.stringify({ error: "The database took too long to answer." }));
        const id = ++callSeq;
        Atomics.store(ctrl, 0, 0);
        const started = Date.now();
        parentPort.postMessage({ type: "host", name, args, id });
        Atomics.wait(ctrl, 0, 0, Math.min(job.hostTimeoutMs, job.hostBudgetMs - hostSpent));
        const took = Date.now() - started;
        hostSpent += took;
        deadline += took;
        if (Atomics.load(ctrl, 0) !== 1 || Atomics.load(ctrl, 2) !== id) return vm.newString(JSON.stringify({ error: "The database took too long to answer." }));
        const len = Atomics.load(ctrl, 1);
        return vm.newString(decoder.decode(bytes.slice(0, len)));
      });
      vm.setProp(vm.global, "__hostCall", hostCall);
      hostCall.dispose();
      const logFn = vm.newFunction("__log", (h) => { if (logs.length < 200) logs.push(vm.getString(h).slice(0, 4000)); });
      vm.setProp(vm.global, "__log", logFn);
      logFn.dispose();

      for (const [label, code] of [["bootstrap", job.bootstrap], ["server", job.bundle], ["call", job.call]]) {
        const r = vm.evalCode(code, label + ".js");
        if (r.error) { const e = vm.dump(r.error); r.error.dispose(); throw Object.assign(new Error(typeof e === "object" && e ? (e.message || JSON.stringify(e)) : String(e)), { stack: e && e.stack }); }
        r.value.dispose();
      }
      // Let promises (async hooks / actions) settle.
      for (let i = 0; i < 10000; i++) {
        const out = vm.getProp(vm.global, "__out");
        const v = vm.typeof(out) === "string" ? vm.getString(out) : null;
        out.dispose();
        if (v !== null) { result = JSON.parse(v); break; }
        const jobs = rt.executePendingJobs();
        if (jobs.error) { const e = vm.dump(jobs.error); jobs.error.dispose(); throw new Error(typeof e === "object" && e ? e.message : String(e)); }
        if (jobs.value === 0) {
          const again = vm.getProp(vm.global, "__out");
          const done = vm.typeof(again) === "string";
          again.dispose();
          if (!done) throw new Error("The server code's promise never settled.");
        }
      }
    } finally {
      vm.dispose();
      rt.dispose();
    }
  } catch (err) {
    const msg = String(err && err.message || err);
    result = { ok: false, error: /interrupted/i.test(msg) ? "The server code ran too long and was stopped." : /out of memory/i.test(msg) ? "The server code used too much memory." : msg, stack: err && err.stack ? String(err.stack) : undefined };
  }
  parentPort.postMessage({ type: "done", result, logs });
});
`;

/**
 * The guest-side runtime: `@lcs/server`, and ctx built on top of __hostCall.
 * Values cross the boundary as JSON text only.
 */
export const GUEST_BOOTSTRAP = String.raw`
globalThis.__out = undefined;
const __h = (name, args) => {
  const r = JSON.parse(__hostCall(name, JSON.stringify(args === undefined ? null : args)));
  if (r && r.error) { const e = new Error(r.error); e.fromHost = true; if (r.userError) e.userError = true; throw e; }
  return r ? r.value : undefined;
};
const __fmt = (a) => { try { return typeof a === "string" ? a : JSON.stringify(a); } catch (e) { return String(a); } };
globalThis.console = { log: (...a) => __log(a.map(__fmt).join(" ")), info: (...a) => __log(a.map(__fmt).join(" ")), warn: (...a) => __log("warn: " + a.map(__fmt).join(" ")), error: (...a) => __log("error: " + a.map(__fmt).join(" ")) };
class UserError extends Error { constructor(m) { super(m); this.name = "UserError"; this.userError = true; } }
globalThis.__lcsModules = { "@lcs/server": { defineServer: (d) => d, UserError } };
const __entriesApi = (form) => ({
  find: (q) => __h("entries.find", { form, q: q || {} }),
  count: (q) => __h("entries.count", { form, q: q || {} }),
  get: (id) => __h("entries.get", { form, id }),
});
const __otherForm = (form) => ({
  entries: { ...__entriesApi(form), create: (entry) => __h("entries.create", { form, entry: entry || {} }) },
  collections: { list: (name) => __h("collections.list", { form, name }), get: (name, id) => __h("collections.get", { form, name, id }) },
});
// New York time without Intl time zones (QuickJS has none): US daylight saving
// runs from 2:00 on the second Sunday of March to 2:00 on the first Sunday of November.
const __sunday = (y, m, n) => { const first = (7 - new Date(Date.UTC(y, m, 1)).getUTCDay()) % 7; return 1 + first + (n - 1) * 7; };
const __nyOffset = (ms) => { const y = new Date(ms).getUTCFullYear(); const s = Date.UTC(y, 2, __sunday(y, 2, 2), 7); const e = Date.UTC(y, 10, __sunday(y, 10, 1), 6); return ms >= s && ms < e ? -4 : -5; };
const __local = (iso) => { const ms = typeof iso === "number" ? iso : Date.parse(iso); return new Date(ms + __nyOffset(ms) * 3600000); };
const __time = {
  partsOf: (iso) => { const l = __local(iso); return { day: l.toISOString().slice(0, 10), hour: l.getUTCHours(), weekday: (l.getUTCDay() + 6) % 7 }; },
  dayOf: (iso) => __local(iso).toISOString().slice(0, 10),
  startOfDay: (day) => { const off = __nyOffset(Date.parse(day + "T12:00:00Z")); return new Date(Date.parse(day + "T00:00:00Z") - off * 3600000).toISOString(); },
  addDays: (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); },
  minutesBetween: (a, b) => (Date.parse(b) - Date.parse(a)) / 60000,
};
globalThis.__makeCtx = (base) => ({
  ...base,
  db: {
    entries: { ...__entriesApi(null), update: (id, data, opts) => __h("entries.update", { id, data, opts: opts || {} }) },
    collections: {
      list: (name) => __h("collections.list", { name }),
      get: (name, id) => __h("collections.get", { name, id }),
      put: (name, id, data) => __h("collections.put", { name, id, data }),
      remove: (name, id) => __h("collections.remove", { name, id }),
    },
    form: (slug) => __otherForm(slug),
  },
  roster: {
    site: (x) => __h("roster.site", { x }),
    sites: (opts) => __h("roster.sites", { all: Boolean(opts && opts.all) }),
    resident: (id) => __h("roster.resident", { id }),
    residents: (x, opts) => __h("roster.residents", { x, opts: opts || {} }),
    clientInfo: (id) => __h("roster.clientInfo", { id }),
    logActivity: (tenantId, opts) => __h("roster.logActivity", { tenantId, label: opts && opts.label, occurredAt: opts && opts.occurredAt }),
  },
  caseload: {
    residents: (q) => __h("caseload.residents", q || {}),
    tenant: (id) => __h("caseload.tenant", { id }),
    timeline: (id, q) => __h("caseload.timeline", { id, before: q && q.before, limit: q && q.limit }),
    leads: (q) => __h("caseload.leads", q || {}),
    applicants: (q) => __h("caseload.applicants", q || {}),
    signOffs: () => __h("caseload.signOffs", {}),
    settleTask: (t) => __h("caseload.settleTask", t || {}),
    assignLead: (a) => __h("caseload.assignLead", a || {}),
    unassigned: (q) => __h("caseload.unassigned", q || {}),
    leadChoices: (q) => __h("caseload.leadChoices", q || {}),
  },
  email: {
    send: (m) => __h("email.send", m || {}),
  },
  notify: {
    send: (n) => __h("notify.send", n || {}),
    route: (event, m) => __h("notify.route", { event, message: m || {} }),
  },
  people: (ids) => __h("people", { ids: Array.isArray(ids) ? ids : [] }),
  calendar: {
    events: (q) => __h("calendar.events", { q: q || {} }),
    categories: () => __h("calendar.categories", {}),
    rooms: (q) => __h("calendar.rooms", { q: q || {} }),
    create: (event) => __h("calendar.create", { event }),
    form: {
      list: (ref) => __h("calendar.form.list", { ref }),
      create: (event, opts) => __h("calendar.form.create", { event, opts: opts || {} }),
      update: (id, change) => __h("calendar.form.update", { id, change: change || {} }),
      setPending: (id, pending) => __h("calendar.form.setPending", { id, pending }),
      remove: (id, opts) => __h("calendar.form.remove", { id, opts: opts || {} }),
    },
  },
  directory: (q) => __h("directory", { q: q || {} }),
  files: {
    read: (ref) => __h("files.read", typeof ref === "string" ? { fileId: ref } : { ref }),
    keep: (refs, opts) => __h("files.keep", { ids: Array.isArray(refs) ? refs : [], forever: !!(opts && opts.forever) }),
    release: (refs) => __h("files.release", { ids: Array.isArray(refs) ? refs : [] }),
  },
  jobs: { list: (entryId) => __h("jobs.list", { entryId }), retry: (id, override) => __h("jobs.retry", { id, override }) },
  time: __time,
  log: (...a) => __log(a.map(__fmt).join(" ")),
});
globalThis.__settle = (p) => Promise.resolve(p).then(
  (v) => { globalThis.__out = JSON.stringify({ ok: true, value: v === undefined ? null : v }); },
  (e) => { globalThis.__out = JSON.stringify({ ok: false, error: String(e && e.message || e), userError: !!(e && e.userError), stack: e && e.stack ? String(e.stack) : undefined }); }
);
`;

export interface SandboxResult {
  ok: boolean;
  value?: unknown;
  error?: string;
  userError?: boolean;
  stack?: string;
  logs: string[];
  /** How long it ran once it had a worker (its database calls included). */
  ranMs?: number;
}

export type HostHandler = (name: string, args: any) => Promise<unknown>;

interface Slot {
  worker: Worker;
  busy: boolean;
  /** Running something nobody is waiting on by name (a dashboard's cards); see BACKGROUND_MAX. */
  background: boolean;
  /**
   * Where host-call replies are written, kept with the worker: it runs one call
   * at a time. (A fresh 16 MB buffer per call — every save, every action — was
   * freed only when V8 got round to it, and on a one-core App Service plan the
   * API ran out of memory between collections.)
   */
  sab: SharedArrayBuffer;
  /**
   * The host call the worker is waiting on now (its id). A reply to any other call —
   * one that took longer than the worker would wait, possibly from an earlier job on
   * this slot run for someone else — is dropped, never written where this one reads.
   */
  waitingOn: number;
}

/**
 * Workers for the whole site. Most of a run is spent waiting on the database, not
 * computing, so more of them than the server has cores is fine; each is started
 * only when it's first needed.
 */
const POOL_SIZE = 4;
/**
 * How many of them the dashboards' cards may have at once. One dashboard asks every
 * form for its cards together, and with the pool to themselves those held up whoever
 * was saving a form: the rest of the pool is always there for a save or a page.
 */
const BACKGROUND_MAX = 3;
const pool: Slot[] = [];
const waiting: ((s: Slot) => void)[] = [];
const waitingBackground: ((s: Slot) => void)[] = [];
let backgroundRunning = 0;
const REPLY_BYTES = 16 * 1024 * 1024;
/** All of one run's database calls together, on top of its own time budget. */
const HOST_BUDGET_MS = 20_000;

function spawn(): Slot {
  const slot: Slot = { worker: new Worker(WORKER_SOURCE, { eval: true }), busy: false, background: false, sab: new SharedArrayBuffer(16 + REPLY_BYTES), waitingOn: 0 };
  slot.worker.unref();
  slot.worker.on("error", (err) => console.error("[apps] sandbox worker failed:", err));
  return slot;
}

/** A worker for this now, or null when it has to wait its turn. */
function take(background: boolean): Slot | null {
  if (background && backgroundRunning >= BACKGROUND_MAX) return null;
  let slot = pool.find((s) => !s.busy);
  if (!slot) {
    if (pool.length >= POOL_SIZE) return null;
    slot = spawn();
    pool.push(slot);
  }
  slot.busy = true;
  slot.background = background;
  if (background) backgroundRunning++;
  return slot;
}

function acquire(background: boolean): Promise<Slot> {
  const slot = take(background);
  if (slot) return Promise.resolve(slot);
  return new Promise((resolve) => (background ? waitingBackground : waiting).push(resolve));
}

/** Give it back, and start whoever is next: someone waiting on a save or a page before any dashboard. */
function release(slot: Slot) {
  if (slot.background) backgroundRunning--;
  slot.busy = false;
  slot.background = false;
  for (const [queue, background] of [[waiting, false], [waitingBackground, true]] as const) {
    if (!queue.length) continue;
    const next = take(background);
    if (next) queue.shift()!(next);
  }
}

function replace(slot: Slot) {
  const i = pool.indexOf(slot);
  void slot.worker.terminate();
  const fresh = spawn();
  // It stands in for the one that broke until release() hands it back.
  fresh.busy = slot.busy;
  fresh.background = slot.background;
  if (i >= 0) pool[i] = fresh;
  return fresh;
}

/**
 * Run `call` (guest code that ends with __settle(...)) against a server
 * bundle. Host calls from the guest are answered by `onHost`. `background`:
 * a dashboard's cards, which let saves and pages go first (BACKGROUND_MAX).
 */
export async function runInSandbox(opts: { bundle: string; call: string; onHost: HostHandler; timeoutMs?: number; background?: boolean }): Promise<SandboxResult> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  let slot = await acquire(opts.background ?? false);
  const began = Date.now();
  const sab = slot.sab;
  const ctrl = new Int32Array(sab, 0, 4);
  const bytes = new Uint8Array(sab, 16);
  const encoder = new TextEncoder();

  return new Promise<SandboxResult>((resolve) => {
    let finished = false;
    // Wall-clock backstop: the interpreter's own deadline stops loops in guest
    // code, but not a guest stuck waiting on a host call that never returns.
    const killer = setTimeout(() => finish({ ok: false, error: "The server code ran too long and was stopped.", logs: [] }, true), timeoutMs + HOST_BUDGET_MS + 5000);

    const finish = (r: SandboxResult, broken = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(killer);
      slot.worker.off("message", onMessage);
      if (broken) slot = replace(slot);
      release(slot);
      resolve({ ...r, ranMs: Date.now() - began });
    };

    const onMessage = async (msg: { type: string; name?: string; args?: string; id?: number; result?: SandboxResult; logs?: string[] }) => {
      if (msg.type === "done") return finish({ ...(msg.result as SandboxResult), logs: msg.logs ?? [] });
      if (msg.type !== "host") return;
      // The worker makes one call at a time and waits only on its latest.
      const mySlot = slot;
      const id = msg.id ?? 0;
      mySlot.waitingOn = id;
      let reply: string;
      try {
        const value = await opts.onHost(msg.name!, JSON.parse(msg.args ?? "null"));
        reply = JSON.stringify({ value: value === undefined ? null : value });
      } catch (err) {
        // A refusal meant for the person (View as) reaches them as the action's error, like a UserError.
        reply = JSON.stringify({ error: err instanceof Error ? err.message : String(err), ...(err instanceof Error && (err as { userError?: boolean }).userError ? { userError: true } : {}) });
      }
      // Too late: this run has ended, or the worker gave up on this call and moved on. The slot (and
      // its buffer) may already be answering someone else's run, so nothing is written.
      if (finished || mySlot.waitingOn !== id) return;
      let buf = encoder.encode(reply);
      if (buf.length > REPLY_BYTES) buf = encoder.encode(JSON.stringify({ error: "That query returned too much data; ask for less (limit, dates)." }));
      bytes.set(buf);
      Atomics.store(ctrl, 1, buf.length);
      Atomics.store(ctrl, 2, id);
      Atomics.store(ctrl, 0, 1);
      Atomics.notify(ctrl, 0);
    };

    slot.worker.on("message", onMessage);
    slot.worker.postMessage({
      sab,
      bootstrap: GUEST_BOOTSTRAP,
      bundle: opts.bundle,
      call: opts.call,
      timeoutMs,
      hostTimeoutMs: 10_000,
      hostBudgetMs: HOST_BUDGET_MS,
      memoryBytes: 64 * 1024 * 1024,
    });
  });
}
