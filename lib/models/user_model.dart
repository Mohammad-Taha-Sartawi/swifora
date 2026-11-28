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

  /// What a driver delivers: 'product', 'people', 'goods' (empty for
  /// customers).
  final List<String> serviceTypes;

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
    this.serviceTypes = const [],
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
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
      serviceTypes: json['serviceTypes'] is List
          ? (json['serviceTypes'] as List).map((e) => e.toString()).toList()
          : const [],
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
    'serviceTypes': serviceTypes,
  };
}
