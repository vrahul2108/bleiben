// "Rooms & rates" step of the list-property wizard: the host defines the units
// they sell (room types with a count, occupancy and nightly rate), the same way
// Rooms & rates in the Channel Manager does. Rooms are saved on the draft
// straight away, so the Channel Manager shows the same rooms and sends them to
// every connected channel.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/network/api_client.dart';
import '../../core/theme/app_fonts.dart';
import '../../core/theme/app_theme.dart';

const wizardRoomTypes = [
  ('entire_place', 'Entire place'),
  ('room', 'Room'),
  ('suite', 'Suite'),
  ('dorm_bed', 'Dorm bed'),
  ('cottage', 'Cottage'),
  ('villa', 'Villa'),
  ('tent', 'Tent'),
];
String _typeLabel(Object? v) => wizardRoomTypes.firstWhere((t) => t.$1 == v, orElse: () => ('room', 'Room')).$2;
String _rupees(num n) {
  final s = n.round().toString();
  if (s.length <= 3) return '₹$s';
  final last3 = s.substring(s.length - 3);
  var rest = s.substring(0, s.length - 3);
  final parts = <String>[];
  while (rest.length > 2) {
    parts.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) parts.insert(0, rest);
  return '₹${parts.join(',')},$last3';
}

String _err(Object e) => e is ApiException ? e.message : '$e';

class WizardRoomsStep extends StatefulWidget {
  const WizardRoomsStep({super.key, required this.api, required this.ensureDraft, required this.basePrice});
  final ApiClient api;

  /// The draft's id, saving the draft first if needed (rooms hang off it).
  final Future<int> Function() ensureDraft;
  final num basePrice;

  @override
  State<WizardRoomsStep> createState() => _WizardRoomsStepState();
}

class _WizardRoomsStepState extends State<WizardRoomsStep> {
  int _draftId = 0;
  List<Map>? _rooms;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final id = await widget.ensureDraft();
      if (id <= 0) throw Exception('Save your listing first');
      final list = (await widget.api.get('/api/properties/$id/rooms') as List).cast<Map>();
      if (!mounted) return;
      setState(() {
        _draftId = id;
        _rooms = list;
      });
    } catch (e) {
      if (mounted) setState(() => _error = _err(e));
    }
  }

  Future<void> _edit([Map? room]) async {
    final body = await showDialog<Map<String, dynamic>>(context: context, builder: (_) => _RoomDialog(room: room, basePrice: widget.basePrice));
    if (body == null) return;
    setState(() => _busy = true);
    try {
      if (room != null) {
        await widget.api.patch('/api/properties/$_draftId/rooms/${room['id']}', body);
      } else {
        await widget.api.post('/api/properties/$_draftId/rooms', body);
      }
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(_err(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _remove(Map room) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Remove ${room['name']}?'),
        content: const Text("It won't be offered to guests or channels."),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), style: TextButton.styleFrom(foregroundColor: AppTheme.danger), child: const Text('Remove')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = true);
    try {
      await widget.api.delete('/api/properties/$_draftId/rooms/${room['id']}');
      await _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(_err(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) {
      return Column(children: [
        const SizedBox(height: 24),
        Text(_error!, style: AppFonts.sans(color: AppTheme.danger)),
        TextButton(onPressed: _load, child: const Text('Try again')),
      ]);
    }
    final rooms = _rooms;
    if (rooms == null) return const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()));
    final units = rooms.fold<num>(0, (n, r) => n + ((r['unit_count'] as num?) ?? 1));
    final box = BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: AppTheme.border));
    return Column(key: const Key('wiz-rooms'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 28),
      if (rooms.isEmpty)
        Container(
          padding: const EdgeInsets.all(20),
          decoration: box,
          child: Column(children: [
            const Icon(Icons.bed_outlined, size: 30, color: AppTheme.muted),
            const SizedBox(height: 6),
            Text('No rooms yet', style: AppFonts.sans(fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            Text(
              'Renting the whole place as one unit? Skip this step: it\'s sold as "Entire property" at ${widget.basePrice > 0 ? _rupees(widget.basePrice) : 'your base price'} a night.',
              textAlign: TextAlign.center,
              style: AppFonts.sans(fontSize: 13.5, color: AppTheme.muted),
            ),
          ]),
        )
      else
        for (final r in rooms)
          Container(
            key: Key('wiz-room-${r['id']}'),
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: box,
            child: Row(children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(color: AppTheme.sage, borderRadius: BorderRadius.circular(10)),
                child: const Icon(Icons.bed_outlined),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${r['name']}', style: AppFonts.sans(fontWeight: FontWeight.w700)),
                  Text(
                    '${_typeLabel(r['room_type'])} · ${r['unit_count']} ${r['unit_count'] == 1 ? 'unit' : 'units'} · A:${r['max_adults']} C:${r['max_children']} I:${r['max_infants'] ?? 0}',
                    style: AppFonts.sans(fontSize: 13, color: AppTheme.muted),
                  ),
                ]),
              ),
              Text('${_rupees((r['effective_price'] as num?) ?? 0)} / night', style: AppFonts.sans(fontWeight: FontWeight.w700)),
              IconButton(tooltip: 'Edit', onPressed: _busy ? null : () => _edit(r), icon: const Icon(Icons.edit_outlined)),
              IconButton(tooltip: 'Remove', onPressed: _busy ? null : () => _remove(r), icon: const Icon(Icons.delete_outline, color: AppTheme.danger)),
            ]),
          ),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(
          child: Text(rooms.isEmpty ? '' : '${rooms.length} room type${rooms.length == 1 ? '' : 's'} · $units unit${units == 1 ? '' : 's'} in total',
              style: AppFonts.sans(fontSize: 13, color: AppTheme.muted)),
        ),
        FilledButton.icon(key: const Key('wiz-room-add'), onPressed: _busy ? null : () => _edit(), icon: const Icon(Icons.add_circle_outline, size: 18), label: const Text('Add a room')),
      ]),
      const SizedBox(height: 12),
      Text(
        "These are the same rooms you see in Channel Manager › Rooms & rates. Each one gets its own rate plan there, and when you connect a channel they're sent to it with their availability and prices.",
        style: AppFonts.sans(fontSize: 13, color: AppTheme.muted, height: 1.5),
      ),
    ]);
  }
}

class _RoomDialog extends StatefulWidget {
  const _RoomDialog({this.room, required this.basePrice});
  final Map? room;
  final num basePrice;

  @override
  State<_RoomDialog> createState() => _RoomDialogState();
}

class _RoomDialogState extends State<_RoomDialog> {
  late final _name = TextEditingController(text: '${widget.room?['name'] ?? ''}');
  late String _type = '${widget.room?['room_type'] ?? 'room'}';
  late final _count = TextEditingController(text: '${widget.room?['unit_count'] ?? 1}');
  late final _adults = TextEditingController(text: '${widget.room?['max_adults'] ?? 2}');
  late final _children = TextEditingController(text: '${widget.room?['max_children'] ?? 0}');
  late final _infants = TextEditingController(text: '${widget.room?['max_infants'] ?? 0}');
  late final _rate = TextEditingController(text: '${widget.room?['base_price'] ?? (widget.basePrice > 0 ? widget.basePrice.round() : '')}');
  String? _err;

  @override
  void dispose() {
    for (final c in [_name, _count, _adults, _children, _infants, _rate]) {
      c.dispose();
    }
    super.dispose();
  }

  void _ok() {
    int n(TextEditingController c) => int.tryParse(c.text) ?? 0;
    String? e;
    if (_name.text.trim().isEmpty) {
      e = 'Enter the room name';
    } else if (n(_count) < 1) {
      e = 'Count of rooms must be at least 1';
    } else if (n(_adults) < 1) {
      e = 'Adult spaces must be at least 1';
    } else if (n(_rate) < 100) {
      e = 'The nightly rate must be at least ₹100';
    }
    if (e != null) return setState(() => _err = e);
    Navigator.pop(context, <String, dynamic>{
      'name': _name.text.trim(),
      'room_type': _type,
      'unit_count': n(_count),
      'max_adults': n(_adults),
      'max_children': n(_children),
      'max_infants': n(_infants),
      'base_price': n(_rate),
    });
  }

  @override
  Widget build(BuildContext context) {
    final digits = [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)];
    Widget field(TextEditingController c, String label, {Key? key, String? helper, String? suffix}) => TextField(
          key: key,
          controller: c,
          keyboardType: TextInputType.number,
          inputFormatters: digits,
          decoration: InputDecoration(labelText: label, helperText: helper, suffixText: suffix, border: const OutlineInputBorder(), isDense: true),
        );
    return AlertDialog(
      title: Text(widget.room != null ? 'Edit room' : 'Add a room'),
      content: SizedBox(
        width: 440,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TextField(
              key: const Key('wiz-room-name'),
              controller: _name,
              maxLength: 60,
              decoration: const InputDecoration(labelText: 'Room name *', hintText: 'e.g. Deluxe Double', border: OutlineInputBorder(), isDense: true, counterText: ''),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _type,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Type', border: OutlineInputBorder(), isDense: true),
              items: [for (final t in wizardRoomTypes) DropdownMenuItem(value: t.$1, child: Text(t.$2))],
              onChanged: (v) => setState(() => _type = v ?? _type),
            ),
            const SizedBox(height: 12),
            field(_count, 'Count of rooms *', key: const Key('wiz-room-count'), helper: 'How many identical rooms of this kind you have'),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: field(_adults, 'Adults *', key: const Key('wiz-room-adults'))),
              const SizedBox(width: 8),
              Expanded(child: field(_children, 'Children', key: const Key('wiz-room-children'))),
              const SizedBox(width: 8),
              Expanded(child: field(_infants, 'Cots', key: const Key('wiz-room-infants'))),
            ]),
            const SizedBox(height: 12),
            field(_rate, 'Nightly rate *', key: const Key('wiz-room-rate'), suffix: 'INR / night'),
            if (_err != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_err!, style: AppFonts.sans(color: AppTheme.danger, fontSize: 13))),
          ]),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(key: const Key('wiz-room-save'), onPressed: _ok, child: Text(widget.room != null ? 'Save' : 'Add room')),
      ],
    );
  }
}
