import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";

import { config } from "../src/config.js";
import { cloudinaryDeliveryUrl, cloudinaryEnabled, isStoredPhotoUrl, savePhoto, signCloudinaryParams } from "../src/uploads.js";

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Points config.cloudinary at a fake upload API for the duration of the test. */
async function withFakeCloudinary(t, respond) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const form = Object.fromEntries(new URLSearchParams(body));
      calls.push({ url: req.url, form });
      const [status, json] = respond(form);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const saved = { ...config.cloudinary };
  Object.assign(config.cloudinary, {
    cloudName: "demo-cloud",
    apiKey: "key123",
    apiSecret: "shh",
    folder: "bleiben",
    apiBase: `http://127.0.0.1:${server.address().port}/v1_1`,
    timeoutMs: 5000,
  });
  t.after(() => {
    Object.assign(config.cloudinary, saved);
    server.close();
  });
  return calls;
}

test("without credentials photos stay on the local /media store", async () => {
  assert.equal(cloudinaryEnabled(), false);
  const r = await savePhoto("avatars", { data: PNG_1PX });
  assert.match(r.url, /^\/media\/avatars\/[0-9a-f]{32}\.png$/);
  assert.equal(isStoredPhotoUrl(r.url, "avatars"), true);
});

test("with credentials photos upload to Cloudinary (signed) and come back as f_auto,q_auto URLs", async (t) => {
  const calls = await withFakeCloudinary(t, (form) => [
    200,
    { secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v17/${form.folder}/${form.public_id}.png` },
  ]);
  assert.equal(cloudinaryEnabled(), true);

  const r = await savePhoto("properties/12", { data: `data:image/png;base64,${PNG_1PX}` });
  assert.equal(calls.length, 1);
  const { url, form } = calls[0];
  assert.equal(url, "/v1_1/demo-cloud/image/upload");
  assert.equal(form.folder, "bleiben/properties/12");
  assert.equal(form.api_key, "key123");
  assert.match(form.public_id, /^[0-9a-f]{32}$/);
  assert.ok(form.file.startsWith("data:image/png;base64,"));
  // Signature = sha1("folder=…&public_id=…&timestamp=…" + secret)
  const expected = crypto
    .createHash("sha1")
    .update(`folder=${form.folder}&public_id=${form.public_id}&timestamp=${form.timestamp}shh`)
    .digest("hex");
  assert.equal(form.signature, expected);
  assert.equal(signCloudinaryParams({ timestamp: form.timestamp, folder: form.folder, public_id: form.public_id }, "shh"), expected);

  assert.equal(r.url, `https://res.cloudinary.com/demo-cloud/image/upload/f_auto,q_auto/v17/bleiben/properties/12/${form.public_id}.png`);
  assert.equal(isStoredPhotoUrl(r.url, "properties"), true);
  assert.equal(isStoredPhotoUrl(r.url, "expenses"), false);
});

test("Cloudinary errors surface as a friendly message, and bad images are rejected before upload", async (t) => {
  const calls = await withFakeCloudinary(t, () => [401, { error: { message: "Invalid Signature" } }]);
  const failed = await savePhoto("logos/3", { data: PNG_1PX });
  assert.deepEqual(failed, { error: "Couldn't upload the photo right now. Please try again." });

  const notImage = await savePhoto("logos/3", { data: Buffer.from("hello").toString("base64") });
  assert.deepEqual(notImage, { error: "Use a JPG, PNG or WebP photo" });
  assert.equal(calls.length, 1, "the invalid file never reached Cloudinary");
});

test("expense attachments accept local and Cloudinary URLs from this account only", async (t) => {
  await withFakeCloudinary(t, () => [200, {}]);
  assert.equal(isStoredPhotoUrl("/media/expenses/4/a.png", "expenses"), true);
  assert.equal(isStoredPhotoUrl("https://res.cloudinary.com/demo-cloud/image/upload/f_auto,q_auto/v1/bleiben/expenses/4/a.png", "expenses"), true);
  assert.equal(isStoredPhotoUrl("https://res.cloudinary.com/other-cloud/image/upload/v1/bleiben/expenses/4/a.png", "expenses"), false);
  assert.equal(isStoredPhotoUrl("https://evil.example/bleiben/expenses/a.png", "expenses"), false);
  assert.equal(cloudinaryDeliveryUrl("https://res.cloudinary.com/c/image/upload/v1/x.png"), "https://res.cloudinary.com/c/image/upload/f_auto,q_auto/v1/x.png");
});
