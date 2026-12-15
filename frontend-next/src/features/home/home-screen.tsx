"use client";

import React, { ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { AccountMenuButton, BleibenWordmark, runAccountAction, showAccountSheet } from "@/components/brand";
import { Icon } from "@/components/ui";
import { openWizardRoute } from "../stays/wizard-route";
import { anchor, demo, HomeAnchor, HomeLink, MenuEntry, offerIsLive, productMenu, resourcesFeatured, resourcesMenu, solutionsMenu } from "./content";
import { FloatingActions, HOME_MAX, IconBadge, OfferBar, PillButton, showChannelsDialog, showDemoDialog, useHomeLayout } from "./home-kit";
import {
  BeforeAfterSection,
  CalendarSection,
  EverythingSection,
  FaqSection,
  FeatureTabsSection,
  FeatureTilesSection,
  FinalCtaSection,
  GuidesSection,
  HeroSection,
  HomeFooter,
  PlansSection,
  PricingSection,
  ReachSection,
  ReviewsSection,
  SupportSection,
  VideoStoriesSection,
  WhyUsSection,
} from "./home-sections";

/**
 * Marketing homepage (port of home_screen.dart). Signed-out visitors and
 * signed-in users both land here: signing in swaps "Log in" for the avatar.
 */
export function HomeScreen() {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const { medium } = useHomeLayout();
  const scroller = useRef<HTMLDivElement>(null);
  const [offerDismissed, setOfferDismissed] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const signedIn = auth.ready && auth.isSignedIn;
  const displayName = signedIn ? auth.displayName : null;

  const scrollTo = (a: HomeAnchor) => document.getElementById(`anchor-${a}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const toTop = () => scroller.current?.scrollTo({ top: 0, behavior: "smooth" });
  const notice = (m: string) => app.snack(m);

  const bookDemo = async () => {
    const r = await showDemoDialog(app);
    if (r) notice(`Demo requested for ${r.slot} IST. We will be in touch soon.`);
  };

  const name = displayName?.trim() ?? "";
  const initial = signedIn && name ? name[0].toUpperCase() : null;

  const onLogin = () => router.push("/login");
  const onSignUp = () => router.push("/login?mode=signup");
  const openWizard = () => openWizardRoute(router, undefined, "/");
  /** Every "Start free trial" / "List your property" button. */
  const start = () => (signedIn ? openWizard() : onSignUp());

  const openAccount = async () => {
    const action = await showAccountSheet(app, { signedIn, displayName });
    runAccountAction(action, { app, router, signedIn, logout: () => auth.logout(), openWizard, onContact: bookDemo });
  };

  // Other pages' "Contact us" lands here with ?contact=1: open the demo dialog once.
  useEffect(() => {
    if (typeof window === "undefined" || new URLSearchParams(window.location.search).get("contact") !== "1") return;
    window.history.replaceState(null, "", window.location.pathname);
    void bookDemo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLink = (link: HomeLink) => {
    switch (link.kind) {
      case "anchor":
        scrollTo(link.anchor);
        break;
      case "demo":
        bookDemo();
        break;
      case "signup":
        start();
        break;
      case "pending":
        notice(`${link.label} is coming soon.`);
        break;
    }
  };

  const showOffer = offerIsLive() && !offerDismissed;

  // Sections below the hero fade and rise in as they scroll into view.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const targets = Array.from(root.querySelectorAll<HTMLElement>(":scope > section:not(.hero-v3)"));
    if (typeof IntersectionObserver === "undefined") return;
    targets.forEach((el) => el.classList.add("reveal"));
    const io = new IntersectionObserver(
      (entries) => entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add("in");
          io.unobserve(en.target);
        }
      }),
      { threshold: 0.08 },
    );
    targets.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div className="col" style={{ height: "100vh", background: "var(--paper)" }}>
      {showOffer ? <OfferBar onClaim={() => scrollTo("pricing")} onDismiss={() => setOfferDismissed(true)} /> : null}
      <HomeNavBar onLink={handleLink} onLogin={onLogin} onSignUp={start} onAccount={openAccount} initial={initial} onMenu={() => setDrawer(true)} onLogo={toTop} />
      <div ref={scroller} className="grow" style={{ overflowY: "auto", overflowX: "hidden" }} onScroll={(e) => setShowBackToTop(e.currentTarget.scrollTop > 900)}>
        <HeroSection onStart={start} onTalk={bookDemo} onSeePricing={() => scrollTo("pricing")} onAllChannels={() => showChannelsDialog(app)} />
        <FeatureTilesSection id="anchor-features" />
        <CalendarSection id="anchor-calendar" onExplore={bookDemo} />
        <BeforeAfterSection />
        <FeatureTabsSection onLearnMore={(label) => notice(`A detailed ${label} page is coming soon.`)} />
        <EverythingSection onStart={start} />
        <ReachSection />
        <PlansSection />
        <PricingSection id="anchor-pricing" onStart={start} onTalk={bookDemo} />
        <SupportSection onTalk={bookDemo} />
        <WhyUsSection onDemo={bookDemo} />
        <ReviewsSection id="anchor-reviews" />
        <VideoStoriesSection onPlay={(t) => notice(`“${t}” — video coming soon.`)} />
        <FaqSection id="anchor-faq" onDemo={bookDemo} />
        <FinalCtaSection onStart={start} onTalk={bookDemo} />
        <GuidesSection id="anchor-guides" onOpen={(t) => notice(`“${t}” is coming soon.`)} />
        <HomeFooter onLink={handleLink} />
      </div>
      <FloatingActions showBackToTop={showBackToTop} onDemo={bookDemo} onBackToTop={toTop} compact={!medium} />
      {drawer ? (
        <div className="overlay side" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
          <HomeMobileMenu
            signedIn={signedIn}
            close={() => setDrawer(false)}
            onLink={(l) => {
              setDrawer(false);
              handleLink(l);
            }}
            onSignUp={() => {
              setDrawer(false);
              start();
            }}
            onAccount={() => {
              setDrawer(false);
              openAccount();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function MenuTile({ entry, onTap }: { entry: MenuEntry; onTap: () => void }) {
  return (
    <button onClick={onTap} className="row hover-tile" style={{ alignItems: "flex-start", gap: 12, padding: 10, borderRadius: 14, border: "none", textAlign: "left", cursor: "pointer", width: "100%", color: "inherit" }}>
      <IconBadge icon={entry.icon} size={36} />
      <span className="grow">
        <span className="row" style={{ gap: 6 }}>
          <span style={{ fontSize: 14.5, fontWeight: 600 }}>{entry.title}</span>
          {entry.badge ? <span style={{ padding: "1px 6px", borderRadius: 999, background: "rgba(244,170,53,.18)", fontSize: 10.5, fontWeight: 700, color: "var(--tertiary)" }}>{entry.badge}</span> : null}
        </span>
        <span style={{ display: "block", fontSize: 12.5, color: "var(--muted)", lineHeight: 1.35 }}>{entry.subtitle}</span>
      </span>
    </button>
  );
}

const MenuHeading = ({ text }: { text: string }) => <div style={{ padding: "0 10px 8px", fontSize: 11.5, letterSpacing: 1.3, fontWeight: 600, color: "var(--muted)" }}>{text.toUpperCase()}</div>;

function PromoCard({ eyebrow, title, body, action, onTap }: { eyebrow: string; title: string; body: string; action: string; onTap: () => void }) {
  return (
    <button onClick={onTap} className="col hover-promo" style={{ padding: 20, borderRadius: 18, background: "linear-gradient(140deg, #2d4058 0%, #415c82 100%)", border: "1px solid rgba(255,255,255,.4)", textAlign: "left", cursor: "pointer", height: "100%", alignItems: "flex-start" }}>
      <span style={{ fontSize: 11, letterSpacing: 1.5, fontWeight: 700, color: "var(--champagne)" }}>{eyebrow.toUpperCase()}</span>
      <span style={{ marginTop: 10, fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 400, color: "#fff", lineHeight: 1.2 }}>{title}</span>
      <span style={{ marginTop: 8, fontSize: 13, color: "rgba(255,255,255,.7)", lineHeight: 1.4 }}>{body}</span>
      <span style={{ marginTop: 16, fontWeight: 600, color: "#fff" }}>{action}</span>
    </button>
  );
}

function Dropdown({ label, open, setOpen, children }: { label: string; open: boolean; setOpen: (o: boolean) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, setOpen]);
  // Keep the panel on screen (Flutter's MenuAnchor repositions menus that would overflow).
  useLayoutEffect(() => {
    if (!open || !panel.current || !ref.current) return setShift(0);
    const anchor = ref.current.getBoundingClientRect();
    const w = panel.current.offsetWidth;
    let left = 0;
    if (anchor.left + w > window.innerWidth - 16) left = window.innerWidth - 16 - w - anchor.left;
    if (anchor.left + left < 16) left = 16 - anchor.left;
    setShift(left);
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className={`nav-link row${open ? " active" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <Icon name="expand_more" size={18} className="nav-caret" />
      </button>
      {open ? (
        <div ref={panel} className="nav-panel" style={{ position: "absolute", top: "calc(100% + 8px)", left: shift, background: "linear-gradient(150deg,#fff 0%,#f8faff 70%,#fffaf2 100%)", border: "1px solid #fff", borderRadius: 24, boxShadow: "0 25px 50px -12px rgba(38,54,75,.3)", zIndex: 200 }}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Sticky top navigation with Product / Solutions / Resources menus. */
function HomeNavBar({ onLink, onLogin, onSignUp, onAccount, onMenu, onLogo, initial }: { onLink: (l: HomeLink) => void; onLogin: () => void; onSignUp: () => void; onAccount: () => void; onMenu: () => void; onLogo: () => void; initial: string | null }) {
  const { wide, gutter } = useHomeLayout();
  const [open, setOpen] = useState<string | null>(null);
  const go = (l: HomeLink) => {
    setOpen(null);
    onLink(l);
  };
  return (
    <div style={{ height: 84, padding: `10px ${Math.max(gutter - 14, 10)}px`, background: "transparent", flexShrink: 0, position: "relative", zIndex: 100 }}>
      <div className="row glass-nav" style={{ maxWidth: HOME_MAX + 28, margin: "0 auto", height: "100%", padding: "0 12px 0 10px", borderRadius: 24, boxShadow: "0 10px 30px -8px rgba(38,54,75,.18)" }}>
        <button onClick={onLogo} className="side-brand" style={{ padding: "6px 12px 6px 7px", cursor: "pointer", borderRadius: 14 }}>
          <BleibenWordmark />
        </button>
        <span className="grow" />
        {wide ? (
          <>
            <Dropdown label="Product" open={open === "product"} setOpen={(o) => setOpen(o ? "product" : null)}>
              <div style={{ width: 940, padding: 22 }}>
                <div className="row" style={{ alignItems: "stretch", gap: 12 }}>
                  {productMenu.map((c) => (
                    <div key={c.heading} className="grow">
                      <MenuHeading text={c.heading} />
                      {c.entries.map((e) => (
                        <MenuTile key={e.title} entry={e} onTap={() => go(e.link)} />
                      ))}
                    </div>
                  ))}
                  <div style={{ width: 230, flexShrink: 0 }}>
                    <PromoCard eyebrow="See it live" title="Every channel, every booking, one app." body="A short walkthrough with our team, tailored to your properties." action="Book a demo →" onTap={() => go(demo)} />
                  </div>
                </div>
                <hr className="divider" style={{ margin: "14px 0", background: "var(--line)" }} />
                <div className="row">
                  <span className="grow" style={{ fontSize: 13, color: "var(--muted)" }}>
                    Works with Airbnb, Booking.com, Vrbo, Agoda, MakeMyTrip and more.
                  </span>
                  <button className="link-btn" onClick={() => go(anchor("features"))}>
                    See all features →
                  </button>
                </div>
              </div>
            </Dropdown>
            <Dropdown label="Solutions" open={open === "solutions"} setOpen={(o) => setOpen(o ? "solutions" : null)}>
              <div style={{ width: 360, padding: 14 }}>
                {solutionsMenu.map((e) => (
                  <MenuTile key={e.title} entry={e} onTap={() => go(e.link)} />
                ))}
              </div>
            </Dropdown>
            <Dropdown label="Resources" open={open === "resources"} setOpen={(o) => setOpen(o ? "resources" : null)}>
              <div className="row" style={{ width: 560, padding: 14, gap: 10, alignItems: "stretch" }}>
                <div style={{ width: 240, flexShrink: 0 }}>
                  <PromoCard eyebrow="Featured" title={resourcesFeatured.title} body={resourcesFeatured.subtitle} action="Explore the handbook →" onTap={() => go(resourcesFeatured.link)} />
                </div>
                <div className="grow">
                  {resourcesMenu.map((e) => (
                    <MenuTile key={e.title} entry={e} onTap={() => go(e.link)} />
                  ))}
                </div>
              </div>
            </Dropdown>
            {(
              [
                ["Pricing", "pricing"],
                ["Reviews", "reviews"],
              ] as [string, HomeAnchor][]
            ).map(([l, a]) => (
              <button key={l} className="nav-link" onClick={() => onLink(anchor(a))}>
                {l}
              </button>
            ))}
            <span style={{ width: 16 }} />
            <PillButton label="Start free trial" dense onPressed={onSignUp} />
            <span style={{ width: 10 }} />
            <AccountMenuButton onPressed={onAccount} initial={initial} />
          </>
        ) : initial != null ? (
          <>
            <AccountMenuButton onPressed={onAccount} initial={initial} />
            <span style={{ width: 4 }} />
            <button className="icon-btn" title="Menu" onClick={onMenu}>
              <Icon name="menu" />
            </button>
          </>
        ) : (
          <>
            <PillButton label="Log in" filled={false} dense onPressed={onLogin} />
            <span style={{ width: 4 }} />
            <button className="icon-btn" title="Menu" onClick={onMenu}>
              <Icon name="menu" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Phone navigation drawer with the same menus as expandable groups. */
function HomeMobileMenu({ signedIn, close, onLink, onSignUp, onAccount }: { signedIn: boolean; close: () => void; onLink: (l: HomeLink) => void; onSignUp: () => void; onAccount: () => void }) {
  const group = (t: string, entries: MenuEntry[]) => (
    <details className="expansion" key={t}>
      <summary className="row" style={{ padding: "14px 0" }}>
        <span className="grow" style={{ fontSize: 17, fontWeight: 500 }}>
          {t}
        </span>
        <Icon name="expand_more" />
      </summary>
      {entries.map((e) => (
        <MenuTile key={e.title} entry={e} onTap={() => onLink(e.link)} />
      ))}
    </details>
  );
  const tile = (label: string, onTap: () => void, icon?: string, trailing = false) => (
    <button key={label} className="row" onClick={onTap} style={{ width: "100%", padding: "14px 0", gap: 16, background: "none", border: "none", cursor: "pointer", textAlign: "left", color: "inherit" }}>
      {icon ? <Icon name={icon} /> : null}
      <span className="grow" style={{ fontSize: icon ? 15 : 17, fontWeight: icon ? 400 : 500 }}>
        {label}
      </span>
      {trailing ? <Icon name="chevron_right" /> : null}
    </button>
  );
  return (
    <div className="side-sheet col" style={{ width: 304, maxWidth: "85vw", padding: "12px 20px 20px" }}>
      <div className="row">
        <BleibenWordmark />
        <span className="grow" />
        <button className="icon-btn" title="Close menu" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <div className="grow" style={{ overflow: "auto", marginTop: 8 }}>
        {group(
          "Product",
          productMenu.flatMap((c) => c.entries),
        )}
        {group("Solutions", solutionsMenu)}
        {group("Resources", [resourcesFeatured, ...resourcesMenu])}
        {(
          [
            ["Pricing", "pricing"],
            ["Reviews", "reviews"],
            ["FAQ", "faq"],
          ] as [string, HomeAnchor][]
        ).map(([l, a]) => tile(l, () => onLink(anchor(a)), undefined, true))}
        <hr className="divider" style={{ margin: "14px 0" }} />
        {tile(signedIn ? "Account" : "Log in or account", onAccount, "person")}
        {tile("Book a demo", () => onLink(demo), "video_call")}
      </div>
      <PillButton label="Start free trial" onPressed={onSignUp} block />
    </div>
  );
}
