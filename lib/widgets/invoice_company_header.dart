import 'package:flutter/material.dart';

import '../models/invoice_company.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';

/// The company's tax details at the top of an invoice: its name, «رقم
/// المشتغل المرخص: …» (the digits left to right), its phone and its address,
/// under the Swifora logo when the invoice shows it. Each line only when it
/// is set; the invoice screens show this only when the server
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
    // Left to right inside Arabic text: the digits in order.
    Widget number(String key, String label, String value) => Wrap(
      key: Key(key),
      children: [
        Text('${AppLocalization.get(context, label)}: ', style: muted),
        Text(
          value,
          key: Key('${key}Value'),
          textDirection: TextDirection.ltr,
          style: muted,
        ),
      ],
    );
    return Padding(
      key: const Key('invoiceCompanyHeader'),
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (company.showLogo)
            const Padding(
              key: Key('invoiceCompanyLogo'),
              padding: EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
              child: SwiforaMark(),
            ),
          if (company.name.isNotEmpty)
            Text(
              company.name,
              key: const Key('invoiceCompanyName'),
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          if (company.dealerNumber.isNotEmpty)
            number(
              'invoiceCompanyDealerNumber',
              'invoice_company_dealer_number',
              company.dealerNumber,
            ),
          if (company.phone.isNotEmpty)
            number(
              'invoiceCompanyPhone',
              'invoice_company_phone',
              company.phone,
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

/// The company's note at the bottom of an invoice.
class InvoiceCompanyNote extends StatelessWidget {
  final String note;

  const InvoiceCompanyNote({super.key, required this.note});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.md),
      child: Text(
        note,
        key: const Key('invoiceCompanyNote'),
        style: theme.textTheme.bodyMedium?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
          height: 1.5,
        ),
      ),
    );
  }
}
