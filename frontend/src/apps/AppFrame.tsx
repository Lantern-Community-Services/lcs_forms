import { MAX_UPLOAD_BYTES } from "@/lib/upload";
import { previewFile } from "./filePreview";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API_BASE, ApiError } from "@/lib/api";
import { isOnline, onConnectivityChange, storeAnswer, storedAnswer } from "@/lib/offline";
import { loadTenants } from "@/lib/rosterStore";
import { useToast } from "@/components/ui/toast";
import { Dialog, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { ExternalLink } from "lucide-react";
import type { Site, Tenant } from "@/lib/types";
import { runtimeApi, shareApi, submitAppEntry, type AppRuntime, type PageWidth } from "./api";
import { entryDeviceKind, forcedDevice } from "@/lib/device";
import { mobileBrowser, printPdf } from "@/lib/exportPipeline";
import { discard, enqueue, localFile, onQueueChange, queueStatus, retryFailed, saveLocalFile } from "./queue";
import { CameraCapture, shrinkImage, type CameraRequest } from "./CameraCapture";
import { BarcodeScanner, type BarcodeRequest, type BarcodeScan } from "./BarcodeScanner";
import { ExportEntriesDialog, readPreset, type ExportPreset } from "./ExportEntries";
import { FONTS_URL } from "@/lib/fonts";
import { attachFrame, frameLoaded, fromFrame, startTutorialFromFrame, tourActive, type FrameCommand, type FrameReport } from "@/lib/tour/frameBridge";
import { t, tc } from "@/lib/i18n";
import { useSiteWords } from "@/lib/languages";

/**
 * One page of a code form, in a sandboxed iframe.
 *
 * sandbox="allow-scripts" without allow-same-origin gives the frame an opaque
 * origin: it can't read this app's cookies, storage or DOM, and its CSP blocks
 * network requests. The page reaches data only by asking this component
 * (postMessage), which makes each request itself — as the signed-in person,
 * through the same API and permission checks as the rest of the app.
 *
 * With `shareToken` (a form opened through someone's share link, signed out)
 * only GUEST_CALLS answer, through the share link's own API (shareApi): the
 * page can file its entry, upload photos and call the actions form.json
 * allows, and nothing else of the app.
 */

/** What a page opened through a share link may ask for. Everything else is refused. */
const GUEST_CALLS = new Set([
  "app.navigate", "app.setParams", "app.toast", "app.focus", "app.setLanguage", "roster.sites", "entries.create", "files.upload", "files.read", "files.preview", "device.takePhoto", "device.scanBarcode", "device.location",
  "local.get", "local.set", "local.remove", "actions.call", "queue.status", "tutorial.active",
]);

export interface ConsoleLine {
  level: "log" | "info" | "warn" | "error";
  text: string;
  source: "page" | "server";
  at: number;
}

/** A page's app.export / app.print(spec) file, built on the server from what the page sends. */
async function buildAppExport(slug: string, draft: boolean, spec: Record<string, unknown>, print = false) {
  const qs = new URLSearchParams({ ...(draft ? { draft: "1" } : {}), ...(print ? { print: "1" } : {}) });
  const res = await fetch(`${API_BASE}/apps/${slug}/export${qs.size ? `?${qs}` : ""}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(spec),
  });
  if (!res.ok) {
    const out = await res.json().catch(() => ({}));
    throw new ApiError(res.status, out?.error ?? (print ? t("The printout couldn't be made.") : t("The export failed.")), out?.details);
  }
  const name = decodeURIComponent(/filename="?([^"]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "export");
  return { blob: await res.blob(), name };
}

const nyDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const BREAKPOINTS = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };

export type DeviceKind = "phone" | "tablet" | "desktop";
export interface DeviceInfo {
  kind: DeviceKind;
  orientation: "portrait" | "landscape";
  /** The device's window, not the frame. */
  width: number;
  height: number;
  touch: boolean;
  /** Breakpoints the window is at or past, as in the app: ["sm", "md"]. */
  breakpoints: string[];
}

/**
 * What the page is being used on. A touch device with a short side under 600px
 * is a phone and any other touch device a tablet (iPads report themselves as
 * Macs, but their pointer is coarse). Without touch, a window under 768px
 * counts as a phone and anything wider as a desktop.
 */
export function deviceInfo(): DeviceInfo {
  const width = window.innerWidth;
  const height = window.innerHeight;
  // A device preview frame says what it's standing in for (lib/device.ts).
  const forced = forcedDevice();
  const touch = forced ? forced !== "desktop" : window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const short = Math.min(window.screen?.width ?? width, window.screen?.height ?? height);
  const kind: DeviceKind = forced ?? (touch ? (short < 600 ? "phone" : "tablet") : width < 768 ? "phone" : "desktop");
  return { kind, orientation: height >= width ? "portrait" : "landscape", width, height, touch, breakpoints: Object.entries(BREAKPOINTS).filter(([, px]) => width >= px).map(([k]) => k) };
}

function themeSnapshot() {
  const root = document.documentElement;
  return { className: root.className, dataTheme: root.dataset.theme ?? "", style: root.getAttribute("style") ?? "" };
}

/**
 * The runtime, fetched once and written into every frame. A sandboxed frame
 * has an opaque origin, and browsers refuse its requests to a local address
 * (and it has no network by design anyway), so nothing is loaded by URL.
 */
let assets: Promise<{ js: string; css: string }> | null = null;
function runtimeAssets() {
  assets ??= Promise.all([fetch("/app-runtime/runtime.js").then((r) => r.text()), fetch("/app-runtime/runtime.css").then((r) => r.text())]).then(([js, css]) => ({ js, css }));
  assets.catch(() => (assets = null));
  return assets;
}

/** Keep embedded code from closing its own tag early. */
const noClose = (s: string, tag: "script" | "style") => s.replace(new RegExp(`</${tag}`, "gi"), `<\\/${tag}`);

/** The page's code for this kind of device: its own view (form.json "views") when it has one. */
export const codeKey = (runtime: AppRuntime, page: string, kind: DeviceKind) => (runtime.code[`${page}@${kind}`] !== undefined ? `${page}@${kind}` : page);

/** A page narrower than its frame: its content's column (AppHostPage), the frame itself staying full width. */
const COLUMN_PX: Record<PageWidth, number | null> = { narrow: 760, tablet: 1024, wide: 1240, full: null };

function srcDoc(runtime: AppRuntime, key: string, base: { js: string; css: string }, device: DeviceInfo, column?: PageWidth) {
  const code = noClose(runtime.code[key] ?? "", "script");
  const theme = themeSnapshot();
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  // A scrolling page keeps the scrollbar's space, so content that grows or shrinks doesn't shift the width.
  const fullHeight = runtime.pages.find((p) => p.id === key.split("@")[0])?.fullHeight;
  const gutter = fullHeight || device.kind !== "desktop" ? "" : "html{scrollbar-gutter:stable}";
  const px = column ? COLUMN_PX[column] : null;
  const columnCss = px ? `#root{max-width:${px}px;margin-left:auto;margin-right:auto}` : "";
  return `<!doctype html><html class="${esc(theme.className)}" data-theme="${esc(theme.dataTheme)}" data-device="${device.kind}" data-orientation="${device.orientation}" data-bp="${device.breakpoints.join(" ")}" style="${esc(theme.style)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src https: data: blob:; media-src data: blob:">
<link rel="stylesheet" href="${FONTS_URL}">
<style>${noClose(base.css, "style")}</style>
<style>html,body{height:100%;margin:0;background:transparent}body{color:rgb(var(--c-ink));font-family:var(--font-body)}#root{min-height:100%}${gutter}${columnCss}${noClose(runtime.css, "style")}</style>
<script>${noClose(base.js, "script")}</script>
</head><body><div id="root"></div><script>${code}</script></body></html>`;
}

/** The page's languages for its context: the one it's shown in (one it offers), the others it offers, and that one's words. */
function frameLanguage(runtime: AppRuntime, lang: string | undefined) {
  const languages = (runtime.languages ?? []).map(({ code, name, native, dir }) => ({ code, name, native, dir }));
  const own = languages[0]?.code ?? "en";
  const shown = lang && languages.some((l) => l.code === lang) ? lang : own;
  return { lang: shown, languages, strings: shown === own ? {} : runtime.strings?.[shown] ?? {} };
}

export function AppFrame({
  runtime,
  slug,
  draft,
  page,
  params,
  onNavigate,
  onSetParams,
  onFocus,
  onConsole,
  className,
  shareToken,
  column,
  lang,
  onLanguage,
}: {
  runtime: AppRuntime;
  slug: string;
  draft: boolean;
  page: string;
  params: Record<string, string>;
  onNavigate: (page: string, params: Record<string, string>) => void;
  onSetParams: (params: Record<string, string>) => void;
  /** The page asked for full screen, or to leave it (SDK app.focus). */
  onFocus?: (on: boolean) => void;
  onConsole?: (line: ConsoleLine) => void;
  className?: string;
  /** Opened through this share link, not signed in: see GUEST_CALLS. */
  shareToken?: string;
  /** Draw the page in a centred column this wide inside a wider frame (a code form's sheet on a computer). */
  column?: PageWidth;
  /** The language the page is shown in (lib/languages.tsx useFormLanguage); left out: the form's own. */
  lang?: string;
  /** The page switched language itself (useLanguage().setLanguage in @lcs/sdk). */
  onLanguage?: (code: string) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const toast = useToast();
  const navigate = useNavigate();
  const [base, setBase] = useState<{ js: string; css: string } | null>(null);
  // device.takePhoto(): the camera dialog, and who's waiting on it.
  const [camera, setCamera] = useState<CameraRequest | null>(null);
  const cameraDone = useRef<((f: File | null) => void) | null>(null);
  // device.scanBarcode() / scanBarcodes(): the scanner, and who's waiting on it.
  const [scanner, setScanner] = useState<BarcodeRequest | null>(null);
  const scannerDone = useRef<((scans: BarcodeScan[] | null) => void) | null>(null);
  // app.exportEntries(): the entries export dialog, starting from what the page passed.
  const [exportPreset, setExportPreset] = useState<ExportPreset | null>(null);
  // app.openLink(): the link to offer as a button when the browser blocked the new tab.
  const [linkPrompt, setLinkPrompt] = useState<string | null>(null);
  const [baseError, setBaseError] = useState(false);
  useEffect(() => {
    runtimeAssets().then(setBase, () => setBaseError(true));
  }, []);
  const [device, setDevice] = useState(deviceInfo);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setDevice((d) => {
        const n = deviceInfo();
        return JSON.stringify(n) === JSON.stringify(d) ? d : n;
      }), 120);
    };
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
  const key = codeKey(runtime, page, device.kind);
  // The document only changes with the code; size and orientation are sent live.
  const doc = useMemo(() => (base ? srcDoc(runtime, key, base, device, column) : ""), [runtime.hash, key, base, column]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef({ runtime, params, page, onNavigate, onSetParams, onFocus, onConsole, device, lang, onLanguage });
  latest.current = { runtime, params, page, onNavigate, onSetParams, onFocus, onConsole, device, lang, onLanguage };

  const send = (msg: Record<string, unknown>) => ref.current?.contentWindow?.postMessage({ __lcsHost: 1, ...msg }, "*");

  // The site's own words in the language the page is shown in, for the site's pieces the frame shows (charts,
  // date ranges, dialogs). The site language's words are already loaded; another one's are one request.
  // Share-link guests aren't signed in: those pieces stay English for them.
  const shown = frameLanguage(runtime, lang).lang;
  const siteWords = useSiteWords(shown, shown !== "en" && !shareToken);
  const words = shown === "en" ? undefined : siteWords.data?.site;
  const frameWords = useRef({ lang: shown, dir: "ltr", words });
  frameWords.current = { lang: shown, dir: runtime.languages?.find((l) => l.code === shown)?.dir ?? "ltr", words };
  const sendWords = () => send({ t: "siteWords", ...frameWords.current, words: frameWords.current.words ?? {} });

  // The guided tutorial's line into this frame (lib/tour/frameBridge.ts).
  const tourFrame = useRef({ element: () => ref.current, send: (msg: FrameCommand) => send(msg) }).current;
  useEffect(() => attachFrame(tourFrame), [tourFrame]);

  const context = () => {
    const l = latest.current;
    return {
      user: l.runtime.user,
      form: { id: l.runtime.form.id, slug: l.runtime.form.slug, title: l.runtime.form.title, version: l.runtime.form.version, draft: l.runtime.form.draft },
      page: l.page,
      params: l.params,
      pages: l.runtime.pages.filter((p) => !p.hidden).map((p) => ({ id: p.id, label: p.label })),
      online: isOnline(),
      today: nyDay(),
      device: l.device,
      // Off for share-link guests: the reading is billed to the site and needs a signed-in person.
      ai: { receipts: Boolean(l.runtime.ai?.receipts) && !shareToken },
      // Barcode lookups (products.lookup): signed-in people only, like the readings.
      products: Boolean(l.runtime.products) && !shareToken,
      // useLanguage(): the language it's shown in, the ones it offers, and that language's words (lang/<code>.json).
      ...frameLanguage(l.runtime, l.lang),
    };
  };

  // Keep the page's idea of the URL, the connection and the theme current. The words go first, so the
  // page redraws in the new language with them.
  useEffect(() => sendWords(), [shown, words]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => send({ t: "context", context: context() }), [params, page, device, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const push = () => send({ t: "context", context: context() });
    // The app's own reading of the connection (lib/offline.ts): site Wi-Fi with no internet still says navigator.onLine.
    const offConn = onConnectivityChange(push);
    const mo = new MutationObserver(() => send({ t: "theme", theme: themeSnapshot() }));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    const offQueue = onQueueChange(() => void queueStatus(slug).then((s) => send({ t: "event", name: "queue", payload: s })));
    return () => {
      offConn();
      mo.disconnect();
      offQueue();
    };
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const log = (level: ConsoleLine["level"], text: string, source: ConsoleLine["source"] = "page") => latest.current.onConsole?.({ level, text, source, at: Date.now() });
    const serverLogs = (logs?: string[]) => logs?.forEach((l) => log(l.startsWith("error:") ? "error" : l.startsWith("warn:") ? "warn" : "log", l, "server"));

    /**
     * Upload a photo or file for the page, shrinking photos first. With no
     * connection it's kept on the device under a "local:" id, and the queue
     * uploads it ahead of the entry that refers to it.
     */
    // A guest's own uploads, kept here so the page can show them again: they can't read files back from the server.
    const guestFiles = new Map<string, Blob>();
    const storeFile = async (file: Blob, name: string, label?: string, shrink = true) => {
      const blob = shrink && file.type.startsWith("image/") ? await shrinkImage(file) : file;
      if (blob.size > MAX_UPLOAD_BYTES) throw new Error(t("That file is over {n} MB.", { n: MAX_UPLOAD_BYTES / 1024 / 1024 }));
      const mime = blob.type || file.type || "application/octet-stream";
      const fileName = blob !== file && blob.type === "image/jpeg" ? `${name.replace(/\.[^.]+$/, "") || "photo"}.jpg` : name;
      if (shareToken) {
        if (!isOnline()) throw new Error(t("You're offline. Photos need a connection on a shared link."));
        const ref = await shareApi.upload(shareToken, { name: fileName, mime, label, data: blob });
        guestFiles.set(ref.fileId, blob);
        return ref;
      }
      const keep = () => saveLocalFile({ slug, draft, userId: latest.current.runtime.user.id, name: fileName, mime, label, data: blob });
      if (!isOnline()) return keep();
      try {
        return await runtimeApi.upload(slug, draft, { name: fileName, mime, label, data: blob });
      } catch (e) {
        if (e instanceof ApiError && e.status < 500) throw e;
        return keep();
      }
    };
    const fileBlob = async (fileId: string) => {
      if (shareToken) {
        const own = guestFiles.get(fileId);
        if (!own) throw new Error(t("That file isn't available on a shared link."));
        return { blob: own, name: "" };
      }
      if (fileId.startsWith("local:")) {
        const f = await localFile(fileId);
        if (!f) throw new Error(t("That photo is no longer on this device."));
        return { blob: f.data, name: f.name };
      }
      return { blob: await runtimeApi.file(slug, draft, fileId), name: "" };
    };
    const asDataUrl = (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });

    const methods: Record<string, (...args: any[]) => Promise<unknown>> = {
      "app.navigate": async (p: string, prm: Record<string, string>) => latest.current.onNavigate(p, prm ?? {}),
      "app.setParams": async (prm: Record<string, string>) => latest.current.onSetParams(prm ?? {}),
      "app.focus": async (on: boolean) => latest.current.onFocus?.(Boolean(on)),
      "app.setLanguage": async (code: string) => latest.current.onLanguage?.(String(code)),
      "app.toast": async (message: string, tone: "success" | "error") => toast(String(message).slice(0, 300), tone === "error" ? "error" : "success"),
      "app.openApp": async (path: string) => {
        if (typeof path === "string" && path.startsWith("/") && !path.startsWith("//")) navigate(path);
      },
      // An outside page form.json "links" allows, in a new tab. The tap in the frame usually lets the tab
      // open; when the browser blocks it anyway, our own Open button (a real link) does it.
      "app.openLink": async (url: string) => {
        const links = latest.current.runtime.links ?? [];
        if (typeof url !== "string" || !/^https:\/\//i.test(url) || !links.some((l) => url.startsWith(l))) {
          throw new Error(`This form can't open "${String(url).slice(0, 200)}": add it to form.json "links".`);
        }
        const w = window.open(url, "_blank");
        if (w) w.opener = null;
        else setLinkPrompt(url);
      },
      "app.download": async (filename: string, content: string, opts: { mime?: string; base64?: boolean }) => {
        const data = opts?.base64 ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0)) : content;
        const url = URL.createObjectURL(new Blob([data], { type: opts?.mime || "application/octet-stream" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = String(filename).replace(/[\\/:*?"<>|]+/g, "-").slice(0, 150) || "download";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      "app.export": async (spec: Record<string, unknown>) => {
        const { blob, name } = await buildAppExport(slug, draft, spec);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      // The page's PDF (charts redrawn for paper) in the browser's print dialog, as the
      // app's own reports print. A phone or iPad opens the PDF instead (its share sheet
      // has Print): the tab is opened now, while the tap still counts, and filled after.
      // The host's entries export (PDF / Excel / CSV of every entry, as paper forms when the form has them).
      "app.exportEntries": async (preset: unknown) => {
        if (draft) throw new Error("Exporting entries works on the published form, not the preview.");
        setExportPreset(readPreset(preset));
      },
      "app.print": async (spec: Record<string, unknown>) => {
        const tab = mobileBrowser() ? window.open("", "_blank") : null;
        try {
          const { blob } = await buildAppExport(slug, draft, { ...spec, format: "pdf" }, true);
          if (tab) tab.location.href = URL.createObjectURL(blob);
          else if (mobileBrowser()) window.open(URL.createObjectURL(blob), "_blank");
          else await printPdf(blob);
        } catch (e) {
          tab?.close();
          throw e;
        }
      },
      "roster.sites": async () =>
        (await api.get<Site[]>(`/sites?form=${encodeURIComponent(slug)}`)).map((s) => ({ id: s.id, code: s.code, name: s.name, siteType: s.siteType, latitude: s.latitude ?? null, longitude: s.longitude ?? null, geofenceMeters: s.geofenceMeters ?? null })),
      "roster.residents": async (code: string) => {
        // The device's own copy of the roster when it has one: instant, and offline.
        const res = await loadTenants(String(code), { userId: latest.current.runtime.user.id });
        // Not moved in yet (case management): on the roster, not someone a form is about.
        return res.items.filter((r) => r.movedIn !== false).map((r) => ({
          id: r.id, siteId: r.siteId, name: r.displayName, firstName: r.firstName, lastName: r.lastName, preferredName: r.preferredName, unit: r.unit,
          moveInDate: r.moveInDate?.slice(0, 10) ?? null, lastActivityAt: r.lastActivityAt, needsAttention: r.needsAttention,
          highAcuity: Boolean(r.highAcuity), caresId: r.caresId ?? null, bed: r.bed ?? null,
        }));
      },
      "roster.resident": async (id: string) => {
        const r = await api.get<Tenant & { activities: { source: string; label: string | null; occurredAt: string; recordedBy: string | null }[] }>(`/tenants/${encodeURIComponent(String(id))}`);
        return {
          id: r.id, siteId: r.siteId, site: r.site ? { code: r.site.code, name: r.site.name } : null, name: r.displayName, firstName: r.firstName, lastName: r.lastName,
          preferredName: r.preferredName, unit: r.unit, status: r.status, moveInDate: r.moveInDate?.slice(0, 10) ?? null, moveOutDate: r.moveOutDate?.slice(0, 10) ?? null,
          notes: r.notes, lastActivityAt: r.lastActivityAt, needsAttention: r.needsAttention, highAcuity: Boolean(r.highAcuity), caresId: r.caresId ?? null, bed: r.bed ?? null,
          activities: (r.activities ?? []).map((a) => ({ source: a.source, label: a.label, occurredAt: a.occurredAt, recordedBy: a.recordedBy })),
        };
      },
      "entries.list": async (query: Record<string, unknown>) => runtimeApi.entries(slug, draft, query ?? {}),
      "entries.get": async (id: string) => runtimeApi.entry(slug, draft, id),
      "entries.create": async (entry: Record<string, unknown>, opts: { offline?: boolean; offlineOverride?: string }) => {
        const clientId = (entry.clientId as string) || crypto.randomUUID();
        // The device is the host's to say (forms/fillMeta.ts on the server); the frame sends fillSeconds.
        const body = { ...entry, clientId, deviceKind: entryDeviceKind(), language: frameLanguage(latest.current.runtime, latest.current.lang).lang };
        if (opts?.offline) {
          await enqueue({ clientId, slug, title: latest.current.runtime.form.title, draft, userId: latest.current.runtime.user.id, entry: body, offlineOverride: opts.offlineOverride });
          return { status: "queued", clientId };
        }
        let out;
        try {
          out = await submitAppEntry(slug, draft, body);
        } catch (e) {
          // The connection dropped: keep it rather than lose it, as if the page had asked for offline.
          if (e instanceof ApiError && e.status < 500) throw e;
          await enqueue({ clientId, slug, title: latest.current.runtime.form.title, draft, userId: latest.current.runtime.user.id, entry: body, offlineOverride: opts?.offlineOverride });
          return { status: "queued", clientId };
        }
        serverLogs(out.logs);
        return out;
      },
      "entries.update": async (id: string, body: { data: unknown; reason?: string }) => {
        const out = await runtimeApi.update(slug, draft, String(id), { data: body?.data, reason: body?.reason ?? null });
        serverLogs(out.logs);
        return { ...out, logs: undefined };
      },
      "entries.history": async (id: string) => runtimeApi.history(slug, draft, String(id)),
      "entries.void": async (id: string, reason: string) => runtimeApi.void(slug, draft, id, reason),
      "files.upload": async (f: { name?: string; mime?: string; label?: string; data: ArrayBuffer; shrink?: boolean }) => {
        if (!(f?.data instanceof ArrayBuffer)) throw new Error("files.upload takes a File or Blob.");
        return storeFile(new Blob([f.data], { type: f.mime || "application/octet-stream" }), String(f.name || "file").slice(0, 200), f.label, f.shrink !== false);
      },
      "files.read": async (fileId: string) => asDataUrl((await fileBlob(String(fileId))).blob),
      // An image of the file the frame can show (a PDF page drawn here: the frame can't embed documents).
      "files.preview": async (fileId: string, opts?: { page?: number; width?: number }) =>
        previewFile(`${slug}/${String(fileId)}`, async () => (await fileBlob(String(fileId))).blob, opts ?? {}),
      "files.download": async (fileId: string, filename?: string) => {
        const { blob, name } = await fileBlob(String(fileId));
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = String(filename || name || "file").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 150);
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      "device.takePhoto": (opts: { title?: string; facing?: "environment" | "user"; label?: string }) =>
        new Promise((resolve, reject) => {
          // One at a time: a second request cancels the first.
          cameraDone.current?.(null);
          cameraDone.current = (file) => {
            cameraDone.current = null;
            setCamera(null);
            if (!file) return resolve(null);
            storeFile(file, file.name || "photo.jpg", opts?.label ?? "photo").then(resolve, reject);
          };
          setCamera({ title: opts?.title ? String(opts.title).slice(0, 80) : undefined, facing: opts?.facing === "user" ? "user" : "environment" });
        }),
      "device.scanBarcode": (opts: { title?: string; hint?: string; multiple?: boolean; known?: Record<string, unknown>; doneLabel?: string }) =>
        new Promise((resolve) => {
          // One at a time: a second request cancels the first.
          scannerDone.current?.(null);
          const multiple = Boolean(opts?.multiple);
          scannerDone.current = (scans) => {
            scannerDone.current = null;
            setScanner(null);
            if (multiple) return resolve(scans ?? []);
            const first = scans?.[0];
            resolve(first ? { code: first.code, format: first.format } : null);
          };
          // Names for codes the form already knows (to show what was scanned): strings only, a sane amount.
          const known: Record<string, string> = {};
          for (const [code, name] of Object.entries(opts?.known && typeof opts.known === "object" ? opts.known : {}).slice(0, 20000)) {
            if (typeof name === "string") known[String(code).slice(0, 80)] = name.slice(0, 120);
          }
          setScanner({
            title: opts?.title ? String(opts.title).slice(0, 80) : undefined,
            hint: opts?.hint ? String(opts.hint).slice(0, 160) : undefined,
            doneLabel: opts?.doneLabel ? String(opts.doneLabel).slice(0, 30) : undefined,
            multiple,
            known,
          });
        }),
      "entries.restore": async (id: string) => runtimeApi.restore(slug, draft, id),
      "collections.list": async (name: string) => runtimeApi.collection(slug, draft, name),
      "collections.get": async (name: string, id: string) => runtimeApi.doc(slug, draft, name, id),
      "collections.put": async (name: string, id: string | null, data: unknown) => runtimeApi.put(slug, draft, name, id, data),
      "collections.remove": async (name: string, id: string) => runtimeApi.remove(slug, draft, name, id),
      "ai.readReceipt": async (body: { fileId: string; codes?: { code: string; label: string }[]; from?: string; to?: string }) => {
        if (!latest.current.runtime.ai?.receipts) throw new Error(t("Receipt reading isn't set up on this site yet."));
        return runtimeApi.readReceipt(slug, draft, { fileId: String(body?.fileId ?? ""), codes: body?.codes, from: body?.from, to: body?.to });
      },
      "ai.readInvoice": async (body: { fileIds?: unknown; sites?: { code: string; name: string; address?: string }[]; categories?: string[] }) => {
        if (!latest.current.runtime.ai?.receipts) throw new Error(t("Reading with Claude isn't set up on this site yet."));
        const fileIds = (Array.isArray(body?.fileIds) ? body.fileIds : []).map(String).filter(Boolean).slice(0, 8);
        if (fileIds.some((id) => id.startsWith("local:"))) throw new Error(t("That file is still on this device. Read it once it has uploaded."));
        return runtimeApi.readInvoice(slug, draft, { fileIds, sites: body?.sites, categories: body?.categories });
      },
      "ai.identifyProduct": async (body: { fileId?: string; choices?: { id: string; name: string; detail?: string }[] }) => {
        if (!latest.current.runtime.ai?.receipts) throw new Error(t("Reading with Claude isn't set up on this site yet."));
        const fileId = String(body?.fileId ?? "");
        if (fileId.startsWith("local:")) throw new Error(t("That photo is still on this device. Try again once it has uploaded."));
        return runtimeApi.identifyProduct(slug, draft, { fileId, choices: Array.isArray(body?.choices) ? body.choices : [] });
      },
      "products.lookup": async (body: { barcode?: string }) => {
        if (!latest.current.runtime.products || shareToken) throw new Error(t("Looking up barcodes isn't switched on here."));
        if (!isOnline()) throw new Error(t("You're offline. Barcodes can be looked up once the connection is back."));
        return runtimeApi.productLookup(slug, draft, String(body?.barcode ?? "").slice(0, 40));
      },
      "actions.call": async (name: string, args: unknown) => {
        // form.json offline.actions: ones that only read. Their last answer is
        // kept, and given back when there's no connection.
        const keep = latest.current.runtime.offlineActions?.includes(name);
        const key = `${slug}/${draft ? "draft" : "live"}/${encodeURIComponent(name)}?${encodeURIComponent(JSON.stringify(args ?? null))}`;
        try {
          const r = await runtimeApi.action(slug, draft, name, args);
          serverLogs(r.logs);
          if (keep) void storeAnswer(key, r.value);
          return r.value;
        } catch (e) {
          if (keep && !(e instanceof ApiError && e.status < 500)) {
            const stored = await storedAnswer(key);
            if (stored !== undefined) return stored;
          }
          serverLogs((e as { logs?: string[] }).logs);
          throw e;
        }
      },
      "device.location": (opts: { timeoutMs?: number }) =>
        new Promise((resolve) => {
          if (!navigator.geolocation) return resolve(null);
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: Math.min(30_000, opts?.timeoutMs ?? 10_000), maximumAge: 60_000 }
          );
        }),
      // Per device, person and form. Keys are namespaced so a form can't read another's.
      "local.get": async (key: string) => {
        try {
          return localStorage.getItem(`lcs.app.${slug}.${latest.current.runtime.user.id}.${String(key).slice(0, 100)}`);
        } catch {
          return null;
        }
      },
      "local.set": async (key: string, value: string) => {
        try {
          localStorage.setItem(`lcs.app.${slug}.${latest.current.runtime.user.id}.${String(key).slice(0, 100)}`, String(value).slice(0, 10_000));
        } catch {
          /* private mode: not remembered */
        }
      },
      "local.remove": async (key: string) => {
        try {
          localStorage.removeItem(`lcs.app.${slug}.${latest.current.runtime.user.id}.${String(key).slice(0, 100)}`);
        } catch {
          /* ignore */
        }
      },
      // The calendar, as this person sees it (and can change it) on /calendar.
      "calendar.events": async (q: { from?: string; to?: string; site?: string | string[] }) => {
        const p = new URLSearchParams({ from: String(q?.from ?? ""), to: String(q?.to ?? "") });
        if (q?.site) p.set("site", Array.isArray(q.site) ? q.site.join(",") : String(q.site));
        return (await api.get<{ items: Record<string, unknown>[] }>(`/calendar?${p}`)).items;
      },
      "calendar.categories": async () =>
        (await api.get<{ id: string; name: string; colorSlot: number }[]>("/calendar/categories")).map((c) => ({ id: c.id, name: c.name, colorSlot: c.colorSlot })),
      "calendar.event": async (id: string) => api.get(`/calendar/events/${encodeURIComponent(String(id))}`),
      "calendar.create": async (event: unknown) => {
        if (draft) throw new Error("The preview doesn't add calendar events — publish to try it for real.");
        return api.post<{ id: string }>("/calendar/events", event);
      },
      "calendar.update": async (id: string, change: { scope?: string; date?: string; event: unknown }) => {
        if (draft) throw new Error("The preview doesn't change calendar events — publish to try it for real.");
        return api.patch<{ id: string }>(`/calendar/events/${encodeURIComponent(String(id))}`, { scope: change?.scope ?? "all", date: change?.date, event: change?.event });
      },
      "calendar.remove": async (id: string, opts: { scope?: string; date?: string }) => {
        if (draft) throw new Error("The preview doesn't remove calendar events — publish to try it for real.");
        const p = new URLSearchParams({ scope: opts?.scope ?? "all" });
        if (opts?.date) p.set("date", opts.date);
        await api.delete(`/calendar/events/${encodeURIComponent(String(id))}?${p}`);
      },
      "tutorial.start": async () => startTutorialFromFrame(),
      "tutorial.active": async () => tourActive(),
      "queue.status": async () => queueStatus(slug),
      "queue.retry": async () => retryFailed(slug),
      "queue.discard": async (clientId: string) => discard(clientId),
    };

    // Through a share link: the same page, answered by the link's own API.
    const guest: Record<string, (...args: any[]) => Promise<unknown>> = shareToken
      ? {
          "roster.sites": async () => latest.current.runtime.share?.sites ?? [],
          "entries.create": async (entry: Record<string, unknown>) => {
            if (!isOnline()) throw new Error(t("You're offline. Filing through a shared link needs a connection; your answers stay on this device until you're back."));
            const clientId = (entry.clientId as string) || crypto.randomUUID();
            return shareApi.submit(shareToken, { ...entry, tenantId: undefined, clientId, deviceKind: entryDeviceKind(), language: frameLanguage(latest.current.runtime, latest.current.lang).lang });
          },
          "actions.call": async (name: string, args: unknown) => (await shareApi.action(shareToken, name, args)).value,
          "queue.status": async () => ({ pending: 0, failed: [], online: isOnline(), syncing: false }),
          "tutorial.active": async () => false,
        }
      : {};

    const onMessage = async (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || !e.data || e.data.__lcsApp !== 1) return;
      const d = e.data as { t: string; id?: number; method?: string; args?: unknown[]; level?: ConsoleLine["level"]; message?: string; stack?: string };
      if (d.t === "hello" || d.t === "ready") {
        sendWords();
        send({ t: "context", context: context() });
        frameLoaded(tourFrame);
        return;
      }
      if (typeof d.t === "string" && d.t.startsWith("tour:")) return fromFrame(d as unknown as FrameReport);
      if (d.t === "console") return log(d.level ?? "log", (d.args as string[] | undefined)?.join(" ") ?? "");
      if (d.t === "crash") return log("error", `${d.message}${d.stack ? `\n${d.stack}` : ""}`);
      if (d.t !== "call" || !d.method) return;
      // Answer the frame that asked, and only while it's still the one showing. Changing page puts a new frame
      // in its place (the tutorial does it too), and that frame numbers its calls from the start again: a slow
      // answer to the old page's call sent to whichever frame is there now resolved the new page's call with the
      // wrong page's data ("Cannot read properties of undefined", until Try again).
      const asker = e.source as Window;
      const reply = (msg: Record<string, unknown>) => {
        if (ref.current?.contentWindow === asker) asker.postMessage({ __lcsHost: 1, ...msg }, "*");
      };
      const fn = shareToken ? (GUEST_CALLS.has(d.method) ? guest[d.method] ?? methods[d.method] : undefined) : methods[d.method];
      try {
        if (!fn) throw new Error(shareToken && methods[d.method] ? `${d.method} isn't available on a shared link.` : `Unknown SDK call ${d.method}.`);
        const value = await fn(...(Array.isArray(d.args) ? d.args : []));
        reply({ t: "result", id: d.id, ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
      } catch (err) {
        const status = (err as { status?: number }).status;
        reply({ t: "result", id: d.id, ok: false, error: err instanceof Error ? err.message : String(err), status });
        if (draft) log("warn", `${d.method} failed: ${err instanceof Error ? err.message : err}`);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [slug, draft, toast, navigate, shareToken]);

  if (baseError) return <p className="p-6 text-label text-status-redText">{t("Couldn't load the code-form runtime. Check your connection and reload.")}</p>;
  if (!base) return null;
  return (
    <>
    <CameraCapture request={camera} onDone={(f) => cameraDone.current?.(f)} />
    <BarcodeScanner request={scanner} onDone={(scans) => scannerDone.current?.(scans)} />
    {!shareToken && (
      <ExportEntriesDialog
        slug={slug}
        title={tc(runtime.form.title)}
        canReadAll={Boolean(runtime.canReadAll)}
        paper={Boolean(runtime.paperExport)}
        settings={runtime.exportSettings}
        open={exportPreset !== null}
        onOpenChange={(o) => !o && setExportPreset(null)}
        preset={exportPreset ?? undefined}
      />
    )}
    <Dialog open={linkPrompt !== null} onOpenChange={(o) => !o && setLinkPrompt(null)}>
      <DialogContent>
        <DialogHeader title={t("Open in a new tab")} subtitle={linkPrompt ? new URL(linkPrompt).host : undefined} />
        <DialogFooter>
          <Button variant="secondary" onClick={() => setLinkPrompt(null)}>{t("Cancel")}</Button>
          <a href={linkPrompt ?? undefined} target="_blank" rel="noopener noreferrer" onClick={() => setLinkPrompt(null)} className={buttonVariants()}>
            <ExternalLink className="h-4 w-4" /> {t("Open")}
          </a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <iframe
      ref={ref}
      key={`${runtime.hash}:${key}`}
      title={tc(runtime.form.title)}
      sandbox="allow-scripts allow-forms allow-modals allow-downloads"
      srcDoc={doc}
      // Transparent: the page sits on the app's own background, like any screen.
      className={className ?? "block h-full w-full border-0 bg-transparent"}
    />
    </>
  );
}
