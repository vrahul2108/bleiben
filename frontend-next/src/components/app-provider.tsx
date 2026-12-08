"use client";

import React, { createContext, CSSProperties, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { ApiClient } from "@/lib/api";
import { AuthController } from "@/lib/auth";
import { SessionStore } from "@/lib/session";
import { Button } from "./ui";

type Close<T> = (value?: T) => void;
type Render<T> = (close: Close<T>) => ReactNode;

interface OverlayEntry {
  id: number;
  kind: "dialog" | "side";
  node: ReactNode;
  width?: number | string;
  dismissible: boolean;
  white?: boolean;
  resolve: (v: unknown) => void;
  style?: CSSProperties;
}

export interface DialogOptions {
  /** Max width of the dialog card (px). */
  width?: number | string;
  /** Tap outside / Escape closes (default true). */
  dismissible?: boolean;
  white?: boolean;
  /** Render the content without the dialog card (it draws its own). */
  bare?: boolean;
  style?: CSSProperties;
}

interface AppCtx {
  api: ApiClient;
  auth: AuthController;
  /** Opens a modal dialog; resolves with the value passed to close(). */
  openDialog<T>(render: Render<T>, opts?: DialogOptions): Promise<T | undefined>;
  /** Slides a sheet in from the right (booking details, account menu). */
  openSide<T>(render: Render<T>, opts?: { width?: number | string }): Promise<T | undefined>;
  confirm(o: { title: string; message?: ReactNode; confirm?: string; cancel?: string; danger?: boolean }): Promise<boolean>;
  snack(message: string, action?: { label: string; onPress: () => void }): void;
}

const Ctx = createContext<AppCtx | null>(null);

// Two separate sessions: the host site and the admin panel never share a sign-in.
const singletons: Partial<Record<"host" | "admin", { api: ApiClient; auth: AuthController }>> = {};
function services(area: "host" | "admin") {
  if (!singletons[area]) {
    const session = new SessionStore(area === "admin" ? "bleiben_admin_" : "bleiben_");
    const api = new ApiClient(session);
    const auth = new AuthController(api, session, area);
    singletons[area] = { api, auth };
  }
  return singletons[area]!;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { api, auth } = services(pathname === "/admin" || pathname.startsWith("/admin/") ? "admin" : "host");
  const [overlays, setOverlays] = useState<OverlayEntry[]>([]);
  const [snacks, setSnacks] = useState<{ id: number; message: string; action?: { label: string; onPress: () => void } }[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    // Old "#/…" links (shared booking links, bookmarks) → clean URL.
    const h = window.location.hash;
    if (h.startsWith("#/")) {
      window.location.replace(h.substring(1));
      return;
    }
    if (!auth.ready) auth.init();
  }, [auth]);

  const remove = useCallback((id: number) => setOverlays((o) => o.filter((x) => x.id !== id)), []);

  const push = useCallback(
    <T,>(kind: "dialog" | "side", render: Render<T>, opts: DialogOptions = {}) =>
      new Promise<T | undefined>((resolve) => {
        const id = ++seq.current;
        const close: Close<T> = (v) => {
          remove(id);
          resolve(v);
        };
        const node = render(close);
        setOverlays((o) => [
          ...o,
          { id, kind, node: opts.bare ? node : node, width: opts.width, dismissible: opts.dismissible ?? true, white: opts.white, resolve: resolve as (v: unknown) => void, style: opts.style },
        ]);
      }),
    [remove],
  );

  const ctx = useMemo<AppCtx>(
    () => ({
      api,
      auth,
      openDialog: (render, opts) => push("dialog", render, opts),
      openSide: (render, opts) => push("side", render, { width: opts?.width }),
      confirm: (o) =>
        push<boolean>(
          "dialog",
          (close) => (
            <>
              <div className="dialog-title">{o.title}</div>
              {o.message ? <div className="dialog-body" style={{ color: "var(--ink)", lineHeight: 1.5 }}>{o.message}</div> : null}
              <div className="dialog-actions">
                <Button kind="text" onClick={() => close(false)}>
                  {o.cancel ?? "Cancel"}
                </Button>
                <Button kind={o.danger ? "danger" : "primary"} onClick={() => close(true)}>
                  {o.confirm ?? "OK"}
                </Button>
              </div>
            </>
          ),
          { width: 440 },
        ).then((v) => v === true),
      snack: (message, action) => {
        const id = ++seq.current;
        setSnacks((s) => [...s.slice(-2), { id, message, action }]);
        setTimeout(() => setSnacks((s) => s.filter((x) => x.id !== id)), action ? 6000 : 4000);
      },
    }),
    [api, auth, push],
  );

  // Escape closes the top-most dismissible overlay.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOverlays((o) => {
        const top = o[o.length - 1];
        if (!top || !top.dismissible) return o;
        top.resolve(undefined);
        return o.slice(0, -1);
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Ctx.Provider value={ctx}>
      {children}
      {overlays.map((o) => (
        <div
          key={o.id}
          className={`overlay${o.kind === "side" ? " side" : ""}`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && o.dismissible) {
              remove(o.id);
              o.resolve(undefined);
            }
          }}
        >
          {o.kind === "side" ? (
            <div className="side-sheet" style={{ width: o.width ?? 420, maxWidth: "92vw" }}>
              {o.node}
            </div>
          ) : (
            <div className={`dialog${o.white ? " white" : ""}`} style={{ maxWidth: o.width ?? 560, ...o.style }} role="dialog">
              {o.node}
            </div>
          )}
        </div>
      ))}
      <div className="snackbar-host">
        {snacks.map((s) => (
          <div key={s.id} className="snackbar" role="status">
            <span>{s.message}</span>
            {s.action ? (
              <button
                onClick={() => {
                  s.action!.onPress();
                  setSnacks((x) => x.filter((y) => y.id !== s.id));
                }}
              >
                {s.action.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside AppProvider");
  return c;
}

/** Re-renders when the auth state changes (AnimatedBuilder(animation: auth)). */
export function useAuth(): AuthController {
  const { auth } = useApp();
  useSyncExternalStore(auth.subscribe, auth.getVersion, () => 0);
  return auth;
}

/** Dialog chrome: title row with an optional close button. */
export function DialogTitle({ children, onClose, style }: { children: ReactNode; onClose?: () => void; style?: CSSProperties }) {
  return (
    <div className="row dialog-title" style={{ gap: 8, ...style }}>
      <div className="grow">{children}</div>
      {onClose ? (
        <button className="icon-btn" title="Close" aria-label="Close" onClick={onClose}>
          <span className="ms" style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 22, fontWeight: 500 }}>
            close
          </span>
        </button>
      ) : null}
    </div>
  );
}
