import 'package:flutter/material.dart';

import '../screens/insurance_wallet_screen.dart';
import '../services/localization_service.dart';
import 'brand/swifora_brand.dart';
import 'ui/app_tone.dart';

/// «محفظة التأمين», last on every home (the owner, 2026-12-18: plain to see
/// for everyone, at the bottom of the main screen). A customer sees their
/// credit and debt; a driver or store what they collected for the platform.
class InsuranceWalletRow extends StatelessWidget {
  final String token;
  final bool customer;

  const InsuranceWalletRow({
    super.key,
    required this.token,
    required this.customer,
  });

  @override
  Widget build(BuildContext context) {
    return SwiforaActionRow(
      tapKey: const Key('homeInsuranceWallet'),
      icon: Icons.shield_outlined,
      tone: AppTone.primary,
      title: AppLocalization.get(context, 'insurance_wallet_title'),
      subtitle: AppLocalization.get(
        context,
        customer
            ? 'insurance_wallet_home_customer'
            : 'insurance_wallet_home_partner',
      ),
      onTap: () => Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) =>
              InsuranceWalletScreen(token: token, customer: customer),
        ),
      ),
    );
  }
}
