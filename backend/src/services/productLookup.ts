import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Products by barcode, for code forms (products.lookup): what a barcode the form doesn't know yet is, and a
 * photo of it, from public product databases. The Pantry form shows "Is this it?" with the photo instead of
 * asking staff to take one.
 *
 *   Open Food Facts  free, open data (ODbL; photos CC BY-SA, credited where they're shown). The name comes
 *                    from here when it knows the product; its photos are people's own (often a phone photo
 *                    on a kitchen counter), so they're the last choice.
 *   UPCitemdb        store photos (Target, Walmart, Walgreens...): the package on white, the look a product
 *                    list wants. Asked every time. The free "trial" endpoint allows 6 lookups a minute and
 *                    100 a day for the whole site; UPCITEMDB_KEY holds a paid plan's key instead.
 *                    PRODUCT_LOOKUP_UPCITEMDB=off leaves it out; PRODUCT_LOOKUP=off switches lookups off.
 *
 * Only the barcode number leaves the site. Answers are kept in memory for a day (not found: 6 hours), so a
 * barcode scanned again doesn't ask twice. Photos are fetched here, not by the browser (a form's frame has
 * no network), checked to be images, and sent back as data URLs: a few to choose from, store photos first.
 */

export interface ProductPhoto {
  /** data:image/...;base64,... */
  image: string;
  /** Who it's from, to show beside it. */
  credit: string;
  /** A store's product photo (usually the package on white), not a photo someone took. */
  store: boolean;
}

export interface ProductInfo {
  found: boolean;
  barcode: string;
  name: string;
  brand: string;
  size: string;
  /** photos[0] as a data URL, or null. */
  image: string | null;
  /** Who photos[0] is from. "" without a photo. */
  imageCredit: string;
  /** Up to 4 photos, store photos first. */
  photos: ProductPhoto[];
  source: "openfoodfacts" | "upcitemdb" | null;
  /**
   * Seconds until store photos can be asked for again; 0 when they were. Over UPCitemdb's limit the answer
   * has only what Open Food Facts knows, and asking again after this long may find a store photo.
   */
  retryAfter: number;
}

export class LookupError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const productLookupReady = () => (process.env.PRODUCT_LOOKUP ?? "").toLowerCase() !== "off";
const upcItemDbOn = () => (process.env.PRODUCT_LOOKUP_UPCITEMDB ?? "").toLowerCase() !== "off";

const UA = "LanternForms/1.0 (product lookup by barcode)";
const API_TIMEOUT_MS = 8000;
const IMAGE_TIMEOUT_MS = 8000;
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const STORE_PHOTOS = 3;

/** UPC-E, EAN-8, UPC-A, EAN-13 and GTIN-14 are all 6-14 digits; scanners sometimes add spaces. */
export function normalizeBarcode(raw: string): string | null {
  const code = String(raw ?? "").replace(/[\s-]/g, "");
  return /^\d{6,14}$/.test(code) ? code : null;
}

/**
 * Could this be a real product's barcode? UPC-A, EAN-13 and GTIN-14 end in a check digit (an 8-digit code
 * may be UPC-E, which checks differently, so those pass). One digit repeated ("000000000000") is a test or
 * placeholder code that some databases still answer with someone's stray entry.
 */
export function plausibleBarcode(code: string): boolean {
  if (/^(\d)\1+$/.test(code)) return false;
  if (code.length < 12) return true;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((a, d, i) => a + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

// ── Cache ───────────────────────────────────────────────────────────────────

const FOUND_TTL = 24 * 3_600_000;
const MISSING_TTL = 6 * 3_600_000;
const CACHE_MAX = 200;
const CACHE_BYTES = 40 * 1024 * 1024; // photos are 20-150 KB each, up to 4 an answer
const cache = new Map<string, { at: number; value: ProductInfo; bytes: number }>();
let cacheBytes = 0;

function cached(code: string): ProductInfo | null {
  const hit = cache.get(code);
  if (!hit) return null;
  if (Date.now() - hit.at > (hit.value.found ? FOUND_TTL : MISSING_TTL)) {
    forget(code);
    return null;
  }
  return hit.value;
}
function forget(code: string) {
  const hit = cache.get(code);
  if (hit) cacheBytes -= hit.bytes;
  cache.delete(code);
}
function remember(code: string, value: ProductInfo) {
  forget(code);
  const bytes = value.photos.reduce((n, p) => n + p.image.length, 0);
  cache.set(code, { at: Date.now(), value, bytes });
  cacheBytes += bytes;
  while (cache.size > CACHE_MAX || (cacheBytes > CACHE_BYTES && cache.size > 1)) forget(cache.keys().next().value!);
}

// ── UPCitemdb's limits ──────────────────────────────────────────────────────

/**
 * Free endpoint: 6 lookups a minute, 100 a day for the site. DEV plan: 15 per 30 seconds. Asking faster
 * only gets refused, so this server keeps count, and once UPCitemdb says no (or has none left today) it
 * isn't asked again until its reset time. (With more than one server running each keeps its own count;
 * UPCitemdb's own answer covers the rest.)
 */
const upcLimit = { recent: [] as number[], until: 0 };

class OverLimit extends Error {}

/** Seconds before UPCitemdb may be asked again; 0 = now. */
function upcWait(now = Date.now()): number {
  if (upcLimit.until > now) return Math.ceil((upcLimit.until - now) / 1000);
  const [max, windowMs] = process.env.UPCITEMDB_KEY?.trim() ? [15, 30_000] : [6, 60_000];
  upcLimit.recent = upcLimit.recent.filter((t) => now - t < windowMs);
  return upcLimit.recent.length >= max ? Math.max(1, Math.ceil((upcLimit.recent[0] + windowMs - now) / 1000)) : 0;
}

/** X-RateLimit-Reset as a time: epoch seconds, or (some gateways) seconds from now. */
function resetAt(h: Headers): number {
  const v = Number(h.get("x-ratelimit-reset"));
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v > 1e9 ? v * 1000 : Date.now() + v * 1000;
}

// ── Lookup ──────────────────────────────────────────────────────────────────

type Candidate = { name: string; brand: string; size: string; images: string[]; source: "openfoodfacts" | "upcitemdb"; credit: string };

export async function lookupProduct(raw: string): Promise<ProductInfo> {
  const code = normalizeBarcode(raw);
  if (!code) throw new LookupError(400, "That isn't a barcode number.");
  const hit = cached(code);
  if (hit) return hit;

  const empty: ProductInfo = { found: false, barcode: code, name: "", brand: "", size: "", image: null, imageCredit: "", photos: [], source: null, retryAfter: 0 };
  if (!plausibleBarcode(code)) return empty;

  // Count the UPCitemdb call before anything awaits, so lookups running together can't all slip under the limit.
  let skipped = upcItemDbOn() && upcWait() > 0;
  const askUpc = upcItemDbOn() && !skipped;
  if (askUpc) upcLimit.recent.push(Date.now());

  const [offResult, upcResult] = await Promise.allSettled([fromOpenFoodFacts(code), askUpc ? fromUpcItemDb(code) : Promise.resolve(null)]);
  let unsure = skipped; // a source that couldn't answer (down, over its limit): don't remember the answer
  const take = (r: PromiseSettledResult<Candidate | null>, label: string) => {
    if (r.status === "fulfilled") return r.value;
    if (r.reason instanceof OverLimit) skipped = true;
    else console.warn(`[product-lookup] ${label} ${code}:`, r.reason instanceof Error ? r.reason.message : r.reason);
    unsure = true;
    return null;
  };
  const off = take(offResult, "Open Food Facts");
  const store = take(upcResult, "UPCitemdb");
  const retryAfter = skipped ? Math.max(1, upcWait()) : 0;

  // The name from Open Food Facts when it knows the product (tidier than a store's listing title).
  const named = off ?? store;
  if (!named) {
    if (retryAfter) return { ...empty, retryAfter };
    if (unsure) throw new LookupError(502, "The product databases didn't answer just now. Take a photo instead.");
    remember(code, empty);
    return empty;
  }
  const photos = await gatherPhotos(store, off);
  const value: ProductInfo = {
    found: true,
    barcode: code,
    name: named.name,
    brand: named.brand || store?.brand || "",
    size: named.size || store?.size || "",
    image: photos[0]?.image ?? null,
    imageCredit: photos[0]?.credit ?? "",
    photos,
    source: photos.length ? (photos[0].store ? "upcitemdb" : "openfoodfacts") : named.source,
    retryAfter,
  };
  if (!unsure) remember(code, value);
  return value;
}

const PHOTOS_MS = 9000; // the longest a lookup waits for its photos
const EXTRA_MS = 1500; // with a store photo in hand, how much longer Open Food Facts' photo may take

/** p, or `fallback` once `ms` have passed (p carries on unwatched). */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    timer.unref?.();
    p.then(resolve, () => resolve(fallback)).finally(() => clearTimeout(timer));
  });
}

/** Up to 3 store photos (best stores first), then Open Food Facts' photo: all fetched at once. */
async function gatherPhotos(store: Candidate | null, off: Candidate | null): Promise<ProductPhoto[]> {
  const started = Date.now();
  const left = () => Math.max(0, PHOTOS_MS - (Date.now() - started));
  const get = (url: string) =>
    fetchImage(url).catch((e) => {
      console.warn(`[product-lookup] image ${hostOf(url) || "(bad URL)"}:`, e instanceof Error ? e.message : e);
      return null;
    });
  const storeUrls = store ? rankStorePhotos(store.images).slice(0, 5) : [];
  // Open Food Facts' URLs are one photo at different sizes: the first that downloads.
  const offPhoto = async () => {
    for (const url of off?.images.slice(0, 2) ?? []) {
      const image = await get(url);
      if (image) return image;
    }
    return null;
  };
  const offImageP = offPhoto();
  const storeImages = await Promise.all(storeUrls.map((url) => within(get(url), PHOTOS_MS, null)));
  // Open Food Facts' photo is only a fallback: don't hold store photos back for a slow one.
  const offImage = await within(offImageP, storeImages.some(Boolean) ? Math.min(EXTRA_MS, left()) : left(), null);
  const photos: ProductPhoto[] = [];
  for (const image of storeImages) {
    if (image && photos.length < STORE_PHOTOS && !photos.some((p) => p.image === image)) photos.push({ image, credit: store!.credit, store: true });
  }
  if (offImage) photos.push({ image: offImage, credit: off!.credit, store: false });
  return photos;
}

// Stores whose photos are the package alone on white, at a size the address can ask for.
const BEST_STORES = new Set(["target.scene7.com", "i5.walmartimages.com", "pics.walgreens.com", "c.shld.net"]);

/**
 * Store photo addresses made ready to fetch: https (most store image hosts answer on it even when the
 * database has http; the ones that don't fail at once), asking for about 500 px where the host can make
 * that (Walmart's and Sears' originals are 0.7-3 MB), and leaving out Sears marketplace pictures, which are
 * mostly "No image available". Best stores first, otherwise in UPCitemdb's order.
 */
export function rankStorePhotos(urls: string[]): string[] {
  const out: { url: string; rank: number }[] = [];
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(String(raw).trim());
    } catch {
      continue;
    }
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:") continue;
    const host = u.hostname.toLowerCase();
    if (host === "c.shld.net" && u.pathname.includes("/pi/mp/")) continue;
    if (host === "target.scene7.com") {
      u.searchParams.set("wid", "600");
      u.searchParams.set("hei", "600");
    } else if (host === "i5.walmartimages.com") {
      // Only some sizes are made on the fly: 450 is; 500 and 600 send the 3 MB original.
      u.searchParams.set("odnHeight", "450");
      u.searchParams.set("odnWidth", "450");
      u.searchParams.set("odnBg", "ffffff");
    } else if (host === "c.shld.net" && u.pathname.includes("/spin/")) {
      u.searchParams.set("hei", "500");
      u.searchParams.set("wid", "500");
    }
    const url = u.toString();
    if (!out.some((o) => o.url === url)) out.push({ url, rank: BEST_STORES.has(host) ? 0 : 1 });
  }
  return out.sort((a, b) => a.rank - b.rank).map((o) => o.url);
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers }, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, headers: res.headers };
}

const clean = (s: unknown, max = 120) => {
  const v = String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return /^(n\/?a|none|unknown|null)$/i.test(v) ? "" : v;
};

/** "CHUNK LIGHT TUNA IN WATER" or "pineapple tidbits" → "Chunk Light Tuna in Water", "Pineapple Tidbits". */
function tidy(name: string) {
  if (!/[a-z]/i.test(name) || (name !== name.toUpperCase() && name !== name.toLowerCase())) return name;
  const small = new Set(["a", "an", "and", "in", "of", "or", "the", "with", "for", "to", "oz", "lb", "ct", "g", "ml"]);
  return name
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

async function fromOpenFoodFacts(code: string): Promise<Candidate | null> {
  const fields = "code,product_name,product_name_en,generic_name,brands,quantity,image_front_url,image_front_small_url,image_url";
  const { status, body } = await getJson(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`);
  if (status === 404 || (status === 200 && body?.status === 0)) return null;
  if (status !== 200 || !body?.product) throw new Error(`HTTP ${status}`);
  const p = body.product;
  const name = clean(p.product_name_en || p.product_name || p.generic_name);
  const brand = clean(String(p.brands ?? "").split(",")[0], 60);
  if (!name && !brand) return null;
  // The 400 px front photo: big enough for a thumbnail, small enough to send (the full one can be MBs).
  const small = typeof p.image_front_small_url === "string" ? p.image_front_small_url : "";
  const images = [small.replace(/\.200\.jpg$/, ".400.jpg"), small, p.image_front_url, p.image_url].filter((u, i, a): u is string => typeof u === "string" && !!u && a.indexOf(u) === i);
  return { name: tidy(name || brand), brand, size: clean(p.quantity, 40), images: images.filter((u) => hostOf(u) === "images.openfoodfacts.org"), source: "openfoodfacts", credit: "Open Food Facts" };
}

async function fromUpcItemDb(code: string): Promise<Candidate | null> {
  const key = process.env.UPCITEMDB_KEY?.trim();
  const url = key ? `https://api.upcitemdb.com/prod/v1/lookup?upc=${code}` : `https://api.upcitemdb.com/prod/trial/lookup?upc=${code}`;
  const { status, body, headers } = await getJson(url, key ? { user_key: key, key_type: "3scale" } : {});
  if (status === 429) {
    const retry = Number(headers.get("retry-after"));
    upcLimit.until = Math.max(upcLimit.until, retry > 0 ? Date.now() + retry * 1000 : resetAt(headers) || Date.now() + 60_000);
    throw new OverLimit(body?.code || "over the limit");
  }
  // None left today: don't ask again until the reset (this answer still counts).
  if (headers.get("x-ratelimit-remaining") === "0") upcLimit.until = Math.max(upcLimit.until, resetAt(headers) || Date.now() + 3_600_000);
  if (status === 404 || (status === 200 && !body?.items?.length) || body?.code === "INVALID_UPC") return null;
  if (status !== 200) throw new Error(`HTTP ${status}${body?.code ? ` ${body.code}` : ""}`);
  const it = body.items[0];
  const images = (Array.isArray(it.images) ? it.images : []).filter((u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u));
  const name = clean(it.title);
  if (!name) return null;
  return { name: tidy(name), brand: clean(it.brand, 60), size: clean(it.size, 40), images, source: "upcitemdb", credit: "UPCitemdb (store photo)" };
}

// ── The photo ───────────────────────────────────────────────────────────────

function hostOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

// Addresses a photo may never come from: this server's own network, the cloud's metadata service, etc.
const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["64:ff9b::", 96]] as const) blocked.addSubnet(net, bits, "ipv6");

function publicAddress(ip: string) {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) return !blocked.check(v4, "ipv4");
  return !blocked.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}

/** A product photo URL a database gave us: https only, to a public address, at most 4 MB, really an image. */
async function fetchImage(start: string): Promise<string | null> {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
    if (isIP(u.hostname.replace(/^\[|\]$/g, "")) || u.hostname === "localhost") return null;
    const addrs = await dnsLookup(u.hostname, { all: true });
    if (!addrs.length || !addrs.every((a) => publicAddress(a.address))) return null;

    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "image/*" }, redirect: "manual", signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel();
      if (!next) return null;
      url = new URL(next, u).toString();
      continue;
    }
    if (!res.ok || !res.body) return null;
    if (Number(res.headers.get("content-length") ?? 0) > IMAGE_MAX_BYTES) {
      await res.body.cancel();
      return null;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > IMAGE_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    const mime = sniffImage(bytes);
    // Tiny files are placeholders ("no image available" GIFs and the like).
    if (!mime || bytes.length < 1500) return null;
    return `data:${mime};base64,${bytes.toString("base64")}`;
  }
  return null;
}

/** What the bytes are, whatever the server said: only the formats a browser can draw for a thumbnail. */
function sniffImage(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.length > 6 && (b.toString("ascii", 0, 6) === "GIF87a" || b.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
  return null;
}
