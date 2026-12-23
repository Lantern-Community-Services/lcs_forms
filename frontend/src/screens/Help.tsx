import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowRight, BookOpen, Compass } from "lucide-react";
import { DesktopBackLink, Page, PageHeader } from "@/components/shell/AppShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { useAuth } from "@/lib/auth";
import { AREAS, ARTICLES, ROLE_GUIDES, SUPER_ADMIN_EXTRA, TASKS, accessFor, allowed, articleById, guideFor, type HelpArticle, type HelpLinkTo, type RoleGuide } from "@/lib/help/content";
import { useRoles } from "@/lib/queries";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Help (/help): your role's guide first (what you can do and where to start),
 * then an article for each feature you can use, and search. Articles open at
 * /help/<id>, role guides at /help/role/<key>. The words are in
 * lib/help/content.ts, written with the features, marked with tKey() there and
 * translated here with t().
 */

function useHelp() {
  const { user, can } = useAuth();
  const mine = ARTICLES.filter((a) => allowed(a.needs, can));
  return { user, can, mine, guide: guideFor(user) };
}

/** "Show me": the welcome tour, from Home (lib/tour/SiteTourStarter.tsx). */
function ShowMe({ className }: { className?: string }) {
  const navigate = useNavigate();
  return (
    <Button variant="secondary" className={className} onClick={() => navigate("/home?tour=site")}>
      <Compass className="h-4 w-4" /> {t("Show me around")}
    </Button>
  );
}

function GoButtons({ links }: { links: HelpLinkTo[] }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const shown = links.filter((l) => allowed(l.needs, can));
  if (!shown.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map((l) => (
        <Button key={l.to} variant="secondary" size="sm" onClick={() => navigate(l.to)}>
          {t(l.label)} <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      ))}
    </div>
  );
}

function ArticleRow({ a }: { a: HelpArticle }) {
  return (
    <li>
      <Link to={`/help/${a.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-rowhover md:px-5">
        <BookOpen className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-ink">{t(a.title)}</span>
          <span className="block text-label text-muted">{t(a.summary)}</span>
        </span>
        <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </Link>
    </li>
  );
}

const matchesAll = (text: string, words: string[]) => words.every((w) => text.includes(w));
/** Lower case without accents, so "codigo" finds "código". */
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** What search looks through: the article in the person's language, and its English search words too. */
const searchText = (a: HelpArticle) =>
  plain(`${t(a.title)} ${t(a.summary)} ${a.words ? `${t(a.words)} ${a.words}` : ""} ${a.sections.map((s) => `${t(s.heading)} ${s.points.map((p) => t(p)).join(" ")}`).join(" ")}`);

export function HelpPage() {
  const { mine, guide } = useHelp();
  const [q, setQ] = useState("");
  const words = plain(q.trim()).split(/\s+/).filter(Boolean);
  const hits = useMemo(
    () => (words.length ? mine.filter((a) => matchesAll(searchText(a), words)) : []),
    [mine, q] // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <Page className="max-w-[880px]">
      <PageHeader title={t("Help")} subtitle={t("What you can do in Lantern Forms, and where to go to do it.")} />
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search the help")} aria-label={t("Search the help")} wrapperClassName="mb-5" />

      {words.length ? (
        <Card className="p-0">
          {hits.length ? <ul className="divide-y divide-hairline">{hits.map((a) => <ArticleRow key={a.id} a={a} />)}</ul> : <EmptyState title={t("Nothing matches")} hint={t("Try fewer or other words.")} />}
        </Card>
      ) : (
        <div className="space-y-6">
          <TasksCard />
          <GuideCard guide={guide} mine={mine} />
          <AccessCard guideKey={guide.key} yours />
          {AREAS.map((area) => {
            const list = mine.filter((a) => a.area === area.id);
            if (!list.length) return null;
            return (
              <section key={area.id} aria-labelledby={`help-${area.id}`}>
                <h2 id={`help-${area.id}`} className="mb-2 px-1 font-heading text-body-lg font-extrabold text-ink">{t(area.title)}</h2>
                <Card className="p-0"><ul className="divide-y divide-hairline">{list.map((a) => <ArticleRow key={a.id} a={a} />)}</ul></Card>
              </section>
            );
          })}
          <OtherRoles current={guide.key} />
        </div>
      )}
    </Page>
  );
}

/** "I want to…": the common jobs you can do, each straight to its screen (TASKS; search finds them too). */
function TasksCard() {
  const { can } = useAuth();
  const mine = TASKS.filter((task) => allowed(task.needs, can));
  return (
    <Card className="p-0">
      <div className="px-5 pb-2 pt-5">
        <h2 className="font-heading text-[16px] font-extrabold text-ink">{t("I want to…")}</h2>
        <p className="mt-1 text-label text-muted">{t("Pick one to go straight there, or search for it above: try “QR code”.")}</p>
      </div>
      <ul className="grid border-t border-hairline sm:grid-cols-2">
        {mine.map((task) => (
          <li key={task.label} className="border-b border-hairline sm:odd:border-r">
            <Link to={task.to} className="flex items-center gap-2 px-5 py-2.5 text-body font-semibold text-ink hover:bg-rowhover">
              <span className="min-w-0 flex-1">{t(task.label)}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * What a role (or you) can see and change, part by part, from the permissions
 * the server gives it: yours include the switches turned on for you alone.
 */
function AccessCard({ guideKey, yours }: { guideKey: string; yours: boolean }) {
  const { user, can } = useAuth();
  const { data: roles } = useRoles();
  const access = useMemo(() => {
    if (yours && user) {
      const role = roles?.find((r) => r.key === user.roleKey) as { forms?: string[] } | undefined;
      return accessFor(user.permissions, { everySite: user.allSites, forms: role?.forms, switched: { roster: user.rosterEditor, calendar: user.calendarEditor } });
    }
    const role = roles?.find((r) => r.key === (guideKey === "super_admin" ? "admin" : guideKey)) as ({ permissions: string[]; allSites: boolean; forms?: string[]; summaryOnly?: boolean } | undefined);
    if (!role) return null;
    const perms = guideKey === "super_admin" ? [...role.permissions, ...SUPER_ADMIN_EXTRA] : role.permissions;
    return accessFor(perms, { everySite: role.allSites, forms: role.forms, summaryOnly: role.summaryOnly });
  }, [yours, user, roles, guideKey]);
  if (!access) return null;
  return (
    <Card className="p-0">
      <div className="px-5 pb-2 pt-5">
        <h2 className="font-heading text-[16px] font-extrabold text-ink">{yours ? t("What you can see and change") : t("What this role can see and change")}</h2>
        <p className="mt-1 text-label text-muted">{yours ? t("Worked out from your role and anything turned on for you, so it's exactly what the site lets you do.") : guideKey === "board_viewer" ? t("Worked out from the role itself. Nothing can be added to it for one person.") : t("Worked out from the role itself. An Admin can turn on more for one person.")}</p>
      </div>
      <ul className="divide-y divide-hairline border-t border-hairline">
        {access.rows.map((r) => (
          <li key={r.id} className="grid gap-1.5 px-5 py-3 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-body font-bold text-ink">{t(r.title)}</span>
              {r.switched && <span className="rounded-pill bg-status-greenBg px-2 py-0.5 text-micro font-extrabold text-status-greenText">{t("Turned on for you")}</span>}
            </div>
            <div className="space-y-1 text-body text-ink">
              <p><span className="font-semibold text-muted">{t("See:")} </span>{t(r.see)}</p>
              {r.change.length > 0 && (
                <div className="flex gap-1">
                  <span className="shrink-0 font-semibold text-muted">{t("Change:")}</span>
                  {r.change.length > 1 ? <ul className="list-disc space-y-0.5 pl-4">{r.change.map((c) => <li key={c}>{t(c)}</li>)}</ul> : <span>{t(r.change[0])}</span>}
                </div>
              )}
              {yours && r.to && allowed(r.needs, can) && (
                <Link to={r.to} className="inline-flex items-center gap-1 text-label font-semibold text-accent dark:text-white touch:min-h-11">{t("Go there")} <ArrowRight className="h-3.5 w-3.5" /></Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      {access.not.length > 0 && (
        <p className="border-t border-hairline px-5 py-3 text-label text-muted">
          <span className="font-semibold">{yours ? t("Not with your role:") : t("Not with this role:")} </span>{access.not.map((n) => t(n)).join(", ")}. {yours ? t("Ask an Admin if you need one.") : ""}
        </p>
      )}
    </Card>
  );
}

function GuideCard({ guide, mine, yours = true }: { guide: RoleGuide; mine: HelpArticle[]; yours?: boolean }) {
  const read = guide.read.map(articleById).filter((a): a is HelpArticle => Boolean(a && mine.includes(a)));
  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="font-heading text-title-sm font-extrabold text-ink">{yours ? t("Your role: {role}", { role: guide.name }) : guide.name}</h2>
        <p className="mt-1 text-body text-muted">{t(guide.intro)}</p>
      </div>
      <div>
        <p className="mb-1.5 text-label font-semibold text-ink">{t("You can")}</p>
        <ul className="list-disc space-y-1 pl-5 text-body text-ink">{guide.can.map((c) => <li key={c}>{t(c)}</li>)}</ul>
      </div>
      <div>
        <p className="mb-1.5 text-label font-semibold text-ink">{t("Start here")}</p>
        <div className="flex flex-wrap gap-2">
          <GoButtons links={guide.startHere} />
          <ShowMe className="h-9" />
        </div>
      </div>
      {read.length > 0 && (
        <div>
          <p className="mb-1.5 text-label font-semibold text-ink">{t("Read first")}</p>
          <ol className="list-decimal space-y-1 pl-5 text-body">
            {read.map((a) => <li key={a.id}><Link to={`/help/${a.id}`} className="font-semibold text-accent dark:text-white">{t(a.title)}</Link> <span className="text-muted">{t(a.summary)}</span></li>)}
          </ol>
        </div>
      )}
    </Card>
  );
}

function OtherRoles({ current }: { current: string }) {
  return (
    <section aria-labelledby="help-roles">
      <h2 id="help-roles" className="mb-2 px-1 font-heading text-body-lg font-extrabold text-ink">{t("What each role can do")}</h2>
      <Card className="p-0">
        <ul className="divide-y divide-hairline">
          {ROLE_GUIDES.map((g) => (
            <li key={g.key}>
              <Link to={`/help/role/${g.key}`} className="flex items-center gap-3 px-4 py-3 hover:bg-rowhover md:px-5">
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-semibold text-ink">{g.key === current ? t("{role} (you)", { role: g.name }) : g.name}</span>
                  <span className="block text-label text-muted">{t(g.intro)}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

/** /help/role/<key>: one role's guide. */
export function HelpRolePage() {
  const { key = "" } = useParams();
  const { mine, guide: yours } = useHelp();
  const guide = ROLE_GUIDES.find((g) => g.key === key);
  if (!guide) return <Page><DesktopBackLink to="/help">{t("Help")}</DesktopBackLink><Card><EmptyState title={t("There's no guide for that role.")} /></Card></Page>;
  return (
    <Page className="max-w-[880px]">
      <DesktopBackLink to="/help">{t("Help")}</DesktopBackLink>
      <PageHeader title={guide.name} subtitle={guide.key === yours.key ? t("Your role.") : t("What this role can do. Ask an Admin if you need it.")} />
      <div className="space-y-5">
        <GuideCard guide={guide} mine={mine} yours={guide.key === yours.key} />
        <AccessCard guideKey={guide.key} yours={guide.key === yours.key} />
      </div>
    </Page>
  );
}

/** /help/<id>: one article. */
export function HelpArticlePage() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const a = articleById(id);
  if (!a) return <Page><DesktopBackLink to="/help">{t("Help")}</DesktopBackLink><Card><EmptyState title={t("There's no help page there.")} hint={t("It may have moved: search the help.")} /></Card></Page>;
  const ok = allowed(a.needs, can);
  const related = ARTICLES.filter((x) => x.area === a.area && x.id !== a.id && allowed(x.needs, can));
  const areaTitle = AREAS.find((x) => x.id === a.area)?.title;
  return (
    <Page className="max-w-[760px]">
      <DesktopBackLink to="/help">{t("Help")}</DesktopBackLink>
      <PageHeader title={t(a.title)} subtitle={t(a.summary)} />
      {!ok && (
        <Card className="mb-4 border-status-amberText/40 p-4 text-label text-muted">
          {t("This is for people who can use this part of the site, which your role can't. Ask an Admin if you need it.")}
        </Card>
      )}
      {ok && (a.where.length > 0 || a.showMe) && (
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <span className="text-label font-semibold text-muted">{t("Go there:")}</span>
          <GoButtons links={a.where} />
          {a.showMe && <ShowMe className="h-8" />}
        </div>
      )}
      <article className="space-y-5">
        {a.sections.map((s) => (
          <Card key={s.heading} className="p-5">
            <h2 className="font-heading text-[16px] font-extrabold text-ink">{t(s.heading)}</h2>
            <ul className={cn("mt-2 space-y-1.5 text-body leading-relaxed text-ink", s.points.length > 1 && "list-disc pl-5")}>
              {s.points.map((p) => <li key={p}>{t(p)}</li>)}
            </ul>
          </Card>
        ))}
      </article>
      {related.length > 0 && (
        <section className="mt-8" aria-labelledby="help-related">
          <h2 id="help-related" className="mb-2 px-1 font-heading text-body-lg font-extrabold text-ink">{t("Also about {area}", { area: areaTitle ? t(areaTitle).toLowerCase() : "" })}</h2>
          <Card className="p-0"><ul className="divide-y divide-hairline">{related.map((x) => <ArticleRow key={x.id} a={x} />)}</ul></Card>
        </section>
      )}
    </Page>
  );
}
