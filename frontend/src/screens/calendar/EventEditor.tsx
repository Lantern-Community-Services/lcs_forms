import { useEffect, useMemo, useState } from "react";
import { DoorOpen, Repeat, Video } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { CheckboxList } from "@/components/ui/checkbox";
import { Field, Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/lib/auth";
import { useQuery } from "@tanstack/react-query";
import { calendarApi, useCalendarCategories, useCalendarMutation, useCalendarRooms, useSites } from "@/lib/queries";
import { addDays, canonicalRule, daysApart, presetKeyFor, repeatPresets, ruleProblem, toGraphRecurrence, type Recurrence } from "@/lib/recurrence";
import { categoryColor, clashText, longDay, minutesOf, outlookReasonText, presetText, ruleProblemText, ruleText, timeOf } from "@/lib/calendar";
import { t } from "@/lib/i18n";
import type { CalendarEventInput, CalendarOccurrence, CalendarRoom, CalendarRoomAvailability, CalendarScope, CalendarSeries } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";
import { CustomRepeat, EndFields, RepeatSummary, shapeFor, type EndDraft, type RuleShape } from "./RepeatFields";

/** What the editor is open on. */
export type EditorTarget =
  | {
      mode: "new";
      day: string;
      /** Minutes past midnight, or null for all day. */
      minutes: number | null;
      /** When a time was dragged out on the calendar: where it ends. Otherwise it runs an hour. */
      endMinutes?: number;
    }
  | { mode: "edit"; series: CalendarSeries; scope: CalendarScope; occ: CalendarOccurrence | null };

interface Draft {
  title: string;
  description: string;
  location: string;
  categoryId: string | null;
  allSites: boolean;
  siteIds: string[];
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  /** "none", one of repeatPresets' keys, or "custom". */
  repeatKey: string;
  custom: RuleShape;
  end: EndDraft;
  teamsMeeting: boolean;
  /** The room it books: a room id, "other" (no room), or "" while not chosen. */
  room: string;
}

const withoutEnd = ({ end: _end, ...shape }: Recurrence): RuleShape => shape;

/**
 * `everySite`: this person may make events for every site (an Admin). A
 * calendar editor's new event starts on their site when they have just one.
 */
function draftFor(target: EditorTarget, everySite: boolean, ownSiteIds: string[]): Draft {
  if (target.mode === "new") {
    const start = target.minutes ?? 9 * 60;
    return {
      title: "",
      description: "",
      location: "",
      categoryId: null,
      allSites: everySite,
      siteIds: everySite || ownSiteIds.length !== 1 ? [] : ownSiteIds,
      allDay: target.minutes === null,
      startDate: target.day,
      startTime: timeOf(start),
      endDate: target.day,
      endTime: timeOf(Math.min(target.endMinutes ?? start + 60, 23 * 60 + 59)),
      repeatKey: "none",
      custom: shapeFor("weekly", target.day),
      end: { kind: "never", count: 10, until: addDays(target.day, 90) },
      teamsMeeting: false,
      room: "",
    };
  }
  const { series: s, scope, occ } = target;
  const rule = s.recurrence;
  // "This and following" starts from the chosen day, keeping the series' times;
  // "this" is the day as it stands, moved or not.
  const span = daysApart(s.startDate, s.endDate);
  const when =
    scope === "this" && occ
      ? { allDay: occ.allDay, startDate: occ.startDate, startTime: occ.startTime, endDate: occ.endDate, endTime: occ.endTime }
      : scope === "following" && occ
        ? { allDay: s.allDay, startDate: occ.date, startTime: s.startTime, endDate: addDays(occ.date, span), endTime: s.endTime }
        : { allDay: s.allDay, startDate: s.startDate, startTime: s.startTime, endDate: s.endDate, endTime: s.endTime };
  const text = scope === "this" && occ ? occ : s;
  return {
    title: text.title,
    description: text.description ?? "",
    location: text.location ?? "",
    categoryId: s.categoryId,
    allSites: s.allSites,
    siteIds: s.siteIds,
    allDay: when.allDay,
    startDate: when.startDate,
    startTime: when.startTime ?? "09:00",
    endDate: when.endDate,
    endTime: when.endTime ?? "10:00",
    repeatKey: presetKeyFor(when.startDate, rule),
    custom: rule ? withoutEnd(canonicalRule(s.startDate, rule)) : shapeFor("weekly", when.startDate),
    teamsMeeting: s.teamsMeeting,
    // An event saved without a room counts as Other.
    room: s.roomId ?? "other",
    end: {
      kind: rule?.end.kind ?? "never",
      count: rule?.end.kind === "count" ? rule.end.count : 10,
      until: rule?.end.kind === "until" ? rule.end.date : addDays(when.startDate, 90),
    },
  };
}

function ruleOf(d: Draft): Recurrence | null {
  if (d.repeatKey === "none") return null;
  const end = d.end.kind === "count" ? { kind: "count" as const, count: d.end.count } : d.end.kind === "until" ? { kind: "until" as const, date: d.end.until } : { kind: "never" as const };
  const preset = d.repeatKey === "custom" ? null : repeatPresets(d.startDate).find((p) => p.key === d.repeatKey)?.rule;
  return { ...(preset ?? d.custom), end };
}

/** The rooms at the sites it's for (every room, for an event for every site). */
const roomsFor = (rooms: CalendarRoom[], d: Pick<Draft, "allSites" | "siteIds">) => rooms.filter((r) => d.allSites || d.siteIds.includes(r.site.id));

/** The room choice as it stands: one that isn't at its sites any more (a site was unticked) is no choice. */
const roomChoiceOf = (d: Draft, here: CalendarRoom[]) => (d.room === "other" || here.some((r) => r.id === d.room) ? d.room : "");

/** "Main Office", or null when its rooms are at more than one site. */
const roomSite = (here: CalendarRoom[]) => (new Set(here.map((r) => r.site.id)).size === 1 ? here[0].site.name : null);

/** The first thing wrong with the draft, in words, or null. */
function problemOf(
  d: Draft, rule: Recurrence | null, scope: CalendarScope | null, splitDay: string | null, everySite: boolean,
  room: { here: CalendarRoom[]; choice: string; taken: CalendarRoomAvailability | null }
): string | null {
  if (!d.title.trim()) return t("Give the event a title.");
  if (!d.startDate || !d.endDate) return t("Choose the days.");
  if (!d.allDay && (!d.startTime || !d.endTime)) return t("Choose the times, or make it all day.");
  if (`${d.endDate} ${d.allDay ? "" : d.endTime}` < `${d.startDate} ${d.allDay ? "" : d.startTime}`) return t("It can't end before it starts.");
  if (scope !== "this" && !d.allSites && d.siteIds.length === 0) return everySite ? t("Choose at least one site, or make it for every site.") : t("Choose at least one of your sites.");
  if (scope !== "this" && d.allSites && !everySite) return t("Only an Admin can add events for every site.");
  if (scope === "following" && splitDay && d.startDate < splitDay) return t("From this one on starts on or after {day}.", { day: longDay(splitDay) });
  if (rule) {
    const problem = ruleProblemText(d.startDate, rule);
    if (problem) return problem;
  }
  // At a site with rooms, it's in one of them or somewhere else (Other). An event for every site needn't say.
  if (scope !== "this" && !d.allSites && room.here.length && !room.choice) {
    const site = roomSite(room.here);
    return site ? t("Choose a room at {site}, or Other.", { site }) : t("Choose a room at one of its sites, or Other.");
  }
  if (room.taken) return t("The {room} is booked then. Choose another room or time.", { room: room.taken.name });
  return null;
}

/**
 * Add or change an event. A new one opens on the day (and time) it was asked
 * for. A repeating one's "this event" edit changes only that day's title,
 * time, place and notes; its repeat, sites and category belong to the series.
 */
export function EventEditor({ target, onClose }: { target: EditorTarget | null; onClose: () => void }) {
  return target ? <EditorDialog key={target.mode === "new" ? `new-${target.day}-${target.minutes}-${target.endMinutes}` : `${target.series.id}-${target.scope}-${target.occ?.key}`} target={target} onClose={onClose} /> : null;
}

function EditorDialog({ target, onClose }: { target: EditorTarget; onClose: () => void }) {
  const toast = useToast();
  const { data: categories } = useCalendarCategories();
  // The Main Office too, when it's one of mine (every office site for an Admin).
  const { data: sites } = useSites(false, true, undefined, true);
  const { can, user } = useAuth();
  // Admins make events for every site; a calendar editor only for their own (the server holds them to it).
  const everySite = can("calendar.manage");
  const [draft, setDraft] = useState<Draft>(() => draftFor(target, everySite, user?.allSites ? [] : (user?.sites ?? []).map((s) => s.id)));
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const scope = target.mode === "edit" ? target.scope : null;
  const single = scope === "this" && target.mode === "edit" && Boolean(target.series.recurrence);
  const splitDay = target.mode === "edit" && scope === "following" ? target.occ?.date ?? null : null;
  // How the series repeats, in the person's language (the server's repeatText is English).
  const seriesRepeat =
    target.mode === "edit" ? (target.series.recurrence ? ruleText(target.series.startDate, target.series.recurrence) : (target.series.repeatText ?? "")) : "";
  const rule = useMemo(() => (single ? null : ruleOf(draft)), [draft, single]);
  // Rooms: shown when one of its sites has them; a day changed on its own keeps the series' room.
  const { data: rooms } = useCalendarRooms();
  const roomsHere = single ? [] : roomsFor(rooms ?? [], draft);
  const roomChoice = roomChoiceOf(draft, roomsHere);
  const availability = useRoomAvailability(roomsHere.length > 0, draft, rule, target.mode === "edit" ? target.series.id : null);
  const taken = availability?.find((a) => a.id === roomChoice && a.free === false) ?? null;
  const problem = problemOf(draft, rule, scope, splitDay, everySite, { here: roomsHere, choice: roomChoice, taken });
  // Outlook can't repeat every pattern this calendar can; say so before saving.
  const outlookProblem = useMemo(() => {
    if (!rule || !draft.startDate || ruleProblem(draft.startDate, rule)) return null;
    const mapped = toGraphRecurrence(draft.startDate, rule);
    return mapped.ok ? null : outlookReasonText(mapped.reason);
  }, [rule, draft.startDate]);
  const teamsLocked = target.mode === "edit" && Boolean(target.series.teamsJoinUrl);
  const presets = useMemo(() => repeatPresets(draft.startDate || "2026-01-01"), [draft.startDate]);
  useEffect(() => setError(null), [draft]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  // Moving the start moves the end with it, keeping the length.
  const setStartDate = (startDate: string) =>
    setDraft((d) => {
      if (!startDate) return { ...d, startDate };
      const next = { ...d, startDate, endDate: addDays(startDate, Math.max(0, daysApart(d.startDate, d.endDate))) };
      // A quick choice that doesn't exist for the new day ("the last Friday") becomes the custom pattern it was.
      if (d.repeatKey !== "none" && d.repeatKey !== "custom" && !repeatPresets(startDate).some((p) => p.key === d.repeatKey)) {
        const old = repeatPresets(d.startDate).find((p) => p.key === d.repeatKey)?.rule;
        if (old) Object.assign(next, { repeatKey: "custom", custom: withoutEnd(old) });
      }
      if (next.end.until < startDate) next.end = { ...next.end, until: addDays(startDate, 90) };
      return next;
    });
  const setStartTime = (startTime: string) =>
    setDraft((d) => {
      if (!startTime || !d.startTime || !d.endTime) return { ...d, startTime };
      const length = daysApart(d.startDate, d.endDate) * 1440 + minutesOf(d.endTime) - minutesOf(d.startTime);
      const end = minutesOf(startTime) + Math.max(0, length);
      return { ...d, startTime, endDate: addDays(d.startDate, Math.floor(end / 1440)), endTime: timeOf(end % 1440) };
    });

  const save = useCalendarMutation(async (input: CalendarEventInput) =>
    target.mode === "new" ? calendarApi.create(input) : calendarApi.update(target.series.id, { scope: target.scope, date: target.occ?.date, event: input })
  );

  function submit() {
    setTouched(true);
    if (problem) return;
    const input: CalendarEventInput = {
      title: draft.title.trim(),
      description: draft.description.trim() || null,
      location: draft.location.trim() || null,
      categoryId: draft.categoryId,
      allSites: draft.allSites,
      siteIds: draft.allSites ? [] : draft.siteIds,
      allDay: draft.allDay,
      startDate: draft.startDate,
      startTime: draft.allDay ? null : draft.startTime,
      endDate: draft.endDate,
      endTime: draft.allDay ? null : draft.endTime,
      recurrence: single ? (target.mode === "edit" ? target.series.recurrence : null) : rule,
      teamsMeeting: draft.teamsMeeting,
      // One day of a series keeps the series' room (left out). Otherwise the room, or none.
      ...(single ? {} : { roomId: roomChoice && roomChoice !== "other" ? roomChoice : null }),
    };
    save.mutate(input, {
      onSuccess: () => {
        toast(target.mode === "new" ? t("Added “{title}”", { title: input.title }) : t("Saved"));
        onClose();
      },
      onError: (e) => setError(errorMessage(e, t("Couldn't save the event. Try again."))),
    });
  }

  const title = target.mode === "new" ? t("New event") : single ? t("Edit this event") : scope === "following" ? t("Edit this and following") : t("Edit event");

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      dialogClassName="w-[min(680px,calc(100vw-2rem))]"
      dialogBodyClassName="max-h-[min(70vh,720px)] overflow-y-auto scroll-thin"
      footer={
        <>
          {(error || (touched && problem)) && <p className="mr-auto hidden text-label font-semibold text-status-redText md:block">{error ?? problem}</p>}
          <Button variant="secondary" onClick={onClose} className="min-h-[48px] flex-1 md:min-h-0 md:flex-none">{t("Cancel")}</Button>
          <Button onClick={submit} disabled={save.isPending} className="min-h-[48px] flex-1 md:min-h-0 md:flex-none">
            {save.isPending ? t("Saving…") : target.mode === "new" ? t("Add event") : t("Save")}
          </Button>
        </>
      }
    >
      <div className="space-y-5 pb-2">
        {(error || (touched && problem)) && <p className="rounded-input bg-status-redBg px-3 py-2 text-label font-semibold text-status-redText md:hidden">{error ?? problem}</p>}

        <Field label={t("Title")}>
          <Input
            value={draft.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder={t("What's happening")}
            maxLength={160}
            autoFocus={target.mode === "new"}
            className="min-h-[44px] text-body-lg font-semibold md:min-h-10"
          />
        </Field>

        {/* When */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <Label className="mb-0">{t("When")}</Label>
            <label className="flex items-center gap-2 text-body font-semibold text-ink">
              {t("All day")} <Switch checked={draft.allDay} onCheckedChange={(allDay) => set({ allDay })} />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <WhenField label={t("Starts")} dayLabel={t("Starts day")} timeLabel={t("Starts time")} date={draft.startDate} time={draft.startTime} allDay={draft.allDay} onDate={setStartDate} onTime={setStartTime} />
            <WhenField label={t("Ends")} dayLabel={t("Ends day")} timeLabel={t("Ends time")} date={draft.endDate} time={draft.endTime} allDay={draft.allDay} min={draft.startDate} onDate={(endDate) => set({ endDate })} onTime={(endTime) => set({ endTime })} />
          </div>
        </section>

        {/* Repeat */}
        {single && target.mode === "edit" ? (
          <p className="flex items-start gap-2 rounded-input bg-navsel/50 px-3 py-2.5 text-label text-ink">
            <Repeat className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {target.occ
                ? t("Part of a series ({repeat}). These changes are for {day} only. To change how it repeats, who it's for or its category, edit all events.", {
                    repeat: seriesRepeat,
                    day: longDay(target.occ.date),
                  })
                : t("Part of a series ({repeat}). These changes are for this day only. To change how it repeats, who it's for or its category, edit all events.", {
                    repeat: seriesRepeat,
                  })}
            </span>
          </p>
        ) : (
          <section className="space-y-3">
            <Field label={t("Repeat")}>
              <Select
                value={draft.repeatKey}
                onChange={(e) => {
                  const key = e.target.value;
                  // Custom starts from what was chosen, so it's a tweak rather than a blank.
                  const from = presets.find((p) => p.key === draft.repeatKey)?.rule;
                  set(key === "custom" ? { repeatKey: key, custom: from ? withoutEnd(canonicalRule(draft.startDate, from)) : draft.custom } : { repeatKey: key });
                }}
                className="min-h-[44px] md:min-h-9"
              >
                {presets.map((p) => (
                  <option key={p.key} value={p.key}>{presetText(draft.startDate || "2026-01-01", p)}</option>
                ))}
                <option value="custom">{t("Custom…")}</option>
              </Select>
            </Field>
            {draft.repeatKey === "custom" && <CustomRepeat value={draft.custom} start={draft.startDate} onChange={(custom) => set({ custom })} />}
            {rule && (
              <>
                <EndFields value={draft.end} start={draft.startDate} onChange={(end) => set({ end })} />
                <RepeatSummary rule={rule} start={draft.startDate} problem={draft.startDate ? ruleProblemText(draft.startDate, rule) : null} />
                {outlookProblem && (
                  <p className="rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
                    {t("{problem} So this event will stay on this calendar and won't be sent to people's Outlook.", { problem: outlookProblem })}
                  </p>
                )}
              </>
            )}
          </section>
        )}

        {!single && (
          <>
            {/* Who sees it */}
            <section className="space-y-2">
              <Label>{everySite ? t("Who it's for") : t("Sites")}</Label>
              {everySite ? (
                <div role="radiogroup" className="grid grid-cols-2 gap-2">
                  <Choice on={draft.allSites} onClick={() => set({ allSites: true })} title={t("Every site")} hint={t("Everyone sees it")} />
                  <Choice
                    on={!draft.allSites}
                    onClick={() => set({ allSites: false })}
                    title={t("Chosen sites")}
                    hint={draft.allSites ? t("Only people at those sites") : t("{n} chosen", { n: draft.siteIds.length })}
                  />
                </div>
              ) : (
                <p className="text-label text-muted">{t("Only people at these sites see it. Events for every site are added by an Admin.")}</p>
              )}
              {!draft.allSites && (
                <CheckboxList
                  options={(sites ?? []).map((s) => ({ value: s.id, label: s.name }))}
                  value={draft.siteIds}
                  onChange={(siteIds) => set({ siteIds })}
                  className="max-h-[220px] overflow-y-auto scroll-thin"
                />
              )}
            </section>

            {/* Category */}
            <section>
              <Label>{t("Category")}</Label>
              <div className="flex flex-wrap gap-1.5">
                <CategoryChip on={draft.categoryId === null} color={categoryColor(null)} label={t("None")} onClick={() => set({ categoryId: null })} />
                {(categories ?? []).map((c) => (
                  <CategoryChip key={c.id} on={draft.categoryId === c.id} color={categoryColor(c.colorSlot)} label={c.name} onClick={() => set({ categoryId: c.id })} />
                ))}
              </div>
            </section>
          </>
        )}

        {target.mode === "edit" && target.series.outlook?.error && (
          <p className="rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">{target.series.outlook.error}</p>
        )}
        {!single && (
          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-input border border-hairline px-3 py-2.5">
            <span className="flex gap-2.5">
              <Video className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <span>
                <span className="block text-body font-semibold text-ink">{t("Teams meeting")}</span>
                <span className="block text-micro text-muted">
                  {teamsLocked
                    ? t("This event's Outlook invite has a Teams link. Outlook can't take it away.")
                    : t("The Outlook invite gets a link to join on Teams. Once it's sent, it can't be removed.")}
                </span>
              </span>
            </span>
            <Switch checked={draft.teamsMeeting || teamsLocked} disabled={teamsLocked} onCheckedChange={(teamsMeeting) => set({ teamsMeeting })} className="mt-0.5" />
          </label>
        )}

        {roomsHere.length > 0 && (
          <RoomField rooms={roomsHere} choice={roomChoice} availability={availability} optional={draft.allSites} onChange={(room) => set({ room })} />
        )}

        <Field label={roomChoice && roomChoice !== "other" ? t("Location (optional)") : t("Location")}>
          <Input value={draft.location} onChange={(e) => set({ location: e.target.value })} placeholder={t("Room, building or address")} maxLength={200} className="min-h-[44px] md:min-h-9" />
        </Field>
        <Field label={t("Notes")}>
          <Textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} placeholder={t("Anything people should know")} maxLength={4000} rows={4} />
        </Field>
      </div>
    </ResponsiveDialog>
  );
}

/** Which rooms are free for the draft's times, asked a moment after they stop changing. */
function useRoomAvailability(enabled: boolean, d: Draft, rule: Recurrence | null, exclude: string | null) {
  const key = JSON.stringify({
    allDay: d.allDay,
    startDate: d.startDate,
    startTime: d.allDay ? null : d.startTime,
    endDate: d.endDate,
    endTime: d.allDay ? null : d.endTime,
    recurrence: rule,
    exclude,
  });
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 350);
    return () => clearTimeout(timer);
  }, [key]);
  const { data } = useQuery({
    queryKey: ["calendar", "rooms", "availability", settled],
    queryFn: () => calendarApi.roomAvailability(JSON.parse(settled)),
    enabled: enabled && Boolean(d.startDate),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });
  return enabled ? data ?? null : null;
}

/**
 * Which room it's in, at a site with rooms (the Main Office's conference rooms),
 * or Other. Each room says whether it's free then; a booked one can't be chosen.
 */
function RoomField({
  rooms, choice, availability, optional, onChange,
}: {
  rooms: CalendarRoom[];
  choice: string;
  availability: CalendarRoomAvailability[] | null;
  /** An event for every site may book a room, but needn't. */
  optional: boolean;
  onChange: (room: string) => void;
}) {
  const oneSite = new Set(rooms.map((r) => r.site.id)).size === 1;
  return (
    <section className="space-y-2" aria-label={t("Room")}>
      <Label className="mb-0">
        {oneSite
          ? optional
            ? t("Room at {site} (optional)", { site: rooms[0].site.name })
            : t("Room at {site}", { site: rooms[0].site.name })
          : optional
            ? t("Room (optional)")
            : t("Room")}
      </Label>
      <div role="radiogroup" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {rooms.map((r) => {
          const a = availability?.find((x) => x.id === r.id);
          const booked = a?.free === false;
          const b = a?.booked;
          // The server sends the clash's days and times along with its English text (services/calendarRooms.ts clashView).
          const when = b ? clashText(b as typeof b & { allDay?: boolean; startDate?: string; startTime?: string | null; endDate?: string; endTime?: string | null }) : "";
          const bookedText = !b
            ? t("Booked: {when}", { when })
            : b.outlook
              ? b.title
                ? t("Booked: {title}, in Outlook, {when}", { title: b.title, when })
                : t("Booked: in Outlook, {when}", { when })
              : b.title
                ? b.pending
                  ? t("Booked: {title} (waiting on approval), {when}", { title: b.title, when })
                  : t("Booked: {title}, {when}", { title: b.title, when })
                : t("Booked: {when}", { when });
          return (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={choice === r.id}
              disabled={booked && choice !== r.id}
              onClick={() => onChange(r.id)}
              className={cn(
                "rounded-input border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed",
                choice === r.id
                  ? booked
                    ? "border-status-redText bg-status-redBg"
                    : "border-navy bg-navsel/60 dark:border-white/60"
                  : booked
                    ? "border-hairline bg-subtle opacity-70"
                    : "border-hairline hover:bg-rowhover"
              )}
            >
              <span className="flex items-center gap-1.5 text-body font-semibold text-ink">
                <DoorOpen className="h-4 w-4 shrink-0 text-muted" />
                <span className="min-w-0">{r.name}</span>
                {!oneSite && <span className="font-normal text-muted">· {r.site.name}</span>}
              </span>
              <span className={cn("mt-0.5 block text-micro", booked ? "text-status-redText" : a?.free ? "text-status-greenText" : "text-muted")}>
                {booked ? bookedText : a?.free ? t("Free then") : t("Checking…")}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={choice === "other"}
          onClick={() => onChange("other")}
          className={cn("rounded-input border px-3 py-2 text-left transition-colors", choice === "other" ? "border-navy bg-navsel/60 dark:border-white/60" : "border-hairline hover:bg-rowhover")}
        >
          <span className="block text-body font-semibold text-ink">{optional ? t("No room") : t("Other")}</span>
          <span className="mt-0.5 block text-micro text-muted">{optional ? t("Doesn't book a room") : t("Not in a conference room")}</span>
        </button>
      </div>
    </section>
  );
}

function WhenField({
  label, dayLabel, timeLabel, date, time, allDay, min, onDate, onTime,
}: {
  label: string;
  dayLabel: string;
  timeLabel: string;
  date: string;
  time: string;
  allDay: boolean;
  min?: string;
  onDate: (v: string) => void;
  onTime: (v: string) => void;
}) {
  return (
    <div>
      <p className="mb-1 text-caption font-semibold text-muted">{label}</p>
      <div className="flex gap-2">
        <Input type="date" value={date} min={min} onChange={(e) => onDate(e.target.value)} aria-label={dayLabel} className="min-h-[44px] min-w-0 flex-1 md:min-h-9" />
        {!allDay && <Input type="time" step={300} value={time} onChange={(e) => onTime(e.target.value)} aria-label={timeLabel} className="min-h-[44px] w-[128px] md:min-h-9" />}
      </div>
    </div>
  );
}

function Choice({ on, onClick, title, hint }: { on: boolean; onClick: () => void; title: string; hint: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn("rounded-input border px-3 py-2 text-left transition-colors", on ? "border-navy bg-navsel/60 dark:border-white/60" : "border-hairline hover:bg-rowhover")}
    >
      <span className="block text-body font-semibold text-ink">{title}</span>
      <span className="block text-micro text-muted">{hint}</span>
    </button>
  );
}

function CategoryChip({ on, color, label, onClick }: { on: boolean; color: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-[36px] items-center gap-1.5 rounded-pill border px-3 text-label transition-colors md:min-h-[32px]",
        on ? "border-navy bg-navsel font-bold text-accent dark:border-white/60 dark:text-white" : "border-hairline bg-surface font-medium text-ink hover:bg-navsel/60"
      )}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {label}
    </button>
  );
}
