"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import React, { useEffect, useRef, useState } from "react";
import { loadGoogleMaps } from "@/lib/google-maps";
import type { MapPin } from "./leaflet-map";

const FOREST = "#1B4435";
const PIN_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24"><path fill="${FOREST}" d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>`,
)}`;

/**
 * Google Maps with price pins or a location marker — same props as LeafletMap.
 * [onPick] makes the single location pin draggable and the map clickable, and
 * reports where the host put it.
 */
export default function GoogleMap({ pins, center, zoom, style, onPick }: { pins: MapPin[]; center?: [number, number]; zoom?: number; style?: React.CSSProperties; onPick?: (lat: number, lng: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<any[]>([]);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const c: [number, number] = center ?? (pins.length ? [pins[0].lat, pins[0].lng] : [22.5, 79.0]);
  const z = zoom ?? (pins.length ? 11 : 4.3);
  // Redraw only when the pins really change, not on every parent render.
  const pinKey = pins.map((p) => `${p.lat},${p.lng},${p.label ?? ""}`).join("|");

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps()
      .then((g) => {
        if (cancelled || !el.current) return;
        map.current = new g.Map(el.current, {
          center: { lat: c[0], lng: c[1] },
          zoom: Math.round(z),
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: "cooperative",
        });
        map.current.addListener("click", (e: any) => pickRef.current?.(e.latLng.lat(), e.latLng.lng()));
        setReady(true);
      })
      .catch((e) => !cancelled && setFailed(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Markers, and the view that fits them.
  useEffect(() => {
    const g = (window as any).google?.maps;
    if (!ready || !g || !map.current) return;
    markers.current.forEach((m) => m.setMap(null));
    markers.current = pins.map((p) => {
      const m = p.label
        ? new g.Marker({
            map: map.current,
            position: { lat: p.lat, lng: p.lng },
            icon: { url: `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>`)}`, labelOrigin: new g.Point(0, 0) },
            label: { text: p.label, color: "#203C31", fontWeight: "700", fontSize: "12.5px", className: "gmap-price-pin" },
          })
        : new g.Marker({
            map: map.current,
            position: { lat: p.lat, lng: p.lng },
            icon: { url: PIN_SVG, scaledSize: new g.Size(40, 40), anchor: new g.Point(20, 38) },
            draggable: Boolean(pickRef.current) && pins.length === 1,
          });
      if (p.onClick) m.addListener("click", p.onClick);
      if (!p.label) m.addListener("dragend", (e: any) => pickRef.current?.(e.latLng.lat(), e.latLng.lng()));
      return m;
    });
    if (pins.length > 1) {
      const b = new g.LatLngBounds();
      pins.forEach((p) => b.extend({ lat: p.lat, lng: p.lng }));
      map.current.fitBounds(b, 60);
      g.event.addListenerOnce(map.current, "idle", () => map.current.getZoom() > 13 && map.current.setZoom(13));
    } else {
      map.current.setCenter({ lat: c[0], lng: c[1] });
      map.current.setZoom(Math.round(z));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pinKey, c[0], c[1], z]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", ...style }}>
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      {failed ? (
        <div className="center" style={{ position: "absolute", inset: 0, background: "var(--sage)", color: "var(--muted)", fontSize: 13, padding: 16, textAlign: "center" }}>
          {`Map unavailable: ${failed}`}
        </div>
      ) : null}
    </div>
  );
}
