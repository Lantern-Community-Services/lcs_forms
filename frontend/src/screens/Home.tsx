import { useMemo } from "react";
import { HomeDashboard, useHomeLayout } from "@/components/home/dashboard/HomeDashboard";
import { isFormCounts, slugOf } from "@/components/home/dashboard/layout";
import { FormCountsCard } from "@/components/home/dashboard/widgets";
import { ActivityPanel } from "@/components/home/panels";
import { NeedsYouToday, StartFormTiles, useStartForms } from "@/components/home/StartForms";
import { Page } from "@/components/shell/AppShell";
import { PhoneHeader } from "@/components/shell/PhoneHeader";
import { SearchInput } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { useUnreadNotifications } from "@/lib/notifications";
import { useHomeCards } from "@/lib/homeCards";
import { useHome } from "@/lib/queries";
import type { HomeData } from "@/lib/types";
import { PhoneForms, useCatalogBrowser } from "./Forms";
import { dateFormat, t } from "@/lib/i18n";

/**
 * Home: the day's work, not the forms. What needs the person, what's coming
 * up, what happened lately and their notifications; the forms have their own
 * page (screens/Forms).
 *
 * - tablet and desktop: the person's own dashboard of widgets, starting on a
 *   simple default (components/home/dashboard);
 * - phone: "Needs you today" (the first few, the rest a tap away), "Start a
 *   form" (pinned, then recently used), then the forms by category, since a
 *   phone has no sidebar to reach the Forms page from, then activity.
 */
export function HomePage() {
  const { user } = useAuth();
  const homeOnly = useHome();
  const cards = useHomeCards();
  // The bell already asks for this (same query), so it costs nothing; the notifications widget steps aside at zero.
  const unread = useUnreadNotifications().data?.unread;
  // Code forms' attention items join the list; their tiles get a row of their own.
  const home = useMemo(() => {
    if (!homeOnly.data || !cards.attention.length) return homeOnly;
    const attention = [...homeOnly.data.attention, ...cards.attention];
    const data: HomeData = { ...homeOnly.data, attention, stats: { ...homeOnly.data.stats, attention: attention.length, urgent: attention.filter((a) => a.tone === "warn").length } };
    return { ...homeOnly, data };
  }, [homeOnly, cards.attention]);
  // The phone has no dashboard to arrange, so it shows the form counts the person's layout has (the one suggested for their work, unless arranged on this device).
  const { initial } = useHomeLayout({ appForms: cards.forms, appTilesLoading: cards.loading });
  const phoneCounts = initial.flatMap((it) => {
    if (!isFormCounts(it.id)) return [];
    const form = cards.forms.find((f) => f.slug === slugOf(it.id as `form:${string}`));
    const tiles = form ? cards.tiles.filter((tile) => tile.form === form.slug) : [];
    const toCome = form && !tiles.length ? (cards.tilesToCome[form.slug] ?? 0) : 0;
    return form && (tiles.length || toCome) ? [{ form, tiles, toCome }] : [];
  });
  const catalog = useCatalogBrowser();
  // Three, plus the "All forms" tile: two rows of two on a phone.
  const startItems = useStartForms(catalog.favoriteForms, home.data?.recentForms, catalog.categories, 3, home.data?.shortcutForms);

  const first = user?.name.split(" ")[0];
  const greeting = greetingFor(first);
  const today = dateFormat({ weekday: "long", month: "long", day: "numeric" }).format(new Date());
  const sites = home.data?.stats.sites;
  const subtitle = [today, sites && sites.length > 0 && sites.length <= 3 ? sites.join(", ") : sites && sites.length > 3 ? t("{n} sites", { n: sites.length }) : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex min-h-full flex-col">
      {/* ── Phone ─────────────────────────────────────────────────────── */}
      <PhoneHeader title={greeting} subtitle={subtitle} enter>
        <div data-tour="home-search" className="enter-up mt-3">
          <SearchInput value={catalog.q} onChange={(e) => catalog.setQ(e.target.value)} placeholder={t("Find a form")} aria-label={t("Find a form")} />
        </div>
      </PhoneHeader>

      <div className="flex flex-col gap-5 px-4 py-4 md:hidden">
        {!catalog.searching && !catalog.pick && (
          <>
            {/* What needs the person, then the forms they're most likely to start. */}
            <NeedsYouToday home={home.data} toCome={cards.attentionToCome} />
            <section className="enter-up" data-tour="home-start">
              <h2 className="mb-2 font-heading text-body-lg font-extrabold text-ink">{t("Start a form")}</h2>
              <StartFormTiles items={startItems} allFormsCount={catalog.totalForms} />
            </section>
            {phoneCounts.length > 0 && (
              <div className="flex flex-col gap-3">
                {phoneCounts.map(({ form, tiles, toCome }) => <FormCountsCard key={form.slug} form={form} tiles={tiles} toCome={toCome} loading={false} />)}
              </div>
            )}
          </>
        )}
        <PhoneForms c={catalog} hidePinned after={<ActivityPanel home={home.data} loading={home.isLoading} failed={home.isError} limit={4} className="mt-1" />} />
      </div>

      {/* ── Tablet and desktop ────────────────────────────────────────── */}
      <Page className="hidden w-full md:block">
        {/* The person's own dashboard: which widgets, in what order, how wide (see HomeDashboard). */}
        <HomeDashboard
          heading={
            <>
              <h1 className="text-title font-heading font-extrabold text-ink xl:text-display">{greeting}</h1>
              <p className="mt-1 text-body text-muted">{subtitle}</p>
            </>
          }
          ctx={{
            home: home.data,
            homeLoading: home.isLoading,
            homeFailed: home.isError,
            appTiles: cards.tiles,
            appTilesLoading: cards.loading,
            appTilesToCome: cards.tilesToCome,
            appForms: cards.forms,
            checking: cards.waiting,
            unchecked: cards.unchecked,
            attentionToCome: cards.attentionToCome,
            unread,
            categories: catalog.categories,
            favoriteForms: catalog.favoriteForms,
            totalForms: catalog.totalForms,
          }}
        />
      </Page>
    </div>
  );
}

function greetingFor(first: string | undefined) {
  const h = new Date().getHours();
  if (!first) return h < 12 ? t("Good morning") : h < 17 ? t("Good afternoon") : t("Good evening");
  return h < 12 ? t("Good morning, {name}", { name: first }) : h < 17 ? t("Good afternoon, {name}", { name: first }) : t("Good evening, {name}", { name: first });
}
