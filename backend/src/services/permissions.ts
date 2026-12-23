import { prisma } from "../prisma.js";

/**
 * Roles are defined in code: the central admin, and the people at sites —
 * main office staff, site managers, site staff and Arete staff. Everyone but an
 * Admin sees only the sites they've been approved for. If Lantern later needs editable roles, this table becomes a
 * Role model the way the AP app did it, and nothing that calls `can()` changes.
 */
export const PERMISSIONS = [
  "roster.view",
  "roster.edit",
  "roster.archive",
  "roster.restore",
  "audit.view",
  /** Form submissions (built and code forms: entries and reports) at the person's sites. */
  "entries.view",
  /** Void a form entry recorded in error (with a reason). The entry stays, marked void. */
  "entries.void",
  "sites.manage",
  /** Each assigned site's own roster rules (review threshold) — not the org-wide default. */
  "sites.manageRules",
  "users.manage",
  /** People & roles (Site settings), limited to the caller's sites and the site roles: approve, decline and remove requests. */
  "users.manageSite",
  "integrations.manage",
  "settings.manage",
  "forms.manage",
  /** Build and publish code forms: their files, server logic and data. Admin only. */
  "apps.develop",
  /**
   * Read the calendar (every-site events and their own sites'), and get its
   * events in their own Outlook. Every role but Arete Staff: a partner sees
   * only the forms they were given, never Lantern's events.
   */
  "calendar.view",
  /**
   * The whole calendar: categories, events for every site, and any event at
   * all. Deliberately Admin only: no other role gets it, Site Manager included.
   */
  "calendar.manage",
  /**
   * Add, change and remove calendar events for one's own sites only (never an
   * every-site event, never categories). Not part of any role but Admin's: it
   * comes from the per-person "Can edit the calendar" switch (User.calendarEditor),
   * which only an Admin can turn on. See permissionsFor().
   */
  "calendar.edit",
  /**
   * Make people Admins, and change or remove an Admin. Not part of any role: it
   * comes with User.globalAdmin (a Super Admin), which only the SUPER_ADMINS
   * setting gives. See permissionsFor().
   */
  "admins.manage",
  /**
   * People & roles → a person → Records: everything they filed, were told and
   * did. Super Admins only, like admins.manage, but a Super Admin's key with
   * people:manage may read it too (it changes nothing).
   */
  "people.records",
  /**
   * Admin → Notifications → Templates: make, change, hide and remove the
   * organization's email templates (Admins pick from them). Super Admins only.
   */
  "email.templates",
  /**
   * View as: see the site as someone else, read only (auth/middleware.ts). Not part of
   * any role: every Super Admin has it, and an Admin when a Super Admin has switched
   * it on for them (User.viewAsEnabled). See permissionsFor().
   */
  "users.viewAs",
  /** Admin → Dev log: response times, errors, memory and the server log. Admin only. */
  "devlog.view",
  /**
   * Client information on a resident's page (services/clientFields.ts): date of
   * birth, demographics, program, referral, household. Read at the person's
   * sites, alongside roster.view. Admins have it; anyone else gets it (with
   * clients.edit) from the per-person "Client information" switch
   * (User.clientInfoAccess), which only an Admin turns on. Nothing at all while
   * the clientInfo setting is off.
   */
  "clients.view",
  /** Change client information. Comes with clients.view (the same switch). */
  "clients.edit",
  /** See a resident's whole Social Security Number (each look is audited). Admins only. */
  "clients.ssn",
  /**
   * A shelter resident's intake on their page (services/shelterIntake.ts): date of
   * birth, contact, demographics, veteran status, emergency contact and daily-living
   * needs. Every role but Arete Staff, at the person's sites. Not behind the case
   * management setting: shelters use it on every site.
   */
  "roster.intake",
  /**
   * Sensitive client information: a shelter resident's SSN (last four; the whole
   * number on request, each look audited), citizenship, homelessness history, income
   * and health. Admins and Site Managers have it; anyone else with roster.intake gets
   * it from the per-person switch (User.sensitiveInfoAccess), which only an Admin
   * turns on. Never Arete Staff. See permissionsFor().
   */
  "clients.sensitive",
  /**
   * The Reports page (services/summaryReports.ts): totals for every site, with small
   * numbers hidden, never a name or a record. All a Board Viewer has; Admins have it too.
   */
  "reports.summary",
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number];

export interface RoleDef {
  key: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
  /** Sees and acts on every site regardless of UserSite rows. */
  allSites: boolean;
  /**
   * The only forms this role sees (built forms' slugs): nothing else in the
   * catalog, search or Home, whatever each form's own audience says. An Admin
   * can still give one person more (People & roles → their forms). Left out =
   * every form the person's groups and each form's limits allow.
   */
  forms?: string[];
  /**
   * Totals only (Board Viewer): the Reports page and nothing else. No per-person
   * switch, staff group, job title or given form adds anything; every other API
   * address is refused (auth/summaryOnly.ts); no Claude connection; and nothing
   * about a form or a resident is ever sent to them. Ask isSummaryOnly().
   */
  summaryOnly?: true;
}

/**
 * Roster management: add and edit residents, the review queue's Keep and
 * Remove, attendance, and restoring removed residents. Site Managers have it;
 * anyone else gets it from the per-person "Can manage the roster" switch
 * (User.rosterEditor). See permissionsFor().
 */
export const ROSTER_MANAGEMENT: PermissionKey[] = ["roster.edit", "roster.archive", "roster.restore"];

/**
 * Takes part in the roster's review queue (residents with no recent form
 * activity: Keep or Remove each one). Someone who can only look up residents
 * sees none of it — no Review tab, no counts, nothing on Home — since there's
 * nothing they could do about it. The frontend's twin is can("roster.archive").
 */
export const reviewsRoster = (permissions: readonly string[]) => permissions.includes("roster.archive");

/**
 * Client information: see and change it. Admins have both; anyone else gets them
 * from the per-person switch (User.clientInfoAccess). The whole SSN (clients.ssn)
 * stays Admin only. See permissionsFor().
 */
export const CLIENT_INFO: PermissionKey[] = ["clients.view", "clients.edit"];

/** Most privileged first — the order People & roles lists them in. */
export const ROLES: RoleDef[] = [
  {
    key: "admin",
    name: "Admin",
    description: "Full control on every site — the forms catalog, people, sites, integrations and settings. Only a Super Admin can make someone an Admin.",
    permissions: PERMISSIONS.filter((p) => p !== "admins.manage" && p !== "people.records" && p !== "email.templates" && p !== "users.viewAs"),
    allSites: true,
  },
  {
    // Its own role so it can be given main-office duties later. For now it can
    // do what Site Staff can, at the sites the person is approved for.
    key: "main_office",
    name: "Main Office Staff",
    description: "Submits and reads forms, and looks up residents, at the sites they're approved for.",
    permissions: ["roster.view", "roster.intake", "entries.view", "calendar.view"],
    allSites: false,
  },
  {
    key: "site_manager",
    name: "Site Manager",
    description: "Everything Site Staff can do, plus managing the roster and the people at their sites (Site settings), and seeing residents' sensitive client information.",
    permissions: ["roster.view", "roster.intake", "clients.sensitive", "entries.view", "calendar.view", ...ROSTER_MANAGEMENT, "users.manageSite"],
    allSites: false,
  },
  {
    // What a new request is let in as unless the approving Admin picks otherwise.
    key: "site_staff",
    name: "Site Staff",
    description: "Submits and reads forms, and looks up residents, at their sites. A Site Manager can let them manage the roster.",
    permissions: ["roster.view", "roster.intake", "entries.view", "calendar.view"],
    allSites: false,
  },
  {
    // Arete, the security partner, signing in with their own (aretenyc.com) accounts
    // (Collin, 2026-12-01): view the roster and file and read the incident reports at
    // the sites they cover, and nothing else. No calendar (so none of Lantern's events
    // in their Outlook either). An Admin can give one person more forms (People & roles).
    key: "arete_staff",
    name: "Arete Staff",
    description: "Security partner staff (Arete): view the roster, and file and read incident reports (and their Reports), at the sites they're assigned. No other forms, no calendar.",
    permissions: ["roster.view", "entries.view"],
    allSites: false,
    forms: ["supportive-incidents", "shelter-incidents"],
  },
  {
    // A board member (Steven Pena, 2026-12-23): oversight reports without seeing anyone's
    // information. Set on the person, never worked out from their email address: other
    // aretenyc.com accounts stay Arete Staff. Only an Admin gives it out (not in SITE_ROLE_KEYS).
    key: "board_viewer",
    name: "Board Viewer",
    description: "Board members: runs the summary reports (totals for every site, with small numbers hidden) and nothing else. No residents, forms, entries, calendar or notifications.",
    permissions: ["reports.summary"],
    allSites: true,
    forms: [],
    summaryOnly: true,
  },
];

export const DEFAULT_ROLE_KEY = "site_staff";

/** Roles that were retired, and what each became (see migrateLegacyRoles). */
export const LEGACY_ROLES: Record<string, string> = {
  member: "site_staff",
  viewer: "site_staff",
  staff: "site_staff",
  // Site Admin's people powers moved to Site Manager (2026-10-21).
  site_admin: "site_manager",
};

/**
 * Roles that were retired with no stand-in. Anyone who still has one becomes the
 * role it maps to (roleFor, migrateLegacyRoles), but a role list that names it —
 * a form's roles, a notification route — matches nobody, rather than widening to
 * everyone in the stand-in role.
 */
export const RETIRED_ROLES: Record<string, string> = {
  // Developer retired (2026-11-19, security audit): code a Developer published ran
  // with more reach than the role had (scheduled jobs as nobody, invites from anyone's
  // Outlook). Only Admins build and publish code forms now.
  developer: "site_staff",
};

/**
 * The roles a Site Manager may give out and see in Site settings. Listed, not
 * worked out from allSites: Arete Staff is bounded by sites too but only an
 * Admin hands it out.
 */
export const SITE_ROLE_KEYS = ["site_manager", "site_staff", "main_office"];

/** The roles that see totals only (RoleDef.summaryOnly), for database filters. */
export const SUMMARY_ONLY_ROLE_KEYS = ROLES.filter((r) => r.summaryOnly).map((r) => r.key);

/** Whether this role sees totals only (Board Viewer). Everything that must leave them out asks this. */
export const isSummaryOnly = (roleKey: string | null | undefined) => Boolean(roleKey && SUMMARY_ONLY_ROLE_KEYS.includes(roleKey));

/** Said wherever something is refused because of it. */
export const SUMMARY_ONLY_REFUSAL = "A Board Viewer only sees the Reports page, so they can't be given anything else.";

export function roleFor(key: string): RoleDef {
  const k = LEGACY_ROLES[key] ?? RETIRED_ROLES[key] ?? key;
  return ROLES.find((r) => r.key === k) ?? ROLES.find((r) => r.key === DEFAULT_ROLE_KEY)!;
}

/**
 * What a person may do: their role's permissions, plus the ones switched on
 * for them alone. Everything that works out permissions goes through here, so
 * a switch can't be honored in one place and missed in another.
 *
 * A Super Admin is an Admin (roleKey "admin", so every "admin" role list in a
 * form or code form includes them) with User.globalAdmin on, which adds
 * admins.manage: only they make, change or remove Admins.
 */
export function permissionsFor(
  role: RoleDef,
  person: { calendarEditor?: boolean | null; rosterEditor?: boolean | null; clientInfoAccess?: boolean | null; sensitiveInfoAccess?: boolean | null; globalAdmin?: boolean | null; viewAsEnabled?: boolean | null }
): PermissionKey[] {
  // Totals only: no switch adds to it, whatever was left on from another role.
  if (role.summaryOnly) return role.permissions;
  const extra: PermissionKey[] = [];
  // Editing needs a role that reads the calendar at all (not Arete Staff).
  if (person.calendarEditor && role.permissions.includes("calendar.view") && !role.permissions.includes("calendar.edit")) extra.push("calendar.edit");
  if (person.rosterEditor) for (const p of ROSTER_MANAGEMENT) if (!role.permissions.includes(p)) extra.push(p);
  if (person.clientInfoAccess) for (const p of CLIENT_INFO) if (!role.permissions.includes(p)) extra.push(p);
  // Sensitive client information: only on top of the intake (so never Arete Staff).
  if (person.sensitiveInfoAccess && role.permissions.includes("roster.intake") && !role.permissions.includes("clients.sensitive")) extra.push("clients.sensitive");
  if (person.globalAdmin && role.key === "admin") extra.push("admins.manage", "people.records", "email.templates");
  if ((person.globalAdmin || person.viewAsEnabled) && role.key === "admin") extra.push("users.viewAs");
  return extra.length ? [...role.permissions, ...extra] : role.permissions;
}

/** "Super Admin" for a Super Admin, otherwise the role's name. */
export function roleNameFor(role: RoleDef, person: { globalAdmin?: boolean | null }): string {
  return person.globalAdmin && role.key === "admin" ? "Super Admin" : role.name;
}

export function isRoleKey(key: string): boolean {
  return ROLES.some((r) => r.key === key);
}

/**
 * Rewrite retired role keys in the database, once per boot. roleFor() already
 * reads them as their replacement, so this only keeps the column honest for
 * People & roles filters and the lockout guard, which match on the stored key.
 */
export async function migrateLegacyRoles(): Promise<number> {
  let n = 0;
  for (const [from, to] of [...Object.entries(LEGACY_ROLES), ...Object.entries(RETIRED_ROLES)]) {
    n += (await prisma.user.updateMany({ where: { roleKey: from }, data: { roleKey: to } })).count;
  }
  return n;
}
