"use client";

import React, { CSSProperties, ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { BleibenWordmark, runAccountAction, showAccountSheet } from "@/components/brand";
import { Button, Icon, IconButton, Spinner, Switch, TextField } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { MapView } from "@/components/map-view";
import { currentPosition, fileToBase64, geocodeReverse, geocodeSearch, GeoPlace } from "@/lib/geo";
import { filters, isIndianMobile, toIndianMobile } from "@/lib/inputRules";
import { WizardRoomsStep } from "./wizard-rooms";

const CORAL = "var(--forest)";
const TOTAL_STEPS = 21;

const STEP_CODES = [
  "start",
  "property_type",
  "accommodation_type",
  "property_owner",
  "property_address",
  "property_photo",
  "property_proof",
  "about_property",
  "amenities",
  "unique_about_property",
  "property_experience",
  "property_title",
  "property_neighbourhood",
  "property_price",
  "rooms_rates",
  "check_in_out",
  "house_rules",
  "check_In_method",
  "account_verification",
  "property_preview",
  "publish_property",
];
const stepCode = (i: number) => STEP_CODES[i] ?? "property_type";

/**
 * Steps no longer shown in the journey (codes kept so older drafts still resume):
 * "Which of these best describes your place?" (accommodation type, saved as the
 * default entire place), the property photos upload (photos are now added per
 * room type in Rooms & rates) and the ownership documents upload.
 */
const HIDDEN_STEPS = new Set([STEP_CODES.indexOf("accommodation_type"), STEP_CODES.indexOf("property_photo"), STEP_CODES.indexOf("property_proof")]);
/** The next visible step from [i] in direction [dir]. */
const visibleStep = (i: number, dir: 1 | -1) => {
  let j = i;
  while (HIDDEN_STEPS.has(j)) j += dir;
  return j;
};

const MIN_PHOTOS = 5;

/** What's still missing on a step (null = complete). Next stays disabled until it's null. */
function stepError(step: number, s: WizardState): string | null {
  switch (step) {
    case 0:
      return s.setupMethod === "airbnb" && !s.airbnbUrl.trim() ? "Paste your Airbnb listing link" : null;
    case 1:
      return s.propertyType ? null : "Select a property type";
    case 2:
      return s.accommodationType ? null : "Select what best describes your place";
    case 3:
      return s.ownershipType ? null : "Tell us if you're the owner or the manager";
    case 4:
      return s.location.trim().length >= 5 ? null : "Enter the property address";
    case 5:
      return s.photos.length >= MIN_PHOTOS ? null : `Add at least ${MIN_PHOTOS} photos (${s.photos.length} added)`;
    case 7:
      if (s.guests < 1) return "Set how many guests can stay (at least 1)";
      return s.bedrooms >= 0 && s.beds >= 1 && s.bathrooms >= 1 ? null : "Add beds and bathrooms";
    case 8:
      return s.amenities.length ? null : "Pick at least one amenity";
    case 9:
      return s.uniqueness.length ? null : "Pick at least one thing that makes your place unique";
    case 11:
      if (!s.title.trim()) return "Enter a property title";
      if (s.title.trim().length > 100) return "Keep the title under 100 characters";
      if (s.description.trim().length < 30) return "Write a description of at least 30 characters";
      if (s.videoUrl.trim() && !/^https?:\/\/\S+$/i.test(s.videoUrl.trim())) return "Enter a valid video link (https://…)";
      return null;
    case 12:
      return s.neighbourhood.trim().length >= 20 ? null : "Describe the neighbourhood (at least 20 characters)";
    case 13: {
      const p = Number(s.price);
      if (!s.price || !p) return "Set your base price per night";
      return p < 100 ? "The base price must be at least ₹100" : null;
    }
    case 15:
      if (!s.checkIn || !s.checkOut) return "Choose check-in and check-out times";
      return null;
    case 16:
      if (!s.cancellationPolicy) return "Choose a cancellation policy";
      if (s.additionalRules.trim().length < 10) return "Add your house rules for guests (at least 10 characters)";
      return s.additionalRules.length > 1000 ? "Keep house rules under 1000 characters" : null;
    case 17:
      if (!s.checkInMethod) return "Choose how guests check in";
      if (s.caretakerName.trim().length < 2) return "Enter the caretaker or ground manager's name";
      if (!isIndianMobile(s.caretakerPhone)) return "Enter a valid 10-digit Indian mobile number for the caretaker";
      return null;
    case 14:
      return s.roomsIssue; // at least one room type, each with its photos (reported by WizardRoomsStep)
    default:
      return null; // experiences (10) and identity verification (18) are optional
  }
}

/** "14:00" ↔ "2:00 PM" (stored format) for the clock pickers. */
function to24h(v: string): string {
  const m = v.trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/);
  if (!m) return "";
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}
function to12h(v: string): string {
  const [h, mm] = v.split(":").map(Number);
  if (Number.isNaN(h)) return "";
  return `${h % 12 || 12}:${String(mm).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/** [label (stored as propertyType), icon, why it's on this track]. */
type PropertyTypeTile = [string, string, string];

/**
 * Hotel track (Channex bills a flat fee per property). Every label maps to one
 * of Channex's documented hotel-track types in backend/src/channex/tracks.js.
 */
const HOTEL_TRACK: PropertyTypeTile[] = [
  ["Hotel / Boutique Hotel", "hotel", "Many rooms in one building, run as one business"],
  ["Resort", "pool", "One business with many rooms and shared facilities"],
  ["Guest House", "night_shelter", "Rooms in one house, let to guests separately"],
  ["Bed & Breakfast", "free_breakfast", "Rooms in one house, with breakfast"],
  ["Hostel", "bed", "Beds and rooms in one building"],
  ["Lodge", "roofing", "Rooms in one building, often in nature or the hills"],
  ["Inn", "local_hotel", "Small roadside hotel"],
  ["Motel", "directions_car", "Small roadside hotel"],
  ["Apart-hotel", "apartment", "Apartments run as a hotel, with a front desk and service"],
  ["Capsule Hotel", "view_agenda", "Hotel-style format"],
  ["Riad", "mosque", "Hotel-style format"],
  ["Ryokan", "spa", "Hotel-style format"],
];

/**
 * Vacation-rental track (Channex bills per unit). Every label maps to one of
 * Channex's documented vacation-rental types in backend/src/channex/tracks.js.
 */
const VACATION_RENTAL_TRACK: PropertyTypeTile[] = [
  ["Apartment / Flat", "domain", "Each one is a separate home, listed on its own"],
  ["Villa", "villa", "Whole private home"],
  ["House / Holiday Home / Beach House", "home", "Whole home let to one group"],
  ["Homestay", "family_restroom", "Staying in a family's home"],
  ["Cottage / Chalet / Cabin", "cottage", "Separate small homes, often several on one plot"],
  ["Farm Stay / Farm House", "agriculture", "Rural home on a farm"],
  ["Country House / Castle", "fort", "Large private home"],
  ["Boat / Boat House", "directions_boat", "The boat is the unit"],
  ["Unique Stay", "auto_awesome", "Tree house, dome, hut or glamping: a one-off unit listed on its own"],
];

const PROPERTY_TYPE_GROUPS = [
  { id: "hotel", title: "Hotel track", subtitle: "Run like a hotel: rooms in one building. $7 per month for each property.", types: HOTEL_TRACK },
  { id: "vacation_rental", title: "Vacation-rental track", subtitle: "Homes and units listed on their own. $0.50 per month for each unit.", types: VACATION_RENTAL_TRACK },
];

const DEFAULT_PROPERTY_TYPE = "House / Holiday Home / Beach House";

/** Labels older drafts were saved with → the tile that replaces them. */
const LEGACY_PROPERTY_TYPES: Record<string, string> = {
  House: DEFAULT_PROPERTY_TYPE,
  "Beach House": DEFAULT_PROPERTY_TYPE,
  Apartment: "Apartment / Flat",
  Cottage: "Cottage / Chalet / Cabin",
  Chalet: "Cottage / Chalet / Cabin",
  Cabin: "Cottage / Chalet / Cabin",
  "Farm House": "Farm Stay / Farm House",
  Castle: "Country House / Castle",
  "Boat House": "Boat / Boat House",
  "Boutique Hotels": "Hotel / Boutique Hotel",
  "Tree House": "Unique Stay",
  Glamping: "Unique Stay",
  Hut: "Unique Stay",
  Dome: "Unique Stay",
  Campsite: "Unique Stay",
  Tent: "Unique Stay",
  "Destination Wedding": "Unique Stay",
};
const propertyTypeTile = (v: string | null | undefined) => (v ? (LEGACY_PROPERTY_TYPES[v] ?? v) : DEFAULT_PROPERTY_TYPE);

const AMENITIES: [string, string][] = [
  ["Wifi", "wifi"],
  ["Private Pool", "pool"],
  ["Air Conditioning", "ac_unit"],
  ["Kitchen", "kitchen"],
  ["Free Parking", "local_parking"],
  ["TV", "tv"],
  ["Washing Machine", "local_laundry_service"],
  ["Gym", "fitness_center"],
  ["Hot Tub / Jacuzzi", "hot_tub"],
  ["Beach Access", "beach_access"],
  ["Garden / Backyard", "yard"],
  ["First Aid Kit", "medical_services"],
];
const UNIQUENESS = ["Mountain View", "Private Pool", "Lakefront", "Ocean View", "Peaceful & Quiet", "Romantic Getaway", "Family Friendly", "Workcation Ready", "Historic Charm", "Lush Greenery"];
const EXPERIENCES = ["Bonfire & BBQ", "Trekking Guide", "Yoga & Meditation", "Cooking Classes", "Heritage Village Tour", "River Rafting", "Stargazing", "Farm Safari"];

/** Wizard form state (port of the Flutter state fields). */
interface WizardState {
  setupMethod: string;
  airbnbUrl: string;
  propertyType: string;
  accommodationType: string;
  ownershipType: string;
  location: string;
  lat: number | null;
  lon: number | null;
  street: string;
  apt: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  photos: string[];
  coverPhoto: string | null;
  documents: string[];
  guests: number;
  bedrooms: number;
  beds: number;
  bathrooms: number;
  amenities: string[];
  uniqueness: string[];
  experiences: string[];
  title: string;
  description: string;
  videoUrl: string;
  neighbourhood: string;
  price: string;
  checkIn: string;
  checkOut: string;
  childFriendly: boolean;
  infantFriendly: boolean;
  petsAllowed: boolean;
  smokingAllowed: boolean;
  partiesAllowed: boolean;
  additionalRules: string;
  instantBooking: boolean;
  cancellationPolicy: string;
  checkInMethod: string;
  caretakerName: string;
  caretakerPhone: string;
  verificationStatus: string;
  /** What Rooms & rates still needs (null = done). Not saved; WizardRoomsStep reports it. */
  roomsIssue: string | null;
}

const initialState: WizardState = {
  setupMethod: "manual",
  airbnbUrl: "",
  propertyType: DEFAULT_PROPERTY_TYPE,
  accommodationType: "entireHouse",
  ownershipType: "owner",
  location: "",
  lat: null,
  lon: null,
  street: "",
  apt: "",
  city: "",
  state: "",
  postalCode: "",
  country: "",
  photos: [],
  coverPhoto: null,
  documents: [],
  guests: 0, // the host picks it; Next needs at least 1
  bedrooms: 1,
  beds: 1,
  bathrooms: 1,
  amenities: [],
  uniqueness: [],
  experiences: [],
  title: "",
  description: "",
  videoUrl: "",
  neighbourhood: "",
  price: "",
  checkIn: "",
  checkOut: "",
  childFriendly: true,
  infantFriendly: true,
  petsAllowed: false,
  smokingAllowed: false,
  partiesAllowed: false,
  additionalRules: "",
  instantBooking: true,
  cancellationPolicy: "flexible",
  checkInMethod: "host_greets",
  caretakerName: "",
  caretakerPhone: "",
  verificationStatus: "pending",
  roomsIssue: "Add at least one room type",
};

const list = (v: Json) => (Array.isArray(v) ? v.map((e) => `${e}`) : []);

/** Loads the fields the Flutter wizard restores from a draft (Stay.fromJson + _loadFromDraft). */
function fromDraft(d: Json): Partial<WizardState> {
  const address = d.address && typeof d.address === "object" ? d.address : {};
  return {
    title: d.title ?? "",
    location: d.location ?? "",
    lat: typeof address.lat === "number" ? address.lat : null,
    lon: typeof address.lng === "number" ? address.lng : null,
    description: d.description ?? "",
    propertyType: propertyTypeTile(d.property_type),
    accommodationType: d.accommodation_type ?? "entireHouse",
    ownershipType: d.ownership_type ?? "owner",
    guests: d.guests ?? 0,
    bedrooms: d.bedrooms ?? 1,
    beds: d.beds ?? 1,
    bathrooms: d.bathrooms ?? 1,
    price: Number(d.base_price ?? 0).toFixed(0),
    checkIn: d.check_in ?? "",
    checkOut: d.check_out ?? "",
    amenities: list(d.amenities),
    uniqueness: list(d.uniqueness),
    experiences: list(d.experiences),
    photos: list(d.photos),
    coverPhoto: d.cover_photo ?? null,
    cancellationPolicy: d.cancellation_policy ?? "flexible",
    checkInMethod: d.check_in_method ?? "host_greets",
    caretakerName: d.caretaker_name ?? "",
    caretakerPhone: toIndianMobile(d.caretaker_phone),
    verificationStatus: d.account_verification_status ?? "pending",
  };
}

/** "Continue setup": a draft reopens on the step after the last one saved. Live listings start at the beginning. */
function resumeStep(d: Json): number {
  if (d.status === "activated") return 0;
  const cur = d.current_step ?? d.propertyCurrentStep ?? "property_type";
  for (let i = 0; i < TOTAL_STEPS; i++) if (stepCode(i) === cur) return visibleStep(Math.min(TOTAL_STEPS - 1, Math.max(0, i + 1)), 1);
  return 0;
}

/**
 * The 19-step property listing wizard (port of add_property_wizard_screen.dart).
 * [onExit] closes the wizard (Flutter: Navigator.pop).
 */
export function AddPropertyWizard({ initialDraft, onExit }: { initialDraft?: Json | null; onExit: () => void }) {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const hostName = auth.displayName.trim();
  const [s, setS] = useState<WizardState>(() => (initialDraft ? { ...initialState, ...fromDraft(initialDraft) } : initialState));
  const [step, setStep] = useState(() => (initialDraft ? resumeStep(initialDraft) : 0));
  const [draftId, setDraftId] = useState<number>(initialDraft ? Number(initialDraft.id ?? 0) : 0);
  const [serialId, setSerialId] = useState<string | null>(initialDraft ? (initialDraft.property_serial_id ?? initialDraft.propertySerialId ?? "") : null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const geoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef(s);
  stateRef.current = s;
  const idRef = useRef({ draftId, serialId });
  idRef.current = { draftId, serialId };
  const fileInput = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<WizardState>) => setS((x) => ({ ...x, ...patch }));
  const showError = (m: string) => app.snack(m);

  const buildStay = (st: WizardState, atStep: number): Json => ({
    id: idRef.current.draftId,
    property_serial_id: idRef.current.serialId ?? "",
    title: st.title.trim(),
    location: st.location.trim(),
    notes: st.description.trim(),
    description: st.description.trim(),
    status: "draft",
    setup_method: st.setupMethod,
    airbnb_url: st.setupMethod === "airbnb" ? st.airbnbUrl.trim() : null,
    current_step: stepCode(atStep),
    property_type: st.propertyType,
    accommodation_type: st.accommodationType,
    ownership_type: st.ownershipType,
    address: {
      formattedAddress: st.location.trim(),
      streetName: st.street.trim(),
      aptSuite: st.apt.trim(),
      city: st.city.trim(),
      state: st.state.trim(),
      postalCode: st.postalCode.trim(),
      country: st.country.trim(),
      ...(st.lat != null && st.lon != null ? { lat: st.lat, lng: st.lon } : {}),
    },
    // photos / cover_photo are not sent: they come from the room photos uploaded in Rooms & rates.
    documents: [...st.documents],
    guests: st.guests,
    bedrooms: st.bedrooms,
    beds: st.beds,
    bathrooms: st.bathrooms,
    amenities: [...st.amenities],
    uniqueness: [...st.uniqueness],
    experiences: [...st.experiences],
    video_url: st.videoUrl.trim(),
    neighbourhood: st.neighbourhood.trim(),
    base_price: parseFloat(st.price) || 0,
    check_in: st.checkIn.trim(),
    check_out: st.checkOut.trim(),
    house_rules: {
      childFriendly: st.childFriendly,
      infantFriendly: st.infantFriendly,
      petsAllowed: st.petsAllowed,
      smokingAllowed: st.smokingAllowed,
      partiesAllowed: st.partiesAllowed,
      additionalRules: st.additionalRules.trim(),
    },
    instant_booking: st.instantBooking,
    cancellation_policy: st.cancellationPolicy,
    check_in_method: st.checkInMethod,
    caretaker_name: st.caretakerName.trim(),
    caretaker_phone: isIndianMobile(st.caretakerPhone) ? `+91${toIndianMobile(st.caretakerPhone)}` : "", // only a complete Indian mobile is saved
    account_verification_status: st.verificationStatus,
  });

  /** Saves the draft (create on first save, update afterwards). */
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const persistStep = (st: WizardState = stateRef.current, atStep: number = step) => {
    saveChain.current = saveChain.current.then(() => saveNow(st, atStep));
    return saveChain.current;
  };
  /** The draft's id, saving the draft first if it doesn't exist yet (rooms hang off it). */
  const ensureDraft = React.useCallback(async () => {
    if (idRef.current.draftId <= 0) await persistStep(stateRef.current, STEP_CODES.indexOf("rooms_rates"));
    return idRef.current.draftId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const saveNow = async (st: WizardState, atStep: number) => {
    try {
      const stay = buildStay(st, atStep);
      const res = idRef.current.draftId === 0 ? await app.api.post("/api/properties", stay) : await app.api.put(`/api/properties/${idRef.current.draftId}`, stay);
      const id = Number(res?.id ?? 0);
      const serial = res?.property_serial_id ?? res?.propertySerialId ?? "";
      idRef.current = { draftId: id, serialId: serial };
      setDraftId(id);
      setSerialId(serial);
    } catch {
      // Flutter keeps the error on the controller and carries on.
    }
  };

  const next = async () => {
    if (saving) return;
    if (step === 0) {
      let st = s;
      if (s.setupMethod === "airbnb") {
        const url = s.airbnbUrl.trim();
        if (!url) return showError("Please paste your Airbnb listing link");
        st = { ...s, title: "Imported Airbnb Stay", description: `Imported directly from Airbnb (${url}). Ready for OTA multi-calendar sync.` };
      } else if (s.setupMethod === "clone" && s.title) {
        st = { ...s, title: `${s.title} (Copy)` };
      }
      setS(st);
      void persistStep(st, 0);
      setStep(1);
      return;
    }
    const err = stepError(step, s);
    if (err) return showError(err);
    if (step < TOTAL_STEPS - 1) {
      void persistStep();
      setStep(visibleStep(step + 1, 1));
    } else {
      await publish();
    }
  };

  const back = () => (step > 0 ? setStep(visibleStep(step - 1, -1)) : onExit());

  const publish = async () => {
    setSaving(true);
    await saveChain.current;
    const title = s.title.trim();
    if (idRef.current.draftId > 0) {
      try {
        await app.api.post(`/api/properties/${idRef.current.draftId}/publish`, {});
      } catch {
        // The Flutter wizard shows the published dialog regardless.
      }
    }
    setSaving(false);
    await app.openDialog<void>(
      (close) => (
        <>
          <div className="dialog-title row" style={{ gap: 10 }}>
            <Icon name="check_circle" fill color="var(--success)" size={28} />
            <span style={{ fontWeight: 700, fontFamily: "var(--font-sans)" }}>Listing Published!</span>
          </div>
          <div className="dialog-body" style={{ fontSize: 14.5, color: "var(--ink-soft)" }}>
            {`Your property "${title}" has been published! Our team will reach out to connect your OTAs and sync calendars.`}
          </div>
          <div className="dialog-actions">
            <Button onClick={() => close()} style={{ borderRadius: "var(--r-card)", fontWeight: 700 }}>
              Go to Host Panel
            </Button>
          </div>
        </>
      ),
      { width: 480, dismissible: false },
    );
    onExit();
  };

  // ── Address & geocoding ──
  const applyPlace = (place: GeoPlace, setAddress = false) => {
    setS((x) => ({
      ...x,
      lat: place.lat,
      lon: place.lon,
      location: setAddress ? place.label : x.location,
      city: place.city || x.city,
      state: place.state || x.state,
      postalCode: place.postcode || x.postalCode,
      country: place.country && !x.country.trim() ? place.country : x.country,
    }));
    setGeoMessage(null);
  };
  const geocodeNow = async (query?: string) => {
    if (geoTimer.current) clearTimeout(geoTimer.current);
    const q = (query ?? stateRef.current.location).trim();
    if (q.length < 3) return;
    setLocating(true);
    const place = await geocodeSearch(q);
    setLocating(false);
    if (q !== stateRef.current.location.trim()) return; // typed on meanwhile
    if (!place) {
      setGeoMessage("Couldn't find that address — add the area or city");
      return;
    }
    applyPlace(place);
  };
  const scheduleGeocode = () => {
    if (geoTimer.current) clearTimeout(geoTimer.current);
    geoTimer.current = setTimeout(() => geocodeNow(), 900);
  };
  useEffect(
    () => () => {
      if (geoTimer.current) clearTimeout(geoTimer.current);
    },
    [],
  );
  /** Host clicked the map or dragged the pin: move it there and fill the address from that spot. */
  const pickOnMap = async (lat: number, lon: number) => {
    set({ lat, lon });
    setGeoMessage(null);
    const place = await geocodeReverse(lat, lon);
    if (place) applyPlace({ ...place, lat, lon }, true);
  };
  const useCurrentLocation = async () => {
    setLocating(true);
    setGeoMessage(null);
    const pos = await currentPosition();
    if (!pos) {
      setLocating(false);
      setGeoMessage("Location access was blocked — type your address instead");
      return;
    }
    const place = await geocodeReverse(pos.lat, pos.lon);
    setLocating(false);
    if (!place) {
      set({ lat: pos.lat, lon: pos.lon });
      return;
    }
    applyPlace({ ...place, lat: pos.lat, lon: pos.lon }, true);
  };

  // ── Photos ──
  const uploadPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (idRef.current.draftId <= 0) await persistStep(); // uploads need the draft to exist
    if (idRef.current.draftId <= 0) return showError("Please save your listing first, then add photos.");
    const arr = [...files];
    setUploading((u) => u + arr.length);
    let failed = 0;
    let reason: string | null = null;
    for (const f of arr) {
      try {
        if (f.size > 5 * 1024 * 1024) {
          failed++;
          reason = `${f.name} is larger than 5 MB`;
          continue;
        }
        const r = await app.api.post(`/api/properties/${idRef.current.draftId}/photos`, { data: await fileToBase64(f) });
        const url = r.url as string;
        setS((x) => ({ ...x, photos: x.photos.includes(url) ? x.photos : [...x.photos, url], coverPhoto: x.coverPhoto ?? url }));
      } catch (e) {
        failed++;
        if (e instanceof ApiException) reason = e.message;
      } finally {
        setUploading((u) => u - 1);
      }
    }
    if (failed > 0) showError(`${failed} photo${failed === 1 ? "" : "s"} couldn't be uploaded${reason == null ? "" : `: ${reason}`}`);
  };

  const addByLinkDialog = (kind: "photo" | "document") =>
    app.openDialog<string>((close) => <LinkDialog kind={kind} close={close} />, { width: 440, style: { borderRadius: 16 } }).then((v) => {
      if (!v) return;
      if (kind === "photo") setS((x) => ({ ...x, photos: [...x.photos, v] }));
      else setS((x) => ({ ...x, documents: [...x.documents, v] }));
    });

  // ── Chrome (Stitch "Host registration": glass nav, intro column, form card) ──
  const header = (
    <div className="g-nav-outer">
      <header className="g-nav g-wrap-inner">
        <span className="g-logo">
          <BleibenWordmark />
        </span>
        <div className="row" style={{ gap: 10 }}>
          <button
            className="g-chip"
            disabled={saving}
            onClick={async () => {
              await persistStep();
              app.snack("Draft saved successfully!");
            }}
          >
            <Icon name="save" size={15} />
            {saving ? "Saving..." : "Save as Draft"}
          </button>
          <button
            className="row"
            aria-label="Account menu"
            style={{ gap: 8, padding: "4px 12px 4px 5px", background: "#fff", border: "1px solid var(--outline-variant, #d8e0ec)", borderRadius: 999, cursor: "pointer" }}
            onClick={async () => {
              const action = await showAccountSheet(app, { signedIn: true, displayName: hostName || "Host Account" });
              // Already in the wizard: "Create your listing" just closes the menu.
              if (action === "createListing" || action === "listProperty") return;
              runAccountAction(action, { app, router, signedIn: true, logout: () => { auth.logout(); onExit(); }, openWizard: () => undefined });
            }}
          >
            <span className="avatar" style={{ width: 28, height: 28, background: "var(--forest)", fontSize: 13 }}>
              {hostName ? hostName[0].toUpperCase() : "H"}
            </span>
            <Icon name="menu" size={20} />
          </button>
        </div>
      </header>
    </div>
  );

  const visibleSteps = Array.from({ length: TOTAL_STEPS }, (_, i) => i).filter((i) => !HIDDEN_STEPS.has(i));
  const stepNo = Math.max(1, visibleSteps.indexOf(step) + 1);

  const footer = (progress: number, backLabel = "Back") => (
    <div style={{ position: "sticky", bottom: 0, zIndex: 5, marginTop: 28, padding: "16px 0 4px", background: "linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,.96) 30%)" }}>
      <div style={{ height: 4, borderRadius: 4, background: "var(--surface, #edf1f8)", overflow: "hidden" }}>
        <div style={{ height: "100%", borderRadius: 4, transition: "width 0.3s ease", width: `${Math.min(1, Math.max(0, progress)) * 100}%`, background: "var(--forest)" }} />
      </div>
      <div className="row" style={{ paddingTop: 14, justifyContent: "space-between", gap: 12 }}>
        <button onClick={back} className="g-chip" style={{ padding: "10px 18px" }}>
          <Icon name="arrow_back" size={15} />
          {backLabel}
        </button>
        {stepError(step, s) ? <span style={{ marginLeft: "auto", fontSize: 13, color: "var(--danger)", fontWeight: 700, textAlign: "right" }}>{stepError(step, s)}</span> : null}
        <button className="btn" disabled={saving || !!stepError(step, s)} onClick={next} style={{ minWidth: 140, minHeight: 48, padding: "0 36px", fontWeight: 700 }}>
          {saving ? <Spinner small light /> : step === TOTAL_STEPS - 1 ? "Publish" : "Next"}
        </button>
      </div>
    </div>
  );

  const page = (body: ReactNode, maxWidth: number, progress: number, backLabel = "Back", pad = "40px 24px") => {
    // The intro column only where the step still gets the room it needs.
    const aside = typeof window !== "undefined" && window.innerWidth >= 1280 && maxWidth <= 760;
    return (
      <div className="g-page">
        {header}
        <div className="g-wrap" style={{ paddingTop: 28, paddingBottom: 40, display: "grid", gridTemplateColumns: aside ? "minmax(0, 0.8fr) minmax(0, 1.2fr)" : "1fr", gap: 40, alignItems: "start" }}>
          {aside ? (
            <aside style={{ position: "sticky", top: 120 }}>
              <div className="t-eyebrow">Host with Bleiben</div>
              <h1 className="t-display" style={{ margin: "14px 0 16px", fontSize: 54, lineHeight: "58px" }}>
                For independent stays with character.
              </h1>
              <p className="muted" style={{ fontSize: 16, lineHeight: "26px", margin: 0, maxWidth: 440 }}>
                List your homestay, villa or cottage and take bookings directly from guests — your calendar, your prices.
              </p>
              <div className="g-card" style={{ marginTop: 28, padding: 18, maxWidth: 440 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span className="t-label-sm">Your progress</span>
                  <span className="mono t-body-sm">{`${String(stepNo).padStart(2, "0")} / ${String(visibleSteps.length).padStart(2, "0")}`}</span>
                </div>
                <div style={{ height: 6, borderRadius: 6, background: "var(--surface, #edf1f8)", overflow: "hidden", marginTop: 10 }}>
                  <div style={{ height: "100%", width: `${Math.min(1, Math.max(0, progress)) * 100}%`, background: "var(--amber)", transition: "width .3s ease" }} />
                </div>
                <div className="t-body-sm" style={{ marginTop: 10 }}>Your answers are saved as you go — pick up where you left off any time.</div>
              </div>
              <div className="row" style={{ gap: 16, marginTop: 24, maxWidth: 440 }}>
                {[
                  ["calendar_month", "One calendar", "Every booking in one place."],
                  ["verified_user", "Direct bookings", "Guests book straight with you."],
                ].map(([icon, title, text]) => (
                  <div key={title} className="grow" style={{ minWidth: 0 }}>
                    <span className="g-feature-icon">
                      <Icon name={icon} size={18} />
                    </span>
                    <div className="t-title-md" style={{ marginTop: 8, fontSize: 15 }}>{title}</div>
                    <div className="t-body-sm">{text}</div>
                  </div>
                ))}
              </div>
            </aside>
          ) : null}
          <div className="g-panel" style={{ padding: 0, minWidth: 0 }}>
            <div className="row" style={{ justifyContent: "space-between", padding: "18px 24px 0" }}>
              <span className="t-label-sm">{`Step ${stepNo} of ${visibleSteps.length}`}</span>
              <span className="t-label-md" style={{ padding: "4px 10px", borderRadius: 999, background: "var(--primary-container, #d7e6d9)", color: "var(--forest)" }}>
                Host apply
              </span>
            </div>
            <div style={{ padding: pad === "40px 24px" ? "20px 28px 20px" : pad }}>
              <div className="wizard-panel" style={{ maxWidth: maxWidth + 96, background: "transparent", boxShadow: "none", border: "none" }}>
                {body}
              </div>
              {footer(progress, backLabel)}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const h1 = (t: string) => <div style={{ fontFamily: "var(--font-display)", fontSize: 34, fontWeight: 600, letterSpacing: -0.6, textAlign: "center", color: "var(--ink)" }}>{t}</div>;
  const sub = (t: string, max = 720) => <div style={{ fontSize: 15, color: "var(--muted)", lineHeight: 1.5, textAlign: "center", maxWidth: max, margin: "12px auto 0" }}>{t}</div>;
  const label = (t: string, required = false) => (
    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, color: "var(--ink)" }}>
      {t}
      {required ? <span style={{ color: "var(--danger)", marginLeft: 3 }}>*</span> : null}
    </div>
  );
  const input = (value: string, onChange: (v: string) => void, hint: string, o: { prefix?: string; multiline?: number; filter?: (n: string, o: string) => string; error?: string | null; inputMode?: "numeric" | "tel" } = {}) => (
    <div>
      <div className="row" style={{ background: "var(--paper)", border: `1px solid ${o.error ? "var(--danger)" : "var(--border)"}`, borderRadius: 12, padding: "0 16px" }}>
        {o.prefix ? <span style={{ marginRight: 4 }}>{o.prefix}</span> : null}
        {o.multiline ? (
          <textarea value={value} rows={o.multiline} placeholder={hint} onChange={(e) => onChange(o.filter ? o.filter(e.target.value, value) : e.target.value)} style={{ flex: 1, border: "none", outline: "none", background: "transparent", padding: "14px 0", fontSize: 14.5, resize: "vertical" }} />
        ) : (
          <input value={value} placeholder={hint} inputMode={o.inputMode} onChange={(e) => onChange(o.filter ? o.filter(e.target.value, value) : e.target.value)} style={{ flex: 1, border: "none", outline: "none", background: "transparent", padding: "14px 0", fontSize: 14.5 }} />
        )}
      </div>
      {o.error ? <div style={{ color: "var(--danger)", fontSize: 12, padding: "4px 14px 0" }}>{o.error}</div> : null}
    </div>
  );
  const selectable = (selected: boolean): CSSProperties => ({
    background: selected ? "var(--paper)" : "#fff",
    border: `${selected ? 2 : 1}px solid ${selected ? CORAL : "var(--border)"}`,
    borderRadius: 16,
    boxShadow: selected ? "0 2px 12px rgba(43, 55, 238,.1)" : "0 2px 6px rgba(18,16,20,.03)",
    cursor: "pointer",
    textAlign: "left",
    transition: "all .18s",
  });
  const choiceChip = (labelText: string, selected: boolean, onSelect: () => void) => (
    <button
      key={labelText}
      aria-pressed={selected}
      className={`chip choice wizard-chip${selected ? " selected" : ""}`}
      onClick={onSelect}
      style={{ padding: "8px 16px", fontSize: 14, borderRadius: 999, background: selected ? "var(--sage)" : "#fff", border: `${selected ? 1.5 : 1}px solid ${selected ? CORAL : "var(--border)"}` }}
    >
      {selected ? <Icon name="check" size={16} /> : null}
      {labelText}
    </button>
  );
  const counterRow = (labelText: string, value: number, onChange: (v: number) => void) => (
    <div className="row" style={{ justifyContent: "space-between" }}>
      <span style={{ fontSize: 18, fontWeight: 600 }}>{labelText}</span>
      <span className="row">
        <IconButton icon="remove_circle" onClick={() => onChange(value - 1)} />
        <span style={{ width: 36, textAlign: "center", fontSize: 18, fontWeight: 700 }}>{value}</span>
        <IconButton icon="add_circle" color={CORAL} onClick={() => onChange(value + 1)} />
      </span>
    </div>
  );
  const switchTile = (t: string, value: boolean, onChange: (v: boolean) => void) => (
    <label className="row" style={{ padding: "16px 0", cursor: "pointer" }}>
      <span className="grow" style={{ fontSize: 15.5, fontWeight: 600 }}>
        {t}
      </span>
      <Switch checked={value} onChange={onChange} />
    </label>
  );
  const toggle = (arr: string[], v: string, max?: number) => (arr.includes(v) ? arr.filter((x) => x !== v) : max != null && arr.length >= max ? arr : [...arr, v]);
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

  // ── Steps ──
  switch (step) {
    case 0: {
      const methodCard = (method: string, title: string, description: string, icon: string, iconColor: string, badge?: string) => (
        <button key={method} onClick={() => set({ setupMethod: method })} className="col" style={{ ...selectable(s.setupMethod === method), flex: "1 1 220px", minHeight: 200, padding: 22, alignItems: "stretch" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="center" style={{ width: 44, height: 44, background: "var(--sage)", borderRadius: 12 }}>
              <Icon name={icon} color={iconColor} />
            </span>
            {badge ? <span style={{ padding: "4px 8px", background: "var(--success-soft)", borderRadius: 8, color: "var(--success)", fontSize: 11, fontWeight: 700 }}>{badge}</span> : null}
          </div>
          <div style={{ fontSize: 16.5, fontWeight: 700, marginTop: 18 }}>{title}</div>
          <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.45, marginTop: 8 }}>{description}</div>
        </button>
      );
      const progressSteps: [string, string, boolean][] = [
        ["1", "Add Your Property", true],
        ["2", "Complete Your Listing", false],
        ["3", "Connect Your OTAs", false],
      ];
      return (
        <div className="col" style={{ height: "100vh", background: "var(--paper)" }}>
          <div className="row" style={{ height: 72, padding: "0 32px", background: "#fff", borderBottom: "1px solid var(--sage)", justifyContent: "space-between", flexShrink: 0 }}>
            <BleibenWordmark />
            <button className="btn outline sm" onClick={onExit} style={{ borderColor: "var(--border-strong)", fontSize: 13, fontWeight: 600, color: "var(--ink-soft)" }}>
              Exit to home
            </button>
          </div>
          <div className="grow" style={{ overflowY: "auto", padding: "40px 24px 60px" }}>
            <div className="col" style={{ maxWidth: 1040, margin: "0 auto", alignItems: "center" }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: 38, fontWeight: 600, letterSpacing: -0.8, textAlign: "center" }}>
                Set up your property on <span style={{ color: "var(--terra)" }}>Bleiben</span>
              </div>
              {sub("Bleiben brings your direct bookings, Airbnb, Booking.com and other channels together in one calm place.")}
              <div className="wrap" style={{ marginTop: 28, padding: "16px 24px", background: "var(--paper)", borderRadius: 16, border: "1px solid var(--border)", gap: 16, justifyContent: "space-around", alignSelf: "stretch" }}>
                {progressSteps.map(([n, l, active], i) => (
                  <React.Fragment key={n}>
                    {i > 0 ? <span style={{ width: 40, height: 1, background: "var(--border-strong)" }} /> : null}
                    <span className="row" style={{ gap: 8 }}>
                      <span className="center" style={{ width: 24, height: 24, borderRadius: 12, background: active ? CORAL : "var(--border)", color: active ? "#fff" : "var(--muted)", fontSize: 12, fontWeight: 700 }}>
                        {n}
                      </span>
                      <span style={{ fontSize: 13, fontWeight: active ? 700 : 500, color: active ? "var(--ink)" : "var(--muted)" }}>{l}</span>
                    </span>
                  </React.Fragment>
                ))}
              </div>
              <div style={{ alignSelf: "flex-start", marginTop: 48, fontSize: 12, fontWeight: 700, letterSpacing: 1.2, color: "var(--muted)" }}>CHOOSE HOW TO ADD YOUR PROPERTY</div>
              <div className="wrap" style={{ gap: 20, marginTop: 18, alignSelf: "stretch", alignItems: "stretch" }}>
                {methodCard("airbnb", "Import from Airbnb", "Fastest setup. Connect your Airbnb account to import all photos, titles, and property details automatically.", "sync", CORAL, "Fastest")}
                {methodCard("manual", "Create Manually", "Build your listing step by step. Add property photos, custom amenities, pricing rules, and location manually.", "edit_note", "var(--ink)")}
                {methodCard("clone", "Clone a Bleiben property", "Duplicate an existing property listing and adjust details for a new villa, cottage, or room.", "content_copy", "var(--ink)")}
              </div>
              {s.setupMethod === "airbnb" ? (
                <div style={{ marginTop: 20, padding: 16, background: "var(--paper)", borderRadius: 14, border: "1px solid var(--border)", alignSelf: "stretch" }}>
                  {label("Airbnb Listing Link", true)}
                  {input(s.airbnbUrl, (v) => set({ airbnbUrl: v }), "https://www.airbnb.com/rooms/12345678", { prefix: "🔗 " })}
                </div>
              ) : null}
              <button className="btn" disabled={saving} onClick={next} style={{ marginTop: 38, minWidth: 260, minHeight: 52, fontSize: 16, fontWeight: 700, boxShadow: "0 4px 10px rgba(0,0,0,.15)" }}>
                {saving ? <Spinner small light /> : s.setupMethod === "airbnb" ? "Import from Airbnb" : s.setupMethod === "clone" ? "Clone selected property" : "Continue to create manually"}
              </button>
            </div>
          </div>
        </div>
      );
    }
    case 1:
      return page(
        <>
          {h1("Select your property type")}
          {sub("Choose one primary type that best describes your place to help guests find you faster.")}
          {PROPERTY_TYPE_GROUPS.map((g, gi) => (
            <section key={g.id} id={`property-types-${g.id}`} style={{ marginTop: gi === 0 ? 36 : 32 }}>
              <div style={{ fontSize: 17, fontWeight: 700, color: "var(--ink)" }}>{g.title}</div>
              <div style={{ fontSize: 13.5, color: "var(--ink-soft)", marginTop: 2 }}>{g.subtitle}</div>
              <div style={{ marginTop: 14, display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fill, minmax(min(180px, 45%), 1fr))" }}>
                {g.types.map(([l, icon, why]) => {
                  const sel = s.propertyType === l;
                  return (
                    <button key={l} title={why} onClick={() => set({ propertyType: l })} className="col center" style={{ ...selectable(sel), minHeight: 170, padding: "18px 12px", textAlign: "center" }}>
                      <Icon name={icon} size={32} color={sel ? CORAL : "var(--ink-soft)"} />
                      <span style={{ marginTop: 12, fontSize: 14, fontWeight: sel ? 700 : 500, color: sel ? CORAL : "var(--ink)" }}>{l}</span>
                      <span style={{ marginTop: 6, fontSize: 12, lineHeight: 1.35, color: "var(--ink-soft)" }}>{why}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </>,
        1120,
        1 / 20,
        "Cancel",
      );
    case 2: {
      const card = (id: string, title: string, subtitle: string, icon: string) => {
        const sel = s.accommodationType === id;
        return (
          <button key={id} onClick={() => set({ accommodationType: id })} className="grow col" style={{ ...selectable(sel), minHeight: 214, padding: "26px 24px", minWidth: 260, alignItems: "stretch" }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="center" style={{ width: 48, height: 48, borderRadius: 12, background: sel ? "rgba(43, 55, 238,.1)" : "var(--paper)" }}>
                <Icon name={icon} size={26} color={sel ? CORAL : "var(--ink)"} />
              </span>
              <span style={{ width: 22, height: 22, borderRadius: 11, background: "#fff", border: `${sel ? 6 : 1.5}px solid ${sel ? CORAL : "var(--border-strong)"}` }} />
            </div>
            <div style={{ marginTop: 22, fontSize: 18, fontWeight: 700, color: sel ? CORAL : "var(--ink)" }}>{title}</div>
            <div style={{ marginTop: 8, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.45 }}>{subtitle}</div>
          </button>
        );
      };
      return page(
        <>
          {h1("Which of these best describes your place?")}
          {sub("Choose the option that accurately defines guest privacy during their stay.")}
          <div className="wrap" style={{ gap: 24, marginTop: 48, alignItems: "stretch" }}>
            {card("entireHouse", "An entire place", "Guests have the whole place to themselves. This usually includes a bedroom, a bathroom, and a kitchen.", "home")}
            {card("privateRoom", "A private room", "Guests have their own private room for sleeping. Other areas could be shared.", "meeting_room")}
            {card("sharedRoom", "A shared room", "Guests sleep in a bedroom or a common area that may be shared with others.", "hotel")}
          </div>
        </>,
        1120,
        2 / 20,
        "Back",
        "48px 24px",
      );
    }
    case 3: {
      const card = (v: string, title: string, subtitle: string, icon: string) => {
        const sel = s.ownershipType === v;
        return (
          <button key={v} onClick={() => set({ ownershipType: v })} className="grow col" style={{ ...selectable(sel), padding: 24, alignItems: "flex-start" }}>
            <Icon name={icon} size={32} color={sel ? CORAL : "var(--ink-soft)"} />
            <div style={{ marginTop: 18, fontSize: 17, fontWeight: 700 }}>{title}</div>
            <div style={{ marginTop: 8, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.4 }}>{subtitle}</div>
          </button>
        );
      };
      return page(
        <>
          {h1("Are you the property owner or manager?")}
          {sub("This helps us configure legal settlement ledgers, co-host permissions, and agreement documentation.", 640)}
          <div className="row" style={{ gap: 24, marginTop: 48, alignItems: "stretch" }}>
            {card("owner", "I am the Property Owner", "I legally own the property and want to manage direct payouts and channel integrations.", "person")}
            {card("manager", "I am a Property Manager", "I manage this homestay on behalf of the owner as a professional hospitality manager or co-host.", "business")}
          </div>
        </>,
        880,
        3 / 20,
        "Back",
        "48px 24px",
      );
    }
    case 4: {
      const pill = (loc: string) => {
        const sel = s.location.trim() === loc;
        return (
          <button
            key={loc}
            className="row"
            onClick={() => {
              const parts = loc.split(",");
              set({ location: loc, city: parts[0]?.trim() ?? s.city, state: parts.length > 1 ? parts[1].trim() : s.state });
              stateRef.current = { ...stateRef.current, location: loc };
              geocodeNow(loc);
            }}
            style={{ gap: 6, padding: "8px 14px", background: sel ? "var(--sage)" : "#fff", border: `${sel ? 1.5 : 1}px solid ${sel ? CORAL : "var(--border)"}`, borderRadius: "var(--r-card)", cursor: "pointer" }}
          >
            <Icon name="location_on" size={15} color={sel ? CORAL : "var(--muted)"} />
            <span style={{ fontSize: 13, fontWeight: sel ? 700 : 500, color: sel ? CORAL : "var(--ink-soft)" }}>{loc}</span>
          </button>
        );
      };
      return page(
        <>
          <div className="row" style={{ justifyContent: "center" }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: CORAL, marginRight: 12, flexShrink: 0 }} />
            {h1("Add your property address")}
          </div>
          {sub("Your address is only shared with guests after they’ve made a reservation.", 680)}
          <div style={{ position: "relative", marginTop: 36, height: 440, borderRadius: "var(--r-card)", border: "1.2px solid var(--border)", background: "var(--success-soft)", overflow: "hidden", boxShadow: "0 4px 18px rgba(38,54,75,.04)" }}>
            {/* Map starts below the address bar so the bar stays clickable. */}
            <div id="property-location-map" style={{ position: "absolute", top: 90, left: 0, right: 0, bottom: 0 }}>
              <MapView pins={s.lat != null && s.lon != null ? [{ lat: s.lat, lng: s.lon }] : []} center={s.lat != null && s.lon != null ? [s.lat, s.lon] : undefined} zoom={s.lat != null ? 15 : undefined} onPick={pickOnMap} />
            </div>
            <div style={{ position: "absolute", top: 20, left: 20, right: 20 }}>
              <div className="row" style={{ maxWidth: 620, margin: "0 auto", height: 54, padding: "0 16px", background: "#fff", borderRadius: "var(--r-button)", border: "1px solid var(--border)", boxShadow: "0 4px 14px rgba(38,54,75,.08)", gap: 12 }}>
                <Icon name="location_on" fill color="var(--ink-soft)" size={22} />
                <input
                  value={s.location}
                  placeholder="Enter Your Address"
                  onChange={(e) => {
                    set({ location: e.target.value });
                    stateRef.current = { ...stateRef.current, location: e.target.value };
                    scheduleGeocode();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") geocodeNow();
                  }}
                  style={{ flex: 1, border: "none", outline: "none", fontSize: 15, fontWeight: 600 }}
                />
                {locating ? <Spinner small style={{ margin: 10 }} /> : <IconButton icon="my_location" title="Use current location" color={CORAL} onClick={useCurrentLocation} />}
              </div>
            </div>
            <div className="row" style={{ position: "absolute", bottom: 18, left: 18, padding: "8px 14px", background: "#fff", borderRadius: "var(--r-card)", border: "1px solid var(--border)", gap: 8 }}>
              <Icon name={s.lat != null ? "check_circle" : "info"} fill={s.lat != null} size={16} color={s.lat != null ? "var(--success)" : "var(--muted)"} />
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{geoMessage ?? (s.lat != null ? "Pin placed — drag it or tap the map to fine-tune" : "Type your address or tap the map to place the pin")}</span>
            </div>
          </div>
          <div className="wrap" style={{ gap: 10, marginTop: 18 }}>
            {["Lonavala, Maharashtra", "North Goa, Goa", "Alibaug, Maharashtra", "Manali, Himachal Pradesh", "Udaipur, Rajasthan"].map(pill)}
          </div>
        </>,
        880,
        4 / 20,
        "Back",
        "44px 24px 48px",
      );
    }
    case 5:
      return page(
        <>
          {h1("Upload your property photos")}
          {sub("High-quality photos increase booking conversions by up to 40%. At least 10 photos recommended.")}
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => uploadPhotos(e.target.files).finally(() => (e.target.value = ""))} />
          <button
            id="upload-photos"
            disabled={uploading > 0}
            onClick={() => fileInput.current?.click()}
            className="col center"
            style={{ width: "100%", marginTop: 32, padding: "36px 24px", background: "#fff", border: "1.5px solid var(--border-strong)", borderRadius: 16, cursor: uploading > 0 ? "default" : "pointer", gap: 12 }}
          >
            {uploading > 0 ? <Spinner /> : <Icon name="add_photo_alternate" size={40} color={CORAL} />}
            <span style={{ fontSize: 16, fontWeight: 700 }}>{uploading > 0 ? `Uploading ${uploading} photo${uploading === 1 ? "" : "s"}…` : "Upload photos from your device"}</span>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>PNG, JPG, WebP up to 5MB each</span>
          </button>
          <div className="center" style={{ marginTop: 8 }}>
            <Button kind="text" icon="link" onClick={() => addByLinkDialog("photo")}>
              Or add a photo by link
            </Button>
          </div>
          {s.photos.length ? <div style={{ fontSize: 13, color: "var(--muted)", margin: "12px 0" }}>{`${s.photos.length} photo${s.photos.length === 1 ? "" : "s"} · tap the star to choose the cover photo`}</div> : null}
          {s.photos.length === 0 ? (
            <div style={{ marginTop: 16, padding: 24, background: "#fff", border: "1px solid var(--border)", borderRadius: 14, textAlign: "center", color: "var(--muted)" }}>No photos added yet. Upload from your device above.</div>
          ) : null}
          <div className="wrap" style={{ gap: 12 }}>
            {s.photos.map((p, i) => {
              const isCover = (s.coverPhoto ?? s.photos[0]) === p;
              return (
                <div key={`${p}-${i}`} style={{ position: "relative", width: 160, height: 120, borderRadius: 12, overflow: "hidden", background: "var(--sage)" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mediaUrl(p)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  <button
                    title="Remove photo"
                    onClick={() =>
                      setS((x) => {
                        const photos = x.photos.filter((_, j) => j !== i);
                        return { ...x, photos, coverPhoto: x.coverPhoto === p ? (photos.length ? photos[0] : null) : x.coverPhoto };
                      })
                    }
                    className="center"
                    style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: 11, background: "rgba(0,0,0,.6)", border: "none", cursor: "pointer" }}
                  >
                    <Icon name="close" size={14} color="#fff" />
                  </button>
                  <button
                    id={`cover-${i}`}
                    onClick={() => set({ coverPhoto: p })}
                    className="row"
                    style={{ position: "absolute", top: 4, left: 4, padding: "3px 6px", gap: 3, borderRadius: 8, background: isCover ? CORAL : "rgba(0,0,0,.45)", border: "none", cursor: "pointer" }}
                  >
                    <Icon name="star" fill size={13} color="#fff" />
                    {isCover ? <span style={{ fontSize: 11, fontWeight: 700, color: "#fff" }}>Cover</span> : null}
                  </button>
                </div>
              );
            })}
          </div>
        </>,
        880,
        5 / 20,
      );
    case 6:
      return page(
        <>
          {h1("Property ownership documents")}
          {sub("Upload utility bills, tax receipts, or registration deed for trust verification.")}
          <button onClick={() => addByLinkDialog("document")} className="col center" style={{ width: "100%", marginTop: 32, padding: "36px 24px", background: "#fff", border: "1.5px solid var(--border-strong)", borderRadius: 16, cursor: "pointer", gap: 12 }}>
            <Icon name="upload_file" size={36} color={CORAL} />
            <span style={{ fontSize: 16, fontWeight: 700 }}>Click to add property documents or deed</span>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>PDF, JPG, PNG up to 10MB</span>
          </button>
          <div style={{ height: 20 }} />
          {s.documents.length === 0 ? <div style={{ padding: 20, background: "#fff", border: "1px solid var(--border)", borderRadius: 14, textAlign: "center", color: "var(--muted)" }}>No documents uploaded yet (optional for drafting)</div> : null}
          {s.documents.map((doc, i) => (
            <div key={`${doc}-${i}`} className="row" style={{ marginBottom: 10, padding: "10px 16px", background: "#fff", border: "1px solid var(--border)", borderRadius: 12, gap: 12 }}>
              <Icon name="description" color={CORAL} />
              <span className="grow ellipsis" style={{ fontWeight: 600 }}>
                {doc}
              </span>
              <IconButton icon="close" size={18} color="var(--muted)" onClick={() => set({ documents: s.documents.filter((d) => d !== doc) })} />
            </div>
          ))}
        </>,
        880,
        6 / 20,
      );
    case 7:
      return page(
        <>
          {h1("How many guests can stay here?")}
          {sub("Ensure your property has sufficient bedding and amenities for this capacity.")}
          <div style={{ marginTop: 40, padding: 28, background: "#fff", border: "1px solid var(--border)", borderRadius: 16 }}>
            {counterRow("Guests allowed", s.guests, (v) => set({ guests: clamp(v, 0, 50) }))}
            <hr className="divider" style={{ margin: "18px 0" }} />
            {counterRow("Bedrooms", s.bedrooms, (v) => set({ bedrooms: clamp(v, 1, 25) }))}
            <hr className="divider" style={{ margin: "18px 0" }} />
            {counterRow("Beds", s.beds, (v) => set({ beds: clamp(v, 1, 50) }))}
            <hr className="divider" style={{ margin: "18px 0" }} />
            {counterRow("Bathrooms", s.bathrooms, (v) => set({ bathrooms: clamp(v, 1, 20) }))}
          </div>
        </>,
        680,
        7 / 20,
      );
    case 8:
      return page(
        <>
          {h1("Tell guests what amenities you offer")}
          {sub("These are popular amenities guests search for when booking.")}
          <div className="wrap" style={{ gap: 16, marginTop: 40, justifyContent: "center" }}>
            {AMENITIES.map(([name, icon]) => {
              const sel = s.amenities.includes(name);
              return (
                <button key={name} onClick={() => set({ amenities: toggle(s.amenities, name) })} className="row" style={{ gap: 10, padding: "12px 16px", background: sel ? "var(--sage)" : "#fff", border: `${sel ? 1.8 : 1}px solid ${sel ? CORAL : "var(--border-strong)"}`, borderRadius: 14, cursor: "pointer" }}>
                  <Icon name={icon} size={20} color={sel ? CORAL : "var(--ink-soft)"} />
                  <span style={{ fontSize: 14, fontWeight: sel ? 700 : 500, color: sel ? CORAL : "var(--ink)" }}>{name}</span>
                </button>
              );
            })}
          </div>
        </>,
        880,
        8 / 20,
      );
    case 9:
      return page(
        <>
          {h1("What makes your place unique?")}
          {sub("Choose up to 4 tags that best highlight your stay.")}
          <div className="wrap" style={{ gap: 12, marginTop: 40, justifyContent: "center" }}>
            {UNIQUENESS.map((t) => choiceChip(t, s.uniqueness.includes(t), () => set({ uniqueness: toggle(s.uniqueness, t, 4) })))}
          </div>
        </>,
        880,
        9 / 20,
      );
    case 10:
      return page(
        <>
          {h1("Experiences offered on-site")}
          {sub("Experiences must be hosted on-property or within a 5-minute walk.")}
          <div className="wrap" style={{ gap: 12, marginTop: 40, justifyContent: "center" }}>
            {EXPERIENCES.map((t) => choiceChip(t, s.experiences.includes(t), () => set({ experiences: toggle(s.experiences, t, 4) })))}
          </div>
        </>,
        880,
        10 / 20,
      );
    case 11:
      return page(
        <>
          {h1("Give your property a headline & story")}
          <div className="col" style={{ gap: 24, marginTop: 36 }}>
            <div>
              {label("Property Headline / Title (max 100 chars)", true)}
              {input(s.title, (v) => set({ title: v }), "e.g. Seaside Sunset Villa with Private Pool")}
            </div>
            <div>
              {label("Property Description", true)}
              {input(s.description, (v) => set({ description: v }), "Tell guests what makes your place special, nearby attractions, and comfort.", { multiline: 4 })}
            </div>
            <div>
              {label("YouTube Video or Reel Link (Optional)")}
              {input(s.videoUrl, (v) => set({ videoUrl: v }), "https://youtube.com/watch?v=... / Instagram reel link")}
            </div>
          </div>
        </>,
        720,
        11 / 20,
      );
    case 12:
      return page(
        <>
          {h1("Describe the neighbourhood")}
          {sub("Share details about surroundings, security, nearby cafes, and local attractions.")}
          <div style={{ marginTop: 32 }}>
            {label("Neighbourhood & Surroundings", true)}
            {input(s.neighbourhood, (v) => set({ neighbourhood: v }), "e.g. Located 10 minutes from Lonavala market, secluded on a quiet hill with 24/7 security.", { multiline: 5 })}
          </div>
        </>,
        720,
        12 / 20,
      );
    case 13:
      return page(
        <>
          {h1("Now, set your base price per night")}
          {sub("You can adjust seasonal rates and weekend surcharges anytime in your calendar.")}
          <div className="center" style={{ marginTop: 40 }}>
            <div className="row" style={{ padding: "24px 32px", background: "#fff", border: "1px solid var(--border)", borderRadius: 20, gap: 8 }}>
              <button type="button" aria-label="Decrease price" onClick={() => set({ price: String(Math.max(100, (Number(s.price) || 0) - 100)) })} style={{ width: 44, height: 44, borderRadius: 22, border: "1px solid var(--border)", background: "#fff", fontSize: 22, cursor: "pointer" }}>−</button>
              <span style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.05em", fontSize: 42, fontWeight: 600 }}>₹</span>
              <input
                value={s.price}
                placeholder="6500"
                inputMode="numeric"
                onChange={(e) => set({ price: e.target.value.replace(/\D/g, "").slice(0, 7) })}
                style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.05em", width: 200, border: "none", outline: "none", fontSize: 42, fontWeight: 600, textAlign: "center" }}
              />
              <span style={{ fontSize: 16, color: "var(--muted)", fontWeight: 600 }}>/ night</span>
              <button type="button" aria-label="Increase price" onClick={() => set({ price: String(Math.min(9999999, (Number(s.price) || 0) + 100)) })} style={{ width: 44, height: 44, borderRadius: 22, border: "1px solid var(--border)", background: "#fff", fontSize: 22, cursor: "pointer" }}>+</button>
            </div>
          </div>
        </>,
        720,
        13 / 20,
      );
    case 14:
      return page(
        <>
          {h1("Rooms & rates")}
          {sub("Define your property in terms of rooms and rates: each type of room you offer, who fits in and its nightly rate, with photos of each one. Renting the whole place? Add it as one room of type “Entire place”.")}
          <WizardRoomsStep
            api={app.api}
            ensureDraft={ensureDraft}
            basePrice={Number(s.price) || 0}
            onStatus={(issue, photos) => setS((x) => ({ ...x, roomsIssue: issue, photos, coverPhoto: x.coverPhoto && photos.includes(x.coverPhoto) ? x.coverPhoto : photos[0] ?? null }))}
          />
        </>,
        760,
        14 / 20,
      );
    case 15:
      return page(
        <>
          {h1("Check-in and check-out schedule")}
          {sub("Give yourself enough time between guest turnovers for cleaning and maintenance.")}
          <div className="row" style={{ gap: 24, marginTop: 40, alignItems: "flex-start" }}>
            <div className="grow">
              {label("Check-in Time", true)}
              <input type="time" value={to24h(s.checkIn)} onChange={(e) => set({ checkIn: to12h(e.target.value) })} style={{ width: "100%", padding: "14px 16px", border: "1px solid var(--border)", borderRadius: 12, fontSize: 15, background: "var(--paper)" }} />
            </div>
            <div className="grow">
              {label("Check-out Time", true)}
              <input type="time" value={to24h(s.checkOut)} onChange={(e) => set({ checkOut: to12h(e.target.value) })} style={{ width: "100%", padding: "14px 16px", border: "1px solid var(--border)", borderRadius: 12, fontSize: 15, background: "var(--paper)" }} />
            </div>
          </div>
        </>,
        720,
        15 / 20,
      );
    case 16:
      return page(
        <>
          {h1("House rules & policies")}
          <div style={{ marginTop: 28 }}>
            {switchTile("Child-friendly (2–12 yrs)", s.childFriendly, (v) => set({ childFriendly: v }))}
            {switchTile("Infant-friendly (< 2 yrs)", s.infantFriendly, (v) => set({ infantFriendly: v }))}
            {switchTile("Pets allowed", s.petsAllowed, (v) => set({ petsAllowed: v }))}
            {switchTile("Smoking allowed", s.smokingAllowed, (v) => set({ smokingAllowed: v }))}
            {switchTile("Parties or events allowed", s.partiesAllowed, (v) => set({ partiesAllowed: v }))}
            {switchTile("Instant Booking (no pre-approval)", s.instantBooking, (v) => set({ instantBooking: v }))}
            <hr className="divider" style={{ margin: "16px 0 24px" }} />
            {label("Cancellation Policy", true)}
            <div className="wrap" style={{ gap: "10px 14px" }}>
              {choiceChip("Flexible (Full refund 24h prior)", s.cancellationPolicy === "flexible", () => set({ cancellationPolicy: "flexible" }))}
              {choiceChip("Moderate (Full refund 5 days prior)", s.cancellationPolicy === "moderate", () => set({ cancellationPolicy: "moderate" }))}
            </div>
            <div style={{ marginTop: 24 }}>
              {label("House rules for guests", true)}
              {input(s.additionalRules, (v) => set({ additionalRules: v.slice(0, 1000) }), "e.g. Quiet hours after 10 PM. No outside guests after 9 PM.", { multiline: 4 })}
            </div>
          </div>
        </>,
        720,
        16 / 20,
      );
    case 17:
      return page(
        <>
          {h1("Check-in method & on-ground support")}
          <div className="col" style={{ gap: 24, marginTop: 32 }}>
            <div>
              {label("How do guests check in?", true)}
              <div className="wrap" style={{ gap: 12 }}>
                {choiceChip("Host or Caretaker greets in person", s.checkInMethod === "host_greets", () => set({ checkInMethod: "host_greets" }))}
                {choiceChip("Keypad / Smart Lock", s.checkInMethod === "keypad", () => set({ checkInMethod: "keypad" }))}
                {choiceChip("Building Staff / Security", s.checkInMethod === "staff", () => set({ checkInMethod: "staff" }))}
              </div>
            </div>
            <div>
              {label("Caretaker / Ground Manager Name", true)}
              {input(s.caretakerName, (v) => set({ caretakerName: v }), "e.g. Suresh Patil", { filter: filters.name })}
            </div>
            <div>
              {label("Caretaker Phone Number", true)}
              {input(s.caretakerPhone, (v) => set({ caretakerPhone: v }), "98765 43210", {
                prefix: "+91",
                filter: filters.indianMobile,
                inputMode: "numeric",
                error: !s.caretakerPhone.trim() || isIndianMobile(s.caretakerPhone) ? null : "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9",
              })}
              <div style={{ color: "var(--muted)", fontSize: 12, padding: "4px 14px 0" }}>Only Indian mobile numbers are accepted</div>
            </div>
          </div>
        </>,
        720,
        17 / 20,
      );
    case 18: {
      const verifyStep = (n: string, t: string) => (
        <div key={n} className="row" style={{ gap: 10, alignItems: "flex-start", marginBottom: 12 }}>
          <span className="center" style={{ width: 22, height: 22, borderRadius: 11, background: "var(--sage)", fontSize: 12, fontWeight: 700, color: CORAL, flexShrink: 0 }}>
            {n}
          </span>
          <span style={{ fontSize: 13.5, fontWeight: 500, color: "var(--ink-soft)", lineHeight: 1.35 }}>{t}</span>
        </div>
      );
      const badge = (store: string) => (
        <span key={store} className="row" style={{ gap: 6, padding: "7px 14px", background: "var(--ink)", borderRadius: 8, color: "#fff", fontSize: 11.5, fontWeight: 700 }}>
          <Icon name={store === "App Store" ? "phone_iphone" : "play_arrow"} size={16} color="#fff" />
          {store}
        </span>
      );
      return page(
        <>
          <span className="row" style={{ display: "inline-flex", gap: 6, padding: "5px 10px", background: "var(--paper)", border: "1px solid var(--border)", borderRadius: 999 }}>
            <Icon name="clock_loader_40" size={14} color="var(--muted)" />
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>Pending</span>
          </span>
          <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 30, fontWeight: 600, marginTop: 16 }}>Verify your identity</div>
          <div style={{ fontSize: 15, color: "var(--muted)", marginTop: 8, lineHeight: 1.5 }}>A quick, one-time check that keeps Bleiben safe for hosts and guests. It only takes about 1 minute.</div>
          <div style={{ marginTop: 28, padding: 24, background: "#fff", border: "1px solid var(--border)", borderRadius: 16 }}>
            <div className="row" style={{ gap: 14, alignItems: "flex-start" }}>
              <span className="center" style={{ width: 44, height: 44, borderRadius: 12, background: CORAL, flexShrink: 0 }}>
                <Icon name="home" color="#fff" />
              </span>
              <div>
                <div style={{ fontSize: 15.5, fontWeight: 700 }}>Use the Bleiben mobile app to complete profile verification.</div>
                <div style={{ fontSize: 13.5, color: "var(--muted)", marginTop: 4, lineHeight: 1.4 }}>To keep your ID private, we only collect it in our app. All you need is your ID card and a quick selfie.</div>
              </div>
            </div>
            <hr className="divider" style={{ margin: "20px 0" }} />
            <div className="wrap" style={{ gap: 24, alignItems: "flex-start" }}>
              <div className="col" style={{ alignItems: "center", gap: 8 }}>
                <div style={{ width: 140, height: 140, padding: 10, background: "#fff", border: "1px solid var(--border)", borderRadius: 12 }}>
                  <MockQr />
                </div>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>Works on iPhone and Android</span>
              </div>
              <div className="grow" style={{ minWidth: 240 }}>
                {verifyStep("1", "Scan the code with your phone camera to get the Bleiben app")}
                {verifyStep("2", "Sign in with the same account you use here")}
                {verifyStep("3", "Then open Menu → Profile & Settings → Account Verification")}
                <div className="wrap" style={{ gap: "8px 10px", marginTop: 6 }}>
                  {badge("App Store")}
                  {badge("Google Play")}
                </div>
              </div>
            </div>
          </div>
        </>,
        760,
        18 / 20,
      );
    }
    case 19: {
      const price = parseFloat(s.price) || 0;
      return page(
        <>
          {h1("Preview your listing")}
          {sub("Here is how guests and OTAs will see your listing once published.")}
          <div style={{ marginTop: 32, background: "#fff", border: "1px solid var(--border)", borderRadius: 20, overflow: "hidden", boxShadow: "0 8px 24px rgba(18,16,20,.06)" }}>
            <div className="center" style={{ height: 280, background: "var(--sage)" }}>
              {s.photos.length ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mediaUrl(s.coverPhoto ?? s.photos[0])} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              ) : (
                <div className="col center" style={{ gap: 8 }}>
                  <Icon name="photo" size={40} color="var(--hint)" />
                  <span style={{ color: "var(--muted)" }}>No photos added yet</span>
                </div>
              )}
            </div>
            <div style={{ padding: 24 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: CORAL }}>{s.propertyType}</span>
                <span style={{ fontSize: 13, fontWeight: 600 }}>★ New (0 reviews)</span>
              </div>
              <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 22, fontWeight: 600, marginTop: 8 }}>{s.title.trim() ? s.title.trim() : "Untitled Listing"}</div>
              <div style={{ fontSize: 14, color: "var(--muted)", marginTop: 6 }}>{s.location.trim() ? `📍 ${s.location.trim()}` : "📍 Location not specified"}</div>
              <div style={{ fontSize: 14, marginTop: 10 }}>{`${s.guests} guests • ${s.bedrooms} bedrooms • ${s.beds} beds • ${s.bathrooms} baths`}</div>
              <hr className="divider" style={{ margin: "16px 0" }} />
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 24, fontWeight: 600 }}>{`₹${price.toFixed(0)}`}</div>
                  <div style={{ fontSize: 12.5, color: "var(--muted)" }}>per night (excl. taxes)</div>
                </div>
                <span style={{ padding: "8px 16px", background: "var(--success-soft)", borderRadius: 999, color: "var(--success)", fontWeight: 700, fontSize: 13 }}>Ready to Activate</span>
              </div>
            </div>
          </div>
        </>,
        640,
        19 / 20,
      );
    }
    default:
      return page(
        <div className="col" style={{ alignItems: "center", textAlign: "center" }}>
          <span className="center" style={{ width: 76, height: 76, borderRadius: 38, background: "var(--success-soft)" }}>
            <Icon name="rocket_launch" size={38} color="var(--success)" />
          </span>
          <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 34, fontWeight: 600, marginTop: 20 }}>You&apos;re almost done!</div>
          {sub("Your listing is complete. Publish now to start receiving direct bookings and sync your OTAs.")}
          <div style={{ marginTop: 32, padding: 24, background: "#fff", border: "1px solid var(--border)", borderRadius: 16, textAlign: "left", alignSelf: "stretch" }}>
            <div className="row" style={{ gap: 10 }}>
              <Icon name="support_agent" color={CORAL} />
              <span style={{ fontSize: 16, fontWeight: 700 }}>Book a Quick Setup Call (Free)</span>
            </div>
            <div style={{ fontSize: 13.5, color: "var(--muted)", marginTop: 8, lineHeight: 1.45 }}>Our hospitality onboarding specialist will connect your Airbnb, Booking.com, and MMT accounts in a 1-on-1 session to eliminate double bookings.</div>
            <button className="btn outline" onClick={() => app.snack("Setup call scheduled!")} style={{ marginTop: 16, borderColor: CORAL, color: CORAL, fontWeight: 700 }}>
              Schedule Call via WhatsApp / Google Meet
            </button>
          </div>
          <button className="btn" disabled={saving} onClick={publish} style={{ marginTop: 32, minWidth: 280, minHeight: 54, fontSize: 16, fontWeight: 700, boxShadow: "0 6px 14px rgba(0,0,0,.15)" }}>
            {saving ? <Spinner small light /> : "Publish Listing Now"}
          </button>
        </div>,
        680,
        1,
      );
  }
}

/** Decorative QR (the Flutter app paints a placeholder pattern for the app download). */
function MockQr() {
  const n = 21;
  const cells: React.ReactNode[] = [];
  const finder = (x: number, y: number) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let on: boolean;
      if (finder(x, y)) {
        const fx = x >= n - 7 ? x - (n - 7) : x;
        const fy = y >= n - 7 ? y - (n - 7) : y;
        on = fx === 0 || fx === 6 || fy === 0 || fy === 6 || (fx >= 2 && fx <= 4 && fy >= 2 && fy <= 4);
      } else on = (x * 7 + y * 13 + x * y) % 3 === 0;
      if (on) cells.push(<rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="var(--ink)" />);
    }
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width="100%" height="100%" shapeRendering="crispEdges">
      {cells}
    </svg>
  );
}

function LinkDialog({ kind, close }: { kind: "photo" | "document"; close: (v?: string) => void }) {
  const [v, setV] = useState("");
  const photo = kind === "photo";
  return (
    <>
      <div className="dialog-title" style={{ fontWeight: 700, fontFamily: "var(--font-sans)" }}>
        {photo ? "Add Property Photo" : "Add Property Document"}
      </div>
      <div className="dialog-body">
        <TextField label={photo ? "Photo URL" : "Document Name or Link"} placeholder={photo ? "https://example.com/property.jpg" : "e.g. Electricity_Bill_2024.pdf"} value={v} onChange={setV} autoFocus />
        <Button kind="text" icon={photo ? "auto_awesome" : "description"} onClick={() => setV(photo ? "https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=800" : "Property_Registration_Deed.pdf")} style={{ marginTop: 12 }}>
          {photo ? "Insert Sample Photo" : "Insert Sample: Deed.pdf"}
        </Button>
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button onClick={() => close(v.trim() || undefined)}>{photo ? "Add Photo" : "Add Document"}</Button>
      </div>
    </>
  );
}
