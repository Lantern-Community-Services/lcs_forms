import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Flashlight, FlashlightOff, Keyboard, Minus, Plus, ScanLine, X } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { t } from "@/lib/i18n";

/**
 * The barcode scanner, for a code form's device.scanBarcode() / scanBarcodes(). Like the
 * camera (CameraCapture.tsx) it runs here in the app, not in the form's sandboxed frame, so
 * the browser asks for the camera once for the whole site.
 *
 * Reading: the browser's own BarcodeDetector where it has one that reads retail codes (Chrome
 * on Android and Macs), otherwise ZXing compiled to WebAssembly (iPad and iPhone Safari have no
 * detector). Its .wasm file is served from /app-runtime/ (copied there by
 * scripts/build-app-runtime.mjs) and kept by the service worker, so scanning works offline and
 * never calls a CDN.
 *
 * A Bluetooth scanner that types like a keyboard works too: a burst of keys ending in Enter
 * while the scanner is open counts as a scan. So does typing the number under the barcode.
 *
 * multiple: the camera stays open and every scan is listed (with the form's name for codes it
 * passed in `known`), until Done. The same code counts again only once it has been out of view
 * for a moment, so holding one can still doesn't count it twice; the list has − and + to fix counts.
 */

export interface BarcodeRequest {
  title?: string;
  hint?: string;
  multiple?: boolean;
  /** code → the form's name for it, to show what was scanned. */
  known?: Record<string, string>;
  doneLabel?: string;
}

export interface BarcodeScan {
  code: string;
  format: string;
  count: number;
}

const ZXING_FORMATS = ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF", "DataBar", "QRCode"] as const;
const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];
const FORMAT_NAMES: Record<string, string> = {
  ean13: "ean_13", ean8: "ean_8", upca: "upc_a", upce: "upc_e", code128: "code_128", code39: "code_39",
  itf: "itf", itf14: "itf", databar: "databar", databaromni: "databar", qrcode: "qr_code", qrcodemodel2: "qr_code",
};
/** Out of view this long, the same code counts again. */
const GONE_MS = 1200;

/**
 * One spelling per product: a UPC-A read as EAN-13 (a leading 0) is the same code, so it's
 * kept as the 12-digit UPC-A. A typed or scanner-typed number is cleaned up the same way.
 */
export function normalizeBarcode(raw: string, format: string): { code: string; format: string } {
  let code = String(raw ?? "").trim();
  let f = FORMAT_NAMES[String(format ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")] ?? (String(format || "other").toLowerCase().replace(/[^a-z0-9_]/g, "") || "other");
  if (f === "typed" || f === "scanner") code = code.replace(/\s+/g, "");
  if ((f === "ean_13" || f === "typed" || f === "scanner") && /^0\d{12}$/.test(code)) {
    code = code.slice(1);
    if (f === "ean_13") f = "upc_a";
  }
  return { code: code.slice(0, 80), format: f };
}

type Hit = { text: string; format: string };
type Decode = (canvas: HTMLCanvasElement) => Promise<Hit | null>;

let decoderPromise: Promise<Decode> | null = null;

/** The best reader this browser has, made once per page load. */
function getDecoder(): Promise<Decode> {
  decoderPromise ??= (async (): Promise<Decode> => {
    const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): { detect(s: CanvasImageSource): Promise<{ rawValue: string; format: string }[]> }; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
    if (BD) {
      try {
        const supported = await BD.getSupportedFormats();
        const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
        if (formats.includes("ean_13") && formats.includes("upc_a")) {
          const detector = new BD({ formats });
          return async (canvas) => {
            const found = await detector.detect(canvas);
            return found[0]?.rawValue ? { text: found[0].rawValue, format: found[0].format } : null;
          };
        }
      } catch {
        // Fall through to ZXing.
      }
    }
    // Imported up front (it's small) so it's in the app's own files and works offline; the .wasm loads on first use.
    await prepareZXingModule({
      overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? `/app-runtime/${path}` : prefix + path) },
      fireImmediately: true,
    });
    return async (canvas) => {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      const results = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), {
        formats: [...ZXING_FORMATS],
        tryHarder: true,
        maxNumberOfSymbols: 1,
      });
      const hit = results.find((r) => r.isValid && r.text);
      return hit ? { text: hit.text, format: String(hit.format) } : null;
    };
  })().catch((e) => {
    decoderPromise = null;
    throw e;
  });
  return decoderPromise;
}

/** A short tick when something is read (when the device allows sound and vibration at all). */
let audio: AudioContext | null = null;
function feedback() {
  try {
    navigator.vibrate?.(40);
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 1320;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.09);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.1);
  } catch {
    // No sound: the green flash is enough.
  }
}

export function BarcodeScanner({ request, onDone }: { request: BarcodeRequest | null; onDone: (scans: BarcodeScan[] | null) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [scans, setScans] = useState<BarcodeScan[]>([]);
  const [flash, setFlash] = useState<{ key: number; code: string } | null>(null);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [torch, setTorch] = useState<{ can: boolean; on: boolean }>({ can: false, on: false });
  const last = useRef<{ code: string; seen: number } | null>(null);
  const open = request !== null;
  const multiple = Boolean(request?.multiple);
  const known = request?.known ?? {};

  useEffect(() => {
    if (request) {
      setScans([]);
      setFlash(null);
      setFailed(null);
      setReaderError(null);
      setTyping(false);
      setTyped("");
      last.current = null;
    }
  }, [request]);

  // The camera, while the scanner is open.
  useEffect(() => {
    if (!open) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setFailed(t("This browser can't show the camera here."));
      return;
    }
    let live = true;
    let s: MediaStream | null = null;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((st) => {
        if (!live) return st.getTracks().forEach((tr) => tr.stop());
        s = st;
        setStream(st);
        setFailed(null);
        const track = st.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorch({ can: Boolean(caps.torch), on: false });
      })
      .catch((e: Error) => live && setFailed(e.name === "NotAllowedError" ? t("Camera access is turned off for this site.") : t("No camera was found.")));
    // Start loading the reader alongside the camera.
    getDecoder().catch(() => live && setReaderError(t("The barcode reader couldn't load. Type the number instead.")));
    return () => {
      live = false;
      s?.getTracks().forEach((tr) => tr.stop());
      setStream(null);
    };
  }, [open]);

  useEffect(() => {
    const v = video.current;
    if (!v || !stream) return;
    v.srcObject = stream;
    void v.play().catch(() => undefined);
  }, [stream]);

  const found = useCallback(
    (text: string, format: string, opts: { force?: boolean } = {}) => {
      const n = normalizeBarcode(text, format);
      if (!n.code) return;
      const now = Date.now();
      const prev = last.current;
      if (!opts.force && prev && prev.code === n.code && now - prev.seen < GONE_MS) {
        prev.seen = now;
        return;
      }
      last.current = { code: n.code, seen: now };
      feedback();
      setFlash({ key: now, code: n.code });
      if (!multiple) {
        onDone([{ ...n, count: 1 }]);
        return;
      }
      setScans((list) => {
        const i = list.findIndex((x) => x.code === n.code);
        if (i < 0) return [{ ...n, count: 1 }, ...list];
        const bumped = { ...list[i], count: list[i].count + 1 };
        return [bumped, ...list.slice(0, i), ...list.slice(i + 1)];
      });
    },
    [multiple, onDone]
  );

  // Read frames: the middle of the picture, a few times a second.
  useEffect(() => {
    if (!open || !stream) return;
    let live = true;
    let timer = 0;
    const canvas = document.createElement("canvas");
    const tick = async () => {
      if (!live) return;
      const v = video.current;
      try {
        const decode = await getDecoder();
        if (v && v.videoWidth && live) {
          const sw = v.videoWidth * 0.9;
          const sh = v.videoHeight * 0.6;
          const scale = Math.min(1, 1280 / sw);
          canvas.width = Math.round(sw * scale);
          canvas.height = Math.round(sh * scale);
          canvas.getContext("2d", { willReadFrequently: true })?.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
          const hit = await decode(canvas);
          if (hit && live) found(hit.text, hit.format);
        }
      } catch {
        // A frame that can't be read, or no reader: keep the camera up for typing.
      }
      if (live) timer = window.setTimeout(tick, 80);
    };
    void tick();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [open, stream, found]);

  // A scanner gun typing into the page: digits in a quick burst, then Enter.
  useEffect(() => {
    if (!open) return;
    let buffer = "";
    let lastKey = 0;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const now = Date.now();
      if (now - lastKey > 100) buffer = "";
      lastKey = now;
      if (e.key === "Enter") {
        if (buffer.length >= 6) {
          e.preventDefault();
          found(buffer, "scanner", { force: true });
        }
        buffer = "";
      } else if (e.key.length === 1 && /[0-9A-Za-z-]/.test(e.key)) {
        buffer += e.key;
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, found]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash((f) => (f?.key === flash.key ? null : f)), 900);
    return () => window.clearTimeout(timer);
  }, [flash]);

  async function toggleTorch() {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    const on = !torch.on;
    try {
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch({ can: true, on });
    } catch {
      setTorch({ can: false, on: false });
    }
  }

  function addTyped() {
    const v = typed.trim();
    if (v.length < 4) return;
    found(v, "typed", { force: true });
    setTyped("");
    // Several numbers in a row: the field stays open (and focused) for the next one.
  }

  function change(code: string, by: number) {
    setScans((list) => list.flatMap((x) => (x.code !== code ? [x] : x.count + by <= 0 ? [] : [{ ...x, count: x.count + by }])));
  }

  const total = scans.reduce((n, x) => n + x.count, 0);
  const flashName = flash ? known[flash.code] : undefined;
  const status = failed ?? readerError ?? (stream ? (multiple ? t("Scan each item. Keep going, then tap Done.") : t("Hold the barcode inside the box.")) : t("Starting the camera…"));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onDone(null)}>
      <DialogContent
        aria-describedby={undefined}
        className={cn(multiple ? "w-[min(1060px,calc(100vw-1rem))]" : "w-[min(720px,calc(100vw-1rem))]", "max-h-[calc(100dvh-1rem)]")}
      >
        <DialogHeader title={request?.title || (multiple ? t("Scan items") : t("Scan a barcode"))} subtitle={request?.hint} />
        <div className={cn("min-h-0 flex-1 overflow-y-auto scroll-thin", multiple && "lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:overflow-hidden")}>
          <div className="flex min-h-0 flex-col gap-3 p-4 md:p-5">
            <div className="relative overflow-hidden rounded-input bg-black" style={{ aspectRatio: "4 / 3" }}>
              {failed ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-body text-white/80">
                  <Camera className="h-8 w-8" />
                  <p>{failed}</p>
                  <p className="text-label text-white/60">{t("You can still type the number under the barcode, or use a Bluetooth scanner.")}</p>
                </div>
              ) : (
                <>
                  <video ref={video} playsInline muted autoPlay className="h-full w-full object-cover" />
                  {/* The box to aim at; the rest of the picture is dimmed. */}
                  <div
                    aria-hidden
                    className={cn(
                      "pointer-events-none absolute inset-x-[7%] inset-y-[22%] rounded-[10px] border-2 shadow-[0_0_0_9999px_rgba(0,0,0,0.38)] transition-colors duration-150",
                      flash ? "border-status-greenDot" : "border-white/85"
                    )}
                  >
                    {stream && !flash && <div className="lcs-scanline absolute inset-x-3 top-1/2 h-0.5 rounded-pill bg-status-redDot/80" />}
                  </div>
                  {torch.can && (
                    <button
                      type="button"
                      onClick={toggleTorch}
                      aria-label={torch.on ? t("Turn the light off") : t("Turn the light on")}
                      className="absolute right-3 top-3 grid h-11 w-11 place-items-center rounded-input bg-black/55 text-white hover:bg-black/70"
                    >
                      {torch.on ? <FlashlightOff className="h-5 w-5" /> : <Flashlight className="h-5 w-5" />}
                    </button>
                  )}
                  <div className="absolute inset-x-0 bottom-0 flex justify-center p-3">
                    <span
                      key={flash?.key ?? "status"}
                      className={cn(
                        "max-w-full truncate rounded-pill px-3 py-1.5 text-label font-semibold",
                        flash ? "bg-status-greenBg text-status-greenText" : "bg-black/60 text-white"
                      )}
                    >
                      {flash ? (flashName ? `✓ ${flashName}` : `✓ ${flash.code}${multiple ? ` · ${t("new barcode")}` : ""}`) : status}
                    </span>
                  </div>
                </>
              )}
            </div>
            {typing ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  addTyped();
                }}
              >
                <input
                  autoFocus
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label={t("The number under the barcode")}
                  placeholder={t("The number under the barcode")}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value.replace(/[^0-9A-Za-z-]/g, "").slice(0, 40))}
                  className="h-12 min-w-0 flex-1 rounded-input border border-hairline bg-surface px-3 text-body text-ink outline-none focus:border-navy"
                />
                <Button type="submit" size="lg" disabled={typed.trim().length < 4}>
                  {t("Add")}
                </Button>
                <Button type="button" variant="ghost" size="lg" aria-label={t("Stop typing")} onClick={() => setTyping(false)}>
                  <X className="h-4 w-4" />
                </Button>
              </form>
            ) : (
              <p className="text-caption text-muted">
                {t("No barcode, or it won't read? Type the number printed under it. A Bluetooth scanner works while this is open.")}
              </p>
            )}
          </div>
          {multiple && (
            <aside className="flex min-h-[200px] flex-col border-t border-hairline bg-sidebar lg:min-h-0 lg:border-l lg:border-t-0">
              <div className="flex items-center justify-between px-4 pb-2 pt-4">
                <h3 className="text-label font-semibold text-ink">{t("Scanned")}</h3>
                <span className="rounded-pill bg-subtle px-2 py-0.5 text-caption font-semibold text-muted">{total}</span>
              </div>
              {scans.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-8 text-center text-label text-muted">
                  <ScanLine className="h-7 w-7" />
                  {t("Each item you scan shows here.")}
                </div>
              ) : (
                <ul className="min-h-0 flex-1 divide-y divide-hairline overflow-y-auto scroll-thin px-2 pb-2">
                  {scans.map((s) => (
                    <li key={s.code} className="flex items-center gap-2 px-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className={cn("truncate text-body font-semibold", known[s.code] ? "text-ink" : "text-status-amberText")}>{known[s.code] ?? t("New barcode")}</p>
                        <p className="truncate font-mono text-caption text-muted">{s.code}</p>
                      </div>
                      <button type="button" aria-label={t("One fewer")} onClick={() => change(s.code, -1)} className="grid h-11 w-11 shrink-0 place-items-center rounded-input border border-hairline bg-surface text-ink hover:bg-rowhover">
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="w-7 shrink-0 text-center text-body font-bold tabular-nums text-ink">{s.count}</span>
                      <button type="button" aria-label={t("One more")} onClick={() => change(s.code, 1)} className="grid h-11 w-11 shrink-0 place-items-center rounded-input border border-hairline bg-surface text-ink hover:bg-rowhover">
                        <Plus className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          )}
        </div>
        <DialogFooter>
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            {!typing ? (
              <Button variant="ghost" size="lg" onClick={() => setTyping(true)}>
                <Keyboard className="h-4 w-4" /> {t("Type the number")}
              </Button>
            ) : (
              <span />
            )}
            {multiple ? (
              <Button size="lg" className="min-w-[160px]" onClick={() => onDone(scans)}>
                {request?.doneLabel || t("Done")}
                {total > 0 ? ` · ${total}` : ""}
              </Button>
            ) : (
              <Button variant="secondary" size="lg" onClick={() => onDone(null)}>
                {t("Cancel")}
              </Button>
            )}
          </div>
        </DialogFooter>
        <style>{`@keyframes lcs-scan{0%,100%{transform:translateY(-38px);opacity:.55}50%{transform:translateY(38px);opacity:1}}.lcs-scanline{animation:lcs-scan 1.8s ease-in-out infinite}@media (prefers-reduced-motion: reduce){.lcs-scanline{animation:none}}`}</style>
      </DialogContent>
    </Dialog>
  );
}
