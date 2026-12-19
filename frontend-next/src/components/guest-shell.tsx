"use client";

import React, { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "./app-provider";
import { AccountMenu } from "./account-menu";
import { BleibenWordmark } from "./brand";
import { Icon } from "./ui";
import { openWizardRoute } from "@/features/stays/wizard-route";
import { HomeLink, MenuEntry, productMenu, resourcesFeatured, resourcesMenu, solutionsMenu, supportedChannels } from "@/features/home/content";

export type GuestNavKey = "home" | "stays" | "trips" | "hosts" | "account";
type MenuKey = "product" | "solutions" | "resources";

/** The same numbered items on every page: three menus, then pricing and booking a stay. */
export const SITE_LINKS: { key: string; label: string; n: string; menu?: MenuKey; href?: string }[] = [
  { key: "product", label: "Product", n: "01", menu: "product" },
  { key: "solutions", label: "Solutions", n: "02", menu: "solutions" },
  { key: "resources", label: "Resources", n: "03", menu: "resources" },
  { key: "pricing", label: "Pricing", n: "04", href: "/#pricing" },
  { key: "stays", label: "Book a stay", n: "05", href: "/stays" },
];

/** True once the browser knows the sign-in (renders signed-out on the server, like AccountMenu). */
function useSignedIn() {
  const auth = useAuth();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted && auth.ready && auth.isSignedIn;
}

/** Runs a menu entry the same way on every page. */
function useMenuLink(signedIn: boolean) {
  const app = useApp();
  const router = useRouter();
  return useCallback(
    (link: HomeLink) => {
      switch (link.kind) {
        case "anchor":
          if (window.location.pathname === "/") document.getElementById(link.anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
          else router.push(`/#${link.anchor}`);
          break;
        case "demo":
          router.push("/?contact=1");
          break;
        case "signup":
          if (signedIn) openWizardRoute(router, undefined, window.location.pathname);
          else router.push("/login?mode=signup");
          break;
        case "pending":
          app.snack(`${link.label} is coming soon.`);
          break;
      }
    },
    [app, router, signedIn],
  );
}

/**
 * Site header used by every public page: wordmark, glass pill with numbered
 * menus and links plus the main action, the account pill, and a full-screen
 * menu on phones. `cta` replaces the default action (the home page opens the
 * listing wizard).
 */
export function GuestNav({
  active,
  returnTo,
  right,
  menu,
  cta,
  dark = false,
}: {
  active?: GuestNavKey;
  returnTo?: string;
  right?: ReactNode;
  /** Replaces the default account menu (a page with its own menu handling). */
  menu?: ReactNode;
  cta?: { label: string; onClick: () => void };
  /** Over a dark band: light wordmark and a dark pill. */
  dark?: boolean;
}) {
  const signedIn = useSignedIn();
  const go = useMenuLink(signedIn);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [open, setOpen] = useState<MenuKey | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const header = useRef<HTMLElement>(null);
  const action = cta ?? (signedIn ? { label: "Host Control Center", href: "/host/dashboard" } : { label: "Start free trial", href: "/login?mode=signup" });

  const clearTimers = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (openTimer.current) clearTimeout(openTimer.current);
  };
  // Hover intent: a short pause before opening, a longer one before closing,
  // so crossing the gap between the pill and the panel never flickers.
  const hoverOpen = (k: MenuKey) => {
    clearTimers();
    openTimer.current = setTimeout(() => setOpen(k), open ? 0 : 90);
  };
  const hoverClose = () => {
    clearTimers();
    closeTimer.current = setTimeout(() => setOpen(null), 180);
  };
  useEffect(() => clearTimers, []);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    const outside = (e: PointerEvent) => {
      if (header.current && !header.current.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("keydown", esc);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", esc);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  useEffect(() => {
    if (!phoneOpen) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPhoneOpen(false);
    document.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = "";
    };
  }, [phoneOpen]);

  const pick = (link: HomeLink) => {
    setOpen(null);
    setPhoneOpen(false);
    go(link);
  };

  const ctaEl = (cls: string) =>
    "href" in action ? (
      <Link className={cls} href={action.href} onClick={() => setPhoneOpen(false)}>
        {action.label}
      </Link>
    ) : (
      <button
        type="button"
        className={cls}
        onClick={() => {
          setPhoneOpen(false);
          action.onClick();
        }}
      >
        {action.label}
      </button>
    );

  return (
    <>
      <header ref={header} className={`st-hdr${dark ? " dk" : ""}`}>
        <Link href="/" className="wm-link" aria-label="Bleiben home">
          <BleibenWordmark />
        </Link>
        <nav className="st-pill" aria-label="Main">
          {SITE_LINKS.map((l) =>
            l.menu ? (
              <button
                key={l.key}
                type="button"
                className={`st-trig${open === l.menu ? " on" : ""}`}
                aria-expanded={open === l.menu}
                aria-controls={`st-menu-${l.menu}`}
                onClick={() => setOpen(open === l.menu ? null : l.menu!)}
                onPointerEnter={(e) => e.pointerType === "mouse" && hoverOpen(l.menu!)}
                onPointerLeave={(e) => e.pointerType === "mouse" && hoverClose()}
              >
                {l.label}
                <sup>{l.n}</sup>
                <Icon name="expand_more" size={16} className="st-caret" />
              </button>
            ) : (
              <Link key={l.key} href={l.href!} className={active === l.key ? "on" : undefined} aria-current={active === l.key ? "page" : undefined}>
                {l.label}
                <sup>{l.n}</sup>
              </Link>
            ),
          )}
          {ctaEl("st-cta")}
        </nav>
        <div className="st-right">
          {right}
          {menu ?? <AccountMenu returnTo={returnTo} />}
          <button className="st-burger" aria-label="Open menu" aria-expanded={phoneOpen} onClick={() => setPhoneOpen(true)}>
            <i />
            <i />
          </button>
        </div>
        {open ? (
          <MenuWindow key={open} which={open} onPick={pick} onEnter={clearTimers} onLeave={hoverClose} />
        ) : null}
      </header>
      {phoneOpen ? <PhoneMenu onPick={pick} onClose={() => setPhoneOpen(false)} cta={ctaEl("btn block")} /> : null}
    </>
  );
}

/** One icon tile + title + line, staggered in by --i. */
function Tile({ entry, i, onPick }: { entry: MenuEntry; i: number; onPick: (l: HomeLink) => void }) {
  return (
    <button type="button" className="st-tile" style={{ "--i": i } as React.CSSProperties} onClick={() => onPick(entry.link)}>
      <span className="st-ico">
        <Icon name={entry.icon} size={20} />
      </span>
      <span className="st-txt">
        <b>
          {entry.title}
          {entry.badge ? <em className="st-badge">{entry.badge}</em> : null}
        </b>
        <span>{entry.subtitle}</span>
      </span>
    </button>
  );
}

/**
 * The dropdown window under the pill. A soft light follows the pointer inside
 * it (two CSS variables, updated at most once per frame).
 */
function MenuWindow({ which, onPick, onEnter, onLeave }: { which: MenuKey; onPick: (l: HomeLink) => void; onEnter: () => void; onLeave: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || frame.current) return;
    const { clientX, clientY } = e;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${clientX - r.left}px`);
      el.style.setProperty("--my", `${clientY - r.top}px`);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  let i = 0;
  return (
    <div
      ref={ref}
      id={`st-menu-${which}`}
      className={`st-win st-win-${which}`}
      onPointerMove={move}
      onPointerEnter={(e) => e.pointerType === "mouse" && onEnter()}
      onPointerLeave={(e) => e.pointerType === "mouse" && onLeave()}
    >
      {which === "product" ? (
        <>
          <div className="st-cards">
            {productMenu.map((g) => (
              <section key={g.heading} className={`st-card st-card-${g.columns}`} aria-label={g.heading}>
                <h3 className="st-card-h">{g.heading}</h3>
                <div className="st-card-grid">
                  {g.entries.map((entry) => (
                    <Tile key={entry.title} entry={entry} i={i++} onPick={onPick} />
                  ))}
                </div>
              </section>
            ))}
          </div>
          <div className="st-foot2">
            <span>{`Works with ${supportedChannels.slice(0, 4).join(", ")} and ${supportedChannels.length - 4}+ more channels`}</span>
            <button type="button" onClick={() => onPick({ kind: "anchor", anchor: "product" })}>
              See all features →
            </button>
          </div>
        </>
      ) : which === "solutions" ? (
        <div className="st-list">
          {solutionsMenu.map((entry) => (
            <Tile key={entry.title} entry={entry} i={i++} onPick={onPick} />
          ))}
        </div>
      ) : (
        <div className="st-res">
          <button type="button" className="st-feature" onClick={() => onPick(resourcesFeatured.link)}>
            <span className="st-head">Featured</span>
            <b>{resourcesFeatured.title}</b>
            <span>{resourcesFeatured.subtitle}</span>
            <em>Explore the handbook →</em>
          </button>
          <div className="st-list">
            {resourcesMenu.map((entry) => (
              <Tile key={entry.title} entry={entry} i={i++} onPick={onPick} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Full-screen phone menu: the same items, menus as expandable groups. */
function PhoneMenu({ onPick, onClose, cta }: { onPick: (l: HomeLink) => void; onClose: () => void; cta: ReactNode }) {
  const groups: [string, string, MenuEntry[]][] = [
    ["Product", "01", productMenu.flatMap((g) => g.entries)],
    ["Solutions", "02", solutionsMenu],
    ["Resources", "03", [resourcesFeatured, ...resourcesMenu]],
  ];
  return (
    <div className="st-menu" role="dialog" aria-modal="true" aria-label="Menu">
      <button className="st-x" aria-label="Close menu" onClick={onClose}>
        ×
      </button>
      {groups.map(([label, n, entries]) => (
        <details key={label} className="st-group">
          <summary className="st-menu-link">
            {label}
            <sup>{n}</sup>
            <Icon name="expand_more" size={26} className="st-caret" />
          </summary>
          <div className="st-group-list">
            {entries.map((entry, i) => (
              <Tile key={entry.title} entry={entry} i={i} onPick={onPick} />
            ))}
          </div>
        </details>
      ))}
      <Link href="/#pricing" onClick={onClose}>
        Pricing<sup>04</sup>
      </Link>
      <Link href="/stays" onClick={onClose}>
        Book a stay<sup>05</sup>
      </Link>
      <Link href="/trips" onClick={onClose}>
        Trips<sup>06</sup>
      </Link>
      {cta}
    </div>
  );
}

/** A page wrapped in the site header. */
export function GuestPage({ active, returnTo, children, navRight }: { active?: GuestNavKey; returnTo?: string; children: ReactNode; footer?: boolean; navRight?: ReactNode }) {
  return (
    <div className="g-page">
      <GuestNav active={active} returnTo={returnTo} right={navRight} />
      <main className="g-main">{children}</main>
    </div>
  );
}
