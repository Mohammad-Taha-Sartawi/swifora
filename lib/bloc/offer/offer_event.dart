import 'package:equatable/equatable.dart';

abstract class OfferEvent extends Equatable {
  const OfferEvent();
  @override
  List<Object?> get props => [];
}

class SubmitOfferEvent extends OfferEvent {
  final String token, orderId;
  final double price;
  final int estimatedTime;
  const SubmitOfferEvent({
    required this.token,
    required this.orderId,
    required this.price,
    this.estimatedTime = 0,
  });
  @override
  List<Object?> get props => [token, orderId, price, estimatedTime];
}

class LoadOffersEvent extends OfferEvent {
  final String token, orderId;

  /// Asked by the app itself, not the user (resume, reconnect): never shows
  /// a loading sign, also when there is no list on screen yet.
  final bool silent;
  const LoadOffersEvent({
    required this.token,
    required this.orderId,
    this.silent = false,
  });
  @override
  List<Object?> get props => [token, orderId, silent];
}

class AcceptOfferEvent extends OfferEvent {
  final String token, offerId, orderId;

  /// The price on the customer's screen.
  final double? price;

  /// The insurance shown with it (OfferModel.insuranceFee).
  final double? insuranceFee;
  const AcceptOfferEvent({
    required this.token,
    required this.offerId,
    required this.orderId,
    this.price,
    this.insuranceFee,
  });
  @override
  List<Object?> get props => [token, offerId, orderId, price, insuranceFee];
}

class ResendOrderEvent extends OfferEvent {
  final String token, orderId;
  const ResendOrderEvent({required this.token, required this.orderId});
  @override
  List<Object?> get props => [token, orderId];
}

class CancelOrderEvent extends OfferEvent {
  final String token, orderId;
  final String? reason;
  const CancelOrderEvent({
    required this.token,
    required this.orderId,
    this.reason,
  });
  @override
  List<Object?> get props => [token, orderId, reason];
}
