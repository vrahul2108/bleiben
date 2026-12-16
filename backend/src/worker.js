/**
 * Background job worker (`npm run worker`): runs the scheduled jobs without
 * serving HTTP. Use one worker with RUN_JOBS=0 on the API instances when the
 * API runs as several instances. Running more than one worker is still safe:
 * each job runs once per interval (database lease).
 */
import { assertStartupConfig, openDatabase } from "./bootstrap.js";
import { startJobs } from "./jobs.js";
import { createMailer, createSmsSender } from "./messaging.js";
import { createChannexClient } from "./channex/client.js";
import { createAriOutbox } from "./channex/service.js";

assertStartupConfig();
const db = await openDatabase();

const channex = createChannexClient();
const services = { mailer: createMailer(), sms: createSmsSender() };
const channexOutbox = createAriOutbox(db, channex, { services });
const stopJobs = startJobs(db, { channex, channexOutbox, services });
// Keep the process alive (job timers are unref'd so the API can exit cleanly).
const keepAlive = setInterval(() => {}, 60 * 60_000);

console.log(`Bleiben worker running (${db.kind === "mongodb" ? `MongoDB ${db.dbName}` : "local JSON store"}).`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    stopJobs();
    clearInterval(keepAlive);
    await db.close?.();
    process.exit(0);
  });
}
