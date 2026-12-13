import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { ChannexError, createChannexClient } from "../src/channex/client.js";
import { compressRanges, verifyChannexHmac } from "../src/channex/model.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-channex-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

async function withServer(db, services, run) {
  const mail = [];
  const mailer = { configured: true, send: async (msg) => mail.push(msg) };
  const app = createApp(db, { mailer, ...services });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`, mail);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function signUpHost(base, mail) {
  const email = `channex-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const reqRes = await fetch(`${base}/api/auth/signup/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Host", email, phone: "9876543210", country_code: "+91" }),
  });
  assert.equal(reqRes.status, 202);
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const verify = await fetch(`${base}/api/auth/signup/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  });
  assert.ok(verify.ok, `verify-otp failed with ${verify.status}`);
  const session = await verify.json();
  return {
    token: session.access_token,
    orgId: session.memberships[0].org_id,
  };
}

test("channex client sends user-api-key header and retries 429", async () => {
  const calls = [];
  const client = createChannexClient({
    baseUrl: "https://staging.channex.io/api/v1/",
    apiKey: "test-key-123",
    baseDelayMs: 5,
    maxRetries: 1,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ errors: { title: "Too Many Requests" } }), { status: 429 });
      }
      return new Response(JSON.stringify({
        data: {
          attributes: { id: "u-1", name: "Aman", email: "aman@example.com" },
          relationships: { organization: { data: { attributes: { id: "o-1", title: "Org", role: "owner" } } } },
        },
      }), { status: 200 });
    },
  });

  const res = await client.whoami();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://staging.channex.io/api/v1/whoami");
  assert.equal(calls[0].init.headers["user-api-key"], "test-key-123");
  assert.equal(res.data.attributes.name, "Aman");
});

test("channex client throws ChannexError on 401 and when unconfigured", async () => {
  const unconfigured = createChannexClient({ apiKey: "" });
  await assert.rejects(() => unconfigured.whoami(), (err) => err instanceof ChannexError && err.status === 503);

  const client = createChannexClient({
    baseUrl: "https://staging.channex.io/api/v1",
    apiKey: "bad-key",
    maxRetries: 0,
    fetchImpl: async () => new Response(JSON.stringify({ errors: { code: "unauthorized", title: "Invalid API key" } }), { status: 401 }),
  });
  await assert.rejects(() => client.whoami(), (err) => err instanceof ChannexError && err.status === 401 && err.message === "Invalid API key");
});

test("GET /api/channels/channex/status verifies configured and unconfigured states", async (t) => {
  await withServer(memoryDb(t), { channex: createChannexClient({ apiKey: "" }) }, async (base, mail) => {
    const { token, orgId } = await signUpHost(base, mail);
    const res = await fetch(`${base}/api/channels/channex/status`, {
      headers: { Authorization: `Bearer ${token}`, "X-Org-Id": String(orgId) },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.configured, false);
    assert.equal(body.connected, false);
  });

  const okClient = createChannexClient({
    baseUrl: "https://staging.channex.io/api/v1",
    apiKey: "staging-key",
    fetchImpl: async () => new Response(JSON.stringify({
      data: {
        attributes: { id: "u-1", name: "aman pathak", email: "amanpathak028@gmail.com" },
        relationships: { organization: { data: { attributes: { id: "o-1", title: "aman pathak Organization", role: "owner" } } } },
      },
    }), { status: 200 }),
  });
  await withServer(memoryDb(t), { channex: okClient }, async (base, mail) => {
    const { token, orgId } = await signUpHost(base, mail);
    const res = await fetch(`${base}/api/channels/channex/status`, {
      headers: { Authorization: `Bearer ${token}`, "X-Org-Id": String(orgId) },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.configured, true);
    assert.equal(body.connected, true);
    assert.equal(body.user.email, "amanpathak028@gmail.com");
    assert.equal(body.organization.role, "owner");
  });
});

test("compressRanges collapses consecutive identical nights into date ranges", () => {
  const ranges = compressRanges([
    { date: "2026-12-10", available: 2 },
    { date: "2026-12-11", available: 2 },
    { date: "2026-12-12", available: 1 },
    { date: "2026-12-13", available: 1 },
    { date: "2026-12-15", available: 1 },
  ], (n) => String(n.available));

  assert.deepEqual(
    ranges.map((r) => ({ from: r.date_from, to: r.date_to, avail: r.sample.available })),
    [
      { from: "2026-12-10", to: "2026-12-11", avail: 2 },
      { from: "2026-12-12", to: "2026-12-13", avail: 1 },
      { from: "2026-12-15", to: "2026-12-15", avail: 1 },
    ],
  );
});

function fakeChannexFetch() {
  const requests = [];
  let seq = 1;
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method: init.method, path: u.pathname.replace(/^\/api\/v1/, ""), body });

    if (init.method === "POST" && u.pathname.endsWith("/groups")) {
      return new Response(JSON.stringify({ data: { id: `grp-${seq++}`, type: "group" } }), { status: 201 });
    }
    if (init.method === "POST" && u.pathname.endsWith("/properties")) {
      return new Response(JSON.stringify({ data: { id: `prop-${seq++}`, type: "property" } }), { status: 201 });
    }
    if (init.method === "POST" && u.pathname.endsWith("/room_types")) {
      return new Response(JSON.stringify({ data: { id: `rt-${seq++}`, type: "room_type" } }), { status: 201 });
    }
    if (init.method === "POST" && u.pathname.endsWith("/rate_plans")) {
      return new Response(JSON.stringify({ data: { id: `rp-${seq++}`, type: "rate_plan" } }), { status: 201 });
    }
    if (init.method === "PUT") {
      return new Response(JSON.stringify({ data: { id: u.pathname.split("/").pop() } }), { status: 200 });
    }
    if (init.method === "POST" && (u.pathname.endsWith("/availability") || u.pathname.endsWith("/restrictions"))) {
      return new Response(JSON.stringify({ data: [{ id: `task-${seq++}`, type: "task" }], meta: { message: "Success" } }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  };
  return { requests, fetchImpl };
}

test("syncPropertyToChannex + event-driven batched ARI outbox across calendar & bookings", async (t) => {
  const { requests, fetchImpl } = fakeChannexFetch();
  const fakeChannex = createChannexClient({
    baseUrl: "https://staging.channex.io/api/v1",
    apiKey: "staging-test-key",
    fetchImpl,
  });

  await withServer(
    memoryDb(t),
    { channex: fakeChannex, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } },
    async (base, mail) => {
      const { token, orgId } = await signUpHost(base, mail);
      const auth = { Authorization: `Bearer ${token}`, "X-Org-Id": String(orgId), "Content-Type": "application/json" };

      // 1. Create + publish property with a 3-unit room
      const propRes = await fetch(`${base}/api/properties`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          title: "Mountain Villa",
          propertyType: "Villa",
          basePrice: 2500,
          address: { city: "Manali", state: "HP", postalCode: "175131", country: "India" },
        }),
      });
      const prop = await propRes.json();
      const roomRes = await fetch(`${base}/api/properties/${prop.id}/rooms`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ name: "Deluxe Room", roomType: "room", unitCount: 3, maxAdults: 2, basePrice: 2500 }),
      });
      const room = await roomRes.json();

      // 2. Sync property -> Channex (creates group, property, room_type, rate_plan + initial ARI)
      const sync1 = await fetch(`${base}/api/channels/channex/properties/${prop.id}/sync`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({}),
      });
      assert.equal(sync1.status, 200);
      const syncBody = await sync1.json();
      assert.ok(syncBody.channex_group_id.startsWith("grp-"));
      assert.ok(syncBody.channex_property_id.startsWith("prop-"));
      assert.equal(syncBody.rooms.length, 1);
      assert.equal(syncBody.ari.flushed, 1);
      assert.equal(syncBody.ari.availability_ranges, 1);
      assert.equal(syncBody.ari.restriction_ranges, 1);
      assert.equal(syncBody.ari.task_ids.length, 2);

      // Re-syncing uses PUT instead of creating duplicates
      const countBeforeResync = requests.length;
      const sync2 = await fetch(`${base}/api/channels/channex/properties/${prop.id}/sync`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({}),
      });
      assert.equal(sync2.status, 200);
      const resyncOps = requests.slice(countBeforeResync).map((r) => `${r.method} ${r.path}`);
      assert.ok(resyncOps.some((op) => op.startsWith("PUT /properties/")));
      assert.ok(resyncOps.some((op) => op.startsWith("PUT /room_types/")));
      assert.ok(resyncOps.some((op) => op.startsWith("PUT /rate_plans/")));

      // 3. Calendar block + rate change + booking coalesce into batched ARI outbox flush
      const d1 = addDays(todayStr(), 5);
      const d2 = addDays(todayStr(), 7);
      const beforeEvents = requests.length;

      const blk = await fetch(`${base}/api/calendar/blocks`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ room_ids: [room.id], from: d1, to: d1, reason: "Maintenance" }),
      });
      assert.equal(blk.status, 201);

      const rate = await fetch(`${base}/api/calendar/rates`, {
        method: "PUT",
        headers: auth,
        body: JSON.stringify({ room_ids: [room.id], from: d1, to: d2, price: 3200 }),
      });
      assert.equal(rate.status, 200);

      const bk = await fetch(`${base}/api/bookings`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          room_id: room.id,
          check_in: addDays(todayStr(), 6),
          check_out: addDays(todayStr(), 8),
          guest: { name: "Test Guest", phone: "9876543210" },
          confirm: true,
        }),
      });
      assert.equal(bk.status, 201);

      // Flush coalesced outbox once
      const flushRes = await fetch(`${base}/api/channels/channex/outbox/flush`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ property_id: prop.id }),
      });
      assert.equal(flushRes.status, 200);
      const flushBody = await flushRes.json();
      assert.equal(flushBody.flushed, 1);

      const pushed = requests.slice(beforeEvents);
      const availCall = pushed.find((r) => r.path === "/availability");
      const restrCall = pushed.find((r) => r.path === "/restrictions");
      assert.ok(availCall && restrCall);
      // Only 1 availability call and 1 restriction call for all 3 PMS mutations
      assert.equal(pushed.filter((r) => r.path === "/availability").length, 1);
      assert.equal(pushed.filter((r) => r.path === "/restrictions").length, 1);
      assert.equal(availCall.body.values.find((v) => v.date_from === d1)?.availability, 0);
      assert.equal(availCall.body.values.find((v) => v.date_from === addDays(todayStr(), 6))?.availability, 2);
      assert.equal(restrCall.body.values[0].rate, "3200.00");

      const outboxRes = await fetch(`${base}/api/channels/channex/outbox?property_id=${prop.id}`, { headers: auth });
      assert.equal(outboxRes.status, 200);
      const jobs = await outboxRes.json();
      assert.ok(jobs.length >= 2);
      assert.equal(jobs[0].status, "sent");
    },
  );
});

function signHmac(rawBody, secret, ts = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac("sha256", secret).update(`${ts}.`).update(rawBody).digest("hex");
  return { ts: String(ts), sig };
}

test("verifyChannexHmac validates single, rotating, stale, and tampered signatures", () => {
  const secret = "whsec_test_123";
  const raw = Buffer.from('{"event":"booking"}', "utf8");
  const nowMs = 1_700_000_000_000;
  const ts = String(Math.floor(nowMs / 1000));
  const good = crypto.createHmac("sha256", secret).update(`${ts}.`).update(raw).digest("hex");

  assert.equal(verifyChannexHmac({ rawBody: raw, timestamp: ts, signatureHeader: good, secret, nowMs }), true);
  // Key rotation sends two comma-separated signatures
  assert.equal(verifyChannexHmac({ rawBody: raw, timestamp: ts, signatureHeader: `${"00".repeat(32)},${good}`, secret, nowMs }), true);
  // Tampered body or stale timestamp fails
  assert.equal(verifyChannexHmac({ rawBody: Buffer.from('{"event":"tampered"}'), timestamp: ts, signatureHeader: good, secret, nowMs }), false);
  assert.equal(verifyChannexHmac({ rawBody: raw, timestamp: String(Number(ts) - 301), signatureHeader: good, secret, nowMs }), false);
});

test("Step 5: signed webhook + revision pull/modify/cancel/ack + unmapped room guard", async (t) => {
  const webhookSecret = "channex_secret_step5";
  const revisions = new Map();
  const ackedIds = [];
  let propSeq = 1;

  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/api\/v1/, "");
    if (init.method === "POST" && p === "/groups") return new Response(JSON.stringify({ data: { id: "grp-w1" } }), { status: 201 });
    if (init.method === "POST" && p === "/properties") return new Response(JSON.stringify({ data: { id: `prop-w${propSeq++}` } }), { status: 201 });
    if (init.method === "POST" && p === "/room_types") return new Response(JSON.stringify({ data: { id: "rt-w1" } }), { status: 201 });
    if (init.method === "POST" && p === "/rate_plans") return new Response(JSON.stringify({ data: { id: "rp-w1" } }), { status: 201 });
    if (init.method === "POST" && (p === "/availability" || p === "/restrictions")) {
      return new Response(JSON.stringify({ data: [{ id: `task-${Date.now()}`, type: "task" }] }), { status: 200 });
    }
    if (init.method === "GET" && p.startsWith("/booking_revisions/feed")) {
      return new Response(JSON.stringify({ data: [...revisions.values()] }), { status: 200 });
    }
    if (init.method === "GET" && p.startsWith("/booking_revisions/")) {
      const id = p.split("/").pop();
      return new Response(JSON.stringify({ data: revisions.get(id) }), { status: 200 });
    }
    if (init.method === "POST" && p.endsWith("/ack")) {
      const id = p.split("/")[2];
      ackedIds.push(id);
      revisions.delete(id);
      return new Response(JSON.stringify({ data: { id, attributes: { acknowledge_status: "acknowledged" } } }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: {} }), { status: 200 });
  };

  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "test-key", fetchImpl });

  await withServer(
    memoryDb(t),
    { channex, channexWebhookSecret: webhookSecret, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } },
    async (base, mail) => {
      const { token, orgId } = await signUpHost(base, mail);
      const auth = { Authorization: `Bearer ${token}`, "X-Org-Id": String(orgId), "Content-Type": "application/json" };

      const prop = await (await fetch(`${base}/api/properties`, {
        method: "POST", headers: auth, body: JSON.stringify({ title: "Coastal Stay", basePrice: 2000 }),
      })).json();
      await fetch(`${base}/api/properties/${prop.id}/rooms`, {
        method: "POST", headers: auth, body: JSON.stringify({ name: "Sea View", unitCount: 1, basePrice: 2000 }),
      });
      await fetch(`${base}/api/channels/channex/properties/${prop.id}/sync`, { method: "POST", headers: auth, body: "{}" });

      const ci1 = addDays(todayStr(), 10);
      const co1 = addDays(todayStr(), 12);

      // Reject unsigned / bad signature webhook
      const badHook = await fetch(`${base}/api/public/webhooks/channex`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hmac-timestamp": "123", "x-hmac-signature-256": "deadbeef" },
        body: JSON.stringify({ event: "booking", payload: { booking_revision_id: "rev-1" } }),
      });
      assert.equal(badHook.status, 401);

      // 1. New OTA booking via signed webhook
      revisions.set("rev-1", {
        id: "rev-1",
        type: "booking_revision",
        attributes: {
          id: "rev-1",
          booking_id: "chx-bk-1",
          property_id: "prop-w1",
          unique_id: "BDC-998877",
          system_id: "sys-1",
          ota_reservation_code: "998877",
          ota_name: "BookingCom",
          status: "new",
          arrival_date: ci1,
          departure_date: co1,
          amount: "4000.00",
          currency: "INR",
          notes: "Late check-in",
          customer: { name: "Riya", surname: "Sharma", mail: "riya@example.com", phone: "+919999999999" },
          occupancy: { adults: 2, children: 0 },
          rooms: [{ booking_room_id: "br-1", room_type_id: "rt-w1", checkin_date: ci1, checkout_date: co1, occupancy: { adults: 2, children: 0 }, amount: "4000.00" }],
        },
      });
      const rawNew = JSON.stringify({ event: "booking", property_id: "prop-w1", payload: { booking_revision_id: "rev-1" } });
      const h1 = signHmac(rawNew, webhookSecret);
      const hook1 = await fetch(`${base}/api/public/webhooks/channex`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-hmac-timestamp": h1.ts, "x-hmac-signature-256": h1.sig },
        body: rawNew,
      });
      assert.equal(hook1.status, 200);
      const b1 = await hook1.json();
      assert.equal(b1.acked, 1);
      assert.deepEqual(ackedIds, ["rev-1"]);

      let list = await (await fetch(`${base}/api/bookings`, { headers: auth })).json();
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].source, "booking_com");
      assert.equal(list.items[0].guest.name, "Riya Sharma");
      assert.equal(list.items[0].total, 4000);

      // 2. Modified revision via Feed pull endpoint
      const co2 = addDays(todayStr(), 13);
      revisions.set("rev-2", {
        id: "rev-2",
        attributes: {
          id: "rev-2",
          booking_id: "chx-bk-1",
          property_id: "prop-w1",
          unique_id: "BDC-998877",
          system_id: "sys-2",
          ota_reservation_code: "998877",
          ota_name: "BookingCom",
          status: "modified",
          arrival_date: ci1,
          departure_date: co2,
          amount: "6000.00",
          customer: { name: "Riya", surname: "Sharma", mail: "riya@example.com", phone: "+919999999999" },
          rooms: [{ booking_room_id: "br-1", room_type_id: "rt-w1", checkin_date: ci1, checkout_date: co2, occupancy: { adults: 2, children: 0 }, amount: "6000.00" }],
        },
      });
      const pullMod = await (await fetch(`${base}/api/channels/channex/bookings/pull`, { method: "POST", headers: auth, body: "{}" })).json();
      assert.equal(pullMod.acked, 1);
      list = await (await fetch(`${base}/api/bookings`, { headers: auth })).json();
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].check_out, co2);
      assert.equal(list.items[0].total, 6000);

      // 3. Cancelled revision releases Bleiben booking
      revisions.set("rev-3", {
        id: "rev-3",
        attributes: {
          id: "rev-3",
          booking_id: "chx-bk-1",
          property_id: "prop-w1",
          unique_id: "BDC-998877",
          system_id: "sys-3",
          ota_reservation_code: "998877",
          ota_name: "BookingCom",
          status: "cancelled",
          arrival_date: ci1,
          departure_date: co2,
          rooms: [{ booking_room_id: "br-1", room_type_id: "rt-w1", is_cancelled: true }],
        },
      });
      const pullCancel = await (await fetch(`${base}/api/channels/channex/bookings/pull`, { method: "POST", headers: auth, body: "{}" })).json();
      assert.equal(pullCancel.acked, 1);
      list = await (await fetch(`${base}/api/bookings`, { headers: auth })).json();
      assert.equal(list.items[0].status, "cancelled");

      // 4. Unmapped room stays unacknowledged (never acked!)
      revisions.set("rev-bad", {
        id: "rev-bad",
        attributes: {
          id: "rev-bad",
          booking_id: "chx-bk-bad",
          property_id: "prop-w1",
          unique_id: "ABB-111",
          ota_name: "Airbnb",
          status: "new",
          arrival_date: ci1,
          departure_date: co1,
          customer: { name: "Guest" },
          rooms: [{ booking_room_id: "br-bad", room_type_id: "unknown-rt" }],
        },
      });
      const pullBad = await (await fetch(`${base}/api/channels/channex/bookings/pull`, { method: "POST", headers: auth, body: "{}" })).json();
      assert.equal(pullBad.acked, 0);
      assert.equal(pullBad.revisions[0].reason, "unmapped_room");
    },
  );
});

test("channels: Channex's own codes (BookingCom, AirBNB…) map to the short codes the app shows", async () => {
  const { publicChannel, channelCode } = await import("../src/channex/controller.js");
  const bdc = publicChannel({ id: "ch1", attributes: { channel: "BookingCom", title: "noida property", is_active: true, properties: ["p1"] } });
  assert.equal(bdc.code, "BDC");
  assert.equal(bdc.name, "Booking.com");
  assert.equal(bdc.title, "noida property");
  assert.deepEqual(
    ["AirBNB", "BookingCom", "Expedia", "Agoda", "GoogleHotelARI", "BDC"].map(channelCode),
    ["ABB", "BDC", "EXP", "AGO", "GHA", "BDC"],
  );
  // A channel the app has no name for keeps its code and shows its own title.
  assert.equal(publicChannel({ attributes: { channel: "OneHotelRez", title: "My channel" } }).name, "My channel");
});
