// Channel Manager catalogue: properties, rooms (room types), rate plans,
// cancellation policies and tax sets — the Channex-style "Properties" and
// "Rooms & rates" screens. Bleiben's own data stays the source of truth;
// anything already connected to Channex is pushed there after each save.

import { InputError, addDays, nowIso, planRestrictions, roomBasePrice, todayStr } from "../bookings/core.js";
import { assertTrackChange, assertWithinLimits, channelNeedsFor } from "../billing/subscription.js";
import { ChannexError } from "./client.js";
import { channexRestrictions, formatRate } from "./model.js";
import { syncPropertyToChannex } from "./service.js";
import { CHANNEX_PROPERTY_TYPES, PROPERTY_TYPE_LABELS, TRACK_HOTEL, TRACK_LABELS, toChannexType, trackInfo, trackOfType } from "./tracks.js";

const idOf = (res) => res?.data?.id ?? res?.data?.attributes?.id ?? null;

export const MEAL_TYPES = {
  none: "Room only",
  breakfast: "Breakfast",
  half_board: "Half board",
  full_board: "Full board",
  all_inclusive: "All inclusive",
};
/** Types the host can pick on the Properties screen: exactly the ones Channex accepts (see tracks.js). */
export const PROPERTY_TYPES = CHANNEX_PROPERTY_TYPES;
export const MIN_STAY_TYPES = ["both", "arrival", "through"];
export const DERIVED_MODIFIERS = ["increase_by_percent", "decrease_by_percent", "increase_by_amount", "decrease_by_amount"];
const TAX_TYPES = ["tax", "fee", "city_tax"];
const TAX_LOGIC = ["percent", "per_room", "per_person", "per_night", "per_person_per_night", "per_booking"];
const PREPAYMENT = ["none", "first_night", "percent", "full"];
const CANCEL_TYPES = ["free", "deadline", "non_refundable"];
const PENALTY = ["first_night", "percent", "full"];
/** What a derived plan can take from the plan it follows (Channex "inherit_*" flags). */
export const INHERIT_KEYS = ["rate", "min_stay_arrival", "min_stay_through", "max_stay", "closed_to_arrival", "closed_to_departure", "stop_sell"];
const MAX_POLICIES = 10; // Channex allows 10 cancellation policies per property

/** Advanced settings as the screens show them: Channex's rate plan restrictions plus the fees. */
const publicAdvanced = (a) => ({ ...planRestrictions(a ?? {}), children_fee: Number(a?.children_fee ?? 0), infant_fee: Number(a?.infant_fee ?? 0) });
const allInherit = () => Object.fromEntries(INHERIT_KEYS.map((k) => [k, true]));

/** Price of a derived plan from its parent's price. */
export function derivedRate(parentRate, derived) {
  const base = Number(parentRate) || 0;
  const v = Number(derived?.value) || 0;
  const out = {
    increase_by_percent: base * (1 + v / 100),
    decrease_by_percent: base * (1 - v / 100),
    increase_by_amount: base + v,
    decrease_by_amount: base - v,
  }[derived?.modifier] ?? base;
  return Math.max(0, Math.round(out * 100) / 100);
}

/** Our policy in Channex's cancellation policy shape. */
export function channexPolicy(policy, channexPropertyId) {
  const body = {
    title: policy.title.slice(0, 255),
    property_id: channexPropertyId,
    currency: policy.currency,
    non_show_policy: "default",
  };
  if (policy.prepayment === "first_night") Object.assign(body, { guarantee_payment_policy: "nights_based", guarantee_payment_amount: "1" });
  else if (policy.prepayment === "percent") Object.assign(body, { guarantee_payment_policy: "percent_based", guarantee_payment_amount: String(policy.prepayment_percent) });
  else if (policy.prepayment === "full") Object.assign(body, { guarantee_payment_policy: "percent_based", guarantee_payment_amount: "100" });
  else Object.assign(body, { guarantee_payment_policy: "none", guarantee_payment_amount: null });
  body.cancellation_policy_logic = policy.cancellation_type;
  if (policy.cancellation_type === "deadline") Object.assign(body, { cancellation_policy_deadline_type: "days", cancellation_policy_deadline: policy.deadline_days });
  if (policy.cancellation_type !== "free") {
    if (policy.penalty === "first_night") Object.assign(body, { cancellation_policy_mode: "nights", cancellation_policy_penalty: "1" });
    else Object.assign(body, { cancellation_policy_mode: "percent", cancellation_policy_penalty: policy.penalty === "percent" ? String(policy.penalty_percent) : "100" });
  }
  return body;
}

const str = (v, max = 255) => String(v ?? "").trim().slice(0, max);
function int(v, label, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new InputError(`${label} must be a whole number between ${min} and ${max}`);
  return n;
}
function num(v, label, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new InputError(`${label} must be between ${min} and ${max}`);
  return Math.round(n * 100) / 100;
}
const pick = (v, list, label) => {
  if (!list.includes(v)) throw new InputError(`Choose a ${label}`);
  return v;
};
const currencyOf = (property) => (property.currency || "INR").toUpperCase();

export function createCatalogController(db, services = {}) {
  const channex = services.channex;
  const outbox = services.channexOutbox;

  const handle = (fn) => async (req, res, next) => {
    try {
      if (req.scope?.org_id == null) throw new InputError("Choose an organisation (X-Org-Id) first");
      return await fn(req, res);
    } catch (err) {
      if (err instanceof InputError) return res.status(err.status).json({ detail: err.message, ...err.extra });
      if (err instanceof ChannexError) return res.status(err.status).json({ detail: err.message, code: err.code, errors: err.details });
      if (err?.status === 402) return res.status(402).json({ code: err.code ?? "plan_limit", detail: err.message });
      return next(err);
    }
  };

  async function ownProperty(req, id) {
    const property = await db.findDoc("properties", { id: Number(id), org_id: req.scope.org_id });
    if (!property || property.status === "deleted") throw new InputError("Property not found", 404);
    return property;
  }
  async function ownRoom(req, id) {
    const room = await db.findDoc("rooms", { id: Number(id) });
    if (!room || room.status === "archived") throw new InputError("Room not found", 404);
    const property = await ownProperty(req, room.property_id);
    return { room, property };
  }
  const activeRooms = async (propertyId) => (await db.findDocs("rooms", { property_id: propertyId })).filter((r) => r.status !== "archived").sort((a, b) => a.id - b.id);

  /** Push a connected property (and its rooms/primary plans) to Channex; never blocks the save. */
  async function pushProperty(property, { ari = false } = {}) {
    if (!property.channex_property_id || !channex?.configured) return { pushed: false };
    try {
      for (const pol of await listPolicies(property.id)) if (!pol.channex_cancellation_policy_id) await pushPolicy(pol, property);
      const synced = await syncPropertyToChannex(db, channex, property.org_id, property.id);
      if (ari && outbox) {
        const from = todayStr();
        for (const r of synced.rooms) await outbox.enqueueAri({ orgId: property.org_id, propertyId: property.id, roomId: r.room_id, from, to: addDays(from, 365), kind: "both" });
      }
      return { pushed: true };
    } catch (err) {
      return { pushed: false, push_error: err.message };
    }
  }

  // ── Properties ─────────────────────────────────────────────────────────────
  function publicProperty(p, rooms) {
    const a = p.address ?? {};
    const prof = p.channel_profile ?? {};
    return {
      id: p.id,
      title: p.title || "Untitled property",
      status: p.status,
      currency: currencyOf(p),
      timezone: p.timezone || "Asia/Kolkata",
      // The host's own choice on this screen (null = follow the listing type); channex_property_type is what is sent.
      property_type: toChannexType(prof.property_type),
      ...trackInfo(p),
      email: prof.email ?? p.contact_email ?? null,
      phone: prof.phone ?? p.caretaker?.phone ?? null,
      website: prof.website ?? null,
      country: a.country ?? null,
      state: a.state ?? null,
      city: a.city ?? null,
      address: a.streetName ?? p.location ?? null,
      zip_code: a.postalCode ?? null,
      latitude: p.lat ?? p.latitude ?? null,
      longitude: p.lon ?? p.longitude ?? null,
      description: p.description ?? "",
      important_information: prof.important_information ?? "",
      settings: {
        allow_availability_autoupdate: prof.settings?.allow_availability_autoupdate ?? true,
        min_stay_type: prof.settings?.min_stay_type ?? "both",
        min_price: prof.settings?.min_price ?? null,
        max_price: prof.settings?.max_price ?? null,
      },
      photos: (p.photos ?? []).length,
      rooms: rooms.length,
      units: rooms.reduce((n, r) => n + (r.unitCount ?? 1), 0),
      connected: Boolean(p.channex_property_id),
      synced_at: p.channex_synced_at ?? null,
    };
  }

  function cleanPropertyBody(b, p) {
    const title = str(b.title);
    if (!title) throw new InputError("Enter the property title");
    const email = str(b.email, 120);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError("Enter a valid email");
    const phone = str(b.phone, 32);
    if (phone && !/^[+\d][\d\s-]{5,}$/.test(phone)) throw new InputError("Enter a valid phone number");
    const currency = str(b.currency || "INR", 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new InputError("Choose a currency");
    const lat = b.latitude === null || b.latitude === "" || b.latitude === undefined ? null : num(b.latitude, "Latitude", -90, 90);
    const lon = b.longitude === null || b.longitude === "" || b.longitude === undefined ? null : num(b.longitude, "Longitude", -180, 180);
    const s = b.settings ?? {};
    const minPrice = s.min_price === null || s.min_price === "" || s.min_price === undefined ? null : num(s.min_price, "Minimum price", 0, 10_000_000);
    const maxPrice = s.max_price === null || s.max_price === "" || s.max_price === undefined ? null : num(s.max_price, "Maximum price", 0, 10_000_000);
    if (minPrice != null && maxPrice != null && maxPrice < minPrice) throw new InputError("Maximum price must be above the minimum price");
    return {
      title,
      currency,
      timezone: str(b.timezone || "Asia/Kolkata", 64),
      description: str(b.description, 5000),
      ...(lat != null ? { lat } : {}),
      ...(lon != null ? { lon } : {}),
      address: {
        ...(p.address ?? {}),
        country: str(b.country, 80) || null,
        state: str(b.state, 100) || null,
        city: str(b.city, 100) || null,
        streetName: str(b.address, 255) || null,
        postalCode: str(b.zip_code, 32) || null,
      },
      channel_profile: {
        ...(p.channel_profile ?? {}),
        property_type: b.property_type ? pick(toChannexType(b.property_type) ?? b.property_type, PROPERTY_TYPES, "property type") : null,
        email: email || null,
        phone: phone || null,
        website: str(b.website, 255) || null,
        important_information: str(b.important_information, 5000),
        settings: {
          allow_availability_autoupdate: s.allow_availability_autoupdate !== false,
          min_stay_type: MIN_STAY_TYPES.includes(s.min_stay_type) ? s.min_stay_type : "both",
          min_price: minPrice,
          max_price: maxPrice,
        },
      },
    };
  }

  // ── Rate plans ─────────────────────────────────────────────────────────────
  /** The room's own (primary) plan always exists; extra plans live in `rate_plans`. */
  /** [propertyPlans]: the property's rate plans fetched once by the caller (saves a query per room). */
  async function plansFor(room, property, propertyPlans = null) {
    const mine = propertyPlans ? propertyPlans.filter((p) => p.room_id === room.id) : await db.findDocs("rate_plans", { room_id: room.id });
    const extra = mine.filter((p) => !p.deleted_at).sort((a, b) => a.id - b.id);
    const primary = {
      id: `primary-${room.id}`,
      room_id: room.id,
      is_primary: true,
      title: room.ratePlanTitle || `${room.name || "Standard"} - Standard`,
      rate_mode: "manual",
      parent_id: null,
      derived: null,
      currency: currencyOf(property),
      sell_mode: room.sellMode || "per_room",
      default_rate: roomBasePrice(room, property),
      meal_type: room.mealType || "none",
      cancellation_policy_id: room.cancellationPolicyId ?? null,
      tax_set_id: room.taxSetId ?? null,
      lock_editing: Boolean(room.lockRateEditing),
      advanced: publicAdvanced(room.rateAdvanced),
      inherit: null,
      synced: Boolean(room.channex_rate_plan_id),
    };
    return [primary, ...extra.map((p) => ({ ...publicPlan(p), synced: Boolean(p.channex_rate_plan_id) }))];
  }
  const publicPlan = (p) => ({
    id: p.id,
    room_id: p.room_id,
    is_primary: false,
    title: p.title,
    rate_mode: p.rate_mode,
    parent_id: p.parent_id ?? null,
    derived: p.derived ?? null,
    currency: p.currency,
    sell_mode: p.sell_mode,
    default_rate: p.default_rate,
    meal_type: p.meal_type,
    cancellation_policy_id: p.cancellation_policy_id ?? null,
    tax_set_id: p.tax_set_id ?? null,
    lock_editing: Boolean(p.lock_editing),
    advanced: publicAdvanced(p.advanced),
    inherit: p.rate_mode === "derived" ? { ...allInherit(), ...(p.inherit ?? {}) } : null,
  });

  const flags7 = (v, label) => {
    if (v === undefined || v === null) return Array(7).fill(false);
    if (!Array.isArray(v) || v.length !== 7) throw new InputError(`${label}: pick the days Monday to Sunday`);
    return v.map((x) => x === true);
  };

  /**
   * A rate plan from the form. Once a plan exists, its rate mode, the plan it
   * follows and its sell mode stay as they are (Channex can't change them).
   */
  function cleanPlan(b, { primary = false, existing = null } = {}) {
    const title = str(b.title);
    if (!title) throw new InputError("Enter the rate plan title");
    const rateMode = primary ? "manual" : existing ? existing.rate_mode : pick(b.rate_mode ?? "manual", ["manual", "derived"], "rate mode");
    const a = b.advanced ?? {};
    const minArrival = int(a.min_stay_arrival ?? a.min_stay ?? 1, "Min stay arrival", 1, 365);
    const out = {
      title,
      rate_mode: rateMode,
      sell_mode: existing ? existing.sell_mode ?? "per_room" : pick(b.sell_mode ?? "per_room", ["per_room", "per_person"], "sell mode"),
      default_rate: num(b.default_rate ?? 0, "Default rate", 0, 10_000_000),
      meal_type: Object.keys(MEAL_TYPES).includes(b.meal_type) ? b.meal_type : "none",
      cancellation_policy_id: b.cancellation_policy_id ? Number(b.cancellation_policy_id) : null,
      tax_set_id: b.tax_set_id ? Number(b.tax_set_id) : null,
      lock_editing: Boolean(b.lock_editing),
      advanced: {
        min_stay_arrival: minArrival,
        min_stay_through: int(a.min_stay_through ?? minArrival, "Min stay through", 1, 365),
        max_stay: a.max_stay === null || a.max_stay === "" || a.max_stay === undefined ? 0 : int(a.max_stay, "Max stay", 0, 365),
        closed_to_arrival: flags7(a.closed_to_arrival, "Closed to arrival"),
        closed_to_departure: flags7(a.closed_to_departure, "Closed to departure"),
        stop_sell: flags7(a.stop_sell, "Stop sell"),
        children_fee: num(a.children_fee ?? 0, "Children fee", 0, 1_000_000),
        infant_fee: num(a.infant_fee ?? 0, "Infant fee", 0, 1_000_000),
      },
    };
    if (out.advanced.max_stay > 0 && out.advanced.max_stay < Math.max(out.advanced.min_stay_arrival, out.advanced.min_stay_through)) {
      throw new InputError("Max stay must be at least the min stay");
    }
    if (rateMode === "derived") {
      const d = b.derived ?? {};
      out.parent_id = existing ? existing.parent_id : String(b.parent_id ?? "");
      if (!out.parent_id) throw new InputError("Choose the rate plan this one follows");
      out.derived = { modifier: pick(d.modifier ?? "increase_by_percent", DERIVED_MODIFIERS, "price change"), value: num(d.value ?? 0, "Price change", 0, 1_000_000) };
      if (out.derived.modifier.endsWith("percent") && out.derived.value > 100) throw new InputError("A percentage change can be 100 at most");
      const inh = b.inherit ?? {};
      out.inherit = Object.fromEntries(INHERIT_KEYS.map((k) => [k, inh[k] !== false]));
      if (!out.inherit.rate && !(out.default_rate > 0)) throw new InputError("Enter a default rate above 0, or follow the parent's rate");
    } else {
      if (!(out.default_rate > 0)) throw new InputError("Enter a default rate above 0");
      out.parent_id = null;
      out.derived = null;
      out.inherit = null;
    }
    return out;
  }

  /** Channex body for an extra (non-primary) plan. */
  function channexPlan(plan, room, property, parentChannexId, { isUpdate = false, policyChannexId } = {}) {
    const occ = Math.max(1, Number(room.maxAdults ?? 2));
    const body = {
      title: plan.title.slice(0, 255),
      meal_type: plan.meal_type,
      children_fee: formatRate(plan.advanced?.children_fee ?? 0),
      infant_fee: formatRate(plan.advanced?.infant_fee ?? 0),
      ...channexRestrictions(plan.advanced),
    };
    if (policyChannexId !== undefined) body.cancellation_policy_id = policyChannexId;
    if (plan.rate_mode === "derived") {
      const inherit = { ...allInherit(), ...(plan.inherit ?? {}) };
      const opt = inherit.rate ? { rate: [[plan.derived.modifier, String(plan.derived.value)]] } : undefined;
      Object.assign(body, {
        rate_mode: "derived",
        ...Object.fromEntries(INHERIT_KEYS.map((k) => [`inherit_${k}`, inherit[k]])),
        options: [{ occupancy: occ, is_primary: true, rate: inherit.rate ? 0 : formatRate(plan.default_rate), ...(opt ? { derived_option: opt } : {}) }],
      });
    } else {
      Object.assign(body, { rate_mode: "manual", options: [{ occupancy: occ, is_primary: true, rate: formatRate(plan.default_rate) }] });
    }
    if (!isUpdate) {
      Object.assign(body, {
        property_id: property.channex_property_id,
        room_type_id: room.channex_room_type_id,
        currency: currencyOf(property),
        sell_mode: plan.sell_mode,
        ...(plan.rate_mode === "derived" ? { parent_rate_plan_id: parentChannexId } : {}),
      });
    }
    return body;
  }

  async function parentChannexId(room, parentId) {
    if (!parentId) return null;
    if (String(parentId).startsWith("primary-")) {
      const r = await db.findDoc("rooms", { id: Number(String(parentId).slice(8)) });
      return r?.channex_rate_plan_id ?? null;
    }
    return (await db.findDoc("rate_plans", { id: Number(parentId) }))?.channex_rate_plan_id ?? null;
  }

  async function pushPlan(plan, room, property) {
    if (!property.channex_property_id || !room.channex_room_type_id || !channex?.configured) return { pushed: false };
    try {
      const parent = await parentChannexId(room, plan.parent_id);
      if (plan.rate_mode === "derived" && !parent) return { pushed: false, push_error: "The plan it follows isn't on the channels yet" };
      const policyChannexId = await policyOnChannex(plan.cancellation_policy_id, property, Boolean(plan.channex_rate_plan_id));
      if (plan.channex_rate_plan_id) {
        await channex.updateRatePlan(plan.channex_rate_plan_id, channexPlan(plan, room, property, parent, { isUpdate: true, policyChannexId }));
      } else {
        const id = idOf(await channex.createRatePlan(channexPlan(plan, room, property, parent, { policyChannexId })));
        if (id) await db.updateDoc("rate_plans", { id: plan.id }, { channex_rate_plan_id: id });
      }
      return { pushed: true };
    } catch (err) {
      return { pushed: false, push_error: err.message };
    }
  }

  // ── Rooms (room types) ─────────────────────────────────────────────────────
  function cleanRoomBody(b) {
    const title = str(b.title, 60);
    if (!title) throw new InputError("Enter the room title");
    const facilities = Array.isArray(b.facilities) ? b.facilities.map((f) => str(f, 80)).filter(Boolean).slice(0, 60) : [];
    const photos = Array.isArray(b.photos) ? b.photos.map((u) => str(u, 1000)).filter(Boolean) : [];
    if (photos.length > 10) throw new InputError("Up to 10 photos per room");
    return {
      name: title,
      roomType: b.room_kind === "dorm" ? "dorm_bed" : "room",
      unitCount: int(b.count_of_rooms, "Count of rooms", 1, 500),
      maxAdults: int(b.occ_adults, "Adult spaces", 1, 50),
      maxChildren: int(b.occ_children ?? 0, "Children spaces", 0, 50),
      maxInfants: int(b.occ_infants ?? 0, "Cot spaces", 0, 50),
      description: str(b.description, 2000),
      amenities: facilities,
      photos,
    };
  }

  async function publicRoomType(room, property, policies, taxSets, propertyPlans = null) {
    const plans = await plansFor(room, property, propertyPlans);
    const byId = new Map(plans.map((p) => [String(p.id), p]));
    const rateOf = (p, depth = 0) =>
      p.rate_mode === "derived" && p.inherit?.rate !== false && byId.has(String(p.parent_id)) && depth < 5 ? derivedRate(rateOf(byId.get(String(p.parent_id)), depth + 1), p.derived) : Number(p.default_rate) || 0;
    const policyName = new Map(policies.map((p) => [p.id, p.title]));
    const taxName = new Map(taxSets.map((t) => [t.id, t.title]));
    return {
      id: room.id,
      title: room.name,
      room_kind: room.roomType === "dorm_bed" ? "dorm" : "room",
      count_of_rooms: room.unitCount ?? 1,
      occ_adults: room.maxAdults ?? 2,
      occ_children: room.maxChildren ?? 0,
      occ_infants: room.maxInfants ?? 0,
      description: room.description ?? "",
      facilities: room.amenities ?? [],
      photos: room.photos ?? [],
      synced: Boolean(room.channex_room_type_id),
      rate_plans: plans.map((p) => ({
        ...p,
        effective_rate: rateOf(p),
        meal_label: MEAL_TYPES[p.meal_type] ?? p.meal_type,
        cancellation_policy: p.cancellation_policy_id ? policyName.get(p.cancellation_policy_id) ?? null : null,
        tax_set: p.tax_set_id ? taxName.get(p.tax_set_id) ?? null : null,
      })),
    };
  }

  // ── Policies & tax sets ────────────────────────────────────────────────────
  function cleanPolicy(b, property) {
    const title = str(b.title);
    if (!title) throw new InputError("Enter the policy title");
    const prepayment = pick(b.prepayment ?? "none", PREPAYMENT, "pre-payment");
    const type = pick(b.cancellation_type ?? "free", CANCEL_TYPES, "cancellation type");
    const out = {
      title,
      currency: str(b.currency || currencyOf(property), 3).toUpperCase(),
      rate_plan_ids: Array.isArray(b.rate_plan_ids) ? b.rate_plan_ids.map(String).slice(0, 100) : [],
      prepayment,
      prepayment_percent: prepayment === "percent" ? num(b.prepayment_percent, "Pre-payment percent", 1, 100) : null,
      cancellation_type: type,
      deadline_days: type === "deadline" ? int(b.deadline_days, "Days before arrival", 0, 365) : null,
      penalty: type === "free" ? null : pick(b.penalty ?? "first_night", PENALTY, "penalty"),
      penalty_percent: type !== "free" && b.penalty === "percent" ? num(b.penalty_percent, "Penalty percent", 1, 100) : null,
    };
    return out;
  }
  function cleanTaxSet(b, property) {
    const title = str(b.title);
    if (!title) throw new InputError("Enter the tax set title");
    const taxes = Array.isArray(b.taxes) ? b.taxes : [];
    if (taxes.length > 10) throw new InputError("Up to 10 taxes in a set");
    return {
      title,
      currency: str(b.currency || currencyOf(property), 3).toUpperCase(),
      rate_plan_ids: Array.isArray(b.rate_plan_ids) ? b.rate_plan_ids.map(String).slice(0, 100) : [],
      taxes: taxes.map((t, i) => {
        const tt = str(t?.title, 120);
        if (!tt) throw new InputError(`Name tax ${i + 1}`);
        const logic = TAX_LOGIC.includes(t.logic) ? t.logic : "percent";
        return {
          title: tt,
          type: TAX_TYPES.includes(t.type) ? t.type : "tax",
          logic,
          rate: num(t.rate, `Amount for ${tt}`, 0, logic === "percent" ? 100 : 10_000_000),
          is_inclusive: Boolean(t.is_inclusive),
          channex_tax_id: t.channex_tax_id ?? null,
        };
      }),
    };
  }

  async function channexPlanIds(ids) {
    const out = [];
    for (const id of ids) {
      if (String(id).startsWith("primary-")) {
        const r = await db.findDoc("rooms", { id: Number(String(id).slice(8)) });
        if (r?.channex_rate_plan_id) out.push(r.channex_rate_plan_id);
      } else {
        const p = await db.findDoc("rate_plans", { id: Number(id) });
        if (p?.channex_rate_plan_id) out.push(p.channex_rate_plan_id);
      }
    }
    return out;
  }

  async function pushTaxSet(set, property) {
    if (!property.channex_property_id || !channex?.configured) return { pushed: false };
    try {
      const taxes = [];
      for (const t of set.taxes) {
        const body = { title: t.title, type: t.type, logic: t.logic, rate: formatRate(t.rate), is_inclusive: t.is_inclusive, property_id: property.channex_property_id, ...(t.logic === "percent" ? {} : { currency: set.currency }) };
        const id = t.channex_tax_id ? (await channex.updateTax(t.channex_tax_id, body), t.channex_tax_id) : idOf(await channex.createTax(body));
        taxes.push({ ...t, channex_tax_id: id });
      }
      const body = {
        title: set.title,
        property_id: property.channex_property_id,
        currency: set.currency,
        taxes: taxes.map((t, i) => ({ id: t.channex_tax_id, level: taxes.length - 1 - i })),
        associated_rate_plan_ids: await channexPlanIds(set.rate_plan_ids),
      };
      let setId = set.channex_tax_set_id ?? null;
      if (setId) await channex.updateTaxSet(setId, body);
      else setId = idOf(await channex.createTaxSet(body));
      await db.updateDoc("cm_tax_sets", { id: set.id }, { taxes, channex_tax_set_id: setId });
      return { pushed: true };
    } catch (err) {
      return { pushed: false, push_error: err.message };
    }
  }

  /** Create or update the policy on Channex; remembers its Channex id. */
  async function pushPolicy(policy, property) {
    if (!property.channex_property_id || !channex?.configured) return { pushed: false };
    try {
      const body = channexPolicy(policy, property.channex_property_id);
      let id = policy.channex_cancellation_policy_id ?? null;
      if (id) await channex.updateCancellationPolicy(id, body);
      else {
        id = idOf(await channex.createCancellationPolicy(body));
        if (id) await db.updateDoc("cm_cancellation_policies", { id: policy.id }, { channex_cancellation_policy_id: id });
      }
      return { pushed: true, channex_id: id };
    } catch (err) {
      return { pushed: false, push_error: err.message };
    }
  }

  /** Channex id of a plan's policy (pushing the policy first if needed); null clears it on an existing plan. */
  async function policyOnChannex(policyId, property, isUpdate) {
    if (!policyId) return isUpdate ? null : undefined;
    const policy = await db.findDoc("cm_cancellation_policies", { id: Number(policyId), property_id: property.id });
    if (!policy) return isUpdate ? null : undefined;
    if (policy.channex_cancellation_policy_id) return policy.channex_cancellation_policy_id;
    const r = await pushPolicy(policy, property);
    return r.channex_id ?? undefined;
  }

  const listPolicies = (propertyId) => db.findDocs("cm_cancellation_policies", { property_id: propertyId });
  const listTaxSets = (propertyId) => db.findDocs("cm_tax_sets", { property_id: propertyId });

  /** Keep each plan's policy / tax set link in step with the policy's "associated rate plans". */
  async function linkPlans(field, docId, planIds, propertyId) {
    for (const room of await activeRooms(propertyId)) {
      const key = `primary-${room.id}`;
      const roomField = field === "cancellation_policy_id" ? "cancellationPolicyId" : "taxSetId";
      if (planIds.includes(key)) await db.updateDoc("rooms", { id: room.id }, { [roomField]: docId });
      else if (room[roomField] === docId) await db.updateDoc("rooms", { id: room.id }, { [roomField]: null });
      for (const p of await db.findDocs("rate_plans", { room_id: room.id })) {
        if (planIds.includes(String(p.id))) await db.updateDoc("rate_plans", { id: p.id }, { [field]: docId });
        else if (p[field] === docId) await db.updateDoc("rate_plans", { id: p.id }, { [field]: null });
      }
    }
  }

  return {
    // Properties tab
    listCatalogProperties: handle(async (req, res) => {
      const properties = (await db.findDocs("properties", { org_id: req.scope.org_id })).filter((p) => p.status !== "deleted").sort((a, b) => a.id - b.id);
      const out = await Promise.all(properties.map(async (p) => publicProperty(p, await activeRooms(p.id))));
      const types = PROPERTY_TYPES.map((value) => ({ value, label: PROPERTY_TYPE_LABELS[value] ?? value, track: trackOfType(value) }));
      // Hotel-track ($/property) first, then vacation-rental ($/unit).
      out.sort((a, b) => (a.billing_track === b.billing_track ? 0 : a.billing_track === TRACK_HOTEL ? -1 : 1));
      return res.json({ configured: Boolean(channex?.configured), property_types: PROPERTY_TYPES, property_type_options: types, track_labels: TRACK_LABELS, min_stay_types: MIN_STAY_TYPES, properties: out });
    }),

    saveCatalogProperty: handle(async (req, res) => {
      const property = await ownProperty(req, req.params.propertyId);
      const patch = cleanPropertyBody(req.body ?? {}, property);
      await assertTrackChange(db, req.scope.org_id, property, { ...property, ...patch });
      const updated = await db.updateDoc("properties", { id: property.id }, { ...patch, updated_at: nowIso() });
      const push = await pushProperty(updated);
      return res.json({ property: publicProperty(await db.findDoc("properties", { id: property.id }), await activeRooms(property.id)), ...push });
    }),

    // Rooms & rates tab
    listRoomTypes: handle(async (req, res) => {
      const property = await ownProperty(req, req.query.property_id);
      // Everything in parallel, rate plans in one query for all rooms.
      const [policies, taxSets, active, plans] = await Promise.all([listPolicies(property.id), listTaxSets(property.id), activeRooms(property.id), db.findDocs("rate_plans", { property_id: property.id })]);
      const rooms = await Promise.all(active.map((r) => publicRoomType(r, property, policies, taxSets, plans)));
      return res.json({
        configured: Boolean(channex?.configured),
        property: { id: property.id, title: property.title, currency: currencyOf(property), connected: Boolean(property.channex_property_id), full_sync_at: property.channex_full_sync_at ?? null },
        rooms,
        meal_types: Object.entries(MEAL_TYPES).map(([value, label]) => ({ value, label })),
        cancellation_policies: policies.map((p) => ({ id: p.id, title: p.title })),
        tax_sets: taxSets.map((t) => ({ id: t.id, title: t.title })),
      });
    }),

    createRoomType: handle(async (req, res) => {
      const property = await ownProperty(req, req.body?.property_id);
      const input = cleanRoomBody(req.body ?? {});
      if ((await activeRooms(property.id)).some((r) => r.name.toLowerCase() === input.name.toLowerCase())) throw new InputError(`A room called "${input.name}" already exists`, 409);
      await assertWithinLimits(db, req.scope.org_id, { addUnits: input.unitCount, ...channelNeedsFor(property, { addUnits: input.unitCount }) });
      const now = nowIso();
      const room = await db.insertDoc("rooms", { ...input, basePrice: null, extraGuestCharge: null, property_id: property.id, org_id: property.org_id ?? null, status: "active", created_at: now, updated_at: now });
      const push = await pushProperty(property, { ari: true });
      return res.status(201).json({ room: await publicRoomType(room, property, [], []), ...push });
    }),

    updateRoomType: handle(async (req, res) => {
      const { room, property } = await ownRoom(req, req.params.roomId);
      const input = cleanRoomBody(req.body ?? {});
      if ((await activeRooms(property.id)).some((r) => r.id !== room.id && r.name.toLowerCase() === input.name.toLowerCase())) throw new InputError(`A room called "${input.name}" already exists`, 409);
      if (input.unitCount > (room.unitCount ?? 1)) {
        const add = input.unitCount - (room.unitCount ?? 1);
        await assertWithinLimits(db, req.scope.org_id, { addUnits: add, ...channelNeedsFor(property, { addUnits: add }) });
      }
      const updated = await db.updateDoc("rooms", { id: room.id }, { ...input, updated_at: nowIso() });
      const push = await pushProperty(property, { ari: input.unitCount !== room.unitCount });
      const [policies, taxSets] = await Promise.all([listPolicies(property.id), listTaxSets(property.id)]);
      return res.json({ room: await publicRoomType(updated, property, policies, taxSets), ...push });
    }),

    removeRoomType: handle(async (req, res) => {
      const { room, property } = await ownRoom(req, req.params.roomId);
      if (property.status === "activated" && (await activeRooms(property.id)).length === 1) {
        throw new InputError("A live property needs at least one room. Add another room first.", 409);
      }
      await db.updateDoc("rooms", { id: room.id }, { status: "archived", updated_at: nowIso() });
      for (const p of await db.findDocs("rate_plans", { room_id: room.id })) {
        await db.updateDoc("rate_plans", { id: p.id }, { deleted_at: nowIso() });
        if (p.channex_rate_plan_id && channex?.configured) await channex.deleteRatePlan(p.channex_rate_plan_id).catch(() => {});
      }
      // The sync deletes the archived room's room type on Channex, so its units stop being billed.
      if (property.channex_property_id) await pushProperty(property);
      return res.status(204).end();
    }),

    createRatePlan: handle(async (req, res) => {
      const { room, property } = await ownRoom(req, req.body?.room_id);
      const input = cleanPlan(req.body ?? {});
      const plan = await db.insertDoc("rate_plans", { ...input, room_id: room.id, property_id: property.id, org_id: req.scope.org_id, currency: currencyOf(property), created_at: nowIso() });
      const push = await pushPlan(plan, room, property);
      return res.status(201).json({ rate_plan: publicPlan(await db.findDoc("rate_plans", { id: plan.id })), ...push });
    }),

    updateRatePlan: handle(async (req, res) => {
      const id = String(req.params.planId);
      if (id.startsWith("primary-")) {
        const { room, property } = await ownRoom(req, id.slice(8));
        const input = cleanPlan(req.body ?? {}, { primary: true, existing: { rate_mode: "manual", sell_mode: room.sellMode || "per_room" } });
        const restrictionsChanged = JSON.stringify(planRestrictions(room.rateAdvanced ?? {})) !== JSON.stringify(planRestrictions(input.advanced));
        await db.updateDoc("rooms", { id: room.id }, {
          ratePlanTitle: input.title,
          sellMode: input.sell_mode,
          basePrice: input.default_rate,
          mealType: input.meal_type,
          cancellationPolicyId: input.cancellation_policy_id,
          taxSetId: input.tax_set_id,
          lockRateEditing: input.lock_editing,
          rateAdvanced: input.advanced,
          updated_at: nowIso(),
        });
        const push = await pushProperty(property, { ari: input.default_rate !== roomBasePrice(room, property) || restrictionsChanged });
        return res.json({ ok: true, ...push });
      }
      const plan = await db.findDoc("rate_plans", { id: Number(id) });
      if (!plan || plan.deleted_at) throw new InputError("Rate plan not found", 404);
      const { room, property } = await ownRoom(req, plan.room_id);
      if (plan.lock_editing && req.body?.lock_editing !== false) throw new InputError("This rate plan is locked. Turn off \"Lock editing\" first.", 409);
      const input = cleanPlan(req.body ?? {}, { existing: plan });
      const updated = await db.updateDoc("rate_plans", { id: plan.id }, { ...input, updated_at: nowIso() });
      const push = await pushPlan(updated, room, property);
      return res.json({ rate_plan: publicPlan(updated), ...push });
    }),

    removeRatePlan: handle(async (req, res) => {
      const id = String(req.params.planId);
      if (id.startsWith("primary-")) throw new InputError("A room's main rate plan can't be removed. Remove the room instead.", 409);
      const plan = await db.findDoc("rate_plans", { id: Number(id) });
      if (!plan || plan.deleted_at) throw new InputError("Rate plan not found", 404);
      await ownRoom(req, plan.room_id);
      const children = (await db.findDocs("rate_plans", { parent_id: String(plan.id) })).filter((p) => !p.deleted_at);
      if (children.length) throw new InputError(`Other plans follow this one (${children.map((c) => c.title).join(", ")}). Remove them first.`, 409);
      await db.updateDoc("rate_plans", { id: plan.id }, { deleted_at: nowIso() });
      if (plan.channex_rate_plan_id && channex?.configured) await channex.deleteRatePlan(plan.channex_rate_plan_id).catch(() => {});
      return res.status(204).end();
    }),

    listPolicies: handle(async (req, res) => {
      const property = await ownProperty(req, req.query.property_id);
      return res.json({ cancellation_policies: await listPolicies(property.id), tax_sets: await listTaxSets(property.id) });
    }),

    savePolicy: handle(async (req, res) => {
      const property = await ownProperty(req, req.body?.property_id);
      const input = cleanPolicy(req.body ?? {}, property);
      let doc;
      if (req.params.policyId) {
        const existing = await db.findDoc("cm_cancellation_policies", { id: Number(req.params.policyId), property_id: property.id });
        if (!existing) throw new InputError("Policy not found", 404);
        doc = await db.updateDoc("cm_cancellation_policies", { id: existing.id }, { ...input, updated_at: nowIso() });
      } else {
        if ((await listPolicies(property.id)).length >= MAX_POLICIES) throw new InputError(`A property can have up to ${MAX_POLICIES} cancellation policies. Edit an existing one instead.`, 409);
        doc = await db.insertDoc("cm_cancellation_policies", { ...input, property_id: property.id, org_id: req.scope.org_id, created_at: nowIso() });
      }
      await linkPlans("cancellation_policy_id", doc.id, input.rate_plan_ids, property.id);
      const push = await pushPolicy(doc, property);
      if (push.pushed) {
        // Plans that use this policy now point at it on the channels too.
        await pushProperty(property);
        for (const room of await activeRooms(property.id)) {
          for (const p of await db.findDocs("rate_plans", { room_id: room.id })) {
            if (!p.deleted_at && p.cancellation_policy_id === doc.id) await pushPlan(p, room, property);
          }
        }
      }
      const { channex_id: _id, ...pushInfo } = push;
      return res.status(req.params.policyId ? 200 : 201).json({ cancellation_policy: await db.findDoc("cm_cancellation_policies", { id: doc.id }), ...pushInfo });
    }),

    saveTaxSet: handle(async (req, res) => {
      const property = await ownProperty(req, req.body?.property_id);
      const input = cleanTaxSet(req.body ?? {}, property);
      let doc;
      if (req.params.taxSetId) {
        const existing = await db.findDoc("cm_tax_sets", { id: Number(req.params.taxSetId), property_id: property.id });
        if (!existing) throw new InputError("Tax set not found", 404);
        doc = await db.updateDoc("cm_tax_sets", { id: existing.id }, { ...input, updated_at: nowIso() });
      } else {
        doc = await db.insertDoc("cm_tax_sets", { ...input, property_id: property.id, org_id: req.scope.org_id, created_at: nowIso() });
      }
      await linkPlans("tax_set_id", doc.id, input.rate_plan_ids, property.id);
      const push = await pushTaxSet(doc, property);
      return res.status(req.params.taxSetId ? 200 : 201).json({ tax_set: await db.findDoc("cm_tax_sets", { id: doc.id }), ...push });
    }),
  };
}
