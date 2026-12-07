import 'package:flutter/material.dart';

import 'core/network/api_client.dart';
import 'core/theme/app_theme.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/login_screen.dart';
import 'features/account/account_screen.dart';
import 'features/admin/admin_screen.dart';
import 'features/home/home_screen.dart';
import 'features/host/host_control_center.dart';
import 'features/marketplace/public_routes.dart';

class BleibenApp extends StatelessWidget {
  const BleibenApp({super.key, required this.auth, required this.api});

  final AuthController auth;
  final ApiClient api;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: auth,
      builder: (context, _) {
        // Signing in or out swaps the key, which resets navigation (drops the
        // pushed login screen, or the host area after logging out). Either
        // way the user lands on the homepage, as on homyhuts.
        final signedIn = auth.isSignedIn;
        return MaterialApp(
          key: ValueKey(signedIn ? 'user' : 'public'),
          title: 'Bleiben',
          debugShowCheckedModeBanner: false,
          theme: AppTheme.light,
          scrollBehavior: const _NoScrollbars(),
          // Named routes so the Host Control Center lives at /host/<section>
          // and a browser refresh lands back on it (signed in) instead of home.
          onGenerateInitialRoutes: (initial) {
            // Guest pages: a stay opened from its link or QR keeps the
            // marketplace underneath, so "More stays" goes back to it.
            final guest = publicRoute(initial, api);
            if (guest != null) {
              return [
                if (bookingSlug(Uri.parse(initial)) != null) publicRoute('/stays', api)!,
                guest,
              ];
            }
            if (_isAdmin(initial)) return [_adminRoute()];
            return [
              _homeRoute(signedIn),
              if (signedIn && _hostSection(initial) != null) _hostRoute(_hostSection(initial)!),
            ];
          },
          onGenerateRoute: (settings) {
            final guest = publicRoute(settings.name ?? '/', api);
            if (guest != null) return guest;
            if (_isAdmin(settings.name ?? '/')) return _adminRoute();
            final section = _hostSection(settings.name ?? '/');
            if (signedIn && section != null) return _hostRoute(section);
            return _homeRoute(signedIn);
          },
        );
      },
    );
  }

  /// The section in a `/host` or `/host/<section>` route, or null.
  static String? _hostSection(String route) {
    final m = RegExp(r'^/host(?:/([a-z]+))?/?$').firstMatch(route.split('?').first);
    if (m == null) return null;
    final key = m.group(1) ?? 'properties';
    return hostSections.any((s) => s.key == key) ? key : 'properties';
  }

  static bool _isAdmin(String route) => RegExp(r'^/admin/?$').hasMatch(route.split('?').first);

  Route<void> _adminRoute() => MaterialPageRoute<void>(
        settings: const RouteSettings(name: '/admin'),
        builder: (_) => AdminScreen(auth: auth, api: api),
      );

  Route<void> _hostRoute(String section) => MaterialPageRoute<void>(
        settings: RouteSettings(name: '/host/$section'),
        builder: (_) => HostControlCenterScreen(auth: auth, api: api, initialSection: section),
      );

  Route<void> _homeRoute(bool signedIn) => MaterialPageRoute<void>(
        settings: const RouteSettings(name: '/'),
        builder: (context) {
          void openAuth({required bool register}) {
            Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => LoginScreen(auth: auth, initialRegister: register),
              ),
            );
          }

          void openAccountSettings() {
            Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => AccountSettingsScreen(auth: auth, api: api),
              ),
            );
          }

          return HomeScreen(
            api: api,
            signedIn: signedIn,
            displayName: signedIn ? auth.displayName : null,
            onLogin: () => openAuth(register: false),
            onSignUp: () => openAuth(register: true),
            onAccountSettings: openAccountSettings,
            onHostControlCenter: () => Navigator.of(context).pushNamed('/host/properties'),
            onLogout: auth.logout,
          );
        },
      );
}

/// Scroll areas stay scrollable (wheel, trackpad, touch) but draw no scrollbar.
class _NoScrollbars extends MaterialScrollBehavior {
  const _NoScrollbars();

  @override
  Widget buildScrollbar(BuildContext context, Widget child, ScrollableDetails details) => child;
}
