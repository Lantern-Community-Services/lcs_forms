import { forwardRef, useId, useRef, useState, type InputHTMLAttributes } from "react";
import * as Popover from "@radix-ui/react-popover";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";
import { FIELD_CLASS, later, splitBoxClasses } from "./field-parts";

type Suggestion = { value: string; label: string };

/** The page's <datalist id={list}> options: value, plus its label when that says something else. */
function readList(list: string): Suggestion[] {
  const el = typeof document === "undefined" ? null : document.getElementById(list);
  if (!el) return [];
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const o of Array.from(el.querySelectorAll("option"))) {
    if (o.disabled || seen.has(o.value)) continue;
    seen.add(o.value);
    const text = (o.label || o.textContent || "").trim();
    out.push({ value: o.value, label: text && text !== o.value ? text : "" });
  }
  return out;
}

/**
 * A text box with a list of suggestions, for `<Input list="id">` with a `<datalist id="id">` on the
 * page: the site's own list under the box in place of the browser's. It reads the datalist's
 * options as the box is typed in, so a page keeps its datalist as it is. Anything can still be
 * typed. The list shows the options that contain what's typed (those starting with it first) when
 * typing, or on a click or arrow-down; arrow keys move, Enter or a click puts one in the box, and
 * Escape or Tab closes it. Escape closes only the list inside a dialog.
 */
export const SuggestField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, list, onChange, onKeyDown, onBlur, onClick, ...props }, ref) => {
    const box = useRef<HTMLInputElement | null>(null);
    const wrap = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const id = useId();
    const [open, setOpen] = useState(false);
    const [items, setItems] = useState<Suggestion[]>([]);
    const [active, setActive] = useState(-1);
    const [outer, inner] = splitBoxClasses(className);

    const show = (text: string) => {
      const q = text.trim().toLowerCase();
      const all = list ? readList(list) : [];
      const hits = q ? all.filter((o) => o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)) : all;
      const starts = (o: Suggestion) => o.value.toLowerCase().startsWith(q) || o.label.toLowerCase().startsWith(q);
      const sorted = q ? [...hits.filter(starts), ...hits.filter((o) => !starts(o))] : hits;
      // Nothing to suggest once the box holds the only match.
      const done = sorted.length === 1 && sorted[0].value === text;
      setItems(sorted.slice(0, 100));
      setActive(-1);
      setOpen(sorted.length > 0 && !done);
    };
    const pick = (o: Suggestion) => {
      const el = box.current;
      setOpen(false);
      if (!el) return;
      later(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, o.value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const moveTo = (i: number) => {
      setActive(i);
      listRef.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
    };
    const can = !props.disabled && !props.readOnly;
    // A click, Enter or Tab on the list keeps its events off the page around the box.
    const keep = { onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation() };

    return (
      <Popover.Root open={open && can} onOpenChange={(next) => !next && setOpen(false)}>
        <Popover.Anchor asChild>
          <div ref={wrap} className={cn("relative", outer)}>
            <input
              ref={(el) => {
                box.current = el;
                if (typeof ref === "function") ref(el);
                else if (ref) ref.current = el;
              }}
              data-ui="field"
              autoComplete="off"
              {...props}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
              className={cn(FIELD_CLASS, inner)}
              onChange={(e) => {
                onChange?.(e);
                if (document.activeElement === e.currentTarget) show(e.target.value);
              }}
              onClick={(e) => {
                onClick?.(e);
                if (!open && can) show(e.currentTarget.value);
              }}
              onBlur={(e) => {
                onBlur?.(e);
                setOpen(false);
              }}
              onKeyDown={(e) => {
                onKeyDown?.(e);
                if (e.defaultPrevented || !can) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  if (!open) show(e.currentTarget.value);
                  else moveTo(Math.min(active + 1, items.length - 1));
                } else if (e.key === "ArrowUp" && open) {
                  e.preventDefault();
                  moveTo(Math.max(active - 1, 0));
                } else if (e.key === "Enter" && open && active >= 0) {
                  e.preventDefault();
                  pick(items[active]);
                } else if (e.key === "Tab") setOpen(false);
              }}
            />
          </div>
        </Popover.Anchor>
        <Popover.Portal>
          <Popover.Content
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => {
              if (wrap.current?.contains(e.target as Node)) e.preventDefault();
            }}
            {...keep}
            className="z-50 w-[var(--radix-popper-anchor-width)] min-w-[12rem] max-w-[calc(100vw-1rem)] rounded-panel border border-hairline bg-surface p-1 shadow-panel outline-none"
          >
            <div
              ref={listRef}
              id={id}
              role="listbox"
              aria-label={t("Suggestions")}
              // The box keeps the focus (and a phone its keyboard) while a row is picked.
              onMouseDown={(e) => e.preventDefault()}
              className="max-h-[min(18rem,var(--radix-popper-available-height))] overflow-y-auto overscroll-contain scroll-thin"
            >
              {items.map((o, i) => (
                <div
                  key={o.value}
                  id={`${id}-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === active}
                  onClick={() => pick(o)}
                  onPointerMove={() => active !== i && setActive(i)}
                  className={cn(
                    "flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-input px-3 py-1.5 text-body touch:min-h-11",
                    i === active ? "bg-navsel text-ink" : "text-ink"
                  )}
                >
                  <span className="min-w-0 truncate font-semibold">{o.value}</span>
                  {o.label && <span className="min-w-0 shrink truncate text-label text-muted">{o.label}</span>}
                </div>
              ))}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  }
);
SuggestField.displayName = "SuggestField";
