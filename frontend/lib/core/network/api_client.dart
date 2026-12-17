import 'dart:convert';

import 'package:http/http.dart' as http;

import '../config/api_config.dart';
import '../storage/session_store.dart';

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode, this.body});

  final String message;
  final int? statusCode;

  /// Decoded error body, e.g. `retry_after` or `missing`.
  final Map<String, dynamic>? body;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({required this.session, http.Client? httpClient})
      : _http = httpClient ?? http.Client();

  final SessionStore session;
  final http.Client _http;

  Uri _uri(String path) => Uri.parse('${ApiConfig.baseUrl}$path');

  Map<String, String> _headers({bool auth = true}) {
    final headers = <String, String>{'Content-Type': 'application/json'};
    if (auth && session.token != null) {
      headers['Authorization'] = 'Bearer ${session.token}';
      if (session.activeOrgId != null) {
        headers['X-Org-Id'] = '${session.activeOrgId}';
      }
    }
    return headers;
  }

  Future<bool>? _refreshing;

  /// Swaps the stored refresh token for a new access token (report SEC-7).
  /// Calls made at the same moment share one request. False when the
  /// session is over and the user has to sign in again.
  Future<bool> refresh() {
    return _refreshing ??= () async {
      try {
        final presented = session.refreshToken;
        if (presented == null || presented.isEmpty) return false;
        final data = await _send('POST', '/api/auth/refresh',
            body: {'refresh_token': presented}, auth: false, retry: false);
        final map = (data as Map).cast<String, dynamic>();
        await session.saveTokens(
            map['access_token'] as String, map['refresh_token'] as String?);
        return true;
      } on ApiException catch (e) {
        if (e.statusCode == 401) return false;
        rethrow;
      } finally {
        _refreshing = null;
      }
    }();
  }

  /// Revokes this device's session on the server (best effort).
  Future<void> logout() async {
    final presented = session.refreshToken;
    if (presented == null) return;
    try {
      await _send('POST', '/api/auth/logout',
          body: {'refresh_token': presented},
          auth: false,
          retry: false,
          expectJson: false);
    } catch (_) {
      // Offline: the tokens are deleted locally anyway.
    }
  }

  Future<dynamic> get(String path) => _send('GET', path);

  Future<dynamic> post(String path, Map<String, dynamic> body,
      {bool auth = true}) {
    return _send('POST', path, body: body, auth: auth);
  }

  Future<dynamic> patch(String path, Map<String, dynamic> body) {
    return _send('PATCH', path, body: body);
  }

  Future<dynamic> put(String path, Map<String, dynamic> body) {
    return _send('PUT', path, body: body);
  }

  Future<void> delete(String path) async {
    await _send('DELETE', path, expectJson: false);
  }

  Future<dynamic> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool auth = true,
    bool expectJson = true,
    bool retry = true,
  }) async {
    Future<http.Response> go() async {
      final request = http.Request(method, _uri(path))
        ..headers.addAll(_headers(auth: auth));
      if (body != null) {
        request.body = jsonEncode(body);
      }
      http.StreamedResponse streamed;
      try {
        streamed = await _http.send(request);
      } catch (_) {
        throw ApiException(
            'Cannot reach the Bleiben API at ${ApiConfig.baseUrl}');
      }
      return http.Response.fromStream(streamed);
    }

    var response = await go();
    // Access tokens last minutes; renew once and repeat the call.
    if (response.statusCode == 401 && auth && retry && session.token != null) {
      if (await refresh()) response = await go();
    }
    if (response.statusCode == 204 || response.body.isEmpty) {
      if (response.statusCode >= 400) {
        throw ApiException('Request failed (${response.statusCode})',
            statusCode: response.statusCode);
      }
      return null;
    }
    dynamic decoded;
    try {
      decoded = expectJson ? jsonDecode(response.body) : response.body;
    } on FormatException {
      decoded = response.body;
    }
    if (response.statusCode >= 400) {
      final map = decoded is Map<String, dynamic> ? decoded : null;
      final message = map?['detail']?.toString() ??
          'Request failed (${response.statusCode})';
      throw ApiException(message, statusCode: response.statusCode, body: map);
    }
    return decoded;
  }
}
