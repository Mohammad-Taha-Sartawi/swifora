import 'package:equatable/equatable.dart';

abstract class OrderEvent extends Equatable {
  const OrderEvent();
  @override
  List<Object?> get props => [];
}

class CreateOrderEvent extends OrderEvent {
  final String token;
  final String type;
  final String description;
  final String phone;
  final String? area;
  final String? governorate;
  final String? location;

  /// An order from another governorate than the customer's own.
  final String? pickupGovernorate;

  /// The same for a retry of the same order (see OrderRequestId).
  final String? requestId;

  /// The exact delivery place on the map ({lat, lng}), when chosen.
  final Map<String, double>? dropoff;

  const CreateOrderEvent({
    required this.token,
    required this.type,
    required this.description,
    required this.phone,
    this.area,
    this.governorate,
    this.location,
    this.pickupGovernorate,
    this.requestId,
    this.dropoff,
  });

  @override
  List<Object?> get props => [
    token,
    type,
    description,
    phone,
    area,
    governorate,
    location,
    pickupGovernorate,
    requestId,
    dropoff,
  ];
}
