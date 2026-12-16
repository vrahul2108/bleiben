import { Router } from "express";
import { taxedQuote } from "../gst.js";

import {
  InputError,
  OFFLINE_SOURCES,
  PAYMENT_METHODS,
  SOURCES,
  TRANSITIONS,
  addDays,
  assertAvailable,
  insertBooking,
  findRoom,
  nowIso,
  occupies,
  requireRange,
  todayStr,
  toDate,
  withLocks,
} from "../bookings/core.js";
import { notify } from "../notify.js";
import { can } from "../roles.js";
import { roomNights, updateBookingChecked } from "../bookings/core.js";

const HOLD_MINUTES = 15;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[a-zA-Z]{2,}$/;

const handle = (fn) => async (req, res, next) => {
  try {
    if (req.scope?.org_id == null) throw new InputError("Choose an organisation (X-Org-Id) first");
    return await fn(req, res);
  } catch (err) {
    if (err instanceof InputError) return res.status(err.status).json({ detail: err.message, ...err.extra });
    return next(err);
  }
};

const paid = (b) => (b.payments ?? []).filter((p) => p.kind !== "refund").reduce((s, p) => s + p.amount, 0)
  - (b.payments ?? []).filter((p) => p.kind === "refund").reduce((s, p) => s + p.amount, 0);

function paymentStatus(b) {
  const p = paid(b);
  if (b.total > 0 && p >= b.total) return "paid";
  if (p > 0) return "partial";
  return "pending";
}

/** API shape (homyhuts columns: Booking ID · Trip status · Check in/out · Guest · Guests · Source · Payment · Amount). */
export async function publicBooking(db, b, cache = {}) {
  const room = cache.rooms?.get(b.room_id) ?? (await db.findDoc("rooms", { id: b.room_id }));
  const property = cache.props?.get(b.property_id) ?? (await db.findDoc("properties", { id: b.property_id }));
  const p = paid(b);
  const today = todayStr();
  let tripStatus = "upcoming";
  if (["cancelled", "expired", "no_show"].includes(b.status)) tripStatus = "cancelled";
  else if (b.status === "checked_out" || b.check_out < today) tripStatus = "completed";
  else if (b.status === "checked_in" || (b.check_in <= today && b.check_out > today)) tripStatus = "ongoing";
  return {
    id: b.id,
    code: b.code,
    status: b.status,
    trip_status: tripStatus,
    source: b.source,
    source_label: SOURCES[b.source] ?? b.source,
    property: property ? { id: property.id, title: property.title || "Untitled property", city: property.address?.city ?? "" } : null,
    room: room ? { id: room.id, name: room.name } : null,
    check_in: b.check_in,
    check_out: b.check_out,
    nights: Math.round((toDate(b.check_out) - toDate(b.check_in)) / 86400000),
    guest: b.guest,
    adults: b.adults,
    children: b.children ?? 0,
    guests: (b.adults ?? 1) + (b.children ?? 0),
    total: b.total,
    paid: p,
    balance: Math.max(0, b.total - p),
    payment_status: paymentStatus(b),
    payments: b.payments ?? [],
    quote: b.quote ?? null,
    notes: b.notes ?? "",
    hold_expires_at: b.status === "held" ? b.hold_expires_at : null,
    cancel_reason: b.cancel_reason ?? null,
    events: b.events ?? [],
    imported: !!b.imported,
    external_block: !!b.external_block,
    booked_at: b.created_at,
    updated_at: b.updated_at,
  };
}

function validateGuest(body) {
  const g = body?.guest ?? {};
  const name = String(g.name ?? "").trim();
  if (name.length < 2) throw new InputError("Enter the guest's name");
  const phone = String(g.phone ?? "").trim();
  if (phone && !PHONE_RE.test(phone)) throw new InputError("Enter a valid guest phone number");
  const email = String(g.email ?? "").trim().toLowerCase();
  if (email && !EMAIL_RE.test(email)) throw new InputError("Enter a valid guest email");
  if (!phone && !email) throw new InputError("Add the guest's phone or email");
  return { name: name.slice(0, 80), phone, email };
}

function validateGuests(body, room) {
  const adults = Number(body?.adults ?? 1);
  const children = Number(body?.children ?? 0);
  if (!Number.isInteger(adults) || adults < 1) throw new InputError("At least one adult");
  if (!Number.isInteger(children) || children < 0) throw new InputError("Children must be 0 or more");
  const max = (room.maxAdults ?? 2) + (room.maxChildren ?? 0);
  if (adults + children > max + 4) throw new InputError(`${room.name} takes up to ${max} guests`);
  return { adults, children };
}

function validatePayment(body, { required = false } = {}) {
  const amount = Number(body?.amount ?? 0);
  if (!amount && !required) return null;
  if (!Number.isFinite(amount) || amount <= 0) throw new InputError("Enter a payment amount above 0");
  const method = body?.method ?? "cash";
  if (!PAYMENT_METHODS.includes(method)) throw new InputError(`Payment method must be one of: ${PAYMENT_METHODS.join(", ")}`);
  return { amount: Math.round(amount * 100) / 100, method, reference: String(body?.reference ?? "").slice(0, 80), note: String(body?.note ?? "").slice(0, 200) };
}

const event = (req, action, detail = "") => ({ at: nowIso(), by: req.user.name || req.user.email || `user ${req.user.id}`, action, detail });

/** Marks expired holds; safe to call often (also runs on a timer in index.js). */
export async function expireHolds(db, channexOutbox = null) {
  const now = Date.now();
  let n = 0;
  for (const b of await db.findDocs("bookings", { status: "held" })) {
    if (Date.parse(b.hold_expires_at || 0) <= now) {
      // Only a hold that is still held expires (a payment may have just confirmed it).
      const expired = await db.updateDoc(
        "bookings",
        { id: b.id, status: "held" },
        { status: "expired", updated_at: nowIso() },
        { push: { events: { at: nowIso(), by: "system", action: "expired", detail: "Hold released" } }, inc: { rev: 1 } },
      );
      if (!expired) continue;
      await channexOutbox?.enqueueAri({
        orgId: b.org_id,
        propertyId: b.property_id,
        roomId: b.room_id,
        from: b.check_in,
        to: b.check_out,
        kind: "availability",
      });
      n += 1;
    }
  }
  return n;
}

// ── List filters / tabs (homyhuts Reservations tabs) ────────────────────────

const TABS = {
  all: () => true,
  upcoming: (b, t) => ["confirmed", "pending_payment", "held"].includes(b.status) && b.check_in > t,
  arriving_soon: (b, t) => ["confirmed", "pending_payment"].includes(b.status) && b.check_in > t && b.check_in <= addDays(t, 2),
  checking_in: (b, t) => ["confirmed", "pending_payment"].includes(b.status) && b.check_in === t,
  checking_out: (b, t) => ["checked_in", "confirmed"].includes(b.status) && b.check_out === t,
  in_house: (b) => b.status === "checked_in",
  pending_payment: (b) => occupies(b) && paymentStatus(b) !== "paid",
  completed: (b) => b.status === "checked_out",
  cancelled: (b) => ["cancelled", "expired", "no_show"].includes(b.status),
  offline: (b) => OFFLINE_SOURCES.includes(b.source),
};

export function bookingsRouter(db, services = {}) {
  const router = Router();
  const enqueueBookingAri = (b, extra = {}) =>
    services.channexOutbox?.enqueueAri({
      orgId: b.org_id,
      propertyId: extra.propertyId ?? b.property_id,
      roomId: extra.roomId ?? b.room_id,
      from: extra.from ?? b.check_in,
      to: extra.to ?? b.check_out,
      kind: "availability",
    });

  async function orgBookings(orgId) {
    return db.findDocs("bookings", { org_id: orgId });
  }

  async function scoped(req, id) {
    const b = await db.findDoc("bookings", { id: Number(id) });
    if (!b || b.org_id !== req.scope.org_id) throw new InputError("Booking not found", 404);
    return b;
  }

  function applyFilters(list, query) {
    const t = todayStr();
    const tab = TABS[query.tab] ?? TABS.all;
    const q = String(query.q ?? "").trim().toLowerCase();
    return list.filter((b) => {
      if (b.external_block && query.include_blocks !== "true") return false;
      if (!tab(b, t)) return false;
      if (q && ![b.code, b.guest?.name, b.guest?.phone, b.guest?.email].join(" ").toLowerCase().includes(q)) return false;
      if (query.property_id && b.property_id !== Number(query.property_id)) return false;
      if (query.room_id && b.room_id !== Number(query.room_id)) return false;
      if (query.source && query.source !== "all" && b.source !== query.source) return false;
      if (query.status && query.status !== "all" && b.status !== query.status) return false;
      if (query.payment && query.payment !== "all" && paymentStatus(b) !== query.payment) return false;
      if (query.check_in_from && b.check_in < query.check_in_from) return false;
      if (query.check_in_to && b.check_in > query.check_in_to) return false;
      if (query.booked_from && b.created_at.slice(0, 10) < query.booked_from) return false;
      if (query.booked_to && b.created_at.slice(0, 10) > query.booked_to) return false;
      return true;
    });
  }

  router.get(
    "/",
    handle(async (req, res) => {
      await expireHolds(db);
      const all = await orgBookings(req.scope.org_id);
      const filtered = applyFilters(all, req.query).sort((a, b) =>
        req.query.sort === "booked" ? (a.created_at < b.created_at ? 1 : -1) : a.check_in < b.check_in ? -1 : 1,
      );
      const page = Math.max(1, Number(req.query.page) || 1);
      const size = Math.min(100, Math.max(1, Number(req.query.page_size) || 25));
      // The page's rooms and properties come from two batched queries (was two per booking).
      const pageRows = filtered.slice((page - 1) * size, page * size);
      const roomIds = [...new Set(pageRows.map((b) => b.room_id).filter((id) => id != null))];
      const propIds = [...new Set(pageRows.map((b) => b.property_id).filter((id) => id != null))];
      const [roomDocs, propDocs] = await Promise.all([
        roomIds.length ? db.findDocs("rooms", { id: { $in: roomIds } }) : [],
        propIds.length ? db.findDocs("properties", { id: { $in: propIds } }) : [],
      ]);
      const cache = { rooms: new Map(roomDocs.map((r) => [r.id, r])), props: new Map(propDocs.map((p) => [p.id, p])) };
      const items = await Promise.all(pageRows.map((b) => publicBooking(db, b, cache)));
      const t = todayStr();
      const visible = all.filter((b) => !b.external_block);
      const counts = Object.fromEntries(Object.entries(TABS).map(([k, f]) => [k, visible.filter((b) => f(b, t)).length]));
      return res.json({ items, total: filtered.length, page, page_size: size, counts });
    }),
  );

  // Price + availability preview for the Create Booking form.
  router.post(
    "/quote",
    handle(async (req, res) => {
      const { room_id: roomId, check_in: checkIn, check_out: checkOut } = req.body ?? {};
      requireRange(checkIn, checkOut);
      const found = await findRoom(db, req.scope.org_id, roomId);
      if (!found) throw new InputError("Room not found", 404);
      const guests = (Number(req.body?.adults) || 1) + (Number(req.body?.children) || 0);
      try {
        const snapshot = await assertAvailable(db, found.room, found.property, checkIn, checkOut);
        return res.json({ available: true, ...(await taxedQuote(db, found.room, found.property, snapshot, guests)) });
      } catch (err) {
        if (err instanceof InputError && err.status === 409) return res.json({ available: false, detail: err.message, ...err.extra });
        throw err;
      }
    }),
  );

  // Create (manual / offline / direct). `hold: true` creates a 15-minute hold instead.
  router.post(
    "/",
    handle(async (req, res) => {
      const body = req.body ?? {};
      requireRange(body.check_in, body.check_out);
      const found = await findRoom(db, req.scope.org_id, body.room_id);
      if (!found) throw new InputError("Room not found", 404);
      const { room, property } = found;
      const guest = validateGuest(body);
      const { adults, children } = validateGuests(body, room);
      const source = body.source ?? "manual";
      if (!SOURCES[source]) throw new InputError(`Source must be one of: ${Object.keys(SOURCES).join(", ")}`);
      const isInquiry = body.inquiry === true;
      const payment = isInquiry ? null : validatePayment(body.payment);
      const isHold = !isInquiry && body.hold === true;

      const created = await withLocks([`room:${room.id}`], async () => {
        // An inquiry records interest without holding inventory.
        const snapshot = isInquiry
          ? await roomNights(db, room, property, body.check_in, body.check_out)
          : await assertAvailable(db, room, property, body.check_in, body.check_out);
        const q = await taxedQuote(db, room, property, snapshot, adults + children);
        let total = q.total;
        if (body.total !== undefined && body.total !== null && body.total !== "") {
          total = Number(body.total);
          if (!Number.isFinite(total) || total < 0) throw new InputError("Enter a valid total amount");
        }
        if (payment && payment.amount > total) throw new InputError("The payment is more than the booking total");
        const now = nowIso();
        const status = isInquiry ? "inquiry" : isHold ? "held" : payment || total === 0 || body.confirm === true ? "confirmed" : "pending_payment";
        const payments = payment ? [{ ...payment, kind: "payment", at: now, by: req.user.name || req.user.email }] : [];
        return insertBooking(db, {
          org_id: req.scope.org_id,
          property_id: property.id,
          room_id: room.id,
          status,
          source,
          check_in: body.check_in,
          check_out: body.check_out,
          guest,
          adults,
          children,
          quote: q,
          total,
          payments,
          paid: payments.reduce((s, p) => s + p.amount, 0),
          notes: String(body.notes ?? "").slice(0, 1000),
          hold_expires_at: isHold ? new Date(Date.now() + HOLD_MINUTES * 60000).toISOString() : null,
          created_by: req.user.id,
          created_at: now,
          updated_at: now,
          events: [event(req, isInquiry ? "inquiry" : isHold ? "held" : "created", `${SOURCES[source]} · ${status.replace("_", " ")}`)],
        });
      });
      if (occupies(created)) await enqueueBookingAri(created);
      await notify(db, services, {
        orgId: created.org_id,
        kind: created.status === "confirmed" ? "booking_confirmed" : "booking_created",
        booking: created,
        guest: created.status === "confirmed" && body.notify_guest !== false,
      });
      return res.status(201).json(await publicBooking(db, created));
    }),
  );

  // ── Guests: records built from bookings (MVP plan §3 "Guests") ─────────────
  const guestKey = (g) => {
    const phone = String(g?.phone ?? "").replace(/[^\d]/g, "").slice(-10);
    if (phone.length >= 7) return `p:${phone}`;
    const email = String(g?.email ?? "").trim().toLowerCase();
    return email ? `e:${email}` : null;
  };

  async function guestRecords(orgId) {
    const map = new Map();
    for (const b of await orgBookings(orgId)) {
      if (b.imported) continue;
      const key = guestKey(b.guest);
      if (!key) continue;
      const g = map.get(key) ?? { key, name: b.guest.name, phone: b.guest.phone ?? "", email: b.guest.email ?? "", bookings: [], stays: 0, nights: 0, spent: 0, sources: new Set(), first_booked: b.created_at, last_stay: null };
      g.bookings.push(b);
      if (b.created_at < g.first_booked) g.first_booked = b.created_at;
      if (!g.email && b.guest.email) g.email = b.guest.email;
      if (!g.phone && b.guest.phone) g.phone = b.guest.phone;
      if (b.created_at >= (g._latest ?? "")) {
        g._latest = b.created_at;
        g.name = b.guest.name;
      }
      g.sources.add(SOURCES[b.source] ?? b.source);
      if (["confirmed", "checked_in", "checked_out"].includes(b.status)) {
        g.stays += 1;
        g.nights += Math.round((toDate(b.check_out) - toDate(b.check_in)) / 86400000);
        g.spent += paid(b);
        if (!g.last_stay || b.check_in > g.last_stay) g.last_stay = b.check_in;
      }
      map.set(key, g);
    }
    return [...map.values()];
  }

  router.get(
    "/guests/list",
    handle(async (req, res) => {
      const q = String(req.query.q ?? "").trim().toLowerCase();
      let list = await guestRecords(req.scope.org_id);
      if (q) list = list.filter((g) => [g.name, g.phone, g.email].join(" ").toLowerCase().includes(q));
      list.sort((a, b) => (b.last_stay ?? b.first_booked).localeCompare(a.last_stay ?? a.first_booked));
      const page = Math.max(1, Number(req.query.page) || 1);
      const size = 25;
      return res.json({
        items: list.slice((page - 1) * size, page * size).map(({ bookings, sources, _latest, ...g }) => ({ ...g, bookings: bookings.length, sources: [...sources], repeat: g.stays > 1 })),
        total: list.length,
        page,
        page_size: size,
      });
    }),
  );

  router.get(
    "/guests/detail",
    handle(async (req, res) => {
      const g = (await guestRecords(req.scope.org_id)).find((x) => x.key === String(req.query.key ?? ""));
      if (!g) throw new InputError("Guest not found", 404);
      const items = [];
      for (const b of g.bookings.sort((a, c) => (a.check_in < c.check_in ? 1 : -1))) items.push(await publicBooking(db, b));
      const { bookings: _b, sources, _latest, ...rest } = g;
      return res.json({ ...rest, sources: [...sources], repeat: g.stays > 1, bookings: items });
    }),
  );

  router.get(
    "/export",
    handle(async (req, res) => {
      const list = applyFilters(await orgBookings(req.scope.org_id), req.query);
      const rows = [["Booking ID", "Status", "Source", "Property", "Room", "Check-in", "Check-out", "Nights", "Guest", "Phone", "Email", "Guests", "Total", "Paid", "Balance", "Booked at"]];
      for (const b of list) {
        const p = await publicBooking(db, b);
        rows.push([p.code, p.status, p.source_label, p.property?.title ?? "", p.room?.name ?? "", p.check_in, p.check_out, p.nights,
          p.guest?.name ?? "", p.guest?.phone ?? "", p.guest?.email ?? "", p.guests, p.total, p.paid, p.balance, p.booked_at]);
      }
      const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="reservations-${todayStr()}.csv"`);
      return res.send(csv);
    }),
  );

  router.get(
    "/:id",
    handle(async (req, res) => res.json(await publicBooking(db, await scoped(req, req.params.id)))),
  );

  // Edit permitted details. Changing dates/room re-checks availability.
  router.patch(
    "/:id",
    handle(async (req, res) => {
      const b = await scoped(req, req.params.id);
      if (["cancelled", "expired", "no_show", "checked_out"].includes(b.status)) throw new InputError("This booking can no longer be edited", 409);
      const body = req.body ?? {};
      const set = { updated_at: nowIso() };
      const changes = [];
      if (body.guest) {
        set.guest = validateGuest({ guest: { ...b.guest, ...body.guest } });
        changes.push("guest details");
      }
      if (body.notes !== undefined) {
        set.notes = String(body.notes).slice(0, 1000);
        changes.push("notes");
      }
      const roomId = body.room_id ?? b.room_id;
      const checkIn = body.check_in ?? b.check_in;
      const checkOut = body.check_out ?? b.check_out;
      const movesStay = roomId !== b.room_id || checkIn !== b.check_in || checkOut !== b.check_out;
      const found = await findRoom(db, req.scope.org_id, roomId);
      if (!found) throw new InputError("Room not found", 404);
      if (body.adults !== undefined || body.children !== undefined) {
        Object.assign(set, validateGuests({ adults: body.adults ?? b.adults, children: body.children ?? b.children }, found.room));
        changes.push("guest count");
      }
      if (body.total !== undefined) {
        const total = Number(body.total);
        if (!Number.isFinite(total) || total < 0) throw new InputError("Enter a valid total amount");
        set.total = total;
        changes.push("total");
      }
      const updated = await withLocks([`room:${b.room_id}`, `room:${roomId}`], async () => {
        if (movesStay) {
          if (b.status === "checked_in" && checkIn !== b.check_in) throw new InputError("The guest has checked in; only the check-out date can change", 409);
          requireRange(checkIn, checkOut);
          const snapshot = await assertAvailable(db, found.room, found.property, checkIn, checkOut, b.id);
          Object.assign(set, { room_id: roomId, property_id: found.property.id, check_in: checkIn, check_out: checkOut });
          if (body.total === undefined) {
            set.quote = await taxedQuote(db, found.room, found.property, snapshot, (set.adults ?? b.adults) + (set.children ?? b.children ?? 0));
            set.total = set.quote.total;
          }
          changes.push("stay dates/room");
        }
        return db.updateDoc("bookings", { id: b.id }, set, { push: { events: event(req, "edited", changes.join(", ") || "no changes") } });
      });
      if (movesStay && occupies(updated)) {
        await enqueueBookingAri(b);
        await enqueueBookingAri(updated);
      }
      return res.json(await publicBooking(db, updated));
    }),
  );

  async function transition(req, res, to, extra = {}, detail = "") {
    const b = await scoped(req, req.params.id);
    if (!(TRANSITIONS[b.status] ?? []).includes(to)) {
      throw new InputError(`A ${b.status.replace("_", " ")} booking can't be marked ${to.replace("_", " ")}`, 409);
    }
    const updated = await withLocks([`room:${b.room_id}`], async () => {
      // An inquiry starts holding inventory only now: re-check availability.
      if (!occupies(b) && ["held", "pending_payment", "confirmed"].includes(to)) {
        const found = await findRoom(db, b.org_id, b.room_id);
        if (!found) throw new InputError("Room not found", 404);
        await assertAvailable(db, found.room, found.property, b.check_in, b.check_out, b.id);
      }
      // Only from the status that was checked: two clicks at once can't both apply.
      const done = await db.updateDoc(
        "bookings",
        { id: b.id, status: b.status },
        { status: to, ...extra, updated_at: nowIso() },
        { push: { events: event(req, to, detail) }, inc: { rev: 1 } },
      );
      if (!done) throw new InputError("This booking was just changed. Please refresh and try again.", 409);
      return done;
    });
    if (occupies(b) !== occupies(updated)) await enqueueBookingAri(updated);
    if (to === "confirmed") await notify(db, services, { orgId: b.org_id, kind: "booking_confirmed", booking: updated, guest: req.body?.notify_guest !== false });
    if (to === "cancelled") await notify(db, services, { orgId: b.org_id, kind: "booking_cancelled", booking: updated, guest: req.body?.notify_guest !== false && !b.imported });
    return res.json(await publicBooking(db, updated));
  }

  router.post("/:id/confirm", handle(async (req, res) => {
    const b = await scoped(req, req.params.id);
    if (b.status === "held" && Date.parse(b.hold_expires_at) <= Date.now()) throw new InputError("This hold has expired", 409);
    return transition(req, res, "confirmed", { hold_expires_at: null });
  }));
  router.post("/:id/check-in", handle((req, res) => transition(req, res, "checked_in", { checked_in_at: nowIso() })));
  router.post("/:id/check-out", handle((req, res) => transition(req, res, "checked_out", { checked_out_at: nowIso() })));
  router.post("/:id/no-show", handle((req, res) => transition(req, res, "no_show")));
  router.post("/:id/cancel", handle(async (req, res) => {
    if (req.membership && !can(req.membership.role, "bookings.cancel")) {
      return res.status(403).json({ detail: "Your role cannot cancel bookings" });
    }
    const reason = String(req.body?.reason ?? "").trim();
    if (reason.length < 3) throw new InputError("Add a short reason for cancelling");
    return transition(req, res, "cancelled", { cancel_reason: reason.slice(0, 300), cancelled_at: nowIso() }, reason.slice(0, 120));
  }));

  // Record a payment (advance / balance) or a refund.
  router.post(
    "/:id/payments",
    handle(async (req, res) => {
      const { id } = await scoped(req, req.params.id);
      const payment = validatePayment(req.body, { required: true });
      const kind = req.body?.kind === "refund" ? "refund" : "payment";
      // Checked against the latest booking and written only if it is unchanged,
      // so two people recording payments at once can't overpay or lose one.
      const { before: b, updated } = await updateBookingChecked(db, id, (b) => {
        const currentPaid = paid(b);
        if (kind === "payment" && currentPaid + payment.amount > b.total) throw new InputError(`Only ₹${b.total - currentPaid} is left to pay`);
        if (kind === "refund" && payment.amount > currentPaid) throw new InputError("You can't refund more than was paid");
        const payments = [...(b.payments ?? []), { ...payment, kind, at: nowIso(), by: req.user.name || req.user.email }];
        const set = { payments, paid: currentPaid + (kind === "refund" ? -payment.amount : payment.amount), updated_at: nowIso() };
        if (b.status === "pending_payment" && kind === "payment") set.status = "confirmed";
        set.$push = { events: event(req, kind === "refund" ? "refunded" : "payment", `₹${payment.amount} · ${payment.method}`) };
        return set;
      });
      if (kind === "payment") {
        await notify(db, services, { orgId: b.org_id, kind: "payment_received", booking: updated, guest: req.body?.notify_guest !== false, extra: { amount: payment.amount, method: payment.method } });
      }
      return res.status(201).json(await publicBooking(db, updated));
    }),
  );

  return router;
}
