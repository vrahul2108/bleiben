"use client";

import React, { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { Button, CheckboxTile, Icon, IconButton, Loading, SelectField, SwitchTile, Tabs, TextField, useWidth } from "@/components/ui";
import type { ApiClient, Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { mediaUrl } from "@/lib/config";
import { ymd } from "@/lib/dates";
import { fileToBase64 } from "@/lib/geo";
import { filters } from "@/lib/inputRules";
import { prettyDate } from "../bookings/api";
import { errorText } from "../bookings/dialogs";
import { TeamPanel } from "../team/team-panel";

function when(iso: string | null | undefined) {
  const t = iso ? new Date(iso) : null;
  if (!t || isNaN(t.getTime())) return "—";
  return `${prettyDate(ymd(t), true)}, ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
}

const policyLabels: Record<string, string> = { flexible: "Flexible", moderate: "Moderate", strict: "Strict", non_refundable: "Non-refundable" };

const Section = ({ title, help, children }: { title: string; help?: string; children: ReactNode }) => (
  <div className="dash-card" style={{ marginBottom: 16 }}>
    <div className="dash-card-title">{title}</div>
    {help ? <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 2 }}>{help}</div> : null}
    <div style={{ height: 14 }} />
    {children}
  </div>
);
const Pane = ({ children }: { children: ReactNode }) => <div style={{ padding: "18px 0 40px", maxWidth: 980 }}>{children}</div>;

/**
 * Host Control Center → Settings: organisation, property defaults,
 * notifications, payment gateway, security, activity, team.
 */
export function SettingsScreen({ api, membership, initialTab = 0 }: { api: ApiClient; membership: Membership; initialTab?: number }) {
  const app = useApp();
  const router = useRouter();
  const wide = useWidth() >= 900;
  const [s, setS] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState(initialTab);
  const [version, setVersion] = useState(0);
  const canEdit = membership.can("org.update");
  const isOwner = membership.can("billing.manage");

  const load = useCallback(async () => {
    try {
      setS(await api.get("/api/settings"));
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);

  const save = async (path: string, body: Record<string, Json>, done: string, put = false) => {
    try {
      if (put) await api.put(path, body);
      else await api.patch(path, body);
      app.snack(done);
      load();
    } catch (e) {
      app.snack(errorText(e));
    }
  };

  if (s == null)
    return (
      <div className="center" style={{ height: "100%", minHeight: 300 }}>
        {error ? error : <div className="spinner" />}
      </div>
    );
  const tabs: [string, ReactNode][] = [
    ["Organisation", <OrgTab key={`o${version}`} data={s.organization} completeness={s.profile_completeness} canEdit={canEdit} api={api} onSave={(b) => save("/api/settings/organization", b, "Organisation saved")} onReload={load} />],
    ["Property defaults", <PrefsTab key={`p${version}`} data={s.preferences} policies={(s.policy_details ?? []) as Json[]} canEdit={canEdit} onSave={(b) => save("/api/settings/preferences", b, "Defaults saved")} />],
    ["Notifications", <NotifTab key="n" data={s.notifications} kinds={s.notification_kinds} status={s.channel_status ?? {}} canEdit={canEdit} onSave={(b) => save("/api/settings/notifications", b, "Notification settings saved")} />],
    ["Payments", <GatewayTab key={`g${version}`} data={s.payment_gateway} direct={s.direct_payments ?? {}} canEdit={isOwner} canEditPayout={canEdit} onOpenPayout={() => router.push("/account?section=bank")} onSave={(b) => save("/api/settings/payment-gateway", b, "Payment settings saved", true)} />],
    ["Security", <SecurityTab key="s" api={api} />],
    ["Activity log", <ActivityTab key="a" api={api} />],
    [
      "Team",
      <div key="t" style={{ paddingTop: 18 }}>
        <TeamPanel />
      </div>,
    ],
  ];
  return (
    <div className="col" style={{ height: "100%", padding: `18px ${wide ? 32 : 12}px 0` }}>
      <div className="row page-head" style={{ marginBottom: 6 }}>
        <span className="grow" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 30, fontWeight: 600 }}>
          Settings
        </span>
        <Button kind="text" icon="person" onClick={() => router.push("/account")}>
          My profile
        </Button>
      </div>
      <Tabs tabs={tabs.map((t) => t[0])} index={Math.min(tab, tabs.length - 1)} onChange={setTab} />
      <div className="grow" style={{ overflow: "auto", minHeight: 0 }}>
        {tabs[Math.min(tab, tabs.length - 1)][1]}
      </div>
    </div>
  );
}

function OrgTab({ data, completeness, canEdit, api, onSave, onReload }: { data: Json; completeness?: Json; canEdit: boolean; api: ApiClient; onSave: (b: Record<string, Json>) => void; onReload: () => void }) {
  const app = useApp();
  const keys = ["name", "legal_name", "contact_email", "contact_phone", "website", "gstin", "description"];
  const addr = ["line", "city", "state", "postal_code", "country"];
  const [c, setC] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(keys.map((k) => [k, `${data[k] ?? ""}`])),
    ...Object.fromEntries(addr.map((k) => [`a_${k}`, `${data.address_parts?.[k] ?? (k === "country" ? "India" : "")}`])),
  }));
  const fileRef = useRef<HTMLInputElement>(null);
  const f = (k: string, label: string, lines = 1, helper?: string) => (
    <TextField id={`org-${k}`} label={label} value={c[k]} onChange={(v) => setC((x) => ({ ...x, [k]: v }))} disabled={!canEdit} multiline={lines > 1} rows={lines} helper={helper} style={{ marginBottom: 10 }} />
  );
  // A 6-digit PIN fills in city and state when they're empty (India Post lookup; failures are ignored).
  const pin = c.a_postal_code.trim();
  useEffect(() => {
    if (!/^[1-9][0-9]{5}$/.test(pin) || (c.a_city && c.a_state)) return;
    let gone = false;
    fetch(`https://api.postalpincode.in/pincode/${pin}`)
      .then((r) => r.json())
      .then((j) => {
        const po = j?.[0]?.Status === "Success" ? j[0].PostOffice?.[0] : null;
        if (!gone && po) setC((x) => ({ ...x, a_city: x.a_city || po.District || "", a_state: x.a_state || po.State || "" }));
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);
  const missing = ((completeness?.missing as Json[]) ?? []).map((m) => `${m.label}`);
  const percent = Number(completeness?.percent ?? 100);
  const logo = data.logo_url as string | null;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      await api.post("/api/settings/organization/logo", { data: await fileToBase64(file) });
      onReload();
    } catch (e) {
      app.snack(errorText(e));
    }
  };
  return (
    <Pane>
      {percent < 100 ? (
        <div style={{ background: "var(--warning-soft)", color: "var(--warning-ink)", borderRadius: 12, padding: "12px 14px", marginBottom: 18 }}>
          <div className="row" style={{ justifyContent: "space-between", fontWeight: 700, fontSize: 14 }}>
            <span>Your business profile is {percent}% complete</span>
          </div>
          <div style={{ height: 6, background: "rgba(0,0,0,0.08)", borderRadius: 6, margin: "8px 0" }}>
            <div style={{ width: `${percent}%`, height: "100%", background: "var(--forest)", borderRadius: 6 }} />
          </div>
          <div style={{ fontSize: 13 }}>Guests see these on your booking page and invoices. Still missing: {missing.join(", ")}.</div>
        </div>
      ) : null}
      <Section title="Logo">
        <div className="row" style={{ gap: 12 }}>
          <div className="center" style={{ width: 72, height: 72, background: "var(--sage)", borderRadius: 12, overflow: "hidden" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {logo == null ? <Icon name="storefront" color="var(--forest)" /> : <img src={mediaUrl(logo)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => upload(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
          {canEdit ? (
            <Button kind="outline" onClick={() => fileRef.current?.click()}>
              {logo == null ? "Upload logo" : "Change logo"}
            </Button>
          ) : null}
        </div>
      </Section>
      <Section title="Business">
        {f("name", "Business name *", 1, "Shown to guests, e.g. your homestay's name")}
        {f("legal_name", "Legal name (for invoices) *")}
        {f("gstin", "GSTIN (optional)", 1, data.gstin_state ? `Registered in ${data.gstin_state}` : "15 characters, e.g. 05ABCDE1234F1Z5")}
        {f("description", "About the business", 3)}
      </Section>
      <Section title="Contact">
        {f("contact_email", "Contact email *")}
        {f("contact_phone", "Contact phone *", 1, "With country code, e.g. +91 98765 43210")}
        {f("website", "Website")}
      </Section>
      <Section title="Address">
        {f("a_postal_code", "PIN code *", 1, "Fills in city and state")}
        {f("a_line", "Street address *")}
        {f("a_city", "City *")}
        {f("a_state", "State *")}
        {f("a_country", "Country")}
      </Section>
      {canEdit ? (
        <Button id="save-org" style={{ width: 180 }} onClick={() => onSave({ ...Object.fromEntries(keys.map((k) => [k, c[k]])), address: Object.fromEntries(addr.map((k) => [k, c[`a_${k}`]])) })}>
          Save
        </Button>
      ) : null}
    </Pane>
  );
}

const gstModes: { value: string; label: string }[] = [
  { value: "off", label: "Don't add GST" },
  { value: "auto", label: "Automatic: 5% up to ₹7,500 a night, 18% above" },
  { value: "fixed", label: "A fixed rate I choose" },
];
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** What a guest pays for one night at `price` with these settings (mirrors backend/src/gst.js). */
function gstExample(price: number, mode: string, fixed: number, inclusive: boolean) {
  if (mode === "off") return `${inr(price)} — no GST added`;
  const rate = mode === "fixed" ? fixed : (inclusive ? price / 1.05 : price) <= 7500 ? 5 : 18;
  if (inclusive) return `${inr(price)} — includes ${inr(price - price / (1 + rate / 100))} GST at ${rate}%`;
  return `${inr(price)} + ${inr((price * rate) / 100)} GST at ${rate}% = ${inr(price * (1 + rate / 100))}`;
}

function PrefsTab({ data, policies, canEdit, onSave }: { data: Json; policies: Json[]; canEdit: boolean; onSave: (b: Record<string, Json>) => void }) {
  const app = useApp();
  const [inT, setIn] = useState(`${data.check_in_time}`);
  const [outT, setOut] = useState(`${data.check_out_time}`);
  const [policy, setPolicy] = useState(`${data.cancellation_policy}`);
  const [incl, setIncl] = useState(data.prices_include_tax === true);
  const [tax, setTax] = useState(`${data.tax_percent}`);
  const [adv, setAdv] = useState(`${data.default_advance_percent}`);
  const [gstMode, setGstMode] = useState(`${data.gst_mode ?? "off"}`);
  const policyText = `${policies.find((p) => p.key === policy)?.text ?? ""}`;
  const time = async (checkIn: boolean) => {
    const v = await app.openDialog<string>((close) => <TimePicker initial={checkIn ? inT : outT} close={close} />, { width: 320, white: true });
    if (v) (checkIn ? setIn : setOut)(v);
  };
  return (
    <Pane>
      <Section title="Check-in and check-out" help="Defaults for new properties and guest messages.">
        <div className="row" style={{ gap: 10 }}>
          <Button kind="outline" icon="login" disabled={!canEdit} onClick={() => time(true)} style={{ flex: 1 }}>{`Check-in from ${inT}`}</Button>
          <Button kind="outline" icon="logout" disabled={!canEdit} onClick={() => time(false)} style={{ flex: 1 }}>{`Check-out by ${outT}`}</Button>
        </div>
      </Section>
      <Section title="Cancellation policy">
        <SelectField value={policyLabels[policy] ? policy : "flexible"} options={Object.entries(policyLabels).map(([v, l]) => ({ value: v, label: l }))} onChange={setPolicy} disabled={!canEdit} />
        {policyText ? (
          <div className="row" style={{ gap: 8, marginTop: 8, fontSize: 13.5, color: "var(--muted)", alignItems: "flex-start" }}>
            <Icon name="info" size={18} />
            <span>{`Guests will see: ${policyText}`}</span>
          </div>
        ) : null}
      </Section>
      <Section title="Tax and pricing">
        <SelectField label="GST on room tariff" value={gstMode} options={gstModes} onChange={setGstMode} disabled={!canEdit} />
        {gstMode === "fixed" ? (
          <TextField id="pref-tax" label="GST rate (%)" value={tax} onChange={setTax} filter={filters.amount} inputMode="decimal" disabled={!canEdit} helper="Only if your accountant gave you a rate. Rooms are 5% (up to ₹7,500 a night) or 18% (above)." style={{ marginTop: 10 }} />
        ) : null}
        {gstMode !== "off" ? <SwitchTile title="Prices already include GST" subtitle={incl ? "GST is shown inside the price" : "GST is added on top at checkout"} checked={incl} onChange={setIncl} disabled={!canEdit} /> : null}
        <div style={{ fontSize: 13, color: "var(--muted)", margin: "4px 0 12px" }}>
          <div>{`Example, ₹4,000 a night: ${gstExample(4000, gstMode, parseFloat(tax) || 0, incl)}`}</div>
          <div>{`Example, ₹9,000 a night: ${gstExample(9000, gstMode, parseFloat(tax) || 0, incl)}`}</div>
          {gstMode === "off" ? <div>{"Choose Automatic once you're registered for GST."}</div> : null}
        </div>
        <TextField label="Default advance for new properties (%)" value={adv} onChange={setAdv} filter={filters.digits} inputMode="numeric" disabled={!canEdit} />
      </Section>
      {canEdit ? (
        <Button
          id="save-prefs"
          style={{ width: 180 }}
          onClick={() => onSave({ check_in_time: inT, check_out_time: outT, cancellation_policy: policy, gst_mode: gstMode, tax_percent: parseFloat(tax) || 0, prices_include_tax: incl, default_advance_percent: parseInt(adv) || 0 })}
        >
          Save
        </Button>
      ) : null}
    </Pane>
  );
}

function TimePicker({ initial, close }: { initial: string; close: (v?: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <div className="dialog-title" style={{ fontSize: 16 }}>
        Select time
      </div>
      <div className="dialog-body">
        <input type="time" value={v} onChange={(e) => setV(e.target.value)} style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 28, padding: 8, border: "1px solid var(--border)", borderRadius: 10, width: "100%", fontWeight: 500 }} />
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button kind="text" disabled={!v} onClick={() => close(v)}>
          OK
        </Button>
      </div>
    </>
  );
}

function NotifTab({ data, kinds, status, canEdit, onSave }: { data: Json; kinds: Record<string, string>; status: Json; canEdit: boolean; onSave: (b: Record<string, Json>) => void }) {
  const events = (data.events ?? {}) as Record<string, boolean>;
  const sw = (label: string, sub: string, key: string) => <SwitchTile key={key} title={label} subtitle={sub} checked={data[key] === true} onChange={(v) => onSave({ [key]: v })} disabled={!canEdit} />;
  return (
    <Pane>
      <Section title="Channels">
        {sw("Email guests", "Confirmations, payment receipts and cancellations", "guest_email")}
        {sw("WhatsApp guests", "Same messages on the guest's phone number", "guest_whatsapp")}
        {sw("SMS guests without email", "Fallback when a guest has no email and WhatsApp wasn't sent", "guest_sms")}
        {sw("Email the owner and managers", "Alerts for new bookings, payments and calendar problems", "owner_email")}
        {sw("WhatsApp the owner and managers", "The same alerts on the phone number in their profile", "owner_whatsapp")}
        {status.whatsapp !== true || status.sms !== true ? (
          <div style={{ background: "var(--warning-soft)", color: "var(--warning-ink)", borderRadius: 12, padding: "10px 14px", marginTop: 8, fontSize: 13 }}>
            {[status.whatsapp !== true ? "WhatsApp" : null, status.sms !== true ? "SMS" : null].filter(Boolean).join(" and ")}
            {" isn't connected yet, so those messages are saved in Inbox → Notifications but not sent. Email works as normal."}
          </div>
        ) : null}
      </Section>
      <Section title="Events" help="Turned-off events still appear in Inbox → Notifications, but nothing is sent.">
        {Object.entries(kinds).map(([k, v]) => (
          <CheckboxTile key={k} title={`${v}`} checked={events[k] !== false} onChange={(on) => onSave({ events: { [k]: on } })} disabled={!canEdit} />
        ))}
      </Section>
    </Pane>
  );
}

function GatewayTab({ data, direct, canEdit, canEditPayout, onOpenPayout, onSave }: { data: Json; direct: Json; canEdit: boolean; canEditPayout: boolean; onOpenPayout: () => void; onSave: (b: Record<string, Json>) => void }) {
  const [provider, setProvider] = useState(`${data.provider}`);
  const [keyId, setKeyId] = useState(`${data.key_id ?? ""}`);
  const [secret, setSecret] = useState("");
  const [webhook, setWebhook] = useState("");
  const providers = (data.providers ?? {}) as Record<string, string>;
  const radio = (value: string, title: string, subtitle: string, id?: string) => (
    <label key={value} id={id} className="row" style={{ gap: 12, padding: "8px 0", cursor: canEdit ? "pointer" : "default", alignItems: "flex-start" }}>
      <input type="radio" className="cb" name="gw" checked={provider === value} disabled={!canEdit} onChange={() => setProvider(value)} style={{ marginTop: 2 }} />
      <span>
        <span style={{ display: "block", fontSize: 15 }}>{title}</span>
        <span style={{ display: "block", fontSize: 13, color: "var(--muted)" }}>{subtitle}</span>
      </span>
    </label>
  );
  return (
    <Pane>
      <Section title="Online payments on your booking page" help="Guests are charged the advance % set on each property (or the full amount).">
        {radio("none", "Off — guests send booking requests", "You confirm and collect payment yourself")}
        {Object.entries(providers).map(([k, v]) => radio(k, `${v}`, k === "razorpay" ? "Guests pay online; money goes to your Razorpay account" : "For trying the flow — no real money moves", `gw-${k}`))}
      </Section>
      {provider === "razorpay" ? (
        <Section title="Razorpay keys" help="Find these in your Razorpay Dashboard → Account & Settings → API keys. The secret is stored encrypted and never shown again.">
          <div className="col" style={{ gap: 10 }}>
            <TextField id="rzp-key" label="Key ID (rzp_live_… or rzp_test_…)" value={keyId} onChange={setKeyId} disabled={!canEdit} />
            <TextField id="rzp-secret" label="Key secret" type="password" value={secret} onChange={setSecret} disabled={!canEdit} helper={data.key_secret_masked != null ? `Saved (${data.key_secret_masked}). Leave empty to keep.` : undefined} />
            <TextField label="Webhook secret" type="password" value={webhook} onChange={setWebhook} disabled={!canEdit} helper={data.has_webhook_secret === true ? "Saved. Leave empty to keep." : "Recommended: confirms payments even if the guest closes the page"} />
            <div style={{ fontSize: 13, color: "var(--muted)" }}>Webhook URL (Razorpay → Settings → Webhooks, events payment.captured and payment.failed):</div>
            <div style={{ fontSize: 13, userSelect: "all", wordBreak: "break-all" }}>{`${data.webhook_url}`}</div>
            {data.verified_at != null ? <div style={{ fontSize: 13, color: "var(--success)" }}>{`Keys verified ${when(data.verified_at)}`}</div> : null}
          </div>
        </Section>
      ) : null}
      <Section title="Guests paying you directly" help="With online payments off, guests who send a booking request see these details to pay the advance by UPI or bank transfer. You confirm the booking once the money arrives.">
        <div style={{ border: "1px solid var(--border)", borderRadius: 12, padding: "12px 14px" }}>
          <div className="row" style={{ gap: 10 }}>
            <Icon name="qr_code_2" color="var(--forest)" />
            <div className="grow">
              <div style={{ fontSize: 15 }}>{direct.upi_id ? `UPI: ${direct.upi_id}` : "No UPI ID added"}</div>
              <div className="muted" style={{ fontSize: 13 }}>
                {`${direct.has_bank === true ? "Bank account added" : "No bank account added"} · ${direct.shared_with_guests === true ? "shown to guests" : "not shown to guests"}`}
              </div>
            </div>
            {canEditPayout ? (
              <Button kind="outline" onClick={onOpenPayout}>
                {direct.upi_id || direct.has_bank === true ? "Edit" : "Add UPI or bank"}
              </Button>
            ) : null}
          </div>
        </div>
      </Section>
      {!canEdit ? <div className="muted">Only the owner can change payment settings.</div> : null}
      {canEdit ? (
        <Button
          id="save-gateway"
          style={{ width: 200 }}
          onClick={() =>
            onSave({
              provider,
              ...(provider === "razorpay" ? { key_id: keyId.trim(), ...(secret.trim() ? { key_secret: secret.trim() } : {}), ...(webhook.trim() ? { webhook_secret: webhook.trim() } : {}) } : {}),
            })
          }
        >
          {provider === "razorpay" ? "Verify and save" : "Save"}
        </Button>
      ) : null}
    </Pane>
  );
}

function SecurityTab({ api }: { api: ApiClient }) {
  const app = useApp();
  const auth = useAuth();
  const [sessions, setSessions] = useState<Json[] | null>(null);
  const load = useCallback(async () => setSessions((await api.get("/api/account/sessions")) as Json[]), [api]);
  useEffect(() => {
    load();
  }, [load]);
  const signOut = async (s: Json) => {
    await api.delete(`/api/account/sessions/${s.id}`);
    if (s.current === true) {
      auth.logout();
      return;
    }
    app.snack(`Signed out of ${s.device}`);
    load();
  };
  if (sessions == null) return <Loading />;
  const active = sessions.filter((s) => s.active === true);
  return (
    <Pane>
      <Section title="Active sessions" help="Sign out of anything you don't recognise.">
        {active.map((s) => (
          <div key={s.id} className="row" style={{ gap: 16, padding: "8px 0" }}>
            <Icon name={`${s.device}`.includes("Android") || `${s.device}`.includes("iOS") ? "phone_iphone" : "computer"} />
            <div className="grow">
              <div>{`${s.device}${s.current === true ? " · this device" : ""}`}</div>
              <div className="muted" style={{ fontSize: 13 }}>{`Signed in ${when(s.created_at)} · last active ${when(s.last_seen_at)}${s.ip != null ? ` · ${s.ip}` : ""}`}</div>
            </div>
            <Button kind="text" onClick={() => signOut(s)}>
              Sign out
            </Button>
          </div>
        ))}
        {active.length > 1 ? (
          <Button
            kind="outline"
            onClick={async () => {
              await api.post("/api/account/sessions/sign-out-others", {});
              app.snack("Signed out of other devices");
              load();
            }}
          >
            Sign out of all other devices
          </Button>
        ) : null}
      </Section>
      <Section title="Sign-in history">
        {sessions.map((s) => (
          <div key={s.id} style={{ padding: "3px 0", fontSize: 13.5 }}>
            {`${when(s.created_at)} · ${s.device} · ${s.method === "signup" ? "account created" : "signed in"}${s.revoked_at != null ? ` · signed out ${when(s.revoked_at)}` : ""}`}
          </div>
        ))}
      </Section>
    </Pane>
  );
}

function ActivityTab({ api }: { api: ApiClient }) {
  const [d, setD] = useState<Json | null>(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const qRef = useRef(q);
  qRef.current = q;
  const load = useCallback(async (p: number) => setD(await api.get(`/api/settings/activity?page=${p}&q=${encodeURIComponent(qRef.current.trim())}`)), [api]);
  useEffect(() => {
    load(page);
  }, [load, page]);
  const items = ((d?.items as Json[]) ?? []) as Json[];
  return (
    <Pane>
      <TextField
        value={q}
        onChange={setQ}
        onSubmit={() => {
          setPage(1);
          load(1);
        }}
        placeholder="Search actions or people"
        prefix={<Icon name="search" />}
        dense
      />
      <div style={{ height: 10 }} />
      {d == null ? <Loading /> : null}
      {d != null && items.length === 0 ? <div className="muted">No activity yet.</div> : null}
      {items.map((a, i) => (
        <div key={i} className="row" style={{ gap: 16, padding: "6px 0" }}>
          <Icon name="history" size={18} />
          <div>
            <div style={{ fontSize: 14 }}>
              {`${a.action}`}
              {a.target_label ? <strong>{` · ${a.target_label}`}</strong> : null}
            </div>
            {Array.isArray(a.fields) && a.fields.length ? (
              <div style={{ fontSize: 12.5 }}>{`Changed: ${(a.fields as string[]).map((x) => x.replace(/[._]/g, " ")).join(", ")}`}</div>
            ) : null}
            <div className="muted" style={{ fontSize: 12.5 }}>{`${a.user_name} · ${when(a.at)}`}</div>
          </div>
        </div>
      ))}
      {d != null && Number(d.total) > 50 ? (
        <div className="row">
          <IconButton icon="chevron_left" disabled={page <= 1} onClick={() => setPage(page - 1)} />
          <span>{`Page ${page}`}</span>
          <IconButton icon="chevron_right" disabled={page * 50 >= Number(d.total)} onClick={() => setPage(page + 1)} />
        </div>
      ) : null}
    </Pane>
  );
}
