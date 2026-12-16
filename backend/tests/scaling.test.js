// Report P1: several API instances on one database (locks, jobs, limits,
// unique booking codes, atomic appends, health probes).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { insertBooking } from "../src/bookings/core.js";
import { createDb } from "../src/db.js";
import { LockBusyError, runJobOnce, tryAcquire, withSharedLocks } from "../src/locks.js";
import { dbStore } from "../src/rateLimit.js";

function memoryDb(t) {
  const filePath = `./data/test-scale-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("a shared lock held by one instance makes the other wait, and frees after a crash", async (t) => {
  const db = memoryDb(t);
  const order = [];
  // Two "instances" (different owners) want the same room.
  const a = withSharedLocks(db, ["room:1"], async () => {
    order.push("a-start");
    await sleep(80);
    order.push("a-end");
  }, { owner: "instance-a" });
  await sleep(10);
  const b = withSharedLocks(db, ["room:1"], async () => order.push("b"), { owner: "instance-b" });
  await Promise.all([a, b]);
  assert.deepEqual(order, ["a-start", "a-end", "b"]);
  assert.equal((await db.findDocs("locks", {})).length, 0, "released after use");

  // A crashed holder never releases: its lease expires and another instance takes over.
  assert.equal(await tryAcquire(db, "room:2", "crashed", 50), true);
  assert.equal(await tryAcquire(db, "room:2", "other", 50), false);
  await sleep(70);
  assert.equal(await tryAcquire(db, "room:2", "other", 50), true);

  // A lock that stays busy too long gives a clear 503, not a hang.
  await tryAcquire(db, "room:3", "slow", 60_000);
  await assert.rejects(withSharedLocks(db, ["room:3"], async () => {}, { owner: "x", waitMs: 50 }), LockBusyError);
});

test("a scheduled job runs once per interval across instances", async (t) => {
  const db = memoryDb(t);
  let runs = 0;
  const job = async () => {
    runs += 1;
    await sleep(30);
  };
  // Three instances tick at the same moment: one runs it.
  const results = await Promise.all(["a", "b", "c"].map((owner) => runJobOnce(db, "demo", 200, job, { owner })));
  assert.equal(runs, 1);
  assert.equal(results.filter(Boolean).length, 1);
  // Another tick inside the same interval does nothing.
  assert.equal(await runJobOnce(db, "demo", 200, job, { owner: "b" }), false);
  await sleep(220);
  assert.equal(await runJobOnce(db, "demo", 200, job, { owner: "b" }), true);
  assert.equal(runs, 2);
  // A failing run is recorded and doesn't block the next interval.
  await sleep(220);
  await assert.rejects(runJobOnce(db, "demo", 200, async () => { throw new Error("boom"); }, { owner: "a" }), /boom/);
  assert.equal((await db.findDoc("job_runs", { name: "demo" })).last_error, "boom");
});

test("booking codes are retried when the database refuses a duplicate", async (t) => {
  const db = memoryDb(t);
  let refused = 0;
  const flaky = new Proxy(db, {
    get(target, prop) {
      if (prop !== "insertDoc") return target[prop];
      return async (collection, doc) => {
        if (collection === "bookings" && refused === 0) {
          refused += 1;
          throw Object.assign(new Error("E11000 duplicate key"), { code: 11000, keyPattern: { code: 1 } });
        }
        return target.insertDoc(collection, doc);
      };
    },
  });
  const b = await insertBooking(flaky, { org_id: 1, status: "confirmed" });
  assert.equal(refused, 1);
  assert.match(b.code, /^BLB-[0-9A-F]{6}$/);
});

test("appends with push never overwrite each other", async (t) => {
  const db = memoryDb(t);
  const b = await db.insertDoc("bookings", { events: [{ action: "created" }] });
  await Promise.all([
    db.updateDoc("bookings", { id: b.id }, {}, { push: { events: { action: "one" } } }),
    db.updateDoc("bookings", { id: b.id }, { status: "x" }, { push: { events: [{ action: "two" }, { action: "three" }] }, inc: { rev: 1 } }),
  ]);
  const after = await db.findDoc("bookings", { id: b.id });
  assert.deepEqual(after.events.map((e) => e.action), ["created", "one", "two", "three"]);
  assert.equal(after.rev, 1);
});

test("rate limits are shared by every instance using the database store", async (t) => {
  const db = memoryDb(t);
  const servers = [];
  t.after(() => servers.forEach((s) => s.close()));
  const bases = [];
  for (let i = 0; i < 2; i += 1) {
    // Two API instances on one database (own process memory each).
    const app = createApp(db, { rateLimits: true, rateLimitStore: dbStore(db), mailer: { configured: true, send: async () => ({ delivered: true }) } });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    servers.push(server);
    bases.push(`http://127.0.0.1:${server.address().port}`);
  }
  const statuses = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await fetch(`${bases[i % 2]}/api/auth/login/request-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "someone@example.com" }),
    });
    statuses.push(res.status);
  }
  // 10 allowed in total across both instances, not 10 each.
  assert.equal(statuses.filter((s) => s === 429).length, 2);
});

test("livez never touches the database; readyz reports it", async (t) => {
  const db = memoryDb(t);
  let up = true;
  const probeDb = new Proxy(db, {
    get: (target, prop) => (prop === "ping" ? async () => { if (!up) throw new Error("down"); return true; } : target[prop]),
  });
  const server = createApp(probeDb).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/readyz`)).status, 200);
  up = false;
  assert.equal((await fetch(`${base}/api/readyz`)).status, 503);
  assert.equal((await fetch(`${base}/api/livez`)).status, 200);
});
