import { sendFile } from "./upload";
import type { LanguageInfo } from "./languages";
import { createContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, API_BASE, ApiError } from "./api";
import { rememberSites } from "./siteNames";
import type { Field, FieldTypeInfo, FormDoc, Values } from "./formEngine";

/** Built forms: the admin builder's reads and writes, and filling in / reading entries. */

export type FormStatus = "draft" | "published" | "closed" | "archived";

export interface BuiltFormSummary {
  id: string;
  slug: string;
  title: string;
  status: FormStatus;
  liveVersion: number;
  revision: number;
  unpublishedChanges: boolean;
  fieldCount: number;
  access: "signed_in" | "roles" | "public";
  icon: string | null;
  entryCount: number;
  lastEntryAt: string | null;
  catalogLinkId: string | null;
  createdByName: string;
  updatedByName: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BuiltFormDetail {
  id: string;
  slug: string;
  title: string;
  status: FormStatus;
  revision: number;
  liveVersion: number;
  unpublishedChanges: boolean;
  draft: FormDoc;
  live: FormDoc | null;
  catalogLinkId: string | null;
  createdByName: string;
  updatedByName: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Who a form or a category is open to. All empty = everyone. */
export interface Audience {
  groupIds: string[];
  titles: string[];
  /** Site types: everyone approved for an active site of one of them. */
  siteTypes: string[];
  userIds: string[];
}

/** A form's own limit, and the limit of the catalog category its card is in (which applies too). */
export interface FormAccess {
  audience: Audience;
  category: { id: string; name: string; audience: Audience } | null;
}

export interface BuilderReference {
  fieldTypes: FieldTypeInfo[];
  expressionFunctions: string[];
  codeBlockApi: string;
  roles: { key: string; name: string }[];
  mailConfigured: boolean;
  blank: FormDoc;
}

export interface DocProblem {
  path: string;
  message: string;
}

export interface ImportResult {
  created: { id: string; slug: string; title: string; entries: number }[];
  warnings: string[];
  failed: { title: string; problems: DocProblem[] }[];
}

export interface FillData {
  form: { id: string; slug: string; title: string; status: FormStatus; version: number; isDraft: boolean };
  doc: FormDoc;
  closed: string | null;
  user: { name: string; email: string } | null;
  canReadEntries: boolean;
  /** How many entries this person sees: all, their sites' (and their own), or only their own. */
  entriesReach?: "all" | "site" | "own" | null;
  isAdmin: boolean;
  /** Opened through someone's share link: whose, and until when. */
  share?: { sharedBy: string; expiresAt: string | null };
  /** The languages it can be filled in, its own first, each with the form's own words in it (lib/languages.tsx). */
  languages?: LanguageInfo[];
}

export interface EntryRow {
  id: string;
  formVersion: number;
  values: Values;
  site: { name: string; code: string } | null;
  source: string;
  /** Filled through this employee's share link. */
  sharedByName?: string | null;
  status: "active" | "voided";
  starred: boolean;
  createdByName: string;
  createdAt: string;
  /** The device it was filled on, and the seconds from the first answer to submitting (null when unknown). */
  deviceKind: "phone" | "tablet" | "desktop" | null;
  fillSeconds: number | null;
  /** The language it was filled in ("es"…); null: the form's own, or not recorded. */
  language?: string | null;
  updatedAt: string;
  updatedByName: string | null;
  voidedAt: string | null;
  voidedByName: string | null;
  voidReason: string | null;
  /** Archived: dealt with and put away (hidden from the list unless asked for). */
  archivedAt?: string | null;
  archivedByName?: string | null;
  /** Follow-up (backend services/followUp.ts): null when the form doesn't track it. */
  followUp: {
    status: "open" | "done";
    doneAt: string | null;
    doneByName: string | null;
    note: string | null;
    reminders: number;
    /** What was filled in when it was marked done. A password is never kept: emailed: true. */
    values?: FollowUpValue[];
    /** Its checklist so far, when the form has one (entries list only). */
    checked?: number;
    checkTotal?: number;
  } | null;
  /** Signatures signed after filing (backend services/signOff.ts): null when it needs none. */
  signOff?: { status: "waiting" | "done"; signed: string[] } | null;
  noteCount?: number;
}

/** One signature an entry needs after filing (a supervisor's), as it stands. */
export interface SignOffState {
  id: string;
  label: string;
  state: "waiting" | "signed";
  /** backup: signed by one of its backup people. */
  signed: { byId: string | null; byName: string; at: string; backup?: boolean } | null;
  /** Who signs it, in words. */
  who: string;
  whatToDo: string | null;
  /** Questions the signer fills in as they sign (a license number). */
  fields: Field[];
  canSign: boolean;
  /** Why this person can't (they filed it). */
  cantSignWhy: string | null;
  /** The sign-off it waits for (its label) while that one isn't signed; nobody is asked yet. */
  after?: string | null;
  /** Who else is asked if it waits afterDays, and whether they have been (they can sign it too then). */
  backup?: { who: string; afterDays: number; asked: boolean } | null;
}

export interface EntryList {
  form: { id: string; slug: string; title: string; status: FormStatus; version: number };
  doc: FormDoc;
  total: number;
  items: EntryRow[];
  /** The Site filter's choices: sites with an entry under the other filters. */
  sites?: { id: string; name: string; count: number }[];
  canVoid: boolean;
  /** This person can archive entries and bring them back. */
  canArchive?: boolean;
  isAdmin: boolean;
  /** The form tracks follow-ups. */
  followUp: boolean;
  /** all: every entry; site: their sites' and their own; own: their own and the ones they were told about. */
  reach: "all" | "site" | "own";
}

export interface EntryNote {
  id: string;
  /** "history": someone changed answers — the body is JSON EntryHistory. */
  kind: "note" | "system" | "history";
  authorName: string;
  body: string;
  createdAt: string;
}

/** One answer an edit changed (backend forms/entries.ts EntryChange). A signature shows as "signed". */
export interface EntryChange {
  field: string;
  label: string;
  /** The section or heading it's under. */
  group?: string;
  from: unknown;
  to: unknown;
}

/** A "history" note's body: an edit and what it changed. */
export interface EntryHistory {
  kind: "edit";
  changes: EntryChange[];
}

export interface EntryDetail {
  form: { id: string; slug: string; title: string };
  doc: FormDoc;
  entry: EntryRow;
  notes: EntryNote[];
  newerId: string | null;
  olderId: string | null;
  canVoid: boolean;
  /** This person can archive the entry and bring it back. */
  canArchive?: boolean;
  isAdmin: boolean;
  /** This person can mark the follow-up done or reopen it. */
  canFollowUp: boolean;
  /** What they fill in when they mark it done. */
  followUpFields?: DoneField[];
  /** The things to tick off one by one, as they stand on this entry. */
  followUpChecklist?: CheckState[];
  /** Marked done before and opened again: marking it done again tells nobody unless tellAgain. */
  followUpDoneBefore?: boolean;
  /** The signatures it needs after filing, and whether this person can sign each now. */
  signOffs?: SignOffState[];
  /** A clinical record (settings.clinical): the 42 CFR Part 2 notice it's printed with. */
  clinicalNotice?: string | null;
  /** Whether this person can change its answers: as an Admin, or adding to it later (the form's settings.editLater). */
  editAs?: "admin" | "staff" | null;
  /** Its answers' fingerprint, sent back with an edit: if someone else changed them since, the edit is refused. */
  revision?: string;
}

/** A follow-up checklist item on one entry (backend services/followUp.ts). */
export interface CheckState {
  id: string;
  label: string;
  help?: string;
  done: { at: string; byName: string } | null;
  /** Taken off this entry's list: not needed for this person. */
  removed?: { at: string; byName: string } | null;
}

/** A follow-up checklist item as set up on the form. */
export interface CheckItem {
  id: string;
  label: string;
  help?: string;
  /** Only on entries whose answer to this field is one of these. */
  when?: { field: string; values: string[] };
}

export type DoneFieldType = "text" | "email" | "textarea" | "date" | "password";
/** A follow-up's done field (backend services/followUp.ts). */
export interface DoneField {
  id: string;
  label: string;
  type: DoneFieldType;
  required: boolean;
  help?: string;
  /** What the box starts with: {tags} from the entry's answers. */
  defaultValue?: string;
  /** That, filled in for this entry (entry page only). */
  prefill?: string;
}
export interface FollowUpValue {
  id: string;
  label: string;
  value: string | null;
  emailed?: boolean;
}

export const builderKeys = {
  all: ["builder"] as const,
  list: (archived: boolean) => ["builder", "list", archived] as const,
  form: (id: string) => ["builder", "form", id] as const,
  versions: (id: string) => ["builder", "versions", id] as const,
  reference: ["builder", "reference"] as const,
  fill: (slug: string) => ["fill", slug] as const,
  entries: (slug: string, qs: string) => ["fill", slug, "entries", qs] as const,
  entry: (slug: string, id: string) => ["fill", slug, "entry", id] as const,
};

export function useBuiltForms(archived = false) {
  return useQuery({ queryKey: builderKeys.list(archived), queryFn: () => api.get<BuiltFormSummary[]>(`/builder/forms${archived ? "?archived=1" : ""}`) });
}

export function useBuiltForm(id: string | undefined) {
  return useQuery({ queryKey: builderKeys.form(id ?? ""), queryFn: () => api.get<BuiltFormDetail>(`/builder/forms/${id}`), enabled: Boolean(id), refetchOnWindowFocus: false });
}

export function useBuilderReference() {
  return useQuery({ queryKey: builderKeys.reference, queryFn: () => api.get<BuilderReference>("/builder/reference"), staleTime: 5 * 60_000 });
}

export function useFormVersions(id: string, enabled: boolean) {
  return useQuery({
    queryKey: builderKeys.versions(id),
    queryFn: () => api.get<{ version: number; note: string | null; publishedByName: string; createdAt: string }[]>(`/builder/forms/${id}/versions`),
    enabled,
  });
}

/**
 * The share link a form is being filled through (/s/<token>): the fill page
 * provides it, so file uploads go with it (FormRenderer's FileInput).
 */
export const FillShareContext = createContext<string | null>(null);

/** share: filling in through someone's share link (/s/<token>). */
export function useFillForm(slug: string | undefined, share?: string | null) {
  return useQuery({
    queryKey: [...builderKeys.fill(slug ?? ""), share ?? null],
    queryFn: () => api.get<FillData>(`/f/${slug}${share ? `?share=${encodeURIComponent(share)}` : ""}`),
    enabled: Boolean(slug),
    retry: (n, err) => !(err instanceof ApiError && [401, 403, 404].includes(err.status)) && n < 1,
    refetchOnWindowFocus: false,
  });
}

// Entries name their site, so a Site question's answer can show its name (lib/siteNames.ts).
export function useEntries(slug: string, qs: string) {
  return useQuery({
    queryKey: builderKeys.entries(slug, qs),
    queryFn: () => api.get<EntryList>(`/f/${slug}/entries?${qs}`).then((d) => (rememberSites(d.items.map((e) => e.site)), d)),
    placeholderData: (prev) => prev,
  });
}

export function useEntry(slug: string, id: string) {
  return useQuery({ queryKey: builderKeys.entry(slug, id), queryFn: () => api.get<EntryDetail>(`/f/${slug}/entries/${id}`).then((d) => (rememberSites([d.entry.site]), d)) });
}

export const builderApi = {
  create: (body: { title?: string; doc?: FormDoc; slug?: string }) => api.post<BuiltFormDetail>("/builder/forms", body),
  save: (id: string, body: { doc: FormDoc; revision: number; slug?: string }) => api.put<BuiltFormDetail>(`/builder/forms/${id}`, body),
  validate: (doc: unknown) => api.post<{ ok: boolean; problems: DocProblem[]; doc: FormDoc | null }>("/builder/validate", { doc }),
  publish: (id: string, note?: string) => api.post<BuiltFormDetail>(`/builder/forms/${id}/publish`, { note }),
  setStatus: (id: string, status: FormStatus) => api.post<BuiltFormDetail>(`/builder/forms/${id}/status`, { status }),
  duplicate: (id: string) => api.post<BuiltFormDetail>(`/builder/forms/${id}/duplicate`),
  remove: (id: string, withEntries = false) => api.delete(`/builder/forms/${id}`, { withEntries }),
  setCatalog: (id: string, categoryId: string | null) => api.put<BuiltFormDetail>(`/builder/forms/${id}/catalog`, { categoryId }),
  audience: (id: string) => api.get<FormAccess>(`/builder/forms/${id}/audience`),
  setAudience: (id: string, body: Audience) => api.put<{ audience: Audience }>(`/builder/forms/${id}/audience`, body),
  versionDoc: (id: string, v: number) => api.get<FormDoc>(`/builder/forms/${id}/versions/${v}`),
  restoreVersion: (id: string, v: number) => api.post<BuiltFormDetail>(`/builder/forms/${id}/versions/${v}/restore`),
  import: (payload: unknown, opts: { withEntries?: boolean; publish?: boolean } = {}) => api.post<ImportResult>("/builder/import", { payload, ...opts }),
  /** Download forms as an .lcsform.json bundle. */
  exportFile: async (ids: string[], opts: { entries?: boolean } = {}) => {
    const qs = new URLSearchParams({ ids: ids.join(","), ...(opts.entries ? { entries: "1" } : {}) });
    await downloadGet(`/builder/export?${qs}`, "forms.lcsform.json");
  },
};

export const fillApi = {
  /** formVersion: the published version the page showed, so a late upload is checked against the fields the person saw. */
  /** draftId: the draft in the person's account these answers were kept as; removed once they're filed. */
  submit: (slug: string, body: { values: Values; siteCode?: string | null; clientId: string; codeErrors?: Record<string, string>; formVersion?: number | null; deviceKind?: string | null; fillSeconds?: number | null; language?: string | null; website_hp?: string; shareToken?: string; draftId?: string }) =>
    api.post<{ id: string; duplicate: boolean; values: Values }>(`/f/${slug}/submit`, body),
  upload: async (slug: string, fieldId: string, file: File, share?: string | null) => {
    const url = `${API_BASE}/f/${slug}/files?field=${encodeURIComponent(fieldId)}${share ? `&share=${encodeURIComponent(share)}` : ""}`;
    const res = await sendFile(url, { credentials: "include", headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) } }, file, file.type);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText, body?.details);
    return body as { id: string; name: string; size: number; mime: string };
  },
  fileUrl: (slug: string, fileId: string) => `${API_BASE}/f/${slug}/files/${fileId}`,
  /** revision: EntryDetail.revision as it was opened; someone else's change since then is refused (409). */
  updateEntry: (slug: string, id: string, values: Values, revision?: string) => api.patch(`/f/${slug}/entries/${id}`, { values, ...(revision ? { revision } : {}) }),
  void: (slug: string, id: string, reason: string) => api.post(`/f/${slug}/entries/${id}/void`, { reason }),
  restore: (slug: string, id: string) => api.post(`/f/${slug}/entries/${id}/void`, { restore: true }),
  /** Archive entries (or bring them back): these ids, or with none every one the filters (qs) match. */
  archive: (slug: string, archived: boolean, ids?: string[], qs = "") => api.post<{ count: number }>(`/f/${slug}/entries-archive${qs ? `?${qs}` : ""}`, { archived, ...(ids ? { ids } : {}) }),
  star: (slug: string, id: string, starred: boolean) => api.post(`/f/${slug}/entries/${id}/star`, { starred }),
  note: (slug: string, id: string, body: string) => api.post<EntryNote>(`/f/${slug}/entries/${id}/notes`, { body }),
  /** Mark the entry's follow-up done (with what was done), or open it again. */
  followUp: (slug: string, id: string, done: boolean, note?: string, values?: Record<string, string>, tellAgain?: boolean) =>
    api.post<EntryRow>(`/f/${slug}/entries/${id}/follow-up`, { done, note, values, tellAgain }),
  /** Tick one of the follow-up's checklist items off, or untick it; or take it off this entry's list (removed), or put it back. */
  followUpItem: (slug: string, id: string, item: string, change: { done: boolean } | { removed: boolean }) => api.post<EntryRow>(`/f/${slug}/entries/${id}/follow-up/items`, { item, ...change }),
  /** Sign one of the entry's sign-offs: the signature, and the answers to the questions its signer fills in. */
  sign: (slug: string, id: string, field: string, signature: string, values?: Values) =>
    api.post<{ entry: EntryRow; signOffs: SignOffState[] }>(`/f/${slug}/entries/${id}/sign`, { field, signature, values }),
  remove: (slug: string, id: string) => api.delete(`/f/${slug}/entries/${id}`),
  /** What the filters match, or just `ids` (the ticked entries) within them. */
  exportFile: (slug: string, qs: string, format: "csv" | "xlsx" | "pdf", ids?: string[]) =>
    ids
      ? api.download(`/f/${slug}/entries-export?${qs}&format=${format}`, { ids }, `${slug}-entries.${format}`).then(() => undefined)
      : downloadGet(`/f/${slug}/entries-export?${qs}&format=${format}`, `${slug}-entries.${format}`),
};

async function downloadGet(path: string, fallbackName: string) {
  const res = await fetch(`${API_BASE}${path}`, { credentials: "include" });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body?.error ?? res.statusText);
  }
  const blob = await res.blob();
  const match = /filename="?([^"]+)"?/.exec(res.headers.get("content-disposition") ?? "");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = match?.[1] ?? fallbackName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Problems from a 422 DocError. */
export function docProblems(err: unknown): DocProblem[] {
  if (err instanceof ApiError && err.details && typeof err.details === "object" && "problems" in err.details) {
    return (err.details as { problems: DocProblem[] }).problems;
  }
  return [];
}

/** Field errors from a 422 submission. */
export function submitErrors(err: unknown): Record<string, string> {
  if (err instanceof ApiError && err.details && typeof err.details === "object" && "errors" in err.details) {
    return (err.details as { errors: Record<string, string> }).errors;
  }
  return {};
}

export const formPath = (slug: string, access?: string) => `/${access === "public" ? "p" : "f"}/${slug}`;
