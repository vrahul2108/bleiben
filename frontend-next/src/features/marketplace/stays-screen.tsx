"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/components/app-provider";
import { MapView } from "@/components/map-view";
import { GuestPage } from "@/components/guest-shell";
import { GuestSearchBar } from "@/components/guest-search";
import { pickDateRange } from "@/components/date-picker";
import { Button, Icon, Loading, PopupMenu, TextField, useWidth } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { addDays, DateRange, parseDate, today, ymd } from "@/lib/dates";
import { filters as inputFilters } from "@/lib/inputRules";
import { money, prettyDate } from "../bookings/api";
import { GuestCount, guestLabel, guestQuery, guestsFromQuery, guestTotal, pickGuests } from "./guests";


const SORTS: Record<string, string> = { recommended: "Top picks", price_asc: "Price: low to high", price_desc: "Price: high to low", newest: "Newest" };

export const FROM_STAYS_KEY = "bleiben_from_stays";

/** "Book your stay": every host's live stays — search, chips, filters, sort, cards and a map with price pins. */
export function StaysScreen({ initialQuery }: { initialQuery: URLSearchParams }) {
  const app = useApp();
  const router = useRouter();
  const width = useWidth();
  const wide = width >= 1100;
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
  const [filters, setFilters] = useState<Json | null>(null);
  const [items, setItems] = useState<Json[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  // ── Search bar (Stitch: four boxed fields + "Update search") ──
  const cities = ((filters?.cities as Json[]) ?? []).map((c) => `${c.name}`);
  const searchBar = (
    <GuestSearchBar
      where={where}
      onWhere={(v) => {
        setWhere(v);
        whereRef.current = v;
      }}
      onWhereSubmit={() => search()}
      suggestions={cities}
      checkIn={dates == null ? "Add date" : prettyDate(ymd(dates.start))}
      checkOut={dates == null ? "Add date" : prettyDate(ymd(dates.end))}
      onPickDates={pickDates}
      guests={guestLabel(guests)}
      onPickGuests={doPickGuests}
      onGo={() => search()}
      goLabel="Update search"
      ids={{ where: "stays-where", checkIn: "stays-dates", checkOut: "stays-dates-out", guests: "stays-guests", go: "stays-search" }}
    />
  );

  // ── Chips: cities, then the filters ──
  const types = ((filters?.property_types as Json[]) ?? []) as Json[];
  const chip = (label: string, icon: string | null, active: boolean, onTap?: () => void, id?: string) => (
    <button id={id} type="button" aria-pressed={active} onClick={onTap} className={`g-chip${active ? " on" : ""}`}>
      {icon ? <Icon name={icon} size={15} /> : null}
      {label}
    </button>
  );
  const cityChips = [
    <React.Fragment key="all">{chip("All stays", null, city === "", () => setCity(""), "city-all")}</React.Fragment>,
    ...((filters?.cities as Json[]) ?? []).map((c) => <React.Fragment key={`${c.name}`}>{chip(`${c.name}`, "location_on", city === `${c.name}`, () => setCity(`${c.name}`), `city-${c.name}`)}</React.Fragment>),
  ];
  const filterChips = (
    <>
      {chip(minPrice == null && maxPrice == null ? "Price" : `${minPrice == null ? "Up to" : money(minPrice)}${maxPrice == null ? "+" : ` – ${money(maxPrice)}`}`, "tune", minPrice != null || maxPrice != null, pickPrice, "filter-price")}
      <PopupMenu items={[{ value: "", label: "Any type" }, ...types.map((x) => ({ value: `${x.name}`, label: `${x.name} (${x.count})` }))]} onSelect={(v: string) => setType(v)} align="left">
        <span id="filter-type">{chip(type === "" ? "Property type" : type, "home_work", type !== "")}</span>
      </PopupMenu>
      <PopupMenu items={[{ value: 0, label: "Any" }, ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}+ bedrooms` }))]} onSelect={(v: number) => setBedrooms(v)} align="left">
        <span id="filter-bedrooms">{chip(bedrooms === 0 ? "Rooms & beds" : `${bedrooms}+ bedrooms`, "bed", bedrooms > 0)}</span>
      </PopupMenu>
      {chip("Instant booking", "bolt", instant, () => setInstant(!instant), "filter-instant")}
      {anyFilter ? (
        <Button
          kind="text"
          small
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
    </>
  );

  const place = city || where.trim();
  const pinned = items.filter((s) => typeof s.lat === "number" && typeof s.lng === "number");
  // Stitch: results on the left, a map card on the right. No stay has a pin yet → no map.
  const mapAllowed = wide && pinned.length > 0;
  const mapOn = mapAllowed && showMap;
  const resultHeader = (
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <div id="stays-count" className="grow">
        <h1 className="t-headline-md" style={{ margin: 0, display: "inline" }}>{place ? `Stays in ${place}` : "Stays across India"}</h1>
        <span className="t-body-sm tabular">{`  ${total} ${total === 1 ? "stay" : "stays"} available${dates ? ` · ${prettyDate(ymd(dates.start))} – ${prettyDate(ymd(dates.end))}` : ""}`}</span>
      </div>
      <PopupMenu items={Object.entries(SORTS).map(([v, l]) => ({ value: v, label: l }))} onSelect={(v: string) => setSort(v)}>
        <button id="stays-sort" className="g-chip">
          <Icon name="sort" size={15} />
          {`Sort: ${SORTS[sort]}`}
        </button>
      </PopupMenu>
      {mapAllowed ? (
        <button id="toggle-map" className="g-chip" onClick={() => setShowMap(!showMap)}>
          <Icon name="map" size={15} />
          {showMap ? "Hide map" : "Show map"}
        </button>
      ) : null}
    </div>
  );

  const gridCols = width < 640 ? 1 : mapOn ? (width >= 1500 ? 3 : 2) : width >= 1200 ? 4 : width >= 900 ? 3 : 2;

  return (
    <GuestPage active="stays" returnTo="/stays">
      <section className="g-wrap" style={{ paddingTop: 24 }}>
        {searchBar}
        <div className="row" style={{ justifyContent: "space-between", gap: 16, flexWrap: "wrap", padding: "20px 0", borderBottom: "1px solid var(--outline-variant, #d8e0ec)" }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {cityChips}
            <span style={{ width: 1, height: 24, background: "var(--outline-variant, #d8e0ec)", margin: "0 4px" }} />
            {filterChips}
          </div>
        </div>
      </section>
      <section id="results" className="g-wrap" style={{ paddingTop: 28 }}>
        {resultHeader}
        <div style={{ display: "grid", gridTemplateColumns: mapOn ? "1.35fr 1fr" : "1fr", gap: 24, alignItems: "start", marginTop: 20 }}>
          <div style={{ minWidth: 0 }}>
            {error ? (
              <div className="g-panel col" style={{ alignItems: "center", textAlign: "center" }}>
                <div style={{ color: "var(--danger)" }}>{error}</div>
                <Button kind="text" onClick={() => search()}>
                  Try again
                </Button>
              </div>
            ) : items.length === 0 && !loading ? (
              <div className="g-panel col" style={{ padding: "50px 20px", alignItems: "center", textAlign: "center" }}>
                <Icon name="travel_explore" size={46} color="var(--muted)" />
                <div className="t-title-lg" style={{ marginTop: 10 }}>No stays match your search</div>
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
              <div style={{ display: "grid", gap: 24, gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}>
                {items.map((s) => (
                  <StayCard key={s.slug} stay={s} dates={dates ?? { start: today(), end: addDays(today(), 1) }} onOpen={() => open(s)} onShare={() => share(s)} />
                ))}
              </div>
            )}
            <div className="center" style={{ padding: "28px 0 0" }}>
              {loading ? (
                <Loading style={{ padding: 0 }} />
              ) : items.length < total ? (
                <button
                  id="load-more"
                  className="g-pill-btn"
                  style={{ boxShadow: "var(--elev-1)" }}
                  onClick={() => {
                    const n = page + 1;
                    setPage(n);
                    search(true, n);
                  }}
                >
                  Show more stays
                </button>
              ) : null}
            </div>
          </div>
          {mapOn ? (
            <div className="g-map">
              <MapView key={items.map((e) => e.slug).join(",")} pins={pinned.map((s) => ({ lat: s.lat, lng: s.lng, label: money(Number(s.price_per_night)), onClick: () => open(s) }))} />
              <div className="g-card row" style={{ position: "absolute", left: 12, top: 12, padding: "6px 12px", zIndex: 500, borderRadius: 10, gap: 6 }}>
                <Icon name="map" size={15} color="var(--secondary)" />
                <span className="t-label-md">{place ? `${place} map view` : "Map view"}</span>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </GuestPage>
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
  const facts = [`Up to ${s.guests} guests`, ...(s.bedrooms != null ? [`${s.bedrooms} bedroom${s.bedrooms === 1 ? "" : "s"}`] : [])].join(" · ");
  const arrow = (icon: string, onTap: () => void, side: "left" | "right") => (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onTap();
      }}
      className="center"
      style={{ position: "absolute", [side]: 8, top: "50%", transform: "translateY(-50%)", width: 28, height: 28, borderRadius: 14, background: "rgba(255,255,255,.92)", border: "none", cursor: "pointer" }}
    >
      <Icon name={icon} size={18} />
    </button>
  );
  return (
    <article id={`stay-${s.slug}`} className="g-card g-stay stay-card" onClick={onOpen} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="g-stay-media center">
        {photos.length === 0 ? (
          <Icon name="home_work" size={40} color="var(--forest)" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaUrl(photos[i])} alt="" className="stay-photo" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        )}
        {s.instant_booking === true ? (
          <span className="g-stay-tag">
            <Icon name="bolt" size={14} color="var(--tertiary)" />
            Instant booking
          </span>
        ) : null}
        <button
          title="Share"
          aria-label={`Share ${s.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onShare();
          }}
          className="g-stay-fab"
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
      <div className="g-stay-body">
        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
          <span className="t-eyebrow ellipsis">{`${s.location ?? ""}`}</span>
          {s.total != null ? <span className="t-label-md" style={{ color: "var(--forest)", flexShrink: 0 }}>Available</span> : null}
        </div>
        <h2 className="t-headline-md ellipsis stay-title" style={{ margin: 0, fontSize: 24, lineHeight: "30px" }}>{`${s.title}`}</h2>
        <p className="t-body-sm" style={{ margin: 0 }}>{facts}</p>
      </div>
      <div className="g-stay-foot">
        <div style={{ minWidth: 0 }}>
          <div>
            <span className="g-price">{money(Number(s.price_per_night))}</span>
            <span className="t-body-sm"> / night</span>
          </div>
          {s.total != null ? (
            <div id={`stay-total-${s.slug}`} className="t-body-sm ellipsis">
              <b style={{ color: "var(--ink)" }}>{money(Number(s.total))}</b>
              {` total (${prettyDate(ymd(dates.start))} – ${prettyDate(ymd(dates.end))})`}
            </div>
          ) : null}
        </div>
        <span className="g-soft-btn">View stay</span>
      </div>
    </article>
  );
}
