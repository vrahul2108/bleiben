// Channex billing tracks: hotel-track properties ($7/property on Channex) and
// vacation-rental properties ($0.50/unit) are classified once, sent to Channex
// with the right property_type, listed hotel-first, billed separately, and
// priced separately by the platform admin.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { CHANNEL_HOTEL_PRICE, CHANNEL_UNIT_PRICE, TRIAL_CHANNEL_HOTELS, TRIAL_CHANNEL_UNITS, entitlement, priceFor } from "../src/billing/subscription.js";
import { PROPERTY_TYPES } from "../src/channex/catalog.js";
import { createChannexClient } from "../src/channex/client.js";
import { buildPropertyPayload } from "../src/channex/model.js";
import { HOTEL_TYPES, VACATION_RENTAL_TYPES, billingTrack, channexPropertyType, toChannexType, trackFromCategory } from "../src/channex/tracks.js";
import { createDb } from "../src/db.js";

// ── Classification ────────────────────────────────────────────────────────────

// Every wizard type → [Channex property_type, track] (docs/notes "Where each wizard type ends up").
const WIZARD = {
  House: ["holiday_home", "vacation_rental"],
  Villa: ["villa", "vacation_rental"],
  Cottage: ["chalet", "vacation_rental"],
  Apartment: ["apartment", "vacation_rental"],
  "Farm House": ["farm_stay", "vacation_rental"],
  "Beach House": ["holiday_home", "vacation_rental"],
  "Bed & Breakfast": ["guest_house", "hotel"],
  "Boutique Hotels": ["hotel", "hotel"],
  "Tree House": ["holiday_home", "vacation_rental"],
  Chalet: ["chalet", "vacation_rental"],
  Glamping: ["holiday_home", "vacation_rental"],
  "Unique Stay": ["holiday_home", "vacation_rental"],
  Hut: ["holiday_home", "vacation_rental"],
  Lodge: ["lodge", "hotel"],
  Dome: ["holiday_home", "vacation_rental"],
  "Boat House": ["boat", "vacation_rental"],
  Campsite: ["holiday_home", "vacation_rental"],
  "Destination Wedding": ["holiday_home", "vacation_rental"],
  Tent: ["holiday_home", "vacation_rental"],
  Cabin: ["chalet", "vacation_rental"],
  Castle: ["country_house", "vacation_rental"],
  // Current wizard tiles — hotel track.
  "Hotel / Boutique Hotel": ["hotel", "hotel"],
  Resort: ["resort", "hotel"],
  "Guest House": ["guest_house", "hotel"],
  Hostel: ["hostel", "hotel"],
  Inn: ["inn", "hotel"],
  Motel: ["motel", "hotel"],
  "Apart-hotel": ["apart_hotel", "hotel"],
  "Capsule Hotel": ["capsule_hotel", "hotel"],
  Riad: ["riad", "hotel"],
  Ryokan: ["ryokan", "hotel"],
  // Current wizard tiles — vacation-rental track.
  "Apartment / Flat": ["apartment", "vacation_rental"],
  "House / Holiday Home / Beach House": ["holiday_home", "vacation_rental"],
  Homestay: ["homestay", "vacation_rental"],
  "Cottage / Chalet / Cabin": ["chalet", "vacation_rental"],
  "Farm Stay / Farm House": ["farm_stay", "vacation_rental"],
  "Country House / Castle": ["country_house", "vacation_rental"],
  "Boat / Boat House": ["boat", "vacation_rental"],
};

test("the wizard tiles cover every documented Channex type, and nothing else", () => {
  const tiles = ["Hotel / Boutique Hotel", "Resort", "Guest House", "Bed & Breakfast", "Hostel", "Lodge", "Inn", "Motel", "Apart-hotel", "Capsule Hotel", "Riad", "Ryokan", "Apartment / Flat", "Villa", "House / Holiday Home / Beach House", "Homestay", "Cottage / Chalet / Cabin", "Farm Stay / Farm House", "Country House / Castle", "Boat / Boat House", "Unique Stay"];
  const sent = new Set(tiles.map((l) => toChannexType(l)));
  assert.ok(!sent.has(null));
  assert.deepEqual([...sent].sort(), [...HOTEL_TYPES, ...VACATION_RENTAL_TYPES].sort());
});

test("every wizard type maps to a documented Channex type and track", () => {
  for (const [label, [type, track]] of Object.entries(WIZARD)) {
    assert.equal(channexPropertyType({ propertyType: label }), type, label);
    assert.equal(billingTrack({ propertyType: label }), track, label);
    assert.equal(buildPropertyPayload({ propertyType: label, title: "x" }, "g").property_type, type, label);
  }
  // Never an undocumented type.
  for (const v of ["tent", "camping", "holiday_park", "Holiday Park", "", null, "something odd"]) {
    const t = channexPropertyType({ propertyType: v });
    assert.ok([...HOTEL_TYPES, ...VACATION_RENTAL_TYPES].includes(t), `${v} → ${t}`);
  }
  assert.equal(channexPropertyType({}), "holiday_home");
});

test("the Channel Manager type wins over the wizard type, and only Channex types are offered", () => {
  assert.equal(channexPropertyType({ propertyType: "Villa", channel_profile: { property_type: "apart_hotel" } }), "apart_hotel");
  assert.equal(billingTrack({ propertyType: "Villa", channel_profile: { property_type: "apart_hotel" } }), "hotel");
  assert.equal(channexPropertyType({ propertyType: "Boutique Hotels", channel_profile: { property_type: null } }), "hotel");
  // Old saved values that Channex rejects are translated.
  assert.equal(toChannexType("bed_and_breakfast"), "guest_house");
  assert.equal(toChannexType("cottage"), "chalet");
  assert.equal(toChannexType("guest_house"), "guest_house");
  assert.equal(toChannexType("farm_stay"), "farm_stay");
  for (const t of ["bed_and_breakfast", "cottage", "tent", "camping"]) assert.ok(!PROPERTY_TYPES.includes(t), t);
  assert.deepEqual([...PROPERTY_TYPES].sort(), [...HOTEL_TYPES, ...VACATION_RENTAL_TYPES].sort());
  assert.equal(trackFromCategory("hotel"), "hotel");
  assert.equal(trackFromCategory("vacation_rental"), "vacation_rental");
  assert.equal(trackFromCategory(undefined), null);
});

test("channel hotels and channel units are priced separately", () => {
  const p = priceFor("listing", "month", 0, 4, 2);
  assert.equal(p.channel_units, 4);
  assert.equal(p.channel_hotels, 2);
  assert.equal(p.channel_unit_subtotal, 4 * CHANNEL_UNIT_PRICE.month);
  assert.equal(p.channel_hotel_subtotal, 2 * CHANNEL_HOTEL_PRICE.month);
  assert.equal(p.channel_subtotal, p.channel_unit_subtotal + p.channel_hotel_subtotal);
  assert.equal(p.subtotal, p.channel_subtotal);
  const y = priceFor("listing", "year", 0, 0, 1);
  assert.equal(y.channel_hotel_price, CHANNEL_HOTEL_PRICE.year);
  assert.throws(() => priceFor("listing", "month", 0, 0, -1), /hotel properties/);
});

// ── End to end ────────────────────────────────────────────────────────────────

function memoryDb(t) {
  const filePath = `./data/test-tracks-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

/** Fake Channex that records every call and reports property_category like the real API. */
function fakeChannex() {
  let seq = 1;
  const calls = [];
  const typeOf = new Map();
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace(/^\/api\/v1/, "");
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path, body });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    const category = (t) => (HOTEL_TYPES.includes(t) ? "hotel" : "vacation_rental");
    if (init.method === "POST" && path === "/properties") {
      const id = `pro-${seq++}`;
      typeOf.set(id, body.property.property_type);
      return json({ data: { id, attributes: { property_category: category(body.property.property_type) } } }, 201);
    }
    if (init.method === "PUT" && path.startsWith("/properties/")) {
      const id = path.split("/")[2];
      typeOf.set(id, body.property.property_type);
      return json({ data: { id, attributes: { property_category: category(body.property.property_type) } } });
    }
    if (init.method === "POST" && ["/groups", "/room_types", "/rate_plans"].includes(path)) return json({ data: { id: `${path.slice(1, 4)}-${seq++}` } }, 201);
    if (init.method === "POST" && (path === "/availability" || path === "/restrictions")) return json({ data: [{ id: `task-${seq++}` }] });
    if (init.method === "POST" && path === "/auth/one_time_token") return json({ data: { token: "ott" } });
    return json({ data: [] });
  };
  return { fetchImpl, calls };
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

async function signUp(base, mail, email = `u-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`) {
  await fetch(`${base}/api/auth/signup/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Host", email, phone: `93${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, country_code: "+91" }),
  });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await fetch(`${base}/api/auth/signup/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  })).json();
  const orgId = session.memberships[0].org_id;
  return { orgId, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(orgId) } };
}

test("hotel-track and vacation-rental properties: lists, Channex sync, limits, archived rooms, admin pricing", async (t) => {
  const tag = `${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
  const adminEmail = `admin-${tag}@example.com`;
  const prev = { emails: process.env.PLATFORM_ADMIN_EMAILS, pw: process.env.ADMIN_PASSWORD };
  process.env.PLATFORM_ADMIN_EMAILS = adminEmail;
  process.env.ADMIN_PASSWORD = "admin-pw-1";
  t.after(() => {
    if (prev.emails === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = prev.emails;
    if (prev.pw === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prev.pw;
  });

  const fake = fakeChannex();
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fake.fetchImpl });
  const db = memoryDb(t);
  await withServer(db, { channex, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } }, async (base, mail) => {
    const { orgId, headers } = await signUp(base, mail);
    const call = async (method, p, body, h = headers) => {
      const r = await fetch(`${base}${p}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const newProperty = async (title, propertyType, units) => {
      const prop = (await call("POST", "/api/properties", { title, propertyType, basePrice: 3000, capacity: { guests: 2 } })).body;
      await call("POST", `/api/properties/${prop.id}/publish`, {});
      const [room] = await db.findDocs("rooms", { property_id: prop.id });
      await db.updateDoc("rooms", { id: room.id }, { unitCount: units });
      return { ...prop, roomId: room.id };
    };
    const connect = (id) => call("POST", "/api/channels/channex/connect-session", { property_id: id });
    const sentType = (channexId) => fake.calls.filter((c) => c.path === "/properties" || c.path === `/properties/${channexId}`).at(-1)?.body?.property?.property_type;

    assert.equal(TRIAL_CHANNEL_UNITS, 5);
    assert.equal(TRIAL_CHANNEL_HOTELS, 1);
    const villa = await newProperty("Sea Villa", "Villa", 2);
    const boutique = await newProperty("Old Town Boutique", "Boutique Hotels", 8);
    const bnb = await newProperty("Morning B&B", "Bed & Breakfast", 2);
    const tent = await newProperty("Desert Tents", "Tent", 2);

    // 1. Properties list: hotel track on top, vacation rentals below.
    const list = (await call("GET", "/api/properties")).body;
    const tracks = list.map((p) => p.billing_track);
    assert.deepEqual(tracks, ["hotel", "hotel", "vacation_rental", "vacation_rental"], JSON.stringify(list.map((p) => [p.title, p.billing_track])));
    assert.equal(list.find((p) => p.id === boutique.id).channex_property_type, "hotel");
    assert.equal(list.find((p) => p.id === bnb.id).channex_property_type, "guest_house");
    assert.equal(list.find((p) => p.id === tent.id).channex_property_type, "holiday_home");
    assert.equal((await call("GET", `/api/properties/${villa.id}`)).body.billing_track, "vacation_rental");

    // Channel Manager → Properties tab: same order, and only Channex types to choose from.
    const cat = (await call("GET", "/api/channels/channex/catalog/properties")).body;
    assert.deepEqual(cat.properties.map((p) => p.billing_track), ["hotel", "hotel", "vacation_rental", "vacation_rental"]);
    assert.ok(cat.property_type_options.some((o) => o.value === "apart_hotel" && o.track === "hotel"));
    assert.ok(!cat.property_types.includes("bed_and_breakfast"));

    // 2. Connecting: a hotel uses one channel hotel (8 units don't count against channel units).
    const c1 = await connect(boutique.id);
    assert.equal(c1.status, 200, JSON.stringify(c1.body));
    const boutiqueDoc = await db.findDoc("properties", { id: boutique.id });
    assert.equal(sentType(boutiqueDoc.channex_property_id), "hotel");
    assert.deepEqual({ track: boutiqueDoc.channex_billing.track, reported: boutiqueDoc.channex_billing.reported_track, mismatch: boutiqueDoc.channex_billing.mismatch }, { track: "hotel", reported: "hotel", mismatch: false });
    let ent = await entitlement(db, orgId);
    assert.equal(ent.usage.channel_hotels, 1);
    assert.equal(ent.usage.channel_units, 0);
    assert.equal(ent.usage.channel_hotel_units, 8);

    // The trial's one channel hotel is used: the B&B (hotel track) is blocked with its own code.
    const blocked = await connect(bnb.id);
    assert.equal(blocked.status, 402, JSON.stringify(blocked.body));
    assert.equal(blocked.body.code, "channel_hotels");
    assert.match(blocked.body.detail, /1 hotel properties on channels/);

    // Vacation rentals use channel units: villa (2) + tent (2) fit in 5.
    assert.equal((await connect(villa.id)).status, 200);
    assert.equal(sentType((await db.findDoc("properties", { id: villa.id })).channex_property_id), "villa");
    assert.equal((await connect(tent.id)).status, 200);
    assert.equal(sentType((await db.findDoc("properties", { id: tent.id })).channex_property_id), "holiday_home");
    ent = await entitlement(db, orgId);
    assert.equal(ent.usage.channel_units, 4);

    // 3. Adding units: free on a hotel-track property, counted on a vacation rental.
    assert.equal((await call("PATCH", `/api/properties/${boutique.id}/rooms/${boutique.roomId}`, { unitCount: 10 })).status, 200);
    const tooMany = await call("PATCH", `/api/properties/${villa.id}/rooms/${villa.roomId}`, { unitCount: 4 });
    assert.equal(tooMany.status, 402);
    assert.equal(tooMany.body.code, "channel_units");
    // Same through Channel Manager → Rooms & rates.
    const rt = await call("POST", "/api/channels/channex/catalog/room-types", { property_id: boutique.id, title: "Suite", count_of_rooms: 3, occ_adults: 2 });
    assert.equal(rt.status, 201, JSON.stringify(rt.body));

    // 4. Changing a connected villa to a hotel type needs a channel hotel (none left).
    const switchType = await call("PATCH", `/api/properties/${villa.id}`, { propertyType: "Boutique Hotels" });
    assert.equal(switchType.status, 402, JSON.stringify(switchType.body));
    // The Channel Manager screen's own type is checked the same way.
    const cmSwitch = await call("PUT", `/api/channels/channex/catalog/properties/${villa.id}`, { title: "Sea Villa", currency: "INR", property_type: "apart_hotel" });
    assert.equal(cmSwitch.status, 402, JSON.stringify(cmSwitch.body));
    // A type on the same track is fine, and is what Channex receives.
    const sameTrack = await call("PUT", `/api/channels/channex/catalog/properties/${villa.id}`, { title: "Sea Villa", currency: "INR", property_type: "apartment" });
    assert.equal(sameTrack.status, 200, JSON.stringify(sameTrack.body));
    assert.equal(sameTrack.body.property.property_type, "apartment");
    assert.equal(sentType((await db.findDoc("properties", { id: villa.id })).channex_property_id), "apartment");

    // 5. Archiving a room takes its room type off Channex (else Channex keeps billing its units).
    const suite = (await db.findDocs("rooms", { property_id: boutique.id })).find((r) => r.name === "Suite");
    assert.ok(suite.channex_room_type_id, "suite was pushed to Channex");
    assert.equal((await call("DELETE", `/api/properties/${boutique.id}/rooms/${suite.id}`)).status, 204);
    assert.ok(fake.calls.some((c) => c.method === "DELETE" && c.path === `/room_types/${suite.channex_room_type_id}`), "room type deleted on Channex");
    assert.equal((await db.findDoc("rooms", { id: suite.id })).channex_room_type_id, null);

    // 6. Checkout must cover both: channel hotels in use and channel units in use.
    const listed = (await call("GET", "/api/billing")).body.usage;
    const co = await call("POST", "/api/billing/checkout", { plan: "listing", interval: "month", channel_units: 60, channel_hotels: 0 });
    assert.equal(co.status, 201, JSON.stringify(co.body));
    assert.equal(co.body.price.channel_hotels, listed.hotel_properties);
    assert.ok(listed.hotel_properties >= 1);
    assert.equal(co.body.price.channel_units, listed.rental_units);
    const quote = await call("POST", "/api/billing/quote", { plan: "listing", interval: "month", channel_units: 4, channel_hotels: 2 });
    assert.equal(quote.status, 200);
    assert.equal(quote.body.channel_hotel_subtotal, 2 * quote.body.channel_hotel_price);
    assert.equal((await call("GET", "/api/billing/plans")).body.channel_hotel_price.month, CHANNEL_HOTEL_PRICE.month);

    // 7. Platform admin: the two channel prices are set separately; the Channex bill is estimated.
    const s = await (await fetch(`${base}/api/auth/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: adminEmail, password: "admin-pw-1" }) })).json();
    const admin = { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` };
    const pr = await call("GET", "/api/admin/pricing", null, admin);
    assert.equal(pr.status, 200);
    assert.equal(pr.body.channel_hotel_price_month, 699);
    assert.equal(pr.body.channel_unit_price_month, 99);
    assert.equal(pr.body.channex_cost.hotel.properties, 1);
    assert.equal(pr.body.channex_cost.vacation_rental.units, 4);
    // $130 + 1 × $7 + 4 × $0.50 = $139
    assert.equal(pr.body.channex_cost.channex_usd_month, 139);
    const saved = await call("PUT", "/api/admin/pricing", { channel_hotel_price_month: 799, channel_unit_price_month: 89 }, admin);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.channel_hotel_price.month, 799);
    assert.equal(saved.body.channel_unit_price.month, 89);
    assert.equal(saved.body.channex_cost.revenue_inr_month, 799 + 4 * 89);
    assert.equal((await call("PUT", "/api/admin/pricing", { channel_hotel_price_month: -1 }, admin)).status, 400);
    // Hosts see the new prices.
    const plans = (await call("GET", "/api/billing/plans")).body;
    assert.equal(plans.channel_hotel_price.month, 799);
    assert.equal(plans.channel_unit_price.month, 89);

    // Admin can grant channel hotels on a host's subscription.
    const g = await call("PATCH", `/api/admin/hosts/${orgId}/subscription`, { channel_hotels: 3 }, admin);
    assert.equal(g.status, 200, JSON.stringify(g.body));
    ent = await entitlement(db, orgId);
    assert.equal(ent.channel_hotels, 3);
  });
});
