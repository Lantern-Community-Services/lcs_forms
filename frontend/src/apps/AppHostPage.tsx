import { Suspense, useEffect, useState } from "react";
import { setNavMode } from "@/lib/shellNav";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FormTabsHeader, headerLinkClass } from "@/components/shell/FormTabs";
import { Bell, CircleHelp, CloudOff, Code2, QrCode, RefreshCw } from "lucide-react";
import { codeFormTour, useFormTutorial } from "@/lib/tour/formTours";
import { setFrameTutorialStarter } from "@/lib/tour/frameBridge";
import { LoadingState, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { ApiError } from "@/lib/api";
import { useDeviceKind } from "@/lib/device";
import { setAppFocus, useAppFocus } from "@/lib/appFocus";
import { useAuth } from "@/lib/auth";
import { lazyScreen } from "@/lib/lazyScreen";
import { cn, errorMessage } from "@/lib/utils";
import { backFrom } from "@/lib/backLink";
import { AppFrame, type ConsoleLine } from "./AppFrame";
import { useAppRuntime, type PageWidth } from "./api";
import { LockFormButton, useLocked } from "@/components/shell/FormLock";
import { onQueueChange, queueStatus, type QueueStatus } from "./queue";
import { formWordsFor, tutorialIn, useFormLanguage } from "@/lib/languages";
import { LanguageMenu } from "@/components/formkit/LanguageSwitch";
import { t } from "@/lib/i18n";

/**
 * The form's Notifications tab: its routing (who's told about what), for
 * Admins. The editor is Admin's own, loaded only when the tab is opened, so
 * staff never download it. Page ids in form.json can't start with "_", so
 * this one never meets a form's own page.
 */
const ROUTING_PAGE = "_notifications";
const RoutingEditor = lazyScreen(() => import("@/screens/admin/Routing"), "RoutingEditor");

/** A code form: its tabs across the top, the current page in a sandboxed frame below. */
export function AppHostPage() {
  const { slug = "", page } = useParams();
  const { can, user } = useAuth();
  // Handed to a resident (lib/formLock.ts): only the page they're on — no other tabs, Notifications or Edit.
  const locked = Boolean(useLocked());
  const canRoute = can("forms.manage") && !locked;
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  // The code editor is desktop only, so no way into it elsewhere.
  const device = useDeviceKind();
  const desktop = device === "desktop";
  const canOpenEditor = desktop;
  // A multi-step report asked for the whole screen (SDK app.focus): on a phone or tablet the
  // tabs go (the shell hides the dock). Leaving the page, or the form, gives them back.
  const fullScreen = useAppFocus() && !desktop;
  useEffect(() => () => setAppFocus(false), [slug, page]);
  // ?draft=1: the unsaved-to-live draft, for developers — what the code editor's device previews load.
  const draft = search.get("draft") === "1";
  const { data: runtime, isLoading, error } = useAppRuntime(slug, draft);
  // The page's sidebar preference (form.json "nav"), for as long as it's open.
  const navPref = runtime?.pages.find((p) => p.id === page)?.nav ?? null;
  useEffect(() => {
    setNavMode(navPref);
    return () => setNavMode(null);
  }, [navPref]);

  // form.json "languages": the switch in the header, and the language handed to the page (useLanguage in @lcs/sdk).
  const language = useFormLanguage(slug, runtime?.languages, { url: search.get("lang"), profile: user?.language, signedIn: true });
  // Its title, tab names and tutorial in that language too (the form's lang/<code>.json).
  const ft = formWordsFor(runtime?.strings, language.lang, language.own);
  // The form's tutorial (form.json "tutorial"): the first time someone opens it, from "Show me how",
  // and from the page itself (tutorial.start() in @lcs/sdk). A draft's only runs on request, unrecorded.
  const tutorial = useFormTutorial({
    formId: runtime?.form.id ?? null,
    tutorial: runtime?.tutorial,
    ready: Boolean(runtime),
    preview: draft,
    scope: (p) => p === `/apps/${slug}` || p.startsWith(`/apps/${slug}/`),
    build: (record) =>
      runtime?.tutorial
        ? codeFormTour({
            formId: runtime.form.id,
            slug,
            title: ft(runtime.form.title),
            draft,
            pages: runtime.pages,
            tutorial: tutorialIn(runtime.tutorial, ft),
            roleKey: runtime.user.roleKey,
            userName: runtime.user.name,
            record,
          })
        : null,
  });
  const startTutorial = tutorial.start;
  useEffect(() => setFrameTutorialStarter(startTutorial), [startTutorial]);

  if (isLoading) return <LoadingState />;
  if (error || !runtime) {
    // Back to the same tab and its parameters after signing in (an emailed report link opens on its dates).
    if (error instanceof ApiError && error.status === 401) return <Navigate to={`/signin?returnTo=${encodeURIComponent(`/apps/${slug}${page ? `/${page}` : ""}${search.toString() ? `?${search}` : ""}`)}`} replace />;
    return (
      <div className="p-6">
        <Card><EmptyState title={errorMessage(error, t("This form isn't available."))} /></Card>
      </div>
    );
  }
  const visible = runtime.pages.filter((p) => !p.hidden);
  const onRouting = canRoute && page === ROUTING_PAGE;
  const current = runtime.pages.find((p) => p.id === page) ?? visible[0] ?? runtime.pages[0];
  if (!current) return <div className="p-6"><Card><EmptyState title={t("There's nothing here you can open.")} /></Card></div>;
  if (!onRouting && (!page || page !== current.id)) return <Navigate to={`/apps/${slug}/${current.id}${search.toString() ? `?${search}` : ""}`} replace />;

  // Opened from another screen (?back=, e.g. an entry from a resident's profile): a way back there, kept
  // while the person moves around the form, and never handed to the form's page as one of its params.
  const back = locked ? null : backFrom(search);
  const { draft: _draft, back: _back, backLabel: _backLabel, lang: _lang, ...params } = Object.fromEntries(search.entries());
  const withDraft = (prm: Record<string, string>) => {
    const q = new URLSearchParams(prm);
    if (draft) q.set("draft", "1");
    if (back) {
      q.set("back", search.get("back")!);
      if (search.get("backLabel")) q.set("backLabel", search.get("backLabel")!);
    }
    const s = q.toString();
    return s ? `?${s}` : "";
  };
  // Inside the editor's device preview: send the page's console to the editor.
  // On a desktop the page sits in a centered column (form.json "width"). The title and tabs keep one
  // width for the whole form, its widest page's, so switching tabs never moves them.
  const width = onRouting ? "wide" : desktop ? (current.width ?? "tablet") : "full";
  const headerWidth = desktop ? widestHeader(runtime.pages.map((p) => p.width ?? "tablet")) : "full";
  // The glass sheet around the page: on a computer or tablet, unless the page has asked for the whole screen.
  const sheet = !fullScreen && device !== "phone";
  const relay = draft && window.parent !== window
    ? (line: ConsoleLine) => window.parent.postMessage({ lcsConsole: line }, window.location.origin)
    : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {!fullScreen && <FormTabsHeader
        title={ft(runtime.form.title)}
        className={HEADER_WIDTH[headerWidth]}
        back={back}
        showTabs={!locked && (visible.length > 1 || canRoute)}
        tabs={[
          ...visible.map((p) => ({ to: `/apps/${slug}/${p.id}${withDraft({})}`, label: ft(p.label), tour: `app-tab-${p.id}` })),
          ...(canRoute
            // On a phone the bell alone: with the word, a form's fifth tab ran off the screen at "Notificat…".
            ? [{ to: `/apps/${slug}/${ROUTING_PAGE}${withDraft({})}`, title: t("Who this form tells, and when (Admins only)"), label: <><Bell className="h-3.5 w-3.5" /> <span className="max-md:sr-only">{t("Notifications")}</span></> }]
            : []),
        ]}
        actions={
          <>
            {draft && <span className="rounded-pill bg-status-violetBg px-2 py-0.5 text-micro font-bold text-status-violetText">{t("Draft")}</span>}
            <QueueBadge slug={slug} />
            {language.multiple && <LanguageMenu languages={language.languages} lang={language.lang} onChange={language.setLang} t={language.tr} />}
            {tutorial.available && (
              <button type="button" data-tour="app-help" onClick={() => tutorial.start()} className={headerLinkClass} title={t("Show me how this form works")}>
                <CircleHelp className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{t("Show me how")}</span>
              </button>
            )}
            {runtime.shareable && !locked && (
              <Link to={`/f/${slug}/share`} className={headerLinkClass} title={t("Your link and QR code: people without an account can fill this form in")}>
                <QrCode className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{t("Share link")}</span>
              </Link>
            )}
            {!draft && !locked && <LockFormButton base={`/apps/${slug}`} title={ft(runtime.form.title)} />}
            {runtime.canEdit && canOpenEditor && !locked && (
              <Link to={`/admin/apps/${runtime.form.id}`} className={headerLinkClass} title={t("Edit this code form")}>
                <Code2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{t("Edit")}</span>
              </Link>
            )}
          </>
        }
      />}
      {onRouting ? (
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          <Suspense fallback={<LoadingState />}>
            <RoutingEditor formId={runtime.form.id} inForm />
          </Suspense>
        </div>
      ) : (
      /* The form's page is one glass sheet under its title and tabs, as wide as they are, so the sheet's edge
         lines up with the title at every window width. A phone has no room for the sheet's gutters: there the
         page sits straight on the colour field. Full screen, the frame still clears the status bar and the home
         indicator: a frame can't read the safe areas itself, so the host pads them here. */
      <div
        className={cn("mx-auto flex min-h-0 w-full flex-1 flex-col", HEADER_WIDTH[headerWidth], sheet && (desktop ? "px-7 pb-5" : "px-3 pb-1 md:px-7"))}
        style={fullScreen ? { paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)" } : undefined}
      >
        <div className={cn("min-h-0 flex-1", sheet && "glass-frame-sheet")}>
        <div className="h-full w-full">
        <AppFrame
          runtime={runtime}
          slug={slug}
          draft={draft}
          page={current.id}
          column={sheet && width !== headerWidth ? width : undefined}
          params={params}
          onNavigate={(p, prm) => navigate(`/apps/${slug}/${p}${withDraft(prm)}`)}
          onSetParams={(prm) => setSearch(new URLSearchParams(withDraft(prm).slice(1)), { replace: true })}
          onFocus={(on) => setAppFocus(on && !desktop)}
          onConsole={relay}
          lang={language.lang}
          onLanguage={language.setLang}
        />
        </div>
        </div>
      </div>
      )}
    </div>
  );
}

// The sheet is as wide as the title and tabs row (less its 28px gutters). A page narrower than the form's
// widest still gets the whole sheet as its frame, so its dialogs' backdrops, full-screen layers and fixed
// foot bars reach the sheet's edges; its content sits in a centred column inside the frame (AppFrame `column`).
// A full page spans the window, so its title and tabs do too, lined up with its left edge (phones and iPads,
// always full, get the same: on a 12.9" iPad held sideways they no longer stop short at 1240px).
const HEADER_WIDTH: Record<PageWidth, string> = { narrow: "max-w-[816px]", tablet: "max-w-[1080px]", wide: "max-w-[1296px]", full: "" };
/** Narrowest to widest header. */
const HEADER_ORDER: PageWidth[] = ["narrow", "tablet", "wide", "full"];
const widestHeader = (widths: PageWidth[]) => widths.reduce((a, b) => (HEADER_ORDER.indexOf(b) > HEADER_ORDER.indexOf(a) ? b : a), "narrow" as PageWidth);

/** Entries waiting on this device, or refused by the server. */
export function QueueBadge({ slug }: { slug: string }) {
  const [s, setS] = useState<QueueStatus | null>(null);
  useEffect(() => {
    const load = () => void queueStatus(slug).then(setS).catch(() => undefined);
    load();
    const off = onQueueChange(load);
    window.addEventListener("online", load);
    window.addEventListener("offline", load);
    return () => {
      off();
      window.removeEventListener("online", load);
      window.removeEventListener("offline", load);
    };
  }, [slug]);
  if (!s || (!s.pending && !s.failed.length && s.online)) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-micro font-semibold", s.failed.length ? "bg-status-redBg text-status-redText" : "bg-status-amberBg text-status-amberText")}>
      {s.online ? <RefreshCw className={cn("h-3 w-3", s.syncing && "animate-spin")} /> : <CloudOff className="h-3 w-3" />}
      {s.failed.length ? t("{n} not saved", { n: s.failed.length }) : s.pending ? t("{n} waiting to upload", { n: s.pending }) : t("Offline")}
    </span>
  );
}
