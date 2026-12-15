"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { pickDateRange } from "@/components/date-picker";
import { Button, Icon, IconButton, Loading, SelectField, TextField, useWidth } from "@/components/ui";
import type { Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { DateRange, today, ymd } from "@/lib/dates";
import { downloadText } from "@/lib/download";
import { Booking, bookingFromJson, bookingGuests, BookingPage, BookingsApi, bookingSources, money, prettyDate, RoomCatalogEntry, statusLabels } from "../bookings/api";
import { errorText, showBookingDetail, showCreateBookingDialog, StatusPill } from "../bookings/dialogs";
import { Segmented } from "../dashboard/dashboard-screen";

const tabs: Record<string, string> = {
  all: "All",
  upcoming: "Upcoming",
  arriving_soon: "Arriving soon",
  checking_in: "Checking in today",
  checking_out: "Checking out today",
  in_house: "In house",
  pending_payment: "Payment pending",
  completed: "Completed",
  cancelled: "Cancelled",
  offline: "Offline",
};
const paymentFilters: Record<string, string> = { all: "Any payment", pending: "Pending", partial: "Part paid", paid: "Paid" };
const tripLabels: Record<string, string> = { upcoming: "Upcoming", ongoing: "Ongoing", completed: "Completed", cancelled: "Cancelled" };
const payLabel = (s: string) => (s === "paid" ? "Paid" : s === "partial" ? "Part paid" : "Pending");

/**
 * Host Control Center → Reservations: every booking (direct, manual, OTA)
 * with tabs, search, filters, CSV export and the booking detail actions.
 */
export function ReservationsScreen({ api, membership }: { api: BookingsApi; membership: Membership }) {
  const app = useApp();
  const width = useWidth();
  const wide = width >= 900;
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("all");
  const [source, setSource] = useState("all");
  const [status, setStatus] = useState("all");
  const [propertyId, setPropertyId] = useState<number | null>(null);
  const [roomId, setRoomId] = useState<number | null>(null);
  const [view, setView] = useState<"bookings" | "guests">("bookings");
  const [catalog, setCatalog] = useState<RoomCatalogEntry[]>([]);
  const [payment, setPayment] = useState("all");
  const [sort, setSort] = useState("check_in");
  const [checkIn, setCheckIn] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BookingPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const canBook = membership.can("bookings.write");
  const searchRef = useRef(search);
  searchRef.current = search;

  const query = useCallback(
    (): Record<string, string> => ({
      tab,
      q: searchRef.current.trim(),
      source: source === "all" ? "" : source,
      status: status === "all" ? "" : status,
      property_id: propertyId == null ? "" : String(propertyId),
      room_id: roomId == null ? "" : String(roomId),
      payment: payment === "all" ? "" : payment,
      sort,
      check_in_from: checkIn == null ? "" : ymd(checkIn.start),
      check_in_to: checkIn == null ? "" : ymd(checkIn.end),
    }),
    [tab, source, status, propertyId, roomId, payment, sort, checkIn],
  );

  const load = useCallback(
    async (p = 1) => {
      setLoading(true);
      setError(null);
      setPage(p);
      try {
        setData(await api.list({ ...query(), page: String(p), page_size: "25" }));
      } catch (e) {
        setError(errorText(e));
      } finally {
        setLoading(false);
      }
    },
    [api, query],
  );

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    api
      .roomCatalog()
      .then(setCatalog)
      .catch(() => {});
  }, [api]);

  const exportCsv = async () => {
    try {
      const csv = await api.exportCsv(query());
      const ok = downloadText(`bleiben-reservations-${ymd(today())}.csv`, csv);
      app.snack(ok ? "Export downloaded" : "Export is available in the web app");
    } catch (e) {
      app.snack(errorText(e));
    }
  };
  const create = async () => {
    const b = await showCreateBookingDialog(app, { api });
    if (!b) return;
    app.snack(`Booking ${b.code} created for ${b.guestName}`);
    load();
  };
  const open = async (b: Booking) => {
    const changed = await showBookingDetail(app, { api, bookingId: b.id, membership });
    if (changed) load(page);
  };

  const filtered = source !== "all" || status !== "all" || propertyId != null || roomId != null || payment !== "all" || checkIn != null || search.trim() !== "";
  const d = data;
  const dropdown = (label: string, value: string, items: Record<string, string> | [string, string][], set: (v: string) => void) => {
    const pairs = Array.isArray(items) ? items : Object.entries(items);
    return <SelectField dense label={label} value={pairs.some(([k]) => k === value) ? value : pairs[0]?.[0]} options={pairs.map(([v, l]) => ({ value: v, label: l }))} onChange={set} style={{ width: "100%", minWidth: 0 }} />;
  };

  return (
    <div style={{ padding: `${width >= 700 ? 28 : 16}px ${wide ? 32 : width >= 700 ? 20 : 14}px 40px` }}>
      <div className="row page-head" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className="grow" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 30, fontWeight: 600, flexBasis: wide ? undefined : "100%" }}>
          Reservations
        </span>
        <span id="reservations-view">
          <Segmented value={view} options={[["bookings", "Bookings"], ["guests", "Guests"]]} onChange={setView} />
        </span>
        <IconButton icon="download" title="Export CSV" onClick={exportCsv} />
        {canBook ? (
          <Button id="reservations-create" icon="add" onClick={create} style={{ width: 210 }}>
            Create booking
          </Button>
        ) : null}
      </div>
      {view === "guests" ? (
        <GuestsView api={api} membership={membership} />
      ) : (
        <>
          <div className="row hide-scrollbar" style={{ overflowX: "auto", gap: 8 }}>
            {Object.entries(tabs).map(([k, v]) => (
              <button key={k} id={`tab-${k}`} className={`chip choice${tab === k ? " selected" : ""}`} onClick={() => setTab(k)}>
                {tab === k ? <Icon name="check" size={15} /> : null}
                {`${v}${d == null ? "" : ` (${d.counts[k] ?? 0})`}`}
              </button>
            ))}
          </div>
          <div style={{ height: 12 }} />
          <div className="dash-filters">
            <div className="row" style={{ gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <TextField id="reservation-search" value={search} onChange={setSearch} onSubmit={() => load()} placeholder="Search guest, phone, email or booking ID" prefix={<Icon name="search" />} dense style={{ flex: "1 1 280px", minWidth: 0 }} />
              <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <Button
                  kind="outline"
                  icon="date_range"
                  small
                  onClick={async () => {
                    const now = new Date();
                    const r = await pickDateRange(app, { firstDate: new Date(now.getFullYear() - 2, 0, 1), lastDate: new Date(now.getFullYear() + 2, 0, 1), initial: checkIn, help: "Check-in between" });
                    if (r) setCheckIn(r);
                  }}
                >
                  {checkIn == null ? "Check-in dates" : `${prettyDate(ymd(checkIn.start))} – ${prettyDate(ymd(checkIn.end))}`}
                </Button>
                {filtered ? (
                  <Button
                    kind="text"
                    small
                    onClick={() => {
                      setSearch("");
                      searchRef.current = "";
                      setSource("all");
                      setStatus("all");
                      setPropertyId(null);
                      setRoomId(null);
                      setPayment("all");
                      setCheckIn(null);
                      load();
                    }}
                  >
                    Clear filters
                  </Button>
                ) : null}
              </span>
            </div>
            <div className="filter-grid-auto">
              {dropdown("Property", propertyId == null ? "" : String(propertyId), [["", "All properties"], ...catalog.map((p): [string, string] => [String(p.id), p.title])], (v) => {
                setPropertyId(v ? Number(v) : null);
                setRoomId(null);
              })}
              {dropdown(
                "Room",
                roomId == null ? "" : String(roomId),
                [["", "All rooms"], ...catalog.filter((p) => propertyId == null || p.id === propertyId).flatMap((p) => p.rooms.map((r): [string, string] => [String(r.id), `${p.title} · ${r.name}`]))],
                (v) => setRoomId(v ? Number(v) : null),
              )}
              {dropdown("Booked via", source, { all: "All channels", ...bookingSources }, setSource)}
              {dropdown("Status", status, { all: "Any status", ...statusLabels }, setStatus)}
              {dropdown("Payment", payment, paymentFilters, setPayment)}
              {dropdown("Sort", sort, { check_in: "Check-in date", booked: "Newest booked" }, setSort)}
            </div>
          </div>
          <div style={{ height: 14 }} />
          {loading ? (
            <div className="progress" style={{ height: 2 }}>
              <div style={{ width: "40%" }} />
            </div>
          ) : null}
          {error ? (
            <div style={{ padding: 20, color: "var(--danger)" }}>{error}</div>
          ) : d != null && d.items.length === 0 ? (
            <div className="center muted" style={{ padding: 40 }}>
              {filtered || tab !== "all" ? "No bookings match these filters." : "No bookings yet. Create one, or open the calendar to book dates."}
            </div>
          ) : d != null ? (
            <>
              {wide ? (
                <div style={{ background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)", overflowX: "auto" }}>
                  <table className="data">
                    <thead>
                      <tr>
                        {["Booking ID", "Trip", "Check-in", "Property / room", "Guest", "Booked via", "Payment", "Amount", "Guests", "Status"].map((h, i) => (
                          <th key={h} style={{ textAlign: i === 7 || i === 8 ? "right" : "left" }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {d.items.map((b) => (
                        <tr key={b.id} className="clickable" onClick={() => open(b)}>
                          <td style={{ whiteSpace: "nowrap" }}>
                            <b>{b.code}</b>
                            {b.imported ? (
                              <span title="Imported from a synced calendar" style={{ marginLeft: 6 }}>
                                <Icon name="sync" size={15} color="var(--muted)" style={{ verticalAlign: -3 }} />
                              </span>
                            ) : null}
                          </td>
                          <td>{tripLabels[b.tripStatus] ?? b.tripStatus}</td>
                          <td style={{ whiteSpace: "pre-line" }}>{`${prettyDate(b.checkIn, true)}\n${b.nights} night(s)`}</td>
                          <td style={{ maxWidth: 220, whiteSpace: "pre-line" }}>{`${b.propertyTitle}\n${b.roomName}`}</td>
                          <td style={{ whiteSpace: "pre-line" }}>{`${b.guestName}${b.guestPhone ? `\n${b.guestPhone}` : ""}`}</td>
                          <td>{b.sourceLabel ? b.sourceLabel : (bookingSources[b.source] ?? b.source)}</td>
                          <td>
                            <StatusPill status={b.paymentStatus} label={payLabel(b.paymentStatus)} />
                          </td>
                          <td style={{ textAlign: "right", whiteSpace: "pre-line" }}>{`${money(b.total)}${b.balance > 0 ? `\nDue ${money(b.balance)}` : ""}`}</td>
                          <td style={{ textAlign: "right" }}>{bookingGuests(b)}</td>
                          <td>
                            <StatusPill status={b.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                d.items.map((b) => (
                  <button key={b.id} className="card col" onClick={() => open(b)} style={{ width: "100%", marginBottom: 10, padding: 14, cursor: "pointer", textAlign: "left" }}>
                    <div className="row" style={{ width: "100%" }}>
                      <span className="grow" style={{ fontWeight: 700, fontSize: 16 }}>
                        {b.guestName}
                      </span>
                      <StatusPill status={b.status} />
                    </div>
                    <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{`${b.code} · ${b.propertyTitle} · ${b.roomName}`}</div>
                    <div style={{ fontSize: 13, color: "var(--muted)" }}>{`${prettyDate(b.checkIn)} → ${prettyDate(b.checkOut)} · ${bookingGuests(b)} guest(s) · ${bookingSources[b.source] ?? b.source}`}</div>
                    <div className="row" style={{ gap: 8, marginTop: 6 }}>
                      <b>{money(b.total)}</b>
                      <StatusPill status={b.paymentStatus} label={payLabel(b.paymentStatus)} />
                      {b.balance > 0 ? <span style={{ fontSize: 13, color: "var(--warning-ink)" }}>{`Due ${money(b.balance)}`}</span> : null}
                    </div>
                  </button>
                ))
              )}
              <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
                <span className="muted">{`${(d.page - 1) * d.pageSize + 1}–${(d.page - 1) * d.pageSize + d.items.length} of ${d.total}`}</span>
                <IconButton icon="chevron_left" title="Previous page" disabled={d.page <= 1} onClick={() => load(d.page - 1)} />
                <IconButton icon="chevron_right" title="Next page" disabled={d.page * d.pageSize >= d.total} onClick={() => load(d.page + 1)} />
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Guest records built from bookings: contact, stays, nights, spend, history. */
export function GuestsView({ api, membership }: { api: BookingsApi; membership: Membership }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [d, setD] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const qRef = useRef(q);
  qRef.current = q;
  const load = useCallback(async () => {
    try {
      setD(await api.api.get(`/api/bookings/guests/list?q=${encodeURIComponent(qRef.current.trim())}`));
    } catch (e) {
      setError(errorText(e));
    }
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);

  const open = async (g: Json) => {
    const r = await api.api.get(`/api/bookings/guests/detail?key=${encodeURIComponent(g.key)}`);
    const bookings = ((r.bookings as Json[]) ?? []).map(bookingFromJson);
    await app.openDialog<void>(
      (close) => (
        <>
          <div className="dialog-title">{`${r.name}${r.repeat === true ? " · repeat guest" : ""}`}</div>
          <div className="dialog-body">
            <div>{[r.phone, r.email].filter((x) => `${x ?? ""}`).join(" · ")}</div>
            <div className="muted">{`${r.stays} stay(s) · ${r.nights} night(s) · paid ${money(Number(r.spent))} · via ${((r.sources as string[]) ?? []).join(", ")}`}</div>
            <hr className="divider" style={{ margin: "10px 0" }} />
            <div style={{ maxHeight: 360, overflow: "auto" }}>
              {bookings.map((b) => (
                <button key={b.id} className="row" onClick={() => showBookingDetail(app, { api, bookingId: b.id, membership })} style={{ width: "100%", padding: "8px 0", background: "none", border: "none", textAlign: "left", cursor: "pointer", gap: 8 }}>
                  <span className="grow">
                    <span style={{ display: "block", fontSize: 14 }}>{`${b.code} · ${b.propertyTitle} · ${b.roomName}`}</span>
                    <span style={{ display: "block", fontSize: 12.5, color: "var(--muted)" }}>{`${prettyDate(b.checkIn, true)} → ${prettyDate(b.checkOut)} · ${money(b.total)}`}</span>
                  </span>
                  <StatusPill status={b.status} />
                </button>
              ))}
            </div>
          </div>
          <div className="dialog-actions">
            <Button kind="text" onClick={() => close()}>
              Close
            </Button>
          </div>
        </>
      ),
      { width: 608 },
    );
  };

  const items = ((d?.items as Json[]) ?? []) as Json[];
  return (
    <div className="col">
      <TextField id="guest-search" value={q} onChange={setQ} onSubmit={load} placeholder="Search guest name, phone or email" prefix={<Icon name="search" />} dense style={{ maxWidth: 420 }} />
      <div style={{ height: 12 }} />
      {d == null ? error ? <div className="center">{error}</div> : <Loading /> : null}
      {d != null && items.length === 0 ? (
        <div className="center muted" style={{ padding: 30 }}>
          No guests yet. Guests appear here once they book.
        </div>
      ) : null}
      {items.map((g) => (
        <button key={g.key} id={`guest-${g.key}`} className="card row" onClick={() => open(g)} style={{ marginBottom: 8, padding: "12px 16px", gap: 16, cursor: "pointer", textAlign: "left" }}>
          <span className="avatar" style={{ width: 40, height: 40, background: "var(--sand)", color: "var(--ink)" }}>
            {`${g.name ?? ""}` ? `${g.name}`[0].toUpperCase() : "?"}
          </span>
          <span className="grow">
            <span style={{ display: "block", fontSize: 15 }}>{`${g.name}${g.repeat === true ? "  ·  repeat guest" : ""}`}</span>
            <span style={{ display: "block", fontSize: 13.5, color: "var(--muted)", whiteSpace: "pre-line" }}>
              {`${[g.phone, g.email].filter((x) => `${x ?? ""}`).join(" · ")}\n${g.bookings} booking(s) · ${g.stays} stay(s) · ${g.nights} night(s)${g.last_stay != null ? ` · last stay ${prettyDate(g.last_stay, true)}` : ""}`}
            </span>
          </span>
          <b>{money(Number(g.spent))}</b>
        </button>
      ))}
      {d != null ? <div className="muted">{`${d.total} guest(s)`}</div> : null}
    </div>
  );
}
