import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, CloudDownload, CloudOff, Eye, EyeOff, FlaskConical, Loader2, UserCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { unlockForm, type FormLock } from "@/lib/formLock";
import { OfflineSheet, offlineStatus, type useOfflineBarVisible } from "./OfflineBar";
import { useChromeName } from "./FormLock";
import { useViewAsStatus } from "./ViewAs";
import { t } from "@/lib/i18n";

/**
 * The shell's standing statuses, as one small glass pill in a corner instead of
 * strips across the top of the screen: this is a test site, the device is
 * saving the site for offline use (or is offline, or has entries waiting), an
 * admin is viewing as someone, the device is locked to a form.
 *
 * It floats over the page and takes no room, so nothing moves when a status
 * comes or goes. Collapsed it says each status in a word or two; a tap (or the
 * pointer resting on it, on a computer) opens a panel with the full wording and
 * the actions. The two actions that must never be more than one tap away, Stop
 * viewing and Show the dock, sit on the pill itself.
 *
 * Where it sits depends on the device, so it never covers a control. It is the
 * bottom-left corner everywhere there is one:
 * - a computer: at the foot of the sidebar (above your name);
 * - an iPad: in the dock's band, left of the dock and level with it, so it is
 *   over no part of the page. Squeezed (portrait, or many pinned forms) it says
 *   less; with no room left it rides the dock's top edge like a phone's;
 * - a phone: a slim pill riding the top edge of the dock at its left end, below
 *   a form's buttons and above the dock's icons (the right end has the badges);
 * - when there is no sidebar or dock (locked to a form, a form with the whole
 *   screen, the keyboard up): floating at the top of the screen.
 */

type OfflineState = ReturnType<typeof useOfflineBarVisible>;
type Tone = "amber" | "red" | "blue" | "green" | "violet" | "neutral";

interface ShellStatus {
  offline: OfflineState;
  lock: FormLock | null;
  testSite: boolean;
}

const StatusContext = createContext<ShellStatus | null>(null);

/** The shell hands its statuses down once; the pill reads them wherever it is mounted. */
export function StatusProvider({ value, children }: { value: ShellStatus; children: ReactNode }) {
  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>;
}

interface Item {
  key: string;
  tone: Tone;
  icon: ReactNode;
  /** A word or two, on the pill. */
  short: string;
  /** What's left of it where the pill is squeezed. */
  tiny?: string;
  /** How far along, 0–100, drawn as a ring instead of the icon. */
  progress?: number | null;
  /** Shown even where the pill keeps quiet (a form that has the whole screen): something is wrong, or there's a way out to offer. */
  urgent?: boolean;
  /** The one action that stays on the pill itself. */
  quick?: { label: string; run: () => void; busy?: boolean };
  /** The panel: its heading, the full wording, and the buttons. */
  title: string;
  body: ReactNode;
  actions?: ReactNode;
}

const TONE: Record<Tone, { text: string; dot: string }> = {
  amber: { text: "text-status-amberText", dot: "bg-status-amberDot" },
  red: { text: "text-status-redText", dot: "bg-status-redDot" },
  blue: { text: "text-status-blueText", dot: "bg-status-blueDot" },
  green: { text: "text-status-greenText", dot: "bg-status-greenDot" },
  violet: { text: "text-status-violetText", dot: "bg-status-violetDot" },
  neutral: { text: "text-muted", dot: "bg-muted" },
};

/** A small ring that fills as a download goes. */
function Ring({ value }: { value: number }) {
  const r = 6.5;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 18 18" className="h-[18px] w-[18px] shrink-0 -rotate-90" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" opacity="0.22" />
      <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${(Math.max(4, value) / 100) * c} ${c}`} className="transition-[stroke-dasharray] duration-500 motion-reduce:transition-none" />
    </svg>
  );
}

function useItems(openSaved: () => void, urgentOnly: boolean): { items: Item[]; dialogs: ReactNode } {
  const ctx = useContext(StatusContext);
  // What a lock hides: the nav bar on a computer, the dock on an iPad or phone.
  const desktop = useChromeName() === "nav bar";
  const viewAs = useViewAsStatus();
  const items: Item[] = [];
  if (!ctx) return { items, dialogs: null };

  // Most urgent first: it gets the words when there's only room for one set.
  const off = ctx.offline.visible ? offlineStatus(ctx.offline) : null;
  const offlineItem: Item | null = off && {
    key: "offline",
    urgent: off.kind === "failed" || off.kind === "offline",
    tone: off.tone,
    icon: off.kind === "failed" ? <AlertTriangle className="h-4 w-4" /> : off.kind === "offline" ? <CloudOff className="h-4 w-4" /> : off.kind === "uploading" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : off.kind === "downloading" ? <CloudDownload className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />,
    short: off.short,
    tiny: off.tiny,
    progress: off.progress,
    title: off.title,
    body: off.detail,
    actions: <Button size="sm" variant="secondary" onClick={openSaved}>{t("See what's saved on this device")}</Button>,
  };
  if (offlineItem && (off!.kind === "failed" || off!.kind === "offline")) items.push(offlineItem);

  if (viewAs) {
    items.push({
      key: "viewas",
      urgent: true,
      tone: viewAs.acting ? "red" : "violet",
      icon: viewAs.acting ? <UserCog className="h-4 w-4" /> : <Eye className="h-4 w-4" />,
      short: viewAs.acting ? t("Acting as {name}", { name: viewAs.firstName }) : t("Viewing as {name}", { name: viewAs.firstName }),
      quick: { label: t("Stop"), run: viewAs.stop, busy: viewAs.busy },
      title: viewAs.acting ? t("Acting as {name} ({role})", { name: viewAs.name, role: viewAs.roleName }) : t("Viewing as {name} ({role})", { name: viewAs.name, role: viewAs.roleName }),
      body: viewAs.acting ? t("Changes are made in their name and logged as {name}.", { name: viewAs.byName }) : t("You see the site as they do. Nothing can be changed."),
      actions: (
        <>
          <Button size="sm" variant="secondary" disabled={viewAs.busy} onClick={viewAs.stop}>{t("Stop viewing")}</Button>
          <Button size="sm" variant="ghost" disabled={viewAs.busy} onClick={viewAs.toggleActing}>{viewAs.acting ? t("View only") : t("Act as them")}</Button>
          {viewAs.hasForms && <Button size="sm" variant="ghost" disabled={viewAs.busy} onClick={viewAs.showForms}>{t("Forms")}</Button>}
          <Button size="sm" variant="ghost" disabled={viewAs.busy} onClick={viewAs.switchPerson}>{t("Switch")}</Button>
        </>
      ),
    });
  }

  if (ctx.lock) {
    items.push({
      key: "lock",
      urgent: true,
      tone: "neutral",
      icon: <EyeOff className="h-4 w-4" />,
      short: t("Locked"),
      quick: { label: desktop ? t("Show nav bar") : t("Show dock"), run: unlockForm },
      title: t("Locked to {form}", { form: ctx.lock.title }),
      body: desktop
        ? t("Only this form is open on this device, so it can be handed to a resident. Show the nav bar to get back to everything else.")
        : t("Only this form is open on this device, so it can be handed to a resident. Show the dock to get back to everything else."),
      actions: <Button size="sm" variant="secondary" onClick={unlockForm}><Eye className="h-3.5 w-3.5" /> {desktop ? t("Show nav bar") : t("Show dock")}</Button>,
    });
  }

  if (offlineItem && off!.kind !== "failed" && off!.kind !== "offline") items.push(offlineItem);

  if (ctx.testSite) {
    items.push({
      key: "test",
      tone: "amber",
      icon: <FlaskConical className="h-4 w-4" />,
      short: t("Test site"),
      title: t("Test site"),
      body: t("The residents here are made up. Don't enter real residents' information."),
    });
  }
  return { items: urgentOnly ? items.filter((i) => i.urgent) : items, dialogs: viewAs?.dialogs ?? null };
}

export type StatusPlacement = "sidebar" | "sidebar-collapsed" | "dock-phone" | "dock-tablet" | "float";

/** How many statuses get their words on the pill; the rest show as icons. */
const WORDS: Record<StatusPlacement, number> = { sidebar: 2, "sidebar-collapsed": 0, "dock-phone": 1, "dock-tablet": 2, float: 2 };

export function StatusPill({
  placement,
  className,
  urgentOnly = false,
  reserve = false,
}: {
  placement: StatusPlacement;
  className?: string;
  /** Only what can't wait (offline, entries refused, acting as someone, locked): for a form that has the whole screen. */
  urgentOnly?: boolean;
  /** Tell the page how wide the pill is (--status-float-w), so a phone's title beside it stops short of it instead of running under. */
  reserve?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [saved, setSaved] = useState(false);
  const ctx = useContext(StatusContext);
  const { items, dialogs } = useItems(useCallback(() => {
    setOpen(false);
    setPinned(false);
    setSaved(true);
  }, []), urgentOnly);
  const pillRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<React.CSSProperties | null>(null);
  const hover = useRef<number | undefined>(undefined);

  // The panel opens off the pill's nearest free side: up from the sidebar or the dock, down from the top of the screen.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = pillRef.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(340, window.innerWidth - 16);
      const left = Math.max(8, Math.min(placement === "float" ? r.right - width : r.left, window.innerWidth - width - 8));
      // Beside the dock the pill sits lower than the dock's top edge: the panel opens above the dock, not across its corner.
      const dock = placement.startsWith("dock") ? document.querySelector('[data-ui~="dock-bar"]')?.getBoundingClientRect() : null;
      const above = dock ? Math.min(r.top, dock.top) : r.top;
      setAt(placement === "float" ? { top: r.bottom + 8, left, width } : { bottom: window.innerHeight - above + 8, left, width });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, placement, items.length]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const target = e.target as Node;
      if (pillRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
      setPinned(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      setPinned(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  useEffect(() => () => window.clearTimeout(hover.current), []);

  // How many statuses get their words. It starts at what the place allows and drops, last first, while any word is
  // being cut short ("Viewing a… Tes…"): a whole status in words and the rest as icons reads better than two halves.
  const keys = items.map((i) => i.key).join(",");
  const [shown, setShown] = useState(WORDS[placement]);
  useLayoutEffect(() => {
    setShown(WORDS[placement]);
    const again = () => setShown(WORDS[placement]);
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [keys, placement]);
  useLayoutEffect(() => {
    const el = pillRef.current;
    if (!el || shown <= 1) return;
    const cut = [...el.querySelectorAll<HTMLElement>("[data-w]")].some((s) => s.offsetWidth > 0 && s.scrollWidth > s.clientWidth + 1);
    if (cut) setShown((n) => n - 1);
  });

  // Floating beside a phone's title, the pill says how much room it takes.
  useLayoutEffect(() => {
    const el = pillRef.current;
    if (!reserve || !el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--status-float-w", `${Math.ceil(el.offsetWidth) + 20}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--status-float-w");
    };
  }, [reserve, keys]);

  const sheet = ctx && <OfflineSheet state={ctx.offline} open={saved} onOpenChange={setSaved} />;
  if (!items.length) return <>{sheet}{dialogs}</>;

  // On a computer the pointer resting on the pill opens it; leaving closes it unless a click pinned it open.
  const rest = placement.startsWith("sidebar");
  const enter = () => {
    if (!rest) return;
    window.clearTimeout(hover.current);
    hover.current = window.setTimeout(() => setOpen(true), 180);
  };
  const leave = () => {
    if (!rest) return;
    window.clearTimeout(hover.current);
    if (!pinned) hover.current = window.setTimeout(() => setOpen(false), 260);
  };

  const top = items[0];
  const words = Math.min(shown, WORDS[placement]);
  // Squeezed, the pill keeps a count (12/39), or the first status's words when nothing on it needs the room more.
  const hasQuick = items.some((i) => i.quick);
  const spoken = items.map((i) => i.title).join(". ");

  return (
    <>
      <div
        ref={pillRef}
        role="status"
        data-ui="status-pill"
        data-tone={top.tone}
        data-placement={placement}
        onMouseEnter={enter}
        onMouseLeave={leave}
        className={cn("status-pill", placement === "sidebar-collapsed" && "status-pill-dot", className)}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={t("{status}. Show details.", { status: spoken })}
          onClick={() => {
            const next = !(open && pinned);
            setOpen(next);
            setPinned(next);
          }}
          className="status-pill-main"
        >
          {/* Folded to the sidebar's icons there's room for one: the most urgent, and how many there are. */}
          {(placement === "sidebar-collapsed" ? items.slice(0, 1) : items).map((i, n) => (
            <span key={i.key} className={cn("flex min-w-0 items-center gap-1.5", TONE[i.tone].text)}>
              {i.progress != null ? <Ring value={i.progress} /> : i.icon}
              {n < words && <span data-w={!i.tiny && n === 0 && !hasQuick ? "keep" : "long"} className="truncate text-ink">{i.short}</span>}
              {i.tiny && n < Math.max(1, words) && <span data-w="tiny" className="text-ink">{i.tiny}</span>}
            </span>
          ))}
          {placement === "sidebar-collapsed" && items.length > 1 && <span className="status-pill-count">{items.length}</span>}
        </button>
        {words > 0 &&
          items.filter((i) => i.quick).map((i) => (
            <button key={i.key} type="button" disabled={i.quick!.busy} onClick={i.quick!.run} className="status-pill-quick">
              {i.quick!.label}
            </button>
          ))}
      </div>

      {open && at && createPortal(
        <div ref={panelRef} role="dialog" aria-label={t("Site status")} style={at} onMouseEnter={enter} onMouseLeave={leave} className="status-panel glass-sheet fixed z-[60] rounded-panel p-1.5">
          {items.map((i) => (
            <section key={i.key} className="rounded-input px-3 py-2.5">
              <h3 className={cn("flex items-center gap-2 font-body text-label font-bold", TONE[i.tone].text)}>
                <span className="shrink-0">{i.icon}</span>
                <span className="text-ink">{i.title}</span>
              </h3>
              {i.body && <p className="mt-1 text-label text-muted">{i.body}</p>}
              {i.progress != null && (
                <div className="mt-2 h-1.5 overflow-hidden rounded-pill bg-ink/10" aria-hidden>
                  <div className={cn("h-full rounded-pill transition-[width] duration-500 motion-reduce:transition-none", TONE[i.tone].dot)} style={{ width: `${i.progress}%` }} />
                </div>
              )}
              {i.actions && <div className="mt-2.5 flex flex-wrap items-center gap-1.5">{i.actions}</div>}
            </section>
          ))}
        </div>,
        document.body
      )}
      {sheet}
      {dialogs}
    </>
  );
}
