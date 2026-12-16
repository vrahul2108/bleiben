/** Startup shared by the API (index.js) and the job worker (worker.js). */
import { config, checkStartupConfig } from "./config.js";
import { createDb, createMongoDb } from "./db.js";
import { useSharedLocks } from "./bookings/core.js";

/** Exits when the configuration isn't safe to run (see checkStartupConfig). */
export function assertStartupConfig() {
  const startup = checkStartupConfig();
  for (const w of startup.warnings) console.warn(`[config] ${w}`);
  if (startup.errors.length) {
    for (const e of startup.errors) console.error(`[config] ${e}`);
    console.error("[config] Refusing to start. For local development only, set ALLOW_DEV_SHORTCUTS=1.");
    process.exit(1);
  }
}

/** Opens MongoDB (or the local JSON store) and turns on cross-instance locks for MongoDB. */
export async function openDatabase() {
  let db;
  if (config.mongodbUri) {
    try {
      db = await createMongoDb(config.mongodbUri, config.mongodbDb);
    } catch (err) {
      console.error(`[MongoDB] Connection failed: ${err.message}`);
      console.error("[MongoDB] Check Atlas Network Access (IP Access List) and confirm the cluster is active.");
      if (!config.devShortcuts) {
        // Never silently switch a live server to a local file: bookings would split
        // between two databases.
        process.exit(1);
      }
      console.warn(`[MongoDB] Falling back to local JSON store (${config.dataFile}) — ALLOW_DEV_SHORTCUTS=1.`);
      db = createDb();
    }
  } else {
    db = createDb();
  }
  // Several API instances share one MongoDB: room locks must be shared too.
  if (db.kind === "mongodb") useSharedLocks(db);
  return db;
}
