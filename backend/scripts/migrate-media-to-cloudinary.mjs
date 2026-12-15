#!/usr/bin/env node
/**
 * One-off: moves locally stored photos (/media/… under data/uploads) to Cloudinary and
 * rewrites every reference to them, so all images are served from Cloudinary.
 *
 *   npm run media:migrate-cloudinary            # dry run — lists what would move
 *   npm run media:migrate-cloudinary -- --apply # uploads and rewrites the database
 *
 * Needs the Cloudinary variables in backend/.env (see .env.example). Works with the
 * local JSON store (USE_LOCAL_STORE=1) and with MongoDB, using the same settings as
 * the API. Safe to re-run: references that already point at Cloudinary are skipped,
 * and a file referenced from several places is uploaded once. Local files are kept.
 */
import fs from "node:fs/promises";
import path from "node:path";

import { config } from "../src/config.js";
import { createDb, createMongoDb } from "../src/db.js";
import { cloudinaryEnabled, storePhoto, uploadsDir } from "../src/uploads.js";

const APPLY = process.argv.includes("--apply");

// Collections that hold image URLs (profile photos, logos, listing / room photos,
// expense bills, channel content). Unknown or empty collections are simply skipped.
const COLLECTIONS = ["users", "org_settings", "properties", "rooms", "expenses", "channex_state", "rate_plans"];

const EXT = { ".jpg": "jpg", ".jpeg": "jpg", ".png": "png", ".webp": "webp" };

function useLocalStore() {
  return process.env.USE_LOCAL_STORE === "1" || !config.mongodbUri;
}

/** Calls `visit` for every string in a JSON value; returns a copy with replacements. */
async function mapStrings(value, visit) {
  if (typeof value === "string") return visit(value);
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value) out.push(await mapStrings(v, visit));
    return out;
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await mapStrings(v, visit);
    return out;
  }
  return value;
}

async function main() {
  if (!cloudinaryEnabled()) {
    console.error("Cloudinary is not configured. Set CLOUDINARY_URL (or CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) in backend/.env.");
    process.exit(1);
  }
  const db = useLocalStore() ? createDb(config.dataFile) : await createMongoDb();
  console.log(`${APPLY ? "Migrating" : "Dry run —"} local media → Cloudinary (${db.kind}, folder "${config.cloudinary.folder}")`);

  const uploaded = new Map(); // "/media/…" → Cloudinary URL
  const missing = new Set();
  let refs = 0;
  let docsChanged = 0;

  async function toCloudinary(mediaPath) {
    if (uploaded.has(mediaPath)) return uploaded.get(mediaPath);
    const rel = mediaPath.slice("/media/".length);
    const file = path.resolve(uploadsDir, rel);
    if (!file.startsWith(path.resolve(uploadsDir) + path.sep)) return null; // stay inside uploads/
    const ext = EXT[path.extname(file).toLowerCase()];
    let buffer;
    try {
      buffer = await fs.readFile(file);
    } catch {
      missing.add(mediaPath);
      return null;
    }
    if (!ext) return null;
    if (!APPLY) {
      uploaded.set(mediaPath, `(would upload ${rel})`);
      return uploaded.get(mediaPath);
    }
    const folder = path.posix.dirname(rel); // e.g. properties/12, avatars, logos/3
    const result = await storePhoto(folder, buffer, ext);
    if (result.error) throw new Error(`${mediaPath}: ${result.error}`);
    uploaded.set(mediaPath, result.url);
    console.log(`  ↑ ${mediaPath} → ${result.url}`);
    return result.url;
  }

  for (const collection of COLLECTIONS) {
    const docs = await db.findDocs(collection, {});
    for (const doc of docs) {
      if (doc.id == null) continue;
      const set = {};
      for (const [key, value] of Object.entries(doc)) {
        if (key === "id") continue;
        let changed = false;
        const next = await mapStrings(value, async (s) => {
          if (!s.startsWith("/media/")) return s;
          refs++;
          const url = await toCloudinary(s);
          if (!url) return s;
          changed = true;
          return APPLY ? url : s;
        });
        if (changed && APPLY) set[key] = next;
        else if (changed) set[key] = true;
      }
      if (Object.keys(set).length) {
        docsChanged++;
        if (APPLY) await db.updateDoc(collection, { id: doc.id }, set);
        else console.log(`  · ${collection}#${doc.id}: ${Object.keys(set).join(", ")}`);
      }
    }
  }

  console.log(`\n${refs} local photo reference(s), ${uploaded.size} file(s) ${APPLY ? "uploaded" : "to upload"}, ${docsChanged} document(s) ${APPLY ? "updated" : "to update"}.`);
  if (missing.size) console.log(`${missing.size} referenced file(s) not found locally (left unchanged):\n  ${[...missing].join("\n  ")}`);
  if (!APPLY) console.log("Nothing was changed. Re-run with --apply to migrate.");
  await db.close?.();
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
