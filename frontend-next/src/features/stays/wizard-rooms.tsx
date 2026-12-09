"use client";

// "Rooms & rates" step of the list-property wizard: the host defines the
// units they sell (room types with a count, occupancy and nightly rate), the
// same way Rooms & rates in the Channel Manager does. Rooms are saved on the
// draft straight away, so the Channel Manager shows the same rooms and sends
// them to every connected channel.

import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Icon, IconButton, SelectField, Spinner, TextField } from "@/components/ui";
import type { ApiClient, Json } from "@/lib/api";
import { errorText } from "../bookings/dialogs";

export const WIZARD_ROOM_TYPES = [
  { value: "entire_place", label: "Entire place" },
  { value: "room", label: "Room" },
  { value: "suite", label: "Suite" },
  { value: "dorm_bed", label: "Dorm bed" },
  { value: "cottage", label: "Cottage" },
  { value: "villa", label: "Villa" },
  { value: "tent", label: "Tent" },
];
const typeLabel = (v: string) => WIZARD_ROOM_TYPES.find((t) => t.value === v)?.label ?? "Room";
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 7);
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function RoomDialog({ room, basePrice, close }: { room?: Json; basePrice: number; close: (v?: Json) => void }) {
  const [f, setF] = useState(() => ({
    name: room?.name ?? "",
    room_type: room?.room_type ?? "room",
    unit_count: String(room?.unit_count ?? 1),
    max_adults: String(room?.max_adults ?? 2),
    max_children: String(room?.max_children ?? 0),
    max_infants: String(room?.max_infants ?? 0),
    base_price: String(room?.base_price ?? (basePrice || "")),
  }));
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const ok = () => {
    if (!f.name.trim()) return setErr("Enter the room name");
    if (!(Number(f.unit_count) >= 1)) return setErr("Count of rooms must be at least 1");
    if (!(Number(f.max_adults) >= 1)) return setErr("Adult spaces must be at least 1");
    if (!(Number(f.base_price) >= 100)) return setErr("The nightly rate must be at least ₹100");
    close({
      name: f.name.trim(),
      room_type: f.room_type,
      unit_count: Number(f.unit_count),
      max_adults: Number(f.max_adults),
      max_children: Number(f.max_children || 0),
      max_infants: Number(f.max_infants || 0),
      base_price: Number(f.base_price),
    });
  };
  return (
    <>
      <div className="dialog-title" style={{ fontWeight: 700 }}>
        {room ? "Edit room" : "Add a room"}
      </div>
      <div className="dialog-body col" style={{ gap: 14 }} id="wiz-room-form">
        <TextField id="wiz-room-name" label="Room name *" value={f.name} onChange={set("name")} maxLength={60} placeholder="e.g. Deluxe Double" />
        <SelectField label="Type" value={f.room_type} options={WIZARD_ROOM_TYPES} onChange={set("room_type")} />
        <TextField id="wiz-room-count" label="Count of rooms *" value={f.unit_count} onChange={(v) => set("unit_count")(digits(v))} helper="How many identical rooms of this kind you have" />
        <div className="row" style={{ gap: 10 }}>
          <TextField id="wiz-room-adults" label="Adults *" value={f.max_adults} onChange={(v) => set("max_adults")(digits(v))} style={{ flex: 1 }} />
          <TextField id="wiz-room-children" label="Children" value={f.max_children} onChange={(v) => set("max_children")(digits(v))} style={{ flex: 1 }} />
          <TextField id="wiz-room-infants" label="Cots" value={f.max_infants} onChange={(v) => set("max_infants")(digits(v))} style={{ flex: 1 }} />
        </div>
        <TextField id="wiz-room-rate" label="Nightly rate *" value={f.base_price} onChange={(v) => set("base_price")(digits(v))} suffix={<span className="muted">INR / night</span>} />
        {err ? <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div> : null}
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button id="wiz-room-save" onClick={ok}>
          {room ? "Save" : "Add room"}
        </Button>
      </div>
    </>
  );
}

export function WizardRoomsStep({ api, ensureDraft, basePrice }: { api: ApiClient; ensureDraft: () => Promise<number>; basePrice: number }) {
  const app = useApp();
  const [draftId, setDraftId] = useState(0);
  const [rooms, setRooms] = useState<Json[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const id = await ensureDraft();
      if (!(id > 0)) throw new Error("Save your listing first");
      setDraftId(id);
      setRooms((await api.get(`/api/properties/${id}/rooms`)) as Json[]);
    } catch (e) {
      setError(errorText(e));
    }
  }, [api, ensureDraft]);
  useEffect(() => {
    void load();
  }, [load]);

  const edit = async (room?: Json) => {
    const body = await app.openDialog<Json>((close) => <RoomDialog room={room} basePrice={basePrice} close={close} />, { width: 480 });
    if (!body) return;
    setBusy(true);
    try {
      if (room) await api.patch(`/api/properties/${draftId}/rooms/${room.id}`, body);
      else await api.post(`/api/properties/${draftId}/rooms`, body);
      await load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (room: Json) => {
    if (!(await app.confirm({ title: `Remove ${room.name}?`, message: "It won't be offered to guests or channels.", confirm: "Remove", danger: true }))) return;
    setBusy(true);
    try {
      await api.delete(`/api/properties/${draftId}/rooms/${room.id}`);
      await load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (error)
    return (
      <div className="col center" style={{ gap: 10, marginTop: 32 }}>
        <div style={{ color: "var(--danger)" }}>{error}</div>
        <Button kind="outline" onClick={load}>
          Try again
        </Button>
      </div>
    );
  if (!rooms)
    return (
      <div className="center" style={{ marginTop: 40 }}>
        <Spinner />
      </div>
    );
  const units = rooms.reduce((n, r) => n + (Number(r.unit_count) || 1), 0);
  return (
    <div className="col" style={{ gap: 12, marginTop: 32 }} id="wiz-rooms">
      {rooms.length === 0 ? (
        <div style={{ padding: 20, background: "#fff", border: "1px dashed var(--border-strong)", borderRadius: 16, textAlign: "center" }}>
          <Icon name="bed" size={30} color="var(--hint)" />
          <div style={{ fontWeight: 600, marginTop: 6 }}>No rooms yet</div>
          <div className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>{`Renting the whole place as one unit? Skip this step: it's sold as "Entire property" at ${basePrice ? rupees(basePrice) : "your base price"} a night.`}</div>
        </div>
      ) : (
        rooms.map((r) => (
          <div key={r.id} className="row" style={{ gap: 12, padding: "14px 16px", background: "#fff", border: "1px solid var(--border)", borderRadius: 14 }} id={`wiz-room-${r.id}`}>
            <span className="center" style={{ width: 40, height: 40, borderRadius: 10, background: "var(--sage)" }}>
              <Icon name="bed" />
            </span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700 }}>{r.name}</div>
              <div className="muted" style={{ fontSize: 13 }}>{`${typeLabel(r.room_type)} · ${r.unit_count} ${r.unit_count === 1 ? "unit" : "units"} · A:${r.max_adults} C:${r.max_children} I:${r.max_infants ?? 0}`}</div>
            </div>
            <div style={{ fontWeight: 700 }}>{`${rupees(Number(r.effective_price) || 0)}`}<span className="muted" style={{ fontWeight: 500, fontSize: 12.5 }}> / night</span></div>
            <IconButton icon="edit" title="Edit" disabled={busy} onClick={() => edit(r)} />
            <IconButton icon="delete" title="Remove" color="var(--danger)" disabled={busy} onClick={() => remove(r)} />
          </div>
        ))
      )}
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <span className="muted" style={{ fontSize: 13 }}>{rooms.length ? `${rooms.length} room type${rooms.length === 1 ? "" : "s"} · ${units} unit${units === 1 ? "" : "s"} in total` : ""}</span>
        <Button icon="add_circle" id="wiz-room-add" busy={busy} onClick={() => edit()}>
          Add a room
        </Button>
      </div>
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
        These are the same rooms you see in Channel Manager › Rooms & rates. Each one gets its own rate plan there, and when you connect a channel they&apos;re sent to it with their availability and prices.
      </div>
    </div>
  );
}
