import crypto from "node:crypto";

import { Router } from "express";

import { config } from "../config.js";
import { otpEmail } from "../messaging.js";
import { RefreshError, membershipsFor, readCookie, refreshCookie, refreshSession, sessionResponse, webRefreshCookie } from "../session.js";
import { acceptInvite, provisionOrganization } from "./orgs.js";
import { adminPasswordMatches, isPlatformAdmin } from "./admin.js";
import {
  generateOtp,
  hashSecret,
  maskPhone,
  normalizeEmail,
  normalizePhone,
  secretsMatch,
} from "../tokens.js";

const nowIso = () => new Date().toISOString();
const secondsSince = (iso) => (Date.now() - Date.parse(iso)) / 1000;
const NAME_RE = /^[a-zA-Z]+(?:\s[a-zA-Z]+)*$/;

export class HttpError extends Error {
  constructor(status, detail, extra = {}) {
    super(detail);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Creates a fresh OTP challenge for `channel`/`target` after enforcing the
 * resend cooldown and hourly limit. Returns the plain code (never stored).
 */
export async function issueChallenge(db, { channel, target, purpose, pending = null }) {
  const recent = (await db.findDocs("otp_challenges", { channel, target }))
    .filter((c) => secondsSince(c.created_at) < 3600)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  // Cooldown applies to resending a still-pending code, not to a new request
  // after the previous code was used (e.g. log in right after signing up).
  const open = recent.find((c) => !c.consumed_at);
  if (open && secondsSince(open.created_at) < config.otp.resendCooldownSeconds) {
    const wait = Math.ceil(config.otp.resendCooldownSeconds - secondsSince(open.created_at));
    throw new HttpError(429, `Please wait ${wait}s before requesting a new code`, { retry_after: wait });
  }
  if (recent.length >= config.otp.maxSendsPerHour) {
    throw new HttpError(429, "Too many codes requested. Try again in an hour.");
  }
  // A new code replaces any earlier unused one.
  await db.deleteDocs("otp_challenges", { channel, target, consumed_at: null });
  const code = generateOtp();
  await db.insertDoc("otp_challenges", {
    channel,
    target,
    purpose,
    pending,
    code_hash: hashSecret(code),
    attempts: 0,
    expires_at: new Date(Date.now() + config.otp.ttlSeconds * 1000).toISOString(),
    consumed_at: null,
    created_at: nowIso(),
  });
  return code;
}

/** Checks a code against the open challenge and consumes it on success. */
export async function consumeChallenge(db, { channel, target, purpose, code }) {
  if (!/^\d{6}$/.test(String(code || "").trim())) {
    throw new HttpError(400, "Enter the 6-digit OTP");
  }
  const expired = () => new HttpError(400, "This OTP has expired. Request a new one.");
  const challenge = await db.findDoc("otp_challenges", { channel, target, consumed_at: null });
  if (!challenge || (purpose && challenge.purpose !== purpose) || Date.parse(challenge.expires_at) < Date.now()) {
    throw expired();
  }
  // Claim one attempt atomically: parallel guesses can't share a single
  // attempt count, so a code is never checked more than maxAttempts times.
  const claimed = await db.updateDoc(
    "otp_challenges",
    { id: challenge.id, consumed_at: null, attempts: { $lt: config.otp.maxAttempts } },
    { last_attempt_at: nowIso() },
    { inc: { attempts: 1 } },
  );
  if (!claimed) {
    const now = await db.findDoc("otp_challenges", { id: challenge.id });
    if (!now || now.consumed_at) throw expired();
    throw new HttpError(429, "Too many wrong attempts. Request a new OTP.");
  }
  if (!secretsMatch(String(code).trim(), challenge.code_hash)) {
    const left = config.otp.maxAttempts - claimed.attempts;
    throw new HttpError(
      400,
      left > 0 ? `Incorrect OTP. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many wrong attempts. Request a new OTP.",
    );
  }
  // Only one request may use a code (two parallel sign-ups → one account).
  const consumed = await db.updateDoc("otp_challenges", { id: challenge.id, consumed_at: null }, { consumed_at: nowIso() });
  if (!consumed) throw expired();
  return challenge;
}

/**
 * PRD AUTH-3: every account works inside an organisation. Joins the org from
 * an invite link when one is given; otherwise creates one with the user as
 * Owner, named after them (renameable later).
 */
async function ensureOrganization(db, user, inviteToken) {
  if (inviteToken) {
    const out = await acceptInvite(db, user, inviteToken);
    if (out.ok) return { invite: "accepted" };
    if ((await membershipsFor(db, user.id)).length) return { invite: out.detail };
    await provisionOrganization(db, user, user.name || "My properties");
    return { invite: out.detail };
  }
  if ((await membershipsFor(db, user.id)).length === 0) {
    await provisionOrganization(db, user, user.name || "My properties");
  }
  return {};
}

/** Wraps a handler so HttpError becomes a JSON error response. */
export const handle = (fn) => async (req, res, next) => {
  try {
    return await fn(req, res);
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ detail: err.message, ...err.extra });
    }
    return next(err);
  }
};

function validateSignup(body) {
  const name = String(body?.name || "").trim().replace(/\s+/g, " ");
  if (!name) throw new HttpError(400, "Name is required");
  if (!NAME_RE.test(name)) throw new HttpError(400, "Only alphabets are allowed in the name");
  if (name.length > 75) throw new HttpError(400, "Name is too long — 75 characters at most");
  const email = normalizeEmail(body?.email);
  if (!email) throw new HttpError(400, "Enter a valid email address");
  let phone = null;
  if (String(body?.phone || "").trim()) {
    phone = normalizePhone(body.phone, body.country_code);
    if (!phone) throw new HttpError(400, "Enter a valid phone number (10–15 digits)");
  }
  return { name, email, phone };
}

export function authRouter(db, { mailer, sms }) {
  const router = Router();
  const minutes = Math.round(config.otp.ttlSeconds / 60);

  async function sendEmailOtp(email, code, purpose) {
    await mailer.send({ to: email, ...otpEmail(code, minutes, purpose) });
  }

  function otpSentBody(sentTo, code, delivered) {
    const body = { sent_to: sentTo, expires_in: config.otp.ttlSeconds, resend_in: config.otp.resendCooldownSeconds };
    // Without a real provider, outside production, hand the code back for testing.
    if (!delivered && config.devShortcuts) body.dev_code = code;
    return body;
  }

  // The web app keeps its refresh token in an HttpOnly cookie, never in
  // JavaScript (report SEC-7). Any response carrying one is rewritten here.
  router.use((req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      const cookie = webRefreshCookie(req);
      if (body && typeof body === "object" && "refresh_token" in body && cookie) {
        const { refresh_token: token, ...rest } = body;
        if (token) res.append("Set-Cookie", refreshCookie(cookie, token, config.tokenExpireMinutes * 60));
        return json(rest);
      }
      return json(body);
    };
    next();
  });

  const presentedRefresh = (req) => {
    if (typeof req.body?.refresh_token === "string" && req.body.refresh_token) return req.body.refresh_token;
    const cookie = webRefreshCookie(req);
    return cookie ? readCookie(req, cookie) : null;
  };

  router.post(
    "/refresh",
    handle(async (req, res) => {
      try {
        const data = await refreshSession(db, presentedRefresh(req), req);
        res.set("Cache-Control", "no-store");
        return res.json({ ...data, memberships: await membershipsFor(db, data.user.id) });
      } catch (err) {
        if (!(err instanceof RefreshError)) throw err;
        if (webRefreshCookie(req)) res.append("Set-Cookie", refreshCookie(webRefreshCookie(req), "", 0));
        throw new HttpError(401, err.message);
      }
    }),
  );

  router.post(
    "/logout",
    handle(async (req, res) => {
      const [sid, secret] = String(presentedRefresh(req) ?? "").split(".");
      if (sid && secret) {
        const session = await db.findDoc("sessions", { sid });
        const owns = session && [session.refresh_hash, session.refresh_prev_hash].some((h) => h && secretsMatch(secret, h));
        if (owns && !session.revoked_at) await db.updateDoc("sessions", { id: session.id }, { revoked_at: nowIso() });
      }
      if (webRefreshCookie(req)) res.append("Set-Cookie", refreshCookie(webRefreshCookie(req), "", 0));
      return res.status(204).end();
    }),
  );

  // ── Sign up: name + email (required) + phone (optional) → OTP to email ───

  router.post(
    "/signup/request-otp",
    handle(async (req, res) => {
      const { name, email, phone } = validateSignup(req.body);
      if (isPlatformAdmin({ email })) throw new HttpError(403, "This is the admin account. Sign in on the admin panel.");
      if (await db.findUserByEmail(email)) {
        throw new HttpError(409, "An account with this email already exists. Please log in.", { action: "login" });
      }
      if (phone && (await db.findDoc("users", { phone }))) {
        throw new HttpError(409, "This phone number is already linked to an account. Please log in.", { action: "login" });
      }
      const code = await issueChallenge(db, {
        channel: "email",
        target: email,
        purpose: "signup",
        pending: { name, phone },
      });
      await sendEmailOtp(email, code, "signup");
      return res.status(202).json(otpSentBody(email, code, mailer.configured));
    }),
  );

  router.post(
    "/signup/verify-otp",
    handle(async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      if (!email) throw new HttpError(400, "Enter a valid email address");
      const challenge = await consumeChallenge(db, {
        channel: "email",
        target: email,
        purpose: "signup",
        code: req.body?.code,
      });
      if (await db.findUserByEmail(email)) {
        throw new HttpError(409, "An account with this email already exists. Please log in.", { action: "login" });
      }
      const pending = challenge.pending ?? {};
      // The number may have been taken by another sign-up since the code was sent.
      if (pending.phone && (await db.findDoc("users", { phone: pending.phone }))) {
        throw new HttpError(409, "This phone number is already linked to an account. Please log in.", { action: "login" });
      }
      const user = await db.insertDoc("users", {
        name: pending.name ?? "",
        email,
        email_verified: true,
        phone: pending.phone ?? null,
        phone_verified: false,
        created_at: nowIso(),
      });
      const joined = await ensureOrganization(db, user, req.body?.invite_token);
      return res.status(201).json(await sessionResponse(db, user, { is_new_user: true, ...joined }, req));
    }),
  );

  // ── Log in: one field, email or phone → OTP ─────────────────────────────

  router.post(
    "/login/request-otp",
    handle(async (req, res) => {
      const raw = String(req.body?.identifier || "").trim();
      if (!raw) throw new HttpError(400, "Enter your email or phone number");

      if (/^[+\d\s-]+$/.test(raw)) {
        const phone = normalizePhone(raw, req.body?.country_code);
        if (!phone) throw new HttpError(400, "Enter a valid phone number");
        const user = await db.findDoc("users", { phone });
        if (!user) {
          throw new HttpError(404, "No account found with this phone number. Please sign up.", { action: "signup" });
        }
        if (isPlatformAdmin(user)) throw new HttpError(403, "This is the admin account. Sign in on the admin panel.");
        const code = await issueChallenge(db, { channel: "phone", target: phone, purpose: "login" });
        const result = await sms.send({ to: phone, text: `${code} is your Bleiben OTP. It expires in ${minutes} minutes.` });
        return res.status(202).json({ ...otpSentBody(maskPhone(phone), code, result?.delivered), channel: "phone" });
      }

      const email = normalizeEmail(raw);
      if (!email) throw new HttpError(400, "Enter a valid email address");
      const user = await db.findUserByEmail(email);
      if (!user) {
        throw new HttpError(404, "No account found with this email. Please sign up.", { action: "signup" });
      }
      if (isPlatformAdmin(user)) throw new HttpError(403, "This is the admin account. Sign in on the admin panel.");
      const code = await issueChallenge(db, { channel: "email", target: email, purpose: "login" });
      await sendEmailOtp(email, code, "login");
      return res.status(202).json({ ...otpSentBody(email, code, mailer.configured), channel: "email" });
    }),
  );

  router.post(
    "/login/verify-otp",
    handle(async (req, res) => {
      const raw = String(req.body?.identifier || "").trim();
      const isPhone = /^[+\d\s-]+$/.test(raw);
      const target = isPhone ? normalizePhone(raw, req.body?.country_code) : normalizeEmail(raw);
      if (!target) throw new HttpError(400, "Enter your email or phone number");
      const channel = isPhone ? "phone" : "email";
      await consumeChallenge(db, { channel, target, purpose: "login", code: req.body?.code });

      let user = isPhone ? await db.findDoc("users", { phone: target }) : await db.findUserByEmail(target);
      if (!user) throw new HttpError(404, "No account found. Please sign up.", { action: "signup" });
      if (user.disabled_at) throw new HttpError(403, "This account is disabled. Contact Bleiben support.");
      if (isPlatformAdmin(user)) throw new HttpError(403, "This is the admin account. Sign in on the admin panel.");
      const verifiedField = isPhone ? "phone_verified" : "email_verified";
      if (!user[verifiedField]) {
        user = await db.updateDoc("users", { id: user.id }, { [verifiedField]: true });
      }
      const joined = await ensureOrganization(db, user, req.body?.invite_token);
      return res.json(await sessionResponse(db, user, joined, req));
    }),
  );

  // Admin: email + password (no OTP), only for PLATFORM_ADMIN_EMAILS.
  const adminFails = new Map();
  router.post(
    "/admin/login",
    handle(async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const key = `${req.ip}|${email}`;
      const now = Date.now();
      const recent = (adminFails.get(key) ?? []).filter((t) => now - t < 15 * 60000);
      if (recent.length >= 10) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
      // ADMIN_PASSWORD (plain text) or ADMIN_PASSWORD_HASH (scrypt) from .env.
      const plain = process.env.ADMIN_PASSWORD;
      const stored = process.env.ADMIN_PASSWORD_HASH;
      const given = String(req.body?.password ?? "");
      const passOk = plain
        ? given.length === plain.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(plain))
        : Boolean(stored) && adminPasswordMatches(given, stored);
      const ok = Boolean(email) && isPlatformAdmin({ email }) && passOk;
      if (!ok) {
        adminFails.set(key, [...recent, now]);
        throw new HttpError(401, "Wrong email or password");
      }
      adminFails.delete(key);
      let user = await db.findUserByEmail(email);
      if (!user) {
        user = await db.insertDoc("users", { name: "Bleiben Admin", email, email_verified: true, phone: null, phone_verified: false, created_at: nowIso() });
      }
      if (user.disabled_at) throw new HttpError(403, "This account is disabled.");
      // The superadmin is not a host: no workspace is created for it.
      const session = await sessionResponse(db, user, {}, req);
      return res.json({ ...session, user: { ...session.user, is_platform_admin: true } });
    }),
  );

  return router;
}
