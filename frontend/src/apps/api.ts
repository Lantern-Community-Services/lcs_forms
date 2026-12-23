import { sendFile } from "@/lib/upload";
import type { LanguageInfo } from "@/lib/languages";
import { useQuery } from "@tanstack/react-query";
import { api, API_BASE, ApiError } from "@/lib/api";
import type { FormTutorial } from "@/lib/formEngine";

/** Code forms: the developer API (projects) and the runtime API the bridge calls. */

export interface FileProblem {
  file: string;
  line?: number;
  column?: number;
  message: string;
}

export interface Project {
  id: string;
  slug: string;
  title: string;
  kind: "code";
  status: "draft" | "published" | "closed" | "archived";
  revision: number;
  liveVersion: number;
  unpublishedChanges: boolean;
  files: Record<string, string>;
  catalogLinkId: string | null;
  createdByName: string;
  updatedByName: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ProjectSummary = Omit<Project, "files"> & { icon: string | null; fileCount: number; entryCount: number };

/** How wide a page gets on a desktop (form.json page "width"). */
export type PageWidth = "narrow" | "tablet" | "wide" | "full";

export interface AppRuntime {
  form: { id: string; slug: string; title: string; status: string; version: number; draft: boolean };
  pages: { id: string; label: string; fullHeight: boolean; hidden: boolean; nav: "auto" | "tablet" | "always" | "never"; width: PageWidth }[];
  code: Record<string, string>;
  css: string;
  hash: string;
  user: { id: string; name: string; email: string; roleKey: string; roleName: string; permissions: string[]; siteIds: string[] | null; guest?: boolean; sharedBy?: { id: string; name: string } };
  canEdit: boolean;
  /** form.json "shareLink": employees can share it by link (/f/<slug>/share), filled in without signing in. */
  shareable?: boolean;
  /** Sees everyone's entries (else only their own), from the form's "Who sees entries". */
  canReadAll?: boolean;
  /** form.json "pdf": exports lay each entry out as its paper form. */
  paperExport?: boolean;
  /** form.json "export": what the Export dialog offers (apps/ExportEntries.tsx). */
  exportSettings?: ExportSettings | null;
  /** Opened through a share link, not signed in (shareApi): whose link, and the sites it covers. */
  share?: { sharedBy: string; expiresAt: string | null; sites: { id: string; code: string; name: string; siteType: string; latitude: number | null; longitude: number | null; geofenceMeters: number | null }[] };
  /** form.json "links": outside pages (https:// prefixes) app.openLink may open in a new tab. */
  links?: string[];
  /** form.json offline.actions: read-only actions whose last answer is kept for use with no connection. */
  offlineActions?: string[];
  /** Optional platform features switched on for this site (ai.available() in the SDK). */
  ai?: { receipts: boolean };
  /** Barcode lookups from public product databases (products.lookup in the SDK). */
  products?: boolean;
  /** form.json "tutorial": the guided tutorial, all of it (lib/tour/formTours.ts picks this person's steps). */
  tutorial?: FormTutorial | null;
  /** form.json "languages" the site has on, its own first (lib/languages.tsx), and each other one's words (lang/<code>.json). */
  languages?: LanguageInfo[];
  strings?: Record<string, Record<string, string>>;
}

export const appKeys = {
  projects: (archived: boolean) => ["apps", "projects", archived] as const,
  project: (id: string) => ["apps", "project", id] as const,
  runtime: (slug: string, draft: boolean) => ["apps", "runtime", slug, draft] as const,
};

export function useProjects(archived = false) {
  return useQuery({ queryKey: appKeys.projects(archived), queryFn: () => api.get<ProjectSummary[]>(`/apps/projects${archived ? "?archived=1" : ""}`) });
}

export function useProject(id: string) {
  return useQuery({ queryKey: appKeys.project(id), queryFn: () => api.get<Project>(`/apps/projects/${id}`), refetchOnWindowFocus: false });
}

export function useAppRuntime(slug: string, draft: boolean, nonce = 0) {
  return useQuery({
    queryKey: [...appKeys.runtime(slug, draft), nonce],
    queryFn: () => api.get<AppRuntime>(`/apps/${slug}/runtime${draft ? "?draft=1" : ""}`),
    retry: (n, err) => !(err instanceof ApiError && [401, 403, 404, 422].includes(err.status)) && n < 1,
    refetchOnWindowFocus: false,
    staleTime: draft ? 0 : 60_000,
  });
}

export const projectsApi = {
  create: (body: { title?: string; files?: Record<string, string> }) => api.post<Project>("/apps/projects", body),
  save: (id: string, files: Record<string, string>, revision: number) => api.put<Project>(`/apps/projects/${id}`, { files, revision }),
  build: (id: string, files?: Record<string, string>) =>
    api.post<{ ok: true; warnings: FileProblem[]; hash: string } | { ok: false; problems: FileProblem[]; warnings: FileProblem[] }>(`/apps/projects/${id}/build`, files ? { files } : {}),
  /** What a tutorial step can point at (each page's data-tour anchors, in these unsaved files) and the live tutorial. */
  tutorialTargets: (id: string, files?: Record<string, string>) =>
    api.post<{ pages: { id: string; label: string; file: string; hidden: boolean; anchors: string[] }[]; live: FormTutorial | null }>(`/apps/projects/${id}/tutorial`, { files }),
  publish: (id: string, note?: string) => api.post<Project>(`/apps/projects/${id}/publish`, { note }),
  setStatus: (id: string, status: string) => api.post<Project>(`/apps/projects/${id}/status`, { status }),
  duplicate: (id: string) => api.post<Project>(`/apps/projects/${id}/duplicate`),
  remove: (id: string, withEntries = false) => api.delete(`/apps/projects/${id}`, { withEntries }),
  setCatalog: (id: string, categoryId: string | null) => api.put<Project>(`/apps/projects/${id}/catalog`, { categoryId }),
  versions: (id: string) => api.get<{ version: number; note: string | null; publishedByName: string; createdAt: string }[]>(`/apps/projects/${id}/versions`),
  restore: (id: string, v: number) => api.post<Project>(`/apps/projects/${id}/versions/${v}/restore`),
  import: (payload: unknown, withEntries?: boolean) => api.post<{ id: string; slug: string; title: string; entries: number }>("/apps/import", { payload, withEntries }),
  guide: () => api.get<string>("/apps/guide"),
  exportFile: async (id: string, data: boolean) => {
    const res = await fetch(`${API_BASE}/apps/projects/${id}/export${data ? "?data=1" : ""}`, { credentials: "include" });
    if (!res.ok) throw new ApiError(res.status, "Export failed.");
    const blob = await res.blob();
    const name = /filename="?([^"]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "code-form.lcsapp.json";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
  },
};

const q = (draft: boolean, extra?: Record<string, string>) => {
  const p = new URLSearchParams(extra);
  if (draft) p.set("draft", "1");
  const s = p.toString();
  return s ? `?${s}` : "";
};

export type CreateOutcome =
  | { status: "saved"; entry: unknown; logs?: string[] }
  | { status: "needs_override"; problems: string[]; logs?: string[] }
  | { status: "invalid"; errors: Record<string, string>; message: string; logs?: string[] };

/** POST an entry; 409 / 422 answers are outcomes, not errors. */
export async function submitAppEntry(slug: string, draft: boolean, entry: Record<string, unknown>): Promise<CreateOutcome> {
  const res = await fetch(`${API_BASE}/apps/${slug}/entries${q(draft)}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 201 || res.status === 409 || (res.status === 422 && body.status === "invalid")) return body as CreateOutcome;
  throw new ApiError(res.status, body?.error ?? res.statusText, body?.details, body?.requestId);
}

/**
 * A code form opened through an employee's share link (/s/<token>), not signed in: the backend's
 * routes/appShare.ts. Only its one page, a new entry, its photos and the actions form.json allows.
 */
export const shareApi = {
  runtime: (token: string) => api.get<AppRuntime>(`/s/${encodeURIComponent(token)}/runtime`),
  submit: async (token: string, entry: Record<string, unknown>): Promise<CreateOutcome> => {
    const res = await fetch(`${API_BASE}/s/${encodeURIComponent(token)}/entries`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 201 || res.status === 409 || (res.status === 422 && body.status === "invalid")) return body as CreateOutcome;
    throw new ApiError(res.status, body?.error ?? res.statusText, body?.details, body?.requestId);
  },
  upload: async (token: string, file: { name: string; mime: string; label?: string; data: Blob }) => {
    const res = await sendFile(`${API_BASE}/s/${encodeURIComponent(token)}/files`, {
      credentials: "omit",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name),
        "X-File-Type": encodeURIComponent(file.mime),
        "X-File-Label": encodeURIComponent(file.label ?? ""),
      },
    }, file.data, file.mime);
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, out?.error ?? res.statusText, out?.details, out?.requestId);
    return out as { fileId: string; name: string; mime: string; size: number };
  },
  action: async (token: string, name: string, args: unknown) => {
    const res = await fetch(`${API_BASE}/s/${encodeURIComponent(token)}/actions/${encodeURIComponent(name)}`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ args }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body?.error ?? res.statusText);
    return body as { value: unknown };
  },
};

/** One of the Claude readings (receipt, invoice, product photo): a POST that can take a while. */
async function readWithAi(slug: string, draft: boolean, kind: "receipt" | "invoice" | "product", body: unknown) {
  const res = await fetch(`${API_BASE}/apps/${slug}/ai/${kind}${q(draft)}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, out?.error ?? res.statusText);
  return out as unknown;
}

export const runtimeApi = {
  entries: (slug: string, draft: boolean, query: Record<string, unknown>) => {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") params[k] = Array.isArray(v) ? v.join(",") : String(v);
    return api.get<{ items: unknown[]; total: number }>(`/apps/${slug}/entries${q(draft, params)}`);
  },
  entry: (slug: string, draft: boolean, id: string) => api.get(`/apps/${slug}/entries/${id}${q(draft)}`),
  update: async (slug: string, draft: boolean, id: string, body: { data: unknown; reason?: string | null }) => {
    const res = await fetch(`${API_BASE}/apps/${slug}/entries/${encodeURIComponent(id)}${q(draft)}`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    // 422 with a status is the server's rules saying no: an outcome, not an error.
    if (res.ok || (res.status === 422 && out.status === "invalid")) return out as { status: "saved" | "invalid"; logs?: string[] };
    throw new ApiError(res.status, out?.error ?? res.statusText, out?.details, out?.requestId);
  },
  history: (slug: string, draft: boolean, id: string) => api.get(`/apps/${slug}/entries/${encodeURIComponent(id)}/history${q(draft)}`),
  /** Upload a photo or file; the server answers with its FileRef. */
  upload: async (slug: string, draft: boolean, file: { name: string; mime: string; label?: string; data: Blob }) => {
    const res = await sendFile(`${API_BASE}/apps/${slug}/files${q(draft)}`, {
      credentials: "include",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name),
        "X-File-Type": encodeURIComponent(file.mime),
        "X-File-Label": encodeURIComponent(file.label ?? ""),
      },
    }, file.data, file.mime);
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, out?.error ?? res.statusText, out?.details, out?.requestId);
    return out as { fileId: string; name: string; mime: string; size: number };
  },
  file: async (slug: string, draft: boolean, fileId: string) => {
    const res = await fetch(`${API_BASE}/apps/${slug}/files/${encodeURIComponent(fileId)}${q(draft)}`, { credentials: "include" });
    if (!res.ok) {
      const out = await res.json().catch(() => ({}));
      throw new ApiError(res.status, out?.error ?? res.statusText);
    }
    return res.blob();
  },
  void: (slug: string, draft: boolean, id: string, reason: string) => api.post(`/apps/${slug}/entries/${id}/void${q(draft)}`, { reason }),
  restore: (slug: string, draft: boolean, id: string) => api.post(`/apps/${slug}/entries/${id}/restore${q(draft)}`),
  collection: (slug: string, draft: boolean, name: string) => api.get(`/apps/${slug}/collections/${encodeURIComponent(name)}${q(draft)}`),
  doc: (slug: string, draft: boolean, name: string, id: string) => api.get(`/apps/${slug}/collections/${encodeURIComponent(name)}/${encodeURIComponent(id)}${q(draft)}`),
  put: (slug: string, draft: boolean, name: string, id: string | null, data: unknown) =>
    api.put(`/apps/${slug}/collections/${encodeURIComponent(name)}${id ? `/${encodeURIComponent(id)}` : ""}${q(draft)}`, { data }),
  remove: (slug: string, draft: boolean, name: string, id: string) => api.delete(`/apps/${slug}/collections/${encodeURIComponent(name)}/${encodeURIComponent(id)}${q(draft)}`),
  readReceipt: (slug: string, draft: boolean, body: { fileId: string; codes?: { code: string; label: string }[]; from?: string; to?: string }) => readWithAi(slug, draft, "receipt", body),
  readInvoice: (slug: string, draft: boolean, body: { fileIds: string[]; sites?: { code: string; name: string; address?: string }[]; categories?: string[] }) =>
    readWithAi(slug, draft, "invoice", body),
  identifyProduct: (slug: string, draft: boolean, body: { fileId: string; choices: { id: string; name: string; detail?: string }[] }) => readWithAi(slug, draft, "product", body),
  productLookup: (slug: string, draft: boolean, barcode: string) => api.post(`/apps/${slug}/products/lookup${q(draft)}`, { barcode }),
  action: async (slug: string, draft: boolean, name: string, args: unknown) => {
    const res = await fetch(`${API_BASE}/apps/${slug}/actions/${encodeURIComponent(name)}${q(draft)}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ args }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new ApiError(res.status, body?.error ?? res.statusText, body?.stack), { logs: body?.logs as string[] | undefined });
    return body as { value: unknown; logs?: string[] };
  },
};

/** form.json "export" (backend/src/apps/exportSettings.ts). */
export interface ExportSettings {
  title?: string;
  note?: string;
  formats?: ("pdf" | "xlsx" | "csv")[];
  print?: boolean;
  dates?: false | { label?: string; default?: "7d" | "30d" | "90d" | "month" | "year" | "all" };
  sites?: boolean;
  mine?: boolean;
  search?: boolean;
  voided?: boolean;
  filters?: { id: string; label: string; field: string; type: "select" | "multi" | "check"; options?: { value: string; label: string }[]; default?: string | string[] | boolean }[];
}
