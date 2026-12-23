import { CalendarClock } from "lucide-react";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { TaskLine } from "@/components/residency/ResidencyCards";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { useAuth } from "@/lib/auth";
import { fmtDay, useResidencyFor, useTasks } from "@/lib/residency";
import { useSearchParam } from "@/lib/useSearchParam";
import { cn } from "@/lib/utils";
import { t, tKey } from "@/lib/i18n";

const VIEWS = [
  ["due", tKey("Due soon")],
  ["overdue", tKey("Overdue")],
  ["open", tKey("All open")],
  ["done", tKey("Done")],
] as const;

/**
 * The move-in checklist across residents: what's overdue, what's due in the
 * next two weeks, everything open, and what was done lately. "Only mine": the
 * residents you're case lead for (client information's case lead).
 */
export function ChecklistPage() {
  const { can } = useAuth();
  const { codes, setCodes, selected, param } = useSiteSelection();
  const residencyFor = useResidencyFor();
  const on = selected.some((s) => residencyFor(s));
  const [viewParam, setView] = useSearchParam("view");
  const view = VIEWS.some(([k]) => k === viewParam) ? viewParam! : "due";
  const [mineParam, setMine] = useSearchParam("mine");
  const mine = mineParam === "1";
  const { data, isLoading } = useTasks(param, view, mine, on);
  const tick = can("roster.edit") || can("clients.edit");
  const items = data?.items ?? [];
  const overdue = items.filter((task) => (task.overdueDays ?? 0) > 0).length;

  return (
    <Page className="max-w-[860px]">
      <PageHeader
        title={t("Checklist")}
        subtitle={t("Paperwork each resident is owed since moving in: assessments, face sheets, monthly housing assessments.")}
        actions={<SitePicker codes={codes} onChange={setCodes} className="w-full md:w-[260px]" />}
      />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="grid grid-cols-4 rounded-input bg-navsel/60 p-0.5" role="tablist">
          {VIEWS.map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={view === k}
              onClick={() => setView(k)}
              className={cn("min-h-[36px] rounded-[5px] px-3 text-label font-bold", view === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-label text-muted">
          <Switch checked={mine} onCheckedChange={(v) => setMine(v ? "1" : "")} /> {t("Only residents I'm case lead for")}
        </label>
      </div>
      {!on ? (
        <EmptyState title={t("No checklist here")} hint={t("The checklist is for supportive sites while case management is on.")} icon={<CalendarClock className="h-8 w-8" />} />
      ) : isLoading || !data ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <EmptyState
          title={view === "done" ? t("Nothing done in the last 90 days") : t("Nothing due")}
          hint={mine ? t("Turn off “Only residents I'm case lead for” to see everyone.") : undefined}
        />
      ) : (
        <>
          <p className="mb-2 text-micro text-muted">
            {items.length === 1 ? t("1 item") : t("{n} items", { n: items.length })}
            {view !== "done" && overdue ? ` · ${t("{n} overdue", { n: overdue })}` : ""}
          </p>
          <Card className="px-4">
            <ul className="divide-y divide-hairline">
              {view === "done"
                ? items.map((task) => (
                    <li key={task.id} className="py-2.5 text-label">
                      <span className="font-semibold text-ink">{task.resident?.displayName}</span>
                      <span className="text-muted"> · {task.label}</span>
                      <span className="block text-micro text-muted">
                        {task.status === "skipped"
                          ? task.doneByName
                            ? t("Not needed {day} by {name} · was due {due}", { day: fmtDay(task.doneOn), name: task.doneByName, due: fmtDay(task.dueOn) })
                            : t("Not needed {day} · was due {due}", { day: fmtDay(task.doneOn), due: fmtDay(task.dueOn) })
                          : task.doneByName
                            ? t("Done {day} by {name} · was due {due}", { day: fmtDay(task.doneOn), name: task.doneByName, due: fmtDay(task.dueOn) })
                            : t("Done {day} · was due {due}", { day: fmtDay(task.doneOn), due: fmtDay(task.dueOn) })}
                        {task.note ? ` · ${task.note}` : ""}
                      </span>
                    </li>
                  ))
                : items.map((task) => <TaskLine key={task.id} task={task} canTick={tick} showResident />)}
            </ul>
          </Card>
        </>
      )}
    </Page>
  );
}
