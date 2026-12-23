import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Bell, PencilRuler, QrCode } from "lucide-react";
import { FormTabsHeader, headerLinkClass, type FormTab } from "@/components/shell/FormTabs";
import { useLocked } from "@/components/shell/FormLock";
import { useAuth } from "@/lib/auth";
import { useFillForm } from "@/lib/builder";
import { useDeviceKind } from "@/lib/device";
import { t, tc } from "@/lib/i18n";

/**
 * Every basic-form tab lines up at this width, whichever tab is open: the same as Page's own
 * default, so the title, the tabs and Entries share one edge; the narrower form card sits centered under them.
 */
export const BUILT_FORM_HEADER_WIDTH = "max-w-[1240px]";

/**
 * A basic form's title and tabs (Form, Entries, Notifications), the same bar
 * code forms have (apps/AppHostPage.tsx). What the person may open comes from
 * the form itself (/api/f/<slug>, cached with the fill page); `fallback` covers
 * a page that knows the form when that can't be read (entries someone may see
 * on a form they can't fill in).
 */
export function BuiltFormHeader({
  slug,
  actions,
  fallback,
  title: shownTitle,
}: {
  slug: string;
  /** The form's title in the language it's shown in (the fill page's language switch). */
  title?: string;
  /** Extra links before the usual ones (the fill page's "Show me how" and "Hide nav bar"; a basic form locks to its own page only). */
  actions?: ReactNode;
  fallback?: { title: string; id: string; isAdmin: boolean; canReadEntries: boolean };
}) {
  const { data } = useFillForm(slug);
  const { can } = useAuth();
  const locked = Boolean(useLocked());
  const desktop = useDeviceKind() === "desktop";

  // On the fill page, the title in the form's own language; elsewhere (Entries…) the site's (tc).
  const title = shownTitle || tc(data?.doc.title ?? data?.form.title ?? fallback?.title ?? "");
  const formId = data?.form.id ?? fallback?.id;
  const isAdmin = (data?.isAdmin ?? fallback?.isAdmin ?? false) && can("forms.manage");
  const canReadEntries = data?.canReadEntries ?? fallback?.canReadEntries ?? false;
  const shareable = data?.doc.settings.access?.mode === "link" && Boolean(data.user);
  const status = data?.form.isDraft ? t("Draft") : data && data.form.status !== "published" ? (data.form.status === "closed" ? t("Closed") : data.form.status === "archived" ? t("Archived") : t("Draft")) : null;

  const tabs: FormTab[] = [
    { to: `/f/${slug}`, end: true, label: t("Form"), tour: "form-tab" },
    ...(canReadEntries ? [{ to: `/f/${slug}/entries`, label: data?.entriesReach && data.entriesReach !== "all" ? t("Your entries") : t("Entries"), tour: "form-entries" }] : []),
    ...(isAdmin ? [{ to: `/f/${slug}/notifications`, title: t("Who this form tells, and when (Admins only)"), label: <><Bell className="h-3.5 w-3.5" /> {t("Notifications")}</> }] : []),
  ];

  return (
    <FormTabsHeader
      title={title}
      className={BUILT_FORM_HEADER_WIDTH}
      showTabs={!locked && tabs.length > 1}
      tabs={tabs}
      actions={
        <>
          {status && <span className="rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-bold text-status-amberText">{status}</span>}
          {actions}
          {shareable && !locked && (
            <Link to={`/f/${slug}/share`} className={headerLinkClass} title={t("Your link and QR code: people without an account can fill this form in")}>
              <QrCode className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{t("Share link")}</span>
            </Link>
          )}
          {isAdmin && desktop && formId && !locked && (
            <Link to={`/admin/builder/${formId}`} className={headerLinkClass} title={t("Edit this form in the form builder")}>
              <PencilRuler className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{t("Edit")}</span>
            </Link>
          )}
        </>
      }
    />
  );
}
