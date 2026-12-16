import { InputError, addDays, mondayIndex, nowIso, planRestrictions, roomBasePrice, roomNights, todayStr, toDate } from "../bookings/core.js";
import { assertWithinLimits, channelNeedsFor, entitlement, propertyUnits } from "../billing/subscription.js";
import { trackInfo } from "./tracks.js";
import { config } from "../config.js";
import { ChannexError, createChannexClient } from "./client.js";
import {
  CONTENT_SECTIONS,
  PHOTO_LIMIT,
  buildPolicy,
  cleanRule,
  cleanTaxes,
  facilityOptions,
  matchAmenities,
  orderedPhotos,
  publicReconcile,
  publicRule,
  pushContent,
  pushRule,
  reconcileProperty,
  removeRule,
} from "./manage.js";
import { CHANNEL_ALERT_KINDS, buildChannelDigest, channelAlertPrefs } from "./alerts.js";
import { computeChannelAnalytics } from "./analytics.js";
import { MEAL_TYPES, derivedRate } from "./catalog.js";
import { verifyChannexHmac } from "./model.js";
import { withLocks } from "../bookings/core.js";
import crypto from "node:crypto";

const WEBHOOK_REPLAY_WINDOW_MS = 15 * 60_000; // longer than the 5-minute signature window

/** True the first time a signed webhook (timestamp + signature) is seen. */
async function firstDelivery(db, timestamp, signatureHeader) {
  const key = crypto.createHash("sha256").update(`${timestamp}.${signatureHeader}`).digest("hex");
  return withLocks([`channex-webhook:${key}`], async () => {
    if (await db.findDoc("channex_webhook_seen", { key })) return false;
    try {
      await db.insertDoc("channex_webhook_seen", { key, seen_at: nowIso() });
    } catch (err) {
      if (err?.code === 11000) return false; // another API instance got it first
      throw err;
    }
    const cutoff = new Date(Date.now() - WEBHOOK_REPLAY_WINDOW_MS).toISOString();
    await db.deleteDocs("channex_webhook_seen", { seen_at: { $lt: cutoff } });
    return true;
  });
}
import {
  createAriOutbox,
  handleChannexWebhookEvent,
  pullAndAckBookingRevisions,
  setChannexState,
  syncPropertyToChannex,
} from "./service.js";

/** OTA codes used by Channex → names hosts know. */
export const CHANNEL_NAMES = {
  ABB: "Airbnb",
  BDC: "Booking.com",
  EXP: "Expedia",
  AGO: "Agoda",
  VRB: "Vrbo",
  MMT: "MakeMyTrip",
  GHA: "Google Hotels",
  HWL: "Hostelworld",
  HBD: "Hotelbeds",
  OPN: "Open Channel",
};
/** Channels offered on the Connect screen, most used first. */
export const OFFERED_CHANNELS = ["ABB", "BDC", "EXP", "AGO", "VRB", "GHA"];

/**
 * Channex's API names channels by its own codes ("BookingCom", "AirBNB"), while its
 * connect screen and this app use the short ones ("BDC", "ABB"). Taken from
 * GET /api/v1/channels/list.
 */
const CHANNEX_CODES = {
  AIRBNB: "ABB",
  BOOKINGCOM: "BDC",
  EXPEDIA: "EXP",
  AGODA: "AGO",
  VRBO: "VRB",
  HOMEAWAY: "VRB",
  MAKEMYTRIP: "MMT",
  GOOGLEHOTELARI: "GHA",
  HOSTELWORLD: "HWL",
  HOTELBEDS: "HBD",
  OPENCHANNEL: "OPN",
};
/** A channel's short code, whichever form Channex gave it in. */
export function channelCode(code) {
  const key = String(code || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
  if (!key) return null;
  return CHANNEL_NAMES[key] ? key : (CHANNEX_CODES[key] ?? String(code));
}
const channelName = (code, title) => CHANNEL_NAMES[channelCode(code)] || title || code || "Channel";

/** Flattens a Channex channel resource into what Channel Manager shows. */
export function publicChannel(resource) {
  const a = resource?.attributes ?? resource ?? {};
  const ratePlans = Array.isArray(a.rate_plans) ? a.rate_plans : [];
  return {
    id: resource?.id ?? a.id ?? null,
    code: channelCode(a.channel),
    name: channelName(a.channel, a.title),
    title: a.title ?? null,
    active: a.is_active === true,
    property_ids: Array.isArray(a.properties) ? a.properties : [],
    mapped_rate_plan_ids: ratePlans.map((r) => r?.rate_plan_id).filter(Boolean),
    updated_at: a.updated_at ?? null,
  };
}

const isOtaBooking = (b) => Boolean(b.channex_unique_id || b.channex_ota_name);
const CHANNEX_SCREENS = { channels: "/channels", inventory: "/inventory", messages: "/messages" };

/**
 * Express controller for Channex API endpoints and signed webhook callbacks.
 */
const REQUEST_EVENTS = ["reservation_request", "inquiry", "alteration_request"];
const DECLINE_REASONS = ["dates_not_available", "not_a_good_fit", "waiting_for_better_reservation", "not_comfortable", "other"];
const dataOf = (res) => res?.data ?? null;
const listOf = (res) => (Array.isArray(res?.data) ? res.data : []);
const relId = (resource, name) => resource?.relationships?.[name]?.data?.id ?? null;

/** Airbnb booking request / inquiry / alteration request → what the host sees. */
function publicRequest(ev) {
  const a = ev?.attributes ?? {};
  const p = a.payload ?? {};
  const bms = p.bms ?? {};
  const d = p.booking_details ?? {};
  const room = Array.isArray(bms.rooms) ? bms.rooms[0] ?? {} : {};
  const occupancy = bms.occupancy ?? room.occupancy ?? {};
  const guestName = d.guest_name || [bms.customer?.name, bms.customer?.surname].filter(Boolean).join(" ") || "Guest";
  return {
    id: ev.id ?? a.id,
    kind: a.event,
    channel: bms.ota_name || "Airbnb",
    guest_name: guestName,
    check_in: d.checkin_date || bms.arrival_date || room.checkin_date || null,
    check_out: d.checkout_date || bms.departure_date || room.checkout_date || null,
    guests: d.number_of_guests ?? (Number(occupancy.adults ?? 0) + Number(occupancy.children ?? 0) || null),
    amount: Number(d.payout_amount ?? bms.amount ?? 0) || null,
    currency: d.currency || bms.currency || null,
    reply_by: d.non_response_at || null,
    resolved: Boolean(p.resolved),
    resolution: p.resolution ?? null,
    message_thread_id: p.message_thread_id ?? null,
    received_at: a.inserted_at ?? null,
  };
}

function publicThread(t, bookingByChannexId) {
  const a = t?.attributes ?? {};
  const channexBookingId = relId(t, "booking");
  const local = channexBookingId ? bookingByChannexId.get(channexBookingId) : null;
  return {
    id: t.id,
    title: a.title || "Guest",
    channel: a.provider || "",
    last_message: typeof a.last_message === "object" && a.last_message ? a.last_message.message ?? "" : a.last_message ?? "",
    last_message_at: a.last_message_received_at ?? a.updated_at ?? null,
    message_count: a.message_count ?? 0,
    closed: Boolean(a.is_closed),
    booking: local ? { id: local.id, code: local.code, check_in: local.check_in, check_out: local.check_out } : null,
  };
}

function publicReview(rv) {
  const a = rv?.attributes ?? {};
  return {
    id: rv.id ?? a.id,
    channel: a.ota || "",
    guest_name: a.guest_name || a.reviewer_name || "Guest",
    score: a.overall_score != null ? Number(a.overall_score) : null,
    content: a.content ?? "",
    reply: a.reply ?? null,
    replied: Boolean(a.is_replied),
    hidden: Boolean(a.is_hidden),
    scores: Array.isArray(a.scores) ? a.scores.map((s) => ({ category: s.category, score: Number(s.score ?? s.rating ?? 0) })) : [],
    reservation_code: a.ota_reservation_id ?? null,
    received_at: a.received_at ?? a.inserted_at ?? null,
    can_review_guest: String(a.ota || "").toLowerCase().includes("airbnb"),
  };
}

export function createChannexController(db, services = {}) {
  const fetchImpl = services.fetch ?? fetch;
  const channex = services.channex ?? createChannexClient({ fetchImpl });
  const outbox = services.channexOutbox ?? createAriOutbox(db, channex, { services, ...services.channexOutboxOptions });

  const handle = (fn) => async (req, res, next) => {
    try {
      if (req.scope?.org_id == null) throw new InputError("Choose an organisation (X-Org-Id) first");
      return await fn(req, res);
    } catch (err) {
      if (err instanceof InputError) return res.status(err.status).json({ detail: err.message, ...err.extra });
      if (err instanceof ChannexError) return res.status(err.status).json({ detail: err.message, code: err.code, errors: err.details });
      return next(err);
    }
  };

  function requireConfigured() {
    if (!channex.configured) throw new InputError("Channex API key is not configured", 503);
  }

  /** The org's property, connected to channels (for live channel data). */
  async function connectedProperty(req, propertyId) {
    const property = await db.findDoc("properties", { id: Number(propertyId), org_id: req.scope.org_id });
    if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
    return property;
  }

  /** Throws 404 unless the channel resource belongs to one of this org's properties. */
  async function assertOwnChannexProperty(req, channexPropertyId) {
    const property = channexPropertyId ? await db.findDoc("properties", { channex_property_id: channexPropertyId }) : null;
    if (!property || property.org_id !== req.scope.org_id || property.status === "deleted") throw new InputError("Not found", 404);
    return property;
  }

  /** 402 unless the org has channel units for a property going on channels for the first time. */
  async function assertChannelUnits(req, property) {
    if (property.channex_property_id) return;
    try {
      // Hotel-track properties take one channel hotel; vacation rentals take a channel unit per unit.
      await assertWithinLimits(db, req.scope.org_id, channelNeedsFor(property, { connecting: true, units: await propertyUnits(db, property.id) }));
    } catch (err) {
      if (err.status === 402) throw new InputError(err.message, 402, { code: err.code ?? "channel_units" });
      throw err;
    }
  }

  async function channelUnitsSummary(orgId) {
    const e = await entitlement(db, orgId);
    return {
      used: e.usage.channel_units,
      limit: e.limits.max_channel_units,
      hotels_used: e.usage.channel_hotels,
      hotels_limit: e.limits.max_channel_hotels,
      over: e.channel_over_limit,
      trial: e.plan == null,
    };
  }

  const cleanText = (v, max = 2000) => {
    const t = String(v ?? "").trim();
    if (!t) throw new InputError("Write a message first");
    if (t.length > max) throw new InputError(`Keep it under ${max} characters`);
    return t;
  };

  return {
    getStatus: handle(async (_req, res) => {
      if (!channex.configured) {
        return res.json({ configured: false, connected: false, base_url: channex.baseUrl });
      }
      try {
        const whoami = await channex.whoami();
        const attrs = whoami?.data?.attributes ?? {};
        const org = whoami?.data?.relationships?.organization?.data?.attributes ?? {};
        return res.json({
          configured: true,
          connected: true,
          base_url: channex.baseUrl,
          user: { id: attrs.id ?? null, name: attrs.name ?? null, email: attrs.email ?? null },
          organization: { id: org.id ?? null, title: org.title ?? null, role: org.role ?? null },
        });
      } catch (err) {
        const status = err instanceof ChannexError ? err.status : 502;
        return res.status(status).json({ configured: true, connected: false, base_url: channex.baseUrl, detail: err.message });
      }
    }),

    syncProperty: handle(async (req, res) => {
      requireConfigured();
      const property = await db.findDoc("properties", { id: Number(req.params.propertyId), org_id: req.scope.org_id });
      if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
      await assertChannelUnits(req, property);

      const synced = await syncPropertyToChannex(db, channex, req.scope.org_id, property.id);
      const from = todayStr();
      const to = addDays(from, 365);
      for (const r of synced.rooms) {
        await outbox.enqueueAri({ orgId: req.scope.org_id, propertyId: property.id, roomId: r.room_id, from, to, kind: "both" });
      }
      const ari = req.body?.flush === false
        ? { flushed: 0, queued: synced.rooms.length, task_ids: [] }
        : await outbox.flushProperty(property.id, { force: true });
      return res.json({ ...synced, ari });
    }),

    /**
     * The Channel Manager "Sync" button: sends everything about one connected
     * property to Channex and pulls its new bookings. Each step runs even if an
     * earlier one failed, and reports on its own.
     */
    syncAll: handle(async (req, res) => {
      requireConfigured();
      const property = await connectedProperty(req, req.params.propertyId);
      if (property.status !== "activated") throw new InputError("Publish this property before syncing it");
      if (!property.channex_property_id) throw new InputError("Connect this property to a channel first", 409);
      const orgId = req.scope.org_id;
      const steps = [];
      const step = async (key, label, run) => {
        try {
          steps.push({ key, label, ok: true, ...((await run()) ?? {}) });
        } catch (err) {
          steps.push({ key, label, ok: false, error: err?.message || "Failed" });
        }
      };
      let rooms = [];
      await step("details", "Property, rooms and rate plans", async () => {
        const synced = await syncPropertyToChannex(db, channex, orgId, property.id);
        rooms = synced.rooms ?? [];
        return { rooms: rooms.length };
      });
      await step("ari", "Prices and availability (next 365 days)", async () => {
        if (!rooms.length) rooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived" && r.channex_room_type_id).map((r) => ({ room_id: r.id }));
        const from = todayStr();
        for (const r of rooms) await outbox.enqueueAri({ orgId, propertyId: property.id, roomId: r.room_id, from, to: addDays(from, 365), kind: "both" });
        const flushed = await outbox.flushProperty(property.id, { force: true });
        const failed = (await db.findDocs("channex_outbox", { property_id: property.id })).filter((j) => j.status === "failed").length;
        if (failed) throw new Error(`${failed} update${failed === 1 ? "" : "s"} failed. See Sync log.`);
        return { sent: flushed?.flushed ?? 0 };
      });
      await step("content", "Photos, amenities, policy and taxes", async () => {
        const fresh = await db.findDoc("properties", { id: property.id });
        const results = await pushContent(db, channex, fresh, CONTENT_SECTIONS);
        const bad = Object.entries(results).filter(([, r]) => !r.ok);
        if (bad.length) throw new Error(bad.map(([k, r]) => `${k}: ${r.error}`).join("; "));
        return {};
      });
      await step("bookings", "New bookings from channels", async () => {
        const r = await pullAndAckBookingRevisions(db, channex, services, { outbox, propertyId: property.channex_property_id });
        return { imported: r?.acked ?? 0 };
      });
      const at = nowIso();
      await db.updateDoc("properties", { id: property.id }, { channex_synced_at: at });
      return res.json({ ok: steps.every((x) => x.ok), synced_at: at, steps });
    }),

    listOutbox: handle(async (req, res) => {
      let jobs = await db.findDocs("channex_outbox", { org_id: req.scope.org_id });
      if (req.query.property_id) jobs = jobs.filter((j) => j.property_id === Number(req.query.property_id));
      if (req.query.status) jobs = jobs.filter((j) => j.status === req.query.status);
      jobs.sort((a, b) => b.id - a.id);
      return res.json(jobs.slice(0, 100));
    }),

    flushOutbox: handle(async (req, res) => {
      requireConfigured();
      if (req.body?.property_id) {
        const property = await db.findDoc("properties", { id: Number(req.body.property_id), org_id: req.scope.org_id });
        if (!property) throw new InputError("Property not found", 404);
        return res.json(await outbox.flushProperty(property.id, { force: true }));
      }
      const pending = await db.findDocs("channex_outbox", { org_id: req.scope.org_id, status: "pending" });
      const propIds = [...new Set(pending.map((j) => j.property_id))];
      const results = [];
      for (const pid of propIds) results.push({ property_id: pid, ...(await outbox.flushProperty(pid, { force: true })) });
      return res.json({ properties: results });
    }),

    pullBookings: handle(async (req, res) => {
      requireConfigured();
      let channexPropertyId;
      if (req.body?.property_id) {
        const property = await db.findDoc("properties", { id: Number(req.body.property_id), org_id: req.scope.org_id });
        if (!property) throw new InputError("Property not found", 404);
        if (!property.channex_property_id) throw new InputError("Property is not synced to Channex yet");
        channexPropertyId = property.channex_property_id;
      }
      const result = await pullAndAckBookingRevisions(db, channex, services, {
        outbox,
        propertyId: channexPropertyId,
        revisionId: req.body?.revision_id,
      });
      return res.json(result);
    }),

    // ── Channel Manager tabs ────────────────────────────────────────────────
    overview: handle(async (req, res) => {
      const orgId = req.scope.org_id;
      const properties = (await db.findDocs("properties", { org_id: orgId })).filter((p) => p.status !== "deleted");
      const since = addDays(todayStr(), -30);
      const bookings = (await db.findDocs("bookings", { org_id: orgId })).filter((b) => isOtaBooking(b) && (b.created_at || "").slice(0, 10) >= since);
      const byChannel = {};
      for (const b of bookings) {
        const key = b.channex_ota_name || b.source;
        byChannel[key] ??= { channel: key, bookings: 0, revenue: 0, cancelled: 0 };
        byChannel[key].bookings += 1;
        if (b.status === "cancelled") byChannel[key].cancelled += 1;
        else byChannel[key].revenue += Number(b.total) || 0;
      }
      const jobs = await db.findDocs("channex_outbox", { org_id: orgId });
      const alerts = (await db.findDocs("channex_alerts", { org_id: orgId })).filter((a) => a.status === "open");
      const conflicts = (await db.findDocs("sync_conflicts", { org_id: orgId })).filter((c) => c.status === "open");
      const feed = await db.findDoc("channex_state", { name: "booking_feed" });
      const lastSent = jobs.map((j) => j.sent_at).filter(Boolean).sort().at(-1) ?? null;
      return res.json({
        configured: channex.configured,
        properties: { total: properties.length, connected: properties.filter((p) => p.channex_property_id).length },
        bookings_30d: Object.values(byChannel).sort((a, b) => b.bookings - a.bookings),
        totals_30d: {
          bookings: bookings.length,
          revenue: bookings.filter((b) => b.status !== "cancelled").reduce((n, b) => n + (Number(b.total) || 0), 0),
        },
        sync: {
          pending: jobs.filter((j) => j.status === "pending" || j.status === "sending").length,
          failed: jobs.filter((j) => j.status === "failed").length,
          last_sent_at: lastSent,
          feed_polled_at: feed?.last_poll_at ?? null,
          feed_ok: feed?.ok ?? null,
          bookings_waiting: feed?.waiting ?? 0,
        },
        alerts: alerts.sort((a, b) => b.id - a.id).slice(0, 20),
        open_conflicts: conflicts.length,
        channel_units: await channelUnitsSummary(orgId),
      });
    }),

    listProperties: handle(async (req, res) => {
      const properties = (await db.findDocs("properties", { org_id: req.scope.org_id })).filter((p) => p.status !== "deleted");
      const out = [];
      for (const p of properties.sort((a, b) => a.id - b.id)) {
        const rooms = (await db.findDocs("rooms", { property_id: p.id })).filter((r) => r.status !== "archived");
        out.push({
          id: p.id,
          title: p.title || "Untitled property",
          status: p.status,
          city: p.address?.city ?? null,
          connected: Boolean(p.channex_property_id),
          synced_at: p.channex_synced_at ?? null,
          ...trackInfo(p),
          units: rooms.reduce((n, r) => n + (r.unitCount ?? 1), 0),
          channex_billing: p.channex_billing ?? null,
          rooms: rooms.length,
          rooms_synced: rooms.filter((r) => r.channex_room_type_id && r.channex_rate_plan_id).length,
        });
      }
      return res.json(out);
    }),

    listChannels: handle(async (req, res) => {
      const offered = OFFERED_CHANNELS.map((code) => ({ code, name: CHANNEL_NAMES[code] }));
      let property = null;
      if (req.query.property_id) {
        property = await db.findDoc("properties", { id: Number(req.query.property_id), org_id: req.scope.org_id });
        if (!property) throw new InputError("Property not found", 404);
      }
      if (!channex.configured) return res.json({ configured: false, channels: [], offered });
      const org = await db.findDoc("organizations", { id: req.scope.org_id });
      if (!org?.channex_group_id || (property && !property.channex_property_id)) return res.json({ configured: true, channels: [], offered });
      const query = { "pagination[limit]": 100, "filter[group_id]": org.channex_group_id };
      if (property) query["filter[property_id]"] = property.channex_property_id;
      const list = await channex.listChannels(query);
      // Which of this organisation's properties each channel sells.
      const ours = (await db.findDocs("properties", { org_id: req.scope.org_id })).filter((p) => p.channex_property_id && p.status !== "deleted");
      const channels = (Array.isArray(list?.data) ? list.data : []).map(publicChannel).map((c) => ({
        ...c,
        properties: ours.filter((p) => c.property_ids.includes(p.channex_property_id)).map((p) => ({ id: p.id, title: p.title || "Untitled property" })),
      }));
      return res.json({ configured: true, channels, offered });
    }),

    setChannelActive: (active) => handle(async (req, res) => {
      requireConfigured();
      const found = await channex.getChannel(req.params.channelId);
      const ch = publicChannel(found?.data);
      // Only channels on this organisation's own properties.
      const ours = (await db.findDocs("properties", { org_id: req.scope.org_id })).map((p) => p.channex_property_id).filter(Boolean);
      if (!ch.id || !ch.property_ids.some((id) => ours.includes(id))) throw new InputError("Channel not found", 404);
      if (active) await channex.activateChannel(ch.id);
      else await channex.deactivateChannel(ch.id);
      return res.json({ ...ch, active });
    }),

    connectSession: handle(async (req, res) => {
      requireConfigured();
      const property = await db.findDoc("properties", { id: Number(req.body?.property_id), org_id: req.scope.org_id });
      if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
      if (property.status !== "activated") throw new InputError("Publish the property before connecting channels");
      await assertChannelUnits(req, property);
      let synced = false;
      if (!property.channex_property_id) {
        const result = await syncPropertyToChannex(db, channex, req.scope.org_id, property.id);
        const from = todayStr();
        for (const r of result.rooms) {
          await outbox.enqueueAri({ orgId: req.scope.org_id, propertyId: property.id, roomId: r.room_id, from, to: addDays(from, 365), kind: "both" });
        }
        // Push the first year of availability and prices now so channels see
        // real values when the host maps them. A failure stays queued and retries.
        await outbox.flushProperty(property.id, { force: true }).catch(() => null);
        synced = true;
      }
      const fresh = await db.findDoc("properties", { id: property.id });
      const tokenRes = await channex.createOneTimeToken({
        propertyId: fresh.channex_property_id,
        groupId: fresh.channex_group_id,
        username: String(req.user.name || req.user.email || `user-${req.user.id}`).slice(0, 80),
      });
      const token = tokenRes?.data?.token;
      if (!token) throw new InputError("Could not open the channel screen. Try again.", 502);
      const screen = CHANNEX_SCREENS[req.body?.screen] ? req.body.screen : "channels";
      const params = new URLSearchParams({
        oauth_session_key: token,
        app_mode: "headless",
        redirect_to: CHANNEX_SCREENS[screen],
        property_id: fresh.channex_property_id,
        lng: "en",
      });
      if (screen === "channels") params.set("available_channels", OFFERED_CHANNELS.join(","));
      if (screen === "inventory") params.set("read_only_availability", "true");
      if (screen === "messages") params.set("hide_messages_attach_btn", "true");
      const appBase = channex.baseUrl.replace(/\/api\/v1$/, "");
      return res.json({ url: `${appBase}/auth/exchange?${params}`, expires_in: 900, screen, synced });
    }),

    mapping: handle(async (req, res) => {
      const property = await db.findDoc("properties", { id: Number(req.query.property_id), org_id: req.scope.org_id });
      if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
      const rooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived").sort((a, b) => a.id - b.id);
      let channels = [];
      let channelsError = null;
      if (channex.configured && property.channex_property_id) {
        try {
          const list = await channex.listChannels({ "filter[property_id]": property.channex_property_id, "pagination[limit]": 100 });
          channels = (Array.isArray(list?.data) ? list.data : []).map(publicChannel);
        } catch (err) {
          channelsError = err.message;
        }
      }
      return res.json({
        configured: channex.configured,
        property: { id: property.id, title: property.title, status: property.status, connected: Boolean(property.channex_property_id), synced_at: property.channex_synced_at ?? null },
        channels: channels.map(({ id, code, name, active }) => ({ id, code, name, active })),
        channels_error: channelsError,
        rooms: rooms.map((r) => ({
          id: r.id,
          name: r.name,
          units: r.unitCount ?? 1,
          synced: Boolean(r.channex_room_type_id && r.channex_rate_plan_id),
          synced_at: r.channex_synced_at ?? null,
          channels: channels.map((c) => ({
            channel_id: c.id,
            mapped: Boolean(r.channex_rate_plan_id && c.mapped_rate_plan_ids.includes(r.channex_rate_plan_id)),
          })),
        })),
      });
    }),

    // Rooms & rates: each room as channels receive it, with the next 30 days at a glance.
    // Full sync (500 days, all rooms, two calls). Allowed once a day.
    fullSync: handle(async (req, res) => {
      requireConfigured();
      const property = await connectedProperty(req, req.params.propertyId);
      if (!property.channex_property_id) throw new InputError("Connect this property to a channel first", 409);
      const last = property.channex_full_sync_at ? Date.parse(property.channex_full_sync_at) : 0;
      const next = last + 24 * 3600_000;
      if (next > Date.now()) {
        throw new InputError(`A full sync already ran in the last 24 hours. The next one is possible after ${new Date(next).toISOString().slice(0, 16).replace("T", " ")} UTC.`, 429, { next_allowed_at: new Date(next).toISOString() });
      }
      const result = await outbox.fullSyncProperty(property.id, { orgId: req.scope.org_id });
      const at = nowIso();
      await db.updateDoc("properties", { id: property.id }, { channex_full_sync_at: at, channex_full_sync_tasks: result.task_ids ?? [] });
      for (const j of await db.findDocs("channex_outbox", { property_id: property.id })) {
        if ((j.task_ids ?? []).some((t) => (result.task_ids ?? []).includes(t))) await db.updateDoc("channex_outbox", { id: j.id }, { full_sync: true });
      }
      return res.json({ ...result, full_sync_at: at });
    }),

    roomsRates: handle(async (req, res) => {
      const property = await db.findDoc("properties", { id: Number(req.query.property_id), org_id: req.scope.org_id });
      if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
      const rooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived").sort((a, b) => a.id - b.id);
      const from = todayStr();
      const to = addDays(from, 30);
      const jobs = await db.findDocs("channex_outbox", { property_id: property.id });
      const out = [];
      for (const room of rooms) {
        const snap = await roomNights(db, room, property, from, to);
        const prices = snap.map((n) => n.price).filter((p) => p > 0);
        const mine = jobs.filter((j) => j.room_id === room.id);
        const lastSent = mine.filter((j) => j.status === "sent").map((j) => j.sent_at).sort().at(-1) ?? null;
        out.push({
          id: room.id,
          name: room.name,
          units: room.unitCount ?? 1,
          max_guests: (room.maxAdults ?? 2) + (room.maxChildren ?? 0),
          base_price: roomBasePrice(room, property),
          rate_plan: `${room.name || "Standard"} - Standard`,
          synced: Boolean(room.channex_room_type_id && room.channex_rate_plan_id),
          last_sent_at: lastSent,
          pending: mine.filter((j) => ["pending", "sending"].includes(j.status)).length,
          failed: mine.filter((j) => j.status === "failed").length,
          next_30: {
            min_price: prices.length ? Math.min(...prices) : 0,
            max_price: prices.length ? Math.max(...prices) : 0,
            custom_price_nights: snap.filter((n) => n.custom_price).length,
            rule_nights: snap.filter((n) => n.custom_rules).length,
            stop_sell_nights: snap.filter((n) => n.stop_sell).length,
            blocked_nights: snap.filter((n) => n.blocked).length,
            sold_out_nights: snap.filter((n) => n.available === 0).length,
          },
        });
      }
      return res.json({
        configured: channex.configured,
        property: {
          id: property.id,
          title: property.title,
          status: property.status,
          currency: (property.currency || "INR").toUpperCase(),
          connected: Boolean(property.channex_property_id),
          full_sync_at: property.channex_full_sync_at ?? null,
          full_sync_tasks: property.channex_full_sync_tasks ?? [],
        },
        rooms: out,
      });
    }),

    // Send a room's next 365 days again (prices, availability and stay rules).
    resendRoom: handle(async (req, res) => {
      requireConfigured();
      const room = await db.findDoc("rooms", { id: Number(req.params.roomId) });
      const property = room ? await db.findDoc("properties", { id: room.property_id, org_id: req.scope.org_id }) : null;
      if (!room || !property) throw new InputError("Room not found", 404);
      if (!property.channex_property_id) throw new InputError("Connect this property to a channel first", 409);
      const from = todayStr();
      await outbox.enqueueAri({ orgId: req.scope.org_id, propertyId: property.id, roomId: room.id, from, to: addDays(from, 365), kind: "both" });
      const result = await outbox.flushProperty(property.id, { force: true });
      return res.json({ queued: true, ...result });
    }),

    // Inventory: what channels receive per night — availability, price and stay rules.
    inventory: handle(async (req, res) => {
      const property = await db.findDoc("properties", { id: Number(req.query.property_id), org_id: req.scope.org_id });
      if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
      const from = toDate(req.query.from) && req.query.from >= todayStr() ? req.query.from : todayStr();
      const days = Math.min(31, Math.max(1, Number(req.query.days) || 14));
      const to = addDays(from, days);
      const rooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived").sort((a, b) => a.id - b.id);
      // Channel-side availability rules (MAL = max availability, AVO = units held back) active per night.
      const WD = ["su", "mo", "tu", "we", "th", "fr", "sa"];
      const availRules = (await db.findDocs("channel_rules", { property_id: property.id })).filter(
        (r) => r.status !== "deleted" && (r.kind === "max_availability" || r.kind === "availability_offset"),
      );
      const ruleOn = (r, roomId, date) =>
        (!r.room_ids?.length || r.room_ids.includes(roomId)) &&
        date >= r.start_date &&
        (!r.end_date || date <= r.end_date) &&
        (!r.days?.length || r.days.includes(WD[new Date(`${date}T00:00:00Z`).getUTCDay()]));
      const out = [];
      for (const room of rooms) {
        const cells = (await roomNights(db, room, property, from, to)).map((n) => {
          const on = availRules.filter((r) => ruleOn(r, room.id, n.date));
          const mal = on.filter((r) => r.kind === "max_availability").map((r) => r.value);
          const avo = on.filter((r) => r.kind === "availability_offset").reduce((t, r) => t + (Number(r.value) || 0), 0);
          return {
            date: n.date,
            available: n.available,
            units: n.units,
            price: n.price,
            blocked: n.blocked,
            min_stay: n.min_stay,
            min_stay_arrival: n.min_stay,
            min_stay_through: n.min_stay_through ?? n.min_stay,
            max_stay: n.max_stay,
            stop_sell: n.stop_sell,
            closed_to_arrival: n.closed_to_arrival,
            closed_to_departure: n.closed_to_departure,
            availability_offset: avo,
            max_availability: mal.length ? Math.min(...mal) : null,
          };
        });
        // Every rate plan of the room with what it holds per night: the main plan
        // takes the day-by-day values; a derived plan follows it for what it
        // inherits; anything else uses the plan's own weekday defaults.
        const extra = (await db.findDocs("rate_plans", { room_id: room.id })).filter((p) => !p.deleted_at).sort((a, b) => a.id - b.id);
        const planCells = (p) =>
          cells.map((c) => {
            const r = planRestrictions(p.advanced ?? {});
            const d = mondayIndex(c.date);
            const inh = p.rate_mode === "derived" ? { rate: true, min_stay_arrival: true, min_stay_through: true, max_stay: true, closed_to_arrival: true, closed_to_departure: true, stop_sell: true, ...(p.inherit ?? {}) } : {};
            const pick = (k, own) => (inh[k] ? c[k] : own);
            return {
              date: c.date,
              price: inh.rate ? derivedRate(c.price, p.derived) : Number(p.default_rate) || 0,
              min_stay_arrival: pick("min_stay_arrival", r.min_stay_arrival),
              min_stay_through: pick("min_stay_through", r.min_stay_through),
              max_stay: pick("max_stay", r.max_stay),
              closed_to_arrival: pick("closed_to_arrival", r.closed_to_arrival[d]),
              closed_to_departure: pick("closed_to_departure", r.closed_to_departure[d]),
              stop_sell: pick("stop_sell", r.stop_sell[d]),
            };
          });
        const plans = [
          { id: `primary-${room.id}`, title: room.ratePlanTitle || `${room.name || "Standard"} - Standard`, is_primary: true, rate_mode: "manual", meal_label: MEAL_TYPES[room.mealType || "none"], channex_id: room.channex_rate_plan_id ?? null, cells },
          ...extra.map((p) => ({
            id: p.id,
            title: p.title,
            is_primary: false,
            rate_mode: p.rate_mode,
            parent_id: p.parent_id ?? null,
            meal_label: MEAL_TYPES[p.meal_type] ?? p.meal_type,
            channex_id: p.channex_rate_plan_id ?? null,
            cells: planCells(p),
          })),
        ];
        out.push({ id: room.id, name: room.name, units: room.unitCount ?? 1, synced: Boolean(room.channex_room_type_id && room.channex_rate_plan_id), cells, plans });
      }
      // Channels on this property and the rate plans each one sells (the Channels filter).
      let channels = [];
      if (property.channex_property_id && channex.configured) {
        try {
          const list = await channex.listChannels({ "pagination[limit]": 100, "filter[property_id]": property.channex_property_id });
          channels = (Array.isArray(list?.data) ? list.data : []).map(publicChannel);
        } catch {
          channels = [];
        }
      }
      for (const r of out) {
        for (const p of r.plans) {
          p.channel_ids = channels.filter((c) => p.channex_id && c.mapped_rate_plan_ids.includes(p.channex_id)).map((c) => c.id);
          delete p.channex_id;
        }
      }
      return res.json({
        configured: channex.configured,
        property: { id: property.id, title: property.title, currency: (property.currency || "INR").toUpperCase(), connected: Boolean(property.channex_property_id) },
        from,
        to,
        rooms: out,
        channels: channels.map((c) => ({ id: c.id, name: c.name, active: c.active })),
      });
    }),

    // ── Bookings: channel bookings with their change history ────────────────
    // Dashboard (was Overview): booking sources for a period + live feed events.
    dashboard: handle(async (req, res) => {
      const orgId = req.scope.org_id;
      const iso = /^\d{4}-\d{2}-\d{2}$/;
      const to = iso.test(String(req.query.to ?? "")) ? String(req.query.to) : todayStr();
      const from = iso.test(String(req.query.from ?? "")) ? String(req.query.from) : addDays(to, -30);
      if (from > to) throw new InputError("Start date must be before end date");
      const pid = req.query.property_id ? Number(req.query.property_id) : null;
      const props = (await db.findDocs("properties", { org_id: orgId })).filter((p) => p.status !== "deleted" && (pid == null || p.id === pid));
      const ids = new Set(props.map((p) => p.id));
      const title = new Map(props.map((p) => [p.id, p.title]));
      const all = (await db.findDocs("bookings", { org_id: orgId })).filter((b) => ids.has(b.property_id) && isOtaBooking(b));

      // Booking sources: channel bookings made in [from, to], cancelled ones left out.
      const made = all.filter((b) => b.status !== "cancelled" && (b.created_at || "").slice(0, 10) >= from && (b.created_at || "").slice(0, 10) <= to);
      const byChannel = {};
      for (const b of made) {
        const key = b.channex_ota_name || b.source || "Channel";
        byChannel[key] ??= { channel: key, bookings: 0, revenue: 0 };
        byChannel[key].bookings += 1;
        byChannel[key].revenue += Number(b.total) || 0;
      }
      const total = made.length;
      const sources = Object.values(byChannel)
        .map((c) => ({ ...c, revenue: Math.round(c.revenue * 100) / 100, share: total ? Math.round((c.bookings / total) * 100) / 100 : 0 }))
        .sort((a, b) => b.bookings - a.bookings || b.revenue - a.revenue);

      // Live feed: booking changes from channels (newest first) + channel events from Channex.
      const feed = [];
      for (const b of all) {
        for (const e of b.events ?? []) {
          if (!["imported", "modified", "cancelled"].includes(e.action)) continue;
          feed.push({
            id: `b${b.id}-${e.at}`,
            at: e.at,
            kind: e.action === "imported" ? "new_booking" : e.action === "modified" ? "modified_booking" : "cancelled_booking",
            channel: b.channex_ota_name || "Channel",
            property: title.get(b.property_id) ?? "",
            title: `${e.action === "imported" ? "New booking" : e.action === "modified" ? "Booking changed" : "Booking cancelled"} · ${b.guest?.name ?? "Guest"}`,
            detail: `${b.check_in} → ${b.check_out}${b.ota_reservation_code ? ` · ${b.ota_reservation_code}` : ""}`,
            booking_id: b.id,
          });
        }
      }
      if (channex.configured) {
        const labels = { reservation_request: "Booking request", inquiry: "Inquiry", alteration_request: "Change request", message: "New message", review: "New review" };
        for (const p of props.filter((x) => x.channex_property_id).slice(0, 10)) {
          try {
            const list = await channex.listLiveFeed({ "filter[property_id]": p.channex_property_id, "pagination[limit]": 20, "order[inserted_at]": "desc" });
            for (const ev of listOf(list)) {
              const a = ev?.attributes ?? {};
              if (!labels[a.event]) continue;
              const r = publicRequest(ev);
              feed.push({ id: `f${r.id}`, at: r.received_at, kind: a.event, channel: r.channel, property: p.title, title: `${labels[a.event]} · ${r.guest_name}`, detail: r.check_in ? `${r.check_in} → ${r.check_out}` : "" });
            }
          } catch {
            // Channex unreachable: the local booking events still show.
          }
        }
      }
      feed.sort((a, b) => String(b.at).localeCompare(String(a.at)));
      return res.json({
        configured: channex.configured,
        from,
        to,
        booking_sources: { total, revenue: Math.round(sources.reduce((n, c) => n + c.revenue, 0) * 100) / 100, channels: sources },
        live_feed: feed.slice(0, 30),
        properties: { total: props.length, connected: props.filter((p) => p.channex_property_id).length },
      });
    }),

    alertSettings: handle(async (req, res) => {
      return res.json(await channelAlertPrefs(db, req.scope.org_id));
    }),

    saveAlertSettings: handle(async (req, res) => {
      const b = req.body ?? {};
      const orgId = req.scope.org_id;
      let s = await db.findDoc("org_settings", { org_id: orgId });
      if (!s) s = await db.insertDoc("org_settings", { org_id: orgId, profile: {}, preferences: {}, notifications: {}, created_at: nowIso() });
      const n = { ...(s.notifications ?? {}) };
      n.events = { ...(n.events ?? {}) };
      n.channel = { ...(n.channel ?? {}) };
      if (b.digest_hour !== undefined) {
        const h = Number(b.digest_hour);
        if (!Number.isInteger(h) || h < 0 || h > 23) throw new InputError("Pick an hour between 0 and 23");
        n.channel.digest_hour = h;
      }
      if (typeof b.digest_skip_quiet === "boolean") n.channel.digest_skip_quiet = b.digest_skip_quiet;
      if (typeof b.owner_email === "boolean") n.owner_email = b.owner_email;
      const allowed = new Set(CHANNEL_ALERT_KINDS.map(([k]) => k));
      for (const [k, v] of Object.entries(b.kinds ?? {})) if (allowed.has(k) && typeof v === "boolean") n.events[k] = v;
      await db.updateDoc("org_settings", { id: s.id }, { notifications: n, updated_at: nowIso() });
      return res.json(await channelAlertPrefs(db, orgId));
    }),

    digestPreview: handle(async (req, res) => {
      return res.json(await buildChannelDigest(db, req.scope.org_id));
    }),

    analytics: handle(async (req, res) => {
      const orgId = req.scope.org_id;
      const iso = /^\d{4}-\d{2}-\d{2}$/;
      const to = iso.test(String(req.query.to ?? "")) ? String(req.query.to) : addDays(todayStr(), 1);
      const from = iso.test(String(req.query.from ?? "")) ? String(req.query.from) : addDays(to, -90);
      if (from >= to) throw new InputError("Start date must be before end date");
      if (Date.parse(to) - Date.parse(from) > 731 * 86400000) throw new InputError("Pick a range of two years or less");
      const pid = req.query.property_id ? Number(req.query.property_id) : null;
      const props = (await db.findDocs("properties", { org_id: orgId })).filter((p) => p.status !== "deleted" && (pid == null || p.id === pid));
      if (pid != null && !props.length) throw new InputError("Property not found", 404);
      const ids = new Set(props.map((p) => p.id));
      const rooms = [];
      for (const p of props) rooms.push(...(await db.findDocs("rooms", { property_id: p.id })));
      const bookings = (await db.findDocs("bookings", { org_id: orgId })).filter((b) => ids.has(b.property_id));
      return res.json({ configured: channex.configured, property_id: pid, ...computeChannelAnalytics(bookings, rooms, { from, to }) });
    }),

    channelBookings: handle(async (req, res) => {
      const orgId = req.scope.org_id;
      const pid = req.query.property_id ? Number(req.query.property_id) : null;
      const q = String(req.query.q ?? "").trim().toLowerCase();
      const status = String(req.query.status ?? "");
      const props = new Map((await db.findDocs("properties", { org_id: orgId })).map((p) => [p.id, p]));
      const rooms = new Map();
      for (const p of props.values()) for (const r of await db.findDocs("rooms", { property_id: p.id })) rooms.set(r.id, r);
      const all = (await db.findDocs("bookings", { org_id: orgId }))
        .filter((b) => b.channex_ota_name || b.channex_booking_id)
        .filter((b) => pid == null || b.property_id === pid)
        .filter((b) => !status || (status === "cancelled" ? b.status === "cancelled" : status === "upcoming" ? b.status !== "cancelled" && b.check_out >= todayStr() : status === "past" ? b.check_out < todayStr() : true))
        .filter((b) => !q || [b.code, b.ota_reservation_code, b.guest?.name, b.guest?.email].join(" ").toLowerCase().includes(q))
        .sort((a, b) => (b.check_in || "").localeCompare(a.check_in || "") || b.id - a.id);
      const items = all.slice(0, 200).map((b) => ({
        id: b.id,
        code: b.code,
        channel: b.channex_ota_name || "",
        ota_code: b.ota_reservation_code ?? null,
        status: b.status,
        guest_name: b.guest?.name ?? "",
        guests: (b.adults ?? 1) + (b.children ?? 0),
        property: props.get(b.property_id)?.title ?? "",
        room: rooms.get(b.room_id)?.name ?? "",
        check_in: b.check_in,
        check_out: b.check_out,
        total: b.total ?? 0,
        changes: (b.events ?? []).length,
        updated_at: b.updated_at,
        history: (b.events ?? []).slice(-20).reverse().map((e) => ({ at: e.at, by: String(e.by ?? "").replace(/\s*\(Channex\)/, ""), action: e.action, detail: e.detail ?? "" })),
      }));
      return res.json({ configured: channex.configured, total: all.length, bookings: items });
    }),

    // ── Airbnb booking requests, inquiries, alteration requests ─────────────
    listRequests: handle(async (req, res) => {
      if (!channex.configured) return res.json({ configured: false, requests: [] });
      const property = await connectedProperty(req, req.query.property_id);
      if (!property.channex_property_id) return res.json({ configured: true, connected: false, requests: [] });
      const out = [];
      for (const event of REQUEST_EVENTS) {
        const list = await channex.listLiveFeed({ "filter[event]": event, "filter[property_id]": property.channex_property_id, "pagination[limit]": 50 });
        out.push(...listOf(list).map(publicRequest));
      }
      const pending = out.filter((r) => !r.resolved).sort((a, b) => String(a.reply_by || a.received_at).localeCompare(String(b.reply_by || b.received_at)));
      const recent = out.filter((r) => r.resolved).sort((a, b) => String(b.received_at).localeCompare(String(a.received_at))).slice(0, 20);
      return res.json({ configured: true, connected: true, requests: pending, recent });
    }),

    resolveRequest: handle(async (req, res) => {
      requireConfigured();
      const ev = dataOf(await channex.getLiveFeedEvent(req.params.eventId));
      const a = ev?.attributes ?? {};
      await assertOwnChannexProperty(req, a.property_id);
      if (!REQUEST_EVENTS.includes(a.event)) throw new InputError("This item can't be answered here", 422);
      if (a.payload?.resolved) throw new InputError("This request was already answered", 409);
      const action = String(req.body?.action ?? "");
      let resolution;
      if (a.event === "reservation_request") {
        if (action === "accept") resolution = { accept: true };
        else if (action === "decline") {
          const reason = DECLINE_REASONS.includes(req.body?.reason) ? req.body.reason : "other";
          resolution = {
            accept: false,
            reason,
            decline_message_to_guest: cleanText(req.body?.message_to_guest, 1000),
            ...(req.body?.message_to_airbnb ? { decline_message_to_airbnb: String(req.body.message_to_airbnb).slice(0, 1000) } : {}),
          };
        }
      } else if (a.event === "inquiry") {
        if (action === "preapprove") resolution = { type: "preapproval", block_instant_booking: req.body?.block_instant_booking !== false };
        else if (action === "special_offer") {
          const price = Number(req.body?.total_price);
          if (!(price > 0)) throw new InputError("Enter the total price for the offer");
          resolution = { type: "special_offer", total_price: price };
        }
      } else if (a.event === "alteration_request" && ["accept", "decline"].includes(action)) {
        resolution = { accept: action };
      }
      if (!resolution) throw new InputError("Choose what to do with this request");
      const updated = dataOf(await channex.resolveLiveFeedEvent(req.params.eventId, resolution));
      // An accepted request arrives as a normal booking; pull it now rather than waiting.
      if (a.event === "reservation_request" && action === "accept") {
        await pullAndAckBookingRevisions(db, channex, services, { outbox, propertyId: a.property_id }).catch(() => null);
      }
      return res.json({ request: publicRequest(updated ?? ev) });
    }),

    // ── Messages ────────────────────────────────────────────────────────────
    listThreads: handle(async (req, res) => {
      if (!channex.configured) return res.json({ configured: false, threads: [] });
      const property = await connectedProperty(req, req.query.property_id);
      if (!property.channex_property_id) return res.json({ configured: true, connected: false, threads: [] });
      const page = Math.max(1, Number(req.query.page) || 1);
      const list = await channex.listMessageThreads({
        "filter[property_id]": property.channex_property_id,
        "order[last_message_received_at]": "desc",
        "pagination[page]": page,
        "pagination[limit]": 30,
      });
      const bookings = new Map((await db.findDocs("bookings", { property_id: property.id })).filter((b) => b.channex_booking_id).map((b) => [b.channex_booking_id, b]));
      return res.json({ configured: true, connected: true, page, total: list?.meta?.total ?? null, threads: listOf(list).map((t) => publicThread(t, bookings)) });
    }),

    threadMessages: handle(async (req, res) => {
      requireConfigured();
      const thread = dataOf(await channex.getMessageThread(req.params.threadId));
      const property = await assertOwnChannexProperty(req, relId(thread, "property"));
      const list = await channex.listThreadMessages(req.params.threadId, { "order[inserted_at]": "asc", "pagination[limit]": 100 });
      const origin = channex.baseUrl.replace(/\/api\/v1$/, "");
      const bookings = new Map((await db.findDocs("bookings", { property_id: property.id })).filter((b) => b.channex_booking_id).map((b) => [b.channex_booking_id, b]));
      return res.json({
        thread: publicThread(thread, bookings),
        messages: listOf(list).map((m) => {
          const a = m.attributes ?? {};
          return {
            id: m.id,
            text: a.message ?? "",
            sender: a.sender === "property" ? "host" : a.sender === "guest" ? "guest" : "system",
            at: a.inserted_at ?? null,
            attachments: (Array.isArray(a.attachments) ? a.attachments : []).map((u) => (String(u).startsWith("/") ? origin + u : String(u))),
          };
        }),
      });
    }),

    replyToThread: handle(async (req, res) => {
      requireConfigured();
      const text = cleanText(req.body?.text);
      const thread = dataOf(await channex.getMessageThread(req.params.threadId));
      await assertOwnChannexProperty(req, relId(thread, "property"));
      const sent = dataOf(await channex.sendThreadMessage(req.params.threadId, text));
      return res.json({ message: { id: sent?.id ?? null, text, sender: "host", at: sent?.attributes?.inserted_at ?? nowIso(), attachments: [] } });
    }),

    closeThread: handle(async (req, res) => {
      requireConfigured();
      const thread = dataOf(await channex.getMessageThread(req.params.threadId));
      await assertOwnChannexProperty(req, relId(thread, "property"));
      await channex.closeMessageThread(req.params.threadId);
      return res.json({ closed: true });
    }),

    // ── Reviews ─────────────────────────────────────────────────────────────
    listReviews: handle(async (req, res) => {
      if (!channex.configured) return res.json({ configured: false, reviews: [] });
      const property = await connectedProperty(req, req.query.property_id);
      if (!property.channex_property_id) return res.json({ configured: true, connected: false, reviews: [] });
      const list = await channex.listReviews({ "filter[property_id]": property.channex_property_id, "order[received_at]": "desc", "pagination[limit]": 50 });
      const reviews = listOf(list).map(publicReview);
      const scored = reviews.filter((r) => r.score != null);
      return res.json({
        configured: true,
        connected: true,
        total: list?.meta?.total ?? reviews.length,
        average: scored.length ? Math.round((scored.reduce((s, r) => s + r.score, 0) / scored.length) * 10) / 10 : null,
        unanswered: reviews.filter((r) => !r.replied).length,
        reviews,
      });
    }),

    replyToReview: handle(async (req, res) => {
      requireConfigured();
      const text = cleanText(req.body?.text, 1000);
      const review = dataOf(await channex.getReview(req.params.reviewId));
      await assertOwnChannexProperty(req, relId(review, "property") ?? review?.attributes?.property_id);
      const updated = dataOf(await channex.replyToReview(req.params.reviewId, text));
      return res.json({ review: publicReview(updated ?? { ...review, attributes: { ...review.attributes, reply: text, is_replied: true } }) });
    }),

    reviewGuest: handle(async (req, res) => {
      requireConfigured();
      const review = dataOf(await channex.getReview(req.params.reviewId));
      await assertOwnChannexProperty(req, relId(review, "property") ?? review?.attributes?.property_id);
      if (!String(review?.attributes?.ota ?? "").toLowerCase().includes("airbnb")) throw new InputError("Guest reviews are only for Airbnb stays", 422);
      const body = req.body ?? {};
      const scores = ["cleanliness", "communication", "respect_house_rules"].map((category) => {
        const rating = Number(body.scores?.[category]);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new InputError("Rate each category from 1 to 5 stars");
        return { category, rating };
      });
      await channex.sendGuestReview(req.params.reviewId, {
        scores,
        public_review: cleanText(body.public_review, 1000),
        ...(body.private_review ? { private_review: String(body.private_review).slice(0, 1000) } : {}),
        is_reviewee_recommended: body.recommend !== false,
      });
      return res.json({ sent: true });
    }),

    // ── Rules: per-channel prices, stricter stays, close-outs and caps ───────
    listRules: handle(async (req, res) => {
      const property = await connectedProperty(req, req.query.property_id);
      const rooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived").sort((a, b) => a.id - b.id);
      const rules = (await db.findDocs("channel_rules", { property_id: property.id })).sort((a, b) => a.id - b.id);
      let channels = [];
      if (channex.configured && property.channex_property_id) {
        const list = await channex.listChannels({ "pagination[limit]": 100, "filter[property_id]": property.channex_property_id });
        channels = (Array.isArray(list?.data) ? list.data : []).map(publicChannel).map((c) => ({ id: c.id, code: c.code, name: c.name, active: c.active }));
      }
      return res.json({
        configured: channex.configured,
        connected: Boolean(property.channex_property_id),
        channels,
        rooms: rooms.map((r) => ({ id: r.id, name: r.name, synced: Boolean(r.channex_room_type_id && r.channex_rate_plan_id) })),
        rules: rules.map((r) => publicRule(r, rooms)),
      });
    }),

    saveRule: handle(async (req, res) => {
      requireConfigured();
      const existing = req.params.ruleId ? await db.findDoc("channel_rules", { id: Number(req.params.ruleId), org_id: req.scope.org_id }) : null;
      if (req.params.ruleId && !existing) throw new InputError("Rule not found", 404);
      const property = await connectedProperty(req, existing?.property_id ?? req.body?.property_id);
      if (!property.channex_property_id) throw new InputError("Connect this property to a channel first", 409);
      const body = req.body ?? {};
      const clean = cleanRule(existing ? { ...body, kind: existing.kind } : body, existing ?? {});
      const allRooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived");
      const rawRooms = body.room_ids ?? existing?.room_ids ?? [];
      const roomIds = Array.isArray(rawRooms) ? rawRooms.map(Number) : [];
      if (roomIds.some((id) => !allRooms.some((r) => r.id === id))) throw new InputError("Pick rooms from this property");
      const channelId = String(body.channel_id ?? existing?.channel_id ?? "");
      const list = await channex.listChannels({ "pagination[limit]": 100, "filter[property_id]": property.channex_property_id });
      const channel = (Array.isArray(list?.data) ? list.data : []).map(publicChannel).find((c) => c.id === channelId);
      if (!channel) throw new InputError("Pick a connected channel");
      if (clean.kind === "channel_plan") {
        const dup = (await db.findDocs("channel_rules", { property_id: property.id, kind: "channel_plan" })).find((r) => r.channel_id === channel.id && r.id !== existing?.id);
        if (dup) throw new InputError(`${channel.name} already has a price rule. Edit that one instead.`, 409);
      }
      const now = nowIso();
      const fields = { ...clean, room_ids: clean.kind === "channel_plan" ? [] : roomIds, channel_id: channel.id, channel_code: channel.code, channel_name: channel.name, updated_at: now };
      let rule = existing
        ? await db.updateDoc("channel_rules", { id: existing.id }, fields)
        : await db.insertDoc("channel_rules", { org_id: req.scope.org_id, property_id: property.id, status: "pending", created_at: now, ...fields });
      const rooms = allRooms.filter((r) => !rule.room_ids?.length || rule.room_ids.includes(r.id));
      try {
        const pushed = await pushRule(channex, rule, property, rooms);
        rule = await db.updateDoc("channel_rules", { id: rule.id }, { ...pushed, status: "sent", error: null, sent_at: nowIso() });
      } catch (err) {
        rule = await db.updateDoc("channel_rules", { id: rule.id }, { status: "failed", error: String(err.message || err).slice(0, 300) });
      }
      return res.status(existing ? 200 : 201).json(publicRule(rule, allRooms));
    }),

    deleteRule: handle(async (req, res) => {
      const rule = await db.findDoc("channel_rules", { id: Number(req.params.ruleId), org_id: req.scope.org_id });
      if (!rule) throw new InputError("Rule not found", 404);
      if (channex.configured) await removeRule(channex, rule);
      await db.deleteDocs("channel_rules", { id: rule.id });
      return res.json({ deleted: true });
    }),

    // ── Content: what channels show on the listing ──────────────────────────
    content: handle(async (req, res) => {
      const property = await connectedProperty(req, req.query.property_id);
      const status = property.channex_content ?? {};
      let amenities = { matched: [], unmatched: property.amenities ?? [] };
      let facilitiesError = null;
      if (channex.configured) {
        try {
          amenities = matchAmenities(property.amenities, await facilityOptions(channex));
        } catch (err) {
          facilitiesError = err.message;
        }
      }
      return res.json({
        configured: channex.configured,
        connected: Boolean(property.channex_property_id),
        photos: { items: orderedPhotos(property), total: (property.photos ?? []).length, limit: PHOTO_LIMIT, status: status.photos ?? null },
        amenities: { ...amenities, error: facilitiesError, status: status.amenities ?? null },
        policy: { values: buildPolicy(property), status: status.policy ?? null },
        taxes: { items: (property.channel_taxes ?? []).map(({ channex_tax_id: _id, ...t }) => t), currency: (property.currency || "INR").toUpperCase(), status: status.taxes ?? null },
      });
    }),

    saveTaxes: handle(async (req, res) => {
      const property = await connectedProperty(req, req.body?.property_id);
      const prev = property.channel_taxes ?? [];
      const taxes = cleanTaxes(req.body?.taxes).map((t, i) => ({ ...t, channex_tax_id: prev[i]?.channex_tax_id ?? null }));
      const known = new Set([...(property.channex_tax_ids ?? []), ...prev.map((t) => t.channex_tax_id).filter(Boolean)]);
      await db.updateDoc("properties", { id: property.id }, { channel_taxes: taxes, channex_tax_ids: [...known] });
      return res.json({ taxes: taxes.map(({ channex_tax_id: _id, ...t }) => t) });
    }),

    pushContent: handle(async (req, res) => {
      requireConfigured();
      const property = await connectedProperty(req, req.body?.property_id);
      if (!property.channex_property_id) throw new InputError("Connect this property to a channel first", 409);
      const asked = Array.isArray(req.body?.sections) ? req.body.sections.filter((s) => CONTENT_SECTIONS.includes(s)) : CONTENT_SECTIONS;
      if (!asked.length) throw new InputError("Pick what to send");
      const results = await pushContent(db, channex, property, asked);
      return res.json({ results });
    }),

    // ── Reconciliation: do channels hold what Bleiben holds? ────────────────
    getReconcile: handle(async (req, res) => {
      const property = await connectedProperty(req, req.query.property_id);
      const doc = await db.findDoc("channex_reconcile", { property_id: property.id });
      return res.json({ configured: channex.configured, connected: Boolean(property.channex_property_id), result: publicReconcile(doc) });
    }),

    runReconcile: handle(async (req, res) => {
      requireConfigured();
      const property = await connectedProperty(req, req.body?.property_id);
      if (!property.channex_property_id) throw new InputError("Connect this property to a channel first", 409);
      const doc = await reconcileProperty(db, channex, property, { services });
      return res.json({ result: publicReconcile(doc) });
    }),

    fixReconcile: handle(async (req, res) => {
      requireConfigured();
      const property = await connectedProperty(req, req.body?.property_id);
      const doc = await db.findDoc("channex_reconcile", { property_id: property.id });
      const rooms = (doc?.rooms ?? []).filter((r) => r.mismatched_nights > 0);
      if (!rooms.length) throw new InputError("Nothing to fix. Run the check again first.", 409);
      for (const r of rooms) {
        await outbox.enqueueAri({ orgId: req.scope.org_id, propertyId: property.id, roomId: r.room_id, from: r.from, to: addDays(r.to, 1), kind: "both" });
      }
      const result = await outbox.flushProperty(property.id, { force: true });
      const fixedAt = nowIso();
      await db.updateDoc("channex_reconcile", { id: doc.id }, { fixed_at: fixedAt });
      for (const a of await db.findDocs("channex_alerts", { org_id: req.scope.org_id, key: `reconcile:${property.id}` })) {
        if (a.status === "open") await db.updateDoc("channex_alerts", { id: a.id }, { status: "resolved", resolved_at: fixedAt });
      }
      return res.json({ queued: rooms.length, fixed_at: fixedAt, ...result });
    }),

    syncLog: handle(async (req, res) => {
      const orgId = req.scope.org_id;
      const pid = req.query.property_id ? Number(req.query.property_id) : null;
      const props = new Map((await db.findDocs("properties", { org_id: orgId })).map((p) => [p.id, p]));
      const rooms = new Map();
      for (const p of props.values()) for (const r of await db.findDocs("rooms", { property_id: p.id })) rooms.set(r.id, r);
      const jobs = (await db.findDocs("channex_outbox", { org_id: orgId }))
        .filter((j) => pid == null || j.property_id === pid)
        .sort((a, b) => b.id - a.id)
        .slice(0, 100)
        .map((j) => ({
          id: j.id,
          property: props.get(j.property_id)?.title ?? "",
          room: rooms.get(j.room_id)?.name ?? "",
          kind: j.kind,
          from: j.from,
          to: j.to,
          status: j.status,
          attempts: j.attempts ?? 0,
          last_error: j.last_error ?? null,
          next_attempt_at: j.next_attempt_at ?? null,
          sent_at: j.sent_at ?? null,
          updated_at: j.updated_at,
          task_ids: j.task_ids ?? [],
          full_sync: Boolean(j.full_sync),
        }));
      const ours = new Set(
        [...props.values()].filter((p) => pid == null || p.id === pid).map((p) => p.channex_property_id).filter(Boolean),
      );
      const events = (await db.findDocs("channex_inbox", {}))
        .filter((e) => ours.has(e.channex_property_id))
        .sort((a, b) => b.id - a.id)
        .slice(0, 50)
        .map(({ id, event, status, error, received_at, processed_at }) => ({ id, event, status, error: error ?? null, received_at, processed_at: processed_at ?? null }));
      const alerts = (await db.findDocs("channex_alerts", { org_id: orgId }))
        .filter((a) => pid == null || a.property_id === pid)
        .sort((a, b) => b.id - a.id)
        .slice(0, 50);
      const feed = await db.findDoc("channex_state", { name: "booking_feed" });
      return res.json({ configured: channex.configured, jobs, events, alerts, feed: feed ?? null });
    }),

    retryJob: handle(async (req, res) => {
      requireConfigured();
      const job = await db.findDoc("channex_outbox", { id: Number(req.params.jobId), org_id: req.scope.org_id });
      if (!job) throw new InputError("Update not found", 404);
      return res.json(await outbox.retryJob(job.id));
    }),

    resolveAlert: handle(async (req, res) => {
      const alert = await db.findDoc("channex_alerts", { id: Number(req.params.alertId), org_id: req.scope.org_id });
      if (!alert) throw new InputError("Alert not found", 404);
      const updated = await db.updateDoc("channex_alerts", { id: alert.id }, {
        status: "resolved",
        resolved_at: nowIso(),
        resolved_by: req.user.name || req.user.email || `user ${req.user.id}`,
      });
      return res.json(updated);
    }),

    setupWebhook: handle(async (req, res) => {
      requireConfigured();
      const callbackUrl = String(req.body?.callback_url || `${config.apiBaseUrl}/api/public/webhooks/channex`).trim();
      let billingAccountId = req.body?.billing_account_id;
      if (!billingAccountId) {
        const whoami = await channex.whoami();
        billingAccountId = whoami?.data?.relationships?.organization?.data?.id;
      }
      if (!billingAccountId) throw new InputError("Could not determine Channex billing_account_id");

      const keyRes = await channex.createSigningKey({
        title: String(req.body?.title || "Bleiben Webhook Key").slice(0, 100),
        billing_account_id: billingAccountId,
      });
      const signingKeyId = keyRes?.data?.id ?? keyRes?.data?.attributes?.id;
      const secret = keyRes?.data?.attributes?.secret ?? null;
      const whRes = await channex.createWebhook({
        callback_url: callbackUrl,
        // All events: bookings plus sync errors, unmapped rooms, messages, Airbnb requests.
        event_mask: String(req.body?.event_mask || "*"),
        is_global: true,
        property_id: null,
        is_active: true,
        send_data: true,
        is_signed: Boolean(signingKeyId),
        ...(signingKeyId ? { signing_key_id: signingKeyId } : {}),
      });
      return res.status(201).json({
        webhook_id: whRes?.data?.id ?? whRes?.data?.attributes?.id ?? null,
        callback_url: callbackUrl,
        signing_key_id: signingKeyId,
        secret,
      });
    }),

    async receiveWebhook(req, res, next) {
      try {
        const secret = services.channexWebhookSecret ?? config.channex.webhookSecret;
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}), "utf8");
        // Unsigned webhooks are never accepted: without a secret anyone could
        // post fake bookings or cancellations.
        if (!secret) return res.status(401).json({ detail: "Channex webhook secret is not configured" });
        const timestamp = req.get("x-hmac-timestamp");
        const signatureHeader = req.get("x-hmac-signature-256");
        if (!verifyChannexHmac({ rawBody, timestamp, signatureHeader, secret })) {
          return res.status(401).json({ detail: "Invalid Channex signature" });
        }
        // Replay protection: a signed request is accepted once. Channex's own
        // retries carry a new timestamp and signature, so they still go through.
        if (!(await firstDelivery(db, timestamp, signatureHeader))) {
          return res.json({ ok: true, duplicate: true });
        }
        let payload;
        try {
          payload = JSON.parse(rawBody.toString("utf8") || "{}");
        } catch {
          return res.status(400).json({ detail: "Invalid JSON payload" });
        }
        // Save first, answer fast, then process. If processing fails, the
        // booking-feed poll (every minute) still imports the booking.
        const row = await db.insertDoc("channex_inbox", {
          event: String(payload?.event || "unknown").slice(0, 60),
          channex_property_id: payload?.property_id || payload?.payload?.property_id || null,
          payload,
          status: "received",
          received_at: nowIso(),
        });
        await setChannexState(db, "webhook", { last_received_at: row.received_at, last_event: row.event });
        try {
          const result = await handleChannexWebhookEvent(db, channex, services, payload, { outbox });
          await db.updateDoc("channex_inbox", { id: row.id }, { status: "processed", processed_at: nowIso(), payload: null });
          return res.json({ ok: true, ...result });
        } catch (err) {
          await db.updateDoc("channex_inbox", { id: row.id }, { status: "error", error: String(err?.message ?? err).slice(0, 300) });
          return res.json({ ok: true, queued: true });
        }
      } catch (err) {
        return next(err);
      }
    },
  };
}

