import type { Tenant } from "@prisma/client";
import { prisma } from "../prisma.js";
import type { CurrentUser } from "../auth/middleware.js";
import { access, loadLiveApp } from "../apps/runtime.js";
import { entryResidentsReady } from "./entryResidents.js";
import { canUseBuiltForm } from "./staffGroups.js";

/**
 * A resident's recent activity, from every form — what their roster page,
 * get_resident and a code form's roster.resident show.
 *
 * The activity log (TenantActivity) is only written when a form is filled in
 * the app, so on its own it misses entries that arrived another way: imports,
 * the Gravity Forms incident sync, entries saved before a form logged activity.
 * The entries themselves are the record, so this reads them:
 *
 *   1. entries about the resident (FormEntry.tenantId: code forms, and a basic
 *      form's first resident field);
 *   2. entries at their site that name them inside the answers (an Encounter's
 *      attendees, a basic form's second resident field), noted when each entry is
 *      saved (services/entryResidents.ts). Until older entries have been gone
 *      through once, the answers are searched instead: a roster id is a cuid, so
 *      finding it in the JSON is exact, but slow;
 *   3. the activity log, for what isn't an entry here: old-site (Gravity Forms)
 *      submissions, API check-ins, server code's roster.logActivity.
 *
 * Voided entries and form previews never show. Reading this changes nothing:
 * the review clock is still kept by recordActivity (services/roster.ts).
 */

export type ResidentActivityItem = {
  id: string;
  /** "form" for an entry here; otherwise the log's source ("gravity_forms", "api", …). */
  source: string;
  label: string | null;
  externalRef: string | null;
  occurredAt: Date;
  recordedBy: string | null;
  /** An entry on this site: which one, and its form. */
  entryId?: string;
  formSlug?: string;
  formKind?: string;
  /** Where the entry opens, for the person asking: a basic form's entry page, a code form's own page for one entry. */
  link?: string;
};

export type ResidentFormSummary = { formId: string; title: string; slug: string; kind: string; count: number; lastAt: Date };

/** Entries that name them in the answers: enough to cover anyone's, without a runaway scan. */
const MENTION_CAP = 500;
/** server code's roster.logActivity has no entry id: one within this long of an entry of the same form is that entry. */
const SAME_ENTRY_MS = 15 * 60 * 1000;

export async function residentActivity(t: Pick<Tenant, "id" | "siteId">, user: CurrentUser | undefined, take = 25): Promise<{ activities: ResidentActivityItem[]; formSummary: ResidentFormSummary[] }> {
  const live = { status: "active", source: { not: "preview" } } as const;
  const select = { id: true, formId: true, occurredAt: true, createdByName: true } as const;
  const namesThem = (await entryResidentsReady()) ? { residents: { some: { tenantId: t.id } } } : { data: { contains: `"${t.id}"` } };
  const [direct, counts, mentions, log] = await Promise.all([
    prisma.formEntry.findMany({ where: { tenantId: t.id, ...live }, orderBy: { occurredAt: "desc" }, take, select }),
    prisma.formEntry.groupBy({ by: ["formId"], where: { tenantId: t.id, ...live }, _count: { _all: true }, _max: { occurredAt: true } }),
    prisma.formEntry.findMany({
      where: { siteId: t.siteId, ...live, ...namesThem, OR: [{ tenantId: null }, { tenantId: { not: t.id } }] },
      orderBy: { occurredAt: "desc" },
      take: MENTION_CAP,
      select,
    }),
    prisma.tenantActivity.findMany({ where: { tenantId: t.id }, orderBy: { occurredAt: "desc" }, take }),
  ]);

  // The log's entries that are no longer live (voided since) stay off the list.
  const loggedEntryIds = [...new Set(log.map((a) => entryIdOf(a.externalRef)).filter((x): x is string => Boolean(x)))];
  const formIds = [...new Set([...direct, ...mentions].map((e) => e.formId).concat(counts.map((c) => c.formId)))];
  const [loggedEntries, forms] = await Promise.all([
    loggedEntryIds.length ? prisma.formEntry.findMany({ where: { id: { in: loggedEntryIds } }, select: { id: true, status: true } }) : Promise.resolve([]),
    formIds.length ? prisma.builtForm.findMany({ where: { id: { in: formIds } }, select: { id: true, title: true, slug: true, kind: true } }) : Promise.resolve([]),
  ]);
  const formById = new Map(forms.map((f) => [f.id, f]));
  const linkFor = await entryLinks(forms, user);
  const entryStatus = new Map(loggedEntries.map((e) => [e.id, e.status]));

  const entries = [...direct, ...mentions.slice(0, take)];
  const entryIds = new Set(entries.map((e) => e.id));
  const fromEntries: ResidentActivityItem[] = entries.map((e) => {
    const f = formById.get(e.formId);
    return {
      id: e.id,
      source: "form",
      label: f?.title ?? null,
      externalRef: e.id,
      occurredAt: e.occurredAt,
      recordedBy: e.createdByName,
      entryId: e.id,
      formSlug: f?.slug,
      formKind: f?.kind,
      link: linkFor.get(e.formId)?.(e.id),
    };
  });

  const fromLog: ResidentActivityItem[] = log
    .filter((a) => {
      const ref = entryIdOf(a.externalRef);
      if (ref && entryIds.has(ref)) return false; // the entry is listed itself
      if (ref && entryStatus.has(ref)) return entryStatus.get(ref) === "active"; // an entry here, not in the window: show unless voided
      if (ref && a.source === "form") return false; // a form's entry that has since been deleted
      if (a.source === "form" && !a.externalRef)
        return !fromEntries.some((e) => e.label === a.label && Math.abs(e.occurredAt.getTime() - a.occurredAt.getTime()) < SAME_ENTRY_MS);
      return true;
    })
    .map((a) => ({ id: a.id, source: a.source, label: a.label, externalRef: a.externalRef, occurredAt: a.occurredAt, recordedBy: a.recordedBy }));

  const activities = [...fromEntries, ...fromLog].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()).slice(0, take);

  // Per form: how many entries name them and the latest one.
  const summary = new Map<string, { count: number; lastAt: Date }>();
  for (const c of counts) summary.set(c.formId, { count: c._count._all, lastAt: c._max.occurredAt ?? new Date(0) });
  for (const m of mentions) {
    const s = summary.get(m.formId);
    if (s) {
      s.count += 1;
      if (m.occurredAt > s.lastAt) s.lastAt = m.occurredAt;
    } else summary.set(m.formId, { count: 1, lastAt: m.occurredAt });
  }
  const formSummary = [...summary]
    .flatMap(([formId, s]) => {
      const f = formById.get(formId);
      return f ? [{ formId, title: f.title, slug: f.slug, kind: f.kind, count: s.count, lastAt: s.lastAt }] : [];
    })
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());

  return { activities, formSummary };
}

/** A code form's page for one entry when form.json doesn't name it (entries.open): the names the forms use. */
const ENTRY_PAGES = ["entry", "incident", "assessment", "request", "record"];

/**
 * Per form, how one of its entries opens for this person: a basic form's entry page (it checks the entry
 * itself), a code form's page for one entry (/apps/<slug>/<page>?id=, the page's own server code checks
 * the entry). No link when they can't open the form or that page, or the code form has no such page.
 */
async function entryLinks(forms: { id: string; slug: string; kind: string }[], user: CurrentUser | undefined): Promise<Map<string, (id: string) => string>> {
  const out = new Map<string, (id: string) => string>();
  if (!user || user.guest) return out;
  await Promise.all(
    forms.map(async (f) => {
      if (f.kind !== "code") {
        if (canUseBuiltForm(user, f.id)) out.set(f.id, (id) => `/f/${f.slug}/entries/${id}`);
        return;
      }
      try {
        const app = await loadLiveApp(f.id);
        const a = access(app, user);
        if (!a.canOpen) return;
        const named = app.manifest.entries?.open;
        const page = named
          ? a.pages.find((p) => p.id === named)
          : ENTRY_PAGES.map((id) => a.pages.find((p) => p.id === id && p.hidden)).find(Boolean);
        if (page) out.set(f.id, (id) => `/apps/${f.slug}/${page.id}?id=${encodeURIComponent(id)}`);
      } catch {
        // Not published (or no longer a code form): its entries stay plain text.
      }
    })
  );
  return out;
}

/** A log row's entry id: code forms log the entry id, basic forms "<entry id>:<field id>"; other sources aren't entries here. */
function entryIdOf(ref: string | null): string | null {
  if (!ref) return null;
  const id = ref.split(":")[0];
  return /^c[a-z0-9]{20,30}$/.test(id) ? id : null;
}
