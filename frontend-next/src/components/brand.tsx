"use client";

import React from "react";
import { Icon } from "./ui";
import type { useApp } from "./app-provider";

type App = ReturnType<typeof useApp>;

export const BRAND_INK = "#121014";

/** The "b" app mark: white b on an ink rounded square with the gradient dot. */
export function BleibenMark({ size = 36, dark = false }: { size?: number; dark?: boolean }) {
  const gid = `bm-${React.useId().replace(/:/g, "")}`;
  const bg = dark ? "#FFFFFF" : BRAND_INK;
  const fg = dark ? BRAND_INK : "#FFFFFF";
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ flex: "none" }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff6fc8" />
          <stop offset=".45" stopColor="#ff9a6a" />
          <stop offset="1" stopColor="#5b4cf5" />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="26" fill={bg} />
      <path d="M27 24.5c0-1.2 1-2 2.3-2.5L40 18c1.5-.5 3 .3 3 2v52l-6 5c-2 .8-4.5 1.5-5.5 1.5-1 0-1.5-.8-1.5-2V28c0-1.3-.8-2-2-2h-1c-1.3 0-1.8-.7-1.8-1.5Z" fill={fg} />
      <circle cx="55" cy="57" r="16.5" fill="none" stroke={fg} strokeWidth="10" />
      <circle cx="76" cy="29" r="7.5" fill={`url(#${gid})`} />
    </svg>
  );
}

/** The "bleiben" wordmark with the gradient dot. `tagline` is kept for callers and ignored. */
export function BleibenWordmark({ dark = false }: { dark?: boolean; tagline?: boolean }) {
  return (
    <span className={`wm${dark ? " light" : ""}`} aria-label="Bleiben">
      bleiben
      <i aria-hidden="true" />
    </span>
  );
}

/** Glass pill with an avatar and a menu icon that opens the account sheet. */
export function AccountMenuButton({ onPressed, initial }: { onPressed: () => void; initial?: string | null }) {
  return (
    <button type="button" title="Menu and account" aria-label="Menu and account" onClick={onPressed} className="st-acct">
      <span className="avatar" style={initial ? undefined : { background: "#fff", color: "var(--muted)" }}>
        {initial ? initial : <Icon name="person" size={20} fill />}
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
      o.router.push(o.signedIn ? "/host/dashboard" : "/login?mode=signup");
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
              style={{ background: gi === 0 ? "var(--panel)" : undefined, padding: "12px 20px", gap: 14 }}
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
