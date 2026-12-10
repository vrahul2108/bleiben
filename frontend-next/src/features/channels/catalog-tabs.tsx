"use client";

// Channel Manager › Properties and Rooms & rates (Channex-style catalogue).
// Rooms = Channex room types; each room has its main rate plan plus any extra
// (manual or derived) plans, with cancellation policies and tax sets.

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/components/app-provider";
import { Button, Chip, Empty, ErrorBox, Icon, IconButton, Loading, SelectField, Switch, Tabs, TextField } from "@/components/ui";
import type { ApiClient, Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { fileToBase64 } from "@/lib/geo";
import { money } from "../bookings/api";
import { errorText } from "../bookings/dialogs";
import { groupByTrack, trackOf } from "../properties/model";

const BASE = "/api/channels/channex/catalog";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "THB", "AUD", "CAD", "JPY"].map((c) => ({ value: c, label: c }));
const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Bangkok", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Australia/Sydney", "UTC"].map((z) => ({ value: z, label: z }));
const label = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const ROOM_FACILITIES = ["Air conditioning", "Heating", "Private bathroom", "Balcony", "Garden view", "Sea view", "Mountain view", "Kitchenette", "Mini fridge", "TV", "Wi-Fi", "Work desk", "Wardrobe", "Hair dryer", "Kettle", "Bathtub", "Iron", "Safe"];
const MODIFIERS = [
  { value: "increase_by_percent", label: "Increase by %" },
  { value: "decrease_by_percent", label: "Decrease by %" },
  { value: "increase_by_amount", label: "Increase by amount" },
  { value: "decrease_by_amount", label: "Decrease by amount" },
];
const TAX_LOGIC = ["percent", "per_room", "per_person", "per_night", "per_person_per_night", "per_booking"].map((v) => ({ value: v, label: label(v) }));

function useLoad(fn: () => Promise<Json>, deps: React.DependencyList) {
  const [data, setData] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = React.useCallback(async () => {
    setError(null);
    try {
      setData(await fn());
    } catch (e) {
      setError(errorText(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, load };
}

/** Right-hand drawer: title, optional tabs, scrolling body, Save pinned at the bottom. */
function Sheet({ title, close, tabs, tab, onTab, children, onSave, busy, error }: { title: string; close: () => void; tabs?: string[]; tab?: number; onTab?: (i: number) => void; children: React.ReactNode; onSave?: () => void; busy?: boolean; error?: string | null }) {
  return (
    <div className="col" style={{ height: "100%" }}>
      <div className="row" style={{ gap: 8, padding: "16px 20px", borderBottom: "1px solid var(--border)" }}>
        <IconButton icon="close" title="Close" onClick={close} />
        <div style={{ fontWeight: 700, fontSize: 17 }}>{title}</div>
      </div>
      {tabs ? <Tabs tabs={tabs} index={tab ?? 0} onChange={onTab ?? (() => {})} style={{ padding: "0 20px" }} /> : null}
      <div className="grow col" style={{ overflow: "auto", padding: "18px 20px", gap: 14 }}>
        {children}
      </div>
      {onSave ? (
        <div className="col" style={{ padding: "12px 20px 18px", borderTop: "1px solid var(--border)", gap: 8 }}>
          {error ? <div style={{ color: "var(--danger)", fontSize: 13, fontWeight: 600 }}>{error}</div> : null}
          <Button block busy={busy} onClick={onSave} id="sheet-save">
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const Section = ({ children }: { children: React.ReactNode }) => (
  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".04em", borderBottom: "1px solid var(--border)", paddingBottom: 6, marginTop: 6 }}>{children}</div>
);
const numStr = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const digits = (v: string) => v.replace(/[^\d]/g, "");
const decimal = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");

// ═════════════════════════════ Properties ═════════════════════════════════════
export function PropertiesTab({ api, canWrite, onChanged }: { api: ApiClient; canWrite: boolean; onChanged: () => void }) {
  const app = useApp();
  const router = useRouter();
  const [q, setQ] = useState("");
  const { data, error, load } = useLoad(() => api.get(`${BASE}/properties`), [api]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  const rows = ((data.properties as Json[]) ?? []).filter((p) => !q.trim() || `${p.title} ${p.city ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const edit = (p: Json) =>
    app.openSide((close) => <PropertyEditor api={api} property={p} meta={data} close={(saved) => (close(), saved ? (load(), onChanged()) : null)} />, { width: 620 });

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="grow" style={{ minWidth: 220 }}>
          <TextField dense label="Search" value={q} onChange={setQ} prefix={<Icon name="search" size={18} />} />
        </div>
        <Button kind="outline" icon="refresh" onClick={load}>
          Refresh
        </Button>
        {canWrite ? (
          <Button icon="add_circle" onClick={() => router.push("/list-property")}>
            Create
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <Empty icon="holiday_village" title="No properties" subtitle="Create a property, publish it, then connect it to your channels." />
      ) : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="cm-table" id="cm-properties">
            <thead>
              <tr>
                <th>Title</th>
                <th>Location</th>
                <th>Currency</th>
                <th>Rooms</th>
                <th>Channex type</th>
                <th>Channels</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {groupByTrack(rows, trackOf).map((sec) => (
                <React.Fragment key={sec.track}>
                  <tr className="cm-track-head" id={`cm-track-${sec.track}`}>
                    <td colSpan={7} style={{ background: "var(--mist)", fontWeight: 700 }}>
                      {`${sec.title} (${sec.items.length})`}
                      <span className="muted" style={{ fontWeight: 400, fontSize: 12.5, marginLeft: 8 }}>{sec.subtitle}</span>
                    </td>
                  </tr>
                  {sec.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{p.title}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>{p.status === "activated" ? "Published" : "Draft"}</div>
                  </td>
                  <td>{[p.city, p.state, p.country].filter(Boolean).join(", ") || "—"}</td>
                  <td>{p.currency}</td>
                  <td>{`${p.rooms} room${p.rooms === 1 ? "" : "s"} · ${p.units} unit${p.units === 1 ? "" : "s"}`}</td>
                  <td>{label(String(p.channex_property_type ?? p.property_type ?? ""))}</td>
                  <td>{p.connected ? <span style={{ color: "var(--success)", fontWeight: 600 }}>Connected</span> : <span className="muted">Not connected</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    <Button small kind="text" icon="edit" onClick={() => edit(p)} disabled={!canWrite}>
                      Edit
                    </Button>
                  </td>
                </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PropertyEditor({ api, property, meta, close }: { api: ApiClient; property: Json; meta: Json; close: (saved?: boolean) => void }) {
  const app = useApp();
  const [tab, setTab] = useState(0);
  const [f, setF] = useState<Json>(() => ({ ...property, latitude: numStr(property.latitude), longitude: numStr(property.longitude), settings: { ...property.settings, min_price: numStr(property.settings?.min_price), max_price: numStr(property.settings?.max_price) } }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, [k]: v }));
  const setS = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, settings: { ...x.settings, [k]: v } }));

  const validate = () => {
    if (!String(f.title ?? "").trim()) return "Enter the property title";
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return "Enter a valid email";
    if (f.phone && !/^[+\d][\d\s-]{5,}$/.test(f.phone)) return "Enter a valid phone number";
    if (f.latitude && (Number(f.latitude) < -90 || Number(f.latitude) > 90)) return "Latitude must be between -90 and 90";
    if (f.longitude && (Number(f.longitude) < -180 || Number(f.longitude) > 180)) return "Longitude must be between -180 and 180";
    if (f.settings.min_price && f.settings.max_price && Number(f.settings.max_price) < Number(f.settings.min_price)) return "Maximum price must be above the minimum price";
    return null;
  };
  const save = async () => {
    const v = validate();
    setErr(v);
    if (v) return;
    setBusy(true);
    try {
      const r = await api.put(`${BASE}/properties/${property.id}`, {
        ...f,
        latitude: f.latitude === "" ? null : Number(f.latitude),
        longitude: f.longitude === "" ? null : Number(f.longitude),
        settings: { ...f.settings, min_price: f.settings.min_price === "" ? null : Number(f.settings.min_price), max_price: f.settings.max_price === "" ? null : Number(f.settings.max_price) },
      });
      app.snack(r.push_error ? `Saved. Channels not updated: ${r.push_error}` : r.pushed ? "Saved and sent to your channels" : "Saved");
      close(true);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Edit property" close={() => close()} tabs={["General", "Location", "Settings", "Content"]} tab={tab} onTab={setTab} onSave={save} busy={busy} error={err}>
      {tab === 0 ? (
        <>
          <TextField id="prop-title" label="Title *" value={f.title ?? ""} onChange={set("title")} maxLength={255} />
          <SelectField label="Property type" value={f.property_type ?? ""} options={[
            { value: "", label: "From the listing type" },
            ...(((meta.property_type_options as Json[]) ?? ((meta.property_types as string[]) ?? []).map((t) => ({ value: t, label: label(t) }))) as Json[]).map((o) => ({
              value: String(o.value),
              label: o.track ? `${o.label} · ${o.track === "hotel" ? "hotel, billed per property" : "vacation rental, billed per unit"}` : String(o.label),
            })),
          ]} onChange={set("property_type")} />
          <div className="row" style={{ gap: 12 }}>
            <SelectField label="Currency *" value={f.currency} options={CURRENCIES} onChange={set("currency")} style={{ flex: 1 }} />
            <SelectField label="Timezone *" value={f.timezone} options={TIMEZONES} onChange={set("timezone")} style={{ flex: 1 }} />
          </div>
          <TextField label="Email" value={f.email ?? ""} onChange={set("email")} type="email" />
          <TextField label="Phone" value={f.phone ?? ""} onChange={set("phone")} inputMode="tel" />
          <TextField label="Website" value={f.website ?? ""} onChange={set("website")} />
        </>
      ) : tab === 1 ? (
        <>
          <TextField label="Country (2-letter code)" value={f.country ?? ""} onChange={(v) => set("country")(v.toUpperCase().slice(0, 2))} />
          <TextField label="State" value={f.state ?? ""} onChange={set("state")} />
          <TextField label="City" value={f.city ?? ""} onChange={set("city")} />
          <TextField label="Address" value={f.address ?? ""} onChange={set("address")} />
          <TextField label="Zip code" value={f.zip_code ?? ""} onChange={set("zip_code")} />
          <div className="row" style={{ gap: 12 }}>
            <TextField label="Latitude" value={f.latitude} onChange={(v) => set("latitude")(v.replace(/[^\d.-]/g, ""))} style={{ flex: 1 }} />
            <TextField label="Longitude" value={f.longitude} onChange={(v) => set("longitude")(v.replace(/[^\d.-]/g, ""))} style={{ flex: 1 }} />
          </div>
        </>
      ) : tab === 2 ? (
        <>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <div style={{ fontWeight: 600 }}>Allow availability auto-update</div>
              <div className="muted" style={{ fontSize: 12.5 }}>Bookings lower availability on every channel automatically.</div>
            </div>
            <Switch checked={f.settings.allow_availability_autoupdate !== false} onChange={setS("allow_availability_autoupdate")} />
          </div>
          <SelectField
            label="Min stay type"
            value={f.settings.min_stay_type ?? "both"}
            options={[
              { value: "both", label: "Both (arrival and through)" },
              { value: "arrival", label: "Arrival" },
              { value: "through", label: "Through" },
            ]}
            onChange={setS("min_stay_type")}
          />
          <div className="row" style={{ gap: 12 }}>
            <TextField label="Min price" value={f.settings.min_price} onChange={(v) => setS("min_price")(decimal(v))} prefixText={f.currency} style={{ flex: 1 }} />
            <TextField label="Max price" value={f.settings.max_price} onChange={(v) => setS("max_price")(decimal(v))} prefixText={f.currency} style={{ flex: 1 }} />
          </div>
        </>
      ) : (
        <>
          <TextField label="Description" value={f.description ?? ""} onChange={set("description")} multiline rows={5} maxLength={5000} showCounter />
          <TextField label="Important information" value={f.important_information ?? ""} onChange={set("important_information")} multiline rows={4} maxLength={5000} />
          <div className="muted" style={{ fontSize: 12.5 }}>{`${property.photos} photo${property.photos === 1 ? "" : "s"}. Manage property photos from the property's page.`}</div>
        </>
      )}
    </Sheet>
  );
}

// ═════════════════════════════ Rooms & rates ══════════════════════════════════
export function RoomsRatesTab({ api, property, canWrite, onConnect }: { api: ApiClient; property: Json; canWrite: boolean; onConnect: () => void }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, error, load } = useLoad(() => api.get(`${BASE}/room-types?property_id=${property.id}`), [api, property.id]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  const rooms = (data.rooms as Json[]) ?? [];
  const shown = rooms.filter((r) => !q.trim() || String(r.title).toLowerCase().includes(q.trim().toLowerCase()));
  const allPlans = rooms.flatMap((r) => (r.rate_plans as Json[]).map((p) => ({ ...p, room: r.title })));

  const sheet = (node: (close: (saved?: boolean) => void) => React.ReactNode) =>
    app.openSide((close) => node((saved) => (close(), saved ? load() : null)), { width: 620 });
  const editRoom = (room?: Json) => sheet((close) => <RoomEditor api={api} property={property} room={room} close={close} />);
  const editPlan = (room: Json, plan?: Json) => sheet((close) => <RatePlanEditor api={api} property={property} room={room} plan={plan} meta={data} allPlans={allPlans} close={close} onMetaChanged={load} />);

  const removeRoom = async (room: Json) => {
    if (!(await app.confirm({ title: `Remove ${room.title}?`, message: "The room and its rate plans stop selling on every channel. Past bookings are kept.", confirm: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.delete(`${BASE}/room-types/${room.id}`);
      app.snack("Room removed");
      load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const fullSync = async () => {
    if (!(await app.confirm({ title: "Send everything again?", message: "Every room's next 500 days of availability, prices and stay rules go to your channels in one go. You can do this once a day.", confirm: "Send everything" }))) return;
    setBusy(true);
    try {
      const r = await api.post(`/api/channels/channex/properties/${property.id}/full-sync`, {});
      app.snack(`Sent ${r.rooms} room${r.rooms === 1 ? "" : "s"} · 500 days`);
      load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const removePlan = async (plan: Json) => {
    if (!(await app.confirm({ title: `Remove ${plan.title}?`, message: "It stops selling on every channel.", confirm: "Remove", danger: true }))) return;
    try {
      await api.delete(`${BASE}/rate-plans/${plan.id}`);
      app.snack("Rate plan removed");
      load();
    } catch (e) {
      app.snack(errorText(e));
    }
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      {!data.property.connected ? (
        <div className="cm-banner">
          <Icon name="link_off" color="var(--warning-ink)" />
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{`${property.title} isn't on any channel yet`}</div>
            <div className="muted" style={{ fontSize: 13.5 }}>Rooms and rates you set up here are sent to your channels as soon as you connect one.</div>
          </div>
          <Button small kind="outline" onClick={onConnect}>
            Connect a channel
          </Button>
        </div>
      ) : null}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="grow" style={{ minWidth: 220 }}>
          <TextField dense label="Search" value={q} onChange={setQ} prefix={<Icon name="search" size={18} />} />
        </div>
        <Button kind="outline" icon="refresh" onClick={load}>
          Refresh
        </Button>
        {canWrite && data.property.connected ? (
          <Button kind="outline" icon="cloud_sync" id="full-sync" busy={busy} onClick={fullSync} title={data.property.full_sync_at ? `Last full sync: ${new Date(data.property.full_sync_at).toLocaleString()}` : "No full sync yet"}>
            Full sync
          </Button>
        ) : null}
        {canWrite ? (
          <Button icon="add_circle" id="room-create" onClick={() => editRoom()}>
            Create
          </Button>
        ) : null}
      </div>
      <div className="muted" style={{ fontSize: 13 }}>Day-by-day prices, blocks and stay rules are set in Calendar and sent to your channels within half a minute.</div>
      {shown.length === 0 ? (
        <Empty icon="bed" title="You don't have any rooms yet" subtitle="It's a good time to create one." />
      ) : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="cm-table" id="cm-rooms">
            <thead>
              <tr>
                <th style={{ width: 36 }} />
                <th>Title</th>
                <th>Count of rooms</th>
                <th>Occupancy</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <React.Fragment key={r.id}>
                  <tr className="cm-click" onClick={() => setOpen(open === r.id ? null : r.id)}>
                    <td>
                      <Icon name={open === r.id ? "remove" : "add"} size={18} />
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.title}</div>
                      {!r.synced && data.property.connected ? <div style={{ fontSize: 12, color: "var(--warning-ink)" }}>Not on channels yet</div> : null}
                    </td>
                    <td>{r.count_of_rooms}</td>
                    <td>{`A:${r.occ_adults} C:${r.occ_children} I:${r.occ_infants}`}</td>
                    <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                      {canWrite ? <RowActions busy={busy} items={[["Edit", "edit", () => editRoom(r)], ["Create rate", "add", () => editPlan(r)], ["Remove", "delete", () => removeRoom(r)]]} /> : null}
                    </td>
                  </tr>
                  {open === r.id ? (
                    <tr>
                      <td colSpan={5} style={{ background: "var(--canvas)", padding: 0 }}>
                        {(r.rate_plans as Json[]).length === 0 ? (
                          <div className="muted" style={{ padding: 16, textAlign: "center" }}>No Rate Plans found</div>
                        ) : (
                          <table className="cm-table" style={{ margin: 0 }}>
                            <thead>
                              <tr>
                                <th>Rate plan</th>
                                <th>Mode</th>
                                <th>Sell mode</th>
                                <th>Default rate</th>
                                <th>Meal</th>
                                <th>Policy / tax</th>
                                <th />
                              </tr>
                            </thead>
                            <tbody>
                              {(r.rate_plans as Json[]).map((p) => (
                                <tr key={p.id}>
                                  <td>
                                    <div style={{ fontWeight: 600 }}>{p.title}</div>
                                    {p.is_primary ? <div className="muted" style={{ fontSize: 12 }}>Main plan</div> : null}
                                  </td>
                                  <td>{p.rate_mode === "derived" ? `Derived · ${MODIFIERS.find((m) => m.value === p.derived?.modifier)?.label ?? ""} ${p.derived?.value ?? ""}` : "Manual"}</td>
                                  <td>{p.sell_mode === "per_person" ? "Per person" : "Per room"}</td>
                                  <td>{p.rate_mode === "derived" ? <span title="Follows its parent plan">{`${money(p.effective_rate ?? 0)}`}</span> : money(p.default_rate)}</td>
                                  <td>{p.meal_label}</td>
                                  <td className="muted" style={{ fontSize: 12.5 }}>{[p.cancellation_policy, p.tax_set].filter(Boolean).join(" · ") || "—"}</td>
                                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                                    {canWrite ? (
                                      <>
                                        <IconButton small icon="edit" title="Edit" onClick={() => editPlan(r, p)} />
                                        {!p.is_primary ? <IconButton small icon="delete" title="Remove" color="var(--danger)" onClick={() => removePlan(p)} /> : null}
                                      </>
                                    ) : null}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RowActions({ items, busy }: { items: [string, string, () => void][]; busy?: boolean }) {
  // The menu is fixed to the viewport so the table's scroll box can't clip it.
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);
  const openMenu = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const height = items.length * 38 + 8;
    const below = r.bottom + 4 + height <= window.innerHeight;
    setPos({ right: Math.max(8, window.innerWidth - r.right), ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }) });
  };
  useEffect(() => {
    if (!pos) return;
    const shut = () => setPos(null);
    window.addEventListener("resize", shut);
    window.addEventListener("scroll", shut, true);
    return () => {
      window.removeEventListener("resize", shut);
      window.removeEventListener("scroll", shut, true);
    };
  }, [pos]);
  return (
    <div ref={ref} style={{ display: "inline-block" }}>
      <Button small kind="text" disabled={busy} onClick={() => (pos ? setPos(null) : openMenu())}>
        Actions <Icon name={pos ? "expand_less" : "expand_more"} size={16} />
      </Button>
      {pos ? (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 60 }} onClick={() => setPos(null)} />
          <div className="card col cm-row-menu" role="menu" style={{ position: "fixed", ...pos, zIndex: 61, minWidth: 160, padding: 4, boxShadow: "0 8px 24px rgba(0,0,0,.12)" }}>
            {items.map(([t, icon, fn]) => (
              <button
                key={t}
                role="menuitem"
                className="row"
                style={{ gap: 8, padding: "8px 10px", border: "none", background: "none", cursor: "pointer", textAlign: "left", color: icon === "delete" ? "var(--danger)" : "var(--ink)", borderRadius: 6 }}
                onClick={() => {
                  setPos(null);
                  fn();
                }}
              >
                <Icon name={icon} size={18} />
                {t}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

// ── Room (room type) ──
function RoomEditor({ api, property, room, close }: { api: ApiClient; property: Json; room?: Json; close: (saved?: boolean) => void }) {
  const app = useApp();
  const [tab, setTab] = useState(0);
  const [f, setF] = useState<Json>(() => ({
    title: room?.title ?? "",
    room_kind: room?.room_kind ?? "room",
    count_of_rooms: numStr(room?.count_of_rooms ?? 1),
    occ_adults: numStr(room?.occ_adults ?? 2),
    occ_children: numStr(room?.occ_children ?? 0),
    occ_infants: numStr(room?.occ_infants ?? 0),
    description: room?.description ?? "",
    facilities: room?.facilities ?? [],
    photos: room?.photos ?? [],
  }));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, [k]: v }));
  const fileRef = React.useRef<HTMLInputElement>(null);

  const validate = () => {
    if (!f.title.trim()) return "Enter the room title";
    if (!(Number(f.count_of_rooms) >= 1)) return "Count of rooms must be at least 1";
    if (!(Number(f.occ_adults) >= 1)) return "Adult spaces must be at least 1";
    if (f.occ_children === "" || f.occ_infants === "") return "Enter children and cot spaces (0 if none)";
    return null;
  };
  const save = async () => {
    const v = validate();
    setErr(v);
    if (v) return setTab(0);
    setBusy(true);
    try {
      const body = { ...f, property_id: property.id, count_of_rooms: Number(f.count_of_rooms), occ_adults: Number(f.occ_adults), occ_children: Number(f.occ_children), occ_infants: Number(f.occ_infants) };
      const r = room ? await api.put(`${BASE}/room-types/${room.id}`, body) : await api.post(`${BASE}/room-types`, body);
      app.snack(r.push_error ? `Saved. Channels not updated: ${r.push_error}` : room ? "Room saved" : "Room created");
      close(true);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const upload = async (files: FileList | null) => {
    if (!files) return;
    for (const file of [...files].slice(0, 10 - f.photos.length)) {
      if (file.size > 5 * 1024 * 1024) {
        setErr(`${file.name} is larger than 5 MB`);
        continue;
      }
      setUploading((u) => u + 1);
      try {
        const r = await api.post(`/api/properties/${property.id}/photos`, { data: await fileToBase64(file) });
        setF((x: Json) => ({ ...x, photos: [...x.photos, r.url] }));
      } catch (e) {
        setErr(errorText(e));
      } finally {
        setUploading((u) => u - 1);
      }
    }
  };

  return (
    <Sheet title={room ? "Edit Room" : "Create Room"} close={() => close()} tabs={["General", "Content"]} tab={tab} onTab={setTab} onSave={save} busy={busy || uploading > 0} error={err}>
      {tab === 0 ? (
        <>
          <TextField label="Property" value={property.title} readOnly />
          <TextField id="room-title" label="Title *" value={f.title} onChange={set("title")} maxLength={60} />
          <SelectField
            label="Type of room"
            value={f.room_kind}
            options={[
              { value: "room", label: "Room" },
              { value: "dorm", label: "Dorm" },
            ]}
            onChange={set("room_kind")}
          />
          <TextField id="room-count" label="Count of rooms *" value={f.count_of_rooms} onChange={(v) => set("count_of_rooms")(digits(v))} inputMode="numeric" />
          <Section>Occupancy settings</Section>
          <div className="muted" style={{ fontSize: 13 }}>Adult beds can sleep adults and children; child beds are for children only. Example: a family room with 1 double bed and 2 single beds has 4 adult spaces and 0 children spaces.</div>
          <TextField id="room-adults" label="Adult spaces *" value={f.occ_adults} onChange={(v) => set("occ_adults")(digits(v))} inputMode="numeric" helper="Spaces where adults can sleep (children can sleep there too)" />
          <TextField id="room-children" label="Children spaces *" value={f.occ_children} onChange={(v) => set("occ_children")(digits(v))} inputMode="numeric" helper="Spaces where only children can sleep, e.g. child bunk beds" />
          <TextField id="room-infants" label="Cot spaces *" value={f.occ_infants} onChange={(v) => set("occ_infants")(digits(v))} inputMode="numeric" helper="Spaces where only infants can sleep, e.g. cot beds" />
        </>
      ) : (
        <>
          <TextField label="Description" value={f.description} onChange={set("description")} multiline rows={4} maxLength={2000} />
          <div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Facilities</div>
            <div className="wrap" style={{ gap: 6 }}>
              {ROOM_FACILITIES.map((x) => (
                <Chip key={x} selected={f.facilities.includes(x)} onClick={() => set("facilities")(f.facilities.includes(x) ? f.facilities.filter((y: string) => y !== x) : [...f.facilities, x])}>
                  {x}
                </Chip>
              ))}
            </div>
          </div>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div style={{ fontWeight: 600 }}>Photos</div>
            <div className="muted" style={{ fontSize: 12.5 }}>{`${f.photos.length} / 10`}</div>
          </div>
          <div className="wrap" style={{ gap: 10 }}>
            {f.photos.map((p: string) => (
              <div key={p} style={{ position: "relative", width: 120, height: 90, borderRadius: 8, overflow: "hidden", border: "1px solid var(--border)" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaUrl(p)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                <IconButton small icon="close" title="Remove photo" style={{ position: "absolute", top: 2, right: 2, background: "#fff" }} onClick={() => set("photos")(f.photos.filter((y: string) => y !== p))} />
              </div>
            ))}
            {f.photos.length < 10 ? (
              <button onClick={() => fileRef.current?.click()} className="col center" style={{ width: 120, height: 90, border: "1.5px dashed var(--border)", borderRadius: 8, background: "none", cursor: "pointer", gap: 4, color: "var(--forest)" }}>
                <Icon name="add_circle" />
                <span style={{ fontSize: 12.5 }}>{uploading ? "Uploading…" : "Add new photo"}</span>
              </button>
            ) : null}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => upload(e.target.files).finally(() => (e.target.value = ""))} />
          </div>
        </>
      )}
    </Sheet>
  );
}

// ── Rate plan ──
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_FLAGS: [string, string][] = [
  ["closed_to_arrival", "Closed To Arrival"],
  ["closed_to_departure", "Closed To Departure"],
  ["stop_sell", "Stop Sell"],
];
const INHERIT: [string, string][] = [
  ["rate", "Rate"],
  ["min_stay_arrival", "Min Stay Arrival"],
  ["min_stay_through", "Min Stay Through"],
  ["max_stay", "Max Stay"],
  ["closed_to_arrival", "Closed To Arrival"],
  ["closed_to_departure", "Closed To Departure"],
  ["stop_sell", "Stop Sell"],
];
const week = (v: unknown): boolean[] => Array.from({ length: 7 }, (_, i) => (Array.isArray(v) ? v[i] === true : v === true));

/** Price of a derived plan from its parent's price (same maths as the server). */
export function derivedPrice(parent: number, modifier: string, value: number) {
  const v = Number(value) || 0;
  const out = modifier === "increase_by_percent" ? parent * (1 + v / 100) : modifier === "decrease_by_percent" ? parent * (1 - v / 100) : modifier === "increase_by_amount" ? parent + v : modifier === "decrease_by_amount" ? parent - v : parent;
  return Math.max(0, Math.round(out * 100) / 100);
}

function RatePlanEditor({ api, property, room, plan, meta, allPlans, close, onMetaChanged }: { api: ApiClient; property: Json; room: Json; plan?: Json; meta: Json; allPlans: Json[]; close: (saved?: boolean) => void; onMetaChanged: () => void }) {
  const app = useApp();
  const [policies, setPolicies] = useState<Json[]>(meta.cancellation_policies ?? []);
  const [taxSets, setTaxSets] = useState<Json[]>(meta.tax_sets ?? []);
  const [advanced, setAdvanced] = useState(false);
  const a0 = plan?.advanced ?? {};
  const [f, setF] = useState<Json>(() => ({
    title: plan?.title ?? "",
    rate_mode: plan?.rate_mode ?? "manual",
    parent_id: plan?.parent_id ?? "",
    derived: plan?.derived ?? { modifier: "increase_by_percent", value: "" },
    inherit: { rate: true, min_stay_arrival: true, min_stay_through: true, max_stay: true, closed_to_arrival: true, closed_to_departure: true, stop_sell: true, ...(plan?.inherit ?? {}) },
    sell_mode: plan?.sell_mode ?? "per_room",
    default_rate: numStr(plan?.default_rate ?? ""),
    meal_type: plan?.meal_type ?? "none",
    cancellation_policy_id: plan?.cancellation_policy_id ?? "",
    tax_set_id: plan?.tax_set_id ?? "",
    lock_editing: !!plan?.lock_editing,
    advanced: {
      min_stay_arrival: numStr(a0.min_stay_arrival ?? a0.min_stay ?? 1),
      min_stay_through: numStr(a0.min_stay_through ?? a0.min_stay ?? 1),
      max_stay: numStr(a0.max_stay ?? 0),
      closed_to_arrival: week(a0.closed_to_arrival),
      closed_to_departure: week(a0.closed_to_departure),
      stop_sell: week(a0.stop_sell),
      children_fee: numStr(a0.children_fee ?? 0),
      infant_fee: numStr(a0.infant_fee ?? 0),
    },
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, [k]: v }));
  const setA = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, advanced: { ...x.advanced, [k]: v } }));
  const setI = (k: string) => (v: boolean) => setF((x: Json) => ({ ...x, inherit: { ...x.inherit, [k]: v } }));
  const isPrimary = !!plan?.is_primary;
  // Like Channex: the rate mode, the plan followed, the currency and the sell mode are fixed once a plan exists.
  const editing = !!plan;
  const derived = f.rate_mode === "derived";
  const inherits = (k: string) => derived && f.inherit[k] !== false;
  const currency = meta.property?.currency ?? property.currency ?? "INR";
  const parents = (room.rate_plans as Json[]).filter((p) => p.id !== plan?.id && p.rate_mode === "manual");
  const parent = (room.rate_plans as Json[]).find((p) => String(p.id) === String(f.parent_id));
  const preview = derived && parent && f.derived.value !== "" ? derivedPrice(Number(parent.effective_rate ?? parent.default_rate) || 0, f.derived.modifier, Number(f.derived.value)) : null;
  const ownRate = !derived || f.inherit.rate === false;

  const validate = () => {
    if (!f.title.trim()) return "Enter the rate plan title";
    if (ownRate && !(Number(f.default_rate) > 0)) return "Enter a default rate above 0";
    if (derived) {
      if (!f.parent_id) return "Choose the rate plan this one follows";
      if (f.derived.value === "" || Number(f.derived.value) < 0) return "Enter the price change";
      if (f.derived.modifier.endsWith("percent") && Number(f.derived.value) > 100) return "A percentage change can be 100 at most";
    }
    const ad = f.advanced;
    if (!(Number(ad.min_stay_arrival) >= 1) || !(Number(ad.min_stay_through) >= 1)) return "Min stay must be at least 1 night";
    if (Number(ad.max_stay) > 0 && Number(ad.max_stay) < Math.max(Number(ad.min_stay_arrival), Number(ad.min_stay_through))) return "Max stay must be at least the min stay";
    return null;
  };
  const save = async () => {
    const v = validate();
    setErr(v);
    if (v) return;
    setBusy(true);
    try {
      const ad = f.advanced;
      const body = {
        ...f,
        room_id: room.id,
        default_rate: ownRate ? Number(f.default_rate) : 0,
        derived: derived ? { modifier: f.derived.modifier, value: Number(f.derived.value) } : null,
        inherit: derived ? f.inherit : null,
        cancellation_policy_id: f.cancellation_policy_id || null,
        tax_set_id: f.tax_set_id || null,
        advanced: {
          min_stay_arrival: Number(ad.min_stay_arrival),
          min_stay_through: Number(ad.min_stay_through),
          max_stay: Number(ad.max_stay || 0),
          closed_to_arrival: ad.closed_to_arrival,
          closed_to_departure: ad.closed_to_departure,
          stop_sell: ad.stop_sell,
          children_fee: Number(ad.children_fee || 0),
          infant_fee: Number(ad.infant_fee || 0),
        },
      };
      const r = plan ? await api.put(`${BASE}/rate-plans/${plan.id}`, body) : await api.post(`${BASE}/rate-plans`, body);
      app.snack(r.push_error ? `Saved. Channels not updated: ${r.push_error}` : plan ? "Rate plan saved" : "Rate plan created");
      close(true);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const newPolicy = async () => {
    const doc = await app.openSide<Json>((c) => <PolicyEditor api={api} property={property} allPlans={allPlans} close={c} />, { width: 600 });
    if (doc) {
      setPolicies((x) => [...x, { id: doc.id, title: doc.title }]);
      set("cancellation_policy_id")(doc.id);
      onMetaChanged();
    }
  };
  const newTaxSet = async () => {
    const doc = await app.openSide<Json>((c) => <TaxSetEditor api={api} property={property} allPlans={allPlans} close={c} />, { width: 600 });
    if (doc) {
      setTaxSets((x) => [...x, { id: doc.id, title: doc.title }]);
      set("tax_set_id")(doc.id);
      onMetaChanged();
    }
  };
  const segment = (on: boolean, disabled: boolean): React.CSSProperties => ({
    flex: 1,
    padding: "9px 0",
    border: `1px solid ${on ? "var(--forest)" : "var(--border)"}`,
    background: on ? "var(--sage)" : disabled ? "var(--canvas)" : "#fff",
    color: disabled && !on ? "var(--muted)" : "var(--ink)",
    fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled && !on ? 0.7 : 1,
  });
  const lockNote = <div className="muted" style={{ fontSize: 12 }}>Can&apos;t be changed after the rate plan is created.</div>;

  return (
    <Sheet title={plan ? "Edit Rate" : "Create Rate"} close={() => close()} onSave={save} busy={busy} error={err}>
      <TextField id="rate-title" label="Title *" value={f.title} onChange={set("title")} maxLength={255} />
      <TextField label="Property" value={property.title} readOnly />
      <TextField label="Room type" value={room.title} readOnly />
      <div>
        <div className="row" style={{ gap: 0 }} id="rate-mode">
          {(["manual", "derived"] as const).map((m) => (
            <button key={m} disabled={editing || (isPrimary && m === "derived")} onClick={() => set("rate_mode")(m)} style={segment(f.rate_mode === m, editing)}>
              {m === "manual" ? "Manual" : "Derived"}
            </button>
          ))}
        </div>
        {editing ? lockNote : null}
      </div>
      {derived ? (
        <>
          <SelectField label="Parent rate plan *" value={String(f.parent_id)} disabled={editing} options={[{ value: "", label: "Choose…" }, ...parents.map((p) => ({ value: String(p.id), label: p.title }))]} onChange={set("parent_id")} />
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>Inherit from the parent</div>
          <div className="wrap" style={{ gap: "4px 16px" }} id="rate-inherit">
            {INHERIT.map(([k, t]) => (
              <label key={k} className="row" style={{ gap: 6, cursor: "pointer", fontSize: 13.5 }}>
                <input type="checkbox" checked={f.inherit[k] !== false} onChange={(e) => setI(k)(e.target.checked)} />
                {`Inherit ${t}`}
              </label>
            ))}
          </div>
          {f.inherit.rate !== false ? (
            <>
              <div className="row" style={{ gap: 12 }}>
                <SelectField label="Price change" value={f.derived.modifier} options={MODIFIERS} onChange={(v) => set("derived")({ ...f.derived, modifier: v })} style={{ flex: 1 }} />
                <TextField id="rate-derived-value" label="Value *" value={numStr(f.derived.value)} onChange={(v) => set("derived")({ ...f.derived, value: decimal(v) })} style={{ flex: 1 }} />
              </div>
              {preview != null ? (
                <div className="muted" style={{ fontSize: 13 }} id="rate-derived-preview">
                  {`Guests pay ${money(preview)} a night (${parent?.title}: ${money(Number(parent?.effective_rate ?? parent?.default_rate) || 0)}). Day-by-day prices follow the parent.`}
                </div>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      <button id="rate-advanced" onClick={() => setAdvanced(!advanced)} style={{ background: "none", border: "none", color: "var(--forest)", fontWeight: 600, cursor: "pointer", alignSelf: "center" }}>
        {advanced ? "Hide advanced settings" : "Show advanced settings"}
      </button>
      {advanced ? (
        <>
          <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
            <TextField id="rate-msa" label="Min Stay Arrival" value={f.advanced.min_stay_arrival} disabled={inherits("min_stay_arrival")} onChange={(v) => setA("min_stay_arrival")(digits(v))} style={{ flex: 1 }} />
            <TextField id="rate-mst" label="Min Stay Through" value={f.advanced.min_stay_through} disabled={inherits("min_stay_through")} onChange={(v) => setA("min_stay_through")(digits(v))} style={{ flex: 1 }} />
            <TextField id="rate-mxs" label="Max Stay" value={f.advanced.max_stay} disabled={inherits("max_stay")} onChange={(v) => setA("max_stay")(digits(v))} helper="0 = no limit" style={{ flex: 1 }} />
          </div>
          <table className="cm-table" id="rate-days" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th />
                {WEEKDAYS.map((d) => (
                  <th key={d} style={{ textAlign: "center", padding: "6px 4px" }}>
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DAY_FLAGS.map(([k, t]) => (
                <tr key={k}>
                  <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{t}</td>
                  {WEEKDAYS.map((d, i) => (
                    <td key={d} style={{ textAlign: "center", padding: "6px 4px" }}>
                      <input
                        type="checkbox"
                        aria-label={`${t} ${d}`}
                        disabled={inherits(k)}
                        checked={f.advanced[k][i]}
                        onChange={(e) => setA(k)(f.advanced[k].map((x: boolean, j: number) => (j === i ? e.target.checked : x)))}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="muted" style={{ fontSize: 12.5 }}>These are the defaults for every night. A rule set for a night in Inventory or Calendar wins.</div>
        </>
      ) : null}
      <Section>Price settings</Section>
      <div>
        <TextField id="rate-currency" label="Currency" value={currency} disabled />
        <div className="muted" style={{ fontSize: 12 }}>The property&apos;s currency.</div>
      </div>
      <div>
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 4 }}>Sell mode</div>
        <div className="row" id="rate-sell-mode">
          {(["per_room", "per_person"] as const).map((m) => (
            <button key={m} disabled={editing} onClick={() => set("sell_mode")(m)} style={segment(f.sell_mode === m, editing)}>
              {m === "per_room" ? "Per Room" : "Per Person"}
            </button>
          ))}
        </div>
        {editing ? lockNote : null}
      </div>
      {ownRate ? <TextField id="rate-default" label="Default rate *" value={f.default_rate} onChange={(v) => set("default_rate")(decimal(v))} suffix={<span className="muted">{currency}</span>} /> : null}
      <div className="row" style={{ gap: 12 }}>
        <TextField id="rate-children-fee" label="Children fee" value={f.advanced.children_fee} onChange={(v) => setA("children_fee")(decimal(v))} suffix={<span className="muted">{currency}</span>} style={{ flex: 1 }} />
        <TextField id="rate-infant-fee" label="Infant fee" value={f.advanced.infant_fee} onChange={(v) => setA("infant_fee")(decimal(v))} suffix={<span className="muted">{currency}</span>} style={{ flex: 1 }} />
      </div>
      <Section>Additional information</Section>
      <SelectField label="Meal type" value={f.meal_type} options={(meta.meal_types as Json[]) ?? []} onChange={set("meal_type")} />
      <div className="row" style={{ gap: 6 }}>
        <SelectField label="Cancellation policy" value={String(f.cancellation_policy_id)} options={[{ value: "", label: "Select or create cancellation policy" }, ...policies.map((p) => ({ value: String(p.id), label: p.title }))]} onChange={(v) => set("cancellation_policy_id")(v ? Number(v) : "")} style={{ flex: 1 }} />
        <IconButton icon="add" outlined title="New cancellation policy" onClick={newPolicy} />
      </div>
      <div className="row" style={{ gap: 6 }}>
        <SelectField label="Tax set" value={String(f.tax_set_id)} options={[{ value: "", label: "Choose existing tax set or create a new one" }, ...taxSets.map((t) => ({ value: String(t.id), label: t.title }))]} onChange={(v) => set("tax_set_id")(v ? Number(v) : "")} style={{ flex: 1 }} />
        <IconButton icon="add" outlined title="New tax set" onClick={newTaxSet} />
      </div>
      <label className="row" style={{ gap: 8, cursor: "pointer" }}>
        <input type="checkbox" checked={f.lock_editing} onChange={(e) => set("lock_editing")(e.target.checked)} />
        Lock editing at UI
      </label>
    </Sheet>
  );
}

function PlanPicker({ allPlans, value, onChange }: { allPlans: Json[]; value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState("");
  const shown = allPlans.filter((p) => !q.trim() || `${p.title} ${p.room}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>Associated rate plans</div>
      <div style={{ border: "1px solid var(--border)", borderRadius: 8 }}>
        <div style={{ padding: 8 }}>
          <TextField dense label="Search" value={q} onChange={setQ} />
        </div>
        <div style={{ maxHeight: 220, overflow: "auto" }}>
          {shown.length === 0 ? <div className="muted" style={{ padding: 12 }}>No Rate Plans</div> : null}
          {shown.map((p) => (
            <label key={p.id} className="row" style={{ gap: 8, padding: "6px 12px", cursor: "pointer" }}>
              <input type="checkbox" checked={value.includes(String(p.id))} onChange={(e) => onChange(e.target.checked ? [...value, String(p.id)] : value.filter((x) => x !== String(p.id)))} />
              <span>{p.title}</span>
              <span className="muted" style={{ fontSize: 12 }}>{p.room}</span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

function PolicyEditor({ api, property, allPlans, close }: { api: ApiClient; property: Json; allPlans: Json[]; close: (doc?: Json) => void }) {
  const app = useApp();
  const [f, setF] = useState<Json>({ title: "", currency: property.currency ?? "INR", rate_plan_ids: [], prepayment: "none", prepayment_percent: "", cancellation_type: "free", deadline_days: "1", penalty: "first_night", penalty_percent: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.title.trim()) return setErr("Enter the policy title");
    if (f.prepayment === "percent" && !(Number(f.prepayment_percent) >= 1 && Number(f.prepayment_percent) <= 100)) return setErr("Pre-payment percent must be 1–100");
    if (f.cancellation_type === "deadline" && f.deadline_days === "") return setErr("Enter how many days before arrival");
    if (f.cancellation_type !== "free" && f.penalty === "percent" && !(Number(f.penalty_percent) >= 1 && Number(f.penalty_percent) <= 100)) return setErr("Penalty percent must be 1–100");
    setBusy(true);
    try {
      const r = await api.post(`${BASE}/cancellation-policies`, { ...f, property_id: property.id, deadline_days: Number(f.deadline_days || 0), prepayment_percent: Number(f.prepayment_percent || 0), penalty_percent: Number(f.penalty_percent || 0) });
      if (r.push_error) app.snack(`Saved. Channels not updated: ${r.push_error}`);
      close(r.cancellation_policy);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Cancellation Policy" close={() => close()} onSave={save} busy={busy} error={err}>
      <TextField id="policy-title" label="Title *" value={f.title} onChange={set("title")} />
      <SelectField label="Currency" value={f.currency} options={CURRENCIES} onChange={set("currency")} />
      <PlanPicker allPlans={allPlans} value={f.rate_plan_ids} onChange={set("rate_plan_ids")} />
      <Section>Guarantee payment</Section>
      <SelectField
        label="Pre-payment"
        value={f.prepayment}
        options={[
          { value: "none", label: "Non required" },
          { value: "first_night", label: "First night" },
          { value: "percent", label: "Percent of total" },
          { value: "full", label: "Full amount" },
        ]}
        onChange={set("prepayment")}
      />
      {f.prepayment === "percent" ? <TextField label="Pre-payment % *" value={f.prepayment_percent} onChange={(v) => set("prepayment_percent")(digits(v))} /> : null}
      <Section>After reservation cancellation policy</Section>
      <SelectField
        label="Type"
        value={f.cancellation_type}
        options={[
          { value: "free", label: "Free" },
          { value: "deadline", label: "Free until a deadline" },
          { value: "non_refundable", label: "Non-refundable" },
        ]}
        onChange={set("cancellation_type")}
      />
      {f.cancellation_type === "deadline" ? <TextField label="Free until (days before arrival) *" value={f.deadline_days} onChange={(v) => set("deadline_days")(digits(v))} /> : null}
      {f.cancellation_type !== "free" ? (
        <>
          <SelectField
            label="Penalty"
            value={f.penalty}
            options={[
              { value: "first_night", label: "First night" },
              { value: "percent", label: "Percent of total" },
              { value: "full", label: "Full amount" },
            ]}
            onChange={set("penalty")}
          />
          {f.penalty === "percent" ? <TextField label="Penalty % *" value={f.penalty_percent} onChange={(v) => set("penalty_percent")(digits(v))} /> : null}
        </>
      ) : null}
    </Sheet>
  );
}

function TaxSetEditor({ api, property, allPlans, close }: { api: ApiClient; property: Json; allPlans: Json[]; close: (doc?: Json) => void }) {
  const [f, setF] = useState<Json>({ title: "", currency: "INR", rate_plan_ids: [], taxes: [] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (v: unknown) => setF((x: Json) => ({ ...x, [k]: v }));
  const setTax = (i: number, k: string, v: unknown) => set("taxes")(f.taxes.map((t: Json, j: number) => (j === i ? { ...t, [k]: v } : t)));
  const save = async () => {
    if (!f.title.trim()) return setErr("Enter the tax set title");
    const bad = (f.taxes as Json[]).findIndex((t) => !t.title.trim() || t.rate === "" || (t.logic === "percent" && Number(t.rate) > 100));
    if (bad >= 0) return setErr(`Check tax ${bad + 1}: name and amount (percent up to 100)`);
    setBusy(true);
    try {
      const r = await api.post(`${BASE}/tax-sets`, { ...f, property_id: property.id, taxes: f.taxes.map((t: Json) => ({ ...t, rate: Number(t.rate) })) });
      close(r.tax_set);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Tax set" close={() => close()} onSave={save} busy={busy} error={err}>
      <TextField id="taxset-title" label="Title *" value={f.title} onChange={set("title")} />
      <SelectField label="Currency" value={f.currency} options={CURRENCIES} onChange={set("currency")} />
      <PlanPicker allPlans={allPlans} value={f.rate_plan_ids} onChange={set("rate_plan_ids")} />
      <Section>Taxes</Section>
      {(f.taxes as Json[]).length === 0 ? <div className="muted">No taxes yet.</div> : null}
      {(f.taxes as Json[]).map((t, i) => (
        <div key={i} className="card col" style={{ padding: 12, gap: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <TextField dense label="Name *" value={t.title} onChange={(v) => setTax(i, "title", v)} style={{ flex: 2 }} />
            <TextField dense label="Amount *" value={t.rate} onChange={(v) => setTax(i, "rate", decimal(v))} style={{ flex: 1 }} />
            <IconButton icon="delete" title="Remove tax" color="var(--danger)" onClick={() => set("taxes")(f.taxes.filter((_: Json, j: number) => j !== i))} />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <SelectField
              dense
              label="Type"
              value={t.type}
              options={[
                { value: "tax", label: "Tax" },
                { value: "fee", label: "Fee" },
                { value: "city_tax", label: "City tax" },
              ]}
              onChange={(v) => setTax(i, "type", v)}
              style={{ flex: 1 }}
            />
            <SelectField dense label="Charged" value={t.logic} options={TAX_LOGIC} onChange={(v) => setTax(i, "logic", v)} style={{ flex: 1 }} />
          </div>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={!!t.is_inclusive} onChange={(e) => setTax(i, "is_inclusive", e.target.checked)} />
            Included in the price
          </label>
        </div>
      ))}
      {f.taxes.length < 10 ? (
        <Button kind="outline" icon="add" onClick={() => set("taxes")([...f.taxes, { title: "", type: "tax", logic: "percent", rate: "", is_inclusive: false }])}>
          Add tax
        </Button>
      ) : null}
    </Sheet>
  );
}
