"use client";

import React, { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useApp, useAuth } from "@/components/app-provider";
import { MapView } from "@/components/map-view";
import { GuestPage } from "@/components/guest-shell";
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

  // ── Gallery (Stitch: one large photo + a 2×2 grid, "View all photos") ──
  /** Price per night: the chosen room's quote for the dates, else the cheapest room. */
  const nightly = (s: Json) => {
    const q = roomId == null ? null : quotes[roomId];
    if (q != null) return Number(q.total) / Number(q.nights);
    return ((s.rooms as Json[]) ?? []).reduce<number | null>((m, r) => (m == null || Number(r.price_from) < m ? Number(r.price_from) : m), null) ?? 0;
  };

  const share = async (s: Json) => {
    const url = `${window.location.origin}/p/${slug}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${s.title}`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      app.snack("Link copied");
    } catch {
      // Share sheet closed.
    }
  };

  const topBar = (s: Json) => (
    <div className="row" style={{ justifyContent: "space-between", gap: 12, padding: "24px 0 16px" }}>
      <button id="back-to-stays" onClick={toStays} className="row" style={{ gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--secondary)", fontWeight: 700, fontSize: 13, padding: 0 }}>
        <Icon name="arrow_back" size={17} />
        Back to search results
      </button>
      <button id="share-stay" className="g-chip" onClick={() => share(s)}>
        <Icon name="ios_share" size={15} />
        Share
      </button>
    </div>
  );

  const galleryBlock = (s: Json, wide: boolean) => {
    const photos = (s.photos as string[]) ?? [];
    const img = (i: number) => (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={mediaUrl(photos[i])} alt="" onClick={() => gallery(photos, i)} style={{ width: "100%", height: "100%", objectFit: "cover", cursor: "pointer", display: "block", background: "var(--surface-high)" }} />
    );
    let gal: ReactNode;
    if (photos.length === 0)
      gal = (
        <div className="center" style={{ height: wide ? 320 : 220, background: "var(--surface-high)" }}>
          <Icon name="home_work" size={48} color="var(--forest)" />
        </div>
      );
    else if (wide && photos.length >= 3)
      gal = (
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gridTemplateRows: "1fr 1fr", gap: 8, height: 460 }}>
          <div style={{ gridRow: "1 / 3" }}>{img(0)}</div>
          {photos.slice(1, 5).map((_, k) => (
            <div key={k} style={photos.length === 3 ? { gridRow: "1 / 3" } : undefined}>
              {img(k + 1)}
            </div>
          ))}
        </div>
      );
    else gal = <div style={{ height: wide ? 460 : 260 }}>{img(0)}</div>;
    return (
      <div className="g-card" style={{ position: "relative", padding: 0, overflow: "hidden", borderRadius: 24 }}>
        {gal}
        {`${s.city ?? ""}` ? <span className="g-stay-tag" style={{ top: "auto", bottom: 16, left: 16 }}>{`${s.property_type ?? "Stay"} · ${s.city}`}</span> : null}
        {photos.length > 1 ? (
          <button id="view-photos" onClick={() => gallery(photos, 0)} className="g-stay-tag" style={{ top: "auto", left: "auto", bottom: 16, right: 16, cursor: "pointer" }}>
            <Icon name="photo_library" size={15} />
            {`View all ${photos.length} photos`}
          </button>
        ) : null}
      </div>
    );
  };

  const titleBlock = (s: Json, wide: boolean) => {
    const desc = `${s.description ?? ""}`.trim();
    return (
      <div className="col" style={{ gap: 10 }}>
        <span className="t-eyebrow">{[s.city, s.property_type].filter((e) => e != null && `${e}`).join(" · ") || "Stay"}</span>
        <div className="row" style={{ gap: 16, alignItems: "flex-end" }}>
          <h1 className="t-headline-lg grow" style={{ margin: 0, minWidth: 0 }}>
            {s.title}
          </h1>
          {wide ? (
            <div id="title-price" style={{ flexShrink: 0, textAlign: "right" }}>
              <span className="t-headline-md">{money(Math.round(nightly(s)))}</span>
              <span className="t-body-sm"> / night</span>
            </div>
          ) : null}
        </div>
        <div className="row" style={{ gap: 6, color: "var(--muted)", fontSize: 14 }}>
          <Icon name="location_on" size={16} />
          {[s.location, "India"].filter((e) => e != null && `${e}`).join(", ")}
        </div>
        {desc ? (
          <div>
            <p style={{ margin: 0, fontSize: 16, lineHeight: "26px", maxWidth: 640, whiteSpace: "pre-wrap", ...(showAllAbout ? {} : { display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{desc}</p>
            {desc.length > 200 ? (
              <Button kind="text" small style={{ paddingLeft: 0 }} onClick={() => setShowAllAbout(!showAllAbout)}>
                {showAllAbout ? "Show less" : "Show more ›"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  const section = (t: string, children: ReactNode, id?: string, aside?: ReactNode) => (
    <section id={id} style={{ paddingTop: 28, marginTop: 28, borderTop: "1px solid var(--outline-variant, #d8e0ec)", scrollMarginTop: 110 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
        <h2 className="t-headline-md" style={{ margin: 0 }}>
          {t}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
  const rule = (icon: string, text: string) => (
    <div key={text} className="row" style={{ gap: 10, padding: "4px 0" }}>
      <Icon name={icon} size={20} color="var(--muted)" />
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
            aspectRatio: "1.6",
            borderRadius: 8,
            border: "none",
            background: isEdge ? "var(--forest)" : inside ? "var(--primary-container, #d7e6d9)" : past || taken ? "transparent" : "var(--surface, #edf1f8)",
            color: isEdge ? "#fff" : inside ? "var(--forest)" : past || taken ? "var(--hint)" : "var(--ink)",
            fontWeight: isEdge || inside ? 700 : 500,
            fontSize: 13,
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
        <div key={ymd(m)} className="grow col" style={{ minWidth: 0 }}>
          <div className="t-title-lg" style={{ textAlign: "center", marginBottom: 6, fontSize: 18 }}>{`${MONTHS[m.getMonth()]} ${m.getFullYear()}`}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0,1fr))" }}>
            {["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"].map((w) => (
              <div key={w} className="t-label-sm" style={{ textAlign: "center", padding: "6px 0", letterSpacing: 1 }}>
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
      <div className="g-card col" style={{ padding: 18 }}>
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
            {legend("var(--surface, #edf1f8)", "Available", true)}
            {legend("transparent", "Not available", true)}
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
        <div className="row" style={{ alignItems: "flex-start", gap: 28, marginTop: 6 }}>
          {Array.from({ length: shown }, (_, i) => month(new Date(calMonth.getFullYear(), calMonth.getMonth() + i, 1)))}
        </div>
        {dates != null || calStart != null ? (
          <div style={{ textAlign: "right" }}>
            <Button
              kind="text"
              small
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

  // ── "Choose how you stay": selectable room cards ──
  const roomTile = (r: Json) => {
    const id = Number(r.id);
    const q = quotes[id];
    const selected = roomId === id;
    const available = q?.available === true;
    // The room type's own photos (uploaded in the listing wizard's Rooms & rates).
    const photos = ((r.photos as string[]) ?? []).filter(Boolean);
    const shown = photos.slice(0, 4);
    return (
      <div
        key={id}
        id={`room-${id}`}
        className="g-card col"
        style={{ padding: 16, gap: 10, border: selected ? "2px solid var(--forest)" : "1px solid #fff", background: selected ? "linear-gradient(150deg, #f3f8f4 0%, #fff 100%)" : undefined }}
      >
        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
          <span className="t-label-sm" style={{ color: selected ? "var(--forest)" : "var(--tertiary)" }}>
            {selected ? "Selected" : q != null && !available ? "Not available" : "Room option"}
          </span>
          {selected ? <Icon name="check_circle" size={18} color="var(--forest)" fill /> : null}
        </div>
        {photos.length ? (
          <div className="room-photos" style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(shown.length, 2)}, minmax(0, 1fr))`, gap: 6 }}>
            {shown.map((u, i) => (
              <button
                key={u}
                onClick={() => gallery(photos, i)}
                aria-label={`${r.name} photo ${i + 1} of ${photos.length}`}
                style={{ position: "relative", padding: 0, border: "none", cursor: "zoom-in", aspectRatio: "4 / 3", borderRadius: 10, overflow: "hidden", background: "var(--surface-high)" }}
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
        <div className="t-title-lg">{r.name}</div>
        <div className="t-body-sm">{`Up to ${r.max_guests} guests`}</div>
        <div className="row" style={{ gap: 8, alignItems: "flex-end", marginTop: "auto" }}>
          <div className="grow">
            <div>
              <span className="g-price" style={{ fontSize: 16 }}>{money(Number(r.price_from))}</span>
              <span className="t-body-sm"> / night</span>
            </div>
            {q != null ? <div style={{ fontWeight: 700, fontSize: 13, color: available ? "var(--forest)" : "var(--danger)" }}>{available ? `${q.nights} night(s) · ${money(Number(q.total))}` : (q.reason ?? "Not available")}</div> : null}
          </div>
          {step === "browse" ? (
            <Button id={`select-room-${id}`} kind={selected ? "primary" : "outline"} small disabled={dates != null && !available} onClick={() => (dates == null ? pickDates() : setRoomId(id))}>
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
    const lat = typeof s.lat === "number" ? s.lat : null;
    const lng = typeof s.lng === "number" ? s.lng : null;
    const n = dates ? daysBetween(dates.start, dates.end) : 0;
    const nightsLabel = dates == null ? "Select your dates" : `${n} night${n === 1 ? "" : "s"} in ${s.city || s.title}`;
    const rooms = (s.rooms as Json[]) ?? [];
    return (
      <div className="col">
        <div className="g-card row" style={{ gap: 14, padding: 16, marginTop: 24 }}>
          <span className="avatar" style={{ width: 48, height: 48, background: "var(--secondary-container)", color: "var(--secondary)", flexShrink: 0 }}>
            {hostName ? hostName[0].toUpperCase() : "H"}
          </span>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{`Entire ${`${s.property_type ?? "stay"}`.toLowerCase()} hosted by ${hostName || "your host"}`}</div>
            {facts ? <div className="t-body-sm" style={{ fontSize: 13 }}>{facts}</div> : null}
          </div>
        </div>
        <div
          style={{
            borderRadius: 18,
            transition: "box-shadow .3s ease, background-color .3s ease",
            boxShadow: flashRooms ? "0 0 0 3px var(--forest)" : "0 0 0 0 transparent",
            backgroundColor: flashRooms ? "var(--primary-container, #d7e6d9)" : "transparent",
            padding: flashRooms ? "0 10px 10px" : 0,
          }}
          id="choose-room"
        >
          {section("Choose how you stay", <div style={{ display: "grid", gridTemplateColumns: wide && rooms.length > 1 ? "repeat(2, minmax(0,1fr))" : "1fr", gap: 14 }}>{rooms.map(roomTile)}</div>)}
        </div>
        {amenities.length
          ? section(
              "Thoughtful amenities",
              <>
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${wide ? 3 : 2}, minmax(0,1fr))`, gap: "14px 16px" }}>
                  {amenities.slice(0, 9).map((a) => (
                    <div key={a} className="row" style={{ gap: 10, fontSize: 14 }}>
                      <Icon name="check_circle" size={19} color="var(--secondary)" />
                      <span>{a}</span>
                    </div>
                  ))}
                </div>
                {amenities.length > 9 ? (
                  <Button
                    id="all-amenities"
                    kind="outline"
                    style={{ marginTop: 16 }}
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
        {section(
          nightsLabel,
          <>
            {calStart ? <div style={{ color: "var(--forest)", fontWeight: 700, marginBottom: 8 }}>Now pick your check-out day</div> : null}
            {availabilityCalendar(wide)}
          </>,
          "availability",
          dates ? <span className="t-label-md" style={{ color: "var(--forest)" }}>{`${prettyDate(ymd(dates.start))} – ${prettyDate(ymd(dates.end))} selected`}</span> : null,
        )}
        {lat != null && lng != null
          ? section(
              "Where you'll be",
              <>
                <div className="g-card" style={{ height: 320, overflow: "hidden", padding: 0 }}>
                  <MapView pins={[{ lat, lng }]} center={[lat, lng]} zoom={13} />
                </div>
                <div style={{ fontWeight: 700, marginTop: 10 }}>{`${s.location}`}</div>
              </>,
            )
          : null}
        <div style={{ display: "grid", gridTemplateColumns: wide ? "repeat(2, minmax(0,1fr))" : "1fr", gap: wide ? 24 : 0 }}>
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
          {`${s.cancellation_policy ?? ""}`
            ? section(
                "Cancellation policy",
                <>
                  <div style={{ fontWeight: 700 }}>{`${pretty(`${s.cancellation_policy}`)} policy`}</div>
                  {`${s.cancellation_policy_text ?? ""}` ? <div style={{ color: "var(--muted)", lineHeight: 1.5 }}>{`${s.cancellation_policy_text}`}</div> : null}
                </>,
              )
            : null}
        </div>
        {section(
          "Host information",
          <div className="g-card" style={{ padding: 18 }}>
            <div className="row" style={{ gap: 12 }}>
              <span className="avatar" style={{ width: 52, height: 52, background: "var(--secondary-container)", color: "var(--secondary)", fontSize: 18 }}>
                {hostName ? hostName[0].toUpperCase() : "H"}
              </span>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{`Hosted by ${hostName || "your host"}`}</div>
                {joined && !isNaN(joined.getTime()) ? <div className="muted">{`Joined in ${MONTHS[joined.getMonth()]} ${joined.getFullYear()}`}</div> : null}
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--hint)", marginTop: 10 }}>Booked directly with the host · powered by Bleiben</div>
          </div>,
        )}
      </div>
    );
  };

  const line = (a: string, b: string, bold = false) => (
    <div key={a} className="row" style={{ padding: "4px 0", fontSize: bold ? 15 : 13.5, color: bold ? "var(--ink)" : "var(--muted)" }}>
      <span className="grow" style={{ fontWeight: bold ? 700 : 400 }}>
        {a}
      </span>
      <span style={{ fontWeight: bold ? 700 : 500, color: "var(--ink)" }}>{b}</span>
    </div>
  );
  const sideCard = (child: ReactNode) => (
    <div id="booking-card" className="g-card" style={{ padding: 22, borderRadius: 24 }}>
      {child}
    </div>
  );
  const fieldBox = (label: string, value: string, onTap: () => void, id: string, icon?: string) => (
    <button id={id} onClick={onTap} className="g-field grow" type="button" style={{ background: "#fff" }}>
      <span className="t-label-sm" style={{ letterSpacing: 1.2 }}>{label}</span>
      <span className="row" style={{ gap: 6, justifyContent: "space-between" }}>
        <span className="g-field-value" style={{ fontWeight: 700 }}>
          {value}
        </span>
        {icon ? <Icon name={icon} size={18} color="var(--muted)" /> : null}
      </span>
    </button>
  );

  // ── Booking panel (browse step) ──
  const panel = (s: Json) => {
    const mode = s.booking_mode as string;
    if (mode === "closed") return sideCard(<div className="muted">This stay isn&apos;t taking online bookings right now. Please contact the host.</div>);
    const q = roomId == null ? null : quotes[roomId];
    const rooms = (s.rooms as Json[]) ?? [];
    const perNight = nightly(s);
    const g: GuestCount = { adults, children, infants, pets };
    const qs = Object.values(quotes);
    const adv = Number(s.advance_percent ?? 0);
    const room = rooms.find((r) => Number(r.id) === roomId);
    return sideCard(
      <div className="col">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <div>
            {q == null ? <span className="t-body-sm">From </span> : null}
            <span className="t-headline-md">{money(Math.round(perNight))}</span>
            <span className="t-body-sm"> / night</span>
          </div>
          {room ? <span className="t-label-md ellipsis" style={{ color: "var(--forest)", maxWidth: 160 }}>{`${room.name}`}</span> : null}
        </div>
        <div className="row" style={{ gap: 8, marginTop: 16 }}>
          {fieldBox("Check in", dates == null ? "Add date" : prettyDate(ymd(dates.start), true), pickDates, "pick-dates")}
          {fieldBox("Check out", dates == null ? "Add date" : prettyDate(ymd(dates.end), true), pickDates, "pick-checkout")}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          {fieldBox("Guests", guestLabel(g), changeGuests, "pick-guests", "expand_more")}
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
            style={{ gap: 4, color: "var(--forest)", fontWeight: 700, background: "none", border: "none", padding: "12px 0 0", cursor: "pointer", textAlign: "left", textDecoration: "underline", textUnderlineOffset: 3 }}
          >
            {rooms.length === 1 ? "Select the room below to continue." : "Choose a room below to continue."}
            <Icon name="arrow_downward" size={16} />
          </button>
        ) : null}
        {q != null ? (
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid var(--outline-variant, #d8e0ec)" }}>
            {line(`${money(Number(q.stay) / Number(q.nights))} × ${q.nights} night${q.nights === 1 ? "" : "s"}`, money(Number(q.stay)))}
            {Number(q.extra_guest_charge) > 0 ? line("Extra guests", money(Number(q.extra_guest_charge))) : null}
            {q.tax != null && (q.tax as Json).inclusive !== true ? line(`${(q.tax as Json).label}`, money(Number((q.tax as Json).amount))) : null}
            <div className="row" style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--outline-variant, #d8e0ec)", alignItems: "baseline" }}>
              <span className="grow" style={{ fontWeight: 700, fontSize: 15 }}>
                Total Price
              </span>
              <span className="t-headline-md" style={{ color: "var(--secondary)" }}>
                {money(Number(q.total))}
              </span>
            </div>
            {q.tax != null && (q.tax as Json).inclusive === true ? <div className="t-body-sm">{`Includes ${money(Number((q.tax as Json).amount))} ${`${(q.tax as Json).label}`.replace(" (included)", "")}`}</div> : null}
            {mode === "instant" && adv > 0 && adv < 100 ? <div className="t-body-sm">{`Pay ${adv}% now (${money(Math.ceil((Number(q.total) * adv) / 100))}), the rest at the property.`}</div> : null}
          </div>
        ) : null}
        <div style={{ height: 16 }} />
        <Button id="continue-booking" block style={{ minHeight: 52 }} disabled={q == null && dates != null && !qs.some((x) => x.available === true)} onClick={() => (q != null ? setStep("details") : dates != null ? scrollToRooms() : pickDates())}>
          {q != null ? (mode === "instant" ? "Complete Booking" : "Reserve") : dates == null ? "Check availability" : "Select a room"}
        </Button>
        <div style={{ marginTop: 14, padding: "10px 12px", borderRadius: 12, background: "var(--warning-soft)", border: "1px solid #f6d9bf", textAlign: "center", fontSize: 12.5, fontWeight: 700, color: "var(--tertiary)" }}>
          {mode === "instant" ? "You pay securely online; the booking is confirmed right away." : "You won't be charged yet — the host confirms first."}
        </div>
      </div>,
    );
  };

  // ── Checkout (Stitch "Booking & checkout") ──
  const show = (k: string) => submitted || touched[k];
  const card = (title: string, child: ReactNode, aside?: ReactNode) => (
    <div className="g-card" style={{ padding: 24, borderRadius: 24 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
        <h2 className="t-title-lg" style={{ margin: 0, fontSize: 24 }}>
          {title}
        </h2>
        {aside}
      </div>
      {child}
    </div>
  );
  const tripBox = (label: string, value: string, sub?: string) => (
    <div key={label} className="g-field" style={{ background: "#fff", cursor: "default" }}>
      <span className="t-label-sm" style={{ letterSpacing: 1.2 }}>{label}</span>
      <span style={{ fontWeight: 700, fontSize: 14 }}>{value}</span>
      {sub ? <span className="t-body-sm">{sub}</span> : null}
    </div>
  );
  const tripDetails = (wide: boolean) => {
    const room = ((stay!.rooms as Json[]) ?? []).find((r) => Number(r.id) === roomId);
    const b = booking;
    const ci = b ? `${b.check_in}` : ymd(dates!.start);
    const co = b ? `${b.check_out}` : ymd(dates!.end);
    const n = dates ? daysBetween(dates.start, dates.end) : 0;
    return card(
      "Trip details",
      <div style={{ display: "grid", gridTemplateColumns: wide ? "repeat(3, minmax(0,1fr))" : "1fr", gap: 10 }}>
        {tripBox("Dates", `${prettyDate(ci)} – ${prettyDate(co, true)}`, n ? `${n} night${n === 1 ? "" : "s"}` : undefined)}
        {tripBox("Guests", guestLabel({ adults, children, infants, pets }))}
        {tripBox("Room", `${b?.room ?? room?.name ?? ""}`, `${stay!.check_in_time ?? ""}` ? `Check-in from ${stay!.check_in_time}` : undefined)}
      </div>,
      step === "details" ? (
        <button className="g-chip" onClick={() => setStep("browse")}>
          <Icon name="edit_calendar" size={15} />
          Edit dates
        </button>
      ) : null,
    );
  };

  const guestForm = (mode: string, wide: boolean) =>
    card(
      "Primary guest",
      <div className="col" style={{ gap: 4 }}>
        <div style={{ display: "grid", gridTemplateColumns: wide ? "repeat(2, minmax(0,1fr))" : "1fr", gap: "4px 14px" }}>
          <TextField id="guest-name" label="Full name" placeholder="Letters only" value={name} onChange={setName} filter={filters.name} onBlur={() => setTouched((t) => ({ ...t, name: true }))} error={show("name") || name ? nameErr : null} />
          <TextField id="guest-email" label="Email (for your confirmation)" placeholder="name@example.com" value={email} onChange={setEmail} filter={(v) => v.replace(/\s/g, "")} type="email" error={show("email") || email ? emailErr : null} />
          <TextField id="guest-phone" label="Phone (WhatsApp)" placeholder="+91 98765 43210" value={phone} onChange={setPhone} filter={filters.phone} inputMode="tel" onBlur={() => setTouched((t) => ({ ...t, phone: true }))} error={show("phone") || phone ? phoneErr : null} />
        </div>
        <TextField label="Message to the host (optional)" value={notes} onChange={setNotes} multiline rows={2} />
        <div className="t-body-sm" style={{ fontSize: 13 }}>{mode === "instant" ? "We hold the room for 15 minutes while you pay." : "The host confirms availability and contacts you to complete the booking."}</div>
      </div>,
    );

  const payView = () => {
    const left = holdLeft();
    const expired = left === 0;
    const mm = String(Math.floor(left / 60000)).padStart(2, "0");
    const ss = String(Math.floor(left / 1000) % 60).padStart(2, "0");
    const b = booking!;
    const failed = payMessage != null;
    return card(
      "Payment",
      <div className="col">
        <div className="muted">{`Booking ${b.code} · ${b.room} · ${prettyDate(b.check_in)} → ${prettyDate(b.check_out, true)}`}</div>
        <div id="hold-timer" style={{ marginTop: 12, padding: 12, borderRadius: 12, background: expired ? "var(--danger-soft)" : "var(--warning-soft)", border: `1px solid ${expired ? "transparent" : "#f6d9bf"}`, fontWeight: 700, color: expired ? "var(--danger)" : "var(--tertiary)" }}>
          {expired ? "Your hold has expired. Start again to check the dates." : `Room held for you: ${mm}:${ss} left`}
        </div>
        {failed ? <div style={{ color: "var(--danger)", paddingTop: 10 }}>{payMessage}</div> : null}
        {payment?.provider === "test" ? <div className="t-body-sm" style={{ paddingTop: 8 }}>Test mode: no real money is charged.</div> : null}
      </div>,
      <span className="mono t-body-sm">UPI · CARD · NETBANKING</span>,
    );
  };
  const payAction = () => {
    const expired = holdLeft() === 0;
    const failed = payMessage != null;
    const b = booking!;
    return (
      <Button
        id="pay-now"
        block
        style={{ minHeight: 52 }}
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
    );
  };

  const doneView = () => {
    const b = booking!;
    const confirmed = b.status === "confirmed";
    return (
      <div className="g-card col" style={{ padding: 28, borderRadius: 24, alignItems: "center", textAlign: "center" }}>
        <span className="center" style={{ width: 64, height: 64, borderRadius: 32, background: "var(--primary-container, #d7e6d9)" }}>
          <Icon name={confirmed ? "check_circle" : "mark_email_read"} fill={confirmed} color="var(--forest)" size={36} />
        </span>
        <div id="booking-done" className="t-headline-md" style={{ marginTop: 12 }}>
          {confirmed ? "Booking confirmed!" : b.status === "inquiry" ? "Request sent" : "Payment received"}
        </div>
        <div style={{ marginTop: 6, maxWidth: 480, color: "var(--muted)" }}>
          {confirmed
            ? `Your booking ${b.code} is confirmed. ${email.trim() ? `A confirmation is on its way to ${email.trim()}.` : "The host will send you the details."}`
            : b.status === "inquiry"
              ? `The host will check availability and contact you on ${phone.trim()}. Reference ${b.code}.`
              : (payMessage ?? "")}
        </div>
        <div style={{ width: "100%", maxWidth: 440, textAlign: "left" }}>{b.status === "inquiry" && payDirect != null ? payDirectCard(payDirect) : null}</div>
        <div className="row" style={{ gap: 10, marginTop: 18, flexWrap: "wrap", justifyContent: "center" }}>
          {auth.ready && auth.isSignedIn ? (
            <button className="g-pill-btn primary" onClick={() => router.push("/trips")}>
              <Icon name="luggage" size={18} color="#fff" /> View my trips
            </button>
          ) : null}
          <button className="g-pill-btn" style={{ boxShadow: "var(--elev-1)" }} onClick={() => router.push("/stays")}>
            Explore more stays
          </button>
        </div>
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
      <div id="pay-direct" style={{ marginTop: 18, padding: 16, background: "var(--success-soft)", borderRadius: 14 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Pay the host directly</div>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>{`Pay ${money(amount)} to confirm faster. Mention ${p.reference} in the payment note.`}</div>
        <div style={{ height: 10 }} />
        {upiLink ? (
          <>
            <div className="center">
              <div style={{ padding: 8, background: "#fff", borderRadius: 10 }}>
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

  /** Right column of the checkout: the stay, the price lines and the main action. */
  const summary = (s: Json) => {
    const mode = s.booking_mode as string;
    const q = roomId == null ? null : quotes[roomId];
    const b = booking;
    const photo = ((s.photos as string[]) ?? [])[0];
    return sideCard(
      <div className="col">
        <div className="row" style={{ gap: 14, alignItems: "flex-start" }}>
          <div className="center" style={{ width: 88, height: 72, borderRadius: 12, overflow: "hidden", background: "var(--surface-high)", flexShrink: 0 }}>
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mediaUrl(photo)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            ) : (
              <Icon name="home_work" color="var(--forest)" />
            )}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="t-eyebrow ellipsis">{[s.city, s.property_type].filter((e) => e != null && `${e}`).join(" · ")}</div>
            <div className="t-title-lg ellipsis">{s.title}</div>
            <div className="t-body-sm">{`${b?.room ?? ((s.rooms as Json[]) ?? []).find((r) => Number(r.id) === roomId)?.name ?? ""}`}</div>
          </div>
        </div>
        <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--outline-variant, #d8e0ec)" }}>
          {b != null && step !== "details" ? (
            <>
              {line("Total stay", money(Number(b.total)))}
              {step === "pay" ? line("Pay now", money(Number(b.amount_due_now)), true) : null}
              {step === "pay" && Number(b.total) > Number(b.amount_due_now) ? line("Pay at the property", money(Number(b.total) - Number(b.amount_due_now))) : null}
              {step === "done" && b.status === "confirmed" ? (
                <>
                  {line("Paid", money(Number(b.paid)))}
                  {Number(b.balance) > 0 ? line("Balance at the property", money(Number(b.balance)), true) : null}
                </>
              ) : null}
            </>
          ) : q != null ? (
            <>
              {line(`${money(Number(q.stay) / Number(q.nights))} × ${q.nights} night${q.nights === 1 ? "" : "s"}`, money(Number(q.stay)))}
              {Number(q.extra_guest_charge) > 0 ? line("Extra guests", money(Number(q.extra_guest_charge))) : null}
              {q.tax != null && (q.tax as Json).inclusive !== true ? line(`${(q.tax as Json).label}`, money(Number((q.tax as Json).amount))) : null}
            </>
          ) : null}
        </div>
        {step === "details" && q != null ? (
          <>
            <div className="row" style={{ marginTop: 10, paddingTop: 12, borderTop: "1px solid var(--outline-variant, #d8e0ec)", alignItems: "baseline" }}>
              <span className="grow" style={{ fontWeight: 700, fontSize: 15 }}>
                Total (INR)
              </span>
              <span className="t-headline-md" style={{ color: "var(--secondary)" }}>
                {money(Number(q.total))}
              </span>
            </div>
            {q.tax != null && (q.tax as Json).inclusive === true ? <div className="t-body-sm">{`Includes ${money(Number((q.tax as Json).amount))} ${`${(q.tax as Json).label}`.replace(" (included)", "")}`}</div> : null}
          </>
        ) : null}
        {step === "details" ? (
          <Button id="book-now" block disabled={busy} onClick={book} style={{ marginTop: 18, minHeight: 52 }}>
            {busy ? "Please wait…" : mode === "instant" ? "Book and pay" : "Send booking request"}
          </Button>
        ) : step === "pay" ? (
          <div style={{ marginTop: 18 }}>{payAction()}</div>
        ) : null}
        <div className="t-body-sm" style={{ textAlign: "center", marginTop: 12 }}>
          {mode === "instant" ? "Secure checkout · confirmed once paid" : "You won't be charged yet — the host confirms first."}
        </div>
      </div>,
    );
  };

  const wide = width >= 960;
  const s = stay;
  const checkout = s != null && step !== "browse" && s.booking_mode !== "closed";
  const checkoutTitle = step === "details" ? "Confirm your stay" : step === "pay" ? "Complete your payment" : "Your stay";
  return (
    <GuestPage active="stays" returnTo={`/p/${slug}`}>
      {s == null ? (
        <div className="center" style={{ minHeight: "60vh", padding: 24 }}>
          {error == null ? <div className="spinner" /> : <div style={{ fontSize: 17, color: "var(--muted)", textAlign: "center" }}>{error}</div>}
        </div>
      ) : checkout ? (
        <div className="g-wrap" style={{ paddingTop: 24 }}>
          {step === "details" ? (
            <button onClick={() => setStep("browse")} className="g-chip" style={{ marginBottom: 18 }}>
              <Icon name="arrow_back" size={15} />
              Back to stay
            </button>
          ) : null}
          <div className="t-eyebrow">Reservation summary</div>
          <h1 className="t-headline-lg" style={{ margin: "8px 0 24px" }}>
            {checkoutTitle}
          </h1>
          <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0,1.55fr) minmax(0,1fr)" : "1fr", gap: 24, alignItems: "start" }}>
            <div className="col" style={{ gap: 20, minWidth: 0 }}>
              {step === "done" ? doneView() : null}
              {tripDetails(wide)}
              {step === "details" ? guestForm(`${s.booking_mode}`, wide) : null}
              {step === "pay" ? payView() : null}
            </div>
            <div style={wide ? { position: "sticky", top: 112 } : undefined}>{summary(s)}</div>
          </div>
        </div>
      ) : (
        <div className="g-wrap">
          {topBar(s)}
          {galleryBlock(s, wide)}
          {!wide ? (
            <div style={{ paddingTop: 24 }}>
              {titleBlock(s, false)}
              <div style={{ height: 20 }} />
              {panel(s)}
              {details(s, false)}
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)", gap: 40, alignItems: "start", paddingTop: 32 }}>
              <div style={{ minWidth: 0 }}>
                {titleBlock(s, true)}
                {details(s, true)}
              </div>
              <div style={{ position: "sticky", top: 112 }}>{panel(s)}</div>
            </div>
          )}
        </div>
      )}
    </GuestPage>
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
