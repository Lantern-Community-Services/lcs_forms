/**
 * Pieces shared by the fields that draw their own box over a hidden native one: the dropdown
 * (select.tsx) and the date and time boxes (date-field.tsx).
 */

/**
 * Sizing meant for the box (`w-40`, `max-w-[460px]`, `flex-1`, `shrink-0`) goes on the wrapper the
 * chevron or icon is pinned to. On the box itself it narrowed the box but not the wrapper, and the
 * chevron was left behind at the wrapper's far edge, outside the box. `w-auto` (as wide as its
 * contents) becomes `w-fit` on the wrapper.
 */
const BOX_CLASS = /^(?:[\w-]+:)*!?(?:w|min-w|max-w|flex|basis|grow|shrink|self|col-span|order)(?:-|$)/;

export function splitBoxClasses(className?: string): [string, string] {
  const box: string[] = [];
  const rest: string[] = [];
  for (const t of (className ?? "").split(/\s+/)) {
    if (!t) continue;
    if (BOX_CLASS.test(t)) box.push(t.replace(/(^|:)(!?)w-auto$/, "$1$2w-fit"));
    else rest.push(t);
  }
  return [box.join(" "), rest.join(" ")];
}

/** A choice made outside React's own handlers, so its change event is a fresh one. */
export const later = (fn: () => void) => (typeof queueMicrotask === "function" ? queueMicrotask(fn) : setTimeout(fn, 0));

/** The field's name in words, for the phone sheet's title: its aria-label, aria-labelledby, or <label>. */
export function nameOf(el: HTMLButtonElement | HTMLInputElement | null, ariaLabel?: string, labelledBy?: string, fallback = "Choose one"): string {
  if (ariaLabel) return ariaLabel;
  if (labelledBy && typeof document !== "undefined") {
    const t = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    if (t) return t;
  }
  const label = el?.labels?.[0]?.textContent?.replace(/\s*\*\s*$/, "").trim();
  return label || fallback;
}
