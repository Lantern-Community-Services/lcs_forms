import { MobileBackLink } from "./AppShell";
import { useInSectionTabs } from "./SectionTabs";
import { cn } from "@/lib/utils";
import { PageHelp } from "@/components/PageHelp";

/**
 * The band every phone screen in the design wears: the sidebar fill, a hairline
 * under it, the status-bar inset above the title, and 16px gutters.
 *
 * It exists because the artboards are consistent about it and `PageHeader` is
 * not the same thing — that one is a heading inside a padded page, whereas this
 * is chrome that holds the top of the screen while the content scrolls under
 * it. Screens that need one render it as their own flex-none first child.
 */
export function PhoneHeader({
  title,
  subtitle,
  back,
  actions,
  children,
  enter = false,
  help,
}: {
  /** Leave out when the screen shows its own heading: only the back link is drawn. */
  title?: string;
  subtitle?: string;
  /** Where this screen was reached from — the phone's only way back out. */
  back?: { to: string; label: string };
  /** Trailing controls, on the title's row. */
  actions?: React.ReactNode;
  /** Anything below the title: a search field, a chip row. */
  children?: React.ReactNode;
  /** Let the title arrive with the rest of the screen (see useCascade). */
  enter?: boolean;
  /** A "?" beside the title (or the line under the tabs): what the screen is for, and its help article. */
  help?: { article: string; text: string };
}) {
  // Inside a tabbed section the tab strip above has taken the status-bar inset
  // and names the screen, so only the toolbar is left to draw.
  const inTabs = useInSectionTabs();
  if (inTabs) {
    if (!subtitle && !actions && !children && !help) return null;
    return (
      <div data-ui="phone-header" className="flex-none border-b border-hairline bg-sidebar px-4 pb-3 pt-3 md:hidden">
        {(subtitle || actions || help) && (
          <div className="flex items-center gap-2.5">
            {help && <PageHelp article={help.article}>{help.text}</PageHelp>}
            <p className="min-w-0 flex-1 text-label text-muted">{subtitle}</p>
            {actions}
          </div>
        )}
        {children}
      </div>
    );
  }

  // No title: the screen draws its own (a resident's page), so this is just the way back.
  if (!title) {
    return (
      <div data-ui="phone-header" className="flex-none border-b border-hairline bg-sidebar px-4 pb-1 pt-safe-top md:hidden">
        {back && <MobileBackLink to={back.to} label={back.label} />}
        {children}
      </div>
    );
  }

  return (
    <div data-ui="phone-header" className="flex-none border-b border-hairline bg-sidebar px-4 pb-3 pt-safe-top md:hidden">
      {back && <MobileBackLink to={back.to} label={back.label} className="mb-0.5" />}
      <div className={cn("flex items-start gap-2.5", enter && "enter-up")}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <h1 className="text-title font-heading font-extrabold text-ink">{title}</h1>
            {help && <PageHelp article={help.article}>{help.text}</PageHelp>}
          </div>
          {subtitle && <p className="mt-[3px] text-label text-muted">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}
