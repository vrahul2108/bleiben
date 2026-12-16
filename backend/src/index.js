import { config, checkStartupConfig } from "./config.js";
import { createApp } from "./app.js";
import { createDb, createMongoDb } from "./db.js";
import { expireHolds } from "./routes/bookings.js";
import { dispatchScheduled } from "./routes/messages.js";
import { billingReminders } from "./routes/billing.js";
import { syncDueConnections } from "./routes/channels.js";
import { createMailer, createSmsSender } from "./messaging.js";
import { createChannexClient } from "./channex/client.js";
import { reconcileDueProperties } from "./channex/manage.js";
import { createAriOutbox, pollBookingFeed } from "./channex/service.js";
import { sendChannelDigests } from "./channex/alerts.js";

const startup = checkStartupConfig();
for (const w of startup.warnings) console.warn(`[config] ${w}`);
if (startup.errors.length) {
  for (const e of startup.errors) console.error(`[config] ${e}`);
  console.error("[config] Refusing to start. For local development only, set ALLOW_DEV_SHORTCUTS=1.");
  process.exit(1);
}

let db;
if (config.mongodbUri) {
  try {
    db = await createMongoDb(config.mongodbUri, config.mongodbDb);
  } catch (err) {
    console.error(`[MongoDB] Connection failed: ${err.message}`);
    console.error(
      "[MongoDB] Check Atlas Network Access (IP Access List) and confirm the cluster is active.",
    );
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
const channex = createChannexClient();
const alertServices = { mailer: createMailer(), sms: createSmsSender() };
const channexOutbox = createAriOutbox(db, channex, { services: alertServices });
const app = createApp(db, { channex, channexOutbox });

// Release 15-minute booking holds that were never paid (MVP plan §2).
setInterval(() => {
  expireHolds(db, channexOutbox).catch((err) => console.error("[holds]", err.message));
  // Scheduled guest messages (held if the booking changed).
  dispatchScheduled(db).catch((err) => console.error("[scheduled]", err.message));
}, 60_000).unref();

// Retry any pending Channex ARI outbox deltas (never triggers full syncs on a timer).
setInterval(() => {
  channexOutbox.flushAll().catch((err) => console.error("[channex-outbox]", err.message));
}, 60_000).unref();

// Backup for lost webhooks: import any unacknowledged Channex booking every minute.
const channexFeedServices = { mailer: createMailer(), sms: createSmsSender() };
let pollingFeed = false;
setInterval(async () => {
  if (pollingFeed) return;
  pollingFeed = true;
  try {
    await pollBookingFeed(db, channex, channexFeedServices, { outbox: channexOutbox });
  } catch (err) {
    console.error("[channex-feed]", err.message);
  } finally {
    pollingFeed = false;
  }
}, 60_000).unref();

// Nightly check that channels hold Bleiben's prices, availability and stay
// rules (each connected property about once a day; mismatches raise an alert).
let reconciling = false;
setInterval(async () => {
  if (reconciling) return;
  reconciling = true;
  try {
    await reconcileDueProperties(db, channex, { services: alertServices });
  } catch (err) {
    console.error("[channex-reconcile]", err.message);
  } finally {
    reconciling = false;
  }
}, 60 * 60_000).unref();

// Daily channel summary, at each organisation's chosen hour (checked every 15 min).
setInterval(() => {
  sendChannelDigests(db, alertServices).catch((err) => console.error("[channel-digest]", err.message));
}, 15 * 60_000).unref();

// iCal calendar sync (each connection every 30 min, backoff on errors) and
// subscription reminders (trial/plan ending, read-only grace).
const workerServices = { mailer: createMailer(), sms: createSmsSender() };
let syncing = false;
setInterval(async () => {
  if (syncing) return;
  syncing = true;
  try {
    await syncDueConnections(db, workerServices);
  } catch (err) {
    console.error("[ical]", err.message);
  } finally {
    syncing = false;
  }
}, 5 * 60_000).unref();
setInterval(() => {
  billingReminders(db, workerServices).catch((err) => console.error("[billing]", err.message));
}, 60 * 60_000).unref();

const green = (text) => `\x1b[32m${text}\x1b[0m`;
const yellow = (text) => `\x1b[33m${text}\x1b[0m`;
const dim = (text) => `\x1b[2m${text}\x1b[0m`;

const server = app.listen(config.port, "0.0.0.0", () => {
  const status =
    db.kind === "mongodb"
      ? `${green("✔ MongoDB connected")} ${dim(`(${db.dbName})`)}`
      : yellow(`[!] Local JSON store (${config.dataFile})`);
  console.log(`${config.appName} API running on http://localhost:${config.port}`);
  console.log(status);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(async () => {
      await db.close?.();
      process.exit(0);
    });
  });
}
