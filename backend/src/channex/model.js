import crypto from "node:crypto";

import { SOURCES, addDays, nowIso, occupies, planRestrictions, roomBasePrice } from "../bookings/core.js";
import { notify } from "../notify.js";

const PROPERTY_TYPE_MAP = {
  house: "holiday_home",
  entirehouse: "holiday_home",
  "entire home": "holiday_home",
  "entire place": "holiday_home",
  villa: "villa",
  apartment: "apartment",
  flat: "apartment",
  condo: "apartment",
  hotel: "hotel",
  resort: "resort",
  hostel: "hostel",
  guesthouse: "guest_house",
  "guest house": "guest_house",
  homestay: "homestay",
  farmstay: "farm_stay",
  "farm stay": "farm_stay",
  cottage: "chalet",
  chalet: "chalet",
  lodge: "lodge",
  tent: "tent",
  camping: "camping",
  boat: "boat",
};

const COUNTRY_NAME_TO_ISO = {
  india: "IN",
  "united states": "US",
  usa: "US",
  "united kingdom": "GB",
  uk: "GB",
  uae: "AE",
  "united arab emirates": "AE",
  singapore: "SG",
  thailand: "TH",
  indonesia: "ID",
  australia: "AU",
  canada: "CA",
  germany: "DE",
  france: "FR",
  spain: "ES",
  italy: "IT",
  portugal: "PT",
};

const OTA_TO_SOURCE = {
  bookingcom: "booking_com",
  "booking.com": "booking_com",
  bdc: "booking_com",
  airbnb: "airbnb",
  abb: "airbnb",
  expedia: "expedia",
  exp: "expedia",
  agoda: "agoda",
  ago: "agoda",
  vrbo: "vrbo",
  vrb: "vrbo",
  makemytrip: "makemytrip",
  mmt: "makemytrip",
  goibibo: "goibibo",
};

/** Formats a nightly price as a 2-decimal string accepted by Channex. */
export function formatRate(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return "0.00";
  return n.toFixed(2);
}

/** Maps a Channex `ota_name` or shortcode to a Bleiben booking `source`. */
export function mapOtaSource(otaName) {
  const key = String(otaName || "").trim().toLowerCase();
  if (OTA_TO_SOURCE[key]) return OTA_TO_SOURCE[key];
  if (SOURCES[key]) return key;
  return "ota";
}

function mapPropertyType(property) {
  const raw = String(property.propertyType || property.accommodationType || "").trim().toLowerCase();
  return PROPERTY_TYPE_MAP[raw] || "holiday_home";
}

function mapCountryCode(rawCountry) {
  const c = String(rawCountry || "").trim();
  if (/^[A-Za-z]{2}$/.test(c)) return c.toUpperCase();
  return COUNTRY_NAME_TO_ISO[c.toLowerCase()] || null;
}

export function buildPropertyPayload(property, groupId) {
  const addr = property.address ?? {};
  const country = mapCountryCode(addr.country);
  const phone = String(property.caretaker?.phone || "").trim().slice(0, 32) || null;
  const addressLine = [addr.aptSuite, addr.streetName, addr.landmark].filter(Boolean).join(", ") || property.location || addr.formattedAddress || null;
  return {
    title: (property.title || "Untitled property").slice(0, 255),
    currency: (property.currency || "INR").toUpperCase(),
    timezone: property.timezone || "Asia/Kolkata",
    property_type: mapPropertyType(property),
    group_id: groupId,
    ...(country ? { country } : {}),
    ...(addr.state ? { state: String(addr.state).slice(0, 100) } : {}),
    ...(addr.city ? { city: String(addr.city).slice(0, 100) } : {}),
    ...(addr.postalCode ? { zip_code: String(addr.postalCode).slice(0, 32) } : {}),
    ...(addressLine ? { address: String(addressLine).slice(0, 255) } : {}),
    ...(phone ? { phone } : {}),
  };
}

export function buildRoomTypePayload(room, channexPropertyId) {
  const occAdults = Math.max(1, Number(room.maxAdults ?? 2));
  const occChildren = Math.max(0, Number(room.maxChildren ?? 0));
  return {
    property_id: channexPropertyId,
    title: String(room.name || "Standard Room").slice(0, 255),
    count_of_rooms: Math.max(1, Number(room.unitCount ?? 1)),
    occ_adults: occAdults,
    occ_children: occChildren,
    occ_infants: Math.max(0, Number(room.maxInfants ?? 0)),
    default_occupancy: occAdults,
    room_kind: room.roomType === "dorm_bed" ? "dorm" : "room",
    ...(room.description ? { content: { description: String(room.description).slice(0, 2000) } } : {}),
  };
}

/**
 * Rate plan level restrictions in Channex's shape: min stays and max stay as
 * numbers, closed to arrival / departure and stop sell per weekday (Monday first).
 */
export function channexRestrictions(advanced) {
  const r = planRestrictions(advanced ?? {});
  return {
    min_stay_arrival: r.min_stay_arrival,
    min_stay_through: r.min_stay_through,
    max_stay: r.max_stay,
    closed_to_arrival: r.closed_to_arrival,
    closed_to_departure: r.closed_to_departure,
    stop_sell: r.stop_sell,
  };
}

export function buildRatePlanPayload(room, property, channexPropertyId, channexRoomTypeId, { isUpdate = false, cancellationPolicyId } = {}) {
  const occAdults = Math.max(1, Number(room.maxAdults ?? 2));
  const price = formatRate(roomBasePrice(room, property));
  const base = {
    title: String(room.ratePlanTitle || `${String(room.name || "Standard").slice(0, 220)} - Standard`).slice(0, 255),
    property_id: channexPropertyId,
    room_type_id: channexRoomTypeId,
    rate_mode: "manual",
    meal_type: room.mealType || "none",
    options: [{ occupancy: occAdults, is_primary: true, rate: price }],
  };
  if (room.rateAdvanced) {
    Object.assign(base, channexRestrictions(room.rateAdvanced), {
      children_fee: formatRate(room.rateAdvanced.children_fee ?? 0),
      infant_fee: formatRate(room.rateAdvanced.infant_fee ?? 0),
    });
  }
  if (cancellationPolicyId !== undefined) base.cancellation_policy_id = cancellationPolicyId;
  if (!isUpdate) {
    base.currency = (property.currency || "INR").toUpperCase();
    base.sell_mode = room.sellMode || "per_room";
  }
  return base;
}

/**
 * Compresses consecutive daily snapshots sharing the same value into
 * `[date_from, date_to]` ranges to keep ARI payloads compact.
 */
export function compressRanges(items, keyFn) {
  const ranges = [];
  for (const item of items) {
    const valKey = keyFn(item);
    if (valKey === null) continue;
    const prev = ranges.at(-1);
    if (prev && prev._key === valKey && addDays(prev.date_to, 1) === item.date) {
      prev.date_to = item.date;
    } else {
      ranges.push({ _key: valKey, date_from: item.date, date_to: item.date, sample: item });
    }
  }
  return ranges;
}

export function extractTaskIds(res) {
  if (Array.isArray(res?.data)) return res.data.map((t) => t?.id).filter(Boolean);
  if (Array.isArray(res?.meta?.tasks)) return res.meta.tasks.map((t) => t?.id ?? t).filter(Boolean);
  if (res?.data?.id) return [res.data.id];
  return [];
}

/**
 * Verifies Channex HMAC-SHA256 webhook signatures against `{timestamp}.{rawBody}`.
 * Accepts 1 or comma-separated 2 signatures (zero-downtime key rotation).
 */
export function verifyChannexHmac({
  rawBody,
  timestamp,
  signatureHeader,
  secret,
  maxSkewSeconds = 300,
  nowMs = Date.now(),
}) {
  if (!secret || !timestamp || !signatureHeader) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(nowMs / 1000 - tsNum) > maxSkewSeconds) return false;

  const rawBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ""), "utf8");
  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBuffer)
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  return String(signatureHeader)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[0-9a-f]+$/.test(s))
    .some((sigHex) => {
      const sigBuf = Buffer.from(sigHex, "hex");
      return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
    });
}

export function buildRevisionGuest(attrs) {
  const c = attrs.customer ?? {};
  const fullName = [c.name, c.surname].filter(Boolean).join(" ").trim();
  const otaLabel = attrs.ota_name || "OTA";
  return {
    name: (fullName || `${otaLabel} Guest`).slice(0, 80),
    phone: String(c.phone || "").trim().slice(0, 20),
    email: String(c.mail || c.email || "").trim().toLowerCase().slice(0, 120),
  };
}

export function parseRevisionAmount(raw) {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

export function channexTimelineEvent(otaLabel, action, detail = "") {
  return { at: nowIso(), by: otaLabel, action, detail };
}

export async function recordChannexOverbooking(db, services, property, room, booking, conflictDates) {
  const existing = await db.findDocs("sync_conflicts", { booking_id: booking.id });
  if (existing.some((c) => c.status === "open")) return null;
  const others = (await db.findDocs("bookings", { room_id: room.id })).filter(
    (b) => b.id !== booking.id && occupies(b) && b.check_in < booking.check_out && b.check_out > booking.check_in,
  );
  const conflict = await db.insertDoc("sync_conflicts", {
    org_id: property.org_id,
    room_id: room.id,
    property_id: property.id,
    booking_id: booking.id,
    channel: booking.source,
    dates: conflictDates,
    overlapping: others.map((o) => ({
      id: o.id,
      code: o.code,
      source: o.source,
      guest: o.guest?.name ?? "",
      check_in: o.check_in,
      check_out: o.check_out,
    })),
    status: "open",
    created_at: nowIso(),
  });
  await notify(db, services, {
    orgId: property.org_id,
    kind: "sync_conflict",
    guest: false,
    extra: {
      title: `Possible double booking · ${room.name}`,
      body: `${booking.channex_ota_name || "OTA"} booked ${conflictDates.join(", ")} when ${room.name} was already full.`,
      conflict_id: conflict.id,
    },
  });
  return conflict;
}

