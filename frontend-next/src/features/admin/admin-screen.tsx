"use client";

import React, { useCallback, useEffect, useState } from "react";

import { useApp, useAuth } from "@/components/app-provider";
import { BleibenMark, BleibenWordmark } from "@/components/brand";
import { Button, Empty, ErrorBox, Icon, IconButton, Loading, Spinner, Switch, SelectField, TextField } from "@/components/ui";
import { type Json, ApiClient, errorText } from "@/lib/api";

/**
 * Platform admin (Bleiben staff): hosts and their subscriptions, every user's
 * details, and the plan price. Admins sign in with the normal OTP login;
 * access comes from PLATFORM_ADMIN_EMAILS on the server.
 */

const STATUS_LABEL: Record<string, string> = { unpaid: "Not subscribed", trialing: "Trial", active: "Active", cancelling: "Cancelling", grace: "Grace (read-only)", expired: "Expired" };
const STATUS_TONE: Record<string, string> = { unpaid: "var(--muted)", trialing: "var(--forest)", active: "var(--success, #2f8f6b)", cancelling: "var(--warning-ink)", grace: "var(--warning-ink)", expired: "var(--danger)" };
const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (iso?: string | null) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

function useLoad<T>(fn: () => Promise<T>, deps: React.DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await run());
    } catch (e) {
      setError(errorText(e));
    }
  }, [run]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, load, setData };
}

function StatusPill({ status }: { status: string }) {
  return <span style={{ fontWeight: 600, fontSize: 13, color: STATUS_TONE[status] ?? "var(--ink)" }}>{STATUS_LABEL[status] ?? status}</span>;
}

// ── Sign-in ─────────────────────────────────────────────────────────────────
const emailRe = /^(?!.*\.\.)[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

/** Default admin sign-in: email + password (no code). Falls back to the email-code form. */
function AdminPasswordLogin() {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    auth.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const submit = async () => {
    if (!emailRe.test(email.trim())) {
      setFieldError("Enter a valid email");
      return;
    }
    if (!password) {
      setFieldError("Enter your password");
      return;
    }
    setFieldError(null);
    await auth.adminPasswordLogin({ email: email.trim(), password });
  };
  const clear = () => {
    if (fieldError) setFieldError(null);
    if (auth.error) auth.clearError();
  };
  return (
    <AdminAuthCard subtitle="Sign in with your admin email and password.">
      <TextField
        id="admin-email"
        label="Email"
        type="email"
        dense
        value={email}
        onChange={(v) => {
          setEmail(v);
          clear();
        }}
        onSubmit={submit}
        autoComplete="username"
        autoFocus
      />
      <TextField
        id="admin-password"
        label="Password"
        type={show ? "text" : "password"}
        dense
        value={password}
        onChange={(v) => {
          setPassword(v);
          clear();
        }}
        onSubmit={submit}
        autoComplete="current-password"
        suffix={<IconButton icon={show ? "visibility_off" : "visibility"} title={show ? "Hide password" : "Show password"} small onClick={() => setShow(!show)} />}
      />
      {fieldError || auth.error ? <div style={{ color: "var(--danger)", fontSize: 13, textAlign: "center" }}>{fieldError ?? auth.error}</div> : null}
      <Button id="admin-signin" block busy={auth.busy} onClick={submit}>
        Sign in
      </Button>
    </AdminAuthCard>
  );
}

/** Shared admin sign-in card: logo, title, subtitle, form, and a link to the other sign-in method. */
function AdminAuthCard({ subtitle, children }: { subtitle: string; children: React.ReactNode }) {
  return (
    <div className="center" style={{ minHeight: "100vh", padding: 16 }}>
      <div className="col" style={{ width: "100%", maxWidth: 360, gap: 12, padding: "26px 22px 14px", background: "#fff", border: "1px solid var(--border)", borderRadius: 18, boxShadow: "var(--elev-1)" }}>
        <div className="col" style={{ alignItems: "center", gap: 8, marginBottom: 4 }}>
          <BleibenMark size={48} />
          <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>Bleiben admin</div>
          <div className="muted" style={{ fontSize: 13.5, textAlign: "center" }}>{subtitle}</div>
        </div>
        {children}
      </div>
    </div>
  );
}

// ── Hosts ───────────────────────────────────────────────────────────────────
function SubscriptionControl({ api, orgId, onChanged, embedded }: { api: ApiClient; orgId: number; onChanged: () => void; embedded?: boolean }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get(`/api/admin/hosts/${orgId}`), [api, orgId]);
  const [form, setForm] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data) return;
    const s = data.subscription;
    setForm({
      plan: s.plan ?? "",
      interval: s.interval ?? "month",
      units: String(s.units ?? 0),
      channel_units: String(s.channel_units ?? 0),
      channel_hotels: String(s.channel_hotels ?? 0),
      trial_ends_at: (s.trial_ends_at ?? "").slice(0, 10),
      current_period_end: (s.current_period_end ?? "").slice(0, 10),
      extend: "30",
      trial_days: String(data.trial_days ?? 14),
    });
  }, [data]);
  const send = async (body: Json, done: string) => {
    setBusy(true);
    try {
      await api.patch(`/api/admin/hosts/${orgId}/subscription`, body);
      app.snack(done);
      await load();
      onChanged();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data || !form) return <Loading />;
  const s = data.subscription;
  const set = (k: string) => (v: string) => setForm({ ...form, [k]: v });
  const plans = ((data.plans as Json[]) ?? []).filter((p) => !p.legacy || p.id === s.plan);
  const planOptions = [{ value: "", label: "No plan (trial or not subscribed)" }, ...plans.map((p) => ({ value: String(p.id), label: `${p.name}${p.legacy ? " (old plan)" : ""}` }))];
  const savePlan = () => {
    const body: Json = { plan: form.plan || null };
    if (form.plan) {
      body.interval = form.interval;
      if (form.plan !== "listing") body.units = Number(form.units);
      body.channel_units = Number(form.channel_units);
      body.channel_hotels = Number(form.channel_hotels);
    }
    void send(body, form.plan ? "Plan saved" : "Moved back to the free trial");
  };
  const history = (s.history as Json[]) ?? [];
  return (
    <div className="col" id={embedded ? `admin-user-subscription-${orgId}` : "admin-host-detail"} style={{ gap: 14, padding: embedded ? 0 : 22 }}>
      {embedded ? null : <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>{data.org.name}</div>}
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 600 }}>{s.plan_name}</span>
        <StatusPill status={s.status} />
        <span className="muted">{s.status_ends ? `until ${day(s.status_ends)}` : ""}</span>
      </div>
      <div className="muted" style={{ fontSize: 13.5 }}>
        {`${s.usage.properties} properties · ${s.usage.units} units · on channels: ${s.usage.channel_hotels ?? 0} hotel propert${s.usage.channel_hotels === 1 ? "y" : "ies"} + ${s.usage.channel_units} vacation-rental unit(s)`}
      </div>
      <div style={{ fontSize: 13.5 }}>
        {s.plan
          ? `${s.plan_name} · billed ${s.interval === "year" ? "yearly" : "monthly"} · ${s.plan === "listing" ? `${s.channel_hotels ?? 0} hotel propert${s.channel_hotels === 1 ? "y" : "ies"} + ${s.channel_units ?? 0} rental unit(s)` : `${s.units} unit(s)${s.channel_units ? ` + ${s.channel_units} channel unit(s)` : ""}${s.channel_hotels ? ` + ${s.channel_hotels} channel hotel(s)` : ""}`} · paid until ${day(s.current_period_end)}${s.cancel_at_period_end ? " · cancels then" : ""}`
          : s.status === "trialing"
            ? `Free trial — ends ${day(s.trial_ends_at)}`
            : `Not subscribed — locked to Properties until they pay. Listed: ${s.usage.hotel_properties ?? 0} hotel propert${s.usage.hotel_properties === 1 ? "y" : "ies"}, ${s.usage.rental_units ?? 0} rental unit(s).`}
      </div>

      <div className="card col" style={{ padding: 14, gap: 10 }}>
        <div style={{ fontWeight: 600 }}>Plan</div>
        <SelectField label="Plan" dense value={form.plan} options={planOptions} onChange={set("plan")} />
        {form.plan ? (
          <>
            <SelectField label="Billing" dense value={form.interval} options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]} onChange={set("interval")} />
            {form.plan === "listing" ? (
              <div className="row" style={{ gap: 8 }}>
                <TextField label="Hotel properties" value={form.channel_hotels} onChange={set("channel_hotels")} inputMode="numeric" dense helper={`${s.usage.hotel_properties ?? 0} listed`} />
                <TextField label="Rental units" value={form.channel_units} onChange={set("channel_units")} inputMode="numeric" dense helper={`${s.usage.rental_units ?? 0} listed`} />
              </div>
            ) : (
              <div className="row" style={{ gap: 8 }}>
                <TextField label="Units" value={form.units} onChange={set("units")} inputMode="numeric" dense />
                <TextField label="Channel units" value={form.channel_units} onChange={set("channel_units")} inputMode="numeric" dense />
                <TextField label="Channel hotels" value={form.channel_hotels} onChange={set("channel_hotels")} inputMode="numeric" dense />
              </div>
            )}
          </>
        ) : null}
        <Button kind="outline" id={`admin-sub-save-plan-${orgId}`} disabled={busy} onClick={savePlan}>
          Save plan
        </Button>
      </div>

      <div className="card col" style={{ padding: 14, gap: 10 }}>
        <div style={{ fontWeight: 600 }}>Dates</div>
        <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          {s.plan ? (
            <div className="grow">
              <TextField label="Paid until" type="date" value={form.current_period_end} onChange={set("current_period_end")} dense />
            </div>
          ) : (
            <div className="grow">
              <TextField label="Trial ends" type="date" value={form.trial_ends_at} onChange={set("trial_ends_at")} dense />
            </div>
          )}
          <Button
            kind="outline"
            disabled={busy}
            onClick={() => (s.plan ? send({ current_period_end: form.current_period_end }, "Paid-until date set") : send({ trial_ends_at: form.trial_ends_at }, "Trial end date set"))}
          >
            Set date
          </Button>
        </div>
        <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          <div style={{ width: 110 }}>
            <TextField label="Days" value={form.extend} onChange={set("extend")} inputMode="numeric" dense />
          </div>
          <Button kind="outline" disabled={busy} onClick={() => send({ extend_days: Number(form.extend) }, `Extended by ${form.extend} day(s)`)}>
            {s.plan ? "Extend paid period" : "Extend trial"}
          </Button>
        </div>
      </div>

      <div className="card col" style={{ padding: 14, gap: 10 }}>
        <div style={{ fontWeight: 600 }}>Reset or end</div>
        <div className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ width: 110 }}>
            <TextField label="Trial days" value={form.trial_days} onChange={set("trial_days")} inputMode="numeric" dense />
          </div>
          <Button
            kind="outline"
            id={`admin-sub-reset-${orgId}`}
            disabled={busy}
            onClick={async () => {
              if (await app.confirm({ title: "Reset to a fresh trial?", message: `The plan and paid period are cleared and a new ${form.trial_days}-day free trial starts today. Properties and bookings stay.`, confirm: "Reset" })) {
                void send({ reset_trial: true, trial_days: Number(form.trial_days) }, "Reset to a fresh trial");
              }
            }}
          >
            Reset to fresh trial
          </Button>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {s.plan && s.status === "active" ? (
            <Button kind="text" disabled={busy} onClick={() => send({ cancel_at_period_end: true }, "Set to cancel at period end")}>
              Cancel at period end
            </Button>
          ) : null}
          {s.cancel_at_period_end ? (
            <Button kind="text" disabled={busy} onClick={() => send({ cancel_at_period_end: false }, "Cancellation undone")}>
              Undo cancel
            </Button>
          ) : null}
          <Button
            kind="text-danger"
            disabled={busy}
            onClick={async () => {
              if (await app.confirm({ title: "End this subscription now?", message: "The host goes read-only straight away (grace period), then the booking page closes.", confirm: "End now", danger: true })) {
                void send({ end_now: true }, "Subscription ended");
              }
            }}
          >
            End now
          </Button>
        </div>
      </div>

      {embedded ? null : (
        <div>
          <div style={{ fontWeight: 600, margin: "6px 0" }}>Team</div>
          {(data.members as Json[]).map((m) => (
            <div key={m.membership_id} className="row" style={{ gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
              <span className="grow">{`${m.user.name || "—"} · ${m.user.email ?? m.user.phone ?? ""}`}</span>
              <span className="muted">{m.role}</span>
            </div>
          ))}
        </div>
      )}
      <div>
        <div style={{ fontWeight: 600, margin: "6px 0" }}>History</div>
        {history.length === 0 ? <div className="muted" style={{ fontSize: 13 }}>Nothing yet.</div> : null}
        {history.slice(0, embedded ? 6 : 30).map((h, i) => (
          <div key={i} style={{ fontSize: 13, padding: "4px 0" }}>
            <span className="muted">{day(h.at)}</span> {`${h.detail ?? h.action}`}
          </div>
        ))}
      </div>
    </div>
  );
}

function Hosts({ api }: { api: ApiClient }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error, load } = useLoad(() => api.get(`/api/admin/hosts${query ? `?q=${encodeURIComponent(query)}` : ""}`), [api, query]);
  const open = (id: number) => app.openSide(() => <SubscriptionControl api={api} orgId={id} onChanged={load} />, { width: 520 });
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <div style={{ width: 360, maxWidth: "100%" }}>
          <TextField
            label="Search hosts (name, email, phone)"
            value={q}
            onChange={setQ}
            onSubmit={() => setQuery(q.trim())}
            suffix={q ? <IconButton icon="close" small title="Clear search" onClick={() => { setQ(""); setQuery(""); }} /> : undefined}
            dense
          />
        </div>
        <IconButton icon="refresh" title="Refresh hosts" onClick={load} />
      </div>
      {error ? <ErrorBox message={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? <Empty icon="group" title="No hosts found" /> : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="cm-table" id="admin-hosts">
            <thead>
              <tr>
                <th>Host</th>
                <th>Owner</th>
                <th>Plan</th>
                <th>Status</th>
                <th>Units</th>
                <th>Since</th>
              </tr>
            </thead>
            <tbody>
              {(data.items as Json[]).map((h) => (
                <tr key={h.id} style={{ cursor: "pointer" }} onClick={() => open(h.id)}>
                  <td style={{ fontWeight: 600 }}>{h.name}</td>
                  <td>{h.owner ? `${h.owner.name || "—"} · ${h.owner.email ?? h.owner.phone ?? ""}` : "—"}</td>
                  <td>{`${h.plan_name}${h.plan ? ` · ${h.interval === "year" ? "yearly" : "monthly"}` : ""}`}</td>
                  <td>
                    <StatusPill status={h.status} /> <span className="muted" style={{ fontSize: 12.5 }}>{h.status_ends ? `to ${day(h.status_ends)}` : ""}</span>
                  </td>
                  <td>{h.units ?? 0}</td>
                  <td className="muted">{day(h.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Users ───────────────────────────────────────────────────────────────────
function UserEditor({ api, userId, onChanged, close }: { api: ApiClient; userId: number; onChanged: () => void; close: () => void }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get(`/api/admin/users/${userId}`), [api, userId]);
  const [form, setForm] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data) return;
    const u = data.user;
    setForm({ name: u.name ?? "", email: u.email ?? "", phone: u.phone ?? "", metadata: JSON.stringify(u.metadata ?? {}, null, 2) });
  }, [data]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data || !form) return <Loading />;
  const u = data.user;
  const set = (k: string) => (v: string) => setForm({ ...form, [k]: v });
  const run = async (fn: () => Promise<Json>, done: string, after?: () => void) => {
    setBusy(true);
    try {
      await fn();
      app.snack(done);
      if (after) after();
      else await load();
      onChanged();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    let metadata: Json;
    try {
      metadata = JSON.parse(form.metadata || "{}");
    } catch {
      app.snack("Admin notes must be valid JSON");
      return;
    }
    if (!form.name.trim()) {
      app.snack("Name is required");
      return;
    }
    const body: Json = { name: form.name, metadata };
    if (form.email !== (u.email ?? "")) body.email = form.email;
    if (form.phone !== (u.phone ?? "")) body.phone = form.phone;
    void run(() => api.patch(`/api/admin/users/${userId}`, body), "User saved");
  };
  const props = (data.properties as Json[]) ?? [];
  const owned = ((data.memberships as Json[]) ?? []).filter((m) => m.role === "owner" && m.status === "active");
  return (
    <div className="col" id="admin-user-detail" style={{ gap: 12, padding: 22 }}>
      <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>{u.name || "Unnamed user"}</div>
      <div className="muted" style={{ fontSize: 13 }}>{`User #${u.id} · ${KIND_LABEL[data.kind] ?? data.kind} · joined ${day(u.created_at)}`}</div>

      <div className="card col" style={{ padding: 14, gap: 10 }}>
        <div style={{ fontWeight: 600 }}>Details</div>
        <TextField label="Name *" value={form.name} onChange={set("name")} dense />
        <TextField label="Email" value={form.email} onChange={set("email")} type="email" dense helper={u.email ? (u.email_verified ? "Verified" : "Not verified") : undefined} />
        <TextField label="Phone (e.g. +919876543210)" value={form.phone} onChange={set("phone")} dense helper={u.phone ? (u.phone_verified ? "Verified" : "Not verified") : undefined} />
        <TextField label="Admin notes (JSON)" value={form.metadata} onChange={set("metadata")} multiline rows={3} />
        <div className="muted" style={{ fontSize: 12.5 }}>Hosts sign in with a one-time code sent to this email or phone, so there&apos;s no password to change. Changing the email or phone changes where the code goes.</div>
        <Button id="admin-user-save" busy={busy} onClick={save}>
          Save details
        </Button>
      </div>

      <div className="card col" style={{ padding: 14, gap: 6 }} id="admin-user-properties">
        <div style={{ fontWeight: 600 }}>{`Properties (${props.length})`}</div>
        {props.length === 0 ? <div className="muted" style={{ fontSize: 13.5 }}>No properties.</div> : null}
        {props.map((p) => (
          <div key={p.id} className="row" style={{ gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
            <span className="grow" style={{ fontWeight: 600 }}>
              {p.title}
              <span className="muted" style={{ fontWeight: 400, fontSize: 12.5 }}>{` · ${[p.city, p.org_name].filter(Boolean).join(" · ")}`}</span>
            </span>
            <span className="muted" style={{ fontSize: 12.5 }}>{`${p.status === "activated" ? "Live" : "Draft"}${p.on_channels ? " · on channels" : ""}`}</span>
          </div>
        ))}
      </div>

      {owned.map((m) => (
        <div key={`sub-${m.org_id}`} className="card col" style={{ padding: 14, gap: 10 }}>
          <div style={{ fontWeight: 600 }}>{owned.length > 1 ? `Subscription · ${m.org_name}` : "Subscription"}</div>
          <SubscriptionControl api={api} orgId={m.org_id} onChanged={onChanged} embedded />
        </div>
      ))}

      <div className="card col" style={{ padding: 14, gap: 10 }}>
        <div style={{ fontWeight: 600 }}>Account</div>
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          <Switch id="admin-user-inactive" checked={!u.disabled} disabled={busy} onChange={(v) => run(() => api.patch(`/api/admin/users/${userId}`, { disabled: !v }), v ? "Account active again" : "Account made inactive and signed out")} />
          <span className="grow">{u.disabled ? `Inactive since ${day(u.disabled_at)}` : "Active"}</span>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Button kind="outline" small disabled={busy} onClick={() => run(() => api.post(`/api/admin/users/${userId}/sign-out`, {}), "Signed out everywhere")}>
            {`Sign out everywhere (${(data.sessions as Json[]).length})`}
          </Button>
          <Button
            kind="outline"
            small
            id="admin-user-clear-history"
            disabled={busy}
            onClick={async () => {
              if (await app.confirm({ title: "Remove this user's history?", message: "Their activity log and past sign-ins are deleted. Bookings and properties stay.", confirm: "Remove history", danger: true })) {
                void run(() => api.post(`/api/admin/users/${userId}/clear-history`, {}), "History removed");
              }
            }}
          >
            {`Remove history (${data.history_count ?? 0})`}
          </Button>
          <Button
            kind="text-danger"
            small
            id="admin-user-delete"
            disabled={busy}
            onClick={async () => {
              const msg = props.length
                ? `Their account is deleted and their ${props.length} propert${props.length === 1 ? "y is" : "ies are"} taken offline. This can't be undone.`
                : "Their account is deleted. This can't be undone.";
              if (await app.confirm({ title: `Delete ${u.name || "this user"}?`, message: msg, confirm: "Delete account", danger: true })) {
                void run(() => api.delete(`/api/admin/users/${userId}`), "Account deleted", close);
              }
            }}
          >
            Delete account
          </Button>
        </div>
      </div>

      <div>
        <div style={{ fontWeight: 600, margin: "6px 0" }}>Workspaces</div>
        {(data.memberships as Json[]).length === 0 ? <div className="muted">None</div> : null}
        {(data.memberships as Json[]).map((m) => (
          <div key={`${m.org_id}`} className="row" style={{ gap: 8, padding: "5px 0", borderBottom: "1px solid var(--border)" }}>
            <span className="grow">{m.org_name}</span>
            <span className="muted">{`${m.role}${m.status !== "active" ? ` (${m.status})` : ""}`}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { host: "Host (owner)", manager: "Team · Manager", staff: "Team · Staff", read_only: "Team · Read-only", guest: "Guest (no workspace)" };

function Users({ api }: { api: ApiClient }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const qs = new URLSearchParams({ ...(query ? { q: query } : {}), ...(kind ? { kind } : {}), ...(status ? { status } : {}) }).toString();
  const { data, error, load } = useLoad(() => api.get(`/api/admin/users${qs ? `?${qs}` : ""}`), [api, qs]);
  const open = (id: number) => app.openSide((close) => <UserEditor api={api} userId={id} onChanged={load} close={() => close()} />, { width: 540 });
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ width: 320, maxWidth: "100%" }}>
          <TextField
            label="Search users (name, email, phone)"
            value={q}
            onChange={setQ}
            onSubmit={() => setQuery(q.trim())}
            suffix={q ? <IconButton icon="close" small title="Clear search" onClick={() => { setQ(""); setQuery(""); }} /> : undefined}
            dense
          />
        </div>
        <div style={{ width: 220 }} id="admin-user-kind">
          <SelectField label="Kind of user" dense value={kind} options={[{ value: "", label: "All users" }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))]} onChange={setKind} />
        </div>
        <div style={{ width: 160 }}>
          <SelectField label="Status" dense value={status} options={[{ value: "", label: "Any status" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} onChange={setStatus} />
        </div>
        <IconButton icon="refresh" title="Refresh users" onClick={load} />
      </div>
      {error ? <ErrorBox message={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? <Empty icon="person" title="No users found" /> : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="cm-table" id="admin-users">
            <thead>
              <tr>
                <th>Name</th>
                <th>Kind</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Status</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {(data.items as Json[]).map((u) => (
                <tr key={u.id} style={{ cursor: "pointer" }} onClick={() => open(u.id)}>
                  <td style={{ fontWeight: 600 }}>{u.name || "—"}</td>
                  <td>{u.kind_label ?? KIND_LABEL[u.kind] ?? "—"}</td>
                  <td>{u.email ?? "—"}</td>
                  <td>{u.phone ?? "—"}</td>
                  <td style={{ color: u.disabled ? "var(--danger)" : undefined }}>{u.disabled ? "Inactive" : "Active"}</td>
                  <td className="muted">{day(u.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Channel pricing: one control per Channex billing track ──────────────────
// Channex bills Bleiben $7 per hotel-type property and $0.50 per vacation-rental
// unit, so hosts pay a price per hotel property and a price per rental unit.
const CHANNEL_FIELDS = ["channel_hotel_price_month", "channel_unit_price_month", "yearly_discount_percent", "channex_hotel_cost_usd", "channex_unit_cost_usd", "channex_platform_fee_usd", "usd_inr", "new_host_trial_days"] as const;

function TrackPriceCard(props: {
  id: string;
  title: string;
  sub: string;
  price: string;
  cost: string;
  priceLabel: string;
  per: string;
  costInr: number;
  yearly: number;
  onPrice: (v: string) => void;
  onCost: (v: string) => void;
}) {
  const price = Number(props.price || 0);
  const margin = Math.round((price - props.costInr) * 100) / 100;
  return (
    <div className="card col" id={props.id} style={{ padding: 16, gap: 10, flex: "1 1 320px", borderColor: "var(--line)" }}>
      <div style={{ fontWeight: 600, fontSize: 15.5 }}>{props.title}</div>
      <div className="muted" style={{ fontSize: 12.5 }}>{props.sub}</div>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <div style={{ width: 240 }}>
          <TextField id={`${props.id}-price`} label={props.priceLabel} value={props.price} onChange={props.onPrice} inputMode="decimal" dense />
        </div>
        <div style={{ width: 160 }}>
          <TextField id={`${props.id}-cost`} label="Channex cost ($)" value={props.cost} onChange={props.onCost} inputMode="decimal" dense />
        </div>
      </div>
      <div className="row" style={{ gap: 18, flexWrap: "wrap", fontSize: 13 }}>
        <span>{`Yearly: ${money(props.yearly)} ${props.per.replace("/ month", "/ year")}`}</span>
        <span className="muted">{`Channex cost ≈ ${money(Math.round(props.costInr * 100) / 100)} ${props.per}`}</span>
        <span style={{ fontWeight: 600, color: margin < 0 ? "var(--danger)" : "var(--success)" }}>{`Margin ${money(margin)} ${props.per}`}</span>
      </div>
    </div>
  );
}

function ChannelPricing({ api }: { api: ApiClient }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get("/api/admin/pricing"), [api]);
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm(Object.fromEntries(CHANNEL_FIELDS.map((k) => [k, String(data[k] ?? "")])));
  }, [data]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data || !form) return <Loading />;
  const set = (k: string) => (v: string) => setForm({ ...form, [k]: v.replace(/[^\d.]/g, "") });
  const n = (k: string) => Number(form[k] || 0);
  const pct = Math.min(90, n("yearly_discount_percent"));
  const yearly = (m: number) => Math.round(m * 12 * (1 - pct / 100));
  const hotelCost = n("channex_hotel_cost_usd") * n("usd_inr");
  const unitCost = n("channex_unit_cost_usd") * n("usd_inr");
  const breakEven = unitCost > 0 ? Math.ceil(hotelCost / unitCost) : 0;
  const valid = n("usd_inr") >= 1 && n("yearly_discount_percent") <= 90 && n("new_host_trial_days") <= 365 && CHANNEL_FIELDS.every((k) => form[k] !== "" && Number.isFinite(Number(form[k])));
  const cost = (data.channex_cost ?? {}) as Json;
  const save = async () => {
    setBusy(true);
    try {
      await api.put("/api/admin/pricing", Object.fromEntries(CHANNEL_FIELDS.map((k) => [k, n(k)])));
      app.snack("Subscription pricing saved — applies to new purchases and renewals");
      await load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (
    <div className="card col" id="admin-channel-pricing" style={{ padding: 20, gap: 12 }}>
      <div style={{ fontWeight: 600, fontSize: 17 }}>Subscription pricing</div>
      <div className="muted" style={{ fontSize: 13.5 }}>
        {`Hosts subscribe by paying for every property they list, on the property's track. Hotels, B&Bs, lodges and resorts are priced per property; homes, villas, apartments and cottages per unit. Until they pay, only Properties and Billing are open. Channex costs Bleiben the same on both tracks at ${breakEven || "—"} units. Hosts pay these prices as shown (no GST is added); yearly billing gets the discount below (${pct}%).`}
      </div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "stretch" }}>
        <TrackPriceCard
          id="admin-price-hotel"
          title="Hotel · per property"
          sub="One price per listed hotel-type property, whatever its number of rooms."
          price={form.channel_hotel_price_month}
          cost={form.channex_hotel_cost_usd}
          priceLabel="Price per property / month (₹)"
          per="/ property / month"
          costInr={hotelCost}
          yearly={yearly(n("channel_hotel_price_month"))}
          onPrice={set("channel_hotel_price_month")}
          onCost={set("channex_hotel_cost_usd")}
        />
        <TrackPriceCard
          id="admin-price-rental"
          title="Vacation rental · per unit"
          sub="One price per listed unit of a home, villa, apartment or cottage."
          price={form.channel_unit_price_month}
          cost={form.channex_unit_cost_usd}
          priceLabel="Price per unit / month (₹)"
          per="/ unit / month"
          costInr={unitCost}
          yearly={yearly(n("channel_unit_price_month"))}
          onPrice={set("channel_unit_price_month")}
          onCost={set("channex_unit_cost_usd")}
        />
      </div>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <div style={{ width: 170 }}>
          <TextField id="admin-price-pct" label="Yearly discount (%)" value={form.yearly_discount_percent} onChange={set("yearly_discount_percent")} inputMode="decimal" dense helper="0–90" />
        </div>
        <div style={{ width: 230 }}>
          <TextField id="admin-new-host-trial" label="Free trial for new hosts (days)" value={form.new_host_trial_days} onChange={set("new_host_trial_days")} inputMode="numeric" dense helper="0 = pay first. Give one host a trial from Users." />
        </div>
        <div style={{ width: 210 }}>
          <TextField id="admin-channex-fee" label="Channex platform fee ($ / month)" value={form.channex_platform_fee_usd} onChange={set("channex_platform_fee_usd")} inputMode="decimal" dense />
        </div>
        <div style={{ width: 150 }}>
          <TextField id="admin-usd-inr" label="₹ per $1" value={form.usd_inr} onChange={set("usd_inr")} inputMode="decimal" dense />
        </div>
      </div>
      <div id="admin-channex-cost" className="row" style={{ gap: 24, flexWrap: "wrap", padding: 14, background: "var(--mist, #f1f3ec)", borderRadius: 12, fontSize: 13.5 }}>
        <div>
          <div className="muted" style={{ fontSize: 12.5 }}>Hotel track on channels</div>
          <div style={{ fontWeight: 700 }}>{plural(Number(cost.hotel?.properties ?? 0), "property", "properties")}</div>
          <div className="muted">{`Cost ${money(cost.hotel?.cost_inr_month ?? 0)} · earns ${money(cost.hotel?.revenue_inr_month ?? 0)}`}</div>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12.5 }}>Vacation-rental track on channels</div>
          <div style={{ fontWeight: 700 }}>{`${plural(Number(cost.vacation_rental?.units ?? 0), "unit", "units")} in ${plural(Number(cost.vacation_rental?.properties ?? 0), "property", "properties")}`}</div>
          <div className="muted">{`Cost ${money(cost.vacation_rental?.cost_inr_month ?? 0)} · earns ${money(cost.vacation_rental?.revenue_inr_month ?? 0)}`}</div>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12.5 }}>Expected Channex bill / month</div>
          <div style={{ fontWeight: 700 }}>{`$${cost.channex_usd_month ?? 0} ≈ ${money(cost.channex_inr_month ?? 0)}`}</div>
          <div className="muted">{`incl. platform fee ${money(cost.platform_fee_inr_month ?? 0)}`}</div>
        </div>
        <div>
          <div className="muted" style={{ fontSize: 12.5 }}>Channel margin / month</div>
          <div style={{ fontWeight: 700, color: Number(cost.margin_inr_month ?? 0) < 0 ? "var(--danger)" : "var(--success)" }}>{money(cost.margin_inr_month ?? 0)}</div>
          {cost.track_mismatches ? <div style={{ color: "var(--danger)" }}>{`${plural(Number(cost.track_mismatches), "property", "properties")} billed on a different track by Channex`}</div> : null}
        </div>
      </div>
      <div className="muted" style={{ fontSize: 12 }}>The totals use the saved prices; save to update them.</div>
      <div>
        <Button id="admin-channel-pricing-save" busy={busy} disabled={!valid} onClick={save}>
          Save subscription pricing
        </Button>
      </div>
    </div>
  );
}

function Subscriptions({ api }: { api: ApiClient }) {
  return (
    <div className="col" style={{ gap: 18 }}>
      <ChannelPricing api={api} />
      <div style={{ fontWeight: 600, fontSize: 17 }}>Hosts</div>
      <Hosts api={api} />
    </div>
  );
}

// ── Shell ───────────────────────────────────────────────────────────────────
const SECTIONS = [
  { key: "users", label: "Users", icon: "group" },
  { key: "subscription", label: "Subscription", icon: "credit_card" },
] as const;

export function AdminScreen() {
  const auth = useAuth();
  const { api } = useApp();
  const [section, setSection] = useState<(typeof SECTIONS)[number]["key"]>("users");
  const [state, setState] = useState<"checking" | "ok" | "denied">("checking");
  const [stats, setStats] = useState<Json | null>(null);

  useEffect(() => {
    if (!auth.ready || !auth.isSignedIn) return;
    let live = true;
    api
      .get("/api/admin/stats")
      .then((s) => {
        if (!live) return;
        setStats(s);
        setState("ok");
      })
      .catch(() => live && setState("denied"));
    return () => {
      live = false;
    };
  }, [api, auth.ready, auth.isSignedIn, auth.version]);

  if (!auth.ready) return <div className="center" style={{ minHeight: "100vh" }}><Spinner /></div>;
  if (!auth.isSignedIn) return <AdminPasswordLogin />;
  if (state === "checking") return <div className="center" style={{ minHeight: "100vh" }}><Spinner /></div>;
  if (state === "denied") {
    return (
      <div className="center" style={{ minHeight: "100vh", padding: 20 }}>
        <Empty
          icon="lock"
          title="Admins only"
          subtitle={`${auth.email ?? "This account"} isn't a Bleiben admin.`}
          action={<Button kind="outline" onClick={() => auth.logout()}>Sign out</Button>}
        />
      </div>
    );
  }
  const subs = (stats?.subscriptions ?? {}) as Record<string, number>;
  const current = SECTIONS.find((s) => s.key === section)!;
  return (
    // The shell is exactly one screen tall and only <main> scrolls, so the
    // sidebar always fills the full height (sticky doesn't work here because
    // html/body set overflow-x: hidden).
    <div className="row" style={{ height: "100dvh", alignItems: "stretch", overflow: "hidden" }}>
      <nav className="sidebar" aria-label="Admin navigation" style={{ height: "100%" }}>
        <div className="side-brand" style={{ cursor: "default" }}>
          <BleibenWordmark dark />
        </div>
        <div className="eyebrow" style={{ marginTop: 18 }}>Admin</div>
        {SECTIONS.map((s) => (
          <button key={s.key} id={`admin-nav-${s.key}`} className={`side-item${section === s.key ? " active" : ""}`} onClick={() => setSection(s.key)}>
            <Icon name={s.icon} size={20} />
            <span className="side-label">{s.label}</span>
          </button>
        ))}
        <div className="grow" />
        <div style={{ color: "rgba(255,255,255,.7)", fontSize: 12.5, padding: "0 8px 6px", overflow: "hidden", textOverflow: "ellipsis" }}>{auth.email}</div>
        <button className="side-item" onClick={() => auth.logout()}>
          <Icon name="logout" size={20} />
          <span className="side-label">Sign out</span>
        </button>
      </nav>
      <main className="grow" id="admin-main" style={{ padding: "24px 32px", minWidth: 0, height: "100%", overflowY: "auto" }}>
        <div style={{ fontFamily: "var(--font-display)", fontSize: 28, fontWeight: 600 }}>{current.label}</div>
        <div className="row muted" id="admin-stats" style={{ gap: 18, margin: "4px 0 16px", flexWrap: "wrap", fontSize: 14 }}>
          <span>{`${stats?.hosts ?? 0} hosts`}</span>
          <span>{`${stats?.users ?? 0} users`}</span>
          {Object.entries(subs).map(([k, v]) => (
            <span key={k}>{`${v} ${STATUS_LABEL[k]?.toLowerCase() ?? k}`}</span>
          ))}
        </div>
        {section === "users" ? <Users api={api} /> : <Subscriptions api={api} />}
      </main>
    </div>
  );
}
