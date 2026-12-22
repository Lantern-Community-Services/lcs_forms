import { useRef, type KeyboardEvent } from "react";

/** How long after a letter the next one still adds to it, as in a browser's own list. */
const PAUSE = 1000;

/** The item typing lands on: the first after the current one that starts with it. One letter (or the same one again) steps through its matches. */
function matching(items: HTMLElement[], typed: string, current: Element | null) {
  const same = [...typed].every((c) => c === typed[0]);
  const search = same ? typed[0] : typed;
  const at = items.findIndex((i) => i === current);
  const from = Math.max(search.length === 1 ? at + 1 : at, 0);
  return [...items.slice(from), ...items.slice(0, from)].find((i) => (i.textContent ?? "").trim().toLowerCase().startsWith(search));
}

/**
 * Typing in an open menu goes to the item that starts with what was typed: put the result on the
 * menu's content as onKeyDownCapture.
 *
 * Radix does this itself, but react-menu 2.1.x loses it in our production build (never in `next dev`):
 * the step that remembers the letters is marked as having no effect, so the build drops it. Each letter
 * was then looked up alone ("Phone" went to Email), and a space picked whatever it had landed on. This
 * takes the letters before Radix sees them. Fixed in react-menu 2.2: once on it, this can go.
 */
export function useMenuTyping() {
  const last = useRef<{ menu: Element | null; typed: string; at: number }>({ menu: null, typed: "", at: 0 });

  return (e: KeyboardEvent<HTMLElement>) => {
    const menu = e.currentTarget;
    if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
    if (e.key.length !== 1) {
      if (e.key !== "Shift") last.current.typed = ""; // Arrows and the like start over.
      return;
    }
    const going = last.current.menu === menu && e.timeStamp - last.current.at < PAUSE ? last.current.typed : "";
    if (e.key === " " && !going) return; // Not part of a name: it picks the item.
    e.preventDefault();
    e.stopPropagation();
    const typed = going + e.key.toLowerCase();
    last.current = { menu, typed, at: e.timeStamp };
    const items = [...menu.querySelectorAll<HTMLElement>('[role="option"], [role^="menuitem"]')].filter((i) => !i.hasAttribute("data-disabled"));
    const next = matching(items, typed, document.activeElement);
    // After the key press, as Radix does: focusing during it can upset React.
    if (next) setTimeout(() => next.focus());
  };
}
