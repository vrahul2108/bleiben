"use client";

import React, { useEffect, useState } from "react";
import { DialogTitle, useApp } from "@/components/app-provider";
import { pickDate } from "@/components/date-picker";
import { Button, Icon, SelectField, TextField } from "@/components/ui";
import { addDays, fmt } from "@/lib/dates";
import { supportedChannels } from "./content";

type App = ReturnType<typeof useApp>;

/** Milliseconds until `endsAt`, refreshed every `tickMs` (one timer, not per second). */
export function useCountdown(endsAt: Date, tickMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(t);
  }, [tickMs]);
  return Math.max(0, endsAt.getTime() - now);
}

/** "12d 04h" style label for a countdown. */
export function countdownLabel(ms: number) {
  const mins = Math.floor(ms / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor(mins / 60) % 24;
  return d > 0 ? `${d}d ${String(h).padStart(2, "0")}h left` : `${h}h ${String(mins % 60).padStart(2, "0")}m left`;
}

// ── Book a demo ──

export interface DemoRequest {
  name: string;
  contact: string;
  properties: string;
  date: Date;
  slot: string;
}

/** Opens the "Book a demo" form. Resolves to the request when submitted (sent nowhere yet). */
export function showDemoDialog(app: App) {
  return app.openDialog<DemoRequest>((close) => <DemoDialog close={close} />, { width: 540, white: true, style: { borderRadius: 30 } });
}

const SIZES = ["1 property", "2–5 properties", "6–20 properties", "21–100 properties", "100+ properties"];
const SLOTS = ["10:00", "11:30", "13:00", "15:00", "16:30", "18:00"];
const validContact = (v: string) => /^[^@\s]+@[^@\s]+\.[a-zA-Z]{2,}$/.test(v) || /^\+?[0-9 ]{10,15}$/.test(v);

function DemoDialog({ close }: { close: (r?: DemoRequest) => void }) {
  const app = useApp();
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [size, setSize] = useState<string | null>(null);
  const [date, setDate] = useState<Date | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState<DemoRequest | null>(null);
  const nameErr = !name.trim() ? "Please enter your name" : null;
  const contactErr = !contact.trim() ? "We need a way to reach you" : validContact(contact.trim()) ? null : "Enter a valid email or phone number";
  const sizeErr = size == null ? "Choose one" : null;
  const slotErr = date == null || slot == null;

  const submit = () => {
    setSubmitted(true);
    if (nameErr || contactErr || sizeErr || slotErr) return;
    setDone({ name: name.trim(), contact: contact.trim(), properties: size!, date: date!, slot: slot! });
  };

  if (done)
    return (
      <div className="col" style={{ padding: 32, alignItems: "center", textAlign: "center" }}>
        <span className="wm" style={{ fontSize: 40 }}>
          bleiben
          <i />
        </span>
        <h3 style={{ fontSize: 28, marginTop: 16 }}>
          Request <em>received</em>
        </h3>
        <div className="muted" style={{ lineHeight: 1.55, marginTop: 10, maxWidth: "40ch" }}>
          {`Thanks, ${done.name.split(" ")[0]}. We will confirm your demo for ${fmt(done.date, "EEE, d MMM")} at ${done.slot} IST at ${done.contact}.`}
        </div>
        <Button style={{ marginTop: 24 }} onClick={() => close(done)}>
          Done
        </Button>
      </div>
    );
  return (
    <div className="col" style={{ padding: 32 }}>
      <DialogTitle onClose={() => close()} style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", padding: 0, fontSize: 30, fontWeight: 500 }}>
        Book a demo
      </DialogTitle>
      <div className="muted">A 30-minute walkthrough with our team, tailored to your properties.</div>
      <div className="col" style={{ gap: 12, marginTop: 22 }}>
        <TextField fill="#fff" label="Your name" value={name} onChange={setName} error={submitted ? nameErr : null} />
        <TextField fill="#fff" label="Email or phone number" value={contact} onChange={setContact} type="email" error={submitted ? contactErr : null} />
        <SelectField fill="#fff" label="How many properties?" value={size} options={SIZES.map((s) => ({ value: s, label: s }))} onChange={setSize} error={submitted ? sizeErr : null} />
      </div>
      <div style={{ fontWeight: 500, marginTop: 18 }}>Preferred time (IST)</div>
      <button
        type="button"
        className="btn outline"
        style={{ marginTop: 10, justifyContent: "flex-start", padding: "14px 18px" }}
        onClick={async () => {
          const now = new Date();
          const picked = await pickDate(app, { initial: date ?? addDays(now, 1), firstDate: now, lastDate: addDays(now, 60) });
          if (picked) setDate(picked);
        }}
      >
        <Icon name="event" size={18} />
        {date == null ? "Pick a date" : fmt(date, "EEE, d MMM")}
      </button>
      <div className="wrap" style={{ gap: 8, marginTop: 10 }}>
        {SLOTS.map((s) => (
          <button key={s} type="button" className={`chip choice dark-selected stadium${slot === s ? " selected" : ""}`} onClick={() => setSlot(s)}>
            {s}
          </button>
        ))}
      </div>
      {submitted && slotErr ? <div style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 8 }}>Pick a date and a time slot</div> : null}
      <Button style={{ marginTop: 24 }} onClick={submit}>
        Request demo
      </Button>
    </div>
  );
}

export function showChannelsDialog(app: App) {
  return app.openDialog<void>(
    (close) => (
      <div style={{ padding: 32 }}>
        <DialogTitle onClose={() => close()} style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", padding: 0, fontSize: 28, fontWeight: 500 }}>
          Supported channels
        </DialogTitle>
        <div className="wrap" style={{ gap: 8, marginTop: 16 }}>
          {supportedChannels.map((c) => (
            <span key={c} className="chip stadium" style={{ background: "var(--panel)" }}>
              <Icon name="check_circle" fill size={16} color="var(--success)" />
              {c}
            </span>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 13, marginTop: 16 }}>
          Availability can vary by region. We confirm your channels during onboarding.
        </div>
      </div>
    ),
    { width: 580, white: true, style: { borderRadius: 30 } },
  );
}
