import { dateFormat, t } from "@/lib/i18n";

/**
 * Pieces shared by the fields that pin icons or buttons over their box: the dropdown (select.tsx),
 * the date and time boxes (date-field.tsx), the search box (input.tsx), the number box
 * (number-field.tsx) and the text box with suggestions (suggest-field.tsx).
 */

/** A text box's own look (Input's). */
export const FIELD_CLASS = [
  "w-full min-h-9 rounded-input border border-fieldline bg-surface px-3 py-1.5 text-body text-ink placeholder:text-muted touch:min-h-11",
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
  "disabled:opacity-60 disabled:bg-subtle",
];

/**
 * Sizing meant for the box (`w-40`, `max-w-[460px]`, `flex-1`, `shrink-0`) and its margins (`mt-3`)
 * go on the wrapper the chevron or icon is pinned to. On the box itself they narrowed or moved the
 * box but not the wrapper, and the chevron was left behind at the wrapper's far edge, or the icon
 * off the box's middle. `w-auto` (as wide as its contents) becomes `w-fit` on the wrapper.
 */
const BOX_CLASS = /^(?:[\w-]+:)*!?-?(?:w|min-w|max-w|flex|basis|grow|shrink|self|col-span|order|m[trblxyse]?)(?:-|$)/;

export function splitBoxClasses(className?: string): [string, string] {
  const box: string[] = [];
  const rest: string[] = [];
  for (const cls of (className ?? "").split(/\s+/)) {
    if (!cls) continue;
    if (BOX_CLASS.test(cls)) box.push(cls.replace(/(^|:)(!?)w-auto$/, "$1$2w-fit"));
    else rest.push(cls);
  }
  return [box.join(" "), rest.join(" ")];
}

// ── Calendar words, in the site's language (lib/i18n.ts dateFormat), for the date boxes ──

/** "Su", "Mo"… "Sa": the week's days, Sunday first, two letters each ("do", "lu"… in Spanish). */
export const weekLetters = () =>
  Array.from({ length: 7 }, (_, i) => dateFormat({ weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + i))).slice(0, 2));

/** "Jan"… "Dec". */
export const shortMonths = () =>
  Array.from({ length: 12 }, (_, i) => dateFormat({ month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2000, i, 1))).replace(/\.$/, ""));

const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "December 2026" ("Diciembre de 2026"); `month` from 1. */
export const monthYear = (year: number, month: number) =>
  upFirst(dateFormat({ month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1))));

/** "Monday, December 21, 2026", for a screen reader; `day` is "YYYY-MM-DD". */
export const longDay = (day: string) =>
  dateFormat({ weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** A choice made outside React's own handlers, so its change event is a fresh one. */
export const later = (fn: () => void) => (typeof queueMicrotask === "function" ? queueMicrotask(fn) : setTimeout(fn, 0));

/** The field's name in words, for the phone sheet's title: its aria-label, aria-labelledby, or <label>. */
export function nameOf(el: HTMLButtonElement | HTMLInputElement | null, ariaLabel?: string, labelledBy?: string, fallback?: string): string {
  if (ariaLabel) return ariaLabel;
  if (labelledBy && typeof document !== "undefined") {
    const named = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    if (named) return named;
  }
  const label = el?.labels?.[0]?.textContent?.replace(/\s*\*\s*$/, "").trim();
  return label || fallback || t("Choose one");
}
