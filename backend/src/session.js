import { ROLE_LABELS, permissionsFor } from "./roles.js";
import crypto from "node:crypto";

import { config } from "./config.js";
import { createAccessToken, publicUser } from "./security.js";
import { hashSecret, secretsMatch } from "./tokens.js";

/** HttpOnly cookies that carry the web app's refresh tokens (host site and admin panel apart). */
const REFRESH_COOKIES = { web: "bleiben_refresh", "web-admin": "bleiben_admin_refresh" };
/** A refresh token presented again within this window (two tabs refreshing at once) is not treated as theft. */
const REUSE_GRACE_MS = 30_000;

const sessionExpiry = () => new Date(Date.now() + config.tokenExpireMinutes * 60000).toISOString();

/** "<sid>.<secret>"; only an HMAC of the secret is stored. */
function newRefreshSecret() {
  return crypto.randomBytes(32).toString("base64url");
}

/** The user's active memberships with their organisation and role. */
export async function membershipsFor(db, userId) {
  const memberships = await db.findDocs("memberships", { user_id: userId, status: "active" });
  const result = [];
  for (const m of memberships) {
    const org = await db.findDoc("organizations", { id: m.org_id });
    if (!org) continue;
    result.push({
      membership_id: m.id,
      org_id: org.id,
      org_name: org.name,
      role: m.role,
      role_label: ROLE_LABELS[m.role],
      permissions: permissionsFor(m.role),
    });
  }
  return result;
}

/** Describes the device from its User-Agent ("Chrome on Windows"). */
export function deviceLabel(ua = "") {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : /Dart|okhttp|CFNetwork/i.test(ua) ? "Bleiben app" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** Response body for any successful sign-in. Records the session (Settings → Security). */
export async function sessionResponse(db, user, extra = {}, req = null) {
  const sid = crypto.randomBytes(16).toString("hex");
  const now = new Date().toISOString();
  const refresh = newRefreshSecret();
  const ua = String(req?.headers?.["user-agent"] ?? "").slice(0, 300);
  await db.insertDoc("sessions", {
    sid,
    user_id: user.id,
    device: deviceLabel(ua),
    user_agent: ua,
    ip: req?.ip ?? null,
    method: extra?.is_new_user ? "signup" : "login",
    created_at: now,
    last_seen_at: now,
    expires_at: sessionExpiry(),
    revoked_at: null,
    refresh_hash: hashSecret(refresh),
    refresh_prev_hash: null,
    refreshed_at: now,
  });
  return {
    access_token: createAccessToken(user.id, sid),
    token_type: "bearer",
    expires_in: config.accessTokenMinutes * 60,
    refresh_token: `${sid}.${refresh}`,
    user: publicUser(user),
    memberships: await membershipsFor(db, user.id),
    ...extra,
  };
}

export class RefreshError extends Error {}

/**
 * Swaps a refresh token for a new access token and a new refresh token.
 * Presenting an old (already swapped) token again means it was copied, so the
 * session is revoked (report SEC-7). Returns { access_token, refresh_token|null, ... }.
 */
export async function refreshSession(db, presented, req = null) {
  const [sid, secret] = String(presented ?? "").split(".");
  if (!sid || !secret) throw new RefreshError("Please sign in again");
  const session = await db.findDoc("sessions", { sid });
  if (!session || session.revoked_at || !session.refresh_hash) throw new RefreshError("Please sign in again");
  if (session.expires_at && Date.parse(session.expires_at) <= Date.now()) throw new RefreshError("Your session has ended. Please sign in again");
  const now = new Date().toISOString();
  let rotated = null;
  if (secretsMatch(secret, session.refresh_hash)) {
    rotated = newRefreshSecret();
    await db.updateDoc("sessions", { id: session.id }, {
      refresh_hash: hashSecret(rotated),
      refresh_prev_hash: session.refresh_hash,
      refreshed_at: now,
      last_seen_at: now,
      expires_at: sessionExpiry(),
      ip: req?.ip ?? session.ip,
    });
  } else if (session.refresh_prev_hash && secretsMatch(secret, session.refresh_prev_hash) && Date.now() - Date.parse(session.refreshed_at) < REUSE_GRACE_MS) {
    // Another tab refreshed a moment ago; it already holds the new token.
  } else {
    await db.updateDoc("sessions", { id: session.id }, { revoked_at: now });
    throw new RefreshError("You were signed out of this device");
  }
  const user = await db.findUserById(session.user_id);
  if (!user || user.disabled_at) throw new RefreshError("Please sign in again");
  return {
    access_token: createAccessToken(user.id, sid),
    token_type: "bearer",
    expires_in: config.accessTokenMinutes * 60,
    refresh_token: rotated ? `${sid}.${rotated}` : null,
    user: publicUser(user),
  };
}

/** Reads one cookie from the request (no cookie-parser needed for a single value). */
export function readCookie(req, name) {
  for (const part of String(req.headers?.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/**
 * The web app asks for its refresh token as an HttpOnly cookie instead of in
 * the body (X-Bleiben-Client: web | web-admin). Returns the cookie name, or null.
 */
export function webRefreshCookie(req) {
  return REFRESH_COOKIES[String(req.headers?.["x-bleiben-client"] ?? "").toLowerCase()] ?? null;
}

export function refreshCookie(name, value, maxAgeSeconds) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/api/auth", "HttpOnly", "SameSite=Strict", `Max-Age=${maxAgeSeconds}`];
  if (config.isProduction) parts.push("Secure");
  return parts.join("; ");
}
