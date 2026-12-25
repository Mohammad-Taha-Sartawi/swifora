import 'package:equatable/equatable.dart';

import '../../models/user_model.dart';
import '../../services/vehicle_papers.dart';

abstract class AuthEvent extends Equatable {
  const AuthEvent();

  @override
  List<Object?> get props => [];
}

class CheckAuthEvent extends AuthEvent {}

class LoginEvent extends AuthEvent {
  final String email;
  final String password;
  final String role;

  const LoginEvent({
    required this.email,
    required this.password,
    required this.role,
  });

  @override
  List<Object?> get props => [email, password, role];
}

class RegisterEvent extends AuthEvent {
  final String fullName;
  final String email;
  final String phone;
  final String password;
  final String role;
  final String area;
  final String governorate;
  final bool privacyPolicy;

  /// A driver's commission plan: per_order or subscription.
  final String commissionPlan;

  /// The code of the rep who brought him, or ''.
  final String repCode;

  /// A driver's vehicle and its papers, and how much of them went out.
  final VehiclePapers? papers;
  final void Function(double)? onProgress;

  const RegisterEvent({
    required this.fullName,
    required this.email,
    required this.phone,
    required this.password,
    required this.role,
    required this.area,
    required this.governorate,
    this.privacyPolicy = true,
    this.commissionPlan = '',
    this.repCode = '',
    this.papers,
    this.onProgress,
  });

  // Provider document bytes are intentionally omitted
  // from Equatable props to avoid accidental diagnostic
  // serialization or expensive byte-array equality.
  @override
  List<Object?> get props => [
    fullName,
    email,
    phone,
    password,
    role,
    area,
    governorate,
    privacyPolicy,
    commissionPlan,
    repCode,
  ];
}

class ToggleAuthModeEvent extends AuthEvent {
  final bool isLogin;

  const ToggleAuthModeEvent({required this.isLogin});

  @override
  List<Object?> get props => [isLogin];
}

class LogoutEvent extends AuthEvent {}

/// A sign-in reply obtained outside the email form (Sign in with Google):
/// `token`/`user` signs in; `pending` shows the "under review" state.
class AuthResponseReceivedEvent extends AuthEvent {
  final Map<String, dynamic> data;

  const AuthResponseReceivedEvent(this.data);

  @override
  List<Object?> get props => [data];
}

class SessionUpdatedEvent extends AuthEvent {
  final UserModel user;
  final String token;

  const SessionUpdatedEvent({required this.user, required this.token});

  @override
  List<Object?> get props => [user, token];
}
