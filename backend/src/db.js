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

/** Unique fields the JSON store enforces on insert, like the MongoDB indexes. */
const JSON_UNIQUE = {
  locks: ["key"],
  job_runs: ["name"],
  rate_limits: ["key"],
  channex_webhook_seen: ["key"],
  bookings: ["code"],
  payment_attempts: ["order_id"],
  sessions: ["sid"],
  ical_exports: ["token"],
};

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

  // Write to a temp file, then rename over the old one: a crash mid-write
  // leaves the previous file intact instead of a half-written one (DI-5).
  // The JSON store is for tests and local development; production uses MongoDB.
  function persist() {
    const tmp = `${resolved}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, resolved);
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
      // Same duplicate-key error MongoDB's unique indexes give (see createMongoDb).
      for (const field of JSON_UNIQUE[collection] ?? []) {
        if (doc[field] != null && rows(collection).some((r) => r[field] === doc[field])) {
          throw Object.assign(new Error(`E11000 duplicate key error collection: ${collection} index: ${field}_1`), {
            code: 11000,
            keyPattern: { [field]: 1 },
          });
        }
      }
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
    // `inc` adds to numeric fields and `push` appends to arrays in the same
    // atomic step (like Mongo's $inc / $push), so appends never overwrite.
    async updateDoc(collection, match, set, { inc, push } = {}) {
      const row = rows(collection).find((r) => matchesDoc(r, match));
      if (!row) return null;
      Object.assign(row, set);
      for (const [k, by] of Object.entries(inc ?? {})) row[k] = (Number(row[k]) || 0) + by;
      for (const [k, items] of Object.entries(push ?? {})) row[k] = [...(row[k] ?? []), ...clone([items].flat())];
      persist();
      return clone(row);
    },
    // Reserves the next send slot for `key`, at least `intervalMs` after the
    // previous one. Returns the time (ms) the caller may send.
    async reserveSlot(key, intervalMs) {
      const list = rows("channex_ari_slots");
      let row = list.find((r) => r.key === key);
      if (!row) {
        row = { key, next_at: 0 };
        list.push(row);
      }
      const slot = Math.max(Number(row.next_at) || 0, Date.now());
      row.next_at = slot + intervalMs;
      persist();
      return slot;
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
 * A unique index, enforced by the database so two requests (or two API
 * instances) racing can't both write the same value. Replaces an older
 * non-unique index of the same name; if existing data already has duplicates,
 * keeps a plain index and logs them so they can be merged by hand.
 */
async function ensureUniqueIndex(coll, spec, partialFilterExpression) {
  const name = Object.entries(spec).map(([k, v]) => `${k}_${v}`).join("_");
  const partial = partialFilterExpression ? { partialFilterExpression } : {};
  const label = `${coll.collectionName}.${Object.keys(spec).join("+")}`;
  try {
    await coll.createIndex(spec, { name, unique: true, ...partial });
    return;
  } catch (err) {
    if (![85, 86].includes(err.code)) {
      if (err.code !== 11000) return console.warn(`[MongoDB] Index setup (${label}): ${err.message}`);
    } else {
      // An older non-unique index with this name: replace it.
      try {
        await coll.dropIndex(name);
        await coll.createIndex(spec, { name, unique: true, ...partial });
        return;
      } catch (again) {
        if (again.code !== 11000) return console.warn(`[MongoDB] Index setup (${label}): ${again.message}`);
      }
    }
  }
  const dupes = await coll
    .aggregate([
      ...(partialFilterExpression ? [{ $match: partialFilterExpression }] : []),
      { $group: { _id: Object.fromEntries(Object.keys(spec).map((k) => [k, `$${k}`])), n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $limit: 20 },
    ])
    .toArray();
  console.warn(`[MongoDB] ${label} has duplicate values; unique index not applied until they are merged:`, dupes.map((d) => d._id));
  await coll.createIndex(spec, { name, ...partial }).catch(() => {});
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
    db.collection("blocks").createIndex({ org_id: 1 }),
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

  // Unique values (report DI-4, DI-6), plus cross-instance locks, job leases
  // and rate-limit counters (LB-1, LB-2, LB-3).
  const str = (field) => ({ [field]: { $type: "string" } });
  await Promise.all([
    ensureUniqueIndex(users, { phone: 1 }, str("phone")),
    ensureUniqueIndex(db.collection("bookings"), { code: 1 }, str("code")),
    ensureUniqueIndex(db.collection("payment_attempts"), { order_id: 1 }, str("order_id")),
    ensureUniqueIndex(db.collection("sessions"), { sid: 1 }, str("sid")),
    ensureUniqueIndex(db.collection("ical_exports"), { token: 1 }, str("token")),
    ensureUniqueIndex(db.collection("rates"), { room_id: 1, date: 1 }),
    ensureUniqueIndex(db.collection("blocks"), { room_id: 1, date: 1 }),
    ensureUniqueIndex(db.collection("stay_rules"), { room_id: 1, date: 1 }),
    ensureUniqueIndex(db.collection("locks"), { key: 1 }),
    ensureUniqueIndex(db.collection("job_runs"), { name: 1 }),
    ensureUniqueIndex(db.collection("rate_limits"), { key: 1 }),
    ensureUniqueIndex(db.collection("channex_ari_slots"), { key: 1 }),
  ]);
  await db
    .collection("rate_limits")
    .createIndex({ expire_at: 1 }, { expireAfterSeconds: 0 })
    .catch((err) => console.warn(`[MongoDB] Index setup: ${err.message}`));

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
    async updateDoc(collection, match, set, { inc, push } = {}) {
      const update = {};
      if (set && Object.keys(set).length) update.$set = set;
      if (inc && Object.keys(inc).length) update.$inc = inc;
      if (push && Object.keys(push).length) {
        update.$push = Object.fromEntries(Object.entries(push).map(([k, items]) => [k, { $each: [items].flat() }]));
      }
      return db
        .collection(collection)
        .findOneAndUpdate(
          toQuery(match),
          update,
          { returnDocument: "after", projection: { _id: 0 } },
        );
    },
    // Reserves the next send slot for `key`, at least `intervalMs` after the
    // previous one, in one atomic update, so API instances and workers share
    // the spacing. Returns the time (ms) the caller may send.
    async reserveSlot(key, intervalMs) {
      for (let attempt = 0; ; attempt++) {
        const now = Date.now();
        const nextAt = { $add: [{ $max: [{ $ifNull: ["$next_at", 0] }, now] }, intervalMs] };
        try {
          const row = await db
            .collection("channex_ari_slots")
            .findOneAndUpdate({ key }, [{ $set: { key, next_at: nextAt } }], {
              upsert: true,
              returnDocument: "after",
              projection: { _id: 0 },
            });
          return Number(row.next_at) - intervalMs;
        } catch (err) {
          // Two processes inserting the same new key: the loser retries as an update.
          if (err?.code !== 11000 || attempt > 2) throw err;
        }
      }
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
