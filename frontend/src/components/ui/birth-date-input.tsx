import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { dateFormat, t } from "@/lib/i18n";
import { monthYear, shortMonths, weekLetters } from "./field-parts";
import { useFitPopup } from "./use-fit-popup";

/**
 * A date of birth, typed or picked. Typing "04021980" (or "4/2/1980") reads as
 * 04/02/1980; the calendar opens on the years, then the months, then the days,
 * so a date decades back is three taps rather than a month at a time.
 *
 * The value is "YYYY-MM-DD" once the date is whole and real. While it is only
 * part typed the value is that text ("04/02/19"), so a check of the field
 * ("enter the whole date") catches it rather than it reading as empty.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const daysIn = (y: number, m: number) => new Date(y, m, 0).getDate();
const FIRST_YEAR = 1900;

function today() {
  const d = new Date();
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
}

/**
 * What's typed, as MM/DD/YYYY: digits fill the month, the day and the year in
 * turn, and a slash (or dash, dot or space) moves on early ("4/2/1980").
 */
export function typeUsDate(raw: string): string {
  const parts = ["", "", ""];
  const size = [2, 2, 4];
  let at = 0;
  for (const ch of raw) {
    if (/\d/.test(ch)) {
      if (parts[at].length >= size[at]) {
        if (at === 2) break;
        at += 1;
      }
      parts[at] += ch;
    } else if (/[/.\-\s]/.test(ch) && parts[at] && at < 2) {
      at += 1;
    }
  }
  return parts.slice(0, at + 1).join("/");
}

/** "04/02/1980" or "4/2/1980" → "1980-04-02"; null unless it is a whole, real date. */
export function usDateToIso(text: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

const isoToUs = (iso: string) => {
  const m = ISO.exec(iso);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : iso;
};

type View = "year" | "month" | "day";

export function BirthDateInput({
  value,
  onChange,
  id,
  invalid,
  className,
  label: labelProp,
}: {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  id?: string;
  invalid?: boolean;
  className?: string;
  /** Names the calendar for screen readers. */
  label?: string;
}) {
  const label = labelProp ?? t("Date of birth");
  const wrap = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(() => (value ? isoToUs(value) : ""));
  // What this field last sent: anything else arriving is a change from outside (a reset).
  const sent = useRef(value);
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setText(value ? isoToUs(value) : "");
  }, [value]);

  const send = (v: string | undefined) => {
    sent.current = v;
    onChange(v);
  };
  const onType = (raw: string) => {
    const typed = typeUsDate(raw);
    setText(typed);
    send(typed ? usDateToIso(typed) ?? typed : undefined);
  };

  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("year");
  const up = useFitPopup(open, field, pop, view);
  const [year, setYear] = useState(0);
  const [month, setMonth] = useState(1);
  const now = today();
  const chosen = value && ISO.test(value) ? value : null;

  const openCalendar = () => {
    if (chosen) {
      setYear(Number(chosen.slice(0, 4)));
      setMonth(Number(chosen.slice(5, 7)));
      setView("day");
    } else {
      setYear(0);
      setView("year");
    }
    setOpen(true);
  };

  // Closes on a tap outside, and on Escape before a dialog around it hears it.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  const pick = (y: number, m: number, d: number) => {
    const iso = `${y}-${pad(m)}-${pad(d)}`;
    setText(isoToUs(iso));
    send(iso);
    setOpen(false);
  };

  return (
    <div ref={wrap} className="relative">
      <input
        ref={field}
        id={id}
        data-ui="field"
        value={text}
        onChange={(e) => onType(e.target.value)}
        onBlur={() => {
          const iso = usDateToIso(text);
          if (iso) setText(isoToUs(iso));
        }}
        inputMode="numeric"
        autoComplete="off"
        placeholder={t("MM/DD/YYYY")}
        aria-invalid={invalid || undefined}
        className={cn(
          "w-full min-h-[44px] rounded-input border border-fieldline bg-surface py-1.5 pl-3 pr-11 text-body tabular-nums text-ink placeholder:text-muted md:min-h-9",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy focus-visible:border-navy",
          className
        )}
      />
      <button
        type="button"
        aria-label={t("Choose {label} on a calendar", { label: label.toLowerCase() })}
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openCalendar())}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-input text-muted hover:text-ink"
      >
        <CalendarDays className="h-[18px] w-[18px]" />
      </button>

      {open && (
        <div
          ref={pop}
          role="dialog"
          aria-label={label}
          className={cn("absolute left-0 z-50", up ? "bottom-full mb-1" : "top-full mt-1", "w-full min-w-[16.5rem] max-w-[20rem] rounded-card border border-hairline bg-surface p-2.5 shadow-lg")}
        >
          {view === "year" && (
            <YearGrid
              chosen={year || (chosen ? Number(chosen.slice(0, 4)) : 0)}
              last={now.y}
              onPick={(y) => {
                setYear(y);
                setView("month");
              }}
            />
          )}
          {view === "month" && (
            <>
              <Heading onBack={() => setView("year")} backLabel={t("Choose another year")}>
                {year}
              </Heading>
              <div className="grid grid-cols-3 gap-1.5">
                {shortMonths().map((name, i) => {
                  const m = i + 1;
                  const future = year === now.y && m > now.m;
                  const on = chosen ? Number(chosen.slice(0, 4)) === year && Number(chosen.slice(5, 7)) === m : false;
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={future}
                      aria-label={monthYear(year, m)}
                      onClick={() => {
                        setMonth(m);
                        setView("day");
                      }}
                      className={cell(on, future, "h-11")}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {view === "day" && (
            <DayGrid
              year={year}
              month={month}
              chosen={chosen}
              todayIso={now.iso}
              onMonth={(y, m) => {
                setYear(y);
                setMonth(m);
              }}
              onHeading={() => setView("month")}
              onPick={(d) => pick(year, month, d)}
            />
          )}
        </div>
      )}
    </div>
  );
}

const cell = (on: boolean, off: boolean, size: string) =>
  cn(
    "grid place-items-center rounded-input text-body tabular-nums transition-colors",
    size,
    on ? "bg-navy font-bold text-white dark:bg-white dark:text-navy" : off ? "text-muted/40" : "font-semibold text-ink hover:bg-navsel"
  );

function Heading({ children, onBack, backLabel }: { children: ReactNode; onBack: () => void; backLabel: string }) {
  return (
    <div className="mb-2 flex items-center gap-1">
      <button type="button" onClick={onBack} aria-label={backLabel} className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-navsel">
        <ChevronLeft className="h-5 w-5" />
      </button>
      <button type="button" onClick={onBack} className="rounded-input px-2 py-1 font-heading text-body-lg font-extrabold text-ink hover:bg-navsel">
        {children}
      </button>
    </div>
  );
}

/** Every year back to 1900, newest first, scrolled to the chosen one (or the 1980s). */
function YearGrid({ chosen, last, onPick }: { chosen: number; last: number; onPick: (y: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const target = chosen || last - 45;
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-year="${target}"]`);
    if (el && box.current) box.current.scrollTop = el.offsetTop - box.current.clientHeight / 2 + el.offsetHeight / 2;
  }, [target]);
  const years = Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => last - i);
  return (
    <>
      <p className="mb-2 px-1 text-label font-semibold text-muted">{t("Year of birth")}</p>
      <div ref={box} className="relative grid max-h-[15rem] touch:max-h-[16.5rem] grid-cols-4 gap-1 overflow-y-auto overscroll-contain pr-0.5">
        {years.map((y) => (
          <button key={y} type="button" data-year={y} onClick={() => onPick(y)} className={cell(y === chosen, false, "h-10 touch:h-11")}>
            {y}
          </button>
        ))}
      </div>
    </>
  );
}

function DayGrid({ year, month, chosen, todayIso, onMonth, onHeading, onPick }: {
  year: number;
  month: number;
  chosen: string | null;
  todayIso: string;
  onMonth: (y: number, m: number) => void;
  onHeading: () => void;
  onPick: (d: number) => void;
}) {
  const lead = new Date(year, month - 1, 1).getDay();
  const count = daysIn(year, month);
  const prev = month === 1 ? [year - 1, 12] : [year, month - 1];
  const next = month === 12 ? [year + 1, 1] : [year, month + 1];
  const canNext = `${next[0]}-${pad(next[1])}` <= todayIso.slice(0, 7);
  const canPrev = prev[0] >= FIRST_YEAR;
  return (
    <>
      <div className="mb-1.5 flex items-center justify-between">
        <button type="button" aria-label={t("Previous month")} disabled={!canPrev} onClick={() => onMonth(prev[0], prev[1])} className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-navsel disabled:opacity-30">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button type="button" onClick={onHeading} aria-label={t("Choose another month or year")} className="rounded-input px-2 py-1 font-heading text-body-lg font-extrabold text-ink hover:bg-navsel">
          {monthYear(year, month)}
        </button>
        <button type="button" aria-label={t("Next month")} disabled={!canNext} onClick={() => onMonth(next[0], next[1])} className="grid h-9 w-9 place-items-center rounded-full text-ink hover:bg-navsel disabled:opacity-30">
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-caption font-bold uppercase tracking-wide text-muted">
        {weekLetters().map((d, i) => (
          <span key={i} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {Array.from({ length: count }, (_, i) => {
          const d = i + 1;
          const iso = `${year}-${pad(month)}-${pad(d)}`;
          const future = iso > todayIso;
          return (
            <button
              key={d}
              type="button"
              disabled={future}
              aria-label={dateFormat({ month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, d)))}
              aria-pressed={iso === chosen}
              onClick={() => onPick(d)}
              className={cell(iso === chosen, future, "h-9 touch:h-11")}
            >
              {d}
            </button>
          );
        })}
      </div>
    </>
  );
}
