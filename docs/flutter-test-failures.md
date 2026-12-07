# Flutter tests: status

Updated 2026-12-08. All Flutter tests pass (42), none skipped.

- The old iCal "channel manager" test was rewritten for the Channex Channel Manager. It covers:
  - the dashboard: booking sources, live feed and the empty Analytics section
  - Channels: pause a live channel, connect a new one
  - Bookings: accept a pending request, list channel bookings
- That test found a real bug: the Bookings request card had rounded corners on a border with a coloured left edge, which Flutter can't paint. The accent is now a foreground stripe.
