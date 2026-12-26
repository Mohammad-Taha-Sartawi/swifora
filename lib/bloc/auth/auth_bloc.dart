import 'dart:async';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'auth_event.dart';
import 'auth_state.dart';
import '../../services/auth_service.dart';
import '../../services/jwt_token.dart';
import '../../services/session_storage.dart';
import '../../services/session_token.dart';
import '../../services/socket_service.dart';
import '../../services/push_notification_service.dart';
import '../../models/user_model.dart';
import '../../services/error_text.dart';

class AuthBloc extends Bloc<AuthEvent, AuthState> {
  final AuthGateway _authService;
  final SessionStorage _sessionStorage;

  AuthBloc({
    AuthGateway? authService,
    SessionStorage? sessionStorage,
    bool checkOnStart = true,
  }) : _authService = authService ?? AuthService(),
       _sessionStorage = sessionStorage ?? SessionStorage(),
       super(checkOnStart ? AuthRestoring() : AuthInitial()) {
    on<CheckAuthEvent>(_onCheckAuth);
    on<LoginEvent>(_onLogin);
    on<RegisterEvent>(_onRegister);
    on<ToggleAuthModeEvent>(_onToggle);
    on<LogoutEvent>(_onLogout);
    on<SessionUpdatedEvent>(_onSessionUpdated);
    on<AuthResponseReceivedEvent>(_onAuthResponseReceived);

    if (checkOnStart) {
      add(CheckAuthEvent());
    }
  }

  // The session's token for every request and the live connection: set on
  // sign-in, renewed in the background, dropped on sign-out.
  @override
  void onChange(Change<AuthState> change) {
    super.onChange(change);
    final next = change.nextState;
    if (next is AuthSuccess) {
      SessionToken.start(next.token);
      unawaited(SessionToken.renewIfDue());
    } else if (next is AuthInitial) {
      SessionToken.clear();
    }
  }

  /// One check of the saved session at a time (it is asked for again by
  /// itself while there is no internet).
  bool _checking = false;

  /// How long a check may take before it counts as no internet.
  static const checkTimeout = Duration(seconds: 20);

  Future<void> _onCheckAuth(
    CheckAuthEvent event,
    Emitter<AuthState> emit,
  ) async {
    if (_checking) return;
    _checking = true;
    try {
      await _checkSavedSession(emit);
    } finally {
      _checking = false;
    }
  }

  Future<void> _checkSavedSession(Emitter<AuthState> emit) async {
    // Trying again keeps the «no internet» screen as it is.
    final before = state;
    emit(before is AuthOffline ? AuthOffline(checking: true) : AuthRestoring());

    try {
      final savedToken = await _sessionStorage.readToken();

      if (savedToken == null) {
        emit(AuthInitial());
        return;
      }

      if (!JwtToken.isRestorable(savedToken)) {
        await _sessionStorage.clear();
        emit(AuthInitial());
        return;
      }

      final Map<String, dynamic> data;
      try {
        data = await _authService
            .validateSession(savedToken)
            .timeout(checkTimeout);
      } on SessionRejectedException {
        rethrow;
      } catch (_) {
        // Network/server availability is not proof that the token is
        // invalid: it is kept, and checked again.
        emit(AuthOffline());
        return;
      }

      final rawUser = data['user'];
      if (rawUser is! Map) {
        await _sessionStorage.clear();
        emit(AuthInitial());
        return;
      }

      final user = UserModel.fromJson(Map<String, dynamic>.from(rawUser));

      await _sessionStorage.writeToken(savedToken);

      emit(AuthSuccess(user: user, token: savedToken));
    } on SessionRejectedException {
      await _sessionStorage.clear();
      emit(AuthInitial());
    } catch (e) {
      // The phone's own storage failed: the sign-in form, with the token
      // (if any) left for the next start.
      emit(AuthError(message: ErrorText.of(e)));
    }
  }

  Future<void> _onLogin(LoginEvent event, Emitter<AuthState> emit) async {
    emit(AuthLoading());

    try {
      final data = await _authService.login(
        event.email,
        event.password,
        event.role,
      );

      if (data['pending'] == true) {
        emit(_pendingState(data));
        return;
      }

      final user = UserModel.fromJson(Map<String, dynamic>.from(data['user']));

      final token = data['token'].toString();

      if (!JwtToken.isRestorable(token)) {
        throw Exception('Server returned an invalid session token.');
      }

      await _sessionStorage.writeToken(token);

      emit(AuthSuccess(user: user, token: token));
    } on AuthRequestException catch (e) {
      emit(AuthError(message: e.message, code: e.code));
    } catch (e) {
      emit(AuthError(message: ErrorText.of(e)));
    }
  }

  Future<void> _onRegister(RegisterEvent event, Emitter<AuthState> emit) async {
    emit(AuthLoading());

    try {
      final data = await _authService.register(
        event.fullName,
        event.email,
        event.phone,
        event.password,
        event.role,
        event.area,
        governorate: event.governorate,
        privacyPolicy: event.privacyPolicy,
        commissionPlan: event.commissionPlan,
        repCode: event.repCode,
        papers: event.papers,
        onProgress: event.onProgress,
      );

      if (data['pending'] == true) {
        emit(_pendingState(data));
        return;
      }

      final user = UserModel.fromJson(Map<String, dynamic>.from(data['user']));

      final token = data['token'].toString();

      if (!JwtToken.isRestorable(token)) {
        throw Exception('Server returned an invalid session token.');
      }

      await _sessionStorage.writeToken(token);

      emit(AuthSuccess(user: user, token: token));
    } on AuthRequestException catch (e) {
      emit(
        AuthError(
          message: e.message,
          code: e.code,
          papersPart: e.papersPart,
          governorate: e.governorate,
        ),
      );
    } catch (e) {
      emit(AuthError(message: ErrorText.of(e)));
    }
  }

  Future<void> _onAuthResponseReceived(
    AuthResponseReceivedEvent event,
    Emitter<AuthState> emit,
  ) async {
    final data = event.data;
    try {
      if (data['pending'] == true) {
        emit(_pendingState(data));
        return;
      }
      final user = UserModel.fromJson(Map<String, dynamic>.from(data['user']));
      final token = data['token'].toString();
      if (!JwtToken.isRestorable(token)) {
        throw Exception('Server returned an invalid session token.');
      }
      await _sessionStorage.writeToken(token);
      emit(AuthSuccess(user: user, token: token));
    } catch (e) {
      emit(AuthError(message: ErrorText.of(e)));
    }
  }

  /// A sign-up under review; the email confirmation still owed, if any
  /// (just sent at sign-up, or not yet opened when signing in).
  static AuthPendingApproval _pendingState(Map<String, dynamic> data) =>
      AuthPendingApproval(
        message: _pendingMessage(data),
        emailVerificationPending:
            data['emailVerificationPending'] == true ||
            data['emailVerification'] is Map,
        papersNotKept: data['papersReceived'] == false,
      );

  static String _pendingMessage(Map<String, dynamic> data) {
    final message = data['message'];
    return message is String && message.trim().isNotEmpty
        ? message
        : 'تم تقديم الطلب بنجاح، حسابك قيد المراجعة';
  }

  void _onToggle(ToggleAuthModeEvent event, Emitter<AuthState> emit) {
    emit(AuthInitial());
  }

  Future<void> _onLogout(LogoutEvent event, Emitter<AuthState> emit) async {
    SocketService.instance.disconnect();
    await PushNotificationService.instance.stop();
    await _sessionStorage.clear();
    emit(AuthInitial());
  }

  Future<void> _onSessionUpdated(
    SessionUpdatedEvent event,
    Emitter<AuthState> emit,
  ) async {
    await _sessionStorage.writeToken(event.token);
    emit(AuthSuccess(user: event.user, token: event.token));
  }
}
