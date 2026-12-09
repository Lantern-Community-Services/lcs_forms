import { useEffect, useRef, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A form's header: its title and its tabs across the top, with its own links
 * at the right. Code forms (apps/AppHostPage.tsx) and basic forms
 * (screens/builtforms/FormHeader.tsx) both use it, so a form looks the same
 * whichever kind it is.
 */
export interface FormTab {
  to: string;
  label: ReactNode;
  /** Active only on exactly this path (the form's own page, so it isn't also lit on /entries). */
  end?: boolean;
  title?: string;
  tour?: string;
}

export function FormTabsHeader({
  title,
  tabs,
  showTabs,
  actions,
  className,
  back,
}: {
  title: string;
  tabs: FormTab[];
  /** false: just the title (one page, or a form locked for a resident). */
  showTabs: boolean;
  actions?: ReactNode;
  /** Opened from another screen (a resident's profile, ?back=): a link back there above the title. */
  back?: { to: string; label: string } | null;
  /** The header's width class, e.g. "max-w-[1080px]", so it lines up with the page below. */
  className?: string;
}) {
  // The current tab stays on screen when the row scrolls (a form's last tabs on a phone).
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const show = () => navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    show();
    void document.fonts?.ready.then(show);
  }, [pathname]);

  // One grid, two arrangements. Phone: the title with the form's links on the first row and the
  // tabs across the full width below (beside the links they were cut off at "Repor").
  // Wider: the title on top, the tabs below it and the links at their right.
  return (
    <div data-ui="page-head" className="flex-none pb-2 pt-safe-top md:pb-1 md:pt-5">
      <div
        className={cn(
          "mx-auto grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 md:px-7",
          "[grid-template-areas:'title_actions''tabs_tabs'] md:[grid-template-areas:'title_title''tabs_actions']",
          className
        )}
      >
        <div className="min-w-0 self-center [grid-area:title] md:self-end">
          {back && (
            <Link to={back.to} className="ml-3 inline-flex min-h-[40px] items-center gap-1.5 text-label font-semibold text-accent hover:underline md:ml-0 md:min-h-0 md:pb-1">
              <ArrowLeft className="h-4 w-4" /> {back.label}
            </Link>
          )}
          <h1 data-ui="page-title" className="hidden font-heading text-title font-extrabold text-ink md:block">{title}</h1>
          {/* On a phone the tabs alone don't say which form this is (Entries, Notifications…). */}
          {/* Locked for a resident, the status pill floats at this row's right end: the title stops short of it
              (--status-float-w), and with no tabs under it a long name takes a second line. */}
          <p className={cn("line-clamp-2 pl-4 pr-[max(1rem,var(--status-float-w,0px))] font-heading text-lead font-extrabold leading-tight text-ink md:hidden", showTabs ? "pt-1" : "py-2")}>{title}</p>
        </div>
        <div className="min-w-0 px-3 [grid-area:tabs] md:px-0">
          {showTabs ? (
            // More tabs than room (Petty Cash has eight): the row scrolls sideways rather than running under the links.
            <nav
              ref={navRef}
              aria-label={title}
              data-tour="app-tabs"
              className="glass-tabs mt-1.5 scroll-px-8 md:mt-2.5"
            >
              {tabs.map((t) => (
                <NavLink
                  key={t.to}
                  to={t.to}
                  end={t.end}
                  title={t.title}
                  data-tour={t.tour}
                  data-ui="tab"
                  className={({ isActive }) =>
                    cn(
                      "flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-label font-semibold md:min-h-[34px] md:px-3.5 md:text-body touch:min-h-[40px]",
                      isActive ? "text-accent dark:text-white" : "text-muted hover:text-ink"
                    )
                  }
                >
                  {t.label}
                </NavLink>
              ))}
            </nav>
          ) : (
            <div className="hidden h-3 md:block" />
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-3 self-center pr-3 [grid-area:actions] md:pb-0.5 md:pr-0">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * The small text links at the right of the header (Show me how, Share link, Edit).
 * On a phone or tablet each is a 44px target, even when only its icon shows.
 */
export const headerLinkClass =
  "inline-flex min-h-[32px] items-center gap-1 text-label font-semibold text-accent dark:text-white touch:min-h-11 touch:min-w-11 touch:justify-center";
