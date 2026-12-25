/// The signed-in driver's vehicle: the one he chose once the team accepted its
/// papers (the owner, 2026-12-25), or as the team set it. '' until then, else
/// public_car, private_car, motorcycle, ebike or the old delivery.
///
/// The server decides which orders reach it: a public car all of them, a
/// private one rides only when the customer asked for a private car or
/// either, a motorcycle and an ebike product orders only. Kept here because the order screens do not carry
/// the account; set whenever a driver's profile is read (UserModel.fromJson).
class DriverVehicle {
  DriverVehicle._();

  static String type = '';

  /// A private car is warned before pricing a ride (people order).
  static bool warnsFor(Map<String, dynamic> order) =>
      type == 'private_car' && order['type'] == 'people';
}
