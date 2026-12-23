/**
 * Contact details and ID numbers as they're typed: formatted on the fly and
 * checked the same way the server checks them (backend services/formats.ts and
 * services/shelterIntake.ts), so a mistake shows up while the person is still
 * on the question rather than after Save. What's wrong is said in the person's
 * language (lib/i18n t()).
 */

import { dateFormat, t } from "./i18n";

const digitsOf = (v: string) => v.replace(/\D/g, "");

/** True when the text starts like an international number (+ and not +1): left as typed. */
const international = (v: string) => /^\s*\+(?!1)/.test(v);

/**
 * A phone number while it's typed: a US number takes the shape "(212) 555-0100"
 * as the digits come in (a leading 1 is dropped); one starting with + and
 * another country code is left as typed.
 */
export function typePhone(raw: string): string {
  if (international(raw)) return raw.replace(/[^\d\s()+.-]/g, "").slice(0, 24);
  let d = digitsOf(raw);
  if (d.length > 10 && d.startsWith("1")) d = d.slice(1);
  d = d.slice(0, 10);
  if (d.length === 0) return "";
  if (d.length < 4) return `(${d}`;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** What's wrong with a phone number, or null when it's fine (or empty). */
export function phoneProblem(v: string | undefined | null): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  const d = digitsOf(s);
  if (international(s)) return d.length >= 8 && d.length <= 15 ? null : t("An international number needs 8 to 15 digits after the +.");
  const us = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  if (us.length < 10) return t("Enter all 10 digits, like (212) 555-0100.");
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(us)) return t("That isn't a valid US phone number.");
  return null;
}

/** A Social Security Number while it's typed: "123-45-6789", nine digits at most. */
export function typeSsn(raw: string): string {
  const d = digitsOf(raw).slice(0, 9);
  if (d.length < 4) return d;
  if (d.length < 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
}

export function ssnProblem(v: string | undefined | null): string | null {
  const d = digitsOf(v ?? "");
  if (!d) return null;
  if (d.length !== 9) return t("A Social Security Number has nine digits.");
  if (/^(000|666|9)/.test(d) || d.slice(3, 5) === "00" || d.slice(5) === "0000") return t("That isn't a valid Social Security Number.");
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i;

/** An email address while it's typed: no spaces. Lower-cased when the person leaves the box (tidyEmail). */
export const typeEmail = (raw: string) => raw.replace(/\s/g, "");
export const tidyEmail = (v: string) => v.trim().toLowerCase();

export function emailProblem(v: string | undefined | null): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  if (!s.includes("@")) return t("An email address has an @ in it, like name@example.com.");
  return s.length <= 254 && EMAIL_RE.test(s) ? null : t("That isn't a complete email address (name@example.com).");
}

/** A CARES number while it's typed: digits only, twelve at most. */
export const typeCares = (raw: string) => digitsOf(raw).slice(0, 12);

export function caresProblem(v: string | undefined | null): string | null {
  const d = digitsOf(v ?? "");
  if (!d) return null;
  return d.length >= 4 ? null : t("A CARES # has at least 4 digits.");
}

const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** A date that can't be in the future (a birth date, an admission): what's wrong with it, or null. */
export function pastDateProblem(v: string | undefined | null): string | null {
  if (!v) return null;
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v)) return t("There's no such day. Check the month and the day.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return t("Enter the whole date: MM/DD/YYYY.");
  if (Number(v.slice(0, 4)) < 1900) return t("That date is too long ago.");
  if (v > todayYmd()) return t("That date is in the future.");
  return null;
}

/** "2024-03": a month that has already started. */
export function pastMonthProblem(v: string | undefined | null): string | null {
  if (!v) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return t("Choose a month and a year.");
  if (v > todayYmd().slice(0, 7)) return t("That month hasn't happened yet.");
  return null;
}

/** "english" → "English"; anything with a capital in it is left alone. */
export const tidyLanguage = (v: string) => {
  const s = v.replace(/\s+/g, " ").trim();
  return s && s === s.toLowerCase() ? s.replace(/(^|[\s(-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()) : s;
};

/** English, for counting the months and matching: to show a month's name, use dateFormat({ month: "long" }) (lib/i18n). */
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2024-03" → "March 2024" (in the person's language: "marzo de 2024"). */
export function monthWords(v: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  return m ? dateFormat({ month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1))) : v;
}
