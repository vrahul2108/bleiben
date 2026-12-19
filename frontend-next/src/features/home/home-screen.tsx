"use client";

import React, { ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { AccountMenuButton, runAccountAction, showAccountSheet } from "@/components/brand";
import { GuestNav } from "@/components/guest-shell";
import { openWizardRoute } from "../stays/wizard-route";
import { currentAnnualDiscount, faqs, footerColumns, guides, HomeLink, launchOffer, offerIsLive, popularDestinations, supportedChannels } from "./content";
import { countdownLabel, showChannelsDialog, showDemoDialog, useCountdown } from "./home-dialogs";
import { LaptopStory } from "./home-laptop";
import { PmsPhone } from "./home-phone";
import { AnalyticsMock, BulkMock, CalMock, CH, ChannelGridMock, ExpMock, InboxMock, ListingsMock, OfflineMock, SiteMock, SyncMock, TeamMock } from "./home-mocks";
import "./home.css";

type App = ReturnType<typeof useApp>;

/**
 * Marketing homepage in the studio layout: announcement bar, glass pill nav,
 * hero with a live sync toggle, product marquee, feature cards, calendar,
 * dark platform band, pricing, questions and a big footer. Signed-out
 * visitors and signed-in hosts both land here.
 */
export function HomeScreen() {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const signedIn = mounted && auth.ready && auth.isSignedIn;
  const displayName = signedIn ? auth.displayName : null;
  const initial = displayName?.trim() ? displayName.trim()[0].toUpperCase() : null;
  const [offerOpen, setOfferOpen] = useState(true);
  const [darkHdr, setDarkHdr] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const notice = (m: string) => app.snack(m);
  const bookDemo = async () => {
    const r = await showDemoDialog(app);
    if (r) notice(`Demo requested for ${r.slot} IST. We will be in touch soon.`);
  };
  const openWizard = () => openWizardRoute(router, undefined, "/");
  /** Every "Start free trial" / "List your property" button. */
  const start = () => (signedIn ? openWizard() : router.push("/login?mode=signup"));
  const openAccount = async () => {
    const action = await showAccountSheet(app, { signedIn, displayName });
    runAccountAction(action, { app, router, signedIn, logout: () => auth.logout(), openWizard, onContact: bookDemo });
  };
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const handleLink = (link: HomeLink) => {
    if (link.kind === "anchor") scrollTo(link.anchor);
    else if (link.kind === "demo") void bookDemo();
    else if (link.kind === "signup") start();
    else notice(`${link.label} is coming soon.`);
  };

  // Other pages' "Contact us" lands here with ?contact=1: open the demo dialog once.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("contact") !== "1") return;
    window.history.replaceState(null, "", window.location.pathname);
    void bookDemo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll effects, all with IntersectionObserver (no per-frame work):
  // reveal-on-scroll, the header turning dark over dark bands.
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const reveal = new IntersectionObserver(
      (es) =>
        es.forEach((en) => {
          if (en.isIntersecting) {
            en.target.classList.add("in");
            reveal.unobserve(en.target);
          }
        }),
      { threshold: 0.12 },
    );
    el.querySelectorAll("[data-r]").forEach((n) => reveal.observe(n));
    // A thin band where the sticky header sits: dark sections crossing it darken the header.
    const under = new Set<Element>();
    const dark = new IntersectionObserver(
      (es) => {
        es.forEach((en) => (en.isIntersecting ? under.add(en.target) : under.delete(en.target)));
        setDarkHdr(under.size > 0);
      },
      { rootMargin: "-40px 0px -92% 0px" },
    );
    el.querySelectorAll("[data-dark]").forEach((n) => dark.observe(n));
    return () => {
      reveal.disconnect();
      dark.disconnect();
    };
  }, []);

  const showOffer = offerOpen && offerIsLive();

  return (
    <div className="hm" ref={root}>
      {showOffer ? <OfferBar onClaim={() => scrollTo("pricing")} onDismiss={() => setOfferOpen(false)} /> : null}
      <GuestNav dark={darkHdr} cta={{ label: signedIn ? "Create a listing" : "Start free trial", onClick: start }} menu={<AccountMenuButton onPressed={openAccount} initial={initial} />} />
      <main>
        <Hero onStart={start} onDemo={bookDemo} />
        <Marquee />
        <section className="hm-chans" aria-label="Booking sites">
          <div className="hm-wrap">
            <p className="hm-lab">Works with the sites your guests already book on</p>
            <div className="hm-chlist">
              {supportedChannels.slice(0, 5).map((c) => (
                <span key={c}>{c}</span>
              ))}
              <button className="hm-more" onClick={() => showChannelsDialog(app)}>{`+${supportedChannels.length - 5} more`}</button>
            </div>
          </div>
        </section>
        <Manifesto />
        <Features app={app} onStart={start} />
        <CalendarSection onToast={notice} />
        <Switch />
        <Platform />
        <FeatureTabs onStart={start} />
        <Tiers onDemo={bookDemo} />
        <Pricing onStart={start} onDemo={bookDemo} />
        <PromiseSection />
        <Faq />
        <Handbook onOpen={(t) => notice(`“${t}” is coming soon.`)} />
      </main>
      <Footer onStart={start} onDemo={bookDemo} onLink={handleLink} />
    </div>
  );
}

/* ── Announcement bar: the live offer with a countdown ─────────────────── */
function OfferBar({ onClaim, onDismiss }: { onClaim: () => void; onDismiss: () => void }) {
  const left = useCountdown(launchOffer.endsAt);
  return (
    <div className="st-ann" role="region" aria-label="Offer">
      <span>
        <b>{launchOffer.headline}</b> · {launchOffer.detail}
      </span>
      <button className="st-ann-tag" onClick={onClaim}>
        {countdownLabel(left)} · Claim
      </button>
      <button className="st-ann-x" aria-label="Dismiss offer" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}

const Sub = ({ children }: { children: ReactNode }) => <p className="hm-sub">{children}</p>;

/* ── Hero ───────────────────────────────────────────────────────────────── */
const H1 = "Run every stay from one calm calendar";

function Hero({ onStart, onDemo }: { onStart: () => void; onDemo: () => void }) {
  return (
    <section className="hm-hero">
      <div className="hm-wrap hm-hero-grid">
        <div className="hm-herocopy">
          <div className="hm-status">
            <i />
            Built for homestays, villas &amp; holiday homes
          </div>
          <Sub>The channel manager that keeps every calendar in step.</Sub>
          <h1 aria-label={H1}>
            {H1.split(" ").map((w, i) => (
              <React.Fragment key={i}>
                <span className="hm-w" aria-hidden="true" style={{ animationDelay: `${0.05 + i * 0.06}s` }}>
                  {w}
                </span>{" "}
              </React.Fragment>
            ))}
          </h1>
          <p className="hm-lead">Bleiben keeps Airbnb, Booking.com, Vrbo and your direct bookings in step: prices, availability and guests, updated everywhere the moment anything changes.</p>
          <div className="hm-acts">
            <button className="hm-btn main" onClick={onStart}>
              <span className="hm-bdot" />
              Start free trial
            </button>
            <button className="hm-btn ghost" onClick={onDemo}>
              Talk to our team
            </button>
          </div>
          <p className="hm-small hm-note">No card needed · Cancel anytime</p>
        </div>
        <div className="hm-visual">
          <div className="hm-aura" aria-hidden="true" />
          <PmsPhone />
        </div>
      </div>
      <div className="hm-wrap">
        <LaptopStory />
      </div>
    </section>
  );
}

/* ── Marquee: photos and product screens, CSS-only ─────────────────────── */
const SHOTS: ({ img: string; alt: string } | { mock: () => React.JSX.Element })[] = [
  { img: "/home/terrace-sunrise.webp", alt: "Sunrise terrace" },
  { mock: CalMock },
  { img: "/home/aframe-cabin.webp", alt: "A-frame cabin" },
  { mock: SyncMock },
  { img: "/home/homestay-garden.webp", alt: "Garden homestay" },
  { mock: ExpMock },
  { mock: SiteMock },
  { mock: InboxMock },
];

function Marquee() {
  const set = (copy: boolean) =>
    SHOTS.map((s, i) => (
      <div key={`${copy}-${i}`} className="hm-shot" aria-hidden={copy || undefined}>
        {"img" in s ? (
          <>
            {/* Pre-compressed 800px WebP in /public/home, lazy and below the fold: no optimiser needed. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.img} alt={copy ? "" : s.alt} loading="lazy" decoding="async" width={800} height={600} />
            <span className="hm-tag">{s.alt}</span>
          </>
        ) : (
          <s.mock />
        )}
      </div>
    ));
  return (
    <div className="hm-marq">
      <div className="hm-track">
        {set(false)}
        {set(true)}
      </div>
    </div>
  );
}

/* ── Manifesto: words light up as it scrolls through (CSS scroll timeline) ── */
const MANI = "We started Bleiben after running holiday homes ourselves. Every feature exists because";
const MANI_AC = "a host needed it.";

function Manifesto() {
  const words = [...MANI.split(" ").map((w) => [w, false] as const), ...MANI_AC.split(" ").map((w) => [w, true] as const)];
  return (
    <section className="hm-mani hm-wrap">
      <Sub>Why Bleiben</Sub>
      <p className="hm-big">
        {words.map(([w, ac], i) => (
          <span key={i} className={ac ? "ac" : undefined} style={{ "--i": i / words.length } as React.CSSProperties}>
            {w}{" "}
          </span>
        ))}
      </p>
      <div className="hm-meta">
        <svg viewBox="0 0 160 40" aria-hidden="true">
          <defs>
            <linearGradient id="hm-gline" x1="0" x2="1">
              <stop offset="0" stopColor="#ff6fc8" />
              <stop offset=".4" stopColor="#ff9a6a" />
              <stop offset="1" stopColor="#5b4cf5" />
            </linearGradient>
          </defs>
          <path d="M4 28 C 30 6, 52 36, 78 18 S 120 10, 156 24" />
        </svg>
        <span>Built by hosts, for hosts and managers.</span>
      </div>
    </section>
  );
}

/* ── Feature cards ─────────────────────────────────────────────────────── */
const FEATS: { t: string; d: string; g: string; Mock: () => React.JSX.Element; soon?: boolean; l: string[] }[] = [
  { t: "Channel sync", d: "Prices and availability pushed to every channel in real time.", g: "g1", Mock: SyncMock, l: ["Airbnb, Booking.com, Vrbo, Agoda and more", "One edit changes rates everywhere", "Booked nights close on every other site"] },
  { t: "Offline bookings", d: "Log walk-in, phone and WhatsApp guests next to OTA ones.", g: "g2", Mock: OfflineMock, l: ["Walk-in, phone and WhatsApp guests", "Dates close on every channel", "Guest ID and add-ons in one record"] },
  { t: "Your own website", d: "A booking site under your brand, with online payments.", g: "g3", Mock: SiteMock, l: ["Your photos, rooms and rates", "Online payments", "Synced like every other channel"] },
  { t: "Expenses & profit", d: "See what each property really earns after costs.", g: "g4", Mock: ExpMock, l: ["Costs next to bookings", "Profit by property each month", "Ready for your accountant"] },
  { t: "One inbox", d: "Guest messages from every channel in a single thread list.", g: "g5", Mock: InboxMock, soon: true, l: ["Every channel in one list", "Reply from web or phone", "Marked coming soon"] },
  { t: "Team access", d: "Invite co-hosts and staff with the right permissions.", g: "g6", Mock: TeamMock, l: ["Co-hosts and caretakers", "Each person sees what they need", "Change access any time"] },
];

function Features({ app, onStart }: { app: App; onStart: () => void }) {
  const open = (f: (typeof FEATS)[number]) =>
    app.openDialog<void>(
      (close) => (
        <div className="hm-feat">
          <p className="hm-sub">{f.soon ? "Coming soon" : "Live on Bleiben"}</p>
          <h3>{f.t}</h3>
          <div className={`hm-fimg ${f.g}`}>
            <div className="hm-inner">
              <f.Mock />
            </div>
          </div>
          <p className="muted">{f.d}</p>
          <ul>
            {f.l.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <div className="hm-nav2">
            <button className="hm-btn ghost" onClick={() => close()}>
              Close
            </button>
            <button
              className="hm-btn main"
              onClick={() => {
                close();
                onStart();
              }}
            >
              Start free trial
            </button>
          </div>
        </div>
      ),
      { width: 640, white: true, style: { borderRadius: 30 } },
    );
  return (
    <section className="hm-work hm-wrap" id="product">
      <div className="hm-shead" data-r>
        <div>
          <Sub>Everything in one place.</Sub>
          <h2>
            The tools hosts reach for <em>every single day</em>
          </h2>
        </div>
        <p className="hm-lead">Tap any card to see what it does. Screens show sample properties and figures.</p>
      </div>
      <div className="hm-grid">
        {FEATS.map((f) => (
          <button key={f.t} className="hm-card" data-r onClick={() => open(f)}>
            <div className={`hm-fr ${f.g}`}>
              <div className="hm-over">
                <div className="hm-inner">
                  <f.Mock />
                </div>
              </div>
            </div>
            <div className="hm-cmeta">
              <div>
                <h3>{f.t}</h3>
                <p>{f.d}</p>
              </div>
              <span className={`hm-chip${f.soon ? " soon" : ""}`}>{f.soon ? "Soon" : "Live"}</span>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

/* ── Unified calendar (tap an open night to block it) ─────────────────── */
const DATES = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
const DN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
const PROPS: { n: string; c: string; p: [string, string]; b: [number, number, string, string][] }[] = [
  { n: "Cedar Cabin", c: "Coorg", p: ["8k", "9k"], b: [[0, 3, "air", "Ishaan"], [5, 2, "bdc", "Leah"]] },
  { n: "Riverside Loft", c: "Rishikesh", p: ["5.4k", "6.4k"], b: [[1, 4, "vrbo", "Kabir"], [6, 2, "blk", "Owner stay"]] },
  { n: "Tea Garden Villa", c: "Munnar", p: ["9.2k", "10.2k"], b: [[3, 3, "dir", "Tanvi"]] },
  { n: "Old Town Studio", c: "Jaipur", p: ["3.6k", "3.6k"], b: [[0, 2, "walk", "Walk-in"], [4, 4, "ag", "Jonas"]] },
  { n: "Lake House", c: "Udaipur", p: ["7k", "8k"], b: [[2, 2, "air", "Zara"], [6, 3, "bdc", "Dev"]] },
];

function CalendarSection({ onToast }: { onToast: (m: string) => void }) {
  const [blocked, setBlocked] = useState<Set<string>>(() => new Set());
  const toggle = (pi: number, di: number) => {
    const id = `${pi}-${di}`;
    const next = new Set(blocked);
    const was = next.delete(id);
    if (!was) next.add(id);
    setBlocked(next);
    onToast(`${PROPS[pi].n}: ${DATES[di]} Oct ${was ? "is open again" : "blocked"} on every channel (sample)`);
  };
  return (
    <section className="hm-calsec hm-wrap" id="calendar">
      <div className="hm-shead" data-r>
        <div>
          <Sub>Unified calendar.</Sub>
          <h2>
            Every booking, <em>one live view</em>
          </h2>
        </div>
        <p className="hm-lead">Airbnb, Booking.com, Vrbo, walk-ins and your own website on one timeline, on the web and in your pocket.</p>
      </div>
      <div className="hm-calwrap">
        <div className="hm-calcard">
          <div className="hm-top">
            <b>12 to 21 October</b>
            <span className="hm-small">Try it: tap any open date to block it</span>
          </div>
          <div className="hm-calscroll">
            <div className="hm-cal">
              <span />
              {DATES.map((d, i) => (
                <div key={d} className={`dh${i === 5 || i === 6 ? " we" : ""}`}>
                  {DN[i]}
                  <b>{d}</b>
                </div>
              ))}
              {PROPS.map((p, pi) => {
                const cells: ReactNode[] = [
                  <div key="n" className="pr">
                    {p.n}
                    <span>{p.c}</span>
                  </div>,
                ];
                for (let i = 0; i < DATES.length; ) {
                  const bk = p.b.find((x) => x[0] === i);
                  if (bk) {
                    const [, len, k, g] = bk;
                    cells.push(
                      <div key={i} className={`b k-${k}`} style={{ gridColumn: `span ${len}` }}>
                        <b>{g}</b>
                        <small>{`${len} nights · ${CH[k][0]}`}</small>
                      </div>,
                    );
                    i += len;
                  } else {
                    const di = i;
                    const bl = blocked.has(`${pi}-${di}`);
                    cells.push(
                      <button key={i} className={`o${bl ? " blk" : ""}`} aria-label={`${p.n}, ${DATES[di]} October, ${bl ? "blocked, tap to open" : "open, tap to block"}`} onClick={() => toggle(pi, di)}>
                        {bl ? "Blocked" : `₹${p.p[di === 5 || di === 6 ? 1 : 0]}`}
                      </button>,
                    );
                    i += 1;
                  }
                }
                return <React.Fragment key={p.n}>{cells}</React.Fragment>;
              })}
            </div>
          </div>
          <div className="hm-legend">
            {Object.values(CH).map(([n, c]) => (
              <span key={n}>
                <i style={{ background: c }} />
                {n}
              </span>
            ))}
          </div>
        </div>
        <div>
          <div className="hm-phone" data-r>
            <div className="hm-scr">
              <div className="hm-bar0">
                <span>9:41</span>
                <span>Bleiben</span>
              </div>
              <div className="hm-toast2">
                <i />
                <div>
                  <b>New Airbnb booking</b>
                  <span>Lake House, 2 nights</span>
                </div>
              </div>
              <div className="hm-list">
                {(
                  [
                    ["Arriving today", "2 guests"],
                    ["Leaving today", "1 guest"],
                    ["Open nights this week", "9"],
                    ["Cedar Cabin, Coorg", "₹8k"],
                    ["Lake House, Udaipur", "₹7k"],
                  ] as const
                ).map(([a, b]) => (
                  <div key={a}>
                    <b>{a}</b>
                    <em>{b}</em>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <ul className="hm-pts">
            <li>Every property, one view</li>
            <li>Change prices in a click</li>
            <li>Block any date</li>
            <li>Same calendar on your phone</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ── Why hosts switch ──────────────────────────────────────────────────── */
function Switch() {
  return (
    <section className="hm-switch hm-wrap">
      <div className="hm-center" data-r>
        <Sub>Why hosts switch.</Sub>
        <h2>
          Spend less time managing. <em>More time hosting.</em>
        </h2>
      </div>
      <div className="hm-vs" data-r>
        <div className="hm-vbox no">
          <p className="hm-k">Without Bleiben</p>
          <h3>Hosting the hard way</h3>
          <ul>
            {["Updating five calendars by hand after every booking", "Double bookings and awkward cancellation calls", "Paying commission on guests who would have booked direct", "Income and expenses spread across spreadsheets", "Evenings lost to changing prices one channel at a time"].map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <div className="hm-vbox hm-glow">
          <p className="hm-k">With Bleiben</p>
          <h3>Less admin. More bookings. A calmer week.</h3>
          <div className="hm-nums">
            {(
              [
                ["1", "calendar for every channel and property"],
                ["0", "manual copy-paste between booking sites"],
                ["1 click", "to change prices across your portfolio"],
                ["₹0", "commission on bookings from your own site"],
              ] as const
            ).map(([v, l]) => (
              <div key={l}>
                <strong>{v}</strong>
                <span>{l}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Dark platform band with sticky stage ──────────────────────────────── */
const STEPS: { h: string; p: string; l: string[]; Mock: () => React.JSX.Element }[] = [
  { h: "Never worry about double bookings", p: "Bookings, availability and prices sync across every connected channel the moment anything changes.", l: ["Real-time sync", "Airbnb, Booking.com, Vrbo, Agoda", "Your own site too", "Walk-ins close dates as well"], Mock: ChannelGridMock },
  { h: "Run the whole business from one place", p: "Direct bookings, walk-ins, enquiries, invoices, add-ons and daily operations in one simple dashboard.", l: ["WhatsApp guests", "GST invoices", "Guest ID", "Meal add-ons and pickups"], Mock: OfflineMock },
  { h: "Turn more bookings into more profit", p: "Grow direct bookings, price smarter and track every expense to see how each property really performs.", l: ["Profit by property", "Monthly reports", "Expense tracking", "Fewer commission fees"], Mock: ExpMock },
];

function Platform() {
  const [on, setOn] = useState(0);
  const steps = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = steps.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((en) => {
          if (en.isIntersecting) setOn(Number((en.target as HTMLElement).dataset.i));
        }),
      { rootMargin: "-45% 0px -45% 0px" },
    );
    el.querySelectorAll("[data-i]").forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);
  return (
    <section className="hm-dark" data-dark>
      <div className="hm-wrap">
        <Sub>Everything you need.</Sub>
        <h2>One platform. Every booking. Every guest.</h2>
        <div className="hm-how">
          <div ref={steps}>
            {STEPS.map((s, i) => (
              <div key={s.h} className={`hm-step${on === i ? " on" : ""}`} data-i={i}>
                <span className="hm-no">{`0${i + 1}`}</span>
                <h3>{s.h}</h3>
                <p>{s.p}</p>
                <ul>
                  {s.l.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                <div className="hm-mob">
                  <div className="hm-inner">
                    <s.Mock />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="hm-stage" aria-hidden="true">
            {STEPS.map((s, i) => (
              <div key={s.h} className={`hm-v${on === i ? " on" : ""}`}>
                <div className="hm-inner">
                  <s.Mock />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Feature tabs ──────────────────────────────────────────────────────── */
const TABS: { t: string; h: string; p: string; Mock: () => React.JSX.Element; soon?: boolean }[] = [
  { t: "Calendar", h: "One calendar. Every booking. Full control.", p: "Every property and every channel on one timeline. Change a price, block a date or move a guest without opening five tabs.", Mock: CalMock },
  { t: "Direct bookings", h: "Your guests, your terms.", p: "Take phone, walk-in and WhatsApp bookings in the same place as channel bookings, with invoices in your name.", Mock: OfflineMock },
  { t: "Channel manager", h: "Sell everywhere, update once.", p: "Two-way sync with the booking sites your guests use, so rates and availability match everywhere.", Mock: SyncMock },
  { t: "Booking website", h: "A site that carries your name.", p: "Returning guests book you directly, pay online and skip the commission.", Mock: SiteMock },
  { t: "Smart listings", h: "Sell the whole home or by the room.", p: "List one villa as a whole home and as separate rooms. Bleiben closes the right ones when either sells.", Mock: ListingsMock },
  { t: "Bulk pricing", h: "Long weekend? One edit.", p: "Change rates across many homes and every channel at once, for a date range or a season.", Mock: BulkMock },
  { t: "Expenses", h: "Know what each home earns.", p: "Record costs as they happen and see profit by property, month by month.", Mock: ExpMock },
  { t: "Analytics", soon: true, h: "Plain numbers on how you are doing.", p: "Occupancy, rates and where bookings come from, on one page. Marked coming soon.", Mock: AnalyticsMock },
  { t: "Inbox", soon: true, h: "Every guest message in one list.", p: "Messages from every channel in a single thread list. Marked coming soon.", Mock: InboxMock },
  { t: "Team", h: "The right access for everyone.", p: "Invite co-hosts and staff, and decide what each person can see and change.", Mock: TeamMock },
];

function FeatureTabs({ onStart }: { onStart: () => void }) {
  const [sel, setSel] = useState(0);
  const f = TABS[sel];
  return (
    <section className="hm-tabsec hm-wrap">
      <div className="hm-center" data-r>
        <Sub>Designed for every host.</Sub>
        <h2>
          From one property <em>to one thousand</em>
        </h2>
      </div>
      <div className="hm-tabs" role="tablist">
        {TABS.map((x, i) => (
          <button key={x.t} role="tab" aria-selected={i === sel} onClick={() => setSel(i)}>
            {x.t}
            {x.soon ? <small> soon</small> : null}
          </button>
        ))}
      </div>
      <div key={sel} className="hm-tpanel" role="tabpanel">
        <div>
          <h3>{f.h}</h3>
          <p>{f.p}</p>
          <button className="hm-btn main" style={{ marginTop: 24 }} onClick={onStart}>
            <span className="hm-bdot" />
            Start free trial
          </button>
        </div>
        <div className="hm-vis">
          <f.Mock />
        </div>
      </div>
    </section>
  );
}

/* ── Grows with you ────────────────────────────────────────────────────── */
const TIERS = [
  { t: "Independent hosts", who: "1–5 properties. Run your homestay professionally, build your brand and keep more of what you earn.", l: ["Unified calendar & channel sync", "Direct bookings with branded invoices", "Expense tracking & monthly reports"], s: [["₹1.2L", "Revenue this month"], ["71%", "Occupancy"], ["3", "Homes"]] },
  { t: "Property managers", badge: "★ Our speciality", who: "6+ properties. Automation and portfolio tools that let your team grow without growing the chaos.", glow: true, l: ["Room-level & whole-home listings from one property", "Bulk pricing across the portfolio", "Portfolio analytics & profit tracking"], s: [["₹7.4L", "Portfolio revenue"], ["14", "Properties"], ["1 edit", "Weekend rate on every home"]] },
];

function Tiers({ onDemo }: { onDemo: () => void }) {
  const [sel, setSel] = useState(1);
  const t = TIERS[sel];
  return (
    <section className="hm-grows hm-wrap">
      <div className="hm-center" data-r>
        <Sub>Grows with you.</Sub>
        <h2>
          Start with one home. <em>Scale to a portfolio.</em>
        </h2>
        <div className="hm-seg" role="tablist" style={{ marginTop: 30 }}>
          {TIERS.map((x, i) => (
            <button key={x.t} role="tab" aria-selected={i === sel} onClick={() => setSel(i)}>
              {x.t}
            </button>
          ))}
        </div>
      </div>
      <div key={sel} className="hm-tier">
        <div className={`hm-tbox${t.glow ? " hm-glow" : ""}`}>
          {t.badge ? <span className="hm-badge">{t.badge}</span> : null}
          <h3>{t.t}</h3>
          <p className="hm-who">{t.who}</p>
          <ul className="hm-ticks">
            {t.l.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <button className="hm-btn main" style={{ marginTop: 26 }} onClick={onDemo}>
            <span className="hm-bdot" />
            Talk to our team
          </button>
        </div>
        <div className="hm-stats">
          {t.s.map(([v, l], i) => (
            <div key={l} className={i === 2 ? "wide" : undefined}>
              <strong>{v}</strong>
              <span>{l}</span>
            </div>
          ))}
        </div>
        <p className="hm-small hm-tnote">Sample figures for an example portfolio.</p>
      </div>
    </section>
  );
}

/* ── Pricing calculator (list prices in INR per month) ─────────────────── */
const PER_LISTING = 499;
const WEBSITE = 299;
const MAX_LISTINGS = 50;
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function Pricing({ onStart, onDemo }: { onStart: () => void; onDemo: () => void }) {
  const [annual, setAnnual] = useState(true);
  const [q, setQRaw] = useState(1);
  const [website, setWebsite] = useState(false);
  const setQ = (v: number) => setQRaw(Math.min(MAX_LISTINGS, Math.max(1, v)));
  const disc = currentAnnualDiscount();
  const base = q * PER_LISTING + (website ? WEBSITE : 0);
  // Same rounding as billing: a whole-rupee monthly price, then × 12 for the year.
  const monthly = annual ? Math.round(base * (1 - disc)) : base;
  return (
    <section className="hm-pricing hm-wrap" id="pricing">
      <div className="hm-center" data-r>
        <Sub>Transparent pricing.</Sub>
        <h2>
          Simple pricing. <em>No hidden commission.</em>
        </h2>
        <p className="hm-lead">Pay per listing and scale as you grow.</p>
      </div>
      <div className="hm-pcard hm-glow" data-r>
        <div className="hm-prow">
          <div className="hm-seg" role="tablist" aria-label="Billing">
            <button role="tab" aria-selected={!annual} onClick={() => setAnnual(false)}>
              Monthly
            </button>
            <button role="tab" aria-selected={annual} onClick={() => setAnnual(true)}>
              Annual
            </button>
          </div>
          {annual ? <span className="hm-save">{`Save ${Math.round(disc * 100)}%`}</span> : null}
        </div>
        <div className="hm-prow" style={{ marginTop: 26, alignItems: "flex-end" }}>
          <div className="hm-price">
            <strong>{inr(monthly)}</strong> <span>{annual ? "a month, billed yearly" : "a month"}</span>
          </div>
          <div className="hm-small">{annual ? `${inr(monthly * 12)} a year` : `${q} listing${q > 1 ? "s" : ""}${website ? " + website" : ""}`}</div>
        </div>
        <div className="hm-qty">
          <span>Listings</span>
          <button type="button" aria-label="Fewer listings" disabled={q <= 1} onClick={() => setQ(q - 1)}>
            −
          </button>
          <output>{q === MAX_LISTINGS ? `${MAX_LISTINGS}+` : q}</output>
          <button type="button" aria-label="More listings" disabled={q >= MAX_LISTINGS} onClick={() => setQ(q + 1)}>
            +
          </button>
          <input type="range" min={1} max={MAX_LISTINGS} value={q} aria-label="Number of listings" onChange={(e) => setQ(Number(e.target.value))} />
        </div>
        <label className="hm-web">
          <span>
            <b>Add a booking website</b>
            <span className="hm-small">Take commission-free bookings on your own site.</span>
          </span>
          <span className="switch">
            <input type="checkbox" checked={website} onChange={(e) => setWebsite(e.target.checked)} />
            <span />
          </span>
        </label>
        <ul className="hm-plist">
          <li>Channel manager and unified calendar</li>
          <li>Direct and walk-in bookings</li>
          <li>Expenses and profit by property</li>
          <li>Guided onboarding</li>
        </ul>
        <div className="hm-acts" style={{ justifyContent: "flex-start" }}>
          <button className="hm-btn main" onClick={onStart}>
            <span className="hm-bdot" />
            Start free trial
          </button>
          <button className="hm-btn ghost" onClick={onDemo}>
            Talk to our team
          </button>
        </div>
        <p className="hm-small" style={{ marginTop: 16 }}>
          No card needed. Cancel an annual plan anytime and we refund the unused months.
        </p>
      </div>
    </section>
  );
}

/* ── Promise + values ──────────────────────────────────────────────────── */
function PromiseSection() {
  return (
    <>
      <section className="hm-prom hm-wrap">
        <div data-r>
          <Sub>The Bleiben promise.</Sub>
          <h2>
            Support you can <em>always count on</em>
          </h2>
        </div>
        <div className="hm-acc" data-r>
          {(
            [
              ["Guided onboarding", "A real person helps you connect channels, import listings and set prices in your first week."],
              ["Move from your old tools", "We migrate your existing listings, rates and upcoming bookings so nothing gets lost."],
              ["Host handbook", "Practical guides, templates and local regulation checklists to help you host with confidence."],
            ] as const
          ).map(([q, a], i) => (
            <details key={q} open={i === 0}>
              <summary>
                {q}
                <span className="hm-pm" aria-hidden="true" />
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>
      <div className="hm-wrap">
        <div className="hm-row4" data-r>
          {(
            [
              ["1-on-1 onboarding", "Set up with you on a call."],
              ["7 days a week", "Human support."],
              ["Free listing migration", "We move your listings across."],
              ["Live training", "Sessions for you and your team."],
            ] as const
          ).map(([t, s]) => (
            <div key={t}>
              <strong>{t}</strong>
              <span>{s}</span>
            </div>
          ))}
        </div>
      </div>
      <section className="hm-values hm-wrap">
        <div data-r>
          <Sub>Why Bleiben.</Sub>
          <h2>
            Built by hosts, <em>for hosts &amp; managers</em>
          </h2>
        </div>
        <div className="hm-row4" data-r>
          {(
            [
              ["Built with hosts", "Shaped by people who run homestays, not just software teams."],
              ["Made for India, ready for the world", "GST invoices, UPI-friendly payments and Indian OTAs alongside global ones."],
              ["Your data stays yours", "Export bookings, guests and reports whenever you like."],
              ["Humans on call", "Real people help you set up, migrate and grow."],
            ] as const
          ).map(([t, s]) => (
            <div key={t}>
              <strong>{t}</strong>
              <span>{s}</span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

/* ── Questions (native <details>, no script) ───────────────────────────── */
function Faq() {
  return (
    <section className="hm-faq hm-wrap" id="faq">
      <div data-r>
        <Sub>Questions.</Sub>
        <h2>
          What hosts <em>ask first</em>
        </h2>
      </div>
      <div className="hm-acc">
        {faqs.map(([q, a], i) => (
          <details key={q} open={i === 0}>
            <summary>
              {q}
              <span className="hm-pm" aria-hidden="true" />
            </summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/* ── Host handbook ─────────────────────────────────────────────────────── */
function Handbook({ onOpen }: { onOpen: (title: string) => void }) {
  return (
    <section className="hm-hand hm-wrap" id="handbook">
      <div className="hm-shead" data-r>
        <div>
          <Sub>Host handbook.</Sub>
          <h2>
            Guides for <em>smarter hosting</em>
          </h2>
        </div>
        <p className="hm-lead">Short reads from people who run homestays.</p>
      </div>
      <div className="hm-guides">
        {guides.map(([k, t]) => (
          <button key={t} className="hm-guide" onClick={() => onOpen(t)}>
            <small>{k}</small>
            <b>{t}</b>
            <em>Read the guide →</em>
          </button>
        ))}
      </div>
    </section>
  );
}

/* ── Footer ────────────────────────────────────────────────────────────── */
function Footer({ onStart, onDemo, onLink }: { onStart: () => void; onDemo: () => void; onLink: (l: HomeLink) => void }) {
  return (
    <footer className="hm-foot" data-dark>
      <div className="hm-wrap">
        <div className="hm-fcta">
          <h2>
            One platform. Every booking. <em>More profit.</em>
          </h2>
          <p>Set up in an afternoon. No card needed.</p>
          <div className="hm-acts">
            <button className="hm-btn main" onClick={onStart}>
              <span className="hm-bdot" />
              Start free trial
            </button>
            <button className="hm-btn ghost dk" onClick={onDemo}>
              Book a demo
            </button>
          </div>
        </div>
        <div className="hm-cols">
          <div>
            <span className="wm light">
              bleiben
              <i />
            </span>
            <span>The calm way to run homestays, villas and holiday homes.</span>
          </div>
          {footerColumns.map(([h, links]) => (
            <div key={h}>
              <h4>{h}</h4>
              {links.map(([label, link]) => (
                <button key={label} onClick={() => onLink(link)}>
                  {label}
                </button>
              ))}
            </div>
          ))}
          <div>
            <h4>Popular destinations</h4>
            <span>{popularDestinations.join(" · ")}</span>
          </div>
        </div>
      </div>
      <div className="hm-bigwm" aria-hidden="true">
        bleiben
      </div>
      <p className="hm-copy">{`© ${new Date().getFullYear()} Bleiben`}</p>
    </footer>
  );
}
