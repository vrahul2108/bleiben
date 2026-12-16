/**
 * Small in-memory rate limiter (fixed window per key). Good for one API
 * process; behind several instances each keeps its own counts, so the real
 * limit is the per-instance limit × instances.
 *
 * rateLimit({ windowMs, max, key }) → Express middleware. `key(req)` returns
 * one key or a list (e.g. the IP and the email being tried); the request is
 * refused with 429 when any of them is over its limit.
 */
export function rateLimit({ name, windowMs, max, key = (req) => req.ip, message = "Too many requests. Please try again in a few minutes." }) {
  const hits = new Map(); // key → { count, resetAt }
  let lastSweep = Date.now();

  const sweep = (now) => {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  };

  const middleware = (req, res, next) => {
    if (middleware.disabled) return next();
    const now = Date.now();
    sweep(now);
    const keys = [key(req)].flat().filter(Boolean).map((k) => `${name}:${k}`);
    let retryAfter = 0;
    for (const k of keys) {
      let entry = hits.get(k);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(k, entry);
      }
      entry.count += 1;
      if (entry.count > max) retryAfter = Math.max(retryAfter, Math.ceil((entry.resetAt - now) / 1000));
    }
    if (retryAfter) {
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({ detail: message, retry_after: retryAfter });
    }
    return next();
  };
  middleware.reset = () => hits.clear();
  return middleware;
}

/** The email or phone a sign-in request is about, lower-cased (for per-account limits). */
export function identifierOf(req) {
  const raw = req.body?.email ?? req.body?.identifier ?? req.body?.phone ?? req.body?.value;
  const v = String(raw ?? "").trim().toLowerCase().replace(/[\s()-]/g, "");
  return v ? `id:${v}` : null;
}
