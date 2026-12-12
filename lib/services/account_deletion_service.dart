import 'package:dio/dio.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// An open request to delete the account, waiting for the admins.
class AccountDeletionRequest {
  const AccountDeletionRequest({required this.requestedAt});

  final DateTime? requestedAt;

  static AccountDeletionRequest? fromJson(Object? json) {
    if (json is! Map || json['status'] != 'pending') return null;
    return AccountDeletionRequest(
      requestedAt: DateTime.tryParse('${json['requestedAt'] ?? ''}'),
    );
  }
}

/// The last request the team declined (in the past 30 days), and why.
class AccountDeletionDecline {
  const AccountDeletionDecline({required this.reason, this.at});

  final String reason;
  final DateTime? at;

  static AccountDeletionDecline? fromJson(Object? json) {
    if (json is! Map) return null;
    final reason = '${json['reason'] ?? ''}'.trim();
    if (reason.isEmpty) return null;
    return AccountDeletionDecline(
      reason: reason,
      at: DateTime.tryParse('${json['at'] ?? ''}'),
    );
  }
}

/// The reasons a customer, a driver or a store can give, in the order they
/// are shown.
/// The keys are the server's (swifora_backend/src/services/deletionReasons.js).
class AccountDeletionReasons {
  const AccountDeletionReasons._();

  static const String other = 'other';
  static const int maxTextLength = 300;

  static const List<String> customer = [
    'not_using',
    'cost',
    'service',
    'other_app',
    'privacy',
    'new_account',
    other,
  ];

  static const List<String> driver = [
    'not_using',
    'few_orders',
    'cost',
    'other_app',
    'bad_experience',
    'privacy',
    'new_account',
    other,
  ];

  static const List<String> store = [
    'closing',
    'few_orders',
    'cost',
    'other_app',
    'hard_to_use',
    'privacy',
    'new_account',
    other,
  ];

  static List<String> forRole(String role) => switch (role) {
    'provider' => driver,
    'store' => store,
    _ => customer,
  };

  /// The localization key of [reason] for [role]: a driver's or a store's
  /// wording differs for a few of them.
  static String labelKey(String reason, String role) {
    const driverWording = {'not_using', 'cost', 'other_app'};
    const storeWording = {'cost', 'other_app'};
    if (role == 'provider' && driverWording.contains(reason)) {
      return 'delete_reason_${reason}_driver';
    }
    if (role == 'store' && storeWording.contains(reason)) {
      return 'delete_reason_${reason}_store';
    }
    return 'delete_reason_$reason';
  }
}

class AccountDeletionException implements Exception {
  const AccountDeletionException(this.message);
  final String message;
}

/// The account deletion request: sent from the app, reviewed and approved
/// in the dashboard; the user can withdraw it while it waits.
class AccountDeletionService {
  AccountDeletionService({Dio? dio})
    : _dio =
          dio ??
          MobileApiClient.create(
            baseUrl: ApiConfig.apiUrl,
            connectTimeout: const Duration(seconds: 15),
            receiveTimeout: const Duration(seconds: 15),
          );

  final Dio _dio;

  static const _path = '/users/deletion-request';

  Options _auth(String token) =>
      Options(headers: {'Authorization': 'Bearer $token'});

  /// The last declined request, as the latest [status] call read it.
  AccountDeletionDecline? lastDecline;

  /// The open request, or null when there is none ([lastDecline] says
  /// whether the team declined the last one).
  Future<AccountDeletionRequest?> status(String token) =>
      _call(() => _dio.get(_path, options: _auth(token)));

  /// Sends the request with why: [reason] is one of the keys in
  /// [AccountDeletionReasons], [reasonText] the user's own words.
  Future<AccountDeletionRequest?> send(
    String token, {
    required String reason,
    String reasonText = '',
  }) => _call(
    () => _dio.post(
      _path,
      data: {'reason': reason, 'reasonText': reasonText.trim()},
      options: _auth(token),
    ),
  );

  /// Withdraws the open request.
  Future<void> withdraw(String token) async {
    try {
      await _dio.delete(_path, options: _auth(token));
    } on DioException catch (e) {
      // Already gone (withdrawn on another device): nothing to do.
      if (e.response?.statusCode == 404) return;
      throw AccountDeletionException(_message(e));
    }
  }

  Future<AccountDeletionRequest?> _call(
    Future<Response<dynamic>> Function() request,
  ) async {
    try {
      final response = await request();
      final data = response.data;
      lastDecline = AccountDeletionDecline.fromJson(
        data is Map ? data['declined'] : null,
      );
      return AccountDeletionRequest.fromJson(
        data is Map ? data['request'] : null,
      );
    } on DioException catch (e) {
      throw AccountDeletionException(_message(e));
    }
  }

  static String _message(DioException e) {
    final data = e.response?.data;
    final message = data is Map ? data['error'] : null;
    return message is String && message.trim().isNotEmpty ? message : '';
  }
}
