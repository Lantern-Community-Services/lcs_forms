import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, ChevronDown, GripVertical, LayoutDashboard, Move, PencilLine, Plus, Trash2, X } from "lucide-react";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import {
  COVERED_BY,
  ZONE_LABEL,
  clean,
  defaultZone,
  expandFormStats,
  inZone,
  isCount,
  isFormCounts,
  loadLayout,
  nudge,
  place,
  presets,
  sameLayout,
  saveLayout,
  suggestedPreset,
  swapColumn,
  workFor,
  type LayoutItem,
  type Preset,
  type WidgetId,
  type WidgetSize,
  type Zone,
} from "./layout";
import { WIDGETS, formCountsWidget, widgetDescription, widgetTitle, type WidgetCtx, type WidgetDef } from "./widgets";
import { t } from "@/lib/i18n";

/**
 * Home's dashboard on tablet and desktop, which each person can arrange for
 * themselves. It starts on a simple, focused default (layout.ts), so nobody
 * has to set it up before using it.
 *
 * The page has three places (layout.ts): a row of counts across the top, whose
 * tiles grow to fill the row; a wide column; and a narrow column beside it.
 * Each column is a stack, so widgets of different heights never leave holes,
 * and nothing is sized by hand. On a narrow page (an iPad upright) the columns
 * become one.
 *
 * Customize opens the editor with the widget panel beside it. Widgets are
 * dragged to new places (between the columns too), or moved with the arrows on
 * each one; the column button sends a list to the other column. Nothing
 * changes until Save; Cancel throws the draft away. Dragging works like
 * rearranging apps on an iPhone: in the editor widgets jiggle, the one picked
 * up lifts and follows the pointer or finger, and the rest slide out of its
 * way. On a touchscreen a widget is picked up by pressing and holding (so a
 * swipe still scrolls the page), or straight away by its handle.
 *
 * The phone keeps its fixed home screen (screens/Home).
 */
export function HomeDashboard({ heading, ctx }: { heading: React.ReactNode; ctx: WidgetCtx }) {
  const toast = useToast();
  const { userId, defs, available, presetList, suggested, initial } = useHomeLayout(ctx);
  const [saved, setSaved] = useState<LayoutItem[]>(initial);
  useEffect(() => setSaved(initial), [initial]);

  const [draft, setDraft] = useState<LayoutItem[] | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const editing = draft !== null;
  const items = draft ?? saved;

  const { boxRef, wide } = useRoomForTwoColumns();
  const { gridRef, slotRef, cardRef, zoneRef, cardProps, dragging, animated } = useDragSort(items, editing, (next) => setDraft(next));

  const start = (from: LayoutItem[] = saved) => {
    setDraft(from);
    setPaletteOpen(true);
  };
  const cancel = () => {
    setDraft(null);
    setPaletteOpen(false);
  };
  const save = () => {
    if (!draft) return;
    saveLayout(userId, draft);
    setSaved(draft);
    setDraft(null);
    setPaletteOpen(false);
    toast(t("Dashboard saved on this device."), "success");
  };

  // Escape closes the panel, then leaves the editor.
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (paletteOpen) setPaletteOpen(false);
      else cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, paletteOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (fn: (items: LayoutItem[]) => LayoutItem[]) => draft && animated(fn(draft));
  const add = (w: WidgetDef) => update((d) => (d.some((x) => x.id === w.id) ? d : [...d, { id: w.id, zone: defaultZone(w.id) }]));
  const remove = (id: WidgetId) => update((d) => d.filter((x) => x.id !== id));

  const placed = new Set(items.map((x) => x.id));
  // A count whose list is on the page says the same thing twice ("Needs your attention 5" over the list of 5): it steps aside.
  const coveredBy = (id: WidgetId) => {
    const by = COVERED_BY[id];
    return by && placed.has(by) ? defs.get(by) : undefined;
  };
  // What shows in each place: outside the editor, a widget with nothing to show right now (or covered by its list) leaves no gap.
  const shown = (zone: Zone) =>
    inZone(items, zone).filter((it) => {
      const def = defs.get(it.id);
      return def && (editing || (!def.isEmpty?.(ctx) && !coveredBy(it.id)));
    });
  const top = shown("top");
  const main = shown("main");
  const side = shown("side");
  // A lone count doesn't stretch across the whole row (one number 1,100px wide read as a banner).
  const lone = top.length === 1 && countSpan(defs.get(top[0].id)!, ctx) === 1;
  const unchanged = draft !== null && sameLayout(draft, saved);
  // Emptied in the editor: offer the layouts to start again from.
  const blank = editing && top.length + main.length + side.length === 0;
  // Two columns when there's room, and (outside the editor) both have something in them.
  const twoCols = wide && (editing || (main.length > 0 && side.length > 0));

  /** The width a widget draws at, from where it sits. */
  const sizeFor = (def: WidgetDef, zone: Zone): WidgetSize => {
    const want: WidgetSize = zone === "side" ? (twoCols ? "small" : "medium") : twoCols ? "large" : "full";
    if (def.sizes.includes(want)) return want;
    return (["medium", "large", "small", "full"] as WidgetSize[]).find((s) => def.sizes.includes(s)) ?? def.sizes[0];
  };

  const slot = (it: LayoutItem, i: number, list: LayoutItem[], className?: string, span = 1) => {
    const def = defs.get(it.id)!;
    const lifted = dragging === it.id;
    const covered = editing ? coveredBy(it.id) : undefined;
    return (
      <div
        key={it.id}
        ref={slotRef(it.id)}
        data-widget={it.id}
        className={cn("dashboard-widget relative min-w-0 rounded-card", className)}
        // A form's counts card with two or three counts takes that many counts' room in the row.
        style={span > 1 ? { flexGrow: span, flexBasis: `${span * 220}px` } : undefined}
      >
        {/* Where it will land: a soft, filled shape left behind while it's carried (the card's own area, not its controls strip). */}
        {lifted && <div aria-hidden className="absolute inset-x-0 bottom-0 top-[38px] rounded-card bg-navsel/40 ring-1 ring-inset ring-accent/25 touch:top-[46px]" />}
        <div
          ref={cardRef(it.id)}
          {...cardProps(it.id)}
          className={cn(
            "relative h-full",
            // In the editor each widget gets a strip on top for its controls, so they never cover its heading.
            editing && "cursor-grab select-none pt-[38px] [-webkit-touch-callout:none] touch:pt-[46px]",
            lifted && "z-30 cursor-grabbing"
          )}
        >
          {editing && (
            <CardControls
              def={def}
              zone={it.zone}
              first={i === 0}
              last={i === list.length - 1}
              onNudge={(by) => update((d) => nudge(d, it.id, by))}
              onSwap={() => update((d) => swapColumn(d, it.id))}
              onRemove={() => remove(it.id)}
            />
          )}
          <div
            className={cn("relative h-full rounded-card transition-shadow duration-200", editing && !lifted && "dashboard-jiggle", lifted && "shadow-[0_22px_48px_rgba(35,42,58,0.28)]")}
            style={editing ? ({ "--jiggle": JIGGLE[it.zone], animationDelay: `${-((i * 97) % 260)}ms` } as React.CSSProperties) : undefined}
          >
            <div
              // In the editor the widget is a picture of itself: nothing inside it takes a tap.
              inert={editing || undefined}
              className={cn("h-full", editing && "pointer-events-none rounded-card ring-1 ring-strongline", lifted && "ring-2 ring-accent", covered && "opacity-50")}
            >
              {def.render(ctx, sizeFor(def, it.zone))}
            </div>
            {covered && (
              <p className="pointer-events-none absolute inset-x-2 bottom-2 rounded-[6px] bg-surface/95 px-2 py-1 text-caption font-semibold leading-snug text-ink shadow-card">
                {t("Hidden while {widget} is on the page", { widget: widgetTitle(covered) })}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  };

  const column = (zone: "main" | "side", list: LayoutItem[]) => {
    if (!editing && list.length === 0) return null;
    return (
      <div key={zone} ref={zoneRef(zone)} data-zone={zone} className="flex min-w-0 flex-col gap-4 xl:gap-5">
        {editing && !twoCols && <p className="-mb-1 text-caption font-semibold text-muted">{t(ZONE_LABEL[zone])}</p>}
        {list.map((it, i) => slot(it, i, list))}
        {editing && list.length === 0 && (
          <div className="rounded-card bg-subtle/70 px-4 py-8 text-center text-label text-muted ring-1 ring-inset ring-hairline">
            {t("Drag a list here, or add one from the panel.")}
          </div>
        )}
      </div>
    );
  };

  return (
    <div ref={boxRef}>
      <div className="enter-up mb-5 flex flex-wrap items-center justify-between gap-4 xl:mb-6">
        <div className="min-w-0">{heading}</div>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            // With the panel open these are in its footer instead (it covers this corner).
            !paletteOpen && (
              <>
                <Button variant="secondary" onClick={() => setPaletteOpen(true)}>
                  <Plus className="h-4 w-4" /> {t("Widgets and layouts")}
                </Button>
                <Button variant="secondary" onClick={cancel}>{t("Cancel")}</Button>
                <Button onClick={save} disabled={unchanged}>{t("Save")}</Button>
              </>
            )
          ) : (
            <Button variant="secondary" size="sm" onClick={() => start()} data-tour="home-edit">
              <PencilLine className="h-4 w-4" /> {t("Customize")}
            </Button>
          )}
        </div>
      </div>

      {editing && !blank && (
        <p className="enter-up mb-4 flex items-start gap-2 text-label text-muted" role="status">
          <Move className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{t("Drag a widget to move it (on an iPad, press and hold it first), or use the arrows on it. Counts sit in the top row; lists go in the wide or the narrow column. Saved on this device only.")}</span>
        </p>
      )}

      {blank && (
        <EmptyDashboard
          editing={editing}
          presetList={presetList}
          suggestedId={suggested.id}
          onPreset={(p) => (editing ? animated(p.items) : start(p.items))}
          onBuild={() => (editing ? setPaletteOpen(true) : start())}
        />
      )}

      {!blank && (
        // Slots are positioned against this box, which the drag measures from (its zones aren't positioned).
        <div ref={gridRef} className="relative mb-7">
          {top.length > 0 && (
            <div ref={zoneRef("top")} data-zone="top" className="mb-4 flex flex-wrap gap-3.5 xl:mb-5 xl:gap-4">
              {/* Each count grows to fill its row, so a row never ends in a hole; form stats take a row of their own. */}
              {top.map((it, i) => slot(it, i, top, cn("min-w-[180px] flex-1 basis-[220px]", lone && "max-w-[420px]"), countSpan(defs.get(it.id)!, ctx)))}
            </div>
          )}
          {(main.length > 0 || side.length > 0 || editing) && (
            <div className={cn(twoCols ? "grid grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] items-start gap-4 xl:gap-5" : "flex flex-col gap-4 xl:gap-5")}>
              {column("main", main)}
              {column("side", side)}
            </div>
          )}
        </div>
      )}

      {editing && paletteOpen && (
        <WidgetPalette
          available={available}
          placed={placed}
          ctx={ctx}
          presetList={presetList}
          suggestedId={suggested.id}
          current={items}
          unchanged={unchanged}
          onAdd={add}
          onApply={(p) => animated(p.items)}
          onClear={() => animated([])}
          onReset={() => animated(suggested.items)}
          atSuggested={sameLayout(items, suggested.items)}
          onSave={save}
          onCancel={cancel}
          onClose={() => setPaletteOpen(false)}
        />
      )}
    </div>
  );
}

/** How far each place rocks while jiggling: wide widgets less, so their edges don't swing. */
const JIGGLE: Record<Zone, string> = { top: "0.45deg", side: "0.28deg", main: "0.16deg" };

/** How many counts' room a widget takes in the counts row (a form's card with three counts takes three). */
const countSpan = (def: WidgetDef, ctx: WidgetCtx) => Math.min(3, def.span?.(ctx) ?? 1);

/**
 * Which widgets the person can have, the layouts on offer, the one suggested
 * for their work, and the layout to start from: what they saved on this
 * device, or else the suggested one. Home's phone layout uses it too, for the
 * counts it shows.
 *
 * A form's counts widget can't be checked until the forms have loaded (the
 * server says whose counts each person gets), so until then a saved one is
 * kept as it is; a retired "form_stats" becomes each form's own once they're in.
 * The forms known so far (last time's, before the first answer) are already laid out.
 */
export function useHomeLayout(ctx: Pick<WidgetCtx, "appForms" | "appTilesLoading">) {
  const { user, can } = useAuth();
  const userId = user?.id ?? "anon";
  const formsKnown = !ctx.appTilesLoading;
  const all = useMemo(() => [...WIDGETS, ...ctx.appForms.map(formCountsWidget)], [ctx.appForms]);
  const defs = useMemo(() => new Map<WidgetId, WidgetDef>(all.map((w) => [w.id, w])), [all]);
  const available = useMemo(() => all.filter((w) => !w.hidden && (!w.allowed || w.allowed(can))), [all, can]);
  const allowed = useMemo(() => {
    const ids = new Set<WidgetId>(available.map((w) => w.id));
    return (id: WidgetId) => ids.has(id) || id === "form_stats" || (isFormCounts(id) && !formsKnown);
  }, [available, formsKnown]);
  const slugs = useMemo(() => (formsKnown || ctx.appForms.length ? ctx.appForms.map((f) => f.slug) : null), [ctx.appForms, formsKnown]);
  const presetList = useMemo(() => presets(slugs ?? []).map((p) => ({ ...p, items: clean(p.items, allowed) })), [slugs, allowed]);
  const work = workFor(user, (p) => can(p));
  const suggested = suggestedPreset(presetList, work);
  const initial = useMemo(() => expandFormStats(loadLayout(userId, allowed) ?? suggested.items, slugs), [userId, allowed, suggested, slugs]);
  return { userId, defs, available, presetList, suggested, initial };
}

/**
 * Two columns need about 860px for the page itself (the wide column keeps its
 * lists readable and the narrow one fits a calendar row). Measured from the
 * dashboard's own box, so a collapsed or open sidebar is taken into account.
 */
function useRoomForTwoColumns() {
  const boxRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const read = () => setWide(el.clientWidth >= 860);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { boxRef, wide };
}

// ── Moving widgets ───────────────────────────────────────────────────────

interface Drag {
  id: WidgetId;
  pointerId: number;
  touch: boolean;
  /** Started on the handle: a finger doesn't need to hold first. */
  handle: boolean;
  startX: number;
  startY: number;
  /** Where in the card it was grabbed. */
  grabX: number;
  grabY: number;
  x: number;
  y: number;
  active: boolean;
  liftedAt: number;
  hold: number | null;
  raf: number;
  /** Where it last moved to: not again until the pointer has left it. */
  lastTarget: string | null;
  lastSwapAt: number;
}

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const easeOut = (x: number) => 1 - (1 - x) ** 3;

/** An element's box against `root`, by layout offsets: glides in progress (transforms) don't move it. */
function boxIn(el: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== root) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  return { left: x, top: y, right: x + el.offsetWidth, bottom: y + el.offsetHeight };
}

/**
 * Pick up, carry and drop. Each widget has a slot (its place on the page) and
 * a card inside it (what's carried). While carried, the card is moved every
 * frame to sit under the pointer, wherever its slot is; over another widget
 * that may go in the same place (counts with counts, lists with lists), the
 * carried one takes its place, and below the last list in a column it goes to
 * the end of that column. The others glide to their new slots (FLIP). Let go
 * and the card settles into its slot with a small spring.
 */
function useDragSort(items: LayoutItem[], editing: boolean, onChange: (next: LayoutItem[]) => void) {
  const gridRef = useRef<HTMLDivElement>(null);
  const slots = useRef(new Map<WidgetId, HTMLElement>());
  const cards = useRef(new Map<WidgetId, HTMLElement>());
  const zones = useRef(new Map<Zone, HTMLElement>());
  const rects = useRef(new Map<WidgetId, DOMRect>());
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<WidgetId | null>(null);
  const latest = useRef(items);
  latest.current = items;
  const change = useRef(onChange);
  change.current = onChange;

  const keep = <K,>(map: Map<K, HTMLElement>, id: K) => (el: HTMLElement | null) => {
    if (el) map.set(id, el);
    else map.delete(id);
  };

  /** FLIP, first half: where every slot is on screen now (mid-glide included). */
  const measure = () => {
    rects.current = new Map([...slots.current].map(([id, el]) => [id, el.getBoundingClientRect()]));
  };

  // FLIP, second half: after the change, each slot glides from where it was.
  const order = items.map((x) => `${x.id}:${x.zone}`).join(",");
  useLayoutEffect(() => {
    const before = rects.current;
    rects.current = new Map();
    if (!before.size || reducedMotion()) return;
    for (const [id, el] of slots.current) {
      const was = before.get(id);
      // The carried one is drawn under the pointer, not in its slot.
      if (!was || id === drag.current?.id) continue;
      el.getAnimations().forEach((a) => a.cancel());
      const now = el.getBoundingClientRect();
      const dx = was.left - now.left;
      const dy = was.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], { duration: 380, easing: "cubic-bezier(0.25, 1, 0.5, 1)" });
    }
  }, [order]);

  /** Make a change, with the widgets gliding to their new places. */
  const animated = (next: LayoutItem[]) => {
    measure();
    change.current(next);
  };

  /** Where the pointer would put the carried widget, or null for nowhere new. */
  const target = (d: Drag, px: number, py: number, grid: HTMLElement): { key: string; next: LayoutItem[] } | null => {
    const list = latest.current;
    const me = list.find((x) => x.id === d.id);
    if (!me) return null;
    const counts = isCount(d.id);
    // Over another widget that can share its place.
    for (const [id, el] of slots.current) {
      if (id === d.id) continue;
      const other = list.find((x) => x.id === id);
      if (!other || (other.zone === "top") !== counts) continue;
      const b = boxIn(el, grid);
      if (px < b.left || px > b.right || py < b.top || py > b.bottom) continue;
      const same = inZone(list, other.zone);
      const from = same.findIndex((x) => x.id === d.id);
      const to = same.findIndex((x) => x.id === id);
      // Moving later within its own place: after the widget it's over; otherwise before it.
      const before = from >= 0 && from < to ? (same[to + 1]?.id ?? null) : id;
      return { key: id, next: place(list, d.id, other.zone, before) };
    }
    // Below the last list in a column (or in an empty one): to the end of that column.
    if (!counts) {
      for (const zone of ["main", "side"] as const) {
        const col = zones.current.get(zone);
        if (!col) continue;
        const b = boxIn(col, grid);
        if (px < b.left || px > b.right || py < b.top) continue;
        const inCol = inZone(list, zone).filter((x) => x.id !== d.id);
        const lastEl = inCol.length ? slots.current.get(inCol[inCol.length - 1].id) : null;
        const floor = lastEl ? boxIn(lastEl, grid).bottom : b.top;
        if (py > floor) return { key: `end:${zone}`, next: place(list, d.id, zone, null) };
      }
    }
    return null;
  };

  const frame = () => {
    const d = drag.current;
    if (!d?.active) return;
    const slot = slots.current.get(d.id);
    const card = cards.current.get(d.id);
    const grid = gridRef.current;
    if (!slot || !card || !grid) return;
    const now = performance.now();

    autoScroll(grid, d.y);

    // Follow the pointer, lifting a little over the first moments.
    const s = slot.getBoundingClientRect();
    const lift = reducedMotion() ? 1 : easeOut(Math.min(1, (now - d.liftedAt) / 160));
    card.style.transform = `translate3d(${d.x - d.grabX - s.left}px, ${d.y - d.grabY - s.top}px, 0) scale(${1 + 0.035 * lift})`;

    const g = grid.getBoundingClientRect();
    const to = target(d, d.x - g.left, d.y - g.top, grid);
    if (!to) {
      d.lastTarget = null;
    } else if (to.key !== d.lastTarget && now - d.lastSwapAt > 90 && to.next !== latest.current) {
      d.lastTarget = to.key;
      d.lastSwapAt = now;
      animated(to.next);
    }
    d.raf = requestAnimationFrame(frame);
  };

  const activate = () => {
    const d = drag.current;
    if (!d || d.active) return;
    d.active = true;
    d.liftedAt = performance.now();
    d.hold = null;
    setDragging(d.id);
    if (d.touch) navigator.vibrate?.(8);
    d.raf = requestAnimationFrame(frame);
  };

  // A carried widget keeps the page from scrolling under a finger (touchmove must be non-passive for that).
  useEffect(() => {
    const block = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    window.addEventListener("touchmove", block, { passive: false });
    return () => window.removeEventListener("touchmove", block);
  }, []);

  // Window listeners that stay the same function across renders, so the one added is the one removed.
  const handlers = useRef({ move: (_e: PointerEvent) => {}, end: (_e: PointerEvent) => {} });
  const listen = useRef({ move: (e: PointerEvent) => handlers.current.move(e), end: (e: PointerEvent) => handlers.current.end(e) }).current;

  const finish = () => {
    const d = drag.current;
    drag.current = null;
    window.removeEventListener("pointermove", listen.move);
    window.removeEventListener("pointerup", listen.end);
    window.removeEventListener("pointercancel", listen.end);
    if (!d) return;
    if (d.hold) clearTimeout(d.hold);
    if (!d.active) return;
    cancelAnimationFrame(d.raf);
    const card = cards.current.get(d.id);
    if (card) {
      const from = card.style.transform;
      card.style.transform = "";
      // Settle into the slot, overshooting a touch.
      if (from && !reducedMotion()) card.animate([{ transform: from }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(0.3, 1.25, 0.5, 1)" });
    }
    setDragging(null);
  };

  function onMove(e: PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.active) return;
    const moved = Math.hypot(d.x - d.startX, d.y - d.startY);
    if (d.touch && !d.handle) {
      // Moving before the hold is up is a swipe: let the page scroll.
      if (moved > 10) finish();
    } else if (moved > 4) {
      activate();
    }
  }

  function onEnd(e: PointerEvent) {
    if (drag.current && e.pointerId === drag.current.pointerId) finish();
  }
  handlers.current = { move: onMove, end: onEnd };

  // Leaving the editor (Save, Cancel) mid-carry drops it.
  useEffect(() => {
    if (!editing) finish();
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const cardProps = (id: WidgetId) =>
    editing
      ? {
          onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
            if (drag.current || (e.pointerType === "mouse" && e.button !== 0)) return;
            const el = e.target as HTMLElement;
            const handle = Boolean(el.closest("[data-drag-handle]"));
            // The controls' own buttons (move, column, remove) are for tapping.
            if (!handle && el.closest("button")) return;
            const r = e.currentTarget.getBoundingClientRect();
            const touch = e.pointerType === "touch";
            drag.current = {
              id,
              pointerId: e.pointerId,
              touch,
              handle,
              startX: e.clientX,
              startY: e.clientY,
              grabX: e.clientX - r.left,
              grabY: e.clientY - r.top,
              x: e.clientX,
              y: e.clientY,
              active: false,
              liftedAt: 0,
              hold: null,
              raf: 0,
              lastTarget: null,
              lastSwapAt: 0,
            };
            if (!touch) e.preventDefault();
            window.addEventListener("pointermove", listen.move);
            window.addEventListener("pointerup", listen.end);
            window.addEventListener("pointercancel", listen.end);
            if (touch && handle) activate();
            else if (touch) drag.current.hold = window.setTimeout(activate, 260);
          },
        }
      : {};

  return {
    gridRef,
    slotRef: (id: WidgetId) => keep(slots.current, id),
    cardRef: (id: WidgetId) => keep(cards.current, id),
    zoneRef: (zone: Zone) => keep(zones.current, zone),
    cardProps,
    dragging,
    animated,
  };
}

/** Near the top or bottom of the scrolling pane, scroll it (faster closer to the edge) so a widget can be carried past the screen. */
function autoScroll(from: HTMLElement, y: number) {
  let pane: HTMLElement | null = from.parentElement;
  while (pane && !(pane.scrollHeight > pane.clientHeight && /(auto|scroll)/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
  const target = pane ?? document.scrollingElement;
  if (!target) return;
  const box = pane ? pane.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const edge = 80;
  if (y < box.top + edge) target.scrollTop -= Math.ceil(((box.top + edge - y) / edge) * 14);
  else if (y > box.bottom - edge) target.scrollTop += Math.ceil(((y - (box.bottom - edge)) / edge) * 14);
}

// ── Editor pieces ────────────────────────────────────────────────────────

/**
 * A widget's controls in the editor: a small glass pill in its top corner
 * (the widget's own heading says which it is). Counts move left and right
 * along their row; lists move up and down their column, and the column button
 * sends one to the other column.
 */
function CardControls({ def, zone, first, last, onNudge, onSwap, onRemove }: {
  def: WidgetDef;
  zone: Zone;
  first: boolean;
  last: boolean;
  onNudge: (by: -1 | 1) => void;
  onSwap: () => void;
  onRemove: () => void;
}) {
  const btn = "flex h-8 w-8 items-center justify-center rounded-[7px] text-muted hover:bg-subtle hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent touch:h-10 touch:w-10";
  const row = zone === "top";
  const toNarrow = zone === "main";
  const title = widgetTitle(def);
  return (
    <div
      role="group"
      aria-label={t("{widget}: move or remove", { widget: title })}
      // In the strip above the card (the card's slot is padded for it), right-aligned like a tab.
      className="absolute right-2 top-0 z-10 flex items-center gap-0.5 rounded-[10px] border border-hairline bg-surface/95 p-0.5 shadow-panel backdrop-blur-md"
    >
      <button
        type="button"
        data-drag-handle
        aria-label={t("Drag {widget} to move it", { widget: title })}
        title={t("Drag to move")}
        className={cn(btn, "cursor-grab touch-none active:cursor-grabbing")}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <button type="button" className={btn} disabled={first} onClick={() => onNudge(-1)} aria-label={row ? t("Move {widget} left", { widget: title }) : t("Move {widget} up", { widget: title })} title={row ? t("Move left") : t("Move up")}>
        {row ? <ArrowLeft className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
      </button>
      <button type="button" className={btn} disabled={last} onClick={() => onNudge(1)} aria-label={row ? t("Move {widget} right", { widget: title }) : t("Move {widget} down", { widget: title })} title={row ? t("Move right") : t("Move down")}>
        {row ? <ArrowRight className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
      </button>
      {!row && (
        <button
          type="button"
          className={btn}
          onClick={onSwap}
          aria-label={toNarrow ? t("Move {widget} to the narrow column", { widget: title }) : t("Move {widget} to the wide column", { widget: title })}
          title={toNarrow ? t("To the narrow column") : t("To the wide column")}
        >
          <ArrowLeftRight className="h-4 w-4" />
        </button>
      )}
      <button type="button" className={cn(btn, "hover:bg-status-redBg hover:text-status-redText")} onClick={onRemove} aria-label={t("Remove {widget}", { widget: title })} title={t("Remove")}>
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * The layouts as cards to pick from: on an emptied dashboard (a grid) and in
 * the widget panel (a list). The one suggested for the person's work comes
 * first and says so; in the panel the other eight wait behind "More layouts"
 * (open when one of them is on now), so the widgets are a short scroll away.
 */
function PresetCards({ presetList, suggestedId, current, onPick, big = false }: {
  presetList: Preset[];
  suggestedId: Preset["id"];
  current?: LayoutItem[];
  onPick: (p: Preset) => void;
  big?: boolean;
}) {
  const suggested = presetList.find((p) => p.id === suggestedId);
  const rest = presetList.filter((p) => p !== suggested);
  const [more, setMore] = useState(() => Boolean(current?.length) && rest.some((p) => sameLayout(p.items, current!)));
  const card = (p: Preset) => {
    const on = Boolean(current?.length) && sameLayout(p.items, current!);
    const mine = p === suggested;
    return (
      <button
        key={p.id}
        type="button"
        onClick={() => onPick(p)}
        aria-pressed={current ? on : undefined}
        className={cn(
          "flex rounded-input border text-left transition-colors",
          big ? "flex-col gap-2 bg-surface p-3.5 shadow-card" : "items-start gap-3 p-2.5",
          on ? "border-accent bg-navsel/50" : "border-hairline hover:border-strongline hover:bg-rowhover"
        )}
      >
        <span className={cn(!big && "w-[76px] shrink-0 pt-0.5")}>
          <PresetSketch items={p.items} big={big} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn("font-bold text-ink", big ? "text-body-lg" : "text-label")}>{p.title}</span>
            {mine && big && <Tag className="text-caption">{t("Suggested for you")}</Tag>}
            {on && !big && <span className="text-caption font-semibold text-accent dark:text-white">{t("On now")}</span>}
          </span>
          <span className="text-caption font-semibold text-muted">{p.who}</span>
          <span className={cn("leading-snug text-muted", big ? "text-label" : "text-caption")}>{p.description}</span>
        </span>
      </button>
    );
  };
  if (big) {
    return <div className="grid grid-cols-2 gap-2 lg:grid-cols-3 xl:gap-3">{[...(suggested ? [suggested] : []), ...rest].map(card)}</div>;
  }
  return (
    <>
      {suggested && (
        <>
          <h4 className="mb-2 text-caption font-semibold text-muted">{t("Suggested for you")}</h4>
          <div className="mb-2 flex flex-col">{card(suggested)}</div>
          <button
            type="button"
            onClick={() => setMore(!more)}
            aria-expanded={more}
            className="-mx-1 flex min-h-[36px] items-center gap-1 rounded-[6px] px-1 text-label font-semibold text-accent hover:underline dark:text-white touch:min-h-11"
          >
            <ChevronDown className={cn("h-4 w-4 transition-transform", more && "rotate-180")} aria-hidden />
            {more ? t("Fewer layouts") : t("More layouts ({n})", { n: rest.length })}
          </button>
        </>
      )}
      {(!suggested || more) && (
        <div className={cn("flex flex-col gap-2", suggested && "mt-2")}>
          {!suggested && <h4 className="text-caption font-semibold text-muted">{t("Layouts")}</h4>}
          {rest.map(card)}
        </div>
      )}
    </>
  );
}

function EmptyDashboard({ editing, presetList, suggestedId, onPreset, onBuild }: {
  editing: boolean;
  presetList: Preset[];
  suggestedId: Preset["id"];
  onPreset: (p: Preset) => void;
  onBuild: () => void;
}) {
  return (
    <section className="enter-up mb-7 rounded-card border border-hairline bg-surface/70 px-5 py-6 shadow-card xl:px-7 xl:py-7">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-navsel text-accent dark:text-white">
          <LayoutDashboard className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-heading font-extrabold text-ink">{editing ? t("Your dashboard is empty") : t("Nothing on your dashboard")}</h2>
          <p className="text-label text-muted">{t("Start from a layout made for your kind of work, or build your own from the widget list. You can change it any time.")}</p>
        </div>
        <Button variant="secondary" onClick={onBuild}>
          <Plus className="h-4 w-4" /> {t("Build my own")}
        </Button>
      </div>
      <PresetCards presetList={presetList} suggestedId={suggestedId} onPick={onPreset} big />
    </section>
  );
}

/**
 * The side panel of layouts and widgets to add, each widget with a live,
 * scaled-down preview. It opens with the editor and floats over the page
 * without a backdrop: the dashboard keeps its full width underneath, so what
 * you arrange is what you'll see after saving. On a phone or iPad it stops
 * at the top of the dock, so its Save button isn't hidden behind the bar.
 */
function WidgetPalette({ available, placed, ctx, presetList, suggestedId, current, unchanged, atSuggested, onAdd, onApply, onClear, onReset, onSave, onCancel, onClose }: {
  available: WidgetDef[];
  placed: Set<WidgetId>;
  ctx: WidgetCtx;
  presetList: Preset[];
  suggestedId: Preset["id"];
  current: LayoutItem[];
  unchanged: boolean;
  /** The page is the layout suggested for the person's work already (Reset has nothing to do). */
  atSuggested: boolean;
  onAdd: (w: WidgetDef) => void;
  onApply: (p: Preset) => void;
  onClear: () => void;
  /** Back to the layout suggested for the person's work. */
  onReset: () => void;
  onSave: () => void;
  /** Leaves the editor, throwing the changes away. */
  onCancel: () => void;
  /** Hides the panel only: the page stays in the editor, so the whole dashboard is in view. */
  onClose: () => void;
}) {
  const toAdd = available.filter((w) => !placed.has(w.id));
  const counts = toAdd.filter((w) => isCount(w.id) && !isFormCounts(w.id));
  const forms = toAdd.filter((w) => isFormCounts(w.id));
  const lists = toAdd.filter((w) => !isCount(w.id));
  const dock = useDockHeight();
  const group = (title: string, list: WidgetDef[]) =>
    list.length > 0 && (
      <>
        <h4 className="mb-2 mt-1 text-caption font-semibold text-muted">{title}</h4>
        <ul className="mb-4 flex flex-col gap-3">
          {list.map((w) => (
            <li key={w.id} className="overflow-hidden rounded-card border border-hairline">
              <div className="relative h-[118px] overflow-hidden bg-appbg" aria-hidden>
                {/* The real widget at half size, so what's added is what was shown. */}
                <div inert className="pointer-events-none absolute left-3 top-3 w-[calc(200%-48px)] origin-top-left scale-50">
                  {w.render(ctx, w.sizes[0])}
                </div>
              </div>
              <div className="flex items-center gap-3 border-t border-hairline px-3 py-2.5">
                <w.icon className="h-[18px] w-[18px] shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-bold text-ink">{widgetTitle(w)}</span>
                  <span className="block text-caption leading-snug text-muted">{widgetDescription(w)}</span>
                </span>
                <Button size="sm" variant="secondary" onClick={() => onAdd(w)} aria-label={t("Add {widget}", { widget: widgetTitle(w) })}>
                  <Plus className="h-3.5 w-3.5" /> {t("Add")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  return (
    <aside
      aria-label={t("Widgets")}
      // A floating glass panel with a gap all round, like the sidebar; clear of the dock on a tablet.
      style={{ bottom: dock + 12 }}
      className="dashboard-palette glass-sheet fixed right-3 top-3 z-40 flex w-[380px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-sheet"
    >
      <div className="flex items-center gap-2 border-b border-hairline px-4 py-3 pt-safe-top">
        <div className="min-w-0 flex-1">
          <h2 className="text-lead font-heading font-extrabold text-ink">{t("Customize Home")}</h2>
          <p className="text-caption leading-snug text-muted">{t("Drag widgets on the page to move them. Hide this panel to see the whole page.")}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t("Hide the panel")} title={t("Hide the panel (your changes stay)")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-input text-muted hover:bg-subtle hover:text-ink">
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 scroll-thin">
        <h3 className="mb-2 text-label font-bold text-ink">{t("Start from a layout")}</h3>
        <div data-tour="home-presets" className="mb-5">
          <PresetCards presetList={presetList} suggestedId={suggestedId} current={current} onPick={onApply} />
        </div>

        <h3 className="mb-2 text-label font-bold text-ink">{t("Add widgets")}</h3>
        {toAdd.length === 0 ? (
          <p className="rounded-input bg-subtle px-3 py-4 text-center text-label text-muted">{t("Every widget is on your dashboard.")}</p>
        ) : (
          <>
            {group(t("Lists (go in a column)"), lists)}
            {group(t("Counts (go in the top row)"), counts)}
            {group(t("Counts from your forms (top row; each shows when there's something to count)"), forms)}
          </>
        )}
      </div>
      {/* Above the dock, the dock has already cleared the home indicator. */}
      <div className={cn("flex items-center gap-2 border-t border-hairline px-4 py-3", dock === 0 && "pb-safe-bottom")}>
        <Button variant="ghost" size="sm" className="text-status-redText" onClick={onClear} disabled={current.length === 0}>
          {t("Clear all")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onReset} disabled={atSuggested} title={t("Back to the layout suggested for your work")}>
          {t("Reset")}
        </Button>
        <span className="flex-1" />
        {/* Cancel and Save live here: the panel covers the page's own buttons. */}
        <Button variant="secondary" onClick={onCancel}>{t("Cancel")}</Button>
        <Button onClick={onSave} disabled={unchanged} data-tour="home-save">
          {t("Save")}
        </Button>
      </div>
    </aside>
  );
}

/** A layout as a little picture: the counts row, then the wide and narrow columns. */
function PresetSketch({ items, big }: { items: LayoutItem[]; big: boolean }) {
  const top = inZone(items, "top");
  const bar = cn("block rounded-[2px] bg-strongline", big ? "h-[8px]" : "h-[6px]");
  const list = cn("block rounded-[2px] bg-strongline/80", big ? "h-[12px]" : "h-[9px]");
  return (
    <span className={cn("flex flex-col gap-[3px] overflow-hidden", big ? "h-[58px]" : "h-[46px]")} aria-hidden>
      {top.length > 0 && (
        <span className="flex gap-[3px]">
          {top.map((it) => <span key={it.id} className={cn(bar, "flex-1")} />)}
        </span>
      )}
      <span className="grid min-h-0 flex-1 grid-cols-[1.75fr_1fr] gap-[3px]">
        <span className="flex flex-col gap-[3px]">{inZone(items, "main").map((it) => <span key={it.id} className={list} />)}</span>
        <span className="flex flex-col gap-[3px]">{inZone(items, "side").map((it) => <span key={it.id} className={list} />)}</span>
      </span>
    </span>
  );
}

/**
 * How tall the phone / iPad dock is (AppShell's bottom bar), or 0 where there's
 * none (a computer, or while the on-screen keyboard has hidden it). It's a
 * flex sibling of the page, so a panel fixed to the screen has to stop above it.
 */
function useDockHeight() {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    let dock: HTMLElement | null = null;
    const read = () => setHeight(dock?.offsetHeight ?? 0);
    const ro = new ResizeObserver(read);
    const watch = () => {
      const now = document.querySelector<HTMLElement>('nav[data-tour="dock"]');
      if (now === dock) return;
      ro.disconnect();
      dock = now;
      if (dock) ro.observe(dock);
      read();
    };
    watch();
    // The dock comes and goes with the keyboard: notice when it's put back.
    const mo = new MutationObserver(watch);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  return height;
}
