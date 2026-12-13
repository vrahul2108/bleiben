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
  trialing: "Free trial",
  active: "Active",
  cancelling: "Cancelled — active until the end of the period",
  grace: "Read-only — renew to keep editing",
  expired: "Expired — booking page closed",
};

/**
 * Host Control Center → Subscription & Billing: current plan / trial, usage
 * and limits, plan comparison + checkout, cancel/resume, history and invoices.
 */
export function BillingScreen({ api, membership, onChanged }: { api: ApiClient; membership: Membership; onChanged?: () => void }) {
  const app = useApp();
  const wide = useWidth() >= 900;
  const [sub, setSub] = useState<Json | null>(null);
  const [plans, setPlans] = useState<Json | null>(null);
  const [invoices, setInvoices] = useState<Json[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interval, setIntervalV] = useState<"month" | "year">("month");
  const [units, setUnits] = useState(1);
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
      const used = Number(s.usage.units);
      const bought = Number(s.units ?? 0);
      setUnits(Math.max(used, bought, 1));
      const chUsed = Number(s.usage.channel_units ?? 0);
      setChannelUnits(Math.min(Math.max(used, bought, 1), Math.max(chUsed, Number(s.channel_units ?? 0))));
      setChannelHotels(Math.max(Number(s.usage.channel_hotels ?? 0), Number(s.channel_hotels ?? 0)));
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
      const o = await api.post("/api/billing/checkout", { plan, interval, units, channel_units: channelUnits, channel_hotels: channelHotels });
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
      app.snack("Payment received — your plan is active");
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
  const limits = s.limits;
  const status = s.status as string;
  const bad = status === "grace" || status === "expired";
  const daysLeft = s.status_ends == null ? null : Math.floor((new Date(s.status_ends).getTime() - Date.now()) / 86400000) + 1;
  const desc =
    status === "trialing"
      ? `Your ${p.trial_days}-day trial ends ${prettyDate(s.trial_ends_at, true)}${daysLeft != null ? ` (${daysLeft} day(s) left)` : ""}. No card needed until you choose a plan.`
      : status === "active"
        ? `${s.units} unit(s), billed ${s.interval === "year" ? "yearly" : "monthly"}. Renews ${prettyDate(s.current_period_end, true)} — pay from here to renew.`
        : status === "cancelling"
          ? `Active until ${prettyDate(s.current_period_end, true)}.`
          : status === "grace"
            ? `Your account is read-only until ${prettyDate(s.status_ends, true)}. Guests can still book. Renew now to keep editing.`
            : "Renew to reopen your booking page and make changes.";
  const minUnits = Math.min(1000, Math.max(1, Number(usage.units)));
  const minChannelUnits = Number(usage.channel_units ?? 0);
  const channelPrice = Number((p.channel_unit_price as Json)?.[interval] ?? 0);
  const minChannelHotels = Number(usage.channel_hotels ?? 0);
  const hotelPrice = Number((p.channel_hotel_price as Json)?.[interval] ?? 0);
  const setUnitsClamped = (n: number) => {
    setUnits(n);
    setChannelUnits((c) => Math.min(c, n));
  };

  const planCard = (plan: Json) => {
    const price = Number(plan.unit_price[interval]);
    const maxUnits = plan.max_units as number | null;
    const fits = maxUnits == null || units <= maxUnits;
    const current = s.plan === plan.id && ["active", "cancelling"].includes(status);
    const subtotal = price * units + channelPrice * channelUnits + hotelPrice * channelHotels;
    const labels = (p.feature_labels ?? {}) as Record<string, string>;
    return (
      <div key={plan.id} className="col" style={{ width: 320, padding: 18, background: "#fff", border: `${current ? 2 : 1}px solid ${current ? "var(--forest)" : "var(--border)"}`, borderRadius: "var(--r-card)" }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>{`${plan.name}`}</div>
        <div style={{ color: "var(--muted)", fontSize: 13 }}>{`${plan.tagline}`}</div>
        <div style={{ fontSize: 16, fontWeight: 600, marginTop: 10 }}>{`${money(price)} / unit / ${interval === "year" ? "year" : "month"}`}</div>
        {interval === "year" && Number(p.yearly_discount_percent) > 0 ? (
          <div id="billing-yearly-saving" style={{ fontSize: 13, color: "var(--forest)" }}>
            <s className="muted">{money(Number(plan.unit_price.month) * 12)}</s>
            {` ${p.yearly_discount_percent}% off · ${money(price / 12)} / unit / month`}
          </div>
        ) : null}
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
          {`${units} unit(s)${channelUnits ? ` + ${channelUnits} rental unit(s) on channels` : ""}${channelHotels ? ` + ${channelHotels} hotel(s) on channels` : ""}: ${money(subtotal)} + GST = ${money(subtotal * (1 + Number(p.gst_rate)))}`}
        </div>
        <div style={{ fontSize: 13 }}>{`${plan.max_properties == null ? "Unlimited properties" : `Up to ${plan.max_properties} properties`} · ${maxUnits == null ? "any number of units" : `up to ${maxUnits} units`}`}</div>
        <div style={{ height: 8 }} />
        {((plan.features as string[]) ?? []).map((f) => (
          <div key={f} className="row" style={{ gap: 6 }}>
            <Icon name="check" size={16} color="var(--forest)" />
            <span style={{ fontSize: 13.5 }}>{`${labels[f] ?? f}`}</span>
          </div>
        ))}
        <div className="grow" style={{ minHeight: 12 }} />
        <Button id={`buy-${plan.id}`} block disabled={!owner || busy || !fits} onClick={() => buy(plan.id)}>
          {!fits ? "Too many units for this plan" : current ? "Renew" : s.plan == null ? `Choose ${plan.name}` : `Switch to ${plan.name}`}
        </Button>
      </div>
    );
  };

  return (
    <div style={{ padding: `20px ${wide ? 32 : 12}px` }}>
      <div className="page-head" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 30, fontWeight: 600 }}>Subscription &amp; Billing</div>
      <div style={{ padding: 18, background: bad ? "var(--danger-soft)" : "#fff", border: `1px solid ${bad ? "var(--danger)" : "var(--border)"}`, borderRadius: "var(--r-card)" }}>
        <div className="row">
          <span id="plan-name" className="grow" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 20, fontWeight: 600 }}>{`${s.plan_name}`}</span>
          <span style={{ fontWeight: 600, color: bad ? "var(--danger)" : "var(--forest)" }}>{statusText[status] ?? status}</span>
        </div>
        <div style={{ marginTop: 6 }}>{desc}</div>
        <div className="muted" style={{ marginTop: 10 }}>
          {`Using ${usage.properties} propert${usage.properties === 1 ? "y" : "ies"}${limits.max_properties != null ? ` of ${limits.max_properties}` : ""} · ${usage.units} unit(s)${limits.max_units != null ? ` of ${limits.max_units}` : ""} · on channels: ${usage.channel_hotels ?? 0} hotel(s)${limits.max_channel_hotels != null ? ` of ${limits.max_channel_hotels}` : ""}, ${usage.channel_units ?? 0} rental unit(s)${limits.max_channel_units != null ? ` of ${limits.max_channel_units}` : ""}`}
        </div>
        {s.channel_over_limit ? (
          <div id="billing-channel-over" style={{ marginTop: 6, color: "var(--warning-ink)", fontWeight: 600 }}>
            {`You have more on channels than your plan covers. Everything keeps syncing; add channel hotels or channel units below to connect more.`}
          </div>
        ) : null}
        {owner && status === "active" ? (
          <Button kind="text-danger" onClick={() => cancelOrResume(true)}>
            Cancel plan
          </Button>
        ) : null}
        {owner && status === "cancelling" ? (
          <Button kind="text" onClick={() => cancelOrResume(false)}>
            Keep my plan
          </Button>
        ) : null}
      </div>
      <div style={{ height: 22 }} />
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="grow" style={{ fontSize: 18, fontWeight: 700 }}>
          {s.plan == null ? "Choose a plan" : "Renew or change plan"}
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
      <div className="row" style={{ marginTop: 8 }}>
        <span>Units (rooms you rent out): </span>
        <IconButton icon="remove_circle" title="Fewer units" disabled={!(units > minUnits) || units - 1 < minChannelUnits} onClick={() => setUnitsClamped(units - 1)} />
        <b id="billing-units">{units}</b>
        <IconButton icon="add_circle" title="More units" disabled={units >= 1000} onClick={() => setUnitsClamped(units + 1)} />
      </div>
      <div className="row" style={{ marginTop: 2, flexWrap: "wrap" }}>
        <span>Hotels on channels (hotels, B&amp;Bs, lodges, resorts): </span>
        <IconButton icon="remove_circle" title="Fewer channel hotels" disabled={channelHotels <= minChannelHotels} onClick={() => setChannelHotels(channelHotels - 1)} />
        <b id="billing-channel-hotels">{channelHotels}</b>
        <IconButton icon="add_circle" title="More channel hotels" disabled={channelHotels >= 1000} onClick={() => setChannelHotels(channelHotels + 1)} />
        <span className="muted" style={{ fontSize: 13 }}>{`${money(hotelPrice)} / property / ${interval === "year" ? "year" : "month"}, any number of rooms`}</span>
      </div>
      <div className="row" style={{ marginTop: 2, flexWrap: "wrap" }}>
        <span>Rental units on channels (homes, villas, apartments, cottages): </span>
        <IconButton icon="remove_circle" title="Fewer channel units" disabled={channelUnits <= minChannelUnits} onClick={() => setChannelUnits(channelUnits - 1)} />
        <b id="billing-channel-units">{channelUnits}</b>
        <IconButton icon="add_circle" title="More channel units" disabled={channelUnits >= units} onClick={() => setChannelUnits(channelUnits + 1)} />
        <span className="muted" style={{ fontSize: 13 }}>{`${money(channelPrice)} / unit / ${interval === "year" ? "year" : "month"} · iCal sync stays free`}</span>
      </div>
      <div className="wrap" style={{ gap: 14, marginTop: 8, alignItems: "stretch" }}>
        {((p.plans as Json[]) ?? []).map(planCard)}
      </div>
      {!owner ? (
        <div className="muted" style={{ paddingTop: 8 }}>
          Only the owner can change the plan.
        </div>
      ) : null}
      <div style={{ height: 26 }} />
      <div style={{ fontSize: 18, fontWeight: 700 }}>Invoices</div>
      {(invoices ?? []).length === 0 ? <div className="muted">No invoices yet.</div> : null}
      {(invoices ?? []).map((i) => (
        <div key={i.id} className="row" style={{ padding: "10px 0", gap: 8 }}>
          <div className="grow">
            <div>{`${i.number} · ${money(Number(i.total))}`}</div>
            <div className="muted" style={{ fontSize: 13.5 }}>{`${prettyDate(i.issued_on, true)} · ${i.description}`}</div>
          </div>
          <Button kind="text" icon="download" onClick={() => invoice(i)}>
            Download
          </Button>
        </div>
      ))}
      <div style={{ height: 20 }} />
      <div style={{ fontSize: 18, fontWeight: 700 }}>History</div>
      {((s.history as Json[]) ?? []).map((h, k) => (
        <div key={k} style={{ padding: "3px 0", fontSize: 13.5 }}>
          {`${prettyDate(`${h.at}`.substring(0, 10), true)} · ${`${h.action}`.replace(/_/g, " ")}${`${h.detail ?? ""}` === "" ? "" : ` — ${h.detail}`}`}
        </div>
      ))}
      <div style={{ height: 10 }} />
      <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{`Prices exclude ${Math.round(Number(p.gst_rate) * 100)}% GST. The free trial includes ${p.trial_channel_hotels ?? 1} hotel and ${p.trial_channel_units} rental units on channels. After a plan or trial ends you get ${p.grace_days} days of read-only access before the booking page closes.`}</div>
    </div>
  );
}
