import 'package:flutter_bloc/flutter_bloc.dart';
import 'offer_event.dart';
import 'offer_state.dart';
import '../../services/offer_service.dart';
import '../../services/error_text.dart';
import '../../models/offer_model.dart';

class OfferBloc extends Bloc<OfferEvent, OfferState> {
  final OfferService _s = OfferService();

  // The last list shown, kept for an action whose reload fails.
  String? _lastOrderId;
  List<OfferModel> _lastOffers = const [];
  int _round = 0;

  OfferBloc() : super(OfferInitial()) {
    // One event at a time, in order. A reload started by a new offer or an
    // expiry timer used to finish in the middle of an accept or a cancel:
    // the accept button came back mid-accept and "order cancelled" showed
    // before the cancel was done.
    on<OfferEvent>((e, emit) async {
      if (e is SubmitOfferEvent) {
        await _onSubmit(e, emit);
      } else if (e is LoadOffersEvent) {
        await _onLoad(e, emit);
      } else if (e is AcceptOfferEvent) {
        await _onAccept(e, emit);
      } else if (e is ResendOrderEvent) {
        await _onResendOrder(e, emit);
      } else if (e is CancelOrderEvent) {
        await _onCancelOrder(e, emit);
      }
    }, transformer: (events, mapper) => events.asyncExpand(mapper));
  }

  void _emitOffers(
    Emitter<OfferState> emit,
    String orderId,
    List<OfferModel> offers, {
    OfferAction? after,
  }) {
    _lastOrderId = orderId;
    _lastOffers = offers;
    emit(OffersLoaded(offers: offers, after: after, round: ++_round));
  }

  /// Reloads the list after [action] succeeded. When only the reload fails,
  /// the action is still reported as done, with the last list shown.
  Future<void> _reloadAfter(
    OfferAction action,
    String token,
    String orderId,
    Emitter<OfferState> emit,
  ) async {
    try {
      final offers = await _s.getOffers(token, orderId);
      _emitOffers(emit, orderId, offers, after: action);
    } catch (_) {
      emit(
        OffersLoaded(
          offers: _lastOrderId == orderId ? _lastOffers : const [],
          after: action,
          reloadFailed: true,
          round: ++_round,
        ),
      );
    }
  }

  Future<void> _onSubmit(SubmitOfferEvent e, Emitter<OfferState> emit) async {
    emit(OfferLoading());
    try {
      await _s.submitOffer(e.token, e.orderId, e.price, e.estimatedTime);
      emit(OfferSuccess());
    } on OfferSubmitException catch (ex) {
      if (ex.code == 'OFFER_NOT_AVAILABLE') {
        emit(OfferAlreadySubmitted());
        return;
      }
      if (ex.code == 'PROVIDER_BUSY') {
        emit(OfferProviderBusy());
        return;
      }
      if (ex.code == 'PROVIDER_UNAVAILABLE') {
        emit(OfferProviderUnavailable());
        return;
      }
      if (ex.code == 'COMMISSION_FROZEN') {
        emit(OfferCommissionFrozen());
        return;
      }
      if (ex.code == 'OFFER_COOLDOWN') {
        emit(OfferCooldown(seconds: ex.retryAfterSeconds ?? 60));
        return;
      }
      emit(OfferError(message: ex.message));
    } catch (ex) {
      emit(OfferError(message: ErrorText.of(ex)));
    }
  }

  /// A list already on screen stays there while it is loaded again, and
  /// also when that fails (marked [OffersLoaded.stale]).
  Future<void> _onLoad(LoadOffersEvent e, Emitter<OfferState> emit) async {
    final shown = state is OffersLoaded && _lastOrderId == e.orderId;
    if (!shown && !e.silent) emit(OfferLoading());
    try {
      final o = await _s.getOffers(e.token, e.orderId);
      _emitOffers(emit, e.orderId, o);
    } catch (ex) {
      emit(
        shown
            ? OffersLoaded(offers: _lastOffers, stale: true, round: ++_round)
            : OfferError(message: ErrorText.of(ex)),
      );
    }
  }

  Future<void> _onAccept(AcceptOfferEvent e, Emitter<OfferState> emit) async {
    emit(OfferLoading());
    final Map<String, dynamic> result;
    try {
      result = await _s.acceptOffer(
        e.token,
        e.offerId,
        seenPrice: e.price,
        seenInsuranceFee: e.insuranceFee,
      );
    } catch (ex) {
      emit(OfferError(message: ErrorText.of(ex), action: OfferAction.accept));
      return;
    }
    if (result['conflict'] == true) {
      emit(
        OfferConflict(
          message: ErrorText.forResponse(409, result),
          orderId: e.orderId,
          code: result['code']?.toString() ?? '',
        ),
      );
      return;
    }
    await _reloadAfter(OfferAction.accept, e.token, e.orderId, emit);
  }

  Future<void> _onResendOrder(
    ResendOrderEvent e,
    Emitter<OfferState> emit,
  ) async {
    emit(OfferLoading());
    try {
      await _s.resendOrder(e.token, e.orderId);
    } catch (ex) {
      emit(OfferError(message: ErrorText.of(ex), action: OfferAction.resend));
      return;
    }
    await _reloadAfter(OfferAction.resend, e.token, e.orderId, emit);
  }

  Future<void> _onCancelOrder(
    CancelOrderEvent e,
    Emitter<OfferState> emit,
  ) async {
    emit(OfferLoading());
    try {
      await _s.cancelOrder(e.token, e.orderId, reason: e.reason);
    } catch (ex) {
      emit(OfferError(message: ErrorText.of(ex), action: OfferAction.cancel));
      return;
    }
    await _reloadAfter(OfferAction.cancel, e.token, e.orderId, emit);
  }
}
