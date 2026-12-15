"use client";

import React, { ReactNode, useRef, useState } from "react";
import { Icon } from "@/components/ui";
import { BleibenWordmark } from "@/components/brand";
import { money } from "../bookings/api";
import { channels, currentAnnualDiscount, faqs, footerColumns, guides, HomeLink, offerIsLive, pending, popularDestinations, socialLinks, supportedChannels, demo, signup } from "./content";
import { AccentHeadline, body, BulletLine, CalendarMock, ChannelSyncBoard, IconBadge, OfferCard, PhoneCalendarMock, PillButton, ResponsiveGrid, SectionIntro, SectionShell, SurfaceCard, title, useHomeLayout, HOME_MAX } from "./home-kit";

const Tag = ({ label, dark }: { label: string; dark?: boolean }) => (
  <span style={{ padding: "6px 12px", borderRadius: 999, background: dark ? "rgba(255,255,255,.08)" : "rgba(244,170,53,.12)", fontSize: 11.5, letterSpacing: 1.4, fontWeight: 600, color: dark ? "rgba(255,255,255,.7)" : "var(--clay)", display: "inline-block" }}>
    {label.toUpperCase()}
  </span>
);

const Accordion = ({ items, initiallyOpen }: { items: [string, string][]; initiallyOpen?: number }) => (
  <>
    {items.map(([q, a], i) => (
      <details key={q} className="expansion" open={i === initiallyOpen} style={{ borderTop: i > 0 ? "1px solid var(--line)" : undefined }}>
        <summary className="row" style={{ padding: "16px 24px", gap: 8 }}>
          <span className="grow" style={title(16)}>
            {q}
          </span>
          <Icon name="expand_more" color="var(--forest)" />
        </summary>
        <div style={{ padding: "0 24px 20px", ...body(15) }}>{a}</div>
      </details>
    ))}
  </>
);

function Split({ wide, left, right, gap = 56, flex = [1, 1], align = "center" }: { wide: boolean; left: ReactNode; right: ReactNode; gap?: number; flex?: [number, number]; align?: string }) {
  if (!wide)
    return (
      <div className="col" style={{ gap: 32 }}>
        {left}
        {right}
      </div>
    );
  return (
    <div className="row" style={{ gap, alignItems: align }}>
      <div style={{ flex: flex[0], minWidth: 0 }}>{left}</div>
      <div style={{ flex: flex[1], minWidth: 0 }}>{right}</div>
    </div>
  );
}

// 1. Hero — light two-column header, then a bento: tabbed product stage + offer/channels column.
export function HeroSection({ onStart, onTalk, onSeePricing, onAllChannels }: { onStart: () => void; onTalk: () => void; onSeePricing: () => void; onAllChannels: () => void }) {
  const { wide, medium, gutter } = useHomeLayout();
  const [tab, setTab] = useState(0);
  const stages: [string, string][] = [
    ["sync_alt", "Channel sync"],
    ["calendar_month", "Calendar"],
    ["smartphone", "On your phone"],
  ];
  return (
    <section className="hero-v3" style={{ padding: `${medium ? 64 : 40}px ${gutter}px ${medium ? 80 : 48}px` }}>
      <div style={{ maxWidth: HOME_MAX, margin: "0 auto", position: "relative" }}>
        <div className={wide ? "row" : "col"} style={{ gap: wide ? 56 : 28, alignItems: wide ? "flex-end" : "flex-start" }}>
          <div className="col rise" style={{ flex: 7, minWidth: 0, alignItems: "flex-start" }}>
            <span className="row hero-badge">
              <i className="live-dot" />
              <span>Built for homestays, villas &amp; holiday homes</span>
            </span>
            <div style={{ height: 22 }} />
            <AccentHeadline lead="Run every stay from " accent="one calm calendar" size={68} />
            <p style={{ maxWidth: 600, marginTop: 20, ...body(18.5) }}>Bleiben keeps Airbnb, Booking.com, Vrbo and your direct bookings in step — prices, availability and guests, updated everywhere the moment anything changes.</p>
          </div>
          <div className="col rise" style={{ flex: 5, minWidth: 0, gap: 14, alignItems: wide ? "stretch" : "flex-start", animationDelay: "0.12s" }}>
            <div className="wrap" style={{ gap: 10 }}>
              <button className="cta cta-primary" onClick={onStart}>
                Start free trial
                <span className="cta-ico">
                  <Icon name="arrow_forward" size={18} />
                </span>
              </button>
              <button className="cta cta-secondary" onClick={onTalk}>
                <Icon name="headset_mic" size={18} />
                Talk to our team
              </button>
            </div>
            <div className="wrap" style={{ gap: 4 }}>
              <span style={body(13.5)}>No card needed · Cancel anytime ·</span>
              <button className="link-btn" onClick={onSeePricing} style={{ fontSize: 13.5, textDecoration: "underline", padding: "0 4px" }}>
                See pricing
              </button>
            </div>
          </div>
        </div>

        <div className="hero-bento" style={{ gridTemplateColumns: wide ? "minmax(0, 1fr) 320px" : "minmax(0, 1fr)", marginTop: medium ? 44 : 28 }}>
          <div className="hero-stage rise" style={{ animationDelay: "0.2s" }}>
            <div className="row stage-tabs" role="tablist">
              {stages.map(([icon, label], i) => (
                <button key={label} role="tab" aria-selected={tab === i} className={`stage-tab${tab === i ? " on" : ""}`} onClick={() => setTab(i)}>
                  <Icon name={icon} size={17} />
                  {label}
                </button>
              ))}
            </div>
            <TiltFrame>
              <div className="row hero-frame-bar">
                <span />
                <span />
                <span />
                <i className="live-dot" title="Live sync" />
              </div>
              <div key={tab} className="stage-swap" style={{ padding: medium ? 18 : 10 }}>
                {tab === 0 ? (
                  <ChannelSyncBoard />
                ) : tab === 1 ? (
                  <CalendarMock />
                ) : (
                  <div className="center" style={{ padding: "8px 0", background: "var(--mist)", borderRadius: 14 }}>
                    <PhoneCalendarMock />
                  </div>
                )}
              </div>
            </TiltFrame>
          </div>
          <div className="col" style={{ gap: 16 }}>
            {offerIsLive() ? (
              <div className="hero-offer rise" style={{ animationDelay: "0.28s" }}>
                <OfferCard onSeePricing={onSeePricing} />
              </div>
            ) : null}
            <div className="hero-side rise" style={{ animationDelay: "0.34s" }}>
              <div className="eyebrow" style={{ color: "var(--muted)" }}>
                Works with the channels you already use
              </div>
              <div className="wrap" style={{ gap: 8, marginTop: 12 }}>
                {channels.map((c) => (
                  <span key={c.name} className="row channel-chip">
                    <Icon name={c.icon} size={16} color={c.color} fill />
                    {c.name}
                  </span>
                ))}
                <button title="See all supported channels" className="channel-chip more" onClick={onAllChannels}>
                  {`+${supportedChannels.length - channels.length} more`}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** App-window frame that tilts gently toward the pointer (flat for touch and reduced motion). */
function TiltFrame({ children, style }: { children: ReactNode; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const [t, setT] = useState("");
  const move = (e: React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    setT(`perspective(1400px) rotateX(${(-y * 4).toFixed(2)}deg) rotateY(${(x * 5).toFixed(2)}deg) translateY(-4px)`);
  };
  return (
    <div ref={ref} className="hero-frame rise" onMouseMove={move} onMouseLeave={() => setT("")} style={{ animationDelay: "0.34s", ...style, transform: t || undefined }}>
      {children}
    </div>
  );
}

// 2. Feature tiles — numbered, with a terra index and a hairline top rule.
export function FeatureTilesSection({ id }: { id: string }) {
  const tiles: [string, string, string][] = [
    ["sync_alt", "Channel sync", "Prices and availability pushed to every channel in real time."],
    ["phone_in_talk", "Offline bookings", "Log walk-in, phone and WhatsApp guests next to OTA ones."],
    ["language", "Your own website", "A booking site under your brand, with online payments."],
    ["account_balance_wallet", "Expenses & profit", "See what each property really earns after costs."],
    ["forum", "One inbox", "Guest messages from every channel in a single thread list."],
    ["groups_2", "Team access", "Invite co-hosts and staff with the right permissions."],
  ];
  return (
    <SectionShell vertical={88} id={id}>
      <SectionIntro eyebrow="Everything in one place" lead="The tools hosts reach for " accent="every single day" />
      <div style={{ height: 40 }} />
      <ResponsiveGrid minItemWidth={300}>
        {tiles.map(([icon, t, text], i) => (
          <div key={t} className="feature-tile">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span style={{ fontFamily: "var(--font-display)", fontSize: 13, fontWeight: 600, letterSpacing: 1.2, color: "var(--clay)" }}>{String(i + 1).padStart(2, "0")}</span>
              <IconBadge icon={icon} size={40} />
            </div>
            <div style={{ marginTop: 22, ...title(19) }}>{t}</div>
            <div style={{ marginTop: 6, ...body(14.5) }}>{text}</div>
          </div>
        ))}
      </ResponsiveGrid>
    </SectionShell>
  );
}

// 3. Unified calendar
export function CalendarSection({ id, onExplore }: { id: string; onExplore: () => void }) {
  const { width } = useHomeLayout();
  const points: [string, string, string][] = [
    ["view_timeline", "Every property, one view", "Bookings from all channels on a single colour-coded timeline."],
    ["price_change", "Change prices in a click", "Edit one night or every weekend across properties at once."],
    ["event_busy", "Block any date", "Maintenance, owner stays or walk-ins — closed everywhere in seconds."],
    ["phone_iphone", "Same calendar on your phone", "The Bleiben app stays in sync wherever you are."],
  ];
  return (
    <SectionShell background="var(--mist)" id={id}>
      <div className="col" style={{ alignItems: "center" }}>
        <SectionIntro eyebrow="Unified calendar" lead="Every booking, " accent="one live view" subtitle="Airbnb, Booking.com, Vrbo, walk-ins and your own website on one timeline — on the web and in your pocket." />
        <span className="row" style={{ marginTop: 18, padding: "8px 14px", background: "#fff", borderRadius: 999, border: "1px solid var(--line)", gap: 8 }}>
          <Icon name="touch_app" size={16} color="var(--clay)" />
          <span style={body(13.5, "var(--ink)")}>Try it: tap any open date to block it</span>
        </span>
      </div>
      <div style={{ height: 26 }} />
      {width >= 1180 ? (
        <div className="row" style={{ gap: 28 }}>
          <div className="grow">
            <CalendarMock />
          </div>
          <PhoneCalendarMock />
        </div>
      ) : (
        <>
          <CalendarMock />
          <div className="center" style={{ marginTop: 28 }}>
            <PhoneCalendarMock />
          </div>
        </>
      )}
      <div style={{ textAlign: "center", marginTop: 12, ...body(14) }}>The same live calendar, on web and mobile.</div>
      <div style={{ height: 36 }} />
      <ResponsiveGrid minItemWidth={240} maxColumns={4}>
        {points.map(([icon, t, text]) => (
          <div key={t}>
            <IconBadge icon={icon} color="var(--clay)" size={40} />
            <div style={{ marginTop: 12, ...title(16.5) }}>{t}</div>
            <div style={{ marginTop: 4, ...body(14.5) }}>{text}</div>
          </div>
        ))}
      </ResponsiveGrid>
      <div className="center" style={{ marginTop: 28 }}>
        <button className="link-btn" onClick={onExplore} style={{ fontSize: 15 }}>
          See the calendar live in a demo →
        </button>
      </div>
    </SectionShell>
  );
}

// 4. Before / after
export function BeforeAfterSection() {
  const { wide } = useHomeLayout();
  const pains = [
    "Updating five calendars by hand after every booking",
    "Double bookings and awkward cancellation calls",
    "Paying commission on guests who would have booked direct",
    "Income and expenses spread across spreadsheets",
    "Evenings lost to changing prices one channel at a time",
  ];
  const wins: [string, string][] = [
    ["1", "calendar for every channel and property"],
    ["0", "manual copy-paste between booking sites"],
    ["1 click", "to change prices across your portfolio"],
    ["₹0", "commission on bookings from your own site"],
  ];
  const before = (
    <div style={{ padding: 30, background: "var(--night)", borderRadius: 24, height: "100%" }}>
      <Tag label="Without Bleiben" dark />
      <div style={{ marginTop: 18, ...title(24, "#fff") }}>Hosting the hard way</div>
      <div style={{ height: 18 }} />
      {pains.map((p) => (
        <BulletLine key={p} text={p} icon="close" iconColor="#FF8A80" textColor="rgba(255,255,255,.7)" />
      ))}
    </div>
  );
  const after = (
    <SurfaceCard padding={30} color="linear-gradient(130deg,#fff7e7 0%,#fdf9f1 100%)" borderColor="rgba(244,170,53,.35)" style={{ height: "100%" }}>
      <Tag label="With Bleiben" />
      <div style={{ marginTop: 18, ...title(24) }}>Your business on autopilot</div>
      <div style={{ marginTop: 6, ...body() }}>Less admin. More bookings. A calmer week.</div>
      <div style={{ height: 18 }} />
      {wins.map(([v, l]) => (
        <div key={l} className="row" style={{ marginBottom: 10, padding: "14px 18px", background: "#fff", borderRadius: 16 }}>
          <span className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", width: 92, fontSize: 26, fontWeight: 600, color: "var(--forest)", flexShrink: 0 }}>
            {v}
          </span>
          <span style={body(14.5, "var(--ink)")}>{l}</span>
        </div>
      ))}
    </SurfaceCard>
  );
  const arrow = (
    <span className="center" style={{ width: 48, height: 48, borderRadius: 24, background: "var(--clay)", flexShrink: 0, transform: wide ? undefined : "rotate(90deg)" }}>
      <Icon name="arrow_forward" color="#fff" />
    </span>
  );
  return (
    <SectionShell>
      <SectionIntro eyebrow="Why hosts switch" lead="Spend less time managing. " accent="More time hosting." subtitle="Whether you run one homestay or a hundred holiday homes, Bleiben takes the repetitive work off your plate so you can focus on guests." />
      <div style={{ height: 48 }} />
      {wide ? (
        <div className="row" style={{ alignItems: "stretch" }}>
          <div className="grow">{before}</div>
          <div className="center" style={{ padding: "0 20px" }}>
            {arrow}
          </div>
          <div className="grow">{after}</div>
        </div>
      ) : (
        <div className="col">
          {before}
          <div className="center" style={{ padding: "16px 0" }}>
            {arrow}
          </div>
          {after}
        </div>
      )}
    </SectionShell>
  );
}

// 5. Feature tabs
const featureTabs: { label: string; icon: string; title: string; tags: string[]; bullets: string[]; soon?: boolean }[] = [
  { label: "Calendar", icon: "calendar_month", title: "One calendar. Every booking. Full control.", tags: ["Real-time sync", "All channels", "All properties"], bullets: ["See bookings from every connected channel across all your properties.", "Manage OTA, direct, walk-in and offline bookings from one screen.", "Change availability and prices once — every channel follows.", "Automatic sync keeps double bookings off your calendar."] },
  { label: "Direct bookings", icon: "storefront", title: "Own your guests. Keep more of every booking.", tags: ["No commission", "Branded invoices", "Upsells"], bullets: ["Record direct, phone, WhatsApp and walk-in bookings professionally.", "Send branded confirmations, payment reminders and invoices.", "Track add-ons like meals, transfers and experiences per stay.", "Turn happy guests into repeat direct bookings."] },
  { label: "Channel manager", icon: "hub", title: "More channels. More travellers. More bookings.", tags: ["Indian & global OTAs", "Real-time sync", "No double bookings"], bullets: ["Connect Airbnb, Booking.com, Vrbo, Agoda, MakeMyTrip and more.", "Reach travellers wherever they search without extra admin.", "Prices, availability and bookings stay in sync automatically.", "Manage every channel from a single dashboard."] },
  { label: "Booking website", icon: "web", title: "Your brand. Your website. Your guests.", tags: ["Custom domain", "Online payments", "SEO-ready"], bullets: ["Launch a fast, mobile-friendly booking site under your own name.", "Accept secure online payments with no platform commission.", "Availability syncs with your channels in real time.", "Built to be found on search engines from day one."] },
  { label: "Smart listings", icon: "dashboard_customize", title: "One property. Many listings. Zero double bookings.", tags: ["Room or whole home", "Linked availability", "Peak-season mode"], bullets: ["List the same home as single rooms, room combinations or the entire property.", "A booking on any version closes the overlapping ones automatically.", "Fill more nights in the off season by letting guests book the way they want.", "Switch to whole-home only for peak dates with one tap."] },
  { label: "Bulk pricing", icon: "trending_up", title: "Single or bulk price changes, without the busywork.", tags: ["Bulk updates", "Percentage rules", "Seasons"], bullets: ["Raise or lower prices across many properties with one percentage.", "Prepare weekends, festivals and long weekends in a few taps.", "Changes reach every channel instantly.", "Coming soon: demand-based price suggestions."] },
  { label: "Expenses", icon: "receipt_long", title: "Know your real profit, not just your revenue.", tags: ["Property P&L", "Expense tracking", "Reports"], bullets: ["Log rent, salaries, utilities, repairs, commission and supplies.", "See profit per property and per month at a glance.", "Spot which homes earn the most — and which cost you.", "Export clean reports for your accountant."] },
  { label: "Analytics", icon: "insights", title: "Turn your booking data into better decisions.", tags: ["Occupancy & ADR", "Channel mix", "Portfolio trends"], bullets: ["Track revenue, occupancy, average daily rate and direct-booking share.", "See which channels and properties perform best.", "Compare months and seasons across your whole portfolio.", "Coming soon: ask questions about your business in plain language."], soon: true },
  { label: "Inbox", icon: "mark_chat_unread", title: "Every guest message. One inbox.", tags: ["All channels", "Saved replies", "Smart suggestions"], bullets: ["Read and reply to Airbnb, Booking.com and direct guests in one place.", "Save answers to the questions guests ask every week.", "Never miss a message while you are on the move.", "Coming soon: suggested replies drafted for you."], soon: true },
  { label: "Team", icon: "badge", title: "Let your team help run the business.", tags: ["Co-hosts", "Manager roles", "Shared access"], bullets: ["Add co-hosts, caretakers and managers to your account.", "Give each person access to just the properties they handle.", "No more sharing your personal login.", "Work together as your portfolio grows."] },
];

export function FeatureTabsSection({ onLearnMore }: { onLearnMore: (label: string) => void }) {
  const { wide } = useHomeLayout();
  const [index, setIndex] = useState(0);
  const tab = featureTabs[index];
  const detail = (
    <div>
      <div style={title(26)}>{tab.title}</div>
      <div className="wrap" style={{ gap: 8, marginTop: 14 }}>
        {tab.tags.map((t) => (
          <span key={t} className="chip stadium" style={{ background: "rgba(14,76,67,.07)", color: "var(--forest)", fontSize: 13 }}>
            {t}
          </span>
        ))}
      </div>
      <div style={{ height: 16 }} />
      {tab.bullets.map((b) => (
        <BulletLine key={b} text={b} icon="arrow_forward" />
      ))}
      <button className="link-btn" style={{ marginTop: 12 }} onClick={() => onLearnMore(tab.label)}>
        {`Learn more about ${tab.label.toLowerCase()} →`}
      </button>
    </div>
  );
  const visual = (
    <div style={{ height: 280, borderRadius: 22, background: "linear-gradient(135deg, rgba(14,76,67,.9), var(--moss))", position: "relative", overflow: "hidden" }}>
      <Icon name={tab.icon} size={220} color="rgba(255,255,255,.08)" style={{ position: "absolute", right: -30, bottom: -30 }} />
      <div className="col" style={{ padding: 26, height: "100%", alignItems: "flex-start" }}>
        <Icon name={tab.icon} color="#fff" size={34} />
        <span className="grow" />
        {tab.tags.map((t) => (
          <span key={t} className="row" style={{ marginTop: 8, padding: "9px 14px", background: "rgba(255,255,255,.14)", borderRadius: 12, gap: 8, color: "#fff", fontSize: 14 }}>
            <Icon name="check" size={16} color="#fff" />
            {t}
          </span>
        ))}
      </div>
    </div>
  );
  return (
    <SectionShell background="var(--mist)">
      <SectionIntro eyebrow="Designed for every host" lead="From one property " accent="to one thousand" />
      <div className="wrap" style={{ justifyContent: "center", gap: 8, marginTop: 36 }}>
        {featureTabs.map((t, i) => (
          <button key={t.label} onClick={() => setIndex(i)} className="row" style={{ gap: 6, padding: "8px 14px", borderRadius: 999, border: "1px solid var(--line)", cursor: "pointer", fontWeight: 600, background: i === index ? "var(--forest)" : "#fff", color: i === index ? "#fff" : "var(--ink)" }}>
            <Icon name={t.icon} size={17} color={i === index ? "#fff" : "var(--forest)"} />
            {t.soon ? `${t.label} · soon` : t.label}
          </button>
        ))}
      </div>
      <div style={{ height: 32 }} />
      <SurfaceCard padding={30} key={index}>
        <Split wide={wide} left={detail} right={visual} gap={40} flex={[6, 5]} />
      </SurfaceCard>
    </SectionShell>
  );
}

// 6. Reach
export function ReachSection() {
  const { wide } = useHomeLayout();
  const copy = (
    <div>
      <SectionIntro centered={false} eyebrow="Reach more guests" lead="Listed on one site? " accent="You are missing travellers." subtitle="Guests search across many booking sites, not just one. Bleiben lets you list everywhere they look without adding a single extra task to your day." />
      <div style={{ height: 20 }} />
      <BulletLine text="Connect your favourite channels, your website and direct bookings." />
      <BulletLine text="Availability syncs across all of them automatically." />
      <BulletLine text="Fill more nights without more admin." />
    </div>
  );
  const bar = (label: string, sub: string, value: number, color: string) => (
    <div>
      <div className="row">
        <span className="grow" style={title(16)}>
          {label}
        </span>
        <span className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 26, fontWeight: 600, color }}>{`${Math.round(value * 100)}%`}</span>
      </div>
      <div style={body(13.5)}>{sub}</div>
      <div style={{ height: 14, background: "var(--mist)", borderRadius: 999, marginTop: 10, overflow: "hidden" }}>
        <div style={{ width: `${value * 100}%`, height: "100%", background: color, borderRadius: 999 }} />
      </div>
    </div>
  );
  const card = (
    <SurfaceCard padding={30}>
      <div style={body(13.5)}>Occupancy example</div>
      <div style={{ height: 18 }} />
      {bar("One booking channel", "Single listing, single audience", 0.4, "var(--muted)")}
      <div style={{ height: 26 }} />
      {bar("Several channels with Bleiben", "Same home, many more searchers", 0.65, "var(--forest)")}
      <div style={{ marginTop: 22, ...body(12.5) }}>Illustrative figures. Actual occupancy depends on location, season and pricing.</div>
    </SurfaceCard>
  );
  return (
    <SectionShell>
      <Split wide={wide} left={copy} right={card} />
    </SectionShell>
  );
}

// 7. Plans by size
function PlanCard({ range, name, description, features, stats, activity, highlighted }: { range: string; name: string; description: string; features: string[]; stats: [string, string][]; activity: string[]; highlighted?: boolean }) {
  return (
    <SurfaceCard padding={28} borderColor={highlighted ? "rgba(244,170,53,.5)" : "var(--line)"}>
      <div className="wrap" style={{ gap: 8 }}>
        <Tag label={range} />
        {highlighted ? <span style={{ padding: "6px 12px", borderRadius: 999, background: "var(--forest)", color: "#fff", fontSize: 11.5, letterSpacing: 1.2, fontWeight: 600 }}>★ OUR SPECIALITY</span> : null}
      </div>
      <div style={{ marginTop: 16, ...title(24) }}>{name}</div>
      <div style={{ marginTop: 8, ...body() }}>{description}</div>
      <div style={{ height: 14 }} />
      {features.map((f) => (
        <BulletLine key={f} text={f} />
      ))}
      <div style={{ marginTop: 18, padding: 18, background: "var(--mist)", borderRadius: 16 }}>
        <div className="row">
          {stats.map(([v, l]) => (
            <div key={l} className="grow">
              <div className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 24, fontWeight: 600, color: "var(--forest)" }}>
                {v}
              </div>
              <div style={body(12.5)}>{l}</div>
            </div>
          ))}
        </div>
        <div style={{ height: 12 }} />
        {activity.map((a) => (
          <div key={a} className="row" style={{ paddingTop: 6, gap: 8 }}>
            <Icon name={a.startsWith("Alert") ? "warning" : "check_circle"} fill size={16} color={a.startsWith("Alert") ? "var(--clay)" : "var(--success)"} />
            <span style={body(13.5, "var(--ink)")}>{a}</span>
          </div>
        ))}
      </div>
    </SurfaceCard>
  );
}

export function PlansSection() {
  return (
    <SectionShell background="var(--mist)">
      <SectionIntro eyebrow="Grows with you" lead="Start with one home. " accent="Scale to a portfolio." subtitle="Everything you need for your first homestay, with more powerful tools ready the day your business grows." />
      <div style={{ height: 44 }} />
      <ResponsiveGrid minItemWidth={380} maxColumns={2} spacing={24}>
        <PlanCard
          range="1–5 properties"
          name="Independent hosts"
          description="Run your homestay professionally, build your brand and keep more of what you earn."
          features={["Unified calendar & channel sync", "Direct bookings with branded invoices", "Expense tracking & monthly reports"]}
          stats={[
            ["₹1.2L", "Revenue this month"],
            ["71%", "Occupancy"],
          ]}
          activity={["All channels in sync", "6 direct bookings this week", "Invoice sent to guest"]}
        />
        <PlanCard
          range="6+ properties"
          name="Property managers"
          highlighted
          description="Automation and portfolio tools that let your team grow without growing the chaos."
          features={["Room-level & whole-home listings from one property", "Bulk pricing across the portfolio", "Portfolio analytics & profit tracking"]}
          stats={[
            ["₹7.4L", "Portfolio revenue"],
            ["14", "Properties"],
          ]}
          activity={["Bulk price update applied to 14 homes", "3 co-hosts active today", "Alert: one property below target margin"]}
        />
      </ResponsiveGrid>
    </SectionShell>
  );
}

// 8. Pricing calculator (placeholder list prices in INR per month)
const PER_LISTING = 499;
const WEBSITE = 299;
const PRESETS = [1, 10, 20, 30, 40, 50];
const MAX_LISTINGS = 50;

export function PricingSection({ id, onStart, onTalk }: { id: string; onStart: () => void; onTalk: () => void }) {
  const { wide } = useHomeLayout();
  const [annual, setAnnual] = useState(true);
  const [listings, setListingsRaw] = useState(1);
  const [website, setWebsite] = useState(false);
  const setListings = (v: number) => setListingsRaw(Math.min(MAX_LISTINGS, Math.max(1, v)));
  const disc = currentAnnualDiscount();
  const base = listings * PER_LISTING + (website ? WEBSITE : 0);
  const monthly = annual ? Math.round(base * (1 - disc)) : base;
  const total = annual ? monthly * 12 : monthly;
  const controls = (
    <div>
      <div style={title(15)}>Billing</div>
      <div className="segmented" style={{ marginTop: 10 }}>
        <button className={annual ? "on" : ""} onClick={() => setAnnual(true)}>{`Annual · save ${Math.round(disc * 100)}%`}</button>
        <button className={!annual ? "on" : ""} onClick={() => setAnnual(false)}>
          Monthly
        </button>
      </div>
      <div style={{ marginTop: 26, ...title(15) }}>How many listings?</div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="icon-btn outlined" title="Fewer listings" disabled={listings <= 1} onClick={() => setListings(listings - 1)}>
          <Icon name="remove" />
        </button>
        <span className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", width: 72, textAlign: "center", fontSize: 30, fontWeight: 600 }}>
          {listings === MAX_LISTINGS ? `${MAX_LISTINGS}+` : listings}
        </span>
        <button className="icon-btn outlined" title="More listings" disabled={listings >= MAX_LISTINGS} onClick={() => setListings(listings + 1)}>
          <Icon name="add" />
        </button>
      </div>
      <div className="wrap" style={{ gap: 6, marginTop: 8 }}>
        {PRESETS.map((p) => (
          <button key={p} className={`chip choice dark-selected${listings === p ? " selected" : ""}`} style={{ fontWeight: 600 }} onClick={() => setListings(p)}>
            {p === MAX_LISTINGS ? `${p}+` : p}
          </button>
        ))}
      </div>
      <input type="range" className="slider" min={1} max={MAX_LISTINGS} value={listings} onChange={(e) => setListings(Number(e.target.value))} style={{ marginTop: 12 }} />
      <label className="row" style={{ gap: 16, marginTop: 8, cursor: "pointer" }}>
        <div className="grow">
          <div style={title(15)}>Add a booking website</div>
          <div style={body(13.5)}>Take commission-free bookings on your own site.</div>
        </div>
        <span className="switch">
          <input type="checkbox" checked={website} onChange={(e) => setWebsite(e.target.checked)} />
          <span />
        </span>
      </label>
    </div>
  );
  const summary = (
    <div style={{ padding: 28, background: "var(--night)", borderRadius: 22 }}>
      <div style={body(15.5, "rgba(255,255,255,.7)")}>You pay</div>
      <div className="row" style={{ alignItems: "flex-end", marginTop: 6 }}>
        <span className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.05em", fontSize: 46, fontWeight: 600, color: "#fff" }}>
          {money(total)}
        </span>
        <span style={{ paddingBottom: 10, paddingLeft: 6, ...body(15.5, "rgba(255,255,255,.7)") }}>{annual ? "/year" : "/month"}</span>
      </div>
      <div style={body(14, "rgba(255,255,255,.7)")}>{`${listings} listing${listings === 1 ? "" : "s"}${website ? " + website" : ""}${annual ? ` · ${money(monthly)}/month billed yearly` : ""}`}</div>
      <div style={{ height: 24 }} />
      <PillButton label="Start free trial" background="var(--clay)" onPressed={onStart} block />
      <div style={{ height: 10 }} />
      <PillButton label="Book a demo" filled={false} background="#ffffff" onPressed={onTalk} block />
      <div style={{ marginTop: 14, ...body(12.5, "rgba(255,255,255,.6)") }}>No card needed. Cancel an annual plan anytime and we refund the unused months.</div>
    </div>
  );
  return (
    <SectionShell id={id}>
      <SectionIntro eyebrow="Transparent pricing" lead="Simple pricing. " accent="No hidden commission." subtitle="Pay per listing and scale as you grow." />
      <div style={{ height: 40 }} />
      <SurfaceCard padding={28}>
        <Split wide={wide} left={controls} right={summary} gap={36} flex={[6, 5]} align="flex-start" />
      </SurfaceCard>
    </SectionShell>
  );
}

// 9. Support
export function SupportSection({ onTalk }: { onTalk: () => void }) {
  const { wide } = useHomeLayout();
  const items: [string, string][] = [
    ["Guided onboarding", "A real person helps you connect channels, import listings and set prices in your first week."],
    ["Move from your old tools", "We migrate your existing listings, rates and upcoming bookings so nothing gets lost."],
    ["Host handbook", "Practical guides, templates and local regulation checklists to help you host with confidence."],
  ];
  const stats: [string, string, string][] = [
    ["person_pin", "1-on-1", "onboarding for every host"],
    ["support_agent", "7 days", "a week human support"],
    ["drive_file_move", "Free", "listing migration"],
    ["school", "Live", "training sessions"],
  ];
  const left = (
    <div>
      <SectionIntro centered={false} eyebrow="The Bleiben promise" lead="Support you can " accent="always count on" />
      <div style={{ height: 28 }} />
      <SurfaceCard padding="8px 0">
        <Accordion items={items} initiallyOpen={0} />
      </SurfaceCard>
    </div>
  );
  const right = (
    <div>
      <ResponsiveGrid minItemWidth={160} maxColumns={2} spacing={14}>
        {stats.map(([icon, v, l]) => (
          <SurfaceCard key={v} elevated={false} padding={20}>
            <IconBadge icon={icon} color="var(--clay)" size={38} />
            <div className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", marginTop: 14, fontSize: 26, fontWeight: 600, color: "var(--forest)" }}>
              {v}
            </div>
            <div style={body(13.5)}>{l}</div>
          </SurfaceCard>
        ))}
      </ResponsiveGrid>
      <div style={{ height: 20 }} />
      <PillButton label="Book a demo with our team" icon="arrow_forward" onPressed={onTalk} />
    </div>
  );
  return (
    <SectionShell background="var(--mist)">
      <Split wide={wide} left={left} right={right} gap={48} flex={[6, 5]} align="flex-end" />
    </SectionShell>
  );
}

// Everything you need
export function EverythingSection({ onStart }: { onStart: () => void }) {
  const syncVisual = (
    <div className="col" style={{ width: "100%" }}>
      {channels.slice(0, 4).map((c) => (
        <div key={c.name} className="row" style={{ marginBottom: 8, padding: "10px 14px", background: "#fff", borderRadius: 12, gap: 10 }}>
          <Icon name={c.icon} fill size={18} color={c.color} />
          <span className="grow" style={title(14)}>
            {c.name}
          </span>
          <Icon name="check_circle" fill size={18} color="var(--success)" />
        </div>
      ))}
    </div>
  );
  const opsVisual = (
    <div className="wrap" style={{ gap: 8 }}>
      {(
        [
          ["chat", "WhatsApp guest"],
          ["receipt", "GST invoice"],
          ["badge", "Guest ID"],
          ["restaurant", "Meal add-on"],
          ["airport_shuttle", "Airport pickup"],
        ] as [string, string][]
      ).map(([icon, label]) => (
        <span key={label} className="row" style={{ padding: "9px 12px", background: "#fff", borderRadius: 999, gap: 6 }}>
          <Icon name={icon} size={16} color="var(--clay)" />
          <span style={{ fontSize: 13, fontWeight: 500 }}>{label}</span>
        </span>
      ))}
    </div>
  );
  const profitVisual = (
    <div style={{ padding: 18, background: "#fff", borderRadius: 16, width: "100%" }}>
      <div style={body(13)}>Net profit · October</div>
      <div className="row" style={{ marginTop: 4, gap: 10 }}>
        <span className="display" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 30, fontWeight: 600, color: "var(--forest)" }}>
          ₹68K
        </span>
        <span style={{ padding: "3px 8px", borderRadius: 999, background: "rgba(78,138,79,.1)", fontSize: 12.5, color: "var(--success)", fontWeight: 600 }}>↑ 18%</span>
      </div>
      <div className="row" style={{ height: 48, alignItems: "flex-end", marginTop: 12 }}>
        {[0.35, 0.5, 0.42, 0.6, 0.55, 0.75, 0.9].map((h, i) => (
          <div key={i} className="grow" style={{ margin: "0 3px", height: 48 * h, background: `rgba(27,68,53,${0.25 + h * 0.6})`, borderRadius: 4 }} />
        ))}
      </div>
    </div>
  );
  const card = (t: string, text: string, visual: ReactNode) => (
    <div key={t} className="col hover-lift" style={{ padding: 26, background: "#fff", border: "1px solid var(--line)", boxShadow: "var(--elev-1)", borderRadius: 20 }}>
      <div className="center" style={{ height: 210 }}>
        {visual}
      </div>
      <div style={{ marginTop: 22, ...title(20) }}>{t}</div>
      <div style={{ marginTop: 8, ...body(14.5) }}>{text}</div>
    </div>
  );
  return (
    <SectionShell>
      <div className="col" style={{ alignItems: "center" }}>
        <SectionIntro eyebrow="Everything you need" lead="One platform. Every booking. " accent="Every guest." />
        <div style={{ height: 18 }} />
        <PillButton label="Start free trial" icon="arrow_forward" onPressed={onStart} />
      </div>
      <div style={{ height: 44 }} />
      <ResponsiveGrid minItemWidth={300} spacing={22}>
        {card("Never worry about double bookings", "Bookings, availability and prices sync across every connected channel the moment anything changes.", syncVisual)}
        {card("Run the whole business from one place", "Direct bookings, walk-ins, enquiries, invoices, add-ons and daily operations in one simple dashboard.", opsVisual)}
        {card("Turn more bookings into more profit", "Grow direct bookings, price smarter and track every expense to see how each property really performs.", profitVisual)}
      </ResponsiveGrid>
    </SectionShell>
  );
}

// Why us
export function WhyUsSection({ onDemo }: { onDemo: () => void }) {
  const { wide } = useHomeLayout();
  const points: [string, string, string][] = [
    ["cottage", "Built with hosts", "Shaped by people who run homestays, not just software teams."],
    ["currency_rupee", "Made for India, ready for the world", "GST invoices, UPI-friendly payments and Indian OTAs alongside global ones."],
    ["lock", "Your data stays yours", "Export bookings, guests and reports whenever you like."],
    ["support_agent", "Humans on call", "Real people help you set up, migrate and grow."],
  ];
  const intro = (
    <div>
      <SectionIntro centered={false} eyebrow="Why Bleiben" lead="Built by hosts, " accent="for hosts & managers" subtitle="We started Bleiben after running holiday homes ourselves. Every feature exists because a host needed it." />
      <div style={{ height: 24 }} />
      <PillButton label="Book a demo with our team" icon="arrow_forward" onPressed={onDemo} />
    </div>
  );
  const grid = (
    <ResponsiveGrid minItemWidth={230} maxColumns={2} spacing={16}>
      {points.map(([icon, t, text]) => (
        <SurfaceCard key={t} elevated={false} padding={22}>
          <IconBadge icon={icon} />
          <div style={{ marginTop: 14, ...title(16.5) }}>{t}</div>
          <div style={{ marginTop: 4, ...body(14) }}>{text}</div>
        </SurfaceCard>
      ))}
    </ResponsiveGrid>
  );
  return (
    <SectionShell>
      <Split wide={wide} left={intro} right={grid} flex={[5, 6]} />
    </SectionShell>
  );
}

// Reviews
const reviews: [string, string, string][] = [
  ["Meera N.", "Homestay host · Coorg", "I used to update three calendars after every booking. Now I change a price once and go back to my guests."],
  ["Arjun & Sana", "Villa owners · Goa", "Onboarding took one call. Our listings, rates and future bookings were moved over for us."],
  ["Kavya R.", "Property manager · Bengaluru", "Bulk pricing before long weekends used to take an evening. It now takes about two minutes."],
  ["Tenzin D.", "Guesthouse host · Dharamshala", "Walk-ins and phone bookings finally live on the same calendar as Airbnb. No more surprises."],
  ["Rohan P.", "Holiday homes · Lonavala", "Seeing profit per property, not just revenue, changed which homes we decided to keep."],
];

export function ReviewsSection({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const stride = 340 + 18;
  const page = (dir: number) => ref.current?.scrollBy({ left: dir * 360, behavior: "smooth" });
  return (
    <SectionShell id={id}>
      <div className="wrap" style={{ justifyContent: "space-between", alignItems: "flex-end", rowGap: 20 }}>
        <SectionIntro centered={false} eyebrow="Hosts on Bleiben" lead="Why hosts " accent="stay with us" />
        <div className="row" style={{ gap: 8 }}>
          <button className="icon-btn outlined" title="Previous reviews" onClick={() => page(-1)}>
            <Icon name="chevron_left" />
          </button>
          <button className="icon-btn outlined" title="Next reviews" onClick={() => page(1)}>
            <Icon name="chevron_right" />
          </button>
        </div>
      </div>
      <div style={{ height: 32 }} />
      <div ref={ref} className="row hide-scrollbar" style={{ gap: 18, overflowX: "auto", alignItems: "stretch", scrollbarWidth: "none" }} onScroll={(e) => setCurrent(Math.min(reviews.length - 1, Math.max(0, Math.round(e.currentTarget.scrollLeft / stride))))}>
        {reviews.map(([name, role, quote]) => (
          <SurfaceCard key={name} elevated={false} padding={24} style={{ width: 340, height: 250, flexShrink: 0, display: "flex", flexDirection: "column", position: "relative" }}>
            <span className="quote-mark" aria-hidden>
              “
            </span>
            <div className="row">
              {Array.from({ length: 5 }, (_, i) => (
                <Icon key={i} name="star" fill size={18} color="var(--clay)" />
              ))}
            </div>
            <div className="grow" style={{ marginTop: 12, overflow: "hidden", ...body(15, "var(--ink)") }}>{`“${quote}”`}</div>
            <div className="row" style={{ gap: 10, marginTop: 12 }}>
              <span className="avatar" style={{ width: 36, height: 36, background: "rgba(14,76,67,.1)", color: "var(--forest)" }}>
                {name[0]}
              </span>
              <div>
                <div style={title(14.5)}>{name}</div>
                <div style={body(12.5)}>{role}</div>
              </div>
            </div>
          </SurfaceCard>
        ))}
      </div>
      <div className="row" style={{ justifyContent: "center", marginTop: 18 }}>
        {reviews.map((_, i) => (
          <button key={i} aria-label={`Review ${i + 1}`} onClick={() => ref.current?.scrollTo({ left: i * stride, behavior: "smooth" })} style={{ width: i === current ? 22 : 8, height: 8, margin: "0 3px", border: "none", padding: 0, borderRadius: 999, background: i === current ? "var(--forest)" : "var(--line)", transition: "all .2s", cursor: "pointer" }} />
        ))}
      </div>
    </SectionShell>
  );
}

// Host video stories
export function VideoStoriesSection({ onPlay }: { onPlay: (t: string) => void }) {
  const videos: [string, string, string][] = [
    ["How channel sync made hosting easier", "Villa host · Goa", "#2F5D4A"],
    ["From zero experience to a five-star homestay", "First-time host · Coorg", "#8A5A3C"],
    ["Running 12 homes with a team of three", "Property manager · Bengaluru", "#34506B"],
    ["Managing every OTA from one phone", "Guesthouse host · Manali", "#5B4A7A"],
  ];
  return (
    <SectionShell background="var(--mist)" vertical={80}>
      <SectionIntro eyebrow="Host stories" lead="Hear it from " accent="the hosts themselves" />
      <div style={{ height: 40 }} />
      <ResponsiveGrid minItemWidth={250} maxColumns={4} spacing={18}>
        {videos.map(([t, who, color]) => (
          <button key={t} className="hover-lift" onClick={() => onPlay(t)} style={{ borderRadius: 20, background: "none", border: "none", padding: 0, textAlign: "left", cursor: "pointer", color: "inherit" }}>
            <div style={{ aspectRatio: "16 / 10", borderRadius: 20, background: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 70%, transparent))`, position: "relative", overflow: "hidden" }}>
              <Icon name="cottage" fill size={120} color="rgba(255,255,255,.08)" style={{ position: "absolute", right: -12, bottom: -16 }} />
              <span aria-label={`Play video: ${t}`} className="center" style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", width: 52, height: 52, borderRadius: 26, background: "#fff" }}>
                <Icon name="play_arrow" fill color="var(--forest)" size={30} />
              </span>
            </div>
            <div style={{ marginTop: 12, ...title(15.5) }}>{t}</div>
            <div style={body(13)}>{who}</div>
          </button>
        ))}
      </ResponsiveGrid>
    </SectionShell>
  );
}

// FAQ
export function FaqSection({ id, onDemo }: { id: string; onDemo: () => void }) {
  const { wide } = useHomeLayout();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? faqs : faqs.slice(0, 6);
  const intro = (
    <div style={wide ? { position: "sticky", top: 24 } : undefined}>
      <SectionIntro centered={false} eyebrow="FAQ" lead="Frequently asked " accent="questions" />
      <div style={{ marginTop: 16, ...body() }}>Can’t find what you need?</div>
      <div style={{ height: 12 }} />
      <PillButton label="Talk to our team" filled={false} onPressed={onDemo} />
    </div>
  );
  const list = (
    <SurfaceCard padding="6px 0">
      <Accordion items={shown} />
      {faqs.length > 6 ? (
        <div className="center" style={{ borderTop: "1px solid var(--line)", padding: 8 }}>
          <button className="link-btn" onClick={() => setShowAll(!showAll)} style={{ padding: 8 }}>
            {showAll ? "Show fewer questions" : `Show all ${faqs.length} questions`}
          </button>
        </div>
      ) : null}
    </SurfaceCard>
  );
  return (
    <SectionShell id={id}>
      <Split wide={wide} left={intro} right={list} gap={48} flex={[4, 7]} align="flex-start" />
    </SectionShell>
  );
}

// Final CTA
export function FinalCtaSection({ onStart, onTalk }: { onStart: () => void; onTalk: () => void }) {
  const { medium } = useHomeLayout();
  return (
    <SectionShell vertical={40}>
      <div className="col cta-stage" style={{ alignItems: "center", padding: medium ? "72px 56px" : "44px 24px" }}>
        <AccentHeadline lead="One platform. Every booking. " accent="More profit." align="center" dark accentColor="var(--amber)" />
        <div style={{ marginTop: 16, textAlign: "center", ...body(17, "rgba(255,255,255,.7)") }}>Set up in an afternoon. Free for 14 days, no card needed.</div>
        <div className="wrap" style={{ justifyContent: "center", gap: 12, marginTop: 30 }}>
          <PillButton label="Start free trial" icon="arrow_forward" background="#FCFBF8" foreground="var(--forest)" onPressed={onStart} />
          <PillButton label="Talk to our team" icon="headset_mic" filled={false} background="#ffffff" onPressed={onTalk} />
        </div>
      </div>
    </SectionShell>
  );
}

// Guides
export function GuidesSection({ id, onOpen }: { id: string; onOpen: (t: string) => void }) {
  return (
    <SectionShell background="var(--mist)" id={id}>
      <div className="wrap" style={{ justifyContent: "space-between", alignItems: "flex-end", rowGap: 16 }}>
        <SectionIntro centered={false} eyebrow="Host handbook" lead="Guides for " accent="smarter hosting" />
        <button className="link-btn" style={{ fontSize: 15 }} onClick={() => onOpen("The host handbook")}>
          Explore the handbook →
        </button>
      </div>
      <div style={{ height: 28 }} />
      <div className="row" style={{ gap: 16, overflowX: "auto", paddingBottom: 4 }}>
        {guides.map(([tag, t, icon]) => (
          <button key={t} onClick={() => onOpen(t)} className="col hover-lift" style={{ width: 290, height: 210, flexShrink: 0, padding: 22, background: "#fff", borderRadius: 20, border: "1px solid var(--line)", boxShadow: "var(--elev-1)", textAlign: "left", cursor: "pointer", color: "inherit" }}>
            <div className="row" style={{ gap: 10 }}>
              <IconBadge icon={icon} color="var(--clay)" size={36} />
              <span style={{ fontSize: 11.5, letterSpacing: 1.2, fontWeight: 600, color: "var(--clay)" }}>{tag.toUpperCase()}</span>
            </div>
            <div className="grow" style={{ marginTop: 16, overflow: "hidden", ...title(17) }}>
              {t}
            </div>
            <span style={{ fontWeight: 600, color: "var(--forest)" }}>Read guide →</span>
          </button>
        ))}
      </div>
    </SectionShell>
  );
}

// Footer
export function HomeFooter({ onLink }: { onLink: (l: HomeLink) => void }) {
  const { wide, gutter } = useHomeLayout();
  const link = (label: string, target: HomeLink) => (
    <button key={label} onClick={() => onLink(target)} style={{ display: "block", background: "none", border: "none", padding: 0, marginBottom: 9, cursor: "pointer", textAlign: "left", ...body(14, "rgba(255,255,255,.6)") }}>
      {label}
    </button>
  );
  const heading = (t: string) => <div style={{ fontSize: 12.5, letterSpacing: 1.3, fontWeight: 600, color: "#fff", marginBottom: 14 }}>{t.toUpperCase()}</div>;
  const brand = (
    <div>
      <BleibenWordmark dark />
      <div style={{ maxWidth: 300, marginTop: 14, ...body(14.5, "rgba(255,255,255,.6)") }}>The calm way to run homestays, villas and holiday homes.</div>
      <div className="wrap" style={{ gap: 8, marginTop: 18 }}>
        {socialLinks.map(([icon, name]) => (
          <button key={name} className="icon-btn" title={name} onClick={() => onLink(pending(`Our ${name} page`))} style={{ background: "rgba(255,255,255,.08)" }}>
            <Icon name={icon} size={19} color="rgba(255,255,255,.7)" />
          </button>
        ))}
      </div>
    </div>
  );
  const cols = footerColumns.map(([h, items]) => (
    <div key={h}>
      {heading(h)}
      {items.map(([l, t]) => link(l, t))}
    </div>
  ));
  return (
    <footer style={{ background: "var(--night)", padding: `56px ${gutter}px` }}>
      <div style={{ maxWidth: HOME_MAX, margin: "0 auto" }}>
        {wide ? (
          <div className="row" style={{ alignItems: "flex-start" }}>
            <div style={{ flex: 2 }}>{brand}</div>
            {cols.map((c, i) => (
              <div key={i} style={{ flex: 1 }}>
                {c}
              </div>
            ))}
          </div>
        ) : (
          <>
            {brand}
            <div className="wrap" style={{ gap: "28px 48px", marginTop: 32, alignItems: "flex-start" }}>
              {cols}
            </div>
          </>
        )}
        <div style={{ marginTop: 36 }}>
          {heading("Popular destinations")}
          <div className="wrap" style={{ gap: 8 }}>
            {popularDestinations.map((d) => (
              <button key={d} onClick={() => onLink(pending(`Stays in ${d}`))} style={{ padding: "8px 14px", borderRadius: 999, background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.14)", fontSize: 13, color: "rgba(255,255,255,.7)", cursor: "pointer" }}>
                {`Stays in ${d}`}
              </button>
            ))}
          </div>
        </div>
        <hr style={{ border: "none", height: 1, background: "rgba(255,255,255,.12)", margin: "36px 0 16px" }} />
        <div className="wrap" style={{ justifyContent: "space-between", gap: "12px 24px" }}>
          <span style={body(13, "rgba(255,255,255,.38)")}>{`© ${new Date().getFullYear()} Bleiben. All rights reserved.`}</span>
          <span className="row" style={{ gap: 18 }}>
            {link("Book a demo", demo)}
            {link("List your property", signup)}
          </span>
        </div>
      </div>
    </footer>
  );
}
