"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "./app-provider";
import { AccountMenuButton, runAccountAction, showAccountSheet } from "./brand";
import { openWizardRoute } from "@/features/stays/wizard-route";

/**
 * The avatar + menu pill for guest-facing pages (stays, a stay's page):
 * opens the account menu and runs the chosen item. `returnTo` is where the
 * listing wizard comes back to.
 */
export function AccountMenu({ returnTo }: { returnTo?: string }) {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  // The sign-in lives in the browser: render signed-out on the server and on
  // the first browser render, so the two match (no hydration mismatch).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const signedIn = mounted && auth.ready && auth.isSignedIn;
  const name = signedIn ? (auth.displayName ?? "").trim() : "";
  const open = async () => {
    const action = await showAccountSheet(app, { signedIn, displayName: signedIn ? auth.displayName : null });
    runAccountAction(action, {
      app,
      router,
      signedIn,
      logout: () => auth.logout(),
      openWizard: () => openWizardRoute(router, undefined, returnTo ?? (typeof window !== "undefined" ? window.location.pathname : undefined)),
    });
  };
  return <AccountMenuButton onPressed={open} initial={name ? name[0].toUpperCase() : null} />;
}
