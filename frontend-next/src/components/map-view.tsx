"use client";

import dynamic from "next/dynamic";
import React from "react";
import { hasGoogleMaps } from "@/lib/google-maps";
import type { MapPin } from "./leaflet-map";

export type { MapPin };

const placeholder = () => <div style={{ width: "100%", height: "100%", background: "var(--sage)" }} />;
const GoogleMap = dynamic(() => import("./google-map"), { ssr: false, loading: placeholder });
const LeafletMap = dynamic(() => import("./leaflet-map"), { ssr: false, loading: placeholder });

/** The app's map: Google Maps when NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is set, OpenStreetMap otherwise. */
export function MapView(props: { pins: MapPin[]; center?: [number, number]; zoom?: number; style?: React.CSSProperties; onPick?: (lat: number, lng: number) => void }) {
  return hasGoogleMaps() ? <GoogleMap {...props} /> : <LeafletMap {...props} />;
}
