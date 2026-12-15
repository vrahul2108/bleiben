"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { GuestPage } from "@/components/guest-shell";
import { Button, Icon, Loading, useWidth } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { money, prettyDate } from "../bookings/api";

const SECTIONS: { key: string; title: string }[] = [
  { key: "ongoing", title: "Ongoing" },
  { key: "upcoming", title: "Upcoming" },
  { key: "requests", title: "Booking requests" },
  { key: "completed", title: "Completed" },
  { key: "cancelled", title: "Cancelled" },
];

/** Stitch tabs: what's ahead vs. what's done. */
const TABS: Record<"upcoming" | "past", string[]> = { upcoming: ["ongoing", "upcoming", "requests"], past: ["completed", "cancelled"] };

/** How many cards a section shows before "View all". */
const PREVIEW = 3;

const STATUS_COLORS: Record<string, [string, string]> = {
  confirmed: ["#E5F2EC", "var(--forest)"],
  checked_in: ["#E5F2EC", "var(--forest)"],
  checked_out: ["#EEF0F2", "#4A5560"],
  inquiry: ["#FFF4E0", "#9A5B00"],
  held: ["#FFF4E0", "#9A5B00"],
  pending_payment: ["#FFF4E0", "#9A5B00"],
  cancelled: ["#FDECEC", "var(--danger)"],
  no_show: ["#FDECEC", "var(--danger)"],
};

const guestsText = (t: Json) => {
  const parts = [`${t.adults} adult${t.adults === 1 ? "" : "s"}`];
  if (Number(t.children) > 0) parts.push(`${t.children} child${t.children === 1 ? "" : "ren"}`);
  if (Number(t.infants) > 0) parts.push(`${t.infants} infant${t.infants === 1 ? "" : "s"}`);
  if (Number(t.pets) > 0) parts.push(`${t.pets} pet${t.pets === 1 ? "" : "s"}`);
  return parts.join(", ");
};

const datesText = (t: Json) => `${prettyDate(`${t.check_in}`)} – ${prettyDate(`${t.check_out}`, true)} · ${t.nights} night${t.nights === 1 ? "" : "s"}`;

/** "Trips": the signed-in guest's stays — ongoing, upcoming, requests, completed and cancelled. */
export function TripsScreen() {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const width = useWidth();
  // Sign-in lives in the browser: wait for the first browser render (matches the server HTML).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const signedIn = mounted && auth.ready && auth.isSignedIn;
  const [data, setData] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState<"upcoming" | "past">("upcoming");

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    setError(null);
    app.api
      .get("/api/trips")
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiException ? e.message : "We couldn't load your trips. Check your connection and try again."));
    return () => {
      live = false;
    };
  }, [app.api, signedIn, reload]);

  const details = (t: Json) =>
    app.openDialog<void>(
      (close) => (
        <>
          <div className="dialog-title">{`${t.property}`}</div>
          <div className="dialog-body col" style={{ gap: 6 }}>
            <StatusChip t={t} />
            <Row a="Booking ID" b={`${t.code}`} />
            {t.room ? <Row a="Room" b={`${t.room}`} /> : null}
            <Row a="Check-in" b={`${prettyDate(`${t.check_in}`, true)}${t.check_in_time ? ` · from ${t.check_in_time}` : ""}`} />
            <Row a="Check-out" b={`${prettyDate(`${t.check_out}`, true)}${t.check_out_time ? ` · by ${t.check_out_time}` : ""}`} />
            <Row a="Guests" b={guestsText(t)} />
            {t.host ? <Row a="Hosted by" b={`${t.host}`} /> : null}
            <hr className="divider" style={{ margin: "6px 0" }} />
            <Row a="Total" b={money(Number(t.total))} bold />
            {Number(t.paid) > 0 ? <Row a="Paid" b={money(Number(t.paid))} /> : null}
            {Number(t.balance) > 0 && Number(t.paid) > 0 && t.section !== "cancelled" ? <Row a="Balance (at the property)" b={money(Number(t.balance))} /> : null}
            <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>
              {t.section === "requests" ? "The host will confirm your dates and contact you to complete the booking." : "To change or cancel this stay, contact the host with your booking ID."}
            </div>
          </div>
          <div className="dialog-actions">
            {t.slug ? (
              <Button kind="text" onClick={() => (close(), router.push(`/p/${t.slug}`))}>
                {t.section === "completed" || t.section === "cancelled" ? "Book again" : "View stay"}
              </Button>
            ) : null}
            <Button onClick={() => close()}>Close</Button>
          </div>
        </>
      ),
      { width: 440 },
    );

  let body: React.ReactNode;
  if (!mounted || !auth.ready) body = <Loading />;
  else if (!signedIn)
    body = (
      <Empty icon="luggage" title="Sign in to see your trips" text="Your bookings on Bleiben show up here once you sign in with the email you booked with.">
        <Button id="trips-sign-in" onClick={() => router.push("/login?next=/trips")}>
          Sign in
        </Button>
      </Empty>
    );
  else if (error)
    body = (
      <Empty icon="cloud_off" title="Trips didn't load" text={error}>
        <Button kind="outline" onClick={() => (setData(null), setError(null), setReload((n) => n + 1))}>
          Try again
        </Button>
      </Empty>
    );
  else if (!data) body = <Loading />;
  else if (Number(data.total) === 0 || SECTIONS.every((s) => !((data.sections?.[s.key] as Json[]) ?? []).length))
    body = (
      <Empty icon="luggage" title="No trips booked… yet!" text="Time to dust off your bags and start planning your next adventure.">
        <Button id="start-searching" onClick={() => router.push("/stays")}>
          Start searching
        </Button>
      </Empty>
    );
  else
    body = (
      <div className="col" style={{ gap: 30 }}>
        {SECTIONS.filter((s) => TABS[tab].includes(s.key)).map((s) => {
          const list = ((data.sections?.[s.key] as Json[]) ?? []) as Json[];
          if (!list.length) return null;
          const all = open[s.key] || list.length <= PREVIEW;
          return (
            <section key={s.key} id={`trips-${s.key}`}>
              <div className="row" style={{ marginBottom: 14 }}>
                <h2 className="t-title-lg" style={{ margin: 0 }}>
                  {s.title} <span className="t-body-sm" style={{ fontSize: 14 }}>{`(${list.length})`}</span>
                </h2>
                <span className="grow" />
                {list.length > PREVIEW ? (
                  <Button kind="text" small onClick={() => setOpen((o) => ({ ...o, [s.key]: !o[s.key] }))}>
                    {all ? "Show less" : "View all"}
                  </Button>
                ) : null}
              </div>
              <div className="col" style={{ gap: 18 }}>
                {(all ? list : list.slice(0, PREVIEW)).map((t) => (
                  <TripCard key={`${t.code}`} t={t} wide={width >= 760} onOpen={() => details(t)} onStay={t.slug ? () => router.push(`/p/${t.slug}`) : undefined} />
                ))}
              </div>
            </section>
          );
        })}
        {SECTIONS.filter((s) => TABS[tab].includes(s.key)).every((s) => !((data.sections?.[s.key] as Json[]) ?? []).length) ? (
          <Empty icon="luggage" title={tab === "upcoming" ? "Nothing coming up" : "No past trips yet"} text={tab === "upcoming" ? "Your next stay will show up here once you book it." : "Stays you have finished or cancelled show up here."}>
            <Button onClick={() => router.push("/stays")}>Explore stays</Button>
          </Empty>
        ) : null}
      </div>
    );

  const count = (k: "upcoming" | "past") => (data ? TABS[k].reduce((n, key) => n + (((data.sections?.[key] as Json[]) ?? []).length), 0) : 0);
  const hasTrips = signedIn && data != null && !error && Number(data.total) > 0;

  return (
    <GuestPage active="trips" returnTo="/trips">
      <div className="g-wrap" style={{ paddingTop: 36 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap", paddingBottom: 20, marginBottom: 28, borderBottom: "1px solid var(--outline-variant, #d8e0ec)" }}>
          <div>
            <div className="t-eyebrow">Guest itinerary</div>
            <h1 className="t-headline-lg" style={{ margin: "8px 0 0" }}>
              My Trips
            </h1>
          </div>
          {hasTrips ? (
            <div className="row" style={{ gap: 8 }} role="tablist">
              <button id="trips-tab-upcoming" role="tab" aria-selected={tab === "upcoming"} className={`g-chip${tab === "upcoming" ? " on" : ""}`} onClick={() => setTab("upcoming")}>
                {`Upcoming (${count("upcoming")})`}
              </button>
              <button id="trips-tab-past" role="tab" aria-selected={tab === "past"} className={`g-chip${tab === "past" ? " on" : ""}`} onClick={() => setTab("past")}>
                {`Past & cancelled (${count("past")})`}
              </button>
            </div>
          ) : null}
        </div>
        {body}
      </div>
    </GuestPage>
  );
}

function TripCard({ t, wide, onOpen, onStay }: { t: Json; wide: boolean; onOpen: () => void; onStay?: () => void }) {
  const again = t.section === "completed" || t.section === "cancelled";
  return (
    <article id={`trip-${t.code}`} className="g-card" style={{ display: "grid", gridTemplateColumns: wide ? "220px minmax(0,1fr) auto" : "1fr", gap: wide ? 24 : 14, padding: 12, alignItems: "center", borderRadius: 24 }}>
      <div className="center" onClick={onOpen} style={{ position: "relative", aspectRatio: wide ? "4 / 3" : "1.8", borderRadius: 16, overflow: "hidden", background: "var(--surface-high, #e3eaf6)", cursor: "pointer" }}>
        {t.cover_photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaUrl(`${t.cover_photo}`)} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        ) : (
          <Icon name="home_work" size={38} color="var(--forest)" />
        )}
      </div>
      <div className="col" style={{ gap: 6, minWidth: 0, padding: wide ? 0 : "0 4px" }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="mono" style={{ fontSize: 11, padding: "3px 8px", borderRadius: 6, background: "var(--surface, #edf1f8)", color: "var(--muted)" }}>{`${t.code}`}</span>
          <StatusChip t={t} />
        </div>
        <h3 className="t-headline-md ellipsis" style={{ margin: 0 }}>{`${t.property}${t.location ? ` · ${t.location}` : ""}`}</h3>
        <div style={{ fontSize: 13.5 }}>
          {datesText(t)} · {guestsText(t)} · <b>{`Total ${money(Number(t.total))}`}</b>
        </div>
        <div className="t-body-sm">{[t.room, t.host ? `Host: ${t.host}` : null, t.check_in_time ? `Check-in from ${t.check_in_time}` : null].filter(Boolean).join(" · ")}</div>
      </div>
      <div className="col" style={{ gap: 8, minWidth: wide ? 180 : 0, padding: wide ? "0 12px 0 0" : "0 4px 4px" }}>
        <Button id={`trip-details-${t.code}`} block icon="receipt_long" onClick={onOpen}>
          View stay details
        </Button>
        {onStay ? (
          <Button block kind="outline" onClick={onStay}>
            {again ? "Book again" : "View stay"}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

function StatusChip({ t }: { t: Json }) {
  const [bg, fg] = STATUS_COLORS[`${t.status}`] ?? ["#EEF0F2", "#4A5560"];
  return <span style={{ alignSelf: "flex-start", display: "inline-block", padding: "3px 10px", borderRadius: 20, background: bg, color: fg, fontSize: 12, fontWeight: 700 }}>{`${t.status_label}`}</span>;
}

function Row({ a, b, bold }: { a: string; b: string; bold?: boolean }) {
  return (
    <div className="row" style={{ gap: 12, fontSize: 14 }}>
      <span className="muted">{a}</span>
      <span className="grow" />
      <span style={{ fontWeight: bold ? 700 : 500, textAlign: "right" }}>{b}</span>
    </div>
  );
}

function Empty({ icon, title, text, children }: { icon: string; title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="col" style={{ alignItems: "center", textAlign: "center", padding: "60px 16px", gap: 8 }}>
      <Icon name={icon} size={50} color="var(--muted)" />
      <div style={{ fontSize: 19, fontWeight: 700 }}>{title}</div>
      <div className="muted" style={{ maxWidth: 420 }}>
        {text}
      </div>
      <div style={{ marginTop: 8 }}>{children}</div>
    </div>
  );
}
