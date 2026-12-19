# Bleiben — Next.js web app (`frontend-next/`)

A Next.js (App Router, TypeScript) port of the Flutter app in `../frontend/`, screen for screen:
same screens, workflows, validations, copy and API calls, against the same Node/Express API in
`../backend/`. This is the only web front end (report WEB-4); the Flutter app is for Android and iOS.

## Run

```bash
cd frontend-next
npm install
cp .env.example .env.local   # then set API_PROXY_TARGET
npm run dev                  # http://localhost:3000
```

### Environment

| Variable | Meaning | Default |
| --- | --- | --- |
| `API_PROXY_TARGET` | Where this site forwards `/api/*` and `/media/*` (the Bleiben API, no trailing slash). Read at build time. `NEXT_PUBLIC_API_BASE_URL` is still accepted as a fallback. | `http://localhost:8000` |

The browser only ever talks to this site: Next.js proxies `/api` and `/media` to the API, so no
CORS setup is needed for the web. Set the backend's `APP_BASE_URL` to this site so invite and
booking links point here. If the API is not on the same machine or private network as the
Next.js server, set the backend's `TRUST_PROXY` so it sees visitors' real IP addresses.

### Sign-in (report SEC-7)

- The access token is kept in memory only and lasts 15 minutes (`ACCESS_TOKEN_TTL_MINUTES` on the API).
- The refresh token is an `HttpOnly; SameSite=Strict` cookie (`Secure` in production) on `/api/auth`,
  which page scripts can't read. It rotates on every use; a reused old token signs that device out.
- On load and on any 401 the app calls `POST /api/auth/refresh`; "Sign out" calls `POST /api/auth/logout`.
- The host site and the admin panel use separate cookies (`bleiben_refresh`, `bleiben_admin_refresh`).
- Nothing secret is in `localStorage`; tokens saved there by older versions are deleted on load
  (those users sign in once more).

### Local testing without real email or the shared database

```bash
cd backend
# PowerShell: $env:USE_LOCAL_STORE="1"; $env:DATA_FILE="./data/e2e-next.json"; $env:SMTP_HOST=""; $env:PORT="8791"; node src/index.js
USE_LOCAL_STORE=1 DATA_FILE=./data/e2e-next.json SMTP_HOST= PORT=8791 node src/index.js
```

With no mail server the API returns the OTP as `dev_code`, and the login page shows it
("Development mode — no mail server yet"). Point the web app at it with
`API_PROXY_TARGET=http://localhost:8791`.

## Build, lint, typecheck

```bash
npm run build       # production build
npm start           # serve the build
npm run lint        # ESLint (next/core-web-vitals + TypeScript)
npm run typecheck   # tsc --noEmit
npm test            # icon font checks (below); the render check opens Chrome
npm run e2e         # Playwright flows against a seeded test API (see playwright.config.ts)
```

## Icons (Material Symbols subset)

Icons are Material Symbols ligatures (`<Icon name="calendar_month" />`). The full font is 3.9 MB,
so the app ships only the icons the code uses: `src/app/fonts/material-symbols-subset.woff2`
(about 30 KB), with the list of names beside it in `material-symbols-subset.json`.

**After adding an icon name anywhere in `src`, rebuild the subset**, or the icon shows as text:

```bash
node scripts/icons.mjs --fetch   # downloads the subset for the names the code uses (Google Fonts)
npm test                         # --check: every used name is in the subset;
                                 # icons-render: each one draws as a glyph, not text
```

`scripts/icons-lib.mjs` finds the names: string literals that are icon names, plus anything passed
as `name=` / `icon=` (older alias names such as `expand_more` aren't in the package's own list).

## How it maps to the Flutter app

| Flutter | Next.js |
| --- | --- |
| `core/network/api_client.dart` (Bearer token, `X-Org-Id`, `{detail}` errors) | `src/lib/api.ts` |
| `core/storage/session_store.dart` (shared_preferences) | `src/lib/session.ts` (localStorage, same keys) |
| `features/auth/auth_controller.dart`, `auth_models.dart` (memberships, roles, permissions) | `src/lib/auth.ts`, `useAuth()` in `src/components/app-provider.tsx` |
| `core/util/input_rules.dart` (field filters + validators) | `src/lib/inputRules.ts` |
| `core/util/date_range.dart` (shared range / single date picker) | `src/components/date-picker.tsx` |
| `core/widgets/donut_chart.dart` | `src/components/donut-chart.tsx` |
| `showDialog` / `showSideSheet` / SnackBar | `openDialog` / `openSide` / `snack` in `src/components/app-provider.tsx` |
| `core/util/url_strategy*.dart` (clean URLs, old `#/…` links) | App Router paths; `#/…` links are redirected on load |
| `core/util/razorpay_web.dart` | `src/lib/razorpay.ts` |
| `core/util/geocode.dart`, `osm_map_web.dart` | `src/lib/geo.ts` (Nominatim + OSM embed) |
| `flutter_map` maps | `src/components/leaflet-map.tsx` (Leaflet, OSM tiles) |
| `qr_flutter` | `qrcode.react` |

## Parity checklist (Flutter screen → Next.js route)

| Flutter screen (`frontend/lib/…`) | Next.js route / place |
| --- | --- |
| `features/home/home_screen.dart` (offer bar, nav menus, mobile drawer, account sheet, Book a demo, channels dialog). The web homepage has since been redesigned (studio layout, PMS phone, laptop story); see `src/features/home/` | `/` |
| `features/auth/login_screen.dart` — Log in (email OTP) | `/login` |
| `features/auth/login_screen.dart` — Sign up (name, email, optional phone, OTP) | `/login?mode=signup` |
| `features/account/account_screen.dart` — Personal info, contact OTP change, Account Verifications, Team & roles | `/account` |
| `features/account/bank_tax_info.dart` — Bank Account and Tax Info | `/account` → Bank Account and Tax Info |
| `features/team/team_screen.dart` — Team panel (invite, roles, resend, remove) | `/account` → Team & roles, and `/host/settings` → Team |
| `features/host/host_control_center.dart` — top nav, plan chip/banner, unread badge, no-access, account menu | `/host/<section>` (`/host` → Properties) |
| `features/dashboard/dashboard_screen.dart` | `/host/dashboard` |
| `features/calendar/calendar_screen.dart` (timeline, month grid, day/range side panel: block, unblock, reasons, rates) | `/host/calendar` |
| `features/properties/properties_screen.dart` — Listings, search, status filter | `/host/properties` |
| `features/properties/property_clusters.dart` — Clusters | `/host/properties` → Clusters |
| `features/properties/property_detail.dart` — Property info (booking link + QR, Actions), Calendar & Pricing (rooms), Update listing, Activity, Co-hosts | `/host/properties` → open a property |
| `features/reservations/reservations_screen.dart` (Bookings tabs/filters/CSV, Guests view) | `/host/reservations` |
| `features/bookings/booking_dialogs.dart` (Create booking, booking detail side sheet, payment, refund, edit, cancel, payout hint) | Dashboard, Calendar, Reservations, Notifications, Inbox, Property actions |
| `features/expenses/expenses_screen.dart` (entries, lines, filters, breakdown donut, attachments, repeating rules, CSV) | `/host/expenses` |
| `features/notifications/notifications_screen.dart` | `/host/inbox` → Notifications |
| `features/inbox/inbox_screen.dart` (threads, team note, quick replies, send later, reply times) | `/host/inbox` → Guest messages |
| `features/channels/channels_screen.dart` (connect iCal, export links, conflicts, history) | `/host/channels` |
| `features/settings/settings_screen.dart` (Organisation, Property defaults, Notifications, Payments, Security, Activity log, Team) | `/host/settings` |
| `features/billing/billing_screen.dart` (plan, usage, checkout, cancel/resume, invoices, history) | `/host/billing` |
| `features/support/support_screen.dart` | `/host/support` |
| `features/stays/add_property_wizard_screen.dart` (all 20 steps, draft saves, photo upload, map pin, publish) | `/list-property` (new) and `/list-property?draft=<id>` (continue / update) |
| `features/marketplace/stays_screen.dart` (search, city chips, filters, sort, cards, map pins) | `/stays` (state in the query string) |
| `features/booking/public_booking_screen.dart` (gallery, availability calendar, rooms & quotes, guest form, hold timer, Razorpay / test pay, pay host directly via UPI QR / bank) | `/p/<slug>` (`?checkin&checkout&adults&children&infants&pets`) |
| `main.dart` invite links (`?invite_token=…`) | any route with `?invite_token=…` (accepted after sign-in) |

### Notes on differences

- Flutter pushes some screens without changing the URL (login, account settings, the wizard,
  property detail). In the web app login, account settings and the wizard have their own routes
  (`/login`, `/account`, `/list-property`); property detail opens inside `/host/properties` as in
  Flutter.
- Native-only bits (Android back button, `image_picker` camera) map to their browser equivalents
  (history back, file inputs).
