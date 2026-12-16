/**
 * Inventory core shared by Calendar, Reservations and the Dashboard
 * (MVP plan §2 / §4). Dates are "YYYY-MM-DD"; a stay covers the nights
 * [check_in, check_out) — check-out day is free for the next guest.
 *
 * Storage (generic docs, org-scoped):
 *   rooms      — room types with unitCount (from routes/properties.js)
 *   blocks     — one doc per room per blocked night {room_id, date, reason, notes}
 *   rates      — one doc per room per priced night  {room_id, date, price}
 *   stay_rules — one doc per room per night with stay rules
 *                {room_id, date, min_stay, max_stay, stop_sell, closed_to_arrival, closed_to_departure}
 *   bookings   — reservations (see BOOKING_STATUSES)
 */
import crypto from "node:crypto";

import { withSharedLocks } from "../locks.js";

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86400000;

export class InputError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const nowIso = () => new Date().toISOString();

export function toDate(s) {
  if (!DATE_RE.test(String(s || ""))) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const fmt = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => fmt(new Date(toDate(s).getTime() + n * DAY));
export const todayStr = () => fmt(new Date(Date.now() + 5.5 * 3600000)); // IST calendar day

/** Every date from `from` up to but excluding `to`. */
export function nights(from, to) {
  const out = [];
  for (let d = toDate(from); d < toDate(to); d = new Date(d.getTime() + DAY)) out.push(fmt(d));
  return out;
}

export function requireRange(from, to, { maxNights = 366, label = "dates" } = {}) {
  const a = toDate(from);
  const b = toDate(to);
  if (!a || !b) throw new InputError(`Enter valid ${label} (YYYY-MM-DD)`);
  if (b <= a) throw new InputError("Check-out must be after check-in");
  if ((b - a) / DAY > maxNights) throw new InputError(`That range is too long (max ${maxNights} nights)`);
}

// ── Statuses ────────────────────────────────────────────────────────────────

export const BOOKING_STATUSES = [
  "inquiry",
  "held",
  "pending_payment",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "expired",
  "no_show",
];

/** Statuses that occupy inventory. A hold only counts until it expires. */
export function occupies(b, now = Date.now()) {
  if (b.status === "held") return Date.parse(b.hold_expires_at || 0) > now;
  return ["pending_payment", "confirmed", "checked_in"].includes(b.status);
}

/** Allowed transitions (server-enforced). */
export const TRANSITIONS = {
  inquiry: ["held", "pending_payment", "confirmed", "cancelled"],
  held: ["pending_payment", "confirmed", "cancelled", "expired"],
  pending_payment: ["confirmed", "cancelled", "expired"],
  confirmed: ["checked_in", "cancelled", "no_show"],
  checked_in: ["checked_out"],
  checked_out: [],
  cancelled: [],
  expired: [],
  no_show: [],
};

export const SOURCES = {
  direct: "Bleiben Direct",
  airbnb: "Airbnb",
  booking_com: "Booking.com",
  expedia: "Expedia",
  makemytrip: "MakeMyTrip",
  goibibo: "Goibibo",
  agoda: "Agoda",
  vrbo: "Vrbo",
  ota: "OTA",
  ical: "Other calendar",
  phone: "Phone",
  whatsapp: "WhatsApp",
  walk_in: "Walk-in",
  manual: "Manual",
};
export const OFFLINE_SOURCES = ["phone", "whatsapp", "walk_in", "manual"];
export const PAYMENT_METHODS = ["cash", "upi", "card", "bank_transfer", "payment_link", "ota", "online"];

export const bookingCode = () => `BLB-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

// ── Per-room lock: check-then-insert must not interleave ─────────────────────

const locks = new Map();
let sharedLockDb = null;

/**
 * Makes withLocks also hold a database lock, so several API instances on one
 * MongoDB can't book the same last unit (report LB-1). index.js turns it on
 * for MongoDB; a single process on the JSON store needs only the local lock.
 */
export function useSharedLocks(db) {
  sharedLockDb = db;
}

/**
 * Inserts a booking with a fresh `BLB-XXXXXX` code, retrying if the code is
 * already taken (the unique index on bookings.code refuses duplicates).
 */
export async function insertBooking(db, doc, attempts = 8) {
  for (let i = 0; i < attempts; i += 1) {
    const code = bookingCode();
    if (await db.findDoc("bookings", { code })) continue;
    try {
      return await db.insertDoc("bookings", { ...doc, code });
    } catch (err) {
      if (err?.code !== 11000 || !err?.keyPattern?.code) throw err;
    }
  }
  throw new InputError("Couldn't create a booking code. Please try again.", 503);
}

/**
 * Changes a booking's money fields safely when requests race: re-reads the
 * booking, lets `change(booking)` validate and build the update, and writes it
 * only if nobody else changed the booking meanwhile (a `rev` counter that is
 * also checked by every other payment writer). Retries a few times, then 409.
 * `change` may return null to leave the booking as it is, and may put array
 * appends under `$push` (e.g. `{ $push: { events: e } }`).
 */
export async function updateBookingChecked(db, id, change, attempts = 5) {
  for (let i = 0; i < attempts; i += 1) {
    const b = await db.findDoc("bookings", { id });
    if (!b) throw new InputError("Booking not found", 404);
    const change_ = await change(b);
    if (change_ == null) return { before: b, updated: b, skipped: true }; // nothing to change
    const { $push: push, ...set } = change_;
    const updated = await db.updateDoc("bookings", { id, rev: b.rev ?? null }, { ...set, rev: (b.rev ?? 0) + 1 }, { push });
    if (updated) return { before: b, updated };
  }
  throw new InputError("This booking was changed at the same time. Please refresh and try again.", 409);
}

/** Runs `fn` while holding the lock for every key (sorted, so no deadlocks). */
export async function withLocks(keys, fn) {
  const sorted = [...new Set(keys.map(String))].sort();
  const releases = [];
  for (const key of sorted) {
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const next = new Promise((r) => (release = r));
    locks.set(key, prev.then(() => next));
    await prev;
    releases.push(() => {
      release();
      if (locks.get(key) === next) locks.delete(key);
    });
  }
  try {
    // In-process lock first (cheap, keeps one instance's requests in line),
    // then the database lock that other API instances also respect.
    return sharedLockDb ? await withSharedLocks(sharedLockDb, sorted, fn) : await fn();
  } finally {
    releases.reverse().forEach((r) => r());
  }
}

// ── Inventory reads ─────────────────────────────────────────────────────────

/** Active rooms of the org's properties (optionally one property). */
export async function orgRooms(db, orgId, propertyId) {
  const props = (await db.findDocs("properties", orgId == null ? {} : { org_id: orgId })).filter(
    (p) => p.status !== "deleted" && (propertyId == null || p.id === Number(propertyId)),
  );
  // One query for every property's rooms (was one per property).
  const byProperty = await roomsByProperty(db, props.map((p) => p.id));
  const out = [];
  for (const p of props) {
    for (const r of byProperty.get(p.id) ?? []) out.push({ room: r, property: p });
  }
  return out;
}

/** Non-archived rooms of many properties in one query, grouped by property id (query order kept). */
export async function roomsByProperty(db, propertyIds) {
  const map = new Map();
  if (!propertyIds.length) return map;
  for (const r of await db.findDocs("rooms", { property_id: { $in: propertyIds } })) {
    if (r.status === "archived") continue;
    if (!map.has(r.property_id)) map.set(r.property_id, []);
    map.get(r.property_id).push(r);
  }
  return map;
}

export async function findRoom(db, orgId, roomId) {
  const room = await db.findDoc("rooms", { id: Number(roomId) });
  if (!room || room.status === "archived") return null;
  const property = await db.findDoc("properties", { id: room.property_id });
  if (!property || property.status === "deleted" || property.org_id !== orgId) return null;
  return { room, property };
}

const propertyPrice = (p) => Number(p.basePrice ?? p.base_price ?? 0);
export const roomBasePrice = (room, property) => Number(room.basePrice ?? propertyPrice(property));

/** Stay rules for a night with nothing set: no limits. max_stay 0 = no maximum. */
export const DEFAULT_STAY_RULES = Object.freeze({ min_stay: 1, max_stay: 0, stop_sell: false, closed_to_arrival: false, closed_to_departure: false });

export function stayRulesOf(doc) {
  if (!doc) return { ...DEFAULT_STAY_RULES };
  const minStay = Math.max(1, Number(doc.min_stay) || 1);
  return {
    min_stay: minStay,
    min_stay_through: Math.max(1, Number(doc.min_stay_through ?? minStay) || 1),
    max_stay: Math.max(0, Number(doc.max_stay) || 0),
    stop_sell: !!doc.stop_sell,
    closed_to_arrival: !!doc.closed_to_arrival,
    closed_to_departure: !!doc.closed_to_departure,
  };
}

const WEEK = 7;
/** A weekday flag list (Monday first), or one flag for every day. */
export function weekdayFlags(v) {
  if (Array.isArray(v)) return Array.from({ length: WEEK }, (_, i) => v[i] === true);
  return Array(WEEK).fill(v === true);
}
/** Monday = 0 … Sunday = 6 for a YYYY-MM-DD date. */
export const mondayIndex = (date) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

/**
 * The room's main rate plan restrictions (Rooms & rates › advanced settings)
 * as normalised values: min stay on arrival / through, max stay (0 = none),
 * and closed to arrival / departure / stop sell per weekday.
 */
export function planRestrictions(a = {}) {
  const arrival = Math.max(1, Number(a.min_stay_arrival ?? a.min_stay) || 1);
  return {
    min_stay_arrival: arrival,
    min_stay_through: Math.max(1, Number(a.min_stay_through ?? arrival) || 1),
    max_stay: Math.max(0, Number(a.max_stay) || 0),
    closed_to_arrival: weekdayFlags(a.closed_to_arrival),
    closed_to_departure: weekdayFlags(a.closed_to_departure),
    stop_sell: weekdayFlags(a.stop_sell),
  };
}

/** Stay rules a night has when nothing is set for it: the room's rate plan defaults for that weekday. */
export function roomDefaultRules(room, date) {
  if (!room?.rateAdvanced) return { ...DEFAULT_STAY_RULES, min_stay_through: 1 };
  const r = planRestrictions(room.rateAdvanced);
  const d = mondayIndex(date);
  return {
    min_stay: r.min_stay_arrival,
    min_stay_through: r.min_stay_through,
    max_stay: r.max_stay,
    stop_sell: r.stop_sell[d],
    closed_to_arrival: r.closed_to_arrival[d],
    closed_to_departure: r.closed_to_departure[d],
  };
}

/**
 * Guest-facing stay rules (booking page, marketplace, channels). Host-made
 * bookings skip this so a host can always override their own rules.
 */
export async function assertStayRules(db, room, checkIn, checkOut) {
  const stay = nights(checkIn, checkOut);
  const wanted = new Set([...stay, checkOut]);
  const rules = new Map(
    (await db.findDocs("stay_rules", { room_id: room.id, date: { $gte: checkIn, $lte: checkOut } }))
      .filter((d) => wanted.has(d.date))
      .map((d) => [d.date, stayRulesOf(d)]),
  );
  const at = (d) => rules.get(d) ?? roomDefaultRules(room, d);
  const first = at(checkIn);
  const closed = stay.filter((d) => at(d).stop_sell);
  if (closed.length) throw new InputError(`${room.name} isn't open for booking on ${closed.join(", ")}`, 409, { rule: "stop_sell", dates: closed });
  if (first.closed_to_arrival) throw new InputError(`Check-in isn't possible on ${checkIn}`, 409, { rule: "closed_to_arrival" });
  if (at(checkOut).closed_to_departure) throw new InputError(`Check-out isn't possible on ${checkOut}`, 409, { rule: "closed_to_departure" });
  if (stay.length < first.min_stay) throw new InputError(`Stays from ${checkIn} need at least ${first.min_stay} nights`, 409, { rule: "min_stay", min_stay: first.min_stay });
  if (first.max_stay > 0 && stay.length > first.max_stay) {
    throw new InputError(`Stays from ${checkIn} can be at most ${first.max_stay} nights`, 409, { rule: "max_stay", max_stay: first.max_stay });
  }
}

/** Per-night snapshot for one room over [from, to). */
export async function roomNights(db, room, property, from, to) {
  const dates = nights(from, to);
  const set = new Set(dates);
  // Only the nights asked for, fetched together (was: the room's whole history, one query after another).
  const inRange = { $gte: from, $lt: to };
  const [blockDocs, rateDocs, ruleDocs, bookingDocs] = await Promise.all([
    db.findDocs("blocks", { room_id: room.id, date: inRange }),
    db.findDocs("rates", { room_id: room.id, date: inRange }),
    db.findDocs("stay_rules", { room_id: room.id, date: inRange }),
    db.findDocs("bookings", { room_id: room.id, check_in: { $lt: to } }),
  ]);
  const blocks = blockDocs.filter((b) => set.has(b.date));
  const rates = rateDocs.filter((r) => set.has(r.date));
  const ruleBy = new Map(ruleDocs.filter((r) => set.has(r.date)).map((r) => [r.date, r]));
  const bookings = bookingDocs.filter((b) => occupies(b) && b.check_in < to && b.check_out > from);
  const blockBy = new Map(blocks.map((b) => [b.date, b]));
  const rateBy = new Map(rates.map((r) => [r.date, r.price]));
  const base = roomBasePrice(room, property);
  return dates.map((date) => {
    const booked = bookings.filter((b) => b.check_in <= date && b.check_out > date).length;
    const block = blockBy.get(date);
    const units = room.unitCount ?? 1;
    return {
      date,
      price: rateBy.has(date) ? rateBy.get(date) : base,
      custom_price: rateBy.has(date),
      units,
      booked,
      blocked: Boolean(block),
      block_reason: block?.reason ?? null,
      block_notes: block?.notes ?? null,
      available: block ? 0 : Math.max(0, units - booked),
      ...(ruleBy.has(date) ? stayRulesOf(ruleBy.get(date)) : roomDefaultRules(room, date)),
      custom_rules: ruleBy.has(date),
    };
  });
}

/**
 * Throws 409 with the conflicting nights unless one unit is free for every
 * night of the stay. `ignoreBookingId` lets an edit re-check its own dates.
 */
export async function assertAvailable(db, room, property, checkIn, checkOut, ignoreBookingId) {
  const snapshot = await roomNights(db, room, property, checkIn, checkOut);
  const own = ignoreBookingId ? await db.findDoc("bookings", { id: ignoreBookingId }) : null;
  const conflicts = snapshot.filter((n) => {
    const ownCounts = own && occupies(own) && own.room_id === room.id && own.check_in <= n.date && own.check_out > n.date;
    const free = n.blocked ? 0 : n.units - n.booked + (ownCounts ? 1 : 0);
    return free < 1;
  });
  if (conflicts.length) {
    throw new InputError(
      `${room.name} isn't available on ${conflicts.map((c) => c.date).join(", ")}`,
      409,
      { conflicts: conflicts.map((c) => ({ date: c.date, blocked: c.blocked, booked: c.booked, units: c.units })) },
    );
  }
  return snapshot;
}

/** Quote for a stay: nightly prices (calendar overrides win) + extra guests. */
export function quote(room, property, snapshot, guests) {
  const nightly = snapshot.map((n) => ({ date: n.date, price: n.price }));
  const stay = nightly.reduce((s, n) => s + n.price, 0);
  const included = Math.max(1, room.maxAdults ?? 2);
  const extraGuests = Math.max(0, (guests ?? 1) - included);
  const extraRate = Number(room.extraGuestCharge ?? property.extraGuestCharge ?? 0);
  const extra = extraGuests * extraRate * nightly.length;
  return { nights: nightly.length, nightly, stay, extra_guests: extraGuests, extra_guest_charge: extra, total: stay + extra };
}
