// API for the web app's end-to-end tests (frontend-next/e2e). Starts on a
// fresh JSON data file with development shortcuts (OTP codes in responses,
// test-mode payments), then seeds one host with a published stay and the
// test payment gateway. Never sends email or SMS. Not for production.
import fs from "node:fs";

const port = Number(process.env.E2E_API_PORT || 8799);
const dataFile = "./data/e2e-playwright.json";
fs.rmSync(dataFile, { force: true });
fs.rmSync("./data/e2e-seed.json", { force: true });
Object.assign(process.env, {
  NODE_ENV: "test",
  ALLOW_DEV_SHORTCUTS: "1",
  USE_LOCAL_STORE: "1",
  DATA_FILE: dataFile,
  PORT: String(port),
  SMTP_HOST: "", // console mailer
  RATE_LIMITS: "off",
  RUN_JOBS: "0",
  NEW_HOST_TRIAL_DAYS: "14",
  CORS_ORIGINS: process.env.E2E_WEB_ORIGIN || "http://localhost:3099",
  CLOUDINARY_URL: "",
  CLOUDINARY_CLOUD_NAME: "",
  BILLING_RAZORPAY_KEY_ID: "",
  BILLING_RAZORPAY_KEY_SECRET: "",
});

await import("../src/index.js");

const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i += 1) {
  if (await fetch(`${base}/api/livez`).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 100));
}

const call = async (method, path, { body, token, org } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(org ? { "X-Org-Id": String(org) } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
};

const email = "e2e.host@example.test";
const sent = await call("POST", "/api/auth/signup/request-otp", { body: { name: "Asha Host", email } });
const host = await call("POST", "/api/auth/signup/verify-otp", { body: { email, code: sent.dev_code } });
const as = (method, path, body) => call(method, path, { token: host.access_token, org: host.memberships[0].org_id, body });
const prop = await as("POST", "/api/properties", {
  title: "E2E Pine Cottage", propertyType: "Cottage", base_price: 4000, advancePercent: 25, checkInTime: "13:00",
  address: { city: "Manali", state: "Himachal Pradesh" },
});
await as("POST", `/api/properties/${prop.id}/rooms`, { name: "Deluxe", max_adults: 2, max_children: 1, unit_count: 3 });
const pub = await as("POST", `/api/properties/${prop.id}/publish`);
await as("PUT", "/api/settings/payment-gateway", { provider: "test" });

const seed = { api: base, hostEmail: email, slug: pub.property?.slug ?? pub.slug, propertyTitle: prop.title };
fs.writeFileSync("./data/e2e-seed.json", JSON.stringify(seed, null, 2));
console.log(`[e2e] seeded ${JSON.stringify(seed)}`);
