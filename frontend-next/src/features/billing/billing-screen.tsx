"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Icon, IconButton, useWidth } from "@/components/ui";
import type { ApiClient, Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { downloadText } from "@/lib/download";
import { openRazorpayCheckout } from "@/lib/razorpay";
import { money, prettyDate } from "../bookings/api";
import { errorText } from "../bookings/dialogs";
import { Segmented } from "../dashboard/dashboard-screen";

const statusText: Record<string, string> = {
  unpaid: "Not subscribed",
  trialing: "Free trial",
  active: "Active",
  cancelling: "Cancelled — active until the end of the period",
  grace: "Read-only — renew to keep editing",
  expired: "Expired — booking page closed",
};

/**
 * Host Control Center → Subscription & Billing: the host pays for what they
 * list — hotel-type properties per property, vacation rentals per unit, at
 * the prices the platform admin sets. Paying unlocks the rest of Bleiben.
 */
const HISTORY: Record<string, { title: string; icon: string; tone: "good" | "warn" | "bad" | "info" }> = {
  signed_up: { title: "Account created", icon: "person_add", tone: "info" },
  trial_started: { title: "Free trial started", icon: "hourglass_top", tone: "info" },
  subscribed: { title: "Subscribed", icon: "check_circle", tone: "good" },
  renewed: { title: "Renewed", icon: "autorenew", tone: "good" },
  switched_plan: { title: "Switched plan", icon: "swap_horiz", tone: "good" },
  upgraded: { title: "Upgraded", icon: "trending_up", tone: "good" },
  downgraded: { title: "Downgraded", icon: "trending_down", tone: "info" },
  changed: { title: "Plan updated", icon: "edit", tone: "info" },
  cancelled: { title: "Cancelled", icon: "event_busy", tone: "warn" },
  resumed: { title: "Cancellation undone", icon: "undo", tone: "good" },
  payment_failed: { title: "Payment failed", icon: "error", tone: "bad" },
  admin_changed: { title: "Updated by Bleiben", icon: "support_agent", tone: "info" },
};
const TONES = {
  good: { color: "var(--forest)", bg: "var(--sage)" },
  warn: { color: "var(--warning-ink)", bg: "var(--warning-soft)" },
  bad: { color: "var(--danger)", bg: "var(--danger-soft)" },
  info: { color: "var(--muted)", bg: "var(--paper, #f1f3ec)" },
};

/** A history entry in plain words (admin emails left out). */
function historyItem(h: Json) {
  const action = `${h.action}`;
  const meta = HISTORY[action] ?? { title: action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), icon: "history", tone: "info" as const };
  const detail = `${h.detail ?? ""}`.replace(/^By admin [^:]*:\s*/, "").replace(/ · invoice (BLB-[\w-]+)/, " · invoice $1");
  return { ...meta, ...TONES[meta.tone], detail, date: prettyDate(`${h.at}`.substring(0, 10), true) };
}

function paidText(paid: Json): string {
  const parts: string[] = [];
  if (Number(paid.hotel_properties)) parts.push(`${paid.hotel_properties} hotel propert${Number(paid.hotel_properties) === 1 ? "y" : "ies"}`);
  if (Number(paid.rental_units)) parts.push(`${paid.rental_units} rental unit${Number(paid.rental_units) === 1 ? "" : "s"}`);
  return parts.join(" + ") || "Nothing";
}

export function BillingScreen({ api, membership, onChanged }: { api: ApiClient; membership: Membership; onChanged?: () => void }) {
  const app = useApp();
  const wide = useWidth() >= 900;
  const [sub, setSub] = useState<Json | null>(null);
  const [plans, setPlans] = useState<Json | null>(null);
  const [invoices, setInvoices] = useState<Json[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interval, setIntervalV] = useState<"month" | "year">("month");
  const [channelUnits, setChannelUnits] = useState(0);
  const [channelHotels, setChannelHotels] = useState(0);
  const [busy, setBusy] = useState(false);
  const owner = membership.can("billing.manage");

  const load = useCallback(async () => {
    try {
      const [s, p, i] = await Promise.all([api.get("/api/billing"), api.get("/api/billing/plans"), api.get("/api/billing/invoices")]);
      setSub(s);
      setPlans(p);
      setInvoices(i as Json[]);
      // The price follows the listings exactly; hosts don't pick quantities.
      setChannelUnits(Number(s.usage.rental_units ?? 0));
      setChannelHotels(Number(s.usage.hotel_properties ?? 0));
      if (s.interval != null) setIntervalV(s.interval);
    } catch (e) {
      setError(errorText(e));
    }
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);

  const buy = async (plan: string) => {
    setBusy(true);
    try {
      const o = await api.post("/api/billing/checkout", { plan, interval, channel_units: channelUnits, channel_hotels: channelHotels });
      let body: Record<string, Json>;
      if (o.provider === "test") {
        const ok = await app.openDialog<boolean>(
          (close) => (
            <>
              <div className="dialog-title">Test payment</div>
              <div className="dialog-body" style={{ whiteSpace: "pre-line" }}>{`Billing is in test mode — no real money moves.\nAmount: ${money(Number(o.amount))} (incl. GST)`}</div>
              <div className="dialog-actions">
                <Button kind="text" onClick={() => close(false)}>
                  Simulate failure
                </Button>
                <Button id="billing-test-pay" kind="text" onClick={() => close(true)}>
                  Pay (test)
                </Button>
              </div>
            </>
          ),
          { width: 440 },
        );
        if (ok == null) return;
        body = { test_outcome: ok ? "success" : "failure" };
      } else {
        const r = await openRazorpayCheckout({ keyId: o.key_id, orderId: o.order_id, amountPaise: Math.round(Number(o.amount) * 100), name: "Bleiben", description: "Subscription" });
        if (r == null) return;
        body = "error" in r ? { error: { description: r.error } } : r;
      }
      await api.post(`/api/billing/checkout/${o.id}/verify`, body);
      app.snack("Payment received — Bleiben is unlocked");
      onChanged?.();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
      load();
    }
  };

  const cancelOrResume = async (cancel: boolean) => {
    if (cancel) {
      const ok = await app.confirm({
        title: "Cancel your plan?",
        message: `Everything keeps working until ${prettyDate(sub!.current_period_end, true)}. After that your account becomes read-only and your booking page closes.`,
        confirm: "Cancel plan",
        cancel: "Keep plan",
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await api.post(cancel ? "/api/billing/cancel" : "/api/billing/resume", {});
      onChanged?.();
      load();
    } catch (e) {
      app.snack(errorText(e));
    }
  };

  const invoice = async (i: Json) => {
    try {
      const html = await api.get(`/api/billing/invoices/${i.id}?format=html`);
      const ok = downloadText(`${i.number}.html`, `${html}`, "text/html");
      if (!ok) app.snack("Invoices download on the web app");
    } catch (e) {
      app.snack(errorText(e));
    }
  };

  const s = sub;
  const p = plans;
  if (s == null || p == null)
    return (
      <div className="center" style={{ height: "100%", minHeight: 300 }}>
        {error ? error : <div className="spinner" />}
      </div>
    );
  const usage = s.usage;
  const status = s.status as string;
  const bad = status === "grace" || status === "expired";
  const daysLeft = s.status_ends == null ? null : Math.floor((new Date(s.status_ends).getTime() - Date.now()) / 86400000) + 1;
  const desc =
    status === "unpaid"
      ? s.reason === "trial_ended"
        ? `Your free trial ended ${prettyDate(s.trial_ends_at, true)}. Subscribe below to unlock your calendar, reservations, channel manager and booking page again.`
        : "Your listings are saved. Subscribe below to unlock your dashboard, calendar, reservations, channel manager and booking page."
      : status === "trialing"
        ? `Your free trial ends ${prettyDate(s.trial_ends_at, true)}${daysLeft != null ? ` (${daysLeft} day(s) left)` : ""}. Subscribe before then to keep everything unlocked.`
        : status === "active"
          ? `${s.paid_for ? paidText(s.paid_for) : `${s.units} unit(s)`}, billed ${s.interval === "year" ? "yearly" : "monthly"}. Renews ${prettyDate(s.current_period_end, true)} — pay from here to renew.`
          : status === "cancelling"
            ? `Active until ${prettyDate(s.current_period_end, true)}.`
            : status === "grace"
              ? `Your account is read-only until ${prettyDate(s.status_ends, true)}. Guests can still book. Renew now to keep editing.`
              : "Renew to unlock Bleiben again and reopen your booking page.";
  const listed = ((usage.listed as Json[]) ?? []).filter((l) => l.status !== "deleted");
  const hotels = listed.filter((l) => l.track === "hotel");
  const rentals = listed.filter((l) => l.track !== "hotel");
  const hotelPrice = Number((p.channel_hotel_price as Json)?.[interval] ?? 0);
  const unitPrice = Number((p.channel_unit_price as Json)?.[interval] ?? 0);
  const hotelMonth = Number((p.channel_hotel_price as Json)?.month ?? 0);
  const unitMonth = Number((p.channel_unit_price as Json)?.month ?? 0);
  const per = interval === "year" ? "year" : "month";
  // No GST on subscriptions: the total is the price.
  const total = Math.round((hotelPrice * channelHotels + unitPrice * channelUnits) * 100) / 100;
  const plan = ((p.plans as Json[]) ?? [])[0];
  const paidUp = ["active", "cancelling"].includes(status);
  const tone = bad ? "var(--danger)" : status === "unpaid" ? "var(--warning-ink)" : "var(--forest)";
  const toneBg = bad ? "var(--danger-soft)" : status === "unpaid" ? "var(--warning-soft)" : "var(--sage)";
  const history = ((s.history as Json[]) ?? []).map(historyItem);
  const nothingListed = channelHotels + channelUnits === 0;

  const modelCard = (o: { id: string; title: string; sub: string; price: number; monthPrice: number; unitWord: string; rows: Json[]; rowText: (l: Json) => string; count: number; countLabel: string; empty: string }) => {
    const active = o.rows.length > 0 || o.count > 0;
    return (
      <div id={o.id} className="col" style={{ flex: "1 1 320px", padding: 18, gap: 8, background: "#fff", border: `${active ? 2 : 1}px solid ${active ? "var(--forest)" : "var(--border)"}`, borderRadius: "var(--r-card)", opacity: active ? 1 : 0.75 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="grow" style={{ fontSize: 18, fontWeight: 700 }}>{o.title}</span>
          {active ? <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--forest)" }}>Your listings</span> : null}
        </div>
        <div className="muted" style={{ fontSize: 13 }}>{o.sub}</div>
        <div style={{ fontSize: 17, fontWeight: 600 }}>{`${money(o.price)} / ${o.unitWord} / ${per}`}</div>
        {interval === "year" && Number(p.yearly_discount_percent) > 0 ? (
          <div style={{ fontSize: 13, color: "var(--forest)" }}>
            <s className="muted">{money(o.monthPrice * 12)}</s>
            {` ${p.yearly_discount_percent}% off · ${money(o.price / 12)} / ${o.unitWord} / month`}
          </div>
        ) : null}
        <div style={{ borderTop: "1px solid var(--border)", margin: "4px 0" }} />
        {o.rows.length === 0 ? <div className="muted" style={{ fontSize: 13.5 }}>{o.empty}</div> : null}
        {o.rows.map((l) => (
          <div key={l.id} className="row" style={{ gap: 8, fontSize: 13.5 }}>
            <Icon name="check" size={16} color="var(--forest)" />
            <span className="grow">{`${l.title}`}</span>
            <span className="muted">{o.rowText(l)}</span>
          </div>
        ))}
        <div className="grow" style={{ minHeight: 6 }} />
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="grow" style={{ fontSize: 14 }}>{o.countLabel}</span>
          <b id={`${o.id}-count`}>{o.count}</b>
        </div>
        <div style={{ fontSize: 13.5, textAlign: "right" }}>{`${o.count} × ${money(o.price)} = `}<b>{money(o.count * o.price)}</b></div>
      </div>
    );
  };

  return (
    <div style={{ padding: `20px ${wide ? 32 : 12}px` }}>
      <div className="page-head" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 30, fontWeight: 600 }}>Subscription &amp; Billing</div>
      <div id="billing-plan-card" className="col" style={{ padding: 20, gap: 14, background: "#fff", border: `1px solid ${bad ? "var(--danger)" : "var(--border)"}`, borderRadius: "var(--r-card)" }}>
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
          <div className="center" style={{ width: 44, height: 44, borderRadius: 12, background: toneBg }}>
            <Icon name={s.locked ? "lock" : "workspace_premium"} size={22} color={tone} />
          </div>
          <div className="col grow" style={{ minWidth: 200 }}>
            <span id="plan-name" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 21, fontWeight: 600 }}>{`${s.plan_name}`}</span>
            <span className="muted" style={{ fontSize: 13.5 }}>{desc}</span>
          </div>
          <span id="plan-status" style={{ padding: "5px 12px", borderRadius: 999, background: toneBg, color: tone, fontWeight: 600, fontSize: 13 }}>{statusText[status] ?? status}</span>
        </div>
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          {[
            ["Hotel properties", String(usage.hotel_properties ?? 0)],
            ["Rental units", String(usage.rental_units ?? 0)],
            paidUp ? [status === "cancelling" ? "Ends on" : "Renews on", prettyDate(s.current_period_end, true)] : status === "trialing" ? ["Trial ends", prettyDate(s.trial_ends_at, true)] : ["Monthly price", money(Number((p.channel_hotel_price as Json)?.month ?? 0) * Number(usage.hotel_properties ?? 0) + Number((p.channel_unit_price as Json)?.month ?? 0) * Number(usage.rental_units ?? 0))],
          ].map(([label, value]) => (
            <div key={label} className="col" style={{ flex: "1 1 150px", padding: "10px 14px", background: "var(--paper, #f7f7f2)", borderRadius: 12 }}>
              <span className="muted" style={{ fontSize: 12.5 }}>{label}</span>
              <span style={{ fontWeight: 700, fontSize: 16 }}>{value}</span>
            </div>
          ))}
        </div>
        {s.channel_over_limit ? (
          <div id="billing-channel-over" style={{ color: "var(--warning-ink)", fontWeight: 600, fontSize: 13.5 }}>
            You have more on channels than your plan covers. Everything keeps syncing; renew below to include it all.
          </div>
        ) : null}
        {owner && status === "active" ? (
          <div className="row" style={{ gap: 12, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <span className="muted grow" style={{ fontSize: 13 }}>{`Cancel any time — everything keeps working until ${prettyDate(s.current_period_end, true)}.`}</span>
            <Button id="billing-cancel" kind="outline" small icon="cancel" onClick={() => cancelOrResume(true)}>
              Cancel plan
            </Button>
          </div>
        ) : null}
        {owner && status === "cancelling" ? (
          <div className="row" style={{ gap: 12, flexWrap: "wrap", padding: "10px 14px", background: "var(--warning-soft)", borderRadius: 12 }}>
            <Icon name="event_busy" size={20} color="var(--warning-ink)" />
            <span className="grow" style={{ fontSize: 13.5, color: "var(--warning-ink)", fontWeight: 500 }}>{`Your plan is cancelled. Bleiben stays unlocked until ${prettyDate(s.current_period_end, true)}, then locks.`}</span>
            <Button id="billing-resume" kind="outline" small onClick={() => cancelOrResume(false)}>
              Keep my plan
            </Button>
          </div>
        ) : null}
      </div>
      <div style={{ height: 22 }} />
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="grow" style={{ fontSize: 18, fontWeight: 700 }}>
          {s.paid_for == null || ["unpaid", "expired"].includes(status) ? "Subscribe" : "Renew or update"}
        </span>
        <Segmented
          value={interval}
          options={[
            ["month", "Monthly"],
            ["year", Number(p.yearly_discount_percent) > 0 ? `Yearly · save ${p.yearly_discount_percent}%` : "Yearly"],
          ]}
          onChange={setIntervalV}
        />
      </div>
      <div className="muted" style={{ marginTop: 4, fontSize: 13.5 }}>
        You pay for what you list. The type you chose for each property decides how it&apos;s priced; add or remove properties and rooms in Properties to change your price.
      </div>
      {s.listing_over_paid ? (
        <div id="billing-over-paid" style={{ marginTop: 8, color: "var(--warning-ink)", fontWeight: 600 }}>
          You&apos;ve listed more than your subscription covers. Pay below to include everything.
        </div>
      ) : null}
      <div className="row" style={{ gap: 14, marginTop: 10, alignItems: "stretch", flexWrap: "wrap" }}>
        {modelCard({
          id: "billing-model-hotel",
          title: "Hotel",
          sub: "Hotels, resorts, guest houses, B&Bs, lodges, hostels and inns. One price per property, any number of rooms.",
          price: hotelPrice,
          monthPrice: hotelMonth,
          unitWord: "property",
          rows: hotels,
          rowText: (l) => `${l.units} room${Number(l.units) === 1 ? "" : "s"} · 1 property`,
          count: channelHotels,
          countLabel: "Hotel properties you've listed",
          empty: "No hotel-type properties with rooms listed.",
        })}
        {modelCard({
          id: "billing-model-rental",
          title: "Vacation rental",
          sub: "Homes, villas, apartments, cottages, homestays and farm stays. Priced per unit you rent out.",
          price: unitPrice,
          monthPrice: unitMonth,
          unitWord: "unit",
          rows: rentals,
          rowText: (l) => `${l.units} unit${Number(l.units) === 1 ? "" : "s"}`,
          count: channelUnits,
          countLabel: "Rental units you've listed",
          empty: "No homes, villas or apartments with rooms listed.",
        })}
      </div>
      <div id="billing-summary" className="bill-summary dash-card" style={{ marginTop: 14 }}>
        <div className="col" style={{ gap: 6, minWidth: 0 }}>
          <div className="row"><span className="grow">{`Hotel · ${channelHotels} × ${money(hotelPrice)}`}</span><span>{money(hotelPrice * channelHotels)}</span></div>
          <div className="row"><span className="grow">{`Vacation rental · ${channelUnits} × ${money(unitPrice)}`}</span><span>{money(unitPrice * channelUnits)}</span></div>
          <div className="row" style={{ fontWeight: 700, fontSize: 17, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <span className="grow">{`Total per ${per}`}</span>
            <span id="billing-total">{money(total)}</span>
          </div>
        </div>
        <div className="col" style={{ gap: 8, justifyContent: "center" }}>
          {nothingListed ? <div className="muted" style={{ fontSize: 13 }}>List a property with at least one room first — your price follows what you list.</div> : null}
          <Button id="billing-pay" block disabled={!owner || busy || nothingListed || !plan} onClick={() => buy(String(plan.id))}>
            {paidUp ? `Pay ${money(total)} to renew` : `Pay ${money(total)} & unlock Bleiben`}
          </Button>
        </div>
      </div>
      {!owner ? (
        <div className="muted" style={{ paddingTop: 8 }}>
          Only the owner can subscribe.
        </div>
      ) : null}
      <div style={{ height: 28 }} />
      <div className="row" style={{ gap: 14, alignItems: "stretch", flexWrap: "wrap" }}>
        <div id="billing-invoices" className="col" style={{ flex: "1 1 420px", padding: 18, gap: 4, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Invoices</div>
          {(invoices ?? []).length === 0 ? <div className="muted" style={{ fontSize: 13.5, padding: "6px 0" }}>No invoices yet. Your first one appears here after you pay.</div> : null}
          {(invoices ?? []).map((i, k) => (
            <div key={i.id} className="row" style={{ gap: 12, padding: "10px 0", borderTop: k === 0 ? "none" : "1px solid var(--border)" }}>
              <div className="center" style={{ width: 36, height: 36, borderRadius: 10, background: "var(--sage)", flexShrink: 0 }}>
                <Icon name="receipt_long" size={18} color="var(--forest)" />
              </div>
              <div className="col grow" style={{ minWidth: 0 }}>
                <span style={{ fontWeight: 600 }}>{`${i.number}`}</span>
                <span className="muted ellipsis" style={{ fontSize: 12.5 }}>{`${prettyDate(i.issued_on, true)} · ${prettyDate(i.period_start, true)} – ${prettyDate(i.period_end, true)}`}</span>
              </div>
              <span style={{ fontWeight: 700 }}>{money(Number(i.total))}</span>
              <IconButton icon="download" title={`Download ${i.number}`} onClick={() => invoice(i)} />
            </div>
          ))}
        </div>
        <div id="billing-history" className="col" style={{ flex: "1 1 420px", padding: 18, gap: 4, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>History</div>
          {history.length === 0 ? <div className="muted" style={{ fontSize: 13.5 }}>Nothing yet.</div> : null}
          {history.map((h, k) => (
            <div key={k} className="row" style={{ gap: 12, padding: "8px 0", alignItems: "flex-start" }}>
              <div className="center" style={{ width: 30, height: 30, borderRadius: 15, background: h.bg, flexShrink: 0 }}>
                <Icon name={h.icon} size={16} color={h.color} />
              </div>
              <div className="col grow" style={{ minWidth: 0 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{h.title}</span>
                {h.detail ? <span className="muted" style={{ fontSize: 12.5 }}>{h.detail}</span> : null}
              </div>
              <span className="muted" style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>{h.date}</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ height: 12 }} />
      <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{`Prices are what you pay — no GST is added. If a paid period ends without renewing you get ${p.grace_days} days of read-only access before Bleiben locks and the booking page closes.`}</div>
    </div>
  );
}
