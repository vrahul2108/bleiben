import assert from "node:assert/strict";
import { test } from "node:test";

import { matchesDoc } from "../src/db.js";

test("matchesDoc: equality, null-as-missing, $in and ranges (the subset MongoDB also runs)", () => {
  const doc = { room_id: 3, date: "2026-12-20", status: "confirmed" };
  assert.equal(matchesDoc(doc, { room_id: 3 }), true);
  assert.equal(matchesDoc(doc, { gone: null }), true);
  assert.equal(matchesDoc(doc, { room_id: { $in: [1, 3] } }), true);
  assert.equal(matchesDoc(doc, { room_id: { $in: [1, 2] } }), false);
  assert.equal(matchesDoc(doc, { date: { $gte: "2026-12-20", $lt: "2026-12-21" } }), true);
  assert.equal(matchesDoc(doc, { date: { $gte: "2026-12-21" } }), false);
  assert.equal(matchesDoc(doc, { date: { $lte: "2026-12-19" } }), false);
  assert.equal(matchesDoc(doc, { missing: { $lt: "z" } }), false);
  assert.throws(() => matchesDoc(doc, { date: { $regex: "x" } }), /Unsupported/);
});
