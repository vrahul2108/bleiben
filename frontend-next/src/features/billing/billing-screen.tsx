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
      // Start from what's listed (or what was bought, if more).
      const perListing = s.paid_for != null;
      setChannelUnits(Math.max(Number(s.usage.rental_units ?? 0), perListing ? Number(s.channel_units ?? 0) : 0));
      setChannelHotels(Math.max(Number(s.usage.hotel_properties ?? 0), perListing ? Number(s.channel_hotels ?? 0) : 0));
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
  const limits = s.limits;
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
  const minHotels = Number(usage.hotel_properties ?? 0);
  const minRentalUnits = Number(usage.rental_units ?? 0);
  const hotelPrice = Number((p.channel_hotel_price as Json)?.[interval] ?? 0);
  const unitPrice = Number((p.channel_unit_price as Json)?.[interval] ?? 0);
  const hotelMonth = Number((p.channel_hotel_price as Json)?.month ?? 0);
  const unitMonth = Number((p.channel_unit_price as Json)?.month ?? 0);
  const per = interval === "year" ? "year" : "month";
  const subtotal = hotelPrice * channelHotels + unitPrice * channelUnits;
  const gst = Math.round(subtotal * Number(p.gst_rate) * 100) / 100;
  const total = Math.round((subtotal + gst) * 100) / 100;
  const plan = ((p.plans as Json[]) ?? [])[0];
  const renewing = s.paid_for != null && ["active", "cancelling"].includes(status) && s.interval === interval;
  const nothingListed = channelHotels + channelUnits === 0;

  const stepper = (id: string, value: number, min: number, set: (n: number) => void, max: number, what: string) => (
    <div className="row" style={{ gap: 4 }}>
      <IconButton icon="remove_circle" title={`Fewer ${what}`} disabled={value <= min} onClick={() => set(value - 1)} />
      <b id={id} style={{ minWidth: 22, textAlign: "center" }}>{value}</b>
      <IconButton icon="add_circle" title={`More ${what}`} disabled={value >= max} onClick={() => set(value + 1)} />
    </div>
  );
  const modelCard = (o: { id: string; title: string; sub: string; price: number; monthPrice: number; unitWord: string; rows: Json[]; rowText: (l: Json) => string; count: number; min: number; set: (n: number) => void; max: number; countLabel: string; empty: string }) => {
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
          {stepper(`${o.id}-count`, o.count, o.min, o.set, o.max, o.unitWord === "property" ? "properties" : "units")}
        </div>
        <div style={{ fontSize: 13.5, textAlign: "right" }}>{`${o.count} × ${money(o.price)} = `}<b>{money(o.count * o.price)}</b></div>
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
        You pay for what you list. The type you chose for each property decides how it&apos;s priced.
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
          min: minHotels,
          set: setChannelHotels,
          max: 1000,
          countLabel: "Hotel properties",
          empty: "No hotel-type properties listed.",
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
          min: minRentalUnits,
          set: setChannelUnits,
          max: 10000,
          countLabel: "Rental units",
          empty: "No homes, villas or apartments listed.",
        })}
      </div>
      <div id="billing-summary" className="col" style={{ marginTop: 14, padding: 18, gap: 6, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)", maxWidth: 520 }}>
        <div className="row"><span className="grow">{`Hotel · ${channelHotels} × ${money(hotelPrice)}`}</span><span>{money(hotelPrice * channelHotels)}</span></div>
        <div className="row"><span className="grow">{`Vacation rental · ${channelUnits} × ${money(unitPrice)}`}</span><span>{money(unitPrice * channelUnits)}</span></div>
        <div className="row muted"><span className="grow">{`GST ${Math.round(Number(p.gst_rate) * 100)}%`}</span><span>{money(gst)}</span></div>
        <div className="row" style={{ fontWeight: 700, fontSize: 17, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
          <span className="grow">{`Total per ${per}`}</span>
          <span id="billing-total">{money(total)}</span>
        </div>
        {nothingListed ? <div className="muted" style={{ fontSize: 13 }}>List a property first — your price follows what you list.</div> : null}
        <Button id="billing-pay" block disabled={!owner || busy || nothingListed || !plan} onClick={() => buy(String(plan.id))}>
          {renewing ? `Pay ${money(total)} to renew` : `Pay ${money(total)} & unlock Bleiben`}
        </Button>
      </div>
      {!owner ? (
        <div className="muted" style={{ paddingTop: 8 }}>
          Only the owner can subscribe.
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
      <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{`Prices exclude ${Math.round(Number(p.gst_rate) * 100)}% GST. If a paid period ends without renewing you get ${p.grace_days} days of read-only access before Bleiben locks and the booking page closes.`}</div>
    </div>
  );
}
