"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

import { useApp, useAuth } from "@/components/app-provider";
import { BleibenMark } from "@/components/brand";
import { Button, Empty, ErrorBox, IconButton, Loading, SelectField, Spinner, Switch, Tabs, TextField } from "@/components/ui";
import { type Json, ApiClient, errorText } from "@/lib/api";
import type { CodeSent } from "@/lib/auth";

/**
 * Platform admin (Bleiben staff): hosts and their subscriptions, every user's
 * details, and the plan price. Admins sign in with the normal OTP login;
 * access comes from PLATFORM_ADMIN_EMAILS on the server.
 */

const STATUS_LABEL: Record<string, string> = { trialing: "Trial", active: "Active", cancelling: "Cancelling", grace: "Grace (read-only)", expired: "Expired" };
const STATUS_TONE: Record<string, string> = { trialing: "var(--forest)", active: "var(--success, #2f8f6b)", cancelling: "var(--warning-ink)", grace: "var(--warning-ink)", expired: "var(--danger)" };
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
function AdminPasswordLogin({ onUseCode }: { onUseCode: () => void }) {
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
    <AdminAuthCard subtitle="Sign in with your admin email and password." switchLabel="Sign in with an email code instead" onSwitch={onUseCode}>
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
function AdminAuthCard({ subtitle, children, switchLabel, onSwitch }: { subtitle: string; children: React.ReactNode; switchLabel: string; onSwitch: () => void }) {
  return (
    <div className="center" style={{ minHeight: "100vh", padding: 16 }}>
      <div className="col" style={{ width: "100%", maxWidth: 360, gap: 12, padding: "26px 22px 14px", background: "#fff", border: "1px solid var(--border)", borderRadius: 18, boxShadow: "var(--elev-1)" }}>
        <div className="col" style={{ alignItems: "center", gap: 8, marginBottom: 4 }}>
          <BleibenMark size={48} />
          <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>Bleiben admin</div>
          <div className="muted" style={{ fontSize: 13.5, textAlign: "center" }}>{subtitle}</div>
        </div>
        {children}
        <div style={{ borderTop: "1px solid var(--border)", marginTop: 4, paddingTop: 8, textAlign: "center" }}>
          <Button kind="text" small onClick={onSwitch}>
            {switchLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function AdminLogin({ onUsePassword }: { onUsePassword: () => void }) {
  const auth = useAuth();
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  useEffect(() => {
    auth.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startCountdown = (seconds: number) => {
    if (timer.current) clearInterval(timer.current);
    setResendIn(seconds);
    timer.current = setInterval(() => {
      setResendIn((s) => {
        const n = Math.max(0, s - 1);
        if (n === 0 && timer.current) clearInterval(timer.current);
        return n;
      });
    }, 1000);
  };

  const send = async () => {
    const email = identifier.trim();
    if (!email) {
      setFieldError("Email is required");
      return;
    }
    if (!emailRe.test(email)) {
      setFieldError("Enter a valid email");
      return;
    }
    setFieldError(null);
    const r = await auth.requestLoginOtp({ identifier: email });
    if (!r) return;
    setSent(r);
    setCode("");
    startCountdown(r.resendIn);
  };

  const verify = async (otp = code.trim()) => {
    if (otp.length !== 6) {
      setFieldError("Enter the 6-digit code");
      return;
    }
    setFieldError(null);
    await auth.verifyLoginOtp({ identifier: identifier.trim(), code: otp });
  };

  const changeEmail = () => {
    if (timer.current) clearInterval(timer.current);
    auth.clearError();
    setSent(null);
    setCode("");
    setFieldError(null);
    setResendIn(0);
  };

  return (
    <AdminAuthCard
      subtitle={sent ? `Enter the 6-digit code sent to ${sent.sentTo}.` : "Sign in with your admin email. We'll send a one-time code."}
      switchLabel="Sign in with email and password instead"
      onSwitch={() => {
        if (timer.current) clearInterval(timer.current);
        auth.clearError();
        onUsePassword();
      }}
    >
        {sent?.devCode ? (
          <div style={{ padding: 10, background: "rgba(188,116,87,.1)", borderRadius: 10, fontSize: 12.5, color: "var(--clay)", textAlign: "center" }}>
            Development mode — no mail server yet. Your OTP is {sent.devCode}.
          </div>
        ) : null}
        <TextField
          id="admin-email"
          label="Email"
          type="email"
          autoComplete="email"
          dense
          value={identifier}
          onChange={(v) => {
            setIdentifier(v);
            if (fieldError) setFieldError(null);
            if (auth.error) auth.clearError();
          }}
          onSubmit={send}
          disabled={sent != null || auth.busy}
          error={!sent ? fieldError : null}
          autoFocus={!sent}
        />
        {sent ? (
          <TextField
            id="admin-code"
            label="6-digit code"
            dense
            value={code}
            filter={(v) => v.replace(/\D/g, "").slice(0, 6)}
            onChange={(v) => {
              setCode(v);
              if (fieldError) setFieldError(null);
              if (auth.error) auth.clearError();
              if (v.length === 6) void verify(v);
            }}
            onSubmit={() => verify()}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            error={fieldError}
            autoFocus
          />
        ) : null}
        {auth.error ? <div style={{ color: "var(--danger)", fontSize: 13, textAlign: "center" }}>{auth.error}</div> : null}
        <Button id="admin-continue" block busy={auth.busy} onClick={sent ? () => verify() : send}>
          {sent ? "Verify and sign in" : "Send code"}
        </Button>
        {sent ? (
          <div className="row" style={{ justifyContent: "space-between", marginTop: 2 }}>
            <Button kind="text" small disabled={auth.busy} onClick={changeEmail}>
              Change email
            </Button>
            <Button kind="text" small disabled={auth.busy || resendIn > 0} onClick={send}>
              {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
            </Button>
          </div>
        ) : null}
    </AdminAuthCard>
  );
}

// ── Hosts ───────────────────────────────────────────────────────────────────
function SubscriptionControl({ api, orgId, onChanged }: { api: ApiClient; orgId: number; onChanged: () => void }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get(`/api/admin/hosts/${orgId}`), [api, orgId]);
  const [form, setForm] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data) return;
    const s = data.subscription;
    setForm({ plan: s.plan ?? "", interval: s.interval ?? "month", units: String(s.units ?? 0), channel_units: String(s.channel_units ?? 0), trial_ends_at: s.trial_ends_at ?? "", current_period_end: s.current_period_end ?? "", extend: "30" });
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
  const save = () => {
    const body: Json = { units: Number(form.units), channel_units: Number(form.channel_units) };
    if ((form.plan || null) !== s.plan) body.plan = form.plan || null;
    if (form.plan) body.interval = form.interval;
    if (form.plan && form.current_period_end && form.current_period_end !== s.current_period_end) body.current_period_end = form.current_period_end;
    if (!form.plan && form.trial_ends_at && form.trial_ends_at !== s.trial_ends_at) body.trial_ends_at = form.trial_ends_at;
    void send(body, "Subscription updated");
  };
  return (
    <div className="col" id="admin-host-detail" style={{ gap: 14, padding: 22 }}>
      <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>{data.org.name}</div>
      <div className="row" style={{ gap: 10 }}>
        <span>{s.plan_name}</span>
        <StatusPill status={s.status} />
        <span className="muted">{s.status_ends ? `until ${day(s.status_ends)}` : ""}</span>
      </div>
      <div className="muted" style={{ fontSize: 13.5 }}>
        {`${s.usage.properties} properties · ${s.usage.units} units · ${s.usage.channel_units} on channels`}
      </div>

      <div className="card" style={{ padding: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 10 }}>Subscription</div>
        <div className="col" style={{ gap: 10 }}>
          <SelectField label="Plan" value={form.plan} options={[{ value: "", label: "Free trial (no plan)" }, { value: "standard", label: "Bleiben (monthly / yearly)" }]} onChange={set("plan")} />
          {form.plan ? (
            <SelectField label="Billing" value={form.interval} options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]} onChange={set("interval")} />
          ) : null}
          <div className="row" style={{ gap: 10 }}>
            <TextField label="Units" value={form.units} onChange={set("units")} inputMode="numeric" />
            <TextField label="Channel units" value={form.channel_units} onChange={set("channel_units")} inputMode="numeric" />
          </div>
          {form.plan ? (
            <TextField label="Paid until (YYYY-MM-DD)" value={form.current_period_end} onChange={set("current_period_end")} />
          ) : (
            <TextField label="Trial ends (YYYY-MM-DD)" value={form.trial_ends_at} onChange={set("trial_ends_at")} />
          )}
          <Button id="admin-sub-save" busy={busy} onClick={save}>
            Save subscription
          </Button>
        </div>
      </div>

      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ width: 110 }}>
          <TextField label="Days" value={form.extend} onChange={set("extend")} inputMode="numeric" dense />
        </div>
        <Button kind="outline" disabled={busy} onClick={() => send({ extend_days: Number(form.extend) }, `Extended by ${form.extend} day(s)`)}>
          {s.plan ? "Extend paid period" : "Extend trial"}
        </Button>
        {s.plan && s.status === "active" ? (
          <Button kind="text" disabled={busy} onClick={() => send({ cancel_at_period_end: true }, "Set to cancel at period end")}>
            Cancel at period end
          </Button>
        ) : null}
        {s.cancel_at_period_end && s.status === "cancelling" ? (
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

      <div>
        <div style={{ fontWeight: 600, margin: "6px 0" }}>Team</div>
        {(data.members as Json[]).map((m) => (
          <div key={m.membership_id} className="row" style={{ gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
            <span className="grow">{`${m.user.name || "—"} · ${m.user.email ?? m.user.phone ?? ""}`}</span>
            <span className="muted">{m.role}</span>
          </div>
        ))}
      </div>
      <div>
        <div style={{ fontWeight: 600, margin: "6px 0" }}>History</div>
        {(s.history as Json[]).map((h, i) => (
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
function UserEditor({ api, userId, onChanged }: { api: ApiClient; userId: number; onChanged: () => void }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get(`/api/admin/users/${userId}`), [api, userId]);
  const [form, setForm] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data) return;
    const u = data.user;
    setForm({ name: u.name ?? "", email: u.email ?? "", phone: u.phone ?? "", metadata: JSON.stringify(u.metadata ?? {}, null, 2), profile: JSON.stringify(u.profile ?? {}, null, 2) });
  }, [data]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data || !form) return <Loading />;
  const u = data.user;
  const set = (k: string) => (v: string) => setForm({ ...form, [k]: v });
  const patch = async (body: Json, done: string) => {
    setBusy(true);
    try {
      await api.patch(`/api/admin/users/${userId}`, body);
      app.snack(done);
      await load();
      onChanged();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    let metadata: Json;
    let profile: Json;
    try {
      metadata = JSON.parse(form.metadata || "{}");
      profile = JSON.parse(form.profile || "{ }");
    } catch {
      app.snack("Metadata and profile must be valid JSON");
      return;
    }
    const body: Json = { name: form.name, metadata, profile };
    if (form.email !== (u.email ?? "")) body.email = form.email;
    if (form.phone !== (u.phone ?? "")) body.phone = form.phone;
    void patch(body, "User saved");
  };
  return (
    <div className="col" id="admin-user-detail" style={{ gap: 12, padding: 22 }}>
      <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 600 }}>{u.name || "Unnamed user"}</div>
      <div className="muted" style={{ fontSize: 13 }}>{`User #${u.id} · joined ${day(u.created_at)}${u.is_platform_admin ? " · platform admin" : ""}`}</div>
      <div className="muted" style={{ fontSize: 13 }}>Sign-in is by one-time code to email or phone, so there&apos;s no password to view or reset. Changing the email or phone changes where codes go.</div>
      <TextField label="Name" value={form.name} onChange={set("name")} />
      <TextField label="Email" value={form.email} onChange={set("email")} type="email" helper={u.email ? (u.email_verified ? "Verified" : "Not verified") : undefined} />
      <TextField label="Phone (with country code, e.g. +919876543210)" value={form.phone} onChange={set("phone")} helper={u.phone ? (u.phone_verified ? "Verified" : "Not verified") : undefined} />
      <TextField label="Profile (JSON)" value={form.profile} onChange={set("profile")} multiline rows={4} />
      <TextField label="Admin notes / metadata (JSON)" value={form.metadata} onChange={set("metadata")} multiline rows={4} />
      <Button id="admin-user-save" busy={busy} onClick={save}>
        Save user
      </Button>
      <div className="row" style={{ gap: 10, alignItems: "center" }}>
        <Switch id="admin-user-disabled" checked={u.disabled} disabled={busy} onChange={(v) => patch({ disabled: v }, v ? "User disabled and signed out" : "User enabled")} />
        <span>{u.disabled ? `Disabled ${day(u.disabled_at)}` : "Account enabled"}</span>
        <div className="grow" />
        <Button
          kind="text"
          disabled={busy}
          onClick={async () => {
            try {
              const r = await api.post(`/api/admin/users/${userId}/sign-out`, {});
              app.snack(`Signed out of ${r.signed_out} device(s)`);
              await load();
            } catch (e) {
              app.snack(errorText(e));
            }
          }}
        >
          {`Sign out everywhere (${(data.sessions as Json[]).length})`}
        </Button>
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

function Users({ api }: { api: ApiClient }) {
  const app = useApp();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error, load } = useLoad(() => api.get(`/api/admin/users${query ? `?q=${encodeURIComponent(query)}` : ""}`), [api, query]);
  const open = (id: number) => app.openSide(() => <UserEditor api={api} userId={id} onChanged={load} />, { width: 520 });
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <div style={{ width: 360, maxWidth: "100%" }}>
          <TextField
            label="Search users (name, email, phone)"
            value={q}
            onChange={setQ}
            onSubmit={() => setQuery(q.trim())}
            suffix={q ? <IconButton icon="close" small title="Clear search" onClick={() => { setQ(""); setQuery(""); }} /> : undefined}
            dense
          />
        </div>
        <IconButton icon="refresh" title="Refresh users" onClick={load} />
      </div>
      {error ? <ErrorBox message={error} onRetry={load} /> : !data ? <Loading /> : data.items.length === 0 ? <Empty icon="person" title="No users found" /> : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="cm-table" id="admin-users">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Workspaces</th>
                <th>Status</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {(data.items as Json[]).map((u) => (
                <tr key={u.id} style={{ cursor: "pointer" }} onClick={() => open(u.id)}>
                  <td style={{ fontWeight: 600 }}>{u.name || "—"}</td>
                  <td>{u.email ?? "—"}</td>
                  <td>{u.phone ?? "—"}</td>
                  <td>{u.orgs}</td>
                  <td style={{ color: u.disabled ? "var(--danger)" : undefined }}>{u.disabled ? "Disabled" : u.is_platform_admin ? "Admin" : "Active"}</td>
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

// ── Pricing ─────────────────────────────────────────────────────────────────
function Pricing({ api }: { api: ApiClient }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get("/api/admin/pricing"), [api]);
  const [form, setForm] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm({ unit: String(data.unit_price_month), channel: String(data.channel_unit_price_month), pct: String(data.yearly_discount_percent) });
  }, [data]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data || !form) return <Loading />;
  const set = (k: string) => (v: string) => setForm({ ...form, [k]: v });
  const year = (m: number) => Math.round(m * 12 * (1 - Number(form.pct || 0) / 100));
  const save = async () => {
    setBusy(true);
    try {
      await api.put("/api/admin/pricing", { unit_price_month: Number(form.unit), channel_unit_price_month: Number(form.channel), yearly_discount_percent: Number(form.pct) });
      app.snack("Pricing saved — applies to new purchases and renewals");
      await load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card col" id="admin-pricing" style={{ maxWidth: 520, padding: 20, gap: 12 }}>
      <div style={{ fontWeight: 600, fontSize: 17 }}>One plan, billed monthly or yearly</div>
      <div className="muted" style={{ fontSize: 13.5 }}>Hosts pay per unit each month. Yearly billing is 12 months minus the discount below. Prices exclude GST.</div>
      <TextField label="Monthly price per unit (₹)" value={form.unit} onChange={set("unit")} inputMode="decimal" />
      <TextField label="Monthly price per channel unit (₹)" value={form.channel} onChange={set("channel")} inputMode="decimal" />
      <TextField label="Yearly discount (%)" value={form.pct} onChange={set("pct")} inputMode="decimal" helper="0–90" />
      <div id="admin-pricing-preview" style={{ fontSize: 14 }}>
        {`Yearly: ${money(year(Number(form.unit)))} per unit (instead of ${money(Number(form.unit) * 12)}) · ${money(year(Number(form.channel)))} per channel unit`}
      </div>
      <Button id="admin-pricing-save" busy={busy} onClick={save}>
        Save pricing
      </Button>
    </div>
  );
}

// ── Shell ───────────────────────────────────────────────────────────────────
export function AdminScreen() {
  const auth = useAuth();
  const { api } = useApp();
  const [tab, setTab] = useState(0);
  const [useCode, setUseCode] = useState(false);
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
  if (!auth.isSignedIn) return useCode ? <AdminLogin onUsePassword={() => setUseCode(false)} /> : <AdminPasswordLogin onUseCode={() => setUseCode(true)} />;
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
  return (
    <div style={{ padding: "24px 32px", maxWidth: 1200, margin: "0 auto" }}>
      <div className="row" style={{ gap: 12, alignItems: "baseline" }}>
        <div className="grow" style={{ fontFamily: "var(--font-display)", fontSize: 30, fontWeight: 600 }}>Bleiben admin</div>
        <span className="muted">{auth.email}</span>
        <Button kind="text" onClick={() => auth.logout()}>Sign out</Button>
      </div>
      <div className="row muted" id="admin-stats" style={{ gap: 18, margin: "6px 0 14px", flexWrap: "wrap", fontSize: 14 }}>
        <span>{`${stats?.hosts ?? 0} hosts`}</span>
        <span>{`${stats?.users ?? 0} users`}</span>
        {Object.entries(subs).map(([k, v]) => (
          <span key={k}>{`${v} ${STATUS_LABEL[k]?.toLowerCase() ?? k}`}</span>
        ))}
      </div>
      <Tabs tabs={["Hosts & subscriptions", "Users", "Pricing"]} index={tab} onChange={setTab} />
      <div style={{ height: 16 }} />
      {tab === 0 ? <Hosts api={api} /> : tab === 1 ? <Users api={api} /> : <Pricing api={api} />}
    </div>
  );
}
