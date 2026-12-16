import { config } from "./config.js";
import { createApp } from "./app.js";
import { assertStartupConfig, openDatabase } from "./bootstrap.js";
import { startJobs } from "./jobs.js";
import { createMailer, createSmsSender } from "./messaging.js";
import { createChannexClient } from "./channex/client.js";
import { createAriOutbox } from "./channex/service.js";

assertStartupConfig();
const db = await openDatabase();

const channex = createChannexClient();
const alertServices = { mailer: createMailer(), sms: createSmsSender() };
const channexOutbox = createAriOutbox(db, channex, { services: alertServices });
const app = createApp(db, { channex, channexOutbox });

// Background jobs (holds, scheduled messages, Channex, iCal, billing). Each runs
// once per interval across all instances. Set RUN_JOBS=0 on API instances when
// a separate `npm run worker` process runs them instead.
const jobsOn = process.env.RUN_JOBS !== "0";
const stopJobs = jobsOn ? startJobs(db, { channex, channexOutbox, services: alertServices }) : () => {};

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
  if (!jobsOn) console.log(dim("Background jobs off here (RUN_JOBS=0); run them with `npm run worker`."));
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopJobs();
    server.close(async () => {
      await db.close?.();
      process.exit(0);
    });
  });
}
