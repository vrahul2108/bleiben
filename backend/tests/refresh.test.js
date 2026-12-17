// Report SEC-7: short access tokens, rotating refresh tokens, HttpOnly cookie for the web.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import jwt from "jsonwebtoken";

import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { createDb } from "../src/db.js";

async function withServer(t, run) {
  const filePath = `./data/test-refresh-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`;
  const db = createDb(filePath);
  const mail = [];
  const app = createApp(db, { mailer: { configured: true, send: async (m) => mail.push(m) } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    await run(`http://127.0.0.1:${server.address().port}`, mail);
  } finally {
    await new Promise((r) => server.close(r));
    await new Promise((r) => setTimeout(r, 100));
    fs.rmSync(filePath, { force: true });
  }
}

async function signUp(base, mail, headers = {}) {
  const email = `r${Date.now()}${Math.random().toString(16).slice(2, 6)}@example.com`;
  const h = { "Content-Type": "application/json", ...headers };
  await fetch(`${base}/api/auth/signup/request-otp`, { method: "POST", headers: h, body: JSON.stringify({ name: "Refresh Test", email }) });
  const code = (mail.at(-1).text.match(/\d{6}/) ?? [])[0];
  return fetch(`${base}/api/auth/signup/verify-otp`, { method: "POST", headers: h, body: JSON.stringify({ email, code }) });
}

const post = (base, path, { body, headers = {} } = {}) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body ?? {}) });

test("access tokens are short; the app refresh token rotates and a reused one signs the device out", async (t) => {
  await withServer(t, async (base, mail) => {
    const s = await (await signUp(base, mail)).json();
    const { exp, iat } = jwt.decode(s.access_token);
    assert.equal(exp - iat, config.accessTokenMinutes * 60);
    assert.equal(s.expires_in, config.accessTokenMinutes * 60);
    assert.match(s.refresh_token, /^[0-9a-f]{32}\.[\w-]{40,}$/);

    const r1 = await post(base, "/api/auth/refresh", { body: { refresh_token: s.refresh_token } });
    assert.equal(r1.status, 200);
    const n1 = await r1.json();
    assert.ok(n1.access_token && n1.refresh_token && n1.refresh_token !== s.refresh_token);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${n1.access_token}` } })).status, 200);

    // Within the grace window the old token still gives an access token (two tabs), but no new refresh token.
    const grace = await (await post(base, "/api/auth/refresh", { body: { refresh_token: s.refresh_token } })).json();
    assert.ok(grace.access_token);
    assert.equal(grace.refresh_token, null);

    const n2 = await (await post(base, "/api/auth/refresh", { body: { refresh_token: n1.refresh_token } })).json();
    // n1 is now the previous token and s is two steps old: presenting s is theft → session revoked.
    assert.equal((await post(base, "/api/auth/refresh", { body: { refresh_token: s.refresh_token } })).status, 401);
    assert.equal((await post(base, "/api/auth/refresh", { body: { refresh_token: n2.refresh_token } })).status, 401);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${n2.access_token}` } })).status, 401);

    assert.equal((await post(base, "/api/auth/refresh", { body: { refresh_token: "nope" } })).status, 401);
  });
});

test("the web gets its refresh token only as an HttpOnly cookie; logout revokes it", async (t) => {
  await withServer(t, async (base, mail) => {
    const web = { "X-Bleiben-Client": "web" };
    const res = await signUp(base, mail, web);
    const body = await res.json();
    assert.ok(body.access_token);
    assert.equal("refresh_token" in body, false, "never visible to page scripts");
    const setCookie = res.headers.get("set-cookie");
    assert.match(setCookie, /^bleiben_refresh=[^;]+; Path=\/api\/auth; HttpOnly; SameSite=Strict/);
    const cookie = setCookie.split(";")[0];

    const r = await post(base, "/api/auth/refresh", { headers: { ...web, Cookie: cookie } });
    assert.equal(r.status, 200);
    const rb = await r.json();
    assert.equal("refresh_token" in rb, false);
    assert.equal(rb.memberships.length, 1);
    const cookie2 = r.headers.get("set-cookie").split(";")[0];
    assert.notEqual(cookie2, cookie);

    // A forged sid alone can't sign someone out.
    const sid = cookie2.split("=")[1].split(".")[0];
    await post(base, "/api/auth/logout", { headers: { ...web, Cookie: `bleiben_refresh=${sid}.forged` } });
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${rb.access_token}` } })).status, 200);

    const out = await post(base, "/api/auth/logout", { headers: { ...web, Cookie: cookie2 } });
    assert.equal(out.status, 204);
    assert.match(out.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${rb.access_token}` } })).status, 401);
    assert.equal((await post(base, "/api/auth/refresh", { headers: { ...web, Cookie: cookie2 } })).status, 401);
  });
});

test("the admin panel's cookie is kept apart from the host site's", async (t) => {
  await withServer(t, async (base, mail) => {
    const res = await signUp(base, mail, { "X-Bleiben-Client": "web-admin" });
    assert.match(res.headers.get("set-cookie"), /^bleiben_admin_refresh=/);
    const cookie = res.headers.get("set-cookie").split(";")[0].replace("bleiben_admin_refresh", "bleiben_refresh");
    // The host site's client never reads the admin cookie and vice versa.
    assert.equal((await post(base, "/api/auth/refresh", { headers: { "X-Bleiben-Client": "web-admin", Cookie: cookie } })).status, 401);
  });
});
