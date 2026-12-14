import type { Metadata } from "next";
import { Buenard, Lato, Red_Hat_Mono } from "next/font/google";
import "material-symbols/outlined.css";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import { AppProvider } from "@/components/app-provider";

// Stitch type system: Buenard (display / headlines), Lato (body / labels), Red Hat Mono (codes, small numerics).
const lato = Lato({ subsets: ["latin"], weight: ["300", "400", "700", "900"], style: ["normal", "italic"], variable: "--font-lato", display: "swap" });
const buenard = Buenard({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-buenard", display: "swap" });
const redHatMono = Red_Hat_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-red-hat-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Bleiben",
  description: "Bleiben — run every stay from one calm calendar.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${lato.variable} ${buenard.variable} ${redHatMono.variable}`}>
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
