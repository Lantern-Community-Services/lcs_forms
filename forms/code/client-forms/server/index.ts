import { defineServer, UserError, type Ctx } from "@lcs/server";
import type { FileRef } from "@lcs/sdk";
import { DOC, isDocId, type DocId } from "../lib/docs";
import { paperFor } from "../lib/paper";
import { check, clean, expiryOf, summaryOf } from "../lib/validate";
import type { Draft, OnFile, Signed, Status, StatusRow } from "../lib/types";

/**
 * Client Forms on the server. Each signed document is one entry. beforeCreate checks it
 * again with the same rules as the page (lib/validate.ts) and fills in who, where, when
 * and until when. "status" says what each client at a site has on file (for anyone
 * working there: no answers, just which documents and when). "printDocuments" lays
 * entries out as their paper forms, for exports and the record page's Print.
 */

const READERS = new Set(["admin", "main_office", "site_manager", "site_staff"]);
const isFile = (f: unknown): f is FileRef => Boolean(f && typeof f === "object" && typeof (f as FileRef).fileId === "string");
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** May this person read entries at this site? */
function canRead(ctx: Ctx, siteId: string | null): boolean {
  const u = ctx.user;
  if (!u || u.guest) return false;
  if (!READERS.has(u.roleKey) && !u.permissions.includes("forms.manage")) return false;
  return u.siteIds === null || (siteId !== null && u.siteIds.includes(siteId));
}

export default defineServer({
  beforeCreate(entry, ctx) {
    const d = (entry.data ?? {}) as Partial<Draft>;
    if (!isDocId(d.doc)) return { errors: { doc: "Which form is this?" } };
    const doc = DOC[d.doc];
    if (!entry.site) return { errors: { site: "Choose the site." } };
    const name = entry.resident?.name ?? str(d.name, 120);
    if (!name) return { errors: { name: "Who is it for?" } };
    const signedOn = ctx.time.dayOf(entry.occurredAt);
    const answers = clean(doc, (d.answers ?? {}) as Record<string, unknown>);
    const problems = check(doc, answers, "en", signedOn);
    if (Object.keys(problems).length) return { errors: problems };
    const refused = doc.canRefuse === true && d.clientRefused === true;
    if (!refused && !isFile(d.clientSignature)) return { errors: { clientSignature: "The client needs to sign." } };
    if ((doc.staff || refused) && !isFile(d.staffSignature)) return { errors: { staffSignature: "Staff need to sign." } };
    const data: Signed = {
      doc: doc.id,
      docTitle: doc.title.en,
      version: doc.version,
      lang: d.lang === "es" ? "es" : "en",
      name,
      tenantId: entry.resident?.id ?? null,
      unit: entry.resident?.unit ?? (str(d.unit, 30) || null),
      siteCode: entry.site.code,
      siteName: entry.site.name,
      // entry.site arrives without its address; the roster has it.
      siteAddress: entry.site.address ?? ctx.roster.site(entry.site.code)?.address ?? null,
      siteType: entry.site.siteType,
      caresId: entry.resident?.caresId ?? null,
      bed: entry.resident?.bed ?? null,
      answers,
      clientSignature: refused ? null : (d.clientSignature as FileRef),
      clientRefused: refused,
      staffSignature: isFile(d.staffSignature) ? d.staffSignature : null,
      staffName: isFile(d.staffSignature) ? ctx.user?.name ?? null : null,
      staffTitle: doc.staff?.title ? str(d.staffTitle, 80) || null : null,
      signedOn,
      expiresOn: expiryOf(doc, signedOn, answers),
      summary: summaryOf(doc, answers),
    };
    return { data };
  },

  actions: {
    /** Each client at a site with what they have on file, and the site's address and type (for the wording). */
    status(args: { site: string }, ctx): Status {
      const site = ctx.roster.site(String(args?.site ?? ""));
      if (!site) throw new UserError("You don't have access to that site.");
      const rows = new Map<string, StatusRow>();
      for (const r of ctx.roster.residents(site.id)) rows.set(r.id, { tenantId: r.id, name: r.name, unit: r.unit, docs: {}, lapsed: {}, refusals: 0, lastRefusal: null });
      const found = ctx.db.entries.find<Pick<Signed, "doc" | "tenantId" | "signedOn" | "expiresOn">>({ siteId: site.id, status: "active", fields: ["doc", "tenantId", "signedOn", "expiresOn"], order: "oldest", limit: 20000 });
      for (const e of found) {
        const row = e.data.tenantId ? rows.get(e.data.tenantId) : undefined;
        if (!row || !isDocId(e.data.doc)) continue;
        const id: DocId = e.data.doc;
        if (DOC[id].event) {
          row.refusals++;
          row.lastRefusal = e.data.signedOn;
          continue;
        }
        if (e.data.expiresOn && e.data.expiresOn < ctx.today) {
          if ((row.lapsed[id] ?? "") < e.data.expiresOn) row.lapsed[id] = e.data.expiresOn;
          continue;
        }
        const was = row.docs[id];
        const now: OnFile = { entryId: e.id, signedOn: e.data.signedOn, expiresOn: e.data.expiresOn, count: (was?.count ?? 0) + 1 };
        // Several information releases: the one ending soonest is the one to show.
        if (was && was.expiresOn && now.expiresOn && was.expiresOn < now.expiresOn) now.expiresOn = was.expiresOn;
        row.docs[id] = now;
      }
      for (const row of rows.values()) for (const id of Object.keys(row.docs) as DocId[]) delete row.lapsed[id];
      return { day: ctx.today, siteName: site.name, siteType: site.siteType, address: site.address, rows: [...rows.values()] };
    },

    /** Entries as their paper forms (form.json "pdf", and the record page's Print), only ones this person may read. */
    printDocuments(args: { ids: string[]; lang?: "en" | "es" }, ctx) {
      const ids = (Array.isArray(args?.ids) ? args.ids : []).filter((x): x is string => typeof x === "string").slice(0, 40);
      const documents = [];
      for (const id of ids) {
        const e = ctx.db.entries.get<Signed>(id);
        if (!e || !isDocId(e.data?.doc) || !canRead(ctx, e.siteId)) continue;
        const img = (ref: FileRef | null) => {
          if (!ref) return undefined;
          try {
            return ctx.files.read(ref);
          } catch (err) {
            ctx.log("signature not read:", err instanceof Error ? err.message : String(err));
            return undefined;
          }
        };
        const lang = args?.lang === "en" || args?.lang === "es" ? args.lang : undefined;
        documents.push({ entryId: e.id, ...paperFor({ id: e.id, data: e.data, status: e.status, createdByName: e.createdByName }, { client: img(e.data.clientSignature), staff: img(e.data.staffSignature) }, lang) });
      }
      return { documents, title: "Client forms" };
    },
  },
});
