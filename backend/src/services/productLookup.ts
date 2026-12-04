import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Products by barcode, for code forms (products.lookup): what a barcode the form doesn't know yet is, and a
 * photo of it, from public product databases. The Pantry form shows "Is this it?" with the photo instead of
 * asking staff to take one.
 *
 *   Open Food Facts  free, open data (ODbL; photos CC BY-SA, credited where they're shown). Asked first.
 *   UPCitemdb        a second source with store photos for most US brands. The free "trial" endpoint (about
 *                    100 lookups a day for the whole site) unless UPCITEMDB_KEY holds a paid plan's key.
 *                    PRODUCT_LOOKUP_UPCITEMDB=off leaves it out; PRODUCT_LOOKUP=off switches lookups off.
 *
 * Only the barcode number leaves the site. Answers are kept in memory for a day (not found: 6 hours), so a
 * barcode scanned again doesn't ask twice. The photo is fetched here, not by the browser (a form's frame has
 * no network), checked to be an image, and sent back as a data URL the form shrinks to a thumbnail.
 */

export interface ProductInfo {
  found: boolean;
  barcode: string;
  name: string;
  brand: string;
  size: string;
  /** data:image/...;base64,... or null. */
  image: string | null;
  /** Who the photo is from, to show beside it. "" without a photo. */
  imageCredit: string;
  source: "openfoodfacts" | "upcitemdb" | null;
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
const CACHE_MAX = 150; // photos are 20-150 KB each
const cache = new Map<string, { at: number; value: ProductInfo }>();

function cached(code: string): ProductInfo | null {
  const hit = cache.get(code);
  if (!hit) return null;
  if (Date.now() - hit.at > (hit.value.found ? FOUND_TTL : MISSING_TTL)) {
    cache.delete(code);
    return null;
  }
  return hit.value;
}
function remember(code: string, value: ProductInfo) {
  cache.delete(code);
  cache.set(code, { at: Date.now(), value });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

// ── Lookup ──────────────────────────────────────────────────────────────────

type Candidate = { name: string; brand: string; size: string; images: string[]; source: "openfoodfacts" | "upcitemdb"; credit: string };

export async function lookupProduct(raw: string): Promise<ProductInfo> {
  const code = normalizeBarcode(raw);
  if (!code) throw new LookupError(400, "That isn't a barcode number.");
  const hit = cached(code);
  if (hit) return hit;

  const empty: ProductInfo = { found: false, barcode: code, name: "", brand: "", size: "", image: null, imageCredit: "", source: null };
  if (!plausibleBarcode(code)) return empty;
  let unsure = false; // a source that couldn't answer (down, over its limit): don't remember "not found"
  let best: Candidate | null = null;

  for (const source of [fromOpenFoodFacts, upcItemDbOn() ? fromUpcItemDb : null]) {
    if (!source) continue;
    let c: Candidate | null;
    try {
      c = await source(code);
    } catch (e) {
      console.warn(`[product-lookup] ${source.name} ${code}:`, e instanceof Error ? e.message : e);
      unsure = true;
      continue;
    }
    if (!c) continue;
    best ??= c;
    for (const url of c.images.slice(0, 4)) {
      const image = await fetchImage(url).catch((e) => {
        console.warn(`[product-lookup] image ${hostOf(url) || "(bad URL)"}:`, e instanceof Error ? e.message : e);
        return null;
      });
      if (image) {
        // The name from the first source that knew it; the photo from whichever had one.
        const named = best ?? c;
        const value: ProductInfo = { found: true, barcode: code, name: named.name, brand: named.brand, size: named.size || c.size, image, imageCredit: c.credit, source: c.source };
        remember(code, value);
        return value;
      }
    }
  }

  if (best) {
    const value: ProductInfo = { found: true, barcode: code, name: best.name, brand: best.brand, size: best.size, image: null, imageCredit: "", source: best.source };
    if (!unsure) remember(code, value);
    return value;
  }
  if (unsure) throw new LookupError(502, "The product databases didn't answer just now. Take a photo instead.");
  remember(code, empty);
  return empty;
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers }, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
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
  const { status, body } = await getJson(url, key ? { user_key: key, key_type: "3scale" } : {});
  if (status === 404 || (status === 200 && !body?.items?.length) || body?.code === "INVALID_UPC") return null;
  if (status !== 200) throw new Error(`HTTP ${status}${body?.code ? ` ${body.code}` : ""}`);
  const it = body.items[0];
  const images = (Array.isArray(it.images) ? it.images : []).filter((u: unknown): u is string => typeof u === "string" && u.startsWith("https://"));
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
