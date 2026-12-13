/** First two digits of a GSTIN are the state code (GST state code list). */
export const GST_STATES = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
  "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

export function gstinState(gstin) {
  return GST_STATES[String(gstin ?? "").slice(0, 2)] ?? null;
}

/** Fields a guest sees on the booking page and invoices, in the order a host fills them. */
const PROFILE_CHECKS = [
  ["logo", "Logo", (p) => Boolean(p.logo_url)],
  ["name", "Business name", (p, org) => String(org?.name ?? "").trim().length >= 2],
  ["legal_name", "Legal name for invoices", (p) => Boolean(p.legal_name)],
  ["description", "About the business", (p) => String(p.description ?? "").trim().length >= 30],
  ["contact_email", "Contact email", (p) => Boolean(p.contact_email)],
  ["contact_phone", "Contact phone", (p) => Boolean(p.contact_phone)],
  ["address", "Full address", (p) => Boolean(p.address_parts?.line && p.address_parts?.city && p.address_parts?.state && p.address_parts?.postal_code)],
];

export function profileCompleteness(profile = {}, org = {}) {
  const missing = PROFILE_CHECKS.filter(([, , ok]) => !ok(profile, org)).map(([key, label]) => ({ key, label }));
  const done = PROFILE_CHECKS.length - missing.length;
  return { percent: Math.round((done / PROFILE_CHECKS.length) * 100), done, total: PROFILE_CHECKS.length, missing };
}
