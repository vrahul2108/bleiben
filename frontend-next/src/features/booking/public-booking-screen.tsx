"use client";

import React, { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useApp, useAuth } from "@/components/app-provider";
import { MapView } from "@/components/map-view";
import { BleibenWordmark } from "@/components/brand";
import { AccountMenu } from "@/components/account-menu";
import { pickDateRange } from "@/components/date-picker";
import { Button, Icon, IconButton, TextField, useWidth } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { addDays, DateRange, daysBetween, daysInMonth, MONTHS, sameDay, today as todayDate, ymd } from "@/lib/dates";
import { filters, optionalEmail, requiredName, requiredPhone } from "@/lib/inputRules";
import { openRazorpayCheckout } from "@/lib/razorpay";
import { money, prettyDate } from "../bookings/api";
import { FROM_STAYS_KEY } from "../marketplace/stays-screen";
import { GuestCount, guestLabel, pickGuests } from "../marketplace/guests";

type Step = "browse" | "details" | "pay" | "done";

const LABELS: Record<string, string> = { wifi: "Wi-Fi", tv: "TV", ac: "AC", hot_water: "Hot water", ev_charger: "EV charger", bbq: "BBQ grill" };
const pretty = (v: string) => LABELS[v.toLowerCase()] ?? v.replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase());

/**
 * Guest-facing direct booking page (`/p/<slug>`): guest selects dates →
 * enters details → Bleiben holds the room → payment is verified → the
 * reservation is confirmed. No login needed.
 */
export function PublicBookingScreen({ slug, initialRange, initialGuests }: { slug: string; initialRange: DateRange | null; initialGuests: GuestCount | null }) {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const width = useWidth();
  const [stay, setStay] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dates, setDates] = useState<DateRange | null>(initialRange);
  const [adults, setAdults] = useState(initialGuests?.adults ?? 2);
  const [children, setChildren] = useState(initialGuests?.children ?? 0);
  const [infants, setInfants] = useState(initialGuests?.infants ?? 0);
  const [pets, setPets] = useState(initialGuests?.pets ?? 0);
  const [days, setDays] = useState<Record<string, Json>>({});
  const [calMonth, setCalMonth] = useState<Date>(() => {
    const d = initialRange?.start ?? new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [calStart, setCalStart] = useState<Date | null>(null);
  const [showAllAbout, setShowAllAbout] = useState(false);
  const [quotes, setQuotes] = useState<Record<number, Json>>({});
  const [quoting, setQuoting] = useState(false);
  const [roomId, setRoomId] = useState<number | null>(null);
  const [step, setStep] = useState<Step>("browse");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState<Json | null>(null);
  const [payment, setPayment] = useState<Json | null>(null);
  const [payDirect, setPayDirect] = useState<Json | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [payMessage, setPayMessage] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const roomRef = useRef(roomId);
  roomRef.current = roomId;

  // "Choose a room below to continue": take the guest to the room list and highlight it.
  const [flashRooms, setFlashRooms] = useState(false);
  const scrollToRooms = useCallback(() => {
    document.getElementById("choose-room")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFlashRooms(true);
    setTimeout(() => setFlashRooms(false), 1800);
  }, []);
  const needsRoom = step === "browse" && dates != null && roomId == null && !quoting && Object.values(quotes).some((x) => x.available === true);
  // Not on first load (the page opens with tonight's dates already set): only once the
  // guest has changed dates or guests and the new prices are in.
  const firstQuote = useRef(true);
  useEffect(() => {
    if (quoting || Object.keys(quotes).length === 0) return;
    if (firstQuote.current) {
      firstQuote.current = false;
      return;
    }
    if (needsRoom) scrollToRooms();
  }, [needsRoom, quoting, quotes, scrollToRooms]);
  const base = `/api/public/stays/${encodeURIComponent(slug)}`;

  const load = useCallback(async () => {
    try {
      setStay(await app.api.get(base));
    } catch (e) {
      setError(e instanceof ApiException ? e.message : "This booking page could not load.");
    }
  }, [app.api, base]);

  /** Availability for the two months on screen. */
  const loadDays = useCallback(
    async (m: Date) => {
      try {
        const r = await app.api.get(`${base}/availability?from=${ymd(m)}&days=62`);
        setDays(Object.fromEntries(((r.days as Json[]) ?? []).map((d) => [d.date as string, d])));
      } catch {
        // Calendar shows no availability marks if this fails.
      }
    },
    [app.api, base],
  );

  const quote = useCallback(
    async (d: DateRange | null = dates, a = adults, c = children) => {
      if (!d) return;
      setQuoting(true);
      try {
        const r = await app.api.post(`${base}/quote`, { check_in: ymd(d.start), check_out: ymd(d.end), adults: a, children: c }, { auth: false });
        const qs: Record<number, Json> = Object.fromEntries(((r.rooms as Json[]) ?? []).map((q) => [Number(q.room_id), q]));
        setQuotes(qs);
        let rid = roomRef.current;
        if (rid != null && qs[rid]?.available !== true) rid = null;
        // One free room (e.g. an entire place): pick it so the guest can book straight away.
        const free = Object.entries(qs).filter(([, v]) => v.available === true);
        if (rid == null && free.length === 1) rid = Number(free[0][0]);
        setRoomId(rid);
      } catch (e) {
        app.snack(e instanceof ApiException ? e.message : "Could not check prices");
      } finally {
        setQuoting(false);
      }
    },
    [app, base, dates, adults, children],
  );

  // Signed in: start the guest form from the account, so the stay shows in Trips.
  useEffect(() => {
    if (!auth.ready || !auth.isSignedIn) return;
    const n = auth.displayName.trim();
    if (n && !n.includes("@") && n !== "Guest") setName((v) => v || n);
    if (auth.email) setEmail((v) => v || auth.email);
    if (auth.phone) setPhone((v) => v || auth.phone);
  }, [auth, auth.ready, auth.isSignedIn]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load().then(() => {
      quote();
      loadDays(calMonth);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(
    () => () => {
      if (tickRef.current) clearInterval(tickRef.current);
    },
    [],
  );

  const changeGuests = async () => {
    const g = await pickGuests(app, { adults, children, infants, pets }, stay?.max_guests ?? null);
    if (!g) return;
    setAdults(g.adults);
    setChildren(g.children);
    setInfants(g.infants);
    setPets(g.pets);
    quote(dates, g.adults, g.children);
  };

  /** Tap days in the availability calendar: first tap = check-in, second = check-out. */
  const tapDay = (d: Date) => {
    if (calStart == null || !(d > calStart)) {
      setCalStart(d);
      return;
    }
    const r = { start: calStart, end: d };
    setDates(r);
    setCalStart(null);
    quote(r);
  };

  const pickDates = async () => {
    const now = todayDate();
    const r = await pickDateRange(app, { firstDate: now, lastDate: addDays(now, 540), initial: dates, help: "Check-in and check-out", startLabel: "Check-in", endLabel: "Check-out", requireNights: true });
    if (!r || !(r.end > r.start)) return;
    setDates(r);
    quote(r);
  };

  const startTimer = () => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = setInterval(() => setTick((t) => t + 1), 1000);
  };

  const nameErr = requiredName(name);
  const phoneErr = requiredPhone(phone);
  const emailErr = optionalEmail(email);
  const book = async () => {
    setSubmitted(true);
    if (nameErr || phoneErr || emailErr) return;
    setBusy(true);
    try {
      const r = await app.api.post(
        `${base}/book`,
        { room_id: roomId, check_in: ymd(dates!.start), check_out: ymd(dates!.end), adults, children, infants, pets, guest: { name: name.trim(), phone: phone.trim(), email: email.trim() }, notes: notes.trim() },
        // Sends the sign-in (when there is one) so the booking is linked to the guest's Trips.
      );
      setBooking(r.booking);
      setToken(r.token);
      setPayment(r.payment ?? null);
      setPayDirect(r.pay_direct ?? null);
      setStep(r.payment == null ? "done" : "pay");
      if (r.payment != null) startTimer();
    } catch (e) {
      app.snack(e instanceof ApiException ? e.message : "Could not book. Please try again.");
      quote();
    } finally {
      setBusy(false);
    }
  };

  const holdLeft = () => {
    const iso = booking?.hold_expires_at as string | undefined;
    if (!iso) return 0;
    return Math.max(0, new Date(iso).getTime() - Date.now());
  };

  const pay = async (p: Json = payment!) => {
    setBusy(true);
    setPayMessage(null);
    try {
      let body: Record<string, Json>;
      if (p.provider === "test") {
        const ok = await app.openDialog<boolean>(
          (close) => (
            <>
              <div className="dialog-title">Test payment</div>
              <div className="dialog-body" style={{ whiteSpace: "pre-line" }}>{`This host is in test mode — no real money moves.\nAmount: ${money(Number(p.amount))}`}</div>
              <div className="dialog-actions">
                <Button id="test-fail" kind="text" onClick={() => close(false)}>
                  Simulate failure
                </Button>
                <Button id="test-pay" kind="text" onClick={() => close(true)}>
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
        const r = await openRazorpayCheckout({
          keyId: p.key_id,
          orderId: p.order_id,
          amountPaise: Math.round(Number(p.amount) * 100),
          name: stay?.title ?? "Booking",
          description: `Booking ${booking?.code}`,
          prefillName: name.trim(),
          prefillEmail: email.trim(),
          prefillPhone: phone.trim(),
        });
        if (r == null) return; // closed the window
        body = "error" in r ? { error: { description: r.error } } : r;
      }
      const v = await app.api.post(`/api/public/payments/${p.attempt_id}/verify`, { ...body, token }, { auth: false });
      setBooking(v.booking);
      setPayMessage(v.message ?? null);
      if (v.payment_status !== "failed") {
        setStep("done");
        if (tickRef.current) clearInterval(tickRef.current);
      }
    } catch (e) {
      app.snack(e instanceof ApiException ? e.message : "Payment could not be checked. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const retry = async () => {
    setBusy(true);
    try {
      const r = await app.api.post(`/api/public/bookings/${booking!.code}/retry-payment`, { token }, { auth: false });
      setPayment(r);
      setPayMessage(null);
      await pay(r);
    } catch (e) {
      app.snack(e instanceof ApiException ? e.message : "Could not start the payment");
    } finally {
      setBusy(false);
    }
  };

  const toStays = () => {
    let fromStays = false;
    try {
      fromStays = sessionStorage.getItem(FROM_STAYS_KEY) === "1";
      sessionStorage.removeItem(FROM_STAYS_KEY);
    } catch {
      /* ignore */
    }
    if (fromStays) router.back();
    else router.push("/stays");
  };

  const gallery = (photos: string[], start: number) => app.openDialog<void>((close) => <Gallery photos={photos} start={start} close={close} />, { width: "100vw", style: { background: "#000", borderRadius: 0, maxHeight: "100vh", height: "100vh" } });

  // ── Header ──
  /** Price per night: the chosen room's quote for the dates, else the cheapest room. */
  const nightly = (s: Json) => {
    const q = roomId == null ? null : quotes[roomId];
    if (q != null) return Number(q.total) / Number(q.nights);
    return ((s.rooms as Json[]) ?? []).reduce<number | null>((m, r) => (m == null || Number(r.price_from) < m ? Number(r.price_from) : m), null) ?? 0;
  };

  const header = (s: Json, wide: boolean) => {
    const photos = (s.photos as string[]) ?? [];
    const img = (i: number, r = 0) => (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={mediaUrl(photos[i])} alt="" onClick={() => gallery(photos, i)} style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: r, cursor: "pointer", display: "block", background: "var(--sage)" }} />
    );
    let gal: ReactNode;
    if (photos.length === 0)
      gal = (
        <div className="center" style={{ height: 220, background: "var(--sage)", borderRadius: 16 }}>
          <Icon name="home_work" size={48} color="var(--forest)" />
        </div>
      );
    else if (wide && photos.length >= 5)
      gal = (
        <div className="row" style={{ height: 400, gap: 8, borderRadius: 16, overflow: "hidden", alignItems: "stretch" }}>
          <div style={{ flex: 2 }}>{img(0)}</div>
          <div className="col" style={{ flex: 1, gap: 8 }}>
            <div className="grow">{img(1)}</div>
            <div className="grow">{img(2)}</div>
          </div>
          <div className="col" style={{ flex: 1, gap: 8 }}>
            <div className="grow">{img(3)}</div>
            <div className="grow">{img(4)}</div>
          </div>
        </div>
      );
    else gal = <div style={{ height: wide ? 400 : 240 }}>{img(0, 16)}</div>;
    return (
      <div className="col">
        <div className="wrap" style={{ fontSize: 13 }}>
          <button onClick={toStays} style={{ background: "none", border: "none", padding: 0, color: "var(--forest)", textDecoration: "underline", cursor: "pointer", fontSize: 13 }}>
            Stays
          </button>
          {`${s.city ?? ""}` ? <span className="muted">{`  ›  ${s.city}`}</span> : null}
          <span className="muted ellipsis">{`  ›  ${s.title}`}</span>
        </div>
        <div className="row" style={{ marginTop: 10, gap: 16, alignItems: "flex-start" }}>
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="display" style={{ fontSize: wide ? 32 : 26, fontWeight: 600 }}>
              {s.title}
            </div>
            <div style={{ color: "var(--muted)", fontSize: 14.5, marginTop: 2 }}>{[s.location, "India"].filter((e) => e != null && `${e}`).join(", ")}</div>
          </div>
          {wide ? (
            <div id="title-price" style={{ flexShrink: 0, textAlign: "right", paddingTop: 4 }}>
              <span style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 28, fontWeight: 600 }}>{money(Math.round(nightly(s)))}</span>
              <span className="muted"> night</span>
            </div>
          ) : null}
        </div>
        <div style={{ position: "relative", marginTop: 14 }}>
          {gal}
          {photos.length > 1 ? (
            <button id="view-photos" onClick={() => gallery(photos, 0)} className="btn" style={{ position: "absolute", right: 14, bottom: 14, background: "#fff", color: "var(--ink)", minHeight: 38, boxShadow: "0 2px 6px rgba(0,0,0,.2)" }}>
              <Icon name="photo_library" size={18} />
              {`View ${photos.length} photos`}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const section = (t: string, children: ReactNode, id?: string) => (
    <div id={id}>
      <hr className="divider" style={{ margin: "20px 0" }} />
      <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 20, fontWeight: 600, marginBottom: 10 }}>{t}</div>
      {children}
    </div>
  );
  const rule = (icon: string, text: string) => (
    <div key={text} className="row" style={{ gap: 10, padding: "4px 0" }}>
      <Icon name={icon} size={20} color="var(--ink-soft)" />
      <span>{text}</span>
    </div>
  );

  // ── Availability calendar ──
  const availabilityCalendar = (wide: boolean) => {
    const today = todayDate();
    const shown = wide ? 2 : 1;
    const calDay = (d: Date) => {
      const key = ymd(d);
      const info = days[key];
      const past = d < today;
      const taken = info != null && info.available !== true;
      const start = calStart ?? dates?.start ?? null;
      const end = calStart == null ? (dates?.end ?? null) : null;
      const isEdge = sameDay(start, d) || sameDay(end, d);
      const inside = start != null && end != null && d > start && d < end;
      const enabled = !past && (!taken || (start != null && calStart != null && d > start));
      return (
        <button
          key={key}
          id={`cal-${key}`}
          disabled={!enabled}
          onClick={() => tapDay(d)}
          style={{
            margin: 2,
            aspectRatio: "1.15",
            borderRadius: 8,
            border: "none",
            background: isEdge ? "var(--forest)" : inside ? "var(--sage)" : past || taken ? "#EDEBE7" : "#fff",
            color: isEdge ? "#fff" : past || taken ? "var(--hint)" : "var(--ink)",
            fontWeight: isEdge ? 700 : 500,
            fontSize: 13.5,
            textDecoration: taken && !past ? "line-through" : undefined,
            cursor: enabled ? "pointer" : "default",
          }}
        >
          {d.getDate()}
        </button>
      );
    };
    const month = (m: Date) => {
      const n = daysInMonth(m.getFullYear(), m.getMonth());
      const lead = new Date(m.getFullYear(), m.getMonth(), 1).getDay(); // Sunday first
      return (
        <div key={ymd(m)} className="grow col">
          <div style={{ textAlign: "center", fontWeight: 700, marginBottom: 6 }}>{`${MONTHS[m.getMonth()]} ${m.getFullYear()}`}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0,1fr))" }}>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((w) => (
              <div key={w} style={{ textAlign: "center", fontSize: 12, color: "var(--muted)", fontWeight: 600, padding: "6px 0" }}>
                {w}
              </div>
            ))}
            {Array.from({ length: lead }, (_, i) => (
              <div key={`l${i}`} />
            ))}
            {Array.from({ length: n }, (_, i) => calDay(new Date(m.getFullYear(), m.getMonth(), i + 1)))}
          </div>
        </div>
      );
    };
    const canBack = calMonth >= new Date(today.getFullYear(), today.getMonth() + 1, 1);
    const legend = (c: string, t: string, border = false) => (
      <span key={t} className="row" style={{ gap: 5 }}>
        <span style={{ width: 12, height: 12, borderRadius: 3, background: c, border: border ? "1px solid var(--border)" : undefined }} />
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{t}</span>
      </span>
    );
    return (
      <div className="col">
        <div className="row">
          <IconButton
            icon="chevron_left"
            title="Previous month"
            disabled={!canBack}
            onClick={() => {
              const m = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1);
              setCalMonth(m);
              loadDays(m);
            }}
          />
          <span className="grow" />
          <span className="wrap" style={{ gap: 14 }}>
            {legend("var(--forest)", "Selected")}
            {legend("#fff", "Available", true)}
            {legend("#EDEBE7", "Not available")}
          </span>
          <span className="grow" />
          <IconButton
            icon="chevron_right"
            title="Next month"
            onClick={() => {
              const m = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1);
              setCalMonth(m);
              loadDays(m);
            }}
          />
        </div>
        <div className="row" style={{ alignItems: "flex-start", gap: 28 }}>
          {Array.from({ length: shown }, (_, i) => month(new Date(calMonth.getFullYear(), calMonth.getMonth() + i, 1)))}
        </div>
        {dates != null || calStart != null ? (
          <div style={{ textAlign: "right" }}>
            <Button
              kind="text"
              onClick={() => {
                setDates(null);
                setCalStart(null);
                setQuotes({});
                setRoomId(null);
              }}
            >
              Clear dates
            </Button>
          </div>
        ) : null}
      </div>
    );
  };

  const roomTile = (r: Json) => {
    const id = Number(r.id);
    const q = quotes[id];
    const selected = roomId === id;
    const available = q?.available === true;
    // The room type's own photos (uploaded in the listing wizard's Rooms & rates).
    const photos = ((r.photos as string[]) ?? []).filter(Boolean);
    const shown = photos.slice(0, 4);
    return (
      <div key={id} id={`room-${id}`} className="col" style={{ marginBottom: 10, padding: 14, background: "#fff", border: `${selected ? 2 : 1}px solid ${selected ? "var(--forest)" : "var(--line)"}`, borderRadius: "var(--r-card)", boxShadow: "var(--elev-1)", gap: 12 }}>
        {photos.length ? (
          <div className="room-photos" style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(shown.length, 2)}, minmax(0, 1fr))`, gap: 6 }}>
            {shown.map((u, i) => (
              <button
                key={u}
                onClick={() => gallery(photos, i)}
                aria-label={`${r.name} photo ${i + 1} of ${photos.length}`}
                style={{ position: "relative", padding: 0, border: "none", cursor: "zoom-in", aspectRatio: "4 / 3", borderRadius: 10, overflow: "hidden", background: "var(--sage)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaUrl(u)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                {i === shown.length - 1 && photos.length > shown.length ? (
                  <span className="center" style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,.45)", color: "#fff", fontWeight: 700, fontSize: 15 }}>{`+${photos.length - shown.length} photos`}</span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
      <div className="row" style={{ gap: 8 }}>
        <div className="grow">
          <div style={{ fontSize: 16, fontWeight: 700 }}>{r.name}</div>
          <div style={{ color: "var(--muted)", fontSize: 13.5 }}>{`Up to ${r.max_guests} guests · from ${money(Number(r.price_from))} / night`}</div>
          {q != null ? <div style={{ fontWeight: 600, color: available ? "var(--forest)" : "var(--danger)" }}>{available ? `${q.nights} night(s) · ${money(Number(q.total))}` : (q.reason ?? "Not available")}</div> : null}
        </div>
        {step === "browse" ? (
          <Button id={`select-room-${id}`} kind="outline" small disabled={dates != null && !available} onClick={() => (dates == null ? pickDates() : setRoomId(id))}>
            {dates == null ? "Pick dates" : selected ? "Selected" : "Select"}
          </Button>
        ) : null}
      </div>
      </div>
    );
  };

  const details = (s: Json, wide: boolean) => {
    const amenities = ((s.amenities as string[]) ?? []).map((e) => pretty(`${e}`));
    const rules = s.house_rules ?? {};
    const host = s.host ?? {};
    const hostName = `${host.name ?? ""}`.trim();
    const joined = host.joined ? new Date(host.joined) : null;
    const facts = [
      ...(Number(s.max_guests ?? 0) > 0 ? [`${s.max_guests} Guests`] : []),
      ...(s.bedrooms != null ? [`${s.bedrooms} Bedroom${s.bedrooms === 1 ? "" : "s"}`] : []),
      ...(s.beds != null ? [`${s.beds} Bed${s.beds === 1 ? "" : "s"}`] : []),
      ...(s.bathrooms != null ? [`${s.bathrooms} Bathroom${s.bathrooms === 1 ? "" : "s"}`] : []),
    ].join(" · ");
    const desc = `${s.description ?? ""}`.trim();
    const lat = typeof s.lat === "number" ? s.lat : null;
    const lng = typeof s.lng === "number" ? s.lng : null;
    const n = dates ? daysBetween(dates.start, dates.end) : 0;
    const nightsLabel = dates == null ? "Select your dates" : `${n} night${n === 1 ? "" : "s"} in ${s.city ?? s.title}`;
    return (
      <div className="col">
        <div className="row" style={{ gap: 12 }}>
          <span className="avatar" style={{ width: 48, height: 48, background: "var(--sage)", color: "var(--forest)" }}>
            {hostName ? hostName[0].toUpperCase() : "H"}
          </span>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{`Entire ${`${s.property_type ?? "stay"}`.toLowerCase()} hosted by ${hostName || "your host"}`}</div>
            {facts ? <div style={{ color: "var(--muted)", fontSize: 13.5 }}>{facts}</div> : null}
          </div>
        </div>
        {desc
          ? section(
              "About this place",
              <>
                <div style={{ fontSize: 15, lineHeight: 1.55, whiteSpace: "pre-wrap", ...(showAllAbout ? {} : { display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{desc}</div>
                {desc.length > 260 ? (
                  <Button kind="text" style={{ paddingLeft: 0 }} onClick={() => setShowAllAbout(!showAllAbout)}>
                    {showAllAbout ? "Show less" : "Show more ›"}
                  </Button>
                ) : null}
              </>,
            )
          : null}
        {amenities.length
          ? section(
              "What this place offers",
              <>
                <div className="wrap" style={{ rowGap: 10 }}>
                  {amenities.slice(0, 6).map((a) => (
                    <div key={a} className="row" style={{ width: 260, gap: 10 }}>
                      <Icon name="check_circle" size={20} color="var(--forest)" />
                      <span>{a}</span>
                    </div>
                  ))}
                </div>
                {amenities.length > 6 ? (
                  <Button
                    id="all-amenities"
                    kind="outline"
                    style={{ marginTop: 12 }}
                    onClick={() =>
                      app.openDialog<void>(
                        (close) => (
                          <>
                            <div className="dialog-title">What this place offers</div>
                            <div className="dialog-body" style={{ maxHeight: "60vh", overflow: "auto" }}>
                              {amenities.map((a) => (
                                <div key={a} className="row" style={{ gap: 16, padding: "8px 0" }}>
                                  <Icon name="check_circle" color="var(--forest)" />
                                  {a}
                                </div>
                              ))}
                            </div>
                            <div className="dialog-actions">
                              <Button kind="text" onClick={() => close()}>
                                Close
                              </Button>
                            </div>
                          </>
                        ),
                        { width: 468 },
                      )
                    }
                  >
                    {`Show all ${amenities.length} amenities`}
                  </Button>
                ) : null}
              </>,
            )
          : null}
        <div
          style={{
            scrollMarginTop: 90,
            borderRadius: 14,
            transition: "box-shadow .3s ease, background-color .3s ease",
            boxShadow: flashRooms ? "0 0 0 3px var(--forest)" : "0 0 0 0 transparent",
            backgroundColor: flashRooms ? "var(--sage)" : "transparent",
            padding: flashRooms ? "0 10px 10px" : 0,
          }}
          id="choose-room"
        >
          {section("Choose your room", <>{((s.rooms as Json[]) ?? []).map(roomTile)}</>)}
        </div>
        {section(
          nightsLabel,
          <>
            {dates ? <div className="muted">{`${prettyDate(ymd(dates.start), true)} – ${prettyDate(ymd(dates.end), true)}`}</div> : null}
            {calStart ? <div style={{ color: "var(--forest)", fontWeight: 600 }}>Now pick your check-out day</div> : null}
            <div style={{ height: 10 }} />
            {availabilityCalendar(wide)}
          </>,
          "availability",
        )}
        {lat != null && lng != null
          ? section(
              "Where you'll be",
              <>
                <div style={{ height: 320, borderRadius: 14, overflow: "hidden" }}>
                  <MapView pins={[{ lat, lng }]} center={[lat, lng]} zoom={13} />
                </div>
                <div style={{ fontWeight: 600, marginTop: 8 }}>{`${s.location}`}</div>
              </>,
            )
          : null}
        {`${s.cancellation_policy ?? ""}`
          ? section(
              "Cancellation policy",
              <>
                <div style={{ fontWeight: 600 }}>{`${pretty(`${s.cancellation_policy}`)} policy`}</div>
                {`${s.cancellation_policy_text ?? ""}` ? <div style={{ color: "var(--muted)", lineHeight: 1.5 }}>{`${s.cancellation_policy_text}`}</div> : null}
              </>,
            )
          : null}
        {section(
          "House rules",
          <>
            {`${s.check_in_time ?? ""}` ? rule("login", `Check-in from ${s.check_in_time}`) : null}
            {`${s.check_out_time ?? ""}` ? rule("logout", `Check-out by ${s.check_out_time}`) : null}
            {rule("pets", rules.petsAllowed === true ? "Pets allowed" : "No pets")}
            {rule("smoke_free", rules.smokingAllowed === true ? "Smoking allowed" : "No smoking")}
            {rule("celebration", rules.partiesAllowed === true ? "Parties and events allowed" : "No parties or events")}
            {`${rules.additionalRules ?? ""}` ? rule("info", `${rules.additionalRules}`) : null}
          </>,
        )}
        {section(
          "Host information",
          <>
            <div className="row" style={{ gap: 12 }}>
              <span className="avatar" style={{ width: 52, height: 52, background: "var(--sage)", color: "var(--forest)", fontSize: 18 }}>
                {hostName ? hostName[0].toUpperCase() : "H"}
              </span>
              <div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{`Hosted by ${hostName || "your host"}`}</div>
                {joined && !isNaN(joined.getTime()) ? <div className="muted">{`Joined in ${MONTHS[joined.getMonth()]} ${joined.getFullYear()}`}</div> : null}
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--hint)", marginTop: 10 }}>Booked directly with the host · powered by Bleiben</div>
          </>,
        )}
      </div>
    );
  };

  const line = (a: string, b: string, bold = false) => (
    <div key={a} className="row" style={{ padding: "3px 0" }}>
      <span className="grow" style={{ fontWeight: bold ? 700 : 400 }}>
        {a}
      </span>
      <span style={{ fontWeight: bold ? 700 : 500 }}>{b}</span>
    </div>
  );

  // ── Booking panel ──
  const panel = (s: Json) => {
    const mode = s.booking_mode as string;
    const card = (child: ReactNode) => (
      <div id="booking-card" style={{ padding: 24, background: "#fff", border: "1px solid var(--line)", borderRadius: 20, boxShadow: "var(--elev-2)" }}>
        {child}
      </div>
    );
    if (mode === "closed") return card(<div className="muted">This stay isn&apos;t taking online bookings right now. Please contact the host.</div>);
    if (step === "done") return card(doneView());
    if (step === "pay") return card(payView());
    if (step === "details") return card(guestForm(mode));
    const q = roomId == null ? null : quotes[roomId];
    const rooms = (s.rooms as Json[]) ?? [];
    const perNight = nightly(s);
    const box = (label: string, value: string, onTap: () => void, id: string) => (
      <button id={id} onClick={onTap} className="col grow" style={{ padding: "9px 12px", border: "1px solid var(--border)", borderRadius: 10, background: "#fff", cursor: "pointer", textAlign: "left", minWidth: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>{label}</span>
        <span className="ellipsis" style={{ fontWeight: 600 }}>
          {value}
        </span>
      </button>
    );
    const g: GuestCount = { adults, children, infants, pets };
    const qs = Object.values(quotes);
    const adv = Number(s.advance_percent ?? 0);
    return card(
      <div className="col">
        <div>
          {q == null ? <span className="muted">From </span> : null}
          <span style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 24, fontWeight: 600 }}>{money(Math.round(perNight))}</span>
          <span className="muted"> / night</span>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 14 }}>
          {box("Check-In Date", dates == null ? "Add date" : prettyDate(ymd(dates.start), true), pickDates, "pick-dates")}
          {box("Check-Out Date", dates == null ? "Add date" : prettyDate(ymd(dates.end), true), pickDates, "pick-checkout")}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          {box("Guests", guestLabel(g), changeGuests, "pick-guests")}
        </div>
        {quoting ? (
          <div className="progress" style={{ marginTop: 8, height: 2 }}>
            <div style={{ width: "40%" }} />
          </div>
        ) : null}
        {dates != null && !quoting && qs.length && qs.every((x) => x.available !== true) ? <div style={{ color: "var(--danger)", paddingTop: 10 }}>No rooms are free for these dates and guests. Try other dates.</div> : null}
        {dates != null && roomId == null && qs.some((x) => x.available === true) ? (
          <button
            id="go-to-rooms"
            onClick={scrollToRooms}
            className="row"
            style={{ gap: 4, color: "var(--forest)", fontWeight: 600, paddingTop: 10, background: "none", border: "none", padding: "10px 0 0", cursor: "pointer", textAlign: "left", textDecoration: "underline", textUnderlineOffset: 3 }}
          >
            {rooms.length === 1 ? "Select the room below to continue." : "Choose a room below to continue."}
            <Icon name="arrow_downward" size={16} />
          </button>
        ) : null}
        {q != null ? (
          <>
            <hr className="divider" style={{ margin: "13px 0" }} />
            {line(`${money(Number(q.stay) / Number(q.nights))} × ${q.nights} night${q.nights === 1 ? "" : "s"}`, money(Number(q.stay)))}
            {Number(q.extra_guest_charge) > 0 ? line("Extra guests", money(Number(q.extra_guest_charge))) : null}
            {q.tax != null && (q.tax as Json).inclusive !== true ? line(`${(q.tax as Json).label}`, money(Number((q.tax as Json).amount))) : null}
            <hr className="divider" style={{ margin: "9px 0" }} />
            {line("Total Price", money(Number(q.total)), true)}
            {q.tax != null && (q.tax as Json).inclusive === true ? <div style={{ fontSize: 13, color: "var(--muted)" }}>{`Includes ${money(Number((q.tax as Json).amount))} ${`${(q.tax as Json).label}`.replace(" (included)", "")}`}</div> : null}
            {mode === "instant" && adv > 0 && adv < 100 ? <div style={{ fontSize: 13, color: "var(--muted)" }}>{`Pay ${adv}% now (${money(Math.ceil((Number(q.total) * adv) / 100))}), the rest at the property.`}</div> : null}
          </>
        ) : null}
        <div style={{ height: 16 }} />
        <Button id="continue-booking" block disabled={q == null && dates != null && !qs.some((x) => x.available === true)} onClick={() => (q != null ? setStep("details") : dates != null ? scrollToRooms() : pickDates())}>
          {q != null ? (mode === "instant" ? "Complete Booking" : "Reserve") : dates == null ? "Check availability" : "Select a room"}
        </Button>
        <div style={{ marginTop: 8, textAlign: "center", fontSize: 12.5, color: "var(--muted)" }}>{mode === "instant" ? "You pay securely online; the booking is confirmed right away." : "You won't be charged yet — the host confirms first."}</div>
      </div>,
    );
  };

  const show = (k: string) => submitted || touched[k];
  const guestForm = (mode: string) => {
    const q = quotes[roomId!];
    const room = ((stay!.rooms as Json[]) ?? []).find((r) => Number(r.id) === roomId);
    return (
      <div className="col" style={{ gap: 10 }}>
        <div className="row">
          <IconButton icon="arrow_back" title="Back" onClick={() => setStep("browse")} />
          <span style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 20, fontWeight: 600 }}>Your details</span>
        </div>
        <div className="muted">{`${room?.name} · ${prettyDate(ymd(dates!.start))} → ${prettyDate(ymd(dates!.end), true)} · ${money(Number(q.total))}`}</div>
        <TextField id="guest-name" label="Full name" placeholder="Letters only" value={name} onChange={setName} filter={filters.name} onBlur={() => setTouched((t) => ({ ...t, name: true }))} error={show("name") || name ? nameErr : null} />
        <TextField id="guest-phone" label="Phone (WhatsApp)" placeholder="+91 98765 43210" value={phone} onChange={setPhone} filter={filters.phone} inputMode="tel" onBlur={() => setTouched((t) => ({ ...t, phone: true }))} error={show("phone") || phone ? phoneErr : null} />
        <TextField id="guest-email" label="Email (for your confirmation)" placeholder="name@example.com" value={email} onChange={setEmail} filter={(v) => v.replace(/\s/g, "")} type="email" error={show("email") || email ? emailErr : null} />
        <TextField label="Message to the host (optional)" value={notes} onChange={setNotes} multiline rows={2} />
        <Button id="book-now" block disabled={busy} onClick={book} style={{ marginTop: 6 }}>
          {busy ? "Please wait…" : mode === "instant" ? "Book and pay" : "Send booking request"}
        </Button>
        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{mode === "instant" ? "We hold the room for 15 minutes while you pay." : "The host confirms availability and contacts you to complete the booking."}</div>
      </div>
    );
  };

  const payView = () => {
    const left = holdLeft();
    const expired = left === 0;
    const mm = String(Math.floor(left / 60000)).padStart(2, "0");
    const ss = String(Math.floor(left / 1000) % 60).padStart(2, "0");
    const b = booking!;
    const failed = payMessage != null;
    return (
      <div className="col">
        <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 20, fontWeight: 600 }}>Complete your payment</div>
        <div className="muted" style={{ marginTop: 6 }}>{`Booking ${b.code} · ${b.room} · ${prettyDate(b.check_in)} → ${prettyDate(b.check_out, true)}`}</div>
        <div id="hold-timer" style={{ marginTop: 12, padding: 12, borderRadius: 10, background: expired ? "var(--danger-soft)" : "var(--warning-soft)", fontWeight: 600, color: expired ? "var(--danger)" : "var(--warning-ink)" }}>
          {expired ? "Your hold has expired. Start again to check the dates." : `Room held for you: ${mm}:${ss} left`}
        </div>
        <div style={{ height: 12 }} />
        {line("Total stay", money(Number(b.total)))}
        {line("Pay now", money(Number(b.amount_due_now)), true)}
        {Number(b.total) > Number(b.amount_due_now) ? line("Pay at the property", money(Number(b.total) - Number(b.amount_due_now))) : null}
        {failed ? <div style={{ color: "var(--danger)", paddingTop: 8 }}>{payMessage}</div> : null}
        <div style={{ height: 14 }} />
        <Button
          id="pay-now"
          block
          disabled={busy}
          onClick={() => {
            if (expired) {
              setStep("browse");
              setBooking(null);
              quote();
            } else if (failed) retry();
            else pay();
          }}
        >
          {busy ? "Please wait…" : expired ? "Start again" : failed ? "Try again" : `Pay ${money(Number(b.amount_due_now))}`}
        </Button>
        {payment?.provider === "test" ? <div style={{ paddingTop: 6, fontSize: 12.5, color: "var(--muted)" }}>Test mode: no real money is charged.</div> : null}
      </div>
    );
  };

  const doneView = () => {
    const b = booking!;
    const confirmed = b.status === "confirmed";
    return (
      <div className="col">
        <div className="center">
          <Icon name={confirmed ? "check_circle" : "mark_email_read"} fill={confirmed} color="var(--forest)" size={44} />
        </div>
        <div id="booking-done" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", marginTop: 8, textAlign: "center", fontSize: 22, fontWeight: 600 }}>
          {confirmed ? "Booking confirmed!" : b.status === "inquiry" ? "Request sent" : "Payment received"}
        </div>
        <div style={{ marginTop: 6, textAlign: "center" }}>
          {confirmed
            ? `Your booking ${b.code} is confirmed. ${email.trim() ? `A confirmation is on its way to ${email.trim()}.` : "The host will send you the details."}`
            : b.status === "inquiry"
              ? `The host will check availability and contact you on ${phone.trim()}. Reference ${b.code}.`
              : (payMessage ?? "")}
        </div>
        <hr className="divider" style={{ margin: "13px 0" }} />
        {line("Stay", `${prettyDate(b.check_in)} → ${prettyDate(b.check_out, true)}`)}
        {line("Room", `${b.room}`)}
        {line("Guests", `${b.adults} adult(s)${Number(b.children) > 0 ? `, ${b.children} child(ren)` : ""}`)}
        {line("Total", money(Number(b.total)))}
        {b.status === "inquiry" && payDirect != null ? payDirectCard(payDirect) : null}
        {confirmed ? (
          <>
            {line("Paid", money(Number(b.paid)))}
            {Number(b.balance) > 0 ? line("Balance at the property", money(Number(b.balance)), true) : null}
          </>
        ) : null}
      </div>
    );
  };

  /** Pay the host directly: UPI QR + ID and bank transfer details. */
  const payDirectCard = (p: Json) => {
    const upi = p.upi_id as string | null;
    const amount = Number(p.amount ?? 0);
    const bank = p.bank as Json | null;
    const upiLink = upi == null ? null : `upi://pay?${new URLSearchParams({ pa: upi, pn: `${p.payee ?? ""}`, am: amount.toFixed(2), cu: "INR", tn: `Booking ${p.reference ?? ""}` }).toString()}`;
    const copyRow = (label: string, value: string) => (
      <div key={label} className="row" style={{ padding: "3px 0" }}>
        <span style={{ width: 120, color: "var(--muted)", fontSize: 13, flexShrink: 0 }}>{label}</span>
        <span className="grow" style={{ fontWeight: 600, fontSize: 13.5, userSelect: "all", wordBreak: "break-all" }}>
          {value}
        </span>
        <IconButton
          icon="content_copy"
          size={16}
          small
          title={`Copy ${label}`}
          onClick={async () => {
            await navigator.clipboard?.writeText(value).catch(() => {});
            app.snack(`${label} copied`);
          }}
        />
      </div>
    );
    return (
      <div id="pay-direct" style={{ marginTop: 14, padding: 14, background: "var(--success-soft)", borderRadius: 12 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Pay the host directly</div>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>{`Pay ${money(amount)} to confirm faster. Mention ${p.reference} in the payment note.`}</div>
        <div style={{ height: 10 }} />
        {upiLink ? (
          <>
            <div className="center">
              <div style={{ padding: 8, background: "#fff" }}>
                <QRCodeSVG id="upi-qr" value={upiLink} size={150} bgColor="#ffffff" />
              </div>
            </div>
            <div style={{ textAlign: "center", fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Scan with any UPI app</div>
            {copyRow("UPI ID", upi!)}
          </>
        ) : null}
        {bank ? (
          <>
            <hr className="divider" style={{ margin: "9px 0" }} />
            <div style={{ fontWeight: 700 }}>Bank transfer</div>
            {copyRow("Account name", `${bank.beneficiary_name}`)}
            {copyRow("Account number", `${bank.account_number}`)}
            {copyRow("IFSC", `${bank.ifsc}`)}
            {copyRow("Bank", `${bank.bank_name} · ${bank.account_type}`)}
          </>
        ) : null}
      </div>
    );
  };

  const wide = width >= 960;
  const pad = wide ? 32 : 14;
  const s = stay;
  return (
    <div className="col" style={{ height: "100vh", background: "transparent" }}>
      <div className="row site-header" style={{ flexShrink: 0 }}>
        <span className="side-brand">
          <BleibenWordmark />
        </span>
        <span className="grow" />
        <Button id="back-to-stays" kind="text" icon="travel_explore" onClick={toStays}>
          More stays
        </Button>
        <span style={{ width: 8 }} />
        <AccountMenu />
      </div>
      <div className="grow" style={{ minHeight: 0 }}>
        {s == null ? (
          <div className="center" style={{ height: "100%", padding: 24 }}>
            {error == null ? <div className="spinner" /> : <div style={{ fontSize: 17, color: "var(--muted)", textAlign: "center" }}>{error}</div>}
          </div>
        ) : !wide ? (
          <div style={{ height: "100%", overflowY: "auto", padding: `16px ${pad}px 30px` }}>
            {header(s, false)}
            <div style={{ height: 16 }} />
            {panel(s)}
            <div style={{ height: 20 }} />
            {details(s, false)}
          </div>
        ) : (
          // Wide: details scroll, the booking card stays in place on the right.
          <div className="row" style={{ height: "100%", maxWidth: 1240, margin: "0 auto", alignItems: "stretch" }}>
            <div className="grow" style={{ overflowY: "auto", padding: `20px 12px 40px ${pad}px` }}>
              {header(s, true)}
              <div style={{ height: 20 }} />
              {details(s, true)}
            </div>
            <div style={{ width: 410, flexShrink: 0, overflowY: "auto", padding: `20px ${pad}px 30px 16px` }}>{panel(s)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function Gallery({ photos, start, close }: { photos: string[]; start: number; close: () => void }) {
  const [i, setI] = useState(start);
  const [zoom, setZoom] = useState(1);
  return (
    <div className="center" style={{ position: "relative", width: "100%", height: "100%", background: "#000" }} onWheel={(e) => setZoom((z) => Math.min(4, Math.max(1, z * (e.deltaY < 0 ? 1.1 : 0.9))))}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={mediaUrl(photos[i])} alt="" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", transform: `scale(${zoom})` }} />
      <button className="icon-btn" title="Close" onClick={close} style={{ position: "absolute", top: 12, right: 12 }}>
        <Icon name="close" color="#fff" />
      </button>
      <button className="icon-btn" title="Previous" onClick={() => (setI(Math.max(0, i - 1)), setZoom(1))} style={{ position: "absolute", left: 8, top: "50%", width: 52, height: 52 }}>
        <Icon name="chevron_left" color="#fff" size={36} />
      </button>
      <button className="icon-btn" title="Next" onClick={() => (setI(Math.min(photos.length - 1, i + 1)), setZoom(1))} style={{ position: "absolute", right: 8, top: "50%", width: 52, height: 52 }}>
        <Icon name="chevron_right" color="#fff" size={36} />
      </button>
    </div>
  );
}
