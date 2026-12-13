import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

import { changedFields } from "../src/audit.js";
import { createApp } from "../src/app.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createDb } from "../src/db.js";
import { applyGst, slabRate } from "../src/gst.js";
import { gstinState, profileCompleteness } from "../src/gstin.js";
import { waNumber } from "../src/messaging.js";
import { notify } from "../src/notify.js";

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


// ── Pure helpers ────────────────────────────────────────────────────────────

test("GST slabs: 5% up to ₹7,500 a night, 18% above, judged before tax", () => {
  assert.equal(slabRate(7500, false), 5);
  assert.equal(slabRate(7501, false), 18);
  assert.equal(slabRate(7800, true), 5); // ₹7,428.57 before 5% GST
  assert.equal(slabRate(9000, true), 18);
});

test("applyGst: off, added on top, included, mixed nights, fixed rate", () => {
  const q = { nights: 2, nightly: [{ price: 4000 }, { price: 9000 }], stay: 13000, extra_guest_charge: 0, total: 13000 };
  assert.equal(applyGst(q, {}).tax, null);
  assert.equal(applyGst(q, {}).total, 13000);
  const on = applyGst(q, { gst_mode: "auto", prices_include_tax: false });
  assert.deepEqual(on.tax.rates, [5, 18]);
  assert.equal(on.tax.amount, 200 + 1620);
  assert.equal(on.total, 14820);
  const incl = applyGst({ ...q, nightly: [{ price: 4200 }], stay: 4200, total: 4200, nights: 1 }, { gst_mode: "auto", prices_include_tax: true });
  assert.equal(incl.total, 4200);
  assert.equal(incl.tax.amount, 200);
  assert.equal(incl.tax.taxable, 4000);
  const fixed = applyGst({ ...q, nightly: [{ price: 1000 }], stay: 1000, total: 1000, nights: 1 }, { gst_mode: "fixed", tax_percent: 12, prices_include_tax: false });
  assert.equal(fixed.total, 1120);
});

test("GSTIN state, profile completeness, WhatsApp numbers, audit field names", () => {
  assert.equal(gstinState("05ABCDE1234F1Z5"), "Uttarakhand");
  assert.equal(gstinState(""), null);
  const empty = profileCompleteness({}, { name: "RAMAN KUMAR" });
  assert.equal(empty.done, 1);
  assert.ok(empty.missing.some((m) => m.key === "logo"));
  assert.equal(waNumber("+91 98765 43210"), "919876543210");
  assert.equal(waNumber("09876543210"), "919876543210");
  assert.equal(waNumber("123"), null);
  assert.deepEqual(changedFields({ title: "x", key_secret: "s", rules: { min_nights: 2 }, photo: "b64" }), ["title", "rules.min_nights"]);
});

// ── API ─────────────────────────────────────────────────────────────────────

test("settings API: policies, GST info, channel status, completeness, validation", async (t) => {
  const fakes = fakeServices();
  await withServer(memoryDb(t), fakes.services, async (call) => {
    const h = await setupHost(call, fakes, { publish: false });
    const s = await h.as("GET", "/api/settings");
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.policy_details.length, 4);
    assert.match(s.body.policy_details[0].text, /24 hours/);
    assert.deepEqual(s.body.gst.modes, ["off", "auto", "fixed"]);
    assert.equal(s.body.preferences.gst_mode, "off");
    assert.equal(s.body.channel_status.whatsapp, false);
    assert.equal(s.body.channel_status.sms, false);
    assert.ok(s.body.profile_completeness.percent < 100);
    assert.equal(s.body.direct_payments.upi_id, null);

    assert.equal((await h.as("PATCH", "/api/settings/organization", { address: { postal_code: "2480" } })).status, 400);
    assert.equal((await h.as("PATCH", "/api/settings/organization", { contact_phone: "123" })).status, 400);
    const ok = await h.as("PATCH", "/api/settings/organization", { gstin: "05ABCDE1234F1Z5", contact_phone: "+91 98765 43210", address: { line: "Rajpur Road", city: "Dehradun", state: "Uttarakhand", postal_code: "248001" } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await h.as("GET", "/api/settings")).body.organization.gstin_state, "Uttarakhand");
    assert.equal((await h.as("PATCH", "/api/settings/preferences", { gst_mode: "maybe" })).status, 400);
    const n = await h.as("PATCH", "/api/settings/notifications", { guest_whatsapp: true, owner_whatsapp: true });
    assert.equal(n.body.guest_whatsapp, true);
    assert.equal(n.body.owner_whatsapp, true);
  });
});

test("GST auto mode changes the public quote; off keeps the old total", async (t) => {
  const fakes = fakeServices();
  await withServer(memoryDb(t), fakes.services, async (call) => {
    const h = await setupHost(call, fakes);
    const ask = () => call("POST", `/api/public/stays/${h.slug}/quote`, { body: { check_in: D(3), check_out: D(5), adults: 2 } });
    assert.equal((await ask()).body.rooms[0].total, 8000);
    await h.as("PATCH", "/api/settings/preferences", { gst_mode: "auto", prices_include_tax: false });
    const added = (await ask()).body.rooms[0];
    assert.equal(added.total, 8400);
    assert.equal(added.tax.amount, 400);
    await h.as("PATCH", "/api/settings/preferences", { prices_include_tax: true });
    const incl = (await ask()).body.rooms[0];
    assert.equal(incl.total, 8000);
    assert.equal(incl.tax.rates[0], 5);
  });
});

test("activity log names the property and the fields that changed", async (t) => {
  const fakes = fakeServices();
  await withServer(memoryDb(t), fakes.services, async (call) => {
    const h = await setupHost(call, fakes, { publish: false });
    await h.as("PATCH", `/api/properties/${h.prop.id}`, { title: "Pine Cottage", description: "Quiet cottage" });
    const log = await h.as("GET", "/api/settings/activity");
    const created = log.body.items.find((i) => i.action === "Created a property");
    assert.equal(created.target_label, "Pine Cottage");
    const edited = log.body.items.find((i) => i.action === "Edited a property");
    assert.equal(edited.target_label, "Pine Cottage");
    assert.deepEqual(edited.fields, ["title", "description"]);
    assert.equal((await h.as("GET", "/api/settings/activity?q=pine")).body.total >= 2, true);
  });
});

test("real visitor IP is recorded behind a local proxy", async (t) => {
  const fakes = fakeServices();
  await withServer(memoryDb(t), fakes.services, async (call) => {
    const email = "ip@example.com";
    await call("POST", "/api/auth/signup/request-otp", { body: { name: "Ip Test", email } });
    const v = await call("POST", "/api/auth/signup/verify-otp", { body: { email, code: codeFrom(fakes.mail) }, headers: { "X-Forwarded-For": "203.0.113.9" } });
    assert.equal(v.status, 201);
    const sessions = await call("GET", "/api/account/sessions", { token: v.body.access_token });
    assert.equal(sessions.body[0].ip, "203.0.113.9");
  });
});

test("WhatsApp: guests and owners get alerts; SMS is skipped once WhatsApp is sent", async (t) => {
  const db = memoryDb(t);
  const sent = [];
  const sms = [];
  const services = {
    mailer: { configured: true, send: async () => ({ delivered: true }) },
    sms: { send: async (m) => (sms.push(m), { delivered: true }) },
    whatsapp: { send: async (m) => (sent.push(m), { delivered: true }) },
  };
  const user = await db.insertUser?.({ name: "Owner", email: "o@example.com", phone: "+919811111111" }) ?? (await db.insertDoc("users", { name: "Owner", email: "o@example.com", phone: "+919811111111" }));
  await db.insertDoc("memberships", { org_id: 7, user_id: user.id, role: "owner", status: "active" });
  await db.insertDoc("org_settings", { org_id: 7, profile: {}, preferences: {}, notifications: { guest_whatsapp: true, owner_whatsapp: true } });
  const booking = { id: 1, code: "BLB-1", check_in: "2027-01-02", check_out: "2027-01-03", total: 5000, payments: [], guest: { name: "Ravi", phone: "9876543210" } };
  const n = await notify(db, services, { orgId: 7, kind: "booking_confirmed", booking });
  assert.deepEqual(n.deliveries.map((d) => d.channel).sort(), ["owner_email", "owner_whatsapp", "whatsapp"]);
  assert.equal(sent.length, 2);
  assert.equal(sms.length, 0);
});
