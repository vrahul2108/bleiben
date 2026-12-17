import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Where the sign-in token lives. On phones this is the Android Keystore /
/// iOS Keychain (report SEC-7), not plain SharedPreferences.
abstract class TokenVault {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureTokenVault implements TokenVault {
  SecureTokenVault([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _storage;

  // Widget tests have no platform plugin: fall back to memory there.
  final Map<String, String> _memory = {};
  bool _noPlugin = false;

  Future<T> _guard<T>(Future<T> Function() op, T Function() fallback) async {
    if (_noPlugin) return fallback();
    try {
      return await op();
    } on MissingPluginException {
      _noPlugin = true;
      return fallback();
    }
  }

  @override
  Future<String?> read(String key) =>
      _guard(() => _storage.read(key: key), () => _memory[key]);

  @override
  Future<void> write(String key, String value) => _guard(
      () => _storage.write(key: key, value: value), () => _memory[key] = value);

  @override
  Future<void> delete(String key) =>
      _guard(() => _storage.delete(key: key), () => _memory.remove(key));
}

/// Persists the signed-in session and a few client-side preferences.
class SessionStore {
  /// `prefix` is 'bleiben_' for the host app and 'bleiben_admin_' for the admin
  /// panel, so the two sign-ins never share a session.
  SessionStore({this.prefix = 'bleiben_', TokenVault? vault})
      : vault = vault ?? SecureTokenVault();

  final String prefix;
  final TokenVault vault;
  String get _tokenKey => '${prefix}token';
  String get _refreshKey => '${prefix}refresh';
  String get _nameKey => '${prefix}name';
  String get _emailKey => '${prefix}email';
  String get _phoneKey => '${prefix}phone';
  String get _orgKey => '${prefix}active_org';
  String get _inviteKey => '${prefix}pending_invite';

  /// Short-lived access token (minutes); renewed with [refreshToken].
  String? token;

  /// Long-lived, rotating refresh token, kept only in the secure vault.
  String? refreshToken;
  String? name;
  String? email;
  String? phone;

  /// Organisation used for org-scoped requests (sent as `X-Org-Id`).
  int? activeOrgId;

  /// Invite token from an emailed link, kept until the user has signed in.
  String? pendingInviteToken;

  bool get isSignedIn => token != null && token!.isNotEmpty;

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    token = await vault.read(_tokenKey);
    refreshToken = await vault.read(_refreshKey);
    // One-time move of a token saved by an older app version.
    final legacy = prefs.getString(_tokenKey);
    if (legacy != null) {
      if (token == null || token!.isEmpty) {
        token = legacy;
        await vault.write(_tokenKey, legacy);
      }
      await prefs.remove(_tokenKey);
    }
    name = prefs.getString(_nameKey);
    email = prefs.getString(_emailKey);
    phone = prefs.getString(_phoneKey);
    activeOrgId = prefs.getInt(_orgKey);
    pendingInviteToken = prefs.getString(_inviteKey);
  }

  Future<void> save({
    required String token,
    String? refreshToken,
    String? name,
    String? email,
    String? phone,
  }) async {
    this.token = token;
    if (refreshToken != null) {
      this.refreshToken = refreshToken;
      await vault.write(_refreshKey, refreshToken);
    }
    this.name = name;
    this.email = email;
    this.phone = phone;
    final prefs = await SharedPreferences.getInstance();
    await vault.write(_tokenKey, token);
    await _setOrRemove(prefs, _nameKey, name);
    await _setOrRemove(prefs, _emailKey, email);
    await _setOrRemove(prefs, _phoneKey, phone);
  }

  /// Tokens from /api/auth/refresh (the refresh token is null when unchanged).
  Future<void> saveTokens(String token, String? refreshToken) async {
    this.token = token;
    await vault.write(_tokenKey, token);
    if (refreshToken != null) {
      this.refreshToken = refreshToken;
      await vault.write(_refreshKey, refreshToken);
    }
  }

  Future<void> setActiveOrg(int? orgId) async {
    activeOrgId = orgId;
    final prefs = await SharedPreferences.getInstance();
    if (orgId == null) {
      await prefs.remove(_orgKey);
    } else {
      await prefs.setInt(_orgKey, orgId);
    }
  }

  Future<void> setPendingInvite(String? token) async {
    pendingInviteToken = token;
    final prefs = await SharedPreferences.getInstance();
    await _setOrRemove(prefs, _inviteKey, token);
  }

  Future<void> clear() async {
    token = null;
    refreshToken = null;
    name = null;
    email = null;
    phone = null;
    activeOrgId = null;
    await vault.delete(_tokenKey);
    await vault.delete(_refreshKey);
    final prefs = await SharedPreferences.getInstance();
    for (final key in [_tokenKey, _nameKey, _emailKey, _phoneKey, _orgKey]) {
      await prefs.remove(key);
    }
  }

  static Future<void> _setOrRemove(
      SharedPreferences prefs, String key, String? value) async {
    if (value == null || value.isEmpty) {
      await prefs.remove(key);
    } else {
      await prefs.setString(key, value);
    }
  }
}
