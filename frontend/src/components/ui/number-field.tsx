import { forwardRef, useEffect, useRef, type InputHTMLAttributes, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { FIELD_CLASS, later, splitBoxClasses } from "./field-parts";

const num = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);
const places = (n: number) => {
  const s = String(n);
  const i = s.indexOf(".");
  return i < 0 || s.includes("e") ? 0 : s.length - i - 1;
};

/**
 * The value one step up or down from `text`, as the browser's own arrows step: onto the step grid
 * that starts at min (or 0), and kept between min and max. An empty box starts at min when that's
 * above 0, else one step from 0. Rounded to the step's decimals, so 0.1 + 0.2 shows 0.3.
 */
export function stepNumber(text: string, dir: 1 | -1, step: number, min?: number, max?: number): string {
  const n = text.trim() === "" ? NaN : Number(text);
  let next: number;
  if (!Number.isFinite(n)) {
    if (min != null && min > 0) next = min;
    else if (max != null && max < 0) next = max;
    else next = dir * step;
  } else {
    const base = min ?? 0;
    const k = (n - base) / step;
    const on = Math.abs(k - Math.round(k)) < 1e-9;
    next = base + (on ? Math.round(k) + dir : dir > 0 ? Math.ceil(k) : Math.floor(k)) * step;
  }
  if (min != null && next < min) next = min;
  if (max != null && next > max) next = max;
  return String(Number(next.toFixed(Math.max(places(step), min != null ? places(min) : 0))));
}

/**
 * A number box without the browser's tiny spin arrows (index.css hides them). On a computer, the
 * site's own up/down pair sits at the right: a click steps once, holding keeps stepping, and the
 * arrow keys still step as before. A phone or iPad has no arrows anyway; it gets the number keypad
 * (inputMode) when the box can't go below 0. The scroll wheel no longer changes a focused box's
 * value while scrolling past it. Same value and onChange as the browser's box.
 */
export const NumberField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, onWheel, ...props }, ref) => {
  const box = useRef<HTMLInputElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [outer, inner] = splitBoxClasses(className);
  const min = num(props.min);
  const max = num(props.max);
  const step = num(props.step) || 1;
  const can = !props.disabled && !props.readOnly;
  // Whole numbers from 0 up get the digits-only keypad; decimals the one with a point. A box that
  // can go negative keeps the browser's own keyboard, which has a minus key.
  const inputMode = props.inputMode ?? (min != null && min >= 0 ? (Number.isInteger(step) ? "numeric" : "decimal") : undefined);

  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);

  const bump = (dir: 1 | -1) => {
    const el = box.current;
    if (!el) return;
    const next = stepNumber(el.value, dir, step, min, max);
    if (next === el.value) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const press = (dir: 1 | -1) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    // Keeps the focus in the box (and doesn't select the arrow).
    e.preventDefault();
    box.current?.focus({ preventScroll: true });
    stop();
    later(() => bump(dir));
    const again = () => {
      bump(dir);
      timer.current = window.setTimeout(again, 70);
    };
    timer.current = window.setTimeout(again, 400);
  };
  const arrow = "flex flex-1 items-center justify-center text-muted transition-colors hover:bg-rowhover hover:text-ink active:bg-subtle";

  return (
    <div className={cn("relative", outer)}>
      <input
        ref={(el) => {
          box.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        data-ui="field"
        {...props}
        type="number"
        inputMode={inputMode}
        onWheel={(e) => {
          onWheel?.(e);
          // Chrome changes a focused number box's value under the wheel; scroll the page instead.
          if (document.activeElement === e.currentTarget) e.currentTarget.blur();
        }}
        className={cn(FIELD_CLASS, "tabular-nums", can && "pr-8 touch:pr-3", inner)}
      />
      {can && (
        <div aria-hidden className="absolute inset-y-px right-px flex w-7 flex-col overflow-hidden rounded-r-input touch:hidden">
          <button type="button" tabIndex={-1} onPointerDown={press(1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} className={arrow}>
            <ChevronUp className="h-3.5 w-3.5" strokeWidth={2.5} />
          </button>
          <button type="button" tabIndex={-1} onPointerDown={press(-1)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} className={arrow}>
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.5} />
          </button>
        </div>
      )}
    </div>
  );
});
NumberField.displayName = "NumberField";
