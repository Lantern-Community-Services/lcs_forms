import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, API_BASE, ApiError, csrfHeaders } from "./api";
import { useAuth } from "./auth";
import { loadTenants } from "./rosterStore";
import { rememberSites } from "./siteNames";
import { useTourSample } from "./tour/store";
import { siteLang, tc } from "./i18n";
import { isSample, sampleCatalog, sampleHome, sampleRoster } from "./tour/sampleData";
import type {
  ApiKeyRow, AttendanceDetail, CalendarCategory, CalendarEventInput, CalendarOccurrence, CalendarRoom, CalendarRoomAvailability, CalendarScope, CalendarSeries, OutlookPrefs, OutlookPrefsInput, AttendanceEvent, AuditEvent, DashboardData, FormCatalog, HomeAppCards, HomeData,
  ManagedUser, RoleSummary, Settings, Site, Tenant, TenantDetail, WebhookRow,
  ClientFieldsMeta,
  ClientProfileResponse,
  IntakeFieldsMeta,
  IntakeSection,
  ShelterIntakeResponse,
  ShelterIntakeSensitive,
} from "./types";

/**
 * Every server read lives here so cache keys stay consistent. Roster writes
 * invalidate the whole ["roster"] family: a swipe changes the queue, the list,
 * the site counts and the dashboard at once, and refetching a few hundred rows
 * is cheaper than keeping four caches surgically in step.
 */
export const qk = {
  sites: (all = false, form?: string, office = false) => ["roster", "sites", all, form ?? "", office] as const,
  tenants: (site: string, status: string) => ["roster", "tenants", site, status] as const,
  review: (site: string) => ["roster", "review", site] as const,
  tenant: (id: string) => ["roster", "tenant", id] as const,
  dashboard: (site: string) => ["roster", "dashboard", site] as const,
  audit: (site: string) => ["roster", "audit", site] as const,
  attendance: (site: string, q: string) => ["attendance", "list", site, q] as const,
  attendanceEntry: (id: string) => ["attendance", "detail", id] as const,
};

/**
 * While the welcome tour shows (TourDef.sample), the forms home, the roster and
 * the review queue read made-up data (lib/tour/sampleData.ts) under keys of
 * their own: the real caches are left alone and come straight back after.
 */
export const sampleKey = (...key: readonly unknown[]) => ["tour-sample", ...key] as const;

/** `?site=` for a selection: a comma list of codes, or nothing for all my sites. */
const siteQs = (site: string | undefined) => (site ? `site=${encodeURIComponent(site)}` : "");

/**
 * `form`: a form's slug, so its site list has the Main Office when the form includes it.
 * `office`: the office sites (the Main Office) I'm at as well, for the calendar.
 */
export function useSites(all = false, enabled = true, form?: string, office = false) {
  const qs = [all ? "all=1" : "", form ? `form=${encodeURIComponent(form)}` : "", office ? "office=1" : ""].filter(Boolean).join("&");
  // Their names also show for Site answers on forms and entries (lib/siteNames.ts).
  return useQuery({ queryKey: qk.sites(all, form, office), queryFn: () => api.get<Site[]>(`/sites${qs ? `?${qs}` : ""}`).then((list) => (rememberSites(list), list)), enabled });
}

/** `site`: comma list of site codes, or undefined for all of my sites. */
export function useTenants(site: string | undefined, status: "active" | "archived" | "attention", enabled = true) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const sample = useTourSample();
  const key = qk.tenants(site ?? "all", status);
  return useQuery({
    queryKey: sample ? sampleKey(...key) : key,
    queryFn: () =>
      // The active roster comes from the device's own copy (lib/rosterStore.ts):
      // instant, and offline. A refetch (after an edit, or on focus) pulls the
      // changes first. Archived is rarely opened and isn't kept.
      sample
        ? Promise.resolve(sampleRoster(status))
        : status === "active"
          ? loadTenants(site, { fresh: qc.getQueryData(key) !== undefined, userId: user?.id })
          : api.get<{ items: Tenant[]; attentionHours: number; truncated: boolean }>(`/tenants?${new URLSearchParams({ ...(site ? { site } : {}), status })}`),
    enabled,
    placeholderData: (prev) => prev,
  });
}

export function useReviewQueue(site: string | undefined) {
  const sample = useTourSample();
  return useQuery({
    queryKey: sample ? sampleKey(...qk.review("all")) : qk.review(site ?? "all"),
    queryFn: () =>
      sample
        ? Promise.resolve(sampleRoster("attention"))
        : api.get<{ items: Tenant[]; attentionHours: number }>(`/tenants/review?${siteQs(site)}`),
  });
}

export function useTenant(id: string | undefined) {
  return useQuery({ queryKey: qk.tenant(id ?? ""), queryFn: () => api.get<TenantDetail>(`/tenants/${id}`), enabled: Boolean(id) });
}

export function useDashboard(site?: string) {
  return useQuery({
    queryKey: qk.dashboard(site ?? "all"),
    queryFn: () => api.get<DashboardData>(`/activity/dashboard?${siteQs(site)}`),
    placeholderData: (prev) => prev,
  });
}

export function useAudit(site: string | undefined) {
  return useQuery({
    queryKey: qk.audit(site ?? "all"),
    queryFn: () => api.get<{ items: AuditEvent[]; nextBefore: string | null }>(`/activity/audit?limit=100&${siteQs(site)}`),
    placeholderData: (prev) => prev,
  });
}

// ── Client information ───────────────────────────────────────────────────

/** A resident's client information. Off (setting or permission): never asked for. */
export function useClientProfile(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", "client", id ?? ""],
    queryFn: () => api.get<ClientProfileResponse>(`/tenants/${id}/profile`),
    enabled: Boolean(id) && enabled && !isSample(id ?? ""),
  });
}

export function useClientFields(enabled: boolean) {
  return useQuery({ queryKey: ["meta", "client-fields"], queryFn: () => api.get<ClientFieldsMeta>("/tenants/meta/client-fields"), enabled, staleTime: Infinity });
}

/** Staff who can be the resident's case lead (people approved for their site). */
export function useCaseLeadChoices(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", "client", id, "staff"],
    queryFn: () => api.get<{ id: string; name: string; title: string | null }[]>(`/tenants/${id}/profile/staff`),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** A shelter resident's intake: the standard sections (enabled false anywhere else). */
export function useShelterIntake(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", "intake", id ?? ""],
    queryFn: () => api.get<ShelterIntakeResponse>(`/tenants/${id}/intake`),
    enabled: Boolean(id) && enabled && !isSample(id ?? ""),
  });
}

/** The sensitive sections. Kept in memory only while the page shows them: never stored on the device. */
export function useShelterIntakeSensitive(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", "intake", id ?? "", "sensitive"],
    queryFn: () => api.get<ShelterIntakeSensitive>(`/tenants/${id}/intake/sensitive`),
    enabled: Boolean(id) && enabled && !isSample(id ?? ""),
    gcTime: 0,
  });
}

export function useIntakeFields(enabled = true) {
  // "2": the profile layout of Dec 2026 (roster fields, widths), so no device keeps drawing the old one.
  return useQuery({ queryKey: ["meta", "intake-fields", 2], queryFn: () => api.get<IntakeFieldsMeta>("/tenants/meta/intake-fields"), enabled, staleTime: Infinity });
}

/** Add resident at a supportive site with case management on: the client profile questions, the site's programs and staff. */
export type ResidentFormMeta =
  | { enabled: false }
  | { enabled: true; canEditClient: boolean; form: IntakeSection[]; programs: string[]; staff: { id: string; name: string; title: string | null }[] };

export function useResidentForm(site: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["roster", "resident-form", site],
    queryFn: () => api.get<ResidentFormMeta>(`/tenants/meta/resident-form?site=${encodeURIComponent(site!)}`),
    enabled: enabled && Boolean(site),
    staleTime: 5 * 60_000,
  });
}

export const intakeApi = {
  update: (id: string, body: { version: number; changes: Record<string, unknown> }) => api.patch<ShelterIntakeResponse>(`/tenants/${id}/intake`, body),
  revealSsn: (id: string) => api.post<{ ssn: string }>(`/tenants/${id}/intake/ssn`),
  /** The intake printed as the shelters' paper form: the PDF and its file name. Each one is in the audit log. */
  dhsPdf: async (id: string) => {
    const res = await fetch(`${API_BASE}/tenants/${id}/intake/dhs-pdf`, {
      method: "POST",
      credentials: "include",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) {
      let payload: { error?: string } | undefined;
      try {
        payload = await res.json();
      } catch {}
      throw new ApiError(res.status, payload?.error ?? res.statusText);
    }
    const match = /filename="?([^";]+)"?/.exec(res.headers.get("content-disposition") ?? "");
    return { blob: await res.blob(), name: match?.[1] ?? "Intake.pdf" };
  },
};

export const clientApi = {
  update: (id: string, body: { version: number; changes: Record<string, unknown> }) => api.patch<ClientProfileResponse>(`/tenants/${id}/profile`, body),
  revealSsn: (id: string) => api.post<{ ssn: string }>(`/tenants/${id}/profile/ssn`),
};

export function useArchiveReasons() {
  return useQuery({ queryKey: ["meta", "reasons"], queryFn: () => api.get<string[]>("/tenants/meta/archive-reasons"), staleTime: Infinity });
}

/** Wraps a roster write so every one invalidates the roster family on success. */
export function useRosterMutation<TVars, TResult = Tenant>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["roster"] }) });
}

/** A write to the welcome tour's sample data (lib/tour/sampleData.ts) never leaves this device. */
function unlessSample<T>(id: string, send: () => Promise<T>): Promise<T> {
  return isSample(id) ? Promise.resolve(undefined as T) : send();
}

export const rosterApi = {
  create: (body: Record<string, unknown>) => api.post<Tenant>("/tenants", body),
  update: (id: string, body: Record<string, unknown>) => api.patch<Tenant>(`/tenants/${id}`, body),
  archive: (id: string, body: { reason: string; note?: string }) => unlessSample(id, () => api.post<Tenant>(`/tenants/${id}/archive`, body)),
  restore: (id: string) => unlessSample(id, () => api.post<Tenant>(`/tenants/${id}/restore`)),
  keep: (id: string) => unlessSample(id, () => api.post<Tenant>(`/tenants/${id}/keep`)),
  undoKeep: (id: string) => unlessSample(id, () => api.post<Tenant>(`/tenants/${id}/undo-keep`)),
  sendToReview: (id: string) => unlessSample(id, () => api.post<Tenant>(`/tenants/${id}/send-to-review`)),
  /** Everyone active at one site (managers). */
  sendSiteToReview: (site: string) =>
    api.post<{ site: { code: string; name: string }; sent: number; inReview: number }>("/tenants/send-to-review", { site }),
};

// ── Forms ────────────────────────────────────────────────────────────────

/**
 * The catalog in the person's language (tc: save_language content): category names and descriptions,
 * card titles and descriptions. Search still finds a form by the title as written.
 */
function catalogIn(catalog: FormCatalog): FormCatalog {
  if (siteLang() === "en") return catalog;
  return {
    ...catalog,
    categories: catalog.categories.map((c) => ({
      ...c,
      name: tc(c.name),
      description: tc(c.description),
      forms: c.forms.map((f) => {
        const title = tc(f.title);
        return { ...f, title, description: tc(f.description), keywords: title === f.title ? f.keywords : [f.keywords, f.title].filter(Boolean).join(" ") };
      }),
    })),
  };
}

/** `editing`: the admin view — hidden forms and empty categories included, always as written (it's what Admins edit). */
export function useForms(editing = false) {
  const sample = useTourSample() && !editing;
  return useQuery({
    queryKey: sample ? sampleKey("forms") : ["forms", editing ? "all" : "visible"],
    queryFn: () => (sample ? Promise.resolve(sampleCatalog()) : api.get<FormCatalog>(`/forms${editing ? "?all=1" : ""}`)),
    select: editing ? undefined : catalogIn,
    // The catalog changes a few times a year; don't refetch it on every focus.
    staleTime: 5 * 60_000,
  });
}

/** The Forms home dashboard: attention items, recent activity, counts. */
export function useHome() {
  const sample = useTourSample();
  const { can } = useAuth();
  return useQuery({
    queryKey: sample ? sampleKey("home") : ["home"],
    queryFn: () => (sample ? Promise.resolve(sampleHome(can("roster.view") && can("roster.archive"))) : api.get<HomeData>("/home")),
    staleTime: 60_000,
  });
}

/**
 * Code forms' own cards on the Forms home; separate so a slow form can't hold up the rest.
 * The server answers with what it has (?partial=1) and says when to ask again for the others.
 * Screens use lib/homeCards, which also holds room for what's still coming.
 */
export function useHomeApps() {
  const sample = useTourSample();
  return useQuery({
    queryKey: sample ? sampleKey("home", "apps") : ["home", "apps"],
    queryFn: () => (sample ? Promise.resolve<HomeAppCards>({ forms: [], tiles: [], attention: [] }) : api.get<HomeAppCards>("/home/apps?partial=1")),
    staleTime: 60_000,
    retry: false,
    // After a failure (the server restarting, say) it asks again by itself, slowly.
    refetchInterval: (q) => (sample ? false : q.state.status === "error" ? 15_000 : (q.state.data?.again ?? false)),
  });
}

export const formsApi = {
  favorite: (id: string) => unlessSample(id, () => api.put<{ ok: true }>(`/forms/${id}/favorite`)),
  unfavorite: (id: string) => unlessSample(id, () => api.delete<{ ok: true }>(`/forms/${id}/favorite`)),
  create: (body: Record<string, unknown>) => api.post("/forms", body),
  update: (id: string, body: Record<string, unknown>) => api.patch(`/forms/${id}`, body),
  remove: (id: string) => api.delete(`/forms/${id}`),
  reorder: (categoryId: string, ids: string[]) => api.post("/forms/reorder", { categoryId, ids }),
  createCategory: (body: { name: string; icon: string; description?: string }) => api.post("/forms/categories", body),
  updateCategory: (id: string, body: { name?: string; icon?: string; description?: string }) => api.patch(`/forms/categories/${id}`, body),
  removeCategory: (id: string) => api.delete(`/forms/categories/${id}`),
  reorderCategories: (ids: string[]) => api.post("/forms/categories/reorder", { ids }),
};

/** A form built in this app that a catalog card can open. */
export interface BuiltFormOption {
  id: string;
  kind: "basic" | "code";
  slug: string;
  title: string;
  status: string;
  live: boolean;
  catalogLinkId: string | null;
  url: string;
  icon: string | null;
  roles: string[];
  description: string | null;
}

export function useBuiltFormOptions(enabled = true) {
  return useQuery({ queryKey: ["forms", "built"], queryFn: () => api.get<BuiltFormOption[]>("/forms/built"), enabled });
}

// ── Attendance ───────────────────────────────────────────────────────────

/** `site`: comma list of site codes, or undefined for all of my sites. */
export function useAttendanceList(site: string | undefined, q: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: qk.attendance(site ?? "all", q),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.get<{ items: AttendanceEvent[]; nextBefore: string | null }>(
        `/attendance?${new URLSearchParams({ ...(site ? { site } : {}), ...(q ? { q } : {}), ...(pageParam ? { before: pageParam } : {}) })}`
      ),
    getNextPageParam: (lastPage) => lastPage.nextBefore,
    enabled,
  });
}

export function useAttendanceDetail(id: string | undefined) {
  return useQuery({ queryKey: qk.attendanceEntry(id ?? ""), queryFn: () => api.get<AttendanceDetail>(`/attendance/${id}`), enabled: Boolean(id) });
}

export const attendanceApi = {
  create: (body: Record<string, unknown>) => api.post<AttendanceDetail>("/attendance", body),
};

/** Wraps an attendance write so it invalidates the attendance list/detail family on success. */
export function useAttendanceMutation<TVars, TResult = AttendanceDetail>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }) });
}

// ── Calendar ─────────────────────────────────────────────────────────────

/** `site`: comma list of site codes, or undefined for all of my sites. `from`/`to`: inclusive days. */
export function calendarPath(from: string, to: string, site: string | undefined) {
  return `/calendar?${new URLSearchParams({ from, to, ...(site ? { site } : {}) })}`;
}

export function useCalendar(from: string, to: string, site: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["calendar", "range", from, to, site ?? "all"],
    queryFn: () => api.get<{ from: string; to: string; items: CalendarOccurrence[] }>(calendarPath(from, to, site)),
    enabled,
    // Moving to the next month keeps this one on screen until that one arrives.
    placeholderData: (prev) => prev,
  });
}

export function useCalendarCategories() {
  return useQuery({ queryKey: ["calendar", "categories"], queryFn: () => api.get<CalendarCategory[]>("/calendar/categories"), staleTime: 5 * 60_000 });
}

/** This person's "Add to my Outlook" choices. */
export function useOutlookPrefs() {
  return useQuery({ queryKey: ["calendar", "outlook"], queryFn: () => api.get<OutlookPrefs>("/calendar/outlook/me"), staleTime: 5 * 60_000 });
}

export function useCalendarSeries(id: string | undefined) {
  return useQuery({ queryKey: ["calendar", "series", id ?? ""], queryFn: () => api.get<CalendarSeries>(`/calendar/events/${id}`), enabled: Boolean(id) });
}

/** What a room check sends: the times (and repeat rule), and the event being changed so it doesn't clash with itself. */
export interface RoomAvailabilityQuery {
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
  recurrence: import("./recurrence").Recurrence | null;
  exclude?: string | null;
  sites?: string[];
}

/** The rooms events can book (the Main Office's conference rooms). */
export function useCalendarRooms() {
  return useQuery({ queryKey: ["calendar", "rooms"], queryFn: () => api.get<CalendarRoom[]>("/calendar/rooms"), staleTime: 5 * 60_000 });
}

export const calendarApi = {
  create: (event: CalendarEventInput) => api.post<{ id: string }>("/calendar/events", event),
  update: (id: string, body: { scope: CalendarScope; date?: string; event: CalendarEventInput }) => api.patch<{ id: string }>(`/calendar/events/${id}`, body),
  remove: (id: string, scope: CalendarScope, date?: string) =>
    api.delete<{ ok: true }>(`/calendar/events/${id}?${new URLSearchParams({ scope, ...(date ? { date } : {}) })}`),
  restore: (id: string, date: string) => api.post<{ ok: true }>(`/calendar/events/${id}/restore`, { date }),
  createCategory: (body: { name: string; colorSlot: number }) => api.post<CalendarCategory>("/calendar/categories", body),
  updateCategory: (id: string, body: { name?: string; colorSlot?: number }) => api.patch<CalendarCategory>(`/calendar/categories/${id}`, body),
  removeCategory: (id: string) => api.delete<{ ok: true }>(`/calendar/categories/${id}`),
  reorderCategories: (ids: string[]) => api.put<{ ok: true }>("/calendar/categories/order", { ids }),
  roomAvailability: (body: RoomAvailabilityQuery) => api.post<CalendarRoomAvailability[]>("/calendar/rooms/availability", body),
  createRoom: (body: { siteId: string; name: string }) => api.post<CalendarRoom>("/calendar/rooms", body),
  updateRoom: (id: string, body: { name?: string; mailbox?: string | null }) => api.patch<CalendarRoom>(`/calendar/rooms/${id}`, body),
  removeRoom: (id: string) => api.delete<{ ok: true }>(`/calendar/rooms/${id}`),
  saveOutlook: (body: OutlookPrefsInput) => api.put<{ ok: true }>("/calendar/outlook/me", body),
};

/** Every calendar write refreshes the whole family: the months on screen, the series, the categories' counts. */
export function useCalendarMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["calendar"] }) });
}

// ── Admin ────────────────────────────────────────────────────────────────

/** What sign-in offers, and whether this is a test site (made-up residents only). Public; it doesn't change while the app runs. */
export function useAuthConfig() {
  return useQuery({ queryKey: ["auth-config"], queryFn: () => api.get<{ microsoft: boolean; dev: boolean; testSite?: boolean }>("/auth/config"), staleTime: Infinity });
}
export function useUsers(enabled = true) {
  return useQuery({ queryKey: ["admin", "users"], queryFn: () => api.get<ManagedUser[]>("/users"), enabled });
}
export function useRoles() {
  return useQuery({ queryKey: ["meta", "roles"], queryFn: () => api.get<(RoleSummary & { permissions: string[]; assignable: boolean })[]>("/auth/roles") });
}
export function useSettings(enabled = true) {
  return useQuery({ queryKey: ["admin", "settings"], queryFn: () => api.get<Settings>("/admin/settings"), enabled });
}
export function useApiKeys(enabled = true) {
  return useQuery({ queryKey: ["admin", "api-keys"], queryFn: () => api.get<ApiKeyRow[]>("/admin/api-keys"), enabled });
}
export function useWebhooks(enabled = true) {
  return useQuery({ queryKey: ["admin", "webhooks"], queryFn: () => api.get<{ events: string[]; items: WebhookRow[] }>("/admin/webhooks"), enabled });
}
