import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, AtSign, Briefcase, Copy, ExternalLink, Eye, Mail, MoreHorizontal, Plus, RotateCcw, Search, Send, Share2, Trash2, User, UserCheck, Users, UsersRound, X } from "lucide-react";
import { GroupChecklist, PositionsDropdown } from "@/components/AccessPickers";
import { useJobTitles, useStaffGroups } from "@/lib/groups";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, SearchInput, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tag, ToneBadge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { CheckboxList } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState, LoadingState } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useSites } from "@/lib/queries";
import type { Site } from "@/lib/types";
import type { CheckItem, DoneField, DoneFieldType } from "@/lib/builder";
import { cn, errorMessage, formatDateTime, relativeTime } from "@/lib/utils";
import { listWords, templateOptions, useEmailTemplates, type TemplateKind } from "@/lib/emailTemplates";

/**
 * Admin → Notification routing: for each form, who's told about what. A form
 * has events (every form has "A new entry"; code forms declare their own, like
 * "Supervisor signature needed"); each route answers one, optionally only at
 * some sites or for some answers, and names the people to tell. Saved per form,
 * outside the form itself (backend/src/services/routing.ts), so changing a list
 * never needs a new version of the form. The MCP has the same (get_routing…).
 */

type Recipient =
  | { kind: "person"; email: string; name?: string; sites?: string[]; details?: boolean }
  | { kind: "role"; role: string; siteOnly?: boolean }
  | { kind: "field"; field: string }
  | { kind: "submitter" }
  /** The employee whose share link the entry came through (a form shared by link). */
  | { kind: "sharer" }
  /** Everyone in a staff group (People & roles → Groups); siteOnly keeps it to the event's site. */
  | { kind: "group"; group: string; siteOnly?: boolean }
  /** Everyone with a position (an exact job title). */
  | { kind: "title"; title: string; siteOnly?: boolean };

interface Rule { field: string; op: string; value?: string | number | boolean }

interface Route {
  id: string;
  name: string;
  event: string;
  enabled: boolean;
  when?: { match: "all" | "any"; rules: Rule[] };
  sites?: string[];
  to: Recipient[];
  /**
   * How much the people on it may change on their Profile, where each route is a
   * notification of its own: "always" (locked), "required" (always in the app;
   * they choose the email) or "prefs" (optional: they choose everything).
   */
  email: "always" | "required" | "prefs";
  /** For required and optional routes: the email for people who haven't chosen. Omitted: their own default. */
  emailDefault?: "daily" | "off";
  /** What people see for it in their settings (default: the name), and a line under it. */
  label?: string;
  description?: string;
  /** Needs attention now: red in the bell, pinned on their list, emailed at once. */
  urgent?: boolean;
  subject?: string;
  /** Replies to its emails go to whoever filed the entry. */
  replyToSubmitter?: boolean;
  /** What the people on it have to do, shown in the email. */
  whatToDo?: string;
  /** Answers shown in the email, to Lantern addresses only (RoutingView.emailFields). */
  fields?: string[];
  /** An organization email template's key: its wording instead of subject and whatToDo. */
  template?: string;
}

interface EmailField { id: string; label: string }

interface RoutingEvent {
  id: string;
  label: string;
  description?: string;
  fields?: { id: string; label: string; choices?: string[] }[];
  people?: { id: string; label: string }[];
}

interface Plan { routeId?: string; routeName?: string; people: { id: string; name: string; email: string }[]; emails: string[]; notes: string[] }

interface LogItem { id: string; at: string; event: string; title?: string; entryId?: string | null; site?: string | null; routes: Plan[]; told: number; emailed: number; failures?: string[]; actor?: string }

interface RoutingView {
  form: { id: string; slug: string; title: string; kind: "basic" | "code"; status: string; url: string };
  /** A code form's tabs: a summary report's button can open one. */
  pages?: { id: string; label: string }[];
  events: RoutingEvent[];
  /** The answers a route's email may show (never residents, names, contact details, signatures, files or paragraphs). */
  emailFields: EmailField[];
  /** A builder form's own email and in-app rules, saved in the form, not moved into routing yet. */
  rulesToMove?: { id: string; name: string; kind: string; enabled: boolean }[];
  roles: { key: string; name: string; everySite: boolean }[];
  routes: Route[];
  revision: number;
  usingDefaults: boolean;
  updatedByName: string | null;
  updatedAt: string | null;
  log: LogItem[];
}

interface FormRow { id: string; slug: string; title: string; kind: "basic" | "code"; status: string; routes: number; enabled: number; usingDefaults: boolean; updatedAt: string | null; updatedByName: string | null }

const OPS: { value: string; label: string; needsValue: boolean }[] = [
  { value: "is", label: "is", needsValue: true },
  { value: "is_not", label: "is not", needsValue: true },
  { value: "contains", label: "includes", needsValue: true },
  { value: "not_contains", label: "doesn't include", needsValue: true },
  { value: "not_empty", label: "is filled in", needsValue: false },
  { value: "empty", label: "is empty", needsValue: false },
  { value: "gt", label: "is more than", needsValue: true },
  { value: "lt", label: "is less than", needsValue: true },
];

// ── The list of forms ────────────────────────────────────────────────────

/** Every form and who it tells: Admin → Notifications → Forms. */
export function RoutingFormsList() {
  const { data, isLoading } = useQuery({ queryKey: ["routing"], queryFn: () => api.get<{ items: FormRow[] }>("/routing") });
  const [q, setQ] = useState("");
  const rows = (data?.items ?? []).filter((f) => !q.trim() || f.title.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a form" wrapperClassName="mb-3 max-w-[360px]" className="!pl-9" />
      {isLoading ? (
        <LoadingState />
      ) : !rows.length ? (
        <EmptyState title="No forms" hint="Forms built here (the form builder or code forms) show up here." />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-hairline">
            {rows.map((f) => (
              <li key={f.id}>
                <Link to={`/admin/notifications/forms/${f.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-rowhover">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-body font-semibold text-ink">{f.title}</span>
                      {f.kind === "code" && <Tag tone="neutral">Code form</Tag>}
                      {f.status === "draft" && <Tag tone="amber">Draft</Tag>}
                    </span>
                    <span className="mt-0.5 block text-label text-muted">
                      {f.routes ? `${f.routes} route${f.routes === 1 ? "" : "s"}${f.enabled < f.routes ? ` (${f.enabled} on)` : ""}` : "Nobody is told"}
                      {f.usingDefaults ? (f.routes ? " · the form's defaults" : "") : f.updatedAt ? ` · changed ${relativeTime(f.updatedAt)}${f.updatedByName ? ` by ${f.updatedByName}` : ""}` : ""}
                    </span>
                  </span>
                  <span className="text-label font-semibold text-accent">Edit</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ── One form's routes ────────────────────────────────────────────────────

export function AdminRoutingForm() {
  const { id = "" } = useParams();
  return <RoutingEditor formId={id} />;
}

/**
 * One form's routes. In Admin (`/admin/notifications/forms/:id`) with a way back to every
 * form; `inForm` is the same editor as the form's own Notifications tab, where
 * the form is already open around it.
 */
export function RoutingEditor({ formId: id, inForm = false, onRulesMoved }: { formId: string; inForm?: boolean; onRulesMoved?: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, refetch } = useQuery({ queryKey: ["routing", id], queryFn: () => api.get<RoutingView>(`/routing/${id}`) });
  const { data: sites } = useSites(true);
  const { data: templates } = useEmailTemplates();
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setRoutes(data.routes);
  }, [data]);

  if (isLoading || !data || !routes) return <LoadingState />;
  const dirty = JSON.stringify(routes) !== JSON.stringify(data.routes);
  const siteList = (sites ?? []).filter((s) => s.active !== false);

  const change = (rid: string, next: Route | null) => setRoutes(next ? routes.map((r) => (r.id === rid ? next : r)) : routes.filter((r) => r.id !== rid));
  const add = (event: RoutingEvent) => {
    const rid = uniqueId(routes.map((r) => r.id), event.id === "entry.created" ? "new-entry" : event.id);
    setRoutes([...routes, { id: rid, name: "New route", event: event.id, enabled: true, to: [], email: "required", ...(templates ? { template: templates.defaults.message } : {}) }]);
  };

  async function save() {
    const empty = routes!.find((r) => !r.to.length);
    if (empty) return toast(`“${empty.name}” tells nobody. Add someone, or remove it.`, "error");
    setBusy(true);
    try {
      await api.put(`/routing/${id}`, { routes, revision: data!.revision });
      toast("Saved. The next entries go to these people.");
      await qc.invalidateQueries({ queryKey: ["routing"] });
      await refetch();
    } catch (e) {
      toast(errorMessage(e, "Couldn't save."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!window.confirm("Throw away this form's routing and go back to what the form ships with?")) return;
    try {
      await api.post(`/routing/${id}/reset`, {});
      toast("Back to the form's defaults.");
      await qc.invalidateQueries({ queryKey: ["routing"] });
      await refetch();
    } catch (e) {
      toast(errorMessage(e, "Couldn't reset."), "error");
    }
  }

  return (
    <Page className="max-w-[920px] pb-24">
      {!inForm && (
        <button type="button" onClick={() => navigate("/admin/notifications")} className="mb-2 inline-flex items-center gap-1 text-label font-semibold text-accent">
          <ArrowLeft className="h-3.5 w-3.5" /> All forms
        </button>
      )}
      <PageHeader
        title={inForm ? "Notifications" : data.form.title}
        subtitle={inForm ? "Who this form tells, and when: by email and in the app. Only Admins can see or change this." : "Who this form tells, and when."}
        actions={
          <div className="flex gap-2">
            {!inForm && <Button variant="secondary" onClick={() => window.open(data.form.url, "_blank")}><ExternalLink className="h-4 w-4" /> Open form</Button>}
            <Button onClick={save} disabled={!dirty || busy}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        }
      />

      <Card className="mb-5 p-4 text-label text-muted">
        {data.usingDefaults ? (
          <p>{routes.length ? <>These are the routes <b className="text-ink">{data.form.title}</b> ships with. Change anything and save to make them this form's own.</> : <>Nobody is told about this form yet. Add a route under an event below.</>}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1">Changed {data.updatedAt ? relativeTime(data.updatedAt) : ""}{data.updatedByName ? ` by ${data.updatedByName}` : ""}.</p>
            <Button variant="ghost" size="sm" onClick={reset}><RotateCcw className="h-3.5 w-3.5" /> Back to the form's defaults</Button>
          </div>
        )}
        <p className="mt-1.5">
          People with an account are told in the app and by email; anyone else gets the email. Each email says what to do and can show the answers you choose, to Lantern addresses only:
          residents, names, contact details, signatures and files never go in an email. Nobody is told twice about one event.
        </p>
      </Card>

      {inForm && <NotificationsSummary formId={id} routes={data.routes} />}

      {(data.rulesToMove?.length ?? 0) > 0 && <MoveRules formId={id} rules={data.rulesToMove!} unsaved={dirty} onMoved={() => { void refetch(); onRulesMoved?.(); }} />}

      {data.events.map((ev) => {
        const mine = routes.filter((r) => r.event === ev.id);
        return (
          <section key={ev.id} className="mb-6">
            <div className="mb-2 flex items-end gap-3 px-1">
              <div className="min-w-0 flex-1">
                <p className="font-heading text-body-lg font-extrabold text-ink">{ev.label}</p>
                {ev.description && <p className="text-label text-muted">{ev.description}</p>}
              </div>
              <Button variant="secondary" size="sm" onClick={() => add(ev)}><Plus className="h-4 w-4" /> Add a route</Button>
            </div>
            {mine.length ? (
              <div className="space-y-3">
                {mine.map((r) => (
                  <RouteCard
                    key={r.id}
                    route={r}
                    event={ev}
                    roles={data.roles}
                    sites={siteList}
                    formId={id}
                    emailFields={data.emailFields}
                    onChange={(next) => change(r.id, next)}
                    onDuplicate={() => setRoutes([...routes, { ...structuredClone(r), id: uniqueId(routes.map((x) => x.id), r.id), name: `${r.name} (copy)` }])}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-card border border-dashed border-hairline px-4 py-3 text-label text-muted">Nobody is told.</p>
            )}
          </section>
        );
      })}

      {data.form.kind === "basic" && <FollowUpSection formId={id} roles={data.roles} sites={siteList} fields={data.events.find((e) => e.id === "entry.created")?.fields ?? []} />}

      <ReportsSection formId={id} emailFields={data.emailFields} roles={data.roles} sites={siteList} pages={data.pages ?? []} />

      <RecentSends items={data.log} />

      <SentEmails formId={id} />

      {dirty && (
        <div className="sticky bottom-0 z-10 -mx-4 mt-5 flex items-center justify-between gap-3 border-t border-hairline bg-surface px-4 py-3 md:-mx-7 md:px-7">
          <span className="text-body font-semibold text-ink">Unsaved changes</span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setRoutes(data.routes)} disabled={busy}>Undo</Button>
            <Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </div>
      )}
    </Page>
  );
}

function uniqueId(taken: string[], base: string) {
  const b = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "route";
  let out = b;
  for (let n = 2; taken.includes(out); n++) out = `${b}-${n}`;
  return out;
}

// ── A route ──────────────────────────────────────────────────────────────

function RouteCard({ route, event, roles, sites, formId, emailFields, onChange, onDuplicate }: {
  route: Route;
  event: RoutingEvent;
  roles: RoutingView["roles"];
  sites: Site[];
  formId: string;
  emailFields: EmailField[];
  onChange: (r: Route | null) => void;
  onDuplicate: () => void;
}) {
  const [picking, setPicking] = useState<null | "sites" | "person" | "role" | "group" | "title">(null);
  const set = (patch: Partial<Route>) => onChange({ ...route, ...patch });
  const siteName = (code: string) => sites.find((s) => s.code === code)?.name ?? code;
  const { data: templates } = useEmailTemplates();
  // What the route's template already shows isn't offered again under its answers.
  const shownByTemplate = new Set(templates?.templates.find((t) => t.key === route.template)?.details ?? []);
  const rules = route.when?.rules ?? [];
  const setRules = (next: Rule[]) => set({ when: next.length ? { match: route.when?.match ?? "all", rules: next } : undefined });
  const fields = [...(event.fields ?? []), { id: "site", label: "Site (code)", choices: sites.map((s) => s.code) }];

  return (
    <Card className={cn("p-0", !route.enabled && "opacity-70")}>
      <div className="flex items-center gap-3 border-b border-hairline px-4 py-3 md:px-5">
        <Switch checked={route.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label={route.enabled ? "Turn this route off" : "Turn this route on"} />
        <input value={route.name} onChange={(e) => set({ name: e.target.value })} aria-label="Route name" className="min-w-0 flex-1 bg-transparent font-heading text-body-lg font-extrabold text-ink outline-none focus:underline" />
        {route.urgent && <Tag tone="red">Urgent</Tag>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onDuplicate}><Copy className="h-4 w-4" /> Duplicate</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange(null)} className="text-status-redText"><Trash2 className="h-4 w-4" /> Remove route</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid gap-4 px-4 py-4 md:px-5">
        <Row label="At">
          <div className="flex flex-wrap items-center gap-1.5">
            {route.sites?.length ? route.sites.map((c) => <Pill key={c} onRemove={() => set({ sites: route.sites!.filter((x) => x !== c) })}>{siteName(c)}</Pill>) : <span className="text-body text-ink">Every site</span>}
            <Button variant="ghost" size="sm" onClick={() => setPicking("sites")}>Choose sites</Button>
          </div>
        </Row>

        <Row label="Only when">
          <div className="space-y-2">
            {rules.length > 1 && (
              <Select value={route.when?.match ?? "all"} onChange={(e) => set({ when: { match: e.target.value as "all" | "any", rules } })} className="w-auto" aria-label="Match">
                <option value="all">All of these are true</option>
                <option value="any">Any of these is true</option>
              </Select>
            )}
            {rules.map((rule, i) => {
              const f = fields.find((x) => x.id === rule.field);
              const op = OPS.find((o) => o.value === rule.op);
              const put = (patch: Partial<Rule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
              return (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  {fields.length > 1 || !event.fields ? (
                    <Select value={rule.field} onChange={(e) => put({ field: e.target.value, value: "" })} className="w-48" aria-label="Value to test">
                      {fields.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                      {!f && <option value={rule.field}>{rule.field}</option>}
                    </Select>
                  ) : null}
                  {!event.fields && rule.field !== "site" && (
                    <Input value={rule.field} onChange={(e) => put({ field: e.target.value })} placeholder="value name" className="w-40" aria-label="Value name" />
                  )}
                  <Select value={rule.op} onChange={(e) => put({ op: e.target.value })} className="w-40" aria-label="Test">
                    {OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                  {op?.needsValue !== false && (f?.choices?.length ? (
                    <Select value={String(rule.value ?? "")} onChange={(e) => put({ value: e.target.value })} className="w-56" aria-label="Value" placeholder="Choose…">
                      {f.choices.map((c) => <option key={c} value={c}>{rule.field === "site" ? siteName(c) : c}</option>)}
                    </Select>
                  ) : (
                    <Input value={String(rule.value ?? "")} onChange={(e) => put({ value: e.target.value })} className="w-48" aria-label="Value" />
                  ))}
                  <Button variant="ghost" size="icon" aria-label="Remove condition" onClick={() => setRules(rules.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
                </div>
              );
            })}
            <Button variant="ghost" size="sm" onClick={() => setRules([...rules, { field: fields[0].id, op: "is", value: "" }])}>
              <Plus className="h-3.5 w-3.5" /> {rules.length ? "Another condition" : "Add a condition"}
            </Button>
            {!rules.length && <span className="ml-1 text-label text-muted">Always, for every {event.label.toLowerCase().replace(/^(a|an|the) /, "")}.</span>}
          </div>
        </Row>

        <Row label="Tell">
          <div>
            {route.to.length ? (
              <ul className="divide-y divide-hairline rounded-input border border-hairline">
                {route.to.map((t, i) => (
                  <RecipientRow key={i} r={t} event={event} roles={roles} siteName={siteName} onChange={(next) => set({ to: next ? route.to.map((x, j) => (j === i ? next : x)) : route.to.filter((_, j) => j !== i) })} />
                ))}
              </ul>
            ) : (
              <p className="text-label font-semibold text-status-amberText">Nobody yet.</p>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="mt-1.5"><Plus className="h-3.5 w-3.5" /> Add people</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => setPicking("person")}><User className="h-4 w-4" /> Someone by name or email</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPicking("role")}><Users className="h-4 w-4" /> Everyone with a role</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPicking("group")}><UsersRound className="h-4 w-4" /> Everyone in a group</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPicking("title")}><Briefcase className="h-4 w-4" /> Everyone with a position</DropdownMenuItem>
                {(event.people ?? []).map((p) => (
                  <DropdownMenuItem key={p.id} disabled={route.to.some((t) => t.kind === "field" && t.field === p.id)} onSelect={() => set({ to: [...route.to, { kind: "field", field: p.id }] })}>
                    <AtSign className="h-4 w-4" /> {p.label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem disabled={route.to.some((t) => t.kind === "submitter")} onSelect={() => set({ to: [...route.to, { kind: "submitter" }] })}>
                  <UserCheck className="h-4 w-4" /> The person who filed it
                </DropdownMenuItem>
                <DropdownMenuItem disabled={route.to.some((t) => t.kind === "sharer")} onSelect={() => set({ to: [...route.to, { kind: "sharer" }] })}>
                  <Share2 className="h-4 w-4" /> Whoever shared the link
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Row>

        <Row label="Their settings">
          <div className="space-y-2">
            <Select value={route.email} onChange={(e) => set({ email: e.target.value as Route["email"], ...(e.target.value === "always" ? { emailDefault: undefined } : {}) })} className="max-w-[460px]" aria-label="What people can change">
              <option value="required">Required: they choose the email</option>
              <option value="prefs">Optional: they choose everything</option>
              <option value="always">Locked: nobody can change it</option>
            </Select>
            {route.email !== "always" && (
              <Select value={route.emailDefault ?? ""} onChange={(e) => set({ emailDefault: (e.target.value || undefined) as Route["emailDefault"] })} className="max-w-[460px]" aria-label="Email for people who haven't chosen">
                <option value="">Email: as each person's default says</option>
                <option value="daily">Email: in their daily summary</option>
                <option value="off">Email: not until they turn it on</option>
              </Select>
            )}
            <div className="grid max-w-[460px] gap-2">
              <Input value={route.label ?? ""} onChange={(e) => set({ label: e.target.value || undefined })} placeholder={`Called in their settings: ${route.name || "the route's name"}`} aria-label="What people see it called" maxLength={120} />
              <Input value={route.description ?? ""} onChange={(e) => set({ description: e.target.value || undefined })} placeholder="A line on what it's for (optional)" aria-label="What it's for" maxLength={300} />
            </div>
            <p className="text-caption text-muted">
              Everyone on this route sees it on their Profile → Notifications{route.label || route.name ? ` as “${route.label || route.name}”` : ""}, and{" "}
              {route.email === "always"
                ? "gets it in the app and by email at once, and can't change it. Keep Locked for what everyone must see straight away."
                : route.email === "required"
                  ? "always gets it in the app, and picks whether it's emailed as it arrives, in their daily summary, or not at all. The email choice above is what they get until they pick."
                  : "picks how they get it (in the app, by email as it arrives or in their summary) or turns it off. The email choice above is what they get until they pick."}{" "}
              Addresses without an account are always emailed.
            </p>
          </div>
        </Row>

        <Row label="Priority">
          <label className="flex items-start gap-2 pt-1 text-label text-ink">
            <Switch checked={route.urgent ?? false} onCheckedChange={(v) => set({ urgent: v || undefined })} className="mt-0.5" aria-label="Urgent" />
            <span>
              Urgent
              <span className="block text-caption text-muted">
                For what can't wait, like an incident. It's red in their bell and stays at the top of their notifications until read, and it's emailed straight away even to people who get a daily summary. Keep it for the few that need it, or people stop noticing.
              </span>
            </span>
          </label>
        </Row>

        <Wording kind="message" value={route.template} onChange={(template) => set({ template })} emailFields={emailFields} />

        {!route.template && (
          <Row label="Subject">
            <Input value={route.subject ?? ""} onChange={(e) => set({ subject: e.target.value || undefined })} placeholder="The form's own subject" className="max-w-[420px]" aria-label="Subject" />
            <p className="mt-1 text-caption text-muted">
              Optional. Can use {"{form}"}, {"{site}"}, {"{title}"} and {"{date}"}, and an answer that can go in an email by its id, like {"{employee_name}"}. Never put a resident's name here: it's the email subject.
            </p>
          </Row>
        )}

        <Row label="Replies">
          <label className="flex items-start gap-2 pt-1 text-label text-ink">
            <Switch checked={route.replyToSubmitter ?? false} onCheckedChange={(v) => set({ replyToSubmitter: v || undefined })} className="mt-0.5" aria-label="Replies go to whoever filed it" />
            <span>
              Replies go to whoever filed it
              <span className="block text-caption text-muted">For emails to outside addresses, like a partner's helpdesk: when they answer, it goes to the person who filled in the form.</span>
            </span>
          </label>
        </Row>

        <EmailParts
          whatToDo={route.whatToDo}
          fields={route.fields?.filter((f) => !shownByTemplate.has(f))}
          emailFields={emailFields.filter((f) => !shownByTemplate.has(f.id))}
          showWhatToDo={!route.template}
          answersLabel={route.template ? "More answers in the email" : undefined}
          onChange={(patch) => set(patch)}
          preview={() => api.post<EmailPreview>(`/routing/${formId}/email-preview`, { route: { ...route, name: route.name || "Route" } })}
        />

        <WhoGetsIt route={route} sites={sites} formId={formId} />
      </div>

      <SitesDialog open={picking === "sites"} sites={sites} value={route.sites ?? []} onClose={() => setPicking(null)} onSave={(v) => set({ sites: v.length ? v : undefined })} title="Only events at these sites" hint="Leave all unticked for every site." />
      <PersonDialog open={picking === "person"} sites={sites} taken={route.to} onClose={() => setPicking(null)} onAdd={(r) => set({ to: [...route.to, r] })} />
      <RoleDialog open={picking === "role"} roles={roles} onClose={() => setPicking(null)} onAdd={(r) => set({ to: [...route.to, r] })} />
      {picking === "group" && <TeamDialog taken={route.to} onClose={() => setPicking(null)} onAdd={(rs) => set({ to: [...route.to, ...rs] })} />}
      {picking === "title" && <PositionDialog taken={route.to} onClose={() => setPicking(null)} onAdd={(rs) => set({ to: [...route.to, ...rs] })} />}
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 md:grid-cols-[110px_1fr] md:gap-4">
      <p className="pt-1.5 text-caption font-bold uppercase tracking-wide text-muted">{label}</p>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Pill({ children, onRemove }: { children: React.ReactNode; onRemove?: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-pill bg-navsel px-2.5 py-0.5 text-label font-semibold text-ink">
      {children}
      {onRemove && <button type="button" onClick={onRemove} aria-label="Remove" className="text-muted hover:text-ink"><X className="h-3 w-3" /></button>}
    </span>
  );
}

/** The account behind an address on a route, as it is now (null: no account, so email only). */
interface Account { id: string; name: string; status: string; avatarColor: string | null }

// Every person row on the page asks at once; one request answers them all.
let waiting: { email: string; resolve: (a: Account | null) => void; reject: (e: unknown) => void }[] = [];
let flush: ReturnType<typeof setTimeout> | null = null;
function fetchAccount(email: string): Promise<Account | null> {
  return new Promise((resolve, reject) => {
    waiting.push({ email, resolve, reject });
    flush ??= setTimeout(async () => {
      const batch = waiting;
      waiting = [];
      flush = null;
      try {
        const found = await api.post<Record<string, Account>>("/routing/accounts", { emails: [...new Set(batch.map((b) => b.email))] });
        for (const b of batch) b.resolve(found[b.email] ?? null);
      } catch (e) {
        for (const b of batch) b.reject(e);
      }
    }, 20);
  });
}
function useAccount(email: string | undefined) {
  return useQuery({ queryKey: ["routing-account", email], queryFn: () => fetchAccount(email!), enabled: Boolean(email), staleTime: 60_000 });
}

/** Signed in, not yet, gone, or no account at all: said next to the person's name. */
function AccountBadge({ acct, known }: { acct: Account | null | undefined; known: boolean }) {
  if (!known) return null;
  if (!acct) return <ToneBadge tone="neutral" dot={false}>No account</ToneBadge>;
  if (acct.status === "invited" || acct.status === "requested") return <ToneBadge tone="amber">Pending</ToneBadge>;
  if (acct.status !== "active") return <ToneBadge tone="red" dot={false}>Deactivated</ToneBadge>;
  return null;
}

function RecipientRow({ r, event, roles, siteName, onChange }: { r: Recipient; event: RoutingEvent; roles: RoutingView["roles"]; siteName: (c: string) => string; onChange: (r: Recipient | null) => void }) {
  const { data: groups } = useStaffGroups(r.kind === "group");
  const { data: titles } = useJobTitles(r.kind === "group");
  const { data: acct, isSuccess: known } = useAccount(r.kind === "person" ? r.email.toLowerCase() : undefined);
  let icon = <User className="h-4 w-4" />;
  let title = "";
  let sub = "";
  if (r.kind === "person") {
    // A signed-in account's own name; until they sign in, the name saved on the route.
    title = (acct?.status === "active" ? acct.name : r.name || acct?.name) || r.email;
    const state = !known ? null : !acct ? (r.details ? "outside address: gets the details" : "no account: email with a link only") : acct.status === "invited" || acct.status === "requested" ? "hasn't signed in yet" : acct.status !== "active" ? "account deactivated" : null;
    sub = [title !== r.email ? r.email : null, r.sites?.length ? `only for ${r.sites.map(siteName).join(", ")}` : null, state].filter(Boolean).join(" · ");
  } else if (r.kind === "role") {
    icon = <Users className="h-4 w-4" />;
    const role = roles.find((x) => x.key === r.role);
    title = `Every ${role?.name ?? r.role}`;
    sub = role?.everySite ? "They work at every site" : r.siteOnly === false ? "At every site" : "At the event's site";
  } else if (r.kind === "group") {
    icon = <UsersRound className="h-4 w-4" />;
    const g = groups?.find((x) => x.id === r.group);
    const positions = (titles ?? []).filter((t) => t.groupIds.includes(r.group)).map((t) => t.title);
    title = `Everyone in ${g?.name ?? "a deleted group"}`;
    sub = [g ? `${g.members.length} ${g.members.length === 1 ? "person" : "people"}` : null, positions.slice(0, 3).join(", ") + (positions.length > 3 ? `, +${positions.length - 3}` : "")].filter(Boolean).join(" · ");
  } else if (r.kind === "title") {
    icon = <Briefcase className="h-4 w-4" />;
    title = `Every ${r.title}`;
    sub = "Everyone with this job title";
  } else if (r.kind === "field") {
    icon = <AtSign className="h-4 w-4" />;
    title = event.people?.find((p) => p.id === r.field)?.label ?? r.field;
    sub = "Named on the form";
  } else if (r.kind === "sharer") {
    icon = <Share2 className="h-4 w-4" />;
    title = "Whoever shared the link";
    sub = "The employee whose link it came through, on a form shared by link";
  } else {
    icon = <UserCheck className="h-4 w-4" />;
    title = "The person who filed it";
  }
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      {r.kind === "person" ? (
        <Avatar name={title} color={acct?.avatarColor} size={28} className={cn(known && acct?.status !== "active" && "opacity-70")} />
      ) : (
        <span className="grid h-7 w-7 place-items-center rounded-full bg-navsel text-accent">{icon}</span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-body font-semibold text-ink">{title}</span>
          {r.kind === "person" && <AccountBadge acct={acct} known={known} />}
        </span>
        {sub && <span className="block truncate text-caption text-muted">{sub}</span>}
      </span>
      {r.kind === "role" && !roles.find((x) => x.key === r.role)?.everySite && (
        <Select value={r.siteOnly === false ? "all" : "site"} onChange={(e) => onChange({ ...r, siteOnly: e.target.value === "site" ? undefined : false })} className="w-40" aria-label="Where">
          <option value="site">At the event's site</option>
          <option value="all">At every site</option>
        </Select>
      )}
      {r.kind === "person" && known && !acct && (
        <Select value={r.details ? "details" : "link"} onChange={(e) => onChange({ ...r, details: e.target.value === "details" || undefined })} className="w-44" aria-label="What they get">
          <option value="link">A link only</option>
          <option value="details">The details too</option>
        </Select>
      )}
      {(r.kind === "group" || r.kind === "title") && (
        <Select value={r.siteOnly ? "site" : "all"} onChange={(e) => onChange({ ...r, siteOnly: e.target.value === "site" || undefined })} className="w-44" aria-label="Where">
          <option value="all">Wherever they work</option>
          <option value="site">At the event's site</option>
        </Select>
      )}
      <Button variant="ghost" size="icon" aria-label={`Remove ${title}`} onClick={() => onChange(null)}><X className="h-4 w-4" /></Button>
    </li>
  );
}

/** Who the route would tell at a site, from the people saved on it now (unsaved changes included). */
function WhoGetsIt({ route, sites, formId }: { route: Route; sites: Site[]; formId: string }) {
  const [site, setSite] = useState(route.sites?.[0] ?? "");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(route.to) + JSON.stringify(route.sites ?? []);
  useEffect(() => setPlan(null), [key, site]);

  async function check() {
    setBusy(true);
    setErr(null);
    try {
      setPlan(await api.post<Plan>(`/routing/${formId}/preview`, { route: { ...route, name: route.name || "Route" }, site: site || undefined }));
    } catch (e) {
      setErr(errorMessage(e, "Couldn't check."));
    } finally {
      setBusy(false);
    }
  }
  const placeholders = route.to.filter((t) => t.kind === "field" || t.kind === "submitter" || t.kind === "sharer").length;
  return (
    <div className="rounded-input bg-subtle px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label font-semibold text-ink">Who'd be told for an event at</span>
        <Select value={site} onChange={(e) => setSite(e.target.value)} className="w-56" aria-label="Site">
          <option value="">No site</option>
          {sites.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </Select>
        <Button variant="secondary" size="sm" onClick={check} disabled={busy || !route.to.length}><Search className="h-3.5 w-3.5" /> {busy ? "Checking…" : "Check"}</Button>
      </div>
      {err && <p className="mt-2 text-label text-status-redText">{err}</p>}
      {plan && (
        <div className="mt-2 text-label text-ink">
          {plan.people.length + plan.emails.length ? (
            <p>
              {plan.people.map((p) => p.name).join(", ")}
              {plan.emails.length ? `${plan.people.length ? "; " : ""}by email only: ${plan.emails.join(", ")}` : ""}
            </p>
          ) : (
            <p className="text-muted">Nobody listed here{placeholders ? " (besides the people named on each entry)" : ""}.</p>
          )}
          {placeholders > 0 && <p className="mt-0.5 text-muted">Plus whoever each entry names{route.to.some((t) => t.kind === "submitter") ? " and whoever filed it" : ""}{route.to.some((t) => t.kind === "sharer") ? " and whoever shared the link" : ""}.</p>}
          {plan.notes.filter((n) => !/^Nobody in|Nobody filed/.test(n)).map((n) => <p key={n} className="mt-0.5 text-status-amberText">{n}</p>)}
        </div>
      )}
    </div>
  );
}

// ── Pickers ──────────────────────────────────────────────────────────────

function SitesDialog({ open, sites, value, title, hint, onClose, onSave }: { open: boolean; sites: Site[]; value: string[]; title: string; hint: string; onClose: () => void; onSave: (v: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>(value);
  useEffect(() => {
    if (open) setPicked(value);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader title={title} subtitle={hint} />
        <DialogBody>
          <CheckboxList options={sites.map((s) => ({ value: s.code, label: s.name }))} value={picked} onChange={setPicked} className="max-h-[50vh] overflow-y-auto" />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setPicked([])}>Every site</Button>
          <Button onClick={() => { onSave(picked); onClose(); }}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface Person { id: string; name: string; email: string; roleName: string; status: string; avatarColor: string | null }

function PersonDialog({ open, sites, taken, onClose, onAdd }: { open: boolean; sites: Site[]; taken: Recipient[]; onClose: () => void; onAdd: (r: Recipient) => void }) {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState<string[]>([]);
  const [showSites, setShowSites] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (open) { setQ(""); setOnly([]); setShowSites(false); }
  }, [open]);
  const { data } = useQuery({ queryKey: ["routing-people", search], queryFn: () => api.get<Person[]>(`/routing/people?q=${encodeURIComponent(search)}`), enabled: open });
  const has = (email: string) => taken.some((t) => t.kind === "person" && t.email.toLowerCase() === email.toLowerCase());
  const typed = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q.trim()) ? q.trim().toLowerCase() : "";
  const pick = (email: string, name?: string) => {
    onAdd({ kind: "person", email: email.toLowerCase(), ...(name ? { name } : {}), ...(only.length ? { sites: only } : {}) });
    onClose();
  };
  const people = useMemo(() => data ?? [], [data]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader title="Add someone" subtitle="Staff with an account are told in the app and by email. Anyone else gets an email with a link." />
        <DialogBody>
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff, or type an email address" className="!pl-9" autoFocus />
          <button type="button" onClick={() => setShowSites(!showSites)} className="mt-2 text-label font-semibold text-accent">
            {only.length ? `Only for events at ${only.length} site${only.length === 1 ? "" : "s"}` : "Every site"} · change
          </button>
          {showSites && <CheckboxList options={sites.map((s) => ({ value: s.code, label: s.name }))} value={only} onChange={setOnly} className="mt-2 max-h-[180px] overflow-y-auto" />}
          {typed && !has(typed) && !people.some((p) => p.email.toLowerCase() === typed) && (
            <Button variant="secondary" className="mt-2 w-full" onClick={() => pick(typed)}><Plus className="h-4 w-4" /> Add {typed}</Button>
          )}
          <ul className="mt-2 max-h-[40vh] divide-y divide-hairline overflow-y-auto">
            {people.map((p) => (
              <li key={p.id}>
                <button type="button" disabled={has(p.email)} onClick={() => pick(p.email, p.name)} className="flex w-full items-center gap-3 py-2 text-left hover:bg-rowhover disabled:opacity-50">
                  <Avatar name={p.name} color={p.avatarColor} size={30} className={cn(p.status !== "active" && "opacity-70")} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-body font-semibold text-ink">{p.name}</span>
                      {p.status !== "active" && <ToneBadge tone="amber">Pending</ToneBadge>}
                    </span>
                    <span className="block truncate text-caption text-muted">{p.roleName} · {p.email}{p.status !== "active" ? " · hasn't signed in yet" : ""}</span>
                  </span>
                  {has(p.email) ? <span className="text-caption text-muted">Added</span> : <Plus className="h-4 w-4 text-muted" />}
                </button>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({ open, roles, onClose, onAdd }: { open: boolean; roles: RoutingView["roles"]; onClose: () => void; onAdd: (r: Recipient) => void }) {
  const [role, setRole] = useState(roles.find((r) => r.key === "site_manager")?.key ?? roles[0]?.key ?? "");
  const [where, setWhere] = useState<"site" | "all">("site");
  const def = roles.find((r) => r.key === role);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader title="Everyone with a role" subtitle="Whoever holds the role when it's sent, so the list keeps itself up to date." />
        <DialogBody className="space-y-3">
          <Field label="Role">
            <Select value={role} onChange={(e) => setRole(e.target.value)} options={roles.map((r) => ({ value: r.key, label: r.name }))} />
          </Field>
          {def && !def.everySite && (
            <Field label="Where">
              <Select value={where} onChange={(e) => setWhere(e.target.value as "site" | "all")}>
                <option value="site">Only at the event's site</option>
                <option value="all">At every site</option>
              </Select>
            </Field>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { onAdd({ kind: "role", role, ...(where === "all" && !def?.everySite ? { siteOnly: false } : {}) }); onClose(); }}>Add</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Everyone in some staff groups: each group is a recipient, kept up to date as people join or leave it. */
function TeamDialog({ taken, onClose, onAdd }: { taken: Recipient[]; onClose: () => void; onAdd: (r: Recipient[]) => void }) {
  const { data: groups } = useStaffGroups();
  const { data: titles } = useJobTitles();
  const have = new Set(taken.flatMap((t) => (t.kind === "group" ? [t.group] : [])));
  const [picked, setPicked] = useState<string[]>([]);
  const [where, setWhere] = useState<"all" | "site">("all");
  const left = (groups ?? []).filter((g) => !have.has(g.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[min(640px,calc(100vw-2rem))]">
        <DialogHeader title="Everyone in a group" subtitle="Whoever is in the group when it's sent, from their job title or added by hand." />
        <DialogBody className="max-h-[65vh] space-y-3 overflow-y-auto">
          {left.length ? (
            <GroupChecklist groups={left} titles={titles ?? []} value={picked} onChange={setPicked} />
          ) : (
            <p className="text-label text-muted">{groups?.length ? "Every group is on this route already." : "No groups yet. Add them in People & roles → Groups."}</p>
          )}
          <Field label="Where">
            <Select value={where} onChange={(e) => setWhere(e.target.value as "all" | "site")}>
              <option value="all">Wherever they work</option>
              <option value="site">Only those at the event's site</option>
            </Select>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!picked.length} onClick={() => { onAdd(picked.map((group) => ({ kind: "group", group, ...(where === "site" ? { siteOnly: true } : {}) }))); onClose(); }}>Add</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Everyone with some positions (exact job titles), sorted under the groups they're in. */
function PositionDialog({ taken, onClose, onAdd }: { taken: Recipient[]; onClose: () => void; onAdd: (r: Recipient[]) => void }) {
  const { data: groups } = useStaffGroups();
  const { data: titles } = useJobTitles();
  const have = new Set(taken.flatMap((t) => (t.kind === "title" ? [t.title.toLowerCase()] : [])));
  const [picked, setPicked] = useState<string[]>([]);
  const [where, setWhere] = useState<"all" | "site">("all");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[min(640px,calc(100vw-2rem))]">
        <DialogHeader title="Everyone with a position" subtitle="Whoever has that exact job title when it's sent." />
        <DialogBody className="max-h-[65vh] space-y-3 overflow-y-auto">
          <PositionsDropdown groups={groups ?? []} titles={(titles ?? []).filter((t) => !have.has(t.title.toLowerCase()))} value={picked} onChange={setPicked} />
          <Field label="Where">
            <Select value={where} onChange={(e) => setWhere(e.target.value as "all" | "site")}>
              <option value="all">Wherever they work</option>
              <option value="site">Only those at the event's site</option>
            </Select>
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!picked.length} onClick={() => { onAdd(picked.map((title) => ({ kind: "title", title, ...(where === "site" ? { siteOnly: true } : {}) }))); onClose(); }}>Add</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── At a glance ──────────────────────────────────────────────────────────

/** One line for each part of the form's notifications, at the top of its Notifications tab. */
function NotificationsSummary({ formId, routes }: { formId: string; routes: Route[] }) {
  const { data: follow } = useQuery({ queryKey: ["routing", formId, "follow-up"], queryFn: () => api.get<{ enabled: boolean; open?: number }>(`/routing/${formId}/follow-up`), retry: false });
  const { data: reports } = useQuery({ queryKey: ["routing", formId, "reports"], queryFn: () => api.get<{ reports: { name: string; enabled: boolean; day: number; hour: number }[] }>(`/routing/${formId}/reports`) });
  const { data: emails } = useQuery({ queryKey: ["routing", formId, "emails"], queryFn: () => api.get<{ items: { createdAt: string; status: string }[] }>(`/routing/${formId}/emails?limit=50`) });
  const live = routes.filter((r) => r.enabled);
  const urgent = live.filter((r) => r.urgent).length;
  const scheduled = (reports?.reports ?? []).filter((r) => r.enabled);
  const last = emails?.items[0];
  const parts = [
    live.length ? `${live.length} route${live.length === 1 ? " tells" : "s tell"} people${urgent ? ` (${urgent} urgent)` : ""}` : "Nobody is told yet",
    follow ? (follow.enabled ? `Follow-up on${typeof follow.open === "number" ? `, ${follow.open} open` : ""}` : "No follow-up") : null,
    scheduled.length ? `${scheduled.length} summary report${scheduled.length === 1 ? "" : "s"}` : "No summary report",
    last ? `Last email ${relativeTime(last.createdAt)}${last.status !== "sent" ? ` (${last.status})` : ""}` : "No emails yet",
  ].filter(Boolean);
  return (
    <div className="mb-5 flex flex-wrap gap-2" aria-label="At a glance">
      {parts.map((p) => <span key={p} className="rounded-pill bg-subtle px-3 py-1 text-label font-semibold text-ink">{p}</span>)}
    </div>
  );
}

/**
 * A builder form's own email and in-app rules (from before routing) moved in
 * here, so who's told is in one place. Shows what would change first.
 */
function MoveRules({ formId, rules, unsaved, onMoved }: { formId: string; rules: { id: string; name: string; kind: string; enabled: boolean }[]; unsaved: boolean; onMoved: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [preview, setPreview] = useState<{ routes: { name: string }[]; notes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  async function look() {
    try {
      setPreview(await api.post(`/routing/${formId}/convert-rules`, { dryRun: true }));
    } catch (e) {
      toast(errorMessage(e, "Couldn't look at the rules."), "error");
    }
  }
  async function move() {
    setBusy(true);
    try {
      const out = await api.post<{ converted: number }>(`/routing/${formId}/convert-rules`, {});
      await qc.invalidateQueries({ queryKey: ["routing"] });
      toast(`Moved ${out.converted} rule${out.converted === 1 ? "" : "s"} into routing.`);
      setPreview(null);
      onMoved();
    } catch (e) {
      toast(errorMessage(e, "Couldn't move them."), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mb-5 border-status-amberText/40 p-4">
      <p className="text-body font-semibold text-ink">
        This form also has {rules.length} notification rule{rules.length === 1 ? "" : "s"} saved in the form
      </p>
      <p className="mt-0.5 text-label text-muted">
        {rules.map((r) => `${r.name}${r.enabled ? "" : " (off)"}`).join(", ")}. Move {rules.length === 1 ? "it here as a route" : "them here as routes"} so everything about who's told is in one place, with the same people, conditions, subject, What to do and answers.
      </p>
      {preview && (
        <div className="mt-3 space-y-1 rounded-input bg-subtle px-3 py-2 text-label">
          <p className="font-semibold text-ink">They'd become: {preview.routes.map((r) => r.name).join(", ") || "nothing"}</p>
          {preview.notes.map((n, i) => <p key={i} className="text-status-amberText">{n}</p>)}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!preview && <Button size="sm" variant="secondary" onClick={() => void look()}>See what would change</Button>}
        {preview && <Button size="sm" onClick={() => void move()} disabled={busy || unsaved || !preview.routes.length}>{busy ? "Moving…" : "Move them into routing"}</Button>}
        {preview && unsaved && <span className="text-label text-muted">Save your changes to the routes first.</span>}
      </div>
    </Card>
  );
}

// ── What the email says ──────────────────────────────────────────────────

interface EmailPreview { subject: string; from: string; inside: string; outside: string }

/**
 * Which words an email uses: one of the organization's templates (Admin →
 * Notifications → Templates, Super Admins), or this route's or report's own.
 */
function Wording({ kind, value, onChange, emailFields }: { kind: TemplateKind; value?: string; onChange: (key: string | undefined) => void; emailFields: EmailField[] }) {
  const { data } = useEmailTemplates();
  const options = templateOptions(data, kind, value);
  const t = options.find((x) => x.key === value);
  const detailLabel = (id: string) => data?.details.find((d) => d.id === id)?.label ?? emailFields.find((f) => f.id === id)?.label ?? id;
  return (
    <Row label="Wording">
      <Select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || undefined)}
        aria-label="Wording"
        className="max-w-[420px]"
        options={[...options.map((o) => ({ value: o.key, label: `${o.name}${o.urgent ? " (always urgent)" : ""}${o.hidden ? " (hidden)" : ""}` })), { value: "", label: kind === "report" ? "This report's own wording" : "This route's own wording" }]}
      />
      {value && data && !t && <p className="mt-1 text-caption text-status-amberText">The template “{value}” is gone, so this uses its own wording until you pick another.</p>}
      {t ? (
        <div className="mt-2 max-w-[560px] space-y-0.5 rounded-input bg-subtle px-3 py-2 text-label text-ink">
          {t.description && <p className="text-muted">{t.description}</p>}
          <p><span className="font-semibold">Subject:</span> {t.subject || "the event's own title"}</p>
          {t.whatToDo && <p><span className="font-semibold">What to do:</span> {t.whatToDo}</p>}
          {t.details.length > 0 && <p><span className="font-semibold">Always shows:</span> {listWords(t.details.map(detailLabel))}</p>}
          {t.urgent && <p className="font-semibold text-status-redText">Always urgent.</p>}
          <p className="pt-1">
            <a href={`/admin/notifications/templates/${t.key}`} target="_blank" rel="noreferrer" className="font-semibold text-accent dark:text-white">
              {data?.canEdit ? "Change this template" : "See this template"}
            </a>
            <span className="text-muted"> · changing it changes every {kind === "report" ? "report" : "route"} that uses it.</span>
          </p>
        </div>
      ) : (
        <p className="mt-1 text-caption text-muted">{kind === "report" ? "This report's own What to do, below." : "This route's own subject and What to do, below."}</p>
      )}
    </Row>
  );
}

/** A route's (or report's) "What to do" and "Answers in the email", with a preview of the email. */
function EmailParts({ whatToDo, fields, emailFields, onChange, preview, answersLabel = "Answers in the email", showWhatToDo = true, showAnswers = true }: {
  whatToDo?: string;
  fields?: string[];
  emailFields: EmailField[];
  onChange: (patch: { whatToDo?: string; fields?: string[] }) => void;
  preview?: () => Promise<EmailPreview>;
  answersLabel?: string;
  /** False when a template says what to do. */
  showWhatToDo?: boolean;
  /** False when the email carries no answers (a report that's just a link). */
  showAnswers?: boolean;
}) {
  const [shown, setShown] = useState<EmailPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  async function open() {
    if (!preview) return;
    setLoading(true);
    try {
      setShown(await preview());
    } catch (e) {
      toast(errorMessage(e, "Couldn't make the preview."), "error");
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      {showWhatToDo && (
        <Row label="What to do">
          <Textarea
            value={whatToDo ?? ""}
            onChange={(e) => onChange({ whatToDo: e.target.value || undefined })}
            rows={2}
            maxLength={500}
            placeholder="e.g. Review and sign within 24 hours."
            aria-label="What to do"
            className="max-w-[560px]"
          />
          <p className="mt-1 text-caption text-muted">Shown at the top of the email, so people know what's expected of them. No resident details.</p>
        </Row>
      )}
      {showAnswers && <Row label={answersLabel}>
        <CheckboxList options={emailFields.map((f) => ({ value: f.id, label: f.label }))} value={fields ?? []} onChange={(v) => onChange({ fields: v.length ? v : undefined })} className="max-w-[560px]" />
        <p className="mt-1 text-caption text-muted">
          Shown to Lantern addresses only; anyone else gets the email without them. Residents, names, contact details, signatures, files and paragraphs can't be chosen.
        </p>
        {preview && (
          <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => void open()} disabled={loading}>
            <Eye className="h-4 w-4" /> {loading ? "Making the preview…" : "Preview the email"}
          </Button>
        )}
      </Row>}
      {shown && <EmailPreviewDialog preview={shown} onClose={() => setShown(null)} />}
    </>
  );
}

/** The email as a Lantern address gets it, and as anyone else does. */
function EmailPreviewDialog({ preview, onClose }: { preview: EmailPreview; onClose: () => void }) {
  const [who, setWho] = useState<"inside" | "outside">("inside");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[min(780px,calc(100vw-2rem))]">
        <DialogHeader title={preview.subject} subtitle={preview.from} />
        <DialogBody className="space-y-3">
          <div className="inline-flex rounded-input border border-hairline p-0.5" role="radiogroup">
            {([["inside", "A Lantern address"], ["outside", "Anyone else"]] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={who === k}
                onClick={() => setWho(k)}
                className={cn("rounded-[5px] px-3 py-1.5 text-label font-semibold", who === k ? "bg-navy text-navy-fg" : "text-muted hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>
          <iframe title="Email preview" sandbox="" srcDoc={who === "inside" ? preview.inside : preview.outside} className="h-[560px] w-full rounded-input border border-hairline bg-white" />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Follow-up ────────────────────────────────────────────────────────────

interface FollowUp {
  enabled: boolean;
  doers: Recipient[];
  checklist: CheckItem[];
  alsoTell: Recipient[];
  tellEachItem: boolean;
  remindAfterDays: number | null;
  maxReminders: number;
  tellSubmitter: boolean;
  whatToDo?: string;
  doneFields: DoneField[];
  reply?: { subject?: string; message?: string };
  open?: number;
}

const DONE_TYPES: { value: DoneFieldType; label: string }[] = [
  { value: "text", label: "Short text" },
  { value: "email", label: "Email address" },
  { value: "textarea", label: "Long text" },
  { value: "date", label: "Date" },
  { value: "password", label: "Password (emailed once, not kept)" },
];

/** A done field's id from its label: "Email address" → email_address. */
const doneId = (label: string, taken: string[]) => {
  const base = (label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "f_$1") || "field").slice(0, 36);
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return id;
};

/** IT's usual "account created" email, for HR's Onboarding. */
const NEW_ACCOUNT: Pick<FollowUp, "doneFields" | "reply" | "tellSubmitter"> = {
  tellSubmitter: true,
  doneFields: [
    { id: "username", label: "Username (email)", type: "email", required: true, help: "The new person's Lantern email address: it's kept on the entry.", defaultValue: "{employee_name.first}.{employee_name.last}@lanterncommunity.org" },
    { id: "temp_password", label: "Temporary password", type: "password", required: false },
  ],
  reply: {
    subject: "Account created: {username}",
    message: [
      "The network and email account has been created. Please see credentials below:",
      "",
      "Computer/Email Login:",
      "Username: {username}",
      "Password: {temp_password}",
      "",
      "Please note user will need to change password upon login",
      "",
      "Steps to setup MFA:",
      "Download Microsoft Authenticator on Phone",
      "Follow on screen instructions",
      "Tutorial here -",
      "https://www.youtube.com/watch?v=JCFAoMPFq-Q",
      "",
      "Steps to access Outlook on the web:",
      "Visit office.com > select Sign in > Enter your email address and password.",
    ].join("\n"),
  },
};

/**
 * Follow-up: each new entry stays open until someone it's for marks it done
 * (with what they did), whoever filed it is told, and the people it's for are
 * reminded until then. Saved on its own.
 */
function FollowUpSection({ formId, roles, sites, fields }: { formId: string; roles: RoutingView["roles"]; sites: Site[]; fields: NonNullable<RoutingEvent["fields"]> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["routing", formId, "follow-up"];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<FollowUp>(`/routing/${formId}/follow-up`) });
  const [f, setF] = useState<FollowUp | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<null | "person" | "role" | "group" | "title">(null);
  // Whose list the picker adds to: the doers, or the people also told.
  const [pickFor, setPickFor] = useState<"doers" | "alsoTell">("doers");
  useEffect(() => {
    if (data) setF({ ...data, checklist: data.checklist ?? [], alsoTell: data.alsoTell ?? [], tellEachItem: data.tellEachItem ?? true });
  }, [data]);
  if (!data || !f) return null;
  const strip = ({ open: _o, ...x }: FollowUp & { updatedAt?: unknown; updatedByName?: unknown }) => {
    const { updatedAt: _a, updatedByName: _b, ...rest } = x;
    return rest;
  };
  const dirty = JSON.stringify(strip(f)) !== JSON.stringify(strip({ ...data, checklist: data.checklist ?? [], alsoTell: data.alsoTell ?? [], tellEachItem: data.tellEachItem ?? true }));
  const addTo = (rs: Recipient[]) => set({ [pickFor]: [...f[pickFor], ...rs] });
  const pick = (target: "doers" | "alsoTell", kind: "person" | "role" | "group" | "title") => {
    setPickFor(target);
    setPicking(kind);
  };
  const set = (patch: Partial<FollowUp>) => setF({ ...f, ...patch });
  const siteName = (code: string) => sites.find((s) => s.code === code)?.name ?? code;

  async function save() {
    if (f!.enabled && !f!.doers.length) return toast("Say who it's for: they mark entries done and get the reminders.", "error");
    setBusy(true);
    try {
      await api.put(`/routing/${formId}/follow-up`, strip(f!));
      toast(f!.enabled ? "Follow-up saved. New entries start open." : "Follow-up saved.");
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast(errorMessage(e, "Couldn't save the follow-up."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-6 mt-8">
      <div className="mb-2 px-1">
        <p className="font-heading text-body-lg font-extrabold text-ink">Follow-up</p>
        <p className="text-label text-muted">Keep each new entry open until the people it's for mark it done, with what they did. Whoever filed it is told, and they're reminded until it's done.</p>
      </div>
      <Card className={cn("p-0", !f.enabled && "opacity-80")}>
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3 md:px-5">
          <Switch checked={f.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label="Track follow-ups" />
          <p className="min-w-0 flex-1 text-body font-semibold text-ink">{f.enabled ? "Entries are followed up" : "Not followed up"}</p>
          {f.enabled && typeof data.open === "number" && <Tag tone={data.open ? "amber" : "neutral"}>{data.open} open</Tag>}
        </div>
        {f.enabled && (
          <div className="grid gap-4 px-4 py-4 md:px-5">
            <Row label="Who does it">
              <ul className="divide-y divide-hairline rounded-input border border-hairline">
                {f.doers.map((t, i) => (
                  <RecipientRow key={i} r={t} event={REPORT_EVENT} roles={roles} siteName={siteName} onChange={(next) => set({ doers: next ? f.doers.map((x, j) => (j === i ? next : x)) : f.doers.filter((_, j) => j !== i) })} />
                ))}
                {!f.doers.length && <li className="px-3 py-2 text-label text-muted">Nobody yet.</li>}
              </ul>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="mt-1"><Plus className="h-4 w-4" /> Add people</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => pick("doers", "person")}><User className="h-4 w-4" /> Someone by name or email</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => pick("doers", "role")}><Users className="h-4 w-4" /> Everyone with a role</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => pick("doers", "group")}><UsersRound className="h-4 w-4" /> Everyone in a group</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => pick("doers", "title")}><Briefcase className="h-4 w-4" /> Everyone with a position</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <p className="mt-1 text-caption text-muted">They can mark entries done and get the reminders. Admins always can.</p>
            </Row>
            <Row label="Checklist">
              <ChecklistEditor items={f.checklist} saved={(data.checklist ?? []).map((c) => c.id)} fields={fields} onChange={(checklist) => set({ checklist })} />
            </Row>
            <Row label="Also tell">
              <ul className="divide-y divide-hairline rounded-input border border-hairline">
                {f.alsoTell.map((t, i) => (
                  <RecipientRow key={i} r={t} event={REPORT_EVENT} roles={roles} siteName={siteName} onChange={(next) => set({ alsoTell: next ? f.alsoTell.map((x, j) => (j === i ? next : x)) : f.alsoTell.filter((_, j) => j !== i) })} />
                ))}
                {!f.alsoTell.length && <li className="px-3 py-2 text-label text-muted">Only whoever filed it.</li>}
              </ul>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="mt-1"><Plus className="h-4 w-4" /> Add people</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => pick("alsoTell", "person")}><User className="h-4 w-4" /> Someone by name or email</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => pick("alsoTell", "role")}><Users className="h-4 w-4" /> Everyone with a role</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => pick("alsoTell", "group")}><UsersRound className="h-4 w-4" /> Everyone in a group</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => pick("alsoTell", "title")}><Briefcase className="h-4 w-4" /> Everyone with a position</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <p className="mt-1 text-caption text-muted">Told when it's done, with each item and who did it, besides whoever filed it.</p>
              {f.checklist.length > 0 && (
                <label className="mt-2 flex items-center gap-2 text-label text-ink">
                  <Switch checked={f.tellEachItem} onCheckedChange={(v) => set({ tellEachItem: v })} />
                  Tell them as each item is ticked off, too
                </label>
              )}
            </Row>
            <Row label="Reminders">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={f.remindAfterDays === null ? "never" : String(f.remindAfterDays)}
                  onChange={(e) => set({ remindAfterDays: e.target.value === "never" ? null : Number(e.target.value) })}
                  className="w-56"
                  aria-label="Remind after"
                  options={[{ value: "never", label: "Never remind" }, ...[1, 2, 3, 5, 7, 14].map((d) => ({ value: String(d), label: `After ${d} day${d === 1 ? "" : "s"}, then every ${d}` }))]}
                />
                {f.remindAfterDays !== null && (
                  <Select value={String(f.maxReminders)} onChange={(e) => set({ maxReminders: Number(e.target.value) })} className="w-40" aria-label="At most" options={[1, 2, 3, 5, 10].map((n) => ({ value: String(n), label: `At most ${n}` }))} />
                )}
              </div>
            </Row>
            <Row label="When it's done">
              <label className="flex items-center gap-2 pt-1 text-label text-ink">
                <Switch checked={f.tellSubmitter} onCheckedChange={(v) => set({ tellSubmitter: v })} />
                Tell whoever filed it, with the note of what was done
              </label>
            </Row>
            <Row label="What to do">
              <Textarea value={f.whatToDo ?? ""} onChange={(e) => set({ whatToDo: e.target.value || undefined })} rows={2} maxLength={500} placeholder="e.g. Set up their accounts, then mark it done." className="max-w-[560px]" />
              <p className="mt-1 text-caption text-muted">Shown in the reminder emails.</p>
            </Row>
            <Row label="They fill in">
              <DoneFieldsEditor
                fields={f.doneFields ?? []}
                saved={(data.doneFields ?? []).map((d) => d.id)}
                onChange={(doneFields) => set({ doneFields })}
                onPreset={() => set({ ...NEW_ACCOUNT, doneFields: NEW_ACCOUNT.doneFields.map((d) => ({ ...d })) })}
              />
            </Row>
            {f.tellSubmitter && (
              <Row label="Reply">
                <div className="grid max-w-[640px] gap-2">
                  <Field label="Subject">
                    <Input value={f.reply?.subject ?? ""} onChange={(e) => set({ reply: { ...f.reply, subject: e.target.value || undefined } })} maxLength={200} placeholder="Done: {form}" />
                  </Field>
                  <Field label="Message">
                    <Textarea
                      value={f.reply?.message ?? ""}
                      onChange={(e) => set({ reply: { ...f.reply, message: e.target.value || undefined } })}
                      rows={8}
                      maxLength={4000}
                      placeholder="Leave empty to send the usual “it's done” email with what they filled in."
                    />
                  </Field>
                  <p className="text-caption text-muted">
                    Emailed to whoever filed it when it's marked done, in these words. Tags:{" "}
                    {[...(f.doneFields ?? []).map((d) => d.id), "done_by", "filed_by", "form", "site", "note"].map((t) => `{${t}}`).join(" ")}, and any of the form's answers by field id.
                    {(f.doneFields ?? []).some((d) => d.type === "password") && " A password tag only fills the message, never the subject."}
                  </p>
                </div>
              </Row>
            )}
            <p className="text-caption text-muted">Applies to entries saved after it's turned on.</p>
          </div>
        )}
      </Card>
      {dirty && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <span className="mr-auto text-label font-semibold text-ink">Unsaved follow-up changes</span>
          <Button variant="secondary" onClick={() => setF(data)} disabled={busy}>Undo</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save follow-up"}</Button>
        </div>
      )}
      <PersonDialog open={picking === "person"} sites={sites} taken={f[pickFor]} onClose={() => setPicking(null)} onAdd={(r) => addTo([r])} />
      <RoleDialog open={picking === "role"} roles={roles} onClose={() => setPicking(null)} onAdd={(r) => addTo([r])} />
      {picking === "group" && <TeamDialog taken={f[pickFor]} onClose={() => setPicking(null)} onAdd={(rs) => addTo(rs)} />}
      {picking === "title" && <PositionDialog taken={f[pickFor]} onClose={() => setPicking(null)} onAdd={(rs) => addTo(rs)} />}
    </section>
  );
}

/**
 * What the people a follow-up is for fill in when they mark it done. A field
 * keeps its id once saved (a reply's {tags} use it); a new one takes it from its label.
 */
function DoneFieldsEditor({ fields, saved, onChange, onPreset }: { fields: DoneField[]; saved: string[]; onChange: (f: DoneField[]) => void; onPreset: () => void }) {
  const put = (i: number, patch: Partial<DoneField>) =>
    onChange(
      fields.map((d, j) => {
        if (j !== i) return d;
        const next = { ...d, ...patch };
        if (patch.label !== undefined && !saved.includes(d.id)) next.id = doneId(patch.label, fields.filter((_, k) => k !== i).map((x) => x.id));
        return next;
      })
    );
  return (
    <div className="max-w-[640px]">
      {fields.length > 0 && (
        <ul className="mb-2 divide-y divide-hairline rounded-input border border-hairline">
          {fields.map((d, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Input value={d.label} onChange={(e) => put(i, { label: e.target.value })} maxLength={80} placeholder="e.g. Email address" aria-label="Label" className="min-w-[160px] flex-1" />
              <Select value={d.type} onChange={(e) => put(i, { type: e.target.value as DoneFieldType })} options={DONE_TYPES} aria-label="Kind" className="w-[220px]" />
              <label className="flex items-center gap-1.5 text-label text-ink">
                <Switch checked={d.required} onCheckedChange={(v) => put(i, { required: v })} aria-label="Required" /> Required
              </label>
              <Input value={d.defaultValue ?? ""} onChange={(e) => put(i, { defaultValue: e.target.value || undefined })} maxLength={300} placeholder="Starts as (optional)" aria-label="Starts as" className="basis-full" />
              <code className="text-caption text-muted">{`{${d.id}}`}</code>
              <Button variant="ghost" size="sm" aria-label="Remove" onClick={() => onChange(fields.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" disabled={fields.length >= 15} onClick={() => onChange([...fields, { id: doneId("field", fields.map((x) => x.id)), label: "", type: "text", required: false }])}>
          <Plus className="h-4 w-4" /> Add a field
        </Button>
        {!fields.length && (
          <Button variant="ghost" size="sm" onClick={onPreset}>
            <UserCheck className="h-4 w-4" /> Start from “account created”
          </Button>
        )}
      </div>
      <p className="mt-1 text-caption text-muted">
        Kept on the entry and shown in its entries and exports, so you can see the account that was made. A password is emailed to whoever filed it once and never kept.
      </p>
    </div>
  );
}

/**
 * The things the doers tick off one by one. An item can be only for entries
 * with a certain answer ("Laptop collected" when they had a laptop), and its
 * label can hold answers as {field_id} tags. An item keeps its id once saved.
 */
function ChecklistEditor({ items, saved, fields, onChange }: { items: CheckItem[]; saved: string[]; fields: NonNullable<RoutingEvent["fields"]>; onChange: (c: CheckItem[]) => void }) {
  const choiceFields = fields.filter((x) => x.choices?.length);
  const put = (i: number, patch: Partial<CheckItem>) =>
    onChange(
      items.map((c, j) => {
        if (j !== i) return c;
        const next = { ...c, ...patch };
        if (patch.label !== undefined && !saved.includes(c.id)) next.id = doneId(patch.label.replace(/\{[^}]*\}/g, ""), items.filter((_, k) => k !== i).map((x) => x.id));
        if (!next.when) delete next.when;
        return next;
      })
    );
  return (
    <div className="max-w-[720px]">
      {items.length > 0 && (
        <ul className="mb-2 divide-y divide-hairline rounded-input border border-hairline">
          {items.map((c, i) => {
            const field = choiceFields.find((x) => x.id === c.when?.field);
            return (
              <li key={i} className="grid gap-2 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={c.label} onChange={(e) => put(i, { label: e.target.value })} maxLength={160} placeholder="e.g. Laptop collected" aria-label="Item" className="min-w-[200px] flex-1" />
                  <Button variant="ghost" size="sm" aria-label="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-label text-muted">
                  <span>Only when</span>
                  <Select
                    value={c.when?.field ?? ""}
                    onChange={(e) => put(i, { when: e.target.value ? { field: e.target.value, values: [] } : undefined })}
                    aria-label="Only when"
                    className="w-[260px]"
                    options={[{ value: "", label: "Always" }, ...choiceFields.map((x) => ({ value: x.id, label: x.label }))]}
                  />
                  {field && (
                    <>
                      <span>is</span>
                      <div className="flex flex-wrap gap-1">
                        {field.choices!.map((v) => {
                          const on = c.when!.values.includes(v);
                          return (
                            <button
                              key={v}
                              type="button"
                              onClick={() => put(i, { when: { field: field.id, values: on ? c.when!.values.filter((x) => x !== v) : [...c.when!.values, v] } })}
                              className={cn("rounded-full border px-2 py-0.5 text-caption", on ? "border-navy bg-navy text-navy-fg" : "border-hairline text-ink hover:border-ink")}
                            >
                              {v}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
                {c.when && !c.when.values.length && <p className="text-caption text-status-redText">Pick at least one answer, or set it back to Always.</p>}
              </li>
            );
          })}
        </ul>
      )}
      <Button variant="ghost" size="sm" disabled={items.length >= 25} onClick={() => onChange([...items, { id: doneId("item", items.map((x) => x.id)), label: "" }])}>
        <Plus className="h-4 w-4" /> Add an item
      </Button>
      <p className="mt-1 text-caption text-muted">
        Each is ticked off on its own and kept with who did it and when. Ticking the last one marks the entry done (unless there are required fields to fill in). Use the form's answers in a label as tags, e.g. {"{delegate_to}"}.
      </p>
    </div>
  );
}

// ── Summary reports (weekly or monthly) ──────────────────────────────────

interface Report {
  id: string;
  name: string;
  enabled: boolean;
  /** "week": the past 7 days on `day`; "month": last calendar month on `monthDay`. */
  every?: "week" | "month";
  day: number;
  monthDay?: number;
  hour: number;
  /** Code forms: the tab its button opens, with the week's or month's dates in the link. */
  page?: string;
  /** Just the link: no count, no table. */
  linkOnly?: boolean;
  split: "all" | "site";
  includeEmpty: boolean;
  stillOpen?: boolean;
  fields: string[];
  to: Recipient[];
  whatToDo?: string;
  /** A report template's key: its subject, heading and What to do instead of whatToDo. */
  template?: string;
  lastSentAt?: string | null;
  /** Server-kept: when its schedule began; earlier slots never send. */
  scheduledFrom?: string | null;
  nextRun?: string | null;
}

interface ReportsView { reports: Report[]; revision: number }

interface ReportRun {
  sent: number;
  emails: { to: string; subject: string; site: string; entries: number; withAnswers: boolean }[];
  notes: string[];
  preview: string | null;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "1st" … "28th". */
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
/** For a recipient row: reports have no event of their own. */
const REPORT_EVENT: RoutingEvent = { id: "entry.created", label: "Summary report" };
const strip = ({ nextRun: _n, lastSentAt: _l, scheduledFrom: _s, ...r }: Report) => r;

/**
 * The form's summary reports: the past week's entries (or last month's), emailed
 * on a day and time to the same kinds of people a route reaches, for every site
 * or one per site. Saved apart from the routes, with their own Save.
 */
function ReportsSection({ formId, emailFields, roles, sites, pages }: { formId: string; emailFields: EmailField[]; roles: RoutingView["roles"]; sites: Site[]; pages: { id: string; label: string }[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["routing", formId, "reports"];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<ReportsView>(`/routing/${formId}/reports`) });
  const { data: templates } = useEmailTemplates();
  const [reports, setReports] = useState<Report[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** A preview, with the report it's for (its wording follows weekly or monthly, link-only or not). */
  const [run, setRun] = useState<{ out: ReportRun; report: Report } | null>(null);
  useEffect(() => {
    if (data) setReports(data.reports);
  }, [data]);
  if (!data || !reports) return null;
  const dirty = JSON.stringify(reports.map(strip)) !== JSON.stringify(data.reports.map(strip));

  const change = (rid: string, next: Report | null) => setReports(next ? reports.map((r) => (r.id === rid ? next : r)) : reports.filter((r) => r.id !== rid));
  const add = (every: "week" | "month") =>
    setReports([
      ...reports,
      every === "week"
        ? { id: uniqueId(reports.map((r) => r.id), "weekly-report"), name: "Weekly report", enabled: true, every, day: 1, hour: 8, split: "all", includeEmpty: false, fields: ["_site", "_date"], to: [], ...(templates ? { template: templates.defaults.report } : {}) }
        : {
            // A month of entries is too many for a table: by default it's a link to the form's Reports tab, opened on that month.
            id: uniqueId(reports.map((r) => r.id), "monthly-report"),
            name: "Monthly report",
            enabled: true,
            every,
            day: 1,
            monthDay: 1,
            hour: 8,
            split: "all",
            includeEmpty: false,
            fields: [],
            to: [],
            ...(pages.some((p) => p.id === "reports") ? { page: "reports", linkOnly: true } : {}),
          },
    ]);

  async function save() {
    const empty = reports!.find((r) => !r.to.length);
    if (empty) return toast(`“${empty.name}” goes to nobody. Add someone, or remove it.`, "error");
    setBusy(true);
    try {
      await api.put(`/routing/${formId}/reports`, { reports: reports!.map(strip), revision: data!.revision });
      toast("Reports saved.");
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast(errorMessage(e, "Couldn't save the reports."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function preview(r: Report) {
    try {
      setRun({ out: await api.post<ReportRun>(`/routing/${formId}/reports/preview`, { report: strip(r) }), report: r });
    } catch (e) {
      toast(errorMessage(e, "Couldn't make the preview."), "error");
    }
  }

  async function sendNow(r: Report) {
    if (!window.confirm(`Send “${r.name}” now? It still goes at its usual time too.`)) return;
    try {
      const out = await api.post<ReportRun>(`/routing/${formId}/reports/${r.id}/send`, {});
      toast(out.sent ? `Sent to ${out.sent} ${out.sent === 1 ? "person" : "people"}.` : out.notes[0] ?? "Nothing was sent.");
      await qc.invalidateQueries({ queryKey: ["routing", formId, "emails"] });
    } catch (e) {
      toast(errorMessage(e, "Couldn't send it."), "error");
    }
  }

  return (
    <section className="mb-6 mt-8">
      <div className="mb-2 flex items-end gap-3 px-1">
        <div className="min-w-0 flex-1">
          <p className="font-heading text-body-lg font-extrabold text-ink">Summary reports</p>
          <p className="text-label text-muted">The past week's entries, or last month's, emailed on a schedule: a count, a table of the answers you choose (Lantern addresses only), and a button to the entries. Or just a link to one of the form's tabs, opened on that week or month.</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm"><Plus className="h-4 w-4" /> Add a report</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => add("week")}>Weekly report</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => add("month")}>Monthly report</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {reports.length ? (
        <div className="space-y-3">
          {reports.map((r) => (
            <ReportCard
              key={r.id}
              report={r}
              saved={data.reports.some((x) => x.id === r.id)}
              emailFields={emailFields}
              roles={roles}
              sites={sites}
              pages={pages}
              onChange={(next) => change(r.id, next)}
              onPreview={() => void preview(r)}
              onSend={() => void sendNow(r)}
            />
          ))}
        </div>
      ) : (
        <p className="rounded-card border border-dashed border-hairline px-4 py-3 text-label text-muted">No summary reports.</p>
      )}
      {dirty && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <span className="mr-auto text-label font-semibold text-ink">Unsaved report changes</span>
          <Button variant="secondary" onClick={() => setReports(data.reports)} disabled={busy}>Undo</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save reports"}</Button>
        </div>
      )}
      {run && <ReportRunDialog run={run.out} report={run.report} onClose={() => setRun(null)} />}
    </section>
  );
}

function ReportCard({ report, saved, emailFields, roles, sites, pages, onChange, onPreview, onSend }: {
  report: Report;
  saved: boolean;
  emailFields: EmailField[];
  roles: RoutingView["roles"];
  sites: Site[];
  pages: { id: string; label: string }[];
  onChange: (r: Report | null) => void;
  onPreview: () => void;
  onSend: () => void;
}) {
  const [picking, setPicking] = useState<null | "person" | "role" | "group" | "title">(null);
  const set = (patch: Partial<Report>) => onChange({ ...report, ...patch });
  const siteName = (code: string) => sites.find((s) => s.code === code)?.name ?? code;
  const monthly = report.every === "month";
  const span = monthly ? "month" : "week";
  return (
    <Card className={cn("p-0", !report.enabled && "opacity-70")}>
      <div className="flex items-center gap-3 border-b border-hairline px-4 py-3 md:px-5">
        <Switch checked={report.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label={report.enabled ? "Turn this report off" : "Turn this report on"} />
        <Mail className="h-4 w-4 shrink-0 text-muted" />
        <input value={report.name} onChange={(e) => set({ name: e.target.value })} aria-label="Report name" className="min-w-0 flex-1 bg-transparent font-heading text-body-lg font-extrabold text-ink outline-none focus:underline" />
        <Button variant="ghost" size="icon" aria-label="Remove report" onClick={() => onChange(null)}><Trash2 className="h-4 w-4" /></Button>
      </div>
      <div className="grid gap-4 px-4 py-4 md:px-5">
        <Row label="When">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={monthly ? "month" : "week"}
              onChange={(e) => set(e.target.value === "month" ? { every: "month", monthDay: report.monthDay ?? 1 } : { every: "week" })}
              className="w-36"
              aria-label="How often"
              options={[{ value: "week", label: "Weekly" }, { value: "month", label: "Monthly" }]}
            />
            {monthly ? (
              <Select value={String(report.monthDay ?? 1)} onChange={(e) => set({ monthDay: Number(e.target.value) })} className="w-40" aria-label="Day of the month" options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: `On the ${ordinal(i + 1)}` }))} />
            ) : (
              <Select value={String(report.day)} onChange={(e) => set({ day: Number(e.target.value) })} className="w-40" aria-label="Day" options={DAYS.map((d, i) => ({ value: String(i), label: `Every ${d}` }))} />
            )}
            <Select value={String(report.hour)} onChange={(e) => set({ hour: Number(e.target.value) })} className="w-32" aria-label="Time" options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))} />
            <span className="text-caption text-muted">New York time{report.nextRun && saved ? ` · next ${formatDateTime(report.nextRun)}` : ""}{report.lastSentAt ? ` · last sent ${relativeTime(report.lastSentAt)}` : ""}</span>
          </div>
          <p className="mt-1 text-caption text-muted">{monthly ? "Covers last month, from the 1st to its last day, by when entries happened." : "Covers the 7 days before it goes, by when entries were submitted."}</p>
        </Row>
        {pages.length > 0 && (
          <Row label="The button opens">
            <Select value={report.page ?? ""} onChange={(e) => set({ page: e.target.value || undefined })} className="max-w-[420px]" aria-label="The button opens" options={[{ value: "", label: "The form" }, ...pages.map((p) => ({ value: p.id, label: `${p.label}, for that ${span}` }))]} />
            <label className="mt-2 flex items-center gap-2 text-label text-ink">
              <Switch checked={report.linkOnly ?? false} onCheckedChange={(v) => set({ linkOnly: v })} />
              Just the link: no count or table in the email
            </label>
            {report.page && <p className="mt-1 text-caption text-muted">The link opens {pages.find((p) => p.id === report.page)?.label ?? report.page} on that {span}'s dates{report.split === "site" ? ", for that site" : ""}.</p>}
          </Row>
        )}
        <Row label="Sites">
          <Select value={report.split} onChange={(e) => set({ split: e.target.value as Report["split"] })} className="max-w-[420px]" aria-label="Sites">
            <option value="all">One report for every site</option>
            <option value="site">One report per site, to that site's people</option>
          </Select>
          <label className="mt-2 flex items-center gap-2 text-label text-ink">
            <Switch checked={report.includeEmpty} onCheckedChange={(v) => set({ includeEmpty: v })} />
            Send it even when there were no entries that {span}
          </label>
          <label className="mt-2 flex items-center gap-2 text-label text-ink">
            <Switch checked={report.stillOpen ?? false} onCheckedChange={(v) => set({ stillOpen: v })} />
            Keep listing older entries still pending follow-up, until they're done
          </label>
        </Row>
        <Row label="Send to">
          <ul className="divide-y divide-hairline rounded-input border border-hairline">
            {report.to.map((t, i) => (
              <RecipientRow key={i} r={t} event={REPORT_EVENT} roles={roles} siteName={siteName} onChange={(next) => set({ to: next ? report.to.map((x, j) => (j === i ? next : x)) : report.to.filter((_, j) => j !== i) })} />
            ))}
            {!report.to.length && <li className="px-3 py-2 text-label text-muted">Nobody yet.</li>}
          </ul>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="mt-1"><Plus className="h-4 w-4" /> Add people</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => setPicking("person")}><User className="h-4 w-4" /> Someone by name or email</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPicking("role")}><Users className="h-4 w-4" /> Everyone with a role</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPicking("group")}><UsersRound className="h-4 w-4" /> Everyone in a group</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPicking("title")}><Briefcase className="h-4 w-4" /> Everyone with a position</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
        <Wording kind="report" value={report.template} onChange={(template) => set({ template })} emailFields={emailFields} />
        <EmailParts
          whatToDo={report.whatToDo}
          fields={report.fields}
          emailFields={emailFields}
          showWhatToDo={!report.template}
          showAnswers={!report.linkOnly}
          answersLabel="Columns"
          onChange={(patch) => set({ ...(patch.whatToDo !== undefined || "whatToDo" in patch ? { whatToDo: patch.whatToDo } : {}), ...("fields" in patch ? { fields: patch.fields ?? [] } : {}) })}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onPreview} disabled={!report.to.length}><Eye className="h-4 w-4" /> {monthly ? "Preview last month's report" : "Preview this week's report"}</Button>
          {saved && <Button type="button" variant="secondary" size="sm" onClick={onSend}><Send className="h-4 w-4" /> Send now</Button>}
        </div>
      </div>
      <PersonDialog open={picking === "person"} sites={sites} taken={report.to} onClose={() => setPicking(null)} onAdd={(r) => set({ to: [...report.to, r] })} />
      <RoleDialog open={picking === "role"} roles={roles} onClose={() => setPicking(null)} onAdd={(r) => set({ to: [...report.to, r] })} />
      {picking === "group" && <TeamDialog taken={report.to} onClose={() => setPicking(null)} onAdd={(rs) => set({ to: [...report.to, ...rs] })} />}
      {picking === "title" && <PositionDialog taken={report.to} onClose={() => setPicking(null)} onAdd={(rs) => set({ to: [...report.to, ...rs] })} />}
    </Card>
  );
}

/** Who a report would go to now, per site, and the email itself. Nothing was sent. */
function ReportRunDialog({ run, report, onClose }: { run: ReportRun; report: Pick<Report, "every" | "linkOnly">; onClose: () => void }) {
  const monthly = report.every === "month";
  // What each person's email holds: the answers table (Lantern addresses), else the count and the link, or just the link.
  const holds = (withAnswers: boolean) => (withAnswers ? "With the table" : report.linkOnly ? "Link only" : "Count and link only");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[min(780px,calc(100vw-2rem))]">
        <DialogHeader title={monthly ? "Last month's report" : "This week's report"} subtitle="A preview: nothing was sent." />
        <DialogBody className="max-h-[72vh] space-y-3 overflow-y-auto">
          {run.emails.length ? (
            <ul className="divide-y divide-hairline rounded-input border border-hairline text-label">
              {run.emails.map((e, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate font-semibold text-ink">{e.to}</span>
                  <span className="text-muted">{e.site} · {e.entries} {e.entries === 1 ? "entry" : "entries"}</span>
                  <Tag tone={e.withAnswers ? "accent" : "neutral"}>{holds(e.withAnswers)}</Tag>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-label text-muted">It wouldn't send anything {monthly ? "for last month" : "this week"}{run.notes.length ? "" : ": there were no entries"}.</p>
          )}
          {run.notes.map((n, i) => <p key={i} className="text-label text-status-amberText">{n}</p>)}
          {run.preview && <iframe title="Report preview" sandbox="" srcDoc={run.preview} className="h-[520px] w-full rounded-input border border-hairline bg-white" />}
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Emails sent ──────────────────────────────────────────────────────────

interface SentEmail { id: string; createdAt: string; to: string; subject: string; kind: string; status: string; error: string | null; withAnswers: boolean }

const KIND_LABEL: Record<string, string> = { notification: "Notification", digest: "Daily summary", route: "Routing", rule: "Form rule", report: "Summary report", code: "Code form" };

/** The emails this form has sent: to whom, what, and whether it went. */
function SentEmails({ formId }: { formId: string }) {
  const { data } = useQuery({ queryKey: ["routing", formId, "emails"], queryFn: () => api.get<{ items: SentEmail[] }>(`/routing/${formId}/emails?limit=50`) });
  const items = data?.items ?? [];
  return (
    <section className="mt-8">
      <p className="mb-2 px-1 font-heading text-body-lg font-extrabold text-ink">Emails sent</p>
      <Card className="p-0">
        {items.length ? (
          <ul className="divide-y divide-hairline">
            {items.map((e) => (
              <li key={e.id} className="px-4 py-2.5 md:px-5">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{e.subject}</span>
                  <span className="text-caption text-muted" title={formatDateTime(e.createdAt)}>{relativeTime(e.createdAt)}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-caption text-muted">
                  <span className="truncate">{e.to}</span>
                  <span>· {KIND_LABEL[e.kind] ?? e.kind}</span>
                  <Tag tone={e.status === "sent" ? "accent" : e.status === "failed" ? "red" : "neutral"}>{e.status === "sent" ? "Sent" : e.status === "failed" ? "Failed" : "Not sent"}</Tag>
                  {e.withAnswers && <Tag tone="neutral">With answers</Tag>}
                </div>
                {e.error && <p className="mt-0.5 text-caption text-status-redText">{e.error}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-label text-muted md:px-5">No emails yet.</p>
        )}
      </Card>
    </section>
  );
}

// ── What was sent ────────────────────────────────────────────────────────

function RecentSends({ items }: { items: LogItem[] }) {
  if (!items.length) return null;
  return (
    <section className="mt-8">
      <p className="mb-2 px-1 font-heading text-body-lg font-extrabold text-ink">Recently sent</p>
      <Card className="p-0">
        <ul className="divide-y divide-hairline">
          {items.map((l) => (
            <li key={l.id} className="px-4 py-2.5 md:px-5">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-body font-semibold text-ink">{l.title || l.event}</span>
                <span className="text-caption text-muted" title={formatDateTime(l.at)}>{relativeTime(l.at)}</span>
              </div>
              {l.routes.map((p, i) => (
                <p key={i} className="text-label text-muted">
                  <span className="font-semibold text-ink">{p.routeName}</span> → {[...p.people.map((x) => x.name), ...p.emails].join(", ") || "nobody"}
                  {p.notes.length ? <span className="text-status-amberText"> · {p.notes.join(" ")}</span> : null}
                </p>
              ))}
              {l.failures?.map((f) => <p key={f} className="text-label text-status-redText">{f}</p>)}
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
