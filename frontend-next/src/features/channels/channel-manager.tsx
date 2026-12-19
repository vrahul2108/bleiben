"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Chip, Empty, ErrorBox, Icon, IconButton, Loading, SelectField, TextField, useWidth } from "@/components/ui";
import type { ApiClient, Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { addDays, ymd } from "@/lib/dates";
import { BookingsApi, money, parseYmd, prettyDate } from "../bookings/api";
import { errorText } from "../bookings/dialogs";
import { downloadText } from "@/lib/download";
import { PropertiesTab, RoomsRatesTab } from "./catalog-tabs";

const BASE = "/api/channels/channex";

type TabKey = "dashboard" | "properties" | "channels" | "rooms" | "mapping" | "analytics" | "bookings" | "sync" | "inventory";
type TabDef = { key: TabKey; label: string; icon: string; soon?: boolean };

/** Every section of the channel manager, in one module (docs/channex/architecture.md §4). */
const GROUPS: { title: string; tabs: TabDef[] }[] = [
  {
    title: "Channel Manager",
    tabs: [
      { key: "dashboard", label: "Dashboard", icon: "space_dashboard" },
      { key: "properties", label: "Properties", icon: "holiday_village" },
      { key: "channels", label: "Channels", icon: "hub" },
      { key: "rooms", label: "Rooms & rates", icon: "bed" },
      { key: "mapping", label: "Mapping", icon: "account_tree" },
      { key: "analytics", label: "Analytics", icon: "insights" },
      { key: "bookings", label: "Bookings", icon: "luggage" },
      { key: "inventory", label: "Inventory", icon: "calendar_view_month" },
      { key: "sync", label: "Sync log", icon: "sync_alt" },
    ],
  },
];
const ALL_TABS = GROUPS.flatMap((g) => g.tabs);

function ago(iso: string | null | undefined) {
  if (!iso) return "never";
  const t = new Date(iso);
  if (isNaN(t.getTime())) return "";
  const m = Math.floor((Date.now() - t.getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return prettyDate(iso.slice(0, 10));
}

function Pill({ tone, children }: { tone: "ok" | "warn" | "bad" | "idle"; children: React.ReactNode }) {
  return <span className={`cm-pill ${tone}`}>{children}</span>;
}

function NotConfigured() {
  return (
    <div className="cm-banner">
      <Icon name="cloud_off" color="var(--warning-ink)" />
      <div>
        <div style={{ fontWeight: 600 }}>OTA connections aren&apos;t switched on for this workspace yet</div>
        <div className="muted" style={{ fontSize: 13.5 }}>Airbnb, Booking.com and other channels appear here once your channel connection is set up. iCal links keep working meanwhile.</div>
      </div>
    </div>
  );
}

/** Channel Manager — the single home for every OTA connection and sync section. */
export function ChannelsScreen({ api, membership }: { api: ApiClient; bookings: BookingsApi; membership: Membership }) {
  const wide = useWidth() >= 980;
  const [tab, setTab] = useState<TabKey>("dashboard");
  const [properties, setProperties] = useState<Json[] | null>(null);
  const [propertyId, setPropertyId] = useState<number>(0);
  const canWrite = membership.can("channels.write");
  const app = useApp();
  const [syncing, setSyncing] = useState(false);
  const [reload, setReload] = useState(0);

  const loadProperties = useCallback(async () => {
    try {
      const list = (await api.get(`${BASE}/properties`)) as Json[];
      setProperties(list);
      setPropertyId((cur) => (cur && list.some((p) => p.id === cur) ? cur : Number(list.find((p) => p.status === "activated")?.id ?? list[0]?.id ?? 0)));
    } catch {
      setProperties([]);
    }
  }, [api]);
  useEffect(() => {
    loadProperties();
  }, [loadProperties]);

  const current = ALL_TABS.find((t) => t.key === tab)!;
  const property = properties?.find((p) => p.id === propertyId) ?? null;

  // Sends everything about the selected property to its channels and pulls new bookings.
  const syncBlocked = !property ? "Pick a property" : property.status !== "activated" ? "Publish this property first" : !property.connected ? "Connect a channel to this property first" : null;
  const syncAll = async () => {
    if (!property || syncBlocked) return;
    setSyncing(true);
    try {
      const r = (await api.post(`${BASE}/properties/${property.id}/sync-all`, {})) as Json;
      const steps = (r.steps as Json[]) ?? [];
      if (r.ok) app.snack(`${property.title} is in sync with your channels`);
      else
        await app.openDialog<void>(
          (close) => (
            <div className="col" style={{ gap: 12, padding: 20 }}>
              <div style={{ fontSize: 18, fontWeight: 700 }}>Sync finished with problems</div>
              {steps.map((st) => (
                <div key={st.key} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                  <Icon name={st.ok ? "check_circle" : "error"} fill size={18} color={st.ok ? "var(--success)" : "var(--danger)"} />
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{st.label}</div>
                    {st.ok ? null : <div style={{ fontSize: 13, color: "var(--danger)" }}>{st.error}</div>}
                  </div>
                </div>
              ))}
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <Button onClick={() => close()}>OK</Button>
              </div>
            </div>
          ),
          { width: 460 },
        );
      await loadProperties();
      setReload((n) => n + 1);
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setSyncing(false);
    }
  };
  const needsProperty = !["dashboard", "properties", "analytics", "sync"].includes(tab);

  // One tab bar for every screen size; groups are separated by a thin divider.
  const tabBar = (
    <div className="cm-tabs" role="tablist" aria-label="Channel Manager sections">
      {GROUPS.map((g, gi) => (
        <React.Fragment key={g.title}>
          {gi > 0 ? <span className="cm-tabs-sep" aria-hidden /> : null}
          {g.tabs.map((t) => (
            <button key={t.key} id={`cm-tab-${t.key}`} role="tab" aria-selected={tab === t.key} className={`cm-tab${tab === t.key ? " active" : ""}`} onClick={() => setTab(t.key)}>
              <Icon name={t.icon} size={18} />
              <span>{t.label}</span>
              {t.soon ? <span className="cm-soon">Soon</span> : null}
            </button>
          ))}
        </React.Fragment>
      ))}
    </div>
  );

  let body: React.ReactNode;
  if (properties == null) body = <Loading />;
  else if (needsProperty && !property) body = <Empty icon="holiday_village" title="No properties yet" subtitle="Create and publish a property, then connect it to your channels here." />;
  else if (current.soon) body = <ComingSoon tab={current} />;
  else if (tab === "dashboard") body = <Dashboard api={api} properties={properties} />;
  else if (tab === "properties") body = <PropertiesTab api={api} canWrite={canWrite} onChanged={loadProperties} />;
  else if (tab === "analytics") body = <Analytics api={api} properties={properties} />;
  else if (tab === "channels") body = <Channels api={api} property={property!} canWrite={canWrite} onChanged={loadProperties} />;
  else if (tab === "bookings") body = <ChannelBookings api={api} property={property!} canWrite={canWrite} />;
  else if (tab === "mapping") body = <Mapping api={api} property={property!} canWrite={canWrite} onConnect={() => setTab("channels")} />;
  else if (tab === "rooms") body = <RoomsRatesTab api={api} property={property!} canWrite={canWrite} onConnect={() => setTab("channels")} />;
  else if (tab === "inventory") body = <Inventory api={api} property={property!} canWrite={canWrite} />;
  else body = <SyncLog api={api} propertyId={null} canWrite={canWrite} />;

  return (
    <div className="col" style={{ height: "100%", padding: `18px ${wide ? 32 : 12}px 0` }}>
      <div className="row page-head" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div className="grow" style={{ minWidth: 240 }}>
          <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 30, fontWeight: 600 }}>Channel Manager</div>
          <div className="muted">Connect Airbnb, Booking.com and more. Prices, availability and bookings stay in sync automatically.</div>
        </div>
        {needsProperty && (properties?.length ?? 0) > 0 && canWrite ? (
          <Button id="cm-sync-property" kind="outline" icon="sync" busy={syncing} disabled={syncing || syncBlocked != null} title={syncBlocked ?? "Send this property's details, rooms, rates, availability and content to every channel, and pull new bookings"} onClick={syncAll}>
            Sync
          </Button>
        ) : null}
        {needsProperty && (properties?.length ?? 0) > 0 ? (
          <div style={{ width: 260 }}>
            <SelectField
              label="Property"
              value={propertyId}
              options={(properties ?? []).map((p) => ({ value: Number(p.id), label: `${p.title}${p.status === "activated" ? "" : " (draft)"}` }))}
              onChange={setPropertyId}
            />
          </div>
        ) : null}
      </div>
      {tabBar}
      <div className="cm-content" key={`${tab}-${propertyId}-${reload}`}>
        {body}
      </div>
    </div>
  );
}

function ComingSoon({ tab }: { tab: TabDef }) {
  const text: Partial<Record<TabKey, string>> = {
    rooms: "Room types and rate plans each channel receives, with their sync state.",
  };
  return <Empty icon={tab.icon} title={`${tab.label} is coming next`} subtitle={text[tab.key]} />;
}

function useLoad<T>(fn: () => Promise<T>, deps: React.DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await fn());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, load };
}

// ── Dashboard: booking sources + live feed (Channex-style) ──────────────────
const SOURCE_COLORS = ["#2b37ee", "#e0559f", "#5b4cf5", "#e88a5a", "#121014", "#4a9fd9", "#b98ad8", "#8a8790"];
const FEED_ICON: Record<string, string> = {
  new_booking: "event_available",
  modified_booking: "edit_calendar",
  cancelled_booking: "event_busy",
  reservation_request: "pending_actions",
  inquiry: "help",
  alteration_request: "change_circle",
  message: "chat",
  review: "reviews",
};

function Donut({ parts, total }: { parts: { value: number; color: string }[]; total: number }) {
  const r = 70;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 180 180" width={180} height={180} role="img" aria-label={`${total} bookings`}>
      <circle cx={90} cy={90} r={r} fill="none" stroke="var(--border)" strokeWidth={14} />
      {total > 0
        ? parts.map((p, i) => {
            const len = (p.value / total) * c;
            const el = (
              <circle
                key={i}
                cx={90}
                cy={90}
                r={r}
                fill="none"
                stroke={p.color}
                strokeWidth={14}
                strokeDasharray={`${Math.max(0, len - 2)} ${c}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 90 90)"
              />
            );
            offset += len;
            return el;
          })
        : null}
      <text x={90} y={82} textAnchor="middle" fontSize={13} fill="var(--muted)">
        Bookings
      </text>
      <text x={90} y={110} textAnchor="middle" fontSize={30} fontWeight={600} fill="var(--ink)">
        {total}
      </text>
    </svg>
  );
}

function Dashboard({ api, properties }: { api: ApiClient; properties: Json[] }) {
  const [from, setFrom] = useState(ymd(addDays(new Date(), -30)));
  const [to, setTo] = useState(ymd(new Date()));
  const [pid, setPid] = useState(0);
  const { data, error, load } = useLoad(
    () => api.get(`${BASE}/dashboard?from=${from}&to=${to}${pid ? `&property_id=${pid}` : ""}`),
    [api, from, to, pid],
  );
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  const src = data.booking_sources as Json;
  const channels = (src.channels as Json[]) ?? [];
  const feed = (data.live_feed as Json[]) ?? [];
  const color = (i: number) => SOURCE_COLORS[i % SOURCE_COLORS.length];
  return (
    <div id="cm-dashboard" className="col" style={{ gap: 12 }}>
      {data.configured ? null : <NotConfigured />}
      <div className="cm-dash">
        <div className="card cm-card">
          <div className="cm-card-title">Booking sources</div>
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
            <div style={{ flex: "1 1 180px", minWidth: 0, maxWidth: 260 }}>
              <SelectField
                label="Property"
                dense
                value={pid}
                options={[{ value: 0, label: "All properties" }, ...properties.map((p) => ({ value: Number(p.id), label: String(p.title) }))]}
                onChange={setPid}
              />
            </div>
            {/* The range stays together, so the dash never wraps onto a line of its own. */}
            <span className="cm-date-range">
              <input className="cm-date" type="date" aria-label="From" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
              <span className="muted">–</span>
              <input className="cm-date" type="date" aria-label="To" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
            </span>
          </div>
          <div className="row" style={{ gap: 24, flexWrap: "wrap", alignItems: "center" }}>
            <Donut parts={channels.map((c, i) => ({ value: Number(c.bookings), color: color(i) }))} total={Number(src.total)} />
            <div className="grow" style={{ minWidth: 240 }}>
              {channels.length === 0 ? (
                <div className="muted">No channel bookings in this period.</div>
              ) : (
                <table className="cm-table" id="cm-sources">
                  <tbody>
                    {channels.map((c, i) => (
                      <tr key={c.channel}>
                        <td style={{ fontWeight: 600 }}>
                          <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 5, background: color(i), marginRight: 8 }} />
                          {c.channel}
                        </td>
                        <td>{c.bookings}</td>
                        <td style={{ textAlign: "right" }}>{money(Number(c.revenue))}</td>
                        <td style={{ textAlign: "right" }} className="muted">{`${Math.round(Number(c.share) * 100)}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
        <div className="card cm-card cm-feed">
          <div className="cm-card-title">Live feed events</div>
          {feed.length === 0 ? (
            <div className="muted" style={{ padding: "12px 0" }}>Nothing yet. New, changed and cancelled channel bookings, requests, messages and reviews show here.</div>
          ) : (
            <div id="cm-live-feed">
              {feed.map((e) => (
                <div key={e.id} className="row" style={{ gap: 10, padding: "9px 0", borderBottom: "1px solid var(--border)", alignItems: "flex-start" }}>
                  <Icon name={FEED_ICON[e.kind] ?? "bolt"} size={20} color={e.kind === "cancelled_booking" ? "var(--danger)" : "var(--forest)"} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{e.title}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>{[e.channel, e.property, e.detail].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{ago(e.at)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Channels ────────────────────────────────────────────────────────────────
function Channels({ api, property, canWrite, onChanged }: { api: ApiClient; property: Json; canWrite: boolean; onChanged: () => void }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get(`${BASE}/channels?property_id=${property.id}`), [api, property.id]);
  const [busy, setBusy] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>(null);

  const openConnect = async (key: string) => {
    setBusy(`connect:${key}`);
    try {
      const r = await api.post(`${BASE}/connect-session`, { property_id: Number(property.id), screen: "channels" });
      setFrame(String(r.url));
      if (r.synced) onChanged();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const toggle = async (c: Json) => {
    if (c.active) {
      const ok = await app.confirm({ title: `Pause ${c.name}?`, message: "This channel stops receiving prices and availability, and guests can't book it until you resume.", confirm: "Pause", danger: true });
      if (!ok) return;
    }
    setBusy(String(c.id));
    try {
      await api.post(`${BASE}/channels/${c.id}/${c.active ? "deactivate" : "activate"}`, {});
      app.snack(c.active ? `${c.name} paused` : `${c.name} is live`);
      load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  if (!data.configured) return <NotConfigured />;

  if (frame)
    return (
      <div className="col" style={{ gap: 10, height: "100%" }}>
        <div className="row" style={{ gap: 8 }}>
          <Button
            kind="outline"
            icon="arrow_back"
            small
            onClick={() => {
              setFrame(null);
              load();
              onChanged();
            }}
          >
            Done
          </Button>
          <span className="muted" style={{ fontSize: 13.5 }}>{`Connecting ${property.title}. Sign in to the channel, then match each of your rooms.`}</span>
        </div>
        <iframe className="cm-frame" src={frame} title="Connect a channel" />
      </div>
    );

  const channels = (data.channels as Json[]) ?? [];
  const offered = (data.offered as Json[]) ?? [];
  const connectedCodes = new Set(channels.map((c) => c.code));
  const draft = property.status !== "activated";

  return (
    <div className="col" style={{ gap: 16 }}>
      {draft ? (
        <div className="cm-banner">
          <Icon name="info" color="var(--warning-ink)" />
          <div>Publish this property first. Channels can only sell published properties.</div>
        </div>
      ) : null}
      <div className="cm-grid">
        {channels.map((c) => (
          <div key={c.id} className="card cm-channel">
            <div className="row" style={{ gap: 10 }}>
              <ChannelMark code={c.code} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>{c.name}</div>
                <div className="muted ellipsis" style={{ fontSize: 12.5 }}>{c.title && c.title !== c.name ? c.title : `Updated ${ago(c.updated_at)}`}</div>
              </div>
              <Pill tone={c.active ? "ok" : "idle"}>{c.active ? "Live" : "Paused"}</Pill>
            </div>
            <div className="cm-channel-props" id={`cm-channel-props-${c.id}`}>
              <div className="muted" style={{ fontSize: 11.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4 }}>{`Connected properties (${(c.properties as Json[] | undefined)?.length ?? 0})`}</div>
              {((c.properties as Json[] | undefined) ?? []).map((p) => (
                <div key={p.id} className="row" style={{ gap: 6, fontSize: 13.5 }}>
                  <Icon name="check_circle" size={16} fill color={c.active ? "var(--success)" : "var(--muted)"} />
                  <span className="grow ellipsis" style={{ fontWeight: p.id === property.id ? 700 : 500 }}>{p.title}</span>
                  {p.id === property.id ? <span className="muted" style={{ fontSize: 12 }}>This property</span> : null}
                </div>
              ))}
              <div style={{ fontSize: 12.5, color: c.active ? "var(--success)" : "var(--muted)", fontWeight: 600 }}>{c.active ? `${c.name} is connected and selling` : `${c.name} is connected but paused`}</div>
            </div>
            <div className="row" style={{ gap: 4, marginTop: 10 }}>
              {canWrite ? (
                <Button kind="text" small disabled={busy != null || draft} onClick={() => toggle(c)}>
                  {c.active ? "Pause" : "Resume"}
                </Button>
              ) : null}
              {canWrite ? (
                <Button kind="text" small disabled={busy != null || draft} busy={busy === `connect:${c.id}`} onClick={() => openConnect(String(c.id))}>
                  Settings
                </Button>
              ) : null}
            </div>
          </div>
        ))}
        {offered
          .filter((o) => !connectedCodes.has(o.code))
          .map((o) => (
            <div key={o.code} className="card cm-channel cm-channel-new">
              <div className="row" style={{ gap: 10 }}>
                <ChannelMark code={o.code} />
                <div className="grow" style={{ fontWeight: 700 }}>{o.name}</div>
                <Pill tone="idle">Not connected</Pill>
              </div>
              {canWrite ? (
                <Button kind="outline" small icon="add_link" disabled={busy != null || draft} busy={busy === `connect:${o.code}`} onClick={() => openConnect(String(o.code))} style={{ marginTop: 10, alignSelf: "flex-start" }}>
                  Connect
                </Button>
              ) : null}
            </div>
          ))}
      </div>
      <div className="muted" style={{ fontSize: 13 }}>
        After you connect a channel, its bookings import into Reservations and every price, block and booking in Bleiben updates it within a minute.
      </div>
    </div>
  );
}

const MARKS: Record<string, [string, string]> = {
  ABB: ["#FF5A5F", "A"],
  BDC: ["#003580", "B."],
  EXP: ["#FFC72C", "E"],
  AGO: ["#5C2D91", "a"],
  VRB: ["#1C4695", "V"],
  GHA: ["#4285F4", "G"],
};
function ChannelMark({ code }: { code: string }) {
  const [bg, letter] = MARKS[code] ?? ["var(--forest)", String(code ?? "?").slice(0, 1)];
  return (
    <span className="cm-mark" style={{ background: bg, color: code === "EXP" ? "#1a1a1a" : "#fff" }}>
      {letter}
    </span>
  );
}

// ── Mapping ─────────────────────────────────────────────────────────────────
function Mapping({ api, property, canWrite, onConnect }: { api: ApiClient; property: Json; canWrite: boolean; onConnect: () => void }) {
  const { data, error, load } = useLoad(() => api.get(`${BASE}/mapping?property_id=${property.id}`), [api, property.id]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  if (!data.configured) return <NotConfigured />;
  const channels = (data.channels as Json[]) ?? [];
  const rooms = (data.rooms as Json[]) ?? [];
  if (!data.property.connected)
    return <Empty icon="account_tree" title="Not on any channel yet" subtitle="Connect a channel first. Your rooms appear here so you can check each one is matched." action={canWrite ? <Button onClick={onConnect}>Go to Channels</Button> : undefined} />;
  const unmapped = rooms.reduce((n, r) => n + ((r.channels as Json[]) ?? []).filter((c) => !c.mapped).length, 0);
  return (
    <div className="col" style={{ gap: 12 }}>
      {data.channels_error ? <div className="cm-banner">{`Couldn't load channels: ${data.channels_error}`}</div> : null}
      {unmapped > 0 ? (
        <div className="cm-banner">
          <Icon name="link_off" color="var(--warning-ink)" />
          <div>{`${unmapped} room ${unmapped === 1 ? "match is" : "matches are"} missing. Bookings for unmatched rooms wait until you match them in the channel's settings.`}</div>
        </div>
      ) : null}
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="cm-table">
          <thead>
            <tr>
              <th>Room</th>
              <th>Units</th>
              <th>Sent to channels</th>
              {channels.map((c) => (
                <th key={c.id}>{c.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => (
              <tr key={r.id}>
                <td style={{ fontWeight: 600 }}>{r.name}</td>
                <td>{r.units}</td>
                <td>{r.synced ? <Pill tone="ok">{`Yes · ${ago(r.synced_at)}`}</Pill> : <Pill tone="warn">Not yet</Pill>}</td>
                {((r.channels as Json[]) ?? []).map((c) => (
                  <td key={c.channel_id}>{c.mapped ? <Pill tone="ok">Matched</Pill> : <Pill tone="bad">Not matched</Pill>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {channels.length === 0 ? <div className="muted" style={{ padding: 14 }}>No channels connected to this property yet.</div> : null}
      </div>
      {canWrite && channels.length > 0 ? (
        <div>
          <Button kind="outline" small icon="edit" onClick={onConnect}>
            Fix matches in channel settings
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const nightsText = (n: number) => `${n} night${n === 1 ? "" : "s"}`;

// ── Rooms & rates ───────────────────────────────────────────────────────────
// ── Analytics ───────────────────────────────────────────────────────────────
const RANGES: { key: string; label: string; range: () => [string, string] }[] = [
  { key: "30", label: "Last 30 days", range: () => [ymd(addDays(new Date(), -29)), ymd(addDays(new Date(), 1))] },
  { key: "90", label: "Last 90 days", range: () => [ymd(addDays(new Date(), -89)), ymd(addDays(new Date(), 1))] },
  { key: "365", label: "Last 12 months", range: () => [ymd(addDays(new Date(), -364)), ymd(addDays(new Date(), 1))] },
  { key: "next90", label: "Next 90 days (on the books)", range: () => [ymd(new Date()), ymd(addDays(new Date(), 90))] },
];
const CH_COLORS = ["#2b37ee", "#e88a5a", "#5b4cf5", "#e0559f", "#4a9fd9", "#2f9e6b", "#b98ad8", "#8a8790"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pct = (n: unknown) => `${Math.round(Number(n) * 100)}%`;

function Analytics({ api, properties }: { api: ApiClient; properties: Json[] }) {
  const [rangeKey, setRangeKey] = useState("90");
  const [pid, setPid] = useState(0);
  const [from, to] = RANGES.find((r) => r.key === rangeKey)!.range();
  const { data, error, load } = useLoad(
    () => api.get(`${BASE}/analytics?from=${from}&to=${to}${pid ? `&property_id=${pid}` : ""}`),
    [api, from, to, pid],
  );
  const filters = (
    <div className="row" style={{ gap: 10, flexWrap: "wrap", marginBottom: 12, paddingTop: 8, alignItems: "flex-end" }}>
      <div style={{ width: 230 }}>
        <SelectField label="Period" value={rangeKey} options={RANGES.map((r) => ({ value: r.key, label: r.label }))} onChange={setRangeKey} />
      </div>
      <div style={{ width: 260 }}>
        <SelectField
          label="Property"
          value={pid}
          options={[{ value: 0, label: "All properties" }, ...properties.map((p) => ({ value: Number(p.id), label: String(p.title) }))]}
          onChange={setPid}
        />
      </div>
      <div className="grow" />
      {data && (data.channels as Json[]).length ? (
        <Button small kind="outline" icon="download" onClick={() => exportCsv(data)}>
          Export CSV
        </Button>
      ) : null}
    </div>
  );
  if (error)
    return (
      <>
        {filters}
        <ErrorBox message={error} onRetry={load} />
      </>
    );
  if (!data)
    return (
      <>
        {filters}
        <Loading />
      </>
    );
  const t = data.totals as Json;
  const channels = data.channels as Json[];
  const months = data.months as Json[];
  const color = (name: string) => CH_COLORS[Math.max(0, channels.findIndex((c) => c.channel === name)) % CH_COLORS.length];
  const maxMonth = Math.max(1, ...months.map((m) => Number(m.revenue)));
  return (
    <div id="cm-analytics">
      {filters}
      <div className="cm-stats">
        <Stat label="Revenue" value={money(Number(t.revenue))} icon="payments" />
        <Stat label="After commission" value={money(Number(t.net))} icon="account_balance_wallet" />
        <Stat label="Occupancy" value={pct(t.occupancy)} icon="hotel" />
        <Stat label="Average nightly rate" value={money(Number(t.adr))} icon="sell" />
        <Stat label="Cancellations" value={`${t.cancelled} of ${t.bookings}`} icon="event_busy" tone={Number(t.cancellation_rate) > 0.2 ? "warn" : undefined} />
      </div>
      {channels.length === 0 ? (
        <Empty icon="insights" title="No stays in this period" subtitle="Bookings from your channels and direct bookings show here once guests stay." />
      ) : (
        <>
          <div className="card cm-card" style={{ overflowX: "auto" }}>
            <div className="cm-card-title">By channel</div>
            <table className="cm-table" id="cm-analytics-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Bookings</th>
                  <th>Cancelled</th>
                  <th>Nights</th>
                  <th style={{ textAlign: "right" }}>Revenue</th>
                  <th style={{ textAlign: "right" }}>Commission</th>
                  <th style={{ textAlign: "right" }}>After commission</th>
                  <th style={{ textAlign: "right" }}>Avg nightly</th>
                  <th>Booked ahead</th>
                  <th>Avg stay</th>
                  <th>Share</th>
                </tr>
              </thead>
              <tbody>
                {channels.map((c) => (
                  <tr key={c.channel}>
                    <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                      <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: color(c.channel), marginRight: 8 }} />
                      {c.channel}
                    </td>
                    <td>{c.bookings}</td>
                    <td>{c.cancelled ? `${c.cancelled} (${pct(c.cancellation_rate)})` : "0"}</td>
                    <td>{c.nights}</td>
                    <td style={{ textAlign: "right" }}>{money(Number(c.revenue))}</td>
                    <td style={{ textAlign: "right" }}>{Number(c.commission) ? money(Number(c.commission)) : "—"}</td>
                    <td style={{ textAlign: "right", fontWeight: 600 }}>{money(Number(c.net))}</td>
                    <td style={{ textAlign: "right" }}>{money(Number(c.adr))}</td>
                    <td>{`${Math.round(Number(c.avg_lead_days))} days`}</td>
                    <td>{`${Number(c.avg_stay_nights).toFixed(1)} nights`}</td>
                    <td>{pct(c.revenue_share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
              Revenue and nights count stays inside the period. Commission is what the channel reports; direct bookings have none.
            </div>
          </div>
          {months.length > 1 ? (
            <div className="card cm-card" style={{ marginTop: 12 }}>
              <div className="cm-card-title">Revenue by month</div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 180, padding: "8px 0" }}>
                {months.map((m) => (
                  <div
                    key={m.month}
                    style={{ flex: 1, minWidth: 28, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, height: "100%" }}
                    title={`${m.month}: ${money(Number(m.revenue))}`}
                  >
                    <div style={{ flex: 1, width: "100%", display: "flex", flexDirection: "column-reverse" }}>
                      {Object.entries(m.by_channel as Record<string, number>).map(([ch, v]) => (
                        <div key={ch} style={{ height: `${(v / maxMonth) * 100}%`, background: color(ch), borderRadius: 2 }} />
                      ))}
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>{MONTHS[Number(String(m.month).slice(5, 7)) - 1]}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function exportCsv(data: Json) {
  const head = ["Channel", "Bookings", "Cancelled", "Cancellation rate", "Nights", "Revenue", "Commission", "After commission", "Avg nightly rate", "Avg days booked ahead", "Avg stay (nights)", "Revenue share"];
  const rows: unknown[][] = (data.channels as Json[]).map((c) => [c.channel, c.bookings, c.cancelled, c.cancellation_rate, c.nights, c.revenue, c.commission, c.net, c.adr, c.avg_lead_days, c.avg_stay_nights, c.revenue_share]);
  const t = data.totals as Json;
  rows.push(["Total", t.bookings, t.cancelled, t.cancellation_rate, t.nights, t.revenue, t.commission, t.net, t.adr, "", "", 1]);
  const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  downloadText(`bleiben-channel-analytics-${data.from}-to-${data.to}.csv`, csv);
}



function Stat({ label, value, icon, tone, onClick }: { label: string; value: string; icon: string; tone?: "ok" | "warn" | "bad"; onClick?: () => void }) {
  return (
    <button className={`card cm-stat${onClick ? " clickable" : ""}`} onClick={onClick} disabled={!onClick}>
      <div className="row" style={{ gap: 8, color: "var(--muted)", fontSize: 13 }}>
        <Icon name={icon} size={18} />
        {label}
      </div>
      <div className={`cm-stat-value ${tone ?? ""}`}>{value}</div>
    </button>
  );
}

// ── Channel check: do channels hold what Bleiben holds? ─────────────────────
function ChannelCheck({ api, property, canWrite }: { api: ApiClient; property: Json; canWrite: boolean }) {
  const app = useApp();
  const [busy, setBusy] = useState<"run" | "fix" | null>(null);
  const [open, setOpen] = useState(false);
  const { data, load } = useLoad(() => api.get(`${BASE}/reconcile?property_id=${property.id}`), [api, property.id]);
  if (!data || !data.configured || !data.connected) return null;
  const r = data.result as Json | null;
  const run = async () => {
    setBusy("run");
    try {
      const res = await api.post(`${BASE}/reconcile`, { property_id: property.id });
      app.snack(res.result.error ? "Couldn't reach your channels" : res.result.total ? `Channels differ on ${nightsText(res.result.total)}` : "Channels match Bleiben");
      load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const fix = async () => {
    setBusy("fix");
    try {
      await api.post(`${BASE}/reconcile/fix`, { property_id: property.id });
      app.snack("Bleiben's values sent again");
      load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const fixed = r?.fixed_at && r.fixed_at > r.checked_at;
  const tone = !r ? "idle" : r.error ? "bad" : r.total && !fixed ? "warn" : "ok";
  const text = !r
    ? "Not checked yet. It runs every night."
    : r.error
      ? `Last check failed: ${r.error}`
      : r.total === 0
        ? `Channels match Bleiben for the next 12 months · checked ${ago(r.checked_at)}`
        : fixed
          ? `${nightsText(r.total)} were different; Bleiben's values were sent again ${ago(r.fixed_at)}`
          : `Channels differ on ${nightsText(r.total)} · checked ${ago(r.checked_at)}`;
  return (
    <div className={`card cm-check ${tone}`}>
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <Icon name={tone === "ok" ? "verified" : tone === "idle" ? "fact_check" : "report"} color={tone === "ok" ? "var(--forest)" : tone === "bad" ? "var(--danger)" : "var(--warning-ink)"} />
        <div className="grow" style={{ minWidth: 200 }}>
          <div style={{ fontWeight: 700 }}>Channel check</div>
          <div className="muted" style={{ fontSize: 13.5 }}>{text}</div>
        </div>
        {r?.total && !fixed ? (
          <Button small kind="text" onClick={() => setOpen((o) => !o)}>
            {open ? "Hide" : "Details"}
          </Button>
        ) : null}
        {canWrite && r?.total && !fixed ? (
          <Button small id="check-fix" busy={busy === "fix"} disabled={busy != null} onClick={fix}>
            Send Bleiben&apos;s values
          </Button>
        ) : null}
        {canWrite ? (
          <Button small kind="outline" icon="fact_check" id="check-run" busy={busy === "run"} disabled={busy != null} onClick={run}>
            Check now
          </Button>
        ) : null}
      </div>
      {open && r?.total ? (
        <table className="cm-table" style={{ marginTop: 10 }}>
          <thead>
            <tr>
              <th>Room</th>
              <th>Nights</th>
              <th>What differs</th>
              <th>Examples</th>
            </tr>
          </thead>
          <tbody>
            {(r.rooms as Json[])
              .filter((x) => x.mismatched_nights > 0)
              .map((x) => (
                <tr key={x.room_id}>
                  <td>{x.name}</td>
                  <td>{`${x.mismatched_nights} (${prettyDate(x.from)} → ${prettyDate(x.to)})`}</td>
                  <td>{(x.fields as string[]).join(", ")}</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>
                    {(x.examples as Json[])
                      .slice(0, 3)
                      .map((e) => `${prettyDate(e.date)} ${e.label.toLowerCase()}: Bleiben ${fmtVal(e.field, e.ours)}, channel ${fmtVal(e.field, e.theirs)}`)
                      .join(" · ")}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

function fmtVal(field: string, v: unknown) {
  if (v == null) return "—";
  if (field === "rate") return money(Number(v));
  if (typeof v === "boolean") return v ? "yes" : "no";
  return String(v);
}

// ── Inventory: Channex-style grid, one row per restriction code ─────────────
type InvCode = "AVL" | "AVO" | "CTA" | "CTD" | "MAL" | "MXS" | "MSA" | "MST" | "RATE" | "SS";
const INV_ROWS: { code: InvCode; label: string; room?: boolean; show: (c: Json) => { text: string; hot?: boolean } }[] = [
  { code: "AVL", label: "Availability", room: true, show: (c) => ({ text: String(c.blocked ? 0 : c.available), hot: c.available === 0 || Boolean(c.blocked) }) },
  { code: "AVO", label: "Availability offset", room: true, show: (c) => ({ text: String(c.availability_offset ?? 0), hot: c.availability_offset > 0 }) },
  { code: "MAL", label: "Max availability", room: true, show: (c) => ({ text: c.max_availability == null ? "" : String(c.max_availability), hot: c.max_availability != null }) },
  { code: "CTA", label: "Closed to arrival", show: (c) => ({ text: c.closed_to_arrival ? "✕" : "", hot: Boolean(c.closed_to_arrival) }) },
  { code: "CTD", label: "Closed to departure", show: (c) => ({ text: c.closed_to_departure ? "✕" : "", hot: Boolean(c.closed_to_departure) }) },
  { code: "MXS", label: "Max stay", show: (c) => ({ text: c.max_stay > 0 ? String(c.max_stay) : "", hot: c.max_stay > 0 }) },
  { code: "MSA", label: "Min stay arrival", show: (c) => ({ text: String(c.min_stay_arrival ?? c.min_stay ?? 1), hot: (c.min_stay_arrival ?? c.min_stay) > 1 }) },
  { code: "MST", label: "Min stay through", show: (c) => ({ text: String(c.min_stay_through ?? c.min_stay ?? 1), hot: (c.min_stay_through ?? c.min_stay) > 1 }) },
  { code: "RATE", label: "Rate", show: (c) => ({ text: money(c.price) }) },
  { code: "SS", label: "Stop sell", show: (c) => ({ text: c.stop_sell ? "✕" : "", hot: Boolean(c.stop_sell) }) },
];
const INV_ALL = INV_ROWS.map((r) => r.code);
const INV_PRESETS: { key: string; label: string; codes: InvCode[] }[] = [
  { key: "all", label: "All restrictions", codes: INV_ALL },
  { key: "avl", label: "Only availability", codes: ["AVL"] },
  { key: "rate_avl", label: "Rate and availability", codes: ["AVL", "RATE"] },
];
/** What the Value Override dialog can change, and the Calendar field it writes. */
const OVERRIDES: { code: InvCode; label: string; kind: "open" | "money" | "nights" | "nights0" | "flag"; field?: string }[] = [
  { code: "AVL", label: "Availability", kind: "open" },
  { code: "RATE", label: "Rate", kind: "money" },
  { code: "MSA", label: "Min Stay Arrival", kind: "nights", field: "min_stay" },
  { code: "MST", label: "Min Stay Through", kind: "nights", field: "min_stay_through" },
  { code: "MXS", label: "Max Stay", kind: "nights0", field: "max_stay" },
  { code: "CTA", label: "Closed To Arrival", kind: "flag", field: "closed_to_arrival" },
  { code: "CTD", label: "Closed To Departure", kind: "flag", field: "closed_to_departure" },
  { code: "SS", label: "Stop Sell", kind: "flag", field: "stop_sell" },
];

/** A Channex-style filter pill with checkboxes; `null` = everything. */
function FilterMenu({ id, label, options, value, onChange }: { id: string; label: string; options: { value: string; label: string; sub?: string }[]; value: string[] | null; onChange: (v: string[] | null) => void }) {
  const on = (v: string) => value == null || value.includes(v);
  const toggle = (v: string) => {
    const cur = value ?? options.map((o) => o.value);
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    onChange(next.length === options.length ? null : next);
  };
  const count = value == null ? options.length : value.length;
  return (
    <details className="cm-filter" id={id}>
      <summary>{value == null ? `All ${label.toLowerCase()}` : `${count} ${label.toLowerCase()}`} ▾</summary>
      <div className="cm-filter-menu">
        <button className={value == null ? "on" : ""} onClick={() => onChange(null)}>
          {`All ${label.toLowerCase()}`}
        </button>
        <div className="cm-filter-sep" />
        {options.length === 0 ? <div className="muted" style={{ padding: "6px 10px", fontSize: 13 }}>{`No ${label.toLowerCase()}`}</div> : null}
        {options.map((o) => (
          <label key={o.value}>
            <input type="checkbox" checked={on(o.value)} onChange={() => toggle(o.value)} />
            <span>{o.label}</span>
            {o.sub ? <span className="muted" style={{ fontSize: 12 }}>{o.sub}</span> : null}
          </label>
        ))}
      </div>
    </details>
  );
}

const dateInput: React.CSSProperties = { width: "100%", padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 8, fontSize: 14, background: "#fff" };

/** Channex's "Value Override": room, rate plan, dates, restriction and its value. */
function ValueOverrideDialog({ rooms, start, currency, today, close }: { rooms: Json[]; start: { roomId: number; code: InvCode; date: string; cell: Json }; currency: string; today: string; close: (v?: Json) => void }) {
  const [roomId, setRoomId] = useState(String(start.roomId));
  const [from, setFrom] = useState(start.date);
  const [to, setTo] = useState(start.date);
  const [code, setCode] = useState<InvCode>(OVERRIDES.some((o) => o.code === start.code) ? start.code : "RATE");
  const initial = (c: InvCode, cell: Json): string => {
    if (c === "AVL") return cell.blocked ? "closed" : "open";
    if (c === "RATE") return String(cell.price ?? "");
    if (c === "MSA") return String(cell.min_stay_arrival ?? cell.min_stay ?? 1);
    if (c === "MST") return String(cell.min_stay_through ?? cell.min_stay ?? 1);
    if (c === "MXS") return String(cell.max_stay ?? 0);
    if (c === "CTA") return cell.closed_to_arrival ? "yes" : "no";
    if (c === "CTD") return cell.closed_to_departure ? "yes" : "no";
    return cell.stop_sell ? "yes" : "no";
  };
  const [value, setValue] = useState(() => initial(code, start.cell));
  const [err, setErr] = useState<string | null>(null);
  const room = rooms.find((r) => String(r.id) === roomId);
  const main = (room?.plans as Json[] | undefined)?.find((p) => p.is_primary);
  const o = OVERRIDES.find((x) => x.code === code)!;
  const changeCode = (c: InvCode) => {
    setCode(c);
    const cell = (room?.cells as Json[] | undefined)?.find((x) => x.date === from) ?? {};
    setValue(initial(c, cell));
  };
  const ok = () => {
    if (!from || !to) return setErr("Pick the dates");
    if (from < today) return setErr("Pick dates from today on");
    if (to < from) return setErr("The end date is before the start date");
    const n = Number(value);
    if (o.kind === "money" && !(n > 0)) return setErr("Enter a rate above 0");
    if (o.kind === "nights" && !(Number.isInteger(n) && n >= 1 && n <= 365)) return setErr("Enter 1 to 365 nights");
    if (o.kind === "nights0" && !(value !== "" && Number.isInteger(n) && n >= 0 && n <= 365)) return setErr("Enter 0 to 365 nights (0 = no limit)");
    close({ room_id: Number(roomId), from, to, code, value });
  };
  return (
    <>
      <div className="dialog-title" style={{ fontWeight: 700 }}>
        Value Override
      </div>
      <div className="dialog-body col" style={{ gap: 14 }} id="cm-override">
        <SelectField label="Room Type" value={roomId} options={rooms.map((r) => ({ value: String(r.id), label: r.name }))} onChange={setRoomId} />
        <SelectField label="Rate Plan" value="main" disabled options={[{ value: "main", label: code === "AVL" ? "All rate plans (availability is per room)" : main?.title ?? "Main plan" }]} onChange={() => {}} />
        <div className="row" style={{ gap: 10 }}>
          <label className="grow col" style={{ gap: 4, fontSize: 12.5 }}>
            <span className="muted">From</span>
            <input type="date" id="cm-override-from" value={from} min={today} onChange={(e) => setFrom(e.target.value)} style={dateInput} />
          </label>
          <label className="grow col" style={{ gap: 4, fontSize: 12.5 }}>
            <span className="muted">To</span>
            <input type="date" id="cm-override-to" value={to} min={from || today} onChange={(e) => setTo(e.target.value)} style={dateInput} />
          </label>
        </div>
        <SelectField label="Restriction" value={code} options={OVERRIDES.map((x) => ({ value: x.code, label: x.label }))} onChange={(v) => changeCode(v as InvCode)} />
        {o.kind === "open" ? (
          <SelectField label="Value" value={value} options={[{ value: "open", label: "Open — sell the free units" }, { value: "closed", label: "Closed — 0 available" }]} onChange={setValue} />
        ) : o.kind === "flag" ? (
          <label className="row" style={{ gap: 8, cursor: "pointer" }}>
            <input type="checkbox" id="cm-override-flag" checked={value === "yes"} onChange={(e) => setValue(e.target.checked ? "yes" : "no")} />
            {o.label}
          </label>
        ) : (
          <TextField
            id="cm-override-value"
            label="Value"
            value={value}
            onChange={(v) => setValue(o.kind === "money" ? v.replace(/[^\d.]/g, "") : v.replace(/\D/g, ""))}
            suffix={<span className="muted">{o.kind === "money" ? currency : "nights"}</span>}
            helper={o.kind === "nights0" ? "0 = no limit" : undefined}
          />
        )}
        <div className="muted" style={{ fontSize: 12.5 }}>Derived rate plans follow the main plan. Changes reach your channels within a minute.</div>
        {err ? <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div> : null}
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button id="cm-override-ok" onClick={ok}>
          OK
        </Button>
      </div>
    </>
  );
}

function Inventory({ api, property, canWrite }: { api: ApiClient; property: Json; canWrite: boolean }) {
  const app = useApp();
  const today = ymd(new Date());
  const [from, setFrom] = useState(today);
  const [codes, setCodes] = useState<InvCode[]>(INV_ALL);
  const [roomIds, setRoomIds] = useState<string[] | null>(null);
  const [planIds, setPlanIds] = useState<string[] | null>(null);
  const [channelIds, setChannelIds] = useState<string[] | null>(null);
  const days = 14;
  const { data, error, load } = useLoad(() => api.get(`${BASE}/inventory?property_id=${property.id}&from=${from}&days=${days}`), [api, property.id, from]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  if (!data.configured) return <NotConfigured />;
  const rooms = (data.rooms as Json[]) ?? [];
  const channels = (data.channels as Json[]) ?? [];
  const dates: string[] = rooms[0] ? (rooms[0].cells as Json[]).map((c) => c.date) : [];
  const shift = (n: number) => {
    const next = ymd(addDays(parseYmd(from), n));
    setFrom(next < today ? today : next);
  };
  const preset = INV_PRESETS.find((p) => p.codes.length === codes.length && p.codes.every((c) => codes.includes(c)));
  const roomRows = INV_ROWS.filter((r) => r.room && codes.includes(r.code));
  const planRows = INV_ROWS.filter((r) => !r.room && codes.includes(r.code));
  const toggle = (c: InvCode) => setCodes((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : INV_ALL.filter((x) => x === c || cur.includes(x))));
  const shownRooms = rooms.filter((r) => roomIds == null || roomIds.includes(String(r.id)));
  const plansOf = (r: Json) =>
    ((r.plans as Json[]) ?? []).filter((p) => (planIds == null || planIds.includes(String(p.id))) && (channelIds == null || (p.channel_ids as string[]).some((c) => channelIds.includes(c))));
  const editable = (code: InvCode) => canWrite && OVERRIDES.some((o) => o.code === code);

  const override = async (roomId: number, code: InvCode, cell: Json) => {
    const v = await app.openDialog<Json>((close) => <ValueOverrideDialog rooms={rooms} start={{ roomId, code, date: cell.date, cell }} currency={data.property.currency} today={today} close={close} />, { width: 460 });
    if (!v) return;
    const o = OVERRIDES.find((x) => x.code === v.code)!;
    const base = { room_ids: [v.room_id], from: v.from, to: v.to };
    try {
      if (o.kind === "open") await api.post(v.value === "closed" ? "/api/calendar/blocks" : "/api/calendar/unblock", { ...base, reason: "Closed in Inventory" });
      else if (o.kind === "money") await api.put("/api/calendar/rates", { ...base, price: Number(v.value) });
      else if (o.kind === "flag") await api.put("/api/calendar/rules", { ...base, [o.field!]: v.value === "yes" });
      else await api.put("/api/calendar/rules", { ...base, [o.field!]: o.kind === "nights0" && Number(v.value) === 0 ? null : Number(v.value) });
      app.snack(`${o.label} updated · ${v.from === v.to ? prettyDate(v.from) : `${prettyDate(v.from)} – ${prettyDate(v.to)}`}`);
      load();
    } catch (e) {
      app.snack(errorText(e));
    }
  };
  const cellTd = (row: (typeof INV_ROWS)[number], c: Json, onClick?: () => void, title?: string) => {
    const v = row.show(c);
    const cls = v.hot ? (row.code === "AVL" || row.code === "SS" ? "closed" : "ruled") : row.code === "RATE" ? "" : "muted";
    return (
      <td key={c.date} className={`${cls}${onClick ? " cm-inv-edit" : ""}`} onClick={onClick} title={title}>
        {v.text}
      </td>
    );
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <ChannelCheck api={api} property={property} canWrite={canWrite} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <IconButton icon="chevron_left" title="Earlier" onClick={() => shift(-days)} disabled={from <= today} />
        <div style={{ fontWeight: 600 }}>{dates.length ? `${prettyDate(dates[0])} – ${prettyDate(dates[dates.length - 1])}` : ""}</div>
        <IconButton icon="chevron_right" title="Later" onClick={() => shift(days)} />
        {from !== today ? (
          <Button small kind="text" onClick={() => setFrom(today)}>
            Today
          </Button>
        ) : null}
        <div className="grow" />
        {!data.property.connected ? <Pill tone="idle">Not on any channel yet</Pill> : null}
        <details className="cm-filter" id="cm-inv-filter">
          <summary>{preset ? preset.label : `${codes.length} restrictions`} ▾</summary>
          <div className="cm-filter-menu">
            {INV_PRESETS.map((p) => (
              <button key={p.key} className={preset?.key === p.key ? "on" : ""} onClick={() => setCodes(p.codes)}>
                {p.label}
              </button>
            ))}
            <div className="cm-filter-sep" />
            {INV_ROWS.map((r) => (
              <label key={r.code}>
                <input type="checkbox" checked={codes.includes(r.code)} onChange={() => toggle(r.code)} />
                <b>{r.code}</b> <span className="muted">{r.label}</span>
              </label>
            ))}
          </div>
        </details>
        <FilterMenu id="cm-inv-rooms" label="Rooms" value={roomIds} onChange={setRoomIds} options={rooms.map((r) => ({ value: String(r.id), label: r.name }))} />
        <FilterMenu id="cm-inv-rates" label="Rates" value={planIds} onChange={setPlanIds} options={rooms.flatMap((r) => (r.plans as Json[]).map((p) => ({ value: String(p.id), label: p.title, sub: r.name })))} />
        <FilterMenu id="cm-inv-channels" label="Channels" value={channelIds} onChange={setChannelIds} options={channels.map((c) => ({ value: String(c.id), label: c.name, sub: c.active ? undefined : "paused" }))} />
      </div>
      <div className="card" style={{ overflowX: "auto" }}>
        <table className="cm-table cm-inv" id="cm-inv-grid">
          <thead>
            <tr>
              <th className="cm-inv-label">Room / rate</th>
              {dates.map((d) => {
                const dt = parseYmd(d);
                return (
                  <th key={d} className={dt.getDay() === 0 || dt.getDay() === 6 ? "we" : ""}>
                    <div>{dt.toLocaleDateString("en-IN", { weekday: "short" })}</div>
                    <div style={{ fontSize: 13, color: "var(--ink)" }}>{dt.getDate()}</div>
                    <div style={{ fontSize: 10.5 }}>{dt.toLocaleDateString("en-IN", { month: "short" })}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shownRooms.map((r) => (
              <React.Fragment key={r.id}>
                <tr className="cm-inv-room">
                  <td colSpan={dates.length + 1}>{r.name}</td>
                </tr>
                {roomRows.map((row) => (
                  <tr key={row.code}>
                    <td className="cm-inv-label" title={row.label}>
                      <b>{row.code}</b> <span className="muted" style={{ fontSize: 11.5 }}>{row.label}</span>
                    </td>
                    {(r.cells as Json[]).map((c) => cellTd(row, c, editable(row.code) ? () => override(r.id, row.code, c) : undefined))}
                  </tr>
                ))}
                {plansOf(r).map((p) => (
                  <React.Fragment key={p.id}>
                    {planRows.length ? (
                      <tr className="cm-inv-plan">
                        <td colSpan={dates.length + 1}>
                          {p.title}
                          <span className="muted" style={{ fontWeight: 400, marginLeft: 8, fontSize: 12 }}>{[p.meal_label, p.rate_mode === "derived" ? "derived" : null, p.is_primary ? null : "set in Rooms & rates"].filter(Boolean).join(" · ")}</span>
                        </td>
                      </tr>
                    ) : null}
                    {planRows.map((row) => (
                      <tr key={row.code}>
                        <td className="cm-inv-label" title={row.label}>
                          <b>{row.code}</b> <span className="muted" style={{ fontSize: 11.5 }}>{row.label}</span>
                        </td>
                        {(p.cells as Json[]).map((c, i) =>
                          cellTd(
                            row,
                            c,
                            p.is_primary && editable(row.code) ? () => override(r.id, row.code, (r.cells as Json[])[i]) : undefined,
                            p.is_primary ? undefined : p.rate_mode === "derived" ? "Follows its parent plan. Change it in Rooms & rates." : "Change this plan in Rooms & rates.",
                          ),
                        )}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div className="muted" style={{ fontSize: 13 }}>{canWrite ? "Exactly what your channels receive for each night. Click a value to change it; updates reach every channel within a minute." : "Exactly what your channels receive for each night."}</div>
    </div>
  );
}

// ── Bookings: requests waiting for an answer + channel bookings ─────────────
const REQUEST_LABEL: Record<string, string> = {
  reservation_request: "Booking request",
  inquiry: "Inquiry",
  alteration_request: "Change request",
};
const DECLINE_REASONS: { value: string; label: string }[] = [
  { value: "dates_not_available", label: "Dates aren't available" },
  { value: "not_a_good_fit", label: "Not a good fit for the space" },
  { value: "waiting_for_better_reservation", label: "Waiting for a better match" },
  { value: "not_comfortable", label: "Not comfortable with this request" },
  { value: "other", label: "Other" },
];

function stayText(r: Json) {
  if (!r.check_in || !r.check_out) return "";
  const n = Math.round((Date.parse(r.check_out) - Date.parse(r.check_in)) / 86400000);
  return `${prettyDate(r.check_in)} → ${prettyDate(r.check_out)} · ${n} night${n === 1 ? "" : "s"}`;
}

function DeclineDialog({ close }: { close: (v?: Json) => void }) {
  const [reason, setReason] = useState(DECLINE_REASONS[0].value);
  const [message, setMessage] = useState("");
  return (
    <>
      <div className="dialog-title">Decline request</div>
      <div className="dialog-body col" style={{ gap: 12 }}>
        <SelectField label="Reason" value={reason} options={DECLINE_REASONS} onChange={setReason} />
        <TextField id="decline-message" label="Message to the guest" value={message} onChange={setMessage} multiline rows={3} />
        <div className="muted" style={{ fontSize: 12.5 }}>Declining can&apos;t be undone.</div>
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Back
        </Button>
        <Button kind="text" id="decline-send" onClick={() => (message.trim() ? close({ reason, message_to_guest: message.trim() }) : undefined)} disabled={!message.trim()}>
          Decline
        </Button>
      </div>
    </>
  );
}

function OfferDialog({ suggested, close }: { suggested: number | null; close: (v?: number) => void }) {
  const [price, setPrice] = useState(suggested ? String(Math.round(suggested)) : "");
  return (
    <>
      <div className="dialog-title">Send a special offer</div>
      <div className="dialog-body col" style={{ gap: 12 }}>
        <TextField id="offer-price" label="Total price for the stay" value={price} onChange={setPrice} inputMode="decimal" />
        <div className="muted" style={{ fontSize: 12.5 }}>The guest can book at this price for these dates.</div>
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Back
        </Button>
        <Button kind="text" id="offer-send" onClick={() => (parseFloat(price) > 0 ? close(parseFloat(price)) : undefined)}>
          Send offer
        </Button>
      </div>
    </>
  );
}

function RequestCard({ r, canWrite, busy, onResolve }: { r: Json; canWrite: boolean; busy: boolean; onResolve: (r: Json, action: string) => void }) {
  return (
    <div className="card cm-request">
      <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
        <ChannelMark code="ABB" />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 700 }}>{r.guest_name}</span>
            <Pill tone={r.kind === "reservation_request" ? "warn" : "idle"}>{REQUEST_LABEL[r.kind] ?? r.kind}</Pill>
          </div>
          <div className="muted" style={{ fontSize: 13.5 }}>
            {[stayText(r), r.guests ? `${r.guests} guest${r.guests === 1 ? "" : "s"}` : "", r.amount ? `${money(r.amount)}${r.currency && r.currency !== "INR" ? ` ${r.currency}` : ""}` : ""].filter(Boolean).join(" · ")}
          </div>
          {r.reply_by ? <div style={{ fontSize: 12.5, color: "var(--warning-ink)", marginTop: 2 }}>{`Reply by ${new Date(r.reply_by).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`}</div> : null}
        </div>
      </div>
      {canWrite ? (
        <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          {r.kind === "inquiry" ? (
            <>
              <Button small disabled={busy} onClick={() => onResolve(r, "preapprove")}>
                Pre-approve
              </Button>
              <Button small kind="outline" disabled={busy} onClick={() => onResolve(r, "special_offer")}>
                Special offer
              </Button>
            </>
          ) : (
            <>
              <Button small disabled={busy} onClick={() => onResolve(r, "accept")}>
                Accept
              </Button>
              <Button small kind="outline" disabled={busy} onClick={() => onResolve(r, "decline")}>
                Decline
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ChannelBookings({ api, property, canWrite }: { api: ApiClient; property: Json; canWrite: boolean }) {
  const app = useApp();
  const [status, setStatus] = useState("upcoming");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const requests = useLoad(() => api.get(`${BASE}/requests?property_id=${property.id}`), [api, property.id]);
  const list = useLoad(() => api.get(`${BASE}/bookings?property_id=${property.id}&status=${status}&q=${encodeURIComponent(q.trim())}`), [api, property.id, status, q]);

  const resolve = async (r: Json, action: string) => {
    let body: Json = { action };
    if (action === "decline") {
      const v = await app.openDialog<Json>((c) => <DeclineDialog close={c} />, { width: 480 });
      if (!v) return;
      body = { ...body, ...v };
    } else if (action === "special_offer") {
      const v = await app.openDialog<number>((c) => <OfferDialog suggested={r.amount} close={c} />, { width: 420 });
      if (!v) return;
      body.total_price = v;
    } else if (action === "accept") {
      const ok = await app.confirm({ title: `Accept ${r.guest_name}'s request?`, message: `${stayText(r)}. The booking is confirmed on the channel and added to Reservations.`, confirm: "Accept" });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await api.post(`${BASE}/requests/${r.id}/resolve`, body);
      app.snack({ accept: "Request accepted", decline: "Request declined", preapprove: "Guest pre-approved", special_offer: "Offer sent" }[action] ?? "Done");
      requests.load();
      list.load();
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const reqData = requests.data;
  const pending = (reqData?.requests as Json[]) ?? [];
  const rows = (list.data?.bookings as Json[]) ?? [];
  return (
    <div className="col" style={{ gap: 16 }}>
      {reqData && reqData.configured === false ? <NotConfigured /> : null}
      {requests.error ? <ErrorBox message={requests.error} onRetry={requests.load} /> : null}
      {pending.length ? (
        <div className="col" style={{ gap: 10 }}>
          <div style={{ fontWeight: 700 }}>{`Waiting for your answer (${pending.length})`}</div>
          <div className="cm-requests">
            {pending.map((r) => (
              <RequestCard key={r.id} r={r} canWrite={canWrite} busy={busy} onResolve={resolve} />
            ))}
          </div>
        </div>
      ) : null}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {[
          ["upcoming", "Upcoming"],
          ["past", "Past"],
          ["cancelled", "Cancelled"],
          ["", "All"],
        ].map(([k, label]) => (
          <Chip key={k} selected={status === k} onClick={() => setStatus(k)}>
            {label}
          </Chip>
        ))}
        <div className="grow" />
        <div style={{ width: 260 }}>
          <TextField dense label="Search guest or code" value={q} onChange={setQ} />
        </div>
      </div>
      {list.error ? (
        <ErrorBox message={list.error} onRetry={list.load} />
      ) : !list.data ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty icon="luggage" title="No channel bookings here" subtitle="Bookings from Airbnb, Booking.com and other channels appear here, with every change they've had." />
      ) : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="cm-table">
            <thead>
              <tr>
                <th>Guest</th>
                <th>Channel</th>
                <th>Stay</th>
                <th>Room</th>
                <th>Total</th>
                <th>Status</th>
                <th>Changes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <React.Fragment key={b.id}>
                  <tr className="cm-click" onClick={() => setOpen(open === b.id ? null : b.id)}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.guest_name || "Guest"}</div>
                      <div className="muted" style={{ fontSize: 12.5 }}>{[b.ota_code, b.code].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td>{b.channel}</td>
                    <td>{`${prettyDate(b.check_in)} → ${prettyDate(b.check_out)}`}</td>
                    <td>{b.room}</td>
                    <td>{money(b.total)}</td>
                    <td>{b.status === "cancelled" ? <Pill tone="bad">Cancelled</Pill> : b.check_out < ymd(new Date()) ? <Pill tone="idle">Stayed</Pill> : <Pill tone="ok">Confirmed</Pill>}</td>
                    <td>
                      <span className="row" style={{ gap: 4 }}>
                        {b.changes}
                        <Icon name={open === b.id ? "expand_less" : "expand_more"} size={18} color="var(--muted)" />
                      </span>
                    </td>
                  </tr>
                  {open === b.id ? (
                    <tr>
                      <td colSpan={7} style={{ background: "var(--canvas)" }}>
                        <div className="cm-history">
                          {((b.history as Json[]) ?? []).map((e, i) => (
                            <div key={i} className="cm-history-item">
                              <span className="cm-history-dot" />
                              <div>
                                <div style={{ fontWeight: 600, textTransform: "capitalize" }}>{`${e.action} · ${e.by}`}</div>
                                <div className="muted" style={{ fontSize: 12.5 }}>{[e.detail, ago(e.at)].filter(Boolean).join(" · ")}</div>
                              </div>
                            </div>
                          ))}
                          {((b.history as Json[]) ?? []).length === 0 ? <div className="muted">No changes recorded.</div> : null}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Sync log ────────────────────────────────────────────────────────────────
const KIND_LABEL: Record<string, string> = { availability: "Availability", restrictions: "Prices", both: "Prices + availability" };
const EVENT_LABEL: Record<string, string> = {
  booking: "Booking update",
  booking_new: "New booking",
  booking_modification: "Booking changed",
  booking_cancellation: "Booking cancelled",
  booking_unmapped_room: "Booking for unmatched room",
  booking_unmapped_rate: "Booking for unmatched rate",
  non_acked_booking: "Booking waiting",
  sync_error: "Channel error",
  sync_warning: "Channel warning",
  rate_error: "Price rejected",
  message: "Guest message",
  ari: "Inventory change",
};

function SyncLog({ api, propertyId, canWrite }: { api: ApiClient; propertyId: number | null; canWrite: boolean }) {
  const app = useApp();
  const { data, error, load } = useLoad(() => api.get(`${BASE}/sync-log${propertyId ? `?property_id=${propertyId}` : ""}`), [api, propertyId]);
  const [view, setView] = useState<"out" | "in">("out");
  const [busy, setBusy] = useState<number | null>(null);
  const retry = async (j: Json) => {
    setBusy(Number(j.id));
    try {
      const r = await api.post(`${BASE}/outbox/${j.id}/retry`, {});
      app.snack(r.job?.status === "sent" ? "Sent" : "Still failing — we'll keep trying");
    } catch (e) {
      app.snack(errorText(e));
    } finally {
      setBusy(null);
      load();
    }
  };
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  const jobs = (data.jobs as Json[]) ?? [];
  const events = (data.events as Json[]) ?? [];
  const feed = data.feed as Json | null;
  const tone = (s: string) => (s === "sent" || s === "processed" ? "ok" : s === "failed" || s === "error" ? "bad" : s === "skipped" ? "idle" : "warn");
  const label: Record<string, string> = { sent: "Sent", pending: "Waiting", sending: "Sending", failed: "Failed", skipped: "Skipped", processed: "Done", received: "Received", error: "Error" };
  return (
    <div className="col" style={{ gap: 12 }}>
      {data.configured ? null : <NotConfigured />}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="cm-seg">
          <button className={view === "out" ? "on" : ""} onClick={() => setView("out")}>{`Sent to channels (${jobs.length})`}</button>
          <button className={view === "in" ? "on" : ""} onClick={() => setView("in")}>{`From channels (${events.length})`}</button>
        </div>
        <span className="grow" />
        <span className="muted" style={{ fontSize: 13 }}>
          {feed ? `Bookings checked ${ago(feed.last_poll_at)}${feed.ok === false ? ` · ${feed.last_error}` : ""}` : "Bookings not checked yet"}
        </span>
        <IconButton icon="refresh" title="Refresh" onClick={load} />
      </div>
      <div className="card" style={{ overflowX: "auto" }}>
        {view === "out" ? (
          jobs.length === 0 ? (
            <div className="muted" style={{ padding: 16 }}>Nothing sent yet. Changes to prices, blocks and bookings show up here.</div>
          ) : (
            <table className="cm-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Property · room</th>
                  <th>What</th>
                  <th>Dates</th>
                  <th>When</th>
                  <th>Task</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <Pill tone={tone(j.status)}>{label[j.status] ?? j.status}</Pill>
                    </td>
                    <td>{`${j.property} · ${j.room}`}</td>
                    <td>{j.full_sync ? "Full sync" : KIND_LABEL[j.kind] ?? j.kind}</td>
                    <td>{String(j.from).slice(0, 4) === String(j.to).slice(0, 4) ? `${prettyDate(j.from)} → ${prettyDate(j.to)}` : `${prettyDate(j.from, true)} → ${prettyDate(j.to, true)}`}</td>
                    <td>
                      <div>{ago(j.sent_at ?? j.updated_at)}</div>
                      {j.last_error && j.status !== "sent" ? <div style={{ color: "var(--danger)", fontSize: 12.5 }}>{`${j.last_error}${j.attempts ? ` · try ${j.attempts}` : ""}`}</div> : null}
                    </td>
                    <td className="cm-task">
                      {(j.task_ids as string[] | undefined)?.map((t) => (
                        <div key={t} title="Channel task ID">
                          {t}
                        </div>
                      ))}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {canWrite && (j.status === "failed" || (j.status === "pending" && j.attempts > 0)) ? (
                        <Button kind="text" small busy={busy === j.id} onClick={() => retry(j)}>
                          Retry
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : events.length === 0 ? (
          <div className="muted" style={{ padding: 16 }}>No messages from channels yet. New bookings, changes and channel errors show up here.</div>
        ) : (
          <table className="cm-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Event</th>
                <th>Received</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td>
                    <Pill tone={tone(e.status)}>{label[e.status] ?? e.status}</Pill>
                  </td>
                  <td>{EVENT_LABEL[e.event] ?? e.event}</td>
                  <td>{ago(e.received_at)}</td>
                  <td className="muted">{e.error ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
