import { useQuery } from "@tanstack/react-query";
import { api, API_BASE, ApiError, NetworkError } from "./api";
import { shrinkPhotoFile } from "./upload";
import { t } from "@/lib/i18n";
import type { ClientValue, IntakeSection, SiteRef, Tenant } from "./types";

/**
 * Applicants: people referred for a unit at a supportive site, up to the day
 * they're accepted onto the roster (backend routes/applicants.ts). Case
 * management only. Query keys sit under "roster", so a move-in (which ends an
 * accepted applicant's wait) refreshes them too (useResidencyRefresh).
 */

export type StageGroup = "open" | "accepted" | "closed";

export interface ApplicantStep {
  id: string;
  /** stage: a move. waiting / plan / lead: what they wait on, the planned move-in, the case lead changed (detail: the new value, or null). */
  kind: "stage" | "waiting" | "plan" | "lead";
  detail: string | null;
  stage: string;
  label: string;
  date: string;
  viewingDate: string | null;
  reason: string | null;
  note: string | null;
  byName: string;
  at: string;
}

/** Someone applying with them at a household site; residentId once they're accepted. */
export interface ApplicantMember {
  id: string;
  firstName: string;
  lastName: string;
  displayName: string;
  dateOfBirth: string | null;
  age: number | null;
  relation: string;
  residentId: string | null;
}
/** A file kept for one checklist item (names only for people with client information). */
export interface ApplicantFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  createdByName: string;
}
export interface ApplicantDocItem {
  key: string;
  label: string;
  hint: string | null;
  status: "received" | "missing" | "not_needed";
  mark: "have" | "not_needed" | null;
  fileCount: number;
  files: ApplicantFile[];
}
export interface ApplicantChecklist {
  items: ApplicantDocItem[];
  missing: number;
  needed: number;
}

export type ApplicantMemberInput = { firstName: string; lastName: string; dateOfBirth: string | null; relation: string };

export interface Applicant {
  id: string;
  siteId: string;
  siteName: string | null;
  program: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  preferredName: string | null;
  displayName: string;
  dateOfBirth: string | null;
  age: number | null;
  phone: string | null;
  email: string | null;
  referralSource: string | null;
  referralAgency: string | null;
  referralDate: string | null;
  eligibilityNotes: string | null;
  /** The intake's answers by client information key. Demographics, veteran status, emergency contacts and data quality only come with clients.view. */
  client: Record<string, ClientValue>;
  /** Their SSN's last four, never the whole number: only with clients.view. Moves to their profile when they're accepted. */
  ssn: { last4: string; masked: string } | null;
  stage: string;
  stageLabel: string;
  stageDate: string;
  daysInStage: number;
  viewingDate: string | null;
  outcomeReason: string | null;
  /** What they're held up by (contact | documents | funder), its label, and since when. */
  waitingOn: string | null;
  waitingLabel: string | null;
  waitingSince: string | null;
  waitingDays: number | null;
  /** Accepted: the day they're due to move in. */
  moveInPlanned: string | null;
  caseLead: { id: string; name: string; active: boolean } | null;
  /** Tries at reaching them, newest first. */
  contacts: ApplicantContact[];
  /** Who's applying with them (household sites). */
  household: ApplicantMember[];
  /** What's needed before move-in, and what's in. */
  documents: ApplicantChecklist;
  /** Still in the pipeline, or accepted and not moved in yet. */
  open: boolean;
  /** "Waiting to move in", "Moved in", "Removed from the roster", or the closed stage. */
  outcome: string | null;
  tenantId: string | null;
  resident: { id: string; displayName: string; status: string; movedIn: boolean; moveInDate: string | null } | null;
  history: ApplicantStep[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicantContact {
  id: string;
  date: string;
  method: string;
  result: string;
  note: string | null;
  byName: string;
  at: string;
}

export interface ApplicantsMeta {
  /** "Show" on an SSN shows this person the whole number (Admins). */
  canSeeSsn?: boolean;
  /** The document checklist's file picker types. */
  documentAccept?: string;
  waitingOn: { key: string; label: string; hint: string }[];
  contactMethods: string[];
  contactResults: string[];
  stages: { key: string; label: string; hint: string; group: StageGroup }[];
  closeReasons: Record<string, string[]>;
  acceptFrom: string[];
  referralSources: string[];
  programs: { value: string; site: string }[];
  /** What an application asks, a section at a time (backend services/applicants.ts FORM), as this person sees it. */
  form: IntakeSection[];
  /** Can see (and fill in) the application's client information. */
  canSeeClient: boolean;
}

export type ApplicantStatus = "open" | "closed" | "all";

export interface ApplicantsList {
  status: ApplicantStatus;
  sites: SiteRef[];
  items: Applicant[];
  truncated: boolean;
  can: { manage: boolean };
}

export interface ApplicantReport {
  from: string;
  to: string;
  sites: SiteRef[];
  columns: { key: string; label: string }[];
  bySite: ({ siteId: string; siteName: string; open: number; movedIn: number; medianDays: number | null } & Record<string, number | string | null>)[];
  open: number;
  referralToMoveIn: { count: number; medianDays: number | null };
}

/** The fields Add and Edit send. */
export interface ApplicantDetails {
  firstName: string;
  middleName?: string | null;
  lastName?: string;
  preferredName?: string | null;
  dateOfBirth?: string | null;
  phone?: string | null;
  email?: string | null;
  program?: string | null;
  referralSource?: string | null;
  referralAgency?: string | null;
  referralDate?: string | null;
  eligibilityNotes?: string | null;
  /** Intake answers to set (null clears one); the ones not sent stay as they are. */
  client?: Record<string, unknown>;
  /** Their SSN: left out keeps the one on file. */
  ssn?: string | null;
}

export function useApplicantsMeta(enabled = true) {
  return useQuery({ queryKey: ["roster", "applicants", "meta"], queryFn: () => api.get<ApplicantsMeta>("/applicants/meta"), enabled, staleTime: Infinity });
}

/** Applicants at the selected sites (comma list of codes; undefined = all of mine). Stage and program are filtered on the device. */
/** A vacant unit and who fits it (backend vacancyMatches): people on the roster waiting to move in, then open applicants. */
export interface VacancyMatch {
  unitId: string;
  siteId: string;
  label: string;
  unitType: string | null;
  program: string | null;
  vacantSince: string | null;
  ready: { tenantId: string; name: string; moveInPlanned: string | null }[];
  applicants: { id: string; name: string; stage: string; stageLabel: string }[];
}

/** Who fits each vacant unit at these sites. For people who see applicants, with case management on. */
export function useVacancyMatches(site: string | undefined, enabled: boolean) {
  const qs = new URLSearchParams(site ? { site } : {});
  return useQuery({
    queryKey: ["roster", "applicants", "matches", site ?? "all"],
    queryFn: () => api.get<{ units: VacancyMatch[] }>(`/applicants/matches?${qs}`),
    enabled,
    staleTime: 60_000,
  });
}

export function useApplicants(site: string | undefined, status: ApplicantStatus, enabled: boolean) {
  const qs = new URLSearchParams({ status, ...(site ? { site } : {}) });
  return useQuery({
    queryKey: ["roster", "applicants", "list", site ?? "all", status],
    queryFn: () => api.get<ApplicantsList>(`/applicants?${qs}`),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useApplicantReport(site: string | undefined, enabled: boolean) {
  const qs = new URLSearchParams(site ? { site } : {});
  return useQuery({
    queryKey: ["roster", "applicants", "report", site ?? "all"],
    queryFn: () => api.get<ApplicantReport>(`/applicants/report?${qs}`),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export const applicantsApi = {
  add: (body: ApplicantDetails & { site: string }) => api.post<Applicant>("/applicants", body),
  update: (id: string, body: Partial<ApplicantDetails> & { version: number; site?: string }) => api.patch<Applicant>(`/applicants/${id}`, body),
  move: (id: string, body: { version: number; stage: string; date?: string; viewingDate?: string | null; reason?: string | null; note?: string | null }) =>
    api.post<Applicant>(`/applicants/${id}/stage`, body),
  accept: (id: string, body: { version: number; date?: string; note?: string | null; moveInPlanned?: string | null }) =>
    api.post<{ applicant: Applicant; resident: Tenant; copied: string[]; household: { added: number; missed: string[] } }>(`/applicants/${id}/accept`, body),
  household: (id: string, body: { version: number; members: ApplicantMemberInput[] }) => api.put<Applicant>(`/applicants/${id}/household`, body),
  markDocument: (id: string, body: { version: number; item: string; mark: "have" | "not_needed" | null }) => api.post<Applicant>(`/applicants/${id}/document-status`, body),
  removeDocument: (id: string, docId: string) => api.delete<Applicant>(`/applicants/${encodeURIComponent(id)}/documents/${encodeURIComponent(docId)}`),
  waiting: (id: string, body: { version: number; waitingOn: string | null; note?: string | null }) => api.post<Applicant>(`/applicants/${id}/waiting`, body),
  planMoveIn: (id: string, body: { version: number; date: string | null }) => api.post<Applicant>(`/applicants/${id}/move-in-plan`, body),
  caseLead: (id: string, body: { version: number; caseLead: string | null }) => api.post<Applicant>(`/applicants/${id}/case-lead`, body),
  logContact: (id: string, body: { date?: string; method: string; result: string; note?: string | null; stopWaiting?: boolean }) =>
    api.post<Applicant>(`/applicants/${id}/contacts`, body),
  removeContact: (id: string, contactId: string) => api.delete<Applicant>(`/applicants/${id}/contacts/${contactId}`),
  /** The whole SSN, for Admins: the look goes in the audit log. */
  revealSsn: (id: string) => api.post<{ ssn: string }>(`/applicants/${encodeURIComponent(id)}/ssn`, {}),
};

/** Staff who can be the applicant's case lead (people approved for their site). */
export function useApplicantLeadChoices(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", "applicants", id, "staff"],
    queryFn: () => api.get<{ id: string; name: string; title: string | null }[]>(`/applicants/${id}/staff`),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Where an application's document opens (PDFs and photos in the browser) or, with download, is saved. */
export function applicantDocumentUrl(id: string, docId: string, download = false) {
  return `${API_BASE}/applicants/${encodeURIComponent(id)}/documents/${encodeURIComponent(docId)}${download ? "?download=1" : ""}`;
}

/** Send one file for a checklist item, as a resident's documents are sent (lib/clientRecord.ts uploadDocument). */
export async function uploadApplicantDocument(id: string, item: string, file: File): Promise<Applicant> {
  const toSend = file.type.startsWith("image/") ? await shrinkPhotoFile(file) : file;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/applicants/${encodeURIComponent(id)}/documents/${encodeURIComponent(item)}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(toSend.name) },
      body: toSend,
    });
  } catch {
    throw new NetworkError();
  }
  if (!res.ok) {
    let payload: { error?: string; details?: unknown; requestId?: string } | undefined;
    try {
      payload = await res.json();
    } catch {
      // not JSON (a proxy's page)
    }
    throw new ApiError(res.status, payload?.error ?? (res.status === 413 ? t("That file is too big.") : res.statusText), payload?.details, payload?.requestId);
  }
  return (await res.json()) as Applicant;
}
