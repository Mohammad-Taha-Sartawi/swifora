import 'package:flutter/material.dart';

import 'ui/app_tone.dart';

/// Up to 3 orders of one store with one driver (the owner, 2026-12-20).
///
/// What goes on a bag so the driver hands each order to its customer: the
/// last 4 characters of the delivery order's id and the customer's first
/// name, the same on the store's card and on the driver's order.
String storeBagLabel(String deliveryOrderId, String customerName) {
  final id = deliveryOrderId.trim();
  final short = id.length > 4 ? id.substring(id.length - 4) : id;
  final first = customerName.trim().split(RegExp(r'\s+')).first;
  return '#${short.toUpperCase()}${first.isEmpty ? '' : ' $first'}';
}

/// A short tinted note about the orders of one store: on the driver's
/// home, the new orders list, the customer's offer and the store's card.
class StoreBatchNote extends StatelessWidget {
  const StoreBatchNote({
    super.key,
    required this.text,
    this.icon = Icons.inventory_2_outlined,
    this.tone = AppTone.info,
    this.action,
  });

  final String text;
  final IconData icon;
  final AppTone tone;

  /// A button under the text (the driver's «شوف طلبات المتجر»).
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(context, tone);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: style.background,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: style.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 20, color: style.foreground),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  text,
                  style: TextStyle(
                    color: style.foreground,
                    fontSize: 14,
                    height: 1.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          if (action != null) ...[const SizedBox(height: 8), action!],
        ],
      ),
    );
  }
}
