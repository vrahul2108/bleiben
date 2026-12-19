"use client";

import React, { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui";

/**
 * The laptop on the homepage: its lid opens as you scroll to it, and its screen
 * plays three short scenes (sample data): what goes wrong without sync, how
 * Bleiben closes the nights on every other channel, and how a team runs one
 * property. Scenes auto-advance while the laptop is on screen; the tabs pick one.
 *
 * Motion cost: CSS animations on transform/opacity only, one timer while
 * visible. The lid follows the scroll position where the browser supports
 * scroll timelines and opens once on view elsewhere. Reduced motion: lid open,
 * no auto-advance, scenes appear without movement.
 */

type SceneKey = "without" | "with" | "team";
const SCENES: { key: SceneKey; label: string; icon: string }[] = [
  { key: "without", label: "Without sync", icon: "warning" },
  { key: "with", label: "With Bleiben", icon: "verified" },
  { key: "team", label: "Your team", icon: "groups_2" },
];
const ADVANCE_MS = 7000;

/** Channel badges: monograms in the channel's colour (no brand logos). */
const CHANNELS: { name: string; badge: React.ReactNode; bg: string; price: string }[] = [
  { name: "Booking.com", badge: "B.", bg: "#2b37ee", price: "₹5.4k" },
  { name: "Vrbo", badge: "V", bg: "#1b2a63", price: "₹4.2k" },
  { name: "Agoda", badge: "a", bg: "#e88a5a", price: "₹5.1k" },
  { name: "Direct site", badge: <Icon name="language" size={16} />, bg: "#121014", price: "₹3.9k" },
];

function Badge({ bg, children }: { bg: string; children: React.ReactNode }) {
  return (
    <i className="lt-badge" style={{ background: bg }} aria-hidden="true">
      {children}
    </i>
  );
}

/** Step 1: the guest books on Airbnb (same in both sync scenes). */
function GuestCard() {
  return (
    <div className="lt-card lt-guest">
      <div className="lt-step">
        <b>1</b>
        <span>Guest books on Airbnb</span>
      </div>
      {/* A pre-compressed 800px WebP already used by the marquee (cached). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/home/hillside-house.webp" alt="" width={800} height={450} loading="lazy" decoding="async" />
      <div className="lt-prop">
        <b>Hillside Cottage</b>
        <span className="lt-sep" />
        <span className="lt-ota">
          <Badge bg="#d6297f">A</Badge>
          Airbnb
        </span>
      </div>
      <div className="lt-pill">
        <i>A</i>
        Anya · Fri &amp; Sat · 2 nights
      </div>
    </div>
  );
}

function Table({ synced }: { synced: boolean }) {
  return (
    <div className="lt-card lt-table">
      <div className="lt-step">
        <b>2</b>
        <span>{synced ? "Bleiben closes those nights" : "The other channels keep selling"}</span>
      </div>
      <div className="lt-grid">
        <span className="lt-th">Channel</span>
        <span className="lt-th">Friday</span>
        <span className="lt-th">Saturday</span>
        {CHANNELS.map((c, ri) => (
          <React.Fragment key={c.name}>
            <span className="lt-ch">
              <Badge bg={c.bg}>{c.badge}</Badge>
              {c.name}
            </span>
            {[0, 1].map((d) => {
              const i = ri * 2 + d;
              if (synced)
                return (
                  <span key={d} className="lt-flip" style={{ "--d": `${0.55 + i * 0.12}s` } as React.CSSProperties}>
                    <span className="lt-open">Open {c.price}</span>
                    <span className="lt-closed">
                      <Icon name="lock" size={15} />
                      Closed
                    </span>
                  </span>
                );
              // Without sync: Booking.com sells the same nights to a second guest.
              return ri === 0 ? (
                <span key={d} className="lt-cell lt-bad" style={{ "--d": `${0.7 + d * 0.15}s` } as React.CSSProperties}>
                  <Icon name="error" size={15} />
                  Marc · booked
                </span>
              ) : (
                <span key={d} className="lt-cell">
                  Open {c.price}
                </span>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

function SyncScene({ synced }: { synced: boolean }) {
  return (
    <div className={`lt-scene lt-sync${synced ? " ok" : " no"}`}>
      <h3 className="lt-title">{synced ? "How Bleiben prevents double bookings" : "Without sync: two guests, one cottage"}</h3>
      <div className="lt-flow">
        <GuestCard />
        <div className="lt-arrow" aria-hidden="true">
          <svg viewBox="0 0 64 24">
            <path d="M2 12h54" />
            <path d="M46 3l12 9-12 9" />
          </svg>
          <i className="lt-pulse" />
          {synced ? <em>2 s</em> : <em>✕</em>}
        </div>
        <Table synced={synced} />
      </div>
      <div className={`lt-banner ${synced ? "ok" : "bad"}`}>
        <Icon name={synced ? "check_circle" : "warning"} size={20} fill />
        {synced ? "Anya's booking blocks both nights on all 4 other channels." : "Double booking: Anya and Marc both hold Friday and Saturday."}
      </div>
    </div>
  );
}

const TEAM: { who: string; role: string; color: string; act: string; can: string; time: string }[] = [
  { who: "B", role: "Bleiben", color: "linear-gradient(135deg,#2b37ee,#5b4cf5)", act: "Airbnb booking in: Anya, Fri–Sun. Nights closed on every channel.", can: "Automatic", time: "10:02" },
  { who: "M", role: "Manager", color: "#5b4cf5", act: "Confirms the stay and sets the weekend price.", can: "Calendar & rates", time: "10:05" },
  { who: "C", role: "Co-host", color: "#d6297f", act: "Sends check-in details to Anya on WhatsApp.", can: "Guests & messages", time: "10:09" },
  { who: "S", role: "Staff", color: "#e88a5a", act: "Cleans and readies the room. Marks it ready.", can: "Today's tasks", time: "Fri 12:30" },
  { who: "O", role: "Owner", color: "#121014", act: "Sees ₹12.4k income and profit for the stay.", can: "Everything", time: "Fri 14:00" },
];

function TeamScene() {
  return (
    <div className="lt-scene lt-team">
      <h3 className="lt-title">One property, the whole team in step</h3>
      <div className="lt-teamgrid">
        <div className="lt-card lt-house">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/home/hillside-house.webp" alt="" width={800} height={450} loading="lazy" decoding="async" />
          <b>Hillside Cottage</b>
          <span>3 rooms · Manali · sample</span>
          <div className="lt-avs">
            {TEAM.slice(1).map((t) => (
              <i key={t.who} style={{ background: t.color }} title={t.role}>
                {t.who}
              </i>
            ))}
            <span>4 people · 1 calendar</span>
          </div>
          <div className="lt-roles">
            {TEAM.slice(1).map((t) => (
              <div key={t.role}>
                <b>{t.role}</b>
                <span>{t.can}</span>
              </div>
            ))}
          </div>
        </div>
        <ol className="lt-line">
          {TEAM.map((t, i) => (
            <li key={t.role} style={{ "--d": `${0.35 + i * 0.55}s` } as React.CSSProperties}>
              <i className="lt-av" style={{ background: t.color }}>
                {t.who}
              </i>
              <div className="lt-act">
                <div>
                  <b>{t.role}</b>
                  <em>{t.time}</em>
                </div>
                <span>{t.act}</span>
              </div>
              <span className="lt-done">
                <Icon name="check" size={14} />
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function LaptopStory() {
  const root = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState(0);
  const [visible, setVisible] = useState(false);
  const [hover, setHover] = useState(false);
  const [opened, setOpened] = useState(false);
  const [reduced, setReduced] = useState(false);
  // Set once mounted: only then may the lid start closed (it opens on view), so no-script visitors see it open.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReduced(matchMedia("(prefers-reduced-motion: reduce)").matches);
    setReady(true);
  }, []);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([en]) => {
        setVisible(en.isIntersecting);
        if (en.isIntersecting) setOpened(true);
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || hover || reduced) return;
    const t = setTimeout(() => setScene((s) => (s + 1) % SCENES.length), ADVANCE_MS);
    return () => clearTimeout(t);
  }, [visible, hover, reduced, scene]);

  const key = SCENES[scene].key;
  const status = key === "with" ? ["ok", "Synced"] : key === "without" ? ["bad", "2 bookings, 1 cottage"] : ["team", "Team live"];

  return (
    <div
      ref={root}
      className={`lt${ready ? " lt-ready" : ""}${opened ? " lt-opened" : ""}${visible ? " lt-on" : ""}${hover ? " lt-hold" : ""}`}
      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <div className="lt-tabs" role="tablist" aria-label="See how it works">
        {SCENES.map((s, i) => (
          <button key={s.key} role="tab" aria-selected={i === scene} aria-controls="lt-screen" onClick={() => setScene(i)}>
            <Icon name={s.icon} size={17} fill={i === scene} />
            {s.label}
            {i === scene && !reduced ? <i key={`p${scene}-${hover ? 1 : 0}-${visible ? 1 : 0}`} className="lt-prog" style={{ animationDuration: `${ADVANCE_MS}ms` }} /> : null}
          </button>
        ))}
      </div>

      <div className="lt-stage">
        <div className="lt-lid">
          <div className="lt-bezel">
            <i className="lt-cam" aria-hidden="true" />
            <div className="lt-screen" id="lt-screen" role="tabpanel" aria-label={SCENES[scene].label}>
              <div className="lt-bar">
                <span className="wm">
                  bleiben
                  <i />
                </span>
                <span className={`lt-status ${status[0]}`}>
                  <Icon name={status[0] === "bad" ? "error" : status[0] === "ok" ? "check_circle" : "groups_2"} size={18} fill />
                  {status[1]}
                </span>
              </div>
              {key === "team" ? <TeamScene key="team" /> : <SyncScene key={key} synced={key === "with"} />}
              <i className="lt-glare" aria-hidden="true" />
            </div>
          </div>
        </div>
        <div className="lt-base" aria-hidden="true">
          <i />
        </div>
        <div className="lt-floor" aria-hidden="true" />
      </div>
    </div>
  );
}
