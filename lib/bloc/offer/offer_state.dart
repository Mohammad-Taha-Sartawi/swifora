import 'package:equatable/equatable.dart';
import '../../models/offer_model.dart';

abstract class OfferState extends Equatable {
  @override
  List<Object?> get props => [];
}

class OfferInitial extends OfferState {}

class OfferLoading extends OfferState {}

class OfferSuccess extends OfferState {}

class OfferAlreadySubmitted extends OfferState {}

class OfferProviderBusy extends OfferState {}

class OfferProviderUnavailable extends OfferState {}

/// The service is frozen for unpaid platform commission.
class OfferCommissionFrozen extends OfferState {}

class OfferCooldown extends OfferState {
  final int seconds;
  OfferCooldown({required this.seconds});
  @override
  List<Object?> get props => [seconds];
}

/// A customer action on an order's offers.
enum OfferAction { accept, resend, cancel }

class OffersLoaded extends OfferState {
  final List<OfferModel> offers;

  /// Set when this list follows an [OfferAction] that succeeded; null for a
  /// plain reload. The screen reacts to the action only through this, never
  /// to a reload that happened to finish while the action was running.
  final OfferAction? after;

  /// The action succeeded but the fresh list could not be loaded: [offers]
  /// is the last list shown, and the screen should try again.
  final bool reloadFailed;

  /// A plain reload failed: [offers] is the last list, kept on screen.
  final bool stale;

  /// Which load this is: the same list loaded again is a new state, so
  /// whoever waits for the reload (pull to refresh) hears it ended.
  final int round;

  OffersLoaded({
    required this.offers,
    this.after,
    this.reloadFailed = false,
    this.stale = false,
    this.round = 0,
  });
  @override
  List<Object?> get props => [offers, after, reloadFailed, stale, round];
}

class OfferError extends OfferState {
  final String message;

  /// The action that failed; null when only loading the list failed.
  final OfferAction? action;

  OfferError({required this.message, this.action});
  @override
  List<Object?> get props => [message, action];
}

class OfferConflict extends OfferState {
  final String message;
  final String orderId;
  final String code;
  OfferConflict({required this.message, required this.orderId, this.code = ''});
  @override
  List<Object?> get props => [message, orderId, code];
}
