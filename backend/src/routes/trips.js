import { Router } from "express";
import { todayStr } from "../bookings/core.js";
import { readAccessSession } from "../security.js";
import { normalizeEmail } from "../tokens.js";
import { handle } from "./auth.js";

/**
 * "Trips": the signed-in guest's own stays across every host, grouped like
 * Homeyhuts — ongoing, upcoming, completed, cancelled and booking requests.
 *
 * A booking belongs to the account when it was made while signed in
 * (guest_user_id) or its guest email is the account's verified email.
 */

export const TRIP_SECTIONS = ["ongoing", "upcoming", "requests", "completed", "cancelled"];

/** The signed-in user id for an optional Authorization header (public routes), else null. */
export function optionalUserId(req) {
  const [scheme, token] = String(req.headers?.authorization ?? "").split(" ");
  if (scheme !== "Bearer" || !token) return null;
  try {
    return readAccessSession(token).userId ?? null;
  } catch {
    return null;
  }
}

/** Which section a booking shows in, or null to leave it out (expired holds, failed payments). */
export function tripSection(b, today = todayStr(), now = Date.now()) {
  switch (b.status) {
    case "inquiry":
      return "requests";
    case "cancelled":
    case "no_show":
      return "cancelled";
    case "checked_out":
      return "completed";
    case "checked_in":
      return "ongoing";
    case "held":
      if (Date.parse(b.hold_expires_at || 0) <= now) return null;
    // falls through: an active hold is a stay being paid for
    case "pending_payment":
    case "confirmed":
      if (b.check_out <= today) return "completed";
      if (b.check_in <= today) return "ongoing";
      return "upcoming";
    default:
      return null;
  }
}

const STATUS_LABELS = {
  inquiry: "Waiting for the host",
  held: "Waiting for payment",
  pending_payment: "Payment pending",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  checked_out: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};

const nightsBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Every booking linked to this user, newest stay first within each section. */
export async function tripsFor(db, user) {
  const byId = new Map();
  const add = (list) => list.forEach((b) => byId.set(b.id, b));
  add(await db.findDocs("bookings", { guest_user_id: user.id }));
  const email = normalizeEmail(user.email);
  if (email) {
    add(await db.findDocs("bookings", { guest_email: email }));
    // Bookings made before guest_email was stored (MongoDB matches the nested field).
    add(await db.findDocs("bookings", { "guest.email": email }));
  }

  const props = new Map();
  const orgs = new Map();
  const rooms = new Map();
  const load = async (map, coll, id) => {
    if (id == null) return null;
    if (!map.has(id)) map.set(id, await db.findDoc(coll, { id }));
    return map.get(id);
  };

  const sections = Object.fromEntries(TRIP_SECTIONS.map((k) => [k, []]));
  const today = todayStr();
  for (const b of byId.values()) {
    const section = tripSection(b, today);
    if (!section) continue;
    const p = await load(props, "properties", b.property_id);
    const org = await load(orgs, "organizations", b.org_id);
    const room = await load(rooms, "rooms", b.room_id);
    const paid = (b.payments ?? []).reduce((s, x) => s + (x.kind === "refund" ? -x.amount : x.amount), 0);
    sections[section].push({
      code: b.code,
      status: b.status,
      status_label: STATUS_LABELS[b.status] ?? b.status,
      section,
      property: p?.title ?? "Stay",
      slug: p?.status === "activated" ? (p?.slug ?? null) : null,
      cover_photo: p?.coverPhoto ?? p?.photos?.[0] ?? null,
      location: [p?.address?.city, p?.address?.state].filter(Boolean).join(", "),
      room: room?.name ?? "",
      host: org?.name ?? "",
      check_in: b.check_in,
      check_out: b.check_out,
      check_in_time: p?.checkInTime ?? "",
      check_out_time: p?.checkOutTime ?? "",
      nights: nightsBetween(b.check_in, b.check_out),
      adults: b.adults ?? 1,
      children: b.children ?? 0,
      infants: b.infants ?? 0,
      pets: b.pets ?? 0,
      guest_name: b.guest?.name ?? "",
      total: b.total ?? 0,
      paid,
      balance: Math.max(0, (b.total ?? 0) - paid),
      booked_at: b.created_at ?? null,
    });
  }
  // Ongoing / upcoming / requests: soonest first. Completed / cancelled: most recent first.
  for (const k of ["ongoing", "upcoming", "requests"]) sections[k].sort((a, b) => a.check_in.localeCompare(b.check_in));
  for (const k of ["completed", "cancelled"]) sections[k].sort((a, b) => b.check_in.localeCompare(a.check_in));
  return { sections, total: byId.size };
}

export function tripsRouter(db) {
  const router = Router();
  router.get(
    "/",
    handle(async (req, res) => res.json(await tripsFor(db, req.user))),
  );
  return router;
}
