"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/app-provider";
import { BleibenWordmark } from "@/components/brand";
import { Button, SelectField, Spinner, TextField } from "@/components/ui";
import type { CodeSent } from "@/lib/auth";

const COUNTRY_CODES = ["+91", "+971", "+1", "+44", "+61", "+65"];
const emailRe = /^(?!.*\.\.)[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const nameRe = /^[a-zA-Z]+(?: [a-zA-Z]+)*$/;

type Mode = "login" | "signup";

/**
 * Passwordless auth (port of features/auth/login_screen.dart):
 * Log in — email, OTP by email. Sign up — full name + email (required) +
 * phone (optional), OTP by email. The account is only created once the
 * emailed OTP is verified.
 */
function LoginScreen() {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>(params.get("mode") === "signup" ? "signup" : "login");
  const [identifier, setIdentifier] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [countryCode, setCountryCode] = useState("+91");
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  // Signing in lands the user on the homepage (as on homyhuts), or back on
  // the page that sent them here (?next=/trips). Only same-site paths.
  const next = params.get("next") ?? "";
  const home = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
  useEffect(() => {
    if (auth.ready && auth.isSignedIn) router.replace(home);
  }, [auth.ready, auth.isSignedIn, auth.version, router, home]);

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

  const switchMode = (m: Mode) => {
    // Carry the email across so the user doesn't retype it.
    if (m === "signup" && emailRe.test(identifier.trim())) setEmail(identifier.trim());
    else if (m === "login" && email.trim()) setIdentifier(email.trim());
    auth.clearError();
    if (timer.current) clearInterval(timer.current);
    setMode(m);
    setSent(null);
    setResendIn(0);
    setOtp("");
    setErrors({});
  };

  const validate = (): boolean => {
    const e: Record<string, string | null> = {};
    if (mode === "login") {
      const v = identifier.trim();
      e.identifier = !v ? "Email is required" : emailRe.test(v) ? null : "Enter a valid email";
    } else {
      const n = name.trim().replace(/\s+/g, " ");
      e.name = !n ? "Name is required" : !nameRe.test(n) ? "Only alphabets are allowed" : n.length > 75 ? "Name is too long (75 characters max)" : null;
      const em = email.trim();
      e.email = !em ? "Email is required" : emailRe.test(em) ? null : "Invalid email";
      const ph = phone.trim();
      e.phone = !ph ? null : ph.length < 10 ? "Phone number must be at least 10 digits" : null;
    }
    setErrors(e);
    return Object.values(e).every((x) => !x);
  };

  const requestOtp = async () => {
    if (sent == null && !validate()) return;
    const r =
      mode === "login"
        ? await auth.requestLoginOtp({ identifier: identifier.trim(), countryCode })
        : await auth.requestSignupOtp({ name: name.trim().replace(/\s+/g, " "), email: email.trim(), phone: phone.trim(), countryCode });
    if (!r) return;
    setSent(r);
    setOtp("");
    startCountdown(r.resendIn);
  };

  const verify = async (code = otp.trim()) => {
    if (code.length !== 6) {
      auth.error = "OTP is required";
      auth.notify();
      return;
    }
    if (mode === "login") await auth.verifyLoginOtp({ identifier: identifier.trim(), code, countryCode });
    else await auth.verifySignupOtp({ email: email.trim(), code });
  };

  const isLogin = mode === "login";
  const primary = (label: string, onPress: () => void) => (
    <Button block onClick={onPress} disabled={auth.busy}>
      {auth.busy ? <Spinner small light /> : label}
    </Button>
  );

  const formBody = (
    <>
      <div className="eyebrow">{isLogin ? "Log in with your email" : "Sign up with your email"}</div>
      <div style={{ height: 18 }} />
      {isLogin ? (
        <TextField label="Email *" value={identifier} onChange={setIdentifier} autoFocus type="email" autoComplete="email" onSubmit={requestOtp} error={errors.identifier} />
      ) : (
        <div className="col" style={{ gap: 14 }}>
          <TextField label="Full name *" value={name} onChange={setName} filter={(v) => v.replace(/[^a-zA-Z ]/g, "")} autoFocus autoComplete="name" error={errors.name} />
          <TextField label="Email *" value={email} onChange={setEmail} type="email" autoComplete="email" error={errors.email} />
          <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
            <SelectField label="Code" value={countryCode} options={COUNTRY_CODES.map((c) => ({ value: c, label: c }))} onChange={setCountryCode} style={{ width: 104 }} />
            <TextField
              label="Phone number"
              value={phone}
              onChange={setPhone}
              filter={(v) => v.replace(/\D/g, "").slice(0, 15)}
              inputMode="tel"
              autoComplete="tel-national"
              helper="Optional"
              error={errors.phone}
              style={{ flex: 1 }}
            />
          </div>
        </div>
      )}
      <div style={{ height: 22 }} />
      {primary(isLogin ? "Continue" : "Send OTP", requestOtp)}
      <div className="wrap" style={{ justifyContent: "center", marginTop: 14 }}>
        <span>{isLogin ? "Don't have an account?" : "Already have an account?"}</span>
        <Button kind="text" disabled={auth.busy} onClick={() => switchMode(isLogin ? "signup" : "login")}>
          {isLogin ? "Sign up" : "Log in"}
        </Button>
      </div>
      {!isLogin ? (
        <div style={{ fontSize: 12, color: "rgba(38,54,75,.5)", textAlign: "center" }}>By signing up, you agree to the Terms &amp; Conditions and Privacy policy.</div>
      ) : null}
    </>
  );

  const otpBody = sent ? (
    <>
      <div style={{ fontFamily: "var(--font-display)", fontSize: 26, lineHeight: "32px" }}>Enter OTP</div>
      <div style={{ height: 8 }} />
      <div style={{ fontSize: 14.5, color: "var(--muted)" }}>
        Please enter the OTP sent to {sent.sentTo}
        {sent.channel === "phone" ? " by SMS" : ""}
      </div>
      {sent.devCode ? (
        <div style={{ marginTop: 12, padding: 12, background: "rgba(244,170,53,.1)", borderRadius: 12, fontSize: 13, color: "var(--clay)" }}>
          Development mode — {sent.channel === "phone" ? "no SMS provider" : "no mail server"} yet. Your OTP is {sent.devCode}.
        </div>
      ) : null}
      <div style={{ height: 18 }} />
      <TextField
        value={otp}
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="••••••"
        filter={(v) => v.replace(/\D/g, "").slice(0, 6)}
        onChange={(v) => {
          setOtp(v);
          if (v.length === 6) verify(v);
        }}
        onSubmit={() => verify()}
        inputStyle={{ textAlign: "center", fontSize: 26, letterSpacing: 12, fontWeight: 600 }}
      />
      <div style={{ height: 18 }} />
      {primary("Verify", () => verify())}
      <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
        <Button
          kind="text"
          onClick={() => {
            setSent(null);
            auth.clearError();
          }}
        >
          {sent.channel === "phone" ? "Change number" : "Change email"}
        </Button>
        <Button kind="text" disabled={resendIn > 0 || auth.busy} onClick={requestOtp}>
          {resendIn > 0 ? `Resend OTP (${resendIn}s)` : "Resend OTP"}
        </Button>
      </div>
    </>
  ) : null;

  return (
    <div className="auth-page">
      <div className="auth-split">
        {/* Brand panel (Stitch guest sign-in): emerald, logo badge, glass tagline card. */}
        <aside className="auth-brand" aria-hidden="true">
          <div className="side-brand" style={{ cursor: "default", alignSelf: "flex-start" }}>
            <BleibenWordmark />
          </div>
          <div className="auth-brand-card">
            <div className="eyebrow" style={{ color: "var(--amber)" }}>Stay beyond ordinary</div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 24, lineHeight: "30px", color: "var(--pearl)", marginTop: 8 }}>
              Run every stay from one calm calendar.
            </div>
          </div>
        </aside>
        <div className="col auth-form">
          <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <Button kind="text" icon="arrow_back" onClick={() => (sent ? setSent(null) : router.back())} style={{ marginLeft: -12 }}>
              Back
            </Button>
            {sent == null ? (
              <div className="seg" role="tablist" aria-label="Log in or sign up">
                <button role="tab" aria-selected={isLogin} className={isLogin ? "on" : ""} disabled={auth.busy} onClick={() => !isLogin && switchMode("login")}>
                  Log in
                </button>
                <button role="tab" aria-selected={!isLogin} className={!isLogin ? "on" : ""} disabled={auth.busy} onClick={() => isLogin && switchMode("signup")}>
                  Sign up
                </button>
              </div>
            ) : null}
          </div>
          <div style={{ height: 22 }} />
          <h1 style={{ fontSize: 40, lineHeight: "44px", letterSpacing: "-1px" }} aria-label="Bleiben">
            {mode === "signup" ? "Create your account" : "Welcome back"}
            <span style={{ color: "var(--amber)", letterSpacing: 0 }}>.</span>
          </h1>
          <div style={{ height: 24 }} />
          {sent == null ? formBody : otpBody}
          {auth.error ? (
            <>
              <div id="auth-error" className="notice danger" style={{ marginTop: 14, textAlign: "center" }}>
                {auth.error}
              </div>
              {auth.suggestedAction === "login" && mode === "signup" ? (
                <Button kind="text" onClick={() => switchMode("login")}>
                  Log in instead
                </Button>
              ) : null}
              {auth.suggestedAction === "signup" && mode === "login" ? (
                <Button kind="text" onClick={() => switchMode("signup")}>
                  Sign up instead
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
