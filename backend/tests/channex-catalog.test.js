// Channel Manager catalogue: Properties tab and Rooms & rates (rooms, rate plans,
// cancellation policies, tax sets), pushed to Channex when the property is connected.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { createChannexClient } from "../src/channex/client.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-cat-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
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
    const created = { "/groups": "grp", "/properties": "prop", "/room_types": "rt", "/rate_plans": "rp", "/taxes": "tax", "/tax_sets": "ts" };
    if (init.method === "POST" && created[path]) return json({ data: { id: `${created[path]}-${seq++}` } }, 201);
    if (init.method === "POST" && (path === "/availability" || path === "/restrictions")) return json({ data: [{ id: `task-${seq++}` }] });
    if (init.method === "POST" && path === "/auth/one_time_token") return json({ data: { token: "t" } });
    if (init.method === "GET" && path === "/channels") return json({ data: [] });
    return json({ data: {} });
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
  const email = `cat-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  await fetch(`${base}/api/auth/signup/request-otp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Host", email, phone: "9876543210", country_code: "+91" }) });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const s = await (await fetch(`${base}/api/auth/signup/verify-otp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, code }) })).json();
  return { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}`, "X-Org-Id": String(s.memberships[0].org_id) };
}

test("Channel Manager catalogue: properties, rooms, rate plans, policies and tax sets", async (t) => {
  const fake = fakeChannex();
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fake.fetchImpl });
  await withServer(memoryDb(t), { channex, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } }, async (base, mail) => {
    const auth = await signUp(base, mail);
    const call = async (method, p, body) => {
      const r = await fetch(`${base}/api/channels/channex${p}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: r.status === 204 ? null : await r.json() };
    };
    const prop = await (await fetch(`${base}/api/properties`, { method: "POST", headers: auth, body: JSON.stringify({ title: "Pine Cottage", propertyType: "cottage", basePrice: 5000, capacity: { guests: 4 } }) })).json();
    await fetch(`${base}/api/properties/${prop.id}/publish`, { method: "POST", headers: auth, body: "{}" });

    // Properties tab: list + edit (validation, then save).
    const list = await call("GET", "/catalog/properties");
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.properties[0].title, "Pine Cottage");
    assert.equal(list.body.properties[0].connected, false);
    assert.equal((await call("PUT", `/catalog/properties/${prop.id}`, { title: "" })).status, 400);
    assert.equal((await call("PUT", `/catalog/properties/${prop.id}`, { title: "Pine", email: "bad" })).status, 400);
    const saved = await call("PUT", `/catalog/properties/${prop.id}`, {
      title: "Pine Cottage Lonavala", currency: "INR", timezone: "Asia/Kolkata", property_type: "cottage", email: "stay@pine.in", phone: "+91 98765 43210",
      country: "IN", state: "Maharashtra", city: "Lonavala", address: "Hill road 4", zip_code: "410401", latitude: 18.75, longitude: 73.4,
      description: "A quiet cottage.", important_information: "Gate closes at 11 PM.", settings: { min_stay_type: "arrival", min_price: 1000, max_price: 20000 },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.property.city, "Lonavala");
    assert.equal(saved.body.property.settings.min_stay_type, "arrival");

    // Connect the property to Channex.
    assert.equal((await call("POST", `/properties/${prop.id}/sync`, {})).status, 200);

    // Rooms: create (validation first), then list with the main rate plan.
    assert.equal((await call("POST", "/catalog/room-types", { property_id: prop.id, title: "", count_of_rooms: 1, occ_adults: 1 })).status, 400);
    assert.equal((await call("POST", "/catalog/room-types", { property_id: prop.id, title: "Big", count_of_rooms: 50, occ_adults: 1 })).status, 402, "plan limit");
    const room = await call("POST", "/catalog/room-types", {
      property_id: prop.id, title: "Deluxe", room_kind: "room", count_of_rooms: 3, occ_adults: 2, occ_children: 1, occ_infants: 1,
      description: "Garden view", facilities: ["Air conditioning"], photos: [],
    });
    assert.equal(room.status, 201, JSON.stringify(room.body));
    assert.equal(room.body.pushed, true);
    const rt = fake.requests.filter((r) => r.path === "/room_types" && r.body?.room_type?.title === "Deluxe").at(-1);
    assert.equal(rt.body.room_type.occ_infants, 1);
    assert.equal(rt.body.room_type.count_of_rooms, 3);

    let rooms = await call("GET", `/catalog/room-types?property_id=${prop.id}`);
    const deluxe = rooms.body.rooms.find((r) => r.title === "Deluxe");
    assert.equal(deluxe.occ_children, 1);
    assert.equal(deluxe.rate_plans.length, 1);
    assert.equal(deluxe.rate_plans[0].is_primary, true);
    const primaryId = deluxe.rate_plans[0].id;

    // Edit the main plan (price, meal type).
    const prim = await call("PUT", `/catalog/rate-plans/${primaryId}`, { title: "Deluxe - Flexible", sell_mode: "per_room", default_rate: 6500, meal_type: "breakfast" });
    assert.equal(prim.status, 200, JSON.stringify(prim.body));

    // Extra manual plan, then a derived one following it.
    assert.equal((await call("POST", "/catalog/rate-plans", { room_id: deluxe.id, title: "Deluxe - Non-refundable", default_rate: 0 })).status, 400);
    const nr = await call("POST", "/catalog/rate-plans", { room_id: deluxe.id, title: "Deluxe - Non-refundable", rate_mode: "manual", sell_mode: "per_room", default_rate: 5800, meal_type: "none" });
    assert.equal(nr.status, 201, JSON.stringify(nr.body));
    assert.equal(nr.body.pushed, true);
    const der = await call("POST", "/catalog/rate-plans", { room_id: deluxe.id, title: "Deluxe - Weekend", rate_mode: "derived", parent_id: primaryId, derived: { modifier: "increase_by_percent", value: 10 } });
    assert.equal(der.status, 201, JSON.stringify(der.body));
    const derReq = fake.requests.filter((r) => r.method === "POST" && r.path === "/rate_plans").at(-1);
    assert.equal(derReq.body.rate_plan.rate_mode, "derived");
    assert.ok(derReq.body.rate_plan.parent_rate_plan_id);

    // Cancellation policy and tax set linked to plans.
    const pol = await call("POST", "/catalog/cancellation-policies", {
      property_id: prop.id, title: "Flexible 24h", prepayment: "none", cancellation_type: "deadline", deadline_days: 1, penalty: "first_night", rate_plan_ids: [primaryId],
    });
    assert.equal(pol.status, 201, JSON.stringify(pol.body));
    const tax = await call("POST", "/catalog/tax-sets", {
      property_id: prop.id, title: "GST", rate_plan_ids: [primaryId, String(nr.body.rate_plan.id)], taxes: [{ title: "GST", type: "tax", logic: "percent", rate: 12 }],
    });
    assert.equal(tax.status, 201, JSON.stringify(tax.body));
    assert.equal(tax.body.pushed, true);
    assert.ok(tax.body.tax_set.channex_tax_set_id);

    rooms = await call("GET", `/catalog/room-types?property_id=${prop.id}`);
    const d2 = rooms.body.rooms.find((r) => r.title === "Deluxe");
    assert.equal(d2.rate_plans.length, 3);
    assert.equal(d2.rate_plans[0].title, "Deluxe - Flexible");
    assert.equal(d2.rate_plans[0].default_rate, 6500);
    assert.equal(d2.rate_plans[0].meal_label, "Breakfast");
    assert.equal(d2.rate_plans[0].cancellation_policy, "Flexible 24h");
    assert.equal(d2.rate_plans[0].tax_set, "GST");
    assert.equal(rooms.body.cancellation_policies.length, 1);

    // A plan another follows can't be removed; the main plan can't be removed.
    assert.equal((await call("DELETE", `/catalog/rate-plans/${primaryId}`)).status, 409);
    assert.equal((await call("DELETE", `/catalog/rate-plans/${der.body.rate_plan.id}`)).status, 204);

    // Edit and remove the room.
    const ed = await call("PUT", `/catalog/room-types/${deluxe.id}`, { title: "Deluxe King", room_kind: "room", count_of_rooms: 2, occ_adults: 2, occ_children: 0, occ_infants: 0 });
    assert.equal(ed.status, 200, JSON.stringify(ed.body));
    assert.equal(ed.body.room.title, "Deluxe King");
    assert.equal((await call("DELETE", `/catalog/room-types/${deluxe.id}`)).status, 204);
    rooms = await call("GET", `/catalog/room-types?property_id=${prop.id}`);
    assert.ok(!rooms.body.rooms.some((r) => r.id === deluxe.id));
  });
});
