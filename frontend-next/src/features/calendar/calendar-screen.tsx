"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { pickDateRange } from "@/components/date-picker";
import { Button, Icon, IconButton, SelectField, TextField, useWidth } from "@/components/ui";
import { ApiException } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { addDays, daysBetween, MONTHS, today as todayDate, weekday, ymd } from "@/lib/dates";
import { filters } from "@/lib/inputRules";
import { barCovers, BookingBar, BookingsApi, bookingSources, CalendarData, CalendarProperty, CalendarRoom, money, parseYmd, prettyDate, statusLabels, stayRulesText, weekdays } from "../bookings/api";
import { errorText, showBookingDetail, showCreateBookingDialog, sideSheetWidth } from "../bookings/dialogs";

const DAY_W = 80;
const LABEL_W = 230;
const HEAD_H = 58;
const LANE_H = 24;
const CELL_H = 50;
const BLOCK_REASONS = ["Maintenance", "Owner stay", "Offline booking", "Renovation", "Other"];

interface Selection {
  room: CalendarRoom;
  property: CalendarProperty;
  start: number; // day index, inclusive
  end: number; // day index, inclusive
}

const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Assigns each booking bar to a lane so overlapping stays don't cover each other. */
function lanesOf(r: CalendarRoom): [number[], number] {
  const ends: string[] = [];
  const laneOf = new Map<number, number>();
  for (const b of [...r.bookings].sort((a, b) => a.checkIn.localeCompare(b.checkIn))) {
    let lane = ends.findIndex((e) => e <= b.checkIn);
    if (lane === -1) {
      ends.push(b.checkOut);
      lane = ends.length - 1;
    } else ends[lane] = b.checkOut;
    laneOf.set(b.id, lane);
  }
  return [r.bookings.map((b) => laneOf.get(b.id)!), ends.length];
}

/**
 * Host Control Center → Calendar: multi-property timeline of every room
 * (15 days at a time) with prices, availability, blocks and booking bars.
 */
export function CalendarScreen({ api, membership }: { api: BookingsApi; membership: Membership }) {
  const app = useApp();
  const width = useWidth();
  const wide = width >= 1100;
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState<Date>(() => todayDate());
  const [days, setDays] = useState(15);
  const [data, setData] = useState<CalendarData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState<Selection | null>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [view, setView] = useState<"timeline" | "month">("timeline");
  const [month, setMonth] = useState<Date>(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [propFilter, setPropFilter] = useState<number | null>(null);
  const [roomFilter, setRoomFilter] = useState<number | null>(null);
  const canEdit = membership.can("calendar.write");
  const canBook = membership.can("bookings.write");
  const query = useRef({ view, month, from, days, search });
  query.current = { view, month, from, days, search };

  const monthDays = (m: Date) => new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();

  /** Loads the calendar; returns the fresh data (the day panel re-binds to it). */
  const load = useCallback(
    async (keepSelection = false): Promise<CalendarData | null> => {
      const q = query.current;
      setLoading(true);
      setError(null);
      if (!keepSelection) setSel(null);
      try {
        const d = q.view === "month" ? await api.calendar({ from: ymd(q.month), days: monthDays(q.month), search: q.search.trim() }) : await api.calendar({ from: ymd(q.from), days: q.days, search: q.search.trim() });
        setData(d);
        // Re-bind the selection to the fresh room data.
        setSel((s) => {
          if (!s) return s;
          for (const p of d.properties) for (const r of p.rooms) if (r.id === s.room.id) return { room: r, property: p, start: s.start, end: s.end };
          return null;
        });
        return d;
      } catch (e) {
        setError(errorText(e));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    load();
  }, [load, view, month, from, days]);

  const shift = (n: number) => setFrom((f) => addDays(f, n));

  // Alt + ←/→ moves the visible range; Escape clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === "ArrowLeft") shift(-query.current.days);
      else if (e.altKey && e.key === "ArrowRight") shift(query.current.days);
      else if (e.key === "Escape") setSel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pickStart = async () => {
    const now = new Date();
    const r = await pickDateRange(app, { initial: { start: from, end: addDays(from, days - 1) }, firstDate: new Date(now.getFullYear() - 1, 0, 1), lastDate: new Date(now.getFullYear() + 2, 0, 1), help: "Show dates from – to", save: "Show" });
    if (!r) return;
    setFrom(new Date(r.start.getFullYear(), r.start.getMonth(), r.start.getDate()));
    setDays(Math.min(62, Math.max(1, daysBetween(r.start, r.end) + 1)));
  };

  /** A tap on a sold-out day that a booking covers opens that booking. */
  const bookingOn = (r: CalendarRoom, i: number): BookingBar | null => {
    if (i >= r.cells.length) return null;
    const c = r.cells[i];
    if (c.blocked || c.available > 0) return null;
    const hits = r.bookings.filter((b) => !b.externalBlock && b.checkIn <= c.date && b.checkOut > c.date);
    return hits.length === 1 ? hits[0] : null;
  };

  const openBooking = async (id: number) => {
    const changed = await showBookingDetail(app, { api, bookingId: id, membership });
    if (changed) load(true);
  };

  const createBooking = async (o: { roomId?: number; checkIn?: string; checkOut?: string } = {}) => {
    const b = await showCreateBookingDialog(app, { api, ...o });
    if (!b) return;
    app.snack(`Booking ${b.code} created for ${b.guestName}`);
    load();
  };

  /** A tap on a day opens the booking when booked, else the day panel in a sidebar. */
  const tapCell = async (p: CalendarProperty, r: CalendarRoom, i: number) => {
    const booked = view === "timeline" ? bookingOn(r, i) : null;
    if (booked) return openBooking(booked.id);
    const initial = { room: r, property: p, start: i, end: i };
    setSel(initial);
    await app.openSide<void>(
      (close) => <SelectionPanel initial={initial} api={api} canEdit={canEdit} canBook={canBook} reload={() => load(true)} onSelect={setSel} close={close} onBook={(o) => createBooking(o)} />,
      { width: sideSheetWidth() },
    );
    setSel(null);
  };

  const d = data;
  const visible = (dd: CalendarData) => dd.properties.filter((p) => propFilter == null || p.id === propFilter);
  const roomsOf = (p: CalendarProperty) => p.rooms.filter((r) => roomFilter == null || r.id === roomFilter);
  const today = ymd(todayDate());

  // ── Toolbar ──
  const range = d == null ? "" : `${prettyDate(d.from)} – ${prettyDate(d.to, true)}`;
  const props = d?.properties ?? [];
  const roomChoices = props.filter((p) => propFilter == null || p.id === propFilter).flatMap((p) => p.rooms.map((r) => ({ id: r.id, label: `${p.title} · ${r.name}` })));
  const toolbar = (
    <div className="col" style={{ gap: 10 }}>
    <div className="cal-bar">
      <div id="calendar-view" className="segmented">
        {(
          [
            ["timeline", "view_timeline", "Timeline"],
            ["month", "calendar_view_month", "Month"],
          ] as const
        ).map(([v, icon, l]) => (
          <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
            <Icon name={view === v ? "check" : icon} size={18} style={{ verticalAlign: -4, marginRight: 6 }} />
            {l}
          </button>
        ))}
      </div>
      <select
        id="calendar-property-filter"
        value={props.some((p) => p.id === propFilter) ? String(propFilter) : ""}
        onChange={(e) => {
          setPropFilter(e.target.value ? Number(e.target.value) : null);
          setRoomFilter(null);
          setSel(null);
        }}
        className="cal-select"
      >
        <option value="">All properties</option>
        {props.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title || "Untitled property"}
          </option>
        ))}
      </select>
      <select
        id="calendar-room-filter"
        value={roomChoices.some((r) => r.id === roomFilter) ? String(roomFilter) : ""}
        onChange={(e) => {
          setRoomFilter(e.target.value ? Number(e.target.value) : null);
          setSel(null);
        }}
        className="cal-select"
      >
        <option value="">All rooms</option>
        {roomChoices.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </select>
      <TextField id="calendar-search" value={search} onChange={setSearch} onSubmit={() => load()} placeholder="Search property, ID, city" prefix={<Icon name="search" />} dense style={{ flex: "1 1 220px", minWidth: 0, maxWidth: wide ? 340 : undefined }} />
    </div>
    <div className="cal-bar">
      {view === "month" ? (
        <>
          <IconButton id="prev-month" icon="chevron_left" title="Previous month" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))} />
          <span id="month-label" style={{ fontWeight: 700, fontSize: 16 }}>{`${MONTHS[month.getMonth()]} ${month.getFullYear()}`}</span>
          <IconButton id="next-month" icon="chevron_right" title="Next month" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))} />
        </>
      ) : null}
      {view === "timeline" ? (
        <span className="cal-nav">
          <Button id="prev-15" kind="outline" icon="chevron_left" small title={`Previous ${days} days`} onClick={() => shift(-days)}>
            {wide ? `Previous ${days} days` : null}
          </Button>
          <Button id="calendar-range" kind="outline" icon="date_range" small onClick={pickStart}>
            {range || "Pick dates"}
          </Button>
          <Button id="next-15" kind="outline" icon="chevron_right" small title={`Next ${days} days`} onClick={() => shift(days)}>
            {wide ? `Next ${days} days` : null}
          </Button>
        </span>
      ) : null}
      <Button
        kind="text"
        onClick={() => {
          setFrom(todayDate());
          const n = new Date();
          setMonth(new Date(n.getFullYear(), n.getMonth(), 1));
          load();
        }}
      >
        Today
      </Button>
      <IconButton icon="refresh" title="Refresh" disabled={loading} onClick={() => load(true)} />
      {canBook ? (
        <Button id="calendar-create-booking" icon="add" onClick={() => createBooking()} style={{ marginLeft: "auto" }}>
          Create booking
        </Button>
      ) : null}
    </div>
    </div>
  );

  const dot = (c: string, t: string, border?: string) => (
    <span key={t} className="row" style={{ gap: 6 }}>
      <span style={{ width: 14, height: 14, borderRadius: 4, background: c, border: border ? `1px solid ${border}` : undefined }} />
      <span style={{ fontSize: 13, color: "var(--muted)" }}>{t}</span>
    </span>
  );
  const legend = (
    <div className="wrap" style={{ gap: "6px 16px" }}>
      {dot("#fff", "Available", "var(--border)")}
      {dot("var(--sand)", "Sold out")}
      {dot("#E3E7EE", "Blocked")}
      {dot("var(--forest)", "Confirmed")}
      {dot("var(--clay)", "Pending payment / hold")}
      {dot("var(--danger-soft)", "Overbooked (conflict)", "var(--danger)")}
      {dot("#2F5C8A", "Checked in")}
      <span style={{ fontSize: 13, color: "var(--muted)" }}>{`Tap a date to open it (use Change dates for a range). Alt + ←/→ moves ${days} days.`}</span>
    </div>
  );

  const progress = loading ? (
    <div className="progress" style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, zIndex: 3 }}>
      <div style={{ width: "40%" }} />
    </div>
  ) : null;

  // ── Month grid ──
  const monthBody = (dd: CalendarData) => {
    const firstWeekday = weekday(month);
    const cards: React.ReactNode[] = [];
    for (const p of visible(dd))
      for (const r of roomsOf(p)) {
        const cells: React.ReactNode[] = [];
        for (let i = 1; i < firstWeekday; i++) cells.push(<div key={`e${i}`} />);
        r.cells.forEach((c, i) => {
          const held = r.bookings.filter((b) => b.status === "held" && barCovers(b, c.date));
          const over = !c.blocked && c.booked > c.units;
          const soldOut = !c.blocked && c.available <= 0;
          const isSel = sel != null && sel.room.id === r.id && i >= sel.start && i <= sel.end;
          const bg = isSel ? "var(--secondary-container)" : over ? "var(--danger-soft)" : c.blocked ? "#E3E7EE" : held.length ? "var(--warning-soft)" : soldOut ? "var(--sand)" : "#fff";
          const label = over ? "Overbooked" : c.blocked ? "Blocked" : held.length && soldOut ? "On hold" : soldOut ? "Sold out" : `${c.available}/${c.units} free`;
          const tip = [
            `${prettyDate(c.date, true)} · ${money(c.price)}`,
            ...(c.blocked ? [`Blocked${c.blockReason ? ` · ${c.blockReason}` : ""}`] : []),
            ...r.bookings.filter((b) => barCovers(b, c.date)).map((b) => `${b.guestName} · ${statusLabels[b.status] ?? b.status}${b.holdExpiresAt ? ` · hold until ${hhmm(b.holdExpiresAt)}` : ""}`),
          ].join("\n");
          cells.push(
            <button
              key={c.date}
              id={`month-cell-${r.id}-${c.date}`}
              title={tip}
              onClick={() => tapCell(p, r, i)}
              className="col"
              style={{
                aspectRatio: "1.25",
                padding: 6,
                background: bg,
                borderRadius: 8,
                border: `${c.date === today || over ? 1.5 : 1}px solid ${over ? "var(--danger)" : c.date === today ? "var(--forest)" : "var(--border)"}`,
                cursor: "pointer",
                textAlign: "left",
                opacity: c.date < today ? 0.55 : 1,
                minWidth: 0,
              }}
            >
              <span style={{ fontWeight: 700, fontSize: 13 }}>{parseInt(c.date.substring(8))}</span>
              <span className="grow" />
              <span style={{ fontSize: 11.5, color: c.customPrice ? "var(--clay)" : "var(--ink)" }}>{money(c.price)}</span>
              <span className="ellipsis" style={{ fontSize: 11, color: over || c.blocked ? "var(--danger)" : "var(--muted)", maxWidth: "100%" }}>
                {label}
              </span>
            </button>,
          );
        });
        cards.push(
          <div key={r.id} style={{ marginBottom: 14, padding: 14, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{`${p.title} · ${r.name}`}</div>
            <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{`${r.units} unit${r.units === 1 ? "" : "s"} · ${r.occupancy}% booked`}</div>
            <div className="row" style={{ marginTop: 8, marginBottom: 4 }}>
              {weekdays.map((w) => (
                <span key={w} className="grow" style={{ textAlign: "center", fontSize: 12, color: "var(--muted)" }}>
                  {w}
                </span>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4 }}>{cells}</div>
          </div>,
        );
      }
    if (cards.length === 0)
      return (
        <div className="center muted" style={{ height: "100%" }}>
          No rooms match these filters.
        </div>
      );
    return (
      <div style={{ position: "relative", height: "100%", overflow: "auto" }}>
        {progress}
        {cards}
      </div>
    );
  };

  // ── Timeline ──
  const timeline = (dd: CalendarData) => {
    const rows: { p: CalendarProperty; r: CalendarRoom | null }[] = [];
    for (const p of visible(dd)) {
      rows.push({ p, r: null });
      if (!collapsed.has(p.id)) for (const r of roomsOf(p)) rows.push({ p, r });
    }
    const rowH = (row: { r: CalendarRoom | null }) => (row.r == null ? 40 : CELL_H + LANE_H * Math.max(1, lanesOf(row.r)[1]) + 6);
    const first = dd.days[0];
    const afterLast = ymd(addDays(parseYmd(dd.days[dd.days.length - 1]), 1));
    const border = "1px solid var(--border)";

    const label = (p: CalendarProperty, r: CalendarRoom | null, h: number) => {
      if (r == null) {
        const isCollapsed = collapsed.has(p.id);
        return (
          <button
            key={`p${p.id}`}
            className="row"
            onClick={() =>
              setCollapsed((c) => {
                const n = new Set(c);
                if (!n.delete(p.id)) n.add(p.id);
                return n;
              })
            }
            style={{ width: "100%", height: h, padding: "0 10px", background: "var(--paper)", border: "none", borderBottom: border, borderRight: border, cursor: "pointer", gap: 4, textAlign: "left" }}
          >
            <Icon name={isCollapsed ? "chevron_right" : "expand_more"} size={18} />
            <span className="grow ellipsis" style={{ fontWeight: 700, fontSize: 14 }}>
              {p.title || "Untitled property"}
            </span>
            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{p.serialId ? p.serialId.split("-").pop() : ""}</span>
          </button>
        );
      }
      return (
        <div key={`r${r.id}`} className="col" style={{ height: h, padding: "8px 14px", justifyContent: "center", borderBottom: border, borderRight: border }}>
          <span className="ellipsis" style={{ fontWeight: 600, fontSize: 14 }}>
            {r.name}
          </span>
          <span className="ellipsis" style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{`${r.units} unit${r.units === 1 ? "" : "s"} · up to ${r.maxGuests} guests · ${r.occupancy}% booked`}</span>
        </div>
      );
    };

    const bar = (b: BookingBar, lane: number, dayCount: number) => {
      const start = daysBetween(parseYmd(first), parseYmd(b.checkIn));
      const end = daysBetween(parseYmd(first), parseYmd(b.checkOut));
      // Bars run from mid check-in day to mid check-out day.
      const left = Math.min(dayCount * DAY_W, Math.max(0, start * DAY_W + DAY_W / 2));
      const right = Math.min(dayCount * DAY_W, Math.max(0, end * DAY_W + DAY_W / 2));
      const color = b.status === "checked_in" ? "#2F5C8A" : ["pending_payment", "held", "inquiry"].includes(b.status) ? "var(--clay)" : b.status === "checked_out" ? "var(--muted)" : "var(--forest)";
      const lbl = `${b.externalBlock ? "" : b.status === "held" ? "On hold · " : b.status === "pending_payment" ? "Booking request · " : ""}${b.guestName} · ${b.guests}`;
      return (
        <button
          key={b.id}
          id={`bar-${b.id}`}
          onClick={() => openBooking(b.id)}
          title={`${b.guestName} · ${b.code}\n${prettyDate(b.checkIn)} → ${prettyDate(b.checkOut)} · ${bookingSources[b.source] ?? b.source}${b.holdExpiresAt ? `\nHold expires at ${hhmm(b.holdExpiresAt)}` : ""}${b.balance > 0 ? `\nBalance ${money(b.balance)}` : ""}`}
          className="row"
          style={{ position: "absolute", left: left + 2, width: Math.max(16, right - left - 4), top: CELL_H + lane * LANE_H, height: LANE_H - 4, background: color, borderRadius: 6, border: "none", padding: "0 6px", cursor: "pointer", gap: 4, zIndex: 2 }}
        >
          {b.balance > 0 ? <Icon name="currency_rupee" size={12} color="#fff" /> : null}
          <span className="ellipsis" style={{ fontSize: 12, color: "#fff", fontWeight: 600 }}>
            {lbl}
          </span>
        </button>
      );
    };

    const roomRow = (p: CalendarProperty, r: CalendarRoom, h: number) => {
      const [lanes] = lanesOf(r);
      return (
        <div key={`row${r.id}`} style={{ position: "relative", height: h, display: "flex" }}>
          {r.cells.map((c, i) => {
            const selected = sel != null && sel.room.id === r.id && i >= sel.start && i <= sel.end;
            const soldOut = !c.blocked && c.available <= 0;
            const bg = selected ? "var(--secondary-container)" : !c.blocked && c.booked > c.units ? "var(--danger-soft)" : c.blocked ? "#E3E7EE" : soldOut ? "var(--sand)" : "#fff";
            const rules = stayRulesText(c);
            const tip = (c.blocked ? `Blocked${c.blockReason ? ` · ${c.blockReason}` : ""}${c.blockNotes ? `\n${c.blockNotes}` : ""}` : `${c.available} of ${c.units} available · ${money(c.price)}${c.customPrice ? " (custom)" : ""}`) + (rules ? `\n${rules}` : "");
            return (
              <button
                key={c.date}
                id={`cell-${r.id}-${c.date}`}
                title={tip}
                onClick={() => tapCell(p, r, i)}
                className="col"
                style={{ position: "relative", width: DAY_W, height: h, flexShrink: 0, alignItems: "center", paddingTop: 6, background: bg, border: "none", borderBottom: border, borderRight: border, borderTop: selected ? "1.5px solid var(--forest)" : "none", cursor: "pointer", opacity: c.date < today ? 0.55 : 1 }}
              >
                <span style={{ fontSize: 13, fontWeight: 600, color: c.customPrice ? "var(--clay)" : "var(--ink)", textDecoration: c.blocked ? "line-through" : undefined }}>{money(c.price)}</span>
                <span style={{ fontSize: 11.5, color: c.blocked || c.stopSell ? "var(--danger)" : "var(--muted)" }}>{c.blocked ? "Blocked" : c.booked > c.units ? "Overbooked" : soldOut ? "Sold out" : c.stopSell ? "Closed" : `${c.available} left`}</span>
                {rules && !c.stopSell ? <span className="cal-rule-mark" aria-label={rules}>{c.minStay > 1 ? `${c.minStay}N` : "•"}</span> : null}
              </button>
            );
          })}
          {r.bookings.map((b, k) => (b.checkOut > first && b.checkIn < afterLast ? bar(b, lanes[k], dd.days.length) : null))}
        </div>
      );
    };

    return (
      <div style={{ position: "relative", height: "100%", background: "#fff", border, borderRadius: "var(--r-card)", overflow: "hidden", boxShadow: "var(--elev-1)" }}>
        {progress}
        <div style={{ height: "100%", overflowY: "auto" }}>
          <div className="row" style={{ alignItems: "flex-start" }}>
            <div style={{ width: LABEL_W, flexShrink: 0 }}>
              <div className="row" style={{ height: HEAD_H, padding: "0 14px", borderBottom: border, borderRight: border, fontWeight: 600 }}>{`${dd.totalProperties} propert${dd.totalProperties === 1 ? "y" : "ies"}`}</div>
              {rows.map((row) => label(row.p, row.r, rowH(row)))}
            </div>
            <div className="grow" style={{ overflowX: "auto" }}>
              <div style={{ width: dd.days.length * DAY_W }}>
                <div className="row">
                  {dd.days.map((day) => {
                    const dt = parseYmd(day);
                    const isToday = day === today;
                    return (
                      <div key={day} className="col" style={{ width: DAY_W, height: HEAD_H, flexShrink: 0, alignItems: "center", justifyContent: "center", background: isToday ? "var(--sage)" : weekday(dt) >= 6 ? "#FBFAF6" : "#fff", borderBottom: border, borderRight: border }}>
                        <span style={{ fontSize: 12, color: "var(--muted)" }}>{weekdays[weekday(dt) - 1]}</span>
                        <span style={{ fontSize: 13.5, fontWeight: isToday ? 700 : 500 }}>{prettyDate(day)}</span>
                      </div>
                    );
                  })}
                </div>
                {rows.map((row) => (row.r == null ? <div key={`ph${row.p.id}`} style={{ height: 40, background: "var(--paper)", borderBottom: border }} /> : roomRow(row.p, row.r, rowH(row))))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  let body: React.ReactNode;
  if (d == null)
    body = (
      <div className="center" style={{ height: "100%" }}>
        {error ? (
          <div className="col" style={{ alignItems: "center" }}>
            <div style={{ color: "var(--danger)" }}>{error}</div>
            <Button kind="text" onClick={() => load()}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="spinner" />
        )}
      </div>
    );
  else if (view === "month" && d.properties.length) body = monthBody(d);
  else if (d.properties.length === 0)
    body = (
      <div className="center muted" style={{ height: "100%" }}>
        {search ? "No properties match your search." : "No rooms yet. Add rooms to a property to see them here."}
      </div>
    );
  else body = timeline(d);

  return (
    <div className="col" style={{ height: "100%", padding: `18px ${wide ? 32 : 12}px 12px` }}>
      <div className="toolbar">{toolbar}</div>
      <div style={{ height: 10 }} />
      {legend}
      <div style={{ height: 10 }} />
      <div className="grow" style={{ minHeight: 0 }}>
        {body}
      </div>
    </div>
  );
}

/** Side panel for a selected date range: availability (block / unblock), pricing (fixed or ±%), and Create booking. */
function SelectionPanel({
  initial,
  api,
  canEdit,
  canBook,
  reload,
  onSelect,
  close,
  onBook,
}: {
  initial: Selection;
  api: BookingsApi;
  canEdit: boolean;
  canBook: boolean;
  reload: () => Promise<CalendarData | null>;
  onSelect: (s: Selection | null) => void;
  close: () => void;
  onBook: (o: { roomId: number; checkIn: string; checkOut: string }) => void;
}) {
  const app = useApp();
  const [sel, setSelLocal] = useState<Selection | null>(initial);
  const [price, setPrice] = useState("");
  const [percent, setPercent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([]); // 0=Sun..6=Sat, empty = every day
  const firstCell = initial.room.cells[initial.start];
  const [minStay, setMinStay] = useState(firstCell.minStay > 1 ? String(firstCell.minStay) : "");
  const [maxStay, setMaxStay] = useState(firstCell.maxStay > 0 ? String(firstCell.maxStay) : "");
  const [stopSell, setStopSell] = useState(firstCell.stopSell);
  const [noArrival, setNoArrival] = useState(firstCell.closedToArrival);
  const [noDeparture, setNoDeparture] = useState(firstCell.closedToDeparture);
  const initCells = initial.room.cells.slice(initial.start, initial.end + 1);
  const firstBlocked = initCells.find((c) => c.blocked);
  const [reason, setReason] = useState(firstBlocked?.blockReason && BLOCK_REASONS.includes(firstBlocked.blockReason) ? firstBlocked.blockReason : BLOCK_REASONS[0]);
  const [notes, setNotes] = useState(firstBlocked?.blockNotes ?? "");

  const update = (s: Selection | null) => {
    setSelLocal(s);
    onSelect(s);
  };

  if (sel == null) return null; // calendar reloaded underneath
  const cells = sel.room.cells.slice(sel.start, sel.end + 1);
  const from = cells[0].date;
  const to = cells[cells.length - 1].date;
  const allBlocked = cells.every((c) => c.blocked);
  const anyBlocked = cells.some((c) => c.blocked);
  const anyBooked = cells.some((c) => c.booked > 0);
  const n = cells.length;
  const ids = [sel.room.id];
  const dow = daysOfWeek.length ? [...daysOfWeek].sort() : null;

  const run = async (call: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await call();
      app.snack(done);
      const d = await reload();
      if (d) {
        let next: Selection | null = null;
        for (const p of d.properties) for (const r of p.rooms) if (r.id === sel.room.id) next = { room: r, property: p, start: sel.start, end: sel.end };
        update(next);
      }
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  /** Pick a range within the days on screen for this room. */
  const changeDates = async () => {
    const room = sel.room;
    const first = parseYmd(room.cells[0].date);
    const last = parseYmd(room.cells[room.cells.length - 1].date);
    const r = await pickDateRange(app, { initial: { start: parseYmd(from), end: parseYmd(to) }, firstDate: first, lastDate: last, help: `Select dates for ${room.name}` });
    if (!r) return;
    const a = Math.min(room.cells.length - 1, Math.max(0, daysBetween(first, r.start)));
    const b = Math.min(room.cells.length - 1, Math.max(a, daysBetween(first, r.end)));
    update({ ...sel, start: a, end: b });
    setDaysOfWeek([]);
  };

  return (
    <div style={{ padding: 20 }}>
      <div className="row">
        <span className="grow" style={{ fontSize: 18, fontWeight: 700 }}>
          {sel.room.name}
        </span>
        <IconButton icon="close" title="Close" onClick={close} />
      </div>
      <div style={{ fontSize: 13.5, color: "var(--muted)" }}>{`${sel.property.title} · ${prettyDate(from)}${n > 1 ? ` – ${prettyDate(to)}` : ""} · ${n} day${n === 1 ? "" : "s"}`}</div>
      <div style={{ marginTop: 8 }}>
        <Button id="change-dates" kind="outline" icon="date_range" small onClick={changeDates}>
          Change dates
        </Button>
      </div>
      {n > 1 ? (
        <>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 10, marginBottom: 4 }}>Apply to</div>
          <div className="wrap" style={{ gap: 4 }}>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dname, i) => (
              <button key={dname} className={`chip choice${daysOfWeek.includes(i) ? " selected" : ""}`} style={{ padding: "4px 10px" }} onClick={() => setDaysOfWeek((x) => (x.includes(i) ? x.filter((y) => y !== i) : [...x, i]))}>
                {daysOfWeek.includes(i) ? <Icon name="check" size={15} /> : null}
                {dname}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{daysOfWeek.length === 0 ? "Every day in the range" : "Only the selected weekdays"}</div>
        </>
      ) : null}
      <hr className="divider" style={{ margin: "14px 0" }} />
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Availability</div>
      {anyBooked && !allBlocked ? <div style={{ fontSize: 12.5, color: "var(--warning-ink)", marginBottom: 8 }}>Some of these dates have bookings. Blocking only stops new bookings.</div> : null}
      <SelectField dense label="Reason" value={reason} options={BLOCK_REASONS.map((r) => ({ value: r, label: r }))} onChange={setReason} disabled={!canEdit} />
      <div style={{ height: 8 }} />
      <TextField label="Notes for your team" value={notes} onChange={setNotes} disabled={!canEdit} multiline rows={2} />
      {canEdit ? (
        <div className="wrap" style={{ gap: 8, marginTop: 10 }}>
          {!allBlocked ? (
            <Button id="block-dates" kind="outline" icon="block" small disabled={busy} onClick={() => run(() => api.block(ids, from, to, { reason, notes: notes.trim(), days: dow }), `Blocked ${prettyDate(from)}${n > 1 ? ` – ${prettyDate(to)}` : ""}`)}>
              Block
            </Button>
          ) : null}
          {anyBlocked ? (
            <Button id="unblock-dates" kind="outline" icon="lock_open" small disabled={busy} onClick={() => run(() => api.unblock(ids, from, to, { days: dow }), "Dates opened for booking")}>
              Unblock
            </Button>
          ) : null}
          {anyBlocked ? (
            <Button kind="text" small disabled={busy} onClick={() => run(() => api.updateBlockReason(ids, from, to, { reason, notes: notes.trim() }), "Block reason updated")}>
              Save reason
            </Button>
          ) : null}
        </div>
      ) : null}
      <hr className="divider" style={{ margin: "14px 0" }} />
      <div style={{ fontWeight: 700 }}>Pricing</div>
      <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>{`Base ${money(sel.room.basePrice)} / night`}</div>
      <div className="segmented" style={{ marginTop: 8 }}>
        <button className={!percent ? "on" : ""} onClick={() => setPercent(false)}>
          Set price
        </button>
        <button className={percent ? "on" : ""} onClick={() => setPercent(true)}>
          Adjust by %
        </button>
      </div>
      <div style={{ height: 8 }} />
      <TextField id="rate-value" dense label={percent ? "Change (%) e.g. 10 or -15" : "Price per night (₹)"} value={price} onChange={setPrice} filter={percent ? filters.signedAmount : filters.amount} disabled={!canEdit} inputMode="decimal" />
      {canEdit ? (
        <div style={{ marginTop: 8 }}>
          <Button
            id="apply-rate"
            kind="outline"
            small
            disabled={busy}
            onClick={() => {
              const v = parseFloat(price.trim());
              if (isNaN(v)) return app.snack("Enter a number");
              run(async () => {
                const updated = await api.setRates(ids, from, to, { price: percent ? null : v, percent: percent ? v : null, days: dow });
                if (updated === 0) throw new ApiException("No dates matched the selected weekdays");
              }, "Price updated");
            }}
          >
            Apply price
          </Button>
        </div>
      ) : null}
      <hr className="divider" style={{ margin: "14px 0" }} />
      <div style={{ fontWeight: 700 }}>Stay rules</div>
      <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>Apply to your booking page and every connected channel. Min and max stay count from the check-in night.</div>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <div className="grow">
          <TextField id="rule-min-stay" dense label="Min nights" value={minStay} onChange={setMinStay} filter={filters.digits} disabled={!canEdit} inputMode="numeric" />
        </div>
        <div className="grow">
          <TextField id="rule-max-stay" dense label="Max nights" value={maxStay} onChange={setMaxStay} filter={filters.digits} disabled={!canEdit} inputMode="numeric" />
        </div>
      </div>
      <div className="col" style={{ gap: 2, marginTop: 8 }}>
        {(
          [
            ["rule-stop-sell", "Close to new bookings (stop-sell)", stopSell, setStopSell],
            ["rule-cta", "No check-in on these days", noArrival, setNoArrival],
            ["rule-ctd", "No check-out on these days", noDeparture, setNoDeparture],
          ] as const
        ).map(([id, label, on, set]) => (
          <label key={id} className="row" style={{ gap: 8, fontSize: 14, cursor: canEdit ? "pointer" : "default", padding: "4px 0" }}>
            <input id={id} type="checkbox" checked={on} disabled={!canEdit} onChange={(e) => set(e.target.checked)} style={{ width: 16, height: 16, accentColor: "var(--forest)" }} />
            {label}
          </label>
        ))}
      </div>
      {canEdit ? (
        <div className="wrap" style={{ gap: 8, marginTop: 8 }}>
          <Button
            id="apply-rules"
            kind="outline"
            small
            disabled={busy}
            onClick={() => {
              const min = minStay.trim() ? parseInt(minStay, 10) : 1;
              const max = maxStay.trim() ? parseInt(maxStay, 10) : null;
              if (min < 1 || min > 365 || (max != null && (max < 1 || max > 365))) return app.snack("Nights must be from 1 to 365");
              if (max != null && max < min) return app.snack("Max nights can't be less than min nights");
              run(async () => {
                const updated = await api.setStayRules(ids, from, to, { minStay: min, maxStay: max, stopSell, closedToArrival: noArrival, closedToDeparture: noDeparture, days: dow });
                if (updated === 0) throw new ApiException("No dates matched the selected weekdays");
              }, "Stay rules saved");
            }}
          >
            Save rules
          </Button>
          {cells.some((c) => c.customRules) ? (
            <Button
              id="clear-rules"
              kind="text"
              small
              disabled={busy}
              onClick={() => {
                setMinStay("");
                setMaxStay("");
                setStopSell(false);
                setNoArrival(false);
                setNoDeparture(false);
                run(() => api.setStayRules(ids, from, to, { clear: true, days: dow }), "Stay rules removed");
              }}
            >
              Remove rules
            </Button>
          ) : null}
        </div>
      ) : null}
      {canBook ? (
        <>
          <hr className="divider" style={{ margin: "14px 0" }} />
          <Button
            id="book-selection"
            icon="add"
            block
            disabled={allBlocked}
            style={{ minHeight: 46 }}
            onClick={() => {
              const args = { roomId: sel.room.id, checkIn: from, checkOut: ymd(addDays(parseYmd(to), 1)) };
              // Close the day sidebar first; the booking form opens on the calendar.
              close();
              onBook(args);
            }}
          >
            {`Book ${n === 1 ? "1 night" : `${n} nights`}`}
          </Button>
        </>
      ) : null}
    </div>
  );
}
