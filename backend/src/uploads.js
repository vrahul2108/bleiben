import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { Storage } from "@google-cloud/storage";

import { config } from "./config.js";

/** Local fallback: photos are stored next to the data file and served from /media. */
export const uploadsDir = path.resolve(path.dirname(path.resolve(config.dataFile)), "uploads");

const MAX_BYTES = 5 * 1024 * 1024;
const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Detects the image type from its first bytes (never trust the filename). */
function sniff(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.length > 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

/** True when a Google Cloud Storage bucket is configured (see config.gcs). */
export function gcsEnabled() {
  return Boolean(config.gcs.bucket);
}

let gcsClient = null;

/** The Storage client (created once). Tests can swap in a fake with setGcsClient. */
function gcs() {
  if (!gcsClient) {
    const g = config.gcs;
    gcsClient = new Storage({
      ...(g.projectId ? { projectId: g.projectId } : {}),
      ...(g.credentials ? { credentials: g.credentials, projectId: g.projectId || g.credentials.project_id } : {}),
      ...(g.apiEndpoint ? { apiEndpoint: g.apiEndpoint } : {}),
    });
  }
  return gcsClient;
}

export function setGcsClient(client) {
  gcsClient = client;
}

/** Object path inside the bucket for a stored file: <GCS_FOLDER>/<folder>/<name>. */
function gcsObjectPath(folder, name) {
  return `${config.gcs.folder}/${folder}/${name}`.replace(/\/+/g, "/").replace(/^\//, "");
}

/**
 * Uploads to Google Cloud Storage. Files get an unguessable name and a
 * one-year cache header (they never change). The bucket must allow public
 * reads (or sit behind a CDN set as GCS_PUBLIC_BASE_URL). Returns `{ url }` or `{ error }`.
 */
async function uploadToGcs(folder, buffer, ext, contentType) {
  const g = config.gcs;
  const objectPath = gcsObjectPath(folder, `${crypto.randomBytes(16).toString("hex")}.${ext}`);
  try {
    await gcs()
      .bucket(g.bucket)
      .file(objectPath)
      .save(buffer, {
        resumable: false,
        contentType,
        metadata: { cacheControl: "public, max-age=31536000, immutable" },
        timeout: g.timeoutMs,
      });
    return { url: `${g.publicBaseUrl}/${objectPath}` };
  } catch (err) {
    console.error("[gcs] upload failed", err?.code ?? "", err?.message ?? err);
    return { error: "Couldn't upload the file right now. Please try again." };
  }
}

/** True when Cloudinary credentials are configured (see config.cloudinary). */
export function cloudinaryEnabled() {
  const c = config.cloudinary;
  return Boolean(c.cloudName && c.apiKey && c.apiSecret);
}

/** Cloudinary signature: SHA-1 of the sorted `k=v&…` params followed by the API secret. */
export function signCloudinaryParams(params, apiSecret) {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(toSign + apiSecret).digest("hex");
}

/**
 * Delivery URL with automatic format and quality (f_auto,q_auto), so browsers get
 * WebP/AVIF where they can. `secureUrl` is the URL Cloudinary returned on upload.
 */
export function cloudinaryDeliveryUrl(secureUrl) {
  return String(secureUrl).replace("/image/upload/", "/image/upload/f_auto,q_auto/");
}

/** Uploads to Cloudinary (signed REST call, no SDK). Returns `{ url }` or `{ error }`. */
async function uploadToCloudinary(folder, buffer, ext) {
  const c = config.cloudinary;
  const params = {
    folder: `${c.folder}/${folder}`.replace(/\/+/g, "/"),
    public_id: crypto.randomBytes(16).toString("hex"),
    timestamp: Math.floor(Date.now() / 1000),
  };
  const body = new URLSearchParams({
    ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    api_key: c.apiKey,
    signature: signCloudinaryParams(params, c.apiSecret),
    file: `data:${MIME[ext]};base64,${buffer.toString("base64")}`,
  });
  try {
    const res = await fetch(`${c.apiBase}/${encodeURIComponent(c.cloudName)}/image/upload`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(c.timeoutMs),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.secure_url) {
      console.error("[cloudinary] upload failed", res.status, json?.error?.message ?? "");
      return { error: "Couldn't upload the photo right now. Please try again." };
    }
    return { url: cloudinaryDeliveryUrl(json.secure_url) };
  } catch (err) {
    console.error("[cloudinary] upload error", err?.message ?? err);
    return { error: "Couldn't upload the photo right now. Please try again." };
  }
}

async function saveLocally(folder, buffer, ext) {
  const dir = path.join(uploadsDir, String(folder));
  await fs.mkdir(dir, { recursive: true });
  const name = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
  await fs.writeFile(path.join(dir, name), buffer);
  return { url: `/media/${folder}/${name}` };
}

/** Reads and validates a base64 image body. Returns `{ buffer, ext }` or `{ error }`. */
export function readPhoto(body) {
  const raw = String(body?.data || "").replace(/^data:[^;]+;base64,/, "");
  if (!raw) return { error: "No image received" };
  let buffer;
  try {
    buffer = Buffer.from(raw, "base64");
  } catch {
    return { error: "Couldn't read that image" };
  }
  if (buffer.length > MAX_BYTES) return { error: "The photo must be 5 MB or smaller" };
  const ext = sniff(buffer);
  if (!ext) return { error: "Use a JPG, PNG or WebP photo" };
  return { buffer, ext };
}

/**
 * Stores an already-validated file: Google Cloud Storage when configured, else
 * Cloudinary (images only) when configured, else /media. `contentType` defaults
 * from the extension, so callers can store other media (e.g. video) too.
 */
export async function storeFile(folder, buffer, ext, contentType = MIME[ext] ?? "application/octet-stream") {
  if (gcsEnabled()) return uploadToGcs(folder, buffer, ext, contentType);
  if (cloudinaryEnabled() && MIME[ext]) return uploadToCloudinary(folder, buffer, ext);
  return saveLocally(folder, buffer, ext);
}

/** Stores an already-validated image buffer (see storeFile). */
export async function storePhoto(folder, buffer, ext) {
  return storeFile(folder, buffer, ext);
}

/**
 * Saves a base64 image into <folder>: to Google Cloud Storage
 * (`<GCS_FOLDER>/<folder>`) or Cloudinary when configured, returning its HTTPS
 * URL; otherwise it is written to /media/<folder>. Returns `{ url }` (an
 * unguessable name) or `{ error }`.
 */
export async function savePhoto(folder, body) {
  const photo = readPhoto(body);
  if (photo.error) return { error: photo.error };
  return storePhoto(folder, photo.buffer, photo.ext);
}

/**
 * True when `url` is a photo this server stored in `folder`: a local /media path,
 * a Google Cloud Storage URL under the configured bucket and folder, or (for
 * photos uploaded before the move) a Cloudinary URL under the configured cloud.
 */
export function isStoredPhotoUrl(url, folder) {
  const u = String(url ?? "");
  if (u.startsWith(`/media/${folder}/`)) return true;
  const g = config.gcs;
  if (g.publicBaseUrl && u.startsWith(`${g.publicBaseUrl}/${gcsObjectPath(folder, "")}`)) return true;
  const c = config.cloudinary;
  if (!c.cloudName) return false;
  const prefix = `https://res.cloudinary.com/${c.cloudName}/image/upload/`;
  if (!u.startsWith(prefix)) return false;
  return u.includes(`/${`${c.folder}/${folder}`.replace(/\/+/g, "/")}/`);
}
