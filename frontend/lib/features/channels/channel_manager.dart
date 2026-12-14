import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/config/api_config.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_fonts.dart';
import '../../core/theme/app_theme.dart';
import '../../core/util/download.dart';
import '../../core/util/embed_frame.dart';
import '../../core/widgets/page_layout.dart';
import '../auth/auth_models.dart';
import '../bookings/booking_dialogs.dart';
import '../bookings/bookings_api.dart';

part 'catalog_tabs.dart';

const _base = '/api/channels/channex';

enum CmTab { dashboard, properties, channels, rooms, mapping, analytics, bookings, sync, inventory }

class _TabDef {
  const _TabDef(this.tab, this.label, this.icon);
  final CmTab tab;
  final String label;
  final IconData icon;
}

/// Every section of the channel manager, in one module (docs/channex/architecture.md §4).
const _groups = <(String, List<_TabDef>)>[
  ('Channel Manager', [
    _TabDef(CmTab.dashboard, 'Dashboard', Icons.space_dashboard_outlined),
    _TabDef(CmTab.properties, 'Properties', Icons.holiday_village_outlined),
    _TabDef(CmTab.channels, 'Channels', Icons.hub_outlined),
    _TabDef(CmTab.rooms, 'Rooms & rates', Icons.bed_outlined),
    _TabDef(CmTab.mapping, 'Mapping', Icons.account_tree_outlined),
    _TabDef(CmTab.analytics, 'Analytics', Icons.insights_outlined),
    _TabDef(CmTab.bookings, 'Bookings', Icons.luggage_outlined),
    _TabDef(CmTab.sync, 'Sync log', Icons.sync_alt),
    _TabDef(CmTab.inventory, 'Inventory', Icons.calendar_view_month_outlined),
  ]),
];

String _ago(String? iso) {
  if (iso == null || iso.isEmpty) return 'never';
  final t = DateTime.tryParse(iso)?.toLocal();
  if (t == null) return '';
  final d = DateTime.now().difference(t);
  if (d.inMinutes < 1) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes} min ago';
  if (d.inHours < 24) return '${d.inHours} h ago';
  return prettyDate(ymd(t));
}

enum _Tone { ok, warn, bad, idle }

Widget _pill(_Tone tone, String text) {
  final (bg, fg) = switch (tone) {
    _Tone.ok => (AppTheme.successSoft, AppTheme.success),
    _Tone.warn => (AppTheme.warningSoft, AppTheme.warningInk),
    _Tone.bad => (AppTheme.dangerSoft, AppTheme.danger),
    _Tone.idle => (const Color(0xFFEDF1F8), AppTheme.muted),
  };
  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 2),
    decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
    child: Text(text, style: AppFonts.sans(fontSize: 12, fontWeight: FontWeight.w600, color: fg)),
  );
}

Widget _banner(String text, {IconData icon = Icons.info_outline, String? title}) => Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: AppTheme.warningSoft, borderRadius: BorderRadius.circular(12)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, color: AppTheme.warningInk, size: 20),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (title != null) Text(title, style: AppFonts.sans(fontWeight: FontWeight.w600)),
            Text(text, style: AppFonts.sans(fontSize: 13.5, color: title == null ? AppTheme.ink : AppTheme.muted)),
          ]),
        ),
      ]),
    );

Widget _notConfigured() => _banner(
      'Airbnb, Booking.com and other channels appear here once your channel connection is set up. iCal links keep working meanwhile.',
      icon: Icons.cloud_off_outlined,
      title: 'OTA connections aren\'t switched on for this workspace yet',
    );

Widget _empty(IconData icon, String title, String subtitle, {Widget? action}) => Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 48, horizontal: 24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 40, color: AppTheme.forest),
            const SizedBox(height: 8),
            Text(title, textAlign: TextAlign.center, style: AppFonts.sans(fontSize: 18, fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            Text(subtitle, textAlign: TextAlign.center, style: AppFonts.sans(color: AppTheme.muted)),
            if (action != null) ...[const SizedBox(height: 14), action],
          ]),
        ),
      ),
    );

BoxDecoration _cardBox({bool dashed = false}) => BoxDecoration(
      color: dashed ? AppTheme.paper : Colors.white,
      borderRadius: BorderRadius.circular(14),
      border: Border.all(color: const Color(0xFFD8E0EC)),
      boxShadow: dashed ? null : const [BoxShadow(color: Color(0x0D26364B), blurRadius: 2, offset: Offset(0, 1))],
    );

/// Channel Manager — the single home for every OTA connection and sync section.
class ChannelsScreen extends StatefulWidget {
  const ChannelsScreen({super.key, required this.api, required this.bookings, required this.membership});

  final ApiClient api;
  final BookingsApi bookings;
  final Membership membership;

  @override
  State<ChannelsScreen> createState() => _ChannelsScreenState();
}

class _ChannelsScreenState extends State<ChannelsScreen> {
  CmTab _tab = CmTab.dashboard;
  List<Map>? _properties;
  int _propertyId = 0;

  bool get _canWrite => widget.membership.can('channels.write');

  @override
  void initState() {
    super.initState();
    _loadProperties();
  }

  Future<void> _loadProperties() async {
    try {
      final list = ((await widget.api.get('$_base/properties')) as List).cast<Map>();
      if (!mounted) return;
      setState(() {
        _properties = list;
        if (!list.any((p) => p['id'] == _propertyId)) {
          final first = list.firstWhere((p) => p['status'] == 'activated', orElse: () => list.isEmpty ? const {} : list.first);
          _propertyId = (first['id'] as num?)?.toInt() ?? 0;
        }
      });
    } catch (_) {
      if (mounted) setState(() => _properties = const []);
    }
  }

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 980;
    final props = _properties;
    final property = props?.cast<Map?>().firstWhere((p) => p?['id'] == _propertyId, orElse: () => null);
    final needsProperty = !{CmTab.dashboard, CmTab.properties, CmTab.analytics, CmTab.sync}.contains(_tab);

    Widget body;
    if (props == null) {
      body = const Center(child: CircularProgressIndicator());
    } else if (needsProperty && property == null) {
      body = _empty(Icons.holiday_village_outlined, 'No properties yet', 'Create and publish a property, then connect it to your channels here.');
    } else {
      final key = ValueKey('${_tab.name}-$_propertyId');
      body = switch (_tab) {
        CmTab.dashboard => _Dashboard(key: key, api: widget.api, properties: props),
        CmTab.properties => _PropertiesTab(key: key, api: widget.api, canWrite: _canWrite, onChanged: _loadProperties),
        CmTab.analytics => _Analytics(key: key, api: widget.api, properties: props),
        CmTab.channels => _Channels(key: key, api: widget.api, property: property!, canWrite: _canWrite, onChanged: _loadProperties),
        CmTab.bookings => _ChannelBookings(key: key, api: widget.api, property: property!, canWrite: _canWrite),
        CmTab.mapping => _Mapping(key: key, api: widget.api, property: property!, canWrite: _canWrite, onConnect: () => setState(() => _tab = CmTab.channels)),
        CmTab.rooms => _CatalogRooms(key: key, api: widget.api, property: property!, canWrite: _canWrite, onConnect: () => setState(() => _tab = CmTab.channels)),
        CmTab.inventory => _Inventory(key: key, api: widget.api, property: property!, canWrite: _canWrite),
        _ => _SyncLog(key: key, api: widget.api, canWrite: _canWrite),
      };
    }

    final picker = needsProperty && (props?.isNotEmpty ?? false)
        ? SizedBox(
            width: wide ? 260 : double.infinity,
            child: DropdownButtonFormField<int>(
              initialValue: _propertyId == 0 ? null : _propertyId,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Property', isDense: true),
              items: [
                for (final p in props!)
                  DropdownMenuItem(value: (p['id'] as num).toInt(), child: Text('${p['title']}${p['status'] == 'activated' ? '' : ' (draft)'}', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) => setState(() => _propertyId = v ?? _propertyId),
            ),
          )
        : null;

    return Padding(
      padding: EdgeInsets.fromLTRB(wide ? 32 : 12, 18, wide ? 32 : 12, 0),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        PageHeader(
          bottomGap: 12,
          child: Wrap(spacing: 12, runSpacing: 10, crossAxisAlignment: WrapCrossAlignment.end, children: [
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: wide ? 640 : double.infinity),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text('Channel Manager', style: AppFonts.sans(fontSize: 30, fontWeight: FontWeight.w600)),
                Text('Connect Airbnb, Booking.com and more. Prices, availability and bookings stay in sync automatically.', style: AppFonts.sans(color: AppTheme.muted)),
              ]),
            ),
            if (picker != null) picker,
          ]),
        ),
        _tabBar(),
        const SizedBox(height: 18),
        Expanded(child: body),
      ]),
    );
  }

  /// One tab bar for every screen size; groups are separated by a thin divider.
  Widget _tabBar() => Container(
        height: 46,
        decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD8E0EC)))),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (var gi = 0; gi < _groups.length; gi++) ...[
              if (gi > 0) const Padding(padding: EdgeInsets.symmetric(horizontal: 6, vertical: 13), child: VerticalDivider(width: 1, thickness: 1, color: Color(0xFFD8E0EC))),
              for (final t in _groups[gi].$2) _TabItem(def: t, active: t.tab == _tab, onTap: () => setState(() => _tab = t.tab)),
            ],
          ]),
        ),
      );
}

class _TabItem extends StatelessWidget {
  const _TabItem({required this.def, required this.active, required this.onTap});
  final _TabDef def;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = active ? AppTheme.forest : AppTheme.muted;
    return InkWell(
      key: Key('cm-tab-${def.tab.name}'),
      onTap: onTap,
      hoverColor: Colors.transparent,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: active ? AppTheme.amber : Colors.transparent, width: 2))),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(def.icon, size: 18, color: color),
          const SizedBox(width: 6),
          // Stitch label-lg (Lato); only the active tab is bold so all tabs fit on desktop.
          Text(def.label, style: AppFonts.sans(fontSize: 13.5, fontWeight: active ? FontWeight.w700 : FontWeight.w400, color: active ? AppTheme.forest : AppTheme.muted)),
        ]),
      ),
    );
  }
}

/// Loads one JSON endpoint and rebuilds; shared by every tab.
mixin _Loader<T extends StatefulWidget> on State<T> {
  Map<String, dynamic>? data;
  String? error;
  Future<dynamic> fetch();

  Future<void> load() async {
    try {
      final r = await fetch();
      if (mounted) setState(() => (data = (r as Map).cast<String, dynamic>(), error = null));
    } catch (e) {
      if (mounted) setState(() => error = errorText(e));
    }
  }

  @override
  void initState() {
    super.initState();
    load();
  }

  Widget? loadingOrError() {
    if (error != null) {
      return Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(error!, style: AppFonts.sans(color: AppTheme.danger)),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: load, child: const Text('Try again')),
        ]),
      );
    }
    if (data == null) return const Center(child: CircularProgressIndicator());
    return null;
  }
}

// ── Dashboard: booking sources + live feed ──────────────────────────────────
const _sourceColors = [
  Color(0xFF1F3A5F), Color(0xFFD6454F), Color(0xFF2F8F6B), Color(0xFFC8794A),
  Color(0xFF6B5BB5), Color(0xFF3A8FC8), Color(0xFFB59A3A), Color(0xFF777777),
];
const _feedIcon = <String, IconData>{
  'new_booking': Icons.event_available,
  'modified_booking': Icons.edit_calendar,
  'cancelled_booking': Icons.event_busy,
  'reservation_request': Icons.pending_actions,
  'inquiry': Icons.help_outline,
  'alteration_request': Icons.change_circle_outlined,
  'message': Icons.chat_outlined,
  'review': Icons.reviews_outlined,
};

class _DonutPainter extends CustomPainter {
  _DonutPainter(this.parts, this.total);
  final List<(double, Color)> parts;
  final double total;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Rect.fromCircle(center: size.center(Offset.zero), radius: size.width / 2 - 8);
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 14;
    canvas.drawArc(rect, 0, 6.2832, false, p..color = const Color(0xFFD8E0EC));
    if (total <= 0) return;
    var start = -1.5708;
    for (final (v, c) in parts) {
      final sweep = v / total * 6.2832;
      canvas.drawArc(rect, start, (sweep - 0.03).clamp(0.0, 6.2832), false, p..color = c);
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(_DonutPainter old) => old.parts != parts || old.total != total;
}

class _Dashboard extends StatefulWidget {
  const _Dashboard({super.key, required this.api, required this.properties});
  final ApiClient api;
  final List<Map> properties;

  @override
  State<_Dashboard> createState() => _DashboardState();
}

class _DashboardState extends State<_Dashboard> with _Loader {
  String _from = ymd(DateTime.now().subtract(const Duration(days: 30)));
  String _to = ymd(DateTime.now());
  int _pid = 0;

  @override
  Future fetch() => widget.api.get('$_base/dashboard?from=$_from&to=$_to${_pid == 0 ? '' : '&property_id=$_pid'}');

  Future<void> _pickRange() async {
    final r = await showDateRangePicker(
      context: context,
      firstDate: DateTime(2020),
      lastDate: DateTime.now().add(const Duration(days: 730)),
      initialDateRange: DateTimeRange(start: parseYmd(_from), end: parseYmd(_to)),
    );
    if (r == null) return;
    setState(() {
      _from = ymd(r.start);
      _to = ymd(r.end);
    });
    load();
  }

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final d = data!;
    final src = (d['booking_sources'] as Map).cast<String, dynamic>();
    final channels = ((src['channels'] as List?) ?? const []).cast<Map>();
    final feed = ((d['live_feed'] as List?) ?? const []).cast<Map>();
    final total = ((src['total'] as num?) ?? 0).toDouble();
    Color color(int i) => _sourceColors[i % _sourceColors.length];

    final sources = Container(
      key: const ValueKey('cm-sources'),
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      decoration: _cardBox(),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Text('Booking sources', style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 16)),
          SizedBox(
            width: 200,
            child: DropdownButtonFormField<int>(
              initialValue: _pid,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Property', isDense: true),
              items: [
                const DropdownMenuItem(value: 0, child: Text('All properties')),
                for (final p in widget.properties) DropdownMenuItem(value: (p['id'] as num).toInt(), child: Text('${p['title']}', overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) {
                setState(() => _pid = v ?? 0);
                load();
              },
            ),
          ),
          OutlinedButton.icon(onPressed: _pickRange, icon: const Icon(Icons.date_range, size: 18), label: Text('${prettyDate(_from)} – ${prettyDate(_to)}')),
        ]),
        const SizedBox(height: 14),
        Wrap(spacing: 24, runSpacing: 16, crossAxisAlignment: WrapCrossAlignment.center, children: [
          SizedBox(
            width: 170,
            height: 170,
            child: CustomPaint(
              painter: _DonutPainter([for (var i = 0; i < channels.length; i++) (((channels[i]['bookings'] as num?) ?? 0).toDouble(), color(i))], total),
              child: Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text('Bookings', style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
                  Text('${total.toInt()}', style: AppFonts.display(fontSize: 30, fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
          ),
          ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 240, maxWidth: 520),
            child: channels.isEmpty
                ? Text('No channel bookings in this period.', style: AppFonts.sans(color: AppTheme.muted))
                : Column(children: [
                    for (var i = 0; i < channels.length; i++)
                      Container(
                        padding: const EdgeInsets.symmetric(vertical: 9),
                        decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD8E0EC)))),
                        child: Row(children: [
                          Container(width: 10, height: 10, decoration: BoxDecoration(color: color(i), shape: BoxShape.circle)),
                          const SizedBox(width: 8),
                          Expanded(child: Text('${channels[i]['channel']}', style: AppFonts.sans(fontWeight: FontWeight.w600))),
                          SizedBox(width: 40, child: Text('${channels[i]['bookings']}')),
                          SizedBox(width: 100, child: Text(money((channels[i]['revenue'] as num?) ?? 0), textAlign: TextAlign.right)),
                          SizedBox(
                              width: 50,
                              child: Text('${(((channels[i]['share'] as num?) ?? 0) * 100).round()}%', textAlign: TextAlign.right, style: AppFonts.sans(color: AppTheme.muted))),
                        ]),
                      ),
                  ]),
          ),
        ]),
      ]),
    );

    final live = Container(
      key: const ValueKey('cm-live-feed'),
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 8),
      decoration: _cardBox(),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('Live feed events', style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 16)),
        const SizedBox(height: 6),
        if (feed.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Text('Nothing yet. New, changed and cancelled channel bookings, requests, messages and reviews show here.',
                style: AppFonts.sans(color: AppTheme.muted)),
          ),
        for (final e in feed)
          Container(
            padding: const EdgeInsets.symmetric(vertical: 9),
            decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD8E0EC)))),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(_feedIcon[e['kind']] ?? Icons.bolt, size: 20, color: e['kind'] == 'cancelled_booking' ? AppTheme.danger : AppTheme.forest),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${e['title']}', style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 14)),
                  Text([e['channel'], e['property'], e['detail']].where((x) => x != null && '$x'.isNotEmpty).join(' · '),
                      style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                ]),
              ),
              Text(_ago(e['at'] as String?), style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
            ]),
          ),
      ]),
    );

    return RefreshIndicator(
      onRefresh: load,
      child: ListView(padding: const EdgeInsets.only(bottom: 32), children: [
        if (d['configured'] != true) ...[_notConfigured(), const SizedBox(height: 16)],
        LayoutBuilder(
          builder: (context, c) => c.maxWidth >= 980
              ? Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Expanded(flex: 16, child: sources), const SizedBox(width: 12), Expanded(flex: 10, child: live)])
              : Column(children: [sources, const SizedBox(height: 12), live]),
        ),
      ]),
    );
  }
}

// ── Channels ────────────────────────────────────────────────────────────────
const _marks = <String, (Color, String)>{
  'ABB': (Color(0xFFFF5A5F), 'A'),
  'BDC': (Color(0xFF003580), 'B.'),
  'EXP': (Color(0xFFFFC72C), 'E'),
  'AGO': (Color(0xFF5C2D91), 'a'),
  'VRB': (Color(0xFF1C4695), 'V'),
  'GHA': (Color(0xFF4285F4), 'G'),
};

Widget _channelMark(String? code) {
  final (bg, letter) = _marks[code] ?? (AppTheme.forest, (code ?? '?').substring(0, 1));
  return Container(
    width: 34,
    height: 34,
    alignment: Alignment.center,
    decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(9)),
    child: Text(letter, style: AppFonts.sans(fontWeight: FontWeight.w800, fontSize: 15, color: code == 'EXP' ? const Color(0xFF1A1A1A) : Colors.white)),
  );
}

class _Channels extends StatefulWidget {
  const _Channels({super.key, required this.api, required this.property, required this.canWrite, required this.onChanged});
  final ApiClient api;
  final Map property;
  final bool canWrite;
  final VoidCallback onChanged;

  @override
  State<_Channels> createState() => _ChannelsState();
}

class _ChannelsState extends State<_Channels> with _Loader {
  String? _busy;
  String? _frame;

  @override
  Future fetch() => widget.api.get('$_base/channels?property_id=${widget.property['id']}');

  Future<void> _openConnect(String key) async {
    setState(() => _busy = 'connect:$key');
    try {
      final r = (await widget.api.post('$_base/connect-session', {'property_id': widget.property['id'], 'screen': 'channels'}) as Map);
      if (!mounted) return;
      setState(() => _frame = '${r['url']}');
      if (r['synced'] == true) widget.onChanged();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _toggle(Map c) async {
    final active = c['active'] == true;
    if (active) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Pause ${c['name']}?'),
          content: const Text('This channel stops receiving prices and availability, and guests can\'t book it until you resume.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.pop(ctx, true), style: TextButton.styleFrom(foregroundColor: AppTheme.danger), child: const Text('Pause')),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _busy = '${c['id']}');
    try {
      await widget.api.post('$_base/channels/${c['id']}/${active ? 'deactivate' : 'activate'}', {});
      if (mounted) showSnack(context, active ? '${c['name']} paused' : '${c['name']} is live');
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final d = data!;
    if (d['configured'] != true) return ListView(children: [_notConfigured()]);
    if (_frame != null) {
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          OutlinedButton.icon(
            onPressed: () {
              setState(() => _frame = null);
              load();
              widget.onChanged();
            },
            icon: const Icon(Icons.arrow_back, size: 18),
            label: const Text('Done'),
          ),
          const SizedBox(width: 10),
          Expanded(child: Text('Connecting ${widget.property['title']}. Sign in to the channel, then match each of your rooms.', style: AppFonts.sans(fontSize: 13.5, color: AppTheme.muted))),
        ]),
        const SizedBox(height: 10),
        Expanded(
          child: Container(
            clipBehavior: Clip.antiAlias,
            decoration: _cardBox(),
            child: embedFrame(
              url: _frame!,
              title: 'Connect a channel',
              fallback: _empty(Icons.open_in_browser, 'Open on the web', 'Connecting a channel needs the web version of Bleiben. Open Channel Manager in your browser to finish.'),
            ),
          ),
        ),
      ]);
    }
    final channels = ((d['channels'] as List?) ?? const []).cast<Map>();
    final offered = ((d['offered'] as List?) ?? const []).cast<Map>();
    final connected = channels.map((c) => c['code']).toSet();
    final draft = widget.property['status'] != 'activated';

    Widget tile(Widget child, {bool dashed = false}) => Container(padding: const EdgeInsets.fromLTRB(16, 14, 16, 8), decoration: _cardBox(dashed: dashed), child: child);

    return ListView(padding: const EdgeInsets.only(bottom: 32), children: [
      if (draft) ...[_banner('Publish this property first. Channels can only sell published properties.'), const SizedBox(height: 16)],
      LayoutBuilder(builder: (context, c) {
        final cols = (c.maxWidth / 260).floor().clamp(1, 4);
        final w = (c.maxWidth - (cols - 1) * 12) / cols;
        return Wrap(spacing: 12, runSpacing: 12, children: [
          for (final ch in channels)
            SizedBox(
              width: w,
              child: tile(Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  _channelMark(ch['code'] as String?),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${ch['name']}', style: AppFonts.sans(fontWeight: FontWeight.w700)),
                      Text('Updated ${_ago(ch['updated_at'] as String?)}', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                    ]),
                  ),
                  _pill(ch['active'] == true ? _Tone.ok : _Tone.idle, ch['active'] == true ? 'Live' : 'Paused'),
                ]),
                const Divider(height: 20),
                Text('CONNECTED PROPERTIES (${((ch['properties'] as List?) ?? const []).length})',
                    style: AppFonts.sans(fontSize: 11.5, fontWeight: FontWeight.w600, color: AppTheme.muted, letterSpacing: 0.4)),
                for (final p in ((ch['properties'] as List?) ?? const []).cast<Map>())
                  Padding(
                    key: Key('cm-channel-prop-${ch['id']}-${p['id']}'),
                    padding: const EdgeInsets.only(top: 4),
                    child: Row(children: [
                      Icon(Icons.check_circle, size: 16, color: ch['active'] == true ? AppTheme.success : AppTheme.muted),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text('${p['title']}',
                            overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: 13.5, fontWeight: p['id'] == widget.property['id'] ? FontWeight.w700 : FontWeight.w500)),
                      ),
                      if (p['id'] == widget.property['id']) Text('This property', style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
                    ]),
                  ),
                const SizedBox(height: 4),
                Text(ch['active'] == true ? '${ch['name']} is connected and selling' : '${ch['name']} is connected but paused',
                    style: AppFonts.sans(fontSize: 12.5, fontWeight: FontWeight.w600, color: ch['active'] == true ? AppTheme.success : AppTheme.muted)),
                if (widget.canWrite)
                  Row(children: [
                    TextButton(onPressed: _busy != null || draft ? null : () => _toggle(ch), child: Text(ch['active'] == true ? 'Pause' : 'Resume')),
                    TextButton(onPressed: _busy != null || draft ? null : () => _openConnect('${ch['id']}'), child: const Text('Settings')),
                  ]),
              ])),
            ),
          for (final o in offered.where((o) => !connected.contains(o['code'])))
            SizedBox(
              width: w,
              child: tile(
                dashed: true,
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    _channelMark(o['code'] as String?),
                    const SizedBox(width: 10),
                    Expanded(child: Text('${o['name']}', style: AppFonts.sans(fontWeight: FontWeight.w700))),
                    _pill(_Tone.idle, 'Not connected'),
                  ]),
                  if (widget.canWrite)
                    Padding(
                      padding: const EdgeInsets.only(top: 10, bottom: 6),
                      child: OutlinedButton.icon(
                        onPressed: _busy != null || draft ? null : () => _openConnect('${o['code']}'),
                        icon: _busy == 'connect:${o['code']}' ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_link, size: 18),
                        label: const Text('Connect'),
                      ),
                    ),
                ]),
              ),
            ),
        ]);
      }),
      const SizedBox(height: 16),
      Text('After you connect a channel, its bookings import into Reservations and every price, block and booking in Bleiben updates it within a minute.',
          style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
    ]);
  }
}

// ── Mapping ─────────────────────────────────────────────────────────────────
class _Mapping extends StatefulWidget {
  const _Mapping({super.key, required this.api, required this.property, required this.canWrite, required this.onConnect});
  final ApiClient api;
  final Map property;
  final bool canWrite;
  final VoidCallback onConnect;

  @override
  State<_Mapping> createState() => _MappingState();
}

class _MappingState extends State<_Mapping> with _Loader {
  @override
  Future fetch() => widget.api.get('$_base/mapping?property_id=${widget.property['id']}');

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final d = data!;
    if (d['configured'] != true) return ListView(children: [_notConfigured()]);
    final channels = ((d['channels'] as List?) ?? const []).cast<Map>();
    final rooms = ((d['rooms'] as List?) ?? const []).cast<Map>();
    if (d['property']['connected'] != true) {
      return _empty(Icons.account_tree_outlined, 'Not on any channel yet', 'Connect a channel first. Your rooms appear here so you can check each one is matched.',
          action: widget.canWrite ? ElevatedButton(onPressed: widget.onConnect, child: const Text('Go to Channels')) : null);
    }
    var unmapped = 0;
    for (final r in rooms) {
      unmapped += ((r['channels'] as List?) ?? const []).where((c) => c['mapped'] != true).length;
    }
    TextStyle head = AppFonts.sans(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.muted, letterSpacing: 0.5);
    return ListView(padding: const EdgeInsets.only(bottom: 32), children: [
      if (d['channels_error'] != null) ...[_banner('Couldn\'t load channels: ${d['channels_error']}'), const SizedBox(height: 12)],
      if (unmapped > 0) ...[
        _banner('$unmapped room ${unmapped == 1 ? 'match is' : 'matches are'} missing. Bookings for unmatched rooms wait until you match them in the channel\'s settings.',
            icon: Icons.link_off),
        const SizedBox(height: 12),
      ],
      Container(
        decoration: _cardBox(),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: DataTable(
            headingRowHeight: 40,
            columns: [
              DataColumn(label: Text('ROOM', style: head)),
              DataColumn(label: Text('UNITS', style: head)),
              DataColumn(label: Text('SENT TO CHANNELS', style: head)),
              for (final c in channels) DataColumn(label: Text('${c['name']}'.toUpperCase(), style: head)),
            ],
            rows: [
              for (final r in rooms)
                DataRow(cells: [
                  DataCell(Text('${r['name']}', style: AppFonts.sans(fontWeight: FontWeight.w600))),
                  DataCell(Text('${r['units']}')),
                  DataCell(r['synced'] == true ? _pill(_Tone.ok, 'Yes · ${_ago(r['synced_at'] as String?)}') : _pill(_Tone.warn, 'Not yet')),
                  for (final c in ((r['channels'] as List?) ?? const []).cast<Map>())
                    DataCell(c['mapped'] == true ? _pill(_Tone.ok, 'Matched') : _pill(_Tone.bad, 'Not matched')),
                ]),
            ],
          ),
        ),
      ),
      if (channels.isEmpty) Padding(padding: const EdgeInsets.all(14), child: Text('No channels connected to this property yet.', style: AppFonts.sans(color: AppTheme.muted))),
      if (widget.canWrite && channels.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 12),
          child: Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(onPressed: widget.onConnect, icon: const Icon(Icons.edit, size: 18), label: const Text('Fix matches in channel settings')),
          ),
        ),
    ]);
  }
}

// ── Analytics ───────────────────────────────────────────────────────────────
const _ranges = [
  ('30', 'Last 30 days'),
  ('90', 'Last 90 days'),
  ('365', 'Last 12 months'),
  ('next90', 'Next 90 days (on the books)'),
];
const _chColors = [Color(0xFF2F5D50), Color(0xFFC8794A), Color(0xFF4A7FC8), Color(0xFF9A6BC0), Color(0xFFC0A03A), Color(0xFF5AA58A), Color(0xFFB55A6A), Color(0xFF777777)];
const _monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _pct(dynamic n) => '${(((n as num?) ?? 0) * 100).round()}%';

class _Analytics extends StatefulWidget {
  const _Analytics({super.key, required this.api, required this.properties});
  final ApiClient api;
  final List properties;

  @override
  State<_Analytics> createState() => _AnalyticsState();
}

class _AnalyticsState extends State<_Analytics> with _Loader {
  String _range = '90';
  int _pid = 0;

  (String, String) _dates() {
    final now = DateTime.now();
    return switch (_range) {
      'next90' => (ymd(now), ymd(now.add(const Duration(days: 90)))),
      _ => (ymd(now.subtract(Duration(days: int.parse(_range) - 1))), ymd(now.add(const Duration(days: 1)))),
    };
  }

  @override
  Future fetch() {
    final (from, to) = _dates();
    return widget.api.get('$_base/analytics?from=$from&to=$to${_pid != 0 ? '&property_id=$_pid' : ''}');
  }

  void _set(VoidCallback f) {
    setState(() {
      f();
      data = null;
      error = null;
    });
    load();
  }

  void _export(Map d) {
    String cell(dynamic v) => '"${'${v ?? ''}'.replaceAll('"', '""')}"';
    final rows = <List>[
      ['Channel', 'Bookings', 'Cancelled', 'Cancellation rate', 'Nights', 'Revenue', 'Commission', 'After commission', 'Avg nightly rate', 'Avg days booked ahead', 'Avg stay (nights)', 'Revenue share'],
      for (final c in (d['channels'] as List).cast<Map>())
        [c['channel'], c['bookings'], c['cancelled'], c['cancellation_rate'], c['nights'], c['revenue'], c['commission'], c['net'], c['adr'], c['avg_lead_days'], c['avg_stay_nights'], c['revenue_share']],
    ];
    final t = d['totals'] as Map;
    rows.add(['Total', t['bookings'], t['cancelled'], t['cancellation_rate'], t['nights'], t['revenue'], t['commission'], t['net'], t['adr'], '', '', 1]);
    final ok = downloadText('bleiben-channel-analytics-${d['from']}-to-${d['to']}.csv', rows.map((r) => r.map(cell).join(',')).join('\r\n'));
    if (!ok && mounted) showSnack(context, 'Export works in the web app');
  }

  @override
  Widget build(BuildContext context) {
    final filters = Wrap(spacing: 12, runSpacing: 12, crossAxisAlignment: WrapCrossAlignment.end, children: [
      SizedBox(
        width: 240,
        child: DropdownButtonFormField<String>(
          key: const Key('cm-analytics-range'),
          initialValue: _range,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Period'),
          items: [for (final r in _ranges) DropdownMenuItem(value: r.$1, child: Text(r.$2, overflow: TextOverflow.ellipsis))],
          onChanged: (v) => _set(() => _range = v ?? '90'),
        ),
      ),
      SizedBox(
        width: 260,
        child: DropdownButtonFormField<int>(
          initialValue: _pid,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Property'),
          items: [
            const DropdownMenuItem(value: 0, child: Text('All properties')),
            for (final p in widget.properties.cast<Map>()) DropdownMenuItem(value: (p['id'] as num).toInt(), child: Text('${p['title']}', overflow: TextOverflow.ellipsis)),
          ],
          onChanged: (v) => _set(() => _pid = v ?? 0),
        ),
      ),
      if (data != null && (data!['channels'] as List).isNotEmpty)
        SizedBox(
          width: 150,
          child: OutlinedButton.icon(onPressed: () => _export(data!), icon: const Icon(Icons.download, size: 18), label: const Text('Export CSV')),
        ),
    ]);
    final wait = loadingOrError();
    if (wait != null) return ListView(padding: const EdgeInsets.only(top: 8), children: [filters, const SizedBox(height: 40), SizedBox(height: 200, child: wait)]);
    final d = data!;
    final t = (d['totals'] as Map).cast<String, dynamic>();
    final channels = (d['channels'] as List).cast<Map>();
    final months = (d['months'] as List).cast<Map>();
    Color color(String name) {
      final i = channels.indexWhere((c) => c['channel'] == name);
      return _chColors[(i < 0 ? 0 : i) % _chColors.length];
    }

    final maxMonth = months.fold<num>(1, (m, x) => (x['revenue'] as num) > m ? x['revenue'] as num : m);
    TextStyle head = AppFonts.sans(fontSize: 12, fontWeight: FontWeight.w600, color: AppTheme.muted);
    return ListView(key: const Key('cm-analytics'), padding: const EdgeInsets.only(top: 8, bottom: 24), children: [
      filters,
      const SizedBox(height: 16),
      LayoutBuilder(builder: (context, c) {
        final cols = c.maxWidth >= 1000 ? 5 : (c.maxWidth >= 420 ? 2 : 1);
        final w = (c.maxWidth - (cols - 1) * 12) / cols;
        return Wrap(spacing: 12, runSpacing: 12, children: [
          _Stat(width: w, label: 'Revenue', value: money((t['revenue'] as num?) ?? 0), icon: Icons.payments_outlined),
          _Stat(width: w, label: 'After commission', value: money((t['net'] as num?) ?? 0), icon: Icons.account_balance_wallet_outlined),
          _Stat(width: w, label: 'Occupancy', value: _pct(t['occupancy']), icon: Icons.hotel_outlined),
          _Stat(width: w, label: 'Average nightly rate', value: money((t['adr'] as num?) ?? 0), icon: Icons.sell_outlined),
          _Stat(width: w, label: 'Cancellations', value: '${t['cancelled']} of ${t['bookings']}', icon: Icons.event_busy_outlined, tone: ((t['cancellation_rate'] as num?) ?? 0) > 0.2 ? _Tone.warn : null),
        ]);
      }),
      const SizedBox(height: 16),
      if (channels.isEmpty)
        _empty(Icons.insights_outlined, 'No stays in this period', 'Bookings from your channels and direct bookings show here once guests stay.')
      else ...[
        Container(
          padding: const EdgeInsets.fromLTRB(18, 16, 18, 12),
          decoration: _cardBox(),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('By channel', style: AppFonts.sans(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: DataTable(
                key: const Key('cm-analytics-table'),
                headingRowHeight: 36,
                columnSpacing: 22,
                columns: [
                  for (final h in ['Channel', 'Bookings', 'Cancelled', 'Nights', 'Revenue', 'Commission', 'After commission', 'Avg nightly', 'Booked ahead', 'Avg stay', 'Share'])
                    DataColumn(label: Text(h, style: head), numeric: const {'Revenue', 'Commission', 'After commission', 'Avg nightly'}.contains(h)),
                ],
                rows: [
                  for (final c in channels)
                    DataRow(cells: [
                      DataCell(Row(mainAxisSize: MainAxisSize.min, children: [
                        Container(width: 10, height: 10, decoration: BoxDecoration(color: color('${c['channel']}'), borderRadius: BorderRadius.circular(3))),
                        const SizedBox(width: 8),
                        Text('${c['channel']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                      ])),
                      DataCell(Text('${c['bookings']}')),
                      DataCell(Text((c['cancelled'] as num) > 0 ? '${c['cancelled']} (${_pct(c['cancellation_rate'])})' : '0')),
                      DataCell(Text('${c['nights']}')),
                      DataCell(Text(money(c['revenue'] as num))),
                      DataCell(Text((c['commission'] as num) > 0 ? money(c['commission'] as num) : '—')),
                      DataCell(Text(money(c['net'] as num), style: AppFonts.sans(fontWeight: FontWeight.w600))),
                      DataCell(Text(money(c['adr'] as num))),
                      DataCell(Text('${(c['avg_lead_days'] as num).round()} days')),
                      DataCell(Text('${(c['avg_stay_nights'] as num).toStringAsFixed(1)} nights')),
                      DataCell(Text(_pct(c['revenue_share']))),
                    ]),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Text('Revenue and nights count stays inside the period. Commission is what the channel reports; direct bookings have none.',
                style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
          ]),
        ),
        if (months.length > 1) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.fromLTRB(18, 16, 18, 12),
            decoration: _cardBox(),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Revenue by month', style: AppFonts.sans(fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              SizedBox(
                height: 170,
                child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  for (final m in months)
                    Expanded(
                      child: Tooltip(
                        message: '${m['month']}: ${money(m['revenue'] as num)}',
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 5),
                          child: Column(children: [
                            Expanded(
                              child: LayoutBuilder(builder: (context, c) {
                                final byCh = (m['by_channel'] as Map).cast<String, num>();
                                return Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                                  for (final e in byCh.entries.toList().reversed)
                                    Container(height: c.maxHeight * e.value / maxMonth, decoration: BoxDecoration(color: color(e.key), borderRadius: BorderRadius.circular(2))),
                                ]);
                              }),
                            ),
                            const SizedBox(height: 4),
                            Text(_monthNames[int.parse('${m['month']}'.substring(5, 7)) - 1], style: AppFonts.sans(fontSize: 11.5, color: AppTheme.muted)),
                          ]),
                        ),
                      ),
                    ),
                ]),
              ),
            ]),
          ),
        ],
      ],
    ]);
  }
}


class _Stat extends StatelessWidget {
  const _Stat({required this.width, required this.label, required this.value, required this.icon, this.tone});
  final double width;
  final String label;
  final String value;
  final IconData icon;
  final _Tone? tone;

  @override
  Widget build(BuildContext context) {
    final color = switch (tone) {
      _Tone.ok => AppTheme.success,
      _Tone.warn => AppTheme.warningInk,
      _Tone.bad => AppTheme.danger,
      _ => AppTheme.ink,
    };
    return SizedBox(
      width: width,
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: Color(0xFFD8E0EC))),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Icon(icon, size: 18, color: AppTheme.muted),
                const SizedBox(width: 8),
                Expanded(child: Text(label, style: AppFonts.sans(fontSize: 13, color: AppTheme.muted), overflow: TextOverflow.ellipsis)),
              ]),
              const SizedBox(height: 8),
              Text(value, style: AppFonts.display(fontSize: 24, fontWeight: FontWeight.w600, color: color)),
            ]),
          ),
        ),
      ),
    );
  }
}

// ── Inventory: Channex-style grid, one row per restriction code ─────────────
String _nightsText(num n) => '$n night${n == 1 ? '' : 's'}';

typedef _InvCell = (String, bool);

/// Code, label, room-level (true) or per rate plan, and how a night shows.
final _invRows = <(String, String, bool, _InvCell Function(Map))>[
  ('AVL', 'Availability', true, (c) => ('${c['blocked'] == true ? 0 : c['available']}', c['available'] == 0 || c['blocked'] == true)),
  ('AVO', 'Availability offset', true, (c) => ('${c['availability_offset'] ?? 0}', ((c['availability_offset'] as num?) ?? 0) > 0)),
  ('MAL', 'Max availability', true, (c) => (c['max_availability'] == null ? '' : '${c['max_availability']}', c['max_availability'] != null)),
  ('CTA', 'Closed to arrival', false, (c) => (c['closed_to_arrival'] == true ? '✕' : '', c['closed_to_arrival'] == true)),
  ('CTD', 'Closed to departure', false, (c) => (c['closed_to_departure'] == true ? '✕' : '', c['closed_to_departure'] == true)),
  ('MXS', 'Max stay', false, (c) => (((c['max_stay'] as num?) ?? 0) > 0 ? '${c['max_stay']}' : '', ((c['max_stay'] as num?) ?? 0) > 0)),
  ('MSA', 'Min stay arrival', false, (c) => ('${c['min_stay_arrival'] ?? c['min_stay'] ?? 1}', ((c['min_stay_arrival'] ?? c['min_stay'] ?? 1) as num) > 1)),
  ('MST', 'Min stay through', false, (c) => ('${c['min_stay_through'] ?? c['min_stay'] ?? 1}', ((c['min_stay_through'] ?? c['min_stay'] ?? 1) as num) > 1)),
  ('RATE', 'Rate', false, (c) => (money(c['price'] as num), false)),
  ('SS', 'Stop sell', false, (c) => (c['stop_sell'] == true ? '✕' : '', c['stop_sell'] == true)),
];
final _invAll = [for (final r in _invRows) r.$1];
final _invPresets = <(String, List<String>)>[
  ('All restrictions', _invAll),
  ('Only availability', ['AVL']),
  ('Rate and availability', ['AVL', 'RATE']),
];

/// What the Value Override dialog can change: code, label, kind and the Calendar field it writes.
const _overrides = <(String, String, String, String?)>[
  ('AVL', 'Availability', 'open', null),
  ('RATE', 'Rate', 'money', null),
  ('MSA', 'Min Stay Arrival', 'nights', 'min_stay'),
  ('MST', 'Min Stay Through', 'nights', 'min_stay_through'),
  ('MXS', 'Max Stay', 'nights0', 'max_stay'),
  ('CTA', 'Closed To Arrival', 'flag', 'closed_to_arrival'),
  ('CTD', 'Closed To Departure', 'flag', 'closed_to_departure'),
  ('SS', 'Stop Sell', 'flag', 'stop_sell'),
];

String _overrideStart(String code, Map c) => switch (code) {
      'AVL' => c['blocked'] == true ? 'closed' : 'open',
      'RATE' => '${c['price'] ?? ''}',
      'MSA' => '${c['min_stay_arrival'] ?? c['min_stay'] ?? 1}',
      'MST' => '${c['min_stay_through'] ?? c['min_stay'] ?? 1}',
      'MXS' => '${c['max_stay'] ?? 0}',
      'CTA' => c['closed_to_arrival'] == true ? 'yes' : 'no',
      'CTD' => c['closed_to_departure'] == true ? 'yes' : 'no',
      _ => c['stop_sell'] == true ? 'yes' : 'no',
    };

/// Channex's "Value Override": room, rate plan, dates, restriction and its value.
class _ValueOverrideDialog extends StatefulWidget {
  const _ValueOverrideDialog({required this.rooms, required this.roomId, required this.code, required this.date, required this.cell, required this.currency, required this.today});
  final List<Map> rooms;
  final Object roomId;
  final String code;
  final String date;
  final Map cell;
  final String currency;
  final String today;

  @override
  State<_ValueOverrideDialog> createState() => _ValueOverrideDialogState();
}

class _ValueOverrideDialogState extends State<_ValueOverrideDialog> {
  late String _room = '${widget.roomId}';
  late String _from = widget.date;
  late String _to = widget.date;
  late String _code = _overrides.any((o) => o.$1 == widget.code) ? widget.code : 'RATE';
  late String _value = _overrideStart(_code, widget.cell);
  late final _valueCtl = TextEditingController(text: _value);
  String? _err;

  @override
  void dispose() {
    _valueCtl.dispose();
    super.dispose();
  }

  (String, String, String, String?) get _o => _overrides.firstWhere((o) => o.$1 == _code);

  Future<void> _pick(bool start) async {
    final first = parseYmd(start ? widget.today : _from);
    final cur = parseYmd(start ? _from : _to);
    final d = await showDatePicker(context: context, firstDate: first, lastDate: first.add(const Duration(days: 730)), initialDate: cur.isBefore(first) ? first : cur);
    if (d == null) return;
    setState(() {
      if (start) {
        _from = ymd(d);
        if (_to.compareTo(_from) < 0) _to = _from;
      } else {
        _to = ymd(d);
      }
    });
  }

  void _ok() {
    final kind = _o.$3;
    final n = num.tryParse(_value);
    String? e;
    if (_to.compareTo(_from) < 0) e = 'The end date is before the start date';
    if (kind == 'money' && !(n != null && n > 0)) e = 'Enter a rate above 0';
    if (kind == 'nights' && !(n != null && n == n.roundToDouble() && n >= 1 && n <= 365)) e = 'Enter 1 to 365 nights';
    if (kind == 'nights0' && !(n != null && n == n.roundToDouble() && n >= 0 && n <= 365)) e = 'Enter 0 to 365 nights (0 = no limit)';
    if (e != null) return setState(() => _err = e);
    Navigator.pop(context, {'room_id': int.tryParse(_room) ?? _room, 'from': _from, 'to': _to, 'code': _code, 'value': _value});
  }

  @override
  Widget build(BuildContext context) {
    final room = widget.rooms.firstWhere((r) => '${r['id']}' == _room, orElse: () => widget.rooms.first);
    final main = ((room['plans'] as List?) ?? const []).cast<Map>().where((p) => p['is_primary'] == true).firstOrNull;
    final kind = _o.$3;
    Widget dateBox(String label, String v, bool start) => Expanded(
          child: InkWell(
            key: Key(start ? 'cm-override-from' : 'cm-override-to'),
            onTap: () => _pick(start),
            child: InputDecorator(decoration: InputDecoration(labelText: label, border: const OutlineInputBorder(), isDense: true), child: Text(prettyDate(v))),
          ),
        );
    return AlertDialog(
      title: const Text('Value Override'),
      content: SizedBox(
        width: 420,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            DropdownButtonFormField<String>(
              initialValue: _room,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Room Type', border: OutlineInputBorder(), isDense: true),
              items: [for (final r in widget.rooms) DropdownMenuItem(value: '${r['id']}', child: Text('${r['name']}'))],
              onChanged: (v) => setState(() => _room = v ?? _room),
            ),
            const SizedBox(height: 12),
            InputDecorator(
              decoration: const InputDecoration(labelText: 'Rate Plan', border: OutlineInputBorder(), isDense: true, enabled: false),
              child: Text(_code == 'AVL' ? 'All rate plans (availability is per room)' : '${main?['title'] ?? 'Main plan'}', style: AppFonts.sans(color: AppTheme.muted)),
            ),
            const SizedBox(height: 12),
            Row(children: [dateBox('From', _from, true), const SizedBox(width: 10), dateBox('To', _to, false)]),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              key: const Key('cm-override-code'),
              initialValue: _code,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Restriction', border: OutlineInputBorder(), isDense: true),
              items: [for (final o in _overrides) DropdownMenuItem(value: o.$1, child: Text(o.$2))],
              onChanged: (v) {
                if (v == null) return;
                final cell = ((room['cells'] as List?) ?? const []).cast<Map>().where((c) => c['date'] == _from).firstOrNull ?? const {};
                setState(() {
                  _code = v;
                  _value = _overrideStart(v, cell);
                  _valueCtl.text = _value;
                });
              },
            ),
            const SizedBox(height: 12),
            if (kind == 'open')
              DropdownButtonFormField<String>(
                initialValue: _value,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Value', border: OutlineInputBorder(), isDense: true),
                items: const [
                  DropdownMenuItem(value: 'open', child: Text('Open — sell the free units')),
                  DropdownMenuItem(value: 'closed', child: Text('Closed — 0 available')),
                ],
                onChanged: (v) => setState(() => _value = v ?? _value),
              )
            else if (kind == 'flag')
              CheckboxListTile(
                key: const Key('cm-override-flag'),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _value == 'yes',
                title: Text(_o.$2),
                onChanged: (v) => setState(() => _value = v == true ? 'yes' : 'no'),
              )
            else
              TextField(
                key: const Key('cm-override-value'),
                controller: _valueCtl,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.allow(RegExp(kind == 'money' ? r'[\d.]' : r'\d'))],
                decoration: InputDecoration(
                  labelText: 'Value',
                  border: const OutlineInputBorder(),
                  isDense: true,
                  suffixText: kind == 'money' ? widget.currency : 'nights',
                  helperText: kind == 'nights0' ? '0 = no limit' : null,
                ),
                onChanged: (v) => _value = v,
              ),
            const SizedBox(height: 10),
            Text('Derived rate plans follow the main plan. Changes reach your channels within a minute.', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
            if (_err != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_err!, style: AppFonts.sans(color: AppTheme.danger, fontSize: 13))),
          ]),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(key: const Key('cm-override-ok'), onPressed: _ok, child: const Text('OK')),
      ],
    );
  }
}

class _Inventory extends StatefulWidget {
  const _Inventory({super.key, required this.api, required this.property, required this.canWrite});
  final ApiClient api;
  final Map property;
  final bool canWrite;

  @override
  State<_Inventory> createState() => _InventoryState();
}

class _InventoryState extends State<_Inventory> with _Loader {
  static const _days = 14;
  final String _today = ymd(DateTime.now());
  late String _from = _today;
  Set<String> _codes = {..._invAll};
  Set<String>? _rooms; // null = all
  Set<String>? _plans;
  Set<String>? _channels;

  @override
  Future fetch() => widget.api.get('$_base/inventory?property_id=${widget.property['id']}&from=$_from&days=$_days');

  void _shift(int n) {
    final next = ymd(parseYmd(_from).add(Duration(days: n)));
    setState(() => _from = next.compareTo(_today) < 0 ? _today : next);
    load();
  }

  String get _filterLabel {
    for (final (label, codes) in _invPresets) {
      if (codes.length == _codes.length && codes.every(_codes.contains)) return label;
    }
    return '${_codes.length} restrictions';
  }

  Widget _filter() => MenuAnchor(
        builder: (context, ctl, _) => OutlinedButton.icon(
          key: const Key('cm-inv-filter'),
          onPressed: () => ctl.isOpen ? ctl.close() : ctl.open(),
          icon: const Icon(Icons.filter_list, size: 18),
          label: Text(_filterLabel),
        ),
        menuChildren: [
          for (final (label, codes) in _invPresets) MenuItemButton(onPressed: () => setState(() => _codes = {...codes}), child: Text(label)),
          const Divider(height: 1),
          for (final r in _invRows)
            CheckboxMenuButton(
              value: _codes.contains(r.$1),
              closeOnActivate: false,
              onChanged: (_) => setState(() => _codes.contains(r.$1) ? _codes.remove(r.$1) : _codes.add(r.$1)),
              child: Text('${r.$1}  ${r.$2}'),
            ),
        ],
      );

  /// A Channex-style filter with checkboxes; `null` = everything.
  Widget _multi(String key, String label, List<(String, String)> options, Set<String>? value, ValueChanged<Set<String>?> onChanged) => MenuAnchor(
        builder: (context, ctl, _) => OutlinedButton(
          key: Key(key),
          onPressed: () => ctl.isOpen ? ctl.close() : ctl.open(),
          child: Text(value == null ? 'All ${label.toLowerCase()}' : '${value.length} ${label.toLowerCase()}'),
        ),
        menuChildren: [
          MenuItemButton(onPressed: () => onChanged(null), child: Text('All ${label.toLowerCase()}')),
          const Divider(height: 1),
          if (options.isEmpty) Padding(padding: const EdgeInsets.all(12), child: Text('No ${label.toLowerCase()}', style: AppFonts.sans(color: AppTheme.muted))),
          for (final (v, text) in options)
            CheckboxMenuButton(
              value: value == null || value.contains(v),
              closeOnActivate: false,
              onChanged: (_) {
                final cur = value ?? {for (final o in options) o.$1};
                final next = cur.contains(v) ? ({...cur}..remove(v)) : {...cur, v};
                onChanged(next.length == options.length ? null : next);
              },
              child: Text(text),
            ),
        ],
      );

  Future<void> _override(List<Map> rooms, Object roomId, String code, Map cell) async {
    final v = await showDialog<Map>(
      context: context,
      builder: (_) => _ValueOverrideDialog(rooms: rooms, roomId: roomId, code: code, date: '${cell['date']}', cell: cell, currency: '${data?['property']?['currency'] ?? 'INR'}', today: _today),
    );
    if (v == null) return;
    final o = _overrides.firstWhere((x) => x.$1 == v['code']);
    final base = <String, dynamic>{
      'room_ids': [v['room_id']],
      'from': v['from'],
      'to': v['to'],
    };
    try {
      switch (o.$3) {
        case 'open':
          await widget.api.post(v['value'] == 'closed' ? '/api/calendar/blocks' : '/api/calendar/unblock', {...base, 'reason': 'Closed in Inventory'});
        case 'money':
          await widget.api.put('/api/calendar/rates', {...base, 'price': num.parse('${v['value']}')});
        case 'flag':
          await widget.api.put('/api/calendar/rules', {...base, o.$4!: v['value'] == 'yes'});
        default:
          final n = int.parse('${v['value']}');
          await widget.api.put('/api/calendar/rules', {...base, o.$4!: o.$3 == 'nights0' && n == 0 ? null : n});
      }
      final when = v['from'] == v['to'] ? prettyDate('${v['from']}') : '${prettyDate('${v['from']}')} – ${prettyDate('${v['to']}')}';
      if (mounted) showSnack(context, '${o.$2} updated · $when');
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final d = data!;
    if (d['configured'] != true) return ListView(children: [_notConfigured()]);
    final rooms = ((d['rooms'] as List?) ?? const []).cast<Map>();
    final channels = ((d['channels'] as List?) ?? const []).cast<Map>();
    final dates = rooms.isEmpty ? <String>[] : ((rooms.first['cells'] as List).cast<Map>()).map((c) => c['date'] as String).toList();
    final roomRows = _invRows.where((r) => r.$3 && _codes.contains(r.$1)).toList();
    final planRows = _invRows.where((r) => !r.$3 && _codes.contains(r.$1)).toList();
    final editable = {for (final o in _overrides) o.$1};
    const labelW = 170.0;
    const cellW = 66.0;
    const line = BorderSide(color: Color(0xFFD8E0EC));

    Widget cell(String text, {Color? color, bool bold = false, double size = 13, double width = cellW, Alignment align = Alignment.center, VoidCallback? onTap, String? tip, Key? key}) {
      Widget box = Container(
        width: width,
        height: 34,
        alignment: align,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        decoration: const BoxDecoration(border: Border(bottom: line)),
        child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: size, fontWeight: bold ? FontWeight.w600 : FontWeight.w400, color: color ?? AppTheme.ink)),
      );
      if (onTap != null) box = InkWell(key: key, onTap: onTap, child: box);
      if (tip != null) box = Tooltip(message: tip, child: box);
      return box;
    }

    Widget label(String code, String text) => Container(
          width: labelW,
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          alignment: Alignment.centerLeft,
          decoration: const BoxDecoration(border: Border(bottom: line)),
          child: Text.rich(
            TextSpan(children: [
              TextSpan(text: '$code  ', style: AppFonts.sans(fontWeight: FontWeight.w700, fontSize: 13)),
              TextSpan(text: text, style: AppFonts.sans(fontSize: 11.5, color: AppTheme.muted)),
            ]),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
        );

    Widget valueCell(String code, _InvCell Function(Map) show, Map c, {VoidCallback? onTap, String? tip, Key? key}) {
      final (text, hot) = show(c);
      final danger = hot && (code == 'AVL' || code == 'SS');
      return cell(text,
          size: code == 'RATE' ? 12.5 : 13,
          bold: hot,
          onTap: onTap,
          tip: tip,
          key: key,
          color: danger ? AppTheme.danger : (hot ? AppTheme.terra : (code == 'RATE' ? null : AppTheme.muted)));
    }

    Widget band(String text, {String? sub, bool room = true}) => Container(
          width: labelW + cellW * dates.length,
          height: room ? 34 : 30,
          alignment: Alignment.centerLeft,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: BoxDecoration(color: room ? AppTheme.canvas : const Color(0xFFFAFBFD), border: const Border(bottom: line)),
          child: Text.rich(
            TextSpan(children: [
              TextSpan(text: text, style: AppFonts.sans(fontWeight: room ? FontWeight.w700 : FontWeight.w600, fontSize: room ? 14 : 12.5)),
              if (sub != null && sub.isNotEmpty) TextSpan(text: '   $sub', style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
            ]),
          ),
        );

    final head = Row(children: [
      cell('ROOM / RATE', width: labelW, align: Alignment.centerLeft, size: 12, color: AppTheme.muted),
      for (final day in dates)
        Builder(builder: (_) {
          final dt = parseYmd(day);
          return Container(
            width: cellW,
            height: 52,
            decoration: BoxDecoration(color: dt.weekday >= 6 ? AppTheme.canvas : null, border: const Border(bottom: line)),
            child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
              Text(const ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'][dt.weekday - 1], style: AppFonts.sans(fontSize: 11, fontWeight: FontWeight.w600, color: AppTheme.muted)),
              Text('${dt.day}', style: AppFonts.sans(fontSize: 13, fontWeight: FontWeight.w600)),
              Text(const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dt.month - 1], style: AppFonts.sans(fontSize: 10.5, color: AppTheme.muted)),
            ]),
          );
        }),
    ]);

    final body = <Widget>[head];
    for (final r in rooms.where((r) => _rooms == null || _rooms!.contains('${r['id']}'))) {
      final cells = (r['cells'] as List).cast<Map>();
      body.add(band('${r['name']}'));
      for (final (code, text, _, show) in roomRows) {
        body.add(Row(children: [
          label(code, text),
          for (final c in cells)
            valueCell(code, show, c,
                key: Key('cm-inv-${r['id']}-$code-${c['date']}'), onTap: widget.canWrite && editable.contains(code) ? () => _override(rooms, r['id'] as Object, code, c) : null),
        ]));
      }
      final plans = ((r['plans'] as List?) ?? const []).cast<Map>().where((p) =>
          (_plans == null || _plans!.contains('${p['id']}')) && (_channels == null || ((p['channel_ids'] as List?) ?? const []).any((c) => _channels!.contains('$c'))));
      for (final p in plans) {
        final primary = p['is_primary'] == true;
        if (planRows.isNotEmpty) {
          body.add(band('${p['title']}', room: false, sub: [p['meal_label'], if (p['rate_mode'] == 'derived') 'derived', if (!primary) 'set in Rooms & rates'].whereType<Object>().join(' · ')));
        }
        final pc = (p['cells'] as List).cast<Map>();
        for (final (code, text, _, show) in planRows) {
          body.add(Row(children: [
            label(code, text),
            for (var i = 0; i < pc.length; i++)
              valueCell(code, show, pc[i],
                  key: Key('cm-inv-${p['id']}-$code-${pc[i]['date']}'),
                  onTap: primary && widget.canWrite && editable.contains(code) ? () => _override(rooms, r['id'] as Object, code, cells[i]) : null,
                  tip: primary ? null : (p['rate_mode'] == 'derived' ? 'Follows its parent plan. Change it in Rooms & rates.' : 'Change this plan in Rooms & rates.')),
          ]));
        }
      }
    }

    return ListView(padding: const EdgeInsets.only(bottom: 32), children: [
      _ChannelCheck(api: widget.api, property: widget.property, canWrite: widget.canWrite),
      Wrap(spacing: 6, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        IconButton(tooltip: 'Earlier', onPressed: _from.compareTo(_today) <= 0 ? null : () => _shift(-_days), icon: const Icon(Icons.chevron_left)),
        Text(dates.isEmpty ? '' : '${prettyDate(dates.first)} – ${prettyDate(dates.last)}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
        IconButton(tooltip: 'Later', onPressed: () => _shift(_days), icon: const Icon(Icons.chevron_right)),
        if (_from != _today)
          TextButton(
            onPressed: () {
              setState(() => _from = _today);
              load();
            },
            child: const Text('Today'),
          ),
        if (d['property']['connected'] != true) _pill(_Tone.idle, 'Not on any channel yet'),
        _filter(),
        _multi('cm-inv-rooms', 'Rooms', [for (final r in rooms) ('${r['id']}', '${r['name']}')], _rooms, (v) => setState(() => _rooms = v)),
        _multi('cm-inv-rates', 'Rates', [
          for (final r in rooms)
            for (final p in ((r['plans'] as List?) ?? const []).cast<Map>()) ('${p['id']}', '${p['title']}')
        ], _plans, (v) => setState(() => _plans = v)),
        _multi('cm-inv-channels', 'Channels', [for (final c in channels) ('${c['id']}', '${c['name']}${c['active'] == true ? '' : ' (paused)'}')], _channels, (v) => setState(() => _channels = v)),
      ]),
      const SizedBox(height: 8),
      Container(
        clipBehavior: Clip.antiAlias,
        decoration: _cardBox(),
        child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: body)),
      ),
      const SizedBox(height: 12),
      Text(
          widget.canWrite
              ? 'Exactly what your channels receive for each night. Tap a value to change it; updates reach every channel within a minute.'
              : 'Exactly what your channels receive for each night.',
          style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
    ]);
  }
}

// ── Channel check: do channels hold what Bleiben holds? ─────────────────────
class _ChannelCheck extends StatefulWidget {
  const _ChannelCheck({required this.api, required this.property, required this.canWrite});
  final ApiClient api;
  final Map property;
  final bool canWrite;

  @override
  State<_ChannelCheck> createState() => _ChannelCheckState();
}

class _ChannelCheckState extends State<_ChannelCheck> with _Loader {
  String? _busy;
  bool _open = false;

  @override
  Future fetch() => widget.api.get('$_base/reconcile?property_id=${widget.property['id']}');

  Future<void> _run() async {
    setState(() => _busy = 'run');
    try {
      final r = (((await widget.api.post('$_base/reconcile', {'property_id': widget.property['id']})) as Map)['result'] as Map);
      final total = (r['total'] as num?) ?? 0;
      if (mounted) showSnack(context, r['error'] != null ? "Couldn't reach your channels" : total > 0 ? 'Channels differ on ${_nightsText(total)}' : 'Channels match Bleiben');
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _fix() async {
    setState(() => _busy = 'fix');
    try {
      await widget.api.post('$_base/reconcile/fix', {'property_id': widget.property['id']});
      if (mounted) showSnack(context, "Bleiben's values sent again");
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  String _val(String field, Object? v) {
    if (v == null) return '—';
    if (field == 'rate') return money(num.tryParse('$v') ?? 0);
    if (v is bool) return v ? 'yes' : 'no';
    return '$v';
  }

  @override
  Widget build(BuildContext context) {
    final d = data;
    if (d == null || d['configured'] != true || d['connected'] != true) return const SizedBox.shrink();
    final r = d['result'] as Map?;
    final total = (r?['total'] as num?) ?? 0;
    final fixed = r?['fixed_at'] != null && '${r!['fixed_at']}'.compareTo('${r['checked_at']}') > 0;
    final tone = r == null ? _Tone.idle : r['error'] != null ? _Tone.bad : total > 0 && !fixed ? _Tone.warn : _Tone.ok;
    final text = r == null
        ? 'Not checked yet. It runs every night.'
        : r['error'] != null
            ? 'Last check failed: ${r['error']}'
            : total == 0
                ? 'Channels match Bleiben for the next 12 months · checked ${_ago(r['checked_at'] as String?)}'
                : fixed
                    ? "${_nightsText(total)} were different; Bleiben's values were sent again ${_ago(r['fixed_at'] as String?)}"
                    : 'Channels differ on ${_nightsText(total)} · checked ${_ago(r['checked_at'] as String?)}';
    final color = switch (tone) { _Tone.ok => AppTheme.forest, _Tone.bad => AppTheme.danger, _Tone.warn => AppTheme.warningInk, _ => AppTheme.hint };
    final rooms = ((r?['rooms'] as List?) ?? const []).cast<Map>().where((x) => ((x['mismatched_nights'] as num?) ?? 0) > 0).toList();
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
      decoration: _cardBox().copyWith(border: Border(left: BorderSide(color: color, width: 3))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Icon(tone == _Tone.ok ? Icons.verified_outlined : tone == _Tone.idle ? Icons.fact_check_outlined : Icons.report_outlined, color: color),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Channel check', style: AppFonts.sans(fontWeight: FontWeight.w700)),
              Text(text, style: AppFonts.sans(fontSize: 13.5, color: AppTheme.muted)),
            ]),
          ),
          if (total > 0 && !fixed) TextButton(onPressed: () => setState(() => _open = !_open), child: Text(_open ? 'Hide' : 'Details')),
          if (widget.canWrite && total > 0 && !fixed) SizedBox(width: 210, child: ElevatedButton(onPressed: _busy != null ? null : _fix, child: Text(_busy == 'fix' ? 'Sending…' : "Send Bleiben's values"))),
          if (widget.canWrite)
            OutlinedButton.icon(onPressed: _busy != null ? null : _run, icon: const Icon(Icons.fact_check_outlined, size: 18), label: Text(_busy == 'run' ? 'Checking…' : 'Check now')),
        ]),
        if (_open && total > 0 && !fixed)
          for (final x in rooms)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${x['name']} · ${x['mismatched_nights']} nights (${prettyDate(x['from'] as String)} → ${prettyDate(x['to'] as String)}) · ${((x['fields'] as List?) ?? const []).join(', ')}',
                    style: AppFonts.sans(fontWeight: FontWeight.w600, fontSize: 13.5)),
                Text(
                  ((x['examples'] as List?) ?? const [])
                      .cast<Map>()
                      .take(3)
                      .map((e) => '${prettyDate(e['date'] as String)} ${'${e['label']}'.toLowerCase()}: Bleiben ${_val('${e['field']}', e['ours'])}, channel ${_val('${e['field']}', e['theirs'])}')
                      .join(' · '),
                  style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted),
                ),
              ]),
            ),
      ]),
    );
  }
}

// ── Bookings: requests waiting for an answer + channel bookings ─────────────
const _requestLabel = {'reservation_request': 'Booking request', 'inquiry': 'Inquiry', 'alteration_request': 'Change request'};
const _declineReasons = [
  ('dates_not_available', "Dates aren't available"),
  ('not_a_good_fit', 'Not a good fit for the space'),
  ('waiting_for_better_reservation', 'Waiting for a better match'),
  ('not_comfortable', 'Not comfortable with this request'),
  ('other', 'Other'),
];

String _stayText(Map r) {
  final a = r['check_in'] as String?;
  final b = r['check_out'] as String?;
  if (a == null || b == null) return '';
  final n = parseYmd(b).difference(parseYmd(a)).inDays;
  return '${prettyDate(a)} → ${prettyDate(b)} · $n night${n == 1 ? '' : 's'}';
}

String _when(String? iso) {
  final t = iso == null ? null : DateTime.tryParse(iso)?.toLocal();
  if (t == null) return '';
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  return '${prettyDate(ymd(t), year: true)}, $h:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}';
}

class _ChannelBookings extends StatefulWidget {
  const _ChannelBookings({super.key, required this.api, required this.property, required this.canWrite});
  final ApiClient api;
  final Map property;
  final bool canWrite;

  @override
  State<_ChannelBookings> createState() => _ChannelBookingsState();
}

class _ChannelBookingsState extends State<_ChannelBookings> with _Loader {
  String _status = 'upcoming';
  final _q = TextEditingController();
  Map<String, dynamic>? _requests;
  String? _requestsError;
  int? _open;
  bool _busy = false;

  @override
  Future fetch() async {
    _loadRequests();
    return widget.api.get('$_base/bookings?property_id=${widget.property['id']}&status=$_status&q=${Uri.encodeQueryComponent(_q.text.trim())}');
  }

  Future<void> _loadRequests() async {
    try {
      final r = ((await widget.api.get('$_base/requests?property_id=${widget.property['id']}')) as Map).cast<String, dynamic>();
      if (mounted) setState(() => (_requests = r, _requestsError = null));
    } catch (e) {
      if (mounted) setState(() => _requestsError = errorText(e));
    }
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _resolve(Map r, String action) async {
    final body = <String, dynamic>{'action': action};
    if (action == 'decline') {
      final v = await _declineDialog();
      if (v == null) return;
      body.addAll(v);
    } else if (action == 'special_offer') {
      final v = await _offerDialog(r['amount'] as num?);
      if (v == null) return;
      body['total_price'] = v;
    } else if (action == 'accept') {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text("Accept ${r['guest_name']}'s request?"),
          content: Text('${_stayText(r)}. The booking is confirmed on the channel and added to Reservations.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Accept')),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _busy = true);
    try {
      await widget.api.post('$_base/requests/${r['id']}/resolve', body);
      if (mounted) {
        showSnack(context, const {'accept': 'Request accepted', 'decline': 'Request declined', 'preapprove': 'Guest pre-approved', 'special_offer': 'Offer sent'}[action] ?? 'Done');
      }
      load();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<Map<String, dynamic>?> _declineDialog() {
    var reason = _declineReasons.first.$1;
    final msg = TextEditingController();
    return showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Decline request'),
          content: SizedBox(
            width: 420,
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              DropdownButtonFormField<String>(
                initialValue: reason,
                isExpanded: true,
                decoration: const InputDecoration(labelText: 'Reason'),
                items: [for (final (v, l) in _declineReasons) DropdownMenuItem(value: v, child: Text(l))],
                onChanged: (v) => set(() => reason = v ?? reason),
              ),
              const SizedBox(height: 12),
              TextField(key: const Key('decline-message'), controller: msg, minLines: 3, maxLines: 5, decoration: const InputDecoration(labelText: 'Message to the guest'), onChanged: (_) => set(() {})),
              const SizedBox(height: 8),
              Text("Declining can't be undone.", style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Back')),
            TextButton(
              onPressed: msg.text.trim().isEmpty ? null : () => Navigator.pop(ctx, {'reason': reason, 'message_to_guest': msg.text.trim()}),
              child: const Text('Decline'),
            ),
          ],
        ),
      ),
    );
  }

  Future<double?> _offerDialog(num? suggested) {
    final price = TextEditingController(text: suggested == null ? '' : '${suggested.round()}');
    return showDialog<double>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Send a special offer'),
        content: SizedBox(
          width: 380,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextField(controller: price, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Total price for the stay')),
            const SizedBox(height: 8),
            Text('The guest can book at this price for these dates.', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Back')),
          TextButton(
            onPressed: () {
              final v = double.tryParse(price.text.trim());
              if (v != null && v > 0) Navigator.pop(ctx, v);
            },
            child: const Text('Send offer'),
          ),
        ],
      ),
    );
  }

  Widget _requestCard(Map r, double width) {
    final inquiry = r['kind'] == 'inquiry';
    final details = [
      _stayText(r),
      if (r['guests'] != null) '${r['guests']} guest${r['guests'] == 1 ? '' : 's'}',
      if (r['amount'] != null) money(r['amount'] as num),
    ].where((x) => x.isNotEmpty).join(' · ');
    return Container(
      width: width,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      decoration: _cardBox(),
      foregroundDecoration: const BoxDecoration(border: Border(left: BorderSide(color: AppTheme.terra, width: 3))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _channelMark('ABB'),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                Text('${r['guest_name']}', style: AppFonts.sans(fontWeight: FontWeight.w700)),
                _pill(r['kind'] == 'reservation_request' ? _Tone.warn : _Tone.idle, _requestLabel[r['kind']] ?? '${r['kind']}'),
              ]),
              Text(details, style: AppFonts.sans(fontSize: 13.5, color: AppTheme.muted)),
              if (r['reply_by'] != null) Text('Reply by ${_when(r['reply_by'] as String?)}', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.warningInk)),
            ]),
          ),
        ]),
        if (widget.canWrite) ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(child: ElevatedButton(onPressed: _busy ? null : () => _resolve(r, inquiry ? 'preapprove' : 'accept'), child: Text(inquiry ? 'Pre-approve' : 'Accept'))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton(onPressed: _busy ? null : () => _resolve(r, inquiry ? 'special_offer' : 'decline'), child: Text(inquiry ? 'Special offer' : 'Decline'))),
          ]),
        ],
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final pending = ((_requests?['requests'] as List?) ?? const []).cast<Map>();
    final rows = ((data?['bookings'] as List?) ?? const []).cast<Map>();
    final today = ymd(DateTime.now());
    return RefreshIndicator(
      onRefresh: load,
      child: ListView(padding: const EdgeInsets.only(bottom: 32), children: [
        if (_requests?['configured'] == false) ...[_notConfigured(), const SizedBox(height: 12)],
        if (_requestsError != null) Text(_requestsError!, style: AppFonts.sans(color: AppTheme.danger)),
        if (pending.isNotEmpty) ...[
          Text('Waiting for your answer (${pending.length})', style: AppFonts.sans(fontWeight: FontWeight.w700)),
          const SizedBox(height: 10),
          LayoutBuilder(builder: (context, c) {
            final cols = (c.maxWidth / 340).floor().clamp(1, 3);
            final w = (c.maxWidth - (cols - 1) * 12) / cols;
            return Wrap(spacing: 12, runSpacing: 12, children: [for (final r in pending) _requestCard(r, w)]);
          }),
          const SizedBox(height: 16),
        ],
        Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          for (final (k, label) in const [('upcoming', 'Upcoming'), ('past', 'Past'), ('cancelled', 'Cancelled'), ('', 'All')])
            ChoiceChip(
              label: Text(label),
              selected: _status == k,
              showCheckmark: false,
              onSelected: (_) {
                setState(() => _status = k);
                load();
              },
            ),
          SizedBox(
            width: 240,
            child: TextField(
              controller: _q,
              decoration: const InputDecoration(labelText: 'Search guest or code', isDense: true, prefixIcon: Icon(Icons.search, size: 20)),
              onSubmitted: (_) => load(),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        if (error != null)
          Text(error!, style: AppFonts.sans(color: AppTheme.danger))
        else if (data == null)
          const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
        else if (rows.isEmpty)
          _empty(Icons.luggage_outlined, 'No channel bookings here', "Bookings from Airbnb, Booking.com and other channels appear here, with every change they've had.")
        else
          Container(
            decoration: _cardBox(),
            child: Column(children: [
              for (final b in rows) ...[
                InkWell(
                  onTap: () => setState(() => _open = _open == b['id'] ? null : (b['id'] as num).toInt()),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    child: Row(children: [
                      Expanded(
                        flex: 3,
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(((b['guest_name'] as String?) ?? '').isEmpty ? 'Guest' : '${b['guest_name']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                          Text([b['ota_code'], b['code']].whereType<String>().join(' · '), style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                        ]),
                      ),
                      Expanded(flex: 2, child: Text('${b['channel']}', style: AppFonts.sans(fontSize: 13.5))),
                      Expanded(flex: 3, child: Text('${prettyDate(b['check_in'] as String)} → ${prettyDate(b['check_out'] as String)}', style: AppFonts.sans(fontSize: 13.5))),
                      Expanded(flex: 2, child: Text(money((b['total'] as num?) ?? 0), style: AppFonts.sans(fontSize: 13.5))),
                      b['status'] == 'cancelled'
                          ? _pill(_Tone.bad, 'Cancelled')
                          : (b['check_out'] as String).compareTo(today) < 0
                              ? _pill(_Tone.idle, 'Stayed')
                              : _pill(_Tone.ok, 'Confirmed'),
                      const SizedBox(width: 8),
                      Icon(_open == b['id'] ? Icons.expand_less : Icons.expand_more, color: AppTheme.muted, size: 20),
                    ]),
                  ),
                ),
                if (_open == b['id'])
                  Container(
                    width: double.infinity,
                    color: AppTheme.canvas,
                    padding: const EdgeInsets.fromLTRB(18, 10, 18, 12),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      for (final e in ((b['history'] as List?) ?? const []).cast<Map>())
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 5),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Container(width: 8, height: 8, margin: const EdgeInsets.only(top: 6, right: 10), decoration: const BoxDecoration(color: AppTheme.terra, shape: BoxShape.circle)),
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text('${e['action']} · ${e['by']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                                Text([e['detail'], _ago(e['at'] as String?)].where((x) => x != null && '$x'.isNotEmpty).join(' · '), style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                              ]),
                            ),
                          ]),
                        ),
                      if (((b['history'] as List?) ?? const []).isEmpty) Text('No changes recorded.', style: AppFonts.sans(color: AppTheme.muted)),
                    ]),
                  ),
                const Divider(height: 1, color: Color(0xFFD8E0EC)),
              ],
            ]),
          ),
      ]),
    );
  }
}


// ── Sync log ────────────────────────────────────────────────────────────────
const _kindLabel = {'availability': 'Availability', 'restrictions': 'Prices', 'both': 'Prices + availability'};
const _eventLabel = {
  'booking': 'Booking update',
  'booking_new': 'New booking',
  'booking_modification': 'Booking changed',
  'booking_cancellation': 'Booking cancelled',
  'booking_unmapped_room': 'Booking for unmatched room',
  'booking_unmapped_rate': 'Booking for unmatched rate',
  'non_acked_booking': 'Booking waiting',
  'sync_error': 'Channel error',
  'sync_warning': 'Channel warning',
  'rate_error': 'Price rejected',
  'message': 'Guest message',
  'ari': 'Inventory change',
};
const _statusLabel = {
  'sent': 'Sent',
  'pending': 'Waiting',
  'sending': 'Sending',
  'failed': 'Failed',
  'skipped': 'Skipped',
  'processed': 'Done',
  'received': 'Received',
  'error': 'Error',
};
_Tone _statusTone(String s) => switch (s) {
      'sent' || 'processed' => _Tone.ok,
      'failed' || 'error' => _Tone.bad,
      'skipped' => _Tone.idle,
      _ => _Tone.warn,
    };

String _range(String from, String to) =>
    from.substring(0, 4) == to.substring(0, 4) ? '${prettyDate(from)} → ${prettyDate(to)}' : '${prettyDate(from, year: true)} → ${prettyDate(to, year: true)}';

class _SyncLog extends StatefulWidget {
  const _SyncLog({super.key, required this.api, required this.canWrite});
  final ApiClient api;
  final bool canWrite;

  @override
  State<_SyncLog> createState() => _SyncLogState();
}

class _SyncLogState extends State<_SyncLog> with _Loader {
  bool _outgoing = true;
  int? _busy;

  @override
  Future fetch() => widget.api.get('$_base/sync-log');

  Future<void> _retry(Map j) async {
    setState(() => _busy = (j['id'] as num).toInt());
    try {
      final r = (await widget.api.post('$_base/outbox/${j['id']}/retry', {}) as Map);
      if (mounted) showSnack(context, r['job']?['status'] == 'sent' ? 'Sent' : 'Still failing — we\'ll keep trying');
    } catch (e) {
      if (mounted) showSnack(context, errorText(e));
    } finally {
      if (mounted) setState(() => _busy = null);
      load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final wait = loadingOrError();
    if (wait != null) return wait;
    final d = data!;
    final jobs = ((d['jobs'] as List?) ?? const []).cast<Map>();
    final events = ((d['events'] as List?) ?? const []).cast<Map>();
    final feed = d['feed'] as Map?;

    Widget row(List<Widget> children) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFFD8E0EC)))),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: children),
        );

    return RefreshIndicator(
      onRefresh: load,
      child: ListView(padding: const EdgeInsets.only(bottom: 32), children: [
        if (d['configured'] != true) ...[_notConfigured(), const SizedBox(height: 12)],
        Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
          SegmentedButton<bool>(
            showSelectedIcon: false,
            segments: [
              ButtonSegment(value: true, label: Text('Sent to channels (${jobs.length})')),
              ButtonSegment(value: false, label: Text('From channels (${events.length})')),
            ],
            selected: {_outgoing},
            onSelectionChanged: (s) => setState(() => _outgoing = s.first),
          ),
          Text(
            feed == null ? 'Bookings not checked yet' : 'Bookings checked ${_ago(feed['last_poll_at'] as String?)}${feed['ok'] == false ? ' · ${feed['last_error']}' : ''}',
            style: AppFonts.sans(fontSize: 13, color: AppTheme.muted),
          ),
          IconButton(onPressed: load, tooltip: 'Refresh', icon: const Icon(Icons.refresh)),
        ]),
        const SizedBox(height: 12),
        Container(
          decoration: _cardBox(),
          child: _outgoing
              ? (jobs.isEmpty
                  ? Padding(padding: const EdgeInsets.all(16), child: Text('Nothing sent yet. Changes to prices, blocks and bookings show up here.', style: AppFonts.sans(color: AppTheme.muted)))
                  : Column(children: [
                      for (final j in jobs)
                        row([
                          SizedBox(width: 84, child: Align(alignment: Alignment.centerLeft, child: _pill(_statusTone('${j['status']}'), _statusLabel[j['status']] ?? '${j['status']}'))),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('${j['property']} · ${j['room']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                              Text('${j['full_sync'] == true ? 'Full sync' : _kindLabel[j['kind']] ?? j['kind']} · ${_range('${j['from']}', '${j['to']}')} · ${_ago((j['sent_at'] ?? j['updated_at']) as String?)}',
                                  style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
                              if (((j['task_ids'] as List?) ?? const []).isNotEmpty)
                                SelectableText('Task ${((j['task_ids'] as List)).join(', ')}', style: const TextStyle(fontFamily: 'monospace', fontSize: 11.5, color: AppTheme.muted)),
                              if (j['last_error'] != null && j['status'] != 'sent')
                                Text('${j['last_error']}${(j['attempts'] as num? ?? 0) > 0 ? ' · try ${j['attempts']}' : ''}', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.danger)),
                            ]),
                          ),
                          if (widget.canWrite && (j['status'] == 'failed' || (j['status'] == 'pending' && (j['attempts'] as num? ?? 0) > 0)))
                            TextButton(onPressed: _busy == j['id'] ? null : () => _retry(j), child: const Text('Retry')),
                        ]),
                    ]))
              : (events.isEmpty
                  ? Padding(padding: const EdgeInsets.all(16), child: Text('No messages from channels yet. New bookings, changes and channel errors show up here.', style: AppFonts.sans(color: AppTheme.muted)))
                  : Column(children: [
                      for (final e in events)
                        row([
                          SizedBox(width: 84, child: Align(alignment: Alignment.centerLeft, child: _pill(_statusTone('${e['status']}'), _statusLabel[e['status']] ?? '${e['status']}'))),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(_eventLabel[e['event']] ?? '${e['event']}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                              Text(_ago(e['received_at'] as String?), style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
                              if (e['error'] != null) Text('${e['error']}', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.danger)),
                            ]),
                          ),
                        ]),
                    ])),
        ),
      ]),
    );
  }
}
