/**
 * Fixed-window rate limiter (per key). Counts live in a store:
 *   - memoryStore(): this process only (tests, one instance, high-volume reads)
 *   - dbStore(db):   shared by every API instance through the database
 *
 * rateLimit({ name, windowMs, max, key, store }) → Express middleware.
 * `key(req)` returns one key or a list (e.g. the IP and the email being
 * tried); the request is refused with 429 when any of them is over its limit.
 */
export function memoryStore() {
  const hits = new Map(); // key → { count, resetAt }
  let lastSweep = Date.now();
  return {
    async hit(key, windowMs) {
      const now = Date.now();
      if (now - lastSweep >= 60_000) {
        lastSweep = now;
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      }
      let entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(key, entry);
      }
      entry.count += 1;
      return { count: entry.count, resetAt: entry.resetAt };
    },
    reset: () => hits.clear(),
  };
}

/** Counters in the `rate_limits` collection (expired rows are removed by a TTL index). */
export function dbStore(db) {
  return {
    async hit(key, windowMs) {
      for (let i = 0; i < 3; i += 1) {
        const now = Date.now();
        const open = await db.updateDoc("rate_limits", { key, reset_at: { $gt: now } }, {}, { inc: { count: 1 } });
        if (open) return { count: open.count, resetAt: open.reset_at };
        const fresh = { count: 1, reset_at: now + windowMs, expire_at: new Date(now + windowMs) };
        const restarted = await db.updateDoc("rate_limits", { key, reset_at: { $lte: now } }, fresh);
        if (restarted) return { count: 1, resetAt: fresh.reset_at };
        try {
          await db.insertDoc("rate_limits", { key, ...fresh });
          return { count: 1, resetAt: fresh.reset_at };
        } catch (err) {
          if (err?.code !== 11000) throw err; // another instance created it: count again
        }
      }
      return { count: 1, resetAt: Date.now() + windowMs };
    },
  };
}

export function rateLimit({
  name,
  windowMs,
  max,
  key = (req) => req.ip,
  store = memoryStore(),
  message = "Too many requests. Please try again in a few minutes.",
}) {
  return async (req, res, next) => {
    try {
      const keys = [key(req)].flat().filter(Boolean).map((k) => `${name}:${k}`);
      const now = Date.now();
      let retryAfter = 0;
      for (const k of keys) {
        const { count, resetAt } = await store.hit(k, windowMs);
        if (count > max) retryAfter = Math.max(retryAfter, Math.ceil((resetAt - now) / 1000));
      }
      if (retryAfter) {
        res.set("Retry-After", String(retryAfter));
        return res.status(429).json({ detail: message, retry_after: retryAfter });
      }
      return next();
    } catch (err) {
      // A limiter problem must never block sign-in or bookings.
      console.error("[rate-limit]", err?.message ?? err);
      return next();
    }
  };
}

/** The email or phone a sign-in request is about, lower-cased (for per-account limits). */
export function identifierOf(req) {
  const raw = req.body?.email ?? req.body?.identifier ?? req.body?.phone ?? req.body?.value;
  const v = String(raw ?? "").trim().toLowerCase().replace(/[\s()-]/g, "");
  return v ? `id:${v}` : null;
}
