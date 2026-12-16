import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createChannexClient } from "../src/channex/client.js";
import { ARI_MAX_ATTEMPTS, createAriOutbox, retryDelayMinutes } from "../src/channex/service.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-cm-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

/** A property + room already linked to Channex, inserted straight into the store. */
async function linkedRoom(db) {
  const now = new Date().toISOString();
  const property = await db.insertDoc("properties", {
    org_id: 1, title: "Linked Villa", propertyType: "villa", basePrice: 4000, status: "active",
    channex_property_id: "prop-x", capacity: { guests: 2 }, created_at: now, updated_at: now,
  });
  const room = await db.insertDoc("rooms", {
    property_id: property.id, org_id: 1, name: "Entire property", roomType: "entire_place", maxAdults: 2, maxChildren: 0,
    unitCount: 1, basePrice: null, status: "active", channex_room_type_id: "rt-x", channex_rate_plan_id: "rp-x", created_at: now, updated_at: now,
  });
  return { property, room };
}

test("retry delays double up to an hour", () => {
  assert.deepEqual([1, 2, 3, 4, 7, 8, 12].map(retryDelayMinutes), [1, 2, 4, 8, 60, 60, 60]);
});

test("a change made while a push is in flight is queued again, not marked sent", async (t) => {
  const db = memoryDb(t);
  const { property, room } = await linkedRoom(db);
  let release;
  const gate = new Promise((r) => (release = r));
  const calls = [];
  const channex = {
    configured: true,
    async updateAvailability(values) {
      calls.push(values);
      if (calls.length === 1) await gate; // hold the first push open
      return { data: [{ id: `task-${calls.length}` }] };
    },
    async updateRestrictions() {
      return { data: [] };
    },
  };
  const outbox = createAriOutbox(db, channex, { debounceMs: -1, minIntervalMs: 0 });
  const from = addDays(todayStr(), 3);
  await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: room.id, from, to: addDays(from, 2), kind: "availability" });

  const flushing = outbox.flushProperty(property.id);
  await new Promise((r) => setTimeout(r, 20));
  // A booking lands while the first push is still waiting on Channex.
  await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: room.id, from, to: addDays(from, 2), kind: "availability" });
  release();
  await flushing;

  const jobs = (await db.findDocs("channex_outbox", { property_id: property.id })).sort((a, b) => a.id - b.id);
  assert.equal(jobs.length, 2, "the mid-push change got its own job");
  assert.equal(jobs[0].status, "sent");
  assert.equal(jobs[1].status, "pending");

  await outbox.flushProperty(property.id);
  assert.equal(calls.length, 2, "the queued change is pushed on the next round");
  assert.equal((await db.findDoc("channex_outbox", { id: jobs[1].id })).status, "sent");
});

test("failed pushes back off, then stop as failed, and can be retried", async (t) => {
  const db = memoryDb(t);
  const { property, room } = await linkedRoom(db);
  let failing = true;
  const channex = {
    configured: true,
    async updateAvailability() {
      if (failing) throw new Error("Channex is down");
      return { data: [{ id: "task-ok" }] };
    },
    async updateRestrictions() {
      return { data: [] };
    },
  };
  const outbox = createAriOutbox(db, channex, { debounceMs: -1, minIntervalMs: 0 });
  await outbox.enqueueAri({ orgId: 1, propertyId: property.id, roomId: room.id, from: todayStr(), to: addDays(todayStr(), 3), kind: "availability" });

  await assert.rejects(outbox.flushProperty(property.id), /Channex is down/);
  let [job] = await db.findDocs("channex_outbox", { property_id: property.id });
  assert.equal(job.status, "pending");
  assert.equal(job.attempts, 1);
  assert.ok(Date.parse(job.next_attempt_at) > Date.now(), "waits before the next try");

  // The minute timer leaves it alone until it is due.
  const results = await outbox.flushAll();
  assert.equal(results.length, 0);

  // Last allowed attempt: becomes failed.
  await db.updateDoc("channex_outbox", { id: job.id }, { attempts: ARI_MAX_ATTEMPTS - 1, next_attempt_at: new Date(Date.now() - 1000).toISOString() });
  const after = await outbox.flushAll();
  assert.match(after[0].error, /Channex is down/);
  [job] = await db.findDocs("channex_outbox", { property_id: property.id });
  assert.equal(job.status, "failed");
  assert.equal(job.next_attempt_at, null);

  failing = false;
  const retried = await outbox.retryJob(job.id);
  assert.equal(retried.job.status, "sent");
});

function fakeChannex() {
  const requests = [];
  let seq = 1;
  const channels = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/api\/v1/, "");
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method: init.method, path, query: Object.fromEntries(u.searchParams), body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (init.method === "POST" && path === "/groups") return json({ data: { id: `grp-${seq++}` } }, 201);
    if (init.method === "POST" && path === "/properties") return json({ data: { id: `prop-${seq++}` } }, 201);
    if (init.method === "POST" && path === "/room_types") return json({ data: { id: `rt-${seq++}` } }, 201);
    if (init.method === "POST" && path === "/rate_plans") return json({ data: { id: `rp-${seq++}` } }, 201);
    if (init.method === "POST" && (path === "/availability" || path === "/restrictions")) return json({ data: [{ id: `task-${seq++}` }] });
    if (init.method === "POST" && path === "/auth/one_time_token") return json({ data: { token: "one-time-abc" } });
    if (init.method === "GET" && path === "/channels") {
      const pid = u.searchParams.get("filter[property_id]");
      return json({ data: channels.filter((c) => !pid || c.attributes.properties.includes(pid)) });
    }
    if (init.method === "GET" && path.startsWith("/channels/")) {
      const ch = channels.find((c) => c.id === path.split("/")[2]);
      return ch ? json({ data: ch }) : json({ errors: { code: "not_found", title: "Not found" } }, 404);
    }
    if (init.method === "POST" && /\/channels\/[^/]+\/(activate|deactivate)$/.test(path)) {
      const [, , id, action] = path.split("/");
      const ch = channels.find((c) => c.id === id);
      ch.attributes.is_active = action === "activate";
      return json({ data: ch });
    }
    return json({ data: {} });
  };
  return { requests, channels, fetchImpl };
}

async function signUp(base, mail) {
  const email = `cm-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  await fetch(`${base}/api/auth/signup/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Host", email, phone: "9876543210", country_code: "+91" }),
  });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await fetch(`${base}/api/auth/signup/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  })).json();
  return { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(session.memberships[0].org_id) };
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

test("Channel Manager tabs: overview, properties, connect, channels, mapping, sync log, alerts", async (t) => {
  const fake = fakeChannex();
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fake.fetchImpl });
  const webhookSecret = "whsec_manager_test";
  await withServer(memoryDb(t), { channex, channexWebhookSecret: webhookSecret, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } }, async (base, mail) => {
    const auth = await signUp(base, mail);
    const get = async (p) => {
      const r = await fetch(`${base}/api/channels/channex${p}`, { headers: auth });
      return { status: r.status, body: await r.json() };
    };
    const post = async (p, body = {}) => {
      const r = await fetch(`${base}/api/channels/channex${p}`, { method: "POST", headers: auth, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };

    const prop = await (await fetch(`${base}/api/properties`, {
      method: "POST", headers: auth, body: JSON.stringify({ title: "Pine Cottage", propertyType: "cottage", basePrice: 5000, capacity: { guests: 4 } }),
    })).json();

    // Draft properties can't be connected.
    const early = await post("/connect-session", { property_id: prop.id });
    assert.equal(early.status, 400, JSON.stringify(early.body));
    assert.match(early.body.detail, /Publish/);

    const pub = await fetch(`${base}/api/properties/${prop.id}/publish`, { method: "POST", headers: auth, body: "{}" });
    assert.equal(pub.status, 200, await pub.clone().text());

    let props = await get("/properties");
    assert.equal(props.status, 200);
    assert.equal(props.body[0].connected, false);

    // Connect: links the property to Channex on first use and returns the embedded screen URL.
    const session = await post("/connect-session", { property_id: prop.id });
    assert.equal(session.status, 200, JSON.stringify(session.body));
    assert.equal(session.body.synced, true);
    const url = new URL(session.body.url);
    assert.equal(url.origin + url.pathname, "https://staging.channex.io/auth/exchange");
    assert.equal(url.searchParams.get("oauth_session_key"), "one-time-abc");
    assert.equal(url.searchParams.get("app_mode"), "headless");
    assert.equal(url.searchParams.get("redirect_to"), "/channels");
    assert.equal(url.searchParams.get("available_channels"), "ABB,BDC,EXP,AGO,VRB,GHA");
    const tokenReq = fake.requests.find((r) => r.path === "/auth/one_time_token");
    assert.ok(tokenReq.body.one_time_token.property_id.startsWith("prop-"));

    props = await get("/properties");
    assert.equal(props.body[0].connected, true);
    assert.equal(props.body[0].rooms_synced, 1);
    const channexPropertyId = tokenReq.body.one_time_token.property_id;

    // Host connected Airbnb in the embedded screen; it maps our room's rate plan.
    const ratePlanId = fake.requests.find((r) => r.method === "POST" && r.path === "/rate_plans") && "rp-4";
    fake.channels.push(
      { id: "ch-abb", type: "channel", attributes: { channel: "ABB", title: "Airbnb", is_active: true, properties: [channexPropertyId], rate_plans: [{ rate_plan_id: ratePlanId }] } },
      { id: "ch-bdc", type: "channel", attributes: { channel: "BDC", title: "Booking.com", is_active: false, properties: [channexPropertyId], rate_plans: [] } },
      { id: "ch-other", type: "channel", attributes: { channel: "ABB", title: "Someone else", is_active: true, properties: ["prop-not-ours"], rate_plans: [] } },
    );

    const channels = await get(`/channels?property_id=${prop.id}`);
    assert.deepEqual(channels.body.channels.map((c) => [c.name, c.active]), [["Airbnb", true], ["Booking.com", false]]);
    // Each OTA card names the properties it sells.
    assert.deepEqual(channels.body.channels[1].properties, [{ id: prop.id, title: prop.title }]);
    assert.equal(channels.body.offered[0].name, "Airbnb");

    const mapping = await get(`/mapping?property_id=${prop.id}`);
    assert.equal(mapping.body.rooms.length, 1);
    assert.equal(mapping.body.rooms[0].synced, true);
    const byChannel = Object.fromEntries(mapping.body.rooms[0].channels.map((c) => [c.channel_id, c.mapped]));
    assert.deepEqual(byChannel, { "ch-abb": true, "ch-bdc": false });

    // Pause / resume a channel; another organisation's channel is refused.
    assert.equal((await post("/channels/ch-bdc/activate")).body.active, true);
    assert.equal((await post("/channels/ch-abb/deactivate")).body.active, false);
    assert.equal((await post("/channels/ch-other/deactivate")).status, 404);

    // Webhook: saved to the inbox, raises an alert.
    const hookBody = JSON.stringify({ event: "sync_error", property_id: channexPropertyId, payload: { error: "Airbnb rejected the price" } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto.createHmac("sha256", webhookSecret).update(`${ts}.`).update(hookBody).digest("hex");
    const sendHook = (headers) =>
      fetch(`${base}/api/public/webhooks/channex`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: hookBody });
    // Unsigned and wrongly signed webhooks are refused.
    assert.equal((await sendHook({})).status, 401);
    assert.equal((await sendHook({ "x-hmac-timestamp": ts, "x-hmac-signature-256": "00".repeat(32) })).status, 401);
    const hook = await sendHook({ "x-hmac-timestamp": ts, "x-hmac-signature-256": sig });
    assert.equal(hook.status, 200);
    // The same signed request sent again is a replay: acknowledged, not processed twice.
    const replay = await sendHook({ "x-hmac-timestamp": ts, "x-hmac-signature-256": sig });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).duplicate, true);

    const overview = await get("/overview");
    assert.equal(overview.body.configured, true);
    assert.deepEqual(overview.body.properties, { total: 1, connected: 1 });
    assert.equal(overview.body.alerts.length, 1);
    assert.match(overview.body.alerts[0].title, /rejected an update/);
    assert.equal(overview.body.sync.failed, 0);

    const log = await get(`/sync-log?property_id=${prop.id}`);
    assert.ok(log.body.jobs.length >= 1);
    assert.equal(log.body.jobs[0].status, "sent");
    assert.equal(log.body.events[0].event, "sync_error");
    assert.equal(log.body.events[0].status, "processed");

    const resolved = await post(`/alerts/${overview.body.alerts[0].id}/resolve`);
    assert.equal(resolved.body.status, "resolved");
    assert.equal((await get("/overview")).body.alerts.length, 0);
  });
});

test("Channel Manager without a Channex key shows a not-connected state", async (t) => {
  const channex = createChannexClient({ apiKey: "" });
  await withServer(memoryDb(t), { channex }, async (base, mail) => {
    const auth = await signUp(base, mail);
    const overview = await (await fetch(`${base}/api/channels/channex/overview`, { headers: auth })).json();
    assert.equal(overview.configured, false);
    const channels = await (await fetch(`${base}/api/channels/channex/channels`, { headers: auth })).json();
    assert.equal(channels.configured, false);
    assert.equal(channels.offered.length, 6);
    const connect = await fetch(`${base}/api/channels/channex/connect-session`, { method: "POST", headers: auth, body: JSON.stringify({ property_id: 1 }) });
    assert.equal(connect.status, 503);
  });
});
