import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { checkStartupConfig } from "../src/config.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-sec-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

/** Every store call waits a few ms, like a real database, so parallel requests interleave. */
function slowDb(db, ms = 5) {
  return new Proxy(db, {
    get(target, prop) {
      const v = target[prop];
      if (typeof v !== "function") return v;
      return async (...args) => {
        await new Promise((r) => setTimeout(r, ms));
        return v.apply(target, args);
      };
    },
  });
}

async function withServer(db, services, run) {
  const mail = [];
  const app = createApp(db, { mailer: { configured: true, send: async (m) => (mail.push(m), { delivered: true }) }, ...services });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, headers = {}, raw } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    let parsed = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  try {
    await run(call, mail);
  } finally {
    await new Promise((r) => server.close(r));
    // Let after-response work (activity log) finish before the data file is removed.
    await new Promise((r) => setTimeout(r, 100));
  }
}

const lastCode = (mail) => (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
const wrongCode = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

test("startup refuses a missing/example SECRET_KEY and a missing database unless dev shortcuts are on", () => {
  const strict = { devShortcuts: false };
  assert.equal(checkStartupConfig({}, strict).errors.length, 2);
  assert.equal(checkStartupConfig({ SECRET_KEY: "change-me-in-production", MONGODB_URI: "mongodb://x" }, strict).errors.length, 1);
  assert.equal(checkStartupConfig({ SECRET_KEY: "bleiben-dev-secret-change-me", USE_LOCAL_STORE: "1" }, strict).errors.length, 1);
  const cloud = { CLOUDINARY_URL: "cloudinary://k:s@demo" };
  const short = checkStartupConfig({ SECRET_KEY: "short-but-custom", MONGODB_URI: "mongodb://x", ...cloud }, strict);
  assert.deepEqual([short.errors.length, short.warnings.length], [0, 1]);
  const good = checkStartupConfig({ SECRET_KEY: "x".repeat(40), MONGODB_URI: "mongodb://x", ...cloud }, strict);
  assert.deepEqual([good.errors.length, good.warnings.length], [0, 0]);
  // Photos on local disk get lost with several instances: warn.
  const noCloud = checkStartupConfig({ SECRET_KEY: "x".repeat(40), MONGODB_URI: "mongodb://x" }, strict);
  assert.match(noCloud.warnings.join(" "), /Google Cloud Storage/);
  // A Google Cloud bucket counts as shared storage too.
  const gcs = checkStartupConfig({ SECRET_KEY: "x".repeat(40), MONGODB_URI: "mongodb://x", GCS_BUCKET: "bleiben-media" }, strict);
  assert.deepEqual([gcs.errors.length, gcs.warnings.length], [0, 0]);
  assert.equal(checkStartupConfig({}, { devShortcuts: true }).errors.length, 0);
});

test("security headers, no X-Powered-By, 400 for malformed JSON", async (t) => {
  await withServer(memoryDb(t), {}, async (call) => {
    const health = await call("GET", "/api/health");
    assert.equal(health.headers.get("x-powered-by"), null);
    assert.equal(health.headers.get("x-content-type-options"), "nosniff");
    assert.ok(health.headers.get("strict-transport-security"));
    assert.equal(health.headers.get("cross-origin-resource-policy"), "cross-origin");
    const bad = await call("POST", "/api/auth/login/request-otp", { raw: "{not json" });
    assert.equal(bad.status, 400);
    assert.match(bad.body.detail, /not valid JSON/);
  });
});

test("parallel OTP guesses can't go past the attempt limit", async (t) => {
  await withServer(slowDb(memoryDb(t)), {}, async (call, mail) => {
    const email = "guess@example.com";
    await call("POST", "/api/auth/signup/request-otp", { body: { name: "G", email } });
    const code = lastCode(mail);
    const wrong = wrongCode(code);
    const results = await Promise.all(
      Array.from({ length: 40 }, () => call("POST", "/api/auth/signup/verify-otp", { body: { email, code: wrong } })),
    );
    const checked = results.filter((r) => r.status === 400 && /Incorrect OTP|Too many/.test(r.body.detail)).length;
    assert.equal(checked, 5, "exactly maxAttempts guesses are checked");
    assert.equal(results.filter((r) => r.status === 429).length, 35);
    // The right code no longer works once the attempts are used up.
    assert.equal((await call("POST", "/api/auth/signup/verify-otp", { body: { email, code } })).status, 429);
  });
});

test("one OTP creates one account even when verified several times at once", async (t) => {
  const db = memoryDb(t);
  await withServer(slowDb(db), {}, async (call, mail) => {
    const email = "race@example.com";
    await call("POST", "/api/auth/signup/request-otp", { body: { name: "R", email, phone: "9876500001", country_code: "+91" } });
    const code = lastCode(mail);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => call("POST", "/api/auth/signup/verify-otp", { body: { email, code } })),
    );
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal((await db.findDocs("users", { email })).length, 1);
  });
});

test("two payments recorded at the same time can't overpay a booking", async (t) => {
  const db = memoryDb(t);
  await withServer(slowDb(db), {}, async (call, mail) => {
    const email = "payer@example.com";
    await call("POST", "/api/auth/signup/request-otp", { body: { name: "Host", email } });
    const session = (await call("POST", "/api/auth/signup/verify-otp", { body: { email, code: lastCode(mail) } })).body;
    const orgId = session.memberships[0].org_id;
    const headers = { Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(orgId) };
    const booking = await db.insertDoc("bookings", {
      org_id: orgId, property_id: 1, room_id: 1, code: "BLTEST", status: "confirmed", total: 10000,
      payments: [], paid: 0, events: [], check_in: "2030-01-01", check_out: "2030-01-03", guest: { name: "G" },
      created_at: new Date().toISOString(),
    });
    const results = await Promise.all(
      [1, 2].map(() => call("POST", `/api/bookings/${booking.id}/payments`, { headers, body: { amount: 8000, method: "cash" } })),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 400]);
    const after = await db.findDoc("bookings", { id: booking.id });
    assert.equal(after.payments.length, 1);
    assert.equal(after.paid, 8000);
  });
});

test("sign-in requests are rate limited per IP and per account", async (t) => {
  await withServer(memoryDb(t), { rateLimits: true }, async (call) => {
    const statuses = [];
    for (let i = 0; i < 12; i += 1) {
      statuses.push((await call("POST", "/api/auth/login/request-otp", { body: { identifier: "nobody@example.com" } })).status);
    }
    assert.ok(statuses.slice(0, 10).every((s) => s !== 429));
    assert.deepEqual(statuses.slice(10), [429, 429]);
    const limited = await call("POST", "/api/auth/login/request-otp", { body: { identifier: "someone-else@example.com" } });
    assert.equal(limited.status, 429, "the same IP is limited across accounts");
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
  });
});
