// Channex billing tracks. Channex bills a connected property on one of two
// tracks, picked only by the `property_type` Bleiben sends:
//   hotel           — a flat fee per property, whatever its size ($7/month)
//   vacation_rental — a fee per unit, the sum of count_of_rooms ($0.50/month)
// Every place that sends a type to Channex, counts channel usage or groups
// properties by track goes through this file, so the two can't drift.

export const TRACK_HOTEL = "hotel";
export const TRACK_VACATION_RENTAL = "vacation_rental";
export const TRACKS = [TRACK_HOTEL, TRACK_VACATION_RENTAL];

export const TRACK_LABELS = {
  [TRACK_HOTEL]: "Hotel (billed per property)",
  [TRACK_VACATION_RENTAL]: "Vacation rental (billed per unit)",
};

/** Channex property types on the hotel track. */
export const HOTEL_TYPES = ["hotel", "guest_house", "hostel", "inn", "lodge", "motel", "resort", "apart_hotel", "capsule_hotel", "riad", "ryokan"];
/** Channex property types on the vacation-rental track. */
export const VACATION_RENTAL_TYPES = ["apartment", "villa", "holiday_home", "homestay", "chalet", "farm_stay", "country_house", "boat"];
/** Every type Bleiben sends. camping, tent and holiday_park are left out: Channex doesn't document their track. */
export const CHANNEX_PROPERTY_TYPES = [...HOTEL_TYPES, ...VACATION_RENTAL_TYPES];

export const PROPERTY_TYPE_LABELS = {
  hotel: "Hotel",
  guest_house: "Guest house / B&B",
  hostel: "Hostel",
  inn: "Inn",
  lodge: "Lodge",
  motel: "Motel",
  resort: "Resort",
  apart_hotel: "Aparthotel (serviced apartments)",
  capsule_hotel: "Capsule hotel",
  riad: "Riad",
  ryokan: "Ryokan",
  apartment: "Apartment",
  villa: "Villa",
  holiday_home: "Holiday home",
  homestay: "Homestay",
  chalet: "Chalet / cottage / cabin",
  farm_stay: "Farm stay",
  country_house: "Country house / castle",
  boat: "Boat / houseboat",
};

/** Default when nothing matches: a home listed on its own. */
export const DEFAULT_CHANNEX_TYPE = "holiday_home";

/**
 * Wizard labels (and older free-text values) → Channex type. Keys are
 * normalised: lower case, "_" / "-" as spaces, single spaces.
 */
const WIZARD_TYPE_MAP = {
  // Vacation-rental track
  house: "holiday_home",
  entirehouse: "holiday_home",
  "entire house": "holiday_home",
  "entire home": "holiday_home",
  "entire place": "holiday_home",
  "beach house": "holiday_home",
  "tree house": "holiday_home",
  treehouse: "holiday_home",
  hut: "holiday_home",
  dome: "holiday_home",
  glamping: "holiday_home",
  "unique stay": "holiday_home",
  campsite: "holiday_home",
  camping: "holiday_home",
  tent: "holiday_home",
  "holiday park": "holiday_home",
  "destination wedding": "holiday_home",
  villa: "villa",
  apartment: "apartment",
  flat: "apartment",
  condo: "apartment",
  cottage: "chalet",
  chalet: "chalet",
  cabin: "chalet",
  "farm house": "farm_stay",
  farmhouse: "farm_stay",
  "farm stay": "farm_stay",
  farmstay: "farm_stay",
  castle: "country_house",
  "country house": "country_house",
  "boat house": "boat",
  houseboat: "boat",
  boat: "boat",
  homestay: "homestay",
  "home stay": "homestay",
  // Hotel track
  "boutique hotels": "hotel",
  "boutique hotel": "hotel",
  hotel: "hotel",
  "bed & breakfast": "guest_house",
  "bed and breakfast": "guest_house",
  "b&b": "guest_house",
  "guest house": "guest_house",
  guesthouse: "guest_house",
  lodge: "lodge",
  resort: "resort",
  hostel: "hostel",
  inn: "inn",
  motel: "motel",
  "apart hotel": "apart_hotel",
  aparthotel: "apart_hotel",
  "serviced apartments": "apart_hotel",
  "capsule hotel": "capsule_hotel",
  riad: "riad",
  ryokan: "ryokan",
};

const norm = (v) => String(v ?? "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

/** A Channex type from any label or type value, or null when it isn't recognised. */
export function toChannexType(value) {
  const key = norm(value);
  if (!key) return null;
  const direct = CHANNEX_PROPERTY_TYPES.find((t) => norm(t) === key);
  if (direct ?? WIZARD_TYPE_MAP[key]) return direct ?? WIZARD_TYPE_MAP[key];
  // Combined wizard labels ("Cottage / Chalet / Cabin", "Apartment / Flat"): the first part that maps wins.
  if (key.includes("/")) {
    for (const part of key.split("/")) {
      const t = toChannexType(part);
      if (t) return t;
    }
  }
  return null;
}

/**
 * The `property_type` sent to Channex. The host's choice on the Channel
 * Manager "Properties" screen wins; then the listing wizard's type; then
 * holiday_home.
 */
export function channexPropertyType(property) {
  return toChannexType(property?.channel_profile?.property_type) ?? toChannexType(property?.propertyType ?? property?.property_type) ?? DEFAULT_CHANNEX_TYPE;
}

/** Track of a Channex type. */
export function trackOfType(type) {
  return HOTEL_TYPES.includes(type) ? TRACK_HOTEL : TRACK_VACATION_RENTAL;
}

/** Billing track of a property: "hotel" or "vacation_rental". */
export function billingTrack(property) {
  return trackOfType(channexPropertyType(property));
}

/** Channex reports its own view in `property_category`; maps it to a track, or null. */
export function trackFromCategory(category) {
  const c = norm(category);
  if (!c) return null;
  if (c.includes("hotel")) return TRACK_HOTEL;
  if (c.includes("vacation") || c.includes("rental")) return TRACK_VACATION_RENTAL;
  return null;
}

/** Track fields added to every property the API returns. */
export function trackInfo(property) {
  const type = channexPropertyType(property);
  const track = trackOfType(type);
  return { channex_property_type: type, billing_track: track, billing_track_label: TRACK_LABELS[track] };
}
