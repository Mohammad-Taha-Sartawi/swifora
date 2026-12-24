import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';
import 'offer_service.dart';

/// The lowest delivery price and the quick price buttons, as the owner set
/// them in the dashboard (the owner, 2026-12-24).
class OfferPricing {
  final int minPrice;
  final List<int> quickPrices;

  const OfferPricing({required this.minPrice, required this.quickPrices});

  /// What the app knows by itself, until the server answers.
  static const standard = OfferPricing(
    minPrice: OfferService.minOfferPrice,
    quickPrices: OfferService.quickPrices,
  );

  /// The server's answer, or null when it is not one.
  static OfferPricing? tryParse(Object? data) {
    if (data is! Map) return null;
    final min = data['minPrice'];
    final quick = data['quickPrices'];
    if (min is! num || min <= 0 || quick is! List) return null;
    return OfferPricing(
      minPrice: min.toInt(),
      quickPrices: [
        for (final price in quick)
          if (price is num && price >= min) price.toInt(),
      ],
    );
  }
}

/// How to pay the platform, as the owner set it (the owner, 2026-12-24).
/// Anything not set is empty; the app then keeps its own WhatsApp number.
class PaymentContact {
  final String whatsapp;
  final String bankName;
  final String bankHolder;
  final String bankAccount;
  final String walletName;
  final String walletNumber;

  const PaymentContact({
    this.whatsapp = '',
    this.bankName = '',
    this.bankHolder = '',
    this.bankAccount = '',
    this.walletName = '',
    this.walletNumber = '',
  });

  bool get hasBank => bankAccount.isNotEmpty;
  bool get hasWallet => walletNumber.isNotEmpty;

  static PaymentContact? tryParse(Object? data) {
    if (data is! Map) return null;
    String read(Object? part, String key) =>
        part is Map && part[key] is String ? (part[key] as String).trim() : '';
    final bank = data['bank'];
    final wallet = data['wallet'];
    return PaymentContact(
      whatsapp: read(data, 'whatsapp'),
      bankName: read(bank, 'name'),
      bankHolder: read(bank, 'holder'),
      bankAccount: read(bank, 'account'),
      walletName: read(wallet, 'name'),
      walletNumber: read(wallet, 'number'),
    );
  }
}

/// The owner's money settings, read with the session of a driver or a store
/// (the server's routes/moneySettings.js). A server from before them, or one
/// that cannot be reached, changes nothing.
class MoneySettingsService {
  /// The prices last read, for every screen where the driver writes one. The
  /// server is the judge: it refuses a price under its own minimum.
  static final ValueNotifier<OfferPricing> pricing = ValueNotifier(
    OfferPricing.standard,
  );

  late final Dio _dio = MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 15),
  );

  Future<Object?> _read(String token, String path) async {
    if (token.isEmpty) return null;
    try {
      final reply = await _dio.get<Object?>(
        '/money-settings/$path',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return reply.data;
    } on DioException {
      return null;
    }
  }

  Future<void> refreshPricing(String token) async {
    final read = OfferPricing.tryParse(await _read(token, 'offer-pricing'));
    if (read != null) pricing.value = read;
  }

  Future<PaymentContact?> paymentContact(String token) async =>
      PaymentContact.tryParse(await _read(token, 'payment-contact'));
}
