import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createDb } from "../src/db.js";
import { tripSection } from "../src/routes/trips.js";

function memoryDb(t) {
  const filePath = `./data/test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

/** Fake mailer/SMS + a fake fetch serving iCal feeds and the Razorpay API. */
function fakeServices() {
  const mail = [];
  const sms = [];
  const feeds = new Map();
  const razorpay = { orders: [], keysOk: true };
  const fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.razorpay.com/v1/orders")) {
      if (!razorpay.keysOk) return new Response("{}", { status: 401 });
      if ((init.method ?? "GET") === "GET") return Response.json({ items: [] });
      const body = JSON.parse(init.body);
      const order = { id: `order_${crypto.randomBytes(5).toString("hex")}`, currency: "INR", amount: body.amount };
      razorpay.orders.push(order);
      return Response.json(order);
    }
    if (feeds.has(u)) return new Response(feeds.get(u), { status: 200 });
    return new Response("not found", { status: 404 });
  };
  return {
    mail,
    sms,
    feeds,
    razorpay,
    services: {
      mailer: { configured: true, send: async (m) => (mail.push(m), { delivered: true }) },
      sms: { configured: true, send: async (m) => (sms.push(m), { delivered: true }) },
      fetch,
    },
  };
}

async function withServer(db, services, run) {
  const app = createApp(db, services);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, body, org, raw, headers: extra } = {}) => {
    const headers = { "Content-Type": "application/json", ...(extra ?? {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (org) headers["X-Org-Id"] = String(org);
    const res = await fetch(`${base}${path}`, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    const text = await res.text();
    let parsed = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* text */
    }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  try {
    await run(call);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const codeFrom = (list) => (list.filter((m) => /\d{6}/.test(m.text)).at(-1).text.match(/\d{6}/) ?? [])[0];

async function signUp(call, fakes, name, email) {
  await call("POST", "/api/auth/signup/request-otp", { body: { name, email } });
  const v = await call("POST", "/api/auth/signup/verify-otp", { body: { email, code: codeFrom(fakes.mail) } });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  return v.body;
}

const D = (n) => addDays(todayStr(), n);

async function setupHost(call, fakes, { publish = true, units = 1 } = {}) {
  const owner = await signUp(call, fakes, "Asha Host", "asha@example.com");
  const token = owner.access_token;
  const org = owner.memberships[0].org_id;
  const as = (method, path, body) => call(method, path, { token, org, body });
  const prop = await as("POST", "/api/properties", {
    title: "Pine Cottage", propertyType: "Cottage", base_price: 4000, advancePercent: 25, checkInTime: "13:00", address: { city: "Manali", state: "Himachal Pradesh" },
  });
  const room = await as("POST", `/api/properties/${prop.body.id}/rooms`, { name: "Deluxe", max_adults: 2, max_children: 1, unit_count: units });
  assert.equal(room.status, 201, JSON.stringify(room.body));
  let slug = null;
  if (publish) {
    const pub = await as("POST", `/api/properties/${prop.body.id}/publish`);
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    slug = pub.body.property?.slug ?? pub.body.slug;
  }
  return { owner, token, org, as, prop: prop.body, room: room.body, slug };
}


test("trip sections: requests, upcoming, ongoing, completed, cancelled; expired holds hidden", () => {
  const today = "2026-12-13";
  const b = (status, check_in, check_out, extra = {}) => ({ status, check_in, check_out, ...extra });
  assert.equal(tripSection(b("inquiry", "2026-12-20", "2026-12-22"), today), "requests");
  assert.equal(tripSection(b("confirmed", "2026-12-20", "2026-12-22"), today), "upcoming");
  assert.equal(tripSection(b("confirmed", "2026-12-12", "2026-12-14"), today), "ongoing");
  assert.equal(tripSection(b("confirmed", "2026-12-10", "2026-12-13"), today), "completed");
  assert.equal(tripSection(b("checked_in", "2026-12-10", "2026-12-12"), today), "ongoing");
  assert.equal(tripSection(b("checked_out", "2026-12-10", "2026-12-12"), today), "completed");
  assert.equal(tripSection(b("cancelled", "2026-12-20", "2026-12-22"), today), "cancelled");
  assert.equal(tripSection(b("no_show", "2026-12-10", "2026-12-12"), today), "cancelled");
  assert.equal(tripSection(b("expired", "2026-12-20", "2026-12-22"), today), null);
  const past = new Date(Date.now() - 60000).toISOString();
  const future = new Date(Date.now() + 600000).toISOString();
  assert.equal(tripSection(b("held", "2026-12-20", "2026-12-22", { hold_expires_at: past }), today), null);
  assert.equal(tripSection(b("held", "2026-12-20", "2026-12-22", { hold_expires_at: future }), today), "upcoming");
});

test("trips: a guest sees their own stays from the booking page, grouped; others' stays stay private", async (t) => {
  const fakes = fakeServices();
  await withServer(memoryDb(t), fakes.services, async (call) => {
    const h = await setupHost(call, fakes, { units: 3 });
    const guestAcc = await signUp(call, fakes, "Ravi Kumar", "ravi@example.com");
    const other = await signUp(call, fakes, "Meera Shah", "meera@example.com");
    const me = (path) => call("GET", path, { token: guestAcc.access_token });

    assert.equal((await call("GET", "/api/trips")).status, 401);
    let r = await me("/api/trips");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.total, 0);

    const book = (body, token) => call("POST", `/api/public/stays/${h.slug}/book`, { token, body: { room_id: h.room.id, adults: 2, ...body } });
    // 1) Signed in, with a different email on the form: still linked to the account.
    const a = await book({ check_in: D(3), check_out: D(5), guest: { name: "Ravi Kumar", phone: "+91 98111 11111", email: "ravi.work@example.com" } }, guestAcc.access_token);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    // 2) Signed out, but the account's email (any case): linked by email.
    const b2 = await book({ check_in: D(10), check_out: D(12), guest: { name: "Ravi Kumar", phone: "+91 98111 11111", email: "Ravi@Example.com" } });
    assert.equal(b2.status, 201, JSON.stringify(b2.body));
    // 3) Someone else's booking never shows.
    const c = await book({ check_in: D(20), check_out: D(21), guest: { name: "Meera Shah", phone: "+91 98222 22222", email: "meera@example.com" } }, other.access_token);
    assert.equal(c.status, 201);
    // A broken token on the public booking is ignored, not an error.
    assert.equal((await book({ check_in: D(30), check_out: D(31), guest: { name: "Anon Guest", phone: "+91 98333 33333" } }, "not-a-token")).status, 201);

    r = await me("/api/trips");
    assert.equal(r.body.total, 2);
    assert.deepEqual(r.body.sections.requests.map((x) => x.code), [a.body.booking.code, b2.body.booking.code]);
    const trip = r.body.sections.requests[0];
    assert.equal(trip.property, "Pine Cottage");
    assert.equal(trip.slug, h.slug);
    assert.equal(trip.location, "Manali, Himachal Pradesh");
    assert.equal(trip.nights, 2);
    assert.equal(trip.total, 8000);
    assert.equal(trip.status_label, "Waiting for the host");
    assert.equal(trip.check_in_time, "13:00");

    // The host confirms one and cancels the other: they move sections.
    const list = await h.as("GET", "/api/bookings");
    const rows = Array.isArray(list.body) ? list.body : (list.body.items ?? list.body.bookings);
    const idOf = (code) => rows.find((x) => x.code === code).id;
    assert.equal((await h.as("POST", `/api/bookings/${idOf(a.body.booking.code)}/confirm`)).status, 200);
    assert.equal((await h.as("POST", `/api/bookings/${idOf(b2.body.booking.code)}/cancel`, { reason: "Dates closed" })).status, 200);
    r = await me("/api/trips");
    assert.deepEqual(r.body.sections.upcoming.map((x) => x.code), [a.body.booking.code]);
    assert.equal(r.body.sections.upcoming[0].status_label, "Confirmed");
    assert.deepEqual(r.body.sections.cancelled.map((x) => x.code), [b2.body.booking.code]);
    assert.equal(r.body.sections.requests.length, 0);

    // The other guest sees only theirs.
    const o = await call("GET", "/api/trips", { token: other.access_token });
    assert.deepEqual(Object.values(o.body.sections).flat().map((x) => x.code), [c.body.booking.code]);
  });
});
