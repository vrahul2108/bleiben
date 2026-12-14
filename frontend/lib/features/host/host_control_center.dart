import 'dart:async';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show SystemNavigator;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:bleiben/core/theme/app_fonts.dart';

import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../account/account_screen.dart';
import '../auth/auth_controller.dart';
import '../bookings/bookings_api.dart';
import '../calendar/calendar_screen.dart';
import '../dashboard/dashboard_screen.dart';
import '../expenses/expenses_screen.dart';
import '../billing/billing_screen.dart';
import '../channels/channel_manager.dart';
import '../inbox/inbox_screen.dart';
import '../notifications/notifications_screen.dart';
import '../settings/settings_screen.dart';
import '../support/support_screen.dart';
import '../auth/auth_models.dart';
import '../reservations/reservations_screen.dart';
import '../home/home_content.dart';
import '../home/home_nav.dart';
import '../home/home_overlays.dart';
import '../home/home_sections.dart' show BleibenWordmark;
import '../home/home_widgets.dart';
import '../properties/properties_controller.dart';
import '../properties/properties_screen.dart';
import '../stays/add_property_wizard_screen.dart';
import '../stays/stay.dart';
import '../stays/stays_controller.dart';

/// One entry in the Host Control Center nav (MVP plan §1 navigation).
class HostSection {
  const HostSection(this.key, this.label, this.icon, {this.permission, this.built = false, this.summary = const [], this.inNav = true});

  /// Shown in the top nav (Settings, Billing and Help open from the right-hand icons).
  final bool inNav;

  final String key;
  final String label;
  final IconData icon;

  /// Needed to open the section; null = any member.
  final String? permission;

  /// Implemented yet? Others show what's coming in R1.
  final bool built;
  final List<String> summary;
}

const hostSections = [
  HostSection('dashboard', 'Dashboard', Icons.space_dashboard_outlined, permission: 'dashboard.read', built: true, summary: [
    'Bookings today, upcoming, by status and by source',
    "Today's check-ins and check-outs",
    'Available, booked and blocked units',
    'Advance collected and balances pending',
  ]),
  HostSection('calendar', 'Calendar', Icons.calendar_month_outlined, permission: 'calendar.read', built: true, summary: [
    'Timeline of every room and unit',
    'Block and unblock dates with a reason',
    '15-minute holds and overlap prevention',
  ]),
  HostSection('properties', 'Properties', Icons.holiday_village_outlined,
      permission: 'properties.read', built: true),
  HostSection('reservations', 'Reservations', Icons.event_available_outlined,
      permission: 'bookings.read', built: true, summary: [
    'Direct, manual and imported bookings in one list',
    'Create, edit, cancel, check in and check out',
    'Record payments, advance and balance',
  ]),
  HostSection('expenses', 'Expenses', Icons.account_balance_wallet_outlined, permission: 'expenses.read', built: true),
  HostSection('inbox', 'Inbox', Icons.inbox_outlined, permission: 'notifications.read', built: true),
  HostSection('channels', 'Channel Manager', Icons.sync_alt_rounded, permission: 'channels.read', built: true, inNav: false),
  HostSection('settings', 'Settings', Icons.settings_outlined, permission: 'org.read', built: true, inNav: false),
  HostSection('billing', 'Subscription & Billing', Icons.workspace_premium_outlined, permission: 'org.read', built: true, inNav: false),
  HostSection('support', 'Help', Icons.help_outline_rounded, built: true, inNav: false),
];

/// The logged-in host workspace (host.homeyhuts.com equivalent): top nav,
/// one section at a time, account menu on the right.
class HostControlCenterScreen extends StatefulWidget {
  const HostControlCenterScreen({
    super.key,
    required this.auth,
    required this.api,
    this.initialSection = 'properties',
  });

  final AuthController auth;
  final ApiClient api;
  final String initialSection;

  @override
  State<HostControlCenterScreen> createState() => _HostControlCenterScreenState();
}

class _HostControlCenterScreenState extends State<HostControlCenterScreen> {
  late String _section = widget.initialSection;

  /// Opens Add expense when Expenses is shown from the dashboard quick action.
  bool _addExpenseOnOpen = false;
  int _expenseOpens = 0;
  int _unread = 0;
  Timer? _unreadTimer;

  Map<String, dynamic>? _plan;

  /// Wide screens only: sidebar shrunk to an icon rail. Remembered across visits.
  bool _collapsed = false;
  static const _collapsedPref = 'bleiben.sidebar_collapsed';

  Future<void> _loadCollapsed() async {
    final prefs = await SharedPreferences.getInstance();
    final v = prefs.getBool(_collapsedPref) ?? false;
    if (mounted && v != _collapsed) setState(() => _collapsed = v);
  }

  void _toggleCollapsed() {
    setState(() => _collapsed = !_collapsed);
    SharedPreferences.getInstance().then((p) => p.setBool(_collapsedPref, _collapsed));
  }

  /// Inbox badge = unread notifications + unread guest conversations.
  Future<void> _refreshUnread() async {
    final m = auth.activeMembership;
    if (m == null) return;
    var n = 0;
    for (final path in ['/api/notifications/unread-count', if (m.can('messages.read')) '/api/messages/unread-count']) {
      try {
        n += (((await widget.api.get(path)) as Map)['count'] as num).toInt();
      } catch (_) {
        // Badge is best-effort (e.g. guest messages not in the plan).
      }
    }
    if (mounted && n != _unread) setState(() => _unread = n);
  }

  Future<void> _refreshPlan() async {
    try {
      final r = await widget.api.get('/api/billing');
      if (mounted) setState(() => _plan = (r as Map).cast());
    } catch (_) {
      // Shown when available.
    }
  }
  late final PropertiesController _properties = PropertiesController(api: widget.api);
  late final BookingsApi _bookings = BookingsApi(widget.api);

  AuthController get auth => widget.auth;

  @override
  void initState() {
    super.initState();
    _loadCollapsed();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      // The platform admin isn't a host: send them to the admin panel.
      try {
        final me = await widget.api.get('/api/auth/me');
        if (me is Map && me['is_platform_admin'] == true) {
          if (mounted) Navigator.of(context).pushReplacementNamed('/admin');
          return;
        }
      } catch (_) {}
      if (auth.memberships.isEmpty) auth.ensureOrganization();
      _refreshUnread();
      _refreshPlan();
    });
    _unreadTimer = Timer.periodic(const Duration(seconds: 60), (_) => _refreshUnread());
  }

  @override
  void dispose() {
    _unreadTimer?.cancel();
    _properties.dispose();
    super.dispose();
  }

  String? _urlSection;

  /// Keeps the address bar at /host/<section> so a refresh reopens this section.
  void _syncUrl() {
    if (!kIsWeb || _urlSection == _section) return;
    if (!(ModalRoute.of(context)?.settings.name ?? '').startsWith('/host')) return;
    _urlSection = _section;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      SystemNavigator.routeInformationUpdated(uri: Uri.parse('/host/$_section'), replace: true);
    });
  }

  bool _allowed(HostSection s) =>
      s.permission == null || (auth.activeMembership?.can(s.permission!) ?? false);

  /// Opens the listing wizard (new draft, or [draft] to continue/edit).
  Future<void> openWizard({Map<String, dynamic>? draft}) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => AddPropertyWizardScreen(
        api: widget.api,
        stays: StaysController(api: widget.api),
        initialDraft: draft == null ? null : Stay.fromJson(draft),
      ),
    ));
    if (mounted) _properties.load();
  }

  Future<void> _openMenu() async {
    final action = await showAccountSheet(context, signedIn: true, displayName: auth.displayName);
    if (!mounted || action == null) return;
    switch (action) {
      case AccountAction.accountSettings:
        Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => AccountSettingsScreen(auth: auth, api: widget.api),
        ));
      case AccountAction.createListing || AccountAction.listProperty:
        openWizard();
      case AccountAction.logout:
        await auth.logout();
      default:
        break;
    }
  }

  bool _consumeAddExpense() {
    final v = _addExpenseOnOpen;
    _addExpenseOnOpen = false;
    return v;
  }

  Widget _buildSection(String key) {
    final m = auth.activeMembership!;
    // Keyed by org so switching organisation reloads the section.
    return switch (key) {
      'dashboard' => DashboardScreen(
          key: ValueKey('dashboard-${m.orgId}'),
          api: _bookings,
          membership: m,
          hostName: auth.displayName,
          onCreateProperty: () => openWizard(),
          onOpenSection: (k) => setState(() => _section = k),
          onAddExpense: () => setState(() {
            _section = 'expenses';
            _addExpenseOnOpen = true;
            _expenseOpens++;
          }),
        ),
      'inbox' => _InboxHub(
          key: ValueKey('inbox-${m.orgId}'),
          api: widget.api,
          bookings: _bookings,
          membership: m,
          inboxInPlan: (_plan?['features'] as List?)?.contains('inbox') ?? true,
          onUnreadChanged: _refreshUnread,
        ),
      'channels' => ChannelsScreen(key: ValueKey('channels-${m.orgId}'), api: widget.api, bookings: _bookings, membership: m),
      'settings' => SettingsScreen(key: ValueKey('settings-${m.orgId}'), api: widget.api, auth: auth, membership: m),
      'billing' => BillingScreen(key: ValueKey('billing-${m.orgId}'), api: widget.api, membership: m, onChanged: _refreshPlan),
      'support' => const SupportScreen(),
      'expenses' => ExpensesScreen(
          key: ValueKey('expenses-${m.orgId}-$_expenseOpens'),
          api: widget.api,
          membership: m,
          openAddOnStart: _consumeAddExpense(),
        ),
      'calendar' => CalendarScreen(key: ValueKey('calendar-${m.orgId}'), api: _bookings, membership: m),
      'reservations' => ReservationsScreen(key: ValueKey('reservations-${m.orgId}'), api: _bookings, membership: m),
      _ => PropertiesScreen(
          key: const ValueKey('properties'),
          controller: _properties,
          membership: m,
          onCreate: () => openWizard(),
          onEditListing: (raw) => openWizard(draft: raw),
          onOpenSection: (k) => setState(() => _section = k),
        ),
    };
  }

  /// Every module uses the same centred content width so screens line up
  /// evenly on wide monitors (the calendar keeps the full width).
  static const contentMaxWidth = 1440.0;

  Widget _evenWidth(String key, Widget child) => key == 'calendar'
      ? child
      : Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: contentMaxWidth), child: child),
        );

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: auth,
      builder: (context, _) {
        final section = hostSections.firstWhere((s) => s.key == _section);
        _syncUrl();
        final name = auth.displayName.trim();
        final wide = MediaQuery.sizeOf(context).width >= 1000;
        void select(String key) => setState(() => _section = key);
        final sidebar = _HostSidebar(
          selected: _section,
          unread: _unread,
          plan: _plan,
          collapsed: wide && _collapsed,
          onLogo: () => Navigator.of(context).maybePop(),
          onSelect: (key) {
            if (!wide) Navigator.of(context).maybePop();
            select(key);
          },
        );
        return Scaffold(
          backgroundColor: AppTheme.canvas,
          drawer: wide ? null : Drawer(width: 264, backgroundColor: Colors.white, child: sidebar),
          body: Row(children: [
            if (wide) sidebar,
            Expanded(
              child: Column(
                children: [
                  Builder(
                    builder: (context) => _HostHeader(
                      section: section,
                      selected: _section,
                      unread: _unread,
                      initial: name.isEmpty ? null : name[0].toUpperCase(),
                      wide: wide,
                      collapsed: _collapsed,
                      onToggleSidebar: _toggleCollapsed,
                      onSelect: select,
                      onMenu: _openMenu,
                    ),
                  ),
                  if (_plan != null && ['grace', 'expired'].contains(_plan!['status']))
                    _PlanBanner(plan: _plan!, onOpen: () => select('billing')),
                  Expanded(
                    child: auth.activeMembership == null
                        ? const Center(child: CircularProgressIndicator())
                        : !_allowed(section)
                            ? const _NoAccess()
                            : section.built
                                ? _evenWidth(section.key, _buildSection(section.key))
                                : _ComingNext(section: section),
                  ),
                ],
              ),
            ),
          ]),
        );
      },
    );
  }
}

class _HostSidebar extends StatelessWidget {
  const _HostSidebar({required this.selected, required this.unread, this.plan, required this.onSelect, required this.onLogo, this.collapsed = false});

  final bool collapsed;

  final String selected;
  final int unread;
  final Map<String, dynamic>? plan;
  final ValueChanged<String> onSelect;
  final VoidCallback onLogo;

  Widget _eyebrow(String t) => collapsed
      ? const Padding(padding: EdgeInsets.fromLTRB(10, 14, 10, 8), child: Divider(height: 1, thickness: 1, color: AppTheme.border))
      : Padding(
        padding: const EdgeInsets.fromLTRB(12, 18, 12, 8),
        child: Text(t.toUpperCase(),
            style: AppFonts.sans(fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 1.5, color: AppTheme.hint)),
      );

  @override
  Widget build(BuildContext context) {
    Widget item(HostSection s) => _SideItem(
          key: s.key == 'settings' ? const Key('open-settings') : null,
          section: s,
          selected: s.key == selected,
          badge: s.key == 'inbox' ? unread : 0,
          collapsed: collapsed,
          onTap: () => onSelect(s.key),
        );
    final warn = plan != null && ['grace', 'expired'].contains(plan!['status']);
    return AnimatedContainer(
      duration: const Duration(milliseconds: 200),
      curve: Curves.easeOut,
      width: collapsed ? 76 : 264,
      // Stitch light glass rail.
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xF2FFFFFF), Color(0xE6F7FAFF), Color(0xDBFAF5EA)],
          stops: [0, 0.6, 1],
        ),
        border: Border(right: BorderSide(color: AppTheme.border)),
      ),
      clipBehavior: Clip.hardEdge,
      child: SafeArea(
        right: false,
        // Fills the height so the plan card sits at the bottom (scrolls on short screens).
        child: CustomScrollView(slivers: [
          SliverPadding(
            padding: EdgeInsets.fromLTRB(collapsed ? 12 : 14, 18, collapsed ? 12 : 14, 14),
            sliver: SliverFillRemaining(
              hasScrollBody: false,
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Align(
            alignment: collapsed ? Alignment.center : Alignment.centerLeft,
            child: Material(
              color: AppTheme.creamBadge,
              elevation: 1,
              shadowColor: const Color(0x2626364B),
              borderRadius: BorderRadius.circular(14),
              child: InkWell(
                onTap: onLogo,
                borderRadius: BorderRadius.circular(12),
                child: collapsed
                    ? Tooltip(
                        message: 'Bleiben home',
                        child: Padding(
                          padding: const EdgeInsets.all(6),
                          child: Container(
                            width: 36,
                            height: 36,
                            decoration: BoxDecoration(color: AppTheme.forest, borderRadius: BorderRadius.circular(9)),
                            child: const Icon(Icons.home_outlined, size: 21, color: Color(0xFFFFFFFF)),
                          ),
                        ),
                      )
                    : const Padding(padding: EdgeInsets.symmetric(horizontal: 12, vertical: 8), child: BleibenWordmark()),
              ),
            ),
          ),
          _eyebrow('Workspace'),
          for (final s in hostSections.where((s) => s.inNav)) item(s),
          _eyebrow('Manage'),
          for (final s in hostSections.where((s) => !s.inNav)) item(s),
          const SizedBox(height: 24),
          const Spacer(),
          if (plan != null)
            Material(
              key: const Key('plan-chip'),
              color: const Color(0xFFEAF1FC),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: Colors.white)),
              child: InkWell(
                onTap: () => onSelect('billing'),
                borderRadius: BorderRadius.circular(12),
                child: collapsed
                    ? Tooltip(
                        message: '${_planLabel(plan!)} · Subscription & Billing',
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          child: Icon(Icons.workspace_premium_outlined, size: 20, color: warn ? AppTheme.danger : AppTheme.terra),
                        ),
                      )
                    : Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Icon(Icons.workspace_premium_outlined, size: 18, color: warn ? AppTheme.danger : AppTheme.terra),
                      const SizedBox(width: 8),
                      Expanded(
                          child: Text(_planLabel(plan!),
                              style: AppFonts.sans(fontSize: 13.5, fontWeight: FontWeight.w700, color: AppTheme.ink))),
                    ]),
                    const SizedBox(height: 4),
                    Text('Subscription & Billing', style: AppFonts.sans(fontSize: 12, color: AppTheme.muted)),
                  ]),
                ),
              ),
            ),
        ]),
            ),
          ),
        ]),
      ),
    );
  }
}

class _SideItem extends StatelessWidget {
  const _SideItem({super.key, required this.section, required this.selected, required this.onTap, this.badge = 0, this.collapsed = false});

  final bool collapsed;

  final HostSection section;
  final bool selected;
  final int badge;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = selected ? Colors.white : AppTheme.muted;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 1),
      child: Stack(clipBehavior: Clip.none, children: [
        Material(
          color: selected ? AppTheme.forest : Colors.transparent,
          elevation: selected ? 3 : 0,
          shadowColor: const Color(0x660E4C43),
          borderRadius: BorderRadius.circular(12),
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(12),
            hoverColor: const Color(0x14415C82),
            child: collapsed
                ? Tooltip(
                    message: section.label,
                    waitDuration: const Duration(milliseconds: 300),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      child: Center(
                        child: Badge(
                          isLabelVisible: badge > 0,
                          label: Text('$badge'),
                          backgroundColor: AppTheme.amber,
                          textColor: const Color(0xFF2B1D05),
                          child: Icon(section.icon, size: 20, color: color),
                        ),
                      ),
                    ),
                  )
                : Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Row(children: [
                Icon(section.icon, size: 20, color: color),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(section.label,
                      style: AppFonts.sans(fontSize: 14, color: color, fontWeight: FontWeight.w700, letterSpacing: 0.1)),
                ),
                if (badge > 0) Badge(label: Text('$badge'), backgroundColor: AppTheme.amber, textColor: const Color(0xFF2B1D05)),
              ]),
            ),
          ),
        ),
        // Stitch: amber dot marks the active item.
        if (selected && badge == 0)
          Positioned(
            right: collapsed ? 6 : 12,
            top: collapsed ? 8 : 0,
            bottom: collapsed ? null : 0,
            child: Center(
              child: Container(width: 6, height: 6, decoration: const BoxDecoration(color: AppTheme.amber, shape: BoxShape.circle)),
            ),
          ),
      ]),
    );
  }
}

class _HostHeader extends StatelessWidget {
  const _HostHeader({required this.section, required this.selected, required this.unread, required this.initial, required this.wide, required this.onSelect, required this.onMenu, this.collapsed = false, this.onToggleSidebar});

  final bool collapsed;
  final VoidCallback? onToggleSidebar;

  final HostSection section;
  final String selected;
  final int unread;
  final String? initial;
  final bool wide;
  final ValueChanged<String> onSelect;
  final VoidCallback onMenu;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      left: !wide,
      child: Container(
        height: 64,
        padding: EdgeInsets.symmetric(horizontal: wide ? 32 : 12),
        decoration: const BoxDecoration(
          color: Color(0xD9FFFFFF),
          border: Border(bottom: BorderSide(color: HomeColors.line)),
        ),
        child: Row(children: [
          if (!wide)
            IconButton(
              tooltip: 'Open navigation',
              onPressed: () => Scaffold.of(context).openDrawer(),
              icon: const Icon(Icons.menu_rounded),
            )
          else
            Padding(
              padding: const EdgeInsets.only(right: 4),
              child: IconButton(
                key: const Key('toggle-sidebar'),
                tooltip: collapsed ? 'Expand sidebar' : 'Collapse sidebar',
                onPressed: onToggleSidebar,
                icon: Icon(collapsed ? Icons.menu_rounded : Icons.menu_open_rounded),
              ),
            ),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
              Row(children: [
                Text(section.inNav ? 'Workspace' : 'Manage', style: AppFonts.sans(fontSize: 13.5, color: AppTheme.muted)),
                const Padding(padding: EdgeInsets.symmetric(horizontal: 6), child: Icon(Icons.chevron_right_rounded, size: 16, color: AppTheme.hint)),
                Flexible(
                  child: Text(section.label,
                      maxLines: 1, overflow: TextOverflow.ellipsis, style: AppFonts.sans(fontSize: 13.5, fontWeight: FontWeight.w600, color: AppTheme.ink)),
                ),
              ]),
            ]),
          ),
          IconButton(
            tooltip: 'Inbox',
            color: selected == 'inbox' ? AppTheme.forest : null,
            onPressed: () => onSelect('inbox'),
            icon: Badge(
              isLabelVisible: unread > 0,
              label: Text('$unread'),
              backgroundColor: AppTheme.clay,
              child: const Icon(Icons.notifications_none_rounded),
            ),
          ),
          IconButton(
            tooltip: 'Help',
            color: selected == 'support' ? AppTheme.forest : null,
            onPressed: () => onSelect('support'),
            icon: const Icon(Icons.help_outline_rounded),
          ),
          const SizedBox(width: 4),
          AccountMenuButton(onPressed: onMenu, initial: initial),
        ]),
      ),
    );
  }
}

class _ComingNext extends StatelessWidget {
  const _ComingNext({required this.section});

  final HostSection section;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(section.icon, size: 40, color: AppTheme.forest),
            const SizedBox(height: 12),
            Text(section.label, style: AppFonts.sans(fontSize: 22, fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            Text('Coming next in this release', style: AppFonts.sans(color: HomeColors.muted)),
            const SizedBox(height: 18),
            for (final line in section.summary)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(children: [
                  const Icon(Icons.check_circle_outline_rounded, size: 18, color: AppTheme.forest),
                  const SizedBox(width: 10),
                  Expanded(child: Text(line, style: AppFonts.sans(fontSize: 15))),
                ]),
              ),
          ]),
        ),
      ),
    );
  }
}

class _NoAccess extends StatelessWidget {
  const _NoAccess();

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Text("Your role doesn't include this section. Ask an owner or manager for access.",
          textAlign: TextAlign.center, style: AppFonts.sans(color: HomeColors.muted)),
    );
  }
}

String _planLabel(Map<String, dynamic> p) {
  final ends = p['status_ends'] == null ? null : DateTime.parse(p['status_ends'] as String).difference(DateTime.now()).inDays + 1;
  return switch (p['status']) {
    'trialing' => 'Trial · ${ends ?? 0} day${ends == 1 ? '' : 's'} left',
    'grace' => 'Read-only · renew',
    'expired' => 'Expired · renew',
    _ => '${p['plan_name']}',
  };
}

class _PlanBanner extends StatelessWidget {
  const _PlanBanner({required this.plan, required this.onOpen});

  final Map<String, dynamic> plan;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final expired = plan['status'] == 'expired';
    return Container(
      key: const Key('plan-banner'),
      width: double.infinity,
      color: expired ? AppTheme.dangerSoft : AppTheme.warningSoft,
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 10),
      child: Row(children: [
        Icon(Icons.lock_clock_outlined, color: expired ? AppTheme.danger : AppTheme.warningInk),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            expired
                ? 'Your subscription has expired. Everything is read-only and your booking page is closed to new bookings.'
                : 'Your ${plan['reason'] == 'trial_ended' ? 'free trial has ended' : 'plan needs renewing'}. You can view everything, but changes are paused.',
            style: AppFonts.sans(fontWeight: FontWeight.w500, color: expired ? AppTheme.danger : AppTheme.warningInk),
          ),
        ),
        TextButton(onPressed: onOpen, child: const Text('Choose a plan')),
      ]),
    );
  }
}

/// Inbox: R1 notifications plus (when the plan includes it) guest conversations.
class _InboxHub extends StatelessWidget {
  const _InboxHub({super.key, required this.api, required this.bookings, required this.membership, required this.inboxInPlan, required this.onUnreadChanged});

  final ApiClient api;
  final BookingsApi bookings;
  final Membership membership;
  final bool inboxInPlan;
  final VoidCallback onUnreadChanged;

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final messages = membership.can('messages.read');
    return DefaultTabController(
      length: messages ? 2 : 1,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: EdgeInsets.fromLTRB(wide ? 32 : 12, 14, wide ? 32 : 12, 0),
          child: TabBar(isScrollable: true, tabAlignment: TabAlignment.start, tabs: [
            const Tab(text: 'Notifications'),
            if (messages) const Tab(text: 'Guest messages'),
          ]),
        ),
        Expanded(
          child: TabBarView(children: [
            Padding(
              padding: EdgeInsets.fromLTRB(wide ? 32 : 12, 14, wide ? 32 : 12, 0),
              child: NotificationsScreen(api: api, bookings: bookings, membership: membership, onChanged: onUnreadChanged),
            ),
            if (messages)
              inboxInPlan
                  ? InboxScreen(api: api, bookings: bookings, membership: membership, onUnreadChanged: onUnreadChanged)
                  : Center(child: Text('Guest messages are part of the Growth plan.', style: AppFonts.sans(color: AppTheme.muted))),
          ]),
        ),
      ]),
    );
  }
}
