import { createContext, useContext, useEffect, useRef } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { CountBadge } from "@/components/ui/badge";
import { numberFormat, t } from "@/lib/i18n";

/**
 * True inside a tabbed section (the Roster). The tab strip already names the
 * screen, so PageHeader and PhoneHeader drop their own title there and keep
 * only the subtitle and the toolbar (site picker, export, add).
 */
const InSectionTabs = createContext(false);
export const useInSectionTabs = () => useContext(InSectionTabs);

export interface SectionTab {
  to: string;
  label: string;
  /** Its name for guided tours (data-tour="tab-…"), when the label is translated; else the label, lowercased. */
  tour?: string;
  /** Match this path exactly — the section's first tab, whose path prefixes the others. */
  end?: boolean;
  /** Amber count pill, e.g. people waiting in the review queue. */
  count?: number;
  /**
   * Whether this tab is the current one, when that isn't just its own path:
   * a tab holding several screens (Residents: the roster and Applicants;
   * Reports: Overview, Move-ins & outs and Activity). Leave out for NavLink's own matching.
   */
  active?: boolean;
  /** The screens inside this tab, as a second row under the tabs while it's the current one. */
  views?: SectionView[];
}

/** One screen inside a tab (see SectionTab.views). */
export interface SectionView {
  to: string;
  label: string;
  /** Its name for guided tours (data-tour="view-…"), when the label is translated; else from the label. */
  tour?: string;
  active: boolean;
  /** A plain count beside the label (people on the roster, vacant units). */
  count?: number;
}

/**
 * One sidebar destination holding several screens as tabs.
 *
 * Desktop: the section title with an underline tab row beneath it. Phone: the
 * tab row alone, scrolling sideways if it has to, carrying the status-bar inset
 * that each screen's PhoneHeader would otherwise have taken.
 */
export function SectionTabsLayout({ title, tabs, enter = false }: { title: string; tabs: SectionTab[]; enter?: boolean }) {
  // A row wider than a phone scrolls; keep the current tab (and view) on screen
  // when it's one of the last (arriving on Activity from a link).
  const navRef = useRef<HTMLElement>(null);
  const viewsRef = useRef<HTMLElement>(null);
  const { pathname, search } = useLocation();
  useEffect(() => {
    const show = () => {
      for (const row of [navRef.current, viewsRef.current]) row?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    show();
    // Again once the webfont is in: measured with the fallback font, the last tab
    // could still end up clipped ("Activit") after Archivo swaps in and widens it.
    void document.fonts?.ready.then(show);
  }, [pathname, search]);
  const current = tabs.find((tab) => tab.active);
  const views = current?.views && current.views.length > 1 ? current.views : null;

  // A screen marked data-fit-screen (the calendar) is held to the viewport
  // and scrolls inside itself, so the section stops at the viewport too.
  return (
    <div className="flex min-h-full flex-col has-[[data-fit-screen]]:h-full">
      <div data-ui="page-head" className="flex-none pb-2 pt-safe-top md:pb-0 md:pt-6">
        <div className="mx-auto max-w-[1240px] px-3 md:px-7">
          <h1 data-ui="page-title" className={cn("hidden text-title font-heading font-extrabold text-ink md:block", enter && "enter-up")}>{title}</h1>
          {/* Wider than a phone (or a narrow desktop window), the row scrolls sideways. */}
          <nav
            ref={navRef}
            aria-label={title}
            data-tour="section-tabs"
            className={cn("glass-tabs scroll-px-8 md:mt-3", enter && "enter-up")}
          >
            {tabs.map((tab) => {
              const look = (isActive: boolean) =>
                cn(
                  // px-2.5 on a phone: the Roster's four tabs fit a 375px-wide screen without scrolling.
                  "flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-label font-semibold md:min-h-[34px] md:px-3.5 md:text-body touch:min-h-[40px]",
                  isActive ? "text-accent dark:text-white" : "text-muted hover:text-ink"
                );
              const inner = (
                <>
                  {tab.label}
                  {(tab.count ?? 0) > 0 && <CountBadge count={tab.count!} max={999} />}
                </>
              );
              const common = { "data-tour": `tab-${tab.tour ?? tab.label.toLowerCase()}`, "data-ui": "tab" };
              // A tab holding several screens says itself whether it's current.
              return tab.active === undefined ? (
                <NavLink key={tab.to} to={tab.to} end={tab.end} {...common} className={({ isActive }) => look(isActive)}>
                  {inner}
                </NavLink>
              ) : (
                <Link key={tab.to} to={tab.to} {...common} aria-current={tab.active ? "page" : undefined} className={look(tab.active)}>
                  {inner}
                </Link>
              );
            })}
          </nav>
          {views && (
            // The current tab's own screens: a smaller second row, like the views inside a list.
            <nav
              ref={viewsRef}
              aria-label={t("{tab} views", { tab: current!.label })}
              data-tour="section-views"
              className={cn("mt-2 flex max-w-full overflow-x-auto [scrollbar-width:none] md:mt-3", enter && "enter-up")}
            >
              <div className="flex shrink-0 gap-0.5 rounded-input bg-navsel/60 p-0.5">
                {views.map((v) => (
                  <Link
                    key={v.to}
                    to={v.to}
                    aria-current={v.active ? "page" : undefined}
                    data-tour={`view-${v.tour ?? v.label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
                    className={cn(
                      "flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] px-3 text-label font-bold md:min-h-[30px] touch:min-h-[40px]",
                      v.active ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"
                    )}
                  >
                    {v.label}
                    {(v.count ?? 0) > 0 && <span className="tabular text-micro font-semibold text-muted">{numberFormat().format(v.count!)}</span>}
                  </Link>
                ))}
              </div>
            </nav>
          )}
        </div>
      </div>
      <InSectionTabs.Provider value={true}>
        {/* Each screen's root is `min-h-full`, which has no height to resolve
            against in here — so it's stretched as a flex item instead, and the
            review deck still gets the rest of the viewport. */}
        {/* The same 1240px box as the title and tabs above, so a narrower screen starts at their left edge instead of the middle. */}
        <div className="mx-auto flex min-h-0 w-full max-w-[1240px] flex-1 flex-col [&>*]:flex-1">
          <Outlet />
        </div>
      </InSectionTabs.Provider>
    </div>
  );
}
