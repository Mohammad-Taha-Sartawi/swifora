import 'package:flutter/material.dart';

import '../screens/insurance_wallet_screen.dart';
import '../services/localization_service.dart';
import 'brand/swifora_brand.dart';
import 'ui/app_tone.dart';

/// The wallet of a driver or a store.
void openInsuranceWallet(BuildContext context, String token) =>
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => InsuranceWalletScreen(token: token, customer: false),
      ),
    );

/// «محفظة التأمين», last on the driver's earnings and the store's home (the
/// owner, 2026-12-18): what they collected for the platform, and got back.
class InsuranceWalletRow extends StatelessWidget {
  final String token;

  const InsuranceWalletRow({super.key, required this.token});

  @override
  Widget build(BuildContext context) {
    return SwiforaActionRow(
      tapKey: const Key('homeInsuranceWallet'),
      icon: Icons.shield_outlined,
      tone: AppTone.primary,
      title: AppLocalization.get(context, 'insurance_wallet_title'),
      subtitle: AppLocalization.get(context, 'insurance_wallet_home_partner'),
      onTap: () => openInsuranceWallet(context, token),
    );
  }
}
