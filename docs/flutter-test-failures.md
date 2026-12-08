# Flutter tests: status

Updated 2026-12-08. All Flutter tests pass, none skipped.

- The Channel Manager test covers:
  - the tab order: Dashboard, Properties, Channels, Rooms & rates, Mapping, Analytics, Bookings, Sync log, Inventory
  - the dashboard: booking sources and the live feed
  - Channels: pause a live channel, connect a new one
  - Bookings: accept a pending request, list channel bookings
- A second test covers the Channex-style catalogue:
  - Properties: list and edit
  - Rooms & rates: the accordion of rate plans, Create Room (with required-field checks), and Actions › Create rate with a new cancellation policy from the "+" button
  - Analytics
- Tests tap Channel Manager tabs by key (`cm-tab-<name>`), not by label, because labels such as "Bookings" also appear inside the screens.
