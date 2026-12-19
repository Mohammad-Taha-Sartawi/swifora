import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/signup_push.dart';
import 'package:swifora/services/store_service.dart';

/// A driver's or a store's sign-up carries the phone's push address, so the
/// server can tell this phone when the team answers
/// (swifora_backend/src/services/signupPush.js); a customer's does not.
void main() {
  late List<RequestOptions> sent;

  Dio recordingDio(Map<String, dynamic> reply) {
    final dio = Dio(BaseOptions(baseUrl: 'http://test.local/api'));
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          sent.add(options);
          handler.resolve(
            Response(requestOptions: options, statusCode: 201, data: reply),
          );
        },
      ),
    );
    return dio;
  }

  setUp(() {
    sent = [];
    SignupPush.read = () async => {
      'pushToken': 'device-token-1',
      'pushPlatform': 'android',
      'appBuild': 3007,
    };
  });

  tearDown(() {
    SignupPush.read = () async => const {};
  });

  test('a driver sign-up sends the phone push address', () async {
    final auth = AuthService(dio: recordingDio({'pending': true}));
    await auth.register(
      'سائق',
      'driver@example.test',
      '0599123456',
      'Cedar!River2026#Strong',
      'provider',
      'Al-Bireh',
    );
    final body = sent.single.data as Map;
    expect(body['pushToken'], 'device-token-1');
    expect(body['pushPlatform'], 'android');
    expect(body['appBuild'], 3007);
  });

  test('a customer sign-up does not ask for it', () async {
    var asked = false;
    SignupPush.read = () async {
      asked = true;
      return {'pushToken': 'x'};
    };
    final auth = AuthService(dio: recordingDio({'token': 't', 'user': {}}));
    await auth.register(
      'زبون',
      'customer@example.test',
      '0599123456',
      'Cedar!River2026#Strong',
      'customer',
      'Al-Bireh',
    );
    expect(asked, isFalse);
    expect((sent.single.data as Map).containsKey('pushToken'), isFalse);
  });

  test('a store sign-up sends it in its form', () async {
    final service = StoreService(
      dio: recordingDio({'message': 'تم إرسال الطلب'}),
    );
    await service.register(
      const StoreRegistration(
        ownerName: 'صاحب المتجر',
        email: 'store@example.test',
        password: 'Cedar!River2026#Strong',
        storeName: 'مخبز',
        sectionId: 'section-1',
        description: '',
        phone: '0599123456',
        governorate: 'رام الله والبيرة',
        area: 'Al-Bireh',
        lat: 31.9,
        lng: 35.2,
      ),
    );
    final form = sent.single.data as FormData;
    final fields = Map.fromEntries(form.fields);
    expect(fields['pushToken'], 'device-token-1');
    expect(fields['pushPlatform'], 'android');
    expect(fields['appBuild'], '3007');
  });

  test(
    'without push (web, refused, no Firebase) the sign-up goes as before',
    () async {
      SignupPush.read = () async => const {};
      final auth = AuthService(dio: recordingDio({'pending': true}));
      await auth.register(
        'سائق',
        'driver2@example.test',
        '0599123457',
        'Cedar!River2026#Strong',
        'provider',
        'Al-Bireh',
      );
      expect((sent.single.data as Map).containsKey('pushToken'), isFalse);
    },
  );
}
