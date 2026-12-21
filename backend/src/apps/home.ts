import { prisma } from "../prisma.js";
import type { CurrentUser } from "../auth/middleware.js";
import { access, loadApp, runAction, type LoadedApp } from "./runtime.js";
import { roleAllowed } from "./project.js";

/**
 * Code forms on the Forms home. A form that sets form.json "home": { "action": "home" }
 * has that server action run as the person whenever the home screen loads; what it
 * returns becomes "Needs your attention" items and stat tiles that open the form.
 *
 *   { attention: [{ title, detail, action, page, params, tone }], tiles: [{ label, value, hint, page, params, action }] }
 *
 * A tile's `action` names the button on the form's counts card ("Report an incident").
 *
 * Each person's answers are kept: for a minute they're used as they are, and after that
 * they're still shown at once while the form is asked again behind them. A form with
 * nothing kept yet joins when it's ready (`waiting`), and one that fails is left out, so
 * neither a slow form nor a broken one holds up the home screen.
 */

export interface AppAttentionItem {
  id: string;
  kind: "app";
  icon: string | null;
  formTitle: string;
  tone: "warn" | "info";
  title: string;
  detail: string;
  action: string;
  href: string;
}

export interface AppTile {
  id: string;
  /** The form's slug: the home dashboard gives each form's counts a widget of their own. */
  form: string;
  icon: string | null;
  formTitle: string;
  label: string;
  value: string;
  hint: string | null;
  /** The button on the form's counts card on the home dashboard (the first tile's that has one; else "Open"). */
  action: string | null;
  href: string;
}

/** More than there are; only so a mistake can't start hundreds. */
const MAX_FORMS = 40;
/** An answer this recent is used as it is. */
const TTL_MS = 60_000;
/** An older one is still shown while the form is asked again, up to this age (a shift). */
const KEEP_MS = 12 * 3600_000;
/** With ?partial=1: how long the first answer waits, so quick forms are in it rather than a moment later. */
const FIRST_ANSWER_MS = 400;
/** Without it (a copy of the site from before it could ask again): everything at once, less any form slower than this. */
const WHOLE_ANSWER_MS = 4000;
/** A form still working after this long isn't waited for any more; its answer is kept for next time. */
const GIVE_UP_MS = 30_000;
/** Slower than this is worth a line in the dev log. */
const SLOW_MS = 3000;
const MAX_KEPT = 5000;

/** Published builds don't change without a new version, so keep each one parsed. */
const apps = new Map<string, { version: number; app: LoadedApp }>();
/** A code form whose home cards this person gets (whether or not it has anything to show right now). */
export interface AppHomeForm {
  slug: string;
  title: string;
  icon: string | null;
}

type Cards = { form: AppHomeForm; attention: AppAttentionItem[]; tiles: AppTile[] };

/** What's kept of one form's cards for one person. */
interface Kept {
  /** The latest answer; a null value is a failure, not asked again for a minute either. */
  answer?: { at: number; value: Cards | null };
  /** Being asked now. Never twice at once, however many tabs are open. */
  run?: { since: number; done: Promise<void> };
}
const kept = new Map<string, Kept>();

const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, max) : "");

function hrefFor(slug: string, page: unknown, params: unknown) {
  const p = typeof page === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(page) ? `/${page}` : "";
  const q = new URLSearchParams();
  if (params && typeof params === "object" && !Array.isArray(params)) {
    for (const [k, v] of Object.entries(params as Record<string, unknown>).slice(0, 10)) if (v !== null && v !== undefined) q.set(k.slice(0, 40), String(v).slice(0, 200));
  }
  const qs = q.toString();
  return `/apps/${slug}${p}${qs ? `?${qs}` : ""}`;
}

function shape(app: LoadedApp, value: unknown): Cards {
  const v = (value && typeof value === "object" ? value : {}) as { attention?: unknown; tiles?: unknown };
  const slug = app.form.slug;
  const formTitle = app.manifest.title;
  const icon = app.manifest.icon ?? null;
  const attention: AppAttentionItem[] = (Array.isArray(v.attention) ? v.attention : []).slice(0, 5).flatMap((raw, i) => {
    const a = (raw ?? {}) as Record<string, unknown>;
    const title = text(a.title, 140);
    if (!title) return [];
    return [{
      id: `app:${slug}:${i}`,
      kind: "app" as const,
      icon,
      formTitle,
      tone: a.tone === "warn" ? ("warn" as const) : ("info" as const),
      title,
      detail: text(a.detail, 240) || formTitle,
      action: text(a.action, 30) || "Open",
      href: hrefFor(slug, a.page, a.params),
    }];
  });
  const tiles: AppTile[] = (Array.isArray(v.tiles) ? v.tiles : []).slice(0, 3).flatMap((raw, i) => {
    const t = (raw ?? {}) as Record<string, unknown>;
    const label = text(t.label, 40);
    const value = text(t.value, 20);
    if (!label || !value) return [];
    return [{ id: `app:${slug}:tile:${i}`, form: slug, icon, formTitle, label, value, hint: text(t.hint, 60) || null, action: text(t.action, 24) || null, href: hrefFor(slug, t.page, t.params) }];
  });
  return { form: { slug, title: formTitle, icon }, attention, tiles };
}

/**
 * Whose answer it is: the person, and everything about them that decides what a form tells them.
 * Someone moved to another site or role (or seen through View as) starts afresh rather than being
 * shown, even for a moment, what they could see before.
 */
const personKey = (u: CurrentUser) =>
  JSON.stringify([u.userId, u.name, u.email, u.roleKey, u.title, [...u.permissions].sort(), u.siteIds && [...u.siteIds].sort(), [...u.groupIds].sort(), u.viewAs ? [u.viewAs.userId, u.viewAs.act] : null]);

const loading = new Map<string, Promise<LoadedApp | null>>();

/** The published form, parsed once per version (and read once, when several people ask together). */
async function publishedApp(formId: string, version: number): Promise<LoadedApp | null> {
  const hit = apps.get(formId);
  if (hit?.version === version) return hit.app;
  const key = `${formId}:${version}`;
  let load = loading.get(key);
  if (!load) {
    load = (async () => {
      const form = await prisma.builtForm.findUnique({ where: { id: formId } });
      if (!form) return null;
      const app = await loadApp(form, false);
      apps.set(formId, { version, app });
      return app;
    })().finally(() => loading.delete(key));
    loading.set(key, load);
  }
  return load;
}

/** Ask the form for its cards and keep the answer. */
async function ask(app: LoadedApp, user: CurrentUser, action: string): Promise<Cards | null> {
  try {
    const r = await runAction(app, user, action, { home: true }, { forCards: true });
    if (r.ranMs && r.ranMs > SLOW_MS) console.warn(`[apps] ${app.form.slug}'s dashboard cards took ${(r.ranMs / 1000).toFixed(1)} s`);
    if (r.ok) return shape(app, r.value);
    console.warn(`[apps] ${app.form.slug} home action failed: ${r.error}`);
  } catch (err) {
    console.warn(`[apps] ${app.form.slug} home action failed:`, err);
  }
  return null;
}

/**
 * One form's cards for this person: what's kept, being asked again when it's older than a minute.
 * Null when they don't get this form's cards. That's checked every time, before anything kept is used.
 */
async function lookUp(formId: string, version: number, user: CurrentUser): Promise<{ form: AppHomeForm; kept: Kept } | null> {
  const app = await publishedApp(formId, version);
  const home = app?.manifest.home;
  if (!app || !home) return null;
  const isDev = user.permissions.includes("apps.develop" as never) || user.permissions.includes("forms.manage" as never);
  if (!access(app, user).canOpen || !roleAllowed(home.roles, user.roleKey, isDev)) return null;

  const key = `${formId}:${version}:${personKey(user)}`;
  const mine = kept.get(key) ?? {};
  // Put back last, so the ones dropped below are the ones longest unused.
  kept.delete(key);
  kept.set(key, mine);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);

  const age = mine.answer ? Date.now() - mine.answer.at : Infinity;
  if (age > KEEP_MS) mine.answer = undefined;
  if (age >= TTL_MS && !mine.run) {
    const run = { since: Date.now(), done: Promise.resolve() };
    run.done = ask(app, user, home.action).then((value) => {
      mine.answer = { at: Date.now(), value };
      mine.run = undefined;
    });
    mine.run = run;
  }
  return { form: { slug: app.form.slug, title: app.manifest.title, icon: app.manifest.icon ?? null }, kept: mine };
}

const within = (ms: number, work: Promise<unknown>) => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
};

export interface AppHomeCards {
  /** Every form whose cards this person gets, those still working included. */
  forms: AppHomeForm[];
  attention: AppAttentionItem[];
  tiles: AppTile[];
  /** Forms (slugs) with nothing to show yet: their cards are on the way. */
  waiting: string[];
  /** Ask again in this many ms, for those and for anything being refreshed. Null: this is all of it, up to date. */
  again: number | null;
}

/**
 * Every code form's home cards for this person, and the forms they came from:
 * every form whose home action ran for them, even with nothing to count today
 * (a form's counts come and go), so the dashboard can offer its counts widget.
 *
 * `partial`: answer at once with what's kept, and soon with what isn't, leaving the rest
 * for when it's asked again. Otherwise one answer with everything up to date in it.
 */
export async function appHomeCards(user: CurrentUser, { partial = false } = {}): Promise<AppHomeCards> {
  const forms = await prisma.builtForm.findMany({
    where: { kind: "code", status: { in: ["published", "closed"] }, liveVersion: { gt: 0 }, homeAction: true },
    select: { id: true, liveVersion: true },
    orderBy: { title: "asc" },
    take: MAX_FORMS,
  });
  const upToDate = (k: Kept) => Boolean(k.answer && Date.now() - k.answer.at < TTL_MS);
  // Each one's place is filled in as it's found (undefined until then).
  const found: (Awaited<ReturnType<typeof lookUp>> | undefined)[] = forms.map(() => undefined);
  await within(
    partial ? FIRST_ANSWER_MS : WHOLE_ANSWER_MS,
    Promise.all(
      forms.map(async (f, i) => {
        found[i] = await lookUp(f.id, f.liveVersion, user).catch((err) => {
          console.warn(`[apps] home cards for ${f.id} failed:`, err);
          return null;
        });
        const k = found[i]?.kept;
        if (k && !(partial ? k.answer : upToDate(k))) await k.run?.done;
      })
    )
  );

  const out: AppHomeCards = { forms: [], attention: [], tiles: [], waiting: [], again: null };
  // Often at first, then less: most forms answer within a second or two.
  const askAgain = (since: number) => (out.again = Math.min(out.again ?? Infinity, Date.now() - since < 5000 ? 700 : 2000));
  for (const f of found) {
    if (f === null) continue;
    if (f === undefined) {
      // Not even read yet (the first dashboard after a restart).
      if (partial) askAgain(Date.now());
      continue;
    }
    const { answer, run } = f.kept;
    const working = partial && run && Date.now() - run.since < GIVE_UP_MS ? run : null;
    if (working) askAgain(working.since);
    if (answer?.value && (partial || upToDate(f.kept))) {
      out.forms.push(answer.value.form);
      out.attention.push(...answer.value.attention);
      out.tiles.push(...answer.value.tiles);
    } else if (working && !answer) {
      out.forms.push(f.form);
      out.waiting.push(f.form.slug);
    }
  }
  return out;
}
