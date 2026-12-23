import { addDays, canonicalRule, dayNumber, daysApart, daysInMonth, MAX_COUNT, MAX_INTERVAL, ruleProblem, weekdayOf, type MonthDay, type Nth, type NthOf, type Recurrence } from "./recurrence";
import type { CalendarOccurrence } from "./types";
import { dateFormat, siteLang, t, tKey } from "@/lib/i18n";

/**
 * The calendar screen's arithmetic: which days a view covers, how events stack
 * in a month row or overlap in a day column, and how times read. Days are
 * "YYYY-MM-DD" in New York, as the API sends them; nothing here converts time
 * zones, because the calendar is New York's.
 */

export type CalendarView = "month" | "week" | "day" | "list";

/** Today in New York, whatever zone this device is set to. */
export function nyToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/** Minutes past midnight in New York, now. */
export function nyNowMinutes(): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

const parts = (day: string) => ({ y: +day.slice(0, 4), m: +day.slice(5, 7), d: +day.slice(8, 10) });
const pad = (n: number) => String(n).padStart(2, "0");

export const startOfWeek = (day: string) => addDays(day, -weekdayOf(day));
export const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;
export const lastOfMonth = (day: string) => {
  const { y, m } = parts(day);
  return `${day.slice(0, 7)}-${pad(daysInMonth(y, m))}`;
};

/** The whole weeks (Sunday to Saturday) that show the month `day` is in. */
export function monthGrid(day: string): { from: string; to: string; weeks: string[][] } {
  const from = startOfWeek(firstOfMonth(day));
  const to = addDays(startOfWeek(lastOfMonth(day)), 6);
  const weeks: string[][] = [];
  for (let w = from; w <= to; w = addDays(w, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
  return { from, to, weeks };
}

/**
 * What every view reads: the month grid around `day`. The week and the day on
 * screen are always inside it, so moving between them, or a week at a time
 * within the month, needs no new read, and one read a month is what the
 * device keeps for offline (lib/snapshot.ts).
 */
export const fetchRange = (day: string) => {
  const { from, to } = monthGrid(day);
  return { from, to };
};

export function addMonths(day: string, n: number): string {
  const { y, m, d } = parts(day);
  const index = y * 12 + (m - 1) + n;
  const ny = Math.floor(index / 12);
  const nm = (index % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, daysInMonth(ny, nm)))}`;
}

/** Where the arrows go from `day` in a view. */
export function step(view: CalendarView, day: string, dir: 1 | -1): string {
  if (view === "week") return addDays(day, 7 * dir);
  if (view === "day") return addDays(day, dir);
  return addMonths(day, dir);
}

/** A calendar day as a Date to format: noon UTC, read back in UTC, so no zone moves it to another day. */
const dateOf = (day: string) => new Date(`${day}T12:00:00Z`);

/** "October 2026" → "Octubre de 2026": a heading's first letter up (Spanish months and weekdays are lower case). */
export const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** A day of the week in the site's language: "Monday", "Mon", "M" (0 = Sunday). */
export function dayName(weekday: number, width: "long" | "short" | "narrow" = "long"): string {
  return dateFormat({ weekday: width, timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + weekday, 12)));
}

/** A month in the site's language: "March", "Mar" (1 = January). */
export function monthName(month: number, width: "long" | "short" = "long"): string {
  return dateFormat({ month: width, timeZone: "UTC" }).format(new Date(Date.UTC(2023, month - 1, 1, 12)));
}

/** The heading over a view: "October 2026", "Sep 27 – Oct 3, 2026", "Friday, October 2". */
export function viewTitle(view: CalendarView, day: string, today = nyToday()): string {
  const { y } = parts(day);
  if (view === "month" || view === "list") return upperFirst(dateFormat({ month: "long", year: "numeric", timeZone: "UTC" }).format(dateOf(day)));
  if (view === "day") {
    const withYear = y !== +today.slice(0, 4);
    return upperFirst(dateFormat({ weekday: "long", month: "long", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(dateOf(day)));
  }
  const a = startOfWeek(day);
  const b = addDays(a, 6);
  return upperFirst(dateFormat({ month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).formatRange(dateOf(a), dateOf(b)));
}

// ── Reading times and days ───────────────────────────────────────────────

export const minutesOf = (time: string) => +time.slice(0, 2) * 60 + +time.slice(3, 5);
export const timeOf = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

/** "9am", "9:30am", "12pm" (in another language, its own way: "9 a. m."). */
export function formatTime(time: string): string {
  const h = +time.slice(0, 2);
  const min = time.slice(3, 5);
  if (siteLang() !== "en")
    return dateFormat({ hour: "numeric", ...(min === "00" ? {} : { minute: "2-digit" }), timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1, h % 24, +min)));
  const h12 = h % 12 || 12;
  return `${h12}${min === "00" ? "" : `:${min}`}${h < 12 ? "am" : "pm"}`;
}

/** "Fri, Oct 2", in the site's language. */
export function shortDay(day: string): string {
  return dateFormat({ weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(dateOf(day));
}

/** "Friday, October 2, 2026", in the site's language. */
export function longDay(day: string): string {
  return dateFormat({ weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(dateOf(day));
}

/** "Oct 2, 2026", in the site's language. */
export function dayText(day: string): string {
  return dateFormat({ month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(dateOf(day));
}

/** When an occurrence is, in one line: "Friday, October 2, 2026 · 10am – 11am", "Oct 14 – Oct 16, 2026 · All day". */
export function whenText(o: Pick<CalendarOccurrence, "allDay" | "startDate" | "startTime" | "endDate" | "endTime">): string {
  const sameDay = o.startDate === o.endDate;
  if (o.allDay)
    return sameDay
      ? t("{day} · All day", { day: longDay(o.startDate) })
      : t("{from} – {to}, {year} · All day", { from: shortDay(o.startDate), to: shortDay(o.endDate), year: o.endDate.slice(0, 4) });
  if (sameDay) return `${longDay(o.startDate)} · ${formatTime(o.startTime!)} – ${formatTime(o.endTime!)}`;
  return `${shortDay(o.startDate)}, ${formatTime(o.startTime!)} – ${shortDay(o.endDate)}, ${formatTime(o.endTime!)}`;
}

/** Shown as a bar across days (all day, or running past midnight) rather than at a time in one day. */
export const isSpanning = (o: CalendarOccurrence) => o.allDay || o.startDate !== o.endDate;

// ── Color ────────────────────────────────────────────────────────────────

/** A category's color (the chart palette, index.css --viz-1…8), or gray for none. */
export function categoryColor(slot: number | null | undefined): string {
  return slot === null || slot === undefined || slot < 0 || slot > 7 ? "var(--viz-other)" : `var(--viz-${slot + 1})`;
}

/** The color, faded onto the page for a filled event bar. */
export const tint = (color: string, percent = 16) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

// ── Laying out a week row ────────────────────────────────────────────────

export interface Segment {
  occ: CalendarOccurrence;
  /** The columns (0 = the row's first day) the bar covers. */
  start: number;
  end: number;
  /** It began before this week / carries on after it. */
  fromBefore: boolean;
  toAfter: boolean;
  lane: number;
}

/**
 * The events across a row of days (a week, or one day) as bars, each on the
 * lowest free lane: multi-day ones first so they run straight across, then the
 * rest in time order.
 */
export function layoutWeek(week: string[], items: CalendarOccurrence[]): Segment[] {
  const first = week[0];
  const last = week[week.length - 1];
  const segs = items
    .filter((o) => o.startDate <= last && o.endDate >= first)
    .map((occ) => {
      const s = occ.startDate < first ? first : occ.startDate;
      const e = occ.endDate > last ? last : occ.endDate;
      return { occ, start: daysApart(first, s), end: daysApart(first, e), fromBefore: occ.startDate < first, toAfter: occ.endDate > last, lane: 0 };
    })
    .sort(
      (a, b) =>
        a.start - b.start ||
        b.end - b.start - (a.end - a.start) ||
        Number(isSpanning(b.occ)) - Number(isSpanning(a.occ)) ||
        (a.occ.startTime ?? "").localeCompare(b.occ.startTime ?? "") ||
        a.occ.title.localeCompare(b.occ.title)
    );
  const lanes: number[] = []; // per lane, the last column taken
  for (const seg of segs) {
    let lane = lanes.findIndex((lastCol) => lastCol < seg.start);
    if (lane === -1) lane = lanes.length;
    lanes[lane] = seg.end;
    seg.lane = lane;
  }
  return segs;
}

// ── Laying out a day column ──────────────────────────────────────────────

export interface Placed {
  occ: CalendarOccurrence;
  /** Minutes past midnight this day, clipped to the day. */
  top: number;
  bottom: number;
  /** Side by side with the events it overlaps: which column of how many. */
  col: number;
  cols: number;
}

/** The timed events on `day`, clipped to it, in columns where they overlap. */
export function layoutDay(day: string, items: CalendarOccurrence[]): Placed[] {
  const placed = items
    .filter((o) => !o.allDay && o.startDate <= day && o.endDate >= day)
    .map((occ) => {
      const top = occ.startDate === day ? minutesOf(occ.startTime!) : 0;
      const bottom = occ.endDate === day ? minutesOf(occ.endTime!) : 24 * 60;
      return { occ, top, bottom: Math.max(bottom, top + 15), col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  // Groups of events that overlap one another share the width between them.
  let group: Placed[] = [];
  let groupEnd = -1;
  const columnsEnd: number[] = [];
  const close = () => {
    const cols = Math.max(1, ...group.map((p) => p.col + 1));
    for (const p of group) p.cols = cols;
    group = [];
    columnsEnd.length = 0;
  };
  for (const p of placed) {
    if (p.top >= groupEnd) close();
    let col = columnsEnd.findIndex((end) => end <= p.top);
    if (col === -1) col = columnsEnd.length;
    columnsEnd[col] = p.bottom;
    p.col = col;
    group.push(p);
    groupEnd = Math.max(groupEnd, p.bottom);
  }
  close();
  return placed;
}

/** Where it is, in one line: the room it books, then the location as typed ("Large conference room · Bring a laptop"). */
export function placeText(o: Pick<CalendarOccurrence, "room" | "location">): string {
  return [o.room?.name, o.location].filter(Boolean).join(" · ");
}

/** Is `day` within the dates of the month `anchor` is in? */
export const inMonth = (day: string, anchor: string) => day.slice(0, 7) === anchor.slice(0, 7);

/** How far a day is from today, for "Today", "Tomorrow" (in the site's language). */
export function relativeDayName(day: string, today = nyToday()): string | null {
  const n = dayNumber(day) - dayNumber(today);
  return n === 0 ? t("Today") : n === 1 ? t("Tomorrow") : n === -1 ? t("Yesterday") : null;
}

/**
 * A room booking in the way, as the server's clashWhen (services/calendarRooms.ts) words it, in the
 * site's language: "Tue, Dec 8, 2pm – 3pm", "Tue, Dec 8 (all day)". `text` (the server's English) when
 * the days and times didn't come with it.
 */
export function clashText(w: { allDay?: boolean; startDate?: string; startTime?: string | null; endDate?: string; endTime?: string | null; text: string }): string {
  if (!w.startDate || !w.endDate) return w.text;
  if (w.allDay)
    return w.startDate === w.endDate
      ? t("{day} (all day)", { day: shortDay(w.startDate) })
      : t("{from} – {to} (all day)", { from: shortDay(w.startDate), to: shortDay(w.endDate) });
  if (!w.startTime || !w.endTime) return w.text;
  if (w.startDate === w.endDate) return `${shortDay(w.startDate)}, ${formatTime(w.startTime)} – ${formatTime(w.endTime)}`;
  return `${shortDay(w.startDate)} ${formatTime(w.startTime)} – ${shortDay(w.endDate)} ${formatTime(w.endTime)}`;
}

// ── Repeat rules in words, in the site's language ────────────────────────
// lib/recurrence.ts (shared with the server, which words its emails and Outlook in English) has the
// English; these say the same in the person's language, a whole sentence per pattern.

const NTH_WORDS: Record<Nth, string> = {
  1: tKey("first"),
  2: tKey("second"),
  3: tKey("third"),
  4: tKey("fourth"),
  5: tKey("fifth"),
  [-1]: tKey("last"),
  [-2]: tKey("second-to-last"),
};
/** "first", "second", … "last", "second-to-last". */
export const nthWord = (n: Nth) => t(NTH_WORDS[n]);

/** "a", "a and b", "a, b and c". */
export function listText(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return t("{list} and {last}", { list: words.slice(0, -1).join(", "), last: words[words.length - 1] });
}

const dayList = (days: number[]) => listText(days.map((d) => dayName(d)));

/** Which days of the week, as recurrence's weekdaysWords sorts them out. */
function weekdaysKind(days: number[]): "all" | "weekdays" | "weekends" | "some" {
  const set = [...new Set(days)].sort((a, b) => a - b).join();
  return set === "0,1,2,3,4,5,6" ? "all" : set === "1,2,3,4,5" ? "weekdays" : set === "0,6" ? "weekends" : "some";
}

function nthOfText(of: NthOf): string {
  if (typeof of === "number") return dayName(of);
  return of === "day" ? t("day") : of === "weekday" ? t("weekday") : t("weekend day");
}

/** "day 9", "the last day", "the second Tuesday". */
export function monthDayText(md: MonthDay): string {
  if (md.kind === "day") return md.day === -1 ? t("the last day") : t("day {d}", { d: md.day });
  return t("the {nth} {of}", { nth: nthWord(md.nth), of: nthOfText(md.of) });
}

/** recurrence.describeRule in the site's language: "Every 2 weeks on Monday and Wednesday, until Dec 31, 2026". */
export function ruleText(start: string, input: Recurrence): string {
  const rule = canonicalRule(start, input);
  const n = rule.interval;
  const one = n === 1;
  let text: string;
  if (rule.freq === "daily") {
    const only = rule.weekdays;
    if (!only) text = one ? t("Every day") : t("Every {n} days", { n });
    else if (one) text = only.join() === "1,2,3,4,5" ? t("Every weekday") : t("Every {days}", { days: dayList(only) });
    else {
      const kind = weekdaysKind(only);
      text =
        kind === "weekdays"
          ? t("Every {n} days, on weekdays only", { n })
          : kind === "weekends"
            ? t("Every {n} days, on weekends only", { n })
            : t("Every {n} days, on {days} only", { n, days: dayList([...new Set(only)].sort((a, b) => a - b)) });
    }
  } else if (rule.freq === "weekly") {
    const days = rule.weekdays!;
    const kind = weekdaysKind(days);
    if (kind === "all") text = one ? t("Every week on every day") : t("Every {n} weeks on every day", { n });
    else if (kind === "weekdays") text = one ? t("Every week on weekdays") : t("Every {n} weeks on weekdays", { n });
    else if (kind === "weekends") text = one ? t("Every week on weekends") : t("Every {n} weeks on weekends", { n });
    else {
      const list = dayList([...new Set(days)].sort((a, b) => a - b));
      text = one ? t("Every week on {days}", { days: list }) : t("Every {n} weeks on {days}", { n, days: list });
    }
  } else if (rule.freq === "monthly") {
    const when = monthDayText(rule.monthDay!);
    text = one ? t("Every month on {when}", { when }) : t("Every {n} months on {when}", { n, when });
  } else {
    const md = rule.monthDay!;
    const months = rule.months!.map((m) => monthName(m));
    if (md.kind === "day" && md.day !== -1 && months.length === 1)
      text = one ? t("Every year on {month} {day}", { month: months[0], day: md.day }) : t("Every {n} years on {month} {day}", { n, month: months[0], day: md.day });
    else {
      const when = monthDayText(md);
      const list = listText(months);
      text = one ? t("Every year on {when} of {months}", { when, months: list }) : t("Every {n} years on {when} of {months}", { n, when, months: list });
    }
  }
  if (rule.end.kind === "count") text = rule.end.count === 1 ? t("{rule}, once", { rule: text }) : t("{rule}, {n} times", { rule: text, n: rule.end.count });
  if (rule.end.kind === "until") text = t("{rule}, until {date}", { rule: text, date: dayText(rule.end.date) });
  return text;
}

/** A recurrence.repeatPresets choice's label in the site's language (the label it has, for a key this doesn't know). */
export function presetText(start: string, preset: { key: string; label: string; rule: Recurrence | null }): string {
  if (preset.key === "none") return t("Does not repeat");
  if (preset.key === "weekdays") return t("Every weekday (Monday to Friday)");
  return preset.rule ? ruleText(start, preset.rule) : preset.label;
}

/** recurrence.ruleProblem in the site's language. */
export function ruleProblemText(start: string, rule: Recurrence): string | null {
  const problem = ruleProblem(start, rule);
  if (!problem) return null;
  const said: Record<string, string> = {
    "Choose how often it repeats.": t("Choose how often it repeats."),
    [`Repeat every 1 to ${MAX_INTERVAL} days.`]: t("Repeat every 1 to {max} days.", { max: MAX_INTERVAL }),
    [`Repeat every 1 to ${MAX_INTERVAL} weeks.`]: t("Repeat every 1 to {max} weeks.", { max: MAX_INTERVAL }),
    [`Repeat every 1 to ${MAX_INTERVAL} months.`]: t("Repeat every 1 to {max} months.", { max: MAX_INTERVAL }),
    [`Repeat every 1 to ${MAX_INTERVAL} years.`]: t("Repeat every 1 to {max} years.", { max: MAX_INTERVAL }),
    "Choose days of the week.": t("Choose days of the week."),
    "Choose months.": t("Choose months."),
    "Choose a day of the month from 1 to 31.": t("Choose a day of the month from 1 to 31."),
    "Choose first, second, third, fourth, fifth or last.": t("Choose first, second, third, fourth, fifth or last."),
    [`End after 1 to ${MAX_COUNT} times.`]: t("End after 1 to {max} times.", { max: MAX_COUNT }),
    "Choose the day it ends.": t("Choose the day it ends."),
    "It can't stop repeating before it starts.": t("It can't stop repeating before it starts."),
    "That pattern never happens. Check the day and the months.": t("That pattern never happens. Check the day and the months."),
  };
  return said[problem] ?? problem;
}

/** Why Outlook can't repeat a rule (recurrence.toGraphRecurrence's reason) in the site's language. */
export function outlookReasonText(reason: string): string {
  const said: Record<string, string> = {
    "Outlook can't repeat every few days on some weekdays only.": t("Outlook can't repeat every few days on some weekdays only."),
    "Outlook handles days 29–31 differently in short months. Choose “Last day”, or a day up to 28.": t(
      "Outlook handles days 29–31 differently in short months. Choose “Last day”, or a day up to 28."
    ),
    "Outlook has no “fifth” or “second-to-last”.": t("Outlook has no “fifth” or “second-to-last”."),
    "Outlook repeats a yearly event in one month only.": t("Outlook repeats a yearly event in one month only."),
    "Outlook can't repeat on February 29.": t("Outlook can't repeat on February 29."),
  };
  return said[reason] ?? reason;
}
