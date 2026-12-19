import 'package:equatable/equatable.dart';
import '../../models/order_model.dart';
import '../../services/insurance_service.dart';
import 'order_event.dart';

abstract class OrderState extends Equatable {
  @override
  List<Object?> get props => [];
}

class OrderInitial extends OrderState {}

class OrderLoading extends OrderState {}

class OrderSuccess extends OrderState {
  final OrderModel order;

  OrderSuccess({required this.order});
  @override
  List<Object?> get props => [order];
}

/// The customer owes an insurance debt: the screen asks for the part to
/// pay with this order and sends [event] again with it.
class OrderInsuranceDebt extends OrderState {
  final InsuranceDebtRequired debt;
  final CreateOrderEvent event;

  OrderInsuranceDebt({required this.debt, required this.event});
  @override
  List<Object?> get props => [debt.message, event];
}

class OrderError extends OrderState {
  final String message;
  OrderError({required this.message});
  @override
  List<Object?> get props => [message];
}