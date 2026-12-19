import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';

import 'api_config.dart';

/// Maintenance mode is on: the owner's message, or empty for the app's own
/// default text (in the app's language).
@immutable
class MaintenanceNotice {
  const MaintenanceNotice({this.message = ''});

  final String message;

  /// The owner's own words from the server's answer [data], if any.
  static MaintenanceNotice fromJson(Object? data) {
    if (data is! Map) return const MaintenanceNotice();
    final custom = data['customMessage'];
    final text = custom is String ? custom : data['message'];
    return MaintenanceNotice(message: text is String ? text.trim() : '');
  }

  @override
  bool operator ==(Object other) =>
      other is MaintenanceNotice && other.message == message;

  @override
  int get hashCode => message.hashCode;
}

/// Maintenance mode (وضع الصيانة), switched on by the owner in the
/// dashboard (swifora_backend/src/services/maintenance.js). While it is on
/// the server answers every app request 503 `{code: 'MAINTENANCE'}`; the
/// app then shows the maintenance screen above everything
/// (widgets/ui/maintenance_gate.dart) until a check says it is over.
class MaintenanceService {
  MaintenanceService({Future<Object?> Function()? fetch})
    : _fetch = fetch ?? _fetchFromServer;

  static final MaintenanceService instance = MaintenanceService();

  static const responseCode = 'MAINTENANCE';

  final Future<Object?> Function() _fetch;

  /// Null while the app works; the notice while maintenance is on.
  final ValueNotifier<MaintenanceNotice?> notice =
      ValueNotifier<MaintenanceNotice?>(null);

  bool get active => notice.value != null;

  Future<bool?>? _checking;

  /// Whether [error] is the server's maintenance answer.
  static bool isMaintenance(DioException error) {
    final response = error.response;
    final data = response?.data;
    return response?.statusCode == 503 &&
        data is Map &&
        data['code'] == responseCode;
  }

  /// A refused request: true (and the screen shows) when it was refused
  /// for maintenance.
  bool report(DioException error) {
    if (!isMaintenance(error)) return false;
    notice.value = MaintenanceNotice.fromJson(error.response?.data);
    return true;
  }

  /// Asks the server (GET /api/maintenance). True while maintenance is on,
  /// false once it is over (the screen goes), null without an answer (the
  /// screen stays as it is). Calls made while one is running share it.
  Future<bool?> check() => _checking ??= _check().whenComplete(() {
    _checking = null;
  });

  Future<bool?> _check() async {
    try {
      final data = await _fetch();
      if (data is! Map || data['maintenance'] is! bool) return null;
      if (data['maintenance'] == true) {
        notice.value = MaintenanceNotice.fromJson(data);
        return true;
      }
      notice.value = null;
      return false;
    } on DioException catch (error) {
      return report(error) ? true : null;
    } catch (_) {
      return null;
    }
  }

  /// Android's back button does nothing while the screen shows (the app's
  /// pages stay as they were under it). Installed once, before runApp, so
  /// it is asked before the app's navigator.
  void installBackGuard() {
    if (_backGuard != null) return;
    final guard = _MaintenanceBackGuard(this);
    _backGuard = guard;
    WidgetsBinding.instance.addObserver(guard);
  }

  @visibleForTesting
  void removeBackGuard() {
    final guard = _backGuard;
    if (guard == null) return;
    WidgetsBinding.instance.removeObserver(guard);
    _backGuard = null;
  }

  _MaintenanceBackGuard? _backGuard;

  static Future<Object?> _fetchFromServer() async {
    final dio = Dio(
      BaseOptions(
        baseUrl: ApiConfig.apiUrl,
        connectTimeout: const Duration(seconds: 10),
        receiveTimeout: const Duration(seconds: 10),
      ),
    );
    final response = await dio.get('/maintenance');
    return response.data;
  }
}

class _MaintenanceBackGuard with WidgetsBindingObserver {
  _MaintenanceBackGuard(this._service);

  final MaintenanceService _service;

  @override
  Future<bool> didPopRoute() async => _service.active;
}

/// Shows the maintenance screen when a request is refused for maintenance.
class MaintenanceInterceptor extends Interceptor {
  MaintenanceInterceptor({MaintenanceService? service})
    : _service = service ?? MaintenanceService.instance;

  final MaintenanceService _service;

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    _service.report(err);
    handler.next(err);
  }
}
