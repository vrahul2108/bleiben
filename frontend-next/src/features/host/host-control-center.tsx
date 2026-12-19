"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp, useAuth } from "@/components/app-provider";
import { AccountMenuButton, BleibenMark, BleibenWordmark, runAccountAction, showAccountSheet } from "@/components/brand";
import { Button, Icon, Loading, Tabs, useWidth } from "@/components/ui";
import type { Json } from "@/lib/api";
import { BookingsApi } from "../bookings/api";
import { NotificationsScreen } from "../notifications/notifications-screen";
import { SupportScreen } from "../support/support-screen";
import { DashboardScreen } from "../dashboard/dashboard-screen";
import { CalendarScreen } from "../calendar/calendar-screen";
import { PropertiesScreen } from "../properties/properties-screen";
import { ReservationsScreen } from "../reservations/reservations-screen";
import { ExpensesScreen } from "../expenses/expenses-screen";
import { InboxScreen } from "../inbox/inbox-screen";
import { ChannelsScreen } from "../channels/channel-manager";
import { SettingsScreen } from "../settings/settings-screen";
import { BillingScreen } from "../billing/billing-screen";
import { hostSectionKey, hostSections, HostSection } from "./sections";
import { openWizardRoute } from "../stays/wizard-route";

/** Every module uses the same centred content width (the calendar keeps the full width). */
const CONTENT_MAX_WIDTH = 1440;

// Until the host pays (or Bleiben gives them a trial or a plan), only these stay open.
const OPEN_WHEN_LOCKED = new Set(["properties", "billing"]);

function planLabel(p: Json): string {
  const ends = p.status_ends == null ? null : Math.floor((new Date(p.status_ends).getTime() - Date.now()) / 86400000) + 1;
  switch (p.status) {
    case "unpaid":
      return "Not subscribed · unlock";
    case "trialing":
      return `Trial · ${ends ?? 0} day${ends === 1 ? "" : "s"} left`;
    case "grace":
      return "Read-only · renew";
    case "expired":
      return "Expired · renew";
    default:
      return `${p.plan_name}`;
  }
}

/**
 * The logged-in host workspace (port of host_control_center.dart): top nav,
 * one section at a time at /host/<section>, account menu on the right.
 */
export function HostControlCenter({ initialSection }: { initialSection: string }) {
  const app = useApp();
  const auth = useAuth();
  const router = useRouter();
  const width = useWidth();
  // The platform superadmin isn't a host: send it to the admin panel.
  useEffect(() => {
    if (!auth.isSignedIn) return;
    app.api
      .get("/api/auth/me")
      .then((me) => {
        if (me?.is_platform_admin) router.replace("/admin");
      })
      .catch(() => undefined);
  }, [app.api, auth.isSignedIn, router]);
  const [section, setSectionState] = useState(hostSectionKey(initialSection));
  const [unread, setUnread] = useState(0);
  const [plan, setPlan] = useState<Json | null>(null);
  const [expenseOpens, setExpenseOpens] = useState(0);
  /** Opens Add expense when Expenses is shown from the dashboard quick action. */
  const [addExpenseOnOpen, setAddExpenseOnOpen] = useState(false);
  const bookings = useRef(new BookingsApi(app.api)).current;
  const m = auth.activeMembership;

  /** Keeps the address bar at /host/<section> so a refresh reopens this section. */
  const setSection = useCallback((key: string) => {
    setSectionState(key);
    window.history.replaceState(null, "", `/host/${key}`);
  }, []);

  useEffect(() => {
    if (window.location.pathname !== `/host/${section}`) window.history.replaceState(null, "", `/host/${section}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Not signed in: the host area isn't available; land on the homepage.
  useEffect(() => {
    if (auth.ready && !auth.isSignedIn) router.replace("/");
  }, [auth.ready, auth.isSignedIn, auth.version, router]);

  /** Inbox badge = unread notifications + unread guest conversations. */
  const refreshUnread = useCallback(async () => {
    const mm = auth.activeMembership;
    if (!mm) return;
    let n = 0;
    for (const path of ["/api/notifications/unread-count", ...(mm.can("messages.read") ? ["/api/messages/unread-count"] : [])]) {
      try {
        n += Number((await app.api.get(path)).count);
      } catch {
        // Badge is best-effort (e.g. guest messages not in the plan).
      }
    }
    setUnread(n);
  }, [app.api, auth]);

  const refreshPlan = useCallback(async () => {
    try {
      setPlan(await app.api.get("/api/billing"));
    } catch {
      // Shown when available.
    }
  }, [app.api]);

  useEffect(() => {
    if (!auth.ready || !auth.isSignedIn) return;
    if (auth.memberships.length === 0) auth.ensureOrganization();
    refreshUnread();
    refreshPlan();
    const t = setInterval(refreshUnread, 60000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.ready, auth.isSignedIn, m?.orgId]);

  /** Opens the listing wizard (new draft, or [draft] to continue/edit). */
  const openWizard = useCallback((draft?: Json) => openWizardRoute(router, draft, `/host/${section}`), [router, section]);

  const openMenu = async () => {
    const action = await showAccountSheet(app, { signedIn: true, displayName: auth.displayName });
    runAccountAction(action, { app, router, signedIn: true, logout: () => auth.logout(), openWizard: () => openWizard() });
  };

  const allowed = (s: HostSection) => s.permission == null || (m?.can(s.permission) ?? false);
  /** Until the host pays, everything but Properties and Billing is locked. */
  const locked = plan?.locked === true;
  const isLocked = (key: string) => locked && !OPEN_WHEN_LOCKED.has(key);
  const current = hostSections.find((s) => s.key === section)!;
  const wide = width >= 1000;
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(localStorage.getItem("bleiben.sidebar") === "collapsed"), []);
  const toggleSidebar = () =>
    setCollapsed((c) => {
      localStorage.setItem("bleiben.sidebar", c ? "open" : "collapsed");
      return !c;
    });
  const mini = wide && collapsed;
  const name = auth.displayName.trim();
  const initial = name ? name[0].toUpperCase() : null;

  const buildSection = (key: string) => {
    const mm = m!;
    // Keyed by org so switching organisation reloads the section.
    switch (key) {
      case "dashboard":
        return (
          <DashboardScreen
            key={`dashboard-${mm.orgId}`}
            api={bookings}
            membership={mm}
            hostName={auth.displayName}
            onCreateProperty={() => openWizard()}
            onOpenSection={setSection}
            onNotificationsChanged={refreshUnread}
            onAddExpense={() => {
              setAddExpenseOnOpen(true);
              setExpenseOpens((x) => x + 1);
              setSection("expenses");
            }}
          />
        );
      case "inbox":
        return <InboxHub key={`inbox-${mm.orgId}`} bookings={bookings} inboxInPlan={((plan?.features as string[]) ?? null)?.includes("inbox") ?? true} onUnreadChanged={refreshUnread} />;
      case "channels":
        return <ChannelsScreen key={`channels-${mm.orgId}`} api={app.api} bookings={bookings} membership={mm} />;
      case "settings":
        return <SettingsScreen key={`settings-${mm.orgId}`} api={app.api} membership={mm} />;
      case "billing":
        return <BillingScreen key={`billing-${mm.orgId}`} api={app.api} membership={mm} onChanged={refreshPlan} />;
      case "support":
        return <SupportScreen />;
      case "expenses":
        return <ExpensesScreen key={`expenses-${mm.orgId}-${expenseOpens}`} api={app.api} membership={mm} openAddOnStart={addExpenseOnOpen} onAddConsumed={() => setAddExpenseOnOpen(false)} />;
      case "calendar":
        return <CalendarScreen key={`calendar-${mm.orgId}`} api={bookings} membership={mm} />;
      case "reservations":
        return <ReservationsScreen key={`reservations-${mm.orgId}`} api={bookings} membership={mm} />;
      default:
        return <PropertiesScreen key="properties" membership={mm} onCreate={() => openWizard()} onEditListing={(raw) => openWizard(raw)} onOpenSection={setSection} />;
    }
  };

  if (!auth.ready || !auth.isSignedIn) return <Loading style={{ height: "100vh" }} />;

  const navItem = (s: HostSection) => {
    const badge = s.key === "inbox" && !isLocked(s.key) ? unread : 0;
    const lockedItem = isLocked(s.key);
    return (
      <button
        key={s.key}
        id={s.key === "settings" ? "open-settings" : `nav-${s.key}`}
        className={`side-item${s.key === section ? " active" : ""}${lockedItem ? " locked" : ""}`}
        title={lockedItem ? `${s.label} · subscribe to unlock` : mini ? s.label : undefined}
        aria-label={lockedItem ? `${s.label} (locked)` : s.label}
        onClick={() => {
          setSection(s.key);
          setDrawer(false);
        }}
      >
        <Icon name={s.icon} size={20} fill={s.key === section} />
        <span className="side-label">{s.label}</span>
        {badge > 0 ? <span className="badge">{badge}</span> : null}
        {lockedItem ? <Icon name="lock" size={16} className="side-lock" /> : null}
      </button>
    );
  };

  const sidebar = (
    <nav className={`sidebar${mini ? " collapsed" : ""}`} aria-label="Host navigation" onClick={(e) => e.stopPropagation()}>
      <button className="side-brand" onClick={() => router.push("/")} aria-label="Bleiben home" title={mini ? "Bleiben home" : undefined}>
        {mini ? <BleibenMark size={34} /> : <BleibenWordmark />}
      </button>
      <div className="eyebrow">Workspace</div>
      {hostSections.filter((s) => s.inNav).map(navItem)}
      <div className="eyebrow">Manage</div>
      {hostSections.filter((s) => !s.inNav).map(navItem)}
      <div style={{ height: 18 }} />
      {plan != null ? (
        <button id="plan-chip" className="side-plan" title={mini ? `${planLabel(plan)} · Subscription & Billing` : undefined} onClick={() => { setSection("billing"); setDrawer(false); }}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="workspace_premium" size={18} color={["grace", "expired"].includes(plan.status) ? "var(--danger)" : "var(--terra)"} />
            <span className="side-label" style={{ fontWeight: 600, fontSize: 13.5 }}>{planLabel(plan)}</span>
          </div>
          <div className="side-label" style={{ fontSize: 12, opacity: 0.6, marginTop: 4 }}>Subscription & Billing</div>
        </button>
      ) : null}
    </nav>
  );

  return (
    <div className="shell">
      {wide ? sidebar : null}
      {!wide && drawer ? (
        <div className="drawer-overlay" onClick={() => setDrawer(false)}>
          {sidebar}
        </div>
      ) : null}
      <div className="col grow" style={{ minWidth: 0 }}>
        <header className="topbar" style={{ padding: `0 ${wide ? 32 : 12}px` }}>
          {!wide ? (
            <button className="icon-btn" aria-label="Open navigation" onClick={() => setDrawer(true)}>
              <Icon name="menu" />
            </button>
          ) : (
            <button className="icon-btn" id="toggle-sidebar" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={toggleSidebar} style={{ marginLeft: -8 }}>
              <Icon name={collapsed ? "left_panel_open" : "left_panel_close"} />
            </button>
          )}
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6, fontSize: 13.5 }}>
              <span className="muted crumb-group">{current.inNav ? "Workspace" : "Manage"}</span>
              <span className="crumb-group" style={{ display: "inline-flex" }}>
                <Icon name="chevron_right" size={16} color="var(--hint)" />
              </span>
              <span className="ellipsis" style={{ fontWeight: 600 }}>{current.label}</span>
            </div>
          </div>
          <button className="icon-btn" title="Inbox" onClick={() => setSection("inbox")} style={{ position: "relative", color: section === "inbox" ? "var(--forest)" : undefined }}>
            <Icon name="notifications" />
            {unread > 0 && !locked ? <span className="badge" style={{ position: "absolute", top: 2, right: 0, fontSize: 10, height: 16, minWidth: 16, padding: "0 4px" }}>{unread}</span> : null}
          </button>
          <button className="icon-btn" title="Help" onClick={() => setSection("support")} style={{ color: section === "support" ? "var(--forest)" : undefined }}>
            <Icon name="help" />
          </button>
          <div style={{ width: 4 }} />
          <AccountMenuButton onPressed={openMenu} initial={initial} />
        </header>
        {locked ? (
          <div id="plan-banner" className="row" style={{ background: "var(--warning-soft)", padding: "10px 24px", gap: 10, flexWrap: "wrap" }}>
            <Icon name="lock" color="var(--warning-ink)" />
            <span className="grow" style={{ fontWeight: 500, color: "var(--warning-ink)", minWidth: 200 }}>
              {plan.status === "expired"
                ? "Your subscription has expired. Renew to unlock Bleiben again and reopen your booking page."
                : plan.reason === "trial_ended"
                  ? "Your free trial has ended. Subscribe to unlock your calendar, reservations, channel manager and booking page."
                  : "List your properties, then subscribe to unlock your dashboard, calendar, reservations, channel manager and booking page."}
            </span>
            {section !== "billing" ? (
              <Button kind="text" id="plan-banner-subscribe" onClick={() => setSection("billing")}>
                {plan.status === "expired" ? "Renew" : "Subscribe"}
              </Button>
            ) : null}
          </div>
        ) : plan != null && ["grace", "expired"].includes(plan.status) ? (
          <div id="plan-banner" className="row" style={{ background: plan.status === "expired" ? "var(--danger-soft)" : "var(--warning-soft)", padding: "10px 24px", gap: 10 }}>
            <Icon name="lock_clock" color={plan.status === "expired" ? "var(--danger)" : "var(--warning-ink)"} />
            <span className="grow" style={{ fontWeight: 500, color: plan.status === "expired" ? "var(--danger)" : "var(--warning-ink)" }}>
              {plan.status === "expired"
                ? "Your subscription has expired. Everything is read-only and your booking page is closed to new bookings."
                : `Your ${plan.reason === "trial_ended" ? "free trial has ended" : "plan needs renewing"}. You can view everything, but changes are paused.`}
            </span>
            <Button kind="text" onClick={() => setSection("billing")}>
              Choose a plan
            </Button>
          </div>
        ) : null}
        <main className="grow" style={{ overflow: section === "calendar" || section === "inbox" ? "hidden" : "auto", minHeight: 0 }}>
          {m == null ? (
            <Loading style={{ height: "100%" }} />
          ) : !allowed(current) ? (
            <div className="center muted" style={{ height: "100%", textAlign: "center", padding: 24 }}>
              Your role doesn&apos;t include this section. Ask an owner or manager for access.
            </div>
          ) : isLocked(current.key) ? (
            <LockedSection section={current} expired={plan?.status === "expired"} onSubscribe={() => setSection("billing")} onProperties={() => setSection("properties")} />
          ) : current.built ? (
            section === "calendar" ? (
              buildSection(section)
            ) : (
              <div style={{ maxWidth: CONTENT_MAX_WIDTH, margin: "0 auto", height: "100%" }}>{buildSection(section)}</div>
            )
          ) : (
            <ComingNext section={current} />
          )}
        </main>
      </div>
    </div>
  );
}

/** A section the host hasn't paid for yet. */
function LockedSection({ section, expired, onSubscribe, onProperties }: { section: HostSection; expired: boolean; onSubscribe: () => void; onProperties: () => void }) {
  return (
    <div className="center" id="locked-section" style={{ height: "100%", padding: 24 }}>
      <div className="col" style={{ maxWidth: 480, alignItems: "center", textAlign: "center", gap: 10 }}>
        <div className="center" style={{ width: 64, height: 64, borderRadius: 32, background: "var(--sage)" }}>
          <Icon name="lock" size={30} color="var(--forest)" />
        </div>
        <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 24, fontWeight: 600 }}>{`${section.label} is locked`}</div>
        <div className="muted" style={{ fontSize: 15 }}>
          {expired
            ? "Your subscription has expired. Renew to open it again."
            : "Subscribe to unlock it. You pay only for what you list: hotel-type properties per property, homes and villas per unit."}
        </div>
        <div className="row" style={{ gap: 10, marginTop: 8, flexWrap: "wrap", justifyContent: "center" }}>
          <Button id="locked-subscribe" icon="workspace_premium" onClick={onSubscribe}>
            {expired ? "Renew subscription" : "See my price & subscribe"}
          </Button>
          <Button kind="outline" onClick={onProperties}>
            Go to Properties
          </Button>
        </div>
      </div>
    </div>
  );
}

function ComingNext({ section }: { section: HostSection }) {
  return (
    <div className="center" style={{ height: "100%" }}>
      <div className="col" style={{ maxWidth: 520, padding: 24, alignItems: "center" }}>
        <Icon name={section.icon} size={40} color="var(--forest)" />
        <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 22, fontWeight: 600, marginTop: 12 }}>{section.label}</div>
        <div className="muted" style={{ marginTop: 6 }}>
          Coming next in this release
        </div>
        <div style={{ height: 18 }} />
        {section.summary.map((line) => (
          <div key={line} className="row" style={{ padding: "4px 0", gap: 10, alignSelf: "stretch" }}>
            <Icon name="check_circle" size={18} color="var(--forest)" />
            <span style={{ fontSize: 15 }}>{line}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Inbox: notifications plus (when the plan includes it) guest conversations. */
function InboxHub({ bookings, inboxInPlan, onUnreadChanged }: { bookings: BookingsApi; inboxInPlan: boolean; onUnreadChanged: () => void }) {
  const app = useApp();
  const auth = useAuth();
  const m = auth.activeMembership!;
  const wide = useWidth() >= 900;
  const messages = m.can("messages.read");
  const [tab, setTab] = useState(0);
  const pad = wide ? 32 : 12;
  return (
    <div className="col" style={{ height: "100%" }}>
      <div style={{ padding: `14px ${pad}px 0` }}>
        <Tabs tabs={["Notifications", ...(messages ? ["Guest messages"] : [])]} index={tab} onChange={setTab} />
      </div>
      <div className="grow" style={{ minHeight: 0 }}>
        {tab === 0 ? (
          <div style={{ padding: `14px ${pad}px 0`, height: "100%" }}>
            <NotificationsScreen api={app.api} bookings={bookings} membership={m} onChanged={onUnreadChanged} />
          </div>
        ) : inboxInPlan ? (
          <InboxScreen api={app.api} bookings={bookings} membership={m} onUnreadChanged={onUnreadChanged} />
        ) : (
          <div className="center muted" style={{ height: "100%" }}>
            Guest messages are part of the Growth plan.
          </div>
        )}
      </div>
    </div>
  );
}
