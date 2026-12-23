import { t } from "./i18n";
import { useMediaQuery } from "./useMediaQuery";

/**
 * The device a page is being shown on, when a preview says so.
 *
 * The device previews (components/preview/DevicePreview, public/devices.html)
 * load the real app in an iframe at a device's true size, which gets the
 * breakpoints right, but a desktop browser still reports a mouse, so an
 * "iPad" frame would look like a narrow desktop to anything that asks about
 * touch. The preview names its iframe "lcs-device:<kind>"; code that decides
 * phone / tablet / desktop checks this first.
 */
export type DeviceKind = "phone" | "tablet" | "desktop";

export function forcedDevice(): DeviceKind | null {
  try {
    const m = /^lcs-device:(phone|tablet|desktop)$/.exec(window.name);
    return (m?.[1] as DeviceKind | undefined) ?? null;
  } catch {
    return null;
  }
}

export const previewFrameName = (kind: DeviceKind) => `lcs-device:${kind}`;

/**
 * A phone or a tablet, as opposed to a computer, however wide or narrow its
 * window — where offline mode runs (lib/offline.ts). Touch as the main pointer,
 * or an iPhone / iPad / Android device by name: an iPad with a trackpad
 * keyboard can report a fine pointer, and iPadOS Safari calls itself a Mac
 * (but has touch points). A Windows touch laptop's main pointer is its
 * trackpad, so it counts as a computer. Not a hook: decided once, at start.
 */
export function isMobileDevice(): boolean {
  const forced = forcedDevice();
  if (forced) return forced !== "desktop";
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true;
  return window.matchMedia?.("(pointer: coarse)").matches ?? false;
}

/**
 * The hardware an entry was filled on, recorded with it (backend forms/fillMeta.ts):
 * the device itself, not the window, so a narrow computer window is still a
 * computer. A mobile device (as isMobileDevice) whose screen's short side is
 * under 600px is a phone, any other a tablet; everything else a computer.
 */
export function entryDeviceKind(): DeviceKind {
  const forced = forcedDevice();
  if (forced) return forced;
  if (typeof window === "undefined" || !isMobileDevice()) return "desktop";
  const short = Math.min(window.screen?.width ?? window.innerWidth, window.screen?.height ?? window.innerHeight);
  return short < 600 ? "phone" : "tablet";
}

/**
 * The same answer as useDeviceKind, read from the browser right now rather
 * than through a hook. useDeviceKind's first render always says "desktop"
 * (useMediaQuery starts false and corrects itself in an effect), which is
 * harmless for layout but not for a gate: a phone would mount, for one
 * render, whatever is behind it. Gates ask this too.
 */
export function currentDeviceKind(): DeviceKind {
  const forced = forcedDevice();
  if (forced) return forced;
  if (typeof window === "undefined" || !window.matchMedia) return "desktop";
  if (window.matchMedia("(max-width: 767px)").matches) return "phone";
  return window.matchMedia("(min-width: 768px) and (pointer: coarse)").matches ? "tablet" : "desktop";
}

/**
 * Which navigation the shell shows: the sidebar on a computer, the dock on a
 * phone or a tablet. A tablet is a touch screen at least `md` wide — a coarse
 * primary pointer — so a touch laptop, whose primary pointer is still the
 * trackpad, keeps the sidebar. A preview frame's word wins over both.
 */
export function useDeviceKind(): DeviceKind {
  const narrow = useMediaQuery("(max-width: 767px)");
  const touchWide = useMediaQuery("(min-width: 768px) and (pointer: coarse)");
  const forced = forcedDevice();
  if (forced) return forced;
  return narrow ? "phone" : touchWide ? "tablet" : "desktop";
}

/**
 * How to reload, in words that fit the device: installed to an iPad or phone's
 * home screen there's no reload button, only pull-to-refresh (PullToRefresh).
 */
export function reloadHint(): string {
  return currentDeviceKind() === "desktop" ? t("Refresh the page to try again.") : t("Pull down to try again.");
}
