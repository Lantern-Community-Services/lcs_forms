import { MAX_UPLOAD_BYTES, shrinkPhotoFile } from "@/lib/upload";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, CloudOff, Loader2, Paperclip, PenLine, Plus, Search, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SignaturePad, type SignaturePadHandle } from "@/components/attendance/SignaturePad";
import { CodeBlockFrame } from "./CodeBlockFrame";
import { LocatedSiteSelect } from "./LocatedSiteSelect";
import { draftStatusText, readLocalDraft, startFromLocal, useDraftKeeper, type StartDraft } from "./serverDrafts";
import { useSites, useTenants } from "@/lib/queries";
import { FillShareContext, fillApi } from "@/lib/builder";
import { ApiError, api } from "@/lib/api";
import { isLocalFile, saveLocalFile } from "@/lib/fillQueue";
import { isOnline } from "@/lib/offline";
import { cn, errorMessage } from "@/lib/utils";
import { useCaseManagement } from "@/lib/auth";
import {
  ADDRESS_PARTS, DEFAULT_ADDRESS_PARTS, DEFAULT_NAME_PARTS, NAME_PARTS, applyCalculations, formatValue, initialValues, isEmptyValue, isInputField,
  pagesOf, parseFill, renderTemplate, resolveDate, signOffFieldIds, validateValues, visibleFieldIds,
  type Errors, type Field, type FormDoc, type PageInfo, type Values,
} from "@/lib/formEngine";

/** A one-page form gets a list of its sections beside it once it has this many. */
const MIN_SECTIONS = 3;

const pageLabel = (p: PageInfo, i: number) => p.pageField?.label || (i === 0 ? "Start" : `Page ${i + 1}`);

/**
 * Whether a form shows a step list beside its sheet: more than one page (unless
 * its progress is switched off), or one page with three or more sections. The
 * fill page asks so it can give the sheet room for the list. (Questions shown
 * only for some answers aren't worked out here; the renderer does that.)
 */
export function hasStepList(doc: FormDoc): boolean {
  const pages = pagesOf(doc);
  if (pages.length > 1) return doc.settings.progressBar !== false;
  return doc.fields.filter((f) => f.type === "section" && f.label).length >= MIN_SECTIONS;
}

export interface RendererUser {
  name: string;
  email: string;
}

export interface SubmitExtra {
  siteCode: string | null;
  codeErrors: Record<string, string>;
  honeypot: string;
  /** Seconds from the first answer to submitting (kept with a saved draft), or null when nothing was touched. */
  fillSeconds: number | null;
  /** The draft in the person's account these answers were kept as (serverDrafts.tsx): the server removes it once they're filed. */
  draftId: string | null;
}

/**
 * Draws any lcs-form document. The same component fills in a form, previews it
 * in the builder, and edits an entry — so what an admin builds is exactly what
 * staff see. Rules, calculations and validation come from the shared engine;
 * the server re-checks all of it on submit.
 */
export function FormRenderer({
  doc,
  slug,
  mode = "fill",
  initial,
  user,
  onSubmit,
  submitting,
  serverErrors,
  draftKey,
  draftAccount,
  startDraft,
  resumedDraft,
  disabled,
  submitLabel,
  onValuesChange,
  initialSiteCode,
  showAdminOnly,
  sheet = false,
}: {
  /**
   * Laid out as the fill page's sheet: a step list down the side (the pages, or
   * a one-page form's sections) and the buttons in a bar along the foot. The
   * caller's card supplies the sheet itself, without padding (`glass-form-sheet`).
   */
  sheet?: boolean;
  doc: FormDoc;
  /** Needed for file uploads; without it (builder preview) uploads are simulated. */
  slug?: string;
  mode?: "fill" | "preview" | "edit";
  /** Admin-only questions too. Default: when editing ("edit"), which an Admin does — staff adding to an entry later pass false. */
  showAdminOnly?: boolean;
  initial?: Values;
  user: RendererUser | null;
  onSubmit?: (values: Values, extra: SubmitExtra) => void;
  submitting?: boolean;
  serverErrors?: Errors;
  /** localStorage key to keep unfinished answers under. */
  draftKey?: string;
  /**
   * Also keep them in the person's account, to carry on with on another device
   * (serverDrafts.tsx): the form's slug and the version shown. Needs draftKey.
   */
  draftAccount?: { slug: string; formVersion: number | null } | null;
  /** The draft picked as the form opened (serverDrafts.tsx useDraftPick); null: a new one; left out: this device's copy, if any. */
  startDraft?: StartDraft | null;
  /** startDraft was picked from the list (the device's slot becomes that draft). */
  resumedDraft?: boolean;
  disabled?: boolean;
  submitLabel?: string;
  onValuesChange?: (values: Values) => void;
  /** The form's own site (settings.requireSite) to start with, when the form is opened for a resident (FillPage ?tenant=). */
  initialSiteCode?: string | null;
}) {
  const saveDrafts = mode === "fill" && doc.settings.saveDrafts !== false && Boolean(draftKey);
  const fresh = () => ({ ...initialValues(doc, { user }), ...(initial ?? {}) });
  // What it opens with: the draft picked, or else this device's copy. A copy of only
  // auto-filled answers (no startedAt) isn't "unfinished answers" (lib: readLocalDraft).
  const [opened] = useState<StartDraft | null>(() => {
    if (!saveDrafts) return null;
    if (startDraft !== undefined) return startDraft;
    const local = readLocalDraft(draftKey);
    return local ? startFromLocal(local) : null;
  });
  const [values, setValues] = useState<Values>(() => opened?.values ?? fresh());
  // When the person first answered something: the start of the entry's time to fill (backend forms/fillMeta.ts).
  const startedAt = useRef<number | null>(opened?.startedAt ?? null);
  const touched = () => {
    startedAt.current ??= Date.now();
  };
  // Restored on its own (not picked from the list of saved drafts): say so, with a way out.
  const [restored, setRestored] = useState(() => Boolean(opened) && startDraft === undefined);
  const keeper = useDraftKeeper({ draftKey: saveDrafts ? draftKey : undefined, account: saveDrafts ? draftAccount ?? null : null, doc, start: opened, resumed: Boolean(resumedDraft) });
  const [siteCode, setSiteCode] = useState<string | null>(opened?.siteCode ?? initialSiteCode ?? null);
  const [errors, setErrors] = useState<Errors>({});
  const [codeErrors, setCodeErrors] = useState<Record<string, string>>({});
  // Back on the page they stopped at; the site question is on the first, so that's where to start without one.
  const [page, setPage] = useState(() => (opened && (opened.siteCode || !doc.settings.requireSite) ? opened.page : 0));
  const [honeypot, setHoneypot] = useState("");
  const topRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (serverErrors) setErrors(serverErrors);
  }, [serverErrors]);

  const adminView = showAdminOnly ?? mode === "edit";
  const computed = useMemo(() => applyCalculations(doc, values), [doc, values]);
  const visible = useMemo(() => visibleFieldIds(doc, computed, { includeAdminOnly: adminView }), [doc, computed, adminView]);
  // Signatures signed after filing aren't filled in here, but those the answers call for show where they go.
  const signedLater = useMemo(() => (signOffFieldIds(doc).size ? visibleFieldIds(doc, computed, { includeAdminOnly: adminView, includeSignOff: true }) : null), [doc, computed, adminView]);
  // A page whose questions the answers have all hidden (and that has no words of its own) is skipped,
  // rather than shown as an empty step to click Next through.
  const pages = useMemo(() => {
    const all = pagesOf(doc).filter((p) => !p.pageField || visible.has(p.pageField.id));
    const shows = (p: (typeof all)[number]) =>
      Boolean(p.pageField?.content) ||
      p.fields.some((f) => (visible.has(f.id) && f.type !== "hidden" && (f.type !== "section" || Boolean(f.content))) || (f.signOff && signedLater?.has(f.id)));
    const kept = all.filter((p, i) => (i === 0 && doc.settings.requireSite) || shows(p));
    return kept.length ? kept : all.slice(0, 1);
  }, [doc, visible, signedLater]);
  const current = pages[Math.min(page, pages.length - 1)] ?? pages[0];
  const last = page >= pages.length - 1;

  // What it opened with isn't a change to save.
  const openedWith = useRef({ values, siteCode, page });
  useEffect(() => {
    onValuesChange?.(computed);
    // Nothing typed or picked yet: defaults and auto-fills ({user:name}, {date:today}, the site) aren't a draft.
    if (!saveDrafts || startedAt.current === null) return;
    const o = openedWith.current;
    if (values === o.values && siteCode === o.siteCode && page === o.page) return;
    // On the device now; in the person's account a few seconds later (serverDrafts.tsx).
    const t = setTimeout(() => keeper.changed({ values, startedAt: startedAt.current!, siteCode, page }), 400);
    return () => clearTimeout(t);
  }, [values, siteCode, page]); // eslint-disable-line react-hooks/exhaustive-deps

  // A send that failed (no answer, or answers to fix) and they're still here: saving the draft carries on.
  const wasSubmitting = useRef(false);
  useEffect(() => {
    if (submitting) wasSubmitting.current = true;
    else if (wasSubmitting.current) {
      wasSubmitting.current = false;
      keeper.release();
    }
  }, [submitting]); // eslint-disable-line react-hooks/exhaustive-deps

  /** auto: filled in by the form itself (the only site, the site you're at, a repeater's first row), not by the person. */
  const set = (id: string, v: unknown, auto?: boolean) => {
    if (!auto) touched();
    setValues((prev) => ({ ...prev, [id]: v }));
    setErrors((prev) => {
      if (!Object.keys(prev).some((k) => k === id || k.startsWith(`${id}.`))) return prev;
      const next = { ...prev };
      for (const k of Object.keys(next)) if (k === id || k.startsWith(`${id}.`)) delete next[k];
      return next;
    });
  };

  // Questions filled in from the client a Resident question picked (their fill, e.g. "client.phone";
  // case management only). The server sends only what this person may see (routes/fill.ts client-fill).
  // Only empty questions are filled, never over an answer; picking someone else takes back what was
  // filled in for the last client and still stands as it was.
  const caseManagement = useCaseManagement();
  const shared = useContext(FillShareContext);
  const fillsFrom = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const f of doc.fields) {
      const fill = parseFill(f.fill);
      if (fill && doc.fields.some((r) => r.id === fill.residentField && r.type === "resident")) by.set(fill.residentField, [...(by.get(fill.residentField) ?? []), f.id]);
    }
    return by;
  }, [doc]);
  const canFill = mode === "fill" && Boolean(slug) && Boolean(user) && !shared && caseManagement && fillsFrom.size > 0;
  /** Question id → what was filled in there (JSON), and Resident question id → the client it was for. */
  const filledIn = useRef<Record<string, string>>({});
  const filledFor = useRef<Record<string, string | null>>({});
  const pickedOf = (rid: string) => (values[rid] as { id?: string } | undefined)?.id ?? null;
  const picks = [...fillsFrom.keys()].map((rid) => `${rid}:${pickedOf(rid) ?? ""}`).join("|");
  useEffect(() => {
    if (!canFill) return;
    for (const [rid, targets] of fillsFrom) {
      const picked = pickedOf(rid);
      const before = filledFor.current[rid];
      if (before === picked) continue;
      filledFor.current[rid] = picked;
      // The last client's answers, where nobody has changed them since.
      const back = Object.fromEntries(targets.filter((t) => t in filledIn.current).map((t) => [t, filledIn.current[t]]));
      for (const t of Object.keys(back)) delete filledIn.current[t];
      if (Object.keys(back).length) {
        const start = initialValues(doc, { user });
        setValues((prev) => {
          const next = { ...prev };
          for (const [t, was] of Object.entries(back)) if (JSON.stringify(prev[t]) === was) next[t] = emptyAnswer(doc, t, start);
          return next;
        });
      }
      if (!picked) continue;
      api
        .get<{ values: Values }>(`/f/${encodeURIComponent(slug!)}/client-fill?field=${encodeURIComponent(rid)}&tenant=${encodeURIComponent(picked)}`)
        .then(({ values: got }) => {
          if (filledFor.current[rid] !== picked) return;
          const ids = Object.keys(got).filter((id) => targets.includes(id));
          setValues((prev) => {
            const take = ids.filter((id) => blankAnswer(prev[id]));
            if (!take.length) return prev;
            const next = { ...prev };
            for (const id of take) {
              next[id] = got[id];
              filledIn.current[id] = JSON.stringify(got[id]);
            }
            return next;
          });
          setErrors((prev) => (ids.some((id) => prev[id]) ? Object.fromEntries(Object.entries(prev).filter(([k]) => !ids.includes(k.split(".")[0]))) : prev));
        })
        .catch(() => {
          // Offline, or not theirs to see: the questions stay for them to fill in.
        });
    }
  }, [picks, canFill]); // eslint-disable-line react-hooks/exhaustive-deps

  function check(only?: Set<string>) {
    const errs = validateValues(doc, computed, { only, includeAdminOnly: adminView, codeErrors });
    if (doc.settings.requireSite && mode === "fill" && !siteCode && (!only || page === 0)) errs._site = "Pick the site this is for.";
    setErrors(errs);
    if (Object.keys(errs).length) {
      requestAnimationFrame(() => document.querySelector("[data-field-error]")?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return false;
    }
    return true;
  }

  function next() {
    if (!check(new Set(current.fields.map((f) => f.id)))) return;
    setPage((p) => Math.min(p + 1, pages.length - 1));
    topRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!last) return next();
    if (!check()) {
      // Jump to the first page with an error.
      const errs = validateValues(doc, computed, { includeAdminOnly: adminView, codeErrors });
      const firstBad = pages.findIndex((p) => p.fields.some((f) => errs[f.id] || Object.keys(errs).some((k) => k.startsWith(`${f.id}.`))));
      if (firstBad >= 0 && firstBad !== page) setPage(firstBad);
      return;
    }
    onSubmit?.(computed, { siteCode, codeErrors, honeypot, fillSeconds: startedAt.current === null ? null : (Date.now() - startedAt.current) / 1000, draftId: keeper.submitting() });
  }

  const inAccount = saveDrafts && Boolean(draftAccount);
  function startOver() {
    if (inAccount && !window.confirm("Discard these answers? They're removed from your account on every device.")) return;
    keeper.discard();
    setValues(fresh());
    setErrors({});
    setPage(0);
    setRestored(false);
    startedAt.current = null;
  }
  const draftStatus = inAccount ? draftStatusText(keeper.status) : null;

  const scope = useMemo(() => `lcsf-${Math.abs(hash(doc.title + (slug ?? ""))).toString(36)}`, [doc.title, slug]);
  const merge = { values: computed, doc, user, html: true };
  const progress = doc.settings.progressBar !== false && pages.length > 1;

  // A one-page form's sections, for the list beside the sheet, and the one on screen now.
  const sections = useMemo(
    () => (sheet && pages.length === 1 ? current.fields.filter((f) => f.type === "section" && f.label && visible.has(f.id)).map((f) => ({ id: f.id, label: f.label })) : []),
    [sheet, pages.length, current, visible]
  );
  const sectionKey = sections.map((s) => s.id).join("|");
  const [inView, setInView] = useState<string | null>(null);
  useEffect(() => {
    if (sections.length < MIN_SECTIONS || typeof IntersectionObserver === "undefined") return;
    // A heading counts as "where you are" once it's in the top third of the screen.
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).pop();
        if (hit) setInView((hit.target as HTMLElement).dataset.field ?? null);
      },
      { rootMargin: "0px 0px -66% 0px" }
    );
    for (const s of sections) {
      const el = topRef.current?.querySelector(`[data-field="${s.id}"]`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [sectionKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const goToSection = (id: string) => {
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    topRef.current?.querySelector(`[data-field="${id}"]`)?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    setInView(id);
  };

  // The step list beside the sheet: the form's pages, or the sections of a one-page form.
  const stepList = sheet && (progress || sections.length >= MIN_SECTIONS);
  const toTop = () => topRef.current?.scrollIntoView({ behavior: "smooth" });

  return (
    <form ref={topRef} onSubmit={submit} noValidate className={cn("lcs-form", scope, sheet && "glass-form")}>
      {doc.settings.customCss && <style>{`.${scope} { ${doc.settings.customCss} }`}</style>}

      <div className={cn(sheet && "glass-form-body")} data-steps={stepList ? "" : undefined}>
      {stepList && (
        <nav aria-label={progress ? "Steps" : "Sections"} className="glass-form-steps" data-tour="form-steps">
          <ol>
            {progress
              ? pages.map((p, i) => {
                  const state = i < page ? "done" : i === page ? "current" : "todo";
                  return (
                    <li key={i}>
                      {/* A step already done takes you back to it (as Back does); the ones ahead open with Next. */}
                      <button type="button" className="glass-step" data-state={state} disabled={i > page} aria-current={i === page ? "step" : undefined} onClick={() => { if (i < page) { setPage(i); toTop(); } }}>
                        <span className="glass-step-n" aria-hidden>{state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}</span>
                        <span className="min-w-0 flex-1">{pageLabel(p, i)}</span>
                        {state === "done" && <span className="sr-only">(done)</span>}
                      </button>
                    </li>
                  );
                })
              : sections.map((s, i) => (
                  <li key={s.id}>
                    <button type="button" className="glass-step" data-state={(inView ?? sections[0].id) === s.id ? "current" : "todo"} aria-current={(inView ?? sections[0].id) === s.id ? "location" : undefined} onClick={() => goToSection(s.id)}>
                      <span className="glass-step-n" aria-hidden>{i + 1}</span>
                      <span className="min-w-0 flex-1">{s.label}</span>
                    </button>
                  </li>
                ))}
          </ol>
        </nav>
      )}
      <div className={cn(sheet && "glass-form-main")}>

      {restored && saveDrafts && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-input border border-hairline bg-subtle px-3 py-2 text-label text-ink">
          <span>We kept your unfinished answers from last time.</span>
          <button type="button" onClick={startOver} className="font-semibold text-accent underline-offset-2 hover:underline">Start over</button>
        </div>
      )}

      {progress && (
        <div className="glass-form-progress mb-5" data-tour="form-progress">
          <div className="mb-1.5 flex justify-between gap-3 text-caption font-semibold text-muted">
            <span className="min-w-0 truncate text-ink">{pageLabel(current, page)}</span>
            <span className="shrink-0 tabular">Step {page + 1} of {pages.length}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-pill bg-ink/10" role="progressbar" aria-valuemin={1} aria-valuemax={pages.length} aria-valuenow={page + 1} aria-label="Progress through this form">
            <div className="h-full rounded-pill bg-teal transition-all motion-reduce:transition-none" style={{ width: `${((page + 1) / pages.length) * 100}%` }} />
          </div>
        </div>
      )}

      {doc.settings.requireSite && mode === "fill" && page === 0 && (
        <SitePickerRow slug={slug} value={siteCode} onChange={(v, auto) => { if (!auto) touched(); setSiteCode(v); setErrors(({ _site, ...rest }) => rest); }} error={errors._site} />
      )}

      {current.pageField?.content && <div className="prose-form mb-4 text-body text-ink" dangerouslySetInnerHTML={{ __html: renderTemplate(current.pageField.content, merge) }} />}

      <div className="grid grid-cols-12 gap-x-4 gap-y-5">
        {current.fields.map((f) =>
          visible.has(f.id) && f.type !== "hidden" ? (
            <div key={f.id} className={cn(widthClass(f), paired(f) && PAIRED, f.cssClass)} data-field={f.id}>
              <FieldView
                paired={paired(f)}
                field={f}
                value={computed[f.id]}
                values={computed}
                error={errors[f.id]}
                errors={errors}
                onChange={(v, auto) => set(f.id, v, auto)}
                disabled={disabled || f.readOnly}
                slug={slug}
                keepFilesOffline={mode === "fill"}
                user={user}
                formSite={siteCode}
                doc={doc}
                onCodeValidity={(msg) => setCodeErrors((prev) => { const n = { ...prev }; if (msg) n[f.id] = msg; else delete n[f.id]; return n; })}
              />
            </div>
          ) : f.signOff && signedLater?.has(f.id) ? (
            <div key={f.id} className={cn(widthClass(f), paired(f) && "md:row-span-2", f.cssClass)} data-field={f.id}>
              <SignOffSlot field={f} doc={doc} value={computed[f.id]} editing={mode === "edit"} />
            </div>
          ) : null
        )}
      </div>

      {mode === "fill" && doc.settings.access?.mode === "public" && (
        // Real people never see this; bots that fill every input do.
        <input type="text" name="website_hp" tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" aria-hidden />
      )}

      </div>
      </div>

      {/* In a sheet the buttons sit in a bar along its foot. */}
      <div className={cn("flex flex-wrap items-center gap-2", sheet ? "glass-form-foot" : "mt-7 border-t border-hairline pt-5")}>
        {page > 0 && (
          <Button type="button" variant="secondary" size="lg" data-tour="form-back" onClick={() => { setPage((p) => p - 1); topRef.current?.scrollIntoView({ behavior: "smooth" }); }}>
            <ChevronLeft className="h-4 w-4" /> Back
          </Button>
        )}
        <div className="flex-1" />
        {Object.keys(errors).length > 0 && <p className="text-label font-semibold text-status-redText">Some answers need a look.</p>}
        {/* Keyed apart: as one element, React turned the Next button into the Submit button in
            the middle of its own click, and the browser then submitted the form from page 1. */}
        {!last ? (
          <Button key="next" type="button" size="lg" data-tour="form-next" onClick={next}>
            {pages[page + 1]?.pageField?.nextLabel || current.pageField?.nextLabel || "Next"} <ChevronRight className="h-4 w-4" />
          </Button>
        ) : (
          <Button key="submit" type="submit" size="lg" data-tour="form-submit" disabled={disabled || submitting || (mode === "preview" && !onSubmit)}>
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitLabel ?? doc.settings.submitLabel ?? "Submit"}
          </Button>
        )}
      </div>

      {draftStatus && (
        <p className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-muted", sheet ? "glass-form-note" : "mt-3")} data-tour="form-draft-status">
          <span>{draftStatus}</span>
          <button type="button" onClick={startOver} className="font-semibold text-accent underline-offset-2 hover:underline">Discard draft</button>
        </p>
      )}
    </form>
  );
}

/** Nothing answered yet: empty, or a repeater whose rows are all empty (it starts with one). */
function blankAnswer(v: unknown) {
  return isEmptyValue(v) || (Array.isArray(v) && v.every(isEmptyValue));
}

/** A question back as it started: its default, or a repeater's empty rows. */
function emptyAnswer(doc: FormDoc, id: string, start: Values) {
  const f = doc.fields.find((x) => x.id === id);
  if (f?.type === "repeater") return Array.from({ length: Math.max(1, f.minRows ?? 0) }, () => ({}));
  return start[id];
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

function widthClass(f: Field) {
  if (!paired(f)) return "col-span-12";
  return f.width === "half" ? "col-span-12 md:col-span-6" : "col-span-12 md:col-span-4";
}

/** A half or third field: beside its neighbours from md up. */
function paired(f: Field) {
  return (f.width === "half" || f.width === "third") && !["section", "html", "repeater", "likert"].includes(f.type);
}
/**
 * A paired field's label and answer take two rows of the form's grid, shared with the fields beside it
 * (a subgrid), so the answers line up even when one label wraps to more lines than its neighbour's.
 * The rows' own gap is 0: the label's margin is the space above its answer. A browser without subgrid
 * stacks the two as before.
 */
const PAIRED = "md:row-span-2 md:grid md:grid-rows-subgrid md:gap-y-0";

function SitePickerRow({ value, onChange, error, slug }: { value: string | null; onChange: (v: string | null, auto?: boolean) => void; error?: string; slug?: string }) {
  const { data: sites } = useSites(false, true, slug);
  return (
    <div className="mb-5" data-tour="form-site" data-field-error={error ? true : undefined}>
      <FieldLabel label="Site" required />
      <LocatedSiteSelect sites={sites} value={value ?? ""} onChange={(v, auto) => onChange(v || null, auto)} />
      {error && <FieldError message={error} />}
    </div>
  );
}

function FieldLabel({ label, required, htmlFor }: { label: string; required?: boolean; htmlFor?: string }) {
  if (!label) return null;
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-body font-semibold text-ink">
      {label}
      {required && <span className="ml-0.5 text-status-redText" aria-hidden>*</span>}
    </label>
  );
}

function FieldError({ message }: { message: string }) {
  return <p className="mt-1.5 text-label font-semibold text-status-redText" role="alert">{message}</p>;
}

interface FieldProps {
  field: Field;
  value: unknown;
  values: Values;
  error?: string;
  errors: Errors;
  onChange: (v: unknown, auto?: boolean) => void;
  disabled?: boolean;
  slug?: string;
  /** Filling in (not editing an entry): with no connection a file is kept on the device and goes with the queued entry. */
  keepFilesOffline?: boolean;
  user: RendererUser | null;
  formSite: string | null;
  doc: FormDoc;
  onCodeValidity?: (message: string | null) => void;
}

/** A description with markup (Gravity Forms imports carry links and lists in them) is drawn as HTML, like a content block. */
const HAS_MARKUP = /<\/?[a-z][^>]*>/i;
function Description({ text, className, ctx }: { text: string; className: string; ctx: { values: Values; doc: FormDoc; user: RendererUser | null } }) {
  if (!HAS_MARKUP.test(text)) return <p className={className}>{text}</p>;
  return <div className={cn("prose-form", className)} dangerouslySetInnerHTML={{ __html: renderTemplate(text, { ...ctx, html: true }) }} />;
}

/** Label + control + help + error for one field. */
export function FieldView(props: FieldProps & { paired?: boolean }) {
  const { field: f, error, paired: inPair } = props;
  const ctx = { values: props.values, doc: props.doc, user: props.user };
  if (f.type === "section") {
    return (
      <div className="border-b border-hairline pb-2 pt-3">
        {/* A section heading directly under the page's h1: no level skipped for screen readers. */}
        <h2 className="font-heading text-lead font-extrabold text-ink">{f.label}</h2>
        {f.description && <Description text={f.description} className="mt-0.5 text-label text-muted" ctx={ctx} />}
        {f.content && <div className="prose-form mt-1 text-body text-ink" dangerouslySetInnerHTML={{ __html: renderTemplate(f.content, { values: props.values, doc: props.doc, user: props.user, html: true }) }} />}
      </div>
    );
  }
  if (f.type === "html") {
    return <div className="prose-form text-body text-ink" dangerouslySetInnerHTML={{ __html: renderTemplate(f.content, { values: props.values, doc: props.doc, user: props.user, html: true }) }} />;
  }
  const inputId = `f_${f.id}`;
  const labelled = !["consent"].includes(f.type);
  // Two parts: what's asked (label, help) and the answer (control, error). Beside other fields
  // (`paired`) they sit in the two rows the cell shares with its neighbours.
  return (
    <div data-field-error={error ? true : undefined} className={cn(inPair && PAIRED)}>
      <div>
        {labelled && <FieldLabel label={f.label} required={f.required && f.type !== "calculation"} htmlFor={inputId} />}
        {f.description && f.type !== "consent" && <Description text={f.description} className="-mt-0.5 mb-2 text-label text-muted" ctx={ctx} />}
      </div>
      <div className="min-w-0">
        <FieldControl {...props} inputId={inputId} />
        {error && <FieldError message={error} />}
      </div>
    </div>
  );
}

function FieldControl(props: FieldProps & { inputId: string }) {
  const { field: f, value, onChange, disabled, inputId } = props;
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  const invalid = props.error ? "border-status-redDot" : "";
  // Offers every job title in the system as they type; a new one can still be typed.
  if (f.type === "text" && f.suggest === "job_titles") {
    return <SuggestInput id={inputId} value={text} placeholder={f.placeholder ?? "Start typing a job title"} maxLength={f.maxLength} disabled={disabled} invalid={invalid} onChange={onChange} />;
  }
  // A fixed domain ("@lanterncommunity.org"): people type the name, the whole address is kept.
  if (f.type === "email" && f.suffix?.startsWith("@")) {
    const domain = f.suffix;
    const shown = text.toLowerCase().endsWith(domain.toLowerCase()) ? text.slice(0, -domain.length) : text;
    // A whole outside address (helpdesk@progressny.com): the Lantern domain isn't shown beside it.
    const outside = shown.includes("@");
    return (
      <div className="flex items-center gap-1.5">
        <Input
          id={inputId}
          type="text"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          value={shown}
          placeholder={f.placeholder ?? "username"}
          maxLength={f.maxLength}
          onChange={(e) => {
            const v = e.target.value.trim();
            // A whole address (someone outside Lantern) is kept as typed.
            onChange(!v ? "" : v.includes("@") ? v : `${v}${domain}`);
          }}
          disabled={disabled}
          className={cn("min-h-[44px] min-w-0 flex-1 md:min-h-9", invalid)}
        />
        {!outside && <span className="shrink-0 text-body text-muted">{domain}</span>}
      </div>
    );
  }
  switch (f.type) {
    case "text":
    case "email":
    case "phone":
    case "url":
      return (
        <Input
          id={inputId}
          type={f.type === "phone" ? "tel" : f.type === "url" ? "url" : f.type === "email" ? "email" : "text"}
          inputMode={f.type === "phone" ? "tel" : f.type === "email" ? "email" : undefined}
          autoComplete={f.type === "email" ? "email" : f.type === "phone" ? "tel" : undefined}
          value={text}
          placeholder={f.placeholder}
          maxLength={f.maxLength}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={cn("min-h-[44px] md:min-h-9", invalid)}
        />
      );
    case "textarea":
      return (
        <div>
          <Textarea id={inputId} value={text} placeholder={f.placeholder} rows={f.rows ?? 4} maxLength={f.maxLength} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={invalid} />
          {f.maxLength && <p className="mt-1 text-right text-micro text-muted">{text.length} / {f.maxLength}</p>}
        </div>
      );
    case "number":
      return (
        <div className="flex items-center gap-2">
          {f.prefix && <span className="text-body font-semibold text-muted">{f.prefix}</span>}
          <Input id={inputId} type="number" inputMode="decimal" value={text} min={f.min} max={f.max} step={f.step ?? "any"} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} disabled={disabled} className={cn("min-h-[44px] md:min-h-9", !paired(f) && "max-w-[220px]", invalid)} />
          {f.suffix && <span className="text-body text-muted">{f.suffix}</span>}
        </div>
      );
    case "date":
      return <Input id={inputId} type="date" value={text} min={resolveDate(f.minDate)} max={resolveDate(f.maxDate)} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={cn("min-h-[44px] md:min-h-9", !paired(f) && "max-w-[220px]", invalid)} />;
    case "time":
      return <Input id={inputId} type="time" value={text} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={cn("min-h-[44px] md:min-h-9", !paired(f) && "max-w-[180px]", invalid)} />;
    case "select":
      return <Select id={inputId} value={text} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={f.placeholder ?? "Choose…"} options={(f.choices ?? []).map((c) => ({ value: c.value, label: c.label }))} className={cn("min-h-[44px] md:min-h-9", invalid)} />;
    case "multiselect":
      return <MultiSelect field={f} value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} disabled={disabled} />;
    case "radio":
    case "checkbox":
      return <ChoiceList field={f} value={value} onChange={onChange} disabled={disabled} />;
    case "consent":
      return (
        <label className="flex cursor-pointer items-start gap-3 rounded-input border border-hairline bg-surface p-3">
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} disabled={disabled} className="mt-0.5 h-5 w-5 accent-[rgb(var(--c-brand))]" />
          <span className="text-body text-ink">
            <span className="font-semibold">{f.label}{f.required && <span className="text-status-redText"> *</span>}</span>
            {f.consentText && <span className="prose-form mt-0.5 block text-label text-muted" dangerouslySetInnerHTML={{ __html: f.consentText }} />}
            {f.description && <span className="mt-0.5 block text-label text-muted">{f.description}</span>}
          </span>
        </label>
      );
    case "name":
    case "address": {
      const parts = (f.type === "name" ? f.nameParts ?? DEFAULT_NAME_PARTS : f.addressParts ?? DEFAULT_ADDRESS_PARTS) as string[];
      const labels = (f.type === "name" ? NAME_PARTS : ADDRESS_PARTS) as Record<string, string>;
      const o = (value && typeof value === "object" ? value : {}) as Record<string, string>;
      // First and last on their own share the row, so the pair ends where the fields under it do.
      const pair = f.type === "name" && parts.length <= 2 && parts.every((p) => p !== "prefix" && p !== "suffix");
      const span = (p: string) => (f.type === "name" ? (pair ? (parts.length === 1 ? "sm:col-span-12" : "sm:col-span-6") : p === "prefix" || p === "suffix" ? "sm:col-span-2" : "sm:col-span-4") : p === "line1" || p === "line2" ? "sm:col-span-12" : p === "city" ? "sm:col-span-5" : p === "state" ? "sm:col-span-3" : "sm:col-span-4");
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          {parts.map((p) => (
            <div key={p} className={span(p)}>
              <Input
                id={p === parts[0] ? inputId : undefined}
                value={o[p] ?? ""}
                autoComplete={AUTOCOMPLETE[p]}
                inputMode={p === "zip" ? "numeric" : undefined}
                onChange={(e) => onChange({ ...o, [p]: e.target.value })}
                disabled={disabled}
                className={cn("min-h-[44px] md:min-h-9", invalid)}
                aria-label={labels[p]}
              />
              <span className="mt-0.5 block text-micro text-muted">{labels[p]}</span>
            </div>
          ))}
        </div>
      );
    }
    case "file":
      return <FileInput field={f} value={Array.isArray(value) ? (value as UploadedFile[]) : []} onChange={onChange} disabled={disabled} slug={props.slug} keepOffline={props.keepFilesOffline} />;
    case "signature":
      return <SignatureInput value={typeof value === "string" ? value : ""} onChange={onChange} disabled={disabled} />;
    case "rating": {
      const max = f.max ?? 5;
      const n = Number(value) || 0;
      return (
        <div className="flex gap-1" role="radiogroup" aria-label={f.label}>
          {Array.from({ length: max }, (_, i) => i + 1).map((i) => (
            <button key={i} type="button" role="radio" aria-checked={n === i} aria-label={`${i} of ${max}`} disabled={disabled} onClick={() => onChange(n === i ? "" : i)} className="rounded p-1 transition-transform hover:scale-110">
              <Star className={cn("h-8 w-8", i <= n ? "fill-[#f5a524] text-[#f5a524]" : "text-strongline")} />
            </button>
          ))}
        </div>
      );
    }
    case "slider": {
      const min = f.min ?? 0, max = f.max ?? 10;
      const n = value === "" || value === undefined ? min : Number(value);
      return (
        <div className="flex items-center gap-3">
          <span className="text-micro text-muted">{min}</span>
          <input id={inputId} type="range" min={min} max={max} step={f.step ?? 1} value={n} onChange={(e) => onChange(Number(e.target.value))} disabled={disabled} className="flex-1 accent-[rgb(var(--c-brand))]" />
          <span className="text-micro text-muted">{max}</span>
          <span className="tabular min-w-[3ch] rounded-input bg-subtle px-2 py-1 text-center text-body font-bold text-ink">{value === "" || value === undefined ? "–" : n}</span>
        </div>
      );
    }
    case "likert":
      return <Likert field={f} value={(value && typeof value === "object" ? value : {}) as Record<string, string>} onChange={onChange} disabled={disabled} />;
    case "repeater":
      return <Repeater {...props} />;
    case "calculation":
      return <div className="tabular min-h-[40px] rounded-input border border-dashed border-strongline bg-subtle px-3 py-2 text-body-lg font-bold text-ink">{formatValue(f, value) || "—"}</div>;
    case "site":
      return <SiteSelect inputId={inputId} value={text} onChange={onChange} disabled={disabled} slug={props.slug} />;
    case "resident": {
      const siteCode = (f.siteField ? String(props.values[f.siteField] ?? "") : props.formSite) || null;
      return <ResidentPicker siteCode={siteCode} highAcuityOnly={f.highAcuityOnly === true} value={value as ResidentValue | undefined} onChange={onChange} disabled={disabled} needsSite={f.siteField ? "Pick a site above first." : "Pick the site first."} />;
    }
    case "code":
      return f.code ? (
        <CodeBlockFrame code={f.code} value={value} values={props.values} user={props.user} onChange={disabled ? undefined : onChange} onValidity={props.onCodeValidity} title={f.label || f.id} />
      ) : null;
    default:
      return null;
  }
}

const AUTOCOMPLETE: Record<string, string> = {
  prefix: "honorific-prefix", first: "given-name", middle: "additional-name", last: "family-name", suffix: "honorific-suffix",
  line1: "address-line1", line2: "address-line2", city: "address-level2", state: "address-level1", zip: "postal-code", country: "country-name",
};

function ChoiceList({ field: f, value, onChange, disabled }: { field: Field; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  const multi = f.type === "checkbox";
  const picked: string[] = multi ? (Array.isArray(value) ? (value as string[]) : []) : typeof value === "string" && value ? [value] : [];
  const known = new Set((f.choices ?? []).map((c) => c.value));
  const other = picked.find((v) => !known.has(v));
  const [otherOn, setOtherOn] = useState(other !== undefined);
  // Short answers in columns (Yes / No, Yes / No / N/A) stay side by side on a phone too; stacked they
  // made a checklist form twice as long. Longer ones stack until there's room.
  const choices = f.choices ?? [];
  const short = choices.length > 1 && choices.every((c) => c.label.length <= (f.columns === 3 ? 8 : 14));
  const cols = f.columns === 3 ? (short ? "grid-cols-3" : "sm:grid-cols-3") : f.columns === 2 ? (short ? "grid-cols-2" : "sm:grid-cols-2") : "";
  const toggle = (v: string) => {
    if (!multi) return onChange(picked[0] === v ? "" : v);
    const on = picked.includes(v);
    if (!on && f.maxSelections && picked.length >= f.maxSelections) return;
    onChange(on ? picked.filter((x) => x !== v) : [...picked, v]);
  };
  const setOther = (text: string) => {
    const base = picked.filter((v) => known.has(v));
    onChange(multi ? (text ? [...base, text] : base) : text);
  };
  return (
    <div className={cn("grid gap-2", cols)} role={multi ? "group" : "radiogroup"}>
      {(f.choices ?? []).map((c) => {
        const on = picked.includes(c.value);
        return (
          <label key={c.value} className={cn("flex min-h-[44px] cursor-pointer items-center gap-3 rounded-input border px-3 py-2 text-body transition-colors", on ? "border-navy bg-navsel text-ink" : "border-strongline bg-surface text-ink hover:bg-rowhover", disabled && "cursor-default opacity-70")}>
            <input type={multi ? "checkbox" : "radio"} checked={on} onChange={() => toggle(c.value)} disabled={disabled} className="h-[18px] w-[18px] shrink-0 accent-[rgb(var(--c-brand))]" />
            <span>{c.label}</span>
          </label>
        );
      })}
      {f.allowOther && (
        <div className={cn("rounded-input border px-3 py-2", otherOn ? "border-navy bg-navsel" : "border-hairline bg-surface")}>
          <label className="flex min-h-[28px] cursor-pointer items-center gap-3 text-body text-ink">
            <input
              type={multi ? "checkbox" : "radio"}
              checked={otherOn}
              disabled={disabled}
              onChange={() => {
                const on = !otherOn;
                setOtherOn(on);
                if (!on) setOther("");
                else if (!multi) onChange("");
              }}
              className="h-[18px] w-[18px] accent-[rgb(var(--c-brand))]"
            />
            Other
          </label>
          {otherOn && <Input autoFocus value={other ?? ""} onChange={(e) => setOther(e.target.value)} disabled={disabled} placeholder="Please say…" className="mt-2" />}
        </div>
      )}
      {multi && f.maxSelections && <p className="text-micro text-muted">Pick up to {f.maxSelections}.</p>}
    </div>
  );
}

function MultiSelect({ field: f, value, onChange, disabled }: { field: Field; value: string[]; onChange: (v: unknown) => void; disabled?: boolean }) {
  const [q, setQ] = useState("");
  const choices = f.choices ?? [];
  const shown = choices.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
  const label = (v: string) => choices.find((c) => c.value === v)?.label ?? v;
  return (
    <div className="rounded-input border border-hairline bg-surface">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-b border-hairline p-2">
          {value.map((v) => (
            <span key={v} className="inline-flex items-center gap-1 rounded-pill bg-navsel px-2.5 py-1 text-label font-semibold text-ink">
              {label(v)}
              {!disabled && (
                <button type="button" aria-label={`Remove ${label(v)}`} onClick={() => onChange(value.filter((x) => x !== v))} className="-my-1 -mr-1.5 grid h-7 w-7 place-items-center rounded-input text-muted hover:bg-rowhover hover:text-ink touch:-my-2 touch:h-9 touch:w-9">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {choices.length > 8 && (
        <div className="relative border-b border-hairline">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" aria-label="Search the choices" className="min-h-10 w-full bg-transparent py-2 pl-9 pr-3 text-body text-ink outline-none touch:min-h-11" />
        </div>
      )}
      {/* Finger-sized rows on a phone or iPad; the box ends part-way through a row, which is what says it scrolls. */}
      <ul className="max-h-56 overflow-y-auto p-1 touch:max-h-[242px]">
        {shown.map((c) => {
          const on = value.includes(c.value);
          const full = !on && Boolean(f.maxSelections && value.length >= f.maxSelections);
          return (
            <li key={c.value}>
              <label className={cn("flex min-h-[38px] cursor-pointer items-center gap-2.5 rounded px-2 text-body text-ink hover:bg-rowhover touch:min-h-11 touch:gap-3", full && "opacity-50")}>
                <input type="checkbox" checked={on} disabled={disabled || full} onChange={() => onChange(on ? value.filter((x) => x !== c.value) : [...value, c.value])} className="h-[18px] w-[18px] accent-[rgb(var(--c-brand))] touch:h-5 touch:w-5" />
                {c.label}
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="px-2 py-2 text-label text-muted">Nothing matches.</li>}
      </ul>
    </div>
  );
}

function Likert({ field: f, value, onChange, disabled }: { field: Field; value: Record<string, string>; onChange: (v: unknown) => void; disabled?: boolean }) {
  const cols = f.choices ?? [];
  const set = (row: string, col: string) => onChange({ ...value, [row]: col });
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-label">
          <thead>
            <tr>
              <th />
              {cols.map((c) => <th key={c.value} className="px-2 pb-2 text-center font-semibold text-muted">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {(f.statements ?? []).map((r) => (
              <tr key={r.value} className="border-t border-hairline">
                <td className="py-2.5 pr-3 text-body text-ink">{r.label}</td>
                {cols.map((c) => (
                  <td key={c.value} className="text-center">
                    <input type="radio" name={`${f.id}.${r.value}`} aria-label={`${r.label}: ${c.label}`} checked={value[r.value] === c.value} disabled={disabled} onChange={() => set(r.value, c.value)} className="h-[18px] w-[18px] accent-[rgb(var(--c-brand))]" />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-4 md:hidden">
        {(f.statements ?? []).map((r) => (
          <div key={r.value}>
            <p className="mb-1.5 text-body font-semibold text-ink">{r.label}</p>
            <Select value={value[r.value] ?? ""} onChange={(e) => set(r.value, e.target.value)} disabled={disabled} placeholder="Choose…" options={cols.map((c) => ({ value: c.value, label: c.label }))} className="min-h-[44px]" />
          </div>
        ))}
      </div>
    </>
  );
}

function Repeater(props: FieldProps) {
  const { field: f, value, onChange, disabled, errors } = props;
  const rows = Array.isArray(value) ? (value as Values[]) : [];
  const subs = f.fields ?? [];
  const min = f.minRows ?? 0;
  useEffect(() => {
    if (rows.length < Math.max(1, min) && !disabled) onChange([...rows, ...Array.from({ length: Math.max(1, min) - rows.length }, () => ({}))], true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const setRow = (i: number, id: string, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [id]: v } : r)));
  return (
    <div className="space-y-3">
      {rows.map((row, i) => {
        const vis = visibleFieldIds({ fields: subs }, applyCalculations({ fields: subs }, row));
        const computedRow = applyCalculations({ fields: subs }, row);
        return (
          <div key={i} className="rounded-card border border-hairline bg-subtle/50 p-3">
            {(rows.length > 1 || (!disabled && rows.length > min)) && <div className="-mt-1 mb-2 flex min-h-9 items-center justify-between touch:min-h-11">
              <span className="text-caption font-semibold text-muted">{rows.length > 1 ? `${i + 1} of ${rows.length}` : ""}</span>
              {!disabled && rows.length > min && (
                <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="-mr-1.5 grid h-9 w-9 place-items-center rounded-input text-muted hover:bg-rowhover hover:text-status-redText touch:h-11 touch:w-11" aria-label={`Remove row ${i + 1}`} title="Remove">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>}
            <div className="grid grid-cols-12 gap-3">
              {subs.map((sf) =>
                vis.has(sf.id) && sf.type !== "hidden" ? (
                  <div key={sf.id} className={cn(widthClass(sf), paired(sf) && PAIRED)}>
                    <FieldView {...props} paired={paired(sf)} field={sf} value={computedRow[sf.id]} values={computedRow} error={errors[`${f.id}.${i}.${sf.id}`]} onChange={(v) => setRow(i, sf.id, v)} />
                  </div>
                ) : null
              )}
            </div>
          </div>
        );
      })}
      {!disabled && (!f.maxRows || rows.length < f.maxRows) && (
        <Button type="button" variant="secondary" onClick={() => onChange([...rows, {}])}>
          <Plus className="h-4 w-4" /> {f.addLabel || "Add row"}
        </Button>
      )}
    </div>
  );
}

interface UploadedFile {
  id: string;
  name: string;
  size: number;
  mime: string;
}

function FileInput({ field: f, value, onChange, disabled, slug, keepOffline }: { field: Field; value: UploadedFile[]; onChange: (v: unknown) => void; disabled?: boolean; slug?: string; keepOffline?: boolean }) {
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  // Filling in through someone's share link: uploads go with it.
  const share = useContext(FillShareContext);
  const max = f.maxFiles ?? 1;
  const latest = useRef(value);
  latest.current = value;
  async function add(files: FileList | null) {
    if (!files) return;
    setErr(null);
    const room = max - latest.current.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) setErr(`You can add ${max} file${max === 1 ? "" : "s"} at most.`);
    for (const picked of list) {
      setBusy((n) => n + 1);
      try {
        // Photos are shrunk here first, so the field's size limit is only for other files (lib/upload.ts).
        const file = picked.type.startsWith("image/") ? await shrinkPhotoFile(picked) : picked;
        const cap = file.type.startsWith("image/") ? MAX_UPLOAD_BYTES : Math.min(MAX_UPLOAD_BYTES, (f.maxSizeMb ?? 10) * 1024 * 1024);
        if (file.size > cap) {
          setErr(`${file.name} is bigger than ${Math.round(cap / 1024 / 1024)} MB.`);
          continue;
        }
        const up = slug ? (keepOffline ? await uploadOrKeep(slug, f.id, file, share) : await fillApi.upload(slug, f.id, file, share)) : { id: `preview-${Math.random().toString(36).slice(2)}`, name: file.name, size: file.size, mime: file.type };
        latest.current = [...latest.current, up];
        onChange(latest.current);
      } catch (e) {
        setErr(errorMessage(e, `${picked.name} didn't upload.`));
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }
  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {value.map((file) => (
            <li key={file.id} className="flex items-center gap-2 rounded-input border border-hairline bg-surface px-3 py-2 text-body text-ink">
              <Paperclip className="h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              {isLocalFile(file.id) && (
                <span className="flex shrink-0 items-center gap-1 text-micro font-semibold text-status-amberText" title="Kept on this device; it uploads with the entry">
                  <CloudOff className="h-3.5 w-3.5" /> On this device
                </span>
              )}
              <span className="text-micro text-muted">{formatBytes(file.size)}</span>
              {!disabled && (
                <button type="button" onClick={() => onChange(value.filter((x) => x.id !== file.id))} className="-my-1.5 -mr-2 grid h-8 w-8 shrink-0 place-items-center rounded-input text-muted hover:bg-rowhover hover:text-status-redText touch:h-11 touch:w-11" aria-label={`Remove ${file.name}`}>
                  <X className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && value.length < max && (
        <label className="flex min-h-[56px] cursor-pointer items-center justify-center gap-2 rounded-input border border-dashed border-strongline bg-subtle/40 px-3 text-body font-semibold text-accent hover:bg-subtle">
          {busy > 0 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
          {busy > 0 ? "Uploading…" : max > 1 ? "Add files" : "Add a file"}
          <input type="file" className="sr-only" accept={f.accept} multiple={max > 1} onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      )}
      <p className="mt-1 text-micro text-muted">
        {f.accept ? `${f.accept.replace(/,/g, ", ")} · ` : ""}{f.accept?.trim() === "image/*" ? "any size" :`up to ${f.maxSizeMb ?? 10} MB${!f.accept || f.accept.includes("image") ? " (photos any size)" : ""}`}{max > 1 ? ` · ${max} files` : ""}
      </p>
      {err && <p className="mt-1 text-label text-status-redText">{err}</p>}
    </div>
  );
}

/**
 * Upload now, or with no connection keep the file on the device: it uploads
 * with the entry from the offline queue (lib/fillQueue.ts). A refusal from the
 * server (wrong type, too big) is still an error.
 */
async function uploadOrKeep(slug: string, fieldId: string, file: File, share?: string | null) {
  if (!isOnline()) return saveLocalFile(slug, fieldId, file);
  try {
    return await fillApi.upload(slug, fieldId, file, share);
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) throw e;
    return saveLocalFile(slug, fieldId, file);
  }
}

const formatBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function SignatureInput({ value, onChange, disabled }: { value: string; onChange: (v: unknown) => void; disabled?: boolean }) {
  const pad = useRef<SignaturePadHandle>(null);
  const [redo, setRedo] = useState(!value);
  if (value && !redo) {
    return (
      <div>
        <img src={value} alt="Signature" className="h-40 w-full rounded-card border border-hairline bg-white object-contain" />
        {!disabled && <button type="button" onClick={() => { onChange(""); setRedo(true); }} className="mt-1.5 text-label font-semibold text-accent">Sign again</button>}
      </div>
    );
  }
  return (
    <div onPointerUp={() => setTimeout(() => onChange(pad.current?.toDataURL() ?? ""), 0)}>
      <SignaturePad ref={pad} className={cn("h-40 w-full !border-fieldline", disabled && "pointer-events-none opacity-60")} />
      <div className="mt-1 flex items-center justify-between gap-3 text-caption text-muted">
        <span>Sign with your finger, a pen or the mouse.</span>
        <button type="button" onClick={() => { pad.current?.clear(); onChange(""); }} className="-mr-2 inline-flex min-h-[32px] items-center rounded-input px-2 font-semibold text-accent hover:bg-subtle2 dark:text-white touch:min-h-11">Clear</button>
      </div>
    </div>
  );
}

const ROLE_WORDS: Record<string, string> = { admin: "an Admin", main_office: "Main Office", site_manager: "a Site Manager", site_staff: "site staff" };

/** Who signs a sign-off, in a few words: "a Site Manager", "PD or Program Director". */
function signersInWords(by: { kind: string; [key: string]: unknown }[]): string {
  const words = by.map((r) => {
    switch (r.kind) {
      case "role": return ROLE_WORDS[String(r.role)] ?? String(r.role).replace(/_/g, " ");
      case "title": return String(r.title);
      case "person": return String(r.name || r.email);
      case "group": return "a staff group";
      case "field": return "the person the form names";
      default: return "";
    }
  });
  return [...new Set(words.filter(Boolean))].join(" or ");
}

/**
 * A signature signed after filing (signOff): not filled in here, but shown where it goes, so
 * whoever fills the form in sees it's coming and who signs it. Its signer's own questions (the
 * date signed) go with it. Reopening an entry, it shows the signature once signed.
 */
function SignOffSlot({ field: f, doc, value, editing }: { field: Field; doc: FormDoc; value: unknown; editing: boolean }) {
  const who = signersInWords(f.signOff?.by ?? []);
  const also = (f.signOff?.fields ?? []).map((id) => doc.fields.find((x) => x.id === id)?.label || id);
  const signed = typeof value === "string" && value !== "";
  return (
    <div>
      <FieldLabel label={f.label} />
      {signed ? (
        <img src={value} alt="Signature" className="h-24 max-w-[320px] rounded border border-hairline bg-white object-contain" />
      ) : (
        <p className="flex items-start gap-2 rounded-input border border-dashed border-strongline bg-subtle/40 px-3 py-2.5 text-label text-muted">
          <PenLine className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {editing ? "Not signed yet. " : "Signed after this is filed. "}
            {who ? `${who.charAt(0).toUpperCase()}${who.slice(1)} ${editing ? "signs it on the entry" : "is asked to sign it on the entry"}` : "It's signed on the entry"}
            {also.length ? `, and fills in ${also.join(" and ")}` : ""}.
          </span>
        </p>
      )}
    </div>
  );
}

function SiteSelect({ inputId, value, onChange, disabled, slug }: { inputId: string; value: string; onChange: (v: unknown, auto?: boolean) => void; disabled?: boolean; slug?: string }) {
  const { data: sites, isLoading } = useSites(false, true, slug);
  return <LocatedSiteSelect id={inputId} sites={sites} value={value} onChange={onChange} disabled={disabled} loading={isLoading} className="min-h-[44px] md:min-h-9" />;
}

interface ResidentValue {
  id: string;
  name: string;
  unit?: string;
  /** Case management: the funded program they live under, for the form's rules ({field}.program). The server sets it again on filing. */
  program?: string;
}

function ResidentPicker({ siteCode, highAcuityOnly, value, onChange, disabled, needsSite }: { siteCode: string | null; highAcuityOnly?: boolean; value?: ResidentValue; onChange: (v: unknown) => void; disabled?: boolean; needsSite: string }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(!value);
  // The list drops down only while the search box is in use; it closes on a pick, Escape or a tap outside.
  const [showList, setShowList] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showList) return;
    const close = (e: PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setShowList(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [showList]);
  const { data, isLoading } = useTenants(siteCode ?? undefined, "active", Boolean(siteCode) && open && !disabled);
  if (value?.id && !open) {
    return (
      <div className="flex min-h-[44px] items-center gap-2 rounded-input border border-navy bg-navsel px-3 py-1.5 text-body text-ink md:min-h-9 touch:min-h-11">
        <span className="min-w-0 flex-1 truncate font-semibold">{value.name}{value.unit ? <span className="font-normal text-muted"> · {value.unit}</span> : null}</span>
        {!disabled && <button type="button" onClick={() => { setOpen(true); setShowList(true); onChange(undefined); }} className="text-label font-semibold text-accent">Change</button>}
      </div>
    );
  }
  // One height with the site box above it: 36px on a computer, 44px on a phone or iPad.
  if (!siteCode) return <p className="flex min-h-[44px] items-center rounded-input border border-dashed border-strongline px-3 py-1.5 text-label text-muted md:min-h-9 touch:min-h-11">{needsSite}</p>;
  const needle = q.trim().toLowerCase();
  const people = (data?.items ?? []).filter((t) => t.movedIn !== false).filter((t) => !highAcuityOnly || t.highAcuity).filter((t) => !needle || t.displayName.toLowerCase().includes(needle) || `${t.firstName} ${t.lastName}`.toLowerCase().includes(needle) || (t.unit ?? "").toLowerCase().includes(needle) || (t.formerNames ?? []).some((n) => n.toLowerCase().includes(needle)));
  return (
    <div ref={boxRef} className="relative">
      <div className={cn("relative rounded-input border bg-surface", showList ? "border-navy" : "border-hairline")}>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setShowList(true); }}
          onFocus={() => setShowList(true)}
          onClick={() => setShowList(true)}
          onKeyDown={(e) => { if (e.key === "Escape") setShowList(false); }}
          placeholder="Search name or room…"
          disabled={disabled}
          autoFocus={showList}
          role="combobox"
          aria-expanded={showList}
          className="min-h-[42px] w-full bg-transparent py-1.5 pl-9 pr-9 text-body text-ink outline-none md:min-h-[34px] touch:min-h-[42px]"
        />
        <ChevronDown className={cn("pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted transition-transform", showList && "rotate-180")} />
      </div>
      {showList && (
      <ul role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-input border border-hairline bg-surface p-1 shadow-lg">
        {isLoading && <li className="px-2 py-2 text-label text-muted">Loading the roster…</li>}
        {people.slice(0, 200).map((t) => (
          <li key={t.id}>
            <button type="button" role="option" aria-selected={false} onClick={() => { onChange({ id: t.id, name: t.displayName, unit: t.unit ?? undefined, ...(t.program ? { program: t.program } : {}) }); setOpen(false); setShowList(false); setQ(""); }} className="flex min-h-[40px] w-full items-center gap-2 rounded px-2 text-left text-body text-ink hover:bg-rowhover">
              <span className="min-w-0 flex-1 truncate">{t.displayName}</span>
              {t.unit && <span className="text-micro text-muted">{t.unit}</span>}
            </button>
          </li>
        ))}
        {!isLoading && !people.length && <li className="px-2 py-2 text-label text-muted">Nobody matches.</li>}
      </ul>
      )}
    </div>
  );
}

/** A read-only list of answers — the entry view, the confirmation summary and printouts. */
export function AnswerList({ doc, values, slug, compact }: { doc: FormDoc; values: Values; slug?: string; compact?: boolean }) {
  // Signatures signed after filing show too: signed, or waiting for it.
  const visible = visibleFieldIds(doc, values, { includeAdminOnly: true, includeSignOff: true });
  const later = signOffFieldIds(doc);
  return (
    <dl className={cn("divide-y divide-hairline", compact && "text-label")}>
      {doc.fields.map((f) => {
        if (f.type === "section" && visible.has(f.id)) return <dt key={f.id} className="pb-1 pt-4 font-heading text-body font-extrabold text-ink">{f.label}</dt>;
        if (!isInputField(f) || !visible.has(f.id)) return null;
        const v = values[f.id];
        return (
          <div key={f.id} className="grid gap-1 py-2.5 sm:grid-cols-[minmax(140px,32%)_1fr] sm:gap-4">
            <dt className="text-label font-semibold text-muted">{f.label || f.id}{f.adminOnly && <span className="ml-1 text-micro font-normal">(admin)</span>}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words text-body text-ink">
              {f.signOff && later.has(f.id) && (v === undefined || v === "") ? <span className="text-muted">Waiting for sign-off</span> : <AnswerValue field={f} value={v} slug={slug} />}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function AnswerValue({ field: f, value, slug }: { field: Field; value: unknown; slug?: string }) {
  if (value === undefined || value === null || value === "") return <span className="text-muted">—</span>;
  // An entry's history keeps a signature only as "signed", never its image.
  if (f.type === "signature" && value === "signed") return <>Signed</>;
  if (f.type === "signature" && typeof value === "string") return <img src={value} alt="Signature" className="h-24 max-w-[320px] rounded border border-hairline bg-white object-contain" />;
  if (f.type === "file" && Array.isArray(value)) {
    return (
      <ul className="space-y-1">
        {(value as UploadedFile[]).map((file) => (
          <li key={file.id}>
            {slug ? <a href={fillApi.fileUrl(slug, file.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-accent hover:underline"><Paperclip className="h-3.5 w-3.5" />{file.name}</a> : file.name}
            <span className="ml-1.5 text-micro text-muted">{formatBytes(file.size)}</span>
          </li>
        ))}
      </ul>
    );
  }
  if (f.type === "repeater" && Array.isArray(value)) {
    const subs = (f.fields ?? []).filter(isInputField);
    return (
      <div className="overflow-x-auto">
        <table className="text-label">
          <thead><tr>{subs.map((s) => <th key={s.id} className="pb-1 pr-4 text-left font-semibold text-muted">{s.label}</th>)}</tr></thead>
          <tbody>{(value as Values[]).map((row, i) => <tr key={i} className="border-t border-hairline">{subs.map((s) => <td key={s.id} className="py-1 pr-4">{formatValue(s, row[s.id])}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (f.type === "likert" && value && typeof value === "object") {
    return (
      <ul>
        {(f.statements ?? []).map((r) => {
          const col = (value as Record<string, string>)[r.value];
          return col ? <li key={r.value}><span className="text-muted">{r.label}:</span> {f.choices?.find((c) => c.value === col)?.label ?? col}</li> : null;
        })}
      </ul>
    );
  }
  return <>{formatValue(f, value)}</>;
}

/** Job titles in the system, fetched once per page (signed-in people only; nothing is offered otherwise). */
let titlesPromise: Promise<string[]> | null = null;
function loadJobTitles(): Promise<string[]> {
  titlesPromise ??= api.get<{ titles: string[] }>("/home/job-titles").then((r) => r.titles).catch(() => {
    titlesPromise = null;
    return [];
  });
  return titlesPromise;
}

/**
 * A text box that offers the system's job titles as people type: pick one from
 * the list (click, or arrows and Enter), or keep what they typed, which is
 * kept as written even when it's not on the list.
 */
function SuggestInput({ id, value, placeholder, maxLength, disabled, invalid, onChange }: { id: string; value: string; placeholder?: string; maxLength?: number; disabled?: boolean; invalid: string; onChange: (v: string) => void }) {
  const [titles, setTitles] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    let live = true;
    void loadJobTitles().then((t) => live && setTitles(t));
    return () => {
      live = false;
    };
  }, []);
  const q = value.trim().toLowerCase();
  // Titles that start with what's typed come first, then ones that contain it.
  const matches = useMemo(() => {
    if (!q) return titles.slice(0, 50);
    // Initials, leaving out small words: "Assistant Program Director" → apd, "Vice President of Operations" → vpo.
    const initials = (t: string) => t.toLowerCase().split(/[^a-z]+/).filter((w) => w && !["of", "and", "the", "for", "to"].includes(w)).map((w) => w[0]).join("");
    const starts = titles.filter((t) => t.toLowerCase().startsWith(q));
    const byInitials = /^[a-z]{2,6}$/.test(q) ? titles.filter((t) => !starts.includes(t) && initials(t).startsWith(q)) : [];
    const has = titles.filter((t) => !starts.includes(t) && !byInitials.includes(t) && t.toLowerCase().includes(q));
    return [...starts, ...byInitials, ...has].slice(0, 50);
  }, [titles, q]);
  const exact = titles.some((t) => t.toLowerCase() === q);
  const pick = (t: string) => {
    onChange(t);
    setOpen(false);
    setActive(-1);
  };
  const listId = `${id}-titles`;
  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-expanded={open && matches.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete="off"
        disabled={disabled}
        onFocus={() => setOpen(true)}
        // After a pick's mousedown, so a click on the list lands first.
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, -1));
          } else if (e.key === "Enter" && open && active >= 0 && matches[active]) {
            e.preventDefault();
            pick(matches[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className={cn("min-h-[44px] md:min-h-9", invalid)}
      />
      {open && !disabled && (matches.length > 0 || q) && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-input border border-hairline bg-surface py-1 shadow-lg">
          {matches.map((t, i) => (
            <li
              key={t}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(t);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn("cursor-pointer px-3 py-2 text-body text-ink", i === active && "bg-navsel", t === value && "font-semibold")}
            >
              {t}
            </li>
          ))}
          {q && !exact && (
            <li role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); pick(value.trim()); }} className="cursor-pointer border-t border-hairline px-3 py-2 text-label text-muted">
              Use “{value.trim()}” (new job title)
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
