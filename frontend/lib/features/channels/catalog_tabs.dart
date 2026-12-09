part of 'channel_manager.dart';

// Channel Manager › Properties and Rooms & rates (Channex-style catalogue).
// Rooms = Channex room types; each room has its main rate plan plus any extra
// (manual or derived) plans, with cancellation policies and tax sets.

const _catBase = '$_base/catalog';
const _currencies = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'THB', 'AUD', 'CAD', 'JPY'];
const _timezones = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Bangkok', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];
const _roomFacilities = ['Air conditioning', 'Heating', 'Private bathroom', 'Balcony', 'Garden view', 'Sea view', 'Mountain view', 'Kitchenette', 'Mini fridge', 'TV', 'Wi-Fi', 'Work desk', 'Wardrobe', 'Hair dryer', 'Kettle', 'Bathtub', 'Iron', 'Safe'];
const _modifiers = [
  ('increase_by_percent', 'Increase by %'),
  ('decrease_by_percent', 'Decrease by %'),
  ('increase_by_amount', 'Increase by amount'),
  ('decrease_by_amount', 'Decrease by amount'),
];
const _taxLogic = ['percent', 'per_room', 'per_person', 'per_night', 'per_person_per_night', 'per_booking'];

String _labelOf(String s) {
  final t = s.replaceAll('_', ' ');
  return t.isEmpty ? t : t[0].toUpperCase() + t.substring(1);
}

String _numStr(dynamic v) => v == null ? '' : '$v';
final _digitsOnly = FilteringTextInputFormatter.digitsOnly;
final _decimalOnly = FilteringTextInputFormatter.allow(RegExp(r'[\d.]'));
final _signedDecimal = FilteringTextInputFormatter.allow(RegExp(r'[\d.\-]'));

Future<bool> _confirm(BuildContext context, String title, String message, String action) async =>
    await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(key: const Key('confirm-ok'), onPressed: () => Navigator.pop(ctx, true), child: Text(action)),
        ],
      ),
    ) ==
    true;

Widget _input(
  String label,
  String value,
  ValueChanged<String> onChanged, {
  Key? key,
  bool readOnly = false,
  List<TextInputFormatter>? formatters,
  TextInputType? keyboard,
  int maxLines = 1,
  int? maxLength,
  String? helper,
  String? prefix,
  String? suffix,
}) =>
    TextFormField(
      key: key ?? ValueKey('f-$label'),
      initialValue: value,
      readOnly: readOnly,
      enabled: !readOnly,
      inputFormatters: formatters,
      keyboardType: keyboard ?? (maxLines > 1 ? TextInputType.multiline : null),
      minLines: maxLines > 1 ? maxLines : null,
      maxLines: maxLines,
      maxLength: maxLength,
      decoration: InputDecoration(labelText: label, helperText: helper, helperMaxLines: 2, prefixText: prefix == null ? null : '$prefix ', suffixText: suffix, counterText: ''),
      onChanged: onChanged,
    );

Widget _select<T>(String label, T? value, List<(T, String)> options, ValueChanged<T?> onChanged, {Key? key}) => DropdownButtonFormField<T>(
      key: key ?? ValueKey('s-$label-$value'),
      initialValue: options.any((o) => o.$1 == value) ? value : null,
      isExpanded: true,
      decoration: InputDecoration(labelText: label),
      items: [for (final o in options) DropdownMenuItem(value: o.$1, child: Text(o.$2, overflow: TextOverflow.ellipsis))],
      onChanged: onChanged,
    );

Widget _section(String text) => Container(
      padding: const EdgeInsets.only(top: 6, bottom: 6),
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFDFE3D8)))),
      child: Text(text.toUpperCase(), style: AppFonts.sans(fontSize: 12.5, fontWeight: FontWeight.w700, color: AppTheme.muted, letterSpacing: .5)),
    );

Widget _row2(Widget a, Widget b) => Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(child: a), const SizedBox(width: 12), Expanded(child: b)]);

/// Two-option toggle, like Channex's Manual / Derived and Per Room / Per Person.
Widget _toggle(List<(String, String)> options, String value, ValueChanged<String> onChanged, {Set<String> disabled = const {}}) => SegmentedButton<String>(
      showSelectedIcon: false,
      style: const ButtonStyle(visualDensity: VisualDensity.compact),
      segments: [for (final o in options) ButtonSegment(value: o.$1, label: Text(o.$2), enabled: !disabled.contains(o.$1))],
      selected: {value},
      onSelectionChanged: (s) => onChanged(s.first),
    );

/// Right-hand drawer: title, optional tabs, scrolling body, Save pinned at the bottom.
class _Sheet extends StatelessWidget {
  const _Sheet({required this.title, required this.children, this.tabs, this.tab = 0, this.onTab, this.onSave, this.busy = false, this.error});
  final String title;
  final List<String>? tabs;
  final int tab;
  final ValueChanged<int>? onTab;
  final List<Widget> children;
  final VoidCallback? onSave;
  final bool busy;
  final String? error;

  @override
  Widget build(BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Container(
        padding: const EdgeInsets.fromLTRB(8, 10, 16, 10),
        decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFDFE3D8)))),
        child: Row(children: [
          IconButton(tooltip: 'Close', icon: const Icon(Icons.close), onPressed: () => Navigator.of(context).pop()),
          const SizedBox(width: 4),
          Expanded(child: Text(title, style: AppFonts.sans(fontSize: 17, fontWeight: FontWeight.w700))),
        ]),
      ),
      if (tabs != null)
        Container(
          height: 44,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFDFE3D8)))),
          child: Row(children: [
            for (var i = 0; i < tabs!.length; i++)
              InkWell(
                key: Key('sheet-tab-${tabs![i]}'),
                onTap: () => onTab?.call(i),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(border: Border(bottom: BorderSide(color: i == tab ? AppTheme.terra : Colors.transparent, width: 2))),
                  child: Text(tabs![i], style: AppFonts.sans(fontWeight: i == tab ? FontWeight.w600 : FontWeight.w500, color: i == tab ? AppTheme.forest : AppTheme.muted)),
                ),
              ),
          ]),
        ),
      Expanded(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
          children: [
            for (var i = 0; i < children.length; i++) ...[if (i > 0) const SizedBox(height: 14), children[i]],
          ],
        ),
      ),
      if (onSave != null)
        Container(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
          decoration: const BoxDecoration(border: Border(top: BorderSide(color: Color(0xFFDFE3D8)))),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            if (error != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(error!, style: AppFonts.sans(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.danger))),
            FilledButton(key: const Key('sheet-save'), onPressed: busy ? null : onSave, child: Text(busy ? 'Saving…' : 'Save')),
          ]),
        ),
    ]);
  }
}

// ═════════════════════════════ Properties ═════════════════════════════════════
class _PropertiesTab extends StatefulWidget {
  const _PropertiesTab({super.key, required this.api, required this.canWrite, required this.onChanged});
  final ApiClient api;
  final bool canWrite;
  final VoidCallback onChanged;

  @override
  State<_PropertiesTab> createState() => _PropertiesTabState();
}

class _PropertiesTabState extends State<_PropertiesTab> with _Loader {
  String _q = '';

  @override
  Future fetch() => widget.api.get('$_catBase/properties');

  Future<void> _edit(Map p) async {
    final saved = await showSideSheet<bool>(context, (_) => _PropertyEditor(api: widget.api, property: p, meta: data!), width: 620);
    if (saved == true) {
      load();
      widget.onChanged();
    }
  }

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final q = _q.trim().toLowerCase();
    final rows = ((data!['properties'] as List?) ?? const []).cast<Map>().where((p) => q.isEmpty || '${p['title']} ${p['city'] ?? ''}'.toLowerCase().contains(q)).toList();
    final head = AppFonts.sans(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.muted);
    return ListView(padding: const EdgeInsets.only(bottom: 32), children: [
      Row(children: [
        Expanded(child: TextField(decoration: const InputDecoration(labelText: 'Search', prefixIcon: Icon(Icons.search), isDense: true), onChanged: (v) => setState(() => _q = v))),
        const SizedBox(width: 8),
        OutlinedButton.icon(onPressed: load, icon: const Icon(Icons.refresh, size: 18), label: const Text('Refresh')),
      ]),
      const SizedBox(height: 12),
      if (rows.isEmpty)
        _empty(Icons.holiday_village_outlined, 'No properties', 'Create a property, publish it, then connect it to your channels.')
      else
        Container(
          decoration: _cardBox(),
          child: LayoutBuilder(
            builder: (context, c) => SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: ConstrainedBox(
                constraints: BoxConstraints(minWidth: c.maxWidth),
                child: DataTable(
                  key: const Key('cm-properties'),
                  headingRowHeight: 40,
                  columnSpacing: 24,
                  columns: [for (final h in ['Title', 'Location', 'Currency', 'Rooms', 'Channels', 'Actions']) DataColumn(label: Text(h.toUpperCase(), style: head))],
                  rows: [
                    for (final p in rows)
                      DataRow(cells: [
                        DataCell(Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                          Text('${p['title']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                          Text(p['status'] == 'activated' ? 'Published' : 'Draft', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                        ])),
                        DataCell(Text([p['city'], p['state'], p['country']].where((x) => x != null && '$x'.isNotEmpty).join(', ').ifEmpty('—'))),
                        DataCell(Text('${p['currency']}')),
                        DataCell(Text('${p['rooms']} room${p['rooms'] == 1 ? '' : 's'} · ${p['units']} unit${p['units'] == 1 ? '' : 's'}')),
                        DataCell(p['connected'] == true
                            ? Text('Connected', style: AppFonts.sans(color: AppTheme.success, fontWeight: FontWeight.w600))
                            : Text('Not connected', style: AppFonts.sans(color: AppTheme.muted))),
                        DataCell(TextButton.icon(
                          key: Key('prop-edit-${p['id']}'),
                          onPressed: widget.canWrite ? () => _edit(p) : null,
                          icon: const Icon(Icons.edit_outlined, size: 18),
                          label: const Text('Edit'),
                        )),
                      ]),
                  ],
                ),
              ),
            ),
          ),
        ),
    ]);
  }
}

extension on String {
  String ifEmpty(String other) => isEmpty ? other : this;
}

class _PropertyEditor extends StatefulWidget {
  const _PropertyEditor({required this.api, required this.property, required this.meta});
  final ApiClient api;
  final Map property;
  final Map meta;

  @override
  State<_PropertyEditor> createState() => _PropertyEditorState();
}

class _PropertyEditorState extends State<_PropertyEditor> {
  int _tab = 0;
  late final Map<String, dynamic> f;
  late final Map<String, dynamic> s;
  bool _busy = false;
  String? _err;

  @override
  void initState() {
    super.initState();
    final p = widget.property;
    f = {
      for (final k in ['title', 'currency', 'timezone', 'property_type', 'email', 'phone', 'website', 'country', 'state', 'city', 'address', 'zip_code', 'description', 'important_information']) k: p[k],
      'latitude': _numStr(p['latitude']),
      'longitude': _numStr(p['longitude']),
    };
    final ps = ((p['settings'] as Map?) ?? const {}).cast<String, dynamic>();
    s = {
      'allow_availability_autoupdate': ps['allow_availability_autoupdate'] != false,
      'min_stay_type': ps['min_stay_type'] ?? 'both',
      'min_price': _numStr(ps['min_price']),
      'max_price': _numStr(ps['max_price']),
    };
  }

  String? _validate() {
    String str(String k) => '${f[k] ?? ''}'.trim();
    if (str('title').isEmpty) return 'Enter the property title';
    if (str('email').isNotEmpty && !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(str('email'))) return 'Enter a valid email';
    if (str('phone').isNotEmpty && !RegExp(r'^[+\d][\d\s-]{5,}$').hasMatch(str('phone'))) return 'Enter a valid phone number';
    final lat = double.tryParse(str('latitude'));
    final lon = double.tryParse(str('longitude'));
    if (str('latitude').isNotEmpty && (lat == null || lat < -90 || lat > 90)) return 'Latitude must be between -90 and 90';
    if (str('longitude').isNotEmpty && (lon == null || lon < -180 || lon > 180)) return 'Longitude must be between -180 and 180';
    final lo = double.tryParse('${s['min_price']}');
    final hi = double.tryParse('${s['max_price']}');
    if (lo != null && hi != null && hi < lo) return 'Maximum price must be above the minimum price';
    return null;
  }

  Future<void> _save() async {
    final v = _validate();
    setState(() => _err = v);
    if (v != null) return;
    setState(() => _busy = true);
    try {
      final r = (await widget.api.put('$_catBase/properties/${widget.property['id']}', {
        ...f,
        'latitude': double.tryParse('${f['latitude']}'),
        'longitude': double.tryParse('${f['longitude']}'),
        'settings': {...s, 'min_price': double.tryParse('${s['min_price']}'), 'max_price': double.tryParse('${s['max_price']}')},
      })) as Map;
      if (!mounted) return;
      showSnack(context, r['push_error'] != null ? 'Saved. Channels not updated: ${r['push_error']}' : (r['pushed'] == true ? 'Saved and sent to your channels' : 'Saved'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _err = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    void set(String k, dynamic v) => f[k] = v;
    final types = ((widget.meta['property_types'] as List?) ?? const []).cast<String>();
    final cur = '${f['currency'] ?? 'INR'}';
    final children = switch (_tab) {
      0 => [
          _input('Title *', '${f['title'] ?? ''}', (v) => set('title', v), key: const Key('prop-title'), maxLength: 255),
          _select<String>('Property type', '${f['property_type'] ?? ''}', [('', 'Not set'), for (final t in types) (t, _labelOf(t))], (v) => setState(() => f['property_type'] = (v ?? '').isEmpty ? null : v)),
          _row2(
            _select<String>('Currency *', cur, [for (final c in _currencies) (c, c)], (v) => setState(() => f['currency'] = v)),
            _select<String>('Timezone *', '${f['timezone'] ?? 'Asia/Kolkata'}', [for (final z in _timezones) (z, z)], (v) => setState(() => f['timezone'] = v)),
          ),
          _input('Email', '${f['email'] ?? ''}', (v) => set('email', v), keyboard: TextInputType.emailAddress),
          _input('Phone', '${f['phone'] ?? ''}', (v) => set('phone', v), keyboard: TextInputType.phone),
          _input('Website', '${f['website'] ?? ''}', (v) => set('website', v), keyboard: TextInputType.url),
        ],
      1 => [
          _input('Country (2-letter code)', '${f['country'] ?? ''}', (v) => set('country', v.toUpperCase()), maxLength: 2,
              formatters: [FilteringTextInputFormatter.allow(RegExp('[A-Za-z]'))]),
          _input('State', '${f['state'] ?? ''}', (v) => set('state', v)),
          _input('City', '${f['city'] ?? ''}', (v) => set('city', v)),
          _input('Address', '${f['address'] ?? ''}', (v) => set('address', v)),
          _input('Zip code', '${f['zip_code'] ?? ''}', (v) => set('zip_code', v)),
          _row2(
            _input('Latitude', '${f['latitude']}', (v) => set('latitude', v), formatters: [_signedDecimal]),
            _input('Longitude', '${f['longitude']}', (v) => set('longitude', v), formatters: [_signedDecimal]),
          ),
        ],
      2 => [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Allow availability auto-update'),
            subtitle: const Text('Bookings lower availability on every channel automatically.'),
            value: s['allow_availability_autoupdate'] == true,
            onChanged: (v) => setState(() => s['allow_availability_autoupdate'] = v),
          ),
          _select<String>('Min stay type', '${s['min_stay_type']}', const [('both', 'Both (arrival and through)'), ('arrival', 'Arrival'), ('through', 'Through')], (v) => setState(() => s['min_stay_type'] = v)),
          _row2(
            _input('Min price', '${s['min_price']}', (v) => s['min_price'] = v, formatters: [_decimalOnly], prefix: cur),
            _input('Max price', '${s['max_price']}', (v) => s['max_price'] = v, formatters: [_decimalOnly], prefix: cur),
          ),
        ],
      _ => [
          _input('Description', '${f['description'] ?? ''}', (v) => set('description', v), maxLines: 5, maxLength: 5000),
          _input('Important information', '${f['important_information'] ?? ''}', (v) => set('important_information', v), maxLines: 4, maxLength: 5000),
          Text("${widget.property['photos']} photo${widget.property['photos'] == 1 ? '' : 's'}. Manage property photos from the property's page.", style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
        ],
    };
    return _Sheet(
      title: 'Edit property',
      tabs: const ['General', 'Location', 'Settings', 'Content'],
      tab: _tab,
      onTab: (i) => setState(() => _tab = i),
      onSave: _save,
      busy: _busy,
      error: _err,
      children: children,
    );
  }
}

// ═════════════════════════════ Rooms & rates ══════════════════════════════════
class _CatalogRooms extends StatefulWidget {
  const _CatalogRooms({super.key, required this.api, required this.property, required this.canWrite, required this.onConnect});
  final ApiClient api;
  final Map property;
  final bool canWrite;
  final VoidCallback onConnect;

  @override
  State<_CatalogRooms> createState() => _CatalogRoomsState();
}

class _CatalogRoomsState extends State<_CatalogRooms> with _Loader {
  String _q = '';
  dynamic _open;
  bool _busy = false;

  @override
  Future fetch() => widget.api.get('$_catBase/room-types?property_id=${widget.property['id']}');

  List<Map> get _rooms => ((data?['rooms'] as List?) ?? const []).cast<Map>();
  List<Map> get _allPlans => [
        for (final r in _rooms)
          for (final p in (r['rate_plans'] as List).cast<Map>()) {...p, 'room': r['title']},
      ];

  Future<void> _sheet(Widget child) async {
    final saved = await showSideSheet<bool>(context, (_) => child, width: 620);
    if (saved == true) load();
  }

  void _editRoom([Map? room]) => _sheet(_RoomEditor(api: widget.api, property: widget.property, room: room));
  void _editPlan(Map room, [Map? plan]) => _sheet(_RatePlanEditor(api: widget.api, property: widget.property, room: room, plan: plan, meta: data!, allPlans: _allPlans, onMetaChanged: load));

  Future<void> _removeRoom(Map room) async {
    if (!await _confirm(context, 'Remove ${room['title']}?', 'The room and its rate plans stop selling on every channel. Past bookings are kept.', 'Remove')) return;
    setState(() => _busy = true);
    try {
      await widget.api.delete('$_catBase/room-types/${room['id']}');
      if (mounted) showSnack(context, 'Room removed');
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _removePlan(Map plan) async {
    if (!await _confirm(context, 'Remove ${plan['title']}?', 'It stops selling on every channel.', 'Remove')) return;
    try {
      await widget.api.delete('$_catBase/rate-plans/${plan['id']}');
      if (mounted) showSnack(context, 'Rate plan removed');
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    }
  }

  Future<void> _fullSync() async {
    if (!await _confirm(context, 'Send everything again?',
        "Every room's next 500 days of availability, prices and stay rules go to your channels in one go. You can do this once a day.", 'Send everything')) {
      return;
    }
    setState(() => _busy = true);
    try {
      final r = (await widget.api.post('$_base/properties/${widget.property['id']}/full-sync', {})) as Map;
      if (mounted) showSnack(context, "Sent ${r['rooms']} room${r['rooms'] == 1 ? '' : 's'} · 500 days");
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _planLine(Map p) {
    final mode = p['rate_mode'] == 'derived'
        ? 'Derived · ${_modifiers.firstWhere((m) => m.$1 == (p['derived'] as Map?)?['modifier'], orElse: () => ('', '')).$2} ${(p['derived'] as Map?)?['value'] ?? ''}'
        : 'Manual';
    return [
      mode,
      p['sell_mode'] == 'per_person' ? 'Per person' : 'Per room',
      money(((p['rate_mode'] == 'derived' ? p['effective_rate'] : p['default_rate']) as num?) ?? 0),
      '${p['meal_label'] ?? ''}',
      if (p['cancellation_policy'] != null) '${p['cancellation_policy']}',
      if (p['tax_set'] != null) '${p['tax_set']}',
    ].where((x) => x.trim().isNotEmpty).join(' · ');
  }

  Widget _roomRow(Map r, bool connected) {
    final open = _open == r['id'];
    final plans = (r['rate_plans'] as List).cast<Map>();
    final cell = AppFonts.sans(fontSize: 14);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InkWell(
        key: Key('room-row-${r['id']}'),
        onTap: () => setState(() => _open = open ? null : r['id']),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(children: [
            Icon(open ? Icons.remove : Icons.add, size: 18),
            const SizedBox(width: 10),
            Expanded(
              flex: 4,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${r['title']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                if (r['synced'] != true && connected) Text('Not on channels yet', style: AppFonts.sans(fontSize: 12, color: AppTheme.warningInk)),
              ]),
            ),
            Expanded(flex: 2, child: Text('${r['count_of_rooms']}', style: cell)),
            Expanded(flex: 3, child: Text('A:${r['occ_adults']} C:${r['occ_children']} I:${r['occ_infants']}', style: cell)),
            if (widget.canWrite)
              PopupMenuButton<String>(
                key: Key('room-actions-${r['id']}'),
                enabled: !_busy,
                tooltip: 'Actions',
                onSelected: (v) => switch (v) {
                  'edit' => _editRoom(r),
                  'rate' => _editPlan(r),
                  _ => _removeRoom(r),
                },
                itemBuilder: (_) => [
                  const PopupMenuItem(value: 'edit', child: ListTile(dense: true, leading: Icon(Icons.edit_outlined), title: Text('Edit'))),
                  const PopupMenuItem(value: 'rate', child: ListTile(dense: true, leading: Icon(Icons.add), title: Text('Create rate'))),
                  PopupMenuItem(value: 'remove', child: ListTile(dense: true, leading: const Icon(Icons.delete_outline, color: AppTheme.danger), title: Text('Remove', style: AppFonts.sans(color: AppTheme.danger)))),
                ],
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Text('Actions', style: AppFonts.sans(fontWeight: FontWeight.w600, color: AppTheme.forest)),
                    const Icon(Icons.expand_more, size: 18, color: AppTheme.forest),
                  ]),
                ),
              ),
          ]),
        ),
      ),
      if (open)
        Container(
          color: AppTheme.paper,
          padding: const EdgeInsets.fromLTRB(40, 4, 12, 4),
          child: plans.isEmpty
              ? Padding(padding: const EdgeInsets.all(16), child: Center(child: Text('No Rate Plans found', style: AppFonts.sans(color: AppTheme.muted))))
              : Column(children: [
                  for (final p in plans)
                    Container(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFDFE3D8)))),
                      child: Row(children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Row(children: [
                              Flexible(child: Text('${p['title']}', style: AppFonts.sans(fontWeight: FontWeight.w600))),
                              if (p['is_primary'] == true) ...[const SizedBox(width: 8), _pill(_Tone.idle, 'Main plan')],
                            ]),
                            Text(_planLine(p), style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                          ]),
                        ),
                        if (widget.canWrite) ...[
                          IconButton(key: Key('plan-edit-${p['id']}'), tooltip: 'Edit', icon: const Icon(Icons.edit_outlined, size: 20), onPressed: () => _editPlan(r, p)),
                          if (p['is_primary'] != true)
                            IconButton(tooltip: 'Remove', icon: const Icon(Icons.delete_outline, size: 20, color: AppTheme.danger), onPressed: () => _removePlan(p)),
                        ],
                      ]),
                    ),
                ]),
        ),
      const Divider(height: 1, color: Color(0xFFDFE3D8)),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final prop = (data!['property'] as Map?) ?? const {};
    final connected = prop['connected'] == true;
    final q = _q.trim().toLowerCase();
    final shown = _rooms.where((r) => q.isEmpty || '${r['title']}'.toLowerCase().contains(q)).toList();
    final head = AppFonts.sans(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.muted);
    return RefreshIndicator(
      onRefresh: load,
      child: ListView(key: const Key('cm-rooms'), padding: const EdgeInsets.only(bottom: 32), children: [
        if (!connected) ...[
          _banner('Rooms and rates you set up here are sent to your channels as soon as you connect one.', icon: Icons.link_off, title: "${widget.property['title']} isn't on any channel yet"),
          Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: widget.onConnect, child: const Text('Connect a channel'))),
          const SizedBox(height: 8),
        ],
        Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          SizedBox(width: 280, child: TextField(decoration: const InputDecoration(labelText: 'Search', prefixIcon: Icon(Icons.search), isDense: true), onChanged: (v) => setState(() => _q = v))),
          OutlinedButton.icon(onPressed: load, icon: const Icon(Icons.refresh, size: 18), label: const Text('Refresh')),
          if (widget.canWrite && connected)
            OutlinedButton.icon(
              key: const Key('cm-full-sync'),
              onPressed: _busy ? null : _fullSync,
              icon: const Icon(Icons.cloud_sync_outlined, size: 18),
              label: Text(prop['full_sync_at'] != null ? 'Full sync (last ${_ago(prop['full_sync_at'] as String?)})' : 'Full sync'),
            ),
          if (widget.canWrite) FilledButton.icon(key: const Key('room-create'), onPressed: () => _editRoom(), icon: const Icon(Icons.add_circle_outline, size: 18), label: const Text('Create')),
        ]),
        const SizedBox(height: 8),
        Text('Day-by-day prices, blocks and stay rules are set in Calendar and sent to your channels within half a minute.', style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
        const SizedBox(height: 12),
        if (shown.isEmpty)
          _empty(Icons.bed_outlined, "You don't have any rooms yet", "It's a good time to create one.")
        else
          Container(
            decoration: _cardBox(),
            clipBehavior: Clip.antiAlias,
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(40, 12, 12, 10),
                child: Row(children: [
                  Expanded(flex: 4, child: Text('TITLE', style: head)),
                  Expanded(flex: 2, child: Text('COUNT OF ROOMS', style: head)),
                  Expanded(flex: 3, child: Text('OCCUPANCY', style: head)),
                  if (widget.canWrite) SizedBox(width: 96, child: Text('ACTIONS', style: head, textAlign: TextAlign.right)),
                ]),
              ),
              const Divider(height: 1, color: Color(0xFFDFE3D8)),
              for (final r in shown) _roomRow(r, connected),
            ]),
          ),
      ]),
    );
  }
}

// ── Room (room type) ──
class _RoomEditor extends StatefulWidget {
  const _RoomEditor({required this.api, required this.property, this.room});
  final ApiClient api;
  final Map property;
  final Map? room;

  @override
  State<_RoomEditor> createState() => _RoomEditorState();
}

class _RoomEditorState extends State<_RoomEditor> {
  int _tab = 0;
  late final Map<String, dynamic> f;
  bool _busy = false;
  int _uploading = 0;
  String? _err;

  @override
  void initState() {
    super.initState();
    final r = widget.room;
    f = {
      'title': r?['title'] ?? '',
      'room_kind': r?['room_kind'] ?? 'room',
      'count_of_rooms': _numStr(r?['count_of_rooms'] ?? 1),
      'occ_adults': _numStr(r?['occ_adults'] ?? 2),
      'occ_children': _numStr(r?['occ_children'] ?? 0),
      'occ_infants': _numStr(r?['occ_infants'] ?? 0),
      'description': r?['description'] ?? '',
      'facilities': [...((r?['facilities'] as List?) ?? const []).map((x) => '$x')],
      'photos': [...((r?['photos'] as List?) ?? const []).map((x) => '$x')],
    };
  }

  List<String> get _photos => f['photos'] as List<String>;
  List<String> get _facilities => f['facilities'] as List<String>;

  String? _validate() {
    if ('${f['title']}'.trim().isEmpty) return 'Enter the room title';
    if ((int.tryParse('${f['count_of_rooms']}') ?? 0) < 1) return 'Count of rooms must be at least 1';
    if ((int.tryParse('${f['occ_adults']}') ?? 0) < 1) return 'Adult spaces must be at least 1';
    if ('${f['occ_children']}'.isEmpty || '${f['occ_infants']}'.isEmpty) return 'Enter children and cot spaces (0 if none)';
    return null;
  }

  Future<void> _save() async {
    final v = _validate();
    setState(() {
      _err = v;
      if (v != null) _tab = 0;
    });
    if (v != null) return;
    setState(() => _busy = true);
    try {
      final body = {
        ...f,
        'property_id': widget.property['id'],
        for (final k in ['count_of_rooms', 'occ_adults', 'occ_children', 'occ_infants']) k: int.parse('${f[k]}'),
      };
      final r = (widget.room != null ? await widget.api.put('$_catBase/room-types/${widget.room!['id']}', body) : await widget.api.post('$_catBase/room-types', body)) as Map;
      if (!mounted) return;
      showSnack(context, r['push_error'] != null ? 'Saved. Channels not updated: ${r['push_error']}' : (widget.room != null ? 'Room saved' : 'Room created'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _err = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _upload() async {
    final files = await ImagePicker().pickMultiImage(maxWidth: 2400, imageQuality: 85);
    for (final file in files.take(10 - _photos.length)) {
      final bytes = await file.readAsBytes();
      if (bytes.length > 5 * 1024 * 1024) {
        if (mounted) setState(() => _err = '${file.name} is larger than 5 MB');
        continue;
      }
      if (!mounted) return;
      setState(() => _uploading++);
      try {
        final r = (await widget.api.post('/api/properties/${widget.property['id']}/photos', {'data': base64Encode(bytes)})) as Map;
        if (mounted) setState(() => _photos.add('${r['url']}'));
      } catch (e) {
        if (mounted) setState(() => _err = errorText(e));
      } finally {
        if (mounted) setState(() => _uploading--);
      }
    }
  }

  String _src(String url) => url.startsWith('/') ? '${ApiConfig.baseUrl}$url' : url;

  @override
  Widget build(BuildContext context) {
    void set(String k, dynamic v) => f[k] = v;
    final children = _tab == 0
        ? [
            _input('Property', '${widget.property['title']}', (_) {}, readOnly: true),
            _input('Title *', '${f['title']}', (v) => set('title', v), key: const Key('room-title'), maxLength: 60),
            _select<String>('Type of room', '${f['room_kind']}', const [('room', 'Room'), ('dorm', 'Dorm')], (v) => setState(() => f['room_kind'] = v)),
            _input('Count of rooms *', '${f['count_of_rooms']}', (v) => set('count_of_rooms', v), key: const Key('room-count'), formatters: [_digitsOnly], keyboard: TextInputType.number),
            _section('Occupancy settings'),
            Text('Adult beds can sleep adults and children; child beds are for children only. Example: a family room with 1 double bed and 2 single beds has 4 adult spaces and 0 children spaces.',
                style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
            _input('Adult spaces *', '${f['occ_adults']}', (v) => set('occ_adults', v), key: const Key('room-adults'), formatters: [_digitsOnly], keyboard: TextInputType.number, helper: 'Spaces where adults can sleep (children can sleep there too)'),
            _input('Children spaces *', '${f['occ_children']}', (v) => set('occ_children', v), key: const Key('room-children'), formatters: [_digitsOnly], keyboard: TextInputType.number, helper: 'Spaces where only children can sleep, e.g. child bunk beds'),
            _input('Cot spaces *', '${f['occ_infants']}', (v) => set('occ_infants', v), key: const Key('room-infants'), formatters: [_digitsOnly], keyboard: TextInputType.number, helper: 'Spaces where only infants can sleep, e.g. cot beds'),
          ]
        : [
            _input('Description', '${f['description']}', (v) => set('description', v), maxLines: 4, maxLength: 2000),
            Text('Facilities', style: AppFonts.sans(fontWeight: FontWeight.w600)),
            Wrap(spacing: 6, runSpacing: 6, children: [
              for (final x in _roomFacilities)
                FilterChip(
                  label: Text(x),
                  selected: _facilities.contains(x),
                  onSelected: (on) => setState(() => on ? _facilities.add(x) : _facilities.remove(x)),
                ),
            ]),
            Row(children: [
              Expanded(child: Text('Photos', style: AppFonts.sans(fontWeight: FontWeight.w600))),
              Text('${_photos.length} / 10', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
            ]),
            Wrap(spacing: 10, runSpacing: 10, children: [
              for (final p in _photos)
                Stack(children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: Image.network(_src(p), width: 120, height: 90, fit: BoxFit.cover, errorBuilder: (_, __, ___) => Container(width: 120, height: 90, color: AppTheme.paper)),
                  ),
                  Positioned(
                    top: 2,
                    right: 2,
                    child: Material(
                      color: Colors.white,
                      shape: const CircleBorder(),
                      child: InkWell(customBorder: const CircleBorder(), onTap: () => setState(() => _photos.remove(p)), child: const Padding(padding: EdgeInsets.all(3), child: Icon(Icons.close, size: 16))),
                    ),
                  ),
                ]),
              if (_photos.length < 10)
                InkWell(
                  key: const Key('room-add-photo'),
                  onTap: _uploading > 0 ? null : _upload,
                  borderRadius: BorderRadius.circular(8),
                  child: Container(
                    width: 120,
                    height: 90,
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(8), border: Border.all(color: const Color(0xFFDFE3D8), width: 1.5)),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      const Icon(Icons.add_circle_outline, color: AppTheme.forest),
                      const SizedBox(height: 4),
                      Text(_uploading > 0 ? 'Uploading…' : 'Add new photo', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.forest)),
                    ]),
                  ),
                ),
            ]),
          ];
    return _Sheet(
      title: widget.room != null ? 'Edit Room' : 'Create Room',
      tabs: const ['General', 'Content'],
      tab: _tab,
      onTab: (i) => setState(() => _tab = i),
      onSave: _save,
      busy: _busy || _uploading > 0,
      error: _err,
      children: children,
    );
  }
}

// ── Rate plan ──
const _weekdays = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const _dayFlags = [('closed_to_arrival', 'Closed To Arrival'), ('closed_to_departure', 'Closed To Departure'), ('stop_sell', 'Stop Sell')];
const _inheritKeys = [
  ('rate', 'Rate'),
  ('min_stay_arrival', 'Min Stay Arrival'),
  ('min_stay_through', 'Min Stay Through'),
  ('max_stay', 'Max Stay'),
  ('closed_to_arrival', 'Closed To Arrival'),
  ('closed_to_departure', 'Closed To Departure'),
  ('stop_sell', 'Stop Sell'),
];
List<bool> _week(Object? v) => List.generate(7, (i) => v is List ? (i < v.length && v[i] == true) : v == true);

/// Price of a derived plan from its parent's price (same maths as the server).
double _derivedPrice(num parent, String modifier, num value) {
  final p = parent.toDouble();
  final v = value.toDouble();
  final out = switch (modifier) {
    'increase_by_percent' => p * (1 + v / 100),
    'decrease_by_percent' => p * (1 - v / 100),
    'increase_by_amount' => p + v,
    'decrease_by_amount' => p - v,
    _ => p,
  };
  return out < 0 ? 0 : (out * 100).round() / 100;
}

class _RatePlanEditor extends StatefulWidget {
  const _RatePlanEditor({required this.api, required this.property, required this.room, this.plan, required this.meta, required this.allPlans, required this.onMetaChanged});
  final ApiClient api;
  final Map property;
  final Map room;
  final Map? plan;
  final Map meta;
  final List<Map> allPlans;
  final VoidCallback onMetaChanged;

  @override
  State<_RatePlanEditor> createState() => _RatePlanEditorState();
}

class _RatePlanEditorState extends State<_RatePlanEditor> {
  late List<Map> _policies;
  late List<Map> _taxSets;
  bool _advanced = false;
  late final Map<String, dynamic> f;
  late final Map<String, dynamic> a;
  late final Map<String, bool> _inherit;
  bool _busy = false;
  String? _err;

  bool get _isPrimary => widget.plan?['is_primary'] == true;
  // Like Channex: rate mode, the plan followed, currency and sell mode are fixed once a plan exists.
  bool get _editing => widget.plan != null;
  bool get _derived => f['rate_mode'] == 'derived';
  bool get _ownRate => !_derived || _inherit['rate'] == false;
  bool _inherits(String k) => _derived && _inherit[k] != false;
  String get _currency => '${(widget.meta['property'] as Map?)?['currency'] ?? 'INR'}';

  @override
  void initState() {
    super.initState();
    _policies = ((widget.meta['cancellation_policies'] as List?) ?? const []).cast<Map>().toList();
    _taxSets = ((widget.meta['tax_sets'] as List?) ?? const []).cast<Map>().toList();
    final p = widget.plan;
    final d = (p?['derived'] as Map?) ?? const {};
    final adv = (p?['advanced'] as Map?) ?? const {};
    f = {
      'title': p?['title'] ?? '',
      'rate_mode': p?['rate_mode'] ?? 'manual',
      'parent_id': _numStr(p?['parent_id']),
      'modifier': d['modifier'] ?? 'increase_by_percent',
      'modifier_value': _numStr(d['value']),
      'sell_mode': p?['sell_mode'] ?? 'per_room',
      'default_rate': _numStr(p?['default_rate']),
      'meal_type': p?['meal_type'] ?? 'none',
      'cancellation_policy_id': _numStr(p?['cancellation_policy_id']),
      'tax_set_id': _numStr(p?['tax_set_id']),
      'lock_editing': p?['lock_editing'] == true,
    };
    a = {
      'min_stay_arrival': _numStr(adv['min_stay_arrival'] ?? adv['min_stay'] ?? 1),
      'min_stay_through': _numStr(adv['min_stay_through'] ?? adv['min_stay'] ?? 1),
      'max_stay': _numStr(adv['max_stay'] ?? 0),
      'closed_to_arrival': _week(adv['closed_to_arrival']),
      'closed_to_departure': _week(adv['closed_to_departure']),
      'stop_sell': _week(adv['stop_sell']),
      'children_fee': _numStr(adv['children_fee'] ?? 0),
      'infant_fee': _numStr(adv['infant_fee'] ?? 0),
    };
    final inh = (p?['inherit'] as Map?) ?? const {};
    _inherit = {for (final (k, _) in _inheritKeys) k: inh[k] != false};
  }

  String? _validate() {
    if ('${f['title']}'.trim().isEmpty) return 'Enter the rate plan title';
    if (_ownRate && !((double.tryParse('${f['default_rate']}') ?? 0) > 0)) return 'Enter a default rate above 0';
    if (_derived) {
      if ('${f['parent_id']}'.isEmpty) return 'Choose the rate plan this one follows';
      final v = double.tryParse('${f['modifier_value']}');
      if (v == null || v < 0) return 'Enter the price change';
      if ('${f['modifier']}'.endsWith('percent') && v > 100) return 'A percentage change can be 100 at most';
    }
    final msa = int.tryParse('${a['min_stay_arrival']}') ?? 0;
    final mst = int.tryParse('${a['min_stay_through']}') ?? 0;
    if (msa < 1 || mst < 1) return 'Min stay must be at least 1 night';
    final mxs = int.tryParse('${a['max_stay']}') ?? 0;
    if (mxs > 0 && mxs < (msa > mst ? msa : mst)) return 'Max stay must be at least the min stay';
    return null;
  }

  Future<void> _save() async {
    final v = _validate();
    setState(() => _err = v);
    if (v != null) return;
    setState(() => _busy = true);
    try {
      final body = {
        'room_id': widget.room['id'],
        'title': f['title'],
        'rate_mode': f['rate_mode'],
        'parent_id': _derived ? f['parent_id'] : null,
        'derived': _derived ? {'modifier': f['modifier'], 'value': double.parse('${f['modifier_value']}')} : null,
        'inherit': _derived ? _inherit : null,
        'sell_mode': f['sell_mode'],
        'default_rate': _ownRate ? double.parse('${f['default_rate']}') : 0,
        'meal_type': f['meal_type'],
        'cancellation_policy_id': '${f['cancellation_policy_id']}'.isEmpty ? null : f['cancellation_policy_id'],
        'tax_set_id': '${f['tax_set_id']}'.isEmpty ? null : f['tax_set_id'],
        'lock_editing': f['lock_editing'],
        'advanced': {
          'min_stay_arrival': int.parse('${a['min_stay_arrival']}'),
          'min_stay_through': int.parse('${a['min_stay_through']}'),
          'max_stay': int.tryParse('${a['max_stay']}') ?? 0,
          'closed_to_arrival': a['closed_to_arrival'],
          'closed_to_departure': a['closed_to_departure'],
          'stop_sell': a['stop_sell'],
          'children_fee': double.tryParse('${a['children_fee']}') ?? 0,
          'infant_fee': double.tryParse('${a['infant_fee']}') ?? 0,
        },
      };
      final plan = widget.plan;
      final r = (plan != null ? await widget.api.put('$_catBase/rate-plans/${plan['id']}', body) : await widget.api.post('$_catBase/rate-plans', body)) as Map;
      if (!mounted) return;
      showSnack(context, r['push_error'] != null ? 'Saved. Channels not updated: ${r['push_error']}' : (plan != null ? 'Rate plan saved' : 'Rate plan created'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _err = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _newPolicy() async {
    final doc = await showSideSheet<Map>(context, (_) => _PolicyEditor(api: widget.api, property: widget.property, allPlans: widget.allPlans), width: 600);
    if (doc == null || !mounted) return;
    setState(() {
      _policies = [..._policies, doc];
      f['cancellation_policy_id'] = '${doc['id']}';
    });
    widget.onMetaChanged();
  }

  Future<void> _newTaxSet() async {
    final doc = await showSideSheet<Map>(context, (_) => _TaxSetEditor(api: widget.api, property: widget.property, allPlans: widget.allPlans), width: 600);
    if (doc == null || !mounted) return;
    setState(() {
      _taxSets = [..._taxSets, doc];
      f['tax_set_id'] = '${doc['id']}';
    });
    widget.onMetaChanged();
  }

  Widget _lockNote() => Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text("Can't be changed after the rate plan is created.", style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
      );

  @override
  Widget build(BuildContext context) {
    final plans = (widget.room['rate_plans'] as List).cast<Map>();
    final parents = plans.where((p) => '${p['id']}' != '${widget.plan?['id']}' && p['rate_mode'] == 'manual').toList();
    final parent = plans.where((p) => '${p['id']}' == '${f['parent_id']}').firstOrNull;
    final meals = ((widget.meta['meal_types'] as List?) ?? const []).cast<Map>();
    final derived = _derived;
    final value = double.tryParse('${f['modifier_value']}');
    final parentRate = (parent?['effective_rate'] ?? parent?['default_rate']) as num?;
    final preview = derived && parent != null && value != null ? _derivedPrice(parentRate ?? 0, '${f['modifier']}', value) : null;
    final cellStyle = AppFonts.sans(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.muted);
    return _Sheet(
      title: widget.plan != null ? 'Edit Rate' : 'Create Rate',
      onSave: _save,
      busy: _busy,
      error: _err,
      children: [
        _input('Title *', '${f['title']}', (v) => f['title'] = v, key: const Key('rate-title'), maxLength: 255),
        _input('Property', '${widget.property['title']}', (_) {}, readOnly: true),
        _input('Room type', '${widget.room['title']}', (_) {}, readOnly: true),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          KeyedSubtree(
            key: const Key('rate-mode'),
            child: _toggle(const [('manual', 'Manual'), ('derived', 'Derived')], '${f['rate_mode']}', (v) => setState(() => f['rate_mode'] = v),
                disabled: _editing ? const {'manual', 'derived'} : (_isPrimary ? const {'derived'} : const {})),
          ),
          if (_editing) _lockNote(),
        ]),
        if (derived) ...[
          IgnorePointer(
            ignoring: _editing,
            child: Opacity(
              opacity: _editing ? 0.6 : 1,
              child: _select<String>('Parent rate plan *', '${f['parent_id']}', [('', 'Choose…'), for (final p in parents) ('${p['id']}', '${p['title']}')], (v) => setState(() => f['parent_id'] = v ?? '')),
            ),
          ),
          Text('Inherit from the parent', style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 13.5)),
          Wrap(spacing: 4, children: [
            for (final (k, t) in _inheritKeys)
              SizedBox(
                width: 230,
                child: CheckboxListTile(
                  key: Key('rate-inherit-$k'),
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: Text('Inherit $t', style: AppFonts.sans(fontSize: 13.5)),
                  value: _inherit[k] != false,
                  onChanged: (v) => setState(() => _inherit[k] = v == true),
                ),
              ),
          ]),
          if (_inherit['rate'] != false) ...[
            _row2(
              _select<String>('Price change', '${f['modifier']}', _modifiers, (v) => setState(() => f['modifier'] = v)),
              _input('Value *', '${f['modifier_value']}', (v) => setState(() => f['modifier_value'] = v), key: const Key('rate-derived-value'), formatters: [_decimalOnly]),
            ),
            if (preview != null)
              Text('Guests pay ${money(preview)} a night (${parent?['title']}: ${money(parentRate ?? 0)}). Day-by-day prices follow the parent.',
                  key: const Key('rate-derived-preview'), style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
          ],
        ],
        Center(
          child: TextButton(
            key: const Key('rate-advanced'),
            onPressed: () => setState(() => _advanced = !_advanced),
            child: Text(_advanced ? 'Hide advanced settings' : 'Show advanced settings'),
          ),
        ),
        if (_advanced) ...[
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: _input('Min Stay Arrival', '${a['min_stay_arrival']}', (v) => a['min_stay_arrival'] = v, key: ValueKey('rate-msa-${_inherits('min_stay_arrival')}'), readOnly: _inherits('min_stay_arrival'), formatters: [_digitsOnly])),
            const SizedBox(width: 10),
            Expanded(child: _input('Min Stay Through', '${a['min_stay_through']}', (v) => a['min_stay_through'] = v, key: ValueKey('rate-mst-${_inherits('min_stay_through')}'), readOnly: _inherits('min_stay_through'), formatters: [_digitsOnly])),
            const SizedBox(width: 10),
            Expanded(child: _input('Max Stay', '${a['max_stay']}', (v) => a['max_stay'] = v, key: ValueKey('rate-mxs-${_inherits('max_stay')}'), readOnly: _inherits('max_stay'), formatters: [_digitsOnly], helper: '0 = no limit')),
          ]),
          Table(
            key: const Key('rate-days'),
            columnWidths: const {0: IntrinsicColumnWidth()},
            defaultVerticalAlignment: TableCellVerticalAlignment.middle,
            children: [
              TableRow(children: [const SizedBox(), for (final d in _weekdays) Center(child: Text(d.toUpperCase(), style: cellStyle))]),
              for (final (k, t) in _dayFlags)
                TableRow(children: [
                  Padding(padding: const EdgeInsets.only(right: 8), child: Text(t, style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 13))),
                  for (var i = 0; i < 7; i++)
                    Checkbox(
                      key: Key('rate-$k-$i'),
                      value: (a[k] as List<bool>)[i],
                      onChanged: _inherits(k) ? null : (v) => setState(() => (a[k] as List<bool>)[i] = v == true),
                    ),
                ]),
            ],
          ),
          Text('These are the defaults for every night. A rule set for a night in Inventory or Calendar wins.', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
        ],
        _section('Price settings'),
        _input('Currency', _currency, (_) {}, key: const Key('rate-currency'), readOnly: true, helper: "The property's currency."),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Sell mode', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
          const SizedBox(height: 4),
          KeyedSubtree(
            key: const Key('rate-sell-mode'),
            child: _toggle(const [('per_room', 'Per Room'), ('per_person', 'Per Person')], '${f['sell_mode']}', (v) => setState(() => f['sell_mode'] = v),
                disabled: _editing ? const {'per_room', 'per_person'} : const {}),
          ),
          if (_editing) _lockNote(),
        ]),
        if (_ownRate) _input('Default rate *', '${f['default_rate']}', (v) => f['default_rate'] = v, key: const Key('rate-default'), formatters: [_decimalOnly], suffix: _currency),
        _row2(
          _input('Children fee', '${a['children_fee']}', (v) => a['children_fee'] = v, key: const Key('rate-children-fee'), formatters: [_decimalOnly], suffix: _currency),
          _input('Infant fee', '${a['infant_fee']}', (v) => a['infant_fee'] = v, key: const Key('rate-infant-fee'), formatters: [_decimalOnly], suffix: _currency),
        ),
        _section('Additional information'),
        _select<String>('Meal type', '${f['meal_type']}', [for (final m in meals) ('${m['value']}', '${m['label']}')], (v) => setState(() => f['meal_type'] = v)),
        Row(children: [
          Expanded(
            child: _select<String>('Cancellation policy', '${f['cancellation_policy_id']}', [('', 'Select or create cancellation policy'), for (final p in _policies) ('${p['id']}', '${p['title']}')],
                (v) => setState(() => f['cancellation_policy_id'] = v ?? ''),
                key: ValueKey('policy-${f['cancellation_policy_id']}-${_policies.length}')),
          ),
          const SizedBox(width: 6),
          IconButton.outlined(key: const Key('rate-new-policy'), tooltip: 'New cancellation policy', icon: const Icon(Icons.add), onPressed: _newPolicy),
        ]),
        Row(children: [
          Expanded(
            child: _select<String>('Tax set', '${f['tax_set_id']}', [('', 'Choose existing tax set or create a new one'), for (final t in _taxSets) ('${t['id']}', '${t['title']}')],
                (v) => setState(() => f['tax_set_id'] = v ?? ''),
                key: ValueKey('tax-${f['tax_set_id']}-${_taxSets.length}')),
          ),
          const SizedBox(width: 6),
          IconButton.outlined(key: const Key('rate-new-taxset'), tooltip: 'New tax set', icon: const Icon(Icons.add), onPressed: _newTaxSet),
        ]),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          title: const Text('Lock editing at UI'),
          value: f['lock_editing'] == true,
          onChanged: (v) => setState(() => f['lock_editing'] = v == true),
        ),
      ],
    );
  }
}

class _PlanPicker extends StatefulWidget {
  const _PlanPicker({required this.allPlans, required this.value});
  final List<Map> allPlans;
  final List<String> value;

  @override
  State<_PlanPicker> createState() => _PlanPickerState();
}

class _PlanPickerState extends State<_PlanPicker> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final q = _q.trim().toLowerCase();
    final shown = widget.allPlans.where((p) => q.isEmpty || '${p['title']} ${p['room']}'.toLowerCase().contains(q)).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('Associated rate plans', style: AppFonts.sans(fontWeight: FontWeight.w600)),
      const SizedBox(height: 6),
      Container(
        decoration: BoxDecoration(border: Border.all(color: const Color(0xFFDFE3D8)), borderRadius: BorderRadius.circular(8)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(padding: const EdgeInsets.all(8), child: TextField(decoration: const InputDecoration(labelText: 'Search', isDense: true), onChanged: (v) => setState(() => _q = v))),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 220),
            child: shown.isEmpty
                ? Padding(padding: const EdgeInsets.all(12), child: Text('No Rate Plans', style: AppFonts.sans(color: AppTheme.muted)))
                : ListView(shrinkWrap: true, children: [
                    for (final p in shown)
                      CheckboxListTile(
                        dense: true,
                        controlAffinity: ListTileControlAffinity.leading,
                        title: Text('${p['title']}'),
                        subtitle: Text('${p['room']}'),
                        value: widget.value.contains('${p['id']}'),
                        onChanged: (on) => setState(() => on == true ? widget.value.add('${p['id']}') : widget.value.remove('${p['id']}')),
                      ),
                  ]),
          ),
        ]),
      ),
    ]);
  }
}

class _PolicyEditor extends StatefulWidget {
  const _PolicyEditor({required this.api, required this.property, required this.allPlans});
  final ApiClient api;
  final Map property;
  final List<Map> allPlans;

  @override
  State<_PolicyEditor> createState() => _PolicyEditorState();
}

class _PolicyEditorState extends State<_PolicyEditor> {
  late final f = <String, dynamic>{
    'title': '',
    'currency': '${widget.property['currency'] ?? 'INR'}',
    'prepayment': 'none',
    'prepayment_percent': '',
    'cancellation_type': 'free',
    'deadline_days': '1',
    'penalty': 'first_night',
    'penalty_percent': '',
  };
  final _plans = <String>[];
  bool _busy = false;
  String? _err;

  Future<void> _save() async {
    int n(String k) => int.tryParse('${f[k]}') ?? 0;
    String? v;
    if ('${f['title']}'.trim().isEmpty) {
      v = 'Enter the policy title';
    } else if (f['prepayment'] == 'percent' && (n('prepayment_percent') < 1 || n('prepayment_percent') > 100)) {
      v = 'Pre-payment percent must be 1–100';
    } else if (f['cancellation_type'] == 'deadline' && '${f['deadline_days']}'.isEmpty) {
      v = 'Enter how many days before arrival';
    } else if (f['cancellation_type'] != 'free' && f['penalty'] == 'percent' && (n('penalty_percent') < 1 || n('penalty_percent') > 100)) {
      v = 'Penalty percent must be 1–100';
    }
    setState(() => _err = v);
    if (v != null) return;
    setState(() => _busy = true);
    try {
      final r = (await widget.api.post('$_catBase/cancellation-policies', {
        ...f,
        'property_id': widget.property['id'],
        'rate_plan_ids': _plans,
        'deadline_days': n('deadline_days'),
        'prepayment_percent': n('prepayment_percent'),
        'penalty_percent': n('penalty_percent'),
      })) as Map;
      if (!mounted) return;
      if (r['push_error'] != null) showSnack(context, 'Saved. Channels not updated: ${r['push_error']}');
      Navigator.of(context).pop(r['cancellation_policy'] as Map);
    } catch (e) {
      if (mounted) setState(() => _err = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return _Sheet(
      title: 'Cancellation Policy',
      onSave: _save,
      busy: _busy,
      error: _err,
      children: [
        _input('Title *', '${f['title']}', (v) => f['title'] = v, key: const Key('policy-title')),
        _select<String>('Currency', '${f['currency']}', [for (final c in _currencies) (c, c)], (v) => setState(() => f['currency'] = v)),
        _PlanPicker(allPlans: widget.allPlans, value: _plans),
        _section('Guarantee payment'),
        _select<String>('Pre-payment', '${f['prepayment']}', const [('none', 'Non required'), ('first_night', 'First night'), ('percent', 'Percent of total'), ('full', 'Full amount')], (v) => setState(() => f['prepayment'] = v)),
        if (f['prepayment'] == 'percent') _input('Pre-payment % *', '${f['prepayment_percent']}', (v) => f['prepayment_percent'] = v, formatters: [_digitsOnly]),
        _section('After reservation cancellation policy'),
        _select<String>('Type', '${f['cancellation_type']}', const [('free', 'Free'), ('deadline', 'Free until a deadline'), ('non_refundable', 'Non-refundable')], (v) => setState(() => f['cancellation_type'] = v)),
        if (f['cancellation_type'] == 'deadline') _input('Free until (days before arrival) *', '${f['deadline_days']}', (v) => f['deadline_days'] = v, formatters: [_digitsOnly]),
        if (f['cancellation_type'] != 'free') ...[
          _select<String>('Penalty', '${f['penalty']}', const [('first_night', 'First night'), ('percent', 'Percent of total'), ('full', 'Full amount')], (v) => setState(() => f['penalty'] = v)),
          if (f['penalty'] == 'percent') _input('Penalty % *', '${f['penalty_percent']}', (v) => f['penalty_percent'] = v, formatters: [_digitsOnly]),
        ],
      ],
    );
  }
}

class _TaxSetEditor extends StatefulWidget {
  const _TaxSetEditor({required this.api, required this.property, required this.allPlans});
  final ApiClient api;
  final Map property;
  final List<Map> allPlans;

  @override
  State<_TaxSetEditor> createState() => _TaxSetEditorState();
}

class _TaxSetEditorState extends State<_TaxSetEditor> {
  String _title = '';
  String _currency = 'INR';
  final _plans = <String>[];
  final _taxes = <Map<String, dynamic>>[];
  int _seq = 0;
  bool _busy = false;
  String? _err;

  Future<void> _save() async {
    String? v;
    if (_title.trim().isEmpty) v = 'Enter the tax set title';
    for (var i = 0; v == null && i < _taxes.length; i++) {
      final t = _taxes[i];
      final rate = double.tryParse('${t['rate']}');
      if ('${t['title']}'.trim().isEmpty || rate == null || (t['logic'] == 'percent' && rate > 100)) v = 'Check tax ${i + 1}: name and amount (percent up to 100)';
    }
    setState(() => _err = v);
    if (v != null) return;
    setState(() => _busy = true);
    try {
      final r = (await widget.api.post('$_catBase/tax-sets', {
        'title': _title,
        'currency': _currency,
        'property_id': widget.property['id'],
        'rate_plan_ids': _plans,
        'taxes': [
          for (final t in _taxes) {'title': t['title'], 'type': t['type'], 'logic': t['logic'], 'rate': double.parse('${t['rate']}'), 'is_inclusive': t['is_inclusive'] == true},
        ],
      })) as Map;
      if (mounted) Navigator.of(context).pop(r['tax_set'] as Map);
    } catch (e) {
      if (mounted) setState(() => _err = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return _Sheet(
      title: 'Tax set',
      onSave: _save,
      busy: _busy,
      error: _err,
      children: [
        _input('Title *', _title, (v) => _title = v, key: const Key('taxset-title')),
        _select<String>('Currency', _currency, [for (final c in _currencies) (c, c)], (v) => setState(() => _currency = v ?? 'INR')),
        _PlanPicker(allPlans: widget.allPlans, value: _plans),
        _section('Taxes'),
        if (_taxes.isEmpty) Text('No taxes yet.', style: AppFonts.sans(color: AppTheme.muted)),
        for (final t in _taxes)
          Container(
            key: ValueKey('tax-${t['key']}'),
            padding: const EdgeInsets.all(12),
            decoration: _cardBox(),
            child: Column(children: [
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(flex: 2, child: _input('Name *', '${t['title']}', (v) => t['title'] = v, key: ValueKey('tax-name-${t['key']}'))),
                const SizedBox(width: 8),
                Expanded(child: _input('Amount *', '${t['rate']}', (v) => t['rate'] = v, key: ValueKey('tax-rate-${t['key']}'), formatters: [_decimalOnly])),
                IconButton(tooltip: 'Remove tax', icon: const Icon(Icons.delete_outline, color: AppTheme.danger), onPressed: () => setState(() => _taxes.remove(t))),
              ]),
              const SizedBox(height: 8),
              _row2(
                _select<String>('Type', '${t['type']}', const [('tax', 'Tax'), ('fee', 'Fee'), ('city_tax', 'City tax')], (v) => setState(() => t['type'] = v), key: ValueKey('tax-type-${t['key']}-${t['type']}')),
                _select<String>('Charged', '${t['logic']}', [for (final l in _taxLogic) (l, _labelOf(l))], (v) => setState(() => t['logic'] = v), key: ValueKey('tax-logic-${t['key']}-${t['logic']}')),
              ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                title: const Text('Included in the price'),
                value: t['is_inclusive'] == true,
                onChanged: (v) => setState(() => t['is_inclusive'] = v == true),
              ),
            ]),
          ),
        if (_taxes.length < 10)
          OutlinedButton.icon(
            key: const Key('taxset-add'),
            onPressed: () => setState(() => _taxes.add({'key': _seq++, 'title': '', 'type': 'tax', 'logic': 'percent', 'rate': '', 'is_inclusive': false})),
            icon: const Icon(Icons.add),
            label: const Text('Add tax'),
          ),
      ],
    );
  }
}
