/** Properties module models + API (port of properties_controller.dart). */
import { ApiClient, ApiException, Json } from "@/lib/api";
import { roleFromApi, OrgRoleValue } from "@/lib/auth";

export interface Room {
  id: number;
  name: string;
  type: string;
  maxAdults: number;
  maxChildren: number;
  unitCount: number;
  basePrice: number | null;
  extraGuestCharge: number | null;
  effectivePrice: number;
  amenities: string[];
  status: string;
}

export const roomTypes: Record<string, string> = {
  room: "Private room",
  suite: "Suite",
  entire_place: "Entire place",
  cottage: "Cottage",
  villa: "Villa",
  tent: "Tent",
  dorm_bed: "Dorm bed",
};

export const roomMaxGuests = (r: Room) => r.maxAdults + r.maxChildren;
export const roomTypeLabel = (r: Room) => roomTypes[r.type] ?? r.type;

const roomFromJson = (j: Json): Room => ({
  id: Number(j.id),
  name: j.name ?? "",
  type: j.room_type ?? "room",
  maxAdults: j.max_adults ?? 2,
  maxChildren: j.max_children ?? 0,
  unitCount: j.unit_count ?? 1,
  basePrice: j.base_price ?? null,
  extraGuestCharge: j.extra_guest_charge ?? null,
  effectivePrice: j.effective_price ?? 0,
  amenities: j.amenities ?? [],
  status: j.status ?? "active",
});

/**
 * Channex billing tracks. Hotel-type properties are billed per property;
 * vacation rentals per unit. The API sends `billing_track` on every property.
 */
export type BillingTrack = "hotel" | "vacation_rental";
export const TRACK_SECTIONS: { track: BillingTrack; title: string; subtitle: string; icon: string }[] = [
  { track: "hotel", title: "Hotels", subtitle: "Hotels, B&Bs, lodges and resorts · channels billed per property", icon: "hotel" },
  { track: "vacation_rental", title: "Vacation rentals", subtitle: "Homes, villas, apartments and cottages · channels billed per unit", icon: "cottage" },
];
export const trackOf = (j: Json): BillingTrack => (j?.billing_track === "hotel" ? "hotel" : "vacation_rental");
/** Items split by track, hotel track first; empty sections are left out. */
export function groupByTrack<T>(items: T[], track: (item: T) => BillingTrack) {
  return TRACK_SECTIONS.map((s) => ({ ...s, items: items.filter((i) => track(i) === s.track) })).filter((s) => s.items.length > 0);
}

/** A property as listed in the Host Control Center (`/api/properties`). */
export interface PropertySummary {
  /** Full API payload (used to reopen the listing wizard on this property). */
  raw: Json;
  id: number;
  serialId: string;
  title: string;
  city: string;
  location: string;
  status: string;
  propertyType: string;
  /** Channex billing track: hotel (per property) or vacation_rental (per unit). */
  billingTrack: BillingTrack;
  /** The property_type Bleiben sends to Channex. */
  channexPropertyType: string;
  channelConnected: boolean;
  currentStep: string;
  basePrice: number;
  extraGuestCharge: number;
  advancePercent: number;
  guests: number;
  coverPhoto: string | null;
  bookingUrl: string | null;
  /** Booking link takes paid bookings straight away (else: booking requests). */
  instantBooking: boolean;
  roomCount: number;
  unitCount: number;
  rooms: Room[];
}

export function propertyFromJson(j: Json): PropertySummary {
  const rooms = ((j.rooms as Json[]) ?? []).map(roomFromJson);
  return {
    raw: j,
    id: Number(j.id),
    serialId: j.propertySerialId ?? "",
    title: j.title ?? "",
    city: j.city ?? "",
    location: j.location ?? "",
    status: j.status ?? "draft",
    propertyType: j.propertyType ?? "",
    billingTrack: trackOf(j),
    channexPropertyType: j.channex_property_type ?? "",
    channelConnected: Boolean(j.channel_connected),
    currentStep: j.current_step ?? "",
    basePrice: j.basePrice ?? 0,
    extraGuestCharge: j.extraGuestCharge ?? 0,
    advancePercent: j.advancePercent ?? 0,
    guests: j.capacity?.guests ?? 0,
    coverPhoto: j.coverPhoto ?? null,
    bookingUrl: j.booking_url ?? null,
    instantBooking: (j.instantBooking ?? j.instant_booking) !== false,
    roomCount: j.room_count ?? ((j.rooms as Json[])?.length ?? 0),
    unitCount: j.unit_count ?? ((j.rooms as Json[]) ?? []).reduce((n: number, r: Json) => n + Number(r.unit_count), 0),
    rooms,
  };
}

export const isLive = (p: PropertySummary) => p.status === "activated";
export const displayTitle = (p: PropertySummary) => (p.title ? p.title : "Untitled draft");
export function statusLabel(status: string) {
  switch (status) {
    case "activated":
      return "Published";
    case "deactivated":
      return "Unpublished";
    case "declined":
      return "Declined";
    default:
      return "Draft";
  }
}

export interface ActivityEntry {
  action: string;
  userName: string;
  fields: string[];
  at: Date | null;
}
export function activityLabel(a: ActivityEntry) {
  const f = a.fields.join(", ");
  switch (a.action) {
    case "created_draft":
      return "Created the draft";
    case "updated":
    case "updated_step":
      return "Updated the listing";
    case "published":
      return "Published the booking page";
    case "unpublished":
      return "Took the booking page offline";
    case "room_added":
      return `Added room ${f}`;
    case "room_updated":
      return `Edited room ${f}`;
    case "room_archived":
      return `Archived room ${f}`;
    case "cloned":
      return "Created as a copy";
    case "deleted":
      return "Archived the property";
    default:
      return a.action;
  }
}

/** A group of listings: one parent and its child listings. */
export interface PropertyCluster {
  id: number;
  name: string;
  parentId: number;
  propertyIds: number[];
}

export interface TeamMember {
  id: number;
  role: OrgRoleValue;
  status: string;
  expired: boolean;
  name: string;
  email: string | null;
  phone: string | null;
}
export const teamMemberFromJson = (j: Json): TeamMember => ({
  id: Number(j.id),
  role: roleFromApi(j.role),
  status: j.status,
  expired: j.expired ?? false,
  name: j.user?.name ?? "",
  email: j.user?.email ?? j.invited_email ?? null,
  phone: j.user?.phone ?? null,
});
export const memberDisplayName = (m: TeamMember) => (m.name ? m.name : (m.email ?? m.phone ?? "Member"));

/** Properties API (list with search and status filter, plus per-property actions). */
export class PropertiesApi {
  constructor(public api: ApiClient) {}

  async list(query: string, status: string): Promise<PropertySummary[]> {
    const params = [...(query.trim() ? [`q=${encodeURIComponent(query.trim())}`] : []), ...(status !== "all" ? [`status=${status}`] : [])];
    const data = (await this.api.get(`/api/properties${params.length ? `?${params.join("&")}` : ""}`)) as Json[];
    return data.map(propertyFromJson);
  }
  async fetch(id: number) {
    return propertyFromJson(await this.api.get(`/api/properties/${id}`));
  }
  async activity(id: number): Promise<ActivityEntry[]> {
    return ((await this.api.get(`/api/properties/${id}/activity`)) as Json[]).map((j) => ({
      action: j.action ?? "",
      userName: j.user_name ?? "",
      fields: ((j.fields as Json[]) ?? []).map((e) => `${e}`),
      at: j.at ? new Date(j.at) : null,
    }));
  }
  publish(id: number) {
    return this.guard(() => this.api.post(`/api/properties/${id}/publish`, {}));
  }
  unpublish(id: number) {
    return this.guard(() => this.api.post(`/api/properties/${id}/unpublish`, {}));
  }
  saveRoom(propertyId: number, body: Record<string, Json>, roomId?: number) {
    return this.guard(() => (roomId == null ? this.api.post(`/api/properties/${propertyId}/rooms`, body) : this.api.patch(`/api/properties/${propertyId}/rooms/${roomId}`, body)));
  }
  archiveRoom(propertyId: number, roomId: number) {
    return this.guard(() => this.api.delete(`/api/properties/${propertyId}/rooms/${roomId}`));
  }
  /** Copies a property (and its rooms) into a new draft; returns it. */
  async clone(id: number) {
    return propertyFromJson(await this.api.post(`/api/properties/clone/${id}`, {}));
  }
  /** Deletes (archives) a property; its booking page goes offline. */
  delete(id: number) {
    return this.guard(() => this.api.delete(`/api/properties/${id}`));
  }
  setInstantBooking(id: number, on: boolean) {
    return this.guard(() => this.api.patch(`/api/properties/${id}`, { instantBooking: on }));
  }
  async clusters(): Promise<PropertyCluster[]> {
    return ((await this.api.get("/api/properties/clusters")) as Json[]).map((c) => ({
      id: Number(c.id),
      name: c.name ?? "",
      parentId: Number(c.parent_id),
      propertyIds: ((c.property_ids as Json[]) ?? []).map(Number),
    }));
  }
  /** All properties regardless of the list filters (cluster editor). */
  async all() {
    return ((await this.api.get("/api/properties")) as Json[]).map(propertyFromJson);
  }
  saveCluster(o: { id?: number; name: string; parentId: number; propertyIds: number[] }) {
    const body = { name: o.name, parent_id: o.parentId, property_ids: o.propertyIds };
    return this.guard(() => (o.id == null ? this.api.post("/api/properties/clusters", body) : this.api.patch(`/api/properties/clusters/${o.id}`, body)));
  }
  deleteCluster(id: number) {
    return this.guard(() => this.api.delete(`/api/properties/clusters/${id}`));
  }

  /** Returns the error message, or null on success. */
  private async guard(call: () => Promise<unknown>): Promise<string | null> {
    try {
      await call();
      return null;
    } catch (e) {
      if (e instanceof ApiException) return e.message;
      throw e;
    }
  }
}

export const moneyPlain = (v: number) => `₹${v.toFixed(Math.trunc(v) === v ? 0 : 2)}`;
