"use client";

import React, { useEffect } from "react";
import L from "leaflet";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";

export interface MapPin {
  lat: number;
  lng: number;
  /** Price label pin; null draws a location marker. */
  label?: string | null;
  onClick?: () => void;
}

function Fit({ pins, center, zoom }: { pins: MapPin[]; center: [number, number]; zoom: number }) {
  const map = useMap();
  const key = pins.map((p) => `${p.lat},${p.lng}`).join("|");
  useEffect(() => {
    if (pins.length > 1) map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number])), { padding: [60, 60], maxZoom: 13 });
    else map.setView(center, zoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, center[0], center[1], zoom]);
  return null;
}

function Picker({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

const priceIcon = (label: string) =>
  L.divIcon({
    className: "",
    iconSize: [96, 34],
    iconAnchor: [48, 17],
    html: `<div style="display:flex;justify-content:center;align-items:center;height:34px"><span style="background:#fff;border-radius:20px;padding:5px 10px;box-shadow:0 2px 6px rgba(0,0,0,.2);font-weight:700;font-size:12.5px;font-family:var(--font-sans);color:#203C31;white-space:nowrap">${label}</span></div>`,
  });

const placeIcon = L.divIcon({
  className: "",
  iconSize: [44, 44],
  iconAnchor: [22, 44],
  html: `<span class="ms fill" style="font-size:44px;color:#2b37ee;font-variation-settings:'FILL' 1">location_on</span>`,
});

/** OpenStreetMap (flutter_map equivalent) with price pins or a location marker. */
export default function LeafletMap({ pins, center, zoom, style, onPick }: { pins: MapPin[]; center?: [number, number]; zoom?: number; style?: React.CSSProperties; onPick?: (lat: number, lng: number) => void }) {
  const c: [number, number] = center ?? (pins.length ? [pins[0].lat, pins[0].lng] : [22.5, 79.0]);
  const z = zoom ?? (pins.length ? 11 : 4.3);
  return (
    <MapContainer center={c} zoom={z} style={{ width: "100%", height: "100%", ...style }} scrollWheelZoom>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap contributors" />
      {pins.map((p, i) => (
        <Marker
          key={i}
          position={[p.lat, p.lng]}
          icon={p.label ? priceIcon(p.label) : placeIcon}
          draggable={Boolean(onPick) && !p.label && pins.length === 1}
          eventHandlers={{
            ...(p.onClick ? { click: p.onClick } : {}),
            ...(onPick ? { dragend: (e: L.DragEndEvent) => { const ll = (e.target as L.Marker).getLatLng(); onPick(ll.lat, ll.lng); } } : {}),
          }}
        />
      ))}
      <Fit pins={pins} center={c} zoom={z} />
      {onPick ? <Picker onPick={onPick} /> : null}
    </MapContainer>
  );
}
