import { useMemo } from "react";
import { Bell, BookOpen, CalendarDays, CircleHelp, ClipboardList, Contact, Home, LayoutGrid, Settings, Sparkles, UserRound, type LucideIcon } from "lucide-react";
import { useCaseManagementNav, useShowCaseload } from "@/lib/caseload";
import { ARTICLES, TASKS, allowed } from "@/lib/help/content";
import { ADMIN_GROUPS } from "./ConfigLayout";
import { ADMIN_AREA, useAuth } from "@/lib/auth";
import { useTenants } from "@/lib/queries";
import type { Tenant } from "@/lib/types";
import { searchForms, type NavCategory, type NavForm } from "./navData";
import { t } from "@/lib/i18n";

/**
 * The one search on a desktop (the sidebar's, Ctrl K): screens, forms and
 * residents in one list, so there's a single place to look for anything.
 * Screens' own filters (the Forms page, the roster) only narrow what's already
 * on that screen.
 *
 * Residents come from the same roster copy the Roster screen reads, which the
 * server only fills with the person's own sites, so nobody can find a resident
 * they couldn't already open.
 */
export interface PageHit {
  to: string;
  label: string;
  Icon: LucideIcon;
  /** Extra words that should find it ("settings" finds Profile). */
  words: string;
}

export interface SearchHits {
  pages: PageHit[];
  forms: NavForm[];
  residents: Tenant[];
  /** How many residents matched before the list was cut short. */
  residentTotal: number;
  /** The first hit, for Enter. */
  first: { to: string; external?: boolean } | null;
}

const RESIDENT_LIMIT = 6;
const matches = (hay: string, words: string[]) => words.every((w) => hay.includes(w));

export function useGlobalSearch(q: string, categories: NavCategory[]): SearchHits {
  const { can } = useAuth();
  const words = useMemo(() => q.trim().toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const rosterUser = can("roster.view");
  const showCaseload = useShowCaseload();
  const caseNav = useCaseManagementNav();
  // Only fetched once someone is actually looking for a resident.
  const { data: tenants } = useTenants(undefined, "active", rosterUser && words.join("").length >= 2);

  const pageList = useMemo(() => {
    const list: PageHit[] = [
      { to: "/home", label: t("Home"), Icon: Home, words: "dashboard start tasks attention" },
      { to: "/forms", label: t("Forms"), Icon: LayoutGrid, words: "all forms catalog browse" },
      ...(can("calendar.view") ? [{ to: "/calendar", label: t("Calendar"), Icon: CalendarDays, words: "events schedule request" }] : []),
      { to: "/notifications", label: t("Notifications"), Icon: Bell, words: "alerts bell messages" },
      { to: "/profile", label: t("Profile & settings"), Icon: UserRound, words: "account preferences theme tour tutorial" },
      { to: "/help", label: t("Help"), Icon: CircleHelp, words: "help guide how to what can i do where support question" },
      // What people come to do ("make an external form", "qr code"), straight to the screen that does it.
      ...TASKS.filter((task) => allowed(task.needs, can)).map((task) => ({ to: task.to, label: t(task.label), Icon: Sparkles, words: `${task.label} ${task.words}` })),
      // Each help article you can read, so "share link" or "follow-up" finds how to do it.
      ...ARTICLES.filter((a) => allowed(a.needs, can)).map((a) => ({ to: `/help/${a.id}`, label: t("Help: {title}", { title: t(a.title) }), Icon: BookOpen, words: `${a.title} ${t(a.summary)} ${a.summary} ${a.words ? `${t(a.words)} ${a.words}` : ""}` })),
    ];
    if (rosterUser) list.splice(2, 0, { to: "/roster", label: t("Roster"), Icon: Contact, words: "residents tenants review attendance" });
    if (showCaseload) list.splice(3, 0, { to: caseNav.to, label: caseNav.board ? t("Case Management") : t("Caseload"), Icon: ClipboardList, words: "case management caseload board my residents case lead to do checklist tasks activities unassigned" });
    if (ADMIN_AREA.some(can)) {
      list.push({ to: "/admin", label: t("Admin"), Icon: Settings, words: "settings people roles sites" });
      // Every Admin screen this person can open, so "form builder" or "external forms" finds it.
      for (const g of ADMIN_GROUPS) for (const i of g.items) if (i.needs.some(can)) list.push({ to: i.to, label: `Admin: ${i.label}`, Icon: Settings, words: `${g.group} admin` });
    }
    return list;
  }, [can, rosterUser, showCaseload, caseNav.to, caseNav.board]);

  return useMemo(() => {
    if (!words.length) return { pages: [], forms: [], residents: [], residentTotal: 0, first: null };
    const pages = pageList.filter((p) => matches(`${p.label} ${p.words}`.toLowerCase(), words));
    const forms = searchForms(categories, q);
    const roster: Tenant[] = Array.isArray(tenants) ? tenants : (tenants?.items ?? []);
    const allResidents = rosterUser
      ? roster.filter((r) => matches(`${r.displayName} ${r.firstName} ${r.lastName} ${r.preferredName ?? ""} ${r.unit ?? ""} ${r.site?.name ?? ""} ${(r.formerNames ?? []).join(" ")}`.toLowerCase(), words))
      : [];
    const residents = allResidents.slice(0, RESIDENT_LIMIT);
    const firstForm = forms[0]?.form;
    const first = pages[0]
      ? { to: pages[0].to }
      : firstForm
        ? { to: firstForm.url, external: !firstForm.url.startsWith("/") }
        : residents[0]
          ? { to: `/tenants/${residents[0].id}` }
          : null;
    return { pages, forms, residents, residentTotal: allResidents.length, first };
  }, [words, q, pageList, categories, tenants, rosterUser]);
}
