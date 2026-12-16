import { addDays, nowIso, todayStr } from "../bookings/core.js";
import { TRACK_HOTEL, billingTrack } from "../channex/tracks.js";

/**
 * Subscription & Billing (MVP plan §2.11).
 *
 * PLACEHOLDER PRICES — set the real numbers here before launch.
 * Subscriptions are charged without GST: the price shown is the price paid.
 */
const ALL_FEATURES = ["dashboard", "calendar", "properties", "reservations", "booking_page", "channel_manager", "notifications", "expenses", "inbox", "team"];

/**
 * One plan, billed per unit. The monthly price is the base; yearly is
 * 12 × monthly minus a discount the platform admin sets (Admin → Pricing).
 * Starter/Growth are legacy: existing subscriptions keep them until they
 * renew, but they can't be bought any more.
 */
/**
 * Channel pricing follows Channex's two billing tracks (channex/tracks.js):
 *   channel_unit_price_month  — vacation-rental track, per connected unit (Channex: $0.50/unit)
 *   channel_hotel_price_month — hotel track, per connected property (Channex: $7/property)
 * The channex_* figures are what Channex charges Bleiben; the admin sets
 * them only to see the expected Channex bill and margin.
 */
export const PRICING_DEFAULTS = {
  unit_price_month: 349,
  channel_unit_price_month: 99,
  channel_hotel_price_month: 699,
  yearly_discount_percent: 17,
  channex_platform_fee_usd: 130,
  channex_hotel_cost_usd: 7,
  channex_unit_cost_usd: 0.5,
  usd_inr: 88,
  // Free trial a new host gets on sign-up. 0 = none: hosts pay before anything
  // beyond Properties unlocks; admins can still give one host a trial.
  new_host_trial_days: Number(process.env.NEW_HOST_TRIAL_DAYS ?? 0),
};
const PRICING = { ...PRICING_DEFAULTS };

export const PLANS = {
  /**
   * The subscription hosts buy: every listed property is paid for on its
   * Channex track — hotel-type properties per property, vacation rentals per
   * unit — at the prices the platform admin sets. Bought quantities live in
   * channel_hotels / channel_units.
   */
  listing: {
    id: "listing",
    name: "Bleiben",
    tagline: "Pay for what you list: hotels per property, rentals per unit",
    track_pricing: true,
    unit_price: { month: 0, year: 0 },
    max_properties: null,
    max_units: null,
    features: ALL_FEATURES,
  },
  standard: {
    id: "standard",
    name: "Bleiben (per unit)",
    legacy: true,
    tagline: "Everything Bleiben does, billed per unit",
    unit_price: { month: 349, year: 3476 },
    max_properties: null,
    max_units: null,
    features: ALL_FEATURES,
  },
  starter: {
    id: "starter",
    name: "Starter",
    legacy: true,
    tagline: "For a single homestay getting online",
    unit_price: { month: 249, year: 2490 },
    max_properties: 2,
    max_units: 10,
    features: ["dashboard", "calendar", "properties", "reservations", "booking_page", "channel_manager", "notifications"],
  },
  growth: {
    id: "growth",
    name: "Growth",
    legacy: true,
    tagline: "For hosts running several properties with a team",
    unit_price: { month: 349, year: 3490 },
    max_properties: null,
    max_units: null,
    features: ALL_FEATURES,
  },
};

/** Yearly price for a monthly price after the yearly discount (whole rupees). */
export function yearlyPrice(month, discountPercent = PRICING.yearly_discount_percent) {
  return Math.round(month * 12 * (1 - discountPercent / 100));
}

function applyPricing(p) {
  Object.assign(PRICING, p);
  PLANS.standard.unit_price = { month: PRICING.unit_price_month, year: yearlyPrice(PRICING.unit_price_month) };
  CHANNEL_UNIT_PRICE.month = PRICING.channel_unit_price_month;
  CHANNEL_UNIT_PRICE.year = yearlyPrice(PRICING.channel_unit_price_month);
  CHANNEL_HOTEL_PRICE.month = PRICING.channel_hotel_price_month;
  CHANNEL_HOTEL_PRICE.year = yearlyPrice(PRICING.channel_hotel_price_month);
}

export function currentPricing() {
  return { ...PRICING, unit_price: { ...PLANS.standard.unit_price }, channel_unit_price: { ...CHANNEL_UNIT_PRICE }, channel_hotel_price: { ...CHANNEL_HOTEL_PRICE } };
}

/** Reads the admin-set pricing (platform_settings "pricing") into the plan. */
export async function loadPricing(db) {
  const doc = await db.findDoc("platform_settings", { key: "pricing" });
  applyPricing({ ...PRICING_DEFAULTS, ...(doc?.value ?? {}) });
  return currentPricing();
}

/** Validates and saves new pricing (admin only). Applies to new purchases and renewals. */
export async function savePricing(db, body, by) {
  const num = (v, label, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw Object.assign(new Error(`${label} must be between ${min} and ${max}`), { status: 400 });
    return Math.round(n * 100) / 100;
  };
  const cur = await loadPricing(db);
  const value = {
    unit_price_month: num(body.unit_price_month ?? cur.unit_price_month, "Monthly price per unit", 1, 100000),
    channel_unit_price_month: num(body.channel_unit_price_month ?? cur.channel_unit_price_month, "Vacation-rental price per channel unit", 0, 100000),
    channel_hotel_price_month: num(body.channel_hotel_price_month ?? cur.channel_hotel_price_month, "Hotel price per channel property", 0, 1000000),
    yearly_discount_percent: num(body.yearly_discount_percent ?? cur.yearly_discount_percent, "Yearly discount", 0, 90),
    channex_platform_fee_usd: num(body.channex_platform_fee_usd ?? cur.channex_platform_fee_usd, "Channex platform fee", 0, 100000),
    channex_hotel_cost_usd: num(body.channex_hotel_cost_usd ?? cur.channex_hotel_cost_usd, "Channex cost per hotel property", 0, 1000),
    channex_unit_cost_usd: num(body.channex_unit_cost_usd ?? cur.channex_unit_cost_usd, "Channex cost per vacation-rental unit", 0, 1000),
    usd_inr: num(body.usd_inr ?? cur.usd_inr, "USD to INR rate", 1, 1000),
    new_host_trial_days: Math.round(num(body.new_host_trial_days ?? cur.new_host_trial_days, "Free trial for new hosts", 0, 365)),
  };
  const doc = await db.findDoc("platform_settings", { key: "pricing" });
  if (doc) await db.updateDoc("platform_settings", { id: doc.id }, { value, updated_at: nowIso(), updated_by: by ?? null });
  else await db.insertDoc("platform_settings", { key: "pricing", value, updated_at: nowIso(), updated_by: by ?? null });
  applyPricing(value);
  return currentPricing();
}

export const FEATURE_LABELS = {
  dashboard: "Dashboard",
  calendar: "Calendar & holds",
  properties: "Properties & rooms",
  reservations: "Reservations",
  booking_page: "Direct booking page",
  channel_manager: "iCal channel manager",
  notifications: "Email/SMS notifications",
  expenses: "Expenses & profit",
  inbox: "Guest inbox",
  team: "Team members beyond the owner",
};

/**
 * Channel units: room units of properties connected to OTA channels (Airbnb,
 * Booking.com, ...). The channel provider bills Bleiben per connected unit,
 * so they're an add-on bought with the plan. PLACEHOLDER PRICES.
 */
export const CHANNEL_UNIT_PRICE = { month: 99, year: yearlyPrice(99) };
/** Hotel-track properties are billed per property, not per unit. */
export const CHANNEL_HOTEL_PRICE = { month: 699, year: yearlyPrice(699) };
export const TRIAL_CHANNEL_UNITS = 5;
export const TRIAL_CHANNEL_HOTELS = 1;

export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;
/** No GST on Bleiben subscriptions (older invoices may still show it). */
export const GST_RATE = 0;
const TRIAL_LIMITS = { max_properties: null, max_units: 20 };

const day = (iso) => String(iso).slice(0, 10);

/** The org's subscription document, creating the 14-day trial on first use. */
export async function subscriptionDoc(db, orgId) {
  let sub = await db.findDoc("subscriptions", { org_id: orgId });
  if (!sub) {
    const org = await db.findDoc("organizations", { id: orgId });
    const start = day(org?.created_at ?? nowIso());
    const trialDays = Number((await loadPricing(db)).new_host_trial_days) || 0;
    sub = await db.insertDoc("subscriptions", {
      org_id: orgId,
      plan: null,
      interval: null,
      units: 0,
      status: trialDays > 0 ? "trialing" : "unpaid",
      trial_started_at: trialDays > 0 ? start : null,
      trial_ends_at: trialDays > 0 ? addDays(start, trialDays) : null,
      current_period_start: null,
      current_period_end: null,
      cancel_at_period_end: false,
      history: [trialDays > 0 ? { at: nowIso(), action: "trial_started", detail: `${trialDays}-day free trial` } : { at: nowIso(), action: "signed_up", detail: "Subscribe to unlock Bleiben beyond Properties" }],
      reminders: [],
      created_at: nowIso(),
    });
  }
  return sub;
}

/**
 * Live status from dates: unpaid | trialing | active | cancelling | grace | expired.
 * Without a plan the host is on a trial an admin (or the new-host setting)
 * gave them, or unpaid: only Properties and Billing are open until they pay.
 */
export function computeStatus(sub, today = todayStr()) {
  if (!sub.plan) {
    const end = sub.trial_ends_at;
    if (end && today < end) return { status: "trialing", ends: end };
    return { status: "unpaid", ends: null, reason: end ? "trial_ended" : "not_paid" };
  }
  const end = sub.current_period_end;
  if (today < end) return { status: sub.cancel_at_period_end ? "cancelling" : "active", ends: end };
  if (sub.cancel_at_period_end) return { status: "expired", ends: null, reason: "cancelled" };
  const grace = addDays(end, GRACE_DAYS);
  return today < grace ? { status: "grace", ends: grace, reason: "payment_due" } : { status: "expired", ends: null, reason: "payment_due" };
}

/** Active room units of one property. */
export async function propertyUnits(db, propertyId) {
  let units = 0;
  for (const r of await db.findDocs("rooms", { property_id: propertyId })) if (r.status !== "archived") units += r.unitCount ?? 1;
  return units;
}

/**
 * What the org uses. On channels, hotel-track properties count once each
 * (channel_hotels) and vacation-rental properties count their units
 * (channel_units), matching how Channex bills Bleiben.
 */
async function usage(db, orgId) {
  const props = (await db.findDocs("properties", { org_id: orgId })).filter((p) => p.status !== "deleted");
  let units = 0;
  let channelUnits = 0;
  let channelHotels = 0;
  let channelHotelUnits = 0;
  let channelProperties = 0;
  let hotelProperties = 0;
  let rentalUnits = 0;
  let rentalProperties = 0;
  const listed = [];
  // Every property's rooms in one query (was one query per property).
  const unitsOf = new Map();
  if (props.length) {
    for (const r of await db.findDocs("rooms", { property_id: { $in: props.map((p) => p.id) } })) {
      if (r.status !== "archived") unitsOf.set(r.property_id, (unitsOf.get(r.property_id) ?? 0) + (r.unitCount ?? 1));
    }
  }
  for (const p of props) {
    const n = unitsOf.get(p.id) ?? 0;
    units += n;
    const track = billingTrack(p);
    // Charged once it has rooms: an empty draft isn't a listing yet.
    if (n > 0) {
      if (track === TRACK_HOTEL) hotelProperties += 1;
      else {
        rentalProperties += 1;
        rentalUnits += n;
      }
      listed.push({ id: p.id, title: p.title || "Untitled property", status: p.status, track, units: n });
    }
    if (!p.channex_property_id) continue;
    channelProperties += 1;
    if (billingTrack(p) === TRACK_HOTEL) {
      channelHotels += 1;
      channelHotelUnits += n;
    } else {
      channelUnits += n;
    }
  }
  return {
    properties: props.length,
    units,
    channel_units: channelUnits,
    channel_hotels: channelHotels,
    channel_hotel_units: channelHotelUnits,
    channel_properties: channelProperties,
    // Every listed property, on its track: what the subscription charges for.
    hotel_properties: hotelProperties,
    rental_properties: rentalProperties,
    rental_units: rentalUnits,
    listed,
  };
}

/**
 * Channel capacity a change to `property` needs: a hotel-track property
 * takes one channel hotel when it connects; a vacation-rental property takes
 * a channel unit per unit. `addUnits` is the units being added to a
 * property that's already connected (hotel track: free).
 */
export function channelNeedsFor(property, { connecting = false, units = 0, addUnits = 0 } = {}) {
  const hotel = billingTrack(property) === TRACK_HOTEL;
  if (connecting) return hotel ? { addChannelHotels: 1 } : { addChannelUnits: Math.max(1, units) };
  if (!property?.channex_property_id || hotel) return {};
  return addUnits > 0 ? { addChannelUnits: addUnits } : {};
}

/**
 * 402 when a connected property changing type moves to a track the plan
 * doesn't cover (e.g. a villa renamed to a boutique hotel needs a channel hotel).
 */
export async function assertTrackChange(db, orgId, before, after) {
  if (!before?.channex_property_id || orgId == null) return;
  const from = billingTrack(before);
  const to = billingTrack(after);
  if (from === to) return;
  const needs = channelNeedsFor({ ...after, channex_property_id: null }, { connecting: true, units: await propertyUnits(db, before.id) });
  // Usage still counts the property on its old track, so take that out first.
  const e = await entitlement(db, orgId);
  const freed = from === TRACK_HOTEL ? { hotels: 1, units: 0 } : { hotels: 0, units: await propertyUnits(db, before.id) };
  const { max_channel_units: mc, max_channel_hotels: mh } = e.limits;
  if (needs.addChannelHotels && mh != null && e.usage.channel_hotels - freed.hotels + 1 > mh) {
    throw limitError(e, "channel_hotels", mh, e.usage.channel_hotels, 1);
  }
  if (needs.addChannelUnits && mc != null && e.usage.channel_units - freed.units + needs.addChannelUnits > mc) {
    throw limitError(e, "channel_units", mc, e.usage.channel_units, needs.addChannelUnits);
  }
}

/**
 * Channel units the org may connect. Plans bought before channel units
 * existed (no `channel_units` field) keep what they use until they renew.
 */
function channelUnitLimit(sub, trial) {
  if (trial) return TRIAL_CHANNEL_UNITS;
  if (sub.channel_units === undefined || sub.channel_units === null) return null;
  return Number(sub.channel_units) || 0;
}

/** Hotel-track properties the org may connect. Plans bought before the split keep what they use until they renew. */
function channelHotelLimit(sub, trial) {
  if (trial) return TRIAL_CHANNEL_HOTELS;
  if (sub.channel_hotels === undefined || sub.channel_hotels === null) return null;
  return Number(sub.channel_hotels) || 0;
}

/**
 * What the org may do now. read_only during grace/expired; the public
 * booking page closes once expired (guests aren't affected during grace).
 */
export async function entitlement(db, orgId) {
  const sub = await subscriptionDoc(db, orgId);
  const s = computeStatus(sub);
  const plan = sub.plan ? PLANS[sub.plan] : null;
  const trial = !plan && s.status === "trialing";
  const unpaid = !plan && !trial;
  const limits = trial
    ? TRIAL_LIMITS
    : unpaid || plan.track_pricing
      ? { max_properties: null, max_units: null }
      : { max_properties: plan.max_properties, max_units: Math.min(plan.max_units ?? Infinity, sub.units || Infinity) };
  const used = await usage(db, orgId);
  const maxChannelUnits = unpaid ? 0 : channelUnitLimit(sub, trial);
  const maxChannelHotels = unpaid ? 0 : channelHotelLimit(sub, trial);
  // Everything beyond Properties and Billing stays locked until the host pays.
  const locked = ["unpaid", "expired"].includes(s.status);
  const paidFor = plan?.track_pricing ? { hotel_properties: Number(sub.channel_hotels ?? 0), rental_units: Number(sub.channel_units ?? 0) } : null;
  return {
    locked,
    paid_for: paidFor,
    listing_over_paid: paidFor != null && (used.hotel_properties > paidFor.hotel_properties || used.rental_units > paidFor.rental_units),
    status: s.status,
    status_ends: s.ends,
    reason: s.reason ?? null,
    plan: sub.plan,
    interval: sub.interval,
    units: sub.units,
    channel_units: sub.channel_units ?? null,
    channel_hotels: sub.channel_hotels ?? null,
    trial_ends_at: sub.trial_ends_at,
    current_period_end: sub.current_period_end,
    cancel_at_period_end: !!sub.cancel_at_period_end,
    read_only: ["grace", "expired"].includes(s.status),
    bookable: !locked,
    features: !plan ? Object.keys(FEATURE_LABELS) : plan.features,
    limits: {
      max_properties: limits.max_properties ?? null,
      max_units: Number.isFinite(limits.max_units) ? limits.max_units : null,
      max_channel_units: maxChannelUnits,
      max_channel_hotels: maxChannelHotels,
    },
    usage: used,
    channel_over_limit: (maxChannelUnits != null && used.channel_units > maxChannelUnits) || (maxChannelHotels != null && used.channel_hotels > maxChannelHotels),
  };
}

/** Express middleware: blocks writes while the subscription is read-only. */
export function requireWritable(db) {
  return async (req, res, next) => {
    try {
      if (["GET", "HEAD"].includes(req.method) || req.scope?.org_id == null) return next();
      const e = await entitlement(db, req.scope.org_id);
      if (e.read_only) {
        return res.status(402).json({
          code: "subscription_read_only",
          detail: e.reason === "trial_ended"
            ? "Your free trial has ended. Choose a plan in Subscription & Billing to keep making changes."
            : "Your subscription needs renewing. You can view everything, but changes are paused until you renew.",
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Express middleware: until the host pays (or while an admin-given trial
 * runs), only Properties and Billing can change anything.
 */
export function requirePaid(db) {
  return async (req, res, next) => {
    try {
      if (["GET", "HEAD"].includes(req.method) || req.scope?.org_id == null) return next();
      const e = await entitlement(db, req.scope.org_id);
      if (e.locked) {
        return res.status(402).json({
          code: "subscription_required",
          detail: "Subscribe in Subscription & Billing to unlock this. Until then you can list and edit your properties.",
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/** Express middleware: feature not in the org's plan → 402. */
export function requireFeature(db, feature) {
  return async (req, res, next) => {
    try {
      if (req.scope?.org_id == null) return next();
      const e = await entitlement(db, req.scope.org_id);
      if (!e.features.includes(feature)) {
        return res.status(402).json({ code: "plan_feature", feature, detail: `${FEATURE_LABELS[feature]} is part of the Growth plan. Upgrade in Subscription & Billing.` });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/** Throws a 402-style error when adding `addUnits` / `addProperties` would exceed the plan. */
function limitError(e, code, max, used, need) {
  const left = Math.max(0, max - used);
  const what = code === "channel_hotels" ? "hotel properties on channels" : "units on channels";
  const buy = code === "channel_hotels" ? "channel hotels" : "channel units";
  const err = new Error(
    e.plan == null && e.status === "unpaid"
      ? `Subscribe in Subscription & Billing to connect channels.`
      : e.plan == null
      ? `The free trial covers ${max} ${what} (${used} in use). Choose a plan with more ${buy} in Subscription & Billing.`
      : `Your plan covers ${max} ${what} and this needs ${need}${left ? ` (${left} left)` : ""}. Add ${buy} in Subscription & Billing.`,
  );
  err.status = 402;
  err.code = code;
  return err;
}

export async function assertWithinLimits(db, orgId, { addUnits = 0, addProperties = 0, addChannelUnits = 0, addChannelHotels = 0 } = {}) {
  const e = await entitlement(db, orgId);
  const { max_units: mu, max_properties: mp, max_channel_units: mc, max_channel_hotels: mh } = e.limits;
  if (mh != null && addChannelHotels > 0 && e.usage.channel_hotels + addChannelHotels > mh) {
    throw limitError(e, "channel_hotels", mh, e.usage.channel_hotels, addChannelHotels);
  }
  if (mc != null && addChannelUnits > 0 && e.usage.channel_units + addChannelUnits > mc) {
    throw limitError(e, "channel_units", mc, e.usage.channel_units, addChannelUnits);
  }
  if (mp != null && addProperties > 0 && e.usage.properties + addProperties > mp) {
    const err = new Error(`Your plan allows ${mp} properties. Upgrade in Subscription & Billing to add more.`);
    err.status = 402;
    throw err;
  }
  if (mu != null && addUnits > 0 && e.usage.units + addUnits > mu) {
    const err = new Error(`Your plan covers ${mu} units (${e.usage.units} in use). Add units in Subscription & Billing.`);
    err.status = 402;
    throw err;
  }
}

export function priceFor(planId, interval, units, channelUnits = 0, channelHotels = 0) {
  const plan = PLANS[planId];
  if (!plan) throw new Error("Unknown plan");
  if (plan.legacy) throw new Error(`The ${plan.name} plan is no longer offered — choose the Bleiben plan`);
  if (!["month", "year"].includes(interval)) throw new Error("Choose monthly or yearly billing");
  if (plan.track_pricing) return trackPrice(planId, interval, channelUnits, channelHotels);
  const n = Math.floor(Number(units));
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error("Choose between 1 and 1000 units");
  if (plan.max_units != null && n > plan.max_units) throw new Error(`${plan.name} covers up to ${plan.max_units} units`);
  const c = Math.floor(Number(channelUnits ?? 0));
  if (!Number.isInteger(c) || c < 0) throw new Error("Choose 0 or more channel units");
  if (c > n) throw new Error("Channel units can't be more than your units");
  const h = Math.floor(Number(channelHotels ?? 0));
  if (!Number.isInteger(h) || h < 0 || h > 1000) throw new Error("Choose between 0 and 1000 channel hotels");
  const unitsSubtotal = plan.unit_price[interval] * n;
  const channelUnitSubtotal = CHANNEL_UNIT_PRICE[interval] * c;
  const channelHotelSubtotal = CHANNEL_HOTEL_PRICE[interval] * h;
  const channelSubtotal = channelUnitSubtotal + channelHotelSubtotal;
  const subtotal = unitsSubtotal + channelSubtotal;
  const gst = Math.round(subtotal * GST_RATE * 100) / 100;
  return {
    plan: planId,
    interval,
    units: n,
    unit_price: plan.unit_price[interval],
    channel_units: c,
    channel_unit_price: CHANNEL_UNIT_PRICE[interval],
    channel_unit_subtotal: channelUnitSubtotal,
    channel_hotels: h,
    channel_hotel_price: CHANNEL_HOTEL_PRICE[interval],
    channel_hotel_subtotal: channelHotelSubtotal,
    channel_subtotal: channelSubtotal,
    yearly_discount_percent: interval === "year" ? PRICING.yearly_discount_percent : 0,
    subtotal,
    gst,
    total: Math.round((subtotal + gst) * 100) / 100,
  };
}

/** Price of the per-listing plan: hotel properties × hotel price + rental units × unit price. */
function trackPrice(planId, interval, rentalUnits, hotelProperties) {
  const c = Math.floor(Number(rentalUnits ?? 0));
  if (!Number.isInteger(c) || c < 0 || c > 10000) throw new Error("Choose between 0 and 10000 rental units");
  const h = Math.floor(Number(hotelProperties ?? 0));
  if (!Number.isInteger(h) || h < 0 || h > 1000) throw new Error("Choose between 0 and 1000 hotel properties");
  if (c + h === 0) throw new Error("List a property first — you pay per hotel property and per rental unit");
  const channelUnitSubtotal = CHANNEL_UNIT_PRICE[interval] * c;
  const channelHotelSubtotal = CHANNEL_HOTEL_PRICE[interval] * h;
  const subtotal = channelUnitSubtotal + channelHotelSubtotal;
  const gst = Math.round(subtotal * GST_RATE * 100) / 100;
  return {
    plan: planId,
    interval,
    units: c,
    unit_price: 0,
    channel_units: c,
    channel_unit_price: CHANNEL_UNIT_PRICE[interval],
    channel_unit_subtotal: channelUnitSubtotal,
    channel_hotels: h,
    channel_hotel_price: CHANNEL_HOTEL_PRICE[interval],
    channel_hotel_subtotal: channelHotelSubtotal,
    channel_subtotal: subtotal,
    yearly_discount_percent: interval === "year" ? PRICING.yearly_discount_percent : 0,
    subtotal,
    gst,
    total: Math.round((subtotal + gst) * 100) / 100,
  };
}

/**
 * Platform-wide channel mix and the expected Channex bill (admin view):
 * platform fee + hotel properties × hotel cost + vacation-rental units × unit cost,
 * next to what hosts pay Bleiben for them at the current prices.
 */
export async function channexCostSummary(db) {
  const p = await loadPricing(db);
  const props = (await db.findDocs("properties", {})).filter((x) => x.status !== "deleted" && x.channex_property_id);
  let hotels = 0;
  let vrProperties = 0;
  let vrUnits = 0;
  let mismatches = 0;
  for (const x of props) {
    if (x.channex_billing?.mismatch) mismatches += 1;
    if (billingTrack(x) === TRACK_HOTEL) hotels += 1;
    else {
      vrProperties += 1;
      vrUnits += await propertyUnits(db, x.id);
    }
  }
  const usd = p.channex_platform_fee_usd + hotels * p.channex_hotel_cost_usd + vrUnits * p.channex_unit_cost_usd;
  const round = (n) => Math.round(n * 100) / 100;
  const revenue = hotels * p.channel_hotel_price_month + vrUnits * p.channel_unit_price_month;
  return {
    hotel: { properties: hotels, cost_inr_month: round(hotels * p.channex_hotel_cost_usd * p.usd_inr), revenue_inr_month: hotels * p.channel_hotel_price_month },
    vacation_rental: { properties: vrProperties, units: vrUnits, cost_inr_month: round(vrUnits * p.channex_unit_cost_usd * p.usd_inr), revenue_inr_month: vrUnits * p.channel_unit_price_month },
    platform_fee_inr_month: round(p.channex_platform_fee_usd * p.usd_inr),
    channex_usd_month: round(usd),
    channex_inr_month: round(usd * p.usd_inr),
    revenue_inr_month: revenue,
    margin_inr_month: round(revenue - usd * p.usd_inr),
    track_mismatches: mismatches,
  };
}
