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

  /// The part of an insurance debt the customer agreed to pay with this
  /// order (widgets/insurance_debt_dialog.dart), when they owe one.
  final double? insuranceDebtPayment;

  /// The new form's answers for the order's type (services/order_form.dart).
  final Map<String, Object?> form;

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
    this.insuranceDebtPayment,
    this.form = const {},
  });

  /// The same order, with the part of an insurance debt paid with it.
  CreateOrderEvent withDebtPayment(double payment) => CreateOrderEvent(
    token: token,
    type: type,
    description: description,
    phone: phone,
    area: area,
    governorate: governorate,
    location: location,
    pickupGovernorate: pickupGovernorate,
    requestId: requestId,
    dropoff: dropoff,
    insuranceDebtPayment: payment,
    form: form,
  );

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
    insuranceDebtPayment,
    form,
  ];
}
