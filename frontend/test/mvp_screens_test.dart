import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:bleiben/core/network/api_client.dart';
import 'package:bleiben/core/storage/session_store.dart';
import 'package:bleiben/features/booking/public_booking_screen.dart';
import 'package:bleiben/features/bookings/bookings_api.dart';
import 'package:bleiben/main.dart' show bookingDates, bookingSlug;

import 'booking_modules_test.dart' show FakeHostApi, pumpSection;

String _d(int n) => ymd(DateTime.now().add(Duration(days: n)));

void main() {
  testWidgets('inbox → notifications: delivery status, mark all read', (tester) async {
    final fake = await pumpSection(tester, 'inbox');
    expect(find.text('Notifications'), findsWidgets);
    expect(find.text('Booking BLB-ABC123 confirmed'), findsOneWidget);
    expect(find.byIcon(Icons.error_outline), findsWidgets, reason: 'failed delivery flagged');

    await tester.tap(find.byKey(const Key('notification-9')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Guest email · ravi@example.com · sent'), findsOneWidget);
    expect(find.textContaining('failed — SMTP down'), findsOneWidget);
    await tester.tap(find.text('Close'));
    await tester.pumpAndSettle();
    expect(fake.notificationsRead, isTrue);
  });

  testWidgets('channel manager: dashboard, channels, bookings with a request to accept', (tester) async {
    final fake = await pumpSection(tester, 'channels');

    // Tabs in the agreed order; Dashboard: booking sources and the live feed.
    expect(find.text('Channel Manager'), findsWidgets);
    final order = ['dashboard', 'properties', 'channels', 'rooms', 'mapping', 'analytics', 'bookings', 'sync', 'inventory'];
    final xs = [for (final k in order) tester.getTopLeft(find.byKey(Key('cm-tab-$k'))).dx];
    expect(xs, [...xs]..sort(), reason: 'tab order');
    expect(find.text('Booking sources'), findsOneWidget);
    expect(find.text('Booking.com'), findsOneWidget);
    expect(find.text('New booking'), findsOneWidget);
    expect(find.text('Analytics will show here.'), findsNothing);

    // Channels: Airbnb is live and can be paused; Booking.com can be connected.
    await tester.tap(find.byKey(const Key('cm-tab-channels')));
    await tester.pumpAndSettle();
    expect(find.text('Live'), findsOneWidget);
    expect(find.text('Not connected'), findsOneWidget);
    expect(find.text('Connect'), findsOneWidget);
    await tester.tap(find.text('Pause'));
    await tester.pumpAndSettle();
    expect(find.text('Pause Airbnb?'), findsOneWidget);
    await tester.tap(find.text('Pause').last);
    await tester.pumpAndSettle();
    expect(fake.requests.any((r) => r.contains('/channels/ch1/deactivate')), isTrue);

    // Bookings: accept a pending request, list channel bookings.
    await tester.tap(find.byKey(const Key('cm-tab-bookings')));
    await tester.pumpAndSettle();
    expect(find.text('Waiting for your answer (1)'), findsOneWidget);
    expect(find.text('Meera Shah'), findsOneWidget);
    expect(find.text('Karan Mehta'), findsOneWidget);
    await tester.tap(find.text('Accept'));
    await tester.pumpAndSettle();
    expect(find.text("Accept Meera Shah's request?"), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Accept'));
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/channels/channex/requests/21/resolve'], {'action': 'accept'});
    expect(find.textContaining('Waiting for your answer'), findsNothing);
  });

  testWidgets('channel manager: properties, rooms & rates (accordion, create rate + policy), analytics', (tester) async {
    final fake = await pumpSection(tester, 'channels');

    // Properties: list and edit.
    await tester.tap(find.byKey(const Key('cm-tab-properties')));
    await tester.pumpAndSettle();
    expect(find.text('Pine Cottage'), findsWidgets);
    expect(find.text('Lonavala, IN'), findsOneWidget);
    expect(find.text('Connected'), findsOneWidget);
    await tester.tap(find.byKey(const Key('prop-edit-1')));
    await tester.pumpAndSettle();
    expect(find.text('Edit property'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('prop-title')), 'Pine Cottage Lonavala');
    await tester.tap(find.byKey(const Key('sheet-tab-Location')));
    await tester.pumpAndSettle();
    expect(find.text('Zip code'), findsOneWidget);
    await tester.tap(find.byKey(const Key('sheet-save')));
    await tester.pumpAndSettle();
    expect(fake.bodies['PUT /api/channels/channex/catalog/properties/1']!['title'], 'Pine Cottage Lonavala');

    // Rooms & rates: Channex-style table, accordion shows the rate plans.
    await tester.tap(find.byKey(const Key('cm-tab-rooms')));
    await tester.pumpAndSettle();
    expect(find.text('Deluxe'), findsOneWidget);
    expect(find.text('A:2 C:1 I:0'), findsOneWidget);
    expect(find.text('Deluxe - Standard'), findsNothing);
    await tester.tap(find.byKey(const Key('room-row-5')));
    await tester.pumpAndSettle();
    expect(find.text('Deluxe - Standard'), findsOneWidget);
    expect(find.text('Main plan'), findsOneWidget);

    // Create room: required fields are checked.
    await tester.tap(find.byKey(const Key('room-create')));
    await tester.pumpAndSettle();
    expect(find.text('Create Room'), findsOneWidget);
    expect(find.text('Cot spaces *'), findsOneWidget);
    await tester.tap(find.byKey(const Key('sheet-save')));
    await tester.pumpAndSettle();
    expect(find.text('Enter the room title'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('room-title')), 'Family Suite');
    await tester.tap(find.byKey(const Key('sheet-tab-Content')));
    await tester.pumpAndSettle();
    expect(find.text('Add new photo'), findsOneWidget);
    await tester.tap(find.byKey(const Key('sheet-save')));
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/channels/channex/catalog/room-types']!['title'], 'Family Suite');

    // Actions > Create rate, with a new cancellation policy from the "+" button.
    await tester.tap(find.byKey(const Key('room-actions-5')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Create rate'));
    await tester.pumpAndSettle();
    expect(find.text('Create Rate'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('rate-title')), 'Deluxe - Non-refundable');
    await tester.enterText(find.byKey(const Key('rate-default')), '4500');
    await tester.ensureVisible(find.byKey(const Key('rate-new-policy')));
    await tester.tap(find.byKey(const Key('rate-new-policy')));
    await tester.pumpAndSettle();
    expect(find.text('Cancellation Policy'), findsOneWidget);
    expect(find.text('Non required'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('policy-title')), 'Non-refundable');
    await tester.tap(find.byKey(const Key('sheet-save')).last);
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/channels/channex/catalog/cancellation-policies']!['title'], 'Non-refundable');
    await tester.tap(find.byKey(const Key('sheet-save')));
    await tester.pumpAndSettle();
    final rate = fake.bodies['POST /api/channels/channex/catalog/rate-plans']!;
    expect(rate['default_rate'], 4500);
    expect(rate['cancellation_policy_id'], '3');
    expect(find.text('Deluxe - Non-refundable'), findsOneWidget);

    // Analytics tab is back.
    await tester.tap(find.byKey(const Key('cm-tab-analytics')));
    await tester.pumpAndSettle();
    expect(find.text('By channel'), findsOneWidget);
    expect(find.text('Airbnb'), findsOneWidget);
  });

  testWidgets('billing: trial shown, buy a plan in test mode, invoice listed', (tester) async {
    final fake = await pumpSection(tester, 'billing');
    expect(find.text('Free trial'), findsWidgets);
    expect(find.byKey(const Key('plan-chip')), findsOneWidget);
    expect(find.text('2'), findsWidgets); // units default to units in use

    await tester.tap(find.byTooltip('More units'));
    await tester.tap(find.byTooltip('More units'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('buy-starter')));
    await tester.tap(find.byKey(const Key('buy-starter')));
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/billing/checkout'], {'plan': 'starter', 'interval': 'month', 'units': 4, 'channel_units': 0});
    await tester.tap(find.byKey(const Key('billing-test-pay')));
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/billing/checkout/3/verify'], {'test_outcome': 'success'});
    expect(find.text('Starter'), findsWidgets);
    expect(find.textContaining('BLB-2026-00001'), findsOneWidget);
  });

  testWidgets('settings: save organisation and turn on test payments', (tester) async {
    final fake = await pumpSection(tester, 'settings');
    await tester.enterText(find.byKey(const Key('org-name')), 'Asha Stays & Co');
    await tester.enterText(find.byKey(const Key('org-gstin')), '29ABCDE1234F1Z5');
    await tester.drag(find.byKey(const Key('org-name')), const Offset(0, -900));
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(const Key('org-a_city')), const Offset(0, -900));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('save-org')));
    await tester.pumpAndSettle();
    final org = fake.bodies['PATCH /api/settings/organization']!;
    expect(org['name'], 'Asha Stays & Co');
    expect(org['gstin'], '29ABCDE1234F1Z5');
    expect((org['address'] as Map)['country'], 'India');

    await tester.tap(find.text('Payments'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('gw-test')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('save-gateway')));
    await tester.pumpAndSettle();
    expect(fake.bodies['PUT /api/settings/payment-gateway'], {'provider': 'test'});
  });

  testWidgets('dashboard: booking, payment and property overviews', (tester) async {
    await pumpSection(tester, 'dashboard');
    expect(find.byKey(const Key('booking-overview')), findsOneWidget);
    expect(find.byKey(const Key('ov-total')), findsOneWidget);
    expect(find.text('2 · 1 · 1'), findsOneWidget);
    expect(find.text('Pending balances'), findsOneWidget);
    expect(find.text('1 · ₹2,000'), findsOneWidget);
    expect(find.text('1 of 2 free'), findsOneWidget);
    // Nav shortcuts removed from the quick actions (bug sheet); actions stay.
    expect(find.byKey(const Key('qa-calendar')), findsNothing);
    expect(find.byKey(const Key('qa-block')), findsNothing);
    expect(find.byKey(const Key('qa-booking')), findsOneWidget);
  });

  testWidgets('calendar: month view with blocked day; reservations: guests view', (tester) async {
    await pumpSection(tester, 'calendar');
    await tester.tap(find.text('Month'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('month-label')), findsOneWidget);
    final blocked = find.byKey(Key('month-cell-11-${_d(6)}'));
    expect(blocked, findsOneWidget);
    expect(find.descendant(of: blocked, matching: find.text('Blocked')), findsOneWidget);
  });

  testWidgets('reservations: guests view lists repeat guests', (tester) async {
    await pumpSection(tester, 'reservations');
    await tester.tap(find.descendant(of: find.byKey(const Key('reservations-view')), matching: find.text('Guests')));
    await tester.pumpAndSettle();
    expect(find.text('Ravi Kumar  ·  repeat guest'), findsOneWidget);
  });

  test('booking links: slug and dates from the URL', () {
    expect(bookingSlug(Uri.parse('http://x/#/p/pine-cottage')), 'pine-cottage');
    expect(bookingSlug(Uri.parse('http://x/p/goa-house')), 'goa-house');
    expect(bookingSlug(Uri.parse('http://x/')), isNull);
    final r = bookingDates(Uri.parse('http://x/#/p/pine-cottage?checkin=${_d(3)}&checkout=${_d(5)}'));
    expect(ymd(r!.start), _d(3));
    expect(bookingDates(Uri.parse('http://x/#/p/a?checkin=2020-01-01&checkout=2020-01-03')), isNull);
  });

  testWidgets('guest booking page: dates → room → details → hold → test payment → confirmed', (tester) async {
    GoogleFonts.config.allowRuntimeFetching = false;
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1400, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fake = FakeHostApi();
    final session = SessionStore();
    await session.load();
    final api = ApiClient(session: session, httpClient: fake.client);
    final range = DateTimeRange(start: DateTime.now().add(const Duration(days: 3)), end: DateTime.now().add(const Duration(days: 5)));
    await tester.pumpWidget(MaterialApp(home: PublicBookingScreen(api: api, slug: 'pine-cottage', initialRange: range)));
    await tester.pumpAndSettle();

    expect(find.text('Pine Cottage'), findsWidgets);
    expect(find.text('2 night(s) · ₹8,000'), findsOneWidget);
    await tester.tap(find.byKey(const Key('select-room-11')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Pay 25% now'), findsOneWidget);
    await tester.tap(find.byKey(const Key('continue-booking')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('book-now')));
    await tester.pumpAndSettle();
    expect(find.text('Enter your full name'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('guest-name')), 'Meera Shah');
    await tester.enterText(find.byKey(const Key('guest-phone')), '+91 98222 22222');
    await tester.enterText(find.byKey(const Key('guest-email')), 'meera@example.com');
    await tester.tap(find.byKey(const Key('book-now')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    final book = fake.bodies['POST /api/public/stays/pine-cottage/book']!;
    expect(book['room_id'], 11);
    expect(book['guest'], {'name': 'Meera Shah', 'phone': '+91 98222 22222', 'email': 'meera@example.com'});
    expect(find.textContaining('Room held for you: 1'), findsOneWidget);

    await tester.tap(find.byKey(const Key('pay-now')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const Key('test-pay')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(fake.bodies['POST /api/public/payments/5/verify'], {'test_outcome': 'success', 'token': 'tok123'});
    expect(find.text('Booking confirmed!'), findsOneWidget);
    expect(find.text('₹6,000'), findsOneWidget);
    // Stop the hold-countdown timer before the test ends.
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
