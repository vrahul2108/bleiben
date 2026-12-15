"use client";

import React, { ReactNode } from "react";
import Link from "next/link";
import { AccountMenu } from "./account-menu";
import { BleibenWordmark } from "./brand";

export type GuestNavKey = "home" | "stays" | "trips" | "hosts" | "account";

/**
 * The guest page header: the same logo + account menu the pages always had,
 * in a floating glass bar. `active` is kept for callers but adds no links.
 */
export function GuestNav({ returnTo, right, menu }: { active?: GuestNavKey; returnTo?: string; right?: ReactNode; /** Replaces the default account menu (a page with its own menu handling). */ menu?: ReactNode }) {
  return (
    <div className="g-nav-outer">
      <header className="g-nav g-wrap-inner">
        <Link href="/" className="g-logo" aria-label="Bleiben home">
          <BleibenWordmark />
        </Link>
        <div className="row" style={{ gap: 10, flexShrink: 0 }}>
          {right}
          {menu ?? <AccountMenu returnTo={returnTo} />}
        </div>
      </header>
    </div>
  );
}

/** A page wrapped in the guest header. */
export function GuestPage({ active, returnTo, children, navRight }: { active?: GuestNavKey; returnTo?: string; children: ReactNode; footer?: boolean; navRight?: ReactNode }) {
  return (
    <div className="g-page">
      <GuestNav active={active} returnTo={returnTo} right={navRight} />
      <main className="g-main">{children}</main>
    </div>
  );
}
