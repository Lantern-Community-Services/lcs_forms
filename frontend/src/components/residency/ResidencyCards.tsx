import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRightLeft, CalendarClock, CheckCircle2, DoorOpen, Home, LogIn, LogOut, Pencil, Plane, RotateCcw, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { AwayDialog, HouseholdDialog, MoveInDialog, MoveOutDialog, ReturnedDialog, TransferDialog } from "@/components/residency/Dialogs";
import { fmtDay, optionLabel, residencyApi, shortRelation, todayLocal, useResidency, useResidencyRefresh, type Occupant, type ResidencyView, type TaskRow } from "@/lib/residency";
import { useSites } from "@/lib/queries";
import { cn, errorMessage } from "@/lib/utils";
import type { Tenant } from "@/lib/types";
import { t } from "@/lib/i18n";

/**
 * A resident's home and checklist (case management, supportive sites): their
 * unit, household, time away, every stay, and the paperwork due. The actions —
 * move in, move to another unit, away / back, move out — open the dialogs.
 */
export function ResidencyCards({ tenant }: { tenant: Tenant }) {
  const { data, isLoading } = useResidency(tenant.id, true);
  const { data: sites } = useSites();
  const site = sites?.find((s) => s.id === tenant.siteId);
  const [dialog, setDialog] = useState<null | "in" | "transfer" | "out" | "away" | "back">(null);
  const [member, setMember] = useState<Occupant | null>(null);

  if (isLoading || !data) {
    return <Card className="mb-4 flex items-center gap-2 p-5 text-label text-muted"><Spinner className="h-4 w-4" /> {t("Loading home…")}</Card>;
  }
  if (!data.on) return null;
  const v = data as Extract<ResidencyView, { on: true }>;
  const active = tenant.status === "active";
  const head = v.household.find((h) => h.head) ?? null;
  const current = v.stays.find((s) => !s.moveOutDate);

  return (
    <>
      <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "45ms" }}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="kicker flex items-center gap-1.5"><Home className="h-3.5 w-3.5" /> {t("[residence] Home")}</p>
          {active && (
            <div className="flex flex-wrap gap-2">
              {v.can.move && !v.unit && (
                <Button size="sm" onClick={() => setDialog("in")}><LogIn className="h-3.5 w-3.5" /> {t("Move in")}</Button>
              )}
              {v.can.move && v.unit && (
                <Button size="sm" variant="secondary" onClick={() => setDialog("transfer")}><ArrowRightLeft className="h-3.5 w-3.5" /> {t("Move to another unit")}</Button>
              )}
              {v.can.move && v.unit && !v.away && (
                <Button size="sm" variant="secondary" onClick={() => setDialog("away")}><Plane className="h-3.5 w-3.5" /> {t("Away")}</Button>
              )}
              {v.can.move && v.away && (
                <Button size="sm" variant="secondary" onClick={() => setDialog("back")}><RotateCcw className="h-3.5 w-3.5" /> {t("They're back")}</Button>
              )}
              {v.can.moveOut && v.movedIn && (
                <Button size="sm" variant="outlineDanger" onClick={() => setDialog("out")}><LogOut className="h-3.5 w-3.5" /> {t("Move out")}</Button>
              )}
            </div>
          )}
        </div>

        {!active ? (
          <p className="text-label text-muted">{t("Not on the roster now. Their stays are below.")}</p>
        ) : !v.unit ? (
          <p className="rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
            {v.movedIn ? t("No unit recorded yet.") : t("On the roster, not moved in yet.")} {t("Move them in to give them a unit, start their stay and their checklist.")}
            {!v.movedIn && ` ${t("Until then they aren't in form resident lists or the review queue.")}`}
          </p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 text-label md:grid-cols-4">
            <Stat label={t("Unit")} value={v.unit.label} hint={v.unit.unitType ?? undefined} />
            <Stat label={t("Moved in")} value={fmtDay(current?.moveInDate)} hint={current ? (current.days === 1 ? t("1 day") : t("{n} days", { n: current.days })) : undefined} />
            <Stat label={t("Program")} value={current?.program ?? v.unit.program ?? "—"} />
            <Stat
              label={t("Status")}
              value={v.away ? t("Away since {day}", { day: fmtDay(v.away.lastSeen) }) : t("Living here")}
              hint={v.away ? `${optionLabel(v.away.reason)}${v.away.detail ? ` · ${v.away.detail}` : ""}` : undefined}
            />
          </dl>
        )}
        {v.away?.expectedReturn && <p className="mt-2 text-micro text-muted">{t("Expected back {day}.", { day: fmtDay(v.away.expectedReturn) })}</p>}

        {v.households && v.household.length > 0 && (
          <div className="mt-4 border-t border-hairline pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-micro font-semibold text-muted"><Users className="h-3.5 w-3.5" /> {t("Household")}</p>
            {/* On a phone or iPad each person is a 44px row and the name and Change fill
                it: at text height the Change buttons were 18px tall and 27px apart. */}
            <ul className="space-y-1.5 text-label touch:space-y-0">
              {v.household.map((h) => (
                <li key={h.id} className="flex items-center gap-2 touch:min-h-11">
                  {h.id === tenant.id ? <span className="font-semibold text-ink">{h.displayName}</span> : <Link to={`/tenants/${h.id}`} className="font-semibold text-accent hover:underline touch:inline-flex touch:min-h-11 touch:items-center">{h.displayName}</Link>}
                  <span className="text-muted">· {h.head ? t("Head of household") : shortRelation(h.relation) ?? t("Relation not recorded")}{h.away ? ` · ${t("away")}` : ""}</span>
                  {v.can.move && !h.head && active && (
                    <button type="button" onClick={() => setMember(h)} className="-mr-2 ml-auto inline-flex min-h-8 shrink-0 items-center gap-1 rounded-input px-2 text-micro font-semibold text-accent hover:bg-subtle2 touch:min-h-11 touch:px-3" aria-label={t("Change {name}'s relation", { name: h.displayName })}>
                      <Pencil className="h-3 w-3" /> {t("Change")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {v.stays.length > 0 && (
          <div className="mt-4 border-t border-hairline pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-micro font-semibold text-muted"><DoorOpen className="h-3.5 w-3.5" /> {t("Stays")}</p>
            <ul className="space-y-2 text-label">
              {v.stays.map((s) => (
                <li key={s.id}>
                  <p className="text-ink">
                    <span className="font-semibold">{s.unitLabel ? t("Unit {unit}", { unit: s.unitLabel }) : t("No unit")}</span> · {s.siteName}
                    {s.program ? <span className="text-muted"> · {s.program}</span> : null}
                  </p>
                  <p className="text-micro text-muted">
                    {s.startKind === "transferred" ? t("Transferred in {day}", { day: fmtDay(s.moveInDate) }) : t("Moved in {day}", { day: fmtDay(s.moveInDate) })}
                    {" → "}
                    {s.moveOutDate
                      ? `${
                          s.endKind === "transferred"
                            ? t("transferred out {day}", { day: fmtDay(s.moveOutDate) })
                            : s.endKind === "removed"
                              ? t("removed {day}", { day: fmtDay(s.moveOutDate) })
                              : t("moved out {day}", { day: fmtDay(s.moveOutDate) })
                        }${s.endReason ? ` — ${optionLabel(s.endReason)}` : ""}`
                      : t("now")}
                    {` · ${s.days === 1 ? t("1 day") : t("{n} days", { n: s.days })}`}
                  </p>
                  {s.exitDestination && <p className="text-micro text-muted">{t("Went to: {place}", { place: s.exitDestination })}</p>}
                  {s.forwardingAddress && (
                    <p className="text-micro text-muted">
                      {t("Forwarding: {address}", {
                        address: [s.forwardingAddress.line1, s.forwardingAddress.line2, s.forwardingAddress.city, s.forwardingAddress.state, s.forwardingAddress.zip].filter(Boolean).join(", "),
                      })}
                    </p>
                  )}
                  {s.endNote && <p className="text-micro text-muted">{s.endNote}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {v.absences.some((a) => a.outcome) && (
          <details className="mt-3 text-label">
            <summary className="cursor-pointer text-micro font-semibold text-muted">{t("Earlier time away")}</summary>
            <ul className="mt-2 space-y-1">
              {v.absences.filter((a) => a.outcome).map((a) => (
                <li key={a.id} className="text-micro text-muted">
                  {fmtDay(a.lastSeen)} → {a.returnedOn ? fmtDay(a.returnedOn) : t("moved out")} · {a.days === 1 ? t("1 day") : t("{n} days", { n: a.days })} · {optionLabel(a.reason)}
                  {a.detail ? ` (${a.detail})` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <ChecklistCard tasks={v.tasks} canTick={v.can.tick} />

      {site && <MoveInDialog open={dialog === "in"} onOpenChange={(o) => !o && setDialog(null)} site={site} tenant={tenant} />}
      {dialog === "transfer" && <TransferDialog open onOpenChange={(o) => !o && setDialog(null)} tenant={tenant} household={v.household} />}
      {dialog === "out" && (
        <MoveOutDialog open onOpenChange={(o) => !o && setDialog(null)} tenant={tenant} household={v.household} awaySince={v.away?.lastSeen} onTransfer={() => setDialog("transfer")} />
      )}
      {dialog === "away" && <AwayDialog open onOpenChange={(o) => !o && setDialog(null)} tenant={tenant} />}
      {dialog === "back" && <ReturnedDialog open onOpenChange={(o) => !o && setDialog(null)} tenant={tenant} since={v.away?.lastSeen} />}
      <HouseholdDialog open={Boolean(member)} onOpenChange={(o) => !o && setMember(null)} member={member} head={head} />
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-micro font-semibold text-muted">{label}</dt>
      <dd className="mt-0.5 truncate font-semibold text-ink">{value}</dd>
      {hint && <dd className="truncate text-micro text-muted">{hint}</dd>}
    </div>
  );
}

// ── Checklist ────────────────────────────────────────────────────────────

export function ChecklistCard({ tasks, canTick }: { tasks: TaskRow[]; canTick: boolean }) {
  const open = tasks.filter((task) => task.status === "open");
  const done = tasks.filter((task) => task.status === "done" || task.status === "skipped").sort((a, b) => (b.doneOn ?? "").localeCompare(a.doneOn ?? ""));
  if (!tasks.length) return null;
  const late = open.filter((task) => (task.overdueDays ?? 0) > 0).length;
  return (
    <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "55ms" }}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="kicker flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5" /> {t("Checklist")}</p>
        <p className="text-micro text-muted">
          {t("{n} open", { n: open.length })}
          {late ? ` · ${t("{n} overdue", { n: late })}` : ""}
        </p>
      </div>
      {open.length === 0 ? (
        <p className="text-label text-muted">{t("Nothing due.")}</p>
      ) : (
        <ul className="divide-y divide-hairline">
          {open.map((task) => <TaskLine key={task.id} task={task} canTick={canTick} />)}
        </ul>
      )}
      {done.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-micro font-semibold text-muted">{t("Done ({n})", { n: done.length })}</summary>
          <ul className="mt-2 space-y-1.5">
            {done.map((task) => (
              <li key={task.id} className="flex items-start gap-2 text-label">
                <CheckCircle2 className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", task.status === "done" ? "text-status-greenDot" : "text-muted")} />
                <span className="min-w-0">
                  <span className="text-ink">{task.label}</span>
                  <span className="block text-micro text-muted">
                    {task.status === "skipped"
                      ? task.doneByName
                        ? t("Not needed {day} by {name} · was due {due}", { day: fmtDay(task.doneOn), name: task.doneByName, due: fmtDay(task.dueOn) })
                        : t("Not needed {day} · was due {due}", { day: fmtDay(task.doneOn), due: fmtDay(task.dueOn) })
                      : task.doneByName
                        ? t("Done {day} by {name} · was due {due}", { day: fmtDay(task.doneOn), name: task.doneByName, due: fmtDay(task.dueOn) })
                        : t("Done {day} · was due {due}", { day: fmtDay(task.doneOn), due: fmtDay(task.dueOn) })}
                    {task.entryRef ? ` · ${t("from a form")}` : ""}
                    {task.note ? ` · ${task.note}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** One open task: due date, and Done / Not needed. */
/** `formLink`: a link to the form that does it (the caseload's to-do list). */
export function TaskLine({ task, canTick, showResident = false, formLink = false }: { task: TaskRow; canTick: boolean; showResident?: boolean; formLink?: boolean }) {
  const toast = useToast();
  const refresh = useResidencyRefresh();
  const [mode, setMode] = useState<null | "done" | "skipped">(null);
  const [date, setDate] = useState(todayLocal());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const overdue = (task.overdueDays ?? 0) > 0;
  const dueText =
    task.overdueDays === null
      ? ""
      : overdue
        ? task.overdueDays === 1
          ? t("1 day overdue")
          : t("{n} days overdue", { n: task.overdueDays })
        : task.overdueDays === 0
          ? t("due today")
          : task.overdueDays === -1
            ? t("due in 1 day")
            : t("due in {n} days", { n: -task.overdueDays });

  async function save() {
    if (mode === "skipped" && !note.trim()) return toast(t("Say why it isn't needed."), "error");
    setBusy(true);
    try {
      const r = await residencyApi.task(task.id, { status: mode!, doneOn: date, note: note.trim() || null });
      await refresh();
      toast(r.next ? t("Done. Next one due {day}.", { day: fmtDay(r.next.dueOn) }) : t("Done."));
      setMode(null);
    } catch (e) {
      toast(errorMessage(e, t("Could not save.")), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          {showResident && task.resident && (
            <Link to={`/tenants/${task.resident.id}`} className="block truncate text-body font-semibold text-accent hover:underline">
              {task.resident.displayName}{task.resident.unit ? <span className="font-normal text-muted"> · {task.resident.unit}</span> : null}
            </Link>
          )}
          <span className="block text-body text-ink">
            {task.label}
            {formLink && task.forms[0] && (
              <Link to={`/f/${task.forms[0]}`} className="ml-2 text-label font-semibold text-accent hover:underline dark:text-white">{t("Open form")}</Link>
            )}
          </span>
          <span className={cn("block text-micro", overdue ? "font-semibold text-status-redText" : "text-muted")}>
            {fmtDay(task.dueOn)}
            {dueText ? ` · ${dueText}` : ""}
            {showResident && task.caseLead ? ` · ${t("case lead {name}", { name: task.caseLead.name })}` : ""}
          </span>
        </span>
        {canTick && !mode && (
          <span className="flex gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => { setMode("done"); setDate(todayLocal()); setNote(""); }}>{t("Done")}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setMode("skipped"); setDate(todayLocal()); setNote(""); }}>{t("Not needed")}</Button>
          </span>
        )}
      </div>
      {mode && (
        <div className="mt-2 grid gap-2 rounded-input bg-subtle p-2 sm:grid-cols-[150px_1fr_auto]">
          <Input type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} aria-label={t("Done on")} className="min-h-[40px]" />
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === "skipped" ? t("Why isn't it needed? (required)") : t("Note (optional)")} maxLength={2000} className="min-h-[40px]" />
          <span className="flex gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => setMode(null)} disabled={busy}>{t("Cancel")}</Button>
            <Button size="sm" onClick={() => void save()} disabled={busy}>{busy ? t("Saving…") : t("Save")}</Button>
          </span>
        </div>
      )}
    </li>
  );
}
