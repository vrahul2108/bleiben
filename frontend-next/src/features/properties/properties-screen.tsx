"use client";

import React, { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Icon, IconButton, Loading, PopupMenu, SelectField, TextField, useWidth } from "@/components/ui";
import type { Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { filters } from "@/lib/inputRules";
import { displayTitle, groupByTrack, moneyPlain, PropertiesApi, PropertyCluster, PropertySummary, Room, roomMaxGuests, roomTypeLabel, roomTypes, statusLabel } from "./model";
import { PropertyDetailScreen } from "./property-detail";

const statusFilters: Record<string, string> = { all: "All", draft: "Draft", activated: "Published", deactivated: "Unpublished" };

export function PropertyStatusPill({ status }: { status: string }) {
  const [bg, fg] = status === "activated" ? ["var(--success-soft)", "var(--forest)"] : status === "deactivated" ? ["var(--sage)", "var(--muted)"] : ["var(--warning-soft)", "var(--warning-ink)"];
  return <span style={{ padding: "4px 10px", background: bg, color: fg, borderRadius: "var(--r-button)", fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap" }}>{statusLabel(status)}</span>;
}

export function PropEmpty({ icon, text, action }: { icon: string; text: string; action?: ReactNode }) {
  return (
    <div className="col" style={{ alignItems: "center", padding: "48px 0", textAlign: "center" }}>
      <Icon name={icon} size={40} color="var(--muted)" />
      <div style={{ marginTop: 10, color: "var(--muted)", fontSize: 15 }}>{text}</div>
      {action}
    </div>
  );
}

export const panelStyle: React.CSSProperties = { padding: 18, background: "#fff", borderRadius: 14, border: "1px solid var(--line)" };

/** Host Control Center → Properties → All Properties (MVP plan §3). */
export function PropertiesScreen({ membership, onCreate, onEditListing, onOpenSection }: { membership: Membership; onCreate: () => void; onEditListing: (raw: Json) => void; onOpenSection?: (k: string) => void }) {
  const app = useApp();
  const c = useMemo(() => new PropertiesApi(app.api), [app.api]);
  const wide = useWidth() >= 760;
  const [view, setView] = useState<"listings" | "clusters">("listings");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [items, setItems] = useState<PropertySummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const canWrite = membership.can("properties.write");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await c.list(query, status));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [c, query, status]);

  useEffect(() => {
    load();
  }, [load]);

  // Pushed as its own full-screen page over the Host Control Center (as in Flutter).
  if (openId != null)
    return (
      <div style={{ position: "fixed", inset: 0, zIndex: 900, background: "var(--paper)", overflowY: "auto" }}>
      <PropertyDetailScreen
        key={openId}
        c={c}
        propertyId={openId}
        membership={membership}
        onEditListing={onEditListing}
        onOpenSection={onOpenSection}
        onReplace={(id) => setOpenId(id)}
        onBack={() => {
          setOpenId(null);
          load();
        }}
      />
      </div>
    );

  return (
    <div style={{ padding: `22px ${wide ? 32 : 14}px` }}>
      <div className="page-head">
        <div id="properties-view" className="segmented">
        <button className={view === "listings" ? "on" : ""} onClick={() => setView("listings")} style={{ padding: "9px 18px" }}>
          <Icon name="holiday_village" size={18} style={{ verticalAlign: -4, marginRight: 6 }} />
          Listings
        </button>
        <button className={view === "clusters" ? "on" : ""} onClick={() => setView("clusters")} style={{ padding: "9px 18px" }}>
          <Icon name="account_tree" size={18} style={{ verticalAlign: -4, marginRight: 6 }} />
          Clusters
        </button>
        </div>
      </div>
      {view === "clusters" ? (
        <ClustersView c={c} canWrite={canWrite} onOpenProperty={setOpenId} />
      ) : (
        <>
          <div className="wrap toolbar" style={{ gap: 12 }}>
            <TextField
              id="property-search"
              value={search}
              onChange={setSearch}
              onSubmit={() => setQuery(search)}
              placeholder="Search by property name, ID, city"
              prefix={<Icon name="search" />}
              suffix={
                search ? (
                  <IconButton
                    icon="close"
                    title="Clear search"
                    small
                    onClick={() => {
                      setSearch("");
                      setQuery("");
                    }}
                  />
                ) : null
              }
              style={{ width: wide ? 340 : "100%" }}
              fill="var(--mist)"
            />
            <SelectField label="Status" value={status} options={Object.entries(statusFilters).map(([value, label]) => ({ value, label }))} onChange={setStatus} style={{ width: 200 }} fill="var(--mist)" />
            {canWrite ? (
              <Button icon="add" onClick={onCreate} style={{ minHeight: 50 }}>
                Create new listing
              </Button>
            ) : null}
          </div>
          <div style={{ height: 18 }} />
          {loading && items.length === 0 ? (
            <Loading />
          ) : error ? (
            <PropEmpty
              icon="cloud_off"
              text={error}
              action={
                <Button kind="text" onClick={load}>
                  Try again
                </Button>
              }
            />
          ) : items.length === 0 ? (
            <PropEmpty icon="holiday_village" text={query === "" && status === "all" ? "No properties yet. Create your first listing to start taking bookings." : "No properties match these filters."} />
          ) : (
            groupByTrack(items, (p) => p.billingTrack).map((sec) => (
              <section key={sec.track} id={`properties-${sec.track}`} style={{ marginBottom: 18 }}>
                <div className="row" style={{ gap: 10, margin: "4px 0 10px" }}>
                  <Icon name={sec.icon} color="var(--forest)" />
                  <div className="grow">
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{`${sec.title} (${sec.items.length})`}</div>
                    <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{sec.subtitle}</div>
                  </div>
                </div>
                {sec.items.map((p) => (
              <button key={p.id} className="row card" onClick={() => setOpenId(p.id)} style={{ width: "100%", marginBottom: 10, padding: 14, gap: 14, borderColor: "var(--line)", cursor: "pointer", textAlign: "left" }}>
                <span className="center" style={{ width: 54, height: 54, background: "var(--mist)", borderRadius: 12, flexShrink: 0 }}>
                  <Icon name="home_work" color="var(--forest)" />
                </span>
                <span className="grow">
                  <span className="ellipsis" style={{ display: "block", fontSize: 16, fontWeight: 600 }}>
                    {displayTitle(p)}
                  </span>
                  <span className="ellipsis" style={{ display: "block", fontSize: 13, color: "var(--muted)", marginTop: 2 }}>
                    {[p.serialId, ...(p.city ? [p.city] : []), `${p.roomCount} room type${p.roomCount === 1 ? "" : "s"} · ${p.unitCount} unit${p.unitCount === 1 ? "" : "s"}`].join(" · ")}
                  </span>
                </span>
                {p.channelConnected ? (
                  <span style={{ fontSize: 12, fontWeight: 600, color: "var(--success)", whiteSpace: "nowrap" }}>On channels</span>
                ) : null}
                <PropertyStatusPill status={p.status} />
                <Icon name="chevron_right" color="var(--muted)" />
              </button>
                ))}
              </section>
            ))
          )}
        </>
      )}
    </div>
  );
}

// ── Rooms ──

export function RoomsTab({ c, property, canWrite, onChanged }: { c: PropertiesApi; property: PropertySummary; canWrite: boolean; onChanged: () => void }) {
  const app = useApp();
  const edit = async (room?: Room) => {
    const body = await app.openDialog<Record<string, Json>>((close) => <RoomDialog room={room} propertyPrice={property.basePrice} close={close} />, { width: 468 });
    if (!body) return;
    const error = await c.saveRoom(property.id, body, room?.id);
    app.snack(error ?? (room == null ? "Room added" : "Room updated"));
    onChanged();
  };
  const archive = async (room: Room) => {
    const ok = await app.confirm({ title: `Archive ${room.name}?`, message: "It stops being bookable. Past bookings keep their details.", confirm: "Archive" });
    if (!ok) return;
    const error = await c.archiveRoom(property.id, room.id);
    app.snack(error ?? "Room archived");
    onChanged();
  };
  return (
    <div style={{ padding: 22 }}>
      <div className="row" style={{ gap: 12 }}>
        <div className="grow muted">Each room type is sold as its own inventory. Units = how many identical rooms you have.</div>
        {canWrite ? (
          <Button icon="add" onClick={() => edit()}>
            Add room
          </Button>
        ) : null}
      </div>
      <div style={{ height: 16 }} />
      {property.rooms.length === 0 ? <PropEmpty icon="bed" text="No rooms yet. Add each room type, or publish an entire-place listing and it becomes one unit." /> : null}
      {property.rooms.map((r) => (
        <div key={r.id} className="card row" style={{ marginBottom: 10, padding: "12px 16px", gap: 16, borderColor: "var(--line)" }}>
          <Icon name="bed" color="var(--forest)" />
          <div className="grow">
            <div style={{ fontWeight: 600, fontSize: 15 }}>{r.name}</div>
            <div className="muted" style={{ fontSize: 13.5 }}>{`${roomTypeLabel(r)} · ${r.unitCount} unit${r.unitCount === 1 ? "" : "s"} · up to ${roomMaxGuests(r)} guests · ${moneyPlain(r.effectivePrice)}/night${r.basePrice == null ? " (property price)" : ""}`}</div>
          </div>
          {canWrite ? (
            <PopupMenu
              title={`Manage ${r.name}`}
              items={[
                { value: "edit", label: "Edit" },
                { value: "archive", label: "Archive" },
              ]}
              onSelect={(v) => (v === "edit" ? edit(r) : archive(r))}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Add / edit a room type: name, type, capacity, units, price. */
function RoomDialog({ room, propertyPrice, close }: { room?: Room; propertyPrice: number; close: (v?: Record<string, Json>) => void }) {
  const [name, setName] = useState(room?.name ?? "");
  const [adults, setAdults] = useState(String(room?.maxAdults ?? 2));
  const [children, setChildren] = useState(String(room?.maxChildren ?? 0));
  const [units, setUnits] = useState(String(room?.unitCount ?? 1));
  const [price, setPrice] = useState(room?.basePrice != null ? room.basePrice.toFixed(0) : "");
  const [extra, setExtra] = useState(room?.extraGuestCharge != null ? room.extraGuestCharge.toFixed(0) : "");
  const [type, setType] = useState(room?.type ?? "room");
  const [submitted, setSubmitted] = useState(false);
  const int = (v: string, min = 0, max = 500) => {
    const n = /^\d+$/.test(v.trim()) ? parseInt(v.trim()) : NaN;
    return isNaN(n) || n < min || n > max ? `Enter ${min}–${max}` : null;
  };
  const optMoney = (v: string) => {
    const t = v.trim();
    if (!t) return null;
    const n = parseFloat(t);
    return isNaN(n) || n < 0 ? "Enter an amount" : null;
  };
  const errs = { name: name.trim() ? null : "Room name is required", adults: int(adults, 1, 50), children: int(children, 0, 50), units: int(units, 1), price: optMoney(price), extra: optMoney(extra) };
  const e = (k: keyof typeof errs) => (submitted ? errs[k] : null);
  return (
    <>
      <div className="dialog-title">{room == null ? "Add room" : `Edit ${room.name}`}</div>
      <div className="dialog-body col" style={{ gap: 12 }}>
        <TextField fill="var(--mist)" id="room-name" label="Room name *" placeholder="e.g. Deluxe Room" value={name} onChange={setName} autoFocus maxLength={60} showCounter error={e("name")} />
        <SelectField fill="var(--mist)" label="Room type" value={type} options={Object.entries(roomTypes).map(([value, label]) => ({ value, label }))} onChange={setType} />
        <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
          <TextField fill="var(--mist)" id="room-adults" label="Adults *" value={adults} onChange={setAdults} filter={filters.digits} inputMode="numeric" error={e("adults")} style={{ flex: 1 }} />
          <TextField fill="var(--mist)" id="room-children" label="Children" value={children} onChange={setChildren} filter={filters.digits} inputMode="numeric" error={e("children")} style={{ flex: 1 }} />
        </div>
        <TextField fill="var(--mist)" id="room-units" label="Number of units *" value={units} onChange={setUnits} filter={filters.digits} inputMode="numeric" error={e("units")} helper="How many identical rooms of this type" />
        <TextField
          fill="var(--mist)"
          id="room-price"
          label="Price per night (₹)"
          value={price}
          onChange={setPrice}
          filter={filters.digits}
          inputMode="numeric"
          error={e("price")}
          helper={propertyPrice > 0 ? `Leave empty to use the property price (${moneyPlain(propertyPrice)})` : "Leave empty to use the property price"}
        />
        <TextField fill="var(--mist)" id="room-extra" label="Extra guest charge (₹)" value={extra} onChange={setExtra} filter={filters.digits} inputMode="numeric" error={e("extra")} helper="Per guest per night, optional" />
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button
          style={{ minWidth: 110 }}
          onClick={() => {
            setSubmitted(true);
            if (Object.values(errs).some(Boolean)) return;
            close({
              name: name.trim(),
              room_type: type,
              max_adults: parseInt(adults),
              max_children: parseInt(children),
              unit_count: parseInt(units),
              base_price: price.trim() ? parseFloat(price) : null,
              extra_guest_charge: extra.trim() ? parseFloat(extra) : null,
            });
          }}
        >
          Save
        </Button>
      </div>
    </>
  );
}

// ── Clusters ──

/** Properties → Clusters: group listings that share a place under one parent listing. */
function ClustersView({ c, canWrite, onOpenProperty }: { c: PropertiesApi; canWrite: boolean; onOpenProperty: (id: number) => void }) {
  const app = useApp();
  const [clusters, setClusters] = useState<PropertyCluster[] | null>(null);
  const [props, setProps] = useState<Map<number, PropertySummary>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    try {
      const [cl, all] = await Promise.all([c.clusters(), c.all()]);
      setClusters(cl);
      setProps(new Map(all.map((p) => [p.id, p])));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [c]);
  useEffect(() => {
    load();
  }, [load]);

  const edit = async (cluster?: PropertyCluster) => {
    if (props.size < 2) return app.snack("You need at least two properties to make a cluster.");
    const taken = new Set((clusters ?? []).filter((x) => x.id !== cluster?.id).flatMap((x) => x.propertyIds));
    const saved = await app.openDialog<boolean>((close) => <ClusterDialog c={c} cluster={cluster} properties={[...props.values()]} taken={taken} close={close} />, { width: 568 });
    if (saved) {
      app.snack(cluster == null ? "Cluster created" : "Cluster updated");
      load();
    }
  };
  const del = async (cluster: PropertyCluster) => {
    const ok = await app.confirm({ title: `Remove cluster "${cluster.name}"?`, message: "Only the grouping is removed. The properties, their bookings and calendars stay as they are.", confirm: "Remove cluster", cancel: "Keep", danger: true });
    if (!ok) return;
    const err = await c.deleteCluster(cluster.id);
    app.snack(err ?? "Cluster removed");
    load();
  };

  const header = (
    <div className="row" style={{ gap: 12 }}>
      <div className="grow muted">Group listings of the same place: one parent listing and its child listings (e.g. whole villa + its floors).</div>
      {canWrite ? (
        <Button id="new-cluster" icon="add" onClick={() => edit()}>
          New cluster
        </Button>
      ) : null}
    </div>
  );
  if (error)
    return (
      <div>
        {header}
        <PropEmpty
          icon="cloud_off"
          text={error}
          action={
            <Button kind="text" onClick={load}>
              Try again
            </Button>
          }
        />
      </div>
    );
  if (clusters == null) return <Loading />;
  const h: React.CSSProperties = { fontSize: 12.5, color: "var(--muted)", fontWeight: 600 };
  const listing = (id: number, parent: boolean) => {
    const p = props.get(id);
    return (
      <div key={id} style={{ paddingLeft: parent ? 0 : 28, paddingTop: 4, paddingBottom: 4 }}>
        <button className="row" disabled={!p} onClick={() => onOpenProperty(id)} style={{ width: "100%", padding: 10, background: "#fff", border: "1px solid var(--line)", borderRadius: 10, gap: 10, cursor: p ? "pointer" : "default", textAlign: "left" }}>
          {!parent ? <Icon name="subdirectory_arrow_right" size={18} color="var(--muted)" /> : null}
          <span className="avatar" style={{ width: 28, height: 28, fontSize: 12, background: parent ? "#E8452C" : "var(--forest)" }}>
            {(p ? displayTitle(p) : "?")[0].toUpperCase()}
          </span>
          <span className="grow">
            <span className="ellipsis" style={{ display: "block", fontWeight: 600 }}>
              {p ? displayTitle(p) : `Property #${id} (removed)`}
            </span>
            {p ? <span style={{ fontSize: 12, color: "var(--muted)" }}>{`${p.serialId} · ${p.roomCount} room type${p.roomCount === 1 ? "" : "s"}`}</span> : null}
          </span>
          <span style={{ padding: "3px 8px", borderRadius: 6, background: parent ? "#FDE8E4" : "var(--success-soft)", fontSize: 11, fontWeight: 700, color: parent ? "#C0392B" : "var(--forest)" }}>{parent ? "PARENT" : "CHILD"}</span>
        </button>
      </div>
    );
  };
  return (
    <div>
      {header}
      <div style={{ height: 14 }} />
      {clusters.length === 0 ? (
        <PropEmpty icon="account_tree" text="No clusters yet. Create one to group listings of the same property." />
      ) : (
        <div style={{ ...panelStyle, padding: 0 }}>
          <div className="row" style={{ padding: "12px 16px 8px" }}>
            <span style={{ width: 32 }} />
            <span style={{ flex: 6, ...h }}>Cluster name</span>
            <span style={{ flex: 2, ...h }}>Cluster ID</span>
            <span style={{ flex: 2, ...h }}>Listings</span>
            <span style={{ width: 48 }} />
          </div>
          {clusters.map((x) => (
            <React.Fragment key={x.id}>
              <hr className="divider" />
              <div
                id={`cluster-${x.id}`}
                className="row"
                style={{ padding: "10px 16px", cursor: "pointer" }}
                onClick={() =>
                  setOpen((o) => {
                    const n = new Set(o);
                    if (!n.delete(x.id)) n.add(x.id);
                    return n;
                  })
                }
              >
                <Icon name={open.has(x.id) ? "remove_circle" : "add_circle"} size={20} color="var(--muted)" />
                <span style={{ width: 12 }} />
                <span style={{ flex: 6 }}>
                  <b>{x.name}</b>
                  <span style={{ color: "var(--muted)", fontSize: 13 }}>{`  (${x.propertyIds.length} properties)`}</span>
                </span>
                <span style={{ flex: 2 }}>{x.id}</span>
                <span style={{ flex: 2 }}>{x.propertyIds.length}</span>
                <span style={{ width: 48 }} onClick={(e) => e.stopPropagation()}>
                  {canWrite ? (
                    <PopupMenu
                      title={`Manage ${x.name}`}
                      items={[
                        { value: "edit", label: "Edit cluster" },
                        { value: "delete", label: "Remove cluster" },
                      ]}
                      onSelect={(v) => (v === "edit" ? edit(x) : del(x))}
                    />
                  ) : null}
                </span>
              </div>
              {open.has(x.id) ? (
                <div style={{ background: "var(--mist)", padding: "10px 16px 12px 48px" }}>
                  <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 700, letterSpacing: 0.5, marginBottom: 6 }}>LISTINGS IN THIS CLUSTER</div>
                  {[x.parentId, ...x.propertyIds.filter((id) => id !== x.parentId)].map((id) => listing(id, id === x.parentId))}
                </div>
              ) : null}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

function ClusterDialog({ c, cluster, properties, taken, close }: { c: PropertiesApi; cluster?: PropertyCluster; properties: PropertySummary[]; taken: Set<number>; close: (v?: boolean) => void }) {
  const [name, setName] = useState(cluster?.name ?? "");
  const [ids, setIds] = useState<number[]>(cluster?.propertyIds ?? []);
  const [parent, setParent] = useState<number | null>(cluster?.parentId ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (name.trim().length < 2) return setError("Give the cluster a name");
    if (ids.length < 2) return setError("Pick at least two properties");
    const par = parent != null && ids.includes(parent) ? parent : ids[0];
    setSaving(true);
    setError(null);
    const err = await c.saveCluster({ id: cluster?.id, name: name.trim(), parentId: par, propertyIds: [par, ...ids.filter((id) => id !== par)] });
    if (err) {
      setSaving(false);
      setError(err);
      return;
    }
    close(true);
  };

  return (
    <>
      <div className="dialog-title">{cluster == null ? "New cluster" : "Edit cluster"}</div>
      <div className="dialog-body col" style={{ gap: 8 }}>
        <TextField id="cluster-name" label="Cluster name *" placeholder="e.g. Snowberry Cottage Manali" value={name} onChange={setName} autoFocus maxLength={80} showCounter />
        <div style={{ fontSize: 13, color: "var(--muted)" }}>Pick the listings, then mark the parent (the whole-place listing).</div>
        <div style={{ maxHeight: 340, overflow: "auto" }}>
          {properties.map((p) => {
            const on = ids.includes(p.id);
            return (
              <div key={p.id} className="row" style={{ gap: 8, padding: "4px 0" }}>
                <input
                  id={`cluster-pick-${p.id}`}
                  type="checkbox"
                  className="cb"
                  checked={on}
                  disabled={taken.has(p.id)}
                  onChange={(e) => {
                    const v = e.target.checked;
                    const next = v ? [...ids, p.id] : ids.filter((x) => x !== p.id);
                    setIds(next);
                    if (parent == null && v) setParent(p.id);
                    if (parent === p.id && !v) setParent(next.length ? next[0] : null);
                  }}
                />
                <div className="grow">
                  <div className="ellipsis">{displayTitle(p)}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{taken.has(p.id) ? "Already in another cluster" : p.serialId}</div>
                </div>
                {on ? (
                  <button id={`cluster-parent-${p.id}`} className={`chip choice${parent === p.id ? " selected" : ""}`} onClick={() => setParent(p.id)}>
                    {parent === p.id ? <Icon name="check" size={16} /> : null}
                    {parent === p.id ? "Parent" : "Make parent"}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
        {error ? <div style={{ color: "var(--danger)", paddingTop: 8 }}>{error}</div> : null}
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button id="save-cluster" disabled={saving} onClick={save} style={{ minWidth: 110 }}>
          Save
        </Button>
      </div>
    </>
  );
}
