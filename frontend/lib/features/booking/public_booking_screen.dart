import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../core/util/date_range.dart';
import '../../core/util/input_rules.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_fonts.dart';
import '../../core/theme/app_theme.dart';
import '../../core/util/razorpay.dart';
import '../bookings/bookings_api.dart' show money, prettyDate, ymd;
import '../../core/widgets/guest_shell.dart';
import '../marketplace/stays_screen.dart' show GuestCount, mediaUrl, pickGuests;

/// Guest-facing direct booking page (`/p/<slug>`): MVP plan §6 —
/// guest selects dates → enters details → Bleiben holds the room → payment is
/// verified → the reservation is confirmed. No login needed.
class PublicBookingScreen extends StatefulWidget {
  const PublicBookingScreen({super.key, required this.api, required this.slug, this.initialRange, this.initialGuests});

  final ApiClient api;
  final String slug;

  /// Guests carried over from the stays search (?adults&children&infants&pets).
  final GuestCount? initialGuests;

  /// Dates from the link (?checkin=YYYY-MM-DD&checkout=YYYY-MM-DD).
  final DateTimeRange? initialRange;

  @override
  State<PublicBookingScreen> createState() => _PublicBookingScreenState();
}

enum _Step { browse, details, pay, done }

class _PublicBookingScreenState extends State<PublicBookingScreen> {
  Map<String, dynamic>? _stay;
  String? _error;
  DateTimeRange? _dates;
  late int _adults = widget.initialGuests?.adults ?? 2;
  late int _children = widget.initialGuests?.children ?? 0;
  late int _infants = widget.initialGuests?.infants ?? 0;
  late int _pets = widget.initialGuests?.pets ?? 0;

  /// Day-by-day availability for the calendar (from the stay's /availability).
  Map<String, Map<String, dynamic>> _days = {};
  late DateTime _calMonth = DateTime(DateTime.now().year, DateTime.now().month);
  DateTime? _calStart;
  bool _showAllAbout = false;
  Map<int, Map<String, dynamic>> _quotes = {};
  bool _quoting = false;
  int? _roomId;
  _Step _step = _Step.browse;

  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _email = TextEditingController();
  final _notes = TextEditingController();
  bool _busy = false;

  Map<String, dynamic>? _booking;
  Map<String, dynamic>? _payment;

  /// Host's UPI / bank details for paying directly (booking requests only).
  Map<String, dynamic>? _payDirect;
  String? _token;
  String? _payMessage;
  Timer? _tick;

  String get _base => '/api/public/stays/${Uri.encodeComponent(widget.slug)}';

  @override
  void initState() {
    super.initState();
    _dates = widget.initialRange;
    if (_dates != null) _calMonth = DateTime(_dates!.start.year, _dates!.start.month);
    _load().then((_) {
      _quote();
      _loadDays();
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    for (final c in [_name, _phone, _email, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final s = await widget.api.get(_base);
      if (mounted) setState(() => _stay = (s as Map).cast());
    } catch (e) {
      if (mounted) setState(() => _error = e is ApiException ? e.message : 'This booking page could not load.');
    }
  }

  /// Availability for the two months on screen.
  Future<void> _loadDays() async {
    try {
      final r = (await widget.api.get('$_base/availability?from=${ymd(_calMonth)}&days=62') as Map).cast<String, dynamic>();
      if (!mounted) return;
      setState(() => _days = {for (final d in (r['days'] as List).cast<Map>()) d['date'] as String: d.cast<String, dynamic>()});
    } catch (_) {
      // Calendar shows no availability marks if this fails.
    }
  }

  Future<void> _changeGuests() async {
    final g = await pickGuests(
      context,
      GuestCount(adults: _adults, children: _children, infants: _infants, pets: _pets),
      max: (_stay?['max_guests'] as num?)?.toInt(),
    );
    if (g == null) return;
    setState(() => (_adults = g.adults, _children = g.children, _infants = g.infants, _pets = g.pets));
    _quote();
  }

  /// Tap days in the availability calendar: first tap = check-in, second = check-out.
  void _tapDay(DateTime d) {
    final day = DateUtils.dateOnly(d);
    if (_calStart == null || !day.isAfter(_calStart!)) {
      setState(() => _calStart = day);
      return;
    }
    setState(() {
      _dates = DateTimeRange(start: _calStart!, end: day);
      _calStart = null;
    });
    _quote();
  }

  Future<void> _pickDates() async {
    final now = DateTime.now();
    final r = await pickDateRange(
      context,
      firstDate: DateTime(now.year, now.month, now.day),
      lastDate: now.add(const Duration(days: 540)),
      initial: _dates,
      help: 'Check-in and check-out',
      startLabel: 'Check-in',
      endLabel: 'Check-out',
      requireNights: true,
    );
    if (r == null || !r.end.isAfter(r.start)) return;
    setState(() => _dates = r);
    _quote();
  }

  Future<void> _quote() async {
    final d = _dates;
    if (d == null) return;
    setState(() => _quoting = true);
    try {
      final r = await widget.api.post('$_base/quote', {'check_in': ymd(d.start), 'check_out': ymd(d.end), 'adults': _adults, 'children': _children}, auth: false) as Map;
      if (!mounted) return;
      setState(() {
        _quotes = {for (final q in (r['rooms'] as List).cast<Map>()) (q['room_id'] as num).toInt(): q.cast<String, dynamic>()};
        if (_roomId != null && _quotes[_roomId]?['available'] != true) _roomId = null;
        // One free room (e.g. an entire place): pick it so the guest can book straight away.
        final free = _quotes.entries.where((e) => e.value['available'] == true).toList();
        if (_roomId == null && free.length == 1) _roomId = free.first.key;
      });
    } catch (e) {
      if (mounted) _snack(e is ApiException ? e.message : 'Could not check prices');
    } finally {
      if (mounted) setState(() => _quoting = false);
    }
  }

  void _snack(String m) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(m)));

  Future<void> _book() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      final r = (await widget.api.post('$_base/book', {
        'room_id': _roomId,
        'check_in': ymd(_dates!.start),
        'check_out': ymd(_dates!.end),
        'adults': _adults,
        'children': _children,
        'infants': _infants,
        'pets': _pets,
        'guest': {'name': _name.text.trim(), 'phone': _phone.text.trim(), 'email': _email.text.trim()},
        'notes': _notes.text.trim(),
      }, auth: false) as Map)
          .cast<String, dynamic>();
      if (!mounted) return;
      setState(() {
        _booking = (r['booking'] as Map).cast();
        _token = r['token'] as String;
        _payment = (r['payment'] as Map?)?.cast();
        _payDirect = (r['pay_direct'] as Map?)?.cast();
        _step = _payment == null ? _Step.done : _Step.pay;
      });
      if (_payment != null) _startTimer();
    } catch (e) {
      if (mounted) _snack(e is ApiException ? e.message : 'Could not book. Please try again.');
      _quote();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _startTimer() {
    _tick?.cancel();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  Duration get _holdLeft {
    final iso = _booking?['hold_expires_at'] as String?;
    if (iso == null) return Duration.zero;
    final d = DateTime.parse(iso).difference(DateTime.now());
    return d.isNegative ? Duration.zero : d;
  }

  Future<void> _pay() async {
    final p = _payment!;
    setState(() {
      _busy = true;
      _payMessage = null;
    });
    try {
      Map<String, dynamic> body;
      if (p['provider'] == 'test') {
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Test payment'),
            content: Text('This host is in test mode — no real money moves.\nAmount: ${money(p['amount'] as num)}'),
            actions: [
              TextButton(key: const Key('test-fail'), onPressed: () => Navigator.pop(ctx, false), child: const Text('Simulate failure')),
              TextButton(key: const Key('test-pay'), onPressed: () => Navigator.pop(ctx, true), child: const Text('Pay (test)')),
            ],
          ),
        );
        if (ok == null) return;
        body = {'test_outcome': ok ? 'success' : 'failure'};
      } else {
        final r = await openRazorpayCheckout(
          keyId: p['key_id'] as String,
          orderId: p['order_id'] as String,
          amountPaise: ((p['amount'] as num) * 100).round(),
          name: _stay?['title'] as String? ?? 'Booking',
          description: 'Booking ${_booking?['code']}',
          prefillName: _name.text.trim(),
          prefillEmail: _email.text.trim(),
          prefillPhone: _phone.text.trim(),
        );
        if (r == null) return; // closed the window
        body = r.containsKey('error') ? {'error': {'description': r['error']}} : r;
      }
      final v = (await widget.api.post('/api/public/payments/${p['attempt_id']}/verify', {...body, 'token': _token}, auth: false) as Map).cast<String, dynamic>();
      if (!mounted) return;
      setState(() {
        _booking = (v['booking'] as Map).cast();
        _payMessage = v['message'] as String?;
        if (v['payment_status'] != 'failed') {
          _step = _Step.done;
          _tick?.cancel();
        }
      });
    } catch (e) {
      if (mounted) _snack(e is ApiException ? e.message : 'Payment could not be checked. Please try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _retry() async {
    setState(() => _busy = true);
    try {
      final r = (await widget.api.post('/api/public/bookings/${_booking!['code']}/retry-payment', {'token': _token}, auth: false) as Map).cast<String, dynamic>();
      setState(() {
        _payment = r;
        _payMessage = null;
      });
      await _pay();
    } catch (e) {
      if (mounted) _snack(e is ApiException ? e.message : 'Could not start the payment');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _stay;
    return Scaffold(
      backgroundColor: AppTheme.canvas,
      body: GuestCanvas(
        child: Column(children: [
          _topBar(),
          Expanded(
            child: s == null
                ? Center(
                    child: _error == null
                        ? const CircularProgressIndicator()
                        : Padding(
                            padding: const EdgeInsets.all(24),
                            child: Text(_error!, textAlign: TextAlign.center, style: AppFonts.sans(fontSize: 17, color: AppTheme.muted)),
                          ),
                  )
                : LayoutBuilder(builder: (context, c) {
                    final wide = c.maxWidth >= 960;
                    final pad = c.maxWidth >= 560 ? 24.0 : 14.0;
                    // Checkout steps: the Stitch "Confirm your stay" page.
                    if (_step != _Step.browse && s['booking_mode'] != 'closed') {
                      final title = switch (_step) { _Step.details => 'Confirm your stay', _Step.pay => 'Complete your payment', _ => 'Your stay' };
                      final main = GlassCard(radius: 24, padding: const EdgeInsets.all(24), child: _panelBody(s));
                      return SingleChildScrollView(
                        padding: EdgeInsets.fromLTRB(pad, 24, pad, 40),
                        child: Center(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 1232),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                              const Eyebrow('Reservation summary'),
                              const SizedBox(height: 8),
                              Text(title, style: GuestText.headline(wide ? 44 : 30)),
                              const SizedBox(height: 24),
                              if (wide)
                                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                  Expanded(flex: 3, child: main),
                                  const SizedBox(width: 24),
                                  Expanded(flex: 2, child: _summaryCard(s)),
                                ])
                              else ...[
                                _summaryCard(s),
                                const SizedBox(height: 16),
                                main,
                              ],
                            ]),
                          ),
                        ),
                      );
                    }
                    if (!wide) {
                      return SingleChildScrollView(
                        padding: EdgeInsets.fromLTRB(pad, 16, pad, 30),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                          _gallery0(s, wide: false),
                          const SizedBox(height: 20),
                          _header(s, wide: false),
                          const SizedBox(height: 16),
                          _panel(s),
                          const SizedBox(height: 8),
                          _details(s, wide: false),
                        ]),
                      );
                    }
                    // Wide: gallery across the top, then details with the booking card on the right.
                    return SingleChildScrollView(
                      padding: EdgeInsets.fromLTRB(pad, 16, pad, 40),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1232),
                          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                            _gallery0(s, wide: true),
                            const SizedBox(height: 32),
                            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [_header(s, wide: true), _details(s, wide: true)])),
                              const SizedBox(width: 40),
                              SizedBox(width: 400, child: _panel(s)),
                            ]),
                          ]),
                        ),
                      ),
                    );
                  }),
          ),
        ]),
      ),
    );
  }

  void _toStays() {
    final nav = Navigator.of(context);
    if (nav.canPop()) {
      nav.pop();
    } else {
      nav.pushNamed('/stays');
    }
  }

  Widget _topBar() => Padding(
        padding: const EdgeInsets.only(bottom: 4),
        child: GuestNavBar(
          active: GuestNavLink.stays,
          trailing: TextButton.icon(key: const Key('back-to-stays'), onPressed: _toStays, icon: const Icon(Icons.travel_explore, size: 18), label: const Text('More stays')),
        ),
      );

  /// The stay, its photo and room — right column of the checkout.
  Widget _summaryCard(Map<String, dynamic> s) {
    final photos = (s['photos'] as List).cast<String>();
    final room = (s['rooms'] as List).cast<Map>().where((r) => (r['id'] as num).toInt() == _roomId).firstOrNull;
    return GlassCard(
      radius: 24,
      padding: const EdgeInsets.all(20),
      child: Row(children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: SizedBox(
            width: 88,
            height: 72,
            child: photos.isEmpty
                ? Container(color: const Color(0xFFE3EAF6), child: const Icon(Icons.home_work_outlined, color: AppTheme.forest))
                : Image.network(mediaUrl(photos.first), fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox()),
          ),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Eyebrow([s['city'], s['property_type']].where((e) => e != null && '$e'.isNotEmpty).join(' · ')),
            const SizedBox(height: 2),
            Text('${s['location'] ?? ''}'.isEmpty ? 'Your stay' : '${s['location']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: GuestText.headline(20)),
            if (room != null) Text('${room['name']}', style: GuestText.bodySm()),
          ]),
        ),
      ]),
    );
  }

  /// Photo gallery (Stitch: one large photo and a 2×2 grid).
  Widget _gallery0(Map<String, dynamic> s, {required bool wide}) {
    final photos = (s['photos'] as List).cast<String>();
    Widget img(int i) => GestureDetector(
          onTap: () => _gallery(photos, i),
          child: Image.network(mediaUrl(photos[i]), fit: BoxFit.cover, width: double.infinity, height: double.infinity,
              errorBuilder: (_, __, ___) => Container(color: const Color(0xFFE3EAF6), child: const Icon(Icons.image_outlined, color: AppTheme.muted))),
        );
    Widget gallery;
    if (photos.isEmpty) {
      gallery = Container(width: double.infinity, height: wide ? 320 : 220, color: const Color(0xFFE3EAF6), child: const Icon(Icons.home_work_outlined, size: 48, color: AppTheme.forest));
    } else if (wide && photos.length >= 5) {
      gallery = SizedBox(
        height: 460,
        child: Row(children: [
          Expanded(flex: 2, child: img(0)),
          const SizedBox(width: 8),
          Expanded(child: Column(children: [Expanded(child: img(1)), const SizedBox(height: 8), Expanded(child: img(2))])),
          const SizedBox(width: 8),
          Expanded(child: Column(children: [Expanded(child: img(3)), const SizedBox(height: 8), Expanded(child: img(4))])),
        ]),
      );
    } else {
      gallery = SizedBox(height: wide ? 460 : 260, child: img(0));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        TextButton.icon(onPressed: _toStays, icon: const Icon(Icons.arrow_back, size: 17), label: const Text('Back to search results')),
      ]),
      const SizedBox(height: 8),
      Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(24), border: Border.all(color: Colors.white), boxShadow: AppTheme.softShadow),
        child: Stack(children: [
          gallery,
          if (photos.length > 1)
            Positioned(
              right: 16,
              bottom: 16,
              child: ElevatedButton.icon(
                key: const Key('view-photos'),
                onPressed: () => _gallery(photos, 0),
                style: ElevatedButton.styleFrom(backgroundColor: Colors.white, foregroundColor: AppTheme.ink, minimumSize: const Size(0, 38), elevation: 2),
                icon: const Icon(Icons.photo_library_outlined, size: 18),
                label: Text('View all ${photos.length} photos'),
              ),
            ),
        ]),
      ),
    ]);
  }

  /// Eyebrow, title, place.
  Widget _header(Map<String, dynamic> s, {required bool wide}) {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Eyebrow([s['city'], s['property_type']].where((e) => e != null && '$e'.isNotEmpty).join(' · ')),
      const SizedBox(height: 8),
      Text(s['title'] as String, style: GuestText.headline(wide ? 44 : 30)),
      const SizedBox(height: 6),
      Row(children: [
        const Icon(Icons.location_on_outlined, size: 16, color: AppTheme.muted),
        const SizedBox(width: 4),
        Flexible(child: Text([s['location'], 'India'].where((e) => e != null && '$e'.isNotEmpty).join(', '), style: AppFonts.sans(color: AppTheme.muted, fontSize: 14))),
      ]),
    ]);
  }

  void _gallery(List<String> photos, int start) {
    final ctrl = PageController(initialPage: start);
    showDialog<void>(
      context: context,
      barrierColor: Colors.black87,
      builder: (ctx) => Dialog.fullscreen(
        backgroundColor: Colors.black,
        child: Stack(children: [
          PageView.builder(
            controller: ctrl,
            itemCount: photos.length,
            itemBuilder: (_, i) => InteractiveViewer(child: Center(child: Image.network(mediaUrl(photos[i]), fit: BoxFit.contain))),
          ),
          Positioned(
            top: 12,
            right: 12,
            child: IconButton(tooltip: 'Close', onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close, color: Colors.white)),
          ),
          Positioned(
            left: 8,
            top: 0,
            bottom: 0,
            child: Center(child: IconButton(onPressed: () => ctrl.previousPage(duration: const Duration(milliseconds: 250), curve: Curves.easeOut), icon: const Icon(Icons.chevron_left, color: Colors.white, size: 36))),
          ),
          Positioned(
            right: 8,
            top: 0,
            bottom: 0,
            child: Center(child: IconButton(onPressed: () => ctrl.nextPage(duration: const Duration(milliseconds: 250), curve: Curves.easeOut), icon: const Icon(Icons.chevron_right, color: Colors.white, size: 36))),
          ),
        ]),
      ),
    ).then((_) => ctrl.dispose());
  }

  Widget _section(String title, List<Widget> children, {Key? key}) => Column(key: key, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Divider(height: 56),
        Text(title, style: GuestText.headline(28)),
        const SizedBox(height: 14),
        ...children,
      ]);

  static const _labels = {'wifi': 'Wi-Fi', 'tv': 'TV', 'ac': 'AC', 'hot_water': 'Hot water', 'ev_charger': 'EV charger', 'bbq': 'BBQ grill'};

  static String _pretty(String v) =>
      _labels[v.toLowerCase()] ?? v.replaceAll('_', ' ').replaceFirstMapped(RegExp(r'^\w'), (m) => m[0]!.toUpperCase());

  Widget _details(Map<String, dynamic> s, {required bool wide}) {
    final amenities = (s['amenities'] as List).map((e) => _pretty('$e')).toList();
    final rules = (s['house_rules'] as Map?) ?? const {};
    final host = (s['host'] as Map?) ?? const {};
    final hostName = '${host['name'] ?? ''}'.trim();
    final joined = DateTime.tryParse('${host['joined'] ?? ''}');
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    final facts = [
      if ((s['max_guests'] as num? ?? 0) > 0) '${s['max_guests']} Guests',
      if (s['bedrooms'] != null) '${s['bedrooms']} Bedroom${s['bedrooms'] == 1 ? '' : 's'}',
      if (s['beds'] != null) '${s['beds']} Bed${s['beds'] == 1 ? '' : 's'}',
      if (s['bathrooms'] != null) '${s['bathrooms']} Bathroom${s['bathrooms'] == 1 ? '' : 's'}',
    ].join(' · ');
    final desc = '${s['description'] ?? ''}'.trim();
    final lat = (s['lat'] as num?)?.toDouble();
    final lng = (s['lng'] as num?)?.toDouble();
    final nightsLabel = _dates == null ? 'Select your dates' : '${_dates!.duration.inDays} night${_dates!.duration.inDays == 1 ? '' : 's'} in ${s['city'] ?? s['title']}';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        CircleAvatar(radius: 24, backgroundColor: AppTheme.sage, child: Text(hostName.isEmpty ? 'H' : hostName[0].toUpperCase(), style: AppFonts.sans(fontWeight: FontWeight.w700, color: AppTheme.forest))),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Entire ${'${s['property_type'] ?? 'stay'}'.toLowerCase()} hosted by ${hostName.isEmpty ? 'your host' : hostName}', style: AppFonts.sans(fontSize: 17, fontWeight: FontWeight.w600)),
            if (facts.isNotEmpty) Text(facts, style: AppFonts.sans(color: AppTheme.muted, fontSize: 13.5)),
          ]),
        ),
      ]),
      if (desc.isNotEmpty)
        _section('About this place', [
          Text(desc, maxLines: _showAllAbout ? null : 4, overflow: _showAllAbout ? null : TextOverflow.ellipsis, style: AppFonts.sans(fontSize: 15, height: 1.55)),
          if (desc.length > 260)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(onPressed: () => setState(() => _showAllAbout = !_showAllAbout), child: Text(_showAllAbout ? 'Show less' : 'Show more ›')),
            ),
        ]),
      if (amenities.isNotEmpty)
        _section('What this place offers', [
          Wrap(spacing: 0, runSpacing: 10, children: [
            for (final a in amenities.take(6))
              SizedBox(
                width: 260,
                child: Row(children: [const Icon(Icons.check_circle_outline, size: 20, color: AppTheme.forest), const SizedBox(width: 10), Expanded(child: Text(a))]),
              ),
          ]),
          if (amenities.length > 6)
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(top: 12),
                child: OutlinedButton(
                  key: const Key('all-amenities'),
                  onPressed: () => showDialog<void>(
                    context: context,
                    builder: (ctx) => AlertDialog(
                      title: const Text('What this place offers'),
                      content: SizedBox(
                        width: 420,
                        child: ListView(shrinkWrap: true, children: [
                          for (final a in amenities) ListTile(dense: true, leading: const Icon(Icons.check_circle_outline, color: AppTheme.forest), title: Text(a)),
                        ]),
                      ),
                      actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close'))],
                    ),
                  ),
                  child: Text('Show all ${amenities.length} amenities'),
                ),
              ),
            ),
        ]),
      _section('Choose your room', [for (final r in (s['rooms'] as List).cast<Map>()) _roomTile(r)]),
      _section(nightsLabel, [
        if (_dates != null) Text('${prettyDate(ymd(_dates!.start), year: true)} – ${prettyDate(ymd(_dates!.end), year: true)}', style: AppFonts.sans(color: AppTheme.muted)),
        if (_calStart != null) Text('Now pick your check-out day', style: AppFonts.sans(color: AppTheme.forest, fontWeight: FontWeight.w600)),
        const SizedBox(height: 10),
        _availabilityCalendar(wide),
      ], key: const Key('availability')),
      if (lat != null && lng != null)
        _section("Where you'll be", [
          SizedBox(
            height: 320,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: FlutterMap(
                options: MapOptions(initialCenter: LatLng(lat, lng), initialZoom: 13),
                children: [
                  TileLayer(urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', userAgentPackageName: 'in.co.bleiben'),
                  MarkerLayer(markers: [
                    Marker(point: LatLng(lat, lng), width: 44, height: 44, child: const Icon(Icons.location_on, color: AppTheme.forest, size: 44)),
                  ]),
                  const RichAttributionWidget(attributions: [TextSourceAttribution('OpenStreetMap contributors')]),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text('${s['location']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
        ]),
      if ('${s['cancellation_policy']}'.isNotEmpty)
        _section('Cancellation policy', [
          Text('${_pretty('${s['cancellation_policy']}')} policy', style: AppFonts.sans(fontWeight: FontWeight.w600)),
          if ('${s['cancellation_policy_text'] ?? ''}'.isNotEmpty) Text('${s['cancellation_policy_text']}', style: AppFonts.sans(color: AppTheme.muted, height: 1.5)),
        ]),
      _section('House rules', [
        if ('${s['check_in_time']}'.isNotEmpty) _rule(Icons.login, 'Check-in from ${s['check_in_time']}'),
        if ('${s['check_out_time']}'.isNotEmpty) _rule(Icons.logout, 'Check-out by ${s['check_out_time']}'),
        _rule(Icons.pets, rules['petsAllowed'] == true ? 'Pets allowed' : 'No pets'),
        _rule(Icons.smoke_free, rules['smokingAllowed'] == true ? 'Smoking allowed' : 'No smoking'),
        _rule(Icons.celebration_outlined, rules['partiesAllowed'] == true ? 'Parties and events allowed' : 'No parties or events'),
        if ('${rules['additionalRules'] ?? ''}'.isNotEmpty) _rule(Icons.info_outline, '${rules['additionalRules']}'),
      ]),
      _section('Host information', [
        Row(children: [
          CircleAvatar(radius: 26, backgroundColor: AppTheme.sage, child: Text(hostName.isEmpty ? 'H' : hostName[0].toUpperCase(), style: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 18, color: AppTheme.forest))),
          const SizedBox(width: 12),
          Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Hosted by ${hostName.isEmpty ? 'your host' : hostName}', style: AppFonts.sans(fontSize: 16, fontWeight: FontWeight.w600)),
            if (joined != null) Text('Joined in ${months[joined.month - 1]} ${joined.year}', style: AppFonts.sans(color: AppTheme.muted)),
          ]),
        ]),
        const SizedBox(height: 10),
        Text('Booked directly with the host · powered by Bleiben', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.hint)),
      ]),
    ]);
  }

  Widget _rule(IconData icon, String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(children: [Icon(icon, size: 20, color: AppTheme.inkSoft), const SizedBox(width: 10), Expanded(child: Text(text))]),
      );

  /// Two months (one on phones) with free / taken days; tap to choose dates.
  Widget _availabilityCalendar(bool wide) {
    final today = DateUtils.dateOnly(DateTime.now());
    final shown = wide ? 2 : 1;
    const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    Widget month(DateTime m) {
      final days = DateUtils.getDaysInMonth(m.year, m.month);
      final lead = DateTime(m.year, m.month).weekday % 7; // Sunday first
      final cells = <Widget>[
        for (final w in const ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
          Center(child: Text(w, style: AppFonts.sans(fontSize: 12, color: AppTheme.muted, fontWeight: FontWeight.w600))),
        for (var i = 0; i < lead; i++) const SizedBox(),
        for (var n = 1; n <= days; n++) _calDay(DateTime(m.year, m.month, n), today),
      ];
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${names[m.month - 1]} ${m.year}', textAlign: TextAlign.center, style: AppFonts.sans(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        GridView.count(crossAxisCount: 7, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), childAspectRatio: 1.15, children: cells),
      ]);
    }

    final canBack = !DateTime(_calMonth.year, _calMonth.month).isBefore(DateTime(today.year, today.month + 1));
    return Column(children: [
      Row(children: [
        IconButton(
          tooltip: 'Previous month',
          onPressed: canBack
              ? () {
                  setState(() => _calMonth = DateTime(_calMonth.year, _calMonth.month - 1));
                  _loadDays();
                }
              : null,
          icon: const Icon(Icons.chevron_left),
        ),
        const Spacer(),
        Wrap(spacing: 14, children: [
          _legend(AppTheme.forest, 'Selected'),
          _legend(Colors.white, 'Available', border: true),
          _legend(const Color(0xFFEDEBE7), 'Not available'),
        ]),
        const Spacer(),
        IconButton(
          tooltip: 'Next month',
          onPressed: () {
            setState(() => _calMonth = DateTime(_calMonth.year, _calMonth.month + 1));
            _loadDays();
          },
          icon: const Icon(Icons.chevron_right),
        ),
      ]),
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (var i = 0; i < shown; i++) ...[
          if (i > 0) const SizedBox(width: 28),
          Expanded(child: month(DateTime(_calMonth.year, _calMonth.month + i))),
        ],
      ]),
      if (_dates != null || _calStart != null)
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: () => setState(() {
              _dates = null;
              _calStart = null;
              _quotes = {};
              _roomId = null;
            }),
            child: const Text('Clear dates'),
          ),
        ),
    ]);
  }

  Widget _legend(Color c, String t, {bool border = false}) => Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 12, height: 12, decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(3), border: border ? Border.all(color: AppTheme.border) : null)),
        const SizedBox(width: 5),
        Text(t, style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
      ]);

  Widget _calDay(DateTime d, DateTime today) {
    final key = ymd(d);
    final info = _days[key];
    final past = d.isBefore(today);
    final taken = info != null && info['available'] != true;
    final start = _calStart ?? _dates?.start;
    final end = _calStart == null ? _dates?.end : null;
    final isEdge = start == d || end == d;
    final inside = start != null && end != null && d.isAfter(start) && d.isBefore(end);
    final enabled = !past && (!taken || (start != null && _calStart != null && d.isAfter(start)));
    return Padding(
      padding: const EdgeInsets.all(2),
      child: Material(
        color: isEdge
            ? AppTheme.forest
            : inside
                ? AppTheme.sage
                : past || taken
                    ? const Color(0xFFEDEBE7)
                    : Colors.white,
        borderRadius: BorderRadius.circular(8),
        child: InkWell(
          key: Key('cal-$key'),
          borderRadius: BorderRadius.circular(8),
          onTap: enabled ? () => _tapDay(d) : null,
          child: Center(
            child: Text('${d.day}',
                style: AppFonts.sans(
                  fontSize: 13.5,
                  fontWeight: isEdge ? FontWeight.w700 : FontWeight.w500,
                  color: isEdge ? Colors.white : past || taken ? AppTheme.hint : AppTheme.ink,
                  decoration: taken && !past ? TextDecoration.lineThrough : null,
                )),
          ),
        ),
      ),
    );
  }

  Widget _roomTile(Map r) {
    final id = (r['id'] as num).toInt();
    final q = _quotes[id];
    final selected = _roomId == id;
    final available = q?['available'] == true;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: GlassCard(
        padding: const EdgeInsets.all(16),
        border: Border.all(color: selected ? AppTheme.forest : Colors.white, width: selected ? 2 : 1),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Eyebrow(selected ? 'Selected' : 'Room option', color: selected ? AppTheme.forest : AppTheme.tertiary),
              const SizedBox(height: 6),
              Text(r['name'] as String, style: GuestText.headline(22)),
              Text('Up to ${r['max_guests']} guests · from ${money(r['price_from'] as num)} / night', style: AppFonts.sans(color: AppTheme.muted, fontSize: 13.5)),
              if (q != null)
                Text(
                  available ? '${q['nights']} night(s) · ${money(q['total'] as num)}' : (q['reason'] as String? ?? 'Not available'),
                  style: AppFonts.sans(fontWeight: FontWeight.w600, color: available ? AppTheme.forest : AppTheme.danger),
                ),
            ]),
          ),
          if (_step == _Step.browse)
            OutlinedButton(
              key: Key('select-room-$id'),
              onPressed: _dates == null
                  ? _pickDates
                  : available
                      ? () => setState(() => _roomId = id)
                      : null,
              child: Text(_dates == null ? 'Pick dates' : selected ? 'Selected' : 'Select'),
            ),
        ]),
      ),
    );
  }

  Widget _panel(Map<String, dynamic> s) {
    return GlassCard(key: const Key('booking-card'), radius: 24, padding: const EdgeInsets.all(22), child: _panelBody(s));
  }

  /// What the booking card / checkout shows for the current step.
  Widget _panelBody(Map<String, dynamic> s) {
    final mode = s['booking_mode'] as String;
    Widget card(Widget child) => child;
    if (mode == 'closed') {
      return card(Text("This stay isn't taking online bookings right now. Please contact the host.", style: AppFonts.sans(color: AppTheme.muted)));
    }
    switch (_step) {
      case _Step.done:
        return card(_doneView(mode));
      case _Step.pay:
        return card(_payView());
      case _Step.details:
        return card(_guestForm(mode));
      case _Step.browse:
        final q = _roomId == null ? null : _quotes[_roomId];
        final rooms = (s['rooms'] as List).cast<Map>();
        final fromPrice = rooms.map((r) => (r['price_from'] as num)).fold<num?>(null, (m, p) => m == null || p < m ? p : m) ?? 0;
        final perNight = q == null ? fromPrice : (q['total'] as num) / (q['nights'] as num);
        Widget box(String label, String value, VoidCallback onTap, Key key) => InkWell(
              key: key,
              onTap: onTap,
              borderRadius: BorderRadius.circular(10),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(border: Border.all(color: AppTheme.border), borderRadius: BorderRadius.circular(10)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(label, style: AppFonts.sans(fontSize: 11, fontWeight: FontWeight.w700, color: AppTheme.muted)),
                  Text(value, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontWeight: FontWeight.w600)),
                ]),
              ),
            );
        final guests = GuestCount(adults: _adults, children: _children, infants: _infants, pets: _pets);
        return card(Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text.rich(TextSpan(children: [
            TextSpan(text: q == null ? 'From ' : '', style: AppFonts.sans(color: AppTheme.muted)),
            TextSpan(text: money(perNight.round()), style: AppFonts.sans(fontSize: 24, fontWeight: FontWeight.w700)),
            TextSpan(text: ' / night', style: AppFonts.sans(color: AppTheme.muted)),
          ])),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: box('CHECK-IN', _dates == null ? 'Add date' : prettyDate(ymd(_dates!.start), year: true), _pickDates, const Key('pick-dates'))),
            const SizedBox(width: 8),
            Expanded(child: box('CHECK-OUT', _dates == null ? 'Add date' : prettyDate(ymd(_dates!.end), year: true), _pickDates, const Key('pick-checkout'))),
          ]),
          const SizedBox(height: 8),
          box('GUESTS', guests.label, _changeGuests, const Key('pick-guests')),
          if (_quoting) const Padding(padding: EdgeInsets.only(top: 8), child: LinearProgressIndicator(minHeight: 2)),
          if (_dates != null && !_quoting && _quotes.isNotEmpty && _quotes.values.every((x) => x['available'] != true))
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text('No rooms are free for these dates and guests. Try other dates.', style: AppFonts.sans(color: AppTheme.danger)),
            ),
          if (_dates != null && _roomId == null && _quotes.values.any((x) => x['available'] == true))
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Text(rooms.length == 1 ? 'Select the room below to continue.' : 'Choose a room below to continue.', style: AppFonts.sans(color: AppTheme.forest, fontWeight: FontWeight.w600)),
            ),
          if (q != null) ...[
            const Divider(height: 26),
            _line('${money((q['stay'] as num) / (q['nights'] as num))} × ${q['nights']} night${q['nights'] == 1 ? '' : 's'}', money(q['stay'] as num)),
            if ((q['extra_guest_charge'] as num) > 0) _line('Extra guests', money(q['extra_guest_charge'] as num)),
            const Divider(height: 18),
            _line('Total price', money(q['total'] as num), bold: true),
            if (mode == 'instant' && (s['advance_percent'] as num) > 0 && (s['advance_percent'] as num) < 100)
              Text('Pay ${s['advance_percent']}% now (${money(((q['total'] as num) * (s['advance_percent'] as num) / 100).ceil())}), the rest at the property.',
                  style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
          ],
          const SizedBox(height: 16),
          ElevatedButton(
            key: const Key('continue-booking'),
            style: ElevatedButton.styleFrom(minimumSize: const Size(0, 50)),
            onPressed: q != null
                ? () => setState(() => _step = _Step.details)
                : _dates == null
                    ? _pickDates
                    : null,
            child: Text(q != null
                ? (mode == 'instant' ? 'Complete booking' : 'Request to book')
                : _dates == null
                    ? 'Check availability'
                    : 'Select a room'),
          ),
          const SizedBox(height: 8),
          Text(mode == 'instant' ? 'You pay securely online; the booking is confirmed right away.' : "You won't be charged yet — the host confirms first.",
              textAlign: TextAlign.center, style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
        ]));
    }
  }

  Widget _line(String a, String b, {bool bold = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [
          Expanded(child: Text(a, style: AppFonts.sans(fontWeight: bold ? FontWeight.w700 : FontWeight.w400))),
          Text(b, style: AppFonts.sans(fontWeight: bold ? FontWeight.w700 : FontWeight.w500)),
        ]),
      );

  Widget _guestForm(String mode) {
    final q = _quotes[_roomId]!;
    final room = (_stay!['rooms'] as List).cast<Map>().firstWhere((r) => r['id'] == _roomId);
    return Form(
      key: _form,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          IconButton(tooltip: 'Back', onPressed: () => setState(() => _step = _Step.browse), icon: const Icon(Icons.arrow_back)),
          Text('Your details', style: AppFonts.sans(fontSize: 20, fontWeight: FontWeight.w700)),
        ]),
        Text('${room['name']} · ${prettyDate(ymd(_dates!.start))} → ${prettyDate(ymd(_dates!.end), year: true)} · ${money(q['total'] as num)}',
            style: AppFonts.sans(color: AppTheme.muted)),
        const SizedBox(height: 12),
        TextFormField(
          key: const Key('guest-name'),
          controller: _name,
          inputFormatters: InputRules.name,
          textCapitalization: TextCapitalization.words,
          autovalidateMode: AutovalidateMode.onUserInteraction,
          decoration: const InputDecoration(labelText: 'Full name', hintText: 'Letters only'),
          validator: InputRules.requiredName,
        ),
        const SizedBox(height: 10),
        TextFormField(
          key: const Key('guest-phone'),
          controller: _phone,
          keyboardType: TextInputType.phone,
          inputFormatters: InputRules.phone,
          autovalidateMode: AutovalidateMode.onUserInteraction,
          decoration: const InputDecoration(labelText: 'Phone (WhatsApp)', hintText: '+91 98765 43210'),
          validator: InputRules.requiredPhone,
        ),
        const SizedBox(height: 10),
        TextFormField(
          key: const Key('guest-email'),
          controller: _email,
          keyboardType: TextInputType.emailAddress,
          autovalidateMode: AutovalidateMode.onUserInteraction,
          inputFormatters: [FilteringTextInputFormatter.deny(RegExp(r'\s'))],
          decoration: const InputDecoration(labelText: 'Email (for your confirmation)', hintText: 'name@example.com'),
          validator: InputRules.optionalEmail,
        ),
        const SizedBox(height: 10),
        TextField(controller: _notes, maxLines: 2, decoration: const InputDecoration(labelText: 'Message to the host (optional)')),
        const SizedBox(height: 16),
        ElevatedButton(
          key: const Key('book-now'),
          onPressed: _busy ? null : _book,
          child: Text(_busy ? 'Please wait…' : mode == 'instant' ? 'Book and pay' : 'Send booking request'),
        ),
        const SizedBox(height: 6),
        Text(
          mode == 'instant' ? 'We hold the room for 15 minutes while you pay.' : 'The host confirms availability and contacts you to complete the booking.',
          style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted),
        ),
      ]),
    );
  }

  Widget _payView() {
    final left = _holdLeft;
    final expired = left == Duration.zero;
    final mm = left.inMinutes.toString().padLeft(2, '0');
    final ss = (left.inSeconds % 60).toString().padLeft(2, '0');
    final b = _booking!;
    final failed = _payMessage != null;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('Complete your payment', style: AppFonts.sans(fontSize: 20, fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      Text('Booking ${b['code']} · ${b['room']} · ${prettyDate(b['check_in'] as String)} → ${prettyDate(b['check_out'] as String, year: true)}',
          style: AppFonts.sans(color: AppTheme.muted)),
      const SizedBox(height: 12),
      Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: expired ? AppTheme.dangerSoft : AppTheme.warningSoft, borderRadius: BorderRadius.circular(10)),
        child: Text(
          expired ? 'Your hold has expired. Start again to check the dates.' : 'Room held for you: $mm:$ss left',
          key: const Key('hold-timer'),
          style: AppFonts.sans(fontWeight: FontWeight.w600, color: expired ? AppTheme.danger : AppTheme.warningInk),
        ),
      ),
      const SizedBox(height: 12),
      _line('Total stay', money(b['total'] as num)),
      _line('Pay now', money(b['amount_due_now'] as num), bold: true),
      if ((b['total'] as num) > (b['amount_due_now'] as num)) _line('Pay at the property', money((b['total'] as num) - (b['amount_due_now'] as num))),
      if (failed) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_payMessage!, style: AppFonts.sans(color: AppTheme.danger))),
      const SizedBox(height: 14),
      ElevatedButton(
        key: const Key('pay-now'),
        onPressed: _busy
            ? null
            : expired
                ? () => setState(() {
                      _step = _Step.browse;
                      _booking = null;
                      _quote();
                    })
                : failed
                    ? _retry
                    : _pay,
        child: Text(_busy ? 'Please wait…' : expired ? 'Start again' : failed ? 'Try again' : 'Pay ${money(b['amount_due_now'] as num)}'),
      ),
      if (_payment?['provider'] == 'test')
        Padding(padding: const EdgeInsets.only(top: 6), child: Text('Test mode: no real money is charged.', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted))),
    ]);
  }

  Widget _doneView(String mode) {
    final b = _booking!;
    final confirmed = b['status'] == 'confirmed';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Icon(confirmed ? Icons.check_circle : Icons.mark_email_read_outlined, color: AppTheme.forest, size: 44),
      const SizedBox(height: 8),
      Text(confirmed ? 'Booking confirmed!' : b['status'] == 'inquiry' ? 'Request sent' : 'Payment received',
          key: const Key('booking-done'), textAlign: TextAlign.center, style: AppFonts.sans(fontSize: 22, fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      Text(
        confirmed
            ? 'Your booking ${b['code']} is confirmed. ${_email.text.trim().isNotEmpty ? 'A confirmation is on its way to ${_email.text.trim()}.' : 'The host will send you the details.'}'
            : b['status'] == 'inquiry'
                ? 'The host will check availability and contact you on ${_phone.text.trim()}. Reference ${b['code']}.'
                : (_payMessage ?? ''),
        textAlign: TextAlign.center,
      ),
      const Divider(height: 26),
      _line('Stay', '${prettyDate(b['check_in'] as String)} → ${prettyDate(b['check_out'] as String, year: true)}'),
      _line('Room', '${b['room']}'),
      _line('Guests', '${b['adults']} adult(s)${(b['children'] as num) > 0 ? ', ${b['children']} child(ren)' : ''}'),
      _line('Total', money(b['total'] as num)),
      if (b['status'] == 'inquiry' && _payDirect != null) _payDirectCard(_payDirect!),
      if (confirmed) ...[
        _line('Paid', money(b['paid'] as num)),
        if ((b['balance'] as num) > 0) _line('Balance at the property', money(b['balance'] as num), bold: true),
      ],
    ]);
  }

  /// Pay the host directly: UPI QR + ID and bank transfer details.
  Widget _payDirectCard(Map<String, dynamic> p) {
    final upi = p['upi_id'] as String?;
    final amount = (p['amount'] as num?) ?? 0;
    final bank = (p['bank'] as Map?)?.cast<String, dynamic>();
    final upiLink = upi == null
        ? null
        : Uri(scheme: 'upi', host: 'pay', queryParameters: {
            'pa': upi,
            'pn': '${p['payee'] ?? ''}',
            'am': amount.toStringAsFixed(2),
            'cu': 'INR',
            'tn': 'Booking ${p['reference'] ?? ''}',
          }).toString();
    Widget copyRow(String label, String value) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(children: [
            SizedBox(width: 120, child: Text(label, style: AppFonts.sans(color: AppTheme.muted, fontSize: 13))),
            Expanded(child: SelectableText(value, style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 13.5))),
            IconButton(
              tooltip: 'Copy $label',
              visualDensity: VisualDensity.compact,
              icon: const Icon(Icons.copy_rounded, size: 16),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: value));
                _snack('$label copied');
              },
            ),
          ]),
        );
    return Container(
      key: const Key('pay-direct'),
      margin: const EdgeInsets.only(top: 14),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppTheme.successSoft, borderRadius: BorderRadius.circular(12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Pay the host directly', style: AppFonts.sans(fontSize: 16, fontWeight: FontWeight.w700)),
        Text('Pay ${money(amount)} to confirm faster. Mention ${p['reference']} in the payment note.',
            style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
        const SizedBox(height: 10),
        if (upiLink != null) ...[
          Center(
            child: Container(
              padding: const EdgeInsets.all(8),
              color: Colors.white,
              child: QrImageView(key: const Key('upi-qr'), data: upiLink, size: 150, backgroundColor: Colors.white),
            ),
          ),
          const SizedBox(height: 4),
          Center(child: Text('Scan with any UPI app', style: AppFonts.sans(fontSize: 12, color: AppTheme.muted))),
          copyRow('UPI ID', upi!),
        ],
        if (bank != null) ...[
          const Divider(height: 18),
          Text('Bank transfer', style: AppFonts.sans(fontWeight: FontWeight.w700)),
          copyRow('Account name', '${bank['beneficiary_name']}'),
          copyRow('Account number', '${bank['account_number']}'),
          copyRow('IFSC', '${bank['ifsc']}'),
          copyRow('Bank', '${bank['bank_name']} · ${bank['account_type']}'),
        ],
      ]),
    );
  }
}
