import assert from "node:assert/strict";
import test from "node:test";

import { config } from "../src/config.js";
import { gcsEnabled, isStoredPhotoUrl, savePhoto, setGcsClient, storeFile } from "../src/uploads.js";

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Points config.gcs at a fake Storage client for the duration of the test. */
function withFakeGcs(t, { fail = false } = {}) {
  const saved = [];
  setGcsClient({
    bucket: (bucket) => ({
      file: (path) => ({
        save: async (buffer, options) => {
          if (fail) throw Object.assign(new Error("forbidden"), { code: 403 });
          saved.push({ bucket, path, bytes: buffer.length, options });
        },
      }),
    }),
  });
  const before = { ...config.gcs };
  Object.assign(config.gcs, {
    bucket: "bleiben-media",
    folder: "bleiben",
    publicBaseUrl: "https://storage.googleapis.com/bleiben-media",
  });
  t.after(() => {
    Object.assign(config.gcs, before);
    setGcsClient(null);
  });
  return saved;
}

test("with a bucket set, photos upload to Google Cloud Storage and come back as public URLs", async (t) => {
  const saved = withFakeGcs(t);
  assert.equal(gcsEnabled(), true);

  const r = await savePhoto("properties/12", { data: `data:image/png;base64,${PNG_1PX}` });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].bucket, "bleiben-media");
  assert.match(saved[0].path, /^bleiben\/properties\/12\/[0-9a-f]{32}\.png$/);
  assert.equal(saved[0].options.contentType, "image/png");
  assert.match(saved[0].options.metadata.cacheControl, /immutable/);
  assert.equal(r.url, `https://storage.googleapis.com/bleiben-media/${saved[0].path}`);
  assert.equal(isStoredPhotoUrl(r.url, "properties/12"), true);
  assert.equal(isStoredPhotoUrl(r.url, "properties/13"), false);
  assert.equal(isStoredPhotoUrl("https://storage.googleapis.com/other-bucket/bleiben/properties/12/x.png", "properties/12"), false);
});

test("other media types (e.g. video) can be stored with their content type", async (t) => {
  const saved = withFakeGcs(t);
  const r = await storeFile("properties/12/videos", Buffer.from("fake mp4"), "mp4", "video/mp4");
  assert.equal(saved[0].options.contentType, "video/mp4");
  assert.match(r.url, /\/bleiben\/properties\/12\/videos\/[0-9a-f]{32}\.mp4$/);
});

test("Google Cloud errors surface as a friendly message", async (t) => {
  withFakeGcs(t, { fail: true });
  const r = await savePhoto("avatars", { data: PNG_1PX });
  assert.deepEqual(r, { error: "Couldn't upload the file right now. Please try again." });
});
