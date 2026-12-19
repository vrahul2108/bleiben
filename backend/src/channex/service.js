import { addDays, insertBooking, nowIso, occupies, roomNights, todayStr, withLocks } from "../bookings/core.js";
import { config } from "../config.js";
import { notify } from "../notify.js";
import { billingTrack, channexPropertyType, trackFromCategory } from "./tracks.js";
import {
  buildPropertyPayload,
  buildRatePlanPayload,
  buildRevisionGuest,
  buildRoomTypePayload,
  channexTimelineEvent,
  compressRanges,
  extractTaskIds,
  formatRate,
  mapOtaSource,
  parseRevisionAmount,
  recordChannexOverbooking,
} from "./model.js";

const DEFAULT_SYNC_DAYS = 365;
const ARI_MIN_INTERVAL_MS = 6_500;
/** A failed push is retried this many times (1, 2, 4 … 60 min apart), then marked `failed`. */
export const ARI_MAX_ATTEMPTS = 10;
/** A job stuck in `sending` longer than this (process died mid-push) is picked up again. */
const SENDING_STALE_MS = 5 * 60_000;

/** Minutes to wait before retry number `attempts` (1-based). */
export function retryDelayMinutes(attempts) {
  return Math.min(60, 2 ** Math.max(0, attempts - 1));
}

/**
 * Records a channel alert shown in Channel Manager (Overview + Sync log).
 * Deduplicated by `key` while the alert is still open.
 */
export async function recordChannexAlert(db, { orgId, propertyId = null, kind, title, body = "", key = null }) {
  if (orgId == null) return null;
  if (key) {
    const open = (await db.findDocs("channex_alerts", { org_id: orgId, key })).find((a) => a.status === "open");
    if (open) return open;
  }
  return db.insertDoc("channex_alerts", {
    org_id: orgId,
    property_id: propertyId,
    kind,
    title: String(title).slice(0, 200),
    body: String(body).slice(0, 500),
    key,
    status: "open",
    created_at: nowIso(),
  });
}

/** Records the alert; notifies only when it is newly opened (not on repeats). */
export async function raiseChannelAlert(db, services, alert, notifyKind) {
  if (alert.orgId == null) return null;
  let isNew = true;
  if (alert.key) {
    isNew = !(await db.findDocs("channex_alerts", { org_id: alert.orgId, key: alert.key })).some((a) => a.status === "open");
  }
  const doc = await recordChannexAlert(db, alert);
  if (isNew && notifyKind) {
    await notify(db, services, { orgId: alert.orgId, kind: notifyKind, guest: false, extra: { title: alert.title, body: alert.body ?? "", property_id: alert.propertyId ?? null } });
  }
  return doc;
}

/** Closes open alerts with this key (e.g. once a later update goes through). */
export async function resolveChannelAlert(db, orgId, key) {
  const at = nowIso();
  for (const a of await db.findDocs("channex_alerts", { org_id: orgId, key })) {
    if (a.status === "open") await db.updateDoc("channex_alerts", { id: a.id }, { status: "resolved", resolved_at: at, resolved_by: "auto" });
  }
}

/** Small key/value store for integration health (last feed poll, last webhook). */
export async function setChannexState(db, name, patch) {
  const existing = await db.findDoc("channex_state", { name });
  const doc = { ...patch, updated_at: nowIso() };
  return existing ? db.updateDoc("channex_state", { id: existing.id }, doc) : db.insertDoc("channex_state", { name, ...doc });
}

/** Ensures an organization has a Channex Group and returns its UUID. */
export async function ensureChannexGroup(db, channex, orgId) {
  const org = await db.findDoc("organizations", { id: orgId });
  if (!org) throw new Error(`Organization ${orgId} not found`);
  if (org.channex_group_id) return org.channex_group_id;
  const res = await channex.createGroup({ title: String(org.name || `Org ${org.id}`).slice(0, 255) });
  const groupId = res?.data?.id ?? res?.data?.attributes?.id;
  if (!groupId) throw new Error("Channex did not return a group id");
  await db.updateDoc("organizations", { id: org.id }, { channex_group_id: groupId, channex_synced_at: nowIso() });
  return groupId;
}

/**
 * Creates or updates a Bleiben property and all active rooms/rate plans
 * in Channex, persisting the returned Channex UUIDs on local docs.
 */
const ignore404 = (p) => Promise.resolve(p).catch((err) => {
  if (err?.status === 404) return null;
  throw err;
});

/** Deletes an archived room's rate plan and room type on Channex (rate plans first; Channex refuses otherwise). */
async function removeArchivedRoomType(channex, room) {
  if (room.channex_rate_plan_id) await ignore404(channex.deleteRatePlan(room.channex_rate_plan_id));
  await ignore404(channex.deleteRoomType(room.channex_room_type_id));
}

export async function syncPropertyToChannex(db, channex, orgId, propertyId) {
  const property = await db.findDoc("properties", { id: Number(propertyId), org_id: orgId });
  if (!property || property.status === "deleted") throw new Error("Property not found");

  const groupId = await ensureChannexGroup(db, channex, orgId);
  const propPayload = buildPropertyPayload(property, groupId);
  let channexPropertyId = property.channex_property_id || null;

  let propRes;
  if (channexPropertyId) {
    propRes = await channex.updateProperty(channexPropertyId, propPayload);
  } else {
    propRes = await channex.createProperty(propPayload);
    channexPropertyId = propRes?.data?.id ?? propRes?.data?.attributes?.id;
    if (!channexPropertyId) throw new Error("Channex did not return a property id");
  }
  // Which Channex billing track the property is on: what we sent, and what Channex reports back.
  const expectedTrack = billingTrack(property);
  const reportedTrack = trackFromCategory(propRes?.data?.attributes?.property_category);
  await db.updateDoc("properties", { id: property.id }, {
    channex_group_id: groupId,
    channex_property_id: channexPropertyId,
    channex_synced_at: nowIso(),
    channex_billing: {
      property_type: channexPropertyType(property),
      track: expectedTrack,
      reported_track: reportedTrack,
      mismatch: reportedTrack != null && reportedTrack !== expectedTrack,
      checked_at: nowIso(),
    },
  });
  if (reportedTrack != null && reportedTrack !== expectedTrack) {
    console.warn(`[channex-billing] property ${property.id}: sent ${expectedTrack}, Channex bills it as ${reportedTrack}`);
  }

  // Archived rooms: take their room types off Channex, or Channex keeps billing their units.
  for (const room of (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status === "archived" && r.channex_room_type_id)) {
    await removeArchivedRoomType(channex, room);
    await db.updateDoc("rooms", { id: room.id }, { channex_room_type_id: null, channex_rate_plan_id: null, channex_removed_at: nowIso() });
  }

  const rooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived");
  const syncedRooms = [];
  for (const room of rooms) {
    const rtPayload = buildRoomTypePayload(room, channexPropertyId);
    let channexRoomTypeId = room.channex_room_type_id || null;
    if (channexRoomTypeId) {
      await channex.updateRoomType(channexRoomTypeId, rtPayload);
    } else {
      const createdRt = await channex.createRoomType(rtPayload);
      channexRoomTypeId = createdRt?.data?.id ?? createdRt?.data?.attributes?.id;
      if (!channexRoomTypeId) throw new Error("Channex did not return a room_type id");
    }

    // The main plan's cancellation policy, once that policy is on Channex too.
    const policy = room.cancellationPolicyId ? await db.findDoc("cm_cancellation_policies", { id: Number(room.cancellationPolicyId) }) : null;
    const planOpts = { cancellationPolicyId: room.cancellationPolicyId != null ? policy?.channex_cancellation_policy_id ?? undefined : room.channex_rate_plan_id ? null : undefined };
    let channexRatePlanId = room.channex_rate_plan_id || null;
    if (channexRatePlanId) {
      await channex.updateRatePlan(channexRatePlanId, buildRatePlanPayload(room, property, channexPropertyId, channexRoomTypeId, { isUpdate: true, ...planOpts }));
    } else {
      const createdRp = await channex.createRatePlan(buildRatePlanPayload(room, property, channexPropertyId, channexRoomTypeId, { isUpdate: false, ...planOpts }));
      channexRatePlanId = createdRp?.data?.id ?? createdRp?.data?.attributes?.id;
      if (!channexRatePlanId) throw new Error("Channex did not return a rate_plan id");
    }

    await db.updateDoc("rooms", { id: room.id }, {
      channex_room_type_id: channexRoomTypeId,
      channex_rate_plan_id: channexRatePlanId,
      channex_synced_at: nowIso(),
    });
    syncedRooms.push({
      room_id: room.id,
      name: room.name,
      channex_room_type_id: channexRoomTypeId,
      channex_rate_plan_id: channexRatePlanId,
    });
  }

  return {
    property_id: property.id,
    channex_group_id: groupId,
    channex_property_id: channexPropertyId,
    rooms: syncedRooms,
  };
}

/**
 * Event-driven, coalescing ARI outbox queue.
 * Rapid mutations for the same room merge into one date window and flush
 * in a single batched `POST /availability` and/or `POST /restrictions` call.
 */
export const FULL_SYNC_DAYS = 500;

export function createAriOutbox(db, channex, {
  debounceMs = config.channex.ariDebounceMs,
  maxWaitMs = config.channex.ariMaxWaitMs,
  minIntervalMs = ARI_MIN_INTERVAL_MS,
  services = {},
} = {}) {
  const timers = new Map();
  const firstChangeAt = new Map();
  const inFlight = new Map();
  const lastPushAt = new Map();

  // Spacing between ARI calls of one kind per property (Channex allows 20 a
  // minute). Slots are reserved in the database so every API instance and
  // worker shares the same limit; the in-memory map is only a fallback for
  // a db without reserveSlot.
  async function pace(propertyId, kind) {
    if (minIntervalMs <= 0) return;
    const key = `${propertyId}:${kind}`;
    let sendAt;
    if (typeof db.reserveSlot === "function") {
      sendAt = await db.reserveSlot(key, minIntervalMs);
    } else {
      sendAt = Math.max((lastPushAt.get(key) || 0) + minIntervalMs, Date.now());
      lastPushAt.set(key, sendAt);
    }
    const wait = sendAt - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  function scheduleProperty(propertyId) {
    if (debounceMs < 0) return;
    const existing = timers.get(propertyId);
    if (existing) clearTimeout(existing);
    if (!firstChangeAt.has(propertyId)) firstChangeAt.set(propertyId, Date.now());
    const wait = Math.max(0, Math.min(debounceMs, firstChangeAt.get(propertyId) + maxWaitMs - Date.now()));
    const t = setTimeout(() => {
      timers.delete(propertyId);
      firstChangeAt.delete(propertyId);
      flushProperty(propertyId).catch((err) => console.error(`[channex-ari] property ${propertyId}:`, err.message));
    }, wait);
    if (typeof t.unref === "function") t.unref();
    timers.set(propertyId, t);
  }

  async function enqueueAri({ orgId, propertyId, roomId, from, to, kind = "both" }) {
    if (!channex?.configured || !roomId || !propertyId) return null;
    const room = await db.findDoc("rooms", { id: Number(roomId) });
    if (!room || room.status === "archived" || !room.channex_room_type_id) return null;
    const property = await db.findDoc("properties", { id: Number(propertyId) });
    if (!property || !property.channex_property_id) return null;

    const today = todayStr();
    const start = !from || from < today ? today : from;
    const end = !to || to <= start ? addDays(start, DEFAULT_SYNC_DAYS) : to;

    const existing = (await db.findDocs("channex_outbox", {
      property_id: property.id,
      room_id: room.id,
      status: "pending",
    }))[0];

    const now = nowIso();
    const job = existing
      ? await db.updateDoc("channex_outbox", { id: existing.id }, {
        from: existing.from < start ? existing.from : start,
        to: existing.to > end ? existing.to : end,
        kind: existing.kind === kind ? kind : "both",
        updated_at: now,
      })
      : await db.insertDoc("channex_outbox", {
        org_id: orgId ?? property.org_id ?? null,
        property_id: property.id,
        room_id: room.id,
        from: start,
        to: end,
        kind,
        status: "pending",
        attempts: 0,
        last_error: null,
        task_ids: [],
        created_at: now,
        updated_at: now,
      });

    scheduleProperty(property.id);
    return job;
  }

  /** Pending jobs that are due, plus `sending` jobs abandoned by a crashed push. */
  async function dueJobs(propertyId, { force = false } = {}) {
    const now = Date.now();
    const all = await db.findDocs("channex_outbox", propertyId == null ? {} : { property_id: Number(propertyId) });
    return all
      .filter((j) =>
        (j.status === "pending" && (force || !j.next_attempt_at || Date.parse(j.next_attempt_at) <= now)) ||
        (j.status === "sending" && Date.parse(j.sending_at || 0) < now - SENDING_STALE_MS))
      .sort((a, b) => a.id - b.id);
  }

  async function runFlushProperty(propertyId, { force = false } = {}) {
    if (!channex?.configured) return { flushed: 0, task_ids: [] };
    const jobs = await dueJobs(propertyId, { force });
    if (!jobs.length) return { flushed: 0, task_ids: [] };

    const property = await db.findDoc("properties", { id: Number(propertyId) });
    if (!property?.channex_property_id) return { flushed: 0, task_ids: [] };

    const today = todayStr();
    const availValues = [];
    const restrValues = [];
    const activeJobs = [];

    for (const job of jobs) {
      const room = await db.findDoc("rooms", { id: job.room_id });
      if (!room || room.status === "archived" || !room.channex_room_type_id) {
        await db.updateDoc("channex_outbox", { id: job.id }, { status: "skipped", updated_at: nowIso() });
        continue;
      }
      const from = job.from < today ? today : job.from;
      const to = job.to > from ? job.to : addDays(from, 1);
      const snap = await roomNights(db, room, property, from, to);

      if (job.kind === "availability" || job.kind === "both") {
        for (const r of compressRanges(snap, (n) => String(n.available))) {
          availValues.push({
            property_id: property.channex_property_id,
            room_type_id: room.channex_room_type_id,
            date_from: r.date_from,
            date_to: r.date_to,
            availability: r.sample.available,
          });
        }
      }

      if ((job.kind === "restrictions" || job.kind === "both") && room.channex_rate_plan_id) {
        // Price and stay rules go together; a night with no rules sends the
        // defaults so an earlier rule on the channel is cleared.
        const restrKey = (n) =>
          n.price > 0
            ? [formatRate(n.price), n.min_stay, n.min_stay_through, n.max_stay, n.stop_sell, n.closed_to_arrival, n.closed_to_departure].join("|")
            : null;
        for (const r of compressRanges(snap, restrKey)) {
          const n = r.sample;
          restrValues.push({
            property_id: property.channex_property_id,
            rate_plan_id: room.channex_rate_plan_id,
            date_from: r.date_from,
            date_to: r.date_to,
            rate: formatRate(n.price),
            min_stay_arrival: n.min_stay,
            min_stay_through: n.min_stay_through ?? n.min_stay,
            max_stay: n.max_stay,
            stop_sell: n.stop_sell,
            closed_to_arrival: n.closed_to_arrival,
            closed_to_departure: n.closed_to_departure,
          });
        }
      }
      activeJobs.push(job);
    }

    if (!activeJobs.length) return { flushed: 0, task_ids: [] };

    // Claim the jobs before calling Channex. A change that arrives during the
    // call finds no `pending` job for its room and queues a fresh one, so it
    // is pushed next round instead of being marked sent with stale values.
    const claimedAt = nowIso();
    for (const job of activeJobs) {
      await db.updateDoc("channex_outbox", { id: job.id }, { status: "sending", sending_at: claimedAt, updated_at: claimedAt });
    }

    const taskIds = [];
    try {
      if (availValues.length) {
        await pace(property.id, "availability");
        taskIds.push(...extractTaskIds(await channex.updateAvailability(availValues)));
      }
      if (restrValues.length) {
        await pace(property.id, "restrictions");
        taskIds.push(...extractTaskIds(await channex.updateRestrictions(restrValues)));
      }
      const at = nowIso();
      for (const job of activeJobs) {
        await db.updateDoc("channex_outbox", { id: job.id }, {
          status: "sent",
          attempts: (job.attempts ?? 0) + 1,
          last_error: null,
          task_ids: taskIds,
          sent_at: at,
          updated_at: at,
        });
      }
      await resolveChannelAlert(db, property.org_id, `sync_failed:${property.id}`);
      return { flushed: activeJobs.length, availability_ranges: availValues.length, restriction_ranges: restrValues.length, task_ids: taskIds };
    } catch (err) {
      const at = nowIso();
      const message = String(err?.message ?? err).slice(0, 300);
      for (const job of activeJobs) {
        const attempts = (job.attempts ?? 0) + 1;
        const giveUp = attempts >= ARI_MAX_ATTEMPTS;
        await db.updateDoc("channex_outbox", { id: job.id }, {
          status: giveUp ? "failed" : "pending",
          attempts,
          last_error: message,
          next_attempt_at: giveUp ? null : new Date(Date.now() + retryDelayMinutes(attempts) * 60_000).toISOString(),
          failed_at: giveUp ? at : null,
          updated_at: at,
        });
      }
      if (activeJobs.some((j) => (j.attempts ?? 0) + 1 >= ARI_MAX_ATTEMPTS)) {
        await raiseChannelAlert(db, services, {
          orgId: property.org_id,
          propertyId: property.id,
          kind: "sync_failed",
          title: `Updates to channels failed · ${property.title || "Property"}`,
          body: `Prices or availability didn't reach your channels after several tries (${message}). Retry from Channel Manager → Sync log.`,
          key: `sync_failed:${property.id}`,
        }, "channel_sync_failed").catch(() => null);
      }
      throw err;
    }
  }

  async function flushProperty(propertyId, options = {}) {
    const key = Number(propertyId);
    const pending = inFlight.get(key) || Promise.resolve();
    const run = pending.catch(() => {}).then(() => runFlushProperty(key, options));
    inFlight.set(key, run);
    try {
      return await run;
    } finally {
      if (inFlight.get(key) === run) inFlight.delete(key);
    }
  }

  async function flushAll() {
    const due = await dueJobs(null);
    const propIds = [...new Set(due.map((j) => j.property_id))];
    const results = [];
    for (const pid of propIds) {
      try {
        results.push({ property_id: pid, ...(await flushProperty(pid)) });
      } catch (err) {
        results.push({ property_id: pid, error: String(err?.message ?? err) });
      }
    }
    return results;
  }

  /** Puts a failed (or waiting) job back in the queue and pushes its property now. */
  async function retryJob(jobId) {
    const job = await db.findDoc("channex_outbox", { id: Number(jobId) });
    if (!job) return null;
    if (job.status === "sent" || job.status === "skipped") return { job, flushed: 0 };
    await db.updateDoc("channex_outbox", { id: job.id }, { status: "pending", next_attempt_at: null, failed_at: null, updated_at: nowIso() });
    const result = await flushProperty(job.property_id, { force: true });
    return { job: await db.findDoc("channex_outbox", { id: job.id }), ...result };
  }

  /**
   * Full sync: every room's next `days` nights of availability, prices and
   * stay rules in one availability call and one restrictions call.
   */
  async function fullSyncProperty(propertyId, { orgId, days = FULL_SYNC_DAYS } = {}) {
    const rooms = (await db.findDocs("rooms", { property_id: Number(propertyId) })).filter((r) => r.status !== "archived" && r.channex_room_type_id);
    const from = todayStr();
    for (const room of rooms) {
      await enqueueAri({ orgId, propertyId, roomId: room.id, from, to: addDays(from, days), kind: "both" });
    }
    const pending = timers.get(Number(propertyId)) ?? timers.get(propertyId);
    if (pending) clearTimeout(pending);
    timers.delete(propertyId);
    firstChangeAt.delete(propertyId);
    return { rooms: rooms.length, from, to: addDays(from, days - 1), ...(await flushProperty(propertyId, { force: true })) };
  }

  return { enqueueAri, flushProperty, flushAll, retryJob, fullSyncProperty };
}

/**
 * Applies a Channex Booking Revision (`new` | `modified` | `cancelled`) to Bleiben.
 * Returns `{ ok, ack }` so callers only ack revisions that were safely persisted.
 */
export async function processBookingRevision(db, services, revision, { outbox } = {}) {
  const attrs = revision?.attributes ?? revision ?? {};
  const revId = revision?.id ?? attrs.id;
  if (!revId || !attrs.property_id) return { ok: false, ack: false, reason: "invalid_revision" };

  const property = await db.findDoc("properties", { channex_property_id: attrs.property_id });
  if (!property || property.status === "deleted") {
    return { ok: false, ack: false, reason: "unknown_property", channex_property_id: attrs.property_id };
  }

  const orgRooms = (await db.findDocs("rooms", { property_id: property.id })).filter((r) => r.status !== "archived");
  const roomByChannexId = new Map(orgRooms.filter((r) => r.channex_room_type_id).map((r) => [r.channex_room_type_id, r]));
  const revRooms = Array.isArray(attrs.rooms) && attrs.rooms.length ? attrs.rooms : [{
    booking_room_id: null,
    room_type_id: null,
    checkin_date: attrs.arrival_date,
    checkout_date: attrs.departure_date,
    occupancy: attrs.occupancy,
    amount: attrs.amount,
    is_cancelled: attrs.status === "cancelled",
  }];

  const otaLabel = attrs.ota_name || "OTA";
  const source = mapOtaSource(attrs.ota_name);
  const uniqueId = attrs.unique_id || attrs.ota_reservation_code || attrs.booking_id || revId;
  const guest = buildRevisionGuest(attrs);

  const resolvedItems = [];
  const lockKeys = new Set();
  for (const rr of revRooms) {
    const mappedRoom = rr.room_type_id ? roomByChannexId.get(rr.room_type_id) : null;
    if (!mappedRoom && attrs.status !== "cancelled" && !rr.is_cancelled) {
      const alertKey = `unmapped:${revId}`;
      const already = (await db.findDocs("channex_alerts", { org_id: property.org_id, key: alertKey })).length > 0;
      await recordChannexAlert(db, {
        orgId: property.org_id,
        propertyId: property.id,
        kind: "unmapped_room",
        title: `${otaLabel} booking for a room that isn't mapped`,
        body: `Reservation ${attrs.ota_reservation_code || uniqueId} (${attrs.arrival_date} → ${attrs.departure_date}) is waiting. Map the room and it imports automatically.`,
        key: alertKey,
      });
      // Notify once per revision, not on every feed poll.
      if (!already) {
        await notify(db, services, {
          orgId: property.org_id,
          kind: "sync_error",
          guest: false,
          extra: {
            title: `Unmapped ${otaLabel} room`,
            body: `Reservation ${attrs.ota_reservation_code || uniqueId} references a room that isn't mapped yet.`,
          },
        });
      }
      return { ok: false, ack: false, reason: "unmapped_room", room_type_id: rr.room_type_id ?? null };
    }
    if (mappedRoom) lockKeys.add(`room:${mappedRoom.id}`);
    resolvedItems.push({ rr, mappedRoom });
  }

  const existingForUnique = (await db.findDocs("bookings", { org_id: property.org_id })).filter(
    (b) => b.channex_unique_id === uniqueId || (attrs.booking_id && b.channex_booking_id === attrs.booking_id),
  );
  for (const ex of existingForUnique) lockKeys.add(`room:${ex.room_id}`);

  const results = [];
  const ariUpdates = [];

  await withLocks([...lockKeys], async () => {
    for (let idx = 0; idx < resolvedItems.length; idx++) {
      const { rr, mappedRoom } = resolvedItems[idx];
      const bookingRoomId = rr.booking_room_id || null;
      const existing = existingForUnique.find((b) =>
        bookingRoomId ? b.channex_booking_room_id === bookingRoomId : existingForUnique.length === 1 || idx === 0,
      );

      if (existing && (existing.channex_last_revision_id === revId || (attrs.system_id && existing.channex_system_id === attrs.system_id))) {
        results.push({ action: "duplicate_skipped", booking_id: existing.id });
        continue;
      }

      const isCancelled = attrs.status === "cancelled" || rr.is_cancelled === true;
      if (isCancelled) {
        if (!existing) {
          results.push({ action: "cancel_no_local_booking" });
          continue;
        }
        if (occupies(existing)) {
          const now = nowIso();
          const updated = await db.updateDoc("bookings", { id: existing.id }, {
            status: "cancelled",
            cancel_reason: `Cancelled on ${otaLabel}`,
            cancelled_at: now,
            channex_last_revision_id: revId,
            channex_system_id: attrs.system_id ?? existing.channex_system_id ?? null,
            updated_at: now,
          }, { push: { events: channexTimelineEvent(otaLabel, "cancelled", `${attrs.ota_reservation_code || uniqueId}`) } });
          await notify(db, services, { orgId: property.org_id, kind: "booking_cancelled", booking: updated, guest: false });
          ariUpdates.push({ orgId: property.org_id, propertyId: property.id, roomId: existing.room_id, from: existing.check_in, to: existing.check_out, kind: "availability" });
          results.push({ action: "cancelled", booking_id: updated.id });
        } else {
          await db.updateDoc("bookings", { id: existing.id }, { channex_last_revision_id: revId, updated_at: nowIso() });
          results.push({ action: "already_cancelled", booking_id: existing.id });
        }
        continue;
      }

      const room = mappedRoom;
      const checkIn = rr.checkin_date || attrs.arrival_date;
      const checkOut = rr.checkout_date || attrs.departure_date;
      const occ = rr.occupancy ?? attrs.occupancy ?? {};
      const adults = Math.max(1, Number(occ.adults ?? 1));
      const children = Math.max(0, Number(occ.children ?? 0));
      const total = parseRevisionAmount(rr.amount ?? (resolvedItems.length === 1 ? attrs.amount : 0));
      // OTA commission for the whole booking, split across its rooms by amount.
      const bookingAmount = parseRevisionAmount(attrs.amount);
      const otaCommission = attrs.ota_commission == null ? null
        : Math.round(parseRevisionAmount(attrs.ota_commission) * (resolvedItems.length === 1 || !bookingAmount ? 1 : total / bookingAmount) * 100) / 100;
      const now = nowIso();

      const snap = await roomNights(db, room, property, checkIn, checkOut);
      const conflictDates = snap.filter((n) => {
        const selfCount = existing && occupies(existing) && existing.room_id === room.id && existing.check_in <= n.date && existing.check_out > n.date ? 1 : 0;
        return n.blocked || (n.units - n.booked + selfCount) < 1;
      }).map((n) => n.date);

      if (existing) {
        const oldRoomId = existing.room_id;
        const oldIn = existing.check_in;
        const oldOut = existing.check_out;
        const updated = await db.updateDoc("bookings", { id: existing.id }, {
          room_id: room.id,
          property_id: property.id,
          status: "confirmed",
          cancel_reason: null,
          source,
          check_in: checkIn,
          check_out: checkOut,
          guest,
          adults,
          children,
          total,
          notes: String(attrs.notes ?? existing.notes ?? "").slice(0, 1000),
          channex_booking_id: attrs.booking_id ?? existing.channex_booking_id ?? null,
          channex_unique_id: uniqueId,
          channex_booking_room_id: bookingRoomId,
          channex_last_revision_id: revId,
          channex_system_id: attrs.system_id ?? null,
          channex_ota_name: otaLabel,
          ota_reservation_code: attrs.ota_reservation_code ?? existing.ota_reservation_code ?? null,
          ota_commission: otaCommission,
          updated_at: now,
        }, { push: { events: channexTimelineEvent(otaLabel, "modified", `${checkIn} → ${checkOut}`) } });
        if (conflictDates.length) await recordChannexOverbooking(db, services, property, room, updated, conflictDates);
        if (oldRoomId !== room.id || oldIn !== checkIn || oldOut !== checkOut) {
          ariUpdates.push({ orgId: property.org_id, propertyId: property.id, roomId: oldRoomId, from: oldIn, to: oldOut, kind: "availability" });
          ariUpdates.push({ orgId: property.org_id, propertyId: property.id, roomId: room.id, from: checkIn, to: checkOut, kind: "availability" });
        }
        results.push({ action: "modified", booking_id: updated.id });
      } else {
        const created = await insertBooking(db, {
          org_id: property.org_id,
          property_id: property.id,
          room_id: room.id,
          status: "confirmed",
          source,
          imported: true,
          external_block: false,
          channex_booking_id: attrs.booking_id ?? null,
          channex_unique_id: uniqueId,
          channex_booking_room_id: bookingRoomId,
          channex_last_revision_id: revId,
          channex_system_id: attrs.system_id ?? null,
          channex_ota_name: otaLabel,
          ota_reservation_code: attrs.ota_reservation_code ?? null,
          ota_commission: otaCommission,
          check_in: checkIn,
          check_out: checkOut,
          guest,
          adults,
          children,
          quote: null,
          total,
          payments: [],
          paid: 0,
          notes: String(attrs.notes ?? "").slice(0, 1000),
          created_by: null,
          created_at: now,
          updated_at: now,
          events: [channexTimelineEvent(otaLabel, "imported", `${attrs.ota_reservation_code || uniqueId} · ${checkIn} → ${checkOut}`)],
        });
        if (conflictDates.length) await recordChannexOverbooking(db, services, property, room, created, conflictDates);
        await notify(db, services, { orgId: property.org_id, kind: "booking_confirmed", booking: created, guest: false });
        ariUpdates.push({ orgId: property.org_id, propertyId: property.id, roomId: room.id, from: checkIn, to: checkOut, kind: "availability" });
        results.push({ action: "created", booking_id: created.id });
      }
    }
  });

  for (const job of ariUpdates) await outbox?.enqueueAri(job);
  return { ok: true, ack: true, revision_id: revId, results };
}

/** Pulls unacknowledged revisions (or one revisionId) and acks each persisted item. */
export async function pullAndAckBookingRevisions(db, channex, services, { outbox, propertyId, revisionId } = {}) {
  const revisions = [];
  if (revisionId) {
    const res = await channex.getBookingRevision(revisionId);
    if (res?.data) revisions.push(res.data);
  } else {
    const query = { "order[inserted_at]": "asc", "pagination[limit]": 100 };
    if (propertyId) query["filter[property_id]"] = propertyId;
    const feed = await channex.getBookingRevisionsFeed(query);
    if (Array.isArray(feed?.data)) revisions.push(...feed.data);
  }

  const processed = [];
  for (const rev of revisions) {
    const outcome = await processBookingRevision(db, services, rev, { outbox });
    if (outcome.ack) {
      await channex.ackBookingRevision(outcome.revision_id);
      outcome.acked = true;
    } else {
      outcome.acked = false;
    }
    processed.push(outcome);
  }
  return { fetched: revisions.length, acked: processed.filter((p) => p.acked).length, revisions: processed };
}

/** Dispatches a verified Channex webhook event. */
export async function handleChannexWebhookEvent(db, channex, services, body, { outbox } = {}) {
  const event = String(body?.event || "");
  const payload = body?.payload ?? body ?? {};
  const bookingEvents = new Set(["booking", "booking_new", "booking_modification", "booking_cancellation"]);

  if (bookingEvents.has(event) || payload.booking_revision_id) {
    if (!channex?.configured) return { handled: false, reason: "channex_not_configured" };
    const result = await pullAndAckBookingRevisions(db, channex, services, {
      outbox,
      propertyId: body?.property_id || payload.property_id || undefined,
      revisionId: payload.booking_revision_id || null,
    });
    return { handled: true, event, ...result };
  }

  if (["sync_error", "sync_warning", "rate_error", "booking_unmapped_room", "booking_unmapped_rate", "non_acked_booking"].includes(event)) {
    const channexPropId = body?.property_id || payload.property_id;
    const property = channexPropId ? await db.findDoc("properties", { channex_property_id: channexPropId }) : null;
    const labels = {
      sync_error: "A channel rejected an update",
      sync_warning: "A channel reported a warning",
      rate_error: "A channel rejected a price",
      booking_unmapped_room: "Booking for an unmapped room",
      booking_unmapped_rate: "Booking for an unmapped rate",
      non_acked_booking: "A booking is waiting to be imported",
    };
    if (property) {
      await recordChannexAlert(db, {
        orgId: property.org_id,
        propertyId: property.id,
        kind: event,
        title: `${labels[event]} · ${property.title || "Property"}`,
        body: String(payload.error || payload.message || payload.booking_id || payload.ota_reservation_code || "").slice(0, 500),
        key: `${event}:${payload.booking_id || payload.id || body?.timestamp || nowIso()}`,
      });
      if (event === "non_acked_booking" && channex?.configured) {
        await pullAndAckBookingRevisions(db, channex, services, { outbox, propertyId: channexPropId }).catch(() => null);
      }
    }
    if (property && event !== "sync_warning") {
      await notify(db, services, {
        orgId: property.org_id,
        kind: "sync_error",
        guest: false,
        extra: {
          title: `Channel alert · ${property.title || "Property"}`,
          body: `${labels[event]}: ${payload.error || payload.message || payload.booking_id || "check the room matches in Channel Manager"}`,
        },
      });
    }
    return { handled: true, event, alerted: Boolean(property) };
  }

  // Airbnb requests, guest messages and reviews: tell the host; the data itself
  // is read live from the channel API when they open Channel Manager.
  const hostEvents = {
    reservation_request: { kind: "channel_request", title: "New booking request" },
    inquiry: { kind: "channel_request", title: "New inquiry" },
    alteration_request: { kind: "channel_request", title: "Guest asked to change a booking" },
    message: { kind: "channel_message", title: "New guest message" },
    review: { kind: "channel_review", title: "New guest review" },
  };
  if (hostEvents[event]) {
    const channexPropId = body?.property_id || payload.property_id;
    const property = channexPropId ? await db.findDoc("properties", { channex_property_id: channexPropId }) : null;
    if (!property) return { handled: true, event, ignored: true, reason: "unknown_property" };
    const { kind, title } = hostEvents[event];
    const d = payload.booking_details ?? payload.bms ?? {};
    const guestName = d.guest_name || [d.customer?.name, d.customer?.surname].filter(Boolean).join(" ") || payload.reviewer_name || "";
    const dates = d.checkin_date || d.arrival_date ? ` · ${d.checkin_date || d.arrival_date} → ${d.checkout_date || d.departure_date}` : "";
    const text =
      event === "message"
        ? String(payload.message ?? "").slice(0, 200)
        : event === "review"
          ? `${guestName || "A guest"} left a review${payload.overall_score != null ? ` (${payload.overall_score}/10)` : ""}`
          : `${guestName || "A guest"}${dates}`;
    if (event !== "message" || payload.sender === "guest") {
      await notify(db, services, { orgId: property.org_id, kind, guest: false, extra: { title: `${title} · ${property.title || "Property"}`, body: text } });
    }
    return { handled: true, event, notified: event !== "message" || payload.sender === "guest" };
  }

  return { handled: true, event, ignored: true };
}


/**
 * Backup for lost webhooks: pulls every unacknowledged booking revision from
 * the Channex feed (oldest first) and records the outcome for Sync log.
 */
export async function pollBookingFeed(db, channex, services, { outbox } = {}) {
  if (!channex?.configured) return { skipped: true };
  try {
    const result = await pullAndAckBookingRevisions(db, channex, services, { outbox });
    await setChannexState(db, "booking_feed", {
      last_poll_at: nowIso(),
      ok: true,
      last_error: null,
      fetched: result.fetched,
      acked: result.acked,
      waiting: result.fetched - result.acked,
    });
    return result;
  } catch (err) {
    await setChannexState(db, "booking_feed", { last_poll_at: nowIso(), ok: false, last_error: String(err?.message ?? err).slice(0, 300) });
    throw err;
  }
}
