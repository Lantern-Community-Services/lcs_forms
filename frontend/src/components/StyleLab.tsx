import { useCallback, useEffect, useRef, useState } from "react";
import { Palette, Minus, X } from "lucide-react";
import { usePrefs } from "@/lib/prefs";
import {
  STYLES, FONTS, effective, fontStack, loadLabFonts, readLab, setLab, tweaksOf, writeLab,
  type Chrome, type Density, type LabState, type Shadows, type Tweaks,
} from "@/lib/styleLab";

const BRANDS = ["#2c3453", "#0e7490", "#6d2873", "#166534", "#b42318", "#c2410c", "#0f766e", "#4338ca", "#111111"];
const TEXT: { v: number; label: string }[] = [{ v: -1, label: "Smaller" }, { v: 0, label: "Normal" }, { v: 1, label: "Larger" }, { v: 2, label: "Largest" }];
const DENSITY: { v: Density; label: string }[] = [{ v: "compact", label: "Compact" }, { v: "regular", label: "Regular" }, { v: "roomy", label: "Roomy" }];
const SHADOWS: { v: Shadows | undefined; label: string }[] = [{ v: undefined, label: "Style's" }, { v: "none", label: "None" }, { v: "soft", label: "Soft" }, { v: "deep", label: "Deep" }];
const CHROME: { v: Chrome; label: string }[] = [{ v: "own", label: "Style's" }, { v: "light", label: "Light" }, { v: "tinted", label: "Tinted" }, { v: "dark", label: "Dark" }, { v: "brand", label: "Brand" }];

/** Somewhere you type: the lab's keys ([ ] \) stay out of the way there. */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** Tells an open lab panel that the switch in Profile changed. */
export const LAB_EVENT = "ln-lab";

/**
 * The style lab's floating panel: pick a style, adjust it, hold to compare
 * with today's look. Shown only on a device that has switched the lab on.
 */
export function StyleLab() {
  const { dark, setDark } = usePrefs();
  const [state, setState] = useState<LabState>(readLab);
  const [compare, setCompare] = useState(false);
  const [copied, setCopied] = useState(false);
  const holdKey = useRef(false);

  useEffect(() => {
    const sync = () => setState(readLab());
    window.addEventListener(LAB_EVENT, sync);
    return () => window.removeEventListener(LAB_EVENT, sync);
  }, []);

  useEffect(() => writeLab(state), [state]);
  useEffect(() => {
    if (state.on) loadLabFonts();
  }, [state.on]);

  // On the next frame: the dark-mode preference puts its class on in its own
  // effect, which runs after this one (it belongs to a parent), and a tinted
  // menu is worked out for light or dark.
  useEffect(() => {
    const id = requestAnimationFrame(() => setLab(compare ? null : state));
    return () => cancelAnimationFrame(id);
  }, [state, compare, dark]);

  const pick = useCallback((id: string) => setState((s) => ({ ...s, style: id })), []);
  const step = useCallback((by: number) => setState((s) => {
    const i = STYLES.findIndex((x) => x.id === s.style);
    return { ...s, style: STYLES[(i + by + STYLES.length) % STYLES.length].id };
  }), []);
  const tweak = (patch: Partial<Tweaks>) =>
    setState((s) => {
      const next = { ...tweaksOf(s), ...patch };
      for (const k of Object.keys(next) as (keyof Tweaks)[]) if (next[k] === undefined) delete next[k];
      return { ...s, tweaks: { ...s.tweaks, [s.style]: next } };
    });

  // [ and ] step through the styles; hold \ to see today's look.
  useEffect(() => {
    if (!state.on) return;
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      if (e.key === "[") step(-1);
      else if (e.key === "]") step(1);
      else if (e.key === "\\" && !holdKey.current) {
        holdKey.current = true;
        setCompare(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "\\") {
        holdKey.current = false;
        setCompare(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [state.on, step]);

  if (!state.on) return null;

  const e = effective(state);
  const tw = tweaksOf(state);
  const style = e.style;
  const tweaked = Object.keys(tw).length > 0;

  if (!state.open) {
    return (
      <button type="button" className="labp-fab" onClick={() => setState((s) => ({ ...s, open: true }))} aria-label="Open the style lab">
        <Palette size={16} /> {style.name}
      </button>
    );
  }

  const copy = async () => {
    const text = JSON.stringify({ style: style.id, ...tw });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt("Copy these settings:", text);
    }
  };

  const hold = {
    onPointerDown: (ev: React.PointerEvent) => {
      (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
      setCompare(true);
    },
    onPointerUp: () => setCompare(false),
    onPointerCancel: () => setCompare(false),
    onLostPointerCapture: () => setCompare(false),
    onContextMenu: (ev: React.MouseEvent) => ev.preventDefault(),
  };

  return (
    <section className="labp" aria-label="Style lab">
      <div className="labp-head">
        <Palette size={16} aria-hidden />
        <span className="labp-title">Style lab</span>
        <span className="labp-kbd" aria-hidden><b>[</b><b>]</b> switch · hold <b>\</b> compare</span>
        <button type="button" className="labp-icon" aria-label="Minimise the style lab" onClick={() => setState((s) => ({ ...s, open: false }))}><Minus size={16} /></button>
        <button type="button" className="labp-icon" aria-label="Turn the style lab off" title="Turn the lab off (Profile, or ?lab=1, turns it back on)" onClick={() => setState((s) => ({ ...s, on: false }))}><X size={16} /></button>
      </div>

      <div className="labp-body">
        {[["Redesigns", "layout and look", STYLES.filter((s) => s.layout)], ["Styles", "look only", STYLES.filter((s) => !s.layout)]].map(([title, sub, list]) => (
          <div key={title as string}>
            <div className="labp-sec-h"><b>{title as string}</b><span>{sub as string}</span></div>
            <div className="labp-grid">
              {(list as typeof STYLES).map((s) => (
                <button key={s.id} type="button" className="labp-opt" aria-pressed={s.id === style.id} onClick={() => pick(s.id)} title={s.blurb}>
                  <Thumb style={s} />
                  <span className="labp-name">{s.name}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        <div className="labp-about">
          <strong>{style.name}</strong>
          <p>{style.blurb}</p>
          {style.layout && <small className="labp-layout-note">Changes the navigation and Home too. Hold to compare shows today's layout.</small>}
          <small>{e.headingFont === e.bodyFont ? e.headingFont : `${e.headingFont} titles, ${e.bodyFont} text`}{style.id === "native" && !tw.headingFont ? " (San Francisco on iPad and iPhone, Segoe UI on Windows)" : ""}</small>
        </div>

        <div className="labp-section">
          <div className="labp-section-title">
            <span>Adjust {style.name}</span>
            <button type="button" className="labp-link" disabled={!tweaked} onClick={() => setState((s) => ({ ...s, tweaks: { ...s.tweaks, [s.style]: {} } }))}>Reset</button>
          </div>

          <div className="labp-row">
            <span className="labp-label">Corners</span>
            <div className="labp-range">
              <input type="range" min={0} max={24} step={1} value={e.radius} aria-label="Corner rounding" onChange={(ev) => tweak({ radius: Number(ev.target.value) === style.radius ? undefined : Number(ev.target.value) })} />
              <output>{e.radius}px</output>
            </div>
          </div>

          <Seg label="Spacing" value={e.density} own={style.density ?? "regular"} options={DENSITY} onPick={(v) => tweak({ density: v === (style.density ?? "regular") ? undefined : v })} />
          <Seg label="Text size" value={e.text} own={style.text ?? 0} options={TEXT} onPick={(v) => tweak({ text: v === (style.text ?? 0) ? undefined : v })} />
          <Seg label="Shadows" value={e.shadows} own={undefined} options={SHADOWS} onPick={(v) => tweak({ shadows: v })} />
          <Seg<Chrome> label="Menu colour" value={e.chrome} own="own" options={CHROME} onPick={(v) => tweak({ chrome: v === "own" ? undefined : v })} />

          <div className="labp-row">
            <span className="labp-label">Brand colour</span>
            <div className="labp-swatches">
              <button type="button" className="labp-sw-own" aria-pressed={!tw.brand} onClick={() => tweak({ brand: undefined })}>Style's</button>
              {BRANDS.map((c) => (
                <button key={c} type="button" className="labp-sw" style={{ background: c }} aria-label={`Brand colour ${c}`} aria-pressed={tw.brand === c} onClick={() => tweak({ brand: c })} />
              ))}
              <input type="color" aria-label="Pick any brand colour" value={tw.brand ?? style.swatch.brand} onChange={(ev) => tweak({ brand: ev.target.value })} />
            </div>
          </div>

          <div className="labp-row">
            <span className="labp-label">Title font</span>
            <FontSelect value={tw.headingFont} own={style.heading} onPick={(f) => tweak({ headingFont: f })} />
          </div>
          <div className="labp-row">
            <span className="labp-label">Text font</span>
            <FontSelect value={tw.bodyFont} own={style.body} onPick={(f) => tweak({ bodyFont: f })} />
          </div>
          <div className="labp-row">
            <span className="labp-label">Dark mode</span>
            <div className="labp-seg">
              {style.forceDark ? (
                <button type="button" aria-pressed disabled>Always dark</button>
              ) : (
                <>
                  <button type="button" aria-pressed={!dark} onClick={() => setDark(false)}>Light</button>
                  <button type="button" aria-pressed={dark} onClick={() => setDark(true)}>Dark</button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="labp-foot">
        <button type="button" className="labp-btn" data-on={compare || undefined} {...hold}>Hold to see today's look</button>
        <button type="button" className="labp-btn" onClick={() => void copy()}>{copied ? "Copied" : "Copy settings"}</button>
        <p className="labp-note">Each style keeps its own adjustments. Only this device sees the lab.</p>
      </div>
    </section>
  );
}

function Seg<T>({ label, value, own, options, onPick }: { label: string; value: T; own: T; options: { v: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div className="labp-row">
      <span className="labp-label">{label}</span>
      <div className="labp-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.v)} type="button" aria-pressed={o.v === value} data-own={o.v === own && o.v !== undefined && o.v !== "own" ? "" : undefined} title={o.v === own ? "This style's own setting" : undefined} onClick={() => onPick(o.v)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function FontSelect({ value, own, onPick }: { value?: string; own: string; onPick: (font: string | undefined) => void }) {
  return (
    <select className="labp-select" value={value ?? ""} onChange={(ev) => onPick(ev.target.value || undefined)}>
      <option value="">Style's own ({own})</option>
      {FONTS.map((f) => (
        <option key={f} value={f} style={{ fontFamily: fontStack(f) }}>{f}</option>
      ))}
    </select>
  );
}

/** A thumbnail of the style: its menu, page, a card at its corner rounding, its title font and brand. */
function Thumb({ style }: { style: (typeof STYLES)[number] }) {
  const s = style.swatch;
  const r = Math.min(style.radius, 12);
  return (
    <span className="labp-thumb" style={{ background: s.canvas }} aria-hidden>
      <span className="labp-thumb-menu" style={{ background: s.chrome, borderRight: `1px solid ${s.line}33` }} />
      {s.mark && <span className="labp-thumb-dot" style={{ background: s.mark }} />}
      <span className="labp-thumb-page" style={{ background: style.id === "frosted" ? `linear-gradient(135deg, #dfe7ff, ${s.mark})` : s.canvas }}>
        <span className="labp-thumb-card" style={{ background: s.card, borderColor: s.line, borderRadius: `${r}px ${r}px 0 0`, color: s.ink }}>
          <span className="labp-thumb-aa" style={{ fontFamily: fontStack(style.heading) }}>Aa</span>
          <span className="labp-thumb-btn" style={{ background: s.brand, borderRadius: style.id === "sage" ? 99 : Math.min(r, 4) }} />
        </span>
      </span>
    </span>
  );
}

/** Profile's switch for the lab (Super Admins): on or off for this device. */
export function setLabOn(on: boolean) {
  writeLab({ ...readLab(), on, open: true });
  window.dispatchEvent(new Event(LAB_EVENT));
}

/** Whether this device has the lab on (Profile's switch). */
export const labIsOn = () => readLab().on;
