"use client";

import React, { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui";

/**
 * The Bleiben app on a phone, for the homepage hero: the host calendar with
 * property rows, channel bookings, a "today" line and the tab bar. While it is
 * on screen a new booking arrives every few seconds (a notification drops in,
 * a booking bar sweeps across its nights, the prices under it flash), then the
 * week resets and it starts again. Sample properties, guests and prices.
 *
 * Motion cost: one interval while visible, transforms and opacity only, a
 * pointer tilt updated at most once per frame. Off screen or with reduced
 * motion it stays still.
 */

type Ch = "air" | "bdc" | "vrbo" | "dir" | "ag";
const CHANNEL: Record<Ch, { name: string; letter: string; bg: string }> = {
  air: { name: "Airbnb", letter: "A", bg: "#d6297f" },
  bdc: { name: "Booking.com", letter: "B", bg: "#2b37ee" },
  vrbo: { name: "Vrbo", letter: "V", bg: "#5b4cf5" },
  dir: { name: "Direct", letter: "D", bg: "#121014" },
  ag: { name: "Agoda", letter: "a", bg: "#e88a5a" },
};

const DAYS: [string, string][] = [
  ["Wed", "29"],
  ["Thu", "30"],
  ["Fri", "31"],
  ["Sat", "1"],
  ["Sun", "2"],
];

const ROWS: { name: string; thumb: string; price: string }[] = [
  { name: "Cedar Cabin", thumb: "/home/t-cabin.webp", price: "8k" },
  { name: "Lake House", thumb: "/home/t-lake.webp", price: "7k" },
  { name: "Tea Garden Villa", thumb: "/home/t-villa.webp", price: "9.2k" },
  { name: "Riverside Loft", thumb: "/home/t-loft.webp", price: "5.4k" },
  { name: "Old Town Studio", thumb: "/home/t-studio.webp", price: "3.6k" },
];

interface Bk {
  id: string;
  row: number;
  start: number;
  len: number;
  ch: Ch;
  guest: string;
}

/** Already on the calendar when the phone appears. */
const BASE: Bk[] = [
  { id: "b1", row: 0, start: 0, len: 2, ch: "air", guest: "Ishaan" },
  { id: "b2", row: 1, start: 0, len: 1, ch: "bdc", guest: "Leah" },
  { id: "b3", row: 3, start: 1, len: 3, ch: "vrbo", guest: "Kabir" },
  { id: "b4", row: 4, start: 0, len: 2, ch: "dir", guest: "Neha" },
];

/** Arrive one by one while the phone is visible. */
const INCOMING: (Bk & { note: string })[] = [
  { id: "n1", row: 2, start: 1, len: 3, ch: "air", guest: "Zara", note: "Tea Garden Villa · 3 nights" },
  { id: "n2", row: 1, start: 2, len: 2, ch: "ag", guest: "Dev", note: "Lake House · 2 nights" },
  { id: "n3", row: 0, start: 3, len: 2, ch: "bdc", guest: "Marc", note: "Cedar Cabin · 2 nights" },
];
const STEP_MS = 3400;

function Badge({ ch }: { ch: Ch }) {
  const c = CHANNEL[ch];
  return (
    <i className="pp-badge" style={{ background: c.bg }} aria-hidden="true">
      {c.letter}
    </i>
  );
}

export function PmsPhone() {
  const wrap = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState(0); // 0…INCOMING.length (all arrived), then back to 0
  const [toast, setToast] = useState(0);
  const [toastOn, setToastOn] = useState(false);

  // Run only while on screen.
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([en]) => setVisible(en.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const stepRef = useRef(0);
  useEffect(() => {
    if (!visible || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let toastTimer: ReturnType<typeof setTimeout> | undefined;
    const t = setInterval(() => {
      const next = stepRef.current >= INCOMING.length ? 0 : stepRef.current + 1;
      stepRef.current = next;
      setStep(next);
      if (next > 0) {
        setToast(next - 1);
        setToastOn(true);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => setToastOn(false), 2300);
      }
    }, STEP_MS);
    return () => {
      clearInterval(t);
      clearTimeout(toastTimer);
    };
  }, [visible]);

  // Pointer tilt (fine pointers only), at most one style write per frame.
  useEffect(() => {
    const el = wrap.current;
    if (!el || !visible || !matchMedia("(pointer: fine)").matches || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const r = el.getBoundingClientRect();
        const x = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2)));
        const y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2)));
        el.style.setProperty("--ry", `${(x * 9).toFixed(2)}deg`);
        el.style.setProperty("--rx", `${(-y * 6).toFixed(2)}deg`);
      });
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
    };
  }, [visible]);

  const bookings = [...BASE, ...INCOMING.slice(0, step)];
  const fresh = step > 0 ? INCOMING[step - 1] : null;
  // The last notification stays rendered while it slides away.
  const shown = INCOMING[toast];

  return (
    <div ref={wrap} className={`pp${visible ? " pp-on" : ""}`} role="img" aria-label="The Bleiben app on a phone: a calendar of five properties with bookings from Airbnb, Booking.com, Vrbo, Agoda and direct guests (sample).">
      <div className="pp-glow" aria-hidden="true" />
      <svg className="pp-orbit" viewBox="0 0 400 400" aria-hidden="true">
        <defs>
          <linearGradient id="pp-g" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#ff6fc8" />
            <stop offset=".5" stopColor="#ff9a6a" />
            <stop offset="1" stopColor="#5b4cf5" />
          </linearGradient>
        </defs>
        <circle cx="200" cy="200" r="186" />
        <circle cx="200" cy="200" r="150" className="pp-o2" />
        <circle cx="200" cy="14" r="5" className="pp-sat" />
      </svg>

      <div className="pp-chip pp-c1" aria-hidden="true">
        <i className="pp-live" />
        All channels in sync
      </div>
      <div className="pp-chip pp-c2" aria-hidden="true">
        <b>+₹18.4k</b>
        <span>this week</span>
      </div>

      <div className="pp-tilt">
        <div className="pp-phone" aria-hidden="true">
          <div className="pp-island" />
          <div className="pp-screen">
            <div className="pp-status">
              <span>12:20</span>
              <span className="pp-dots">•••</span>
            </div>

            <div className={`pp-toast${toastOn ? " in" : ""}`}>
              <Badge ch={shown.ch} />
              <span>
                <b>{`New ${CHANNEL[shown.ch].name} booking`}</b>
                <span>{`${shown.guest} · ${shown.note}`}</span>
              </span>
            </div>

            <div className="pp-head">
              <b>Calendar</b>
              <span>
                <Icon name="search" size={20} />
                <Icon name="sell" size={19} />
              </span>
            </div>
            <div className="pp-chips">
              <span className="on">All · 5</span>
              <span className="pk">Bulk pricing</span>
              <span className="lv">Whole home</span>
            </div>

            <div className="pp-grid">
              <div className="pp-days">
                <span />
                {DAYS.map(([d, n], i) => (
                  <span key={n} className={i === 0 ? "today" : undefined}>
                    {d}
                    <b>{n}</b>
                  </span>
                ))}
              </div>
              <div className="pp-rows">
                <div className="pp-now" />
                {ROWS.map((r, ri) => (
                  <div key={r.name} className="pp-row">
                    <div className="pp-prop">
                      {/* Small static thumbnails (112px WebP, ~3 KB). */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.thumb} alt="" width={56} height={56} decoding="async" />
                      <span>{r.name}</span>
                    </div>
                    {bookings
                      .filter((b) => b.row === ri)
                      .map((b, bi) => (
                        <span
                          key={b.id}
                          className={`pp-bar${fresh?.id === b.id ? " fresh" : ""}`}
                          style={{ gridColumn: `${b.start + 2} / span ${b.len}`, background: CHANNEL[b.ch].bg, animationDelay: b.id.startsWith("b") ? `${0.5 + (ri + bi) * 0.12}s` : "0s" }}
                        >
                          <Badge ch={b.ch} />
                          {b.len > 1 ? b.guest : null}
                        </span>
                      ))}
                    {DAYS.map(([, n], di) => {
                      const flash = fresh && fresh.row === ri && di >= fresh.start && di < fresh.start + fresh.len;
                      return (
                        <span key={`${n}-${flash ? step : 0}`} className={`pp-price${flash ? " flash" : ""}`} style={{ gridColumn: di + 2 }}>
                          {r.price}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            <div className="pp-tabs">
              <Icon name="home" size={22} />
              <span className="on">
                <Icon name="calendar_month" size={22} />
              </span>
              <Icon name="holiday_village" size={22} />
              <Icon name="person" size={22} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
