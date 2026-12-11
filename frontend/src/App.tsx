import { Suspense } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation, useParams } from "react-router-dom";
import { Monitor } from "lucide-react";
import { ADMIN_AREA, useAuth, useCaseManagement } from "./lib/auth";
import type { PermissionKey } from "./lib/types";
import { AppShell } from "./components/shell/AppShell";
import { SectionTabsLayout } from "./components/shell/SectionTabs";
import { useReviewCount } from "./components/shell/navData";
import { Button } from "./components/ui/button";
import { EmptyState, LoadingState } from "./components/ui/misc";
import { currentDeviceKind, useDeviceKind } from "./lib/device";
import { lazyScreen } from "./lib/lazyScreen";
import { useCaseManagementNav } from "./lib/caseload";
import { useResidencyFor, useUnits } from "./lib/residency";
import { useSiteSelection } from "./lib/site";
import { TourProvider } from "./lib/tour/TourProvider";

import { SignInPage } from "./screens/SignIn";
import { WelcomePage } from "./screens/Welcome";
import { FormsPage } from "./screens/Forms";
import { HomePage } from "./screens/Home";
import { DashboardPage } from "./screens/Dashboard";
import { RosterPage } from "./screens/Roster";
import { ReviewPage } from "./screens/Review";
import { UnitsPage } from "./screens/residency/Units";
import { ChecklistPage } from "./screens/residency/Checklist";
import { MovesPage } from "./screens/residency/Moves";
import { ApplicantsPage } from "./screens/residency/Applicants";
import { CaseloadPage, CaseloadSection, CaseloadTasksPage, UnassignedPage } from "./screens/Caseload";
import { TenantDetailPage } from "./screens/TenantDetail";
import { ActivityPage } from "./screens/Activity";
import { AttendancePage } from "./screens/Attendance";
import { AttendanceDetailPage } from "./screens/AttendanceDetail";
import { ProfilePage } from "./screens/Profile";
import { MorePage } from "./screens/More";
import { NotificationOpenPage, NotificationsPage } from "./screens/Notifications";
import { FillPage, SharedFormPage } from "./screens/builtforms/FillPage";
import { BuiltFormEntriesPage } from "./screens/builtforms/Entries";
import { BuiltFormRoutingPage } from "./screens/builtforms/RoutingPage";
import { BuiltFormEntryPage } from "./screens/builtforms/EntryDetail";
import { BuiltFormPreviewPage } from "./screens/builtforms/PreviewPage";
import { AppHostPage } from "./apps/AppHostPage";
import { CalendarPage } from "./screens/calendar/CalendarPage";
import { ConnectClaudePage } from "./screens/ConnectClaude";
import { landingPath } from "./lib/types";

/*
 * Admin's screens are their own downloads, fetched the first time an Admin
 * opens one on a computer. A phone, an iPad, or anyone without an admin
 * permission never downloads them (the form builder and code editor are most
 * of the app's weight): DesktopOnly and RequirePermission decide before any
 * of these is rendered, and nothing outside admin imports them.
 */
const ConfigLayout = lazyScreen(() => import("./components/shell/ConfigLayout"), "ConfigLayout");
const AdminSites = lazyScreen(() => import("./screens/admin/Sites"), "AdminSites");
const AdminImport = lazyScreen(() => import("./screens/admin/Import"), "AdminImport");
const AdminPeople = lazyScreen(() => import("./screens/admin/People"), "AdminPeople");
const PersonRecordsPage = lazyScreen(() => import("./screens/admin/PersonRecords"), "PersonRecordsPage");
const AdminGroups = lazyScreen(() => import("./screens/admin/Groups"), "AdminGroups");
const AdminSettings = lazyScreen(() => import("./screens/admin/Settings"), "AdminSettings");
const HelpPage = lazyScreen(() => import("./screens/Help"), "HelpPage");
const HelpArticlePage = lazyScreen(() => import("./screens/Help"), "HelpArticlePage");
const HelpRolePage = lazyScreen(() => import("./screens/Help"), "HelpRolePage");
const AdminShareLinks = lazyScreen(() => import("./screens/admin/ShareLinks"), "AdminShareLinks");
const SharePage = lazyScreen(() => import("./screens/builtforms/SharePage"), "SharePage");
const NotificationsLayout = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsLayout");
const NotificationsFormsTab = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsFormsTab");
const NotificationsTemplatesTab = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsTemplatesTab");
const NotificationsSentTab = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsSentTab");
const NotificationsSystemTab = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsSystemTab");
const NotificationsTypesTab = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsTypesTab");
const NotificationsLookTab = lazyScreen(() => import("./screens/admin/Notifications"), "NotificationsLookTab");
const TemplateEditorPage = lazyScreen(() => import("./screens/admin/Notifications"), "TemplateEditorPage");
const AdminRoutingForm = lazyScreen(() => import("./screens/admin/Routing"), "AdminRoutingForm");
const AdminSignInAccess = lazyScreen(() => import("./screens/admin/Settings"), "AdminSignInAccess");
const AdminApiKeys = lazyScreen(() => import("./screens/admin/Integrations"), "AdminApiKeys");
const AdminWebhooks = lazyScreen(() => import("./screens/admin/Integrations"), "AdminWebhooks");
const AdminWordPress = lazyScreen(() => import("./screens/admin/Integrations"), "AdminWordPress");
const AdminFormsCatalog = lazyScreen(() => import("./screens/admin/FormsCatalog"), "AdminFormsCatalog");
const CatalogCardPage = lazyScreen(() => import("./screens/admin/CatalogCard"), "CatalogCardPage");
const AdminDevLog = lazyScreen(() => import("./screens/admin/DevLog"), "AdminDevLog");
const AdminBuilderList = lazyScreen(() => import("./screens/builder/BuilderList"), "AdminBuilderList");
const FormEditorPage = lazyScreen(() => import("./screens/builder/Editor"), "FormEditorPage");
const AdminAiBuilder = lazyScreen(() => import("./screens/builder/AiBuilder"), "AdminAiBuilder");
const CodeFormsList = lazyScreen(() => import("./apps/CodeFormsList"), "CodeFormsList");
const AppEditorPage = lazyScreen(() => import("./apps/AppEditor"), "AppEditorPage");

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="app-height grid place-items-center"><LoadingState /></div>;
  // Carry the requested path through sign-in so a shared link lands where it pointed.
  if (!user) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/signin?returnTo=${returnTo}`} replace />;
  }
  return <>{children}</>;
}

/**
 * Route-level permission gate. Hiding a nav item isn't access control; the API
 * enforces the same permissions — this only avoids rendering a screen of 403s.
 */
/** /admin/routing/:id (Notification routing's old address) → Admin → Notifications → the form. */
function RoutingRedirect() {
  const { id = "" } = useParams();
  return <Navigate to={`/admin/notifications/forms/${id}`} replace />;
}

function RequirePermission({ anyOf }: { anyOf: PermissionKey[] }) {
  const { can, loading } = useAuth();
  if (loading) return <div className="grid h-full place-items-center"><LoadingState /></div>;
  if (!anyOf.some((p) => can(p))) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * Admin is a desktop feature: the builder, the catalog, people and sites need a
 * keyboard, a pointer and room. On a phone or an iPad the screens are not
 * offered, and a typed or bookmarked address lands here instead of on them.
 */
function DesktopOnly() {
  // The hook re-renders on a resize or rotation; its first answer is always
  // "desktop", so the browser is asked directly as well (lib/device.ts).
  const device = useDeviceKind();
  if (device === "desktop" && currentDeviceKind() === "desktop") {
    return (
      <Suspense fallback={<div className="grid h-full place-items-center"><LoadingState /></div>}>
        <Outlet />
      </Suspense>
    );
  }
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6">
      <EmptyState
        icon={<Monitor className="h-8 w-8" />}
        title="Admin is desktop only"
        hint="Open the app on a computer to change settings, forms or sites. People & roles works here too, from your profile menu."
        action={<Link to="/home"><Button>Back to Home</Button></Link>}
      />
    </div>
  );
}

/**
 * People & roles: inside the admin rail on a computer, on its own on a phone
 * or iPad, where the rest of admin isn't offered.
 */
function PeopleFrame() {
  const device = useDeviceKind();
  const desktop = device === "desktop" && currentDeviceKind() === "desktop";
  return (
    <Suspense fallback={<div className="grid h-full place-items-center"><LoadingState /></div>}>
      {desktop ? <ConfigLayout /> : <Outlet />}
    </Suspense>
  );
}

/**
 * Where "/" goes: the person's chosen landing page, or Home. A roster page is
 * only honoured while they can still see the roster, otherwise a demoted
 * person would bounce between "/" and a screen that sends them back to "/".
 * "/forms" was Home's address before the forms got a page of their own, so a
 * landing page saved as "/forms" (everyone's default) still means Home.
 */
function HomeRedirect() {
  const { user, can } = useAuth();
  const chosen = landingPath(user?.defaultLandingPage);
  // Review is only for people who can act on it; anyone else saved on it lands on the Residents tab.
  const allowed = chosen === "/roster/review" && !can("roster.archive") ? "/roster" : chosen;
  // Likewise the calendar, for a role without it (Arete Staff).
  const blocked = (allowed.startsWith("/roster") && !can("roster.view")) || (allowed.startsWith("/calendar") && !can("calendar.view"));
  return <Navigate to={blocked ? "/home" : allowed} replace />;
}

/** The review queue, for people who can act on it; anyone else (a bookmark, an old link) gets the roster. */
function ReviewOrRoster() {
  const { can } = useAuth();
  const { search } = useLocation();
  return can("roster.archive") ? <ReviewPage /> : <Navigate to={{ pathname: "/roster", search }} replace />;
}

/**
 * The Roster: one sidebar entry, four tabs. Residents and Reports each hold
 * several screens, shown as a second row of views under the tabs:
 * - Residents: On roster, Vacant (units) and Removed. Open applicants are listed
 *   with the residents, and the Add button adds either. Units (for managers, from
 *   Vacant's "Edit units") and the old Checklist link sit here too.
 * - Reports: Overview, Move-ins & outs, Applicants (the pipeline, closed ones and
 *   their numbers) and Activity.
 * The move-in checklist lives on the Case Management board (and each resident's page).
 */
const RESIDENTS_PATHS = ["/roster", "/roster/units", "/roster/checklist"];
const REPORTS_PATHS = ["/roster/overview", "/roster/moves", "/roster/applicants", "/roster/activity"];

function RosterSection() {
  const { can } = useAuth();
  const reviewCount = useReviewCount();
  // The review queue is for people who can Keep or Remove; someone who only looks residents up doesn't see it.
  const reviews = can("roster.archive");
  // Case management: units, applicants and move-ins & move-outs at supportive sites.
  const caseManagement = useCaseManagement();
  const { pathname, search } = useLocation();
  const onResidents = RESIDENTS_PATHS.includes(pathname);
  const onReports = REPORTS_PATHS.includes(pathname);

  const { selected, param } = useSiteSelection();
  const residencyFor = useResidencyFor();
  const unitsMode = selected.some((s) => residencyFor(s));
  // The counts beside the views: the roster from the sites themselves, vacant units only while they show.
  const { data: unitData } = useUnits(param, onResidents && unitsMode);
  const onRoster = selected.reduce((n, s) => n + s.activeCount, 0);
  const vacant = (unitData?.units ?? []).filter((u) => u.vacant && selected.some((s) => s.id === u.siteId)).length;
  // Which roster view (RosterPage reads the same ?tab).
  const tab = new URLSearchParams(search).get("tab");
  const rosterView = pathname !== "/roster" ? null : tab === "archived" ? "archived" : tab === "vacant" && unitsMode ? "vacant" : "active";
  // Applicants' own page: roster managers move them along; client information sees them.
  const applicants = (caseManagement && unitsMode && (can("roster.edit") || can("clients.view"))) || pathname === "/roster/applicants";

  return (
    <SectionTabsLayout
      title="Roster"
      tabs={[
        {
          to: "/roster",
          label: "Residents",
          active: onResidents,
          views: [
            { to: "/roster", label: "On roster", active: rosterView === "active", count: onRoster },
            ...(unitsMode ? [{ to: "/roster?tab=vacant", label: "Vacant", active: rosterView === "vacant" || pathname === "/roster/units", count: vacant }] : []),
            { to: "/roster?tab=archived", label: "Removed", active: rosterView === "archived" },
          ],
        },
        ...(reviews ? [{ to: "/roster/review", label: "Review", count: reviewCount }] : []),
        { to: "/roster/attendance", label: "Attendance" },
        {
          to: "/roster/overview",
          label: "Reports",
          active: onReports,
          views: [
            { to: "/roster/overview", label: "Overview", active: pathname === "/roster/overview" },
            ...(caseManagement || pathname === "/roster/moves" ? [{ to: "/roster/moves", label: "Move-ins & outs", active: pathname === "/roster/moves" }] : []),
            ...(applicants ? [{ to: "/roster/applicants", label: "Applicants", active: pathname === "/roster/applicants" }] : []),
            { to: "/roster/activity", label: "Activity", active: pathname === "/roster/activity" },
          ],
        },
      ]}
    />
  );
}

/**
 * The move-in checklist was a Roster tab; it's on the Case Management board now.
 * Old links (bookmarks, reminder emails sent before the board) go to the board
 * with the same filter. Without a board, the checklist screen itself.
 */
function ChecklistOrBoard() {
  const nav = useCaseManagementNav();
  const { search } = useLocation();
  if (!nav.board) return <ChecklistPage />;
  const old = new URLSearchParams(search);
  const q = new URLSearchParams();
  if (old.get("mine")) q.set("lead", "me");
  else if (old.get("site") || old.get("view")) {
    q.set("lead", "all");
    if (old.get("site")) q.set("site", old.get("site")!);
    if (old.get("view") === "overdue") q.set("status", "late");
  }
  const qs = q.toString();
  return <Navigate to={qs ? `${nav.to}?${qs}` : nav.to} replace />;
}

/** A retired path: same query string (the site selection), new home. */
function Moved({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}

function MovedAttendanceEntry() {
  const { id } = useParams();
  return <Navigate to={`/roster/attendance/${id}`} replace />;
}

/** First admin screen this person can actually open. */
function AdminHome() {
  const { can } = useAuth();
  if (can("forms.manage")) return <Navigate to="/admin/forms" replace />;
  if (can("apps.develop")) return <Navigate to="/admin/apps" replace />;
  if (can("sites.manage")) return <Navigate to="/admin/sites" replace />;
  if (can("users.manage") || can("users.manageSite")) return <Navigate to="/admin/people" replace />;
  if (can("integrations.manage")) return <Navigate to="/admin/api-keys" replace />;
  if (can("devlog.view")) return <Navigate to="/admin/devlog" replace />;
  return <Navigate to="/admin/settings" replace />;
}

export function App() {
  const { user, loading } = useAuth();

  return (
    // Guided tours (lib/tour): the welcome tour and forms' tutorials, public forms' included.
    <TourProvider>
    <Routes>
      <Route path="/signin" element={user && !loading ? <HomeRedirect /> : <SignInPage />} />
      {/* A first sign-in choosing their sites: no session yet, no app chrome. */}
      <Route path="/welcome" element={user && !loading ? <HomeRedirect /> : <WelcomePage />} />
      {/* Public built forms: no sign-in, no app chrome. */}
      <Route path="/p/:slug" element={<FillPage publicView />} />
      {/* A form shared by an employee's own link: anyone, no sign-in. */}
      <Route path="/s/:token" element={<SharedFormPage />} />
      {/* Claude's connector sends people here to allow it (backend oauth/). */}
      <Route path="/connect/claude" element={<Protected><ConnectClaudePage /></Protected>} />

      <Route element={<Protected><AppShell /></Protected>}>
        <Route index element={<HomeRedirect />} />
        <Route path="/home" element={<HomePage />} />
        <Route path="/forms" element={<FormsPage />} />
        {/* Every role reads the calendar but Arete Staff; the screen offers changes to calendar.manage only. */}
        <Route element={<RequirePermission anyOf={["calendar.view"]} />}>
          <Route path="/calendar" element={<CalendarPage />} />
        </Route>
        {/* Built forms. Each screen checks access itself (the form's own settings decide). */}
        <Route path="/f/:slug" element={<FillPage />} />
        <Route path="/f/:slug/share" element={<SharePage />} />
        <Route path="/f/:slug/entries" element={<BuiltFormEntriesPage />} />
        <Route path="/f/:slug/entries/:id" element={<BuiltFormEntryPage />} />
        <Route element={<RequirePermission anyOf={["forms.manage"]} />}>
          <Route path="/f/:slug/notifications" element={<BuiltFormRoutingPage />} />
        </Route>
        <Route element={<RequirePermission anyOf={["forms.manage"]} />}>
          <Route path="/f/:slug/preview" element={<BuiltFormPreviewPage />} />
        </Route>
        {/* Code forms: access comes from each form's own form.json. */}
        <Route path="/apps/:slug/:page?" element={<AppHostPage />} />
        <Route element={<RequirePermission anyOf={["roster.view"]} />}>
          <Route element={<RosterSection />}>
            <Route path="/roster" element={<RosterPage />} />
            <Route path="/roster/review" element={<ReviewOrRoster />} />
            <Route path="/roster/attendance" element={<AttendancePage />} />
            <Route path="/roster/activity" element={<ActivityPage />} />
            <Route path="/roster/overview" element={<DashboardPage />} />
            <Route path="/roster/units" element={<UnitsPage />} />
            <Route path="/roster/checklist" element={<ChecklistOrBoard />} />
            <Route path="/roster/moves" element={<MovesPage />} />
            <Route path="/roster/applicants" element={<ApplicantsPage />} />
            <Route path="/roster/reports" element={<Moved to="/roster/overview" />} />
          </Route>
          {/* Detail screens sit outside the tabs: they carry their own way back. */}
          <Route path="/roster/attendance/:id" element={<AttendanceDetailPage />} />
          <Route path="/tenants/:id" element={<TenantDetailPage />} />
          {/* Case management: a case lead's residents and to-do list (it checks who may see it). */}
          <Route element={<CaseloadSection />}>
            <Route path="/caseload" element={<CaseloadPage />} />
            <Route path="/caseload/tasks" element={<CaseloadTasksPage />} />
            <Route path="/caseload/unassigned" element={<UnassignedPage />} />
          </Route>

          {/* Where these screens lived before they became Roster tabs — kept so
              bookmarks and saved landing pages still land somewhere. */}
          <Route path="/review" element={<Moved to="/roster/review" />} />
          <Route path="/dashboard" element={<Moved to="/roster/overview" />} />
          <Route path="/activity" element={<Moved to="/roster/activity" />} />
          <Route path="/attendance" element={<Moved to="/roster/attendance" />} />
          <Route path="/attendance/:id" element={<MovedAttendanceEntry />} />
        </Route>

        {/* People & roles is a Site Manager's "Site settings": they approve from an iPad too. */}
        <Route element={<RequirePermission anyOf={["users.manage", "users.manageSite"]} />}>
          <Route element={<PeopleFrame />}>
            <Route path="/admin/people" element={<AdminPeople />} />
          </Route>
        </Route>
        {/* A person's Records: Super Admins only. */}
        <Route element={<RequirePermission anyOf={["people.records"]} />}>
          <Route element={<PeopleFrame />}>
            <Route path="/admin/people/:id/records" element={<PersonRecordsPage />} />
          </Route>
        </Route>

        <Route element={<DesktopOnly />}>
        <Route element={<RequirePermission anyOf={ADMIN_AREA} />}>
          <Route path="/admin" element={<AdminHome />} />
          {/* The editor takes the whole screen, outside the admin rail. */}
          <Route element={<RequirePermission anyOf={["forms.manage"]} />}>
            <Route path="/admin/builder/:id" element={<FormEditorPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={["apps.develop", "forms.manage"]} />}>
            <Route path="/admin/apps/:id" element={<AppEditorPage />} />
          </Route>
          <Route element={<ConfigLayout />}>
            <Route element={<RequirePermission anyOf={["forms.manage"]} />}>
              <Route path="/admin/forms" element={<AdminFormsCatalog />} />
              <Route path="/admin/forms/card/:id" element={<CatalogCardPage />} />
              <Route path="/admin/external-forms" element={<AdminShareLinks />} />
              <Route path="/admin/share-links" element={<Navigate to="/admin/external-forms" replace />} />
              <Route path="/admin/builder" element={<AdminBuilderList />} />
              <Route path="/admin/ai" element={<AdminAiBuilder />} />
              {/* Admin → Notifications: every form's routing, the email templates, every email sent. */}
              <Route element={<NotificationsLayout />}>
                <Route path="/admin/notifications" element={<NotificationsFormsTab />} />
                <Route path="/admin/notifications/types" element={<NotificationsTypesTab />} />
                <Route path="/admin/notifications/templates" element={<NotificationsTemplatesTab />} />
                <Route path="/admin/notifications/system" element={<NotificationsSystemTab />} />
                <Route path="/admin/notifications/look" element={<NotificationsLookTab />} />
                <Route path="/admin/notifications/sent" element={<NotificationsSentTab />} />
              </Route>
              <Route path="/admin/notifications/forms/:id" element={<AdminRoutingForm />} />
              <Route path="/admin/notifications/templates/:id" element={<TemplateEditorPage />} />
              {/* Notification routing's old addresses. */}
              <Route path="/admin/routing" element={<Navigate to="/admin/notifications" replace />} />
              <Route path="/admin/routing/:id" element={<RoutingRedirect />} />
            </Route>
            <Route element={<RequirePermission anyOf={["apps.develop", "forms.manage"]} />}>
              <Route path="/admin/apps" element={<CodeFormsList />} />
            </Route>
            <Route element={<RequirePermission anyOf={["sites.manage"]} />}>
              <Route path="/admin/sites" element={<AdminSites />} />
              <Route path="/admin/import" element={<AdminImport />} />
            </Route>
            <Route element={<RequirePermission anyOf={["settings.manage"]} />}>
              <Route path="/admin/sign-in" element={<AdminSignInAccess />} />
            </Route>
            <Route element={<RequirePermission anyOf={["users.manage"]} />}>
              <Route path="/admin/groups" element={<AdminGroups />} />
            </Route>
            <Route element={<RequirePermission anyOf={["settings.manage", "sites.manageRules"]} />}>
              <Route path="/admin/settings" element={<AdminSettings />} />
            </Route>
            <Route element={<RequirePermission anyOf={["integrations.manage"]} />}>
              <Route path="/admin/api-keys" element={<AdminApiKeys />} />
              <Route path="/admin/webhooks" element={<AdminWebhooks />} />
              <Route path="/admin/wordpress" element={<AdminWordPress />} />
            </Route>
            <Route element={<RequirePermission anyOf={["devlog.view"]} />}>
              <Route path="/admin/devlog" element={<AdminDevLog />} />
            </Route>
          </Route>
        </Route>
        </Route>

        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/help/role/:key" element={<HelpRolePage />} />
        <Route path="/help/:id" element={<HelpArticlePage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/notifications/:id" element={<NotificationOpenPage />} />
        <Route path="/more" element={<MorePage />} />
      </Route>

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
    </TourProvider>
  );
}
