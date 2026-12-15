import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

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

/** Stores an already-validated image buffer (Cloudinary when configured, else /media). */
export async function storePhoto(folder, buffer, ext) {
  return cloudinaryEnabled() ? uploadToCloudinary(folder, buffer, ext) : saveLocally(folder, buffer, ext);
}

/**
 * Saves a base64 image into <folder>. With Cloudinary configured the image goes to
 * Cloudinary (`<CLOUDINARY_FOLDER>/<folder>`) and the returned URL is its HTTPS
 * delivery URL; otherwise it is written to /media/<folder>. Returns `{ url }` (an
 * unguessable name) or `{ error }`.
 */
export async function savePhoto(folder, body) {
  const photo = readPhoto(body);
  if (photo.error) return { error: photo.error };
  return storePhoto(folder, photo.buffer, photo.ext);
}

/**
 * True when `url` is a photo this server stored in `folder` — a local /media path or a
 * Cloudinary delivery URL under the configured cloud and folder.
 */
export function isStoredPhotoUrl(url, folder) {
  const u = String(url ?? "");
  if (u.startsWith(`/media/${folder}/`)) return true;
  const c = config.cloudinary;
  if (!c.cloudName) return false;
  const prefix = `https://res.cloudinary.com/${c.cloudName}/image/upload/`;
  if (!u.startsWith(prefix)) return false;
  return u.includes(`/${`${c.folder}/${folder}`.replace(/\/+/g, "/")}/`);
}
