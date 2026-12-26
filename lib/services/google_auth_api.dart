import 'package:dio/dio.dart';

import 'api_config.dart';
import 'auth_service.dart';
import 'error_text.dart';
import 'mobile_api_client.dart';
import 'signup_push.dart';
import 'vehicle_papers.dart';

/// What the server answered to "Sign in with Google" (or with Apple: the
/// same answer).
class GoogleAuthResult {
  /// Signed in, or a driver whose sign-up waits for review: the same shape
  /// as the normal login reply (`token`/`user` or `pending`/`message`).
  final Map<String, dynamic>? session;

  /// A new person: these details must be completed first.
  final String? registrationToken;
  final String fullName;
  final String email;

  const GoogleAuthResult._({
    this.session,
    this.registrationToken,
    this.fullName = '',
    this.email = '',
  });

  bool get needsProfile => registrationToken != null;

  factory GoogleAuthResult.fromJson(Map<String, dynamic> json) {
    if (json['needsProfile'] == true) {
      final profile = json['profile'] is Map
          ? Map<String, dynamic>.from(json['profile'])
          : const <String, dynamic>{};
      return GoogleAuthResult._(
        registrationToken: json['registrationToken']?.toString(),
        fullName: profile['fullName']?.toString() ?? '',
        email: profile['email']?.toString() ?? '',
      );
    }
    return GoogleAuthResult._(session: json);
  }
}

/// Server calls for "Sign in with Google" and "Sign in with Apple" (see
/// swifora_backend src/routes/auth.js: POST /auth/google, /auth/apple and
/// their /complete).
class GoogleAuthApi {
  late final Dio _dio;

  /// 'google', or 'apple' for the same calls under /auth/apple.
  final String provider;

  GoogleAuthApi({this.provider = 'google'}) {
    _dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      connectTimeout: const Duration(seconds: 30),
      receiveTimeout: const Duration(seconds: 30),
    );
  }

  Future<GoogleAuthResult> signIn({
    required String idToken,
    required String role,
  }) async {
    final data = await _post('/auth/google', {
      'idToken': idToken,
      'role': role,
    });
    return GoogleAuthResult.fromJson(data);
  }

  /// Apple's token, the nonce it was made with, and the name Apple gave
  /// the app (first sign-in only).
  Future<GoogleAuthResult> signInWithApple({
    required String identityToken,
    required String rawNonce,
    required String fullName,
    required String role,
  }) async {
    final data = await _post('/auth/apple', {
      'identityToken': identityToken,
      'rawNonce': rawNonce,
      if (fullName.isNotEmpty) 'fullName': fullName,
      'role': role,
    });
    return GoogleAuthResult.fromJson(data);
  }

  /// Creates the account (customer: signed in) or the driver's sign-up
  /// request; returns the session-shaped reply. A customer may leave phone
  /// and place empty: they are asked with the first order.
  Future<Map<String, dynamic>> complete({
    required String registrationToken,
    required String fullName,
    String phone = '',
    String governorate = '',
    String area = '',
    String commissionPlan = '',
    String repCode = '',
    VehiclePapers? papers,
    void Function(double)? onProgress,
  }) async {
    // A driver's request waits for the team: its phone is told the answer
    // (a driver picks a plan; a customer is signed in at once).
    final push = commissionPlan.isNotEmpty
        ? await SignupPush.read()
        : const <String, Object>{};
    return _post(
      '/auth/$provider/complete',
      {
        'registrationToken': registrationToken,
        'fullName': fullName,
        'phone': phone,
        'governorate': governorate,
        'area': area,
        if (commissionPlan.isNotEmpty) 'commissionPlan': commissionPlan,
        if (repCode.isNotEmpty) 'repCode': repCode,
        // Asked just before this call (terms, then privacy policy).
        'privacyPolicy': true,
        ...push,
      },
      papers: papers,
      onProgress: onProgress,
    );
  }

  Future<Map<String, dynamic>> _post(
    String path,
    Map<String, dynamic> body, {
    VehiclePapers? papers,
    void Function(double)? onProgress,
  }) async {
    try {
      final response = await _dio.post(
        path,
        // A driver's vehicle and its papers go with it, in one form.
        data: papers?.toForm(signup: body) ?? body,
        options: papers == null ? null : papersOptions(),
        onSendProgress: papers == null ? null : papersProgress(onProgress),
      );
      final data = response.data;
      if (data is Map) return Map<String, dynamic>.from(data);
      throw AuthRequestException(ErrorText.text('generic'));
    } on DioException catch (e) {
      // In the app's language: the server's Arabic text as it is, its
      // English ones and the network's state translated.
      throw AuthRequestException.of(e);
    }
  }
}
