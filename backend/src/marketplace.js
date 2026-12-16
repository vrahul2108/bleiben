import { addDays, assertAvailable, assertStayRules, nights, roomBasePrice, roomNights, roomsByProperty, todayStr } from "./bookings/core.js";
import { taxedQuote } from "./gst.js";
import { entitlement } from "./billing/subscription.js";

/**
 * "Book your stay" marketplace: every live, bookable property across all
 * hosts, searchable by place, dates and guests, with filters and sorting.
 * Read-only and public; booking still goes through each stay's page.
 */

export const POLICY_TEXT = {
  flexible: "Full refund if cancelled at least 24 hours before check-in.",
  moderate: "Full refund if cancelled at least 5 days before check-in. Cancellations within 5 days or no-shows are non-refundable.",
  strict: "50% refund if cancelled at least 7 days before check-in. No refund after that.",
  non_refundable: "This booking can't be refunded once confirmed.",
};

const lower = (s) => String(s ?? "").trim().toLowerCase();

async function activeRooms(db, propertyId) {
  return (await db.findDocs("rooms", { property_id: propertyId })).filter((r) => r.status !== "archived");
}

/** Runs `fn` over `items` with at most `limit` in flight; results keep the input order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Live properties whose host can take online bookings, with their rooms and host. */
export async function liveListings(db) {
  const props = (await db.findDocs("properties", { status: "activated" })).filter((p) => p.slug);
  // Hosts and rooms are looked up together, not one property after another.
  const orgIds = [...new Set(props.map((p) => p.org_id).filter((id) => id != null))];
  const [hostList, roomsOf] = await Promise.all([
    mapLimit(orgIds, 8, async (orgId) => {
      const [org, bookable] = await Promise.all([
        db.findDoc("organizations", { id: orgId }),
        entitlement(db, orgId).then((e) => e.bookable, () => true),
      ]);
      return [orgId, { org, bookable }];
    }),
    roomsByProperty(db, props.map((p) => p.id)),
  ]);
  const orgs = new Map(hostList);
  const out = [];
  for (const p of props) {
    const host = p.org_id != null ? orgs.get(p.org_id) : { org: null, bookable: true };
    if (!host.bookable) continue;
    const rooms = roomsOf.get(p.id) ?? [];
    if (!rooms.length) continue;
    out.push({ p, rooms, org: host.org });
  }
  return out;
}

const cover = (p) => p.coverPhoto ?? p.photos?.[0] ?? null;

function card(p, rooms, org, extra = {}) {
  const cap = p.capacity ?? {};
  const guests = Math.max(cap.guests ?? 0, ...rooms.map((r) => (r.maxAdults ?? 0) + (r.maxChildren ?? 0)));
  return {
    slug: p.slug,
    title: p.title,
    property_type: p.propertyType ?? "",
    city: p.address?.city ?? "",
    state: p.address?.state ?? "",
    location: [p.address?.city, p.address?.state].filter(Boolean).join(", "),
    cover_photo: cover(p),
    photos: [cover(p), ...(p.photos ?? []).filter((x) => x !== cover(p))].filter(Boolean).slice(0, 6),
    guests,
    bedrooms: cap.bedrooms ?? null,
    beds: cap.beds ?? null,
    bathrooms: cap.bathrooms ?? null,
    lat: typeof p.address?.lat === "number" ? p.address.lat : null,
    lng: typeof p.address?.lng === "number" ? p.address.lng : null,
    price_per_night: Math.min(...rooms.map((r) => roomBasePrice(r, p))),
    instant_booking: p.instantBooking !== false,
    host: org?.name ?? "",
    published_at: p.published_at ?? p.created_at ?? null,
    amenities: (p.amenities ?? []).slice(0, 12),
    ...extra,
  };
}

/** Cheapest available room for the dates (or null when nothing is free). */
async function bestQuote(db, p, rooms, checkIn, checkOut, guestCount) {
  // Rooms are checked together; the cheapest wins, ties going to the earlier room as before.
  const quotes = await Promise.all(
    rooms.map(async (r) => {
      if (guestCount > (r.maxAdults ?? 2) + (r.maxChildren ?? 0)) return null;
      try {
        const [snap] = await Promise.all([assertAvailable(db, r, p, checkIn, checkOut), assertStayRules(db, r, checkIn, checkOut)]);
        const q = await taxedQuote(db, r, p, snap, guestCount);
        return { room_id: r.id, nights: q.nights, total: q.total, per_night: Math.round(q.total / Math.max(1, q.nights)) };
      } catch {
        return null; // not free
      }
    }),
  );
  let best = null;
  for (const q of quotes) if (q && (!best || q.total < best.total)) best = q;
  return best;
}

/**
 * Search. Query: q (place or name), city, checkin, checkout, guests,
 * type, min_price, max_price, bedrooms, instant, sort (recommended |
 * price_asc | price_desc | newest), page, page_size.
 */
export async function searchStays(db, query) {
  const q = lower(query.q);
  const city = lower(query.city);
  const type = lower(query.type);
  const guests = Math.max(1, Math.floor(Number(query.guests) || 1));
  const minPrice = Number(query.min_price) || 0;
  const maxPrice = Number(query.max_price) || 0;
  const bedrooms = Math.floor(Number(query.bedrooms) || 0);
  const instant = query.instant === "true";
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(query.checkin ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(query.checkout ?? "") && query.checkout > query.checkin && query.checkin >= todayStr();
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const size = Math.min(48, Math.max(1, Math.floor(Number(query.page_size) || 24)));

  // Cheap filters first, then the dated quotes for what's left, several stays at a time.
  const candidates = [];
  for (const { p, rooms, org } of await liveListings(db)) {
    const c = card(p, rooms, org);
    if (q) {
      const hay = lower([p.title, p.address?.city, p.address?.state, p.location, p.propertyType].join(" "));
      if (!q.split(/[\s,]+/).filter(Boolean).every((w) => hay.includes(w))) continue;
    }
    if (city && lower(c.city) !== city) continue;
    if (type && lower(c.property_type) !== type) continue;
    if (c.guests < guests) continue;
    if (bedrooms && (c.bedrooms ?? 0) < bedrooms) continue;
    if (instant && !c.instant_booking) continue;
    candidates.push({ p, rooms, c });
  }
  const bests = dated ? await mapLimit(candidates, 8, ({ p, rooms }) => bestQuote(db, p, rooms, query.checkin, query.checkout, guests)) : [];
  const items = [];
  for (const [i, { c }] of candidates.entries()) {
    if (dated) {
      const best = bests[i];
      if (!best) continue;
      c.price_per_night = best.per_night;
      c.total = best.total;
      c.nights = best.nights;
      c.checkin = query.checkin;
      c.checkout = query.checkout;
    } else {
      // Show tonight → tomorrow's total like the reference, without filtering on it.
      c.nights = 1;
      c.total = c.price_per_night;
    }
    if (minPrice && c.price_per_night < minPrice) continue;
    if (maxPrice && c.price_per_night > maxPrice) continue;
    items.push(c);
  }
  const sorts = {
    price_asc: (a, b) => a.price_per_night - b.price_per_night,
    price_desc: (a, b) => b.price_per_night - a.price_per_night,
    newest: (a, b) => String(b.published_at ?? "").localeCompare(String(a.published_at ?? "")),
    recommended: (a, b) => (b.photos.length - a.photos.length) || String(b.published_at ?? "").localeCompare(String(a.published_at ?? "")),
  };
  items.sort(sorts[query.sort] ?? sorts.recommended);
  return { items: items.slice((page - 1) * size, page * size), total: items.length, page, page_size: size, dated };
}

/** Chips and filter options: cities (with a photo and count), types, price range. */
export async function stayFilters(db) {
  const cities = new Map();
  const types = new Map();
  let min = Infinity;
  let max = 0;
  for (const { p, rooms } of await liveListings(db)) {
    const city = p.address?.city?.trim();
    if (city) {
      const c = cities.get(city) ?? { name: city, state: p.address?.state ?? "", count: 0, photo: cover(p) };
      c.count += 1;
      c.photo = c.photo ?? cover(p);
      cities.set(city, c);
    }
    if (p.propertyType) types.set(p.propertyType, (types.get(p.propertyType) ?? 0) + 1);
    for (const r of rooms) {
      const price = roomBasePrice(r, p);
      min = Math.min(min, price);
      max = Math.max(max, price);
    }
  }
  return {
    cities: [...cities.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    property_types: [...types.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    price: { min: Number.isFinite(min) ? min : 0, max },
  };
}

/** Per-day availability for a stay's calendar: a day is free if any room has a unit. */
export async function stayAvailability(db, p, from, days) {
  const to = addDays(from, days);
  const rooms = await activeRooms(db, p.id);
  const dates = nights(from, to);
  const free = new Map(dates.map((d) => [d, { date: d, available: false, price: null }]));
  const perRoom = await Promise.all(rooms.map((r) => roomNights(db, r, p, from, to)));
  for (const snap of perRoom) {
    for (const n of snap) {
      const day = free.get(n.date);
      if (n.available > 0) {
        day.available = true;
        day.price = day.price == null ? n.price : Math.min(day.price, n.price);
      }
    }
  }
  return { from, to, days: [...free.values()] };
}
