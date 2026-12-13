"use client";

import React, { ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { AccountMenuButton, BleibenWordmark, runAccountAction, showAccountSheet } from "@/components/brand";
import { openWizardRoute } from "../stays/wizard-route";
import { pickDate } from "@/components/date-picker";
import { Button, Icon, Loading, SelectField, SwitchTile, TextField, useWidth } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { accountField, AuthController, CodeSent, codeSentFromJson, ORG_ROLES, roleLabel } from "@/lib/auth";
import { mediaUrl } from "@/lib/config";
import { fileToBase64 } from "@/lib/geo";
import { filters } from "@/lib/inputRules";
import { TeamPanel } from "../team/team-panel";
import { BankTaxInfoSection } from "./bank-tax-info";

type App = ReturnType<typeof useApp>;
const SECTIONS = ["personal", "verification", "bank", "team"] as const;
type Section = (typeof SECTIONS)[number];

/** Account settings actions (`/api/account`); every change refreshes the user everywhere. Returns an error message or null. */
async function userCall(auth: AuthController, call: () => Promise<Json>): Promise<string | null> {
  try {
    auth.applyUser(await call());
    return null;
  } catch (e) {
    if (e instanceof ApiException) return e.message;
    throw e;
  }
}

const initialOf = (name: string) => (name.trim() ? name.trim()[0].toUpperCase() : null);

/** Account settings (profile info and verification) plus Team & roles for the user's organisation. */
export function AccountSettingsScreen() {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const wide = useWidth() >= 900;
  const topWide = useWidth() >= 600;
  // /account?section=bank opens a section directly (Settings → Payments links here).
  const [section, setSection] = useState<Section>(() => {
    const want = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("section");
    return (SECTIONS as readonly string[]).includes(want ?? "") ? (want as Section) : "personal";
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (auth.ready && !auth.isSignedIn) router.replace("/");
    // Accounts without an organisation get one, so Team & roles always has somewhere to live.
    if (auth.ready && auth.isSignedIn && auth.memberships.length === 0) auth.ensureOrganization();
  }, [auth, auth.ready, auth.version, router]);

  if (!auth.ready || !auth.isSignedIn) return <Loading style={{ height: "100vh" }} />;

  const openMenu = async () => {
    const action = await showAccountSheet(app, { signedIn: true, displayName: auth.displayName });
    if (action === "accountSettings") return; // already here
    runAccountAction(action, { app, router, signedIn: true, logout: () => auth.logout(), openWizard: () => openWizardRoute(router, undefined, "/account") });
  };

  const m = auth.activeMembership;
  const item = (s: Section, icon: string, label: string, badge?: ReactNode) => (
    <button key={s} className="row" onClick={() => setSection(s)} style={{ width: "100%", padding: "18px 20px", gap: 18, background: s === section ? "var(--sage)" : "transparent", border: "none", borderTop: "1px solid var(--border)", cursor: "pointer", textAlign: "left" }}>
      <Icon name={icon} size={24} />
      <span className="grow" style={{ fontSize: 16.5 }}>
        {label}
      </span>
      {badge}
    </button>
  );
  const sidebar = (
    <div style={{ border: "1px solid var(--border)", borderRadius: "var(--r-card)", overflow: "hidden" }}>
      <button className="row" onClick={() => router.back()} style={{ width: "100%", padding: "18px 20px 18px 12px", gap: 8, background: "none", border: "none", cursor: "pointer" }}>
        <Icon name="chevron_left" size={26} />
        <span className="ellipsis" style={{ fontSize: 17, fontWeight: 500 }}>
          Account Settings
        </span>
      </button>
      {item("personal", "person", "Personal info")}
      {item("verification", "assignment_ind", "Account Verifications", <StatusBadge verified={auth.account.emailVerified && auth.account.phoneVerified} />)}
      {m ? item("bank", "account_balance", "Bank Account and Tax Info") : null}
      {m ? item("team", "groups_2", "Team & roles") : null}
    </div>
  );
  const content = (
    <div style={{ padding: topWide ? 26 : 18, border: "1px solid var(--border)", borderRadius: "var(--r-card)" }}>
      {section === "personal" ? (
        <PersonalInfo auth={auth} saving={saving} setSaving={setSaving} />
      ) : section === "verification" ? (
        <Verification auth={auth} />
      ) : section === "bank" ? (
        m == null ? <Loading /> : <BankTaxInfoSection key={`bank-${m.orgId}`} />
      ) : m == null ? (
        <Loading />
      ) : (
        <TeamAndRoles auth={auth} />
      )}
    </div>
  );
  return (
    <div className="col" style={{ minHeight: "100vh", background: "var(--canvas)" }}>
      <div className="row" style={{ height: 72, background: "#fff", padding: `0 ${topWide ? 48 : 16}px`, borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
        <button onClick={() => router.back()} style={{ background: "none", border: "none", padding: "6px 0", cursor: "pointer" }}>
          <BleibenWordmark />
        </button>
        <span className="grow" />
        {/* Placeholder for now, like the rest of the menu. */}
        {topWide ? <span style={{ fontSize: 15, fontWeight: 500, marginRight: 24 }}>List Your Property</span> : null}
        <AccountMenuButton onPressed={openMenu} initial={initialOf(auth.displayName)} />
      </div>
      <div style={{ padding: `${wide ? 40 : 20}px ${wide ? 32 : 16}px` }}>
        <div style={{ maxWidth: 1140, margin: "0 auto" }}>
          {wide ? (
            <div className="row" style={{ alignItems: "flex-start", gap: 28 }}>
              <div className="pane" style={{ width: 304, flexShrink: 0 }}>{sidebar}</div>
              <div className="grow pane">{content}</div>
            </div>
          ) : (
            <div className="col" style={{ gap: 20 }}>
              <div className="pane">{sidebar}</div>
              <div className="pane">{content}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ verified }: { verified: boolean }) {
  return <span style={{ padding: "4px 12px", borderRadius: 999, background: verified ? "var(--success)" : "var(--danger)", color: "#fff", fontSize: 13, fontWeight: 500 }}>{verified ? "Verified" : "Pending"}</span>;
}

const Heading = ({ children }: { children: ReactNode }) => <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 21, fontWeight: 600 }}>{children}</div>;

const TEXT_KEYS = ["first_name", "last_name", "preferred_name", "date_of_birth", "address1", "address2", "city", "pincode", "profession", "hobbies", "pet_name", "languages", "school", "about"];
const INDIAN_STATES = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

function editContact(app: App, auth: AuthController, channel: "email" | "phone") {
  return app.openDialog<boolean>((close) => <ContactDialog auth={auth} channel={channel} close={close} />, { width: 428 });
}

function PersonalInfo({ auth, saving, setSaving }: { auth: AuthController; saving: boolean; setSaving: (b: boolean) => void }) {
  const app = useApp();
  const user = auth.account;
  const [c, setC] = useState<Record<string, string>>(() => {
    const x = Object.fromEntries(TEXT_KEYS.map((k) => [k, accountField(user, k)]));
    // Accounts from sign-up only have a full name: split it once.
    const names = user.name.trim().split(/\s+/);
    if (!x.first_name && names[0]) {
      x.first_name = names[0];
      x.last_name = names.slice(1).join(" ");
    }
    return x;
  });
  const [country, setCountry] = useState<string | null>(accountField(user, "country") || null);
  const [state, setState] = useState<string | null>(INDIAN_STATES.includes(accountField(user, "state")) ? accountField(user, "state") : null);
  const [emailNotifications, setEmailNotifications] = useState(user.profile.email_notifications !== false);
  const [submitted, setSubmitted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Two columns once the content card is at least 560 px wide (LayoutBuilder in Flutter).
  const w = useWidth();
  const two = w >= 1040 || (w >= 628 && w < 900);
  const alpha = /^[a-zA-Z]+(\s[a-zA-Z]+)*$/;
  const errs: Record<string, string | null> = {
    first_name: !c.first_name.trim() ? "First name is required" : alpha.test(c.first_name.trim()) ? null : "Only alphabets are allowed",
    last_name: !c.last_name.trim() || alpha.test(c.last_name.trim()) ? null : "Only alphabets are allowed",
    pincode: !c.pincode.trim() || /^\d{6}$/.test(c.pincode.trim()) ? null : "Pincode should be 6 digits",
  };
  const set = (k: string) => (v: string) => setC((x) => ({ ...x, [k]: v }));
  const field = (k: string, label: string, o: { filter?: (n: string, old: string) => string; readOnly?: boolean; onClick?: () => void; suffix?: ReactNode; multiline?: number; maxLength?: number; inputMode?: "numeric" } = {}) => (
    <TextField
      id={`field-${k}`}
      label={label}
      value={c[k]}
      onChange={set(k)}
      filter={o.filter}
      onClick={o.onClick}
      suffix={o.suffix}
      multiline={!!o.multiline}
      rows={o.multiline}
      maxLength={o.maxLength}
      showCounter={!!o.maxLength}
      inputMode={o.inputMode}
      error={(submitted || c[k] !== "") && errs[k] ? errs[k] : null}
    />
  );
  const pair = (a: ReactNode, b: ReactNode) =>
    two ? (
      <div className="row" style={{ gap: 24, alignItems: "flex-start" }}>
        <div className="grow">{a}</div>
        <div className="grow">{b}</div>
      </div>
    ) : (
      <div className="col" style={{ gap: 16 }}>
        {a}
        {b}
      </div>
    );

  const save = async () => {
    setSubmitted(true);
    if (Object.values(errs).some(Boolean)) return;
    setSaving(true);
    const err = await userCall(auth, () => app.api.patch("/api/account/profile", { ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.trim()])), country: country ?? "", state: state ?? "", email_notifications: emailNotifications }));
    setSaving(false);
    app.snack(err ?? "Changes saved");
  };
  const pickPhoto = async (f: File | undefined) => {
    if (!f) return;
    setSaving(true);
    const data = await fileToBase64(f);
    const err = await userCall(auth, () => app.api.post("/api/account/avatar", { data }));
    setSaving(false);
    app.snack(err ?? "Profile photo updated");
  };
  const pickDob = async () => {
    const now = new Date();
    const current = c.date_of_birth ? new Date(`${c.date_of_birth}T00:00:00`) : null;
    const picked = await pickDate(app, { initial: current && !isNaN(current.getTime()) ? current : new Date(now.getFullYear() - 25, 0, 1), firstDate: new Date(1900, 0, 1), lastDate: now, help: "Date of birth" });
    if (picked) set("date_of_birth")(`${picked.getFullYear()}-${String(picked.getMonth() + 1).padStart(2, "0")}-${String(picked.getDate()).padStart(2, "0")}`);
  };
  const contact = async (channel: "email" | "phone") => {
    const ok = await editContact(app, auth, channel);
    if (ok) app.snack(channel === "email" ? "Email updated" : "Phone number verified");
  };
  const contactRow = (label: string, value: string, note: string | null, action: string, onAction: () => void) => (
    <div className="row" style={{ padding: "14px 0", borderBottom: "1px solid var(--border)" }}>
      <div className="grow">
        <div style={{ fontSize: 17, fontWeight: 500 }}>{label}</div>
        <div style={{ fontSize: 16, marginTop: 2 }}>{value}</div>
        {note ? <div style={{ fontSize: 12.5, color: "#C0503A" }}>{note}</div> : null}
      </div>
      <button aria-label={`${action} ${label}`} onClick={onAction} style={{ background: "none", border: "none", fontSize: 16, fontWeight: 600, textDecoration: "underline", cursor: "pointer", color: "var(--ink)" }}>
        {action}
      </button>
    </div>
  );
  const initial = initialOf(auth.displayName);
  return (
    <div className="col">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div className="grow" style={{ paddingTop: 28 }}>
          <Heading>Personal Info</Heading>
        </div>
        <div style={{ position: "relative", width: 84, height: 92 }}>
          <span className="avatar" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", width: 80, height: 80, background: "var(--ink)", fontSize: 32, fontWeight: 500, margin: "0 2px" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {user.avatarUrl ? <img src={mediaUrl(user.avatarUrl)} alt="" /> : (initial ?? "")}
          </span>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => pickPhoto(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
          <button
            aria-label="Change profile photo"
            disabled={saving}
            onClick={() => fileRef.current?.click()}
            className="row"
            style={{ position: "absolute", bottom: 0, left: "50%", transform: "translateX(-50%)", gap: 4, padding: "4px 10px", background: "#fff", borderRadius: 999, border: "none", boxShadow: "0 1px 4px rgba(0,0,0,.2)", cursor: "pointer", fontSize: 13, fontWeight: 500 }}
          >
            <Icon name="photo_camera" fill size={14} />
            Edit
          </button>
        </div>
      </div>
      <div style={{ height: 18 }} />
      {contactRow("Email", user.email ?? "", user.email != null && !user.emailVerified ? "Not verified" : null, "Edit", () => contact("email"))}
      {contactRow("Phone Number", user.phone ?? "+91", user.phone != null && !user.phoneVerified ? "Not verified" : null, user.phone == null ? "Add" : "Edit", () => contact("phone"))}
      <div style={{ height: 22 }} />
      <div className="col" style={{ gap: 18 }}>
        {pair(field("first_name", "First Name *", { filter: filters.name }), field("last_name", "Last Name", { filter: filters.name }))}
        {pair(field("preferred_name", "Preferred Name"), field("date_of_birth", "Date of Birth", { readOnly: true, onClick: pickDob, suffix: <Icon name="calendar_month" /> }))}
        {pair(field("address1", "Address1"), field("address2", "Address2"))}
        {pair(
          <SelectField label="Select Country" value={country} options={[{ value: "India", label: "India" }]} onChange={setCountry} />,
          <SelectField label="Select State" value={state} options={INDIAN_STATES.map((s) => ({ value: s, label: s }))} onChange={setState} />,
        )}
        {pair(field("city", "City", { filter: filters.name }), field("pincode", "Pincode", { filter: (n) => n.replace(/\D/g, "").slice(0, 6), inputMode: "numeric" }))}
      </div>
      <div style={{ marginTop: 26, color: "var(--muted)", fontSize: 14 }}>Share a little more about yourself. Only hosts of your confirmed bookings can see this, and you can see theirs too.</div>
      <div className="col" style={{ gap: 18, marginTop: 16 }}>
        {pair(field("profession", "Profession"), field("hobbies", "Hobbies"))}
        {pair(field("pet_name", "Pet Name"), field("languages", "Known Languages"))}
        {field("school", "Where did I go to school?")}
        <div style={{ fontSize: 15, fontWeight: 500 }}>About yourself</div>
        {field("about", "About yourself (Max 500 characters)", { multiline: 4, maxLength: 500 })}
      </div>
      <hr className="divider" style={{ marginTop: 12 }} />
      <SwitchTile title={<span style={{ fontSize: 16, fontWeight: 500 }}>Email notifications</span>} subtitle="Booking updates and account alerts by email" checked={emailNotifications} onChange={setEmailNotifications} />
      <div style={{ textAlign: "right", marginTop: 16 }}>
        <Button disabled={saving} onClick={save} style={{ minWidth: 180, minHeight: 50, background: "var(--ink)" }}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

/** Change email / add phone: enter the new value, get an OTP on it, verify. */
function ContactDialog({ auth, channel, close }: { auth: AuthController; channel: "email" | "phone"; close: (v?: boolean) => void }) {
  const app = useApp();
  const isEmail = channel === "email";
  const user = auth.account;
  // Re-verifying an unconfirmed value: start from it.
  const [value, setValue] = useState(() => (isEmail && user.email && !user.emailVerified ? user.email : !isEmail && user.phone && !user.phoneVerified ? user.phone.replace("+91", "") : ""));
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      setSent(codeSentFromJson(await app.api.post("/api/account/contact/request-otp", { channel, value: value.trim(), country_code: "+91" })));
    } catch (e) {
      if (e instanceof ApiException) setError(e.message);
    }
    setBusy(false);
  };
  const verify = async () => {
    setBusy(true);
    setError(null);
    const err = await userCall(auth, () => app.api.post("/api/account/contact/verify-otp", { channel, value: value.trim(), code: code.trim(), country_code: "+91" }));
    if (err == null) return close(true);
    setBusy(false);
    setError(err);
  };
  return (
    <>
      <div className="dialog-title">{sent ? "Enter OTP" : isEmail ? "Change email" : "Add phone number"}</div>
      <div className="dialog-body col" style={{ gap: 12 }}>
        {sent == null ? (
          <TextField label={isEmail ? "New email address" : "Phone number"} prefixText={isEmail ? undefined : "+91 "} value={value} onChange={setValue} autoFocus type={isEmail ? "email" : "tel"} filter={isEmail ? undefined : (n) => n.replace(/\D/g, "").slice(0, 10)} onSubmit={send} />
        ) : (
          <>
            <div>{`Please enter the OTP sent to ${sent.sentTo}`}</div>
            <TextField label="6-digit OTP" value={code} onChange={setCode} autoFocus inputMode="numeric" filter={(n) => n.replace(/\D/g, "").slice(0, 6)} onSubmit={verify} />
            {sent.devCode ? <div style={{ fontSize: 12, color: "var(--muted)" }}>{`Dev mode: your OTP is ${sent.devCode}`}</div> : null}
          </>
        )}
        {error ? <div style={{ color: "#C0503A" }}>{error}</div> : null}
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close(false)}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={sent == null ? send : verify} style={{ minWidth: 120 }}>
          {sent == null ? "Send OTP" : "Verify"}
        </Button>
      </div>
    </>
  );
}

function Verification({ auth }: { auth: AuthController }) {
  const app = useApp();
  const user = auth.account;
  const verify = async (channel: "email" | "phone") => {
    const ok = await editContact(app, auth, channel);
    if (ok) app.snack("Verified");
  };
  const check = (title: string, subtitle: string, done: boolean, action?: string, onAction?: () => void) => (
    <div className="row" style={{ gap: 16, padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
      <Icon name={done ? "check_circle" : "radio_button_unchecked"} fill={done} color={done ? "var(--success)" : "var(--muted)"} />
      <div className="grow">
        <div style={{ fontSize: 16, fontWeight: 500 }}>{title}</div>
        <div className="muted" style={{ fontSize: 14 }}>
          {subtitle}
        </div>
      </div>
      {done || !action ? null : (
        <Button kind="outline" onClick={onAction} style={{ minHeight: 40 }}>
          {action}
        </Button>
      )}
    </div>
  );
  return (
    <div className="col">
      <div className="row">
        <span className="grow">
          <Heading>Account Verification</Heading>
        </span>
        <StatusBadge verified={user.emailVerified && user.phoneVerified} />
      </div>
      <div style={{ fontSize: 18, fontWeight: 600, marginTop: 22 }}>Verify your identity</div>
      <div style={{ color: "var(--muted)", fontSize: 15, marginTop: 6, marginBottom: 14 }}>A quick, one-time check that keeps Bleiben safe for hosts and guests.</div>
      {check("Email address", user.email ?? "No email on your account", user.emailVerified, "Verify", () => verify("email"))}
      {check("Phone number", user.phone ?? "Add a phone number and confirm it with an OTP", user.phoneVerified, user.phone == null ? "Add" : "Verify", () => verify("phone"))}
      {check("Government ID", "ID card and selfie check — coming soon", false)}
    </div>
  );
}

function TeamAndRoles({ auth }: { auth: AuthController }) {
  const app = useApp();
  const m = auth.activeMembership!;
  const rename = async () => {
    const name = await app.openDialog<string>((close) => <RenameDialog initial={m.orgName} close={close} />, { width: 420 });
    if (name == null || name === m.orgName) return;
    try {
      await app.api.patch(`/api/orgs/${m.orgId}`, { name });
      await auth.loadProfile();
      app.snack("Organisation renamed");
    } catch (e) {
      if (e instanceof ApiException) app.snack(e.message);
    }
  };
  return (
    <div className="col">
      <Heading>Team &amp; roles</Heading>
      <div className="row" style={{ marginTop: 18 }}>
        <div className="grow">
          <div style={{ fontSize: 17, fontWeight: 500 }}>Organisation</div>
          <div style={{ fontSize: 16 }}>{m.orgName}</div>
          <div className="muted" style={{ fontSize: 14 }}>{`Your role: ${roleLabel(m.role)}`}</div>
        </div>
        {m.can("org.update") ? (
          <button aria-label="Edit organisation name" onClick={rename} style={{ background: "none", border: "none", fontSize: 16, fontWeight: 600, textDecoration: "underline", cursor: "pointer", color: "var(--ink)" }}>
            Edit
          </button>
        ) : null}
      </div>
      <hr className="divider" style={{ margin: "14px 0" }} />
      <div style={{ fontSize: 17, fontWeight: 500, marginBottom: 8 }}>Roles</div>
      <div className="wrap" style={{ gap: 12, alignItems: "stretch" }}>
        {ORG_ROLES.map((r) => (
          <div key={r.value} style={{ width: 250, padding: 14, borderRadius: 14, background: r.value === m.role ? "rgba(27,68,53,.07)" : "#fff" }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{r.label}</div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{r.description}</div>
          </div>
        ))}
      </div>
      <hr className="divider" style={{ margin: "22px 0 18px" }} />
      <TeamPanel key={`team-${m.orgId}`} />
    </div>
  );
}

function RenameDialog({ initial, close }: { initial: string; close: (v?: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <div className="dialog-title">Organisation name</div>
      <div className="dialog-body">
        <TextField label="Name" value={v} onChange={setV} autoFocus maxLength={100} showCounter />
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button onClick={() => close(v.trim())} style={{ minWidth: 100 }}>
          Save
        </Button>
      </div>
    </>
  );
}
