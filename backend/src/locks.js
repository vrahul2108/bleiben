/**
 * Locks and job leases shared by every API instance, kept in the main
 * database (no Redis needed). Each lock is one `locks` row per key with an
 * owner and an expiry; a unique index on `key` lets only one instance hold it.
 * Expiry is a safety net for a crashed instance: a holder renews its lease
 * while it works, so a slow request never loses its lock.
 */
import crypto from "node:crypto";

export const INSTANCE_ID = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isDuplicate = (err) => err?.code === 11000;

export class LockBusyError extends Error {
  constructor(key) {
    super("Someone else is changing this right now. Please try again in a moment.");
    this.status = 503;
    this.key = key;
  }
}

/** Takes `key` for `owner` if it is free or its holder's lease expired. */
export async function tryAcquire(db, key, owner, ttlMs) {
  const now = Date.now();
  const taken = await db.updateDoc("locks", { key, expires_at: { $lt: now } }, { owner, expires_at: now + ttlMs });
  if (taken) return true;
  if (await db.findDoc("locks", { key })) return false;
  try {
    await db.insertDoc("locks", { key, owner, expires_at: now + ttlMs });
    return true;
  } catch (err) {
    if (isDuplicate(err)) return false; // another instance inserted it first
    throw err;
  }
}

export async function release(db, key, owner) {
  await db.deleteDocs("locks", { key, owner });
}

/**
 * Holds every key (in the given order) across instances while `fn` runs.
 * Waits up to `waitMs` for a busy key, then throws LockBusyError (503).
 */
export async function withSharedLocks(db, keys, fn, { ttlMs = 30_000, waitMs = 15_000, owner = `${INSTANCE_ID}-${crypto.randomUUID()}` } = {}) {
  const held = [];
  const renew = setInterval(() => {
    for (const key of held) {
      db.updateDoc("locks", { key, owner }, { expires_at: Date.now() + ttlMs }).catch(() => {});
    }
  }, Math.max(1000, Math.floor(ttlMs / 3)));
  renew.unref?.();
  try {
    for (const key of keys) {
      const deadline = Date.now() + waitMs;
      let delay = 15;
      while (!(await tryAcquire(db, key, owner, ttlMs))) {
        if (Date.now() > deadline) throw new LockBusyError(key);
        await sleep(delay + Math.random() * delay);
        delay = Math.min(delay * 2, 250);
      }
      held.push(key);
    }
    return await fn();
  } finally {
    clearInterval(renew);
    await Promise.all(held.map((key) => release(db, key, owner).catch(() => {})));
  }
}

/**
 * Runs a scheduled job at most once per `intervalMs` across all instances.
 * Returns true when this instance ran it. A crashed run frees the job after
 * `leaseMs`.
 */
export async function runJobOnce(db, name, intervalMs, fn, { leaseMs = 15 * 60_000, owner = INSTANCE_ID } = {}) {
  const now = Date.now();
  let claimed = await db.updateDoc(
    "job_runs",
    { name, locked_until: { $lt: now }, next_run_at: { $lte: now } },
    { owner, locked_until: now + leaseMs, started_at: new Date(now).toISOString() },
  );
  if (!claimed && !(await db.findDoc("job_runs", { name }))) {
    try {
      await db.insertDoc("job_runs", { name, owner, locked_until: now + leaseMs, next_run_at: 0, started_at: new Date(now).toISOString() });
      claimed = true;
    } catch (err) {
      if (!isDuplicate(err)) throw err;
    }
  }
  if (!claimed) return false;
  let error = null;
  try {
    await fn();
  } catch (err) {
    error = err;
  }
  // Next run one interval after this one started (a little early, so a tick
  // that lands right on time isn't skipped).
  await db.updateDoc("job_runs", { name, owner }, {
    locked_until: 0,
    next_run_at: now + intervalMs - Math.min(5_000, intervalMs / 10),
    finished_at: new Date().toISOString(),
    last_error: error ? String(error.message ?? error).slice(0, 300) : null,
  });
  if (error) throw error;
  return true;
}
