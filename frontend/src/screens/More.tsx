import { NavLink } from "react-router-dom";
import { Bell, ChevronRight, CircleHelp, FileText, KeyRound, Layers, LogIn, Plug, Settings2, Upload, UserRound, Users, Webhook } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Tag } from "@/components/ui/badge";
import { ADMIN_AREA, isSiteSettingsOnly, useAuth } from "@/lib/auth";
import { currentDeviceKind, useDeviceKind } from "@/lib/device";
import { useSites, useUsers } from "@/lib/queries";
import { useUnreadCount, useUrgentCount } from "@/lib/notifications";
import { t } from "@/lib/i18n";

/**
 * The phone's last tab: Admin and Profile, which the bottom bar has no room
 * for. A directory of routes that already exist, never a second navigation
 * system. (The roster's screens are tabs inside Roster, not rows here.)
 */
export function MorePage() {
  const { user, can, logout } = useAuth();
  // Admin is desktop only; this page is reached from touch screens, so it rarely shows.
  // The hook's first answer is always "desktop" (lib/device.ts), hence the direct read.
  const device = useDeviceKind();
  const isAdmin = ADMIN_AREA.some(can) && device === "desktop" && currentDeviceKind() === "desktop";
  const unread = useUnreadCount();
  const urgent = useUrgentCount();

  return (
    // Glass cards on the field, like Profile: who you are, then each group of links in a card of its own.
    <div className="mx-auto w-full max-w-[560px] px-3 pb-4 pt-safe-top">
      <NavLink to="/profile" className="mt-2 flex items-center gap-3 rounded-card border border-hairline bg-surface px-4 py-3 shadow-card">
        <Avatar name={user?.name ?? "?"} color={user?.avatarColor} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body-lg font-bold text-ink">{user?.name}</span>
          <span className="block truncate text-meta text-muted">{user?.role?.name}</span>
        </span>
        <ChevronRight className="h-[17px] w-[17px] shrink-0 text-muted" />
      </NavLink>

      {isAdmin ? <AdminSection /> : (can("users.manage") || can("users.manageSite")) && <PeopleSection />}
      <Section title={t("You")}>
        <Row to="/notifications" icon={Bell} label={t("Notifications")} badge={unread ? [urgent === 1 ? t("1 urgent") : urgent ? t("{n} urgent", { n: urgent }) : "", t("{n} unread", { n: unread })].filter(Boolean).join(" · ") : undefined} />
        <Row to="/profile" icon={UserRound} label={t("Profile & settings")} />
        <Row to="/help" icon={CircleHelp} label={t("Help")} />
        <button onClick={() => void logout()} className="flex min-h-[50px] w-full items-center gap-3 px-4 text-left active:bg-rowhover">
          <LogIn className="h-[18px] w-[18px] shrink-0 rotate-180 text-muted" />
          <span className="flex-1 text-body font-semibold text-status-redText">{t("Sign out")}</span>
        </button>
      </Section>
    </div>
  );
}

function AdminSection() {
  const { can } = useAuth();
  const { data: sites } = useSites(false, can("sites.manage"));
  const people = can("users.manage") || can("users.manageSite");
  const { data: users } = useUsers(people);
  const waiting = waitingCount(users);
  return (
    <Section title={isSiteSettingsOnly(can) ? t("Site settings") : t("Admin")}>
      {can("forms.manage") && <Row to="/admin/forms" icon={FileText} label={t("Forms catalog")} />}
      {can("sites.manage") && <Row to="/admin/sites" icon={Layers} label={t("Sites")} meta={sites?.length} />}
      {can("sites.manage") && <Row to="/admin/import" icon={Upload} label={t("Import tenant list")} />}
      {people && (
        <Row to="/admin/people" icon={Users} label={t("People & roles")} badge={waiting ? t("{n} waiting", { n: waiting }) : undefined} />
      )}
      {can("settings.manage") && <Row to="/admin/sign-in" icon={KeyRound} label={t("Sign-in access")} />}
      {can("integrations.manage") && <Row to="/admin/api-keys" icon={Plug} label={t("API keys")} />}
      {can("integrations.manage") && <Row to="/admin/webhooks" icon={Webhook} label="Webhooks" />}
      {(can("settings.manage") || can("sites.manageRules")) && <Row to="/admin/settings" icon={Settings2} label={t("Roster rules")} />}
    </Section>
  );
}

/** Requests, and people already in who are waiting on a site this person decides. */
function waitingCount(users: ReturnType<typeof useUsers>["data"]) {
  return (users ?? []).filter((u) => u.status === "requested" || (u.status === "active" && u.canApproveSiteIds.length > 0)).length;
}

/** On a phone or iPad, admin is just People & roles: a Site Manager's "Site settings". */
function PeopleSection() {
  const { can } = useAuth();
  const { data: users } = useUsers(true);
  const waiting = waitingCount(users);
  return (
    <Section title={isSiteSettingsOnly(can) ? t("Site settings") : t("Admin")}>
      <Row to="/admin/people" icon={Users} label={t("People & roles")} badge={waiting ? t("{n} waiting", { n: waiting }) : undefined} />
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <p className="kicker px-1 pb-1.5 pt-5">{title}</p>
      <div className="overflow-hidden rounded-card border border-hairline bg-surface shadow-card [&>*:last-child]:border-b-0">{children}</div>
    </>
  );
}

function Row({ to, icon: Icon, label, meta, badge }: { to: string; icon: typeof Users; label: string; meta?: number; badge?: string }) {
  return (
    <NavLink to={to} className="flex min-h-[50px] items-center gap-3 border-b border-hairline px-4 active:bg-rowhover">
      <Icon className="h-[18px] w-[18px] shrink-0 text-muted" />
      <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{label}</span>
      {meta !== undefined && <span className="shrink-0 text-caption tabular text-muted">{meta}</span>}
      {badge && <Tag className="shrink-0">{badge}</Tag>}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
    </NavLink>
  );
}
