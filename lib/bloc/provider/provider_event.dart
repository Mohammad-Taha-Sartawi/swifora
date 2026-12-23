import 'dart:async';

import 'package:equatable/equatable.dart';

/// The list the server just sent, or null when it could not be loaded: an
/// empty list and a failure are not the same thing.
typedef FreshOrders = Completer<List<Map<String, dynamic>>?>;

abstract class ProviderEvent extends Equatable {
  const ProviderEvent();
  @override
  List<Object?> get props => [];
}

class LoadProviderStats extends ProviderEvent {
  final String token;
  const LoadProviderStats({required this.token});
  @override
  List<Object?> get props => [token];
}

class LoadPendingOrders extends ProviderEvent {
  final String token;

  /// Told how this load ended, for a tap that waits for it.
  final FreshOrders? fresh;
  const LoadPendingOrders({required this.token, this.fresh});
  @override
  List<Object?> get props => [token];
}

class LoadOfferedOrders extends ProviderEvent {
  final String token;

  /// Told how this load ended, for a tap that waits for it.
  final FreshOrders? fresh;
  const LoadOfferedOrders({required this.token, this.fresh});
  @override
  List<Object?> get props => [token];
}
