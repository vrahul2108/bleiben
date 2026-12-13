"use client";

// "Rooms & rates" step of the list-property wizard: the host defines the
// property in terms of room types and rates (type, occupancy and nightly
// rate; how many of each is set later in the Channel Manager), the
// same way Rooms & rates in the Channel Manager does. Rooms are saved on the
// draft straight away, so the Channel Manager shows the same rooms and sends
// them to every connected channel. Every room type needs its own photos
// (MIN_ROOM_PHOTOS); they also become the listing's photos.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import {
  Button,
  Icon,
  IconButton,
  SelectField,
  Spinner,
  TextField,
} from "@/components/ui";
import { ApiException, type ApiClient, type Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { filters } from "@/lib/inputRules";
import { fileToBase64 } from "@/lib/geo";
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
const typeLabel = (v: string) =>
  WIZARD_ROOM_TYPES.find((t) => t.value === v)?.label ?? "Room";
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 7);
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Photos each room type needs before the wizard moves on. */
export const MIN_ROOM_PHOTOS = 3;

/** What Rooms & rates still needs (null = done). */
export function roomsIssue(rooms: Json[]): string | null {
  if (rooms.length === 0) return "Add at least one room type";
  const short = rooms.find(
    (r) => ((r.photos as string[]) ?? []).length < MIN_ROOM_PHOTOS,
  );
  if (short)
    return `Add at least ${MIN_ROOM_PHOTOS} photos of ${short.name} (${((short.photos as string[]) ?? []).length} added)`;
  return null;
}

/** Photos of one room type: thumbnails, remove, and an upload button. */
function RoomPhotos({
  api,
  draftId,
  room,
  onChanged,
}: {
  api: ApiClient;
  draftId: number;
  room: Json;
  onChanged: (room: Json) => void;
}) {
  const app = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const photos = ((room.photos as string[]) ?? []).slice();
  const short = photos.length < MIN_ROOM_PHOTOS;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    setUploading((n) => n + list.length);
    let failed = 0;
    let reason: string | null = null;
    for (const f of list) {
      try {
        if (f.size > 5 * 1024 * 1024) {
          failed++;
          reason = `${f.name} is larger than 5 MB`;
          continue;
        }
        const r = await api.post(
          `/api/properties/${draftId}/rooms/${room.id}/photos`,
          { data: await fileToBase64(f) },
        );
        onChanged(r.room as Json);
      } catch (e) {
        failed++;
        if (e instanceof ApiException) reason = e.message;
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (failed)
      app.snack(
        `${failed} photo${failed === 1 ? "" : "s"} couldn't be uploaded${reason ? `: ${reason}` : ""}`,
      );
  };
  const remove = async (url: string) => {
    try {
      const r = await api.delete(
        `/api/properties/${draftId}/rooms/${room.id}/photos?url=${encodeURIComponent(url)}`,
      );
      onChanged(
        (r as unknown as Json)?.room ?? {
          ...room,
          photos: photos.filter((u) => u !== url),
        },
      );
    } catch (e) {
      app.snack(errorText(e));
    }
  };

  return (
    <div
      className="col"
      style={{ gap: 8, width: "100%" }}
      id={`wiz-room-photos-${room.id}`}
    >
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        hidden
        onChange={(e) =>
          upload(e.target.files).finally(() => (e.target.value = ""))
        }
      />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {photos.map((u) => (
          <div
            key={u}
            style={{
              position: "relative",
              width: 76,
              height: 58,
              borderRadius: 8,
              overflow: "hidden",
              background: "var(--sage)",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaUrl(u)}
              alt=""
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
            <button
              title="Remove photo"
              aria-label="Remove photo"
              onClick={() => remove(u)}
              className="center"
              style={{
                position: "absolute",
                top: 3,
                right: 3,
                width: 20,
                height: 20,
                borderRadius: 10,
                border: "none",
                background: "rgba(0,0,0,.55)",
                color: "#fff",
                cursor: "pointer",
                padding: 0,
              }}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
        <button
          className="col center"
          disabled={uploading > 0}
          onClick={() => input.current?.click()}
          style={{
            width: 76,
            height: 58,
            borderRadius: 8,
            border: `1.5px dashed ${short ? "var(--danger)" : "var(--border-strong)"}`,
            background: "#fff",
            cursor: "pointer",
            gap: 2,
            color: short ? "var(--danger)" : "var(--ink-soft)",
          }}
        >
          {uploading > 0 ? (
            <Spinner small />
          ) : (
            <Icon name="add_photo_alternate" size={20} />
          )}
          <span style={{ fontSize: 11, fontWeight: 600 }}>
            {uploading > 0 ? `${uploading} left` : "Add photos"}
          </span>
        </button>
      </div>
      <div
        style={{
          fontSize: 12.5,
          color: short ? "var(--danger)" : "var(--muted)",
          fontWeight: short ? 600 : 400,
        }}
      >
        {short
          ? `Add at least ${MIN_ROOM_PHOTOS} photos of this room (${photos.length} added) · JPG, PNG or WebP up to 5 MB`
          : `${photos.length} photos · guests and channels see these for this room`}
      </div>
    </div>
  );
}

function RoomDialog({
  room,
  basePrice,
  close,
}: {
  room?: Json;
  basePrice: number;
  close: (v?: Json) => void;
}) {
  const [f, setF] = useState(() => ({
    name: room?.name ?? "",
    room_type: room?.room_type ?? "room",
    max_adults: String(room?.max_adults ?? 2),
    max_children: String(room?.max_children ?? 0),
    max_infants: String(room?.max_infants ?? 0),
    base_price: String(room?.base_price ?? (basePrice || "")),
  }));
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) =>
    setF((x) => ({ ...x, [k]: v }));
  const ok = () => {
    if (!f.name.trim()) return setErr("Enter the room name");
    if (!/^[\p{L}\p{M}]+( [\p{L}\p{M}]+)*$/u.test(f.name.trim()))
      return setErr("Room name can only have letters and spaces");
    if (!(Number(f.max_adults) >= 1))
      return setErr("Adult spaces must be at least 1");
    if (!(Number(f.base_price) >= 100))
      return setErr("The nightly rate must be at least ₹100");
    close({
      name: f.name.trim(),
      room_type: f.room_type,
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
        <TextField
          id="wiz-room-name"
          label="Room name *"
          value={f.name}
          onChange={set("name")}
          filter={filters.letters}
          maxLength={60}
          placeholder="e.g. Deluxe Double"
          helper="Letters and spaces only"
        />
        <SelectField
          label="Type"
          value={f.room_type}
          options={WIZARD_ROOM_TYPES}
          onChange={set("room_type")}
        />
        <div className="row" style={{ gap: 10 }}>
          <TextField
            id="wiz-room-adults"
            label="Adults *"
            value={f.max_adults}
            onChange={(v) => set("max_adults")(digits(v))}
            style={{ flex: 1 }}
          />
          <TextField
            id="wiz-room-children"
            label="Children"
            value={f.max_children}
            onChange={(v) => set("max_children")(digits(v))}
            style={{ flex: 1 }}
          />
          <TextField
            id="wiz-room-infants"
            label="Cots"
            value={f.max_infants}
            onChange={(v) => set("max_infants")(digits(v))}
            style={{ flex: 1 }}
          />
        </div>
        <TextField
          id="wiz-room-rate"
          label="Nightly rate *"
          value={f.base_price}
          onChange={(v) => set("base_price")(digits(v))}
          suffix={<span className="muted">INR / night</span>}
        />
        {err ? (
          <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div>
        ) : null}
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

export function WizardRoomsStep({
  api,
  ensureDraft,
  basePrice,
  onStatus,
}: {
  api: ApiClient;
  ensureDraft: () => Promise<number>;
  basePrice: number;
  onStatus?: (issue: string | null, photos: string[]) => void;
}) {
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
  // Tell the wizard what's still missing (and the photos the listing now has).
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  useEffect(() => {
    if (rooms)
      statusRef.current?.(
        roomsIssue(rooms),
        rooms.flatMap((r) => (r.photos as string[]) ?? []),
      );
  }, [rooms]);
  const replaceRoom = (room: Json) =>
    setRooms((xs) => (xs ?? []).map((r) => (r.id === room.id ? room : r)));

  const edit = async (room?: Json) => {
    const body = await app.openDialog<Json>(
      (close) => <RoomDialog room={room} basePrice={basePrice} close={close} />,
      { width: 480 },
    );
    if (!body) return;
    setBusy(true);
    try {
      if (room)
        await api.patch(`/api/properties/${draftId}/rooms/${room.id}`, body);
      else await api.post(`/api/properties/${draftId}/rooms`, body);
      await load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (room: Json) => {
    if (
      !(await app.confirm({
        title: `Remove ${room.name}?`,
        message: "It won't be offered to guests or channels.",
        confirm: "Remove",
        danger: true,
      }))
    )
      return;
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
  return (
    <div className="col" style={{ gap: 12, marginTop: 32 }} id="wiz-rooms">
      {rooms.length === 0 ? (
        <div
          style={{
            padding: 20,
            background: "#fff",
            border: "1px dashed var(--border-strong)",
            borderRadius: 16,
            textAlign: "center",
          }}
        >
          <Icon name="bed" size={30} color="var(--hint)" />
          <div style={{ fontWeight: 600, marginTop: 6 }}>No rooms yet</div>
          <div
            className="muted"
            style={{ fontSize: 13.5, marginTop: 4 }}
          >{`Define each type of room you offer and its rate, with at least ${MIN_ROOM_PHOTOS} photos of each. Renting the whole place? Add one room of type "Entire place"${basePrice ? ` at ${rupees(basePrice)} a night` : ""}.`}</div>
        </div>
      ) : (
        rooms.map((r) => (
          <div
            key={r.id}
            className="col"
            style={{
              gap: 12,
              padding: "14px 16px",
              background: "#fff",
              border: `1px solid ${((r.photos as string[]) ?? []).length < MIN_ROOM_PHOTOS ? "var(--danger)" : "var(--border)"}`,
              borderRadius: 14,
            }}
            id={`wiz-room-${r.id}`}
          >
            <div className="row" style={{ gap: 12 }}>
              <span
                className="center"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 10,
                  background: "var(--sage)",
                }}
              >
                <Icon name="bed" />
              </span>
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>{r.name}</div>
                <div
                  className="muted"
                  style={{ fontSize: 13 }}
                >{`${typeLabel(r.room_type)} · A:${r.max_adults} C:${r.max_children} I:${r.max_infants ?? 0}`}</div>
              </div>
              <div style={{ fontWeight: 700 }}>
                {`${rupees(Number(r.effective_price) || 0)}`}
                <span
                  className="muted"
                  style={{ fontWeight: 500, fontSize: 12.5 }}
                >
                  {" "}
                  / night
                </span>
              </div>
              <IconButton
                icon="edit"
                title="Edit"
                disabled={busy}
                onClick={() => edit(r)}
              />
              <IconButton
                icon="delete"
                title="Remove"
                color="var(--danger)"
                disabled={busy}
                onClick={() => remove(r)}
              />
            </div>
            <RoomPhotos
              api={api}
              draftId={draftId}
              room={r}
              onChanged={replaceRoom}
            />
          </div>
        ))
      )}
      <div
        className="row"
        style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}
      >
        <span className="muted" style={{ fontSize: 13 }}>
          {rooms.length
            ? `${rooms.length} room type${rooms.length === 1 ? "" : "s"}`
            : ""}
        </span>
        <Button
          icon="add_circle"
          id="wiz-room-add"
          busy={busy}
          onClick={() => edit()}
        >
          Add a room
        </Button>
      </div>
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
        These are the same rooms you see in Channel Manager › Rooms & rates.
        Each one gets its own rate plan there, and when you connect a channel
        they&apos;re sent to it with their availability and prices.
      </div>
    </div>
  );
}
