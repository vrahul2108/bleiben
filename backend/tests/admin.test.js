// Platform admin: access control, host list, subscription control, user edits, pricing.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createApp } from "../src/app.js";
import { addDays, todayStr } from "../src/bookings/core.js";
import { createDb } from "../src/db.js";
import { hashAdminPassword } from "../src/routes/admin.js";

test("admin email + password login: no OTP, admins only, wrong password refused", async (t) => {
  const saved = { e: process.env.PLATFORM_ADMIN_EMAILS, h: process.env.ADMIN_PASSWORD_HASH };
  process.env.PLATFORM_ADMIN_EMAILS = "boss@example.com";
  process.env.ADMIN_PASSWORD_HASH = hashAdminPassword("pw-test-123");
  const savedPlain = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_PASSWORD;
  t.after(() => {
    if (savedPlain !== undefined) process.env.ADMIN_PASSWORD = savedPlain;
  });
  t.after(() => {
    for (const [k, v] of [["PLATFORM_ADMIN_EMAILS", saved.e], ["ADMIN_PASSWORD_HASH", saved.h]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  await withServer(memoryDb(t), async (base) => {
    const login = (email, password) =>
      fetch(`${base}/api/auth/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
    assert.equal((await login("boss@example.com", "nope")).status, 401);
    assert.equal((await login("someone@example.com", "pw-test-123")).status, 401, "non-admin email refused");
    const ok = await login("Boss@Example.com", "pw-test-123");
    assert.equal(ok.status, 200);
    const s = await ok.json();
    const me = await fetch(`${base}/api/admin/me`, { headers: { Authorization: `Bearer ${s.access_token}` } });
    assert.equal(me.status, 200, "session works on admin API");

    // Plain ADMIN_PASSWORD takes over from the hash when set.
    process.env.ADMIN_PASSWORD = "plain-pw-1";
    assert.equal((await login("boss@example.com", "plain-pw-1")).status, 200);
    assert.equal((await login("boss@example.com", "pw-test-123")).status, 401);
  });
});

function memoryDb(t) {
  const filePath = `./data/test-admin-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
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

async function signUp(base, mail, email) {
  await fetch(`${base}/api/auth/signup/request-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Host", email, phone: `94${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, country_code: "+91" }),
  });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  const session = await (await fetch(`${base}/api/auth/signup/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  })).json();
  return { orgId: session.memberships[0].org_id, userId: session.user.id, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "X-Org-Id": String(session.memberships[0].org_id) } };
}

test("platform admin: hosts, subscriptions, users, pricing", async (t) => {
  const tag = `${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
  const adminEmail = `admin-${tag}@example.com`;
  const prev = process.env.PLATFORM_ADMIN_EMAILS;
  process.env.PLATFORM_ADMIN_EMAILS = adminEmail;
  const prevPw = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = "admin-pw-1";
  t.after(() => {
    if (prev === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = prev;
    if (prevPw === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPw;
  });
  const db = memoryDb(t);
  await withServer(db, async (base, mail) => {
    // The admin can't use the host sign-up or login; only the admin panel's password login.
    const blocked = await fetch(`${base}/api/auth/signup/request-otp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "A", email: adminEmail }) });
    assert.equal(blocked.status, 403);
    const adminSession = await (await fetch(`${base}/api/auth/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: adminEmail, password: "admin-pw-1" }) })).json();
    const admin = { userId: adminSession.user.id, headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminSession.access_token}` } };
    assert.equal((await fetch(`${base}/api/auth/login/request-otp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier: adminEmail }) })).status, 403);
    const host = await signUp(base, mail, `host-${tag}@example.com`);
    const call = async (who, method, p, body) => {
      const r = await fetch(`${base}${p}`, { method, headers: who.headers, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };

    // Access control
    assert.equal((await call(host, "GET", "/api/admin/me")).status, 403);
    assert.equal((await call(admin, "GET", "/api/admin/me")).status, 200);
    assert.equal((await call(admin, "GET", "/api/auth/me")).body.is_platform_admin, true);
    assert.equal((await call(host, "GET", "/api/auth/me")).body.is_platform_admin, false);

    // Hosts list + detail
    const hosts = await call(admin, "GET", `/api/admin/hosts?q=host-${tag}`);
    assert.equal(hosts.status, 200);
    assert.equal(hosts.body.items.length, 1);
    assert.equal(hosts.body.items[0].owner.email, `host-${tag}@example.com`);
    assert.equal(hosts.body.items[0].status, "trialing");
    const detail = await call(admin, "GET", `/api/admin/hosts/${host.orgId}`);
    assert.equal(detail.body.members[0].role, "owner");

    // Subscription control: extend trial, activate a plan, end it
    const ext = await call(admin, "PATCH", `/api/admin/hosts/${host.orgId}/subscription`, { extend_days: 10 });
    assert.equal(ext.status, 200, JSON.stringify(ext.body));
    assert.equal(ext.body.trial_ends_at, addDays(todayStr(), 24));
    const act = await call(admin, "PATCH", `/api/admin/hosts/${host.orgId}/subscription`, { plan: "listing", interval: "year", channel_units: 5, channel_hotels: 1 });
    assert.equal(act.body.status, "active");
    assert.equal(act.body.current_period_end, addDays(todayStr(), 365));
    assert.equal(act.body.limits.max_channel_units, 5);
    assert.equal(act.body.limits.max_channel_hotels, 1);
    assert.equal((await call(host, "GET", "/api/billing")).body.status, "active", "host sees the change");
    assert.equal((await call(admin, "PATCH", `/api/admin/hosts/${host.orgId}/subscription`, { plan: "nope" })).status, 400);
    const ended = await call(admin, "PATCH", `/api/admin/hosts/${host.orgId}/subscription`, { end_now: true });
    assert.equal(ended.body.status, "expired");
    assert.ok(ended.body.history.some((h) => h.action === "admin_changed"));
    // Reset: back to a fresh trial from today, plan and paid period cleared
    const reset = await call(admin, "PATCH", `/api/admin/hosts/${host.orgId}/subscription`, { reset_trial: true, trial_days: 7 });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal(reset.body.status, "trialing");
    assert.equal(reset.body.plan, null);
    assert.equal(reset.body.current_period_end, null);
    assert.equal(reset.body.cancel_at_period_end, false);
    assert.equal(reset.body.trial_ends_at, addDays(todayStr(), 7));
    assert.equal((await call(host, "GET", "/api/billing")).body.status, "trialing", "host can work again");
    assert.equal((await call(admin, "PATCH", `/api/admin/hosts/${host.orgId}/subscription`, { reset_trial: true, trial_days: 0 })).status, 400);
    assert.ok((await call(admin, "GET", `/api/admin/hosts/${host.orgId}`)).body.plans.some((p) => p.id === "listing"));

    // Users: edit name/email/phone/metadata, uniqueness, disable
    const users = await call(admin, "GET", `/api/admin/users?q=host-${tag}`);
    assert.equal(users.body.items.length, 1);
    const uid = users.body.items[0].id;
    const ed = await call(admin, "PATCH", `/api/admin/users/${uid}`, { name: "Renamed Host", email: `new-${tag}@example.com`, phone: "9876501234", metadata: { note: "VIP" } });
    assert.equal(ed.status, 200, JSON.stringify(ed.body));
    assert.equal(ed.body.user.name, "Renamed Host");
    assert.equal(ed.body.user.email, `new-${tag}@example.com`);
    assert.equal(ed.body.user.metadata.note, "VIP");
    assert.equal((await call(admin, "PATCH", `/api/admin/users/${uid}`, { email: adminEmail })).status, 409);
    assert.equal((await call(admin, "PATCH", `/api/admin/users/${uid}`, { email: "not-an-email" })).status, 400);
    // The superadmin is never listed or opened, and can't use host features.
    assert.equal((await call(admin, "PATCH", `/api/admin/users/${admin.userId}`, { disabled: true })).status, 404);
    assert.equal((await call(admin, "GET", `/api/admin/users/${admin.userId}`)).status, 404);
    assert.ok(!(await call(admin, "GET", "/api/admin/users")).body.items.some((u) => u.id === admin.userId));
    assert.equal((await call(admin, "GET", "/api/properties")).status, 403, "admin can't act as a host");

    // Kinds + detail with properties
    assert.equal((await call(admin, "GET", `/api/admin/users?kind=host&q=new-${tag}`)).body.items.length, 1);
    assert.equal((await call(admin, "GET", `/api/admin/users?kind=guest&q=new-${tag}`)).body.items.length, 0);
    const detailU = await call(admin, "GET", `/api/admin/users/${uid}`);
    assert.equal(detailU.body.kind, "host");
    assert.ok(Array.isArray(detailU.body.properties));

    assert.equal((await call(admin, "PATCH", `/api/admin/users/${uid}`, { disabled: true })).body.user.disabled, true);
    assert.equal((await call(host, "GET", "/api/auth/me")).status, 401, "disabled user is signed out");
    assert.equal((await call(admin, "GET", `/api/admin/users?status=inactive&q=new-${tag}`)).body.items.length, 1);

    // Remove history, then delete the account (their workspace closes).
    const cleared = await call(admin, "POST", `/api/admin/users/${uid}/clear-history`, {});
    assert.equal(cleared.status, 200);
    const del = await call(admin, "DELETE", `/api/admin/users/${uid}`);
    assert.equal(del.status, 200, JSON.stringify(del.body));
    assert.equal(del.body.closed_workspaces, 1);
    assert.equal((await call(admin, "GET", `/api/admin/users/${uid}`)).status, 404);
    assert.equal((await call(admin, "GET", `/api/admin/hosts?q=new-${tag}`)).body.items.length, 0);
    const host2 = await signUp(base, mail, `host2-${tag}@example.com`);

    // Pricing: the two track prices + yearly discount, reflected in host plans
    const pr = await call(admin, "PUT", "/api/admin/pricing", { channel_hotel_price_month: 1000, yearly_discount_percent: 25, new_host_trial_days: 7 });
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    assert.equal(pr.body.channel_hotel_price.year, 9000);
    assert.equal(pr.body.new_host_trial_days, 7);
    assert.equal((await call(admin, "PUT", "/api/admin/pricing", { yearly_discount_percent: 95 })).status, 400);
    assert.equal((await call(admin, "PUT", "/api/admin/pricing", { new_host_trial_days: 400 })).status, 400);
    const plans = await call(host2, "GET", "/api/billing/plans");
    assert.deepEqual(plans.body.plans.map((p) => p.id), ["listing"]);
    assert.equal(plans.body.channel_hotel_price.month, 1000);
    assert.equal(plans.body.yearly_discount_percent, 25);
    // Restore defaults so other tests in this process see the stock prices.
    await call(admin, "PUT", "/api/admin/pricing", { unit_price_month: 349, channel_unit_price_month: 99, channel_hotel_price_month: 699, yearly_discount_percent: 17, new_host_trial_days: 14 });
  });
});
