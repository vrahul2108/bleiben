/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Google Maps JavaScript API loader. Set NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (Maps
 * JavaScript API + Geocoding API enabled, restricted to your domains) to use
 * Google Maps; without it the app falls back to OpenStreetMap.
 */
export const GOOGLE_MAPS_KEY = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();
export const hasGoogleMaps = () => GOOGLE_MAPS_KEY.length > 0;

let loading: Promise<any> | null = null;

/** Loads the Maps JavaScript API once and resolves with `google.maps`. */
export function loadGoogleMaps(): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("Google Maps needs a browser"));
  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google.maps);
  if (!GOOGLE_MAPS_KEY) return Promise.reject(new Error("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not set"));
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const cb = "__bleibenGoogleMapsReady";
    w[cb] = () => resolve(w.google.maps);
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key: GOOGLE_MAPS_KEY, callback: cb, loading: "async", region: "IN", language: "en" })}`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error("Couldn't load Google Maps"));
    };
    document.head.appendChild(s);
  });
  return loading;
}
