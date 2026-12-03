import { cn } from "@/lib/utils";

/**
 * A small tile that filters what's shown — a form category, "Including deactivated".
 * (8px corners like every control; pills are kept for counts and status.)
 * Pressed reads as the nav's selected state; in a `chiprow` a row of them
 * scrolls sideways on a phone. A row that switches between views (All / Unread /
 * Urgent) goes in a `glass-tabs` track instead, where the chosen one is the lit
 * tile like any other tab (glass.css).
 */
export function Chip({ active, onClick, className, children }: { active: boolean; onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-ui="chip"
      className={cn(
        "inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-input border px-3 text-label transition-colors md:min-h-[32px] touch:min-h-11",
        active ? "border-accent/50 bg-navsel font-bold text-accent dark:text-white" : "border-hairline bg-surface font-medium text-ink hover:bg-navsel/60",
        className
      )}
    >
      {children}
    </button>
  );
}
