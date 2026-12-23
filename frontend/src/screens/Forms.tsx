import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft, ChevronRight, ExternalLink, Lock, Pin, QrCode } from "lucide-react";
import { api } from "@/lib/api";
import { Page } from "@/components/shell/AppShell";
import { PhoneHeader } from "@/components/shell/PhoneHeader";
import { usePinToggle } from "@/components/shell/navData";
import { Tag } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/input";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { useAuth } from "@/lib/auth";
import { canOpenForm, formIcon, formLinkIcon, formNeeds, isInternalForm } from "@/lib/formIcons";
import { useForms } from "@/lib/queries";
import { useTourSample } from "@/lib/tour/store";
import type { FormCategory, FormLink } from "@/lib/types";
import { useSearchParam } from "@/lib/useSearchParam";
import { cn } from "@/lib/utils";
import { PageHelp } from "@/components/PageHelp";
import { t } from "@/lib/i18n";

/**
 * The Forms page: every form Lantern staff fill out, in one place to browse,
 * filter and pin. Home (screens/Home) is for the day's work; this is where the
 * forms live, and the sidebar's single Forms entry comes here.
 *
 * - tablet and desktop: pinned forms in a row, then a card per category with
 *   its description and its forms listed inside, so any form is one click
 *   away. A category's name opens its full page. The filter narrows the cards;
 * - phone: pinned forms, and category tiles that open a list.
 *
 * The chosen group lives in the URL (?category=<id>, "pinned" or "all") so
 * other screens can link straight to one. The phone's Home shows the same
 * tiles (PhoneForms), since a phone has no sidebar to reach this page from.
 */
const FAVORITES = "pinned";
const ALL = "all";

/** A category id, FAVORITES, ALL, or null = nothing picked yet. */
type Selection = string | null;

/** The catalog, the filter and the chosen group: everything the Forms page and the phone's Home share. */
export function useCatalogBrowser() {
  const { can } = useAuth();
  const { data, isLoading, isError } = useForms();
  const [q, setQ] = useState("");
  const [askedRaw, setPick] = useSearchParam("category");
  // "favorites" was this group's name before it became Pinned; old links still land on it.
  const asked = askedRaw === "favorites" ? FAVORITES : askedRaw;
  const toggleFavorite = usePinToggle();

  // The welcome tour has its search typed in here; its sample forms leave with it, and so does the search.
  const sample = useTourSample();
  useEffect(() => {
    if (!sample) setQ("");
  }, [sample]);

  const categories = useMemo(() => data?.categories ?? [], [data]);
  const favorites = useMemo(() => new Set(data?.favorites ?? []), [data]);
  // A category that no longer exists (an old link) means "nothing picked", not an empty page.
  const pick: Selection = asked === FAVORITES || asked === ALL || (asked && categories.some((c) => c.id === asked)) ? asked : null;
  const searching = q.trim() !== "";
  const totalForms = categories.reduce((n, c) => n + c.forms.length, 0);

  const favoriteForms = useMemo(() => {
    const byId = new Map(categories.flatMap((c) => c.forms.map((f) => [f.id, { form: f, category: c }] as const)));
    return (data?.favorites ?? []).map((id) => byId.get(id)).filter((x): x is Entry => Boolean(x));
  }, [categories, data]);

  const matchingFlat = useMemo(
    () => filterCatalog(categories, q, pick, favorites).flatMap((c) => c.forms.map((form) => ({ form, category: c }))),
    [categories, q, pick, favorites]
  );
  const searchResults = useMemo(
    () => (searching ? filterCatalog(categories, q, null, favorites).flatMap((c) => c.forms.map((form) => ({ form, category: c }))) : []),
    [categories, q, searching, favorites]
  );

  const star = (form: FormLink) => toggleFavorite(form, favorites.has(form.id));
  const cardProps = (e: Entry) => ({ form: e.form, category: e.category, favorite: favorites.has(e.form.id), onToggleFavorite: () => star(e.form) });

  const empty = isLoading ? (
    <LoadingState />
  ) : isError ? (
    <EmptyState title={t("The forms didn't load")} hint={t("Check your connection and refresh the page. If it keeps happening, contact the IT Team.")} />
  ) : categories.length === 0 ? (
    <EmptyState title={t("No forms yet")} hint={can("forms.manage") ? t("Add some in Admin → Forms catalog.") : t("An administrator hasn't set up the forms yet.")} />
  ) : null;

  return { q, setQ, pick, setPick, searching, categories, favorites, favoriteForms, totalForms, matchingFlat, searchResults, cardProps, empty };
}

export type CatalogBrowser = ReturnType<typeof useCatalogBrowser>;

export function FormsPage() {
  const c = useCatalogBrowser();
  const { q, setQ, searching, searchResults, totalForms } = c;
  const searchRef = useRef<HTMLInputElement>(null);
  const phoneSearchRef = useRef<HTMLInputElement>(null);

  // "/" jumps to whichever filter box is on screen.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      e.preventDefault();
      const visible = [searchRef.current, phoneSearchRef.current].find((el) => el && el.offsetParent !== null);
      visible?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const summary = searching
    ? searchResults.length === 0
      ? t("No forms match “{q}”", { q: q.trim() })
      : t("{n} of {total} forms match “{q}”", { n: searchResults.length, total: totalForms, q: q.trim() })
    : totalForms === 1
      ? t("1 form · pin the ones you use most to keep them one tap away")
      : t("{n} forms · pin the ones you use most to keep them one tap away", { n: totalForms });
  const helpText = t("Every form open to you, by category. Search, pin the ones you use most, and open one to fill it in.");

  return (
    <div className="flex min-h-full flex-col">
      {/* ── Phone ─────────────────────────────────────────────────────── */}
      <PhoneHeader title={t("Forms")} subtitle={formCount(totalForms)} enter help={{ article: "filling-forms", text: helpText }}>
        <div data-tour="forms-search" className="enter-up mt-3">
          <SearchInput ref={phoneSearchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter forms")} aria-label={t("Filter forms")} />
        </div>
      </PhoneHeader>
      <div className="flex flex-col gap-4 px-4 py-4 md:hidden">
        {!searching && <ShareStrip />}
        <PhoneForms c={c} />
      </div>

      {/* ── Tablet and desktop ────────────────────────────────────────── */}
      <Page className="hidden w-full !pt-0 md:block">
        <section aria-labelledby="forms-title">
          {/* Stays put while the page scrolls under it, so the filter is always in reach. */}
          {/* z-20: above the cards' pin buttons (z-10), which otherwise drew over it while scrolling. */}
          <div className="glass-chrome sticky top-3 z-20 mb-4 mt-6 rounded-card px-5 py-4">
            <div className="enter-up flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <h1 id="forms-title" className="text-title font-heading font-extrabold text-ink xl:text-display">{t("Forms")}</h1>
                  <PageHelp article="filling-forms">{helpText}</PageHelp>
                </div>
                <p className="mt-1 text-body text-muted" aria-live="polite">{summary}</p>
              </div>
              <div data-tour="forms-search" className="w-[300px] xl:w-[380px]">
                <SearchInput ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter forms")} aria-label={t("Filter forms")} />
              </div>
            </div>
          </div>
          {!searching && <ShareStrip className="mb-4 mt-3" />}
          <div data-tour="forms-browser">
            {c.empty ?? <CategorySections c={c} />}
          </div>
        </section>
      </Page>
    </div>
  );
}

/**
 * "Share with people outside Lantern": the forms this person can hand out with
 * their own link and QR code (GET /share/mine/forms), each a button to it, so
 * nobody has to find "Share it" on each form. Hidden when there are none.
 */
function ShareStrip({ className }: { className?: string }) {
  const { data } = useQuery({ queryKey: ["share", "mine"], queryFn: () => api.get<{ forms: { id: string; slug: string; title: string; hasLink: boolean }[] }>("/share/mine/forms") });
  if (!data?.forms.length) return null;
  return (
    <section aria-labelledby="share-strip" className={cn("rounded-card border border-hairline bg-surface p-4", className)}>
      <div className="flex items-center gap-2">
        <QrCode className="h-4 w-4 text-accent dark:text-white" aria-hidden />
        <h2 id="share-strip" className="font-heading text-body-lg font-extrabold text-ink">{t("Share with people outside Lantern")}</h2>
      </div>
      <p className="mt-0.5 text-label text-muted">{t("Your own link and QR code for each. Anyone you give it to can fill it in without an account, and you see what they send.")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {data.forms.map((f) => (
          <Link key={f.id} to={`/f/${f.slug}/share`} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-pill border border-hairline px-3 text-label font-semibold text-ink hover:bg-navsel/60">
            {f.title}
            <span className="text-caption font-medium text-muted">· {f.hasLink ? t("my QR code") : t("get my link")}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/**
 * The phone's forms: pinned ones in a row, then a tile per category that opens
 * its list (or the filter's matches). Used by the Forms page and the phone's Home.
 */
export function PhoneForms({ c, after, hidePinned = false }: { c: CatalogBrowser; after?: React.ReactNode; /** Home shows pinned forms in "Start a form" already. */ hidePinned?: boolean }) {
  const { setQ, pick, setPick, searching, searchResults, matchingFlat, categories, favorites, favoriteForms, totalForms } = c;
  if (c.empty) return <>{c.empty}</>;
  if (searching || pick) {
    return (
      <PhoneFormList
        title={searching ? t("Results") : pick === FAVORITES ? t("Pinned") : pick === ALL ? t("All forms") : categories.find((x) => x.id === pick)?.name ?? ""}
        searching={searching}
        pinned={!searching && pick === FAVORITES}
        entries={searching ? searchResults : matchingFlat}
        favorites={favorites}
        onBack={() => {
          setQ("");
          setPick(null);
        }}
      />
    );
  }
  return (
    <>
      {favoriteForms.length > 0 && !hidePinned && (
        <section className="enter-up">
          <h2 className="mb-2 flex items-center gap-1.5 text-body-lg font-heading font-extrabold text-ink">
            <Pin className="h-4 w-4 fill-status-amberDot text-status-amberDot" /> {t("Pinned")}
          </h2>
          <div className="chiprow -mx-4 flex gap-2 overflow-x-auto px-4">
            {favoriteForms.map((e) => {
              const Icon = formLinkIcon(e.form, e.category.icon);
              return (
                <FormLinkWrap key={e.form.id} form={e.form} className="flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-pill border border-hairline bg-surface pl-1.5 pr-3.5 text-body font-bold text-ink">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navsel text-accent dark:text-white">
                    <Icon className="h-4 w-4" />
                  </span>
                  {e.form.title}
                </FormLinkWrap>
              );
            })}
          </div>
        </section>
      )}
      <section data-tour="home-forms">
        <div className="enter-up mb-2 flex items-baseline justify-between">
          <h2 className="text-body-lg font-heading font-extrabold text-ink">{t("All forms")}</h2>
          <span className="text-label text-muted">{formCount(totalForms)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {categories.map((cat) => {
            const Icon = formIcon(cat.icon);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setPick(cat.id)}
                className="enter-up flex min-h-[96px] flex-col items-start gap-2.5 rounded-card border border-hairline bg-surface p-3 text-left active:bg-rowhover"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-input bg-navy text-navy-fg">
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <span>
                  <span className="block text-body font-bold leading-snug text-ink">{cat.name}</span>
                  <span className="block text-caption text-muted">{formCount(cat.forms.length)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
      {after}
    </>
  );
}

type Entry = { form: FormLink; category: FormCategory };

/** "1 form", "12 forms". */
function formCount(n: number) {
  return n === 1 ? t("1 form") : t("{n} forms", { n });
}

function greetingWord() {
  const h = new Date().getHours();
  return h < 12 ? t("Good morning") : h < 17 ? t("Good afternoon") : t("Good evening");
}

/**
 * Every word typed must appear somewhere in the form's title, description,
 * keywords or its category's name, so "petty report" finds the Petty Cash
 * Report Form and "tenant updater" finds the roster.
 */
function filterCatalog(categories: FormCategory[], q: string, pick: Selection, favorites: Set<string>): FormCategory[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return categories
    .filter((c) => pick === null || pick === ALL || pick === FAVORITES || c.id === pick)
    .map((c) => ({
      ...c,
      forms: c.forms.filter((f) => {
        if (pick === FAVORITES && !favorites.has(f.id)) return false;
        if (!words.length) return true;
        const hay = [f.title, f.description, f.keywords, f.badge, c.name].filter(Boolean).join(" ").toLowerCase();
        return words.every((w) => hay.includes(w));
      }),
    }))
    .filter((c) => c.forms.length > 0);
}

/** Where a link out goes, in words staff recognise. */
function whereLabel(url: string) {
  try {
    const host = new URL(url).hostname;
    if (host === "forms.lanterncommunity.org") return t("Old forms site");
    if (host.endsWith("sharepoint.com")) return "SharePoint";
    if (host.endsWith("zendesk.com")) return "Zendesk";
    return host.replace(/^www\./, "");
  } catch {
    return t("Opens in a new tab");
  }
}

/** A catalog form as a link: in-app forms route here, everything else opens a new tab. */
function FormLinkWrap({ form, className, children }: { form: FormLink; className?: string; children: React.ReactNode }) {
  return isInternalForm(form.url) ? (
    <Link to={form.url} className={className}>{children}</Link>
  ) : (
    <a href={form.url} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>
  );
}

function StarButton({ form, favorite, onToggle, className }: { form: FormLink; favorite: boolean; onToggle: () => Promise<boolean>; className?: string }) {
  // A refused pin shakes, red, once (see .pin-refused).
  const [refused, setRefused] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (!(await onToggle())) setRefused(true);
      }}
      aria-pressed={favorite}
      data-tour="pin"
      aria-label={favorite ? t("Unpin {form}", { form: form.title }) : t("Pin {form}", { form: form.title })}
      title={favorite ? t("Unpin") : t("Pin")}
      className={cn("relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-input text-muted hover:bg-subtle hover:text-ink", className)}
    >
      <Pin
        onAnimationEnd={() => setRefused(false)}
        className={cn("h-[18px] w-[18px]", favorite && "fill-status-amberDot text-status-amberDot", refused && "pin-refused text-status-redText")}
      />
    </button>
  );
}

/**
 * A form as a card: icon, star, title, description, and where it opens. The
 * title is the link and stretches over the whole card; the star sits above it.
 */
function FormCard({ form, category, favorite, onToggleFavorite, showCategory = false }: Entry & { favorite: boolean; onToggleFavorite: () => Promise<boolean>; showCategory?: boolean }) {
  const { can } = useAuth();
  const internal = isInternalForm(form.url);
  const locked = !canOpenForm(form.url, can);
  const Icon = formLinkIcon(form, category.icon);
  const title = (
    <>
      {form.title}
      {form.badge && <Tag tone={form.badge.toLowerCase() === "new" ? "accent" : "amber"}>{form.badge}</Tag>}
    </>
  );
  const titleClass = "flex flex-wrap items-center gap-x-2 gap-y-1 text-body-lg font-bold leading-snug after:absolute after:inset-0 after:rounded-card";

  return (
    <li
      className={cn(
        "enter-up group relative flex min-h-[172px] flex-col gap-3 rounded-card border border-hairline bg-surface p-4 shadow-card transition-[border-color,box-shadow]",
        !locked && "hover:border-strongline hover:shadow-[0_6px_18px_rgba(35,42,58,0.08)]"
      )}
    >
      <div className="flex items-start justify-between">
        <span className={cn("flex h-11 w-11 items-center justify-center rounded-[11px]", locked ? "bg-subtle text-muted" : "bg-navsel text-accent dark:text-white")}>
          {locked ? <Lock className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
        </span>
        <StarButton form={form} favorite={favorite} onToggle={onToggleFavorite} className="-mr-2 -mt-2" />
      </div>
      <div className="min-w-0">
        {locked ? (
          <span className={cn(titleClass, "text-muted after:hidden")} aria-disabled>{title}</span>
        ) : internal ? (
          <Link to={form.url} className={cn(titleClass, "text-ink")}>{title}</Link>
        ) : (
          <a href={form.url} target="_blank" rel="noopener noreferrer" className={cn(titleClass, "text-ink")}>{title}</a>
        )}
        <p className="mt-1 line-clamp-2 text-label leading-snug text-muted">{locked ? t(formNeeds(form.url)?.hint ?? "") : form.description}</p>
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-hairline pt-2.5 text-label font-semibold">
        {locked ? (
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-muted"><Lock className="h-3.5 w-3.5" /> {t("Needs access")}</span>
        ) : internal ? (
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-accent dark:text-white">
            {t("Opens here")} <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        ) : (
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-muted">
            {whereLabel(form.url)} <ExternalLink className="h-3.5 w-3.5" aria-label={t("Opens in a new tab")} />
          </span>
        )}
        {showCategory && <span className="min-w-0 truncate font-medium text-muted">{category.name}</span>}
      </div>
    </li>
  );
}

function NoMatch({ searching, favorites }: { searching: boolean; favorites: boolean }) {
  return (
    <div className="enter-up rounded-card border border-dashed border-strongline bg-surface px-6 py-10 text-center">
      <p className="text-body-lg font-bold text-ink">{searching ? t("No forms match that") : favorites ? t("Nothing pinned yet") : t("Nothing here")}</p>
      <p className="mt-1 text-label text-muted">
        {searching ? t("Try another word, or ask the help desk if a form is missing.") : t("Tap the star on any form to keep it here.")}
      </p>
    </div>
  );
}

const sectionId = (id: string) => `forms-${id}`;

/**
 * Tablet and desktop. Nothing picked: pinned forms, then a card per category
 * with its forms listed inside. Opening one (?category=<id>, so it can be
 * linked to and Back works) shows its forms as full cards with their
 * descriptions. Typing in the filter narrows every card at once.
 */
function CategorySections({ c }: { c: CatalogBrowser }) {
  const { q, setQ, pick, setPick, searching, categories, favorites, favoriteForms, cardProps } = c;
  const shown = useMemo(() => filterCatalog(categories, q, null, favorites), [categories, q, favorites]);
  const grid = "grid gap-3 md:grid-cols-2 xl:grid-cols-3 xl:gap-3.5";

  const heading = (id: string, label: React.ReactNode, n: number) => (
    <div className="mb-3 flex items-baseline gap-2.5">
      <h2 id={`${sectionId(id)}-title`} className="flex items-center gap-2 text-lead font-heading font-extrabold text-ink xl:text-title-sm">{label}</h2>
      <span className="text-label text-muted">{formCount(n)}</span>
    </div>
  );
  const cards = (entries: Entry[], showCategory = false) => (
    <ul className={grid}>
      {entries.map((e) => (
        <FormCard key={e.form.id} {...cardProps(e)} showCategory={showCategory} />
      ))}
    </ul>
  );

  // One category (or Pinned, or every form) open.
  if (pick && !searching) {
    const cat = categories.find((x) => x.id === pick);
    const Icon = cat ? formIcon(cat.icon) : Pin;
    const entries: Entry[] =
      pick === FAVORITES ? favoriteForms : pick === ALL ? categories.flatMap((x) => x.forms.map((form) => ({ form, category: x }))) : (cat?.forms ?? []).map((form) => ({ form, category: cat! }));
    const title = pick === FAVORITES ? t("Pinned") : pick === ALL ? t("All forms") : cat?.name ?? "";
    return (
      <div className="py-4">
        <button
          type="button"
          onClick={() => {
            setQ("");
            setPick(null);
          }}
          className="enter-up -ml-2 mb-2 inline-flex min-h-[40px] items-center gap-1 rounded-input px-2 text-body font-bold text-accent hover:bg-rowhover dark:text-white"
        >
          <ChevronLeft className="h-[18px] w-[18px]" /> {t("All categories")}
        </button>
        <section aria-labelledby={`${sectionId(pick)}-title`} className="enter-up">
          {heading(pick, <><Icon className={cn("h-[18px] w-[18px]", pick === FAVORITES ? "fill-status-amberDot text-status-amberDot" : "text-muted")} /> {title}</>, entries.length)}
          {entries.length === 0 ? <NoMatch searching={false} favorites={pick === FAVORITES} /> : cards(entries, pick === FAVORITES || pick === ALL)}
        </section>
      </div>
    );
  }

  // Nothing picked, or filtering: pinned forms in a row, then a card per
  // category with its forms listed inside (the filter narrows the rows, and a
  // card with nothing left drops out).
  if (searching && shown.length === 0) return <NoMatch searching favorites={false} />;
  return (
    <div className="flex flex-col gap-6 py-4">
      {!searching && favoriteForms.length > 0 && (
        <section aria-labelledby={`${sectionId(FAVORITES)}-title`} className="enter-up">
          <h2 id={`${sectionId(FAVORITES)}-title`} className="mb-2 flex items-center gap-1.5 text-body font-heading font-extrabold text-ink">
            <Pin className="h-4 w-4 fill-status-amberDot text-status-amberDot" /> {t("Pinned")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {favoriteForms.map((e) => {
              const Icon = formLinkIcon(e.form, e.category.icon);
              return (
                <FormLinkWrap key={e.form.id} form={e.form} className="flex h-10 items-center gap-2 rounded-pill border border-hairline bg-surface pl-1.5 pr-3.5 text-body font-bold text-ink hover:border-strongline hover:bg-rowhover">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-navsel text-accent dark:text-white">
                    <Icon className="h-[15px] w-[15px]" />
                  </span>
                  {e.form.title}
                </FormLinkWrap>
              );
            })}
          </div>
        </section>
      )}
      {/* Cards in a row share a height (stretch), so the grid stays even however many forms each holds. */}
      <ul className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3 xl:gap-4">
        {shown.map((cat) => (
          <li key={cat.id} className="flex">
            <CategoryCard category={cat} favorites={favorites} onToggleFavorite={(f) => cardProps({ form: f, category: cat }).onToggleFavorite()} limit={searching ? null : CARD_ROWS} onOpen={() => setPick(cat.id)} />
          </li>
        ))}
      </ul>
      {!searching && (
        <button type="button" onClick={() => setPick(ALL)} className="enter-up inline-flex min-h-[32px] items-center self-start text-label font-semibold text-accent hover:underline dark:text-white touch:min-h-11">
          {t("See every form with its description")}
        </button>
      )}
    </div>
  );
}

/** Forms listed in a category card; past this it offers "View more". */
const CARD_ROWS = 5;

/**
 * A category as a card: its icon, name and description, and its forms as
 * rows to open in one click (each with its pin). The name, and "View more"
 * when there are more than fit, open the category's full page.
 */
function CategoryCard({ category, favorites, onToggleFavorite, limit, onOpen }: {
  category: FormCategory;
  favorites: Set<string>;
  onToggleFavorite: (form: FormLink) => Promise<boolean>;
  /** Rows to show; null = every one (while filtering). */
  limit: number | null;
  onOpen: () => void;
}) {
  const { can } = useAuth();
  const Icon = formIcon(category.icon);
  const n = category.forms.length;
  const rows = limit === null ? category.forms : category.forms.slice(0, limit);
  return (
    <section aria-labelledby={`${sectionId(category.id)}-title`} className="enter-up flex w-full flex-col rounded-card border border-hairline bg-surface shadow-card">
      <button type="button" onClick={onOpen} className="group flex items-start gap-3 rounded-t-card border-b border-hairline px-4 pb-3 pt-4 text-left hover:bg-rowhover">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-navy text-navy-fg">
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span id={`${sectionId(category.id)}-title`} className="font-heading text-body-lg font-bold leading-snug text-ink">{category.name}</span>
            <span className="text-caption text-muted">{formCount(n)}</span>
          </span>
          {/* Always two lines' room, so the headers line up across a row. */}
          <span className="mt-0.5 line-clamp-2 block min-h-[2.75em] text-label leading-snug text-muted">{category.description}</span>
        </span>
        <ChevronRight className="mt-2.5 h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
      <ul className="flex-1 py-1">
        {rows.map((form) => {
          const locked = !canOpenForm(form.url, can);
          const internal = isInternalForm(form.url);
          const RowIcon = formLinkIcon(form, category.icon);
          const body = (
            <>
              <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-input", locked ? "bg-subtle text-muted" : "bg-navsel text-accent dark:text-white")}>
                {locked ? <Lock className="h-4 w-4" /> : <RowIcon className="h-4 w-4" />}
              </span>
              {/* A long name takes a second line rather than losing its end ("Supportive Housing Incident Re…"). */}
              <span className={cn("line-clamp-2 min-w-0 flex-1 text-body font-semibold leading-snug", locked ? "text-muted" : "text-ink")}>
                {form.title}
                {form.badge && <Tag tone={form.badge.toLowerCase() === "new" ? "accent" : "amber"} className="ml-1.5">{form.badge}</Tag>}
              </span>
              {!locked && !internal && <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted" aria-label={t("Opens in a new tab")} />}
            </>
          );
          const rowClass = "flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pl-3";
          return (
            <li key={form.id} className="group/row flex items-center gap-1 pr-2 hover:bg-rowhover">
              {locked ? (
                <div className={rowClass} aria-disabled title={t(formNeeds(form.url)?.hint ?? "")}>{body}</div>
              ) : (
                <FormLinkWrap form={form} className={rowClass}>{body}</FormLinkWrap>
              )}
              <StarButton
                form={form}
                favorite={favorites.has(form.id)}
                onToggle={() => onToggleFavorite(form)}
                // A touch screen has no hover: the pin shows, quieter, at finger size.
                className={cn("h-8 w-8 touch:h-11 touch:w-11", !favorites.has(form.id) && "opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100 touch:opacity-60")}
              />
            </li>
          );
        })}
      </ul>
      {limit !== null && n > limit && (
        <button type="button" onClick={onOpen} className="flex items-center justify-between gap-2 rounded-b-card border-t border-hairline px-4 py-2.5 text-left text-label font-semibold text-accent hover:bg-rowhover dark:text-white">
          {t("View {n} more", { n: n - limit })} <span className="text-muted">{t("({n} in all)", { n })}</span>
          <ChevronRight className="ml-auto h-4 w-4" aria-hidden />
        </button>
      )}
    </section>
  );
}

function PhoneFormList({ title, searching, pinned, entries, favorites, onBack }: { title: string; searching: boolean; pinned: boolean; entries: Entry[]; favorites: Set<string>; onBack: () => void }) {
  const { can } = useAuth();
  return (
    <section className="flex flex-col gap-2.5">
      <button type="button" onClick={onBack} className="enter-up -ml-2 inline-flex min-h-[44px] items-center gap-1 self-start px-2 text-body font-bold text-accent dark:text-white">
        <ChevronLeft className="h-[18px] w-[18px]" /> {t("All forms")}
      </button>
      <div className="enter-up flex items-baseline gap-2">
        <h2 className="text-title-sm font-heading font-extrabold text-ink">{title}</h2>
        <span className="text-label text-muted">{formCount(entries.length)}</span>
      </div>
      {entries.length === 0 ? (
        <NoMatch searching={searching} favorites={pinned} />
      ) : (
        <ul className="overflow-hidden rounded-card border border-hairline bg-surface">
          {entries.map(({ form, category }) => {
            const locked = !canOpenForm(form.url, can);
            const internal = isInternalForm(form.url);
            const Icon = formLinkIcon(form, category.icon);
            const body = (
              <>
                <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-input", locked ? "bg-subtle text-muted" : "bg-navsel text-accent dark:text-white")}>
                  {locked ? <Lock className="h-[18px] w-[18px]" /> : <Icon className="h-[18px] w-[18px]" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("flex flex-wrap items-center gap-1.5 text-body-lg font-bold leading-snug", locked ? "text-muted" : "text-ink")}>
                    {form.title}
                    {form.badge && <Tag tone={form.badge.toLowerCase() === "new" ? "accent" : "amber"}>{form.badge}</Tag>}
                    {favorites.has(form.id) && <Pin className="h-3 w-3 fill-status-amberDot text-status-amberDot" aria-label={t("Pinned")} />}
                  </span>
                  <span className="mt-0.5 block text-label leading-snug text-muted">{locked ? t(formNeeds(form.url)?.hint ?? "") : form.description}</span>
                </span>
                {!locked &&
                  (internal ? (
                    <ChevronRight className="h-4 w-4 shrink-0 text-accent dark:text-white" aria-hidden />
                  ) : (
                    <ExternalLink className="h-4 w-4 shrink-0 text-muted" aria-label={t("Opens in a new tab")} />
                  ))}
              </>
            );
            const rowClass = "flex items-center gap-3 px-3.5 py-3";
            return (
              <li key={form.id} className="enter-up border-b border-hairline last:border-b-0">
                {locked ? (
                  <div className={rowClass} aria-disabled>{body}</div>
                ) : (
                  <FormLinkWrap form={form} className={cn(rowClass, "active:bg-rowhover")}>{body}</FormLinkWrap>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="enter-up flex items-center gap-1.5 text-caption text-muted">
        <ExternalLink className="h-3 w-3" /> {t("Opens the old forms site in a new tab")}
      </p>
    </section>
  );
}
