import 'package:dio/dio.dart';

import 'api_config.dart';
import 'device_identity.dart';
import 'error_text.dart';
import 'important_notice.dart';
import 'maintenance_service.dart';
import 'signup_push.dart';
import 'vehicle_papers.dart';

class SessionRejectedException implements Exception {
  final int? statusCode;
  final String message;

  const SessionRejectedException({
    required this.statusCode,
    required this.message,
  });

  @override
  String toString() => message;
}

/// A login or sign-up request the server refused, with its machine-readable
/// code when the server sent one (for example `INVALID_CREDENTIALS`).
/// The code of a refused sign-in, from the server's answer [data]. A refusal
/// of an inactive account says which it is (swifora_backend
/// services/accountFreeze.js inactiveAccountState): the sign-in screen shows
/// a frozen or deleted account in the red window, and one under review as a
/// request waiting for review.
String? authErrorCode(Object? data) {
  final code = data is Map ? data['code'] : null;
  if (code == 'ACCOUNT_INACTIVE' && data is Map) {
    switch (data['state']) {
      case 'frozen':
        return 'ACCOUNT_FROZEN';
      case 'deleted':
        return 'ACCOUNT_DELETED';
      case 'review':
        return 'ACCOUNT_UNDER_REVIEW';
    }
  }
  return code is String && code.isNotEmpty ? code : null;
}

class AuthRequestException implements Exception {
  final String message;
  final String? code;

  /// Which picture of a driver's sign-up it is about, or '' (see
  /// [VehiclePapers.problemPart]).
  final String papersPart;

  /// The governorate the refusal names (that of a rep's code), or ''.
  final String governorate;

  const AuthRequestException(
    this.message, {
    this.code,
    this.papersPart = '',
    this.governorate = '',
  });

  /// From the server's refusal, in the app's language.
  factory AuthRequestException.of(DioException error) {
    final data = error.response?.data;
    final code = authErrorCode(data);
    return AuthRequestException(
      ErrorText.forDio(error),
      code: code,
      papersPart: data is Map
          ? VehiclePapers.problemPart(code, data['part'])
          : '',
      governorate: data is Map ? '${data['governorate'] ?? ''}' : '',
    );
  }

  @override
  String toString() => message;
}

abstract interface class AuthGateway {
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  );

  Future<Map<String, dynamic>> register(
    String fullName,
    String email,
    String phone,
    String password,
    String role,
    String area, {
    String governorate = '',
    bool privacyPolicy = true,
    String commissionPlan = '',
    String repCode = '',
    VehiclePapers? papers,
    void Function(double)? onProgress,
  });

  Future<Map<String, dynamic>> validateSession(String token);
}

class AuthService implements AuthGateway {
  late final Dio _dio;

  AuthService({Dio? dio}) {
    _dio =
        dio ??
        Dio(
          BaseOptions(
            baseUrl: ApiConfig.apiUrl,
            headers: {'Content-Type': 'application/json'},
            connectTimeout: const Duration(seconds: 30),
            receiveTimeout: const Duration(seconds: 30),
          ),
        );
    if (dio == null) {
      _dio.interceptors.add(DeviceIdentityInterceptor());
      _dio.interceptors.add(MaintenanceInterceptor());
    }
  }

  @override
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  ) async {
    try {
      final response = await _dio.post(
        '/auth/login',
        data: {'email': email, 'password': password, 'role': role},
      );

      return _asMap(response.data);
    } on DioException catch (e) {
      throw AuthRequestException(ErrorText.forDio(e), code: _serverCode(e));
    }
  }

  @override
  Future<Map<String, dynamic>> register(
    String fullName,
    String email,
    String phone,
    String password,
    String role,
    String area, {
    String governorate = '',
    bool privacyPolicy = true,
    String commissionPlan = '',
    String repCode = '',
    VehiclePapers? papers,
    void Function(double)? onProgress,
  }) async {
    try {
      final fields = <String, dynamic>{
        'fullName': fullName,
        'email': email,
        'phone': phone,
        'password': password,
        'role': role,
        'area': area,
        'governorate': governorate,
        'privacyPolicy': privacyPolicy,
      };

      // A driver's request waits for the team: its phone is told the answer.
      final push = role == 'provider'
          ? await SignupPush.read()
          : const <String, Object>{};
      final body = {
        ...fields,
        // The commission plan a driver picks (per_order or subscription).
        if (commissionPlan.isNotEmpty) 'commissionPlan': commissionPlan,
        if (repCode.isNotEmpty) 'repCode': repCode,
        ...push,
      };
      final response = await _dio.post(
        '/auth/register',
        // A driver's vehicle and its papers go with it, in one form.
        data: papers?.toForm(signup: body) ?? body,
        options: papers == null ? null : papersOptions(),
        onSendProgress: papers == null ? null : papersProgress(onProgress),
      );

      return _asMap(response.data);
    } on DioException catch (e) {
      throw AuthRequestException.of(e);
    }
  }

  /// «حساب عرض»: the same kit's account in [role], as a new session.
  Future<Map<String, dynamic>> demoSwitch(String token, String role) async {
    try {
      final response = await _dio.post(
        '/auth/demo-switch',
        data: {'role': role},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return _asMap(response.data);
    } on DioException catch (e) {
      throw AuthRequestException(ErrorText.forDio(e), code: _serverCode(e));
    }
  }

  @override
  Future<Map<String, dynamic>> validateSession(String token) async {
    try {
      final response = await _dio.get(
        '/auth/me',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );

      return _asMap(response.data);
    } on DioException catch (e) {
      final status = e.response?.statusCode;

      if (status == 401 || status == 403) {
        // Frozen or deleted while the app was closed: the sign-in screen
        // says so, with the team's reason.
        final data = e.response?.data;
        final kind = data is Map
            ? ImportantNotice.kindOfState(data['state'])
            : null;
        if (kind != null) {
          ImportantNotice.keep(ImportantNotice(kind, _serverMessage(e) ?? ''));
        }
        throw SessionRejectedException(
          statusCode: status,
          message: _serverMessage(e) ?? ErrorText.text('session'),
        );
      }

      throw Exception(_dioErrorMessage(e));
    }
  }

  Future<void> revokeSession(String token) async {
    try {
      await _dio.post(
        '/auth/logout',
        options: Options(
          headers: {'Authorization': 'Bearer $token'},
          sendTimeout: const Duration(seconds: 3),
          receiveTimeout: const Duration(seconds: 3),
        ),
      );
    } catch (_) {
      // Local logout must still complete when the device is offline.
    }
  }

  Map<String, dynamic> _asMap(dynamic value) {
    if (value is Map) {
      return Map<String, dynamic>.from(value);
    }

    throw const FormatException('Unexpected server response');
  }

  String? _serverMessage(DioException e) {
    final data = e.response?.data;

    if (data is Map) {
      final value = data['error'] ?? data['message'];
      if (value is String && value.trim().isNotEmpty) {
        return value;
      }
    }

    return null;
  }

  String? _serverCode(DioException e) => authErrorCode(e.response?.data);

  String _dioErrorMessage(DioException e) {
    switch (e.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.receiveTimeout:
        return 'Connection timed out. Check your network.';
      case DioExceptionType.connectionError:
        return 'Cannot connect to server. Make sure the backend is running.';
      default:
        return 'Something went wrong. Please try again.';
    }
  }
}
