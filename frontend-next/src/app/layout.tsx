import type { Metadata, Viewport } from "next";
import { Inter, Inter_Tight, Instrument_Serif } from "next/font/google";
import localFont from "next/font/local";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import { AppProvider } from "@/components/app-provider";

// Studio type system: Inter (body), Inter Tight (headings), Instrument Serif italic (accents).
// next/font self-hosts the files, so pages make no requests to Google at run time.
const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter", display: "swap" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["500", "600"], variable: "--font-inter-tight", display: "swap" });
const instrument = Instrument_Serif({ subsets: ["latin"], weight: "400", style: "italic", variable: "--font-instrument", display: "swap" });
// Only the Material Symbols the app uses (scripts/icons.mjs), not the 3.9 MB full font.
// "block": a ligature must never flash as its name ("calendar_month").
const icons = localFont({
  src: "./fonts/material-symbols-subset.woff2",
  variable: "--font-icons",
  display: "block",
  weight: "400",
  adjustFontFallback: false,
  fallback: [],
});

export const metadata: Metadata = {
  title: "Bleiben",
  description: "Bleiben: run every stay from one calm calendar.",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${instrument.variable} ${icons.variable}`}>
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
