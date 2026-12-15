import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/network/api_client.dart';
import '../../core/storage/session_store.dart';
import '../../core/theme/app_fonts.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_controller.dart';
import '../home/home_sections.dart' show BleibenMark, BleibenWordmark;

/// The admin panel with its own session (separate from the host app's sign-in).
class AdminGate extends StatefulWidget {
  const AdminGate({super.key});

  @override
  State<AdminGate> createState() => _AdminGateState();
}

class _AdminGateState extends State<AdminGate> {
  final _session = SessionStore(prefix: 'bleiben_admin_');
  late final _api = ApiClient(session: _session);
  late final _auth = AuthController(api: _api, session: _session);
  bool _loaded = false;

  @override
  void initState() {
    super.initState();
    _session.load().then((_) {
      if (mounted) setState(() => _loaded = true);
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!_loaded) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    return AnimatedBuilder(
      animation: _auth,
      builder: (_, __) => AdminScreen(key: ValueKey(_auth.isSignedIn), auth: _auth, api: _api),
    );
  }
}

/// Platform admin at /admin: email + password sign-in, then Users and Subscription.
class AdminScreen extends StatefulWidget {
  const AdminScreen({super.key, required this.auth, required this.api});
  final AuthController auth;
  final ApiClient api;

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> {
  bool? _isAdmin; // null = checking
  String _section = 'users';
  Map<String, dynamic>? _stats;

  @override
  void initState() {
    super.initState();
    _check();
  }

  Future<void> _check() async {
    if (!widget.auth.isSignedIn) return setState(() => _isAdmin = false);
    try {
      await widget.api.get('/api/admin/me');
      final s = await widget.api.get('/api/admin/stats');
      if (mounted) setState(() => (_isAdmin = true, _stats = (s as Map).cast<String, dynamic>()));
    } catch (_) {
      if (mounted) setState(() => _isAdmin = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_isAdmin == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (_isAdmin == false) return _AdminLogin(auth: widget.auth, onDone: _check);
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final nav = _Sidebar(
      section: _section,
      email: widget.auth.email,
      onSelect: (s) => setState(() => _section = s),
      onSignOut: widget.auth.logout,
    );
    final body = Padding(
      padding: const EdgeInsets.all(24),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(_section == 'users' ? 'Users' : 'Subscription', style: AppFonts.display(fontSize: 28, fontWeight: FontWeight.w600)),
        const SizedBox(height: 12),
        if (_stats != null) _StatsRow(stats: _stats!),
        const SizedBox(height: 16),
        Expanded(child: _section == 'users' ? _Users(api: widget.api) : _Subscriptions(api: widget.api)),
      ]),
    );
    return Scaffold(
      backgroundColor: AppTheme.canvas,
      appBar: wide ? null : AppBar(title: const BleibenWordmark(tagline: false)),
      drawer: wide ? null : Drawer(child: nav),
      body: wide ? Row(children: [SizedBox(width: 240, child: nav), Expanded(child: body)]) : body,
    );
  }
}

class _Sidebar extends StatelessWidget {
  const _Sidebar({required this.section, required this.email, required this.onSelect, required this.onSignOut});
  final String section;
  final String email;
  final ValueChanged<String> onSelect;
  final VoidCallback onSignOut;

  @override
  Widget build(BuildContext context) {
    Widget item(String key, String label, IconData icon) {
      final on = section == key;
      return ListTile(
        leading: Icon(icon, color: on ? Colors.white : AppTheme.muted),
        title: Text(label, style: AppFonts.sans(color: on ? Colors.white : AppTheme.muted, fontWeight: FontWeight.w700)),
        selected: on,
        selectedTileColor: AppTheme.forest,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        onTap: () => onSelect(key),
      );
    }
    // Stitch light glass rail (matches the host sidebar).
    return Container(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xF2FFFFFF), Color(0xE6F7FAFF), Color(0xDBFAF5EA)],
        ),
        border: Border(right: BorderSide(color: AppTheme.border)),
      ),
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Padding(padding: EdgeInsets.fromLTRB(8, 12, 8, 24), child: BleibenWordmark(tagline: false)),
        item('users', 'Users', Icons.group_outlined),
        item('subscription', 'Subscription', Icons.workspace_premium_outlined),
        const Spacer(),
        Padding(
          padding: const EdgeInsets.all(8),
          child: Text(email, style: AppFonts.sans(color: AppTheme.muted, fontSize: 12.5), overflow: TextOverflow.ellipsis),
        ),
        ListTile(
          leading: const Icon(Icons.logout, color: AppTheme.muted),
          title: Text('Sign out', style: AppFonts.sans(color: AppTheme.ink, fontWeight: FontWeight.w700)),
          onTap: onSignOut,
        ),
      ]),
    );
  }
}

class _StatsRow extends StatelessWidget {
  const _StatsRow({required this.stats});
  final Map<String, dynamic> stats;

  @override
  Widget build(BuildContext context) {
    final subs = (stats['subscriptions'] as Map?) ?? {};
    Widget tile(String label, Object? v) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: AppTheme.border)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text('${v ?? 0}', style: AppFonts.display(fontSize: 20, fontWeight: FontWeight.w600)),
            Text(label, style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
          ]),
        );
    return Wrap(spacing: 10, runSpacing: 10, children: [
      tile('hosts', stats['hosts']),
      tile('users', stats['users']),
      tile('trial', subs['trialing']),
      tile('active', subs['active']),
      tile('expired', subs['expired']),
    ]);
  }
}

// ── Sign in ─────────────────────────────────────────────────────────────────
class _AdminLogin extends StatefulWidget {
  const _AdminLogin({required this.auth, required this.onDone});
  final AuthController auth;
  final VoidCallback onDone;

  @override
  State<_AdminLogin> createState() => _AdminLoginState();
}

class _AdminLoginState extends State<_AdminLogin> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _show = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      return setState(() => _error = 'Enter your email and password');
    }
    setState(() => (_busy = true, _error = null));
    final err = await widget.auth.adminPasswordLogin(email: _email.text.trim(), password: _password.text);
    if (!mounted) return;
    setState(() => (_busy = false, _error = err));
    if (err == null) widget.onDone();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.canvas,
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Container(
            width: 400,
            padding: const EdgeInsets.all(28),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(AppTheme.radiusCard), border: Border.all(color: AppTheme.border)),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const BleibenMark(size: 48),
              const SizedBox(height: 12),
              Text('Bleiben admin', style: AppFonts.display(fontSize: 24, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text('Sign in with your admin email and password.', style: AppFonts.sans(color: AppTheme.muted)),
              const SizedBox(height: 22),
              TextField(
                controller: _email,
                keyboardType: TextInputType.emailAddress,
                autofillHints: const [AutofillHints.email],
                decoration: const InputDecoration(labelText: 'Email'),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _password,
                obscureText: !_show,
                onSubmitted: (_) => _submit(),
                decoration: InputDecoration(
                  labelText: 'Password',
                  suffixIcon: IconButton(
                    tooltip: _show ? 'Hide password' : 'Show password',
                    icon: Icon(_show ? Icons.visibility_off_outlined : Icons.visibility_outlined),
                    onPressed: () => setState(() => _show = !_show),
                  ),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 10),
                Text(_error!, style: AppFonts.sans(color: AppTheme.danger, fontSize: 13)),
              ],
              const SizedBox(height: 18),
              SizedBox(
                width: double.infinity,
                height: 46,
                child: FilledButton(
                  onPressed: _busy ? null : _submit,
                  child: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Text('Sign in'),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

// ── Users ───────────────────────────────────────────────────────────────────
const _kinds = <String, String>{
  '': 'All users',
  'host': 'Host (owner)',
  'manager': 'Team · Manager',
  'staff': 'Team · Staff',
  'read_only': 'Team · Read-only',
  'guest': 'Guest (no workspace)',
};

class _Users extends StatefulWidget {
  const _Users({required this.api});
  final ApiClient api;

  @override
  State<_Users> createState() => _UsersState();
}

class _UsersState extends State<_Users> {
  final _q = TextEditingController();
  String _kind = '';
  String _status = '';
  List<Map<String, dynamic>>? _items;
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
    setState(() => _error = null);
    try {
      final r = await widget.api.get('/api/admin/users?q=${Uri.encodeQueryComponent(_q.text.trim())}&kind=$_kind&status=$_status');
      final items = ((r as Map)['items'] as List).map((e) => (e as Map).cast<String, dynamic>()).toList();
      if (mounted) setState(() => _items = items);
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  Future<void> _open(int id) async {
    final changed = await showDialog<bool>(context: context, builder: (_) => _UserEditor(api: widget.api, userId: id));
    if (changed == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Wrap(spacing: 12, runSpacing: 12, crossAxisAlignment: WrapCrossAlignment.center, children: [
        SizedBox(
          width: 300,
          child: TextField(
            controller: _q,
            onSubmitted: (_) => _load(),
            decoration: const InputDecoration(labelText: 'Search users (name, email, phone)', prefixIcon: Icon(Icons.search), isDense: true),
          ),
        ),
        SizedBox(
          width: 220,
          child: DropdownButtonFormField<String>(
            initialValue: _kind,
            isDense: true,
            decoration: const InputDecoration(labelText: 'Kind of user', isDense: true),
            items: [for (final e in _kinds.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
            onChanged: (v) {
              _kind = v ?? '';
              _load();
            },
          ),
        ),
        SizedBox(
          width: 160,
          child: DropdownButtonFormField<String>(
            initialValue: _status,
            isDense: true,
            decoration: const InputDecoration(labelText: 'Status', isDense: true),
            items: const [
              DropdownMenuItem(value: '', child: Text('Any status')),
              DropdownMenuItem(value: 'active', child: Text('Active')),
              DropdownMenuItem(value: 'inactive', child: Text('Inactive')),
            ],
            onChanged: (v) {
              _status = v ?? '';
              _load();
            },
          ),
        ),
        IconButton(tooltip: 'Refresh', onPressed: _load, icon: const Icon(Icons.refresh)),
      ]),
      const SizedBox(height: 12),
      Expanded(
        child: _error != null
            ? Center(child: Text(_error!, style: AppFonts.sans(color: AppTheme.danger)))
            : _items == null
                ? const Center(child: CircularProgressIndicator())
                : _items!.isEmpty
                    ? Center(child: Text('No users match.', style: AppFonts.sans(color: AppTheme.muted)))
                    : Container(
                        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: AppTheme.border)),
                        child: ListView.separated(
                          itemCount: _items!.length,
                          separatorBuilder: (_, __) => const Divider(height: 1),
                          itemBuilder: (_, i) {
                            final u = _items![i];
                            return ListTile(
                              onTap: () => _open((u['id'] as num).toInt()),
                              title: Text((u['name'] as String?)?.isNotEmpty == true ? u['name'] as String : 'No name', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                              subtitle: Text([u['email'], u['phone']].whereType<String>().where((s) => s.isNotEmpty).join(' · ')),
                              trailing: Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                                Chip(label: Text('${u['kind_label'] ?? u['kind'] ?? ''}'), visualDensity: VisualDensity.compact),
                                if (u['disabled'] == true)
                                  const Chip(label: Text('Inactive'), backgroundColor: AppTheme.dangerSoft, visualDensity: VisualDensity.compact),
                                const Icon(Icons.chevron_right),
                              ]),
                            );
                          },
                        ),
                      ),
      ),
    ]);
  }
}

class _UserEditor extends StatefulWidget {
  const _UserEditor({required this.api, required this.userId});
  final ApiClient api;
  final int userId;

  @override
  State<_UserEditor> createState() => _UserEditorState();
}

class _UserEditorState extends State<_UserEditor> {
  Map<String, dynamic>? _d;
  String? _error;
  bool _busy = false;
  bool _changed = false;
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();

  String get _base => '/api/admin/users/${widget.userId}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final d = ((await widget.api.get(_base)) as Map).cast<String, dynamic>();
      final u = (d['user'] as Map).cast<String, dynamic>();
      _name.text = (u['name'] as String?) ?? '';
      _email.text = (u['email'] as String?) ?? '';
      _phone.text = (u['phone'] as String?) ?? '';
      if (mounted) setState(() => _d = d);
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  Future<void> _run(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    try {
      await action();
      _changed = true;
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'), backgroundColor: AppTheme.danger));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _confirm(String title, String message, String action) async =>
      await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(title),
          content: Text(message),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Back')),
            TextButton(onPressed: () => Navigator.pop(c, true), child: Text(action, style: const TextStyle(color: AppTheme.danger))),
          ],
        ),
      ) ??
      false;

  @override
  Widget build(BuildContext context) {
    final d = _d;
    final u = (d?['user'] as Map?)?.cast<String, dynamic>();
    final disabled = u?['disabled'] == true;
    final props = ((d?['properties'] as List?) ?? []).map((e) => (e as Map).cast<String, dynamic>()).toList();
    return AlertDialog(
      title: Text(u == null ? 'User' : ((u['name'] as String?)?.isNotEmpty == true ? u['name'] as String : 'User')),
      content: SizedBox(
        width: 520,
        child: _error != null
            ? Text(_error!, style: AppFonts.sans(color: AppTheme.danger))
            : d == null
                ? const SizedBox(height: 120, child: Center(child: CircularProgressIndicator()))
                : SingleChildScrollView(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                      Text('Details', style: AppFonts.sans(fontWeight: FontWeight.w700)),
                      const SizedBox(height: 8),
                      TextField(controller: _name, decoration: const InputDecoration(labelText: 'Name *')),
                      const SizedBox(height: 8),
                      TextField(controller: _email, decoration: const InputDecoration(labelText: 'Email')),
                      const SizedBox(height: 8),
                      TextField(
                        controller: _phone,
                        keyboardType: TextInputType.phone,
                        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9+\s-]'))],
                        decoration: const InputDecoration(labelText: 'Phone'),
                      ),
                      const SizedBox(height: 6),
                      Text('Hosts sign in with a one-time code, so there is no password to change.', style: AppFonts.sans(fontSize: 12.5, color: AppTheme.muted)),
                      const SizedBox(height: 8),
                      Align(
                        alignment: Alignment.centerRight,
                        child: FilledButton(
                          onPressed: _busy
                              ? null
                              : () {
                                  if (_name.text.trim().isEmpty) {
                                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Name is required')));
                                    return;
                                  }
                                  _run(
                                    () => widget.api.patch(_base, {'name': _name.text.trim(), 'email': _email.text.trim(), 'phone': _phone.text.trim()}),
                                    'Saved',
                                  ).then((_) => _load());
                                },
                          child: const Text('Save details'),
                        ),
                      ),
                      const Divider(height: 28),
                      Text('Properties (${props.length})', style: AppFonts.sans(fontWeight: FontWeight.w700)),
                      const SizedBox(height: 6),
                      if (props.isEmpty) Text('No properties.', style: AppFonts.sans(color: AppTheme.muted)),
                      for (final p in props)
                        ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.home_work_outlined),
                          title: Text('${p['title'] ?? 'Untitled'}'),
                          subtitle: Text([p['city'], p['org_name'], p['status'], if (p['on_channels'] == true) 'on channels'].whereType<String>().where((s) => s.isNotEmpty).join(' · ')),
                        ),
                      const Divider(height: 28),
                      Text('Account', style: AppFonts.sans(fontWeight: FontWeight.w700)),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Account active'),
                        subtitle: Text(disabled ? 'Inactive: the user can’t sign in.' : 'The user can sign in.'),
                        value: !disabled,
                        onChanged: _busy ? null : (v) => _run(() => widget.api.patch(_base, {'disabled': !v}), v ? 'Account activated' : 'Account made inactive').then((_) => _load()),
                      ),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        OutlinedButton(
                          onPressed: _busy ? null : () => _run(() => widget.api.post('$_base/sign-out', {}), 'Signed out everywhere'),
                          child: const Text('Sign out everywhere'),
                        ),
                        OutlinedButton(
                          onPressed: _busy
                              ? null
                              : () async {
                                  if (await _confirm('Remove history?', 'Deletes this user’s activity log and past sign-ins (${d['history_count'] ?? 0} entries). This can’t be undone.', 'Remove')) {
                                    await _run(() => widget.api.post('$_base/clear-history', {}), 'History removed');
                                    _load();
                                  }
                                },
                          child: const Text('Remove history'),
                        ),
                        OutlinedButton(
                          style: OutlinedButton.styleFrom(foregroundColor: AppTheme.danger),
                          onPressed: _busy
                              ? null
                              : () async {
                                  if (await _confirm('Delete account?', 'The account, its sign-ins and memberships are deleted. Workspaces they own alone are closed. This can’t be undone.', 'Delete')) {
                                    await _run(() => widget.api.delete(_base), 'Account deleted');
                                    if (context.mounted) Navigator.pop(context, true);
                                  }
                                },
                          child: const Text('Delete account'),
                        ),
                      ]),
                    ]),
                  ),
      ),
      actions: [TextButton(onPressed: () => Navigator.pop(context, _changed), child: const Text('Close'))],
    );
  }
}

// ── Subscription: pricing + hosts ───────────────────────────────────────────
class _Subscriptions extends StatelessWidget {
  const _Subscriptions({required this.api});
  final ApiClient api;

  @override
  Widget build(BuildContext context) => ListView(children: [_Pricing(api: api), const SizedBox(height: 16), _Hosts(api: api)]);
}

class _Pricing extends StatefulWidget {
  const _Pricing({required this.api});
  final ApiClient api;

  @override
  State<_Pricing> createState() => _PricingState();
}

class _PricingState extends State<_Pricing> {
  final _month = TextEditingController();
  final _discount = TextEditingController();
  bool _loaded = false;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _month.addListener(() => setState(() {}));
    _discount.addListener(() => setState(() {}));
    widget.api.get('/api/admin/pricing').then((r) {
      final p = (r as Map).cast<String, dynamic>();
      _month.text = _fmt(p['unit_price_month']);
      _discount.text = _fmt(p['yearly_discount_percent']);
      if (mounted) setState(() => _loaded = true);
    }).catchError((_) {
      if (mounted) setState(() => _loaded = true);
    });
  }

  static String _fmt(Object? v) => v == null ? '' : (v is num && v == v.roundToDouble() ? v.toInt().toString() : '$v');

  @override
  void dispose() {
    _month.dispose();
    _discount.dispose();
    super.dispose();
  }

  String? get _error {
    final m = double.tryParse(_month.text);
    final d = double.tryParse(_discount.text.isEmpty ? '0' : _discount.text);
    if (m == null || m < 1) return 'Enter a monthly price of at least ₹1';
    if (d == null || d < 0 || d > 90) return 'Yearly discount must be between 0 and 90%';
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final m = double.tryParse(_month.text) ?? 0;
    final d = double.tryParse(_discount.text) ?? 0;
    final full = m * 12;
    final yearly = (full * (1 - d / 100)).roundToDouble();
    String rs(num v) => '₹${v.round()}';
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: AppTheme.border)),
      child: !_loaded
          ? const Center(child: CircularProgressIndicator())
          : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Pricing', style: AppFonts.sans(fontSize: 16, fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text('Set the monthly price per unit and the yearly discount. Everything else is worked out.', style: AppFonts.sans(color: AppTheme.muted, fontSize: 13)),
              const SizedBox(height: 14),
              Wrap(spacing: 12, runSpacing: 12, children: [
                SizedBox(
                  width: 220,
                  child: TextField(
                    controller: _month,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Monthly price per unit *', prefixText: '₹ '),
                  ),
                ),
                SizedBox(
                  width: 180,
                  child: TextField(
                    controller: _discount,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(labelText: 'Yearly discount', suffixText: '%'),
                  ),
                ),
              ]),
              const SizedBox(height: 14),
              if (m > 0)
                Wrap(spacing: 24, runSpacing: 8, children: [
                  Text('Monthly: ${rs(m)} / unit', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                  Text.rich(TextSpan(children: [
                    TextSpan(text: 'Yearly: ${rs(yearly)} / unit ', style: AppFonts.sans(fontWeight: FontWeight.w600)),
                    if (d > 0) TextSpan(text: rs(full), style: AppFonts.sans(color: AppTheme.muted, decoration: TextDecoration.lineThrough)),
                    if (d > 0) TextSpan(text: '  saves ${rs(full - yearly)}', style: AppFonts.sans(color: AppTheme.success)),
                  ])),
                  Text('≈ ${rs(yearly / 12)} / month on yearly', style: AppFonts.sans(color: AppTheme.muted)),
                ]),
              if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: AppFonts.sans(color: AppTheme.danger, fontSize: 13))),
              const SizedBox(height: 14),
              FilledButton(
                onPressed: _busy || _error != null
                    ? null
                    : () async {
                        setState(() => _busy = true);
                        try {
                          await widget.api.put('/api/admin/pricing', {'unit_price_month': m, 'yearly_discount_percent': d});
                          if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Pricing saved')));
                        } catch (e) {
                          if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'), backgroundColor: AppTheme.danger));
                        } finally {
                          if (mounted) setState(() => _busy = false);
                        }
                      },
                child: const Text('Save pricing'),
              ),
            ]),
    );
  }
}

class _Hosts extends StatefulWidget {
  const _Hosts({required this.api});
  final ApiClient api;

  @override
  State<_Hosts> createState() => _HostsState();
}

class _HostsState extends State<_Hosts> {
  List<Map<String, dynamic>>? _items;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await widget.api.get('/api/admin/hosts');
      final items = ((r as Map)['items'] as List).map((e) => (e as Map).cast<String, dynamic>()).toList();
      if (mounted) setState(() => _items = items);
    } catch (_) {
      if (mounted) setState(() => _items = []);
    }
  }

  Future<void> _change(int orgId, Map<String, dynamic> body, String done) async {
    try {
      await widget.api.patch('/api/admin/hosts/$orgId/subscription', body);
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
      _load();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e'), backgroundColor: AppTheme.danger));
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return Container(
      decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: AppTheme.border)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(padding: const EdgeInsets.all(16), child: Text('Host subscriptions', style: AppFonts.sans(fontSize: 16, fontWeight: FontWeight.w700))),
        if (items == null) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
        if (items != null && items.isEmpty) Padding(padding: const EdgeInsets.all(16), child: Text('No hosts yet.', style: AppFonts.sans(color: AppTheme.muted))),
        for (final h in items ?? const <Map<String, dynamic>>[]) ...[
          const Divider(height: 1),
          ListTile(
            title: Text('${h['name'] ?? ''}', style: AppFonts.sans(fontWeight: FontWeight.w600)),
            subtitle: Text([
              (h['owner'] as Map?)?['email'],
              '${h['plan_name'] ?? ''}${h['units'] != null ? ' · ${h['units']} units' : ''}',
              '${h['status'] ?? ''}${h['status_ends'] != null ? ' until ${h['status_ends']}' : ''}',
            ].whereType<String>().where((s) => s.isNotEmpty).join(' · ')),
            trailing: PopupMenuButton<String>(
              onSelected: (v) {
                final id = (h['id'] as num).toInt();
                if (v == 'extend') _change(id, {'extend_days': 14}, 'Extended by 14 days');
                if (v == 'end') _change(id, {'end_now': true}, 'Subscription ended');
              },
              itemBuilder: (_) => const [
                PopupMenuItem(value: 'extend', child: Text('Extend 14 days')),
                PopupMenuItem(value: 'end', child: Text('End now')),
              ],
            ),
          ),
        ],
      ]),
    );
  }
}
