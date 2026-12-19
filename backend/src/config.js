import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, "../.env");
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, quiet: true });
}

function parseTrustProxy(raw) {
  const v = String(raw ?? "").trim();
  if (!v) return "loopback, linklocal, uniquelocal";
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";

// Development shortcuts (OTP codes in API responses, invite links without
// email, test-mode payments, error details in 500s, a weak SECRET_KEY, the
// JSON store fallback) need an explicit ALLOW_DEV_SHORTCUTS=1 and are never
// on in production. A server that forgets NODE_ENV stays safe.
const devShortcuts = !isProduction && process.env.ALLOW_DEV_SHORTCUTS === "1";

/**
 * Google Cloud Storage for uploaded media. Needs GCS_BUCKET plus credentials:
 * GCS_CREDENTIALS (the service-account JSON, raw or base64) or
 * GOOGLE_APPLICATION_CREDENTIALS (a path to that JSON file). On Google Cloud
 * hosts (Cloud Run, GKE, GCE) the host's own service account is used when
 * neither is set.
 */
function parseCredentials(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  for (const candidate of [text, Buffer.from(text, "base64").toString("utf8")]) {
    try {
      const json = JSON.parse(candidate);
      if (json && typeof json === "object") return json;
    } catch {
      // try the next form
    }
  }
  return null;
}

function parseGcs() {
  const bucket = String(process.env.GCS_BUCKET || "").trim();
  return {
    bucket,
    projectId: String(process.env.GCS_PROJECT_ID || "").trim(),
    credentials: parseCredentials(process.env.GCS_CREDENTIALS),
    // All Bleiben media lives under this prefix (e.g. bleiben/properties/12/…).
    folder: (process.env.GCS_FOLDER || "bleiben").replace(/^\/+|\/+$/g, ""),
    // Public address of the bucket: storage.googleapis.com by default, or a CDN / custom domain.
    publicBaseUrl: (process.env.GCS_PUBLIC_BASE_URL || (bucket ? `https://storage.googleapis.com/${bucket}` : "")).replace(/\/+$/, ""),
    // Only for local emulators (e.g. fake-gcs-server).
    apiEndpoint: String(process.env.GCS_API_ENDPOINT || "").trim(),
    timeoutMs: Number(process.env.GCS_TIMEOUT_MS || 60000),
  };
}

const DEFAULT_SECRETS = new Set(["bleiben-dev-secret-change-me", "change-me-in-production", "change-me"]);

/**
 * Cloudinary credentials: either CLOUDINARY_URL (cloudinary://<key>:<secret>@<cloud>)
 * or the three separate variables. Separate variables win when both are set.
 */
function parseCloudinary() {
  let fromUrl = {};
  const raw = String(process.env.CLOUDINARY_URL || "").trim();
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "cloudinary:") {
        fromUrl = { cloudName: u.hostname, apiKey: decodeURIComponent(u.username), apiSecret: decodeURIComponent(u.password) };
      }
    } catch {
      // Ignore a malformed URL; uploads fall back to local storage.
    }
  }
  return {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || fromUrl.cloudName || "",
    apiKey: process.env.CLOUDINARY_API_KEY || fromUrl.apiKey || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || fromUrl.apiSecret || "",
    // All Bleiben images live under this folder (e.g. bleiben/properties/12/…).
    folder: (process.env.CLOUDINARY_FOLDER || "bleiben").replace(/^\/+|\/+$/g, ""),
    apiBase: (process.env.CLOUDINARY_API_BASE || "https://api.cloudinary.com/v1_1").replace(/\/+$/, ""),
    timeoutMs: Number(process.env.CLOUDINARY_TIMEOUT_MS || 20000),
  };
}

export const config = {
  nodeEnv,
  isProduction,
  devShortcuts,
  port: Number(process.env.PORT || 8000),
  // Which proxies may set X-Forwarded-For, so req.ip is the visitor's real
  // address (sessions, sign-in history, activity log) and not the proxy's
  // 127.0.0.1. Default trusts proxies on the same machine or private network
  // (nginx, a load balancer). Set TRUST_PROXY=false when the API faces the
  // internet directly, or a hop count such as 1 behind one cloud proxy.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  appName: process.env.APP_NAME || "Bleiben",
  secretKey: process.env.SECRET_KEY || "bleiben-dev-secret-change-me",
  // How long a sign-in lasts without activity (refresh tokens slide it forward).
  tokenExpireMinutes: Number(process.env.ACCESS_TOKEN_EXPIRE_MINUTES || 60 * 24 * 7),
  // Lifetime of one access token; apps renew it with their refresh token (SEC-7).
  accessTokenMinutes: Number(process.env.ACCESS_TOKEN_TTL_MINUTES || 15),
  dataFile: process.env.DATA_FILE || "./data/bleiben.json",
  corsOrigins: process.env.CORS_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000",
  // USE_LOCAL_STORE=1 forces the JSON file store (e.g. local testing without
  // touching the shared MongoDB).
  mongodbUri: process.env.USE_LOCAL_STORE === "1" ? "" : process.env.MONGODB_URI || "",
  mongodbDb: process.env.MONGODB_DB || "bleiben",

  // Where the Flutter web app is served; used to build invite links.
  appBaseUrl: (process.env.APP_BASE_URL || "http://127.0.0.1:5180").replace(/\/+$/, ""),

  // Centralised media storage (property photos, logos, avatars, expense bills).
  // Google Cloud Storage when GCS_BUCKET is set; otherwise Cloudinary when its
  // credentials are set; otherwise files are stored locally under data/uploads
  // and served from /media.
  gcs: parseGcs(),
  cloudinary: parseCloudinary(),

  smtp: {
    host: process.env.SMTP_HOST || "",
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.MAIL_FROM || "Bleiben <no-reply@bleiben.co.in>",
  },

  // No SMS provider is wired yet. Until one is, OTPs are logged and, with
  // ALLOW_DEV_SHORTCUTS=1, returned to the client as `dev_code` so local testing works.
  sms: {
    provider: process.env.SMS_PROVIDER || "",
  },

  // Meta WhatsApp Cloud API for guest and owner alerts (Settings → Notifications).
  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || "",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    template: process.env.WHATSAPP_TEMPLATE || "",
    language: process.env.WHATSAPP_TEMPLATE_LANG || "en",
    apiVersion: process.env.WHATSAPP_API_VERSION || "v21.0",
  },

  otp: {
    length: 6,
    ttlSeconds: Number(process.env.OTP_TTL_SECONDS || 600),
    resendCooldownSeconds: Number(process.env.OTP_RESEND_SECONDS || 60),
    maxSendsPerHour: Number(process.env.OTP_MAX_SENDS_PER_HOUR || 5),
    maxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  },
  // Per-IP / per-account request limits on sign-in and public booking pages.
  rateLimits: process.env.RATE_LIMITS !== "off",
  inviteTtlDays: Number(process.env.INVITE_TTL_DAYS || 7),

  // Bleiben's own Razorpay account for owner subscriptions (not the owners' gateways).
  billing: {
    razorpayKeyId: process.env.BILLING_RAZORPAY_KEY_ID || "",
    razorpayKeySecret: process.env.BILLING_RAZORPAY_KEY_SECRET || "",
    // Development only: pay subscriptions in test mode even when Razorpay keys are set.
    forceTestMode: process.env.BILLING_TEST_MODE === "1",
  },

  // Public URL of this API, used in iCal export links and webhook URLs.
  apiBaseUrl: (process.env.API_BASE_URL || `http://127.0.0.1:${process.env.PORT || 8000}`).replace(/\/+$/, ""),
  // Allow iCal feeds on localhost / private networks (tests and local dev only).
  allowPrivateIcal: process.env.ALLOW_PRIVATE_ICAL === "1",

  // Channex Channel Manager REST API (staging or production).
  channex: {
    baseUrl: (process.env.CHANNEX_BASE_URL || "https://staging.channex.io/api/v1").replace(/\/+$/, ""),
    apiKey: process.env.CHANNEX_API_KEY || "",
    webhookSecret: process.env.CHANNEX_WEBHOOK_SECRET || "",
    // Changes are held this long so edits made one after another go out as
    // one batched call (never longer than ariMaxWaitMs after the first edit).
    ariDebounceMs: Number(process.env.CHANNEX_ARI_DEBOUNCE_MS || 10_000),
    ariMaxWaitMs: Number(process.env.CHANNEX_ARI_MAX_WAIT_MS || 30_000),
  },
};

/**
 * Settings the server refuses to start without (outside dev shortcuts).
 * Returns { errors, warnings }; index.js exits when errors is non-empty.
 */
export function checkStartupConfig(env = process.env, opts = { devShortcuts }) {
  const errors = [];
  const warnings = [];
  // Separate keys (src/keys.js): a malformed DATA_ENCRYPTION_KEYS would make
  // stored gateway secrets unreadable, so refuse to start instead.
  if (env.DATA_ENCRYPTION_KEYS || env.DATA_ENCRYPTION_KEY_ID) {
    const ids = String(env.DATA_ENCRYPTION_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean).map((p) => {
      const [kid, b64 = ""] = p.split(":");
      if (Buffer.from(b64, "base64").length !== 32) errors.push(`DATA_ENCRYPTION_KEYS: key "${kid}" must be 32 bytes, base64.`);
      return kid;
    });
    if (env.DATA_ENCRYPTION_KEY_ID && env.DATA_ENCRYPTION_KEY_ID !== "legacy" && !ids.includes(env.DATA_ENCRYPTION_KEY_ID)) {
      errors.push(`DATA_ENCRYPTION_KEY_ID "${env.DATA_ENCRYPTION_KEY_ID}" is not in DATA_ENCRYPTION_KEYS.`);
    }
  }
  for (const name of ["JWT_SECRET", "HASH_PEPPER"]) {
    if (env[name] && env[name].length < 32) errors.push(`${name} must be at least 32 characters.`);
  }
  const secret = String(env.SECRET_KEY ?? "");
  if (!opts.devShortcuts) {
    if (!secret || DEFAULT_SECRETS.has(secret)) {
      errors.push("SECRET_KEY is missing or still the example value. Set a long random value (at least 32 characters).");
    } else if (secret.length < 32) {
      warnings.push(`SECRET_KEY is only ${secret.length} characters. Use at least 32 random characters.`);
    }
    if (!env.MONGODB_URI && env.USE_LOCAL_STORE !== "1") {
      errors.push("MONGODB_URI is not set. Set it, or USE_LOCAL_STORE=1 to knowingly run on the local JSON file.");
    }
    const cloudinary = env.CLOUDINARY_URL || (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
    if (!env.GCS_BUCKET && !cloudinary) {
      warnings.push("Google Cloud Storage is not set: photos are saved on this server's disk. With more than one API instance, or a container that gets replaced, they go missing. Set GCS_BUCKET and GCS_CREDENTIALS.");
    }
  }
  return { errors, warnings };
}

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function corsOriginList() {
  const raw = config.corsOrigins.trim();
  if (raw === "*") {
    return "*";
  }
  const allowed = raw
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (config.isProduction) {
    return allowed;
  }
  // Outside production also allow any localhost port, since `flutter run -d
  // chrome` serves the app on a random port.
  return (origin, callback) => callback(null, !origin || allowed.includes(origin) || LOCAL_ORIGIN.test(origin));
}
