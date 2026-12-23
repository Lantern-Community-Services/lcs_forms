import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Compass, LogOut, Moon, RotateCcw, SquarePlus, Sun, Waves } from "lucide-react";
import { resetTours } from "@/lib/tour/progress";
import { MobileBackLink, Page, PageHeader } from "@/components/shell/AppShell";
import { SnapshotSummary } from "@/components/shell/OfflineBar";
import { canAddToHomeScreen, openHomeScreenHelp } from "@/components/shell/HomeScreenPrompt";
import { NotificationSettings } from "@/components/NotificationSettings";
import { ClaudeProfileCard } from "@/components/ClaudeConnections";
import { ViewAsCard } from "@/components/shell/ViewAs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { isReportsOnly, useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { usePrefs, type ThemeName } from "@/lib/prefs";
import type { LandingPage } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { useSiteLanguages } from "@/lib/languages";
import { t, tKey } from "@/lib/i18n";

const AVATAR_COLORS = [
  "#1d4ed8", "#7c3aed", "#be123c", "#c2410c",
  "#a16207", "#15803d", "#0f766e", "#6b4f3b",
];

/** Each theme's thumbnail colours, light and dark (the dark ones match index.css). */
/** Each theme: its button colour and the three colours of its field (index.css sets the real ones). */
const THEMES: { id: ThemeName; label: string; color: string; darkColor: string; field: [string, string, string] }[] = [
  { id: "lantern", label: tKey("Lantern"), color: "#2c3454", darkColor: "#3d6a9a", field: ["#6baac4", "#27728c", "#9cba5c"] },
  { id: "ocean", label: tKey("Ocean"), color: "#0e627c", darkColor: "#14809e", field: ["#5ec4de", "#0e7490", "#78cec4"] },
  { id: "plum", label: tKey("Plum"), color: "#6d2873", darkColor: "#96429e", field: ["#cda0e0", "#9646a0", "#f4b2c4"] },
  { id: "forest", label: tKey("Forest"), color: "#166534", darkColor: "#1e8044", field: ["#96cea0", "#167846", "#ced678"] },
];

/** A landing page saved before the roster screens became tabs, in today's terms. */
function currentLanding(saved: string | undefined): LandingPage {
  const legacy: Record<string, LandingPage> = { "/review": "/roster/review", "/dashboard": "/roster/overview", "/forms": "/home" };
  return legacy[saved ?? ""] ?? (saved as LandingPage | undefined) ?? "/home";
}

export function ProfilePage() {
  const { user, logout, refresh, can } = useAuth();
  // A Board Viewer's profile: who they are, how the site looks, its language, and signing out. The rest is about things they don't have.
  const reportsOnly = isReportsOnly(user);
  const { dark, setDark, theme, setTheme, customThemeColor, setCustomThemeColor, drift, setDrift, driftPaused } = usePrefs();
  const toast = useToast();
  const [avatarColor, setAvatarColor] = useState(user?.avatarColor ?? "#2c3453");
  const [landing, setLanding] = useState<LandingPage>(currentLanding(user?.defaultLandingPage));
  const [language, setLanguage] = useState(user?.language ?? "en");
  const { data: languages } = useSiteLanguages();
  const [preferenceStatus, setPreferenceStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function save() {
    // Only the avatar colour is this app's to own — see the note under the
    // read-only identity fields.
    try {
      await api.patch("/users/me/profile", { avatarColor });
      await refresh();
      toast(t("Profile color saved."));
    } catch (error) {
      toast(errorMessage(error, t("Could not save your profile color.")), "error");
    }
  }

  async function savePreferences(
    patch: { defaultLandingPage?: LandingPage; language?: string | null },
    rollback: () => void
  ) {
    setPreferenceStatus("saving");
    try {
      await api.patch("/users/me/profile", patch);
      await refresh();
      setPreferenceStatus("saved");
    } catch (error) {
      rollback();
      setPreferenceStatus("error");
      toast(errorMessage(error, t("Could not save preferences.")), "error");
    }
  }

  const navigate = useNavigate();
  const qc = useQueryClient();
  const [resetting, setResetting] = useState(false);
  /** Forget which forms' tutorials they've seen, so each runs again next time they open it. */
  async function showFormTutorialsAgain() {
    if (!user) return;
    setResetting(true);
    try {
      await resetTours(qc, user.id, "forms");
      toast(t("Done. Each form's tutorial will run again the next time you open it."));
    } catch (error) {
      toast(errorMessage(error, t("Couldn't reset the tutorials. Try again.")), "error");
    } finally {
      setResetting(false);
    }
  }

  function changeLanding(value: string) {
    const next = value as LandingPage;
    const previous = landing;
    setLanding(next);
    void savePreferences({ defaultLandingPage: next }, () => setLanding(previous));
  }

  // The whole site switches to it once saved (lib/i18n.tsx remounts the app); forms open in it when they have it.
  function changeLanguage(value: string) {
    const previous = language;
    setLanguage(value);
    void savePreferences({ language: value === "en" ? null : value }, () => setLanguage(previous));
  }

  const themeSwatch = (option: (typeof THEMES)[number]) => (
    <ThemeSwatch
      key={option.id}
      label={t(option.label)}
      color={dark ? option.darkColor : option.color}
      field={option.field}
      dark={dark}
      selected={theme === option.id}
      onSelect={() => setTheme(option.id)}
    />
  );

  const landingOptions = [
    { value: "/home", label: t("Home") },
    { value: "/forms/all", label: t("All forms") },
    ...(can("calendar.view") ? [{ value: "/calendar", label: t("Calendar") }] : []),
    ...(can("roster.view")
      ? [
          { value: "/roster", label: t("Roster · Residents") },
          ...(can("roster.archive") ? [{ value: "/roster/review", label: t("Roster · Review") }] : []),
          { value: "/roster/attendance", label: t("Roster · Attendance") },
          { value: "/roster/overview", label: t("Roster · Reports") },
          { value: "/roster/activity", label: t("Roster · Reports · Activity") },
        ]
      : []),
  ];

  return (
    <Page className="max-w-[720px]">
      {/* Artboard 1i. Reached through More on a phone, so it carries the way
          back; the desktop sidebar is always on screen and needs none. */}
      <div className="page-list-item-enter">
        <MobileBackLink to={reportsOnly ? "/reports" : "/home"} label={reportsOnly ? t("Reports") : t("Home")} />
        <PageHeader title={t("Profile & settings")} help={reportsOnly ? undefined : { article: "your-notifications", text: t("Your details, how the site looks, what you're told and how, and the tour.") }} />
      </div>

      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "35ms" }}>
        <p className="kicker mb-4">{t("Account")}</p>
        <div className="flex items-center gap-4">
          <Avatar name={user?.name || "?"} color={avatarColor} size={56} />
          <div>
            <p className="text-[16px] font-heading font-extrabold text-ink">{user?.name}</p>
            <p className="text-label text-muted">{user?.role?.name} · {user?.allSites ? t("all sites") : (user?.sites ?? []).map((x) => x.name).join(", ") || t("no sites yet")}</p>
          </div>
        </div>

        {/* Read-only on purpose. All three are read from your Microsoft account on
            every sign-in, so anything typed here was saved and then quietly
            reverted the next time you signed in. Shown as text, not as fields,
            so nothing looks as if it can be edited. */}
        <div className="mt-4 border-t border-hairline pt-4">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><dt className="text-caption font-semibold text-muted">{t("Name")}</dt><dd className="mt-0.5 text-body font-semibold text-ink">{user?.name ?? ""}</dd></div>
            <div><dt className="text-caption font-semibold text-muted">{t("[job] Title")}</dt><dd className="mt-0.5 text-body font-semibold text-ink">{user?.title || t("Not set")}</dd></div>
            <div className="sm:col-span-2"><dt className="text-caption font-semibold text-muted">{t("Email")}</dt><dd className="mt-0.5 truncate text-body font-semibold text-ink">{user?.email ?? ""}</dd></div>
          </dl>
          <p className="mt-3 text-caption text-muted">{t("From your Microsoft account. To change them, ask the IT Team to update the directory.")}</p>
        </div>

        <div className="mt-4 border-t border-hairline pt-4">
          <p className="text-label font-semibold text-ink">{t("Profile color")}</p>
          <p className="mt-0.5 text-caption text-muted">{t("Choose the background color for your initials.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {AVATAR_COLORS.map((color) => (
              <button key={color} type="button" onClick={() => setAvatarColor(color)} title={t("Use {color}", { color })}
                className={`flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 touch:h-11 touch:w-11 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy ${avatarColor === color ? "ring-2 ring-navy" : ""}`}
                style={{ backgroundColor: color }} aria-label={t("Use profile color {color}", { color })}>
                {avatarColor === color && <span className="text-sm font-bold leading-none text-white">✓</span>}
              </button>
            ))}
            <label
              title={t("Choose a custom profile color")}
              className={`relative flex h-8 w-8 cursor-pointer items-center justify-center overflow-hidden rounded-full ring-offset-2 touch:h-11 touch:w-11 transition focus-within:outline focus-within:outline-2 focus-within:outline-navy ${AVATAR_COLORS.includes(avatarColor) ? "" : "ring-2 ring-navy"}`}
              style={{ background: `linear-gradient(135deg, #ef4444, #f59e0b 30%, #22c55e 50%, #3b82f6 70%, #a855f7)` }}
            >
              <input type="color" value={avatarColor} onChange={(event) => setAvatarColor(event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label={t("Choose a custom profile color")} />
              <span className="h-4 w-4 rounded-full border border-white/80" style={{ backgroundColor: avatarColor }} />
            </label>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <Button onClick={save}>{t("Save")}</Button>
        </div>
      </Card>

      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "52ms" }}>
        <p className="kicker">{t("Appearance")}</p>
        <p className="mt-1 text-label text-muted">{t("Themes change the application chrome and accent colors only. Your profile color stays personal.")}</p>
        <div className="mt-4 flex items-center justify-between gap-3 rounded-card border border-hairline p-3">
          <label htmlFor="dark-mode" className="cursor-pointer">
            <span className="flex items-center gap-2 text-label font-semibold text-ink">
              {dark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              {t("Dark mode")}
            </span>
            <span className="block text-caption text-muted">{t("Works with any theme below.")}</span>
          </label>
          <Switch id="dark-mode" checked={dark} onCheckedChange={setDark} aria-label={t("Dark mode")} />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 rounded-card border border-hairline p-3">
          <label htmlFor="field-drift" className="cursor-pointer">
            <span className="flex items-center gap-2 text-label font-semibold text-ink">
              <Waves className="h-4 w-4" />
              {t("Moving background")}
            </span>
            <span className="block text-caption text-muted">
              {driftPaused
                ? t("Paused: this device is set to reduce motion.")
                : t("The colours behind the page drift, very slowly. On a phone or iPad it uses a little more battery.")}
            </span>
          </label>
          <Switch id="field-drift" checked={drift} onCheckedChange={setDrift} aria-label={t("Moving background")} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {THEMES.map(themeSwatch)}
        </div>
        <div
          className={`mt-3 flex items-center justify-between rounded-card border p-3 ${theme === "custom" ? "border-accent ring-1 ring-accent" : "border-hairline"}`}
          role="button"
          tabIndex={0}
          onClick={() => setTheme("custom")}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setTheme("custom"); } }}
        >
          <div className="cursor-pointer">
            <p className="text-label font-semibold text-ink">{t("Custom theme")}</p>
            <p className="text-caption text-muted">{t("Choose the navigation and accent color.")}</p>
          </div>
          <label className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-input border border-hairline touch:h-11 touch:w-11" style={{ backgroundColor: customThemeColor }} title={t("Choose custom theme color")}>
            <input type="color" value={customThemeColor} onChange={(event) => { setCustomThemeColor(event.target.value); setTheme("custom"); }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label={t("Choose custom theme color")} />
            <span className="sr-only">{t("Choose custom theme color")}</span>
          </label>
        </div>
      </Card>

      {/* Only once the site has a language besides English switched on (services/languages.ts). */}
      {languages && languages.length > 1 && (
        <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "65ms" }}>
          <p className="kicker">{t("Language")}</p>
          <p className="mt-1 text-label text-muted">
            {reportsOnly ? t("Lantern Forms is shown in this language. Downloads are in English.") : t("Lantern Forms is shown in this language. Forms open in it when they have it, and you can switch any form from its header.")}
          </p>
          <div className="mt-3">
            <Select
              value={language}
              onChange={(e) => changeLanguage(e.target.value)}
              options={languages.map((l) => ({ value: l.code, label: l.native === l.name ? l.native : `${l.native} (${l.name})` }))}
              disabled={preferenceStatus === "saving"}
              aria-label={t("Language")}
            />
          </div>
        </Card>
      )}

      {!reportsOnly && <>
      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "70ms" }}>
        <div className="flex min-h-4 items-center justify-between gap-3">
          <p className="kicker">{t("Default landing page")}</p>
          <p className={`text-caption ${preferenceStatus === "error" ? "text-danger" : "text-muted"}`} aria-live="polite">
            {preferenceStatus === "saving" ? t("Saving…") : preferenceStatus === "saved" ? t("Saved") : preferenceStatus === "error" ? t("Save failed") : t("Changes save automatically")}
          </p>
        </div>
        <p className="mt-1 text-label text-muted">{t("The page Lantern Forms opens on.")}</p>
        <div className="mt-3">
          <Select value={landing} onChange={(e) => changeLanding(e.target.value)} options={landingOptions} disabled={preferenceStatus === "saving"} aria-label={t("Default landing page")} />
        </div>
      </Card>

      <NotificationSettings delay="80ms" />

      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "82ms" }}>
        <p className="kicker">{t("Tutorials")}</p>
        <p className="mt-1 text-label text-muted">
          {t("The welcome tour shows you around the site. Forms can have their own tutorial too, the first time you open them.")}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => navigate("/home?tour=site")}>
            <Compass className="h-4 w-4" /> {t("Take the tour")}
          </Button>
          <Button variant="secondary" onClick={() => void showFormTutorialsAgain()} disabled={resetting}>
            <RotateCcw className="h-4 w-4" /> {t("Show form tutorials again")}
          </Button>
        </div>
      </Card>

      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "84ms" }}>
        <p className="kicker">{t("Offline")}</p>
        <SnapshotSummary className="mt-2" />
        {canAddToHomeScreen() && (
          <div className="mt-4">
            <p className="mb-3 text-label text-muted">{t("You're using Lantern Forms in a browser tab. Added to your Home Screen, it keeps offline work safer.")}</p>
            <Button variant="secondary" onClick={openHomeScreenHelp}>
              <SquarePlus className="h-4 w-4" /> {t("Add to Home Screen")}
            </Button>
          </div>
        )}
      </Card>

      <ClaudeProfileCard delay="86ms" />
      </>}

      <ViewAsCard delay="88ms" />

      {/* Phone: the button takes the full width above its explanation, because
          side by side at 402px the sentence gets two words a line. Desktop keeps
          the sentence and the button on one row. */}
      <div
        className="page-list-item-enter flex flex-col-reverse gap-3 md:flex-row md:items-center md:justify-between md:gap-4"
        style={{ animationDelay: "140ms" }}
      >
        {/* No password to change — identity is managed in Microsoft Entra ID. */}
        <p className="text-caption text-muted">
          {user?.identityProvider && user.identityProvider !== "microsoft"
            ? t("Signed in as {email} through your organisation's sign-in ({provider}), via Lantern's Microsoft Entra.", { email: user.email, provider: user.identityProvider })
            : t("Signed in as {email} with your Microsoft account.", { email: user?.email ?? "" })}{" "}
          {t("Passwords are managed by your organisation, not by Lantern Forms.")}
        </p>
        <Button variant="outlineDanger" onClick={() => logout()} className="min-h-[48px] w-full md:h-9 md:min-h-0 md:w-auto">
          <LogOut className="h-4 w-4" /> {t("Sign out")}
        </Button>
      </div>

    </Page>
  );
}

/** One theme to pick: a thumbnail of its colour field with a strip of glass and a button on it, and its name. */
function ThemeSwatch({ label, color, field, dark = false, selected, onSelect }: {
  label: string;
  color: string;
  /** The field's three colours: top left, top right, bottom. */
  field: [string, string, string];
  /** Drawn on the dark page instead of the light one. */
  dark?: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`rounded-card border p-2.5 text-left transition hover:border-strongline ${selected ? "border-accent ring-1 ring-accent" : "border-hairline"}`}
      aria-pressed={selected}
    >
      <span
        aria-hidden
        className={`mb-2 flex h-9 items-center gap-1.5 overflow-hidden rounded-input border px-1.5 ${dark ? "border-white/10" : "border-black/5"}`}
        style={{
          backgroundColor: dark ? "#0c0d0f" : "#edf2f6",
          backgroundImage: `radial-gradient(70% 120% at 0% 0%, ${field[dark ? 1 : 0]}${dark ? "2e" : "8c"}, transparent 70%), radial-gradient(60% 110% at 100% 10%, ${field[dark ? 0 : 1]}${dark ? "12" : "4d"}, transparent 70%), radial-gradient(70% 120% at 40% 120%, ${field[2]}${dark ? "00" : "66"}, transparent 70%)`,
        }}
      >
        <span className={`h-6 w-4 rounded-[3px] border ${dark ? "border-white/10 bg-[#151619]" : "border-white/80 bg-white/60"}`} />
        <span className={`h-6 flex-1 rounded-[3px] border ${dark ? "border-white/10 bg-[#18191c]" : "border-white/80 bg-white/70"}`} />
        <span className="h-3 w-6 rounded-[3px]" style={{ backgroundColor: color }} />
      </span>
      <span className="block text-label font-semibold text-ink">{label}</span>
    </button>
  );
}
