"use client";

import React, { CSSProperties, ReactNode, useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { pickDateRange } from "@/components/date-picker";
import { DonutChart, colorAt } from "@/components/donut-chart";
import { Button, Icon, SelectField, useWidth } from "@/components/ui";
import type { Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { DateRange, ymd } from "@/lib/dates";
import { BookingsApi, money, prettyDate } from "../bookings/api";
import { errorText, showBookingDetail, showCreateBookingDialog, StatusPill } from "../bookings/dialogs";

const periods: Record<string, string> = {
  last_7: "Last 7 days",
  last_30: "Last 30 days",
  last_60: "Last 60 days",
  next_7: "Next 7 days",
  next_30: "Next 30 days",
  next_60: "Next 60 days",
  custom: "Custom range",
};
const countBy: Record<string, string> = { check_in: "Check-in date", check_out: "Check-out date", booked: "Booking date" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function compactMoney(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? "-" : "";
  if (a >= 10000000) return `${s}₹${(a / 10000000).toFixed(1)}Cr`;
  if (a >= 100000) return `${s}₹${(a / 100000).toFixed(1)}L`;
  if (a >= 1000) return `${s}₹${(a / 1000).toFixed(1)}k`;
  return money(v);
}

export function Segmented<T extends string>({ value, options, onChange, small }: { value: T; options: [T, string][]; onChange: (v: T) => void; small?: boolean }) {
  return (
    <div className="segmented">
      {options.map(([v, l]) => (
        <button key={v} className={value === v ? "on" : ""} onClick={() => onChange(v)} style={small ? { padding: "6px 12px", fontSize: 13 } : undefined}>
          {value === v ? <Icon name="check" size={15} style={{ marginRight: 4, verticalAlign: -3 }} /> : null}
          {l}
        </button>
      ))}
    </div>
  );
}

/** Equal-width, equal-height cards, [cols] per row. */
export function Grid({ cards, cols, gap = 12 }: { cards: ReactNode[]; cols: number; gap?: number }) {
  return <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap }}>{cards}</div>;
}

export function Card({ title, children, trailing, help, id, style }: { title: string; children: ReactNode; trailing?: ReactNode; help?: string; id?: string; style?: CSSProperties }) {
  return (
    <div id={id} className="col" style={{ padding: 16, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)", ...style }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="grow" style={{ fontSize: 16, fontWeight: 700 }}>
          {title}
        </span>
        {trailing}
      </div>
      {help ? <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{help}</div> : null}
      <div style={{ height: 10 }} />
      {children}
    </div>
  );
}

/**
 * Host Control Center → Dashboard: quick actions, filter row, KPI cards against
 * the previous period, a Today column, sources and where money goes (donut
 * charts), properties ranking and revenue & expenses by month.
 */
/** Notification kinds that mean "someone booked one of your properties". */
const NEW_BOOKING_KINDS = ["booking_created", "booking_confirmed"];

function noticeTime(iso: string) {
  const t = new Date(iso);
  if (isNaN(t.getTime())) return "";
  return `${prettyDate(ymd(t))}, ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
}

/**
 * Unread new-booking notifications, shown at the top of the dashboard (the
 * same notifications the Inbox lists). Opening or dismissing one marks it read,
 * which also clears it from the Inbox badge.
 */
function NewBookingsPanel({ api, membership, onOpenSection, onChanged }: { api: BookingsApi; membership: Membership; onOpenSection: (k: string) => void; onChanged?: () => void }) {
  const app = useApp();
  const [items, setItems] = useState<Json[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.api.get(`/api/notifications?unread=true&kind=${NEW_BOOKING_KINDS.join(",")}&page_size=20`);
      setItems((r.items as Json[]) ?? []);
      setTotal(Number(r.total) || 0);
    } catch {
      // Best-effort: the dashboard still works without it.
    }
  }, [api]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  const markRead = async (ids: number[]) => {
    for (const id of ids) await api.api.post(`/api/notifications/${id}/read`, {});
    onChanged?.();
  };

  const dismiss = async (n: Json) => {
    setItems((xs) => xs.filter((x) => x.id !== n.id));
    setTotal((x) => Math.max(0, x - 1));
    await markRead([Number(n.id)]);
  };

  const open = async (n: Json) => {
    await dismiss(n);
    if (n.booking_id != null && membership.can("bookings.read")) await showBookingDetail(app, { api, bookingId: Number(n.booking_id), membership });
  };

  const dismissAll = async () => {
    setBusy(true);
    try {
      await markRead(items.map((x) => Number(x.id)));
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (items.length === 0) return null;
  const shown = items.slice(0, 5);
  const more = total - shown.length;
  return (
    <div id="new-bookings" className="col" style={{ marginBottom: 10, padding: "12px 14px", background: "#fff", border: "1px solid var(--forest)", borderRadius: "var(--r-card)", gap: 4 }}>
      <div className="row" style={{ gap: 8 }}>
        <Icon name="add_task" size={20} color="var(--forest)" />
        <span className="grow" style={{ fontWeight: 700 }}>{total === 1 ? "You have a new booking" : `You have ${total} new bookings`}</span>
        <Button kind="text" small onClick={() => onOpenSection("inbox")}>
          Open inbox
        </Button>
        <Button kind="text" small disabled={busy} onClick={dismissAll}>
          Mark all seen
        </Button>
      </div>
      {shown.map((n) => (
        <div key={n.id} className="row" style={{ gap: 10, padding: "6px 0", borderTop: "1px solid var(--border)" }}>
          <button onClick={() => open(n)} className="grow" style={{ minWidth: 0, background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}>
            <span className="ellipsis" style={{ display: "block", fontWeight: 600 }}>
              {n.title}
            </span>
            <span className="ellipsis" style={{ display: "block", fontSize: 13, color: "var(--muted)" }}>
              {`${n.body}${n.body ? " · " : ""}${noticeTime(n.created_at)}`}
            </span>
          </button>
          {n.booking_id != null && membership.can("bookings.read") ? (
            <Button kind="outline" small onClick={() => open(n)}>
              View booking
            </Button>
          ) : null}
          <button title="Dismiss" aria-label="Dismiss" onClick={() => dismiss(n)} className="icon-btn sm">
            <Icon name="close" size={18} />
          </button>
        </div>
      ))}
      {more > 0 ? <div style={{ fontSize: 12.5, color: "var(--muted)", paddingTop: 4 }}>{`+${more} more in the Inbox`}</div> : null}
    </div>
  );
}

export function DashboardScreen({ api, membership, hostName, onOpenSection, onAddExpense, onCreateProperty, onNotificationsChanged }: { api: BookingsApi; membership: Membership; hostName: string; onOpenSection: (k: string) => void; onAddExpense: () => void; onCreateProperty?: () => void; onNotificationsChanged?: () => void }) {
  const app = useApp();
  const width = useWidth();
  const wide = width >= 1150;
  const [period, setPeriod] = useState("last_30");
  const [count, setCount] = useState("check_in");
  const [custom, setCustom] = useState<DateRange | null>(null);
  const [city, setCity] = useState("");
  const [property, setProperty] = useState("");
  const [year, setYear] = useState<number | null>(null);
  const [d, setD] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sourcesBy, setSourcesBy] = useState<"revenue" | "bookings">("revenue");
  const [rankBy, setRankBy] = useState<"revenue" | "expenses">("revenue");
  const [allProps, setAllProps] = useState(false);
  const [allCats, setAllCats] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const q: Record<string, string> = { period, count_by: count };
    if (period === "custom" && custom) {
      q.from = ymd(custom.start);
      q.to = ymd(custom.end);
    }
    if (city) q.city = city;
    if (property) q.property_id = property;
    if (year != null) q.year = String(year);
    try {
      setD(await api.api.get(`/api/dashboard?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [api, period, count, custom, city, property, year]);

  useEffect(() => {
    load();
  }, [load]);

  const addBooking = async () => {
    const b = await showCreateBookingDialog(app, { api });
    if (!b) return;
    app.snack(`Booking ${b.code} created for ${b.guestName}`);
    load();
  };

  if (d == null)
    return (
      <div className="center" style={{ height: "100%", minHeight: 300 }}>
        {error == null ? (
          <div className="spinner" />
        ) : (
          <div className="col" style={{ maxWidth: 460, alignItems: "center", textAlign: "center" }}>
            <div style={{ fontSize: 18, fontWeight: 600 }}>We couldn&apos;t load your figures.</div>
            <div className="muted" style={{ marginTop: 6, whiteSpace: "pre-line" }}>{`${error}\nNothing is wrong with your data.`}</div>
            <Button kind="text" onClick={load}>
              Try again
            </Button>
          </div>
        )}
      </div>
    );

  const change = (v: number | null | undefined, o: { pts?: boolean; inverse?: boolean } = {}) => {
    if (v == null) return <span style={{ fontSize: 12.5, color: "var(--muted)" }}>new</span>;
    const up = v > 0;
    const good = o.inverse ? !up : up;
    const color = v === 0 ? "var(--muted)" : good ? "var(--success)" : "var(--danger)";
    return <span style={{ fontSize: 12.5, fontWeight: 600, color, whiteSpace: "nowrap" }}>{`${up ? "↑" : v < 0 ? "↓" : ""}${Math.abs(v)}${o.pts ? " pts" : "%"}`}</span>;
  };
  const stat = (label: string, value: string, color?: string, id?: string) => (
    <div key={label} className="row" style={{ padding: "3px 0" }}>
      <span className="grow" style={{ color: "var(--muted)", fontSize: 13.5 }}>
        {label}
      </span>
      <span id={id} style={{ fontWeight: 700, color }}>
        {value}
      </span>
    </div>
  );

  // Header & alerts
  const h = new Date().getHours();
  const greet = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const first = hostName.trim().split(" ")[0];

  // Quick actions
  const tile = (t: string, sub: string, icon: string, onTap: (() => void) | undefined, id: string) => (
    <button key={id} id={id} onClick={onTap} className="row card" style={{ padding: 14, gap: 12, cursor: "pointer", textAlign: "left" }}>
      <span className="avatar" style={{ width: 36, height: 36, background: "var(--sage)" }}>
        <Icon name={icon} size={18} color="var(--forest)" />
      </span>
      <span className="grow">
        <span style={{ display: "block", fontWeight: 600 }}>{t}</span>
        <span style={{ display: "block", fontSize: 12.5, color: "var(--muted)" }}>{sub}</span>
      </span>
    </button>
  );
  const tiles = [
    ...(membership.can("bookings.write") ? [tile("Add direct booking", "Offline or phone booking", "add_box", addBooking, "qa-booking")] : []),
    ...(membership.can("expenses.write") ? [tile("Add expenses", "Record a new cost", "receipt_long", onAddExpense, "qa-expense")] : []),
    ...(membership.can("properties.write") && onCreateProperty ? [tile("Create property", "Add a homestay, villa or cottage", "add_home", onCreateProperty, "qa-create-property")] : []),
    tile("Properties", "Manage listings and rates", "holiday_village", () => onOpenSection("properties"), "qa-properties"),
  ];

  // Filters
  const r = d.range;
  const cmp = r.compare;
  const f = d.filters;
  const cities = (f.cities as string[]) ?? [];
  const props = (f.properties as Json[]) ?? [];
  const drop = (label: string, value: string, items: Record<string, string> | [string, string][], on: (v: string) => void, w = 180) => {
    const pairs = Array.isArray(items) ? items : Object.entries(items);
    return <SelectField dense label={label} value={pairs.some(([k]) => k === value) ? value : pairs[0]?.[0]} options={pairs.map(([v, l]) => ({ value: v, label: l }))} onChange={on} style={{ width: w }} />;
  };
  const filtersRow = (
    <div className="wrap" style={{ gap: 10 }}>
      <span className="muted">Showing</span>
      {drop("Count bookings by", count, countBy, setCount)}
      {drop(
        "Period",
        period,
        periods,
        async (v) => {
          if (v === "custom") {
            const now = new Date();
            const picked = await pickDateRange(app, { firstDate: new Date(now.getFullYear() - 3, 0, 1), lastDate: new Date(now.getFullYear() + 2, 0, 1), initial: custom, help: "Show figures for" });
            if (!picked) return;
            setCustom(picked);
          }
          setPeriod(v);
        },
        160,
      )}
      <span style={{ fontWeight: 600 }}>{`${prettyDate(r.from)} – ${prettyDate(r.to, true)}`}</span>
      <span style={{ color: "var(--muted)", fontSize: 13 }}>{`vs ${prettyDate(cmp.from)} – ${prettyDate(cmp.to)}`}</span>
      {drop("Location", city, [["", "All locations"], ...cities.map((c): [string, string] => [c, c])], setCity, 160)}
      {drop("Property", property, [["", `All properties (${props.length})`], ...props.map((p): [string, string] => [`${p.id}`, p.title as string])], setProperty, 200)}
      {city || property || period !== "last_30" || count !== "check_in" ? (
        <Button
          kind="text"
          onClick={() => {
            setCity("");
            setProperty("");
            setPeriod("last_30");
            setCount("check_in");
          }}
        >
          Clear all
        </Button>
      ) : null}
      <Button id="refresh-figures" kind="outline" icon="refresh" small disabled={loading} onClick={load}>
        Refresh figures
      </Button>
    </div>
  );

  // Overviews
  let overviews: ReactNode = null;
  if (d.overview != null) {
    const o = d.overview;
    const p = d.payments;
    const inv = d.inventory;
    const src = o.by_source;
    overviews = (
      <Grid
        cols={width >= 1150 ? 3 : width >= 700 ? 2 : 1}
        cards={[
          <Card key="b" id="booking-overview" title="Bookings" help="In the selected period">
            {stat("Total reservations", `${o.total}`, undefined, "ov-total")}
            {stat("Booked today", `${o.booked_today}`)}
            {stat("Upcoming stays", `${o.upcoming}`)}
            {stat("Confirmed", `${o.confirmed}`, "var(--success)")}
            {stat("Pending", `${o.pending}`, "var(--warning-ink)")}
            {stat("Cancelled", `${o.cancelled}`, "var(--danger)")}
            {stat("Direct · OTA · Manual", `${src.direct} · ${src.ota} · ${src.manual}`)}
          </Card>,
          <Card key="p" id="payment-overview" title="Payments" help="In the selected period">
            {stat("Total booking value", money(p.booking_value))}
            {stat("Advance collected", money(p.collected), "var(--success)")}
            {stat("Pending balances", money(p.pending_balance), "var(--warning-ink)")}
            {stat("Paid online", money(p.online_paid))}
            {stat("Failed payments", `${p.failed_count}${p.failed_count > 0 ? ` · ${money(p.failed_amount)}` : ""}`, p.failed_count > 0 ? "var(--danger)" : undefined)}
          </Card>,
          <Card key="i" id="property-overview" title="Properties today" help={`${inv.properties} properties · ${inv.rooms} rooms · ${inv.units} units`}>
            {stat("Available units", `${inv.available}`, "var(--success)")}
            {stat("Booked units", `${inv.booked}`)}
            {stat("Blocked units", `${inv.blocked}`, "var(--muted)")}
            <hr className="divider" style={{ margin: "8px 0" }} />
            {(inv.by_property as Json[]).slice(0, 5).map((x) => stat(`${x.title}`, `${x.available} of ${x.units} free`))}
          </Card>,
        ]}
      />
    );
  }

  // KPIs
  const k = d.kpis;
  const kpi = (title: string, value: string, sub: string, ch: ReactNode, help: string, id: string) => (
    <div key={id} id={id} style={{ padding: 14, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
      <div className="row">
        <span className="grow" style={{ fontSize: 13.5, color: "var(--muted)" }}>
          {title}
        </span>
        <span title={help} style={{ display: "inline-flex" }}>
          <Icon name="info" size={15} color="var(--hint)" />
        </span>
      </div>
      <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 22, fontWeight: 600, marginTop: 4 }}>{value}</div>
      <div className="row" style={{ gap: 6, marginTop: 2 }}>
        {ch}
        <span className="grow ellipsis" style={{ fontSize: 12.5, color: "var(--muted)" }}>
          {sub}
        </span>
      </div>
    </div>
  );
  const kpis = (
    <Grid
      cols={width >= 700 ? 3 : 2}
      cards={[
        kpi("Net revenue", money(k.revenue.value), `Stay ${compactMoney(k.revenue.stay)} · Extras ${compactMoney(k.revenue.extras)}`, change(k.revenue.change), "Sum of the payout recorded against every booking in the period", "kpi-revenue"),
        kpi("Expenses", money(k.expenses.value), k.expenses.pct_of_revenue == null ? "No revenue yet" : `${k.expenses.pct_of_revenue}% of revenue`, change(k.expenses.change, { inverse: true }), "Everything recorded as a cost against these properties, across all categories", "kpi-expenses"),
        kpi("Net operating income", money(k.noi.value), k.noi.margin == null ? "—" : `${k.noi.margin}% margin`, change(k.noi.change), "Net revenue − expenses", "kpi-noi"),
        kpi("Occupancy", `${k.occupancy.value}%`, `${k.occupancy.booked_nights} of ${k.occupancy.available_nights} nights`, change(k.occupancy.change_pts, { pts: true }), "Share of available time actually booked. A deliberately blocked night still counts as available time", "kpi-occupancy"),
        kpi("Net ADR", money(k.adr.value), "per booked night", change(k.adr.change), "Net revenue per booked night", "kpi-adr"),
        kpi("Net RevPAR", money(k.revpar.value), "per available night", change(k.revpar.change), "Net revenue per available night, booked or not", "kpi-revpar"),
      ]}
    />
  );

  // Today
  const t = d.today_panel;
  const rows: [string, string][] = [
    ["check_ins", "Today's check-ins"],
    ["check_outs", "Today's check-outs"],
    ["ongoing", "Ongoing stays"],
    ["arriving_soon", "Arriving in next 2 days"],
    ["pending_checkouts", "Pending check-outs"],
  ];
  const today = (
    <Card id="today-panel" title="Today" trailing={<span className="muted">{prettyDate(d.today)}</span>}>
      {rows
        .filter(([key]) => t[key] != null)
        .map(([key, label]) => (
          <div key={key}>
            <div className="row">
              <span className="grow" style={{ fontWeight: 600 }}>
                {label}
              </span>
              <span style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 20, fontWeight: 600 }}>{t[key].count}</span>
            </div>
            {(t[key].items as Json[]).length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--muted)", paddingBottom: 8 }}>No bookings here right now.</div>
            ) : (
              (t[key].items as Json[]).map((b) => (
                <button
                  key={b.id}
                  className="row"
                  onClick={async () => {
                    const changed = await showBookingDetail(app, { api, bookingId: Number(b.id), membership });
                    if (changed) load();
                  }}
                  style={{ width: "100%", padding: "4px 0", background: "none", border: "none", cursor: "pointer", textAlign: "left", gap: 6 }}
                >
                  <span className="grow ellipsis" style={{ fontSize: 13.5 }}>{`${b.guest_name} · ${b.source_label}`}</span>
                  {b.status === "cancelled" ? <StatusPill status="cancelled" /> : null}
                </button>
              ))
            )}
            <hr className="divider" style={{ margin: "9px 0" }} />
          </div>
        ))}
      <Button kind="text" onClick={() => onOpenSection("reservations")}>
        View all bookings
      </Button>
    </Card>
  );

  // Sources
  const s = (d.sources as Json[]) ?? [];
  const byRev = sourcesBy === "revenue";
  const th: CSSProperties = { fontSize: 12.5, color: "var(--muted)", fontWeight: 600 };
  const sources = (
    <Card id="sources" title="Where bookings come from" help="Blocked nights are left out: a block is not a booking source." trailing={<Segmented small value={sourcesBy} options={[["revenue", "Revenue"], ["bookings", "Bookings"]]} onChange={setSourcesBy} />}>
      {s.length === 0 ? (
        <div className="muted">No bookings in this range.</div>
      ) : (
        <>
          <DonutChart
            slices={s.map((x, i) => ({ label: x.label, value: Number(byRev ? x.revenue : x.bookings), color: colorAt(i) }))}
            centerValue={byRev ? compactMoney(s.reduce((a, x) => a + Number(x.revenue), 0)) : `${s.reduce((a, x) => a + Number(x.bookings), 0)}`}
            centerLabel={byRev ? "revenue" : "bookings"}
          />
          <div style={{ height: 14 }} />
          <div className="row">
            <span style={{ flex: 4, ...th }}>Source</span>
            <span style={{ flex: 3, textAlign: "right", ...th }}>Bookings</span>
            <span style={{ flex: 2, textAlign: "right", ...th }}>Nights</span>
            <span style={{ flex: 2, textAlign: "right", ...th }}>Share</span>
            <span style={{ flex: 3, textAlign: "right", ...th }}>Net ADR</span>
            <span style={{ flex: 3, textAlign: "right", ...th }}>Revenue</span>
          </div>
          {s.map((x, i) => (
            <div key={i} style={{ padding: "5px 0" }}>
              <div className="row">
                <span className="row" style={{ flex: 4, gap: 6, minWidth: 0 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 5, background: colorAt(i), flexShrink: 0 }} />
                  <span className="ellipsis">{x.label}</span>
                </span>
                <span style={{ flex: 3, textAlign: "right" }}>{x.bookings}</span>
                <span style={{ flex: 2, textAlign: "right" }}>{x.nights}</span>
                <span style={{ flex: 2, textAlign: "right" }}>{`${byRev ? x.share_revenue : x.share_nights}%`}</span>
                <span style={{ flex: 3, textAlign: "right" }}>{compactMoney(Number(x.adr))}</span>
                <span style={{ flex: 3, textAlign: "right" }}>{compactMoney(Number(x.revenue))}</span>
              </div>
              {Number(x.saved_commission) > 0 ? <div style={{ paddingLeft: 16, fontSize: 12, color: "var(--success)" }}>{`${money(Number(x.saved_commission))} saved in commission`}</div> : null}
            </div>
          ))}
          <div>
            <Button kind="text" onClick={() => onOpenSection("reservations")}>
              View bookings
            </Button>
          </div>
        </>
      )}
    </Card>
  );

  // Money
  const m = (d.money as Json[]) ?? [];
  const shown = allCats || m.length <= 6 ? m : m.slice(0, 5);
  const rest = allCats || m.length <= 6 ? [] : m.slice(5);
  const restAmount = rest.reduce((a, x) => a + Number(x.amount), 0);
  const restShare = rest.reduce((a, x) => a + Number(x.share), 0);
  const moneyRow = (i: number, name: string, share: number, amount: number) => (
    <div key={`${i}-${name}`} className="row" style={{ padding: "5px 0", gap: 6 }}>
      <span style={{ width: 10, height: 10, borderRadius: 5, background: colorAt(i), flexShrink: 0 }} />
      <span className="ellipsis" style={{ flex: 5 }}>
        {name}
      </span>
      <span style={{ flex: 2, textAlign: "right" }}>{`${share.toFixed(share % 1 === 0 ? 0 : 1)}%`}</span>
      <span style={{ flex: 3, textAlign: "right" }}>{money(amount)}</span>
    </div>
  );
  const moneyCard = (
    <Card id="money" title="Where money goes" help="By expense date">
      {m.length === 0 ? (
        <div className="muted">No expenses recorded in this range.</div>
      ) : (
        <>
          <DonutChart
            slices={[...shown.map((x, i) => ({ label: x.category, value: Number(x.amount), color: colorAt(i) })), ...(rest.length ? [{ label: `Other ${rest.length} categories`, value: restAmount, color: colorAt(shown.length) }] : [])]}
            maxLegend={99}
            centerValue={compactMoney(m.reduce((a, x) => a + Number(x.amount), 0))}
            centerLabel="expenses"
          />
          <div style={{ height: 14 }} />
          {shown.map((x, i) => moneyRow(i, x.category, Number(x.share), Number(x.amount)))}
          {rest.length ? moneyRow(shown.length, `Other ${rest.length} categories`, restShare, restAmount) : null}
          {m.length > 6 ? (
            <div>
              <Button kind="text" onClick={() => setAllCats(!allCats)}>
                {allCats ? "Show less" : "View all categories"}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );

  // Properties ranking
  const plist = [...((d.properties as Json[]) ?? [])];
  const pByRev = rankBy === "revenue";
  plist.sort((a, b) => Number(pByRev ? b.revenue : b.expenses) - Number(pByRev ? a.revenue : a.expenses));
  const pShown = allProps ? plist : plist.slice(0, 5);
  const propertiesCard = (
    <Card id="properties-rank" title="Properties" trailing={<Segmented small value={rankBy} options={[["revenue", "Revenue"], ["expenses", "Expenses"]]} onChange={setRankBy} />}>
      {plist.length === 0 ? (
        <div className="muted">Add rooms to a property to see it ranked here.</div>
      ) : (
        <>
          <div className="row">
            <span style={{ flex: 5, ...th }}>Property</span>
            <span style={{ flex: 3, textAlign: "right", ...th }}>{pByRev ? "Revenue" : "Expenses"}</span>
            <span style={{ flex: 2, textAlign: "right", ...th }}>{pByRev ? "% full" : "% of revenue"}</span>
            <span style={{ flex: 3, textAlign: "right", ...th }}>{pByRev ? "Net ADR" : "Revenue"}</span>
          </div>
          {pShown.map((p, i) => (
            <div key={i} className="row" style={{ padding: "6px 0" }}>
              <span style={{ flex: 5, minWidth: 0 }}>
                <span className="ellipsis" style={{ display: "block", fontWeight: 600 }}>
                  {p.title}
                </span>
                {p.city ? <span style={{ fontSize: 12, color: "var(--muted)" }}>{p.city}</span> : null}
              </span>
              <span style={{ flex: 3, textAlign: "right" }}>{money(Number(pByRev ? p.revenue : p.expenses))}</span>
              <span style={{ flex: 2, textAlign: "right" }}>{pByRev ? `${p.occupancy}%` : p.expense_pct == null ? "—" : `${p.expense_pct}%`}</span>
              <span style={{ flex: 3, textAlign: "right" }}>{money(Number(pByRev ? p.adr : p.revenue))}</span>
            </div>
          ))}
          {plist.length > 5 ? (
            <div>
              <Button kind="text" onClick={() => setAllProps(!allProps)}>
                {allProps ? "Show less" : `See all ${plist.length}`}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );

  // Monthly
  const mo = d.monthly;
  const months = (mo.months as Json[]) ?? [];
  const years = ((mo.years as number[]) ?? []).map(Number);
  const maxV = months.reduce((a, x) => Math.max(a, Number(x.revenue), Number(x.expenses)), 1);
  const chartH = 160;
  const legendDot = (c: string, t2: string) => (
    <span className="row" style={{ gap: 6 }}>
      <span style={{ width: 10, height: 10, borderRadius: 3, background: c }} />
      <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{t2}</span>
    </span>
  );
  const monthly = (
    <Card
      id="monthly"
      title="Revenue and expenses"
      help="Hover any month to read exact figures"
      trailing={
        <span className="row" style={{ gap: 4 }}>
          {years.slice(0, 3).map((y) => (
            <button key={y} className={`chip choice${Number(mo.year) === y ? " selected" : ""}`} onClick={() => setYear(y)}>
              {Number(mo.year) === y ? <Icon name="check" size={15} /> : null}
              {y}
            </button>
          ))}
        </span>
      }
    >
      <div className="row" style={{ height: chartH + 22, alignItems: "flex-end" }}>
        {months.map((x, i) => (
          <div
            key={i}
            className="grow col"
            style={{ alignItems: "center", justifyContent: "flex-end", height: "100%" }}
            title={`${MONTHS[i]} ${mo.year}\nRevenue ${money(Number(x.revenue))}\nExpenses ${money(Number(x.expenses))}\nNet operating income ${money(Number(x.noi))}${x.margin == null ? "" : ` (${x.margin}%)`}`}
          >
            <div className="row" style={{ alignItems: "flex-end", gap: 2 }}>
              <div style={{ width: 10, height: chartH * (Number(x.revenue) / maxV) + 1, background: "var(--forest)" }} />
              <div style={{ width: 10, height: chartH * (Number(x.expenses) / maxV) + 1, background: "var(--clay)" }} />
            </div>
            <span style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>{MONTHS[i]}</span>
          </div>
        ))}
      </div>
      <div className="row" style={{ justifyContent: "center", gap: 16, marginTop: 8 }}>
        {legendDot("var(--forest)", "Revenue")}
        {legendDot("var(--clay)", "Expenses")}
      </div>
    </Card>
  );

  const twoUp = (side: boolean, a: ReactNode, b: ReactNode) =>
    side ? (
      <div className="row" style={{ gap: 18, alignItems: "stretch" }}>
        <div className="grow col">{a}</div>
        <div className="grow col">{b}</div>
      </div>
    ) : (
      <div className="col" style={{ gap: 18 }}>
        {a}
        {b}
      </div>
    );

  const main = (
    <div className="col" style={{ gap: 18 }}>
      {overviews}
      {kpis}
      {twoUp(wide || width >= 900, sources, moneyCard)}
      {twoUp(width >= 1300, propertiesCard, monthly)}
    </div>
  );

  return (
    <div style={{ padding: `20px ${wide ? 32 : 12}px` }}>
      <div className="page-head">
        <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 32, fontWeight: 600 }}>{`${greet}${first ? `, ${first}` : ""}`}</div>
        <div className="muted">{`${membership.orgName} · ${prettyDate(d.today, true)}`}</div>
      </div>
      {membership.can("notifications.read") ? <NewBookingsPanel api={api} membership={membership} onOpenSection={onOpenSection} onChanged={onNotificationsChanged} /> : null}
      {(d.alerts as Json[]).map((a, i) => (
        <div key={i} className="row" style={{ marginBottom: 8, padding: "10px 14px", background: "var(--warning-soft)", borderRadius: 10, gap: 10 }}>
          <Icon name="info" size={18} color="var(--warning-ink)" />
          <span className="grow" style={{ color: "var(--warning-ink)", fontWeight: 500 }}>
            {a.text}
          </span>
          <Button kind="text" onClick={() => onOpenSection("reservations")}>
            Review
          </Button>
        </div>
      ))}
      <div style={{ height: 12 }} />
      <Grid cards={tiles} cols={width >= 900 ? tiles.length : 2} />
      <div style={{ height: 14 }} />
      <div className="toolbar">{filtersRow}</div>
      {loading ? (
        <div className="progress" style={{ marginTop: 8, height: 2 }}>
          <div style={{ width: "40%" }} />
        </div>
      ) : null}
      <div style={{ height: 16 }} />
      {wide ? (
        <div className="row" style={{ alignItems: "flex-start", gap: 18 }}>
          <div className="grow">{main}</div>
          <div style={{ width: 300, flexShrink: 0 }}>{today}</div>
        </div>
      ) : (
        <div className="col" style={{ gap: 18 }}>
          {today}
          {main}
        </div>
      )}
    </div>
  );
}
