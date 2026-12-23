import { Link } from "react-router-dom";
import { ArrowRightLeft, Building2, CheckCircle2, DoorClosed, DoorOpen, History, ListChecks, LogIn, PencilLine, Plane, RotateCcw, Settings2, Undo2, UserMinus, UserPlus, Users } from "lucide-react";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { ChangeList } from "@/components/roster/ChangeList";
import { DbIpCredit, DoneFrom } from "@/components/roster/DoneFrom";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { useAudit } from "@/lib/queries";
import { SitePicker, useSiteSelection } from "@/lib/site";
import { formatDateTime } from "@/lib/utils";
import { t } from "@/lib/i18n";

const ICONS: Record<string, typeof History> = {
  "tenant.created": UserPlus,
  "tenant.updated": PencilLine,
  "tenant.archived": UserMinus,
  "tenant.restored": RotateCcw,
  "tenant.kept": CheckCircle2,
  "tenant.keep_undone": Undo2,
  "tenant.remove_undone": Undo2,
  "tenant.sent_to_review": ListChecks,
  "roster.sent_to_review": ListChecks,
  "tenant.moved_in": DoorOpen,
  "tenant.moved_out": DoorClosed,
  "tenant.transferred": ArrowRightLeft,
  "tenant.away": Plane,
  "tenant.returned": RotateCcw,
  "tenant.task": CheckCircle2,
  "tenant.household": Users,
  "tenant.household_head": Users,
  "unit.created": Building2,
  "unit.updated": Building2,
  "units.seeded": Building2,
  "user.signed_in": LogIn,
};

/** The audit trail: who changed which roster, when, and why. */
export function ActivityPage() {
  const { codes, setCodes, param } = useSiteSelection();
  const { data, isLoading } = useAudit(param);

  return (
    // w-full: under the Roster tabs a page is only as wide as its content, so the list
    // stopped at ~700px and an iPad held sideways was half empty. Now as wide as the
    // other Reports tabs (Page's own 1240px cap).
    <Page className="w-full">
      <PageHeader
        title={t("Activity")}
        help={{ article: "roster", text: t("Every change to the roster, newest first, with who made it.") }}
        subtitle={t("Every roster change, with who made it.")}
        actions={<SitePicker codes={codes} onChange={setCodes} className="w-full md:w-[260px]" />}
      />
      {isLoading ? (
        <LoadingState />
      ) : !data?.items.length ? (
        <EmptyState title={t("No activity yet")} />
      ) : (
        <Card>
          <ul>
            {data.items.map((e) => {
              const Icon = ICONS[e.action] ?? Settings2;
              return (
                <li key={e.id} className="flex gap-3 border-b border-hairline px-4 py-3 last:border-0">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <div className="min-w-0 flex-1 text-body">
                    {e.tenantId ? (
                      <Link to={`/tenants/${e.tenantId}`} className="text-ink hover:underline">{e.summary}</Link>
                    ) : (
                      <p className="text-ink">{e.summary}</p>
                    )}
                    <ChangeList event={e} />
                    <p className="text-micro text-muted">{e.actorName} · {formatDateTime(e.createdAt)}</p>
                    <DoneFrom e={e} />
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {data?.items.some((e) => e.location) && <DbIpCredit />}
    </Page>
  );
}
