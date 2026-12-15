"use client";

import React, { CSSProperties, ReactNode, useEffect, useState } from "react";
import { DialogTitle, useApp } from "@/components/app-provider";
import { pickDate } from "@/components/date-picker";
import { Icon, SelectField, TextField, useWidth } from "@/components/ui";
import { addDays, fmt } from "@/lib/dates";
import { channels, launchOffer, supportedChannels } from "./content";

type App = ReturnType<typeof useApp>;

/** Breakpoints and spacing shared by every homepage section (HomeLayout). */
export const HOME_MAX = 1200;
export function useHomeLayout() {
  const w = useWidth();
  return { width: w, wide: w >= 980, medium: w >= 640, gutter: w >= 640 ? 32 : 18 };
}

/** Full-width band with a centred, width-capped content column. */
export function SectionShell({ children, background = "#fff", gradient, vertical = 96, id }: { children: ReactNode; background?: string; gradient?: string; vertical?: number; id?: string }) {
  const { medium, gutter } = useHomeLayout();
  return (
    <section id={id} className={background === "var(--mist)" && !gradient ? "band-alt" : undefined} style={{ width: "100%", background: background === "var(--mist)" && !gradient ? undefined : (gradient ?? background), padding: `${medium ? vertical : vertical * 0.6}px ${gutter}px` }}>
      <div style={{ maxWidth: HOME_MAX, margin: "0 auto" }}>{children}</div>
    </section>
  );
}

/** Small uppercase label shown above section headlines: a short terra rule, then the label. */
export function Eyebrow({ text, color = "var(--clay)" }: { text: string; color?: string }) {
  return (
    <span className="row" style={{ gap: 12 }}>
      <span style={{ width: 28, height: 2, borderRadius: 2, background: color, flexShrink: 0 }} />
      <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: 1.6, color: color === "var(--clay)" ? "var(--ink)" : color }}>{text.toUpperCase()}</span>
    </span>
  );
}

/** Bold sans headline with an italic serif accent phrase. */
export function AccentHeadline({ lead, accent, trail = "", size = 44, align = "left", dark = false, accentColor = "var(--clay)" }: { lead: string; accent: string; trail?: string; size?: number; align?: "left" | "center"; dark?: boolean; accentColor?: string }) {
  const { medium } = useHomeLayout();
  const fs = size * (medium ? 1 : 0.66);
  return (
    <h2 className="display" style={{ fontSize: fs, fontWeight: 500, lineHeight: 1.1, color: dark ? "#fff" : "var(--ink)", textAlign: align, letterSpacing: fs >= 40 ? "-0.05em" : "-0.035em" }}>
      {lead}
      <span className="serif-italic" style={{ color: accentColor, fontWeight: 500, fontSize: fs * 1.08, letterSpacing: "-0.03em" }}>
        {accent}
      </span>
      {trail}
    </h2>
  );
}

/**
 * Eyebrow + headline + supporting paragraph. Wide screens get an editorial
 * split: headline on the left, paragraph on the right, a hairline underneath.
 */
export function SectionIntro({ eyebrow, lead, accent, trail, subtitle, centered = true, dark = false }: { eyebrow: string; lead: string; accent: string; trail?: string; subtitle?: string; centered?: boolean; dark?: boolean }) {
  const { wide } = useHomeLayout();
  const sub = subtitle ? <p style={{ fontSize: 16.5, lineHeight: 1.75, color: dark ? "rgba(255,255,255,.7)" : "var(--muted)", margin: 0 }}>{subtitle}</p> : null;
  const head = (
    <div className="col" style={{ alignItems: "flex-start" }}>
      <Eyebrow text={eyebrow} />
      <div style={{ height: 16 }} />
      <AccentHeadline lead={lead} accent={accent} trail={trail} align="left" dark={dark} />
    </div>
  );
  if (centered && wide)
    return (
      <div className="row" style={{ gap: 56, alignItems: "flex-end", paddingBottom: 28, borderBottom: `1px solid ${dark ? "rgba(255,255,255,.12)" : "var(--line)"}` }}>
        <div style={{ flex: 6, minWidth: 0 }}>{head}</div>
        <div style={{ flex: 4, minWidth: 0 }}>{sub}</div>
      </div>
    );
  return (
    <div className="col" style={{ maxWidth: 760, alignItems: "flex-start", gap: 16 }}>
      {head}
      {sub}
    </div>
  );
}

/**
 * Call-to-action button used across the page (same family as the hero buttons):
 * filled = forest with a terra icon badge; outline = white with a hairline.
 * A light [background] marks a button placed on a dark band.
 */
export function PillButton({ label, onPressed, filled = true, icon, dense = false, background = "var(--forest)", foreground = "#fff", style, block }: { label: string; onPressed: () => void; filled?: boolean; icon?: string; dense?: boolean; background?: string; foreground?: string; style?: CSSProperties; block?: boolean }) {
  const onDark = /^#f/i.test(background);
  const variant = filled ? (onDark ? "cta-light" : "cta-primary") : onDark ? "cta-ghost" : "cta-secondary";
  const badge = filled && icon && !dense;
  return (
    <button
      type="button"
      className={`cta ${variant}${dense ? " cta-dense" : ""}${badge ? "" : " cta-plain"}`}
      onClick={onPressed}
      style={{ width: block ? "100%" : undefined, justifyContent: block ? "center" : undefined, ...(foreground !== "#fff" && filled && !onDark ? { color: foreground } : {}), ...(filled && !onDark && background !== "var(--forest)" ? { background, borderColor: background } : {}), ...style }}
    >
      {!filled && icon ? <Icon name={icon} size={18} /> : null}
      <span className="ellipsis">{label}</span>
      {badge ? (
        <span className="cta-ico">
          <Icon name={icon} size={18} />
        </span>
      ) : filled && icon ? (
        <Icon name={icon} size={16} />
      ) : null}
    </button>
  );
}

/** White card with a hairline border and soft shadow. */
export function SurfaceCard({ children, padding = 24, color = "#fff", radius = 18, borderColor = "#fff", elevated = true, style }: { children: ReactNode; padding?: number | string; color?: string; radius?: number; borderColor?: string; elevated?: boolean; style?: CSSProperties }) {
  // White cards get the Stitch glass-card gradient; tinted cards keep their colour.
  const bg = color === "#fff" ? "linear-gradient(150deg, rgba(255,255,255,.96) 0%, rgba(245,248,255,.93) 70%, rgba(255,249,238,.88) 100%)" : color;
  return <div style={{ padding, background: bg, borderRadius: radius, border: `1px solid ${borderColor}`, boxShadow: elevated ? "var(--elev-2)" : "var(--elev-1)", ...style }}>{children}</div>;
}

/** Icon + text row used for feature bullets. */
export function BulletLine({ text, icon = "check", iconColor = "var(--forest)", textColor = "var(--ink)" }: { text: string; icon?: string; iconColor?: string; textColor?: string }) {
  return (
    <div className="row" style={{ padding: "6px 0", alignItems: "flex-start", gap: 12 }}>
      <span className="center" style={{ width: 22, height: 22, marginTop: 1, borderRadius: 11, background: `color-mix(in srgb, ${iconColor} 12%, transparent)`, flexShrink: 0 }}>
        <Icon name={icon} size={14} color={iconColor} />
      </span>
      <span style={{ fontSize: 15.5, lineHeight: 1.45, color: textColor }}>{text}</span>
    </div>
  );
}

/** Tinted rounded square holding an icon. */
export function IconBadge({ icon, color = "var(--forest)", size = 44 }: { icon: string; color?: string; size?: number }) {
  return (
    <span className="center" style={{ width: size, height: size, borderRadius: size * 0.3, background: `color-mix(in srgb, ${color} 10%, transparent)`, flexShrink: 0 }}>
      <Icon name={icon} color={color} size={size * 0.5} />
    </span>
  );
}

/** Equal-width columns that collapse on narrow screens. */
export function ResponsiveGrid({ children, minItemWidth = 260, maxColumns = 3, spacing = 20 }: { children: ReactNode; minItemWidth?: number; maxColumns?: number; spacing?: number }) {
  return (
    <div style={{ display: "grid", gap: spacing, gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, max(${minItemWidth}px, calc((100% - ${(maxColumns - 1) * spacing}px) / ${maxColumns}))), 1fr))` }}>
      {children}
    </div>
  );
}

/** Gives a fixed-size mockup horizontal scrolling when the screen is narrower. */
export function MinWidthScroll({ minWidth, children }: { minWidth: number; children: ReactNode }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth }}>{children}</div>
    </div>
  );
}

export const body = (size = 15.5, color = "var(--muted)", lh = 1.55): CSSProperties => ({ fontSize: size, color, lineHeight: lh });
export const title = (size = 18, color = "var(--ink)"): CSSProperties => ({ fontSize: size, fontWeight: 600, color, lineHeight: 1.3, ...(size >= 20 ? { fontFamily: "var(--font-display)", letterSpacing: "-0.035em" } : {}) });

// ── Offer countdown ──

function useCountdown(endsAt: Date, tickMs = 30000) {
  const [, setT] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setT((x) => x + 1), tickMs);
    return () => clearInterval(t);
  }, [tickMs]);
  return Math.max(0, endsAt.getTime() - Date.now());
}

function TimeBlocks({ left, dark = true }: { left: number; dark?: boolean }) {
  const mins = Math.floor(left / 60000);
  const block = (v: number, unit: string) => (
    <span className="col" style={{ width: 38, padding: "3px 0", alignItems: "center", background: dark ? "rgba(255,255,255,.12)" : "var(--mist)", borderRadius: 6 }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: dark ? "#fff" : "var(--ink)", lineHeight: 1.1 }}>{String(v).padStart(2, "0")}</span>
      <span style={{ fontSize: 8.5, letterSpacing: 0.6, color: dark ? "rgba(255,255,255,.6)" : "var(--muted)" }}>{unit}</span>
    </span>
  );
  return (
    <span className="row" style={{ gap: 4 }}>
      {block(Math.floor(mins / 1440), "DAYS")}
      {block(Math.floor(mins / 60) % 24, "HRS")}
      {block(mins % 60, "MIN")}
    </span>
  );
}

/** Thin announcement bar above the nav. */
export function OfferBar({ onClaim, onDismiss }: { onClaim: () => void; onDismiss: () => void }) {
  const { medium, gutter } = useHomeLayout();
  const left = useCountdown(launchOffer.endsAt);
  return (
    <div className="row" style={{ background: "var(--night)", padding: `6px ${gutter}px` }}>
      <div className="grow wrap" style={{ justifyContent: "center", gap: "6px 14px" }}>
        <span style={{ fontSize: 13.5, color: "#fff" }}>
          <Icon name="local_offer" size={15} color="var(--amber)" fill style={{ verticalAlign: -3 }} />
          <b style={{ color: "var(--amber)" }}>{`  ${launchOffer.headline}`}</b>
          {medium ? ` — ${launchOffer.detail}` : ""}
        </span>
        <TimeBlocks left={left} />
        <button onClick={onClaim} style={{ background: "var(--clay)", color: "#fff", border: "none", borderRadius: 999, padding: "6px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          Claim offer
        </button>
      </div>
      <button className="icon-btn sm" title="Dismiss offer" aria-label="Dismiss offer" onClick={onDismiss}>
        <Icon name="close" size={18} color="rgba(255,255,255,.7)" />
      </button>
    </div>
  );
}

/** Compact offer card shown under the hero call-to-action buttons. */
export function OfferCard({ onSeePricing }: { onSeePricing: () => void }) {
  const left = useCountdown(launchOffer.endsAt);
  return (
    <div className="wrap" style={{ padding: "12px 16px", background: "linear-gradient(130deg,#fff7e7,#fdf9f1)", borderRadius: 16, border: "1px solid rgba(244,170,53,.35)", gap: "10px 14px", display: "inline-flex" }}>
      <span className="col">
        <b style={{ color: "var(--clay)" }}>{launchOffer.headline}</b>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{`Save ${Math.round(launchOffer.annualDiscount * 100)}% on annual plans`}</span>
      </span>
      <TimeBlocks left={left} dark={false} />
      <button className="link-btn" onClick={onSeePricing} style={{ padding: "8px 12px" }}>
        See pricing →
      </button>
    </div>
  );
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
  return app.openDialog<DemoRequest>((close) => <DemoDialog close={close} />, { width: 520, white: true, style: { borderRadius: 24 } });
}

const SIZES = ["1 property", "2–5 properties", "6–20 properties", "21–100 properties", "100+ properties"];
const SLOTS = ["10:00", "11:30", "13:00", "15:00", "16:30", "18:00"];

function DemoDialog({ close }: { close: (r?: DemoRequest) => void }) {
  const app = useApp();
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [size, setSize] = useState<string | null>(null);
  const [date, setDate] = useState<Date | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [showSlotError, setShowSlotError] = useState(false);
  const [done, setDone] = useState<DemoRequest | null>(null);
  const validContact = (v: string) => /^[^@\s]+@[^@\s]+\.[a-zA-Z]{2,}$/.test(v) || /^\+?[0-9 ]{10,15}$/.test(v);
  const nameErr = !name.trim() ? "Please enter your name" : null;
  const contactErr = !contact.trim() ? "We need a way to reach you" : validContact(contact.trim()) ? null : "Enter a valid email or phone number";
  const sizeErr = size == null ? "Choose one" : null;

  const submit = () => {
    setSubmitted(true);
    const slotErr = date == null || slot == null;
    setShowSlotError(slotErr);
    if (nameErr || contactErr || sizeErr || slotErr) return;
    setDone({ name: name.trim(), contact: contact.trim(), properties: size!, date: date!, slot: slot! });
  };

  if (done)
    return (
      <div className="col" style={{ padding: 28, alignItems: "center", textAlign: "center" }}>
        <span className="center" style={{ width: 60, height: 60, borderRadius: 30, background: "rgba(46,139,87,.1)" }}>
          <Icon name="check" size={34} color="var(--success)" />
        </span>
        <div className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 26, fontWeight: 600, marginTop: 16 }}>
          Request received
        </div>
        <div style={{ color: "var(--muted)", lineHeight: 1.5, marginTop: 8 }}>
          {`Thanks, ${done.name.split(" ")[0]}. We will confirm your demo for ${fmt(done.date, "EEE, d MMM")} at ${done.slot} IST at ${done.contact}.`}
        </div>
        <div style={{ height: 24 }} />
        <PillButton label="Done" onPressed={() => close(done)} />
      </div>
    );
  return (
    <div className="col" style={{ padding: 28 }}>
      <DialogTitle onClose={() => close()} style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", padding: 0, fontSize: 26, fontWeight: 500 }}>
        Book a demo
      </DialogTitle>
      <div style={{ color: "var(--muted)" }}>A 30-minute walkthrough with our team, tailored to your properties.</div>
      <div style={{ height: 22 }} />
      <div className="col" style={{ gap: 12 }}>
        <TextField fill="var(--mist)" label="Your name" value={name} onChange={setName} error={submitted ? nameErr : null} />
        <TextField fill="var(--mist)" label="Email or phone number" value={contact} onChange={setContact} type="email" error={submitted ? contactErr : null} />
        <SelectField fill="var(--mist)" label="How many properties?" value={size} options={SIZES.map((s) => ({ value: s, label: s }))} onChange={setSize} error={submitted ? sizeErr : null} />
      </div>
      <div style={{ fontWeight: 600, marginTop: 18 }}>Preferred time (IST)</div>
      <button
        type="button"
        className="btn outline"
        style={{ marginTop: 10, justifyContent: "flex-start", borderRadius: 14, padding: "14px 16px" }}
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
          <button key={s} type="button" className={`chip choice dark-selected stadium${slot === s ? " selected" : ""}`} style={{ fontWeight: 600 }} onClick={() => setSlot(s)}>
            {s}
          </button>
        ))}
      </div>
      {showSlotError ? <div style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 8 }}>Pick a date and a time slot</div> : null}
      <div style={{ height: 24 }} />
      <PillButton label="Request demo" onPressed={submit} />
    </div>
  );
}

export function showChannelsDialog(app: App) {
  return app.openDialog<void>(
    (close) => (
      <div style={{ padding: 28 }}>
        <DialogTitle onClose={() => close()} style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", padding: 0, fontSize: 24, fontWeight: 500 }}>
          Supported channels
        </DialogTitle>
        <div className="wrap" style={{ gap: 8, marginTop: 16 }}>
          {supportedChannels.map((c) => (
            <span key={c} className="chip stadium" style={{ background: "var(--mist)" }}>
              <Icon name="check_circle" fill size={16} color="var(--success)" />
              {c}
            </span>
          ))}
        </div>
        <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 16 }}>Availability can vary by region. We confirm your channels during onboarding.</div>
      </div>
    ),
    { width: 560, white: true, style: { borderRadius: 24 } },
  );
}

/** Bottom-right "Book a demo" pill plus a back-to-top button. */
export function FloatingActions({ showBackToTop, onDemo, onBackToTop, compact }: { showBackToTop: boolean; onDemo: () => void; onBackToTop: () => void; compact: boolean }) {
  return (
    <div className="col" style={{ position: "fixed", right: 16, bottom: 16, alignItems: "flex-end", gap: 10, zIndex: 50 }}>
      <button
        title="Back to top"
        onClick={onBackToTop}
        className="center"
        style={{ width: 40, height: 40, borderRadius: 12, border: "none", background: "#fff", color: "var(--forest)", boxShadow: "0 3px 10px rgba(0,0,0,.2)", cursor: "pointer", transform: `scale(${showBackToTop ? 1 : 0})`, transition: "transform .2s" }}
      >
        <Icon name="keyboard_arrow_up" />
      </button>
      <button
        title="Book a demo"
        onClick={onDemo}
        className="row"
        style={{ gap: 8, height: 56, padding: compact ? 0 : "0 20px", width: compact ? 56 : undefined, justifyContent: "center", borderRadius: 16, border: "none", background: "var(--forest)", color: "#fff", fontWeight: 600, fontSize: 14, boxShadow: "0 3px 10px rgba(0,0,0,.25)", cursor: "pointer" }}
      >
        <Icon name="video_call" />
        {compact ? null : "Book a demo"}
      </button>
    </div>
  );
}

// ── Mockups ──

const WALK_IN = "#D99A2B";
const BLOCKED = "#9AA59F";
const compactPrice = (r: number) => {
  const k = r / 1000;
  return `₹${k === Math.round(k) ? k.toFixed(0) : k.toFixed(1)}k`;
};
const tiny = (color = "var(--muted)", weight = 500): CSSProperties => ({ fontSize: 11.5, fontWeight: weight, color });

/** Shows what happens to a two-night booking with and without channel sync. */
export function ChannelSyncBoard() {
  const [synced, setSynced] = useState(false);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => setSynced((s) => !s), 4000);
    return () => clearInterval(t);
  }, [auto]);
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const priceCell = (p: number, k: string | number) => (
    <div key={k} className="grow center" style={{ height: 36, margin: "0 2px", background: "var(--mist)", borderRadius: 8, ...tiny() }}>
      {compactPrice(p)}
    </div>
  );
  const booked = (i: number) => {
    let label: string;
    let color: string;
    let conflict = false;
    if (i === 0) {
      label = "Anya · 2 nights";
      color = channels[0].color;
    } else if (i === 1 && !synced) {
      label = "Marc · 2 nights";
      color = channels[1].color;
      conflict = true;
    } else if (synced) {
      label = "Closed";
      color = BLOCKED;
    } else
      return (
        <div key="b" className="row" style={{ flex: 2 }}>
          {priceCell(4200, 1)}
          {priceCell(4200, 2)}
        </div>
      );
    const closed = label === "Closed";
    return (
      <div
        key="b"
        className="center ellipsis"
        style={{
          flex: 2,
          height: 36,
          margin: "0 2px",
          borderRadius: 8,
          background: `color-mix(in srgb, ${color} ${closed ? 18 : 90}%, transparent)`,
          border: conflict ? "2px solid #C0503A" : undefined,
          transition: "all .3s",
          ...tiny(closed ? "var(--muted)" : "#fff", 600),
        }}
      >
        {label}
      </div>
    );
  };
  const color = synced ? "var(--success)" : "#C0503A";
  const opt = (label: string, v: boolean) => (
    <button
      onClick={() => {
        setAuto(false);
        setSynced(v);
      }}
      style={{ padding: "7px 12px", borderRadius: 999, border: "none", cursor: "pointer", fontSize: 12.5, fontWeight: 600, background: synced === v ? (v ? "var(--forest)" : "var(--night)") : "transparent", color: synced === v ? "#fff" : "var(--muted)", transition: "all .2s" }}
    >
      {label}
    </button>
  );
  return (
    <SurfaceCard padding={20}>
      <MinWidthScroll minWidth={520}>
        <div className="row">
          <div className="grow" style={{ fontWeight: 600, fontSize: 15 }}>
            Seaside Cottage · 2 nights
          </div>
          <div className="row" style={{ padding: 3, background: "var(--mist)", borderRadius: 999 }}>
            {opt("Without sync", false)}
            {opt("With Bleiben", true)}
          </div>
        </div>
        <div className="row" style={{ marginTop: 14, marginBottom: 4 }}>
          <div style={{ width: 118 }} />
          {days.map((d, i) => (
            <div key={d} className="grow" style={{ textAlign: "center", ...tiny("var(--muted)", 600) }}>{`${d} ${12 + i}`}</div>
          ))}
        </div>
        {channels.map((c, ci) => {
          const cells: ReactNode[] = [];
          for (let d = 0; d < 7; d++) {
            if (d === 2) {
              cells.push(booked(ci));
              d++;
              continue;
            }
            cells.push(priceCell(d >= 5 ? 5400 : 4200, d));
          }
          return (
            <div key={c.name} className="row" style={{ padding: "3px 0" }}>
              <div className="row" style={{ width: 118, gap: 6 }}>
                <Icon name={c.icon} size={16} color={c.color} fill />
                <span className="ellipsis" style={{ fontSize: 13, fontWeight: 500 }}>
                  {c.name}
                </span>
              </div>
              {cells}
            </div>
          );
        })}
        <div className="row" style={{ marginTop: 14, padding: "10px 14px", borderRadius: 12, gap: 10, background: `color-mix(in srgb, ${color} 8%, transparent)` }}>
          <Icon name={synced ? "check_circle" : "error"} fill color={color} size={18} />
          <span style={{ fontSize: 13.5, color, fontWeight: 500 }}>{synced ? "Synced with Bleiben — the other channels closed those nights instantly." : "Double booking — two guests, same cottage, same nights."}</span>
        </div>
      </MinWidthScroll>
    </SurfaceCard>
  );
}

function MiniChip({ label, icon, highlight }: { label: string; icon: string; highlight?: boolean }) {
  const color = highlight ? "var(--success)" : "var(--muted)";
  return (
    <span className="row" style={{ gap: 6, padding: "6px 10px", borderRadius: 999, background: highlight ? "rgba(78,138,79,.08)" : "var(--mist)" }}>
      <Icon name={icon} size={14} color={color} />
      <span style={tiny(color, 600)}>{label}</span>
    </span>
  );
}

const LegendDot = ({ label, color }: { label: string; color: string }) => (
  <span className="row" style={{ gap: 6 }}>
    <span style={{ width: 9, height: 9, borderRadius: 5, background: color }} />
    <span style={tiny()}>{label}</span>
  </span>
);

/** Multi-property timeline with colour-coded bookings from each channel. */
export function CalendarMock() {
  const [blocked, setBlocked] = useState<Set<string>>(new Set());
  const DAYS = 10;
  const dayNames = ["M", "T", "W", "T", "F", "S", "S"];
  const props: [string, string, number][] = [
    ["Cedar Cabin", "Coorg", 8000],
    ["Riverside Loft", "Rishikesh", 5400],
    ["Tea Garden Villa", "Munnar", 9200],
    ["Old Town Studio", "Jaipur", 3600],
    ["Lake House", "Udaipur", 7000],
  ];
  const bookings: [number, number, number, string, string][] = [
    [0, 0, 3, "Ishaan", channels[0].color],
    [0, 5, 2, "Leah", channels[4].color],
    [1, 1, 4, "Kabir", channels[1].color],
    [1, 7, 2, "Owner stay", BLOCKED],
    [2, 3, 3, "Tanvi", channels[2].color],
    [3, 0, 2, "Walk-in", WALK_IN],
    [3, 4, 4, "Jonas", channels[3].color],
    [4, 2, 2, "Zara", channels[0].color],
    [4, 6, 3, "Dev", channels[4].color],
  ];
  const toggle = (k: string) =>
    setBlocked((s) => {
      const n = new Set(s);
      if (!n.delete(k)) n.add(k);
      return n;
    });
  return (
    <SurfaceCard padding={22}>
      <MinWidthScroll minWidth={860}>
        <div className="row" style={{ gap: 8 }}>
          <span style={{ fontSize: 18, fontWeight: 600 }}>Calendar</span>
          <span style={{ color: "var(--muted)", marginLeft: 4 }}>12 – 21 Oct</span>
          <span className="grow" />
          <MiniChip label="All properties" icon="home_work" />
          <MiniChip label="Bulk pricing" icon="tune" />
          <MiniChip label="In sync" icon="sync" highlight />
        </div>
        <div className="wrap" style={{ gap: "6px 14px", marginTop: 14 }}>
          {channels.map((c) => (
            <LegendDot key={c.name} label={c.name} color={c.color} />
          ))}
          <LegendDot label="Walk-in" color={WALK_IN} />
          <LegendDot label="Blocked" color={BLOCKED} />
        </div>
        <div className="row" style={{ marginTop: 16, marginBottom: 6 }}>
          <div style={{ width: 170 }} />
          {Array.from({ length: DAYS }, (_, d) => (
            <div key={d} className="grow col" style={{ alignItems: "center" }}>
              <span style={tiny()}>{dayNames[d % 7]}</span>
              <span style={tiny("var(--ink)", 600)}>{12 + d}</span>
            </div>
          ))}
        </div>
        {props.map(([name, place, base], row) => {
          const bs = bookings.filter((b) => b[0] === row).sort((a, b) => a[1] - b[1]);
          const segs: ReactNode[] = [];
          let day = 0;
          const price = (d: number) => {
            const weekend = d % 7 >= 5;
            const k = `${row}-${d}`;
            const isB = blocked.has(k);
            return (
              <button
                key={`p${d}`}
                title={isB ? "Tap to reopen" : "Tap to block this date"}
                onClick={() => toggle(k)}
                className="grow center"
                style={{ height: 38, margin: 2, border: "none", borderRadius: 8, cursor: "pointer", background: isB ? "rgba(154,165,159,.25)" : "transparent", transition: "background .18s", ...tiny(weekend ? "var(--clay)" : "var(--muted)") }}
              >
                {isB ? <Icon name="block" size={15} color="var(--muted)" /> : compactPrice(base + (weekend ? 1000 : 0))}
              </button>
            );
          };
          for (const b of bs) {
            while (day < b[1]) segs.push(price(day++));
            const light = b[4] === BLOCKED;
            segs.push(
              <div key={`b${b[1]}`} className="ellipsis" style={{ flex: b[2], height: 32, margin: "3px 2px", padding: "0 10px", display: "flex", alignItems: "center", borderRadius: 999, background: light ? "rgba(154,165,159,.25)" : b[4], ...tiny(light ? "var(--ink)" : "#fff", 600) }}>
                {`${b[3]} · ${b[2]}n`}
              </div>,
            );
            day += b[2];
          }
          while (day < DAYS) segs.push(price(day++));
          return (
            <div key={name} className="row" style={{ padding: "5px 0", borderTop: "1px solid var(--line)" }}>
              <div className="row" style={{ width: 170, gap: 10 }}>
                <span className="avatar" style={{ width: 30, height: 30, background: "rgba(14,76,67,.1)", color: "var(--forest)", fontSize: 13 }}>
                  {name[0]}
                </span>
                <span className="col" style={{ minWidth: 0 }}>
                  <span className="ellipsis" style={{ fontSize: 13.5, fontWeight: 600 }}>
                    {name}
                  </span>
                  <span style={tiny()}>{place}</span>
                </span>
              </div>
              {segs}
            </div>
          );
        })}
      </MinWidthScroll>
    </SurfaceCard>
  );
}

/** The same calendar as it looks in the Bleiben mobile app. */
export function PhoneCalendarMock() {
  const homes = ["Cedar Cabin", "Riverside Loft", "Tea Garden", "Old Town", "Lake House"];
  const days = ["W", "T", "F", "S", "S"];
  const grid = [
    [0, 0, -1, 4, 4],
    [1, 1, 1, -1, -1],
    [-1, 2, 2, 2, -1],
    [-1, 3, 3, 3, 3],
    [0, -1, -1, 4, 4],
  ];
  return (
    <div style={{ width: 250, padding: 10, background: "var(--night)", borderRadius: 38, boxShadow: "0 16px 30px rgba(38,54,75,.18)", flexShrink: 0 }}>
      <div style={{ borderRadius: 30, background: "#fff", padding: "12px 14px 14px", overflow: "hidden" }}>
        <div className="row">
          <span style={tiny("var(--ink)", 600)}>12:20</span>
          <span className="grow" />
          <Icon name="signal_cellular_alt" size={12} />
          <Icon name="battery_full" size={12} style={{ marginLeft: 3 }} />
        </div>
        <div style={{ fontSize: 18, fontWeight: 600, marginTop: 12 }}>Calendar</div>
        <div className="wrap" style={{ gap: 6, marginTop: 8 }}>
          <MiniChip label="All · 5" icon="home_work" />
          <MiniChip label="In sync" icon="sync" highlight />
        </div>
        <div className="row" style={{ marginTop: 14, marginBottom: 6 }}>
          <div style={{ width: 74 }} />
          {days.map((d, i) => (
            <div key={i} className="grow col" style={{ alignItems: "center" }}>
              <span style={tiny()}>{d}</span>
              <span style={tiny("var(--ink)", 600)}>{15 + i}</span>
            </div>
          ))}
        </div>
        {homes.map((h, hi) => (
          <div key={h} className="row" style={{ padding: "5px 0" }}>
            <span className="ellipsis" style={{ width: 74, ...tiny("var(--ink)", 600) }}>
              {h}
            </span>
            {grid[hi].map((c, i) => (
              <div key={i} className="grow" style={{ height: 26, margin: "0 1.5px", borderRadius: 6, background: c < 0 ? "var(--mist)" : channels[c].color }} />
            ))}
          </div>
        ))}
        <div className="row" style={{ marginTop: 18, padding: 10, gap: 8, borderRadius: 12, background: "rgba(14,76,67,.08)" }}>
          <Icon name="notifications_active" size={16} color="var(--forest)" />
          <span style={tiny("var(--forest)", 600)}>New Airbnb booking · Lake House, 2 nights</span>
        </div>
      </div>
    </div>
  );
}
