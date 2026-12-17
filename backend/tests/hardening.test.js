// Report P2: SSRF-safe iCal fetches, separate keys with key IDs, trimmed health.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

import jwt from "jsonwebtoken";

import { createApp } from "../src/app.js";
import { fetchFeed, privateAddress } from "../src/channels/ical.js";
import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { needsReseal, open, seal } from "../src/keys.js";
import { createAccessToken, readAccessToken } from "../src/security.js";

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("private and metadata addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:169.254.169.254", "::ffff:172.16.0.1", "224.0.0.1"]) {
    assert.equal(privateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) assert.equal(privateAddress(ip), false, ip);
});

test("an iCal link that redirects to an internal address is refused", async () => {
  const allow = config.allowPrivateIcal;
  config.allowPrivateIcal = false;
  try {
    const seen = [];
    const fakeFetch = async (url, opts) => {
      seen.push(url);
      assert.equal(opts.redirect, "manual", "redirects are never followed blindly");
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
    };
    await assert.rejects(fetchFeed("https://1.1.1.1/calendar.ics", fakeFetch), /isn't reachable/);
    assert.equal(seen.length, 1, "the internal address is never requested");

    // A redirect to another public address is followed (each hop checked).
    const hops = async (url) =>
      url.includes("final")
        ? new Response("BEGIN:VCALENDAR\nEND:VCALENDAR", { status: 200 })
        : new Response(null, { status: 301, headers: { location: "https://8.8.8.8/final.ics" } });
    assert.match(await fetchFeed("https://1.1.1.1/start.ics", hops), /VCALENDAR/);

    // Endless redirects stop.
    const loop = async () => new Response(null, { status: 302, headers: { location: "https://1.1.1.1/again" } });
    await assert.rejects(fetchFeed("https://1.1.1.1/x", loop), /too many times/);
  } finally {
    config.allowPrivateIcal = allow;
  }
});

test("sealed values carry a key id, old v1 values still open, rotation re-seals", () => {
  const legacyKey = crypto.createHash("sha256").update(`${config.secretKey}:payment-gateway`).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", legacyKey, iv);
  const enc = Buffer.concat([c.update("rzp_old_secret", "utf8"), c.final()]);
  const v1 = `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
  assert.equal(open(v1), "rzp_old_secret");

  const k1 = crypto.randomBytes(32).toString("base64");
  const k2 = crypto.randomBytes(32).toString("base64");
  const sealedWithK1 = withEnv({ DATA_ENCRYPTION_KEYS: `k1:${k1}`, DATA_ENCRYPTION_KEY_ID: "k1" }, () => {
    const s = seal("bank-123");
    assert.match(s, /^v2\.k1\./);
    assert.equal(open(s), "bank-123");
    assert.equal(needsReseal(v1), true);
    return s;
  });
  withEnv({ DATA_ENCRYPTION_KEYS: `k1:${k1},k2:${k2}`, DATA_ENCRYPTION_KEY_ID: "k2" }, () => {
    assert.equal(open(sealedWithK1), "bank-123", "old key still opens during rotation");
    assert.equal(needsReseal(sealedWithK1), true);
    const resealed = seal(open(sealedWithK1));
    assert.match(resealed, /^v2\.k2\./);
    assert.equal(needsReseal(resealed), false);
  });
  withEnv({ DATA_ENCRYPTION_KEYS: `k2:${k2}`, DATA_ENCRYPTION_KEY_ID: "k2" }, () => {
    assert.throws(() => open(sealedWithK1), /No data encryption key "k1"/);
  });
});

test("JWT_SECRET rotation: new tokens use the new key, old ones work via JWT_SECRET_PREVIOUS", () => {
  const oldSecret = "o".repeat(40);
  const newSecret = "n".repeat(40);
  const oldToken = withEnv({ JWT_SECRET: oldSecret }, () => createAccessToken(7));
  withEnv({ JWT_SECRET: newSecret, JWT_SECRET_PREVIOUS: oldSecret }, () => {
    assert.equal(readAccessToken(oldToken), 7);
    const fresh = createAccessToken(8);
    assert.equal(jwt.verify(fresh, newSecret).sub, "8");
  });
  withEnv({ JWT_SECRET: newSecret, JWT_SECRET_PREVIOUS: "" }, () => {
    assert.throws(() => readAccessToken(oldToken));
  });
});

test("public health shows only up/down", async (t) => {
  const file = `./data/test-hard-${process.pid}-${Date.now()}.json`;
  t.after(() => fs.rmSync(file, { force: true }));
  const server = createApp(createDb(file)).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = await (await fetch(`${base}/api/health`)).json();
  assert.deepEqual(Object.keys(body).sort(), ["app", "status"]);
  assert.equal((await fetch(`${base}/api/admin/health`)).status, 401);
});
