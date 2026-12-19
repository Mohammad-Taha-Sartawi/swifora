import 'package:flutter/material.dart';

import '../models/invoice_company.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';

/// The company's tax details at the top of an invoice: its name, «رقم
/// المشتغل المرخص: …» (the digits left to right) and its address. Each line
/// only when it is set; the invoice screens show this only when the server
/// sent some details.
class InvoiceCompanyHeader extends StatelessWidget {
  final InvoiceCompany company;

  const InvoiceCompanyHeader({super.key, required this.company});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodyMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    return Padding(
      key: const Key('invoiceCompanyHeader'),
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (company.name.isNotEmpty)
            Text(
              company.name,
              key: const Key('invoiceCompanyName'),
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          if (company.dealerNumber.isNotEmpty)
            Wrap(
              key: const Key('invoiceCompanyDealerNumber'),
              children: [
                Text(
                  '${AppLocalization.get(context, 'invoice_company_dealer_number')}: ',
                  style: muted,
                ),
                // Left to right inside Arabic text: the digits in order.
                Text(
                  company.dealerNumber,
                  key: const Key('invoiceCompanyDealerNumberValue'),
                  textDirection: TextDirection.ltr,
                  style: muted,
                ),
              ],
            ),
          if (company.address.isNotEmpty)
            Text(
              company.address,
              key: const Key('invoiceCompanyAddress'),
              style: muted,
            ),
        ],
      ),
    );
  }
}
