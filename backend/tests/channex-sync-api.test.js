// End-to-end check of every sync API the Channel Manager uses, against a fake
// Channex: connect, mapping, rooms & rates, inventory grid, outbox + flush,
// failed job retry, resend room, full sync, booking pull, dashboard, sync log,
// reconcile and webhook setup.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createChannexClient } from "../src/channex/client.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-syncapi-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

function fakeChannex() {
  const requests = [];
  const revisions = new Map();
  const state = { failAri: false };
  let seq = 1;
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/api\/v1/, "");
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method: init.method, path, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (init.method === "POST" && ["/properties", "/groups", "/room_types", "/rate_plans"].includes(path)) return json({ data: { id: `${path.slice(1, 4)}-${seq++}` } }, 201);
    if (init.method === "POST" && (path === "/availability" || path === "/restrictions")) {
      if (state.failAri) return json({ errors: { code: "validation_error", title: "Rejected" } }, 422);
      return json({ data: [{ id: `task-${seq++}` }] });
    }
    if (init.method === "POST" && path === "/auth/one_time_token") return json({ data: { token: "ott" } });
    if (init.method === "GET" && path === "/booking_revisions/feed") return json({ data: [...revisions.values()] });
    if (init.method === "GET" && path.startsWith("/booking_revisions/")) return json({ data: revisions.get(path.split("/").pop()) });
    if (init.method === "POST" && path.endsWith("/ack")) {
      revisions.delete(path.split("/")[2]);
      return json({ data: {} });
    }
    if (init.method === "POST" && path === "/webhooks") return json({ data: { id: `wh-${seq++}` } }, 201);
    return json({ data: [] });
  };
  return { requests, revisions, state, fetchImpl };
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
  const email = `s-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  await fetch(`${base}/api/auth/signup/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Host", email, phone: `95${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, country_code: "+91" }),
  });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await fetch(`${base}/api/auth/signup/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  })).json();
  return { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(session.memberships[0].org_id) };
}

test("sync APIs: connect → mapping → inventory → outbox → retry → resend → full sync → bookings → dashboard → log", async (t) => {
  const fake = fakeChannex();
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fake.fetchImpl });
  const db = memoryDb(t);
  await withServer(db, { channex, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } }, async (base, mail) => {
    const host = await signUp(base, mail);
    const other = await signUp(base, mail);
    const call = async (method, p, body, auth = host) => {
      const r = await fetch(`${base}${p}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const cm = (method, p, body, auth) => call(method, `/api/channels/channex${p}`, body, auth);
    const ok = (r, what) => assert.ok(r.status >= 200 && r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.body)}`);

    // Status + property setup
    const status = await cm("GET", "/status");
    ok(status, "status");
    const prop = (await call("POST", "/api/properties", { title: "Sync API Villa", propertyType: "villa", basePrice: 5000, capacity: { guests: 4 } })).body;
    ok(await call("POST", `/api/properties/${prop.id}/publish`, {}), "publish");

    // Connect + mapping + rooms & rates
    ok(await cm("POST", "/connect-session", { property_id: prop.id }), "connect-session");
    const [room] = await db.findDocs("rooms", { property_id: prop.id });
    assert.ok(room.channex_room_type_id && room.channex_rate_plan_id, "room mapped on connect");
    const mapping = await cm("GET", `/mapping?property_id=${prop.id}`);
    ok(mapping, "mapping");
    const rr = await cm("GET", `/rooms-rates?property_id=${prop.id}`);
    ok(rr, "rooms-rates");
    assert.equal((await cm("GET", `/mapping?property_id=${prop.id}`, null, other)).status, 404, "other org can't read mapping");

    // Inventory grid: every restriction code is present per night
    const d1 = addDays(todayStr(), 3);
    ok(await call("PUT", "/api/calendar/rates", { room_ids: [room.id], from: d1, to: d1, price: 7777 }), "set rate");
    ok(await call("PUT", "/api/calendar/rules", { room_ids: [room.id], from: d1, to: d1, min_stay: 3, closed_to_arrival: true }), "set rules");
    const inv = await cm("GET", `/inventory?property_id=${prop.id}&days=7`);
    ok(inv, "inventory");
    const cell = inv.body.rooms[0].cells.find((c) => c.date === d1);
    for (const k of ["available", "price", "min_stay_arrival", "min_stay_through", "max_stay", "stop_sell", "closed_to_arrival", "closed_to_departure", "availability_offset", "max_availability"]) {
      assert.ok(k in cell, `inventory cell has ${k}`);
    }
    assert.equal(cell.price, 7777);
    assert.equal(cell.min_stay_arrival, 3);
    assert.equal(cell.closed_to_arrival, true);

    // Outbox: the calendar changes queue jobs; flush sends them
    const outbox = await cm("GET", "/outbox");
    ok(outbox, "outbox");
    const before = fake.requests.length;
    ok(await cm("POST", "/outbox/flush", { property_id: prop.id }), "flush");
    const sent = fake.requests.slice(before).filter((r) => r.path === "/restrictions" || r.path === "/availability");
    assert.ok(sent.length > 0, "flush sends ARI");
    const restr = sent.filter((r) => r.path === "/restrictions").flatMap((r) => r.body.values);
    const onD1 = restr.filter((v) => v.date_from <= d1 && (v.date_to ?? v.date_from) >= d1);
    assert.ok(onD1.some((v) => Number(v.rate) === 7777 || Number(v.rate) === 777700), `new rate reaches the channel: ${JSON.stringify(onD1)}`);

    // Failed job + retry
    fake.state.failAri = true;
    ok(await call("PUT", "/api/calendar/rates", { room_ids: [room.id], from: d1, to: d1, price: 8000 }), "set rate 2");
    await cm("POST", "/outbox/flush", { property_id: prop.id });
    const log1 = await cm("GET", `/sync-log?property_id=${prop.id}`);
    ok(log1, "sync-log");
    const failed = log1.body.jobs.find((j) => j.status === "failed" || j.status === "pending");
    assert.ok(failed, "a rejected job shows in the sync log");
    fake.state.failAri = false;
    const retried = await cm("POST", `/outbox/${failed.id}/retry`, {});
    ok(retried, "retry");
    assert.equal(retried.body.job.status, "sent");

    // Resend one room + full sync
    ok(await cm("POST", `/rooms/${room.id}/resend`, {}), "resend room");
    const full = await cm("POST", `/properties/${prop.id}/full-sync`, {});
    ok(full, "full sync");

    // Booking pull (feed) imports a channel booking
    const ci = addDays(todayStr(), 10);
    const co = addDays(todayStr(), 12);
    fake.revisions.set("rev-1", {
      id: "rev-1",
      attributes: {
        id: "rev-1",
        booking_id: "bk-1",
        property_id: prop.channex_property_id ?? (await db.findDoc("properties", { id: prop.id })).channex_property_id,
        unique_id: "BDC-1",
        ota_reservation_code: "1",
        ota_name: "BookingCom",
        status: "new",
        arrival_date: ci,
        departure_date: co,
        amount: "9000.00",
        currency: "INR",
        customer: { name: "Asha", surname: "Rao", mail: "asha@example.com" },
        occupancy: { adults: 2, children: 0 },
        rooms: [{ booking_room_id: "br-1", room_type_id: room.channex_room_type_id, checkin_date: ci, checkout_date: co, occupancy: { adults: 2 }, amount: "9000.00" }],
      },
    });
    const pull = await cm("POST", "/bookings/pull", {});
    ok(pull, "bookings pull");
    assert.equal(pull.body.acked, 1);
    const bookings = await cm("GET", `/bookings?property_id=${prop.id}`);
    ok(bookings, "channel bookings");

    // Inventory reflects the imported booking
    const inv2 = await cm("GET", `/inventory?property_id=${prop.id}&from=${ci}&days=2`);
    assert.equal(inv2.body.rooms[0].cells[0].available, 0, "booked night has no availability");

    // Dashboard: booking sources + live feed
    const dash = await cm("GET", "/dashboard");
    ok(dash, "dashboard");
    assert.equal(dash.body.booking_sources.total, 1);
    assert.equal(dash.body.booking_sources.channels[0].revenue, 9000);
    assert.equal(dash.body.booking_sources.channels[0].share, 1);
    assert.ok(dash.body.live_feed.some((e) => e.kind === "new_booking"));
    assert.equal((await cm("GET", "/dashboard", null, other)).body.booking_sources.total, 0, "other org sees nothing");
    assert.equal((await cm("GET", "/dashboard?from=2030-01-02&to=2030-01-01")).status, 400);

    // Reconcile + webhook setup
    ok(await cm("POST", "/reconcile", { property_id: prop.id }), "reconcile");
    ok(await cm("GET", `/reconcile?property_id=${prop.id}`), "reconcile read");
    const wh = await cm("POST", "/webhooks/setup", {});
    assert.ok(wh.status < 500, `webhook setup: ${wh.status} ${JSON.stringify(wh.body)}`);
  });
});
