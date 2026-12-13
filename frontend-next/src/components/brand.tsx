"use client";

import React from "react";
import { Icon, useWidth } from "./ui";
import type { useApp } from "./app-provider";

type App = ReturnType<typeof useApp>;

export const BRAND_GREEN = "#0D4F45";
export const BRAND_CREAM = "#FBF8F3";
export const BRAND_ORANGE = "#EDA33A";

/** The "b" app mark: cream b on a green rounded square with an orange dot. */
export function BleibenMark({ size = 36, dark = false }: { size?: number; dark?: boolean }) {
  const bg = dark ? BRAND_CREAM : BRAND_GREEN;
  const fg = dark ? BRAND_GREEN : BRAND_CREAM;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ flex: "none" }}>
      <rect width="100" height="100" rx="26" fill={bg} />
      <path d="M27 24.5c0-1.2 1-2 2.3-2.5L40 18c1.5-.5 3 .3 3 2v52l-6 5c-2 .8-4.5 1.5-5.5 1.5-1 0-1.5-.8-1.5-2V28c0-1.3-.8-2-2-2h-1c-1.3 0-1.8-.7-1.8-1.5Z" fill={fg} />
      <circle cx="55" cy="57" r="16.5" fill="none" stroke={fg} strokeWidth="10" />
      <circle cx="76" cy="29" r="7.5" fill={BRAND_ORANGE} />
    </svg>
  );
}

/** Logo mark + wordmark with the "Stay beyond ordinary" tagline. */
export function BleibenWordmark({ dark = false, tagline = true }: { dark?: boolean; tagline?: boolean }) {
  // Smaller on phones so the nav buttons keep their room.
  const compact = useWidth() < 420;
  const size = compact ? 20 : 25;
  const ink = dark ? "#fff" : BRAND_GREEN;
  return (
    <span className="row" style={{ gap: compact ? 8 : 10 }} aria-label="Bleiben — Stay beyond ordinary">
      <BleibenMark size={compact ? 30 : 38} dark={dark} />
      <span className="brand-text" style={{ display: "inline-flex", flexDirection: "column", lineHeight: 1 }}>
        <span style={{ fontFamily: "var(--font-sans)", fontSize: size, fontWeight: 800, letterSpacing: -size * 0.03, color: ink }}>bleiben</span>
        {tagline && !compact ? (
          <span style={{ fontSize: 7.5, fontWeight: 600, letterSpacing: "0.32em", marginTop: 3, color: ink, whiteSpace: "nowrap" }}>STAY BEYOND ORDINARY</span>
        ) : null}
      </span>
    </span>
  );
}

/** Outlined pill with an avatar and a menu icon that opens the account sheet. */
export function AccountMenuButton({ onPressed, initial }: { onPressed: () => void; initial?: string | null }) {
  return (
    <button
      type="button"
      title="Menu and account"
      aria-label="Menu and account"
      onClick={onPressed}
      className="row"
      style={{ gap: 8, padding: "6px 12px 6px 6px", border: "1.5px solid var(--line)", borderRadius: 999, background: "transparent", cursor: "pointer", color: "var(--ink)" }}
    >
      <span className="avatar" style={{ width: 30, height: 30, background: initial ? "var(--forest)" : "var(--mist)", fontSize: 14 }}>
        {initial ? initial : <Icon name="person" size={19} fill color="var(--muted)" />}
      </span>
      <Icon name="menu" size={20} />
    </button>
  );
}

/** What an account-menu item does when tapped. */
export type AccountAction = "signIn" | "createListing" | "hostControl" | "bookStay" | "listProperty" | "about" | "trips" | "accountSettings" | "contact" | "help" | "logout";

interface AccountMenuItem {
  action: AccountAction;
  label: string;
  icon: string;
}

/** Grouped account-menu items for the current session (first group emphasised). */
export function accountMenuGroups(signedIn: boolean): AccountMenuItem[][] {
  const groups: AccountMenuItem[][] = [
    signedIn ? [] : [{ action: "signIn", label: "Sign up / Sign in", icon: "login" }],
    [
      ...(signedIn
        ? [
            { action: "createListing" as const, label: "Create your listing", icon: "add_circle" },
            { action: "hostControl" as const, label: "Host Control Center", icon: "dashboard" },
          ]
        : []),
      { action: "bookStay", label: "Book your stay", icon: "travel_explore" },
      // Signed in, "Create your listing" does the same thing.
      ...(signedIn ? [] : [{ action: "listProperty" as const, label: "List your property", icon: "add_home" }]),
      { action: "about", label: "About us", icon: "info" },
      ...(signedIn ? [{ action: "trips" as const, label: "Trips", icon: "luggage" }] : []),
      ...(signedIn ? [{ action: "accountSettings" as const, label: "Account settings", icon: "manage_accounts" }] : []),
      { action: "contact", label: "Contact us", icon: "mail" },
      { action: "help", label: "Help centre", icon: "help" },
    ],
    signedIn ? [{ action: "logout", label: "Log out", icon: "logout" }] : [],
  ];
  return groups.filter((g) => g.length > 0);
}

/**
 * Runs an account-menu action the same way on every page (home, Host
 * Control Center, account settings), signed in or not. Pages pass only what
 * they do differently, such as where the listing wizard returns to.
 */
export function runAccountAction(
  action: AccountAction | undefined,
  o: {
    app: App;
    router: { push: (href: string) => void };
    signedIn: boolean;
    logout: () => void;
    openWizard: () => void;
    /** Home page: the "book a demo" dialog. Elsewhere: back to the home page's contact options. */
    onContact?: () => void;
  },
) {
  if (!action) return;
  const soon = (what: string) => o.app.snack(`${what} is coming soon.`);
  switch (action) {
    case "signIn":
      o.router.push("/login");
      break;
    case "bookStay":
      o.router.push("/stays");
      break;
    case "createListing":
    case "listProperty":
      if (o.signedIn) o.openWizard();
      else o.router.push("/login?mode=signup");
      break;
    case "hostControl":
      o.router.push(o.signedIn ? "/host/properties" : "/login?mode=signup");
      break;
    case "accountSettings":
      o.router.push("/account");
      break;
    case "trips":
      o.router.push("/trips");
      break;
    case "about":
      soon("About us");
      break;
    case "help":
      soon("The help centre");
      break;
    case "contact":
      if (o.onContact) o.onContact();
      else o.router.push("/?contact=1");
      break;
    case "logout":
      o.logout();
      break;
  }
}

/** Slides the account menu in from the right; resolves to the tapped action. */
export function showAccountSheet(app: App, o: { signedIn: boolean; displayName?: string | null }): Promise<AccountAction | undefined> {
  return app.openSide<AccountAction>((close) => <AccountSheet signedIn={o.signedIn} displayName={o.displayName} close={close} />, { width: 385 });
}

function AccountSheet({ signedIn, displayName, close }: { signedIn: boolean; displayName?: string | null; close: (a?: AccountAction) => void }) {
  const groups = accountMenuGroups(signedIn);
  const name = displayName?.trim() ?? "";
  const initial = name ? name[0].toUpperCase() : null;
  return (
    <div>
      <div className="row" style={{ padding: "18px 12px 18px 20px", gap: 12 }}>
        <span className="avatar" style={{ width: 34, height: 34, background: signedIn && initial ? "var(--ink)" : "var(--mist)", fontWeight: 600, fontSize: 15 }}>
          {signedIn && initial ? initial : <Icon name="person" fill size={22} color="var(--muted)" />}
        </span>
        <div className="grow ellipsis" style={{ fontSize: 15, fontWeight: 600 }}>
          {signedIn && displayName ? displayName : "Hey there!"}
        </div>
        <button className="icon-btn" title="Close account menu" aria-label="Close account menu" onClick={() => close()}>
          <Icon name="close" size={22} />
        </button>
      </div>
      {groups.map((g, gi) => (
        <div key={gi} style={{ borderTop: "1px solid var(--line)" }}>
          {g.map((item) => (
            <button
              key={item.action}
              className="list-tile"
              style={{ background: gi === 0 ? "var(--mist)" : undefined, padding: "12px 20px", gap: 14 }}
              onClick={() => close(item.action)}
            >
              <Icon name={item.icon} size={19} color={gi === 0 ? "var(--forest)" : "var(--muted)"} />
              <span style={{ fontSize: 14.5, fontWeight: gi === 0 ? 600 : 400 }}>{item.label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
