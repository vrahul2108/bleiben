// The paywall: a new host pays before anything beyond Properties unlocks.
// The subscription is priced per listing on the property's Channex track —
// hotel-type properties per property, vacation rentals per unit — at the
// prices the platform admin sets.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { CHANNEL_HOTEL_PRICE, CHANNEL_UNIT_PRICE, entitlement } from "../src/billing/subscription.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-paywall-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

async function withServer(db, run) {
  const mail = [];
  const app = createApp(db, { mailer: { configured: true, send: async (m) => mail.push(m) } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    await run(`http://127.0.0.1:${server.address().port}`, mail);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function signUp(base, mail) {
  const email = `u-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await post("/api/auth/signup/request-otp", { name: "Host", email, phone: `95${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, country_code: "+91" });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await post("/api/auth/signup/verify-otp", { email, code })).json();
  const orgId = session.memberships[0].org_id;
  return { orgId, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(orgId) } };
}

test("a new host lists properties, is locked until paying for each listing on its track, then everything opens", async (t) => {
  const db = memoryDb(t);
  // The platform default: no free trial for new hosts.
  await db.insertDoc("platform_settings", { key: "pricing", value: { new_host_trial_days: 0 } });
  await withServer(db, async (base, mail) => {
    const { orgId, headers } = await signUp(base, mail);
    const call = async (method, p, body) => {
      const r = await fetch(`${base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    // Signed up: not subscribed, locked.
    let sub = await call("GET", "/api/billing");
    assert.equal(sub.body.status, "unpaid");
    assert.equal(sub.body.locked, true);
    assert.equal(sub.body.plan_name, "Not subscribed yet");
    assert.equal(sub.body.read_only, false, "properties stay editable");

    // Properties are open: list a hotel (1 property) and a villa (3 units).
    const listProperty = async (title, propertyType, units) => {
      const prop = await call("POST", "/api/properties", { title, propertyType, basePrice: 5000, capacity: { guests: 2 } });
      assert.equal(prop.status, 201, JSON.stringify(prop.body));
      assert.equal((await call("POST", `/api/properties/${prop.body.id}/publish`, {})).status, 200);
      const [room] = await db.findDocs("rooms", { property_id: prop.body.id });
      assert.equal((await call("PATCH", `/api/properties/${prop.body.id}/rooms/${room.id}`, { unitCount: units })).status, 200);
      return { ...(await db.findDoc("properties", { id: prop.body.id })), roomId: room.id };
    };
    const hotel = await listProperty("Hill Hotel", "Boutique Hotels", 6);
    const villa = await listProperty("Sea Villa", "Villa", 3);
    // A draft without rooms isn't a listing yet: not charged.
    const draft = await call("POST", "/api/properties", { title: "Empty Lodge", propertyType: "Lodge" });
    for (const r of await db.findDocs("rooms", { property_id: draft.body.id })) await db.deleteDocs("rooms", { id: r.id });

    // Everything else is locked: writes get 402 subscription_required, reads still work.
    const blocked = await call("POST", "/api/calendar/blocks", { room_ids: [villa.roomId], from: addDays(todayStr(), 3), to: addDays(todayStr(), 3) });
    assert.equal(blocked.status, 402, JSON.stringify(blocked.body));
    assert.equal(blocked.body.code, "subscription_required");
    assert.equal((await call("PATCH", "/api/settings/preferences", { check_in_time: "14:00" })).body.code, "subscription_required");
    assert.equal((await call("GET", "/api/bookings")).status, 200);
    // Not bookable by guests yet.
    assert.equal((await fetch(`${base}/api/public/stays/${villa.slug}`).then((r) => r.json())).booking_mode, "closed");
    assert.ok(!(await fetch(`${base}/api/public/marketplace/stays`).then((r) => r.json())).items.some((s) => s.slug === villa.slug));

    // What they owe follows the listings: 1 hotel property + 3 rental units.
    sub = await call("GET", "/api/billing");
    assert.equal(sub.body.usage.hotel_properties, 1);
    assert.equal(sub.body.usage.rental_units, 3);
    assert.deepEqual(sub.body.usage.listed.map((l) => [l.title, l.track, l.units]), [["Hill Hotel", "hotel", 6], ["Sea Villa", "vacation_rental", 3]]);
    const plans = await call("GET", "/api/billing/plans");
    assert.deepEqual(plans.body.plans.map((p) => p.id), ["listing"]);
    assert.equal(plans.body.new_host_trial_days, 0);

    // The host doesn't pick quantities: checkout charges exactly what's listed.
    const order = await call("POST", "/api/billing/checkout", { plan: "listing", interval: "month", channel_hotels: 0, channel_units: 99 });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    assert.equal(order.body.price.channel_hotels, 1);
    assert.equal(order.body.price.channel_units, 3);
    const subtotal = CHANNEL_HOTEL_PRICE.month + 3 * CHANNEL_UNIT_PRICE.month;
    assert.equal(order.body.price.subtotal, subtotal);
    assert.equal(order.body.amount, Math.round(subtotal * 1.18 * 100) / 100);
    const paid = await call("POST", `/api/billing/checkout/${order.body.id}/verify`, { test_outcome: "success" });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));

    // Paid: unlocked, bookable, writes work.
    sub = await call("GET", "/api/billing");
    assert.equal(sub.body.status, "active");
    assert.equal(sub.body.locked, false);
    assert.equal(sub.body.listing_over_paid, false);
    assert.equal((await call("PATCH", "/api/settings/preferences", { check_in_time: "14:00" })).status, 200);
    assert.notEqual((await fetch(`${base}/api/public/stays/${villa.slug}`).then((r) => r.json())).booking_mode, "closed");
    const [invoice] = await db.findDocs("invoices", { org_id: orgId });
    assert.match(invoice.description, /1 hotel property \+ 3 rental units/);

    // Listing more than was paid for is flagged for the next payment, not blocked.
    assert.equal((await call("PATCH", `/api/properties/${villa.id}/rooms/${villa.roomId}`, { unitCount: 4 })).status, 200);
    assert.equal((await call("GET", "/api/billing")).body.listing_over_paid, true);
    assert.equal(hotel.title, "Hill Hotel");
  });
});

test("an admin-given trial unlocks a host until it ends", async (t) => {
  const db = memoryDb(t);
  await db.insertDoc("platform_settings", { key: "pricing", value: { new_host_trial_days: 0 } });
  await withServer(db, async (base, mail) => {
    const { orgId, headers } = await signUp(base, mail);
    const billing = async () => (await fetch(`${base}/api/billing`, { headers })).json();
    assert.equal((await billing()).status, "unpaid");
    const sub = await db.findDoc("subscriptions", { org_id: orgId });
    // What Admin → "Reset to fresh trial" / "Trial ends" stores.
    await db.updateDoc("subscriptions", { id: sub.id }, { trial_started_at: todayStr(), trial_ends_at: addDays(todayStr(), 5) });
    const b = await billing();
    assert.equal(b.status, "trialing");
    assert.equal(b.locked, false);
    assert.equal(b.plan_name, "Free trial");
    // Trial over: locked again (no read-only grace for a trial).
    await db.updateDoc("subscriptions", { id: sub.id }, { trial_ends_at: addDays(todayStr(), -1) });
    const e = await entitlement(db, orgId);
    assert.equal(e.status, "unpaid");
    assert.equal(e.reason, "trial_ended");
    assert.equal(e.locked, true);
  });
});

test("the free trial for new hosts comes from the admin pricing", async (t) => {
  const db = memoryDb(t);
  await db.insertDoc("platform_settings", { key: "pricing", value: { new_host_trial_days: 10 } });
  await withServer(db, async (base, mail) => {
    const { headers } = await signUp(base, mail);
    const b = await (await fetch(`${base}/api/billing`, { headers })).json();
    assert.equal(b.status, "trialing");
    assert.equal(b.trial_ends_at, addDays(todayStr(), 10));
  });
});
