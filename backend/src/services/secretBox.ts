import crypto from "node:crypto";
import { env, isProd, onAppService } from "../env.js";

/**
 * Encryption for what the app has to keep in the database but must not keep in
 * the clear: AES-256-GCM, each kind with its own key (32 random bytes as base64,
 * from Key Vault in Azure).
 *
 *   - People's Microsoft refresh tokens: TOKEN_ENCRYPTION_KEY (the exports below).
 *     Changing that key makes every stored token unreadable, which is safe: they're
 *     simply collected again at each person's next sign-in.
 *   - Residents' Social Security Numbers: SSN_ENCRYPTION_KEY (services/ssnCrypto.ts).
 *     That key must never change or be lost: the numbers can't be read without it.
 *
 * Each value is bound to the row it belongs to (`context`, e.g. the user id) as
 * authenticated data, so a ciphertext copied onto another row doesn't open.
 *
 * Without a key, local development derives one from JWT_SECRET. In production
 * (or on App Service) nothing is stored without a real key.
 */

export interface SecretBox {
  /** Whether there's a key to seal and open with. */
  available(): boolean;
  seal(plain: string, context: string): string;
  /** The plain value, or null when it can't be opened (another key, another row, tampered). */
  unseal(sealed: string, context: string): string | null;
}

/**
 * A box for one kind of value. `setting` names the environment variable (for
 * messages), `value` is its contents, `devInfo` tells the derived local keys apart.
 * A malformed key throws, unless `lenient`: then it's logged and the box has no key.
 */
export function secretBox(setting: string, value: string, devInfo: string, opts: { lenient?: boolean } = {}): SecretBox {
  let key: Buffer | null = null;
  if (value) {
    const k = Buffer.from(value, "base64");
    if (k.length === 32) key = k;
    else if (opts.lenient) console.error(`[secrets] ${setting} isn't 32 random bytes, base64 (openssl rand -base64 32): it's ignored.`);
    else throw new Error(`${setting} must be 32 random bytes, base64 (openssl rand -base64 32).`);
  } else if (!isProd && !onAppService) {
    key = Buffer.from(crypto.hkdfSync("sha256", env.jwtSecret, "lantern-forms", devInfo, 32));
  }

  const b64 = (b: Buffer) => b.toString("base64url");
  return {
    available: () => key !== null,
    seal(plain, context) {
      if (!key) throw new Error(`${setting} isn't set.`);
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(context));
      const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return `v1.${b64(iv)}.${b64(cipher.getAuthTag())}.${b64(ct)}`;
    },
    unseal(sealed, context) {
      if (!key) return null;
      const [v, iv, tag, ct] = sealed.split(".");
      if (v !== "v1" || !iv || !tag || !ct) return null;
      try {
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
        decipher.setAAD(Buffer.from(context));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}

// People's Microsoft refresh tokens (services/graphTokens.ts).
const tokens = secretBox("TOKEN_ENCRYPTION_KEY", env.tokenEncryptionKey, "token-encryption-dev");

export const encryptionAvailable = () => tokens.available();

export function seal(plain: string, context: string): string {
  return tokens.seal(plain, context);
}

/** The plain value, or null when it can't be opened (another key, another row, tampered). */
export function unseal(sealed: string, context: string): string | null {
  return tokens.unseal(sealed, context);
}
