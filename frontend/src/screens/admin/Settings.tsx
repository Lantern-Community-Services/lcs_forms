import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Link } from "react-router-dom";
import { Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSettings, useSites } from "@/lib/queries";
import { useTestSite } from "@/components/shell/TestSiteBar";
import type { Site } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

/**
 * The review threshold and friends. The org-wide default is an Admin's
 * (settings.manage); each site's own override belongs to whoever holds
 * sites.manageRules for it — an Admin sets each site.
 */
export function AdminSettings() {
  const { can, refresh } = useAuth();
  const orgWide = can("settings.manage");
  const testSite = useTestSite();
  const { data, isLoading } = useSettings();
  const [hours, setHours] = useState("48");
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => { if (data) setHours(data.attentionHours); }, [data]);

  async function save() {
    try {
      await api.patch("/admin/settings", { attentionHours: Number(hours) });
      toast("Saved. The review queue now uses the new threshold.");
      await qc.invalidateQueries();
    } catch (e) {
      toast(errorMessage(e, "Could not save."), "error");
    }
  }

  async function setCaseManagement(on: boolean) {
    if (on && !window.confirm("Turn on case management for this site? This is the PlanStreet replacement, still being built: Admins, and anyone you give the \"Can see client information\" switch in People & roles, will see and edit residents' client information (dates of birth, demographics, program, household) on their pages. Leave it off on the live site until it's ready.")) return;
    try {
      await api.patch("/admin/settings", { caseManagement: on });
      // The switch is part of /auth/me (user.features), so every screen picks it up.
      await qc.invalidateQueries();
      await refresh();
      toast(on ? "Case management is on for this site." : "Case management is off. Nothing was deleted; turning it back on shows it again.");
    } catch (e) {
      toast(errorMessage(e, "Could not save."), "error");
    }
  }

  if (isLoading) return <LoadingState />;
  return (
    <Page className="max-w-[720px]">
      <PageHeader title="Roster rules" help={{ article: "admin-sites", text: "How long before a resident shows in Review, for everyone or for each site." }} />
      <Card className="p-5">
        <Field label="Review after (hours without activity)" hint="Someone lands in the review queue when no form has named them and nobody has confirmed them for this long. Sites can override it (Admin → Sites) — shelters may want 24.">
          <div className="flex gap-2">
            <Input type="number" min={1} max={1440} value={hours} disabled={!orgWide} onChange={(e) => setHours(e.target.value)} className="w-32" />
            {orgWide && <Button onClick={save} disabled={!hours || hours === data?.attentionHours}>Save</Button>}
          </div>
          {!orgWide && <p className="mt-1.5 text-micro text-muted">The org-wide default. Only an Admin can change it; set your own sites below.</p>}
        </Field>
        <div className="mt-5 border-t border-hairline pt-4 text-label text-muted">
          <p className="font-semibold text-ink">What counts as activity</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>A Gravity Form (or any integration) posting the person to <code className="text-caption">POST /api/v1/activity</code>.</li>
            <li>Staff tapping <b>Keep</b> in the review queue or <b>Still here</b> on a profile.</li>
            <li>Being added to the roster, or restored to it.</li>
          </ul>
          <p className="mt-2">Editing someone's details does not count — correcting a spelling isn't evidence they're still in the building.</p>
        </div>
      </Card>
      {orgWide && (
        <Card className="mt-4 p-5">
          <label className="flex items-start gap-3">
            <Switch className="mt-0.5" checked={data?.caseManagement === "true"} onCheckedChange={(on) => void setCaseManagement(on)} />
            <span>
              <span className="block text-body font-semibold text-ink">Case management (being built)</span>
              <span className="mt-0.5 block text-label text-muted">
                The PlanStreet replacement, built into the roster. While it's being built, keep it on for the dev site and off for
                the live one: off, the roster works exactly as it always has. So far it adds a Client information section on each
                resident's page — date of birth, Social Security Number, contact, demographics, veteran status, program and funding,
                case lead, referral, household and move-out, as PlanStreet keeps them. Admins see it; give anyone else the{" "}
                <b className="text-ink">Can see client information</b> switch in People &amp; roles. The SSN shows as its last four
                digits; only Admins can show the whole number, and each look is logged. Off hides it everywhere without deleting anything.
              </span>
            </span>
          </label>
        </Card>
      )}
      {can("sites.manageRules") && <SiteRules orgHours={data?.attentionHours ?? "48"} />}
      {testSite && can("admins.manage") && <ReplaceWithMadeUpData />}
      {testSite && can("admins.manage") && <MadeUpHistory />}
    </Page>
  );
}

interface ReplaceSummary {
  residents: { removed: number; added: number };
  entries: number;
  files: number;
  attendance: number;
  redacted: string[];
  stillNamed: string[];
  sites?: { renamed: { from: string; to: string }[]; rewritten: string[]; stillNaming: string[] };
  caseManagement?: { sites: number; units: number; householdSites: string[]; families: number; waiting: number; away: number; movedOut: number; profiles: number } | null;
}

/**
 * Test sites only, Super Admins: wipe residents, entries and everything made
 * from them, make the sites up, and start over with made-up data (backend
 * services/testData.ts). It runs in the background on the server; this starts
 * it and checks on it every few seconds.
 */
type ReplaceRun = { startedAt: string; by: string; finishedAt?: string; result?: ReplaceSummary; error?: string };

function ReplaceWithMadeUpData() {
  const [confirm, setConfirm] = useState("");
  const [run, setRun] = useState<ReplaceRun | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const running = Boolean(run && !run.finishedAt);
  const done = run?.result ?? null;

  // Pick up a run already going (or just finished), then follow it while it runs.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const r = await api.get<{ run: ReplaceRun | null }>("/admin/test-data/replace");
        if (stop) return;
        setRun(r.run);
        if (r.run && !r.run.finishedAt) timer = setTimeout(() => void check(), 3000);
        else if (r.run?.finishedAt && running) await qc.invalidateQueries();
      } catch {
        if (!stop) timer = setTimeout(() => void check(), 5000);
      }
    };
    void check();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  async function replace() {
    try {
      const r = await api.post<{ run: ReplaceRun }>("/admin/test-data/replace", { confirm });
      setRun(r.run);
      setConfirm("");
    } catch (e) {
      toast(errorMessage(e, "Could not replace the data."), "error");
    }
  }

  return (
    <Card className="mt-4 p-5">
      <p className="text-body font-semibold text-ink">Test site data</p>
      <p className="mt-1 text-label text-muted">
        This is a test site, so its residents and buildings should be made up. Replace removes every resident, entry, photo, attendance record,
        notification and audit event here, takes the old residents' names out of forms and the calendar, renames real sites to made-up ones, and adds a
        made-up roster at every site — with case management on, also units, moves, families and client information. Forms, people and settings stay.
        It can't be undone.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type REPLACE" aria-label="Type REPLACE to confirm" className="w-40" />
        <Button variant="danger" onClick={() => void replace()} disabled={running || confirm !== "REPLACE"}>
          {running ? "Replacing…" : "Replace with made-up data"}
        </Button>
      </div>
      {running && <p className="mt-3 text-label text-muted">Replacing, started by {run!.by}. This takes a few minutes; you can leave this page.</p>}
      {run?.error && <p className="mt-3 text-label text-status-redText">It stopped partway: {run.error}</p>}
      {done && (
        <div className="mt-3 text-label text-muted">
          <p>
            Removed {done.residents.removed} residents, {done.entries} entries, {done.files} files and {done.attendance} attendance records. Added {done.residents.added} made-up
            residents.{done.redacted.length > 0 && <> Took names out of {done.redacted.length} forms and records.</>}
          </p>
          {done.sites && done.sites.renamed.length > 0 && <p className="mt-1">Renamed {done.sites.renamed.length} sites to made-up ones.</p>}
          {done.caseManagement && (
            <p className="mt-1">
              Set up {done.caseManagement.units} units at {done.caseManagement.sites} sites, {done.caseManagement.families} families at {done.caseManagement.householdSites.join(" and ")},{" "}
              {done.caseManagement.waiting} people waiting to move in, {done.caseManagement.away} away, {done.caseManagement.movedOut} moved out, and client information for {done.caseManagement.profiles}.
            </p>
          )}
          {done.stillNamed.length > 0 && <p className="mt-1 text-status-amberText">Still naming someone, fix by hand: {done.stillNamed.join(", ")}.</p>}
          {done.sites && done.sites.stillNaming.length > 0 && (
            <p className="mt-1 text-status-amberText">Still naming a real building (left alone, they're shared with the live site through the form backup): {done.sites.stillNaming.join(", ")}.</p>
          )}
        </div>
      )}
    </Card>
  );
}

interface HistoryRun { startedAt: string; by: string; finishedAt?: string; result?: { residents: number; tasks: number; incidents: number; shelterIncidents: number }; error?: string }

/**
 * Test sites only, Super Admins: made-up past moves, checklists and incidents, so the Reports page has
 * months of something to add up (backend services/testDataHistory.ts). It only adds; nothing is removed.
 */
function MadeUpHistory() {
  const [run, setRun] = useState<HistoryRun | null>(null);
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const running = Boolean(run && !run.finishedAt);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const r = await api.get<{ run: HistoryRun | null }>("/admin/test-data/history");
        if (stop) return;
        setRun(r.run);
        if (r.run && !r.run.finishedAt) timer = setTimeout(() => void check(), 3000);
      } catch {
        if (!stop) timer = setTimeout(() => void check(), 5000);
      }
    };
    void check();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [running]);

  async function add() {
    setAsking(true);
    try {
      setRun((await api.post<{ run: HistoryRun }>("/admin/test-data/history")).run);
    } catch (e) {
      toast(errorMessage(e, "Could not add the history."), "error");
    } finally {
      setAsking(false);
    }
  }

  return (
    <Card className="mt-4 p-5">
      <p className="text-body font-semibold text-ink">Made-up history for Reports</p>
      <p className="mt-1 text-label text-muted">
        Adds made-up people who moved in and out over the past 18 months, their checklists, and incidents at every site, so the{" "}
        <Link to="/reports" className="font-semibold text-accent underline underline-offset-2 dark:text-white">Reports page</Link> has something to add up. It only adds. Running it again replaces the last history it made.
      </p>
      <Button variant="secondary" className="mt-3" onClick={() => void add()} disabled={running || asking}>{running ? "Adding…" : "Add made-up history"}</Button>
      {running && <p className="mt-3 text-label text-muted">Adding, started by {run!.by}. This takes a minute or so; you can leave this page.</p>}
      {run?.error && <p className="mt-3 text-label text-status-redText">It stopped partway: {run.error}</p>}
      {run?.result && (
        <p className="mt-3 text-label text-muted">
          Added {run.result.residents} people who have moved out, {run.result.tasks} checklist items, {run.result.incidents} supportive housing incidents and {run.result.shelterIncidents} shelter incidents.
        </p>
      )}
    </Card>
  );
}

/** Each of the caller's sites, with its own review threshold or the default. */
function SiteRules({ orgHours }: { orgHours: string }) {
  const { data: sites, isLoading } = useSites();
  if (isLoading) return <LoadingState />;
  return (
    <Card className="mt-4">
      <div className="border-b border-hairline px-5 py-3.5">
        <p className="font-heading text-body-lg font-extrabold text-ink">Your sites</p>
        <p className="mt-0.5 text-label text-muted">Leave a site blank to use the default ({orgHours} hours). Shelters often use 24.</p>
      </div>
      <ul>
        {(sites ?? []).map((s) => <SiteRuleRow key={s.id} site={s} />)}
      </ul>
    </Card>
  );
}

function SiteRuleRow({ site }: { site: Site }) {
  const saved = site.attentionHours == null ? "" : String(site.attentionHours);
  const [hours, setHours] = useState(saved);
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => setHours(saved), [saved]);

  async function save() {
    try {
      await api.patch(`/sites/${site.id}/rules`, { attentionHours: hours ? Number(hours) : null });
      toast(hours ? `${site.name} now reviews after ${hours} hours.` : `${site.name} uses the default again.`);
      await qc.invalidateQueries();
    } catch (e) {
      toast(errorMessage(e, "Could not save."), "error");
    }
  }

  return (
    <li className="flex items-center gap-3 border-b border-hairline px-5 py-2.5 last:border-0">
      <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{site.name}</span>
      <Input type="number" min={1} max={1440} placeholder="Default" value={hours} onChange={(e) => setHours(e.target.value)} className="w-28" aria-label={`${site.name} review threshold in hours`} />
      <Button variant="secondary" onClick={save} disabled={hours === saved}>Save</Button>
    </li>
  );
}

/** Which email domains beyond lanterncommunity.org may sign in. */
export function AdminSignInAccess() {
  const { data, isLoading } = useSettings();
  const [domains, setDomains] = useState<string[]>([]);
  const [next, setNext] = useState("");
  const toast = useToast();
  const qc = useQueryClient();
  useEffect(() => { if (data) setDomains(data.guestDomains.split(",").filter(Boolean)); }, [data]);

  async function persist(list: string[]) {
    try {
      await api.patch("/admin/settings", { guestDomains: list });
      setDomains(list);
      await qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      toast("Sign-in access updated.");
    } catch (e) {
      toast(errorMessage(e, "Could not save."), "error");
    }
  }

  async function setWelcomeTour(on: boolean) {
    try {
      await api.patch("/admin/settings", { welcomeTour: on });
      await qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      await qc.invalidateQueries({ queryKey: ["tutorials"] });
      toast(on ? "New people get the welcome tour the first time they sign in." : "The welcome tour no longer starts by itself.");
    } catch (e) {
      toast(errorMessage(e, "Could not save."), "error");
    }
  }

  if (isLoading) return <LoadingState />;
  return (
    <Page className="max-w-[760px]">
      <PageHeader title="Sign-in access" help={{ article: "admin-sites", text: "Which other email domains may sign in, and whether the welcome tour starts by itself." }} subtitle="Everyone signs in through Lantern's Microsoft Entra ID. Partner organisations can use their own Google Workspace or Microsoft accounts." />
      <Card className="mb-4 p-5">
        <p className="kicker mb-2">New people</p>
        <p className="text-label text-muted">
          Someone you add by email ahead of time signs straight in. Anyone else who signs in is asked to request access,
          and an Admin approves it, with their role and sites, in <b className="text-ink">People &amp; roles → Requests</b>.
        </p>
        <label className="mt-4 flex items-start gap-3 border-t border-hairline pt-4">
          <Switch className="mt-0.5" checked={data?.welcomeTour !== "false"} onCheckedChange={(on) => void setWelcomeTour(on)} />
          <span>
            <span className="block text-body font-semibold text-ink">Show new people the welcome tour</span>
            <span className="mt-0.5 block text-label text-muted">
              The first time someone reaches their home screen (on a computer, and again on a phone or iPad), a short guided tour
              shows them the parts of the site their role can use. They can skip it, and replay it from their Profile.
              Forms' own tutorials are set on each form. To show it to one person again, use their tutorials in People &amp; roles.
            </span>
          </span>
        </label>
      </Card>
      <Card className="mb-4 p-5">
        <p className="kicker mb-2">Admitted domains</p>
        <p className="mb-3 text-label text-muted">
          <b className="text-ink">lanterncommunity.org</b> is always admitted. Add a partner's domain to let their staff request access
          by signing in. To admit one person without their whole domain, add them by email in People &amp; roles instead.
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          {domains.length === 0 && <span className="text-label text-muted">No partner domains yet.</span>}
          {domains.map((d) => (
            <span key={d} className="inline-flex items-center gap-1 rounded-pill border border-hairline bg-subtle px-3 py-1 text-label text-ink">
              {d}
              <button onClick={() => persist(domains.filter((x) => x !== d))} aria-label={`Remove ${d}`} className="text-muted hover:text-ink"><X className="h-3.5 w-3.5" /></button>
            </span>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const d = next.trim().toLowerCase().replace(/^@/, ""); if (d) { void persist([...domains, d]); setNext(""); } }}>
          <Input value={next} onChange={(e) => setNext(e.target.value)} placeholder="partnerorg.org" className="max-w-xs" />
          <Button type="submit" disabled={!next.trim()}>Add domain</Button>
        </form>
      </Card>
      <Card className="p-5 text-label text-muted">
        <p className="kicker mb-2">Partner sign-in (Google Workspace &amp; others) — one-time Entra setup</p>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>
            <b className="text-ink">Google Workspace partners</b> (their own domain): in the partner's Google Admin console add the
            <i> Microsoft Office 365 (SAML)</i> app and download its IdP metadata. Then in Entra admin center →
            <b> External Identities → All identity providers → SAML/WS-Fed</b>, add a federation for their domain with that metadata.
          </li>
          <li>
            <b className="text-ink">Individual Gmail users</b>: use the built-in <b>Google</b> identity provider instead (Google Cloud OAuth client,
            redirect <code>https://login.microsoftonline.com/te/&lt;tenant-id&gt;/oauth2/authresp</code>). Microsoft documents this as Gmail-only.
          </li>
          <li>Invite partner staff as B2B guests (or admit their domain above and add them in People &amp; roles). They click “Continue with Microsoft”, type their work email, and Entra sends them to Google.</li>
          <li>Anyone else outside Lantern can still get in with Entra's email one-time passcode — no app change either way.</li>
        </ol>
        <p className="mt-2">This app only ever talks to Lantern's Entra tenant; it records which provider signed each person in (the <code>idp</code> claim).</p>
      </Card>
    </Page>
  );
}
