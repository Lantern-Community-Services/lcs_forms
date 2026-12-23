import { useCaseManagement } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { t, tKey } from "@/lib/i18n";

export function Badge({ className, children, style }: { className?: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-micro font-semibold", className)}
      style={style}
    >
      {children}
    </span>
  );
}

// Colors resolve from CSS variables (see index.css) so badges recolor with the
// theme. Returned as `rgb(var(--…))` strings so they work in inline styles too.
const c = (name: string) => `rgb(var(${name}))`;

type Tone = "amber" | "blue" | "green" | "red" | "violet" | "neutral";

const TONES: Record<Tone, { bg: string; text: string; dot: string }> = {
  amber: { bg: c("--st-amber-bg"), text: c("--st-amber-text"), dot: c("--st-amber-dot") },
  blue: { bg: c("--st-blue-bg"), text: c("--st-blue-text"), dot: c("--st-blue-dot") },
  green: { bg: c("--st-green-bg"), text: c("--st-green-text"), dot: c("--st-green-dot") },
  red: { bg: c("--st-red-bg"), text: c("--st-red-text"), dot: c("--st-red-dot") },
  violet: { bg: c("--st-violet-bg"), text: c("--st-violet-text"), dot: c("--st-violet-dot") },
  neutral: { bg: c("--st-neutral-bg"), text: c("--st-neutral-text"), dot: c("--st-neutral-text") },
};

export function ToneBadge({ tone, children, dot = true, className }: { tone: Tone; children: React.ReactNode; dot?: boolean; className?: string }) {
  const m = TONES[tone];
  return (
    <Badge className={className} style={{ backgroundColor: m.bg, color: m.text }}>
      {dot && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: m.dot }} />}
      {children}
    </Badge>
  );
}

/**
 * What being on the roster and having left it are called: with case management on (Dec 2026), Active and Discharged.
 * In English, since the roster also reads them as words (search suggestions): show them through t().
 */
export const rosterWords = (caseManagement: boolean) =>
  caseManagement ? { on: tKey("Active"), off: tKey("Discharged") } : { on: tKey("On roster"), off: tKey("Removed") };

/** Roster status, including the derived "needs review" state. */
export function TenantStatusBadge({ status, needsAttention }: { status: "active" | "archived"; needsAttention?: boolean }) {
  const words = rosterWords(useCaseManagement());
  if (status === "archived") return <ToneBadge tone="neutral">{t(words.off)}</ToneBadge>;
  if (needsAttention) return <ToneBadge tone="amber">{t("Needs check-in")}</ToneBadge>;
  return <ToneBadge tone="green">{t(words.on)}</ToneBadge>;
}

export function RedBadge({ children }: { children: React.ReactNode }) {
  return <ToneBadge tone="red" dot={false}>{children}</ToneBadge>;
}

/**
 * The amber count of things waiting on someone: people to review, access
 * requests. Past `max` it reads "999+" so a runaway queue can't stretch a nav
 * row. Compact rows pass `py-0`.
 */
export function CountBadge({ count, max, className, label }: { count: number; max?: number; className?: string; /** Spoken instead of the bare number. */ label?: string }) {
  return (
    <span aria-label={label} className={cn("rounded-pill bg-status-amberBg px-1.5 py-0.5 text-micro font-bold tabular text-status-amberText", className)}>
      {max !== undefined && count > max ? `${max}+` : count}
    </span>
  );
}

/**
 * The unread-notifications bubble on the corner of an icon or avatar. Position
 * it with className (it's absolute); its parent must be `relative`. Red while
 * any of them is urgent, navy otherwise.
 */
export function UnreadBubble({ count, urgent = 0, className }: { count: number; urgent?: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={
        count === 1
          ? urgent ? t("1 unread notification, 1 urgent") : t("1 unread notification")
          : !urgent ? t("{n} unread notifications", { n: count })
          : urgent === 1 ? t("{n} unread notifications, 1 urgent", { n: count })
          : t("{n} unread notifications, {urgent} urgent", { n: count, urgent })
      }
      className={cn(
        "absolute flex h-[17px] min-w-[17px] items-center justify-center rounded-pill px-1 text-micro font-extrabold leading-none ring-2 ring-surface tabular",
        // Red only while something urgent is waiting; the everyday count is navy.
        urgent > 0 ? "bg-status-redDot text-white" : "bg-navy text-navy-fg dark:bg-white dark:text-navy",
        className
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

const TAG_TONES = {
  amber: "bg-status-amberBg text-status-amberText",
  red: "bg-status-redBg text-status-redText",
  neutral: "bg-subtle text-muted",
  accent: "bg-navsel text-accent dark:text-white",
} as const;

/** A small label beside a title — "New", "Hidden", "Built in", "VOID". Smaller than ToneBadge, and no dot. */
export function Tag({ tone = "amber", className, title, children }: { tone?: keyof typeof TAG_TONES; className?: string; title?: string; children: React.ReactNode }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 rounded-pill px-2 py-px text-micro font-bold", TAG_TONES[tone], className)}>
      {children}
    </span>
  );
}
