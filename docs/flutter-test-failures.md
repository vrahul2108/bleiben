# Flutter tests: status

Updated 2026-12-08, branch `feature/bug-sheet-2`. All Flutter tests pass. One test is skipped (see below).

## What was wrong, and the fix
- **Homepage numbered tiles.** They rounded a border with different side colours, which Flutter refuses to paint. The forest top accent is now a separate foreground stripe (`home_sections.dart`).
- **Live dot.** Its pulse animation repeated forever, so tests never settled. It now respects "reduce motion", and the tests turn that on.
- **Fade-in (`_Rise`).** Its timer was not cancelled on dispose. It now is.
- **Logo.** `BleibenWordmark` overflowed. It now scales down inside a `FittedBox`.
- **List tiles.** `SurfacePanel` hid the ink of list tiles inside it. It now wraps its child in a transparent `Material`.
- **Dashboard chart.** Month labels overflowed under the bars. The chart now has more height.
- **Stale test expectations.** Channel Manager is now a sidebar section, and billing checkout sends `channel_units`.

## Still to do
- `mvp_screens_test.dart` "channel manager: connect a calendar…" is skipped. It tests the old iCal flow; that section is now the Channex Channel Manager. Rewrite it for the Channex screen.
