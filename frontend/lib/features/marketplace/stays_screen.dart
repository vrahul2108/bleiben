import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../../core/config/api_config.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_fonts.dart';
import '../../core/theme/app_theme.dart';
import '../../core/util/date_range.dart';
import '../bookings/bookings_api.dart' show money, prettyDate, ymd;
import '../home/home_sections.dart' show BleibenWordmark;

/// Guests for a search or a stay: adults (14+), children (2–13), infants, pets.
class GuestCount {
  const GuestCount({this.adults = 1, this.children = 0, this.infants = 0, this.pets = 0});

  final int adults;
  final int children;
  final int infants;
  final int pets;

  /// Who counts against a room's capacity (infants and pets don't).
  int get total => adults + children;

  String get label {
    final parts = ['$total guest${total == 1 ? '' : 's'}', if (infants > 0) '$infants infant${infants == 1 ? '' : 's'}', if (pets > 0) '$pets pet${pets == 1 ? '' : 's'}'];
    return parts.join(', ');
  }

  /// Only what differs from the default (1 adult), to keep links short.
  Map<String, String> get query => {
        if (adults != 1) 'adults': '$adults',
        if (children > 0) 'children': '$children',
        if (infants > 0) 'infants': '$infants',
        if (pets > 0) 'pets': '$pets',
      };

  static GuestCount fromQuery(Map<String, String> q) {
    int n(String k, int d, int min) => (int.tryParse(q[k] ?? '') ?? d).clamp(min, 30);
    return GuestCount(adults: n('adults', 1, 1), children: n('children', 0, 0), infants: n('infants', 0, 0), pets: n('pets', 0, 0));
  }
}

String mediaUrl(String url) => url.startsWith('http') ? url : '${ApiConfig.baseUrl}$url';

/// Guests popover: −/+ steppers like the reference.
Future<GuestCount?> pickGuests(BuildContext context, GuestCount initial, {int? max}) => showDialog<GuestCount>(
      context: context,
      builder: (_) => _GuestDialog(initial: initial, max: max),
    );

class _GuestDialog extends StatefulWidget {
  const _GuestDialog({required this.initial, this.max});

  final GuestCount initial;
  final int? max;

  @override
  State<_GuestDialog> createState() => _GuestDialogState();
}

class _GuestDialogState extends State<_GuestDialog> {
  late int _a = widget.initial.adults, _c = widget.initial.children, _i = widget.initial.infants, _p = widget.initial.pets;

  @override
  Widget build(BuildContext context) {
    final full = widget.max != null && _a + _c >= widget.max!;
    Widget row(String title, String sub, int v, int min, bool canAdd, ValueChanged<int> set, String key) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 15)),
                Text(sub, style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
              ]),
            ),
            IconButton(key: Key('$key-minus'), onPressed: v > min ? () => setState(() => set(v - 1)) : null, icon: const Icon(Icons.remove_circle_outline)),
            SizedBox(width: 26, child: Text('$v', textAlign: TextAlign.center, style: AppFonts.sans(fontWeight: FontWeight.w600))),
            IconButton(key: Key('$key-plus'), onPressed: canAdd ? () => setState(() => set(v + 1)) : null, icon: const Icon(Icons.add_circle_outline)),
          ]),
        );
    return AlertDialog(
      title: const Text('Guests'),
      content: SizedBox(
        width: 360,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          row('Adults', 'Age 14 or above', _a, 1, !full, (v) => _a = v, 'adults'),
          row('Children', 'Ages 2–13', _c, 0, !full, (v) => _c = v, 'children'),
          row('Infants', 'Under 2 years', _i, 0, _i < 10, (v) => _i = v, 'infants'),
          row('Pets', 'Bringing a pet?', _p, 0, _p < 5, (v) => _p = v, 'pets'),
          if (widget.max != null)
            Align(
              alignment: Alignment.centerLeft,
              child: Text('This stay takes up to ${widget.max} guests (infants and pets not counted).',
                  style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
            ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        ElevatedButton(
          key: const Key('guests-apply'),
          onPressed: () => Navigator.pop(context, GuestCount(adults: _a, children: _c, infants: _i, pets: _p)),
          child: const Text('Apply'),
        ),
      ],
    );
  }
}

/// "Book your stay": every host's live stays — search, chips, filters,
/// sort, cards and a map with price pins (homyhuts /stays + /search).
class StaysScreen extends StatefulWidget {
  const StaysScreen({super.key, required this.api, this.initialQuery = const {}});

  final ApiClient api;
  final Map<String, String> initialQuery;

  @override
  State<StaysScreen> createState() => _StaysScreenState();
}

class _StaysScreenState extends State<StaysScreen> {
  late final _where = TextEditingController(text: widget.initialQuery['q'] ?? '');
  late String _city = widget.initialQuery['city'] ?? '';
  DateTimeRange? _dates;
  late GuestCount _guests = GuestCount.fromQuery(widget.initialQuery);
  late String _type = widget.initialQuery['type'] ?? '';
  late int _bedrooms = int.tryParse(widget.initialQuery['bedrooms'] ?? '') ?? 0;
  late double? _minPrice = double.tryParse(widget.initialQuery['min_price'] ?? '');
  late double? _maxPrice = double.tryParse(widget.initialQuery['max_price'] ?? '');
  late bool _instant = widget.initialQuery['instant'] == 'true';
  late String _sort = widget.initialQuery['sort'] ?? 'recommended';
  bool _showMap = true;

  Map<String, dynamic>? _filters;
  final List<Map<String, dynamic>> _items = [];
  int _total = 0;
  int _page = 1;
  bool _loading = false;
  String? _error;
  int _generation = 0;

  static const _sorts = {'recommended': 'Top picks', 'price_asc': 'Price: low to high', 'price_desc': 'Price: high to low', 'newest': 'Newest'};

  @override
  void initState() {
    super.initState();
    final a = DateTime.tryParse(widget.initialQuery['checkin'] ?? '');
    final b = DateTime.tryParse(widget.initialQuery['checkout'] ?? '');
    final today = DateUtils.dateOnly(DateTime.now());
    if (a != null && b != null && b.isAfter(a) && !a.isBefore(today)) _dates = DateTimeRange(start: a, end: b);
    widget.api.get('/api/public/marketplace/filters').then((f) {
      if (mounted) setState(() => _filters = (f as Map).cast());
    }).catchError((Object _) {});
    // After the first frame, so the URL check can see whether this page is on top.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _search();
    });
  }

  @override
  void dispose() {
    _where.dispose();
    super.dispose();
  }

  Map<String, String> get _query => {
        if (_where.text.trim().isNotEmpty) 'q': _where.text.trim(),
        if (_city.isNotEmpty) 'city': _city,
        if (_dates != null) 'checkin': ymd(_dates!.start),
        if (_dates != null) 'checkout': ymd(_dates!.end),
        ..._guests.query,
        if (_guests.total > 1) 'guests': '${_guests.total}',
        if (_type.isNotEmpty) 'type': _type,
        if (_bedrooms > 0) 'bedrooms': '$_bedrooms',
        if (_minPrice != null) 'min_price': _minPrice!.round().toString(),
        if (_maxPrice != null) 'max_price': _maxPrice!.round().toString(),
        if (_instant) 'instant': 'true',
        if (_sort != 'recommended') 'sort': _sort,
      };

  /// Keeps the address bar at /stays?… so a search can be shared or refreshed.
  void _syncUrl() {
    // Only when this page is on screen (not under a stay page opened from a link).
    if (!kIsWeb || ModalRoute.of(context)?.isCurrent == false) return;
    final q = _query..remove('guests');
    final uri = Uri(path: '/stays', queryParameters: q.isEmpty ? null : q);
    SystemNavigator.routeInformationUpdated(uri: uri, replace: true);
  }

  Future<void> _search({bool more = false}) async {
    final gen = ++_generation;
    setState(() {
      _loading = true;
      _error = null;
      if (!more) {
        _page = 1;
        _items.clear();
      }
    });
    if (!more) _syncUrl();
    try {
      final q = {..._query, 'page': '$_page', 'page_size': '24'};
      final r = (await widget.api.get('/api/public/marketplace/stays?${Uri(queryParameters: q).query}') as Map).cast<String, dynamic>();
      if (!mounted || gen != _generation) return;
      setState(() {
        _items.addAll([for (final i in r['items'] as List) (i as Map).cast<String, dynamic>()]);
        _total = (r['total'] as num).toInt();
      });
    } on ApiException catch (e) {
      if (mounted && gen == _generation) setState(() => _error = e.message);
    } catch (_) {
      if (mounted && gen == _generation) setState(() => _error = "We couldn't load stays. Check your connection and try again.");
    } finally {
      if (mounted && gen == _generation) setState(() => _loading = false);
    }
  }

  void _open(Map<String, dynamic> s) {
    final q = {if (_dates != null) 'checkin': ymd(_dates!.start), if (_dates != null) 'checkout': ymd(_dates!.end), ..._guests.query};
    Navigator.of(context).pushNamed('/p/${s['slug']}?${Uri(queryParameters: q).query}');
  }

  Future<void> _pickDates() async {
    final now = DateTime.now();
    final r = await pickDateRange(
      context,
      initial: _dates,
      firstDate: DateTime(now.year, now.month, now.day),
      lastDate: now.add(const Duration(days: 540)),
      help: 'When are you travelling?',
      startLabel: 'Check-in',
      endLabel: 'Check-out',
      requireNights: true,
    );
    if (r == null) return;
    setState(() => _dates = r);
    _search();
  }

  Future<void> _pickGuests() async {
    final g = await pickGuests(context, _guests);
    if (g == null) return;
    setState(() => _guests = g);
    _search();
  }

  Future<void> _pickPrice() async {
    final p = (_filters?['price'] as Map?) ?? const {};
    final minC = TextEditingController(text: _minPrice?.round().toString() ?? '');
    final maxC = TextEditingController(text: _maxPrice?.round().toString() ?? '');
    final r = await showDialog<(double?, double?)>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Price per night'),
        content: SizedBox(
          width: 360,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (p['max'] != null && (p['max'] as num) > 0)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text('Stays range from ${money(p['min'] as num)} to ${money(p['max'] as num)} a night.', style: AppFonts.sans(color: AppTheme.muted)),
              ),
            Row(children: [
              Expanded(
                child: TextField(
                  key: const Key('price-min'),
                  controller: minC,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(labelText: 'Minimum (₹)'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: TextField(
                  key: const Key('price-max'),
                  controller: maxC,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(labelText: 'Maximum (₹)'),
                ),
              ),
            ]),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, (null, null)), child: const Text('Clear')),
          ElevatedButton(
            key: const Key('price-apply'),
            onPressed: () => Navigator.pop(ctx, (double.tryParse(minC.text), double.tryParse(maxC.text))),
            child: const Text('Apply'),
          ),
        ],
      ),
    );
    minC.dispose();
    maxC.dispose();
    if (r == null) return;
    setState(() => (_minPrice = r.$1, _maxPrice = r.$2));
    _search();
  }

  bool get _anyFilter => _type.isNotEmpty || _bedrooms > 0 || _minPrice != null || _maxPrice != null || _instant;

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final wide = width >= 1100;
    final pad = width >= 900 ? 32.0 : 14.0;
    return Scaffold(
      backgroundColor: Colors.white,
      body: Column(children: [
        _topBar(pad),
        Expanded(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Expanded(
              child: CustomScrollView(slivers: [
                SliverToBoxAdapter(
                  child: Padding(
                    padding: EdgeInsets.fromLTRB(pad, 18, pad, 0),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Text('Book your stay', textAlign: TextAlign.center, style: AppFonts.display(fontSize: width >= 700 ? 34 : 26, fontWeight: FontWeight.w600)),
                      const SizedBox(height: 4),
                      Text('Homestays, villas and cottages booked directly with their hosts.',
                          textAlign: TextAlign.center, style: AppFonts.sans(color: AppTheme.muted)),
                      const SizedBox(height: 16),
                      Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 860), child: _searchBar(width))),
                      const SizedBox(height: 16),
                      _cityChips(),
                      const SizedBox(height: 10),
                      _filterRow(wide),
                      const Divider(height: 24),
                      _resultHeader(),
                      const SizedBox(height: 12),
                    ]),
                  ),
                ),
                if (_error != null)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.all(40),
                      child: Column(children: [
                        Text(_error!, textAlign: TextAlign.center, style: AppFonts.sans(color: AppTheme.danger)),
                        TextButton(onPressed: _search, child: const Text('Try again')),
                      ]),
                    ),
                  )
                else if (_items.isEmpty && !_loading)
                  SliverToBoxAdapter(child: _empty())
                else
                  SliverPadding(
                    padding: EdgeInsets.symmetric(horizontal: pad),
                    sliver: SliverGrid(
                      gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
                        maxCrossAxisExtent: 330,
                        mainAxisSpacing: 22,
                        crossAxisSpacing: 18,
                        childAspectRatio: width < 420 ? 0.82 : 0.78,
                      ),
                      delegate: SliverChildBuilderDelegate((_, i) => _StayCard(stay: _items[i], dated: _dates != null, onOpen: () => _open(_items[i])), childCount: _items.length),
                    ),
                  ),
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 24),
                    child: Center(
                      child: _loading
                          ? const CircularProgressIndicator()
                          : _items.length < _total
                              ? OutlinedButton(
                                  key: const Key('load-more'),
                                  onPressed: () {
                                    _page++;
                                    _search(more: true);
                                  },
                                  child: const Text('Show more stays'),
                                )
                              : const SizedBox.shrink(),
                    ),
                  ),
                ),
              ]),
            ),
            if (wide && _showMap)
              SizedBox(width: width * 0.36, child: _StaysMap(key: ValueKey(_items.map((e) => e['slug']).join(',')), stays: _items, onOpen: _open)),
          ]),
        ),
      ]),
    );
  }

  Widget _topBar(double pad) => Container(
        padding: EdgeInsets.symmetric(horizontal: pad, vertical: 12),
        decoration: const BoxDecoration(color: Colors.white, border: Border(bottom: BorderSide(color: AppTheme.border))),
        child: SafeArea(
          bottom: false,
          child: Row(children: [
            InkWell(onTap: () => Navigator.of(context).pushNamedAndRemoveUntil('/', (_) => false), child: const BleibenWordmark()),
            const Spacer(),
            TextButton(onPressed: () => Navigator.of(context).pushNamedAndRemoveUntil('/', (_) => false), child: const Text('List your property')),
          ]),
        ),
      );

  Widget _searchBar(double width) {
    final cities = [for (final c in (_filters?['cities'] as List?) ?? const []) '${(c as Map)['name']}'];
    final narrow = width < 700;
    Widget cell(String label, String value, VoidCallback onTap, Key key) => InkWell(
          key: key,
          onTap: onTap,
          borderRadius: BorderRadius.circular(40),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(label, style: AppFonts.sans(fontSize: 11.5, fontWeight: FontWeight.w700)),
              Text(value, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: 14, color: AppTheme.muted)),
            ]),
          ),
        );
    final where = Autocomplete<String>(
      initialValue: TextEditingValue(text: _where.text),
      optionsBuilder: (v) {
        final t = v.text.trim().toLowerCase();
        if (t.isEmpty) return cities.take(8);
        return cities.where((c) => c.toLowerCase().contains(t)).take(8);
      },
      onSelected: (v) {
        _where.text = v;
        _search();
      },
      fieldViewBuilder: (context, c, focus, onSubmit) {
        c.addListener(() => _where.text = c.text);
        return TextField(
          key: const Key('stays-where'),
          controller: c,
          focusNode: focus,
          textInputAction: TextInputAction.search,
          onSubmitted: (_) => _search(),
          decoration: const InputDecoration(
            border: InputBorder.none,
            enabledBorder: InputBorder.none,
            focusedBorder: InputBorder.none,
            filled: false,
            labelText: 'Where',
            hintText: 'Search destination or property',
            isDense: true,
          ),
        );
      },
    );
    final dates = cell(
      'Dates',
      _dates == null ? 'Add dates' : '${prettyDate(ymd(_dates!.start))} – ${prettyDate(ymd(_dates!.end))}',
      _pickDates,
      const Key('stays-dates'),
    );
    final guests = cell('Guests', _guests.label, _pickGuests, const Key('stays-guests'));
    final go = Padding(
      padding: const EdgeInsets.all(6),
      child: IconButton.filled(
        key: const Key('stays-search'),
        style: IconButton.styleFrom(backgroundColor: AppTheme.forest, minimumSize: const Size(48, 48)),
        tooltip: 'Search',
        onPressed: _search,
        icon: const Icon(Icons.search, color: Colors.white),
      ),
    );
    final deco = BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(narrow ? 18 : 40),
      border: Border.all(color: const Color(0xFFD8E0EC)),
      boxShadow: const [BoxShadow(color: Color(0x1426364B), blurRadius: 24, offset: Offset(0, 8)), BoxShadow(color: Color(0x0A26364B), blurRadius: 6, offset: Offset(0, 2))],
    );
    if (narrow) {
      return Container(
        decoration: deco,
        padding: const EdgeInsets.all(8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: where),
          const Divider(height: 1),
          Row(children: [Expanded(child: dates), Expanded(child: guests), go]),
        ]),
      );
    }
    return Container(
      decoration: deco,
      child: Row(children: [
        Expanded(flex: 4, child: Padding(padding: const EdgeInsets.only(left: 22), child: where)),
        const SizedBox(height: 36, child: VerticalDivider()),
        Expanded(flex: 3, child: dates),
        const SizedBox(height: 36, child: VerticalDivider()),
        Expanded(flex: 3, child: guests),
        go,
      ]),
    );
  }

  Widget _cityChips() {
    final cities = ((_filters?['cities'] as List?) ?? const []).cast<Map>();
    Widget chip(String key, String label, String? photo, int? count) {
      final selected = _city == key;
      return Padding(
        padding: const EdgeInsets.only(right: 14),
        child: InkWell(
          key: Key('city-${key.isEmpty ? 'all' : key}'),
          borderRadius: BorderRadius.circular(12),
          onTap: () {
            setState(() => _city = key);
            _search();
          },
          child: SizedBox(
            width: 84,
            child: Column(children: [
              Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: AppTheme.sage,
                  border: Border.all(color: selected ? AppTheme.forest : Colors.transparent, width: 2.5),
                  image: photo == null ? null : DecorationImage(image: NetworkImage(mediaUrl(photo)), fit: BoxFit.cover),
                ),
                child: photo == null ? const Icon(Icons.travel_explore, color: AppTheme.forest) : null,
              ),
              const SizedBox(height: 6),
              Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: 12.5, fontWeight: selected ? FontWeight.w700 : FontWeight.w500)),
              Container(height: 2, width: 28, margin: const EdgeInsets.only(top: 3), color: selected ? AppTheme.forest : Colors.transparent),
            ]),
          ),
        ),
      );
    }

    return SizedBox(
      height: 96,
      child: ListView(scrollDirection: Axis.horizontal, children: [
        chip('', 'All stays', null, null),
        for (final c in cities) chip('${c['name']}', '${c['name']}', c['photo'] as String?, (c['count'] as num?)?.toInt()),
      ]),
    );
  }

  Widget _filterRow(bool wide) {
    final types = ((_filters?['property_types'] as List?) ?? const []).cast<Map>();
    Widget pill(String label, {bool active = false, VoidCallback? onTap, Key? key, IconData icon = Icons.tune}) => Padding(
          padding: const EdgeInsets.only(right: 8, bottom: 8),
          child: OutlinedButton.icon(
            key: key,
            onPressed: onTap,
            style: OutlinedButton.styleFrom(
              backgroundColor: active ? AppTheme.sage : null,
              side: BorderSide(color: active ? AppTheme.forest : AppTheme.border),
              shape: const StadiumBorder(),
              visualDensity: VisualDensity.compact,
            ),
            icon: Icon(icon, size: 16),
            label: Text(label),
          ),
        );
    return Wrap(crossAxisAlignment: WrapCrossAlignment.center, children: [
      pill(
        _minPrice == null && _maxPrice == null ? 'Price' : '${_minPrice == null ? 'Up to' : money(_minPrice!)}${_maxPrice == null ? '+' : ' – ${money(_maxPrice!)}'}',
        active: _minPrice != null || _maxPrice != null,
        onTap: _pickPrice,
        key: const Key('filter-price'),
        icon: Icons.currency_rupee,
      ),
      PopupMenuButton<String>(
        key: const Key('filter-type'),
        tooltip: 'Property type',
        onSelected: (v) {
          setState(() => _type = v);
          _search();
        },
        itemBuilder: (_) => [
          const PopupMenuItem(value: '', child: Text('Any type')),
          for (final t in types) PopupMenuItem(value: '${t['name']}', child: Text('${t['name']} (${t['count']})')),
        ],
        child: IgnorePointer(child: pill(_type.isEmpty ? 'Property type' : _type, active: _type.isNotEmpty, onTap: () {}, icon: Icons.home_work_outlined)),
      ),
      PopupMenuButton<int>(
        key: const Key('filter-bedrooms'),
        tooltip: 'Bedrooms',
        onSelected: (v) {
          setState(() => _bedrooms = v);
          _search();
        },
        itemBuilder: (_) => [
          const PopupMenuItem(value: 0, child: Text('Any')),
          for (final n in [1, 2, 3, 4, 5]) PopupMenuItem(value: n, child: Text('$n+ bedrooms')),
        ],
        child: IgnorePointer(child: pill(_bedrooms == 0 ? 'Rooms & beds' : '$_bedrooms+ bedrooms', active: _bedrooms > 0, onTap: () {}, icon: Icons.bed_outlined)),
      ),
      pill('Instant booking', active: _instant, onTap: () {
        setState(() => _instant = !_instant);
        _search();
      }, key: const Key('filter-instant'), icon: Icons.bolt),
      if (_anyFilter)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: TextButton(
            onPressed: () {
              setState(() => (_type = '', _bedrooms = 0, _minPrice = null, _maxPrice = null, _instant = false));
              _search();
            },
            child: const Text('Clear filters'),
          ),
        ),
    ]);
  }

  Widget _resultHeader() {
    final place = _city.isNotEmpty ? _city : _where.text.trim();
    return Row(children: [
      Expanded(
        child: Text.rich(
          TextSpan(children: [
            TextSpan(text: place.isEmpty ? 'Stays across India' : 'Stays in $place', style: AppFonts.sans(fontSize: 17, fontWeight: FontWeight.w700)),
            TextSpan(text: '  ($_total ${_total == 1 ? 'property' : 'properties'})', style: AppFonts.sans(color: AppTheme.muted)),
          ]),
          key: const Key('stays-count'),
        ),
      ),
      PopupMenuButton<String>(
        key: const Key('stays-sort'),
        tooltip: 'Sort',
        initialValue: _sort,
        onSelected: (v) {
          setState(() => _sort = v);
          _search();
        },
        itemBuilder: (_) => [for (final e in _sorts.entries) PopupMenuItem(value: e.key, child: Text(e.value))],
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            const Icon(Icons.sort, size: 18),
            const SizedBox(width: 6),
            Text('Sort by: ${_sorts[_sort]}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
          ]),
        ),
      ),
      if (MediaQuery.sizeOf(context).width >= 1100)
        TextButton.icon(
          key: const Key('toggle-map'),
          onPressed: () => setState(() => _showMap = !_showMap),
          icon: Icon(_showMap ? Icons.map_outlined : Icons.map, size: 18),
          label: Text(_showMap ? 'Hide map' : 'Show map'),
        ),
    ]);
  }

  Widget _empty() => Padding(
        padding: const EdgeInsets.symmetric(vertical: 50, horizontal: 20),
        child: Column(children: [
          const Icon(Icons.travel_explore, size: 46, color: AppTheme.muted),
          const SizedBox(height: 10),
          Text('No stays match your search', style: AppFonts.sans(fontSize: 18, fontWeight: FontWeight.w600)),
          const SizedBox(height: 4),
          Text('Try other dates, fewer guests or clear a filter.', style: AppFonts.sans(color: AppTheme.muted)),
          const SizedBox(height: 10),
          TextButton(
            onPressed: () {
              _where.clear();
              setState(() => (_city = '', _dates = null, _type = '', _bedrooms = 0, _minPrice = null, _maxPrice = null, _instant = false));
              _search();
            },
            child: const Text('Show all stays'),
          ),
        ]),
      );
}

class _StayCard extends StatefulWidget {
  const _StayCard({required this.stay, required this.dated, required this.onOpen});

  final Map<String, dynamic> stay;
  final bool dated;
  final VoidCallback onOpen;

  @override
  State<_StayCard> createState() => _StayCardState();
}

class _StayCardState extends State<_StayCard> {
  final _pages = PageController();
  int _i = 0;
  bool _hover = false;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.stay;
    final photos = ((s['photos'] as List?) ?? const []).cast<String>();
    final facts = ['${s['guests']} Guests', if (s['bedrooms'] != null) '${s['bedrooms']} Bedroom${s['bedrooms'] == 1 ? '' : 's'}'].join(' · ');
    Widget arrow(IconData icon, VoidCallback onTap) => Material(
          color: Colors.white.withValues(alpha: .9),
          shape: const CircleBorder(),
          child: InkWell(customBorder: const CircleBorder(), onTap: onTap, child: Padding(padding: const EdgeInsets.all(4), child: Icon(icon, size: 18))),
        );
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 200),
        transform: Matrix4.translationValues(0, _hover ? -2 : 0, 0),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: const Color(0xFFD8E0EC)),
          boxShadow: _hover ? const [BoxShadow(color: Color(0x1426364B), blurRadius: 24, offset: Offset(0, 8)), BoxShadow(color: Color(0x0A26364B), blurRadius: 6, offset: Offset(0, 2))] : const [BoxShadow(color: Color(0x0D26364B), blurRadius: 2, offset: Offset(0, 1))],
        ),
        child: InkWell(
        key: Key('stay-${s['slug']}'),
        onTap: widget.onOpen,
        borderRadius: BorderRadius.circular(18),
        child: Padding(padding: const EdgeInsets.all(8), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          AspectRatio(
            aspectRatio: 1.12,
            child: ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Stack(fit: StackFit.expand, children: [
                if (photos.isEmpty)
                  Container(color: AppTheme.sage, child: const Icon(Icons.home_work_outlined, size: 40, color: AppTheme.forest))
                else
                  PageView.builder(
                    controller: _pages,
                    itemCount: photos.length,
                    onPageChanged: (i) => setState(() => _i = i),
                    itemBuilder: (_, i) => Image.network(mediaUrl(photos[i]), fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => Container(color: AppTheme.sage, child: const Icon(Icons.image_not_supported_outlined))),
                  ),
                if (s['instant_booking'] == true)
                  Positioned(
                    top: 10,
                    left: 10,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20)),
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        const Icon(Icons.bolt, size: 14, color: AppTheme.clay),
                        Text('Instant booking', style: AppFonts.sans(fontSize: 11.5, fontWeight: FontWeight.w700)),
                      ]),
                    ),
                  ),
                if (_hover && photos.length > 1) ...[
                  if (_i > 0)
                    Positioned(left: 8, top: 0, bottom: 0, child: Center(child: arrow(Icons.chevron_left, () => _pages.previousPage(duration: const Duration(milliseconds: 250), curve: Curves.easeOut)))),
                  if (_i < photos.length - 1)
                    Positioned(right: 8, top: 0, bottom: 0, child: Center(child: arrow(Icons.chevron_right, () => _pages.nextPage(duration: const Duration(milliseconds: 250), curve: Curves.easeOut)))),
                ],
                if (photos.length > 1)
                  Positioned(
                    bottom: 8,
                    left: 0,
                    right: 0,
                    child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      for (var k = 0; k < photos.length; k++)
                        Container(
                          width: 6,
                          height: 6,
                          margin: const EdgeInsets.symmetric(horizontal: 2),
                          decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: k == _i ? 1 : .55)),
                        ),
                    ]),
                  ),
              ]),
            ),
          ),
          const SizedBox(height: 8),
          Text('${s['title']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 15)),
          Text('${s['location']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppFonts.sans(color: AppTheme.muted, fontSize: 13)),
          Text(facts, style: AppFonts.sans(color: AppTheme.muted, fontSize: 13)),
          const SizedBox(height: 4),
          Text.rich(TextSpan(children: [
            TextSpan(text: money(s['price_per_night'] as num), style: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 15)),
            TextSpan(text: ' / night', style: AppFonts.sans(color: AppTheme.muted, fontSize: 13)),
          ])),
          if (widget.dated && s['total'] != null)
            Text('${money(s['total'] as num)} total · ${s['nights']} night${s['nights'] == 1 ? '' : 's'}',
                style: AppFonts.sans(color: AppTheme.muted, fontSize: 12.5, decoration: TextDecoration.underline)),
        ]),
      )),
      ),
    );
  }
}

/// OpenStreetMap with a price pin per stay; tap a pin to open the stay.
class _StaysMap extends StatelessWidget {
  const _StaysMap({super.key, required this.stays, required this.onOpen});

  final List<Map<String, dynamic>> stays;
  final void Function(Map<String, dynamic>) onOpen;

  @override
  Widget build(BuildContext context) {
    final pinned = stays.where((s) => s['lat'] is num && s['lng'] is num).toList();
    final points = [for (final s in pinned) LatLng((s['lat'] as num).toDouble(), (s['lng'] as num).toDouble())];
    return Container(
      decoration: const BoxDecoration(border: Border(left: BorderSide(color: AppTheme.border))),
      child: Stack(children: [
        FlutterMap(
          options: MapOptions(
            initialCenter: points.isEmpty ? const LatLng(22.5, 79.0) : points.first,
            initialZoom: points.isEmpty ? 4.3 : 11,
            initialCameraFit: points.length > 1 ? CameraFit.coordinates(coordinates: points, padding: const EdgeInsets.all(60), maxZoom: 13) : null,
          ),
          children: [
            TileLayer(urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', userAgentPackageName: 'in.co.bleiben'),
            MarkerLayer(markers: [
              for (final (i, s) in pinned.indexed)
                Marker(
                  point: points[i],
                  width: 96,
                  height: 34,
                  child: GestureDetector(
                    onTap: () => onOpen(s),
                    child: Center(
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(20),
                          boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 6, offset: Offset(0, 2))],
                        ),
                        child: Text(money(s['price_per_night'] as num), style: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 12.5)),
                      ),
                    ),
                  ),
                ),
            ]),
            const RichAttributionWidget(attributions: [TextSourceAttribution('OpenStreetMap contributors')]),
          ],
        ),
        if (points.isEmpty)
          Positioned(
            left: 12,
            right: 12,
            top: 12,
            child: Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
              child: Text('These stays have no map pin yet.', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
            ),
          ),
      ]),
    );
  }
}
