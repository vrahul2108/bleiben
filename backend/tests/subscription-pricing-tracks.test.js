// Pricing on both tracks, end to end: the admin sets the prices (and the
// Channex costs of $7 per hotel property and $0.5 per rental unit), hosts list
// properties of every kind, and the subscription is worked out only from what
// they listed — hotels per property, vacation rentals per unit, no GST.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { channexCostSummary, loadPricing, savePricing } from "../src/billing/subscription.js";
import { createDb } from "../src/db.js";

const PRICES = {
  channel_hotel_price_month: 1000,
  channel_unit_price_month: 250,
  yearly_discount_percent: 17,
  channex_hotel_cost_usd: 7,
  channex_unit_cost_usd: 0.5,
  channex_platform_fee_usd: 130,
  usd_inr: 88,
  new_host_trial_days: 0,
};

function memoryDb(t) {
  const filePath = `./data/test-tracks-price-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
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

/** Signs up a new host and returns helpers to call the API and list properties as them. */
async function newHost(base, mail, db) {
  const email = `h-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await post("/api/auth/signup/request-otp", { name: "Host", email, phone: `96${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, country_code: "+91" });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await post("/api/auth/signup/verify-otp", { email, code })).json();
  const orgId = session.memberships[0].org_id;
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(orgId) };
  const call = async (method, p, body) => {
    const r = await fetch(`${base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const list = async (title, propertyType, units) => {
    const prop = await call("POST", "/api/properties", { title, propertyType, basePrice: 4000, capacity: { guests: 2 } });
    assert.equal(prop.status, 201, JSON.stringify(prop.body));
    assert.equal((await call("POST", `/api/properties/${prop.body.id}/publish`, {})).status, 200);
    const [room] = await db.findDocs("rooms", { property_id: prop.body.id });
    assert.equal((await call("PATCH", `/api/properties/${prop.body.id}/rooms/${room.id}`, { unitCount: units })).status, 200);
    return prop.body.id;
  };
  return { orgId, call, list };
}

const yearly = (month) => Math.round(month * 12 * (1 - PRICES.yearly_discount_percent / 100) * 100) / 100;

test("hotels are priced per property and rentals per unit, only from what's listed, without GST", async (t) => {
  const db = memoryDb(t);
  await savePricing(db, PRICES);
  const saved = await loadPricing(db);
  assert.equal(saved.channex_hotel_cost_usd, 7);
  assert.equal(saved.channex_unit_cost_usd, 0.5);

  await withServer(db, async (base, mail) => {
    const h = await newHost(base, mail, db);

    // Before listing anything: nothing to pay for, and locked.
    let sub = (await h.call("GET", "/api/billing")).body;
    assert.equal(sub.locked, true);
    assert.equal((await h.call("POST", "/api/billing/checkout", { plan: "listing", interval: "month" })).status, 400, "nothing listed yet");

    // Hotel track: one price per property, whatever the number of rooms.
    await h.list("Grand Hotel", "Hotel", 40);
    await h.list("Beach Resort", "Resort", 12);
    await h.list("City Guest House", "Guest House", 5);
    await h.list("Hill Lodge", "Lodge", 1);
    await h.list("Backpackers", "Hostel", 8);
    // Vacation-rental track: priced per unit.
    await h.list("Sea Villa", "Villa", 3);
    await h.list("Town Apartment", "Apartment", 2);
    await h.list("Farm Homestay", "Homestay", 1);
    // An empty draft isn't charged.
    const draft = await h.call("POST", "/api/properties", { title: "Draft Cottage", propertyType: "Cottage" });
    for (const r of await db.findDocs("rooms", { property_id: draft.body.id })) await db.deleteDocs("rooms", { id: r.id });

    sub = (await h.call("GET", "/api/billing")).body;
    assert.equal(sub.usage.hotel_properties, 5);
    assert.equal(sub.usage.rental_properties, 3);
    assert.equal(sub.usage.rental_units, 6);
    const tracks = Object.fromEntries(sub.usage.listed.map((l) => [l.title, l.track]));
    assert.deepEqual(tracks, {
      "Grand Hotel": "hotel",
      "Beach Resort": "hotel",
      "City Guest House": "hotel",
      "Hill Lodge": "hotel",
      Backpackers: "hotel",
      "Sea Villa": "vacation_rental",
      "Town Apartment": "vacation_rental",
      "Farm Homestay": "vacation_rental",
    });

    // Monthly: 5 × ₹1,000 + 6 × ₹250 = ₹6,500, no GST.
    const plans = (await h.call("GET", "/api/billing/plans")).body;
    assert.equal(plans.channel_hotel_price.month, 1000);
    assert.equal(plans.channel_unit_price.month, 250);
    assert.equal(plans.gst_rate, 0);
    const month = (await h.call("POST", "/api/billing/checkout", { plan: "listing", interval: "month", channel_hotels: 1, channel_units: 1 })).body;
    assert.equal(month.price.channel_hotels, 5, "quantities come from the listings");
    assert.equal(month.price.channel_units, 6);
    assert.equal(month.price.subtotal, 6500);
    assert.equal(month.price.gst, 0);
    assert.equal(month.amount, 6500);

    // Yearly: the admin's discount applies to both tracks.
    const year = (await h.call("POST", "/api/billing/checkout", { plan: "listing", interval: "year" })).body;
    assert.equal(year.amount, Math.round((5 * yearly(1000) + 6 * yearly(250)) * 100) / 100);

    // Paying the monthly order unlocks everything; the invoice has no GST.
    assert.equal((await h.call("POST", `/api/billing/checkout/${month.id}/verify`, { test_outcome: "success" })).status, 200);
    sub = (await h.call("GET", "/api/billing")).body;
    assert.equal(sub.status, "active");
    assert.equal(sub.locked, false);
    assert.deepEqual(sub.paid_for, { hotel_properties: 5, rental_units: 6 });
    const [inv] = await db.findDocs("invoices", { org_id: h.orgId });
    assert.equal(inv.gst, 0);
    assert.equal(inv.total, 6500);
    assert.match(inv.description, /5 hotel properties \+ 6 rental units/);

    // What Bleiben pays Channex for these once they're on channels: $130 + 5 × $7 + 6 × $0.5.
    for (const p of await db.findDocs("properties", { org_id: h.orgId })) {
      if (p.id !== draft.body.id) await db.updateDoc("properties", { id: p.id }, { channex_property_id: `cx-${p.id}` });
    }
    const cost = await channexCostSummary(db);
    assert.equal(cost.hotel.properties, 5);
    assert.equal(cost.hotel.cost_inr_month, 5 * 7 * 88);
    assert.equal(cost.vacation_rental.units, 6);
    assert.equal(cost.vacation_rental.cost_inr_month, 6 * 0.5 * 88);
    assert.equal(cost.channex_usd_month, 130 + 35 + 3);
    assert.equal(cost.revenue_inr_month, 6500);
    assert.equal(cost.margin_inr_month, 6500 - 168 * 88);
  });
});

test("a hotel-only host and a rental-only host each pay only for their own track", async (t) => {
  const db = memoryDb(t);
  await savePricing(db, PRICES);
  await withServer(db, async (base, mail) => {
    const hotelier = await newHost(base, mail, db);
    await hotelier.list("Only Hotel", "Hotel", 25);
    const a = (await hotelier.call("POST", "/api/billing/checkout", { plan: "listing", interval: "month" })).body;
    assert.equal(a.price.channel_hotels, 1);
    assert.equal(a.price.channel_units, 0);
    assert.equal(a.amount, 1000, "25 rooms still cost one property");

    const renter = await newHost(base, mail, db);
    await renter.list("Villa A", "Villa", 4);
    await renter.list("Flat B", "Apartment", 1);
    const b = (await renter.call("POST", "/api/billing/checkout", { plan: "listing", interval: "month" })).body;
    assert.equal(b.price.channel_hotels, 0);
    assert.equal(b.price.channel_units, 5);
    assert.equal(b.amount, 1250);

    // The admin changes a price: the next checkout follows it.
    await savePricing(db, { ...PRICES, channel_unit_price_month: 300 });
    const c = (await renter.call("POST", "/api/billing/checkout", { plan: "listing", interval: "month" })).body;
    assert.equal(c.amount, 1500);
  });
});
