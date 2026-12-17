/**
 * How people's contact details are kept, wherever they're typed (the shelter
 * intake, client information): checked here, the same way the browser formats
 * them as they're typed (frontend lib/formats.ts).
 */

/** One line of text: trimmed, with runs of spaces made one. */
export const oneLine = (v: string) => v.replace(/\s+/g, " ").trim();

/**
 * A phone number, the way it's kept: a US number (10 digits, or 11 starting
 * with 1) as "(212) 555-0100"; an international one (starting with + and
 * another country code) as typed, if it has 8 to 15 digits. Null when it's
 * neither.
 */
export function normalizePhone(raw: string): string | null {
  const v = raw.trim();
  const digits = v.replace(/\D/g, "");
  if (v.startsWith("+") && !v.startsWith("+1")) return digits.length >= 8 && digits.length <= 15 && /^\+[\d\s().-]+$/.test(v) ? oneLine(v) : null;
  const us = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(us)) return null;
  return `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}`;
}

/** Something@somewhere.tld, no spaces. */
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i;

/** An email address, lower-cased, or null when it doesn't look like one. */
export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return v.length <= 254 && EMAIL_RE.test(v) ? v : null;
}

export const PHONE_HINT = "enter a 10-digit phone number, like (212) 555-0100.";
export const EMAIL_HINT = "that isn't an email address (name@example.com).";
