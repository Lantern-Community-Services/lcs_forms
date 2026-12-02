/**
 * Style lab: whole-site visual styles to try out before picking a refresh.
 *
 * A style is a class on <html> (`lab lab-<id>`) that styleLab.css hangs a
 * palette, fonts and a few signature touches on; the tweaks (corners, spacing,
 * text size, shadows, menu colour, brand colour, fonts) are CSS variables in
 * <html style>. Code-form frames copy <html>'s class and style attribute
 * (AppFrame), so the same look reaches them.
 *
 * Nothing here runs unless the lab has been switched on for this device
 * (?lab=1, or Profile → Appearance for a Super Admin). It is per device, in
 * localStorage, and changes nothing for anyone else.
 */
import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "./storage";

export type Density = "compact" | "regular" | "roomy";
export type Shadows = "none" | "soft" | "deep";
export type Chrome = "own" | "light" | "tinted" | "dark" | "brand";
/** The redesigns: a style that also changes the layout (navigation, Home). */
export type LayoutId = "command" | "workspace" | "topbar" | "glass" | "sites" | "guided";

export interface LabStyle {
  id: string;
  name: string;
  blurb: string;
  heading: string;
  body: string;
  radius: number;
  density?: Density;
  text?: number;
  /** The style's own menu colouring (a lab-ch-<id> block in styleLab.css), or plain light. */
  ownChrome?: boolean;
  forceDark?: boolean;
  /** A redesign: the navigation and Home change too, not just the look. */
  layout?: LayoutId;
  /** Colours for the picker's thumbnail. */
  swatch: { chrome: string; canvas: string; card: string; line: string; brand: string; ink: string; mark?: string };
}

const SYSTEM = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';

export const STYLES: LabStyle[] = [
  { id: "current", name: "Today's look", blurb: "What the site looks like now, for comparing.", heading: "Archivo", body: "Archivo", radius: 10,
    swatch: { chrome: "#fbfcfd", canvas: "#ffffff", card: "#ffffff", line: "#e2e6ee", brand: "#2c3453", ink: "#232a3a" } },
  // ── Redesigns (layout + look), from the concepts page. Brand fonts and colours throughout.
  { id: "command", layout: "command", name: "Command", blurb: "After Linear and Raycast: Home is an inbox you work through, and Ctrl K jumps anywhere.", heading: "Montserrat", body: "Source Sans 3", radius: 8,
    swatch: { chrome: "#f7f7f9", canvas: "#ffffff", card: "#ffffff", line: "#e3e5eb", brand: "#2c3454", ink: "#1f2436", mark: "#27728c" } },
  { id: "workspace", layout: "workspace", name: "Workspace", blurb: "After Notion and Tally: pages that read like documents, and your sites as a tree in the sidebar.", heading: "Lora", body: "Source Sans 3", radius: 8,
    swatch: { chrome: "#f3f1f3", canvas: "#ffffff", card: "#ffffff", line: "#e6e3e7", brand: "#2c3454", ink: "#2b2d38" } },
  { id: "topbar", layout: "topbar", name: "Top bar", blurb: "After GitHub and Stripe: no sidebar. Pick a site at the top, then tabs, totals and lists.", heading: "Montserrat", body: "Source Sans 3", radius: 8,
    swatch: { chrome: "#ffffff", canvas: "#f6f7f9", card: "#ffffff", line: "#d9dde5", brand: "#2c3454", ink: "#1f2436", mark: "#27728c" } },
  { id: "glass", layout: "glass", name: "Glass", blurb: "Frosted, finished: a floating see-through sidebar with lit edges over the brand colours.", heading: "Montserrat", body: "Source Sans 3", radius: 14,
    swatch: { chrome: "#f4f7fa", canvas: "#e4eef3", card: "#ffffff", line: "#dbe4ea", brand: "#2c3454", ink: "#1e2336", mark: "#9cba5c" } },
  { id: "sites", layout: "sites", name: "Site-first", blurb: "After Airbnb: start from your sites, with one search for residents, forms and screens.", heading: "Montserrat", body: "Source Sans 3", radius: 12,
    swatch: { chrome: "#ffffff", canvas: "#ffffff", card: "#ffffff", line: "#e1e3e8", brand: "#2c3454", ink: "#222738", mark: "#6baac4" } },
  { id: "guided", layout: "guided", name: "Guided", blurb: "After Typeform: one thing at a time, with big targets and letter keys.", heading: "Montserrat", body: "Source Sans 3", radius: 12, text: 1,
    swatch: { chrome: "#f6f5f7", canvas: "#f6f5f7", card: "#ffffff", line: "#e3e1e6", brand: "#2c3454", ink: "#1f2436", mark: "#6baac4" } },
  { id: "civic", name: "Civic", blurb: "Public-service clarity: square corners, strong field outlines, a bar beside the page you're on.", heading: "Public Sans", body: "Public Sans", radius: 4,
    swatch: { chrome: "#ffffff", canvas: "#ffffff", card: "#ffffff", line: "#c9cccf", brand: "#005ea2", ink: "#1b1b1b" } },
  { id: "lantern", name: "Lantern", blurb: "A night-blue menu with a warm lantern-light highlight. Pages stay light.", heading: "Albert Sans", body: "Albert Sans", radius: 8, ownChrome: true,
    swatch: { chrome: "#141c36", canvas: "#ffffff", card: "#ffffff", line: "#e2e6ee", brand: "#22305c", ink: "#1c2233", mark: "#f6c35b" } },
  { id: "native", name: "iPad native", blurb: "Like a built-in iPad app: grouped grey background, the device's own font, blue selection.", heading: "System", body: "System", radius: 12, ownChrome: true,
    swatch: { chrome: "#f6f6f8", canvas: "#f2f2f7", card: "#ffffff", line: "#e5e5ea", brand: "#0071e3", ink: "#1c1c1e" } },
  { id: "compact", name: "Compact", blurb: "Tighter spacing and smaller titles, so more fits on a computer screen.", heading: "IBM Plex Sans", body: "IBM Plex Sans", radius: 4, density: "compact",
    swatch: { chrome: "#f7f8fa", canvas: "#ffffff", card: "#ffffff", line: "#e4e7ec", brand: "#3451b2", ink: "#1c2024" } },
  { id: "report", name: "Case file", blurb: "Serif page titles and ruled sections, like a printed case file.", heading: "Newsreader", body: "Source Sans 3", radius: 2, text: 1,
    swatch: { chrome: "#ffffff", canvas: "#ffffff", card: "#ffffff", line: "#1a1d21", brand: "#1f4e5f", ink: "#1a1d21" } },
  { id: "transit", name: "Wayfinding", blurb: "A black menu with coloured route dots, after New York transit signs.", heading: "Overpass", body: "Overpass", radius: 4, ownChrome: true,
    swatch: { chrome: "#000000", canvas: "#ffffff", card: "#ffffff", line: "#d9d9d9", brand: "#000000", ink: "#111111", mark: "#fccc0a" } },
  { id: "ink", name: "Ink", blurb: "Black, white and greys. Colour only shows up where it means something.", heading: "Instrument Sans", body: "Instrument Sans", radius: 6,
    swatch: { chrome: "#fafafa", canvas: "#ffffff", card: "#ffffff", line: "#e5e5e5", brand: "#171717", ink: "#171717" } },
  { id: "sage", name: "Sage", blurb: "A calm green-grey page with floating cards, roomier spacing and easy-reading type.", heading: "Lexend", body: "Lexend", radius: 12, density: "roomy",
    swatch: { chrome: "#e6ede5", canvas: "#f1f5f0", card: "#ffffff", line: "#e1e8e1", brand: "#2f6b4f", ink: "#1e2b24" } },
  { id: "night", name: "Night shift", blurb: "Dark all the time, with low-glare amber, for overnight staff.", heading: "Red Hat Display", body: "Red Hat Text", radius: 8, text: 1, forceDark: true,
    swatch: { chrome: "#0b0f19", canvas: "#111725", card: "#1a2133", line: "#2a3347", brand: "#f0b44c", ink: "#e8ecf4" } },
  { id: "bold", name: "Bold", blurb: "Thick outlines, hard shadows and a yellow menu. Loud on purpose.", heading: "Bricolage Grotesque", body: "Hanken Grotesk", radius: 6, ownChrome: true,
    swatch: { chrome: "#ffe14d", canvas: "#ffffff", card: "#ffffff", line: "#111111", brand: "#2d5bff", ink: "#111111" } },
  { id: "spectrum", name: "Colour-coded", blurb: "Every area and form gets its own colour, so you can find things by colour.", heading: "Onest", body: "Onest", radius: 10,
    swatch: { chrome: "#ffffff", canvas: "#f5f6f9", card: "#ffffff", line: "#e6e8ee", brand: "#3f3d9e", ink: "#1a1c28", mark: "#16a34a" } },
  { id: "frosted", name: "Frosted", blurb: "A see-through menu and dock over a soft wash of colour.", heading: "Plus Jakarta Sans", body: "Plus Jakarta Sans", radius: 14, ownChrome: true,
    swatch: { chrome: "#f4f6fd", canvas: "#e9eefb", card: "#ffffff", line: "#dde3f0", brand: "#3b5bdb", ink: "#191e30", mark: "#c9b8f5" } },
  { id: "clear", name: "High legibility", blurb: "Black on white, thick outlines, bigger text and a bright yellow focus.", heading: "Inclusive Sans", body: "Inclusive Sans", radius: 6, text: 2,
    swatch: { chrome: "#ffffff", canvas: "#ffffff", card: "#ffffff", line: "#000000", brand: "#0b3d91", ink: "#000000" } },
];

/** Every font a style uses or the font pickers offer. "System" is the device's own. */
export const FONTS = [
  "Archivo", "Public Sans", "Albert Sans", "IBM Plex Sans", "Source Sans 3", "Overpass", "Instrument Sans", "Lexend",
  "Red Hat Text", "Red Hat Display", "Hanken Grotesk", "Bricolage Grotesque", "Onest", "Plus Jakarta Sans",
  "Inclusive Sans", "Figtree", "Newsreader", "Montserrat", "Lora", "System",
] as const;

const WEIGHTS: Record<string, string> = {
  Archivo: "400;500;600;700;800", "IBM Plex Sans": "400;500;600;700", "Source Sans 3": "400;500;600;700", "Instrument Sans": "400;500;600;700",
  Lexend: "400;500;600;700", "Red Hat Text": "400;500;600;700", "Red Hat Display": "500;600;700;800", "Bricolage Grotesque": "400;600;700;800",
  "Inclusive Sans": "400;500;600;700", Newsreader: "400;500;600;700", Montserrat: "500;600;700;800", Lora: "400;500;600;700",
};

/** One stylesheet for all of them: the browser only downloads a font file once something uses it. */
export const LAB_FONTS_URL =
  "https://fonts.googleapis.com/css2?" +
  FONTS.filter((f) => f !== "System")
    .map((f) => `family=${f.replace(/ /g, "+")}:wght@${WEIGHTS[f] ?? "400;500;600;700;800"}`)
    .join("&") +
  "&display=swap";

export const fontStack = (name: string) =>
  name === "System" ? SYSTEM : name === "Newsreader" || name === "Lora" ? `"${name}", Georgia, serif` : `"${name}", system-ui, sans-serif`;

/** Adjustments over a style. Each style keeps its own, so going back to one finds it as you left it. */
export interface Tweaks {
  radius?: number;
  density?: Density;
  text?: number;
  shadows?: Shadows;
  chrome?: Chrome;
  brand?: string;
  headingFont?: string;
  bodyFont?: string;
}

export interface LabState {
  on: boolean;
  open: boolean;
  style: string;
  tweaks: Record<string, Tweaks>;
}

const KEY = "ln.lab";
const DEFAULT: LabState = { on: false, open: true, style: "current", tweaks: {} };

export function readLab(): LabState {
  try {
    const raw = readStorage(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<LabState>) : {};
    return { ...DEFAULT, ...parsed, tweaks: parsed.tweaks && typeof parsed.tweaks === "object" ? parsed.tweaks : {} };
  } catch {
    return DEFAULT;
  }
}

export function writeLab(state: LabState) {
  writeStorage(KEY, JSON.stringify(state));
}

export const styleOf = (id: string) => STYLES.find((s) => s.id === id) ?? STYLES[0];

export const tweaksOf = (state: LabState): Tweaks => state.tweaks[state.style] ?? {};

/** The settings in effect: the style's own values with the tweaks over them. */
export function effective(state: LabState) {
  const style = styleOf(state.style);
  const tw = tweaksOf(state);
  return {
    style,
    radius: tw.radius ?? style.radius,
    density: tw.density ?? style.density ?? "regular",
    text: tw.text ?? style.text ?? 0,
    shadows: tw.shadows,
    chrome: tw.chrome ?? "own",
    brand: tw.brand,
    headingFont: tw.headingFont ?? style.heading,
    bodyFont: tw.bodyFont ?? style.body,
  };
}

/** A stable colour slot (0–7) for a nav item or form, for the colour-coded styles. */
export function hueOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h % 8;
}

// ── Colour helpers (tinted / brand menus, a picked brand colour) ─────────────

type RGB = [number, number, number];
const hexRgb = (hex: string): RGB => {
  const v = hex.replace("#", "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
};
const mix = (a: RGB, b: RGB, amount: number): RGB => a.map((v, i) => Math.round(v * amount + b[i] * (1 - amount))) as RGB;
const t = (c: RGB) => c.join(" ");
function luminance(c: RGB) {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const isLight = (c: RGB) => luminance(c) > 0.179;
const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

function brandVars(hex: string): Record<string, string> {
  const c = hexRgb(hex);
  const light = isLight(c);
  let d = c;
  for (let i = 0; i < 16 && (luminance(d) + 0.05) / (luminance([15, 15, 15]) + 0.05) < 3; i++) d = mix(d, WHITE, 0.9);
  return {
    "--lab-brand": t(c), "--lab-brand-600": t(mix(c, BLACK, 0.82)), "--lab-brand-700": t(mix(c, BLACK, 0.65)),
    "--lab-on-brand": light ? "17 17 17" : "255 255 255",
    "--lab-accent": light ? t(mix(c, BLACK, 0.45)) : t(c),
    "--lab-navsel": t(mix(c, WHITE, 0.16)),
    "--lab-brand-d": t(d), "--lab-on-brand-d": isLight(d) ? "17 17 17" : "255 255 255",
    "--lab-accent-d": t(mix(c, WHITE, 0.45)), "--lab-navsel-d": t(mix(c, [15, 15, 15], 0.32)),
  };
}

/** Menu colours worked out from the brand colour: a pale tint, or the brand itself. */
function chromeVars(kind: "tinted" | "brand", hex: string, dark: boolean): Record<string, string> {
  const c = hexRgb(hex);
  if (kind === "tinted") {
    const bg = dark ? mix(c, [8, 8, 8], 0.18) : mix(c, WHITE, 0.1);
    return {
      "--ch-bg": t(bg), "--ch-ink": dark ? "240 240 240" : "28 30 38", "--ch-muted": dark ? "176 180 190" : t(mix(c, [70, 74, 86], 0.35)),
      "--ch-hairline": t(dark ? mix(c, [20, 20, 20], 0.3) : mix(c, WHITE, 0.2)), "--ch-navsel": t(dark ? mix(c, [15, 15, 15], 0.4) : mix(c, WHITE, 0.24)),
      "--ch-rowhover": t(dark ? mix(c, [15, 15, 15], 0.25) : mix(c, WHITE, 0.14)), "--ch-accent": dark ? t(mix(c, WHITE, 0.5)) : t(isLight(c) ? mix(c, BLACK, 0.45) : c),
      "--ch-surface": dark ? t(mix(c, [20, 20, 20], 0.12)) : "255 255 255", "--ch-fieldline": dark ? "110 110 116" : t(mix(c, [110, 116, 130], 0.3)),
      "--ch-brand": t(c), "--ch-on-brand": isLight(c) ? "17 17 17" : "255 255 255", "--ch-logo": "none",
    };
  }
  const bg = dark ? mix(c, BLACK, 0.55) : isLight(c) ? c : mix(c, BLACK, 0.92);
  const onLight = isLight(bg);
  return {
    "--ch-bg": t(bg), "--ch-ink": onLight ? "17 17 17" : "255 255 255", "--ch-muted": onLight ? t(mix(bg, BLACK, 0.35)) : t(mix(bg, WHITE, 0.25)),
    "--ch-hairline": t(mix(bg, onLight ? BLACK : WHITE, 0.82)), "--ch-navsel": t(mix(bg, onLight ? BLACK : WHITE, 0.78)),
    "--ch-rowhover": t(mix(bg, onLight ? BLACK : WHITE, 0.88)), "--ch-accent": onLight ? "17 17 17" : "255 255 255",
    "--ch-surface": t(mix(bg, onLight ? WHITE : BLACK, 0.7)), "--ch-fieldline": t(mix(bg, onLight ? BLACK : WHITE, 0.55)),
    "--ch-brand": onLight ? "17 17 17" : "255 255 255", "--ch-on-brand": onLight ? "255 255 255" : t(bg),
    "--ch-logo": onLight ? "none" : "brightness(0) invert(1)",
  };
}

const SHADOWS: Record<Shadows, Record<string, string>> = {
  none: { "--lab-sh-card": "none", "--lab-sh-panel": "0 6px 20px rgba(20,24,36,.12)" },
  soft: { "--lab-sh-card": "0 1px 2px rgba(20,24,36,.05), 0 4px 14px rgba(20,24,36,.06)", "--lab-sh-panel": "0 16px 44px rgba(20,24,36,.14)" },
  deep: { "--lab-sh-card": "0 2px 4px rgba(20,24,36,.06), 0 12px 28px rgba(20,24,36,.12)", "--lab-sh-panel": "0 24px 64px rgba(20,24,36,.26)" },
};

const ROOT_SIZE: Record<Density, string> = { compact: "14px", regular: "", roomy: "17px" };

let applied: string[] = [];
let forcedDark = false;

const prefersDark = () => {
  const v = readStorage("ln.dark");
  return v === null ? window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false : v === "1";
};

/** Put the lab's classes and variables on <html>, or take them all off (null). */
export function applyLab(state: LabState | null) {
  const root = document.documentElement;
  for (const cls of [...root.classList]) if (cls === "lab" || cls.startsWith("lab-")) root.classList.remove(cls);
  for (const key of applied) root.style.removeProperty(key);
  applied = [];
  if (forcedDark) {
    root.classList.toggle("dark", prefersDark());
    forcedDark = false;
  }
  if (!state?.on) return;

  const e = effective(state);
  const set = (vars: Record<string, string>) => {
    for (const [k, v] of Object.entries(vars)) {
      if (!v) continue;
      root.style.setProperty(k, v);
      applied.push(k);
    }
  };

  root.classList.add("lab");
  if (e.style.id !== "current") root.classList.add(`lab-${e.style.id}`);
  if (e.style.forceDark && !root.classList.contains("dark")) {
    root.classList.add("dark");
    forcedDark = true;
  }

  set({
    "--lab-r": `${e.radius}px`,
    "--lab-fs": `${e.text}px`,
    "font-size": ROOT_SIZE[e.density],
  });
  const tw = tweaksOf(state);
  if (tw.shadows) set(SHADOWS[tw.shadows]);
  if (tw.headingFont) set({ "--font-heading": fontStack(tw.headingFont) });
  if (tw.bodyFont) set({ "--font-body": fontStack(tw.bodyFont) });
  if (tw.brand) {
    root.classList.add("lab-brand");
    set(brandVars(tw.brand));
  }

  // Menu colouring: the style's own, or one picked in the lab.
  const brandHex = tw.brand ?? e.style.swatch.brand;
  const chrome = e.chrome === "own" ? (e.style.ownChrome ? e.style.id : "light") : e.chrome;
  if (chrome !== "light") {
    root.classList.add("lab-chrome", `lab-ch-${chrome}`);
    if (chrome === "tinted" || chrome === "brand") set(chromeVars(chrome, brandHex, root.classList.contains("dark")));
  }
}

/** The lab's switch, from the address bar: ?lab=1 turns it on for this device, ?lab=0 off. */
export function labFromUrl(): LabState {
  const state = readLab();
  if (typeof window === "undefined") return state;
  const param = new URLSearchParams(window.location.search).get("lab");
  if (param === "1" && !state.on) {
    const next = { ...state, on: true, open: true };
    writeLab(next);
    return next;
  }
  if (param === "0" && state.on) {
    const next = { ...state, on: false };
    writeLab(next);
    return next;
  }
  return state;
}

let current: LabState | null = null;
const listeners = new Set<() => void>();

/** Apply, and remember it so a style that is always dark stays dark (below). */
export function setLab(state: LabState | null) {
  current = state;
  applyLab(state);
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const layoutNow = (): LayoutId | null => (current?.on ? styleOf(current.style).layout ?? null : null);

/** The redesign in effect on this device (null: today's layout). "Hold to compare" shows today's. */
export function useLabLayout(): LayoutId | null {
  return useSyncExternalStore(subscribe, layoutNow, () => null);
}

/** Opens the command menu (components/lab/LabPalette) from anywhere. */
export const openLabPalette = () => window.dispatchEvent(new Event("lab-palette"));

/** The fonts the styles use, added to the page once the lab is on. */
export function loadLabFonts() {
  if (document.getElementById("lab-fonts")) return;
  const link = document.createElement("link");
  link.id = "lab-fonts";
  link.rel = "stylesheet";
  link.href = LAB_FONTS_URL;
  document.head.appendChild(link);
}

// Before the first paint, so a reload doesn't flash today's look.
if (typeof document !== "undefined") {
  const initial = labFromUrl();
  if (initial.on) loadLabFonts();
  setLab(initial);
  // The dark-mode preference re-applies its class whenever it changes (prefs.tsx);
  // a style that is always dark puts it straight back.
  new MutationObserver(() => {
    const root = document.documentElement;
    if (current?.on && styleOf(current.style).forceDark && !root.classList.contains("dark")) {
      root.classList.add("dark");
      forcedDark = true;
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}
