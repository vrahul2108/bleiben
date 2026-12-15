import 'package:flutter/material.dart';

import '../../core/widgets/page_layout.dart';
import '../../core/util/date_range.dart';
import '../../core/theme/app_fonts.dart';
import '../../core/theme/app_theme.dart';
import '../../core/util/download.dart';
import '../auth/auth_models.dart';
import '../bookings/booking_dialogs.dart';
import '../bookings/bookings_api.dart';

const _tabs = {
  'all': 'All',
  'upcoming': 'Upcoming',
  'arriving_soon': 'Arriving soon',
  'checking_in': 'Checking in today',
  'checking_out': 'Checking out today',
  'in_house': 'In house',
  'pending_payment': 'Payment pending',
  'completed': 'Completed',
  'cancelled': 'Cancelled',
  'offline': 'Offline',
};

const _paymentFilters = {'all': 'Any payment', 'pending': 'Pending', 'partial': 'Part paid', 'paid': 'Paid'};

const _tripLabels = {'upcoming': 'Upcoming', 'ongoing': 'Ongoing', 'completed': 'Completed', 'cancelled': 'Cancelled'};

/// Host Control Center → Reservations: every booking (direct, manual, OTA)
/// with tabs, search, filters, CSV export and the booking detail actions.
class ReservationsScreen extends StatefulWidget {
  const ReservationsScreen({super.key, required this.api, required this.membership});

  final BookingsApi api;
  final Membership membership;

  @override
  State<ReservationsScreen> createState() => _ReservationsScreenState();
}

class _ReservationsScreenState extends State<ReservationsScreen> {
  final _search = TextEditingController();
  String _tab = 'all';
  String _source = 'all';
  String _status = 'all';
  int? _propertyId;
  int? _roomId;

  /// 'bookings' or 'guests'.
  String _view = 'bookings';
  List<({int id, String title, List<({int id, String name, int maxGuests})> rooms})> _catalog = const [];
  String _payment = 'all';
  String _sort = 'check_in';
  DateTimeRange? _checkIn;
  int _page = 1;
  BookingPage? _data;
  String? _error;
  bool _loading = false;

  bool get _canBook => widget.membership.can('bookings.write');

  @override
  void initState() {
    super.initState();
    _load();
    widget.api.roomCatalog().then((c) {
      if (mounted) setState(() => _catalog = c);
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Map<String, String> get _query => {
        'tab': _tab,
        'q': _search.text.trim(),
        'source': _source == 'all' ? '' : _source,
        'status': _status == 'all' ? '' : _status,
        'property_id': _propertyId == null ? '' : '$_propertyId',
        'room_id': _roomId == null ? '' : '$_roomId',
        'payment': _payment == 'all' ? '' : _payment,
        'sort': _sort,
        'check_in_from': _checkIn == null ? '' : ymd(_checkIn!.start),
        'check_in_to': _checkIn == null ? '' : ymd(_checkIn!.end),
      };

  Future<void> _load({int page = 1}) async {
    setState(() {
      _loading = true;
      _error = null;
      _page = page;
    });
    try {
      final d = await widget.api.list({..._query, 'page': '$page', 'page_size': '25'});
      if (mounted) setState(() => _data = d);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _export() async {
    try {
      final csv = await widget.api.exportCsv(_query);
      final ok = downloadText('bleiben-reservations-${ymd(DateTime.now())}.csv', csv);
      if (mounted) showSnack(context, ok ? 'Export downloaded' : 'Export is available in the web app');
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    }
  }

  Future<void> _create() async {
    final b = await showCreateBookingDialog(context, api: widget.api);
    if (b == null || !mounted) return;
    showSnack(context, 'Booking ${b.code} created for ${b.guestName}');
    _load();
  }

  Future<void> _open(Booking b) async {
    final changed = await showBookingDetail(context, api: widget.api, bookingId: b.id, membership: widget.membership);
    if (changed == true) _load(page: _page);
  }

  bool get _filtered => _source != 'all' || _status != 'all' || _propertyId != null || _roomId != null || _payment != 'all' || _checkIn != null || _search.text.trim().isNotEmpty;

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final d = _data;
    return ListView(
      padding: EdgeInsets.symmetric(horizontal: wide ? 32 : 12, vertical: 20),
      children: [
        PageHeader(child: Row(children: [
          Expanded(child: Text('Reservations', style: AppFonts.sans(fontSize: 30, fontWeight: FontWeight.w600))),
          SegmentedButton<String>(
            key: const Key('reservations-view'),
            segments: const [ButtonSegment(value: 'bookings', label: Text('Bookings')), ButtonSegment(value: 'guests', label: Text('Guests'))],
            selected: {_view},
            onSelectionChanged: (v) => setState(() => _view = v.first),
          ),
          const SizedBox(width: 8),
          IconButton(tooltip: 'Export CSV', onPressed: _export, icon: const Icon(Icons.download_outlined)),
          if (_canBook)
            SizedBox(
              width: 210,
              child: ElevatedButton.icon(
                key: const Key('reservations-create'),
                onPressed: _create,
                icon: const Icon(Icons.add),
                label: const Text('Create booking'),
              ),
            ),
        ])),
        if (_view == 'guests') GuestsView(api: widget.api, membership: widget.membership) else ...[
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final e in _tabs.entries)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  key: Key('tab-${e.key}'),
                  label: Text('${e.value}${d == null ? '' : ' (${d.counts[e.key] ?? 0})'}'),
                  selected: _tab == e.key,
                  onSelected: (_) {
                    _tab = e.key;
                    _load();
                  },
                ),
              ),
          ]),
        ),
        const SizedBox(height: 12),
        Toolbar(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Wrap(spacing: 10, runSpacing: 10, crossAxisAlignment: WrapCrossAlignment.center, children: [
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: wide ? 460 : double.infinity),
              child: SizedBox(
            width: double.infinity,
            child: TextField(
              key: const Key('reservation-search'),
              controller: _search,
              textInputAction: TextInputAction.search,
              onSubmitted: (_) => _load(),
              decoration: const InputDecoration(hintText: 'Search guest, phone, email or booking ID', prefixIcon: Icon(Icons.search), isDense: true),
            ),
          ),
            ),
          OutlinedButton.icon(
            onPressed: () async {
              final now = DateTime.now();
              final r = await pickDateRange(
                context,
                firstDate: DateTime(now.year - 2),
                lastDate: DateTime(now.year + 2),
                initial: _checkIn,
                help: 'Check-in between',
              );
              if (r == null) return;
              _checkIn = r;
              _load();
            },
            icon: const Icon(Icons.date_range_outlined, size: 18),
            label: Text(_checkIn == null ? 'Check-in dates' : '${prettyDate(ymd(_checkIn!.start))} – ${prettyDate(ymd(_checkIn!.end))}'),
          ),
          if (_filtered)
            TextButton(
              onPressed: () {
                _search.clear();
                _source = 'all';
                _status = 'all';
                _propertyId = null;
                _roomId = null;
                _payment = 'all';
                _checkIn = null;
                _load();
              },
              child: const Text('Clear filters'),
            ),
          ]),
          const SizedBox(height: 12),
          FilterGrid(children: [
          _dropdown('Property', '${_propertyId ?? ''}', {'': 'All properties', for (final p in _catalog) '${p.id}': p.title}, (v) {
            _propertyId = int.tryParse(v);
            _roomId = null;
          }),
          _dropdown('Room', '${_roomId ?? ''}', {
            '': 'All rooms',
            for (final p in _catalog)
              if (_propertyId == null || p.id == _propertyId)
                for (final r in p.rooms) '${r.id}': '${p.title} · ${r.name}',
          }, (v) => _roomId = int.tryParse(v)),
          _dropdown('Booked via', _source, {'all': 'All channels', ...bookingSources}, (v) => _source = v),
          _dropdown('Status', _status, {'all': 'Any status', ...statusLabels}, (v) => _status = v),
          _dropdown('Payment', _payment, _paymentFilters, (v) => _payment = v),
          _dropdown('Sort', _sort, const {'check_in': 'Check-in date', 'booked': 'Newest booked'}, (v) => _sort = v),
          ]),
        ])),
        const SizedBox(height: 14),
        if (_loading) const LinearProgressIndicator(minHeight: 2),
        if (_error != null)
          Padding(padding: const EdgeInsets.all(20), child: Text(_error!, style: AppFonts.sans(color: AppTheme.danger)))
        else if (d != null && d.items.isEmpty)
          Padding(
            padding: const EdgeInsets.all(40),
            child: Center(
              child: Text(_filtered || _tab != 'all' ? 'No bookings match these filters.' : 'No bookings yet. Create one, or open the calendar to book dates.',
                  style: AppFonts.sans(color: AppTheme.muted)),
            ),
          )
        else if (d != null) ...[
          if (wide) _table(d.items) else for (final b in d.items) _card(b),
          const SizedBox(height: 12),
          Row(mainAxisAlignment: MainAxisAlignment.end, children: [
            Text('${(d.page - 1) * d.pageSize + 1}–${(d.page - 1) * d.pageSize + d.items.length} of ${d.total}',
                style: AppFonts.sans(color: AppTheme.muted)),
            IconButton(tooltip: 'Previous page', onPressed: d.page > 1 ? () => _load(page: d.page - 1) : null, icon: const Icon(Icons.chevron_left)),
            IconButton(
                tooltip: 'Next page',
                onPressed: d.page * d.pageSize < d.total ? () => _load(page: d.page + 1) : null,
                icon: const Icon(Icons.chevron_right)),
          ]),
        ],
        ],
      ],
    );
  }

  Widget _dropdown(String label, String value, Map<String, String> items, void Function(String) set) => SizedBox(
        child: DropdownButtonFormField<String>(
          initialValue: value,
          isExpanded: true,
          decoration: InputDecoration(labelText: label, isDense: true),
          items: [for (final e in items.entries) DropdownMenuItem(value: e.key, child: Text(e.value, overflow: TextOverflow.ellipsis))],
          onChanged: (v) {
            if (v == null) return;
            set(v);
            _load();
          },
        ),
      );

  static String _payLabel(String s) => switch (s) { 'paid' => 'Paid', 'partial' => 'Part paid', _ => 'Pending' };

  Widget _table(List<Booking> items) {
    TextStyle head = AppFonts.sans(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.muted);
    return Container(
      decoration: BoxDecoration(color: Colors.white, border: Border.all(color: AppTheme.border), borderRadius: BorderRadius.circular(AppTheme.radiusCard)),
      clipBehavior: Clip.antiAlias,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: DataTable(
          showCheckboxColumn: false,
          columnSpacing: 22,
          horizontalMargin: 16,
          headingTextStyle: head,
          columns: const [
            DataColumn(label: Text('Booking ID')),
            DataColumn(label: Text('Trip')),
            DataColumn(label: Text('Check-in')),
            DataColumn(label: Text('Property / room')),
            DataColumn(label: Text('Guest')),
            DataColumn(label: Text('Booked via')),
            DataColumn(label: Text('Payment')),
            DataColumn(label: Text('Amount'), numeric: true),
            DataColumn(label: Text('Guests'), numeric: true),
            DataColumn(label: Text('Status')),
          ],
          rows: [
            for (final b in items)
              DataRow(
                key: ValueKey(b.id),
                onSelectChanged: (_) => _open(b),
                cells: [
                  DataCell(Row(mainAxisSize: MainAxisSize.min, children: [
                    Text(b.code, style: AppFonts.sans(fontWeight: FontWeight.w600)),
                    if (b.imported) const Padding(padding: EdgeInsets.only(left: 6), child: Tooltip(message: 'Imported from a synced calendar', child: Icon(Icons.sync, size: 15, color: AppTheme.muted))),
                  ])),
                  DataCell(Text(_tripLabels[b.tripStatus] ?? b.tripStatus)),
                  DataCell(Text('${prettyDate(b.checkIn, year: true)}\n${b.nights} night(s)')),
                  DataCell(ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 220),
                      child: Text('${b.propertyTitle}\n${b.roomName}', overflow: TextOverflow.ellipsis, maxLines: 2))),
                  DataCell(Text('${b.guestName}${b.guestPhone.isEmpty ? '' : '\n${b.guestPhone}'}')),
                  DataCell(Text(b.sourceLabel.isEmpty ? (bookingSources[b.source] ?? b.source) : b.sourceLabel)),
                  DataCell(StatusPill(b.paymentStatus, label: _payLabel(b.paymentStatus))),
                  DataCell(Text('${money(b.total)}${b.balance > 0 ? '\nDue ${money(b.balance)}' : ''}', textAlign: TextAlign.right)),
                  DataCell(Text('${b.guests}')),
                  DataCell(StatusPill(b.status)),
                ],
              ),
          ],
        ),
      ),
    );
  }

  Widget _card(Booking b) => Card(
        margin: const EdgeInsets.only(bottom: 10),
        child: InkWell(
          borderRadius: BorderRadius.circular(AppTheme.radiusCard),
          onTap: () => _open(b),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(b.guestName, style: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 16))),
                StatusPill(b.status),
              ]),
              const SizedBox(height: 4),
              Text('${b.code} · ${b.propertyTitle} · ${b.roomName}', style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
              Text('${prettyDate(b.checkIn)} → ${prettyDate(b.checkOut)} · ${b.guests} guest(s) · ${bookingSources[b.source] ?? b.source}',
                  style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
              const SizedBox(height: 6),
              Row(children: [
                Text(money(b.total), style: AppFonts.sans(fontWeight: FontWeight.w600)),
                const SizedBox(width: 8),
                StatusPill(b.paymentStatus, label: _payLabel(b.paymentStatus)),
                if (b.balance > 0) ...[
                  const SizedBox(width: 8),
                  Text('Due ${money(b.balance)}', style: AppFonts.sans(fontSize: 13, color: AppTheme.warningInk)),
                ],
              ]),
            ]),
          ),
        ),
      );
}


/// Guest records built from bookings: contact, stays, nights, spend, history.
class GuestsView extends StatefulWidget {
  const GuestsView({super.key, required this.api, required this.membership});

  final BookingsApi api;
  final Membership membership;

  @override
  State<GuestsView> createState() => _GuestsViewState();
}

class _GuestsViewState extends State<GuestsView> {
  final _q = TextEditingController();
  Map<String, dynamic>? _d;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await widget.api.api.get('/api/bookings/guests/list?q=${Uri.encodeQueryComponent(_q.text.trim())}');
      if (mounted) setState(() => _d = (r as Map).cast());
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _open(Map g) async {
    final r = (await widget.api.api.get('/api/bookings/guests/detail?key=${Uri.encodeQueryComponent(g['key'] as String)}') as Map).cast<String, dynamic>();
    if (!mounted) return;
    final bookings = [for (final b in r['bookings'] as List) Booking.fromJson((b as Map).cast())];
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('${r['name']}${r['repeat'] == true ? ' · repeat guest' : ''}'),
        content: SizedBox(
          width: 560,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text([r['phone'], r['email']].where((x) => '$x'.isNotEmpty).join(' · ')),
            Text('${r['stays']} stay(s) · ${r['nights']} night(s) · paid ${money(r['spent'] as num)} · via ${(r['sources'] as List).join(', ')}', style: AppFonts.sans(color: AppTheme.muted)),
            const Divider(height: 20),
            Flexible(
              child: ListView(shrinkWrap: true, children: [
                for (final b in bookings)
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text('${b.code} · ${b.propertyTitle} · ${b.roomName}'),
                    subtitle: Text('${prettyDate(b.checkIn, year: true)} → ${prettyDate(b.checkOut)} · ${money(b.total)}'),
                    trailing: StatusPill(b.status),
                    onTap: () => showBookingDetail(context, api: widget.api, bookingId: b.id, membership: widget.membership),
                  ),
              ]),
            ),
          ]),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close'))],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    final items = ((d?['items'] as List?) ?? const []).cast<Map>();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: TextField(
          key: const Key('guest-search'),
          controller: _q,
          onSubmitted: (_) => _load(),
          decoration: const InputDecoration(hintText: 'Search guest name, phone or email', prefixIcon: Icon(Icons.search), isDense: true),
        ),
      ),
      const SizedBox(height: 12),
      if (d == null) Center(child: _error != null ? Text(_error!) : const CircularProgressIndicator()),
      if (d != null && items.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Center(child: Text('No guests yet. Guests appear here once they book.', style: AppFonts.sans(color: AppTheme.muted)))),
      for (final g in items)
        Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            key: Key('guest-${g['key']}'),
            onTap: () => _open(g),
            leading: CircleAvatar(backgroundColor: AppTheme.sand, child: Text('${g['name']}'.isEmpty ? '?' : '${g['name']}'[0].toUpperCase())),
            title: Text('${g['name']}${g['repeat'] == true ? '  ·  repeat guest' : ''}'),
            subtitle: Text('${[g['phone'], g['email']].where((x) => '$x'.isNotEmpty).join(' · ')}\n'
                '${g['bookings']} booking(s) · ${g['stays']} stay(s) · ${g['nights']} night(s)${g['last_stay'] != null ? ' · last stay ${prettyDate(g['last_stay'] as String, year: true)}' : ''}'),
            isThreeLine: true,
            trailing: Text(money(g['spent'] as num), style: AppFonts.sans(fontWeight: FontWeight.w700)),
          ),
        ),
      if (d != null) Text('${d['total']} guest(s)', style: AppFonts.sans(color: AppTheme.muted)),
    ]);
  }
}
