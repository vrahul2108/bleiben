/**
 * Separate keys for separate jobs (report SEC-8), so one can be rotated
 * without breaking the others:
 *   JWT_SECRET            signs sign-in tokens (JWT_SECRET_PREVIOUS still verifies during a rotation)
 *   HASH_PEPPER           keys the hashes of OTPs and invite/link tokens
 *   DATA_ENCRYPTION_KEYS  encrypts owners' gateway secrets, bank details and calendar links:
 *                         "kid:base64key,kid2:base64key" (32-byte keys), with
 *                         DATA_ENCRYPTION_KEY_ID naming the one new values use.
 * Each falls back to SECRET_KEY, so existing installs keep working unchanged.
 * Values sealed before key IDs existed (v1.…) stay readable with the key
 * derived from SECRET_KEY; `npm run keys:reseal` rewrites them with the current key.
 */
import crypto from "node:crypto";

import { config } from "./config.js";

const env = process.env;

export const jwtSecret = () => env.JWT_SECRET || config.secretKey;
export const jwtPreviousSecret = () => env.JWT_SECRET_PREVIOUS || null;
export const hashPepper = () => env.HASH_PEPPER || config.secretKey;

const legacyDataKey = () => crypto.createHash("sha256").update(`${config.secretKey}:payment-gateway`).digest();

/** { kid → 32-byte key } from DATA_ENCRYPTION_KEYS, plus "legacy" (from SECRET_KEY). */
export function dataKeys() {
  const keys = { legacy: legacyDataKey() };
  for (const part of String(env.DATA_ENCRYPTION_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf(":");
    if (i < 1) throw new Error("DATA_ENCRYPTION_KEYS must look like kid:base64key,kid2:base64key");
    const kid = part.slice(0, i);
    const key = Buffer.from(part.slice(i + 1), "base64");
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(kid) || kid === "legacy") throw new Error(`DATA_ENCRYPTION_KEYS: bad key id "${kid}"`);
    if (key.length !== 32) throw new Error(`DATA_ENCRYPTION_KEYS: key "${kid}" must be 32 bytes (base64)`);
    keys[kid] = key;
  }
  return keys;
}

/** The key id new values are sealed with. */
export function currentDataKeyId() {
  const kid = env.DATA_ENCRYPTION_KEY_ID || "legacy";
  if (!dataKeys()[kid]) throw new Error(`DATA_ENCRYPTION_KEY_ID "${kid}" is not in DATA_ENCRYPTION_KEYS`);
  return kid;
}

/** AES-256-GCM: v2.<kid>.<iv>.<tag>.<ciphertext> (base64url parts). */
export function seal(plain) {
  if (!plain) return null;
  const kid = currentDataKeyId();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", dataKeys()[kid], iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return `v2.${kid}.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}

export function open(sealed) {
  if (!sealed) return null;
  const parts = String(sealed).split(".");
  let kid;
  let rest;
  if (parts[0] === "v1" && parts.length === 4) [kid, rest] = ["legacy", parts.slice(1)];
  else if (parts[0] === "v2" && parts.length === 5) [kid, rest] = [parts[1], parts.slice(2)];
  else return null;
  const key = dataKeys()[kid];
  if (!key) throw new Error(`No data encryption key "${kid}" (add it back to DATA_ENCRYPTION_KEYS)`);
  const [iv, tag, enc] = rest;
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}

/** True when a sealed value uses an older key than the current one. */
export const needsReseal = (sealed) => Boolean(sealed) && !String(sealed).startsWith(`v2.${currentDataKeyId()}.`);

/** Where sealed values live (collection → fields), for re-sealing after a rotation. */
export const SEALED_FIELDS = {
  payment_gateways: ["key_secret", "webhook_secret"],
  payout_details: ["account_number", "pan"],
  channel_connections: ["url_sealed"],
};
