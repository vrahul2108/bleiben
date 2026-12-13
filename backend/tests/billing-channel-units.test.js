import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { CHANNEL_UNIT_PRICE, TRIAL_CHANNEL_UNITS, entitlement, priceFor } from "../src/billing/subscription.js";
import { createChannexClient } from "../src/channex/client.js";
import { createDb } from "../src/db.js";

function memoryDb(t) {
  const filePath = `./data/test-chunits-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  t.after(() => fs.rmSync(filePath, { force: true }));
  return createDb(filePath);
}

function fakeChannex() {
  let seq = 1;
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace(/^\/api\/v1/, "");
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (init.method === "POST" && ["/properties", "/groups", "/room_types", "/rate_plans"].includes(path)) return json({ data: { id: `${path.slice(1, 4)}-${seq++}` } }, 201);
    if (init.method === "POST" && (path === "/availability" || path === "/restrictions")) return json({ data: [{ id: `task-${seq++}` }] });
    if (init.method === "POST" && path === "/auth/one_time_token") return json({ data: { token: "ott" } });
    return json({ data: [] });
  };
  return { fetchImpl };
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
  const email = `u-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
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
  const orgId = session.memberships[0].org_id;
  return { orgId, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(orgId) } };
}

test("rental units are priced per unit; the old per-unit plan can't be bought", () => {
  const p = priceFor("listing", "month", 0, 3);
  assert.equal(p.channel_units, 3);
  assert.equal(p.unit_price, 0);
  assert.equal(p.subtotal, 3 * CHANNEL_UNIT_PRICE.month);
  assert.throws(() => priceFor("listing", "month", 0, 0, 0), /List a property first/);
  assert.throws(() => priceFor("standard", "month", 4, 3), /no longer offered/);
});

test("connecting channels and adding units on connected properties respect channel units", async (t) => {
  const channex = createChannexClient({ baseUrl: "https://staging.channex.io/api/v1", apiKey: "k", fetchImpl: fakeChannex().fetchImpl });
  const db = memoryDb(t);
  await withServer(db, { channex, channexOutboxOptions: { debounceMs: -1, minIntervalMs: 0 } }, async (base, mail) => {
    const { orgId, headers } = await signUp(base, mail);
    const call = async (method, p, body) => {
      const r = await fetch(`${base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json() };
    };
    const newProperty = async (title, units) => {
      const prop = (await call("POST", "/api/properties", { title, propertyType: "cottage", basePrice: 3000, capacity: { guests: 2 } })).body;
      await call("POST", `/api/properties/${prop.id}/publish`, {});
      const [room] = await db.findDocs("rooms", { property_id: prop.id });
      await db.updateDoc("rooms", { id: room.id }, { unitCount: units });
      return { ...prop, roomId: room.id };
    };

    assert.equal(TRIAL_CHANNEL_UNITS, 5);
    const a = await newProperty("Lake House", 3);
    const b = await newProperty("Hill Hut", 3);

    // Trial covers 5 channel units: A (3) fits, B (3 more) doesn't.
    assert.equal((await call("POST", "/api/channels/channex/connect-session", { property_id: a.id })).status, 200);
    const blocked = await call("POST", "/api/channels/channex/connect-session", { property_id: b.id });
    assert.equal(blocked.status, 402, JSON.stringify(blocked.body));
    assert.equal(blocked.body.code, "channel_units");
    assert.match(blocked.body.detail, /free trial covers 5 units on channels \(3 in use\)/);
    assert.equal((await db.findDoc("properties", { id: b.id })).channex_property_id, undefined);
    assert.equal((await call("POST", `/api/channels/channex/properties/${b.id}/sync`, {})).status, 402);

    // A is connected again later: no new units needed.
    assert.equal((await call("POST", "/api/channels/channex/connect-session", { property_id: a.id })).status, 200);

    // Adding units to a connected property counts too.
    const tooMany = await call("PATCH", `/api/properties/${a.id}/rooms/${a.roomId}`, { unitCount: 6 });
    assert.equal(tooMany.status, 402, JSON.stringify(tooMany.body));
    assert.equal(tooMany.body.code, "channel_units");
    assert.equal((await call("PATCH", `/api/properties/${a.id}/rooms/${a.roomId}`, { unitCount: 5 })).status, 200);
    // ...but not on a property that isn't on channels.
    assert.equal((await call("PATCH", `/api/properties/${b.id}/rooms/${b.roomId}`, { unitCount: 4 })).status, 200);

    const ov = await call("GET", "/api/channels/channex/overview");
    assert.deepEqual(ov.body.channel_units, { used: 5, limit: 5, hotels_used: 0, hotels_limit: 1, over: false, trial: true });

    // A copy of a connected property is a new listing, not on channels.
    const copy = await call("POST", `/api/properties/clone/${a.id}`, {});
    assert.equal(copy.status, 201, JSON.stringify(copy.body));
    const copied = await db.findDoc("properties", { id: copy.body.id });
    assert.equal(copied.channex_property_id, undefined);
    for (const r of await db.findDocs("rooms", { property_id: copied.id })) assert.equal(r.channex_room_type_id, undefined);
    assert.equal((await entitlement(db, orgId)).usage.channel_units, 5);

    // Checkout must cover every listed rental unit (A 5 + B 4 + copy of A 5).
    const low = await call("POST", "/api/billing/checkout", { plan: "listing", interval: "month", channel_units: 9 });
    assert.equal(low.status, 400);
    assert.match(low.body.detail, /14 unit\(s\)/);
    const order = await call("POST", "/api/billing/checkout", { plan: "listing", interval: "month", channel_units: 14 });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    const vr = await call("POST", `/api/billing/checkout/${order.body.id}/verify`, { test_outcome: "success" });
    assert.equal(vr.status, 200, JSON.stringify(vr.body));
    const ent = await entitlement(db, orgId);
    assert.equal(ent.limits.max_channel_units, 14);
    assert.equal(ent.channel_units, 14);
    assert.equal(ent.locked, false);
    const [invoice] = await db.findDocs("invoices", { org_id: orgId });
    assert.equal(invoice.channel_units, 14);
    assert.match(invoice.description, /14 rental units/);

    // Now B fits (5 + 4 ≤ 14).
    assert.equal((await call("POST", "/api/channels/channex/connect-session", { property_id: b.id })).status, 200);

    // A plan bought before channel units existed keeps working (no limit) until renewal.
    const sub = await db.findDoc("subscriptions", { org_id: orgId });
    await db.updateDoc("subscriptions", { id: sub.id }, { channel_units: undefined });
    const legacy = await entitlement(db, orgId);
    assert.equal(legacy.limits.max_channel_units, null);
    assert.equal(legacy.channel_over_limit, false);

    // Downgraded below what's in use: over the limit, but sync keeps going.
    await db.updateDoc("subscriptions", { id: sub.id }, { channel_units: 4 });
    const over = await call("GET", "/api/channels/channex/overview");
    assert.deepEqual(over.body.channel_units, { used: 9, limit: 4, hotels_used: 0, hotels_limit: 0, over: true, trial: false });
  });
});
