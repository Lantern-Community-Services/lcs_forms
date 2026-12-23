export type PermissionKey =
  | "roster.view"
  | "email.templates"
  | "roster.edit"
  | "roster.archive"
  | "roster.restore"
  | "audit.view"
  | "entries.view"
  | "entries.void"
  | "sites.manage"
  | "sites.manageRules"
  | "users.manage"
  | "users.manageSite"
  | "integrations.manage"
  | "settings.manage"
  | "forms.manage"
  | "apps.develop"
  /** Read the calendar and add its events to one's own Outlook: every role but Arete Staff. */
  | "calendar.view"
  | "calendar.manage"
  | "calendar.edit"
  /** Make, change and remove Admins: Super Admins only. */
  | "admins.manage"
  /** A person's Records (entries, notifications, emails, activity): Super Admins only. */
  | "people.records"
  /** View the site as someone else, read only: Super Admins, and Admins one has let (User.viewAsEnabled). */
  | "users.viewAs"
  /** Admin → Dev log. Admin only. */
  | "devlog.view"
  /** Residents' client information (date of birth, demographics, program…): Admins, or the "Client information" switch. */
  | "clients.view"
  | "clients.edit"
  /** A resident's whole SSN (each look audited): Admins only. */
  | "clients.ssn"
  /** A shelter resident's intake (contact, demographics, emergency contact…): every role but Arete Staff. */
  | "roster.intake"
  /** Sensitive client information (SSN, citizenship, homelessness, income, health): Admins, Site Managers, or the "sensitive" switch. */
  | "clients.sensitive"
  /** The Reports page: totals for every site. All a Board Viewer has; Admins open it too. */
  | "reports.summary";

export type UserStatus = "active" | "invited" | "requested" | "denied" | "deactivated";
/** "/forms" is Home saved before Home moved to /home; it's read as Home. */
/**
 * A landing page as saved. "/forms" is Home's old address (everyone's default),
 * so the All forms page is saved as "/forms/all"; landingPath() turns a saved
 * value into the address to open.
 */
export type LandingPage =
  | "/home" | "/forms" | "/forms/all" | "/calendar"
  | "/roster" | "/roster/review" | "/roster/attendance" | "/roster/activity" | "/roster/overview";

/** The address a saved landing page opens ("/forms" meant Home; "/forms/all" is the All forms page). */
export function landingPath(saved: string | null | undefined): string {
  if (!saved || saved === "/forms") return "/home";
  if (saved === "/forms/all") return "/forms";
  return saved;
}

export interface SiteRef {
  id: string;
  code: string;
  name: string;
}

export interface RoleSummary {
  key: string;
  name: string;
  description?: string;
  allSites: boolean;
  /** Totals only (Board Viewer): the Reports page and nothing else, whatever else is set on the person. */
  summaryOnly?: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  title?: string | null;
  avatarColor?: string | null;
  status: UserStatus;
  roleKey: string;
  role: RoleSummary;
  permissions: PermissionKey[];
  identityProvider?: string | null;
  defaultLandingPage: LandingPage;
  defaultSiteCode?: string | null;
  /** The language their forms open in, when the form has it (Profile); null: English. */
  language?: string | null;
  sites: SiteRef[];
  allSites: boolean;
  lastSignInAt?: string | null;
  /** The "Can edit the calendar" switch: events for their own sites, whatever their role. */
  calendarEditor?: boolean;
  /** The "Can manage the roster" switch: roster management whatever their role (Site Managers have it already). */
  rosterEditor?: boolean;
  /** The "Client information" switch: sees and changes residents' client information at their sites. Only an Admin turns it on. */
  clientInfoAccess?: boolean;
  /** "Can see sensitive client information": shelter residents' SSN, citizenship, income and health. Only an Admin turns it on. */
  sensitiveInfoAccess?: boolean;
  /** A Super Admin: an Admin who also makes, changes and removes Admins. Set only by the server (SUPER_ADMINS); the field keeps its first name. */
  globalAdmin?: boolean;
  /** An Admin a Super Admin has let view the site as others (View as). */
  viewAsEnabled?: boolean;
  /**
   * /auth/me while someone views the site as this person (View as): who's really
   * signed in. Everything else here is the person being viewed. Nothing can be changed
   * meanwhile unless `act` (acting as them): then changes go through in their name.
   */
  viewAs?: { id: string; name: string; act: boolean; /** They build forms: the bar can open any form, drafts included. */ drafts: boolean } | null;
  /** /auth/me: whoever is really signed in may view the site as others (also true while they are). */
  canViewAs?: boolean;
  /**
   * /auth/me: org switches every screen follows (Admin → Settings). caseManagement: the case
   * management rework (replacing PlanStreet) is on for this site; screens of the rework show
   * only then, and the roster stays as it was otherwise (useCaseManagement in lib/auth.tsx).
   */
  /** caseManagementHome: where the one Case Management item goes (the board form when published, else /caseload). */
  features?: { caseManagement?: boolean; caseManagementHome?: string };
}

export interface Site extends SiteRef {
  entityName?: string | null;
  /** "office": the Main Office and the like (no roster, only in forms that include it). */
  siteType: "supportive" | "shelter" | "other" | "office";
  /** Case management: units here can hold a household (head of household and members). */
  households?: boolean;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  /** "At this site" radius in metres; null = the default (200). */
  geofenceMeters?: number | null;
  active: boolean;
  attentionHours?: number | null;
  activeCount: number;
  attentionCount: number;
  effectiveAttentionHours: number;
}

export interface Tenant {
  id: string;
  siteId: string;
  site?: SiteRef;
  unit: string | null;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  displayName: string;
  /** Names they had before ("First Last" and preferred names), so search finds them by an old name. */
  formerNames?: string[];
  status: "active" | "archived";
  moveInDate: string | null;
  moveOutDate: string | null;
  notes: string | null;
  externalId: string | null;
  /** Shelter residents: their DHS CARES number, the client's ID on DHS forms. */
  caresId?: string | null;
  /** Shelters: the bed, beside the unit. */
  bed?: string | null;
  highAcuity: boolean;
  lastActivityAt: string | null;
  lastActivitySource: string | null;
  lastKeptAt: string | null;
  attentionClockAt: string;
  hoursQuiet: number;
  needsAttention: boolean;
  /** Someone sent them back to review: in review until kept, whatever their activity. */
  sentToReview?: boolean;
  /** Case management: the unit they live in, and whether they've moved in at all (false = on the roster, waiting to move in). */
  unitId?: string | null;
  movedIn?: boolean;
  /** Case management: the funded program they live under (their stay's, else their unit's). A form's resident answer keeps it for its rules. */
  program?: string | null;
  /** Household sites: their head of household (null for the head or someone alone) and relation to the head. */
  householdHeadId?: string | null;
  householdRelation?: string | null;
  /** Away from the building since this day ("YYYY-MM-DD…"), and why. */
  awaySince?: string | null;
  awayReason?: string | null;
  archivedAt: string | null;
  archiveReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface TenantActivity {
  id: string;
  source: string;
  label: string | null;
  externalRef: string | null;
  occurredAt: string;
  recordedBy: string | null;
  /** An entry on this site (any form that names them): which one, and its form. */
  entryId?: string;
  formSlug?: string;
  formKind?: string;
  /** Where the entry opens for this person; missing when they can't open it. */
  link?: string;
}

/** One form's entries about a resident: how many, and the latest. */
export interface ResidentFormSummary {
  formId: string;
  title: string;
  slug: string;
  kind: string;
  count: number;
  lastAt: string;
}

export interface AuditEvent {
  id: string;
  actorId: string | null;
  actorName: string;
  action: string;
  tenantId: string | null;
  siteId: string | null;
  summary: string;
  changes: Record<string, [unknown, unknown]> | Record<string, unknown> | null;
  /** Where it was done from: sent to Admins (audit.view) only. */
  ip?: string | null;
  location?: string | null;
  device?: string | null;
  createdAt: string;
}

export interface TenantDetail extends Tenant {
  activities: TenantActivity[];
  /** Every form with entries about them, latest first. */
  formSummary?: ResidentFormSummary[];
  history: AuditEvent[];
  /** Every rename, newest first, from the whole audit log (History stops at 40 events). */
  nameHistory?: { at: string; by: string; from: string; to: string }[];
}

export interface DashboardData {
  totals: { active: number; attention: number; addedWeek: number; removedWeek: number };
  attentionHours: number;
  sites: (SiteRef & { siteType: string; activeCount: number; attentionCount: number; addedWeek: number; removedWeek: number })[];
  recent: AuditEvent[];
}

export interface AttendanceEvent {
  id: string;
  siteId: string;
  site: SiteRef;
  title: string;
  description: string;
  occurredAt: string;
  createdByName: string;
  presentCount: number;
  signedCount: number;
}

export interface AttendanceEntry {
  id: string;
  tenantId: string;
  tenantName: string;
  signature: string | null;
  signedAt: string | null;
}

export interface AttendanceDetail {
  id: string;
  site: SiteRef;
  title: string;
  description: string;
  occurredAt: string;
  createdByName: string;
  entries: AttendanceEntry[];
}

export interface ManagedUser extends Omit<User, "permissions" | "allSites" | "role"> {
  role: RoleSummary;
  createdAt: string;
  /**
   * False when a Site Manager is looking at someone who also works at a site
   * they don't manage: they can move them between their own sites, but not
   * change the role or status.
   */
  canEditRole: boolean;
  /** Sites they asked for at their first sign-in that are still waiting. */
  requestedSites: SiteRef[];
  /** The ones of those this viewer may approve or decline (their own sites; all, for an Admin). */
  canApproveSiteIds: string[];
  /** "Where do you work?", as names (sites and/or Main Office). */
  locationNames: string[];
  /** A pending account or request this viewer may delete outright. */
  canDelete: boolean;
  /** Staff groups they're in (lib/groups): from the job title, plus an admin's changes. */
  groupIds: string[];
  /** The groups their job title alone puts them in. */
  groupsByTitle: string[];
}

export interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string;
  siteId: string | null;
  site: { name: string } | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  events: string;
  active: boolean;
  secretHint: string;
  lastDeliveryAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  deliveries: { id: string; event: string; statusCode: number | null; error: string | null; durationMs: number | null; createdAt: string }[];
}

export interface Settings {
  attentionHours: string;
  guestDomains: string;
  undoSeconds: string;
  /** "false" stops the welcome tour starting by itself (lib/tour/SiteTourStarter.tsx). */
  welcomeTour: string;
  /** "true": the case management rework is on (today: residents' client information). Off by default. */
  caseManagement: string;
  /** The groups whose members see every form and every entry (IT by default). */
  seeEverythingGroupIds?: string[];
}

export interface FormLink {
  id: string;
  categoryId: string;
  title: string;
  description: string | null;
  /** An absolute URL (still on WordPress) or an app path such as "/roster". */
  url: string;
  /** Role keys that may see this form. Empty = every role. */
  roles: string[];
  /** Admins' catalog editor only: who it's open to. Both empty = everyone. */
  audience?: { groupIds: string[]; userIds: string[]; titles: string[]; siteTypes?: string[] };
  keywords: string | null;
  badge: string | null;
  /** Icon key (lib/formIcons.ts); null = the category's icon. */
  icon: string | null;
  sortOrder: number;
  active: boolean;
}

export interface FormCategory {
  id: string;
  name: string;
  icon: string;
  /** One line on the Forms page saying what kind of forms are in it. */
  description?: string | null;
  sortOrder: number;
  forms: FormLink[];
  /** Catalog editor only: who the category and its forms are open to. All empty = everyone. */
  audience?: { groupIds: string[]; userIds: string[]; titles: string[]; siteTypes?: string[] };
}

export interface FormCatalog {
  categories: FormCategory[];
  /** Ids of the forms the signed-in person starred, oldest first. */
  favorites: string[];
}

/** One card in "Needs your attention" on the Forms home (backend routes/home.ts). */
export interface HomeAttentionItem {
  id: string;
  /** "app": from a code form's form.json "home" (backend apps/home.ts). */
  kind: "roster" | "draft" | "app";
  /** For "app" items: the form's icon key and title. */
  icon?: string | null;
  formTitle?: string;
  /** "warn" = amber, act soon; "info" = a reminder. */
  tone: "warn" | "info";
  title: string;
  detail: string;
  /** A shorter pair for a phone's list ("Hunterfly Trace" / "6 residents need a check-in"). */
  short?: { title: string; detail: string };
  action: string;
  href: string;
}

export interface HomeActivityItem {
  id: string;
  actorName: string;
  mine: boolean;
  /** "You submitted", "Riley updated" — read before `subject`. */
  verb: string;
  subject: string;
  detail: string | null;
  at: string;
  href: string | null;
}

/** A stat tile a code form puts on the Forms home. */
export interface HomeAppTile {
  id: string;
  /** The form's slug (each form's counts are a widget of their own on the home dashboard). */
  form: string;
  icon: string | null;
  formTitle: string;
  label: string;
  value: string;
  hint: string | null;
  /** The button on the form's counts card ("Report an incident"); the first tile's that has one. Else "Open". */
  action?: string | null;
  href: string;
}

/** Cards from code forms (GET /home/apps), loaded beside the rest of the home screen. */
export interface HomeAppCards {
  /** Every code form whose home cards this person gets, even with nothing to count right now. */
  forms: HomeAppForm[];
  attention: HomeAttentionItem[];
  tiles: HomeAppTile[];
  /** Forms (slugs) whose cards are still on the way. */
  waiting?: string[];
  /** Ask again in this many ms: some forms are still working, or being brought up to date. Null when this is all of it. */
  again?: number | null;
}

export interface HomeAppForm {
  slug: string;
  title: string;
  icon: string | null;
}

/** A form the person submitted lately (the "Recently used" widget). */
export interface HomeRecentForm {
  id: string;
  title: string;
  href: string;
  lastAt: string;
  uses: number;
}

export interface HomeData {
  attention: HomeAttentionItem[];
  activity: HomeActivityItem[];
  /** Optional: an older server, or the welcome tour's sample, may leave it out. */
  recentForms?: HomeRecentForm[];
  /** Catalog card ids the Shortcuts widget suggests, best first (from the person's groups, role and sites). Optional as recentForms. */
  shortcutForms?: string[];
  /** The person's roster sites, for Shortcuts' per-site links. Null without roster access. */
  rosterSites?: { code: string; name: string }[] | null;
  stats: {
    attention: number;
    urgent: number;
    submissionsWeek: number;
    /** Null when the person has no roster access. */
    residents: number | null;
    /** Residents due a check-in and how many sites they're at; null for someone who doesn't review the roster. */
    checkins?: { people: number; sites: number } | null;
    sites: string[] | null;
  };
}

export interface ImportSummary {
  committed: boolean;
  rows: number;
  skippedBlank: number;
  sitesCreated: string[];
  added: number;
  alreadyPresent: number;
  bySite: { site: string; added: number; alreadyPresent: number }[];
  samples: { site: string; unit: string; raw: string; parsed: { firstName: string; lastName: string; preferredName: string | null } }[];
}

// ── Calendar ─────────────────────────────────────────────────────────────

/** A kind of event and its color (a --viz palette slot). */
export interface CalendarCategory {
  id: string;
  name: string;
  colorSlot: number;
  sortOrder: number;
  eventCount: number;
}

/**
 * One day's occurrence of an event. Days and times are New York wall-clock
 * text ("2026-10-06", "10:00"), drawn as they are.
 */
export interface CalendarOccurrence {
  key: string;
  eventId: string;
  /** The day the series puts it on: how this one occurrence is addressed. */
  date: string;
  title: string;
  description: string | null;
  location: string | null;
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
  categoryId: string | null;
  allSites: boolean;
  sites: { code: string; name: string }[];
  repeats: boolean;
  repeatText: string | null;
  /** Changed on its own, apart from the rest of the series. */
  changed: boolean;
  /** The signed-in person may edit or delete it (the server decides). */
  canEdit: boolean;
  /** The Teams link Outlook made for it. */
  teamsJoinUrl: string | null;
  /** Waiting on approval in the form that put it there; not in Outlook yet. */
  pending: boolean;
  /** The code form that owns it (changes happen there) and its reference, e.g. a request's entry id. */
  source: { slug: string; title: string; ref: string | null } | null;
  /** Only the signed-in person sees it: a date they put on the form in `source` (its `ref` is the entry). */
  onlyMe: boolean;
  /** The room it books (the Main Office's conference rooms), if any. */
  room: { id: string; name: string; siteName: string } | null;
}

/** A whole event (or series) as the editor loads it. */
export interface CalendarSeries {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  categoryId: string | null;
  allSites: boolean;
  siteIds: string[];
  sites: { code: string; name: string }[];
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
  recurrence: import("./recurrence").Recurrence | null;
  repeatText: string | null;
  lastDate: string | null;
  cancelledDates: string[];
  changedDates: string[];
  canEdit: boolean;
  teamsMeeting: boolean;
  teamsJoinUrl: string | null;
  /** How it stands in Outlook; only for people who can change it. */
  outlook: { sent: boolean; waiting: boolean; error: string | null; syncedAt: string | null } | null;
  /** The room it books; null for none (or Other). */
  roomId: string | null;
  room: { id: string; name: string; siteName: string } | null;
  createdByName: string;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the editor sends. */
export interface CalendarEventInput {
  title: string;
  description: string | null;
  location: string | null;
  categoryId: string | null;
  allSites: boolean;
  siteIds: string[];
  allDay: boolean;
  startDate: string;
  startTime: string | null;
  endDate: string;
  endTime: string | null;
  recurrence: import("./recurrence").Recurrence | null;
  /** Give it a Teams meeting link in Outlook. */
  teamsMeeting: boolean;
  /** The room it books, or null for none / Other. Left out: the room stays as it is. */
  roomId?: string | null;
}

/** A room calendar events book: the Main Office's conference rooms. */
export interface CalendarRoom {
  id: string;
  name: string;
  /** Its own Outlook mailbox (an Exchange room), if it has one: bookings go into its calendar. */
  mailbox: string | null;
  site: { id: string; code: string; name: string };
}

/** A room, and whether it's free for the times asked about (null: nothing to check yet). */
export interface CalendarRoomAvailability extends CalendarRoom {
  free: boolean | null;
  /** What's in the way: its title only when you can see that event. */
  /** outlook: booked straight in the room's Outlook calendar, not here. */
  booked: { title: string | null; pending: boolean; eventId: string | null; outlook?: boolean; text: string } | null;
}

/** The "Add to my Outlook" choices. */
export interface OutlookPrefs {
  /** The server is set up to send to Outlook. Choices are kept either way. */
  enabled: boolean;
  /**
   * The app can write to their own calendar (they signed in with Microsoft and
   * haven't signed out). Without it everything comes as an invite.
   */
  canWriteMine: boolean;
  /**
   * They can give the app their Microsoft sign-in back without signing out (Reconnect): the
   * server keeps sign-ins for Outlook, and it's them, not someone viewing the site as them.
   */
  canReconnect?: boolean;
  email: string;
  answered: boolean;
  everySite: boolean;
  siteIds: string[];
  sites: SiteRef[];
  /** Teams meetings / other events arrive as invites with an email; otherwise quietly. */
  emailTeams: boolean;
  emailOther: boolean;
  /** Reminder on quiet copies; null = none. */
  reminderMinutes: number | null;
  allDayFree: boolean;
  /** Categories left out of their Outlook. */
  mutedCategoryIds: string[];
  skipUncategorized: boolean;
}

export type OutlookPrefsInput = Pick<OutlookPrefs, "everySite" | "siteIds" | "emailTeams" | "emailOther" | "reminderMinutes" | "allDayFree" | "mutedCategoryIds" | "skipUncategorized">;

/** Which occurrences a change to a repeating event applies to. */
export type CalendarScope = "all" | "this" | "following";

// ── Client information (backend services/clientFields.ts) ───────────────

export type ClientFieldType =
  | "text" | "textarea" | "date" | "select" | "multi" | "year" | "phone" | "email"
  | "ssn" | "staff" | "program" | "contacts"
  /** One tick box: ticked is options[0] ("Full name reported"), unticked nothing (HMIS data quality). */
  | "check"
  /** Frontend only: a yes/no roster flag (High Acuity) in a supportive resident's Client profile. */
  | "flag";

export interface ClientField {
  key: string;
  label: string;
  type: ClientFieldType;
  options?: string[];
  hint?: string;
  showIf?: { key: string; in: string[] };
  wide?: boolean;
  allSites?: boolean;
  column?: string;
  /** Frontend only: one of the roster's own fields, placed in a supportive resident's Client profile (ClientInfo.tsx). */
  roster?: boolean;
}

export interface ClientSection {
  key: string;
  title: string;
  description?: string;
  fields: ClientField[];
}

export interface ClientFieldsMeta {
  sections: ClientSection[];
  programs: { value: string; site: string }[];
}

export type ContactRow = { name: string; relationship?: string; phone?: string; email?: string };
export type ClientValue = string | string[] | number | ContactRow[];

export interface ClientPersonRef {
  id: string;
  displayName: string;
  unit: string | null;
  status: string;
}

export interface ClientProfile {
  tenantId: string;
  /** 0 = nothing saved yet. */
  version: number;
  values: Record<string, ClientValue>;
  ssn: { last4: string; masked: string } | null;
  /** A shelter resident's SSN, which this person may neither see nor change (no sensitive access). */
  ssnHidden?: boolean;
  age: number | null;
  caseLead: { id: string; name: string; title: string | null; active: boolean } | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type ClientProfileResponse =
  | { enabled: false }
  | { enabled: true; canEdit: boolean; canSeeSsn: boolean; profile: ClientProfile };

// ── Shelter intake (backend services/shelterIntake.ts) ──

export type IntakeFieldType =
  | "text"
  | "textarea"
  | "date"
  | "month"
  | "select"
  | "multi"
  | "yesno"
  | "phone"
  | "email"
  | "language"
  | "ssn"
  | "contact"
  | "medications"
  | "describe"
  | "cares"
  | "flag"
  /** One tick box: ticked is options[0], unticked nothing (an application's HMIS data quality). */
  | "check"
  /** Rows of { name, relationship, phone, email } (client information's emergency contacts: an application asks them). */
  | "contacts";

export interface IntakeField {
  key: string;
  label: string;
  type: IntakeFieldType;
  options?: string[];
  exclusive?: string[];
  hint?: string;
  placeholder?: string;
  required?: boolean;
  /** A tick box for "has none / denies", stored as this text. */
  none?: string;
  showIf?: { key: string; in: string[] };
  /** Drawn under the question it depends on, in the same place. */
  attach?: boolean;
  /** Width on wide screens, in twelfths (default 6). */
  span?: 3 | 4 | 6 | 8 | 12;
  column?: "dateOfBirth" | "ssn";
  /** The roster's own field (Tenant column of the same key): saved with the resident, not the intake. */
  roster?: boolean;
  /** Left out of the page while empty. */
  hideEmpty?: boolean;
  /** An application's own field (lib/applicants.ts), not one of its client information answers. */
  own?: boolean;
  /** An application's unit: the choices are the chosen site's units (filled in on the screen as choices). */
  units?: boolean;
  /** Filled in from the application's unit: shown, never edited. */
  auto?: boolean;
  /** A select drawn as a dropdown of these, each saved as its value (a unit's id) and shown by its label. */
  choices?: { value: string; label: string }[];
}

export interface IntakeFieldsMeta {
  sections: IntakeSection[];
  /** Offered as someone types a language. */
  languages: string[];
}

export interface IntakeSection {
  key: string;
  title: string;
  description?: string;
  sensitive: boolean;
  /** An application's client information: only people with clients.view get it. */
  restricted?: boolean;
  fields: IntakeField[];
}

export type IntakeContact = { name: string; relationship: string; phone: string; address?: string };
export type IntakeMedication = { name: string; dose?: string; frequency?: string };
export type IntakeValue = string | string[] | IntakeContact | IntakeMedication[] | ContactRow[];

export interface ShelterIntake {
  version: number;
  /** Anything recorded yet. */
  recorded: boolean;
  values: Record<string, IntakeValue>;
  age: number | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type ShelterIntakeResponse =
  | { enabled: false }
  | { enabled: true; canEdit: boolean; canSeeSensitive: boolean; canEditSensitive: boolean; intake: ShelterIntake };

export interface ShelterIntakeSensitive {
  version: number;
  values: Record<string, IntakeValue>;
  ssn: { last4: string; masked: string } | null;
}
