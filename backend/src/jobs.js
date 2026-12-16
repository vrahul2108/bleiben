/**
 * Background jobs. Each one runs at most once per interval across every
 * process that calls startJobs (a database lease, see runJobOnce), so
 * running several API instances never sends guests or owners duplicate
 * messages (report LB-2). Run them in the API (default) or in one
 * dedicated worker (`npm run worker`, with RUN_JOBS=0 on the API instances).
 */
import { runJobOnce } from "./locks.js";
import { expireHolds } from "./routes/bookings.js";
import { dispatchScheduled } from "./routes/messages.js";
import { billingReminders } from "./routes/billing.js";
import { syncDueConnections } from "./routes/channels.js";
import { createMailer, createSmsSender } from "./messaging.js";
import { reconcileDueProperties } from "./channex/manage.js";
import { pollBookingFeed } from "./channex/service.js";
import { sendChannelDigests } from "./channex/alerts.js";

const MINUTE = 60_000;

export function jobList(db, { channex, channexOutbox, services = { mailer: createMailer(), sms: createSmsSender() } }) {
  return [
    // Release 15-minute booking holds that were never paid (MVP plan §2).
    { name: "expire-holds", every: MINUTE, run: () => expireHolds(db, channexOutbox) },
    // Scheduled guest messages (held if the booking changed).
    { name: "scheduled-messages", every: MINUTE, run: () => dispatchScheduled(db) },
    // Retry any pending Channex ARI outbox deltas (never triggers full syncs on a timer).
    { name: "channex-outbox", every: MINUTE, run: () => channexOutbox.flushAll() },
    // Backup for lost webhooks: import any unacknowledged Channex booking.
    { name: "channex-feed", every: MINUTE, run: () => pollBookingFeed(db, channex, services, { outbox: channexOutbox }) },
    // Nightly check that channels hold Bleiben's prices, availability and stay
    // rules (each connected property about once a day; mismatches raise an alert).
    { name: "channex-reconcile", every: 60 * MINUTE, run: () => reconcileDueProperties(db, channex, { services }) },
    // Daily channel summary, at each organisation's chosen hour.
    { name: "channel-digest", every: 15 * MINUTE, run: () => sendChannelDigests(db, services) },
    // iCal calendar sync (each connection every 30 min, backoff on errors).
    { name: "ical-sync", every: 5 * MINUTE, run: () => syncDueConnections(db, services) },
    // Subscription reminders (trial/plan ending, read-only grace).
    { name: "billing-reminders", every: 60 * MINUTE, run: () => billingReminders(db, services) },
  ];
}

/** Starts every job; returns a stop() function. */
export function startJobs(db, deps, { tickMs = 30_000 } = {}) {
  const running = new Set();
  const jobs = jobList(db, deps);
  const tick = () => {
    for (const job of jobs) {
      if (running.has(job.name)) continue; // still busy from the last tick
      running.add(job.name);
      runJobOnce(db, job.name, job.every, job.run)
        .catch((err) => console.error(`[${job.name}]`, err?.message ?? err))
        .finally(() => running.delete(job.name));
    }
  };
  const timer = setInterval(tick, tickMs);
  timer.unref();
  return () => clearInterval(timer);
}
