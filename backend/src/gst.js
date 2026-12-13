import { quote } from "./bookings/core.js";

/**
 * GST on room tariffs (Settings → Property defaults → Tax and pricing).
 *
 * Since 22 September 2025 hotel accommodation has two slabs:
 *   - tariff up to ₹7,500 per unit per night → 5% (no input tax credit)
 *   - tariff above ₹7,500 per unit per night → 18%
 * The old 12% slab no longer exists.
 *
 * Modes (org preference `gst_mode`):
 *   - "off"   : no GST is added or shown (default, so existing orgs keep their totals)
 *   - "auto"  : the slab is picked per night from the room's price
 *   - "fixed" : the host's own `tax_percent` is applied to every night
 * `prices_include_tax` decides whether GST is inside the price (total unchanged,
 * GST shown as a breakdown) or added on top (total goes up).
 */

export const GST_THRESHOLD = 7500;
export const GST_LOW = 5;
export const GST_HIGH = 18;
export const GST_MODES = ["off", "auto", "fixed"];

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Slab for one night. With tax-inclusive prices the test uses the price
 * before tax: ₹7,800 including 5% is ₹7,428.57 before tax, so it stays at 5%.
 */
export function slabRate(nightPrice, inclusive) {
  const price = Math.max(0, Number(nightPrice) || 0);
  const beforeTax = inclusive ? price / (1 + GST_LOW / 100) : price;
  return beforeTax <= GST_THRESHOLD ? GST_LOW : GST_HIGH;
}

/** Normalises the org's preferences into what the tax maths needs. */
export function taxSettings(prefs = {}) {
  const mode = GST_MODES.includes(prefs.gst_mode) ? prefs.gst_mode : "off";
  return {
    mode,
    fixed: Math.min(28, Math.max(0, Number(prefs.tax_percent) || 0)),
    inclusive: prefs.prices_include_tax !== false,
  };
}

/**
 * Adds GST to a quote from `quote()`. Each night is taxed on its own price
 * plus its share of the extra-guest charge, so a stay that crosses ₹7,500 on
 * weekends gets the right slab on each night.
 */
export function applyGst(q, prefs) {
  const t = taxSettings(prefs);
  if (t.mode === "off" || !q?.nightly?.length) return { ...q, tax: null };
  const extraPerNight = (q.extra_guest_charge ?? 0) / q.nightly.length;
  let tax = 0;
  let taxable = 0;
  const rates = new Set();
  for (const n of q.nightly) {
    const price = (Number(n.price) || 0) + extraPerNight;
    const rate = t.mode === "fixed" ? t.fixed : slabRate(price, t.inclusive);
    rates.add(rate);
    const base = t.inclusive ? price / (1 + rate / 100) : price;
    taxable += base;
    tax += base * (rate / 100);
  }
  tax = round2(tax);
  const total = t.inclusive ? q.total : round2(q.total + tax);
  return {
    ...q,
    total,
    tax: {
      mode: t.mode,
      inclusive: t.inclusive,
      rates: [...rates].sort((a, b) => a - b),
      taxable: round2(taxable),
      amount: tax,
      label: `GST ${[...rates].sort((a, b) => a - b).join("% / ")}%${t.inclusive ? " (included)" : ""}`,
    },
  };
}

/** The org's tax preferences (defaults: off). */
export async function orgTaxPrefs(db, orgId) {
  if (orgId == null) return {};
  const s = await db.findDoc("org_settings", { org_id: orgId });
  return s?.preferences ?? {};
}

/** `quote()` with the org's GST applied. Use wherever a total is shown or stored. */
export async function taxedQuote(db, room, property, snapshot, guests) {
  return applyGst(quote(room, property, snapshot, guests), await orgTaxPrefs(db, property?.org_id ?? room?.org_id));
}
