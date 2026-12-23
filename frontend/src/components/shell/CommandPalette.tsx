import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BarChart3, Bell, CalendarDays, ClipboardCheck, Contact, CornerDownLeft, Home, LayoutGrid, Search, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { useGlobalSearch } from "@/components/shell/globalSearch";
import { ROSTER_URL, useNavCatalog } from "@/components/shell/navData";
import { t } from "@/lib/i18n";

interface Row {
  key: string;
  group: string;
  label: string;
  meta?: string;
  Icon?: React.ElementType;
  person?: string;
  to: string;
  external?: boolean;
}

/** Opens the command menu from anywhere (the sidebar's search box does). */
export const openCommandPalette = () => window.dispatchEvent(new Event("command-palette"));

/**
 * Search and jump: Ctrl K (Cmd K on a Mac), or the sidebar's search box. One
 * search over residents, forms and screens, in a glass sheet you can drive from
 * the keyboard. With nothing typed it offers your pinned forms and the main
 * screens.
 */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const { can } = useAuth();
  const { categories, pinned } = useNavCatalog();
  const hits = useGlobalSearch(q, categories);
  const listRef = useRef<HTMLDivElement>(null);
  // Focus goes back to whatever had it (the search box, a row) when the menu closes.
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const show = () => {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQ("");
      setActive(0);
      setOpen(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // The code editor has its own use for the chord.
      if ((e.target as HTMLElement | null)?.closest?.(".cm-editor")) return;
      e.preventDefault();
      show();
    };
    window.addEventListener("command-palette", show);
    document.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("command-palette", show);
      document.removeEventListener("keydown", key);
    };
  }, []);

  const rows = useMemo<Row[]>(() => {
    if (!q.trim()) {
      const start: Row[] = pinned.map((p) => ({ key: `pin-${p.form.id}`, group: t("Pinned forms"), label: p.form.title, meta: p.category.name, Icon: p.Icon, to: p.form.url, external: !p.form.url.startsWith("/") }));
      const goTo = t("Go to");
      const go: Row[] = [
        { key: "home", group: goTo, label: t("Home"), Icon: Home, to: "/home" },
        ...(can("roster.view") ? [{ key: "roster", group: goTo, label: t("Roster"), Icon: Contact, to: ROSTER_URL }] : []),
        ...(can("roster.view") && can("roster.archive") ? [{ key: "review", group: goTo, label: t("Check in residents"), meta: t("Roster review"), Icon: ClipboardCheck, to: "/roster/review" }] : []),
        ...(can("calendar.view") ? [{ key: "cal", group: goTo, label: t("Calendar"), Icon: CalendarDays, to: "/calendar" }] : []),
        ...(can("reports.summary") ? [{ key: "reports", group: goTo, label: t("Reports"), Icon: BarChart3, to: "/reports" }] : []),
        { key: "forms", group: goTo, label: t("All forms"), Icon: LayoutGrid, to: "/forms" },
        { key: "notes", group: goTo, label: t("Notifications"), Icon: Bell, to: "/notifications" },
        { key: "profile", group: goTo, label: t("Profile & settings"), Icon: UserRound, to: "/profile" },
      ];
      return [...start, ...go];
    }
    return [
      ...hits.residents.map((tenant) => ({ key: `res-${tenant.id}`, group: hits.residentTotal > hits.residents.length ? t("Residents ({n})", { n: hits.residentTotal }) : t("Residents"), label: tenant.displayName, meta: [tenant.unit && t("Unit {unit}", { unit: tenant.unit }), tenant.site?.name].filter(Boolean).join(" · "), person: tenant.displayName, to: `/tenants/${tenant.id}` })),
      ...hits.forms.map((f) => ({ key: `form-${f.form.id}`, group: t("Forms"), label: f.form.title, meta: f.category.name, Icon: f.Icon, to: f.form.url, external: !f.form.url.startsWith("/") })),
      ...hits.pages.map((p) => ({ key: `page-${p.to}-${p.label}`, group: t("Screens"), label: p.label, Icon: p.Icon, to: p.to })),
    ];
  }, [q, hits, pinned, can]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const close = () => {
    setOpen(false);
    returnTo.current?.focus?.({ preventScroll: true });
  };
  const go = (r: Row | undefined) => {
    if (!r) return;
    if (r.external) window.open(r.to, "_blank", "noopener,noreferrer");
    else navigate(r.to);
    setOpen(false);
  };

  let lastGroup = "";
  return (
    <div className="glass-scrim fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[12vh]" onMouseDown={close}>
      <div role="dialog" aria-modal="true" aria-label={t("Search and jump")} className="glass-sheet sheet-panel flex max-h-[70vh] w-full max-w-[640px] flex-col overflow-hidden rounded-sheet" data-state="open" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3.5">
          <Search className="h-[18px] w-[18px] shrink-0 text-muted" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); go(rows[active]); }
              else if (e.key === "Escape") close();
              // One control in the dialog: Tab stays on it.
              else if (e.key === "Tab") e.preventDefault();
            }}
            placeholder={t("Search residents, forms and screens")}
            aria-label={t("Search residents, forms and screens")}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-activedescendant={rows[active] ? `command-row-${active}` : undefined}
            className="min-w-0 flex-1 border-0 bg-transparent text-body-lg text-ink outline-none placeholder:text-muted focus-visible:outline-none"
          />
          <kbd className="rounded-[5px] border border-strongline px-1.5 py-px text-micro font-semibold text-muted">Esc</kbd>
        </div>
        <div ref={listRef} id="command-palette-list" role="listbox" aria-label={t("Results")} className="overflow-y-auto p-1.5 scroll-thin">
          {rows.length === 0 && <p className="px-3 py-4 text-label text-muted">{t("Nothing matches “{q}”. Try a last name, a unit or a form's name.", { q })}</p>}
          {rows.map((r, i) => {
            const head = r.group !== lastGroup ? (lastGroup = r.group) : null;
            const Icon = r.Icon;
            return (
              <div key={r.key} role="presentation">
                {head && <div role="presentation" className="px-3 pb-1 pt-2.5 text-caption font-semibold text-muted">{head}</div>}
                <button
                  type="button"
                  role="option"
                  id={`command-row-${i}`}
                  aria-selected={i === active}
                  tabIndex={-1}
                  data-row={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(r)}
                  className={cn("flex min-h-[40px] w-full items-center gap-3 rounded-input px-3 text-left touch:min-h-11", i === active && "bg-navsel")}
                >
                  {r.person ? <Avatar name={r.person} size={22} /> : Icon ? <Icon className="h-4 w-4 shrink-0 text-muted" /> : null}
                  <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink">{r.label}</span>
                  {r.meta && <span className="hidden truncate text-label text-muted sm:block">{r.meta}</span>}
                  {i === active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="hidden gap-4 border-t border-hairline px-4 py-2 text-caption text-muted md:flex">
          <span>{t("↑ ↓ to move")}</span>
          <span>{t("Enter to open")}</span>
          <span>{t("Ctrl K from anywhere")}</span>
        </div>
      </div>
    </div>
  );
}
