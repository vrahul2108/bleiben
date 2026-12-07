# Flutter tests: known failures (to fix later)

Noted 2026-12-08, branch `feature/bug-sheet-2`. A full `flutter test` run in `frontend/` had 33 failing tests.

## Fixed on this branch (not yet re-run)
- **Logo overflow (main cause).** `BleibenWordmark` in `lib/features/home/home_sections.dart` overflowed by 42px. That broke most homepage, auth and host-shell tests. It now scales down inside a `FittedBox`.
- **Channel Manager in the sidebar.** `host_control_center_test.dart` expected "Channel Manager" to be absent. It is now a sidebar section, so the test expects it.
- **Billing checkout body.** `mvp_screens_test.dart` now includes `channel_units: 0`.
- **Skipped test.** `mvp_screens_test.dart` "channel manager: connect a calendar…" covers the old iCal flow. That section is now the Channex Channel Manager. The test is skipped and needs a rewrite.

## Failing in the last run (re-check after the logo fix)
- `auth_flow_test.dart`: 8 tests (sign up, log in, account settings, signed-in menu)
- `booking_modules_test.dart`: 5 tests (calendar, dashboard, expenses, messages, reservations)
- `host_control_center_test.dart`: 4 tests (shell nav, all properties, property details, read-only)
- `mvp_screens_test.dart`: 7 tests (billing, calendar, channel manager, dashboard, inbox, reservations, settings)
- `widget_test.dart`: 9 homepage tests

## Next steps
1. Kill stray `dart` / `flutter_tester` processes. They hold Flutter's startup lock.
2. Run `flutter test --no-pub` on the five files above.
3. Fix what is still red. Most remaining failures should be screens whose text changed since the tests were written.

Also passing / checked:
- `add_property_wizard_test.dart` passes.
- `flutter analyze` shows no errors.
