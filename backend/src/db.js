import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";

import { MongoClient } from "mongodb";

import { config } from "./config.js";

function emptyStore() {
  return {
    users: [],
    nextUserId: 1,
    counters: {},
  };
}

/** A `{ $in | $gt | $gte | $lt | $lte }` condition (the subset both stores understand). */
const isOperator = (value) =>
  value != null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length > 0 &&
  Object.keys(value).every((k) => k.startsWith("$"));

function matchesOperator(actual, ops) {
  return Object.entries(ops).every(([op, v]) => {
    switch (op) {
      case "$in":
        return v.some((x) => (x === null ? actual == null : actual === x));
      case "$gt":
        return actual != null && actual > v;
      case "$gte":
        return actual != null && actual >= v;
      case "$lt":
        return actual != null && actual < v;
      case "$lte":
        return actual != null && actual <= v;
      default:
        throw new Error(`Unsupported query operator ${op}`);
    }
  });
}

/**
 * Every key in `match` must equal the document's value; null matches missing.
 * A value may also be `{ $in: [...] }` or a range (`$gt`, `$gte`, `$lt`, `$lte`),
 * which MongoDB runs natively, so hot paths can fetch only what they need.
 */
export function matchesDoc(doc, match = {}) {
  return Object.entries(match).every(([key, value]) => {
    if (value === null) return doc[key] == null;
    if (isOperator(value)) return matchesOperator(doc[key], value);
    return doc[key] === value;
  });
}

const clone = (value) => (value == null ? value : structuredClone(value));

export function createDb(filePath = config.dataFile) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });

  let data = emptyStore();
  if (fs.existsSync(resolved)) {
    data = { ...emptyStore(), ...JSON.parse(fs.readFileSync(resolved, "utf8")) };
  } else {
    persist();
  }

  function persist() {
    fs.writeFileSync(resolved, JSON.stringify(data, null, 2));
  }

  function nextId(collection) {
    if (collection === "users") return data.nextUserId++;
    data.counters[collection] = (data.counters[collection] ?? 0) + 1;
    return data.counters[collection];
  }

  function rows(collection) {
    data[collection] ??= [];
    return data[collection];
  }

  return {
    kind: "json",
    async ping() {
      return true;
    },
    async close() {},

    // ── Generic documents ──────────────────────────────────────────────────
    async insertDoc(collection, doc) {
      const row = { id: nextId(collection), ...doc };
      rows(collection).push(row);
      persist();
      return clone(row);
    },
    async findDoc(collection, match) {
      return clone(rows(collection).find((row) => matchesDoc(row, match)) ?? null);
    },
    async findDocs(collection, match) {
      return clone(rows(collection).filter((row) => matchesDoc(row, match)));
    },
    // `inc` adds to numeric fields in the same atomic step (like Mongo's $inc).
    async updateDoc(collection, match, set, { inc } = {}) {
      const row = rows(collection).find((r) => matchesDoc(r, match));
      if (!row) return null;
      Object.assign(row, set);
      for (const [k, by] of Object.entries(inc ?? {})) row[k] = (Number(row[k]) || 0) + by;
      persist();
      return clone(row);
    },
    async deleteDocs(collection, match) {
      const list = rows(collection);
      const before = list.length;
      data[collection] = list.filter((row) => !matchesDoc(row, match));
      persist();
      return before - data[collection].length;
    },

    findUserByEmail(email) {
      return data.users.find((user) => user.email === email.toLowerCase().trim()) ?? null;
    },
    findUserById(id) {
      return data.users.find((user) => user.id === id) ?? null;
    },
  };
}

/**
 * One account per phone number, enforced by the database so two sign-ups
 * racing on the same number can't both succeed. Replaces the older non-unique
 * `phone_1` index; if existing data already has duplicates, keeps a plain
 * index and logs them so they can be merged by hand.
 */
async function ensureUniquePhoneIndex(users) {
  const spec = { phone: 1 };
  const unique = { name: "phone_1", unique: true, partialFilterExpression: { phone: { $type: "string" } } };
  try {
    await users.createIndex(spec, unique);
    return;
  } catch (err) {
    if (![85, 86].includes(err.code)) {
      if (err.code !== 11000) return console.warn(`[MongoDB] Index setup: ${err.message}`);
    } else {
      try {
        await users.dropIndex("phone_1");
        await users.createIndex(spec, unique);
        return;
      } catch (again) {
        if (again.code !== 11000) return console.warn(`[MongoDB] Index setup: ${again.message}`);
      }
    }
  }
  const dupes = await users
    .aggregate([{ $match: { phone: { $type: "string" } } }, { $group: { _id: "$phone", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
    .toArray();
  console.warn(`[MongoDB] Phone numbers used by more than one account (${dupes.length}); unique phone index not applied until merged.`);
  await users.createIndex(spec, { name: "phone_1", partialFilterExpression: { phone: { $type: "string" } } }).catch(() => {});
}

export async function createMongoDb(uri = config.mongodbUri, dbName = config.mongodbDb) {
  if (!uri) {
    throw new Error("MONGODB_URI is not configured");
  }
  if (
    uri.startsWith("mongodb+srv://") &&
    dns.getServers().every((server) => server === "127.0.0.1" || server === "::1")
  ) {
    dns.setServers(["1.1.1.1", "8.8.8.8"]);
  }

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(dbName);
  await db.command({ ping: 1 });

  const users = db.collection("users");
  const counters = db.collection("counters");

  const indexResults = await Promise.allSettled([
    users.createIndex(
      { email: 1 },
      { unique: true, partialFilterExpression: { email: { $type: "string" } } },
    ),
    db.collection("otp_challenges").createIndex({ target: 1, channel: 1 }),
    db.collection("memberships").createIndex({ org_id: 1, user_id: 1 }),
    db.collection("organizations").createIndex({ id: 1 }, { unique: true }),
    users.createIndex({ id: 1 }, { unique: true }),
    // Hot lookups: every request (sessions), Rooms & rates / wizard (properties,
    // rooms, rate plans, policies, tax sets) and bookings. Without these each
    // lookup scans the whole collection.
    db.collection("sessions").createIndex({ sid: 1 }),
    db.collection("properties").createIndex({ id: 1 }),
    db.collection("properties").createIndex({ org_id: 1 }),
    db.collection("rooms").createIndex({ id: 1 }),
    db.collection("rooms").createIndex({ property_id: 1 }),
    db.collection("rate_plans").createIndex({ id: 1 }),
    db.collection("rate_plans").createIndex({ room_id: 1 }),
    db.collection("rate_plans").createIndex({ property_id: 1 }),
    db.collection("cm_cancellation_policies").createIndex({ property_id: 1 }),
    db.collection("cm_tax_sets").createIndex({ property_id: 1 }),
    db.collection("bookings").createIndex({ id: 1 }),
    db.collection("bookings").createIndex({ org_id: 1 }),
    db.collection("bookings").createIndex({ property_id: 1 }),
    // Availability, quotes, calendar and the marketplace read a room's nights
    // by date range; the dashboard and billing read an org's records.
    db.collection("bookings").createIndex({ room_id: 1, check_in: 1 }),
    db.collection("bookings").createIndex({ status: 1 }),
    db.collection("blocks").createIndex({ room_id: 1, date: 1 }),
    db.collection("blocks").createIndex({ org_id: 1 }),
    db.collection("rates").createIndex({ room_id: 1, date: 1 }),
    db.collection("stay_rules").createIndex({ room_id: 1, date: 1 }),
    db.collection("properties").createIndex({ status: 1 }),
    db.collection("properties").createIndex({ slug: 1 }),
    db.collection("subscriptions").createIndex({ org_id: 1 }),
    db.collection("org_settings").createIndex({ org_id: 1 }),
    db.collection("expenses").createIndex({ org_id: 1 }),
    db.collection("payment_attempts").createIndex({ org_id: 1 }),
    db.collection("notifications").createIndex({ org_id: 1 }),
    db.collection("threads").createIndex({ org_id: 1 }),
    db.collection("scheduled_messages").createIndex({ status: 1, send_at: 1 }),
    db.collection("channex_webhook_seen").createIndex({ key: 1 }, { unique: true }),
    db.collection("channex_webhook_seen").createIndex({ seen_at: 1 }),
    db.collection("otp_challenges").createIndex({ id: 1 }),
  ]);
  for (const r of indexResults) {
    if (r.status === "rejected") {
      // e.g. an older strict unique `email_1` index: phone-only users need the
      // partial index. Drop `email_1` once so it can be recreated.
      console.warn(`[MongoDB] Index setup: ${r.reason?.message ?? r.reason}`);
    }
  }

  await ensureUniquePhoneIndex(users);

  async function nextSequence(name) {
    const result = await counters.findOneAndUpdate(
      { _id: name },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" },
    );
    return result.seq;
  }

  // Mongo cannot express "null matches missing" with plain equality the same
  // way; translate null to {$in: [null]} which matches null and absent fields.
  const toQuery = (match = {}) =>
    Object.fromEntries(
      Object.entries(match).map(([k, v]) => [k, v === null ? { $in: [null] } : v]),
    );

  return {
    kind: "mongodb",
    dbName,

    // ── Generic documents ──────────────────────────────────────────────────
    async insertDoc(collection, doc) {
      const row = { id: await nextSequence(collection), ...doc };
      await db.collection(collection).insertOne({ ...row });
      return row;
    },
    async findDoc(collection, match) {
      return db.collection(collection).findOne(toQuery(match), { projection: { _id: 0 } });
    },
    async findDocs(collection, match) {
      return db
        .collection(collection)
        .find(toQuery(match), { projection: { _id: 0 } })
        .toArray();
    },
    async updateDoc(collection, match, set, { inc } = {}) {
      const update = {};
      if (set && Object.keys(set).length) update.$set = set;
      if (inc && Object.keys(inc).length) update.$inc = inc;
      return db
        .collection(collection)
        .findOneAndUpdate(
          toQuery(match),
          update,
          { returnDocument: "after", projection: { _id: 0 } },
        );
    },
    async deleteDocs(collection, match) {
      const result = await db.collection(collection).deleteMany(toQuery(match));
      return result.deletedCount;
    },
    async ping() {
      await db.command({ ping: 1 });
      return true;
    },
    async close() {
      await client.close();
    },
    async findUserByEmail(email) {
      return users.findOne({ email: email.toLowerCase().trim() }, { projection: { _id: 0 } });
    },
    async findUserById(id) {
      if (!Number.isInteger(id)) {
        return null;
      }
      return users.findOne({ id }, { projection: { _id: 0 } });
    },
  };
}
