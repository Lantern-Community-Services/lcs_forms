import { createContext, useContext, useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { CountBadge } from "@/components/ui/badge";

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
  /** Match this path exactly — the section's first tab, whose path prefixes the others. */
  end?: boolean;
  /** Amber count pill, e.g. people waiting in the review queue. */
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
  // Five tabs are wider than a phone, so the row scrolls; keep the current one
  // on screen when it's one of the last (arriving on Overview from a link).
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const show = () => navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    show();
    // Again once the webfont is in: measured with the fallback font, the last tab
    // could still end up clipped ("Overvie") after Archivo swaps in and widens it.
    void document.fonts?.ready.then(show);
  }, [pathname]);

  // A screen marked data-fit-screen (the calendar) is held to the viewport
  // and scrolls inside itself, so the section stops at the viewport too.
  return (
    <div className="flex min-h-full flex-col has-[[data-fit-screen]]:h-full">
      <div data-ui="page-head" className="flex-none pb-2 pt-safe-top md:pb-0 md:pt-6">
        <div className="mx-auto max-w-[1240px] px-3 md:px-7">
          <h1 data-ui="page-title" className={cn("hidden text-title font-heading font-extrabold text-ink md:block", enter && "enter-up")}>{title}</h1>
          {/* The Roster has up to nine tabs with case management on: wider than a narrow desktop window, so the row scrolls there too, as on a phone. */}
          <nav
            ref={navRef}
            aria-label={title}
            data-tour="section-tabs"
            className={cn("glass-tabs scroll-px-8 md:mt-3", enter && "enter-up")}
          >
            {tabs.map((t) => (
              <NavLink
                key={t.to}
                to={t.to}
                end={t.end}
                data-tour={`tab-${t.label.toLowerCase()}`}
                data-ui="tab"
                className={({ isActive }) =>
                  cn(
                    "flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-label font-semibold md:min-h-[34px] md:px-3.5 md:text-body touch:min-h-[40px]",
                    isActive ? "text-accent dark:text-white" : "text-muted hover:text-ink"
                  )
                }
              >
                {t.label}
                {(t.count ?? 0) > 0 && <CountBadge count={t.count!} max={999} />}
              </NavLink>
            ))}
          </nav>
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
