/// The signed-in driver's vehicle, as the team set it in the dashboard (the
/// owner, 2026-12-21): '' until set, else ebike, motorcycle, private_car,
/// public_car or delivery. Kept here because the order screens do not carry
/// the account; set whenever a driver's profile is read (UserModel.fromJson).
class DriverVehicle {
  DriverVehicle._();

  static String type = '';

  /// A private car is warned before pricing a ride (people order).
  static bool warnsFor(Map<String, dynamic> order) =>
      type == 'private_car' && order['type'] == 'people';
}
