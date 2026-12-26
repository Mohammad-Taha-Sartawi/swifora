import 'package:equatable/equatable.dart';
import '../../models/user_model.dart';

abstract class AuthState extends Equatable {
  @override
  List<Object?> get props => [];
}

class AuthInitial extends AuthState {}

class AuthLoading extends AuthState {}

/// The saved session is being checked when the app starts. The login screen
/// stays covered by the logo meanwhile, so a signed-in person never sees the
/// sign-in form on the way to their home screen.
class AuthRestoring extends AuthLoading {}

/// A session is saved on this phone and could not be checked: no internet,
/// or the server did not answer. Nobody was signed out; the «ما في إنترنت»
/// screen shows in both cases, never the sign-in form (the owner,
/// 2026-12-23). [checking]: trying again now.
class AuthOffline extends AuthState {
  final bool checking;

  AuthOffline({this.checking = false});

  @override
  List<Object?> get props => [checking];
}

class AuthSuccess extends AuthState {
  final UserModel user;
  final String token;

  AuthSuccess({required this.user, required this.token});

  @override
  List<Object?> get props => [user, token];
}

class AuthError extends AuthState {
  final String message;

  /// Server error code, e.g. `INVALID_CREDENTIALS`, when one was sent.
  final String? code;

  /// Which picture of a driver's sign-up it is about, or ''.
  final String papersPart;

  /// The governorate the refusal names (that of a rep's code), or ''.
  final String governorate;

  AuthError({
    required this.message,
    this.code,
    this.papersPart = '',
    this.governorate = '',
  });

  @override
  List<Object?> get props => [message, code, papersPart, governorate];
}

/// A driver account that exists but still waits for admin approval: after a
/// driver signs up, or when they try to sign in before approval.
class AuthPendingApproval extends AuthState {
  final String message;

  /// The sign-up's email still has to be confirmed with the emailed link.
  final bool emailVerificationPending;

  /// The request arrived, but the server had no room for the pictures of his
  /// papers: he sends them from «وثائقي» once he is accepted.
  final bool papersNotKept;

  AuthPendingApproval({
    required this.message,
    this.emailVerificationPending = false,
    this.papersNotKept = false,
  });

  @override
  List<Object?> get props => [message, emailVerificationPending, papersNotKept];
}
