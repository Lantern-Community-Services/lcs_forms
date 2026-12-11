import { env } from "../env.js";
import { HttpError } from "../http.js";
import { prisma } from "../prisma.js";
import { maskSsn } from "./clientFields.js";
import { secretBox } from "./secretBox.js";

/**
 * Residents' Social Security Numbers are kept encrypted in TenantProfile.ssn
 * (AES-256-GCM, services/secretBox.ts) with their own key, SSN_ENCRYPTION_KEY, and
 * each one is bound to its resident's row. The last four digits sit beside it in
 * ssnLast4 for the "•••-••-1234" every screen shows, so the whole number is
 * decrypted only when someone asks for it:
 *
 *   - "Show" on the resident page (POST /:id/profile/ssn and /:id/intake/ssn),
 *     each look written to the audit log;
 *   - the shelter intake printed as the DHS form, for clients.sensitive (audited);
 *   - the HMIS export with "Include SSNs", for clients.ssn (audited).
 *
 * The key must never change or be lost: the numbers can't be read without it.
 * Numbers saved before encryption (nine plain digits) still read, and are
 * encrypted at startup (encryptStoredSsns).
 */

const box = secretBox("SSN_ENCRYPTION_KEY", env.ssnEncryptionKey, "ssn-encryption-dev", { lenient: true });
const context = (tenantId: string) => `ssn:${tenantId}`;
/** A number saved before encryption. */
const PLAIN = /^\d{9}$/;

type SsnRow = { tenantId: string; ssn: string | null; ssnLast4?: string | null };
const NO_KEY = "Social Security Numbers can't be saved yet: their encryption key isn't set up on this server. Leave the number blank for now and tell IT.";

export const ssnEncryptionAvailable = () => box.available();

/** What to store for a resident's SSN: nine digits in, ciphertext and last four out. null clears both. */
export function ssnColumns(tenantId: string, digits: string | null): { ssn: string | null; ssnLast4: string | null } {
  if (digits === null) return { ssn: null, ssnLast4: null };
  if (!box.available()) {
    throw new HttpError(503, NO_KEY);
  }
  return { ssn: box.seal(digits, context(tenantId)), ssnLast4: digits.slice(-4) };
}

/** The last four digits, without decrypting anything. */
export function ssnLast4(row: SsnRow | null): string | null {
  if (!row?.ssn) return null;
  if (row.ssnLast4) return row.ssnLast4;
  return PLAIN.test(row.ssn) ? row.ssn.slice(-4) : null;
}

/** What screens show: { last4, masked }, or null when no number is on file. */
export function ssnView(row: SsnRow | null): { last4: string; masked: string } | null {
  if (!row?.ssn) return null;
  const last4 = ssnLast4(row) ?? "????";
  return { last4, masked: maskSsn(last4)! };
}

/**
 * The whole number (nine digits), or null when none is on file or it can't be
 * decrypted (no key, another key). Only for someone who asked to see it.
 */
export function openSsn(row: SsnRow | null): string | null {
  if (!row?.ssn) return null;
  if (PLAIN.test(row.ssn)) return row.ssn;
  return box.unseal(row.ssn, context(row.tenantId));
}

/** Whether `next` (nine digits, or null to clear) differs from the number on the row. One that can't be read counts as different. */
export function ssnDiffers(row: SsnRow | null, next: string | null): boolean {
  if (next === null) return Boolean(row?.ssn);
  if (!row?.ssn) return true;
  return openSsn(row) !== next;
}

/**
 * Encrypt the numbers saved before encryption, once a key is set. Returns how
 * many. Safe to run on several instances at once: a row is only rewritten while
 * it still holds the plain number, and its updatedAt is kept (nobody edited it).
 */
export async function encryptStoredSsns(): Promise<number> {
  if (!box.available()) return 0;
  const rows = await prisma.tenantProfile.findMany({
    where: { ssn: { not: null }, NOT: { ssn: { startsWith: "v1." } } },
    select: { tenantId: true, ssn: true, updatedAt: true },
  });
  let n = 0;
  for (const r of rows) {
    if (!r.ssn || !PLAIN.test(r.ssn)) continue;
    const done = await prisma.tenantProfile.updateMany({
      where: { tenantId: r.tenantId, ssn: r.ssn },
      data: { ...ssnColumns(r.tenantId, r.ssn), updatedAt: r.updatedAt },
    });
    n += done.count;
  }
  return n;
}

// ── Applicants (services/applicants.ts) ─────────────────────────────────

/*
 * The number someone gives on their application, kept the same way: encrypted,
 * bound to the applicant's row, its last four beside it. Accept moves it to the
 * resident's profile (re-encrypted for them) and clears it from the application.
 */
const applicantContext = (applicantId: string) => `applicant-ssn:${applicantId}`;
type ApplicantSsnRow = { id: string; ssn: string | null; ssnLast4?: string | null };

/** The error for saving an SSN on a server without the key. */
export const ssnKeyMissing = () => new HttpError(503, NO_KEY);

/** What to store for an applicant's SSN: nine digits in, ciphertext and last four out. null clears both. */
export function applicantSsnColumns(applicantId: string, digits: string | null): { ssn: string | null; ssnLast4: string | null } {
  if (digits === null) return { ssn: null, ssnLast4: null };
  if (!box.available()) throw ssnKeyMissing();
  return { ssn: box.seal(digits, applicantContext(applicantId)), ssnLast4: digits.slice(-4) };
}

/** What screens show for an applicant's SSN: { last4, masked }, or null when none is on file. */
export function applicantSsnView(row: Pick<ApplicantSsnRow, "ssn" | "ssnLast4"> | null): { last4: string; masked: string } | null {
  if (!row?.ssn) return null;
  const last4 = row.ssnLast4 ?? "????";
  return { last4, masked: maskSsn(last4)! };
}

/** An applicant's whole SSN, or null when none is on file or it can't be decrypted. Only for someone who asked to see it, or Accept. */
export function openApplicantSsn(row: ApplicantSsnRow | null): string | null {
  if (!row?.ssn) return null;
  return box.unseal(row.ssn, applicantContext(row.id));
}
