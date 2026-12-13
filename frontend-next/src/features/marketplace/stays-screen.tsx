"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useApp } from "@/components/app-provider";
import { BleibenWordmark } from "@/components/brand";
import { AccountMenu } from "@/components/account-menu";
import { pickDateRange } from "@/components/date-picker";
import { Button, Icon, Loading, PopupMenu, TextField, useWidth } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { addDays, DateRange, parseDate, today, ymd } from "@/lib/dates";
import { filters as inputFilters } from "@/lib/inputRules";
import { money, prettyDate } from "../bookings/api";
import { GuestCount, guestLabel, guestQuery, guestsFromQuery, guestTotal, pickGuests } from "./guests";

const LeafletMap = dynamic(() => import("@/components/leaflet-map"), { ssr: false, loading: () => <div style={{ width: "100%", height: "100%", background: "var(--sage)" }} /> });

const SORTS: Record<string, string> = { recommended: "Top picks", price_asc: "Price: low to high", price_desc: "Price: high to low", newest: "Newest" };

export const FROM_STAYS_KEY = "bleiben_from_stays";

/** "Book your stay": every host's live stays — search, chips, filters, sort, cards and a map with price pins. */
export function StaysScreen({ initialQuery }: { initialQuery: URLSearchParams }) {
  const app = useApp();
  const router = useRouter();
  const width = useWidth();
  const wide = width >= 1100;
  const pad = width >= 900 ? 32 : 14;
  const [where, setWhere] = useState(initialQuery.get("q") ?? "");
  const [city, setCity] = useState(initialQuery.get("city") ?? "");
  const [dates, setDates] = useState<DateRange | null>(() => {
    const a = parseDate(initialQuery.get("checkin"));
    const b = parseDate(initialQuery.get("checkout"));
    return a && b && b > a && a >= today() ? { start: a, end: b } : null;
  });
  const [guests, setGuests] = useState<GuestCount>(() => guestsFromQuery(initialQuery));
  const [type, setType] = useState(initialQuery.get("type") ?? "");
  const [bedrooms, setBedrooms] = useState(parseInt(initialQuery.get("bedrooms") ?? "") || 0);
  const [minPrice, setMinPrice] = useState<number | null>(() => (initialQuery.get("min_price") ? Number(initialQuery.get("min_price")) : null));
  const [maxPrice, setMaxPrice] = useState<number | null>(() => (initialQuery.get("max_price") ? Number(initialQuery.get("max_price")) : null));
  const [instant, setInstant] = useState(initialQuery.get("instant") === "true");
  const [sort, setSort] = useState(initialQuery.get("sort") ?? "recommended");
  const [showMap, setShowMap] = useState(true);
  // Like Homeyhuts: the landing page is a plain grid; the map only appears
  // beside the results once a place is searched (typed place or city chip).
  const [searchedPlace, setSearchedPlace] = useState(() => initialQuery.get("city") ?? initialQuery.get("q") ?? "");
  const [filters, setFilters] = useState<Json | null>(null);
  const [items, setItems] = useState<Json[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [whereFocus, setWhereFocus] = useState(false);
  const generation = useRef(0);
  const whereRef = useRef(where);
  whereRef.current = where;

  useEffect(() => {
    app.api
      .get("/api/public/marketplace/filters")
      .then(setFilters)
      .catch(() => {});
  }, [app.api]);

  const query = useCallback((): Record<string, string> => {
    const q: Record<string, string> = {};
    if (whereRef.current.trim()) q.q = whereRef.current.trim();
    if (city) q.city = city;
    if (dates) {
      q.checkin = ymd(dates.start);
      q.checkout = ymd(dates.end);
    }
    Object.assign(q, guestQuery(guests));
    if (guestTotal(guests) > 1) q.guests = String(guestTotal(guests));
    if (type) q.type = type;
    if (bedrooms > 0) q.bedrooms = String(bedrooms);
    if (minPrice != null) q.min_price = String(Math.round(minPrice));
    if (maxPrice != null) q.max_price = String(Math.round(maxPrice));
    if (instant) q.instant = "true";
    if (sort !== "recommended") q.sort = sort;
    return q;
  }, [city, dates, guests, type, bedrooms, minPrice, maxPrice, instant, sort]);

  const search = useCallback(
    async (more = false, nextPage = 1) => {
      const gen = ++generation.current;
      setLoading(true);
      setError(null);
      if (!more) {
        setPage(1);
        setItems([]);
        // Keeps the address bar at /stays?… so a search can be shared or refreshed.
        const q = query();
        setSearchedPlace(q.city ?? q.q ?? "");
        delete q.guests;
        const s = new URLSearchParams(q).toString();
        window.history.replaceState(null, "", s ? `/stays?${s}` : "/stays");
      }
      try {
        const q = { ...query(), page: String(more ? nextPage : 1), page_size: "24" };
        const r = await app.api.get(`/api/public/marketplace/stays?${new URLSearchParams(q).toString()}`);
        if (gen !== generation.current) return;
        setItems((x) => (more ? [...x, ...(r.items as Json[])] : (r.items as Json[])));
        setTotal(Number(r.total));
      } catch (e) {
        if (gen === generation.current) setError(e instanceof ApiException ? e.message : "We couldn't load stays. Check your connection and try again.");
      } finally {
        if (gen === generation.current) setLoading(false);
      }
    },
    [app.api, query],
  );
  useEffect(() => {
    search();
  }, [search]);

  const open = (s: Json) => {
    const q = { ...(dates ? { checkin: ymd(dates.start), checkout: ymd(dates.end) } : {}), ...guestQuery(guests) };
    try {
      sessionStorage.setItem(FROM_STAYS_KEY, "1");
    } catch {
      /* ignore */
    }
    router.push(`/p/${s.slug}?${new URLSearchParams(q).toString()}`);
  };

  /** Share a stay's link (the phone's share sheet, else copy it). */
  const share = async (s: Json) => {
    const url = `${window.location.origin}/p/${s.slug}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${s.title}`, text: `${s.title} · ${s.location}`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      app.snack("Link copied");
    } catch {
      // Share sheet closed.
    }
  };

  const pickDates = async () => {
    const now = today();
    const r = await pickDateRange(app, { initial: dates, firstDate: now, lastDate: addDays(now, 540), help: "When are you travelling?", startLabel: "Check-in", endLabel: "Check-out", requireNights: true });
    if (r) setDates(r);
  };
  const doPickGuests = async () => {
    const g = await pickGuests(app, guests);
    if (g) setGuests(g);
  };
  const pickPrice = async () => {
    const p = filters?.price ?? {};
    const r = await app.openDialog<[number | null, number | null]>((close) => <PriceDialog p={p} min={minPrice} max={maxPrice} close={close} />, { width: 408 });
    if (!r) return;
    setMinPrice(r[0]);
    setMaxPrice(r[1]);
  };
  const anyFilter = type !== "" || bedrooms > 0 || minPrice != null || maxPrice != null || instant;

  // ── Search bar ──
  const cities = ((filters?.cities as Json[]) ?? []).map((c) => `${c.name}`);
  const narrow = width < 700;
  const t = where.trim().toLowerCase();
  const suggestions = (t ? cities.filter((c) => c.toLowerCase().includes(t)) : cities).slice(0, 8);
  const cell = (label: string, value: string, onTap: () => void, id: string) => (
    <button id={id} onClick={onTap} className="col grow" style={{ padding: "8px 18px", background: "none", border: "none", borderRadius: 40, cursor: "pointer", textAlign: "left", minWidth: 0 }}>
      <span style={{ fontSize: 11.5, fontWeight: 700 }}>{label}</span>
      <span className="ellipsis" style={{ fontSize: 14, color: "var(--muted)" }}>
        {value}
      </span>
    </button>
  );
  const whereField = (
    <div style={{ position: "relative", flex: 4, minWidth: 0 }}>
      <div className="col" style={{ padding: narrow ? "4px 10px" : "6px 0 6px 22px" }}>
        <label htmlFor="stays-where" style={whereFocus || where ? { fontSize: 12, color: "var(--forest)" } : { fontSize: 15, color: "var(--muted)", position: "absolute", top: narrow ? 14 : 18, pointerEvents: "none" }}>
          Where
        </label>
        <input
          id="stays-where"
          value={where}
          placeholder={whereFocus ? "Search destination or property" : ""}
          autoComplete="off"
          onFocus={() => setWhereFocus(true)}
          onBlur={() => setTimeout(() => setWhereFocus(false), 150)}
          onChange={(e) => setWhere(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              setWhereFocus(false);
              search();
            }
          }}
          style={{ border: "none", outline: "none", fontSize: 14, padding: "2px 0", background: "transparent" }}
        />
      </div>
      {whereFocus && suggestions.length ? (
        <div className="menu" style={{ top: "100%", left: 0, minWidth: 260 }}>
          {suggestions.map((c) => (
            <button
              key={c}
              className="menu-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setWhere(c);
                whereRef.current = c;
                setWhereFocus(false);
                search();
              }}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
  const datesCell = cell("Dates", dates == null ? "Add dates" : `${prettyDate(ymd(dates.start))} – ${prettyDate(ymd(dates.end))}`, pickDates, "stays-dates");
  const guestsCell = cell("Guests", guestLabel(guests), doPickGuests, "stays-guests");
  const go = (
    <button id="stays-search" title="Search" onClick={() => search()} className="center" style={{ margin: 6, width: 48, height: 48, borderRadius: 24, background: "var(--forest)", border: "none", cursor: "pointer", flexShrink: 0 }}>
      <Icon name="search" color="#fff" />
    </button>
  );
  const deco: React.CSSProperties = { background: "#fff", borderRadius: narrow ? 18 : 40, border: "1px solid var(--line)", boxShadow: "var(--elev-2)" };
  const vdiv = <span style={{ width: 1, height: 36, background: "var(--border)", flexShrink: 0 }} />;
  const searchBar = narrow ? (
    <div className="col" style={{ ...deco, padding: 8 }}>
      {whereField}
      <hr className="divider" />
      <div className="row">
        {datesCell}
        {guestsCell}
        {go}
      </div>
    </div>
  ) : (
    <div className="row" style={deco}>
      {whereField}
      {vdiv}
      <div style={{ flex: 3, display: "flex", minWidth: 0 }}>{datesCell}</div>
      {vdiv}
      <div style={{ flex: 3, display: "flex", minWidth: 0 }}>{guestsCell}</div>
      {go}
    </div>
  );

  // ── City chips ──
  const cityChip = (key: string, label: string, photo: string | null) => {
    const selected = city === key;
    return (
      <button key={key || "all"} id={`city-${key || "all"}`} onClick={() => setCity(key)} className="col" style={{ width: 84, marginRight: 14, alignItems: "center", background: "none", border: "none", cursor: "pointer", flexShrink: 0 }}>
        <span
          className="center"
          style={{ width: 56, height: 56, borderRadius: 28, background: photo ? `var(--sage) url(${mediaUrl(photo)}) center/cover` : "var(--sage)", border: `2.5px solid ${selected ? "var(--forest)" : "transparent"}` }}
        >
          {photo ? null : <Icon name="travel_explore" color="var(--forest)" />}
        </span>
        <span className="ellipsis" style={{ marginTop: 6, fontSize: 12.5, fontWeight: selected ? 700 : 500, maxWidth: 84 }}>
          {label}
        </span>
        <span style={{ height: 2, width: 28, marginTop: 3, background: selected ? "var(--forest)" : "transparent" }} />
      </button>
    );
  };

  // ── Filter row ──
  const types = ((filters?.property_types as Json[]) ?? []) as Json[];
  const pill = (label: string, icon: string, active = false, onTap?: () => void, id?: string) => (
    <button id={id} onClick={onTap} className="row" style={{ gap: 6, marginRight: 8, marginBottom: 8, padding: "7px 14px", borderRadius: 999, border: `1px solid ${active ? "var(--forest)" : "var(--border)"}`, background: active ? "var(--sage)" : "#fff", cursor: "pointer", fontSize: 14 }}>
      <Icon name={icon} size={16} />
      {label}
    </button>
  );
  const filterRow = (
    <div className="wrap">
      {pill(minPrice == null && maxPrice == null ? "Price" : `${minPrice == null ? "Up to" : money(minPrice)}${maxPrice == null ? "+" : ` – ${money(maxPrice)}`}`, "currency_rupee", minPrice != null || maxPrice != null, pickPrice, "filter-price")}
      <PopupMenu items={[{ value: "", label: "Any type" }, ...types.map((x) => ({ value: `${x.name}`, label: `${x.name} (${x.count})` }))]} onSelect={(v: string) => setType(v)} align="left">
        <span id="filter-type">{pill(type === "" ? "Property type" : type, "home_work", type !== "")}</span>
      </PopupMenu>
      <PopupMenu items={[{ value: 0, label: "Any" }, ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}+ bedrooms` }))]} onSelect={(v: number) => setBedrooms(v)} align="left">
        <span id="filter-bedrooms">{pill(bedrooms === 0 ? "Rooms & beds" : `${bedrooms}+ bedrooms`, "bed", bedrooms > 0)}</span>
      </PopupMenu>
      {pill("Instant booking", "bolt", instant, () => setInstant(!instant), "filter-instant")}
      {anyFilter ? (
        <Button
          kind="text"
          style={{ marginBottom: 8 }}
          onClick={() => {
            setType("");
            setBedrooms(0);
            setMinPrice(null);
            setMaxPrice(null);
            setInstant(false);
          }}
        >
          Clear filters
        </Button>
      ) : null}
    </div>
  );

  const place = city || where.trim();
  const pinned = items.filter((s) => typeof s.lat === "number" && typeof s.lng === "number");
  // No result has a map pin yet: an empty map adds nothing, so leave it out.
  const mapAllowed = wide && searchedPlace !== "" && pinned.length > 0;
  const mapOn = mapAllowed && showMap;
  const resultHeader = (
    <div className="row" style={{ gap: 8 }}>
      <div id="stays-count" className="grow">
        <span style={{ fontSize: 17, fontWeight: 700 }}>{place ? `Stays in ${place}` : "Stays across India"}</span>
        <span className="muted">{`  (${total} ${total === 1 ? "property" : "properties"})`}</span>
      </div>
      <PopupMenu items={Object.entries(SORTS).map(([v, l]) => ({ value: v, label: l }))} onSelect={(v: string) => setSort(v)}>
        <button id="stays-sort" className="row" style={{ gap: 6, padding: "6px 8px", background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>
          <Icon name="sort" size={18} />
          {`Sort by: ${SORTS[sort]}`}
        </button>
      </PopupMenu>
      {mapAllowed ? (
        <Button id="toggle-map" kind="text" icon="map" small onClick={() => setShowMap(!showMap)}>
          {showMap ? "Hide map" : "Show map"}
        </Button>
      ) : null}
    </div>
  );

  // SliverGridDelegateWithMaxCrossAxisExtent(330, spacing 18): as many columns as needed to keep cards ≤ 330 px.
  const listWidth = width - (mapOn ? width * 0.36 : 0) - pad * 2;
  const gridCols = Math.max(1, Math.ceil((listWidth + 18) / (330 + 18)));


  return (
    <div className="col" style={{ height: "100vh", background: "#fff" }}>
      <div className="row" style={{ padding: `12px ${pad}px`, borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <button onClick={() => router.push("/")} style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}>
          <BleibenWordmark />
        </button>
        <span className="grow" />
        <AccountMenu returnTo="/stays" />
      </div>
      <div className="grow row" style={{ alignItems: "stretch", minHeight: 0 }}>
        <div className="grow" style={{ overflowY: "auto", minWidth: 0 }}>
          <div style={{ padding: `18px ${pad}px 0` }}>
            <div className="display" style={{ textAlign: "center", fontSize: width >= 700 ? 34 : 26, fontWeight: 600 }}>
              Book your stay
            </div>
            <div className="muted" style={{ textAlign: "center", marginTop: 4 }}>
              Homestays, villas and cottages booked directly with their hosts.
            </div>
            <div style={{ maxWidth: 860, margin: "16px auto 0" }}>{searchBar}</div>
            <div className="row hide-scrollbar" style={{ overflowX: "auto", marginTop: 16, height: 96 }}>
              {cityChip("", "All stays", null)}
              {((filters?.cities as Json[]) ?? []).map((c) => cityChip(`${c.name}`, `${c.name}`, c.photo ?? null))}
            </div>
            <div style={{ height: 10 }} />
            {filterRow}
            <hr className="divider" style={{ margin: "12px 0" }} />
            {resultHeader}
            <div style={{ height: 12 }} />
          </div>
          {error ? (
            <div className="col" style={{ padding: 40, alignItems: "center", textAlign: "center" }}>
              <div style={{ color: "var(--danger)" }}>{error}</div>
              <Button kind="text" onClick={() => search()}>
                Try again
              </Button>
            </div>
          ) : items.length === 0 && !loading ? (
            <div className="col" style={{ padding: "50px 20px", alignItems: "center", textAlign: "center" }}>
              <Icon name="travel_explore" size={46} color="var(--muted)" />
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 10 }}>No stays match your search</div>
              <div className="muted" style={{ marginTop: 4 }}>
                Try other dates, fewer guests or clear a filter.
              </div>
              <Button
                kind="text"
                style={{ marginTop: 10 }}
                onClick={() => {
                  setWhere("");
                  whereRef.current = "";
                  setCity("");
                  setDates(null);
                  setType("");
                  setBedrooms(0);
                  setMinPrice(null);
                  setMaxPrice(null);
                  setInstant(false);
                  search();
                }}
              >
                Show all stays
              </Button>
            </div>
          ) : (
            <div style={{ padding: `0 ${pad}px`, display: "grid", gap: "22px 18px", gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}>
              {items.map((s) => (
                <StayCard key={s.slug} stay={s} dates={dates ?? { start: today(), end: addDays(today(), 1) }} onOpen={() => open(s)} onShare={() => share(s)} />
              ))}
            </div>
          )}
          <div className="center" style={{ padding: "24px 0" }}>
            {loading ? (
              <Loading style={{ padding: 0 }} />
            ) : items.length < total ? (
              <Button
                id="load-more"
                kind="outline"
                onClick={() => {
                  const n = page + 1;
                  setPage(n);
                  search(true, n);
                }}
              >
                Show more stays
              </Button>
            ) : null}
          </div>
        </div>
        {mapOn ? (
          <div style={{ width: width * 0.36, flexShrink: 0, borderLeft: "1px solid var(--border)", position: "relative" }}>
            <LeafletMap key={items.map((e) => e.slug).join(",")} pins={pinned.map((s) => ({ lat: s.lat, lng: s.lng, label: money(Number(s.price_per_night)), onClick: () => open(s) }))} />
            {pinned.length === 0 ? (
              <div style={{ position: "absolute", left: 12, right: 12, top: 12, padding: 10, background: "#fff", borderRadius: 10, fontSize: 12.5, color: "var(--muted)", zIndex: 500 }}>These stays have no map pin yet.</div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PriceDialog({ p, min, max, close }: { p: Json; min: number | null; max: number | null; close: (v?: [number | null, number | null]) => void }) {
  const [a, setA] = useState(min != null ? String(Math.round(min)) : "");
  const [b, setB] = useState(max != null ? String(Math.round(max)) : "");
  return (
    <>
      <div className="dialog-title">Price per night</div>
      <div className="dialog-body">
        {p.max != null && Number(p.max) > 0 ? <div className="muted" style={{ paddingBottom: 12 }}>{`Stays range from ${money(Number(p.min))} to ${money(Number(p.max))} a night.`}</div> : null}
        <div className="row" style={{ gap: 12 }}>
          <TextField id="price-min" label="Minimum (₹)" value={a} onChange={setA} filter={inputFilters.digits} inputMode="numeric" style={{ flex: 1 }} />
          <TextField id="price-max" label="Maximum (₹)" value={b} onChange={setB} filter={inputFilters.digits} inputMode="numeric" style={{ flex: 1 }} />
        </div>
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close([null, null])}>
          Clear
        </Button>
        <Button id="price-apply" onClick={() => close([a ? Number(a) : null, b ? Number(b) : null])}>
          Apply
        </Button>
      </div>
    </>
  );
}

function StayCard({ stay: s, dates, onOpen, onShare }: { stay: Json; dates: DateRange; onOpen: () => void; onShare: () => void }) {
  const [i, setI] = useState(0);
  const [hover, setHover] = useState(false);
  const photos = ((s.photos as string[]) ?? []) as string[];
  const facts = [`${s.guests} Guests`, ...(s.bedrooms != null ? [`${s.bedrooms} Bedroom${s.bedrooms === 1 ? "" : "s"}`] : [])].join(" · ");
  const arrow = (icon: string, onTap: () => void, side: "left" | "right") => (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onTap();
      }}
      className="center"
      style={{ position: "absolute", [side]: 8, top: "50%", transform: "translateY(-50%)", width: 26, height: 26, borderRadius: 13, background: "rgba(255,255,255,.9)", border: "none", cursor: "pointer" }}
    >
      <Icon name={icon} size={18} />
    </button>
  );
  return (
    <div id={`stay-${s.slug}`} className="stay-card" onClick={onOpen} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{ cursor: "pointer", borderRadius: 18, background: "#fff", border: "1px solid var(--line)", boxShadow: "var(--elev-1)", padding: 8 }}>
      <div style={{ position: "relative", aspectRatio: "1.12", borderRadius: 12, overflow: "hidden", background: "var(--sage)" }} className="center">
        {photos.length === 0 ? (
          <Icon name="home_work" size={40} color="var(--forest)" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaUrl(photos[i])} alt="" className="stay-photo" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        )}
        {s.instant_booking === true ? (
          <span className="row" style={{ position: "absolute", top: 10, left: 10, padding: "4px 9px", background: "#fff", borderRadius: 20, gap: 2 }}>
            <Icon name="bolt" size={14} color="var(--clay)" />
            <span style={{ fontSize: 11.5, fontWeight: 700 }}>Instant booking</span>
          </span>
        ) : null}
        <button
          title="Share"
          aria-label={`Share ${s.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onShare();
          }}
          className="center"
          style={{ position: "absolute", top: 8, right: 8, width: 32, height: 32, borderRadius: 16, background: "rgba(255,255,255,.92)", border: "none", cursor: "pointer" }}
        >
          <Icon name="share" size={17} />
        </button>
        {hover && photos.length > 1 ? (
          <>
            {i > 0 ? arrow("chevron_left", () => setI(i - 1), "left") : null}
            {i < photos.length - 1 ? arrow("chevron_right", () => setI(i + 1), "right") : null}
          </>
        ) : null}
        {photos.length > 1 ? (
          <div className="row" style={{ position: "absolute", bottom: 8, left: 0, right: 0, justifyContent: "center" }}>
            {photos.map((_, k) => (
              <span key={k} style={{ width: 6, height: 6, margin: "0 2px", borderRadius: 3, background: `rgba(255,255,255,${k === i ? 1 : 0.55})` }} />
            ))}
          </div>
        ) : null}
      </div>
      <div className="ellipsis stay-title" style={{ marginTop: 8, fontWeight: 700, fontSize: 15 }}>{`${s.title}`}</div>
      <div className="ellipsis" style={{ color: "var(--muted)", fontSize: 13 }}>{`${s.location}`}</div>
      <div style={{ color: "var(--muted)", fontSize: 13 }}>{facts}</div>
      <div style={{ marginTop: 4 }}>
        <b style={{ fontSize: 15 }}>{money(Number(s.price_per_night))}</b>
        <span style={{ color: "var(--muted)", fontSize: 13 }}> / night</span>
      </div>
      {s.total != null ? (
        <div id={`stay-total-${s.slug}`} style={{ color: "var(--muted)", fontSize: 12.5 }}>
          <b style={{ color: "var(--ink)", fontWeight: 600 }}>{money(Number(s.total))}</b>
          {` total (${prettyDate(ymd(dates.start))} – ${prettyDate(ymd(dates.end))})`}
        </div>
      ) : null}
    </div>
  );
}
