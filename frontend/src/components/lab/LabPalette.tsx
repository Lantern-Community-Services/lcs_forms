import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CalendarDays, ClipboardCheck, Contact, CornerDownLeft, Home, LayoutGrid, Search, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { useGlobalSearch } from "@/components/shell/globalSearch";
import { ROSTER_URL, useNavCatalog } from "@/components/shell/navData";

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

/**
 * Style lab redesigns: the command menu (Ctrl K, or openLabPalette()). The same
 * search as the sidebar's (residents, forms, screens), in a centred panel you
 * drive from the keyboard. With nothing typed it offers pinned forms and the
 * main screens.
 */
export function LabPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const { can } = useAuth();
  const { categories, pinned } = useNavCatalog();
  const hits = useGlobalSearch(q, categories);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const show = () => {
      setQ("");
      setActive(0);
      setOpen(true);
    };
    // Capture, so the sidebar's own Ctrl K (focus its search) never runs.
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if ((e.target as HTMLElement | null)?.closest?.(".cm-editor")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      show();
    };
    window.addEventListener("lab-palette", show);
    document.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("lab-palette", show);
      document.removeEventListener("keydown", key, true);
    };
  }, []);

  const rows = useMemo<Row[]>(() => {
    if (!q.trim()) {
      const start: Row[] = pinned.map((p) => ({ key: `pin-${p.form.id}`, group: "Pinned forms", label: p.form.title, meta: p.category.name, Icon: p.Icon, to: p.form.url, external: !p.form.url.startsWith("/") }));
      const go: Row[] = [
        { key: "home", group: "Go to", label: "Home", Icon: Home, to: "/home" },
        ...(can("roster.view") ? [{ key: "roster", group: "Go to", label: "Roster", Icon: Contact, to: ROSTER_URL }] : []),
        ...(can("roster.view") && can("roster.archive") ? [{ key: "review", group: "Go to", label: "Check in residents", meta: "Roster review", Icon: ClipboardCheck, to: "/roster/review" }] : []),
        ...(can("calendar.view") ? [{ key: "cal", group: "Go to", label: "Calendar", Icon: CalendarDays, to: "/calendar" }] : []),
        { key: "forms", group: "Go to", label: "All forms", Icon: LayoutGrid, to: "/forms" },
        { key: "notes", group: "Go to", label: "Notifications", Icon: Bell, to: "/notifications" },
        { key: "profile", group: "Go to", label: "Profile & settings", Icon: UserRound, to: "/profile" },
      ];
      return [...start, ...go];
    }
    return [
      ...hits.residents.map((t) => ({ key: `res-${t.id}`, group: hits.residentTotal > hits.residents.length ? `Residents (${hits.residentTotal})` : "Residents", label: t.displayName, meta: [t.unit && `Unit ${t.unit}`, t.site?.name].filter(Boolean).join(" · "), person: t.displayName, to: `/tenants/${t.id}` })),
      ...hits.forms.map((f) => ({ key: `form-${f.form.id}`, group: "Forms", label: f.form.title, meta: f.category.name, Icon: f.Icon, to: f.form.url, external: !f.form.url.startsWith("/") })),
      ...hits.pages.map((p) => ({ key: `page-${p.to}-${p.label}`, group: "Screens", label: p.label, Icon: p.Icon, to: p.to })),
    ];
  }, [q, hits, pinned, can]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const go = (r: Row | undefined) => {
    if (!r) return;
    if (r.external) window.open(r.to, "_blank", "noopener,noreferrer");
    else navigate(r.to);
    setOpen(false);
  };

  let lastGroup = "";
  return (
    <div className="lab-pal-wrap fixed inset-0 z-[70] flex items-start justify-center bg-[rgba(31,36,54,0.24)] px-3 pt-[12vh]" onMouseDown={() => setOpen(false)}>
      <div role="dialog" aria-label="Search and jump" className="lab-pal flex max-h-[70vh] w-full max-w-[640px] flex-col overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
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
              else if (e.key === "Escape") setOpen(false);
            }}
            placeholder="Search residents, forms and screens"
            aria-label="Search residents, forms and screens"
            className="min-w-0 flex-1 border-0 bg-transparent text-body-lg text-ink outline-none placeholder:text-muted"
          />
          <kbd className="rounded border border-hairline px-1.5 py-px text-micro font-semibold text-muted">Esc</kbd>
        </div>
        <div ref={listRef} className="overflow-y-auto p-1.5">
          {rows.length === 0 && <p className="px-3 py-4 text-label text-muted">Nothing matches “{q}”. Try a last name, a unit or a form's name.</p>}
          {rows.map((r, i) => {
            const head = r.group !== lastGroup ? (lastGroup = r.group) : null;
            const Icon = r.Icon;
            return (
              <div key={r.key}>
                {head && <div className="px-3 pb-1 pt-2.5 text-caption font-semibold text-muted">{head}</div>}
                <button
                  type="button"
                  data-row={i}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(r)}
                  className={cn("flex min-h-[40px] w-full items-center gap-3 rounded-input px-3 text-left touch:min-h-11", i === active && "bg-navsel/70")}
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
          <span>↑ ↓ to move</span>
          <span>Enter to open</span>
          <span>Ctrl K from anywhere</span>
        </div>
      </div>
    </div>
  );
}
