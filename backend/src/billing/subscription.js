import { addDays, nowIso, todayStr } from "../bookings/core.js";

/**
 * Subscription & Billing (MVP plan §2.11).
 *
 * PLACEHOLDER PRICES — set the real numbers here before launch.
 * Prices are per unit (room unit) and exclude GST; GST is added on invoices.
 */
const ALL_FEATURES = ["dashboard", "calendar", "properties", "reservations", "booking_page", "channel_manager", "notifications", "expenses", "inbox", "team"];

/**
 * One plan, billed per unit. The monthly price is the base; yearly is
 * 12 × monthly minus a discount the platform admin sets (Admin → Pricing).
 * Starter/Growth are legacy: existing subscriptions keep them until they
 * renew, but they can't be bought any more.
 */
export const PRICING_DEFAULTS = { unit_price_month: 349, channel_unit_price_month: 99, yearly_discount_percent: 17 };
const PRICING = { ...PRICING_DEFAULTS };

export const PLANS = {
  standard: {
    id: "standard",
    name: "Bleiben",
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
}

export function currentPricing() {
  return { ...PRICING, unit_price: { ...PLANS.standard.unit_price }, channel_unit_price: { ...CHANNEL_UNIT_PRICE } };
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
    channel_unit_price_month: num(body.channel_unit_price_month ?? cur.channel_unit_price_month, "Monthly price per channel unit", 0, 100000),
    yearly_discount_percent: num(body.yearly_discount_percent ?? cur.yearly_discount_percent, "Yearly discount", 0, 90),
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
export const TRIAL_CHANNEL_UNITS = 5;

export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;
export const GST_RATE = 0.18;
const TRIAL_LIMITS = { max_properties: null, max_units: 20 };

const day = (iso) => String(iso).slice(0, 10);

/** The org's subscription document, creating the 14-day trial on first use. */
export async function subscriptionDoc(db, orgId) {
  let sub = await db.findDoc("subscriptions", { org_id: orgId });
  if (!sub) {
    const org = await db.findDoc("organizations", { id: orgId });
    const start = day(org?.created_at ?? nowIso());
    sub = await db.insertDoc("subscriptions", {
      org_id: orgId,
      plan: null,
      interval: null,
      units: 0,
      status: "trialing",
      trial_started_at: start,
      trial_ends_at: addDays(start, TRIAL_DAYS),
      current_period_start: null,
      current_period_end: null,
      cancel_at_period_end: false,
      history: [{ at: nowIso(), action: "trial_started", detail: `${TRIAL_DAYS}-day free trial` }],
      reminders: [],
      created_at: nowIso(),
    });
  }
  return sub;
}

/** Live status from dates: trialing | active | cancelling | grace | expired. */
export function computeStatus(sub, today = todayStr()) {
  if (sub.status === "trialing" || !sub.plan) {
    const end = sub.trial_ends_at;
    if (today < end) return { status: "trialing", ends: end };
    const grace = addDays(end, GRACE_DAYS);
    return today < grace ? { status: "grace", ends: grace, reason: "trial_ended" } : { status: "expired", ends: null, reason: "trial_ended" };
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

async function usage(db, orgId) {
  const props = (await db.findDocs("properties", { org_id: orgId })).filter((p) => p.status !== "deleted");
  let units = 0;
  let channelUnits = 0;
  let channelProperties = 0;
  for (const p of props) {
    const n = await propertyUnits(db, p.id);
    units += n;
    if (p.channex_property_id) {
      channelUnits += n;
      channelProperties += 1;
    }
  }
  return { properties: props.length, units, channel_units: channelUnits, channel_properties: channelProperties };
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

/**
 * What the org may do now. read_only during grace/expired; the public
 * booking page closes once expired (guests aren't affected during grace).
 */
export async function entitlement(db, orgId) {
  const sub = await subscriptionDoc(db, orgId);
  const s = computeStatus(sub);
  const plan = sub.plan ? PLANS[sub.plan] : null;
  const trial = !plan;
  const limits = trial
    ? TRIAL_LIMITS
    : { max_properties: plan.max_properties, max_units: Math.min(plan.max_units ?? Infinity, sub.units || Infinity) };
  const used = await usage(db, orgId);
  const maxChannelUnits = channelUnitLimit(sub, trial);
  return {
    status: s.status,
    status_ends: s.ends,
    reason: s.reason ?? null,
    plan: sub.plan,
    interval: sub.interval,
    units: sub.units,
    channel_units: sub.channel_units ?? null,
    trial_ends_at: sub.trial_ends_at,
    current_period_end: sub.current_period_end,
    cancel_at_period_end: !!sub.cancel_at_period_end,
    read_only: ["grace", "expired"].includes(s.status),
    bookable: s.status !== "expired",
    features: trial ? Object.keys(FEATURE_LABELS) : plan.features,
    limits: {
      max_properties: limits.max_properties ?? null,
      max_units: Number.isFinite(limits.max_units) ? limits.max_units : null,
      max_channel_units: maxChannelUnits,
    },
    usage: used,
    channel_over_limit: maxChannelUnits != null && used.channel_units > maxChannelUnits,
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
export async function assertWithinLimits(db, orgId, { addUnits = 0, addProperties = 0, addChannelUnits = 0 } = {}) {
  const e = await entitlement(db, orgId);
  const { max_units: mu, max_properties: mp, max_channel_units: mc } = e.limits;
  if (mc != null && addChannelUnits > 0 && e.usage.channel_units + addChannelUnits > mc) {
    const left = Math.max(0, mc - e.usage.channel_units);
    const err = new Error(
      e.plan == null
        ? `The free trial covers ${mc} units on channels (${e.usage.channel_units} in use). Choose a plan with more channel units in Subscription & Billing.`
        : `Your plan covers ${mc} units on channels and this needs ${addChannelUnits}${left ? ` (${left} left)` : ""}. Add channel units in Subscription & Billing.`,
    );
    err.status = 402;
    err.code = "channel_units";
    throw err;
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

export function priceFor(planId, interval, units, channelUnits = 0) {
  const plan = PLANS[planId];
  if (!plan) throw new Error("Unknown plan");
  if (plan.legacy) throw new Error(`The ${plan.name} plan is no longer offered — choose the Bleiben plan`);
  if (!["month", "year"].includes(interval)) throw new Error("Choose monthly or yearly billing");
  const n = Math.floor(Number(units));
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error("Choose between 1 and 1000 units");
  if (plan.max_units != null && n > plan.max_units) throw new Error(`${plan.name} covers up to ${plan.max_units} units`);
  const c = Math.floor(Number(channelUnits ?? 0));
  if (!Number.isInteger(c) || c < 0) throw new Error("Choose 0 or more channel units");
  if (c > n) throw new Error("Channel units can't be more than your units");
  const unitsSubtotal = plan.unit_price[interval] * n;
  const channelSubtotal = CHANNEL_UNIT_PRICE[interval] * c;
  const subtotal = unitsSubtotal + channelSubtotal;
  const gst = Math.round(subtotal * GST_RATE * 100) / 100;
  return {
    plan: planId,
    interval,
    units: n,
    unit_price: plan.unit_price[interval],
    channel_units: c,
    channel_unit_price: CHANNEL_UNIT_PRICE[interval],
    channel_subtotal: channelSubtotal,
    yearly_discount_percent: interval === "year" ? PRICING.yearly_discount_percent : 0,
    subtotal,
    gst,
    total: Math.round((subtotal + gst) * 100) / 100,
  };
}
