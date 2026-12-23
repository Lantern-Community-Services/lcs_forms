import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlignLeft, Building2, DoorOpen, ExternalLink, Hourglass, Lock, MapPin, Pencil, Repeat, Tag as TagIcon, Trash2, Video } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { relativeDayName, whenText } from "@/lib/calendar";
import type { CalendarOccurrence, CalendarScope } from "@/lib/types";
import { cn } from "@/lib/utils";
import { t, tc, tKey, tx } from "@/lib/i18n";
import { colorOf, type ColorOf } from "./colors";

/**
 * A code form's own event opens there: the form's first page, with ?ref= (its
 * reference, e.g. a request's entry id) for the form to show. A date the person
 * put on a form (onlyMe) opens the entry it's on.
 */
const sourceLink = (s: { slug: string; ref: string | null }, onlyMe: boolean) =>
  onlyMe && s.ref ? `/f/${encodeURIComponent(s.slug)}/entries/${encodeURIComponent(s.ref)}` : `/apps/${encodeURIComponent(s.slug)}${s.ref ? `?ref=${encodeURIComponent(s.ref)}` : ""}`;

/**
 * One occurrence: when, how it repeats, who it's for, where, and the notes.
 * Edit and Delete show when the server says this person may change it (an
 * Admin, or a calendar editor at all of its sites); for a repeating event both
 * ask which of its occurrences they mean first. An event a code form owns
 * (an event request) changes there instead: one button opens it.
 */
export function EventDetail({
  occ, today, colors, onClose, onEdit, onDelete,
}: {
  occ: CalendarOccurrence | null;
  today: string;
  colors: ColorOf;
  onClose: () => void;
  onEdit: (o: CalendarOccurrence) => void;
  onDelete: (o: CalendarOccurrence) => void;
}) {
  const navigate = useNavigate();
  const color = occ ? colorOf(colors, occ.categoryId) : null;
  const relative = occ ? relativeDayName(occ.startDate, today) : null;
  return (
    <ResponsiveDialog
      open={Boolean(occ)}
      onOpenChange={(open) => !open && onClose()}
      title={occ?.title ?? ""}
      footer={
        occ?.source ? (
          <Button variant="secondary" onClick={() => navigate(sourceLink(occ.source!, occ.onlyMe))} className="min-h-[44px] flex-1 md:min-h-0 md:flex-none">
            <ExternalLink className="h-4 w-4" /> {t("Open in {form}", { form: tc(occ.source.title) })}
          </Button>
        ) : occ?.canEdit ? (
          <>
            <Button variant="outlineDanger" onClick={() => onDelete(occ)} className="min-h-[44px] flex-1 md:min-h-0 md:flex-none">
              <Trash2 className="h-4 w-4" /> {t("Delete")}
            </Button>
            <Button onClick={() => onEdit(occ)} className="min-h-[44px] flex-1 md:min-h-0 md:flex-none">
              <Pencil className="h-4 w-4" /> {t("Edit")}
            </Button>
          </>
        ) : undefined
      }
    >
      {occ && color && (
        <div className="space-y-3.5 pb-1 text-body text-ink">
          {occ.pending && (
            <div className="flex items-start gap-2.5 rounded-card bg-status-amberBg px-3 py-2.5 text-label text-status-amberText">
              <Hourglass className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {occ.source
                  ? tx("{needs} It goes to Outlook once it's approved in {form}.", {
                      needs: <span className="font-semibold">{t("Needs approval.")}</span>,
                      form: tc(occ.source.title),
                    })
                  : tx("{needs} It goes to Outlook once it's approved.", { needs: <span className="font-semibold">{t("Needs approval.")}</span> })}
              </span>
            </div>
          )}
          <div className="flex items-start gap-3">
            <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-[4px]" style={{ background: color.solid }} />
            <div>
              <p className="font-semibold">{whenText(occ)}</p>
              {relative && <p className="text-label text-muted">{relative}</p>}
            </div>
          </div>
          {occ.repeats && (
            <Row icon={<Repeat className="h-4 w-4" />}>
              {occ.repeatText}
              {occ.changed && <span className="mt-0.5 block text-label text-muted">{t("This one was changed on its own.")}</span>}
            </Row>
          )}
          {(occ.allSites || occ.sites.length > 0) && <Row icon={<Building2 className="h-4 w-4" />}>{occ.allSites ? t("Every site") : occ.sites.map((s) => s.name).join(", ")}</Row>}
          {occ.onlyMe && <Row icon={<Lock className="h-4 w-4" />}>{t("Only you see this. It follows the date on the form you filed.")}</Row>}
          {color.name && <Row icon={<TagIcon className="h-4 w-4" />}>{color.name}</Row>}
          {occ.teamsJoinUrl && (
            <Row icon={<Video className="h-4 w-4" />}>
              <a href={occ.teamsJoinUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent underline underline-offset-2 dark:text-white">
                {t("Join the Teams meeting")}
              </a>
            </Row>
          )}
          {occ.room && (
            <Row icon={<DoorOpen className="h-4 w-4" />}>
              {occ.room.name} <span className="text-muted">· {occ.room.siteName}</span>
            </Row>
          )}
          {occ.location && <Row icon={<MapPin className="h-4 w-4" />}>{occ.location}</Row>}
          {occ.description && (
            <Row icon={<AlignLeft className="h-4 w-4" />}>
              <span className="whitespace-pre-wrap break-words">{occ.description}</span>
            </Row>
          )}
        </div>
      )}
    </ResponsiveDialog>
  );
}

function Row({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-muted">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

const SCOPES: { value: CalendarScope; label: string; hint: string }[] = [
  { value: "this", label: tKey("This event"), hint: tKey("Only this day. The rest of the series stays as it is.") },
  { value: "following", label: tKey("This and following events"), hint: tKey("From this day on. Earlier ones stay as they are.") },
  { value: "all", label: tKey("All events"), hint: tKey("Every day in the series, past and future.") },
];

/** Which occurrences of a repeating event an edit or a delete is for. */
export function ScopeDialog({
  action, onClose, onPick,
}: {
  /** Open while set. */
  action: "edit" | "delete" | null;
  onClose: () => void;
  onPick: (scope: CalendarScope) => void;
}) {
  const [scope, setScope] = useState<CalendarScope>("this");
  // Each time it opens, it starts on the narrowest choice.
  useEffect(() => {
    if (action) setScope("this");
  }, [action]);
  return (
    <ResponsiveDialog
      open={action !== null}
      onOpenChange={(open) => !open && onClose()}
      title={action === "delete" ? t("Delete a repeating event") : t("Edit a repeating event")}
      dialogClassName="w-[min(440px,calc(100vw-2rem))]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="min-h-[44px] flex-1 md:min-h-0 md:flex-none">{t("Cancel")}</Button>
          <Button variant={action === "delete" ? "danger" : "primary"} onClick={() => onPick(scope)} className="min-h-[44px] flex-1 md:min-h-0 md:flex-none">
            {action === "delete" ? t("Delete") : t("Continue")}
          </Button>
        </>
      }
    >
      <div role="radiogroup" className="space-y-2">
        {SCOPES.map((s) => (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={scope === s.value}
            onClick={() => setScope(s.value)}
            className={cn(
              "flex w-full items-start gap-3 rounded-input border px-3 py-2.5 text-left transition-colors",
              scope === s.value ? "border-navy bg-navsel/60 dark:border-white/60" : "border-hairline hover:bg-rowhover"
            )}
          >
            <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2", scope === s.value ? "border-navy dark:border-white" : "border-strongline")}>
              {scope === s.value && <span className="h-2 w-2 rounded-full bg-navy dark:bg-white" />}
            </span>
            <span>
              <span className="block text-body font-semibold text-ink">{t(s.label)}</span>
              <span className="block text-label text-muted">{t(s.hint)}</span>
            </span>
          </button>
        ))}
      </div>
    </ResponsiveDialog>
  );
}
