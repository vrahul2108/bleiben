/** Homepage content (port of home_content.dart). */

/** Section ids on the homepage. */
export type HomeAnchor = "product" | "calendar" | "pricing" | "faq" | "handbook";

/** Where a menu or footer link should take the visitor. */
export type HomeLink = { kind: "anchor"; anchor: HomeAnchor } | { kind: "demo" } | { kind: "signup" } | { kind: "pending"; label: string };

export const anchor = (a: HomeAnchor): HomeLink => ({ kind: "anchor", anchor: a });
export const demo: HomeLink = { kind: "demo" };
export const signup: HomeLink = { kind: "signup" };
export const pending = (label: string): HomeLink => ({ kind: "pending", label });

/** Promotional offer shown in the top bar and under the hero. */
export const launchOffer = {
  headline: "Founding-host offer",
  detail: "up to 30% off annual plans · new hosts only",
  endsAt: new Date(2026, 11, 31, 23, 59),
  annualDiscount: 0.3,
};
export const offerIsLive = () => Date.now() < launchOffer.endsAt.getTime();
export const STANDARD_ANNUAL_DISCOUNT = 0.2;
export const currentAnnualDiscount = () => (offerIsLive() ? launchOffer.annualDiscount : STANDARD_ANNUAL_DISCOUNT);

/** One entry in a header menu (Product, Solutions, Resources). */
export interface MenuEntry {
  icon: string;
  title: string;
  subtitle: string;
  link: HomeLink;
  badge?: string;
}
const e = (icon: string, title: string, subtitle: string, link: HomeLink, badge?: string): MenuEntry => ({ icon, title, subtitle, link, badge });

/** The Product window: two cards, PMS (two columns) and Grow (one column). */
export const productMenu: { heading: string; columns: 1 | 2; entries: MenuEntry[] }[] = [
  {
    heading: "PMS",
    columns: 2,
    // Row by row: left column, then right column.
    entries: [
      e("sync_alt", "Channel manager", "Sync Airbnb, Booking.com, Vrbo, MakeMyTrip and more", anchor("product")),
      e("phone_in_talk", "Offline bookings", "Walk-in, phone and WhatsApp bookings", anchor("product")),
      e("calendar_month", "Unified calendar", "Every property and booking in one calendar", anchor("calendar")),
      e("forum", "Unified inbox", "Guest messages from every channel in one inbox", anchor("product")),
      e("dashboard_customize", "Smart listings", "Sell rooms and the whole home, in sync", anchor("product")),
      e("groups_2", "Co-hosts & team", "Let your team manage the business with you", anchor("product")),
    ],
  },
  {
    heading: "Grow",
    columns: 1,
    entries: [
      e("language", "Direct booking website", "Your own website with online payments", anchor("product")),
      e("sell", "Bulk pricing", "Change rates across properties in one edit", anchor("product")),
      e("account_balance_wallet", "Expenses & profit", "Track profit by property", anchor("product")),
      e("insights", "Analytics", "Revenue, ADR, RevPAR and occupancy", anchor("product"), "Soon"),
    ],
  },
];

export const solutionsMenu: MenuEntry[] = [
  e("rocket_launch", "New to hosting", "Start your first homestay the right way", signup),
  e("person", "Independent hosts", "1–5 properties, run like a pro", anchor("pricing")),
  e("apartment", "Property managers", "6–200 properties, built to scale", anchor("pricing")),
  e("business_center", "Enterprise", "Large portfolios, custom setup and support", demo),
];

export const resourcesFeatured = e("menu_book", "Host handbook", "Guides, templates and checklists to host smarter and grow faster.", anchor("handbook"));

export const resourcesMenu: MenuEntry[] = [
  e("help", "Help centre", "Step-by-step answers for every feature", pending("The help centre")),
  e("quiz", "FAQ", "Quick answers before you start", anchor("faq")),
  e("play_circle", "App tutorials", "Short videos for the Bleiben app", pending("App tutorials")),
];

export const supportedChannels = [
  "Airbnb",
  "Booking.com",
  "Vrbo",
  "Agoda",
  "Expedia",
  "MakeMyTrip",
  "Goibibo",
  "Trip.com",
  "Hotels.com",
  "Cleartrip",
  "EaseMyTrip",
  "Yatra",
  "Hostelworld",
  "Google Vacation Rentals",
  "Tripadvisor",
  "Despegar",
  "Traveloka",
  "Bleiben direct site",
];

export const faqs: [string, string][] = [
  ["Which booking channels does Bleiben work with?", "Airbnb, Booking.com, Vrbo, Agoda, Expedia, MakeMyTrip, Goibibo and more, plus your own Bleiben booking website. Your onboarding specialist confirms the exact list for your region."],
  ["Can I manage direct and walk-in bookings too?", "Yes. Phone, WhatsApp, walk-in and repeat-guest bookings sit on the same calendar as your OTA bookings, and every channel is closed for those nights automatically."],
  ["How does Bleiben prevent double bookings?", "When a booking arrives on any channel, Bleiben blocks the same nights everywhere else within seconds, so the same room can never be sold twice."],
  ["What are smart listings?", "List one property as individual rooms, room combinations or the whole home. A booking on any version updates all the others, and you can switch to whole-home only for peak season."],
  ["Can I have my own booking website?", "Yes. You get a fast, mobile-friendly site under your brand with online payments and no platform commission. It stays in sync with your other channels."],
  ["Is Bleiben suitable for property managers?", "Yes. Bulk pricing, team roles, portfolio reports and smart listings are built for managers running dozens or hundreds of homes."],
  ["Can I track expenses and see real profit?", "Log rent, salaries, utilities, repairs and commission per property, and see profit — not just revenue — for each home and each month."],
  ["Is there a long-term contract?", "No. Monthly plans can be cancelled anytime. If you cancel an annual plan we refund the unused months."],
  ["Do I need to be on Airbnb or Booking.com to use Bleiben?", "No. Many hosts start with direct and offline bookings only and connect channels later."],
  ["How quickly can I get started?", "Most hosts are live the same day. We help import your listings, rates and upcoming bookings during a guided onboarding call."],
  ["How do I sync my Airbnb and Booking.com calendars?", "Connect each account once from Settings → Channels. From then on availability, prices and bookings flow both ways automatically."],
  ["Can my team use Bleiben without my login?", "Yes. Invite co-hosts, caretakers and managers with their own accounts, limited to the properties and actions you choose."],
];

export const guides: [string, string, string][] = [
  ["Pricing", "How to price your homestay for long weekends and festivals", "trending_up"],
  ["Channels", "Airbnb or Booking.com? Choosing channels for a small homestay", "hub"],
  ["Direct bookings", "Turning repeat guests into commission-free direct bookings", "storefront"],
  ["Operations", "A simple check-in checklist your caretaker will actually follow", "checklist"],
  ["Compliance", "Registration and GST basics for homestay hosts in India", "gavel"],
  ["Guest experience", "Five small touches that earn five-star reviews", "star"],
];

export const footerColumns: [string, [string, HomeLink][]][] = [
  [
    "Company",
    [
      ["About us", pending("About us")],
      ["Contact us", demo],
      ["Careers", pending("Careers")],
      ["Terms of use", pending("Terms of use")],
      ["Privacy policy", pending("Privacy policy")],
      ["Cookie policy", pending("Cookie policy")],
    ],
  ],
  [
    "For hosts",
    [
      ["List your property", signup],
      ["Pricing", anchor("pricing")],
      ["Unified calendar", anchor("calendar")],
      ["Book a demo", demo],
    ],
  ],
  [
    "Help & resources",
    [
      ["Help centre", pending("The help centre")],
      ["Host handbook", anchor("handbook")],
      ["FAQ", anchor("faq")],
      ["App tutorials", pending("App tutorials")],
    ],
  ],
];

export const popularDestinations = ["Goa", "Kerala", "Manali", "Rishikesh", "Udaipur", "Lonavala", "Coorg", "Munnar", "Jaipur"];
