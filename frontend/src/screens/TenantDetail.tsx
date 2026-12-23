import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, ChevronRight, ClipboardList, History, ListChecks, Pencil, RotateCcw, UserPen } from "lucide-react";
import { ChangeList } from "@/components/roster/ChangeList";
import { DoneFrom } from "@/components/roster/DoneFrom";
import { DesktopBackLink, Page } from "@/components/shell/AppShell";
import { PhoneHeader } from "@/components/shell/PhoneHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Avatar } from "@/components/ui/avatar";
import { rosterWords, TenantStatusBadge } from "@/components/ui/badge";
import { LoadingState, EmptyState } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { RemoveDialog } from "@/components/roster/RemoveDialog";
import { RemoveResidentIcon } from "@/components/roster/RemoveResidentIcon";
import { HighAcuityFlag, HighAcuityToggle } from "@/components/roster/HighAcuity";
import { ClientInfoCard } from "@/components/roster/ClientInfo";
import { ShelterProfileCard } from "@/components/roster/ShelterIntake";
import { isSample } from "@/lib/tour/sampleData";
import { DocumentsCard, TimelineCard } from "@/components/roster/ClientRecord";
import { ResidencyCards } from "@/components/residency/ResidencyCards";
import { useResidencyFor } from "@/lib/residency";
import { useRosterActions } from "@/components/roster/useRosterActions";
import { rosterApi, useRosterMutation, useSites, useTenant } from "@/lib/queries";
import { useAuth, useCaseManagement } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import { cn, errorMessage, formatDate, formatDateInput, formatDateTime, formatDay, quietFor, relativeTime, tintFor } from "@/lib/utils";
import type { Tenant, TenantDetail } from "@/lib/types";
import { t } from "@/lib/i18n";

type FormState = { unit: string; bed: string; firstName: string; lastName: string; preferredName: string; moveInDate: string; notes: string; externalId: string; caresId: string; highAcuity: boolean };
const toForm = (tenant: Tenant): FormState => ({
  unit: tenant.unit ?? "",
  bed: tenant.bed ?? "",
  firstName: tenant.firstName,
  lastName: tenant.lastName,
  preferredName: tenant.preferredName ?? "",
  moveInDate: formatDateInput(tenant.moveInDate),
  notes: tenant.notes ?? "",
  externalId: tenant.externalId ?? "",
  caresId: tenant.caresId ?? "",
  highAcuity: tenant.highAcuity,
});

export function TenantDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const caseManagement = useCaseManagement();
  const { data: allSites } = useSites();
  const residencyFor = useResidencyFor();
  const toast = useToast();
  const { data: tenant, isLoading } = useTenant(id);
  const { remove, keep, restore, sendToReview } = useRosterActions();
  const [form, setForm] = useState<FormState | null>(null);
  /** The version of the record the form was filled from — what a save is checked against. */
  const [loaded, setLoaded] = useState<Tenant | null>(null);
  const [conflict, setConflict] = useState<Tenant | null>(null);
  const [removing, setRemoving] = useState(false);
  /** Details show as a read view; Edit opens the fields (and they stay open while there are unsaved edits or a conflict). */
  const [editingOn, setEditing] = useState(false);
  const save = useRosterMutation((body: Record<string, unknown>) => rosterApi.update(id!, body));

  const dirty = Boolean(form && loaded && JSON.stringify(form) !== JSON.stringify(toForm(loaded)));
  const editing = editingOn || dirty || Boolean(conflict);

  // Follow the server while the person has nothing unsaved (a keep, a restore,
  // a colleague's edit). With unsaved edits, leave the form alone — the save
  // will surface the conflict instead of the typing vanishing.
  useEffect(() => {
    if (!tenant) return;
    if (!loaded || (!dirty && tenant.version !== loaded.version) || tenant.id !== loaded.id) {
      setLoaded(tenant);
      setForm(toForm(tenant));
    }
  }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading || !tenant || !form || !loaded) return <LoadingState />;
  const baseVersion = loaded.version;

  const editable = can("roster.edit") && tenant.status === "active";
  // Case management at a supportive site: the unit and move-in come from Move in / transfers (Home, below).
  const units = residencyFor(allSites?.find((s) => s.id === tenant.siteId));
  // Shelters: the CARES number is the client's ID, and the move-in is their admission.
  const shelter = allSites?.find((s) => s.id === tenant.siteId)?.siteType === "shelter";
  // At a shelter, one Client profile card (roster details + intake + client information) replaces Details.
  // Not for someone who doesn't see intakes (Arete Staff), nor the welcome tour's sample residents.
  const profileCard = shelter && can("roster.intake") && !isSample(tenant.id);
  // At a supportive site with case management, the same: one Client profile card (Details + client
  // information). Not for someone who doesn't see client information (they keep Details), nor the tour's samples.
  const clientProfile = Boolean(units) && can("clients.view") && !isSample(tenant.id);
  // Away, or not moved in yet: out of review, so no Still here / Send to review.
  const onHold = tenant.movedIn === false || Boolean(tenant.awaySince);
  const set = (k: Exclude<keyof FormState, "highAcuity">) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f!, [k]: e.target.value }));

  async function onSave() {
    if (!form!.firstName.trim()) return toast(t("First name is required."), "error");
    try {
      const updated = await save.mutateAsync({
        version: baseVersion,
        unit: form!.unit.trim() || null,
        ...(shelter || form!.bed.trim() || loaded!.bed ? { bed: form!.bed.trim() || null } : {}),
        firstName: form!.firstName.trim(),
        lastName: form!.lastName.trim(),
        preferredName: form!.preferredName.trim() || null,
        moveInDate: form!.moveInDate || null,
        notes: form!.notes || null,
        externalId: form!.externalId.trim() || null,
        caresId: form!.caresId.trim() || null,
        highAcuity: form!.highAcuity,
      });
      setLoaded(updated);
      setForm(toForm(updated));
      setConflict(null);
      setEditing(false);
      toast(t("Saved."));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflict((e.details as { current: Tenant }).current);
      } else toast(errorMessage(e, t("Could not save.")), "error");
    }
  }

  const where = [tenant.unit && t("Unit {unit}", { unit: tenant.unit }), tenant.bed && t("Bed {bed}", { bed: tenant.bed }), tenant.site?.name].filter(Boolean).join(" · ");

  // The three roster actions: a row of buttons on a computer, three big tiles on a phone or tablet.
  const actionClass = "md:flex-none touch:h-auto touch:min-h-[64px] touch:flex-col touch:gap-1 touch:px-1 touch:py-2 touch:whitespace-normal touch:text-center";

  // Details: the roster's own fields, read and edited here (a shelter's or supportive Client profile has them in its sections).
  const detailsCard = (
    <Card className="page-list-item-enter mb-4 p-5" style={{ animationDelay: "35ms" }}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-heading text-lead font-extrabold text-ink">{t("Details")}</h2>
        {editable && !editing && (
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" /> {t("Edit")}
          </Button>
        )}
      </div>
      {!editing && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body">
          <Detail label={shelter ? t("Unit") : t("Unit / bed")} value={tenant.unit} />
          {(shelter || tenant.bed) && <Detail label={t("Bed")} value={tenant.bed} />}
          <Detail label={shelter ? t("Date of admission") : t("Move-in date")} value={tenant.moveInDate ? formatDay(tenant.moveInDate) : null} />
          {(shelter || tenant.caresId) && <Detail label={t("CARES #")} value={tenant.caresId} />}
          <Detail label={t("First name")} value={tenant.firstName} />
          <Detail label={t("Last name")} value={tenant.lastName} />
          <Detail label={shelter ? t("Preferred name / AKA") : t("Goes by")} value={tenant.preferredName} />
          <Detail label={t("Yardi ID")} value={tenant.externalId} />
          <Detail label={t("High Acuity")} value={tenant.highAcuity ? t("Yes") : t("No")} />
          <Detail label={t("Staff notes")} value={tenant.notes} className="col-span-2 whitespace-pre-wrap" />
        </dl>
      )}
      {editing && conflict && (
        <div className="mb-4 rounded-card border border-status-amberDot/40 bg-status-amberBg p-3 text-label text-status-amberText">
          <p className="flex items-center gap-2 font-bold">
            <AlertTriangle className="h-4 w-4" /> {t("Someone else saved changes while you were editing")}
          </p>
          <p className="mt-1">
            {conflict.unit
              ? t("Their version: {name}, unit {unit}. Your edits haven't been saved.", { name: conflict.displayName, unit: conflict.unit })
              : t("Their version: {name}. Your edits haven't been saved.", { name: conflict.displayName })}
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => { setLoaded(conflict); setForm(toForm(conflict)); setConflict(null); }}>
              {t("Use their version")}
            </Button>
            <Button size="sm" onClick={() => {
              // Rebase: check the next save against their version, keep my typing.
              setLoaded(conflict);
              setConflict(null);
              toast(t("Save again to apply your edits on top of theirs."), "info");
            }}>
              {t("Keep mine")}
            </Button>
          </div>
        </div>
      )}
      {editing && (
        <fieldset disabled={!editable} className="grid grid-cols-2 gap-3">
          <Field label={shelter ? t("Unit") : t("Unit / bed")} hint={units ? t("Set by Move in or Move to another unit, under Home.") : undefined}>
            <Input value={form.unit} onChange={set("unit")} disabled={units} className="min-h-[44px] md:min-h-9" />
          </Field>
          {(shelter || tenant.bed) && (
            <Field label={t("Bed")}><Input value={form.bed} onChange={set("bed")} className="min-h-[44px] md:min-h-9" /></Field>
          )}
          <Field label={shelter ? t("Date of admission") : t("Move-in date")} hint={units ? t("Set by Move in.") : undefined}>
            <Input type="date" value={form.moveInDate} onChange={set("moveInDate")} disabled={units} className="min-h-[44px] md:min-h-9" />
          </Field>
          {(shelter || tenant.caresId) && (
            <Field label={t("CARES #")} className="col-span-2 sm:col-span-1" hint={t("Their ID on every DHS form. Digits only.")}>
              <Input value={form.caresId} onChange={set("caresId")} inputMode="numeric" autoComplete="off" className="min-h-[44px] font-mono md:min-h-9" />
            </Field>
          )}
          <Field label={t("First name")} className="col-span-2 sm:col-span-1"><Input value={form.firstName} onChange={set("firstName")} className="min-h-[44px] md:min-h-9" /></Field>
          <Field label={t("Last name")} className="col-span-2 sm:col-span-1"><Input value={form.lastName} onChange={set("lastName")} className="min-h-[44px] md:min-h-9" /></Field>
          <Field label={t("Goes by")} className="col-span-2 sm:col-span-1"><Input value={form.preferredName} onChange={set("preferredName")} className="min-h-[44px] md:min-h-9" /></Field>
          <Field label={t("Yardi ID")} className="col-span-2 sm:col-span-1" hint={t("The property-management ID, if there is one.")}>
            <Input value={form.externalId} onChange={set("externalId")} className="min-h-[44px] md:min-h-9" />
          </Field>
          <HighAcuityToggle className="col-span-2" checked={form.highAcuity} onChange={(v) => setForm((f) => ({ ...f!, highAcuity: v }))} disabled={!editable} />
          <Field label={t("Staff notes")} className="col-span-2" hint={t("Staff only: never sent outside Lantern Forms.")}>
            <Textarea value={form.notes} onChange={set("notes")} />
          </Field>
        </fieldset>
      )}
      {editable && editing && (
        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setLoaded(tenant);
              setForm(toForm(tenant));
              setConflict(null);
              setEditing(false);
            }}
          >
            {t("Cancel")}
          </Button>
          <Button onClick={onSave} disabled={!dirty || save.isPending} className="min-h-[44px] md:h-9 md:min-h-0">
            {save.isPending ? t("Saving…") : t("Save changes")}
          </Button>
        </div>
      )}
    </Card>
  );

  return (
    <div className="flex min-h-full flex-col">
      {/* The card below carries the name, so the phone header is just the way back. */}
      <PhoneHeader back={{ to: "/roster", label: tenant.site?.name ?? t("Roster") }} />
      <Page className="w-full max-w-[880px]">
        <DesktopBackLink to="/roster">{tenant.site?.name ?? t("Roster")}</DesktopBackLink>

        <Card className="page-list-item-enter mb-4 p-5">
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={tenant.displayName} color={tintFor(tenant.id)} size={56} />
            <div className="min-w-0 flex-1">
              <h1 className="text-title-sm font-heading font-extrabold text-ink md:text-title">{tenant.displayName}</h1>
              <p className="text-label text-muted">
                {where}
                {tenant.preferredName && ` · ${t("legal name {name}", { name: `${tenant.firstName} ${tenant.lastName}` })}`}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <TenantStatusBadge status={tenant.status} needsAttention={tenant.needsAttention && can("roster.archive")} />
                {tenant.highAcuity && <HighAcuityFlag />}
                {tenant.caresId && <span className="rounded-pill bg-subtle2 px-2 py-0.5 text-micro font-bold tabular text-ink">{t("CARES # {id}", { id: tenant.caresId })}</span>}
                {shelter && !tenant.caresId && tenant.status === "active" && (
                  <span className="rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-bold text-status-amberText">{t("No CARES #")}</span>
                )}
                {tenant.status === "active" && tenant.movedIn === false && (
                  <span className="rounded-pill bg-status-amberBg px-2 py-0.5 text-micro font-bold text-status-amberText">{t("Not moved in")}</span>
                )}
                {tenant.status === "active" && tenant.awaySince && (
                  <span className="rounded-pill bg-subtle2 px-2 py-0.5 text-micro font-bold text-ink" title={tenant.awayReason ?? undefined}>{t("Away")}</span>
                )}
              </div>
            </div>
            {/* Equal columns that wrap to whatever is offered, so nothing runs off a phone screen. */}
            <div className="grid w-full auto-cols-fr grid-flow-col gap-2 md:flex md:w-auto">
              {tenant.status === "active" ? (
                <>
                  {can("roster.edit") && !onHold && (
                    <Button variant="secondary" onClick={() => void keep(tenant)} className={actionClass}>
                      <CheckCircle2 className="h-4 w-4 touch:h-5 touch:w-5" /> {t("Still here")}
                    </Button>
                  )}
                  {can("roster.edit") && !tenant.needsAttention && !onHold && (
                    <Button variant="secondary" onClick={() => void sendToReview(tenant)} className={actionClass} aria-label={t("Send to review")}>
                      <ListChecks className="h-4 w-4 touch:h-5 touch:w-5" />
                      {t("Send to review")}
                    </Button>
                  )}
                  {can("roster.archive") && (
                    <Button variant="outlineDanger" onClick={() => setRemoving(true)} className={actionClass}>
                      <RemoveResidentIcon className="h-4 w-4 touch:h-5 touch:w-5" /> {t("Remove")}
                    </Button>
                  )}
                </>
              ) : (
                can("roster.restore") && (
                  <Button onClick={() => void restore(tenant)} className="min-h-[44px] md:h-9 md:min-h-0">
                    <RotateCcw className="h-4 w-4" /> {t("Restore to roster")}
                  </Button>
                )
              )}
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-hairline pt-4 text-label">
            <Stat label={t("Last on a form")} value={tenant.lastActivityAt ? relativeTime(tenant.lastActivityAt) : t("Never")} hint={tenant.lastActivitySource ?? undefined} />
            <Stat label={t("Last confirmed")} value={tenant.lastKeptAt ? relativeTime(tenant.lastKeptAt) : t("Not yet")} />
            <Stat label={t("Quiet for")} value={tenant.status === "active" ? quietFor(tenant.hoursQuiet) : "—"} />
          </dl>
          {tenant.sentToReview && can("roster.archive") && (
            <p className="mt-4 rounded-input bg-status-amberBg px-3 py-2 text-label text-status-amberText">
              {t("Sent back to review. They stay in Review until someone confirms they're still here or removes them.")}
            </p>
          )}
          {tenant.status === "archived" && (
            <p className="mt-4 rounded-input bg-subtle px-3 py-2 text-label text-ink">
              {/* rosterWords is English marked with tKey; archive reasons are the fixed list in RemoveDialog (REASON_WORDS). */}
              {t(rosterWords(caseManagement).off)} {formatDate(tenant.archivedAt)} — {tenant.archiveReason ? t(tenant.archiveReason) : null}
            </p>
          )}
        </Card>

        {profileCard ? (
          <ShelterProfileCard tenant={tenant} />
        ) : clientProfile ? (
          <ClientInfoCard tenant={tenant} withRoster fallback={detailsCard} />
        ) : (
          detailsCard
        )}

        {/* Part of the case management rework: only when it's on for this site (Admin → Settings). */}
        {units && <ResidencyCards tenant={tenant} />}
        {/* A shelter's or supportive Client profile carries the client information inside it. */}
        {caseManagement && !profileCard && !clientProfile && <ClientInfoCard tenant={tenant} />}
        {caseManagement && can("clients.view") && (
          <>
            <DocumentsCard tenant={tenant} />
            <TimelineCard tenant={tenant} />
          </>
        )}

        <div className="grid items-start gap-4 md:grid-cols-2">
          <FormActivityCard tenant={tenant} />
          {(tenant.nameHistory?.length ?? 0) > 0 && (
            <Card className="page-list-item-enter p-5" style={{ animationDelay: "90ms" }}>
              <p className="kicker mb-3 flex items-center gap-1.5"><UserPen className="h-3.5 w-3.5" /> {t("Previous names")}</p>
              <ul className="space-y-3">
                {tenant.nameHistory!.map((n, i) => (
                  <li key={`${n.at}-${i}`} className="text-label">
                    <p className="text-ink"><span className="font-semibold">{n.from}</span> <span className="text-muted">→</span> {n.to}</p>
                    <p className="text-micro text-muted">{t("Changed by {who}", { who: n.by })} · {formatDateTime(n.at)}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="page-list-item-enter p-5" style={{ animationDelay: "105ms" }}>
            <p className="kicker mb-3 flex items-center gap-1.5"><History className="h-3.5 w-3.5" /> {t("History")}</p>
            {tenant.history.length === 0 ? (
              <p className="text-label text-muted">{t("Imported {date}. No changes since.", { date: formatDate(tenant.createdAt) })}</p>
            ) : (
              <ul className="space-y-3">
                {tenant.history.map((h) => (
                  <li key={h.id} className="text-label">
                    <p className="text-ink">{h.summary}</p>
                    <ChangeList event={h} />
                    <p className="text-micro text-muted">{h.actorName} · {formatDateTime(h.createdAt)}</p>
                    <DoneFrom e={h} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </Page>

      <RemoveDialog
        tenant={removing ? tenant : null}
        onCancel={() => setRemoving(false)}
        onConfirm={async (reason, note) => {
          setRemoving(false);
          await remove(tenant, reason, note);
        }}
      />
    </div>
  );
}

/** An entry's link, with Back returning to this resident's profile. */
const withBack = (link: string, tenant: TenantDetail) =>
  `${link}${link.includes("?") ? "&" : "?"}${new URLSearchParams({ back: `/tenants/${tenant.id}`, backLabel: tenant.displayName })}`;

/** How many of the newest show before "Show all". */
const ACTIVITY_SHOWN = 8;

/**
 * Every form that names this person: one chip per form (how many entries, the
 * latest on hover), then the newest entries from all of them, with old-site
 * (Gravity Forms) submissions and check-ins from the activity log mixed in.
 */
function FormActivityCard({ tenant }: { tenant: TenantDetail }) {
  const [all, setAll] = useState(false);
  const summary = tenant.formSummary ?? [];
  const shown = all ? tenant.activities : tenant.activities.slice(0, ACTIVITY_SHOWN);
  return (
    <Card className="page-list-item-enter p-5" style={{ animationDelay: "70ms" }}>
      <p className="kicker mb-3 flex items-center gap-1.5"><ClipboardList className="h-3.5 w-3.5" /> {t("Form activity")}</p>
      {tenant.activities.length === 0 && summary.length === 0 ? (
        <EmptyState title={t("No form activity yet")} hint={t("When a form names this person, it shows here and resets the review clock.")} />
      ) : (
        <>
          {summary.length > 0 && (
            <ul className="mb-4 flex flex-wrap gap-1.5" aria-label={t("Forms about this person")}>
              {summary.map((f) => (
                <li
                  key={f.formId}
                  className="rounded-pill bg-subtle px-2.5 py-1 text-micro"
                  title={
                    f.count === 1
                      ? t("1 entry, latest {when}", { when: formatDateTime(f.lastAt) })
                      : t("{n} entries, latest {when}", { n: f.count, when: formatDateTime(f.lastAt) })
                  }
                >
                  <span className="font-bold text-ink">{f.title}</span> <span className="text-muted">{f.count}</span>
                </li>
              ))}
            </ul>
          )}
          <ul className="space-y-2">
            {shown.map((a) => {
              const text = (
                <>
                  <p className={cn("font-semibold", a.link ? "text-accent group-hover:underline" : "text-ink")}>{a.label ?? a.source}</p>
                  <p className="text-micro text-muted">
                    {formatDateTime(a.occurredAt)}
                    {a.recordedBy ? ` · ${a.recordedBy}` : ""}
                    {a.source === "gravity_forms" ? ` · ${t("old site")}` : ""}
                  </p>
                </>
              );
              return (
                <li key={a.id} className="text-label">
                  {a.link ? (
                    // The entry, with a way back to this profile (lib/backLink.ts).
                    <Link to={withBack(a.link, tenant)} className="group -mx-2 flex items-center gap-2 rounded-input px-2 py-1 hover:bg-rowhover touch:min-h-11">
                      <span className="min-w-0 flex-1">{text}</span>
                      <ChevronRight className="h-4 w-4 flex-none text-muted" />
                    </Link>
                  ) : (
                    text
                  )}
                </li>
              );
            })}
          </ul>
          {tenant.activities.length > ACTIVITY_SHOWN && (
            <Button variant="ghost" size="sm" className="mt-3 -ml-3" onClick={() => setAll((v) => !v)}>
              {all ? t("Show fewer") : t("Show all {n}", { n: tenant.activities.length })}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

/** One line of the read view: the label above, the value (or a quiet "Not set"). */
function Detail({ label, value, className }: { label: string; value: string | null | undefined; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-caption font-semibold text-muted">{label}</dt>
      <dd className={cn("mt-0.5 break-words", value ? "font-semibold text-ink" : "text-muted")}>{value || t("Not set")}</dd>
    </div>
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
