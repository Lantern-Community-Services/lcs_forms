import type { BuiltForm, FormEntry } from "@prisma/client";
import { prisma } from "../prisma.js";
import { visibleFieldIds, type Field, type FormDoc, type Values } from "../forms/engine.js";
import { isDay } from "../calendar/recurrence.js";
import { addDays, todayNY } from "./checklist.js";
import { noteCalendarChange, queueOutlookCancel } from "./outlookSync.js";
import { notify } from "./notifications.js";
import { roleFor } from "./permissions.js";

/**
 * Dates people put on forms, on their own calendar: a date question marked
 * `calendar` (a client's next appointment, a follow-up visit) becomes an
 * all-day event for whoever filed the entry. Only they see it: here
 * (CalendarEvent.privateToId, services/calendar.ts) and in their own Outlook
 * (services/outlookSync.ts), and they're reminded the day before and that day.
 *
 * The event follows the entry: it moves when the date is changed and goes when
 * the date is cleared, or the entry is voided or deleted. A date already past
 * when it's filed isn't added.
 *
 * Who it's about stays in the app: the title (which goes to Outlook and in the
 * reminder's email) is the form's own words, never an answer; the resident is
 * only in the description, which neither gets.
 */

const onCalendar = (f: Field) => f.type === "date" && Boolean(f.calendar);
const hasDates = (doc: Pick<FormDoc, "fields">) => doc.fields.some((f) => onCalendar(f) || (f.fields ?? []).some(onCalendar));

/**
 * The dates an entry puts on the calendar, by where each came from: the question's id, or
 * "<repeater>.<question>.<row>" for one in a repeater's row. Only questions the answers show.
 */
function datesIn(doc: FormDoc, values: Values): Map<string, { field: Field; date: string }> {
  const found = new Map<string, { field: Field; date: string }>();
  const take = (key: string, field: Field, date: unknown) => {
    if (typeof date === "string" && isDay(date)) found.set(key, { field, date });
  };
  const shown = visibleFieldIds(doc, values, { includeAdminOnly: true });
  for (const f of doc.fields) {
    if (!shown.has(f.id)) continue;
    if (onCalendar(f)) take(f.id, f, values[f.id]);
    const dates = f.type === "repeater" ? (f.fields ?? []).filter(onCalendar) : [];
    const rows = values[f.id];
    if (!dates.length || !Array.isArray(rows)) continue;
    (rows as Values[]).forEach((row, i) => {
      const inRow = visibleFieldIds({ fields: f.fields ?? [] }, row ?? {}, { includeAdminOnly: true });
      for (const d of dates) if (inRow.has(d.id)) take(`${f.id}.${d.id}.${i}`, d, row[d.id]);
    });
  }
  return found;
}

/** "Dec 22" from a moment, as the day it was in New York. */
const dayOf = (at: Date) => at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** Who the entry is about ("Arden Sample, 4C"), from its first resident question. */
function residentOf(doc: Pick<FormDoc, "fields">, values: Values): string | null {
  const f = doc.fields.find((x) => x.type === "resident" && values[x.id]);
  const r = f ? (values[f.id] as { name?: string; unit?: string }) : null;
  return r?.name ? [r.name, r.unit].filter(Boolean).join(", ") : null;
}

const mine = (formId: string, entryId?: string) => ({ privateToId: { not: null }, sourceFormId: formId, ...(entryId ? { sourceRef: entryId } : {}) });

async function remove(events: { id: string; outlookEventId: string | null; outlookOrganizerId: string | null; title: string }[]) {
  for (const ev of events) {
    await queueOutlookCancel(ev);
    await prisma.calendarEvent.delete({ where: { id: ev.id } });
  }
}

/** Bring the calendar in line with an entry just filed, edited, voided or restored. Never throws: the entry is saved. */
export async function syncEntryDates(form: BuiltForm, doc: FormDoc, entry: FormEntry): Promise<void> {
  try {
    if (form.kind === "code" || !hasDates(doc)) return;
    const today = todayNY();
    const values = JSON.parse(entry.data) as Values;
    // Nobody's own calendar for a public or imported entry.
    const who = entry.status === "active" && entry.source !== "import" ? entry.createdById : null;
    const wanted = who ? datesIn(doc, values) : new Map<string, { field: Field; date: string }>();

    const stale = [];
    const have = new Map<string, { id: string; startDate: string }>();
    for (const ev of await prisma.calendarEvent.findMany({ where: mine(form.id, entry.id) })) {
      const w = wanted.get(ev.sourceField ?? "");
      // Moved to a day already past: nothing to remind them of. One whose day has simply come and gone stays.
      if (!w || have.has(ev.sourceField!) || (w.date !== ev.startDate && w.date < today)) stale.push(ev);
      else have.set(ev.sourceField!, ev);
    }
    await remove(stale);

    const about = residentOf(doc, values);
    const changed: string[] = [];
    for (const [sourceField, { field, date }] of wanted) {
      const had = have.get(sourceField);
      if (!had && date < today) continue;
      const data = {
        title: `${field.calendar?.title || field.label || "Follow-up"} (${form.title})`.slice(0, 255),
        description: `${about ? `With ${about}. ` : ""}From the ${form.title} you filed on ${dayOf(entry.createdAt)}.`,
        allSites: false,
        allDay: true,
        startDate: date,
        endDate: date,
        firstDate: date,
        lastDate: date,
      };
      if (had) {
        await prisma.calendarEvent.update({ where: { id: had.id }, data });
        changed.push(had.id);
      } else {
        const made = await prisma.calendarEvent.create({
          data: {
            ...data,
            privateToId: who,
            sourceFormId: form.id,
            sourceRef: entry.id,
            sourceField,
            createdById: who,
            createdByName: entry.createdByName,
            ...(entry.siteId ? { sites: { create: [{ siteId: entry.siteId }] } } : {}),
          },
        });
        changed.push(made.id);
      }
    }
    if (changed.length) await noteCalendarChange(changed);
  } catch (err) {
    console.error(`[dates] couldn't put ${form.slug}/${entry.id}'s dates on the calendar:`, err);
  }
}

/** An entry voided or about to be deleted (or, without one, the whole form): its dates come off the calendar. */
export async function removeEntryDates(formId: string, entryId?: string): Promise<void> {
  await remove(await prisma.calendarEvent.findMany({ where: mine(formId, entryId) }));
}

// ── Reminders ────────────────────────────────────────────────────────────

const REMINDED_KEY = "calendar.remindedOn";
const REMIND_HOUR = 8;
const nyHour = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });

/** Once a day, after 8 a.m. New York: everyone with a date of their own today or tomorrow hears about it. */
export async function runDateReminders(now = new Date()): Promise<{ ran: boolean; sent: number }> {
  const today = todayNY(now);
  if (Number(nyHour.format(now)) < REMIND_HOUR) return { ran: false, sent: 0 };
  const last = await prisma.setting.findUnique({ where: { key: REMINDED_KEY } });
  if (last?.value === today) return { ran: false, sent: 0 };
  await prisma.setting.upsert({ where: { key: REMINDED_KEY }, create: { key: REMINDED_KEY, value: today }, update: { value: today } });

  // Like the calendar itself, only for roles that read it (not a partner's staff).
  const who = (await prisma.user.findMany({ where: { status: "active" }, select: { id: true, roleKey: true } })).filter((u) => roleFor(u.roleKey).permissions.includes("calendar.view"));
  const reads = new Set(who.map((u) => u.id));
  const events = await prisma.calendarEvent.findMany({
    where: { privateToId: { not: null }, startDate: { in: [today, addDays(today, 1)] } },
    select: { privateToId: true, title: true, description: true, startDate: true, sourceRef: true, sourceForm: { select: { slug: true } } },
    orderBy: { startDate: "asc" },
  });
  let sent = 0;
  for (const ev of events) {
    if (!reads.has(ev.privateToId!)) continue;
    // The body never leaves the app (services/notifications.ts), so it may say who with; the title is emailed and doesn't.
    await notify({
      to: { users: [ev.privateToId!] },
      type: "calendar.reminder",
      title: `${ev.startDate === today ? "Today" : "Tomorrow"}: ${ev.title}`,
      body: ev.description,
      link: ev.sourceForm && ev.sourceRef ? `/f/${ev.sourceForm.slug}/entries/${ev.sourceRef}` : `/calendar?view=day&date=${ev.startDate}`,
      source: "calendar",
      sourceLabel: "Calendar",
    })
      .then((r) => (sent += r.sent))
      .catch((err) => console.error("[dates] couldn't send a reminder:", err));
  }
  return { ran: true, sent };
}

let timer: NodeJS.Timeout | null = null;

export function startDateReminders() {
  if (timer) return;
  const tick = () => void runDateReminders().catch((err) => console.error("[dates] reminders failed:", err));
  timer = setInterval(tick, 20 * 60_000);
  timer.unref();
  setTimeout(tick, 100_000).unref();
}
