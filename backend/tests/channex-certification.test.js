import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createChannexClient } from "../src/channex/client.js";
import { createAriOutbox } from "../src/channex/service.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-cert-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

function fakeChannex() {
  const requests = [];
  let seq = 1;
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/api\/v1/, "");
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method: init.method, path, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (init.method === "POST" && ["/properties", "/groups", "/room_types", "/rate_plans"].includes(path)) return json({ data: { id: `${path.slice(1, 4)}-${seq++}` } }, 201);
    if (init.method === "POST" && (path === "/availability" || path === "/restrictions")) return json({ data: [{ id: `task-${seq++}` }] });
    if (init.method === "POST" && path === "/auth/one_time_token") return json({ data: { token: "ott" } });
    return json({ data: [] });
  };
  return { requests, fetchImpl };
}

async function withServer(db, services, run) {
  const mail = [];
  const app = createApp(db, { mailer: { configured: true, send: async (m) => mail.push(m) }, ...services });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    await run(`http://127.0.0.1:${server.address().port}`, mail);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function signUp(base, mail) {
  const email = `c-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  await fetch(`${base}/api/auth/signup/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Host", email, phone: `96${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, country_code: "+91" }),
  });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await fetch(`${base}/api/auth/signup/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  })).json();
  return { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(session.memberships[0].org_id) };
}

test("full sync: 500 days for every room in two calls, once a day, with task ids in the sync log", async (t) => {
  const fake = fakeChannex();
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fake.fetchImpl });
  const db = memoryDb(t);
  await withServer(db, { channex, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } }, async (base, mail) => {
    const host = await signUp(base, mail);
    const other = await signUp(base, mail);
    const call = async (auth, method, p, body) => {
      const r = await fetch(`${base}${p}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json() };
    };
    const prop = (await call(host, "POST", "/api/properties", { title: "Test Property - Bleiben", propertyType: "cottage", basePrice: 4000, capacity: { guests: 2 } })).body;
    await call(host, "POST", `/api/properties/${prop.id}/publish`, {});
    await call(host, "POST", "/api/channels/channex/connect-session", { property_id: prop.id });
    const [first] = await db.findDocs("rooms", { property_id: prop.id });
    // A second room, sent to the channel too.
    await db.insertDoc("rooms", { property_id: prop.id, name: "Double Room", unitCount: 2, maxAdults: 2, status: "active", channex_room_type_id: "rt-x", channex_rate_plan_id: "rp-x" });
    assert.ok(first.channex_room_type_id);

    const before = fake.requests.length;
    const sync = await call(host, "POST", `/api/channels/channex/properties/${prop.id}/full-sync`, {});
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    const calls = fake.requests.slice(before).filter((r) => r.path === "/availability" || r.path === "/restrictions");
    assert.deepEqual(calls.map((c) => c.path).sort(), ["/availability", "/restrictions"]);
    const today = todayStr();
    const last = addDays(today, 499);
    for (const c of calls) {
      const types = new Set(c.body.values.map((v) => v.room_type_id ?? v.rate_plan_id));
      assert.equal(types.size, 2, `${c.path} covers both rooms`);
      assert.equal(c.body.values.map((v) => v.date_from).sort()[0], today);
      assert.equal(c.body.values.map((v) => v.date_to).sort().at(-1), last);
    }
    assert.equal(sync.body.rooms, 2);
    assert.equal(sync.body.task_ids.length, 2);

    const again = await call(host, "POST", `/api/channels/channex/properties/${prop.id}/full-sync`, {});
    assert.equal(again.status, 429);
    assert.ok(again.body.next_allowed_at);

    assert.equal((await call(other, "POST", `/api/channels/channex/properties/${prop.id}/full-sync`, {})).status, 404);

    const log = await call(host, "GET", `/api/channels/channex/sync-log?property_id=${prop.id}`);
    const full = log.body.jobs.filter((j) => j.full_sync);
    assert.equal(full.length, 2);
    assert.deepEqual(full[0].task_ids.sort(), [...sync.body.task_ids].sort());

    const rr = await call(host, "GET", `/api/channels/channex/rooms-rates?property_id=${prop.id}`);
    assert.ok(rr.body.property.full_sync_at);
    assert.equal(rr.body.property.full_sync_tasks.length, 2);
  });
});

test("changes made one after another go out as one batched call", async (t) => {
  const fake = fakeChannex();
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fake.fetchImpl });
  const db = memoryDb(t);
  const property = await db.insertDoc("properties", { org_id: 1, title: "P", channex_property_id: "prop-1", currency: "INR", basePrice: 3000 });
  const rooms = [];
  for (const name of ["Twin Room", "Double Room"]) {
    rooms.push(await db.insertDoc("rooms", { property_id: property.id, name, unitCount: 1, maxAdults: 2, status: "active", channex_room_type_id: `rt-${name}`, channex_rate_plan_id: `rp-${name}` }));
  }
  const outbox = createAriOutbox(db, channex, { debounceMs: 120, maxWaitMs: 1000, minIntervalMs: 0 });
  const d = addDays(todayStr(), 30);
  await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: rooms[0].id, from: d, to: addDays(d, 1), kind: "restrictions" });
  await new Promise((r) => setTimeout(r, 60));
  await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: rooms[1].id, from: addDays(d, 4), to: addDays(d, 5), kind: "restrictions" });
  await new Promise((r) => setTimeout(r, 60));
  await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: rooms[1].id, from: addDays(d, 8), to: addDays(d, 9), kind: "restrictions" });
  await new Promise((r) => setTimeout(r, 400));
  const sent = fake.requests.filter((r) => r.path === "/restrictions");
  assert.equal(sent.length, 1, "one batched restrictions call");
  assert.equal(new Set(sent[0].body.values.map((v) => v.rate_plan_id)).size, 2);

  // Edits that keep coming are still sent within the max wait.
  const start = Date.now();
  for (let i = 0; i < 12; i += 1) {
    await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: rooms[0].id, from: addDays(d, 20 + i), to: addDays(d, 21 + i), kind: "restrictions" });
    await new Promise((r) => setTimeout(r, 100));
    if (fake.requests.filter((r) => r.path === "/restrictions").length > 1) break;
  }
  assert.ok(fake.requests.filter((r) => r.path === "/restrictions").length > 1, "flushed despite constant edits");
  assert.ok(Date.now() - start < 1600);
});

test("ARI send slots are shared: calls of one kind per property stay at least the interval apart", async (t) => {
  const db = memoryDb(t);
  const interval = 6_500;
  const start = Date.now();
  // Five calls asked for at once (as several processes would) get spaced slots.
  const slots = await Promise.all(Array.from({ length: 5 }, () => db.reserveSlot("7:restrictions", interval)));
  const sorted = [...slots].sort((a, b) => a - b);
  assert.ok(sorted[0] >= start && sorted[0] <= Date.now(), "the first call may go now");
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= interval, "each call waits its turn");
  // Other properties and the other kind have their own slots.
  assert.ok((await db.reserveSlot("7:availability", interval)) <= Date.now());
  assert.ok((await db.reserveSlot("8:restrictions", interval)) <= Date.now());
});
