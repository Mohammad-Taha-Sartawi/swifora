import '../services/driver_vehicle.dart';

class UserModel {
  final String id;
  final String fullName;
  final String email;
  final String phone;
  final String role;
  final String area;
  final String governorate;
  final bool governorateLevel;
  final String publicId;
  final bool mustChangePassword;

  /// The blue "verified account" badge, granted by an admin.
  final bool accountVerified;

  /// The driver receives orders while in other governorates (GPS every 10
  /// minutes while the app runs).
  final bool crossGovernorateOptIn;

  /// Why the team forbids it for this driver; null while it may be used.
  final String? crossGovernorateForbidden;

  /// Signed up but has not opened the link in the confirmation email yet:
  /// the account may only browse until then.
  final bool emailVerificationPending;

  /// An account from before emails were confirmed that never confirmed its
  /// own: asked kindly, and may do everything (the server's
  /// services/oldAccountsEmail.js).
  final bool emailConfirmationSuggested;

  /// The owner's day from which such an account only browses until it
  /// confirms; null while there is none.
  final DateTime? emailConfirmationDeadline;

  /// The app's tour of its buttons was finished or skipped (shown once per
  /// account). Taken as seen when the server does not say (an older server).
  final bool appTourSeen;

  /// One of a «حساب عرض»'s three accounts (widgets/demo_switch_bar.dart).
  final bool demo;

  /// A driver's vehicle as the team set it ('' until set): a private car
  /// is warned before pricing a ride (services/driver_vehicle.dart).
  final String vehicleType;

  UserModel({
    required this.id,
    required this.fullName,
    required this.email,
    required this.phone,
    required this.role,
    required this.area,
    this.governorate = '',
    this.governorateLevel = false,
    required this.publicId,
    this.mustChangePassword = false,
    this.accountVerified = false,
    this.crossGovernorateOptIn = false,
    this.crossGovernorateForbidden,
    this.emailVerificationPending = false,
    this.emailConfirmationSuggested = false,
    this.emailConfirmationDeadline,
    this.appTourSeen = true,
    this.demo = false,
    this.vehicleType = '',
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    final vehicleType = json['vehicleType']?.toString() ?? '';
    if (json['role'] == 'provider') DriverVehicle.type = vehicleType;
    return UserModel(
      id: json['id'] ?? '',
      fullName: json['fullName'] ?? '',
      email: json['email'] ?? '',
      phone: json['phone'] ?? '',
      role: json['role'] ?? '',
      area: json['area'] ?? '',
      governorate: json['governorate'] ?? '',
      governorateLevel: json['governorateLevel'] == true,
      publicId: json['publicId'] ?? '',
      mustChangePassword: json['mustChangePassword'] == true,
      accountVerified: json['accountVerified'] == true,
      crossGovernorateOptIn: json['crossGovernorateOptIn'] == true,
      crossGovernorateForbidden: json['crossGovernorateForbidden']?.toString(),
      emailVerificationPending: json['emailVerificationPending'] == true,
      emailConfirmationSuggested: json['emailConfirmationSuggested'] == true,
      emailConfirmationDeadline: DateTime.tryParse(
        json['emailConfirmationDeadline']?.toString() ?? '',
      ),
      appTourSeen: json['appTourSeen'] != false,
      demo: json['demo'] == true,
      vehicleType: vehicleType,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'fullName': fullName,
    'email': email,
    'phone': phone,
    'role': role,
    'area': area,
    'governorate': governorate,
    'governorateLevel': governorateLevel,
    'publicId': publicId,
    'mustChangePassword': mustChangePassword,
    'accountVerified': accountVerified,
    'crossGovernorateOptIn': crossGovernorateOptIn,
    'crossGovernorateForbidden': ?crossGovernorateForbidden,
    'emailVerificationPending': emailVerificationPending,
    'emailConfirmationSuggested': emailConfirmationSuggested,
    'emailConfirmationDeadline': emailConfirmationDeadline?.toIso8601String(),
    'appTourSeen': appTourSeen,
    'vehicleType': vehicleType,
    'demo': demo,
  };
}
