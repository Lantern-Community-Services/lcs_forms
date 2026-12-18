import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Keeps a pop-up under a box on screen when it opens. If there's no room for
 * it below the box (inside a dialog's scrolling body, say), it opens above
 * when there's room there; failing both, whatever it sits in is scrolled to
 * show it. Returns true when it should open above. `view` is anything that
 * changes the pop-up's height while it's open (a calendar's years, then its
 * days): it's checked again when that changes.
 */
export function useFitPopup(open: boolean, anchor: RefObject<HTMLElement | null>, pop: RefObject<HTMLElement | null>, view?: unknown): boolean {
  const [up, setUp] = useState(false);
  // Scroll once it has moved back below (the render after setUp(false)).
  const scrollAfterMove = useRef(false);
  useLayoutEffect(() => {
    if (!open) {
      setUp(false);
      return;
    }
    const a = anchor.current;
    const p = pop.current;
    if (!a || !p) return;
    const clip = visibleBand(a);
    const box = a.getBoundingClientRect();
    const need = p.offsetHeight + 8;
    if (clip.bottom - box.bottom >= need) setUp(false);
    else if (box.top - clip.top >= need) setUp(true);
    else {
      if (up) {
        scrollAfterMove.current = true;
        setUp(false);
      } else p.scrollIntoView({ block: "nearest" });
    }
  }, [open, view]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!scrollAfterMove.current || up) return;
    scrollAfterMove.current = false;
    pop.current?.scrollIntoView({ block: "nearest" });
  });
  return up;
}

/** The part of the screen, top to bottom, that isn't cut off by a scrolling or clipping box around `el`. */
function visibleBand(el: HTMLElement) {
  let top = 0;
  let bottom = window.visualViewport?.height ?? window.innerHeight;
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(n).overflowY)) {
      const r = n.getBoundingClientRect();
      top = Math.max(top, r.top);
      bottom = Math.min(bottom, r.bottom);
    }
  }
  return { top, bottom };
}
