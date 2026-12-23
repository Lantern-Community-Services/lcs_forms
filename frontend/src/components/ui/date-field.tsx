import {
  forwardRef,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ForwardedRef,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { MONTH_NAMES } from "@/lib/formats";
import { Sheet, SheetBody, SheetContent, SheetHeader } from "./sheet";
import { typeUsDate, usDateToIso } from "./birth-date-input";
import { later, nameOf, splitBoxClasses } from "./field-parts";

/**
 * The site's own date and time boxes, in place of the browser's. `<Input type="date">`, `"time"` and
 * `"datetime-local"` render these (input.tsx), so every date on the site, and in every code form
 * through @lcs/ui, opens the same calendar.
 *
 * On a computer the box takes typing (MM/DD/YYYY, or a time like "9:30am") and a click opens the
 * calendar or the list of times under it; arrow-down opens it from the keyboard. On an iPad a tap
 * opens it, and on a phone it opens as the centred sheet. The value is what the browser's own box
 * gave, "YYYY-MM-DD", "HH:MM" or "YYYY-MM-DDTHH:MM" ("" when empty), held by a hidden input that
 * sends the change, so `onChange={(e) => set(e.target.value)}` reads as it always did.
 */

type NativeProps = InputHTMLAttributes<HTMLInputElement>;

// ── Days and times as text ────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)/;
const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT_MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));

const asDay = (v: unknown) => (typeof v === "string" && DAY.test(v.slice(0, 10)) ? v.slice(0, 10) : "");
const asTime = (v: unknown) => (typeof v === "string" && TIME.test(v) ? v.slice(0, 5) : "");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const monthOf = (day: string) => day.slice(0, 7);
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
};
const daysIn = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
/** The same day of another month, or its last day when it's shorter. */
const sameDayIn = (day: string, month: string) => `${month}-${pad(Math.min(Number(day.slice(8)), daysIn(month)))}`;
/** "12/21/2026" */
const usText = (day: string) => (day ? `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}` : "");
/** "Monday, December 21, 2026", for a screen reader. */
const longText = (day: string) => `${WEEKDAYS[weekdayOf(day)]}, ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}, ${day.slice(0, 4)}`;

/** What's typed, as a day: MM/DD/YYYY, or a two-digit year read as the nearest one ("1/5/26" → 2026). */
function readTypedDay(text: string): string | null {
  const whole = usDateToIso(text);
  if (whole) return whole;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(text.trim());
  if (!m) return null;
  let y = 2000 + Number(m[3]);
  if (y > new Date().getFullYear() + 20) y -= 100;
  return usDateToIso(`${m[1]}/${m[2]}/${y}`);
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (n: number) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
/** "9:30 AM" */
const timeText = (t: string) => {
  if (!t) return "";
  const h = Number(t.slice(0, 2));
  return `${h % 12 === 0 ? 12 : h % 12}:${t.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};

/** "930", "9:30", "9.30pm", "21:30", "9p", "9:30 AM" → "HH:MM", or null. A bare hour from 1 to 7 is the afternoon. */
function parseTime(text: string): string | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, "").replace(".", ":");
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?(a|am|p|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (min > 59) return null;
  const ap = m[3];
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap.startsWith("p") && h !== 12) h += 12;
    if (ap.startsWith("a") && h === 12) h = 0;
  } else if (h > 23) return null;
  else if (!m[2] && h >= 1 && h <= 7) h += 12;
  return fromMin(h * 60 + min);
}

// ── Plumbing ──────────────────────────────────────────────────────────────

/** html[data-device], which the shell and the code-form runtime both keep up to date. */
const watchDevice = (cb: () => void) => {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-device"] });
  return () => mo.disconnect();
};
const readDevice = () => document.documentElement.dataset.device ?? "desktop";
const useDevice = () => useSyncExternalStore(watchDevice, readDevice, () => "desktop");

const setNativeValue = (el: HTMLInputElement, v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (set) set.call(el, v);
  else el.value = v;
};

/**
 * The hidden input that holds the value and sends the change event, as the browser's own box did:
 * React's onChange, a form's name and `required`, a ref, and the tours' check that a field is
 * filled all read it. Without a `value` it keeps its own (from `defaultValue`).
 */
function useHiddenValue(props: NativeProps, ref: ForwardedRef<HTMLInputElement>) {
  const { value, defaultValue, onChange, name, required, form, type: _type, ...rest } = props;
  const native = useRef<HTMLInputElement | null>(null);
  const [inner, setInner] = useState(defaultValue != null ? String(defaultValue) : "");
  const current = value != null ? String(value) : inner;
  const send = (v: string) =>
    later(() => {
      const el = native.current;
      if (!el || el.value === v) return;
      setNativeValue(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (value == null) setInner(v);
    });
  const hidden = (
    <input
      ref={(el) => {
        native.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      type="text"
      aria-hidden
      tabIndex={-1}
      className="sr-only"
      autoComplete="off"
      {...(value != null ? { value: String(value) } : { defaultValue })}
      onChange={(e) => {
        if (value == null) setInner(e.target.value);
        onChange?.(e);
      }}
      name={name}
      required={required}
      form={form}
      disabled={rest.disabled}
    />
  );
  return { current, send, hidden, rest };
}

const boxClass = (look: string) =>
  cn(
    "w-full min-h-9 rounded-input border border-fieldline bg-surface py-1.5 pl-3 pr-10 text-body tabular-nums text-ink placeholder:text-muted touch:min-h-11",
    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
    "aria-expanded:border-navy",
    "disabled:cursor-not-allowed disabled:opacity-60 disabled:bg-subtle",
    "read-only:cursor-pointer disabled:read-only:cursor-not-allowed",
    look
  );

const iconClass =
  "absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-input text-muted hover:text-ink disabled:pointer-events-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy touch:w-11";

interface BoxProps extends Omit<NativeProps, "value" | "defaultValue" | "onChange" | "type" | "min" | "max"> {
  value: string;
  onValue: (v: string) => void;
  min?: string;
  max?: string;
  /** The hidden input, kept inside the box's wrapper. */
  extra?: ReactNode;
}

interface Opener {
  open: boolean;
  sheet: boolean;
  /** Bumped to move focus into the calendar or list (0 while it shouldn't). */
  focusTick: number;
  title: string;
  show: (focus: boolean) => void;
  hide: (refocus: boolean) => void;
  focusInside: () => void;
}

/**
 * Opening and closing: a popover on a computer or tablet, the sheet on a phone. A mouse press in the
 * box opens it and leaves the cursor in the box for typing; the keyboard, the icon and a tap move
 * focus into it. Closing by a pick or Escape puts focus back in the box.
 */
function useOpener(field: React.RefObject<HTMLInputElement | null>, blocked: boolean, ariaLabel: string | undefined, labelledBy: string | undefined, fallback: string): Opener & { back: React.MutableRefObject<boolean> } {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [title, setTitle] = useState(fallback);
  const back = useRef(false);
  return {
    open,
    sheet,
    focusTick,
    title,
    back,
    show: (focus) => {
      if (blocked) return;
      if (!open) {
        setSheet(document.documentElement.dataset.device === "phone");
        setTitle(nameOf(field.current, ariaLabel, labelledBy, fallback));
        setOpen(true);
      }
      if (focus) setFocusTick((t) => t + 1);
    },
    hide: (refocus) => {
      back.current = refocus;
      setOpen(false);
      setFocusTick(0);
    },
    focusInside: () => setFocusTick((t) => t + 1),
  };
}

/** The popover (or the sheet on a phone) holding the calendar or the list of times. */
function Panel({ o, wrap, field, id, width, children }: { o: Opener & { back: React.MutableRefObject<boolean> }; wrap: React.RefObject<HTMLDivElement | null>; field: React.RefObject<HTMLInputElement | null>; id: string; width: string; children: ReactNode }) {
  const toBox = () => field.current?.focus({ preventScroll: true });
  // A pick inside must not reach the page's own click and key handlers through React's tree.
  const keep = { onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation() };
  if (o.sheet) {
    return (
      <Sheet open={o.open} onOpenChange={(next) => !next && o.hide(true)}>
        <SheetContent
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            toBox();
          }}
          {...keep}
        >
          <SheetHeader title={o.title} />
          <SheetBody className="px-4 py-3">{children}</SheetBody>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover.Portal>
      <Popover.Content
        id={id}
        role="dialog"
        aria-label={o.title}
        side="bottom"
        align="start"
        sideOffset={4}
        collisionPadding={8}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (o.back.current) toBox();
          o.back.current = false;
        }}
        onEscapeKeyDown={() => {
          o.back.current = true;
        }}
        onInteractOutside={(e) => {
          // The box and its icon are outside the popover but part of the field.
          if (wrap.current?.contains(e.target as Node)) e.preventDefault();
        }}
        {...keep}
        className={cn("z-50 max-w-[calc(100vw-1rem)] rounded-panel border border-hairline bg-surface p-3 shadow-panel outline-none", width)}
      >
        {children}
      </Popover.Content>
    </Popover.Portal>
  );
}

// ── A day ─────────────────────────────────────────────────────────────────

function DateBox({ value, onValue, min, max, disabled, readOnly, className, placeholder, extra, id, onBlur, onClick, onKeyDown, onPointerDown, "aria-label": ariaLabel, "aria-labelledby": labelledBy, ...rest }: BoxProps) {
  const device = useDevice();
  const touch = device !== "desktop";
  const [box, look] = splitBoxClasses(className);
  const wrap = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const day = asDay(value);
  const lo = asDay(min) || undefined;
  const hi = asDay(max) || undefined;

  // What's in the box. A day arriving from outside replaces it; one this box sent doesn't (that
  // would reformat "4/2/1980" mid-typing).
  const [text, setText] = useState(() => usText(day));
  const shown = useRef(day);
  useEffect(() => {
    if (day === shown.current) return;
    shown.current = day;
    setText(usText(day));
  }, [day]);
  const commit = (v: string) => {
    shown.current = v;
    if (v !== day) onValue(v);
  };

  const o = useOpener(field, Boolean(disabled || readOnly), ariaLabel, labelledBy, "Choose a date");
  const pick = (v: string) => {
    setText(usText(v));
    commit(v);
    o.hide(true);
  };
  const typed = readTypedDay(text);

  return (
    <Popover.Root open={o.open && !o.sheet} onOpenChange={(next) => !next && o.hide(o.back.current)}>
      <Popover.Anchor asChild>
        <div ref={wrap} className={cn("relative", box)}>
          <input
            {...rest}
            ref={field}
            id={id}
            type="text"
            data-ui="field"
            value={text}
            readOnly={touch || readOnly}
            disabled={disabled}
            inputMode={touch ? "none" : "numeric"}
            autoComplete="off"
            placeholder={placeholder ?? "MM/DD/YYYY"}
            aria-label={ariaLabel}
            aria-labelledby={labelledBy}
            aria-haspopup="dialog"
            aria-expanded={o.open}
            aria-controls={o.open && !o.sheet ? panelId : undefined}
            onChange={(e) => {
              const t = typeUsDate(e.target.value);
              setText(t);
              const iso = usDateToIso(t);
              if (iso) commit(iso);
              else if (!t) commit("");
            }}
            onBlur={(e) => {
              if (typed) {
                setText(usText(typed));
                commit(typed);
              } else {
                // Part of a date, or an emptied box the page didn't take (a range that must have both
                // ends): show the day it really holds, as the browser's own box did.
                setText(usText(day));
              }
              onBlur?.(e);
            }}
            onPointerDown={(e) => {
              onPointerDown?.(e);
              if (!touch && e.pointerType === "mouse" && e.button === 0) o.show(false);
            }}
            onClick={(e) => {
              onClick?.(e);
              if (touch) (o.open ? o.hide(false) : o.show(true));
            }}
            onKeyDown={(e) => {
              onKeyDown?.(e);
              if (e.defaultPrevented) return;
              if (e.key === "ArrowDown" || (touch && (e.key === "Enter" || e.key === " "))) {
                e.preventDefault();
                o.show(true);
              } else if (e.key === "Enter" && typed) {
                setText(usText(typed));
                // A day typed but not yet sent: the first Enter takes it, the next submits.
                if (typed !== day) e.preventDefault();
                commit(typed);
                if (o.open) o.hide(true);
              }
            }}
            className={boxClass(look)}
          />
          <button type="button" tabIndex={-1} aria-hidden disabled={disabled || readOnly} onClick={() => (o.open ? o.hide(true) : o.show(true))} className={iconClass}>
            <CalendarDays className="h-[18px] w-[18px]" />
          </button>
          {extra}
        </div>
      </Popover.Anchor>
      {o.open && (
        <Panel o={o} wrap={wrap} field={field} id={panelId} width="w-[19rem]">
          <Calendar value={typed ?? day} min={lo} max={hi} big={o.sheet} focusTick={o.focusTick} onPick={pick} chosen={day} />
        </Panel>
      )}
    </Popover.Root>
  );
}

type View = "day" | "month" | "year";

/**
 * A month of days, Sunday first, with the month and year headings opening a grid of months and of
 * years, so a date decades back is three taps. Arrow keys move a day or a week, Page Up and Down a
 * month, Home and End to the week's ends; Enter picks.
 */
function Calendar({ value, chosen, min, max, big, focusTick, onPick }: { value: string; chosen: string; min?: string; max?: string; big: boolean; focusTick: number; onPick: (day: string) => void }) {
  const today = todayIso();
  const start = value || (max && max < today ? max : min && min > today ? min : today);
  const [month, setMonth] = useState(monthOf(start));
  const [active, setActive] = useState(start);
  const [view, setView] = useState<View>("day");
  const grid = useRef<HTMLDivElement>(null);
  const keyed = useRef(false);

  // Follow a day typed into the box.
  useEffect(() => {
    if (!value) return;
    setMonth(monthOf(value));
    setActive(value);
  }, [value]);

  // Effects run once React has drawn the grid, so focus moves straight away: waiting a frame let a key
  // typed right after land in the box instead.
  const focusActive = () => grid.current?.querySelector<HTMLElement>("[data-active]")?.focus({ preventScroll: true });
  useEffect(() => {
    if (!focusTick) return;
    setView("day");
    focusActive();
  }, [focusTick]);
  // Right after the new month is drawn (not a frame later), so a key typed straight after lands here.
  useLayoutEffect(() => {
    if (!keyed.current) return;
    keyed.current = false;
    grid.current?.querySelector<HTMLElement>("[data-active]")?.focus({ preventScroll: true });
  }, [active]);
  // Changing grid (days, months, years) unmounts the button that did it: focus the new grid's place.
  const months = useRef<HTMLDivElement>(null);
  const shownView = useRef(view);
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    if (view === "day") focusActive();
    if (view === "month") months.current?.querySelector<HTMLElement>("[data-here]")?.focus({ preventScroll: true });
  }, [view]);

  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max);
  const canBack = !min || shiftMonth(month, -1) >= monthOf(min);
  const canNext = !max || shiftMonth(month, 1) <= monthOf(max);
  const goMonth = (m: string) => {
    setMonth(m);
    setActive(sameDayIn(active, m));
  };

  const move = (e: ReactKeyboardEvent, day: string) => {
    const to: Record<string, () => string> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      PageUp: () => sameDayIn(day, shiftMonth(monthOf(day), e.shiftKey ? -12 : -1)),
      PageDown: () => sameDayIn(day, shiftMonth(monthOf(day), e.shiftKey ? 12 : 1)),
      Home: () => addDays(day, -weekdayOf(day)),
      End: () => addDays(day, 6 - weekdayOf(day)),
    };
    const next = to[e.key]?.();
    if (!next) return;
    e.preventDefault();
    if ((min && next < min) || (max && next > max)) return;
    keyed.current = true;
    setActive(next);
    setMonth(monthOf(next));
  };

  // In the phone sheet the columns are wide: a day stays a near-square key rather than a long bar.
  const cell = big ? "mx-auto h-11 max-w-12" : "h-9 touch:h-11";
  const [y, m] = month.split("-").map(Number);
  const first = addDays(`${month}-01`, -weekdayOf(`${month}-01`));
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const rows = monthOf(days[35]) === month ? 6 : monthOf(days[28]) === month ? 5 : 4;

  if (view === "month") {
    return (
      <div>
        <Heading
          onBack={() => setMonth(`${y - 1}-${pad(m)}`)}
          onNext={() => setMonth(`${y + 1}-${pad(m)}`)}
          canBack={!min || y - 1 >= Number(min.slice(0, 4))}
          canNext={!max || y + 1 <= Number(max.slice(0, 4))}
          onTitle={() => setView("year")}
          titleLabel="Choose another year"
          backLabel="Previous year"
          nextLabel="Next year"
        >
          {y}
        </Heading>
        <div ref={months} className="grid grid-cols-3 gap-1.5">
          {SHORT_MONTHS.map((name, i) => {
            const mm = `${y}-${pad(i + 1)}`;
            const off = Boolean((min && mm < monthOf(min)) || (max && mm > monthOf(max)));
            const on = monthOf(chosen) === mm;
            return (
              <button
                key={name}
                type="button"
                disabled={off}
                aria-label={`${MONTH_NAMES[i]} ${y}`}
                aria-pressed={on}
                data-here={mm === month ? "" : undefined}
                onClick={() => {
                  goMonth(mm);
                  setView("day");
                }}
                className={dayCell(on, off, false, big ? "h-12" : "h-11")}
              >
                {name}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (view === "year") {
    return <YearGrid year={y} chosen={chosen ? Number(chosen.slice(0, 4)) : 0} min={min} max={max} big={big} onPick={(yy) => {
      setMonth(`${yy}-${pad(m)}`);
      setView("month");
    }} />;
  }

  return (
    <div>
      <Heading
        onBack={() => goMonth(shiftMonth(month, -1))}
        onNext={() => goMonth(shiftMonth(month, 1))}
        canBack={canBack}
        canNext={canNext}
        onTitle={() => setView("month")}
        titleLabel="Choose another month or year"
        backLabel="Previous month"
        nextLabel="Next month"
      >
        {MONTH_NAMES[m - 1]} {y}
      </Heading>
      <div className="grid grid-cols-7 text-center text-caption font-bold uppercase tracking-wide text-muted" aria-hidden>
        {WEEK.map((d) => (
          <span key={d} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div ref={grid} className="grid grid-cols-7 gap-0.5">
        {days.slice(0, rows * 7).map((d) => {
          const off = !allowed(d);
          const on = d === chosen;
          const isActive = d === active;
          return (
            <button
              key={d}
              type="button"
              tabIndex={isActive ? 0 : -1}
              data-active={isActive ? "" : undefined}
              aria-label={longText(d)}
              aria-pressed={on}
              aria-disabled={off || undefined}
              aria-current={d === today ? "date" : undefined}
              onClick={() => !off && onPick(d)}
              onKeyDown={(e) => move(e, d)}
              onFocus={() => setActive(d)}
              className={cn(
                dayCell(on, off, monthOf(d) !== month, cell),
                d === today && !on && "ring-[1.5px] ring-inset ring-navy dark:ring-white",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-navy"
              )}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 border-t border-hairline pt-2.5">
        {allowed(today) && (
          <button type="button" onClick={() => onPick(today)} className={quickClass}>
            Today
          </button>
        )}
        {chosen && (
          <button type="button" onClick={() => onPick("")} className={cn(quickClass, "ml-auto text-muted")}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

const quickClass =
  "min-h-[34px] rounded-pill border border-hairline px-3 text-label font-bold text-ink hover:bg-rowhover focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy touch:min-h-11";

const dayCell = (on: boolean, off: boolean, outside: boolean, size: string) =>
  cn(
    "grid w-full place-items-center rounded-input text-body tabular-nums transition-colors motion-reduce:transition-none",
    size,
    on
      ? "bg-navy font-extrabold text-white dark:bg-white dark:text-navy"
      : off
        ? "cursor-default text-muted/40"
        : outside
          ? "text-muted hover:bg-rowhover"
          : "font-semibold text-ink hover:bg-rowhover"
  );

function Heading({ children, onBack, onNext, canBack, canNext, onTitle, titleLabel, backLabel, nextLabel }: {
  children: ReactNode;
  onBack: () => void;
  onNext: () => void;
  canBack: boolean;
  canNext: boolean;
  onTitle: () => void;
  titleLabel: string;
  backLabel: string;
  nextLabel: string;
}) {
  const arrow = "grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-rowhover disabled:opacity-30 disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy touch:h-11 touch:w-11";
  return (
    <div className="mb-1.5 flex items-center justify-between gap-1">
      <button type="button" aria-label={backLabel} disabled={!canBack} onClick={onBack} className={arrow}>
        <ChevronLeft className="h-5 w-5" />
      </button>
      <button type="button" aria-label={titleLabel} onClick={onTitle} className="rounded-input px-2 py-1 font-heading text-body-lg font-extrabold text-ink hover:bg-rowhover focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy">
        {children}
      </button>
      <button type="button" aria-label={nextLabel} disabled={!canNext} onClick={onNext} className={arrow}>
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}

/** Every year the field allows (or 120 back and 20 ahead), scrolled to the one showing. */
function YearGrid({ year, chosen, min, max, big, onPick }: { year: number; chosen: number; min?: string; max?: string; big: boolean; onPick: (y: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const now = new Date().getFullYear();
  const lo = min ? Number(min.slice(0, 4)) : now - 120;
  const hi = max ? Number(max.slice(0, 4)) : now + 20;
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-year="${year}"]`);
    if (el && box.current) box.current.scrollTop = el.offsetTop - box.current.clientHeight / 2 + el.offsetHeight / 2;
    el?.focus({ preventScroll: true });
  }, [year]);
  const years = Array.from({ length: Math.max(hi - lo + 1, 1) }, (_, i) => lo + i);
  return (
    <div>
      <p className="mb-2 px-1 text-label font-semibold text-muted">Choose a year</p>
      <div ref={box} className={cn("relative grid grid-cols-4 gap-1 overflow-y-auto overscroll-contain pr-0.5 scroll-thin", big ? "max-h-[18rem]" : "max-h-[15rem] touch:max-h-[16.5rem]")}>
        {years.map((yy) => (
          <button key={yy} type="button" data-year={yy} aria-pressed={yy === chosen} onClick={() => onPick(yy)} className={cn(dayCell(yy === chosen, false, false, big ? "h-11" : "h-10 touch:h-11"), "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy", yy === year && yy !== chosen && "bg-rowhover")}>
            {yy}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── A time ────────────────────────────────────────────────────────────────

function TimeBox({ value, onValue, min, max, step, disabled, readOnly, className, placeholder, extra, id, onBlur, onClick, onKeyDown, onPointerDown, "aria-label": ariaLabel, "aria-labelledby": labelledBy, ...rest }: BoxProps) {
  const device = useDevice();
  const touch = device !== "desktop";
  const [box, look] = splitBoxClasses(className);
  const wrap = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const time = asTime(value);

  const [text, setText] = useState(() => timeText(time));
  const shown = useRef(time);
  useEffect(() => {
    if (time === shown.current) return;
    shown.current = time;
    setText(timeText(time));
  }, [time]);
  const commit = (v: string) => {
    shown.current = v;
    setText(timeText(v));
    if (v !== time) onValue(v);
  };
  /** Typing is read when it's done: on Enter, on leaving the box, or on a pick. */
  const settle = () => {
    if (!text.trim()) return commit("");
    const t = parseTime(text);
    if (t) commit(t);
    else setText(timeText(time));
  };

  const o = useOpener(field, Boolean(disabled || readOnly), ariaLabel, labelledBy, "Choose a time");
  const pick = (v: string) => {
    commit(v);
    o.hide(true);
  };
  // A list every 15 minutes, or every `step` when that's longer.
  const every = Math.max(15, Math.round(Number(step) / 60) || 0);
  const typed = text ? parseTime(text) : null;

  return (
    <Popover.Root open={o.open && !o.sheet} onOpenChange={(next) => !next && o.hide(o.back.current)}>
      <Popover.Anchor asChild>
        <div ref={wrap} className={cn("relative", box)}>
          <input
            {...rest}
            ref={field}
            id={id}
            type="text"
            data-ui="field"
            value={text}
            readOnly={touch || readOnly}
            disabled={disabled}
            inputMode={touch ? "none" : "text"}
            autoComplete="off"
            placeholder={placeholder ?? "--:-- --"}
            aria-label={ariaLabel}
            aria-labelledby={labelledBy}
            aria-haspopup="dialog"
            aria-expanded={o.open}
            aria-controls={o.open && !o.sheet ? panelId : undefined}
            onChange={(e) => setText(e.target.value.slice(0, 12))}
            onBlur={(e) => {
              settle();
              onBlur?.(e);
            }}
            onPointerDown={(e) => {
              onPointerDown?.(e);
              if (!touch && e.pointerType === "mouse" && e.button === 0) o.show(false);
            }}
            onClick={(e) => {
              onClick?.(e);
              if (touch) (o.open ? o.hide(false) : o.show(true));
            }}
            onKeyDown={(e) => {
              onKeyDown?.(e);
              if (e.defaultPrevented) return;
              if (e.key === "ArrowDown" || (touch && (e.key === "Enter" || e.key === " "))) {
                e.preventDefault();
                o.show(true);
              } else if (e.key === "Enter") {
                // A time typed but not yet sent: the first Enter takes it, the next submits.
                const next = text.trim() ? parseTime(text) : "";
                if (o.open || (next != null && next !== time)) e.preventDefault();
                settle();
                if (o.open) o.hide(true);
              }
            }}
            className={boxClass(look)}
          />
          <button type="button" tabIndex={-1} aria-hidden disabled={disabled || readOnly} onClick={() => (o.open ? o.hide(true) : o.show(true))} className={iconClass}>
            <Clock className="h-[18px] w-[18px]" />
          </button>
          {extra}
        </div>
      </Popover.Anchor>
      {o.open && (
        <Panel o={o} wrap={wrap} field={field} id={panelId} width="w-[16rem]">
          <TimePanel value={typed ?? time} chosen={time} min={asTime(min)} max={asTime(max)} every={every} big={o.sheet} focusTick={o.focusTick} onPick={pick} />
        </Panel>
      )}
    </Popover.Root>
  );
}

interface TimeProps {
  /** The time to show: typed, or the one chosen. */
  value: string;
  chosen: string;
  min: string;
  max: string;
  big: boolean;
  focusTick: number;
  onPick: (t: string) => void;
}

/**
 * Two ways to a time: the quick list every 15 minutes, one tap for the usual ones, and "Set an exact
 * time", hour / minute / AM-PM columns for any minute without a keyboard (an iPad or phone box takes
 * no typing). It opens on the columns when the time chosen isn't on the list.
 */
function TimePanel({ every, ...p }: TimeProps & { every: number }) {
  const [exact, setExact] = useState(() => Boolean(p.chosen) && toMin(p.chosen) % every !== 0);
  // After a switch, focus goes to the new view (the button that did it is gone).
  const [switched, setSwitched] = useState(false);
  const go = (to: boolean) => {
    setSwitched(true);
    setExact(to);
  };
  if (exact) return <ExactTime {...p} autoFocus={switched} onBack={() => go(false)} />;
  return (
    <div>
      <TimeList {...p} every={every} autoFocus={switched} />
      <div className="mt-2 border-t border-hairline pt-2">
        <button type="button" onClick={() => go(true)} className={cn(quickClass, "flex w-full items-center justify-center gap-1.5")}>
          <Clock className="h-4 w-4 text-muted" aria-hidden />
          Set an exact time
        </button>
      </div>
    </div>
  );
}

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const nowTime = () => {
  const d = new Date();
  return fromMin(d.getHours() * 60 + d.getMinutes());
};

/** Hour, minute and AM/PM columns, then "Set 9:37 AM". Starts on the time chosen, or now. */
function ExactTime({ value, chosen, min, max, big, focusTick, autoFocus, onPick, onBack }: TimeProps & { autoFocus: boolean; onBack: () => void }) {
  const start = value || chosen || nowTime();
  const read = (t: string) => ({ h: Number(t.slice(0, 2)) % 12 || 12, m: Number(t.slice(3, 5)), pm: Number(t.slice(0, 2)) >= 12 });
  const [d, setD] = useState(() => read(start));
  // Follow a time typed into the box on a computer.
  const seen = useRef(start);
  useEffect(() => {
    if (start === seen.current) return;
    seen.current = start;
    setD(read(start));
  }, [start]);
  const draft = fromMin(((d.h % 12) + (d.pm ? 12 : 0)) * 60 + d.m);
  const ok = (!min || draft >= min) && (!max || draft <= max);

  const cols = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoFocus && !focusTick) return;
    cols.current?.querySelector<HTMLElement>("[data-on]")?.focus({ preventScroll: true });
  }, [focusTick]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div ref={cols} className="flex gap-1">
        <Column label="Hour" items={HOURS} chosen={d.h} show={String} onPick={(h) => setD({ ...d, h })} big={big} />
        <Column label="Minute" items={MINUTES} chosen={d.m} show={pad} onPick={(m) => setD({ ...d, m })} big={big} />
        <Column label="AM / PM" items={[false, true]} chosen={d.pm} show={(pm) => (pm ? "PM" : "AM")} onPick={(pm) => setD({ ...d, pm })} big={big} />
      </div>
      {!ok && <p className="mt-2 text-caption text-status-redText">That time isn't allowed here.</p>}
      <div className="mt-2.5 flex items-center gap-1.5 border-t border-hairline pt-2.5">
        <button type="button" onClick={onBack} className={cn(quickClass, "font-semibold text-muted")}>
          Quick times
        </button>
        <button
          type="button"
          disabled={!ok}
          onClick={() => onPick(draft)}
          className="ml-auto min-h-[34px] rounded-pill bg-navy px-3.5 text-label font-bold text-navy-fg hover:bg-navy-600 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy touch:min-h-11"
        >
          Set {timeText(draft)}
        </button>
      </div>
    </div>
  );
}

/** One scrolling column of choices, opened centred on the one chosen. Arrow keys move and choose. */
function Column<T extends number | boolean>({ label, items, chosen, show, onPick, big }: { label: string; items: T[]; chosen: T; show: (x: T) => string; onPick: (x: T) => void; big: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[data-on]");
    if (el && box.current) box.current.scrollTop = el.offsetTop - box.current.clientHeight / 2 + el.offsetHeight / 2;
  }, []);
  const move = (e: ReactKeyboardEvent, i: number) => {
    const j = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + 5, PageUp: i - 5, Home: 0, End: items.length - 1 }[e.key];
    if (j == null) return;
    e.preventDefault();
    const k = Math.min(Math.max(j, 0), items.length - 1);
    onPick(items[k]);
    // At once, not on the next frame: a Tab typed right after must leave from here.
    box.current?.querySelectorAll<HTMLElement>("[role=option]")[k]?.focus();
  };
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-center text-micro font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div ref={box} role="listbox" aria-label={label} className={cn("relative overflow-y-auto overscroll-contain scroll-thin", big ? "max-h-[min(15rem,40dvh)]" : "max-h-[12rem] touch:max-h-[13.75rem]")}>
        {items.map((x, i) => {
          const on = x === chosen;
          return (
            <button
              key={String(x)}
              type="button"
              role="option"
              aria-selected={on}
              data-on={on ? "" : undefined}
              tabIndex={on ? 0 : -1}
              onClick={() => onPick(x)}
              onKeyDown={(e) => move(e, i)}
              className={cn(
                "flex w-full items-center justify-center rounded-input tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy",
                big ? "min-h-[48px] text-[16px]" : "min-h-9 text-body touch:min-h-11",
                on ? "bg-navy font-extrabold text-white dark:bg-white dark:text-navy" : "font-semibold text-ink hover:bg-rowhover"
              )}
            >
              {show(x)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The day's times, scrolled to the one chosen (or typed), else 9am. Arrow keys move, Enter picks. */
function TimeList({ value, chosen, min, max, every, big, focusTick, autoFocus, onPick }: TimeProps & { every: number; autoFocus: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const times: string[] = [];
  for (let t = 0; t < 24 * 60; t += every) {
    const s = fromMin(t);
    if ((!min || s >= min) && (!max || s <= max)) times.push(s);
  }
  // The listed time nearest the one to show.
  const near = (v: string) => {
    if (!times.length) return "";
    const target = v ? toMin(v) : 9 * 60;
    return times.reduce((best, t) => (Math.abs(toMin(t) - target) < Math.abs(toMin(best) - target) ? t : best), times[0]);
  };
  const [active, setActive] = useState(() => near(value));

  useLayoutEffect(() => {
    const at = near(value);
    setActive(at);
    const el = list.current?.querySelector<HTMLElement>(`[data-time="${at}"]`);
    if (el && list.current) list.current.scrollTop = el.offsetTop - list.current.clientHeight / 2 + el.offsetHeight / 2;
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (focusTick || autoFocus) list.current?.querySelector<HTMLElement>(`[data-time="${active}"]`)?.focus({ preventScroll: true });
  }, [focusTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (e: ReactKeyboardEvent, t: string) => {
    const i = times.indexOf(t);
    const j = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + 4, PageUp: i - 4, Home: 0, End: times.length - 1 }[e.key];
    if (j == null) return;
    e.preventDefault();
    const next = times[Math.min(Math.max(j, 0), times.length - 1)];
    setActive(next);
    list.current?.querySelector<HTMLElement>(`[data-time="${next}"]`)?.focus();
  };

  if (!times.length) return <p className="px-1 py-2 text-body text-muted">No times to choose from.</p>;
  return (
    <div ref={list} role="listbox" aria-label="Times" className={cn("relative -mr-1 overflow-y-auto overscroll-contain pr-1 scroll-thin", big ? "max-h-[min(22rem,60dvh)]" : "max-h-[16.5rem]")}>
      {times.map((t) => {
        const on = t === chosen;
        return (
          <button
            key={t}
            type="button"
            role="option"
            aria-selected={on}
            data-time={t}
            tabIndex={t === active ? 0 : -1}
            onClick={() => onPick(t)}
            onKeyDown={(e) => move(e, t)}
            className={cn(
              "flex w-full items-center rounded-input px-3 text-left text-body tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy",
              big ? "min-h-[48px] text-[16px]" : "min-h-9 touch:min-h-11",
              on ? "bg-navy font-extrabold text-white dark:bg-white dark:text-navy" : "font-semibold text-ink hover:bg-rowhover"
            )}
          >
            {timeText(t)}
          </button>
        );
      })}
    </div>
  );
}

// ── The fields <Input> renders ────────────────────────────────────────────

/** `<Input type="date">`: "YYYY-MM-DD". */
export const DateField = forwardRef<HTMLInputElement, NativeProps>(function DateField(props, ref) {
  const { current, send, hidden, rest } = useHiddenValue(props, ref);
  return <DateBox {...rest} min={props.min != null ? String(props.min) : undefined} max={props.max != null ? String(props.max) : undefined} value={current} onValue={send} extra={hidden} />;
});

/** `<Input type="time">`: "HH:MM", on the 24-hour clock. */
export const TimeField = forwardRef<HTMLInputElement, NativeProps>(function TimeField(props, ref) {
  const { current, send, hidden, rest } = useHiddenValue(props, ref);
  return <TimeBox {...rest} min={props.min != null ? String(props.min) : undefined} max={props.max != null ? String(props.max) : undefined} value={current} onValue={send} extra={hidden} />;
});

/**
 * `<Input type="datetime-local">`: a day box and a time box side by side, "YYYY-MM-DDTHH:MM" once
 * both are filled ("" until then, as the browser's own box).
 */
export const DateTimeField = forwardRef<HTMLInputElement, NativeProps>(function DateTimeField(props, ref) {
  const { current, send, hidden, rest } = useHiddenValue(props, ref);
  const { className, id, min, max, "aria-label": ariaLabel, ...others } = rest;
  const [box, look] = splitBoxClasses(className);
  const split = (v: string) => ({ d: asDay(v), t: asTime(v.slice(11)) });
  const [parts, setParts] = useState(() => split(current));
  const sent = useRef(current);
  useEffect(() => {
    if (current === sent.current) return;
    sent.current = current;
    setParts(split(current));
  }, [current]);
  const update = (next: { d: string; t: string }) => {
    setParts(next);
    const v = next.d && next.t ? `${next.d}T${next.t}` : "";
    if (v === sent.current) return;
    sent.current = v;
    send(v);
  };
  const lo = min != null ? String(min) : "";
  const hi = max != null ? String(max) : "";
  return (
    <div className={cn("flex min-w-0 gap-2", box)}>
      <DateBox
        {...others}
        id={id}
        aria-label={ariaLabel ? `${ariaLabel}, day` : undefined}
        value={parts.d}
        min={asDay(lo) || undefined}
        max={asDay(hi) || undefined}
        onValue={(d) => update({ ...parts, d })}
        className={cn("min-w-0 flex-1", look)}
      />
      <TimeBox
        {...others}
        aria-label={ariaLabel ? `${ariaLabel}, time` : "Time"}
        value={parts.t}
        onValue={(t) => update({ ...parts, t })}
        className={cn("w-[8.5rem] shrink-0", look)}
        extra={hidden}
      />
    </div>
  );
});
