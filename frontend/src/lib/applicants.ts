import { useQuery } from "@tanstack/react-query";
import { api, API_BASE, ApiError, NetworkError } from "./api";
import { shrinkPhotoFile } from "./upload";
import { t } from "@/lib/i18n";
import type { ClientValue, IntakeSection, SiteRef } from "./types";

/**
 * Applicants: people referred for a unit at a supportive site, up to the day
 * they move into it and go on the roster (backend routes/applicants.ts). Case
 * management only. Query keys sit under "roster", so a move-in refreshes them
 * too (useResidencyRefresh).
 */

export type StageGroup = "open" | "accepted" | "closed";

export interface ApplicantStep {
  id: string;
  /**
   * stage: a new referral status (detail: the day they're due to move in, for Move-in scheduled).
   * lead / household: the case lead or household changed. waiting / plan: from before Dec 2026.
   */
  kind: "stage" | "waiting" | "plan" | "lead" | "household";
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

/** Someone applying with them at a household site; residentId once they've moved in. */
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
/** A file on the application (names only for people with client information). */
export interface ApplicantFile {
  id: string;
  /** What it is: "Intake packet", or a paper uploaded on its own before Dec 2026. */
  label: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  createdByName: string;
}
/** The two files an application holds: the intake packet, and the lease packet for moving in. */
export type PacketKey = "intake" | "lease";
export interface ApplicantPacket {
  key: PacketKey;
  label: string;
  status: "received" | "missing";
  files: ApplicantFile[];
}
export interface ApplicantDocuments {
  items: ApplicantPacket[];
  /** Papers uploaded one by one, before packets. */
  earlier: ApplicantFile[];
  /** The packets holding them up now. */
  missing: PacketKey[];
}

export type ApplicantMemberInput = { firstName: string; lastName: string; dateOfBirth: string | null; relation: string };

export interface Applicant {
  id: string;
  siteId: string;
  siteName: string | null;
  unitId: string | null;
  /** The unit they're referred for. problem: it can't be theirs any more (someone moved in, or it was retired). */
  unit: { id: string; label: string; unitType: string | null; vacant: boolean; status: string | null; readyOn: string | null; problem: "filled" | "retired" | null } | null;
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
  /** Their SSN's last four, never the whole number: only with clients.view. Moves to their profile when they move in. */
  ssn: { last4: string; masked: string } | null;
  stage: string;
  stageLabel: string;
  stageDate: string;
  daysInStage: number;
  viewingDate: string | null;
  outcomeReason: string | null;
  /** Move-in scheduled: the day they're due to move in. */
  moveInPlanned: string | null;
  caseLead: { id: string; name: string; active: boolean } | null;
  /** Tries at reaching them, newest first. */
  contacts: ApplicantContact[];
  /** Who's applying with them (household sites). */
  household: ApplicantMember[];
  /** Their intake and lease packets. */
  documents: ApplicantDocuments;
  /** Still in the pipeline, or on the roster and not moved in yet. */
  open: boolean;
  /** "Waiting to move in", "Moved in", "Discharged", or how the referral was returned. */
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
  /** The packets, and the file picker's types for them. */
  packets: { key: PacketKey; label: string; hint: string; contains: string[] }[];
  documentAccept?: string;
  contactMethods: string[];
  contactResults: string[];
  stages: { key: string; label: string; hint: string; group: StageGroup }[];
  closeReasons: Record<string, string[]>;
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
  unitId?: string | null;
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

/** A vacant unit's applicants, furthest along first, and people on the roster without a unit who fit it (backend vacancyMatches). */
export interface VacancyMatch {
  unitId: string;
  siteId: string;
  label: string;
  unitType: string | null;
  program: string | null;
  vacantSince: string | null;
  /** applicantId: they came as an applicant, so they move in from their application. */
  ready: { tenantId: string; name: string; applicantId: string | null }[];
  applicants: { id: string; name: string; stage: string; stageLabel: string; viewingDate: string | null; moveInPlanned: string | null }[];
}

/** Who each vacant unit at these sites has. For people who see applicants, with case management on. */
export function useVacancyMatches(site: string | undefined, enabled: boolean) {
  const qs = new URLSearchParams(site ? { site } : {});
  return useQuery({
    queryKey: ["roster", "applicants", "matches", site ?? "all"],
    queryFn: () => api.get<{ units: VacancyMatch[] }>(`/applicants/matches?${qs}`),
    enabled,
    staleTime: 60_000,
  });
}

/** A unit someone can be referred for, and what it fills in on their application (by field key). */
export interface ApplicantUnit {
  id: string;
  label: string;
  unitType: string | null;
  program: string | null;
  vacant: boolean;
  vacantSince: string | null;
  status: string | null;
  readyOn: string | null;
  /** Lived in (household sites): whose household they'd join. */
  head: string | null;
  /** Open applicants it has already. */
  applicants: number;
  fills: Record<string, string | string[] | null>;
}

/** The units a new applicant at this site (its code) can be referred for. */
export function useApplicantUnits(site: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["roster", "applicants", "units", site ?? ""],
    queryFn: () => api.get<{ units: ApplicantUnit[] }>(`/applicants/units?${new URLSearchParams({ site: site! })}`).then((r) => r.units),
    enabled: enabled && Boolean(site),
    staleTime: 60_000,
  });
}

/** Applicants at the selected sites (comma list of codes; undefined = all of mine). Status and program are filtered on the device. */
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
  move: (id: string, body: { version: number; stage: string; date?: string; viewingDate?: string | null; moveInDate?: string | null; reason?: string | null; note?: string | null }) =>
    api.post<Applicant>(`/applicants/${id}/stage`, body),
  /** Into their unit and onto the roster (their lease packet has to be in). unitId: only for someone on the roster with none linked. */
  moveIn: (id: string, body: { version: number; date: string; relation?: string | null; unitId?: string }) =>
    api.post<{ applicant: Applicant; residentId: string; copied: string[]; household: { added: number; missed: string[] }; documents: number }>(`/applicants/${id}/move-in`, body),
  household: (id: string, body: { version: number; members: ApplicantMemberInput[] }) => api.put<Applicant>(`/applicants/${id}/household`, body),
  removeDocument: (id: string, docId: string) => api.delete<Applicant>(`/applicants/${encodeURIComponent(id)}/documents/${encodeURIComponent(docId)}`),
  caseLead: (id: string, body: { version: number; caseLead: string | null }) => api.post<Applicant>(`/applicants/${id}/case-lead`, body),
  logContact: (id: string, body: { date?: string; method: string; result: string; note?: string | null }) =>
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

/** The most one packet can be (backend clientDocuments.ts MAX_DOCUMENT_BYTES). */
export const MAX_PACKET_BYTES = 20 * 1024 * 1024;

/** Send a packet (a new one takes the old one's place), as a resident's documents are sent (lib/clientRecord.ts uploadDocument). */
export async function uploadApplicantDocument(id: string, item: PacketKey, file: File): Promise<Applicant> {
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
