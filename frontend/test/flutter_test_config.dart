import 'dart:async';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// Runs before every test file: the sign-in token lives in secure storage,
/// which has no platform plugin in widget tests, so use its in-memory mock.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  // Fresh (signed-out) storage for every test, like SharedPreferences mocks.
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));
  await testMain();
}
