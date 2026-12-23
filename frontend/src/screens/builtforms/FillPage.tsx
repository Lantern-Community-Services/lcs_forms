import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, CircleHelp, CloudOff, Lock } from "lucide-react";
import { basicFormTour, useFormTutorial } from "@/lib/tour/formTours";
import { useAuth, useCaseManagement } from "@/lib/auth";
import { enqueueFill, hasLocalFiles, startFillQueue } from "@/lib/fillQueue";
import { FORM_DRAFT_PREFIX, isOnline } from "@/lib/offline";
import { Page } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/misc";
import { ThemedLogo } from "@/components/shell/ThemedLogo";
import { headerLinkClass } from "@/components/shell/FormTabs";
import { BUILT_FORM_HEADER_WIDTH, BuiltFormHeader } from "./FormHeader";
import { LockFormButton, useLocked } from "@/components/shell/FormLock";
import { useToast } from "@/components/ui/toast";
import { FormRenderer, AnswerList, hasStepList, type SubmitExtra } from "@/components/formkit/FormRenderer";
import { DraftChooser, readLocalDraft, useDraftPick } from "@/components/formkit/serverDrafts";
import { FillShareContext, fillApi, submitErrors, useFillForm } from "@/lib/builder";
import { ApiError, api } from "@/lib/api";
import { localizeDoc, renderTemplate, type Errors, type FormDoc, type Tr, type Values } from "@/lib/formEngine";
import { FormTextProvider, useFormLanguage } from "@/lib/languages";
import { LanguageMenu } from "@/components/formkit/LanguageSwitch";
import { useTenant } from "@/lib/queries";
import { backFrom } from "@/lib/backLink";
import type { TenantDetail } from "@/lib/types";
import { entryDeviceKind } from "@/lib/device";
import { cn, errorMessage } from "@/lib/utils";
import { lazyScreen } from "@/lib/lazyScreen";
import { t } from "@/lib/i18n";

/** A code form opened through a share link: its own page (the sandboxed frame), loaded only then. */
const SharedAppPage = lazyScreen(() => import("@/apps/SharedAppPage"), "SharedAppPage");

const newClientId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** The first resident question (never inside a repeater). */
const residentField = (doc: FormDoc) => doc.fields.find((f) => f.type === "resident");

/**
 * A form opened for one resident (?tenant=<id>, e.g. from a case manager's board): their resident question
 * answered, with its site question, and the form's own site when it asks for one.
 */
function prefillFor(doc: FormDoc, person: TenantDetail): { values: Values; siteCode: string | null } {
  const siteCode = person.site?.code ?? null;
  const values: Values = {};
  const rf = residentField(doc);
  if (rf) {
    values[rf.id] = { id: person.id, name: person.displayName, unit: person.unit ?? undefined, ...(person.program ? { program: person.program } : {}) };
    if (rf.siteField && siteCode) values[rf.siteField] = siteCode;
  }
  return { values, siteCode: doc.settings.requireSite ? siteCode : null };
}

/**
 * Filling in a built form: /f/<slug> inside the app, /p/<slug> for public
 * forms (no sign-in, no app chrome), and /s/<token> for a form shared by
 * link (SharedFormPage gives the slug and the link's token).
 */
export function FillPage({ publicView = false, slug: slugProp, shareToken }: { publicView?: boolean; slug?: string; shareToken?: string }) {
  const params = useParams();
  const slug = slugProp ?? params.slug ?? "";
  const location = useLocation();
  const { data, isLoading, error } = useFillForm(slug, shareToken);
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors | undefined>();
  /** queued: kept on this device to upload later — there's no entry id yet. */
  const [done, setDone] = useState<{ id: string | null; values: Values; queued?: boolean } | null>(null);
  const { user } = useAuth();
  const search = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const back = publicView || shareToken ? null : backFrom(search);
  // Opened for one resident: filled in for them until "Fill in another".
  const [prefillOff, setPrefillOff] = useState(false);
  const tenantId = publicView || shareToken || prefillOff ? null : search.get("tenant");
  const tenant = useTenant(tenantId ?? undefined);
  // Handed to a resident (lib/formLock.ts): only the form itself, none of the staff links.
  const locked = Boolean(useLocked()) && !publicView;
  // Uploads run from AppShell when signed in; a public form has no shell.
  useEffect(() => {
    if (publicView) startFillQueue(undefined);
  }, [publicView]);
  const [clientId, setClientId] = useState(newClientId);
  const [round, setRound] = useState(0);
  // Unsent answers are kept on the device only for the signed-in person filling in their own form:
  // never signed out (/p/), by share link, or while the form is handed to a resident (locked), where
  // the next person to open it could be anyone. Removed at sign-out and when someone else signs in (lib/offline.ts).
  const draftKey = user && !publicView && !shareToken && !locked ? `${FORM_DRAFT_PREFIX}${user.id}:${slug}` : undefined;
  // They're also kept in the person's account, to carry on with on any device (serverDrafts.tsx):
  // a published form filled in signed in, never one open to the public or by link (the server checks too).
  // For now only while case management is on (Admin → Settings), with the rest of the PlanStreet work:
  // otherwise they stay on the device, as before.
  const caseManagement = useCaseManagement();
  const accessMode = data?.doc.settings.access?.mode ?? "signed_in";
  const inAccount = Boolean(caseManagement && draftKey && data && !data.form.isDraft && !data.closed && data.doc.settings.saveDrafts !== false && accessMode !== "public" && accessMode !== "link");
  const drafts = useDraftPick({ slug, draftKey, doc: data?.doc, formVersion: data?.form.version ?? null, enabled: inAccount && !done, round });

  // The language it's shown in: ?lang=, what was picked on it in this tab, the person's Profile, or (signed
  // out) the browser's — when the form has it. Answers are kept by question and choice, so switching midway
  // keeps them, and the entry reads the same to staff whatever language it was filled in.
  const language = useFormLanguage(slug, data?.languages, { url: search.get("lang"), profile: user?.language, signedIn: Boolean(user) && !publicView });
  const shownDoc = useMemo(() => (data ? localizeDoc(data.doc, language.lang) : null), [data, language.lang]);
  // The form's own words (Show me how, Fill in another…) follow the form's language; the page around it follows the site's (t).
  const ft = language.tr;

  // The form's tutorial (its "tutorial"): the first time someone opens it, and from "Show me how".
  const values = useRef<Values>({});
  const tutorial = useFormTutorial({
    formId: data?.form.id ?? null,
    tutorial: shownDoc?.tutorial,
    ready: Boolean(data) && !done && !data?.closed && drafts.state.phase === "ready",
    scope: (p) => p === `/f/${slug}` || p === `/p/${slug}`,
    build: (record) =>
      // In the language the form is shown in (localizeDoc: its translation's tutorial words).
      data && shownDoc?.tutorial
        ? basicFormTour({ formId: data.form.id, title: shownDoc.title, tutorial: shownDoc.tutorial, roleKey: user?.roleKey ?? "", userName: user?.name, values: () => values.current, record })
        : null,
  });

  const Shell = publicView ? PublicShell : InAppShell;

  if (isLoading || (tenantId && tenant.isLoading)) return <Shell><LoadingState /></Shell>;
  if (error || !data) {
    if (error instanceof ApiError && error.status === 401 && !publicView) {
      return <Navigate to={`/signin?returnTo=${encodeURIComponent(location.pathname)}`} replace />;
    }
    return (
      <Shell>
        <Card className="p-8 text-center">
          <Lock className="mx-auto h-8 w-8 text-muted" />
          <p className="mt-3 font-heading text-lead font-extrabold text-ink">{errorMessage(error, t("This form isn't available."))}</p>
          {error instanceof ApiError && error.status === 401 && <Link to={`/signin?returnTo=${encodeURIComponent(`/f/${slug}`)}`} className="mt-3 inline-block font-semibold text-accent">{t("Sign in")}</Link>}
        </Card>
      </Shell>
    );
  }

  const { form } = data;
  const doc = shownDoc ?? data.doc;
  const prefill = tenantId && tenant.data ? prefillFor(doc, tenant.data) : null;
  // A form opened for a resident never opens with this device's unfinished answers about someone else.
  let start = drafts.state.phase === "ready" ? drafts.state.start : undefined;
  if (prefill && start === undefined && draftKey) {
    const local = readLocalDraft(draftKey);
    const rf = residentField(doc);
    const theirs = rf ? (local?.values[rf.id] as { id?: string } | undefined)?.id : undefined;
    if (local && theirs !== tenantId) start = null;
  }

  const clearDraft = () => {
    if (!draftKey) return;
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* ignore */
    }
  };

  /** No connection: keep it on the device; lib/fillQueue.ts uploads it later. */
  async function saveOnDevice(values: Values, extra: SubmitExtra) {
    try {
      await enqueueFill({ clientId, slug, title: doc.title, userId: publicView ? null : (user?.id ?? null), values, siteCode: extra.siteCode, codeErrors: extra.codeErrors, formVersion: form.version, deviceKind: entryDeviceKind(), fillSeconds: extra.fillSeconds, language: language.lang, shareToken: shareToken ?? null, draftId: extra.draftId });
    } catch {
      toast(t("No connection, and this device couldn't keep the entry. Try again once the internet is back."), "error");
      return;
    }
    clearDraft();
    setDone({ id: null, values, queued: true });
    window.scrollTo({ top: 0 });
  }

  async function submit(values: Values, extra: SubmitExtra) {
    setSubmitting(true);
    setServerErrors(undefined);
    // Honeypot filled: a bot. Never queued; the server deals with it.
    const canQueue = !extra.honeypot;
    try {
      // A file attached offline is only on the device, so the queue (which uploads it first) has to send this.
      if (canQueue && (!isOnline() || hasLocalFiles(values))) return await saveOnDevice(values, extra);
      const res = await fillApi.submit(slug, { values, siteCode: extra.siteCode, clientId, codeErrors: extra.codeErrors, formVersion: form.version, deviceKind: entryDeviceKind(), fillSeconds: extra.fillSeconds, language: language.lang, website_hp: extra.honeypot || undefined, ...(shareToken ? { shareToken } : {}), ...(extra.draftId ? { draftId: extra.draftId } : {}) });
      clearDraft();
      const conf = doc.settings.confirmation;
      if (conf?.type === "redirect" && conf.url) {
        window.location.assign(renderTemplate(conf.url, { values: res.values, doc, user: data!.user, entry: { id: res.id } }));
        return;
      }
      setDone({ id: res.id, values: res.values ?? values });
      window.scrollTo({ top: 0 });
    } catch (e) {
      // The connection dropped (or the server is down) mid-send. The clientId
      // makes it safe even if the server did save it.
      if (canQueue && (!(e instanceof ApiError) || e.status >= 500)) return await saveOnDevice(values, extra);
      const errs = submitErrors(e);
      if (Object.keys(errs).length) setServerErrors(errs);
      toast(errorMessage(e, t("Couldn't save your answers. Try again.")), "error");
    } finally {
      setSubmitting(false);
    }
  }

  function another() {
    setPrefillOff(true);
    setDone(null);
    setClientId(newClientId());
    setRound((r) => r + 1);
  }

  const helpButton = tutorial.available && !done && (
    <button type="button" data-tour="form-help" onClick={tutorial.start} className={headerLinkClass} title={ft("Show me how")}>
      <CircleHelp className="h-3.5 w-3.5" /> <span className={publicView ? undefined : "hidden sm:inline"}>{ft("Show me how")}</span>
    </button>
  );
  // The form in another language: a menu in the header (each language in its own words).
  const languageSwitch = language.multiple && <LanguageMenu languages={language.languages} lang={language.lang} onChange={language.setLang} t={ft} />;
  // The form itself is on screen (not the confirmation, a closed notice or the list of saved drafts): it lays out its own sheet.
  const filling = !done && !data.closed && drafts.state.phase !== "checking" && drafts.state.phase !== "choose";
  // A form with a step list beside it gets a wider sheet.
  const wide = filling && hasStepList(doc);
  const content = (
    <>
      {publicView && (helpButton || languageSwitch) && <div className="mb-3 flex justify-end gap-4">{languageSwitch}{helpButton}</div>}
      {back && !locked && !done && (
        <Link to={back.to} className="mb-3 inline-flex min-h-[40px] items-center gap-1.5 text-label font-semibold text-accent hover:underline">
          <ArrowLeft className="h-4 w-4" /> {back.label}
        </Link>
      )}
      {tenantId && tenant.isError && !done && (
        <p className="mb-3 rounded-input border border-status-amberDot/40 bg-status-amberBg px-3 py-2 text-label text-ink">{t("Couldn't fill in the resident. Pick them below.")}</p>
      )}

      {/* The sheet: its heading, then the form (a step list beside it when it has steps), its buttons along the foot. */}
      <Card className="glass-form-sheet">
        {/* In the app the page's own header names the form, so the sheet's heading is just its description. */}
        <div data-tour="form-title" className={cn("glass-form-head", !publicView && !(doc.description && !done) && "hidden")}>
          <h1 className={cn("font-heading text-title font-extrabold leading-tight text-ink", !publicView && "sr-only md:hidden")}>{doc.title}</h1>
          {doc.description && !done && <div className={cn("prose-form text-body text-muted", publicView && "mt-2")} dangerouslySetInnerHTML={{ __html: doc.description }} />}
        </div>
        <div className={cn(!filling && "glass-form-pad")}>
          {done ? (
            <Confirmation data={data} doc={doc} ft={ft} translated={language.lang !== language.own} values={done.values} entryId={done.id} queued={done.queued} onAnother={another} slug={slug} locked={locked} back={back} />
          ) : data.closed ? (
            <div className="rounded-input border border-hairline bg-subtle px-4 py-6 text-center text-body text-ink">{data.closed}</div>
          ) : drafts.state.phase === "checking" ? (
            <LoadingState label={t("Looking for unfinished answers…")} />
          ) : drafts.state.phase === "choose" ? (
            <DraftChooser
              choices={drafts.state.choices}
              opening={drafts.opening}
              onResume={async (c) => {
                if (!(await drafts.resume(c))) toast(t("Couldn't open those answers. Check the connection and try again."), "error");
              }}
              onStartNew={drafts.startNew}
              onDiscard={drafts.discard}
            />
          ) : (
            <FillShareContext.Provider value={shareToken ?? null}>
              {data.share && <p className="glass-form-note border-b border-hairline text-label text-muted">{t("Shared with you by {name} at Lantern Community Services.", { name: data.share.sharedBy })}</p>}
              <FormRenderer
                key={round}
                sheet
                doc={doc}
                slug={slug}
                user={data.user}
                draftKey={draftKey}
                draftAccount={inAccount ? { slug, formVersion: form.version } : null}
                startDraft={start}
                resumedDraft={drafts.state.resumed}
                onSubmit={submit}
                submitting={submitting}
                serverErrors={serverErrors}
                onValuesChange={(v) => (values.current = v)}
                initial={prefill?.values}
                initialSiteCode={prefill?.siteCode}
              />
            </FillShareContext.Provider>
          )}
        </div>
      </Card>
    </>
  );

  // The form's words around its questions in the language it's shown in, laid out its way (right to left for Arabic).
  const shown = (
    <FormTextProvider value={ft}>
      <div lang={language.lang} dir={language.dir}>{content}</div>
    </FormTextProvider>
  );
  // In the app the form sits under its tabs (Form, Entries, Notifications), like a code form.
  if (publicView) return <PublicShell wide={wide}>{shown}</PublicShell>;
  return (
    <>
      <BuiltFormHeader slug={slug} title={doc.title} actions={<>{languageSwitch}{helpButton}{!locked && <LockFormButton base={`/f/${slug}`} title={data.doc.title} />}</>} />
      {/* The form keeps a readable width, centered under the title and tabs (as a code form's narrower page is). */}
      <Page className={BUILT_FORM_HEADER_WIDTH}><div className={cn("w-full", wide ? "max-w-[1020px]" : "max-w-[820px]")}>{shown}</div></Page>
    </>
  );
}

function Confirmation({ data, doc, ft, translated, values, entryId, queued, onAnother, slug, locked, back }: { data: NonNullable<ReturnType<typeof useFillForm>["data"]>; /** The form in the language it was filled in. */ doc: FormDoc; /** The form's own words, in that language. */ ft: Tr; translated: boolean; values: Values; entryId: string | null; queued?: boolean; onAnother: () => void; slug: string; locked: boolean; back: { to: string; label: string } | null }) {
  const conf = doc.settings.confirmation;
  const fallback = translated ? `<p>${ft("Your answers were sent.")}</p>` : "<p>Thanks — your response has been saved.</p>";
  const html = useMemo(
    () => renderTemplate(conf?.message || fallback, { values, doc, user: data.user, entry: { id: entryId ?? "" }, html: true }),
    [conf?.message, fallback, values, doc, data.user, entryId]
  );
  return (
    <div>
      {queued ? (
        // The form's own message can promise things (an email, a reference
        // number) that only happen once the server has it, so it isn't shown.
        <div className="flex items-start gap-3 rounded-card border border-status-amberDot/40 bg-status-amberBg p-4">
          <CloudOff className="mt-0.5 h-6 w-6 shrink-0 text-status-amberText" />
          {translated ? (
            <p className="text-body-lg font-semibold text-ink">{ft("Saved on this device. It will be sent when you're back online.")}</p>
          ) : (
            <div className="text-body-lg text-ink">
              <p className="font-semibold">{t("Saved on this device.")}</p>
              <p className="mt-1 text-muted">{t("There's no connection right now. It uploads by itself as soon as the internet is back. You can fill in another or leave this screen.")}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-card border border-status-greenDot/40 bg-status-greenBg p-4">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-status-greenText" />
          <div className="prose-form text-body-lg text-ink" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      )}
      {conf?.showSummary && (
        <div className="mt-5">
          <p className="kicker mb-1">{t("Your answers")}</p>
          <AnswerList doc={doc} values={values} />
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        {back && !locked && <Link to={back.to}><Button><ArrowLeft className="h-4 w-4" /> {back.label}</Button></Link>}
        <Button variant="secondary" onClick={onAnother}>{ft("Fill in another")}</Button>
        {data.canReadEntries && entryId && !locked && <Link to={`/f/${slug}/entries/${entryId}`}><Button variant="ghost">{t("View this entry")}</Button></Link>}
      </div>
    </div>
  );
}

function InAppShell({ children }: { children: React.ReactNode }) {
  return <Page className={BUILT_FORM_HEADER_WIDTH}><div className="w-full max-w-[820px]">{children}</div></Page>;
}

/** Public forms: no sidebar, no sign-in — just the Lantern logo and the form. */
export function PublicShell({ children, wide = false }: { children: React.ReactNode; /** Room for a step list beside the form. */ wide?: boolean }) {
  return (
    <div className="app-height overflow-y-auto scroll-thin">
      <div className={cn("mx-auto px-4 py-6 md:py-10", wide ? "max-w-[1020px]" : "max-w-[780px]")}>
        <div className="mb-5 flex h-10 justify-center [&_svg]:h-10 [&_svg]:w-auto"><ThemedLogo /></div>
        {children}
        <p className="mt-6 text-center text-micro text-muted">Lantern Community Services</p>
      </div>
    </div>
  );
}

/**
 * /s/<token>: a form shared by an employee's own link. Finds the form the link
 * opens, then shows it like a public form, with the link going along with the
 * entry. A link that's turned off or past its date says so, and nothing else.
 */
export function SharedFormPage() {
  const { token = "" } = useParams();
  const { data, error, isLoading } = useQuery({
    queryKey: ["share-link", token],
    queryFn: () => api.get<{ slug: string; title: string; kind: "basic" | "code"; sharedBy: string; expiresAt: string | null }>(`/f/share/${encodeURIComponent(token)}`),
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (isLoading) return <PublicShell><LoadingState /></PublicShell>;
  if (error || !data) {
    return (
      <PublicShell>
        <Card className="p-8 text-center">
          <Lock className="mx-auto h-8 w-8 text-muted" />
          <p className="mt-3 font-heading text-lead font-extrabold text-ink">{errorMessage(error, t("This link doesn't work any more."))}</p>
        </Card>
      </PublicShell>
    );
  }
  if (data.kind === "code") return <Suspense fallback={<PublicShell><LoadingState /></PublicShell>}><SharedAppPage token={token} /></Suspense>;
  return <FillPage publicView slug={data.slug} shareToken={token} />;
}
