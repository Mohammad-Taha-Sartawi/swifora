import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../screens/store_order_screen.dart' show StoreOrderCountdown;
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

/// "تعديل السعر" for a store's goods price and a driver's delivery price
/// (the owner, 2026-12-08): the dialog, the box while the customer has not
/// answered, and the old and new price side by side for the customer.

/// The price as typed (Arabic digits and a comma too), between [min] and
/// [max], to two decimals; null otherwise.
double? parsePriceInput(String value, {double min = 0, required double max}) {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  final western = value.trim().split('').map((ch) {
    final index = arabic.indexOf(ch);
    if (index >= 0) return '$index';
    if (ch == '٫' || ch == ',') return '.';
    return ch;
  }).join();
  final price = double.tryParse(western);
  if (price == null || price <= 0 || price < min || price > max) return null;
  return (price * 100).round() / 100;
}

/// The price now, the new one and what changed. [infoKey] says what
/// happens next (it replaces the price, or waits for the customer's yes),
/// for [infoTime] when it names how long.
Future<({double price, String note})?> showPriceChangeDialog(
  BuildContext context, {
  required double? current,
  required double max,
  double min = 0,
  required String infoKey,
  String infoTime = '',
  required String sendKey,
  String invalidKey = 'store_order_price_invalid',
}) => showDialog<({double price, String note})>(
  context: context,
  builder: (_) => _PriceChangeDialog(
    current: current,
    min: min,
    max: max,
    infoKey: infoKey,
    infoTime: infoTime,
    sendKey: sendKey,
    invalidKey: invalidKey,
  ),
);

class _PriceChangeDialog extends StatefulWidget {
  final double? current;
  final double min;
  final double max;
  final String infoKey;
  final String infoTime;
  final String sendKey;
  final String invalidKey;

  const _PriceChangeDialog({
    required this.current,
    required this.min,
    required this.max,
    required this.infoKey,
    required this.infoTime,
    required this.sendKey,
    required this.invalidKey,
  });

  @override
  State<_PriceChangeDialog> createState() => _PriceChangeDialogState();
}

class _PriceChangeDialogState extends State<_PriceChangeDialog> {
  final _formKey = GlobalKey<FormState>();
  final _price = TextEditingController();
  final _note = TextEditingController();

  /// The server's limit on what changed (services/orderPriceChange.js).
  static const _maxNote = 200;

  @override
  void dispose() {
    _price.dispose();
    _note.dispose();
    super.dispose();
  }

  double? _parse(String value) =>
      parsePriceInput(value, min: widget.min, max: widget.max);

  String? _validate(String? value) {
    final price = _parse(value ?? '');
    if (price == null) {
      return AppLocalization.get(
        context,
        widget.invalidKey,
      ).replaceAll('{min}', moneyNumber(widget.min));
    }
    if (price == widget.current) {
      return AppLocalization.get(context, 'store_price_change_same');
    }
    return null;
  }

  void _submit() {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    Navigator.pop(context, (
      price: _parse(_price.text)!,
      note: _note.text.trim(),
    ));
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final theme = Theme.of(context);
    final current = widget.current;
    return AlertDialog(
      title: Text(t('price_change_title')),
      content: Form(
        key: _formKey,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (current != null)
                Text(
                  '${t('store_price_change_current')}: '
                  '${moneyText(current)}',
                  key: const Key('priceChangeCurrent'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              const SizedBox(height: AppSpacing.sm),
              TextFormField(
                key: const Key('priceChangeField'),
                controller: _price,
                autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩.,٫]')),
                ],
                decoration: InputDecoration(
                  labelText: t('store_price_change_new'),
                  suffixText: '₪',
                  errorMaxLines: 2,
                ),
                validator: _validate,
              ),
              const SizedBox(height: AppSpacing.sm),
              TextField(
                key: const Key('priceChangeNote'),
                controller: _note,
                maxLength: _maxNote,
                maxLines: 2,
                decoration: InputDecoration(
                  labelText: t('store_price_change_note'),
                  hintText: t('price_change_note_hint'),
                ),
              ),
              Text(
                t(widget.infoKey).replaceAll('{time}', widget.infoTime),
                style: theme.textTheme.bodySmall,
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('priceChangeSend'),
          onPressed: _submit,
          child: Text(t(widget.sendKey)),
        ),
      ],
    );
  }
}

/// A new price waiting for the customer: the next step waits too.
class PendingPriceBox extends StatelessWidget {
  final double price;
  final DateTime? expiresAt;

  /// What waits meanwhile ("جاهز للتسليم", "بدء التوصيل").
  final String bodyKey;

  const PendingPriceBox({
    super.key,
    required this.price,
    required this.expiresAt,
    required this.bodyKey,
  });

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.warning);
    final expiresAt = this.expiresAt;
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.hourglass_top_outlined, color: tone.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  '${AppLocalization.get(context, 'store_price_change_waiting')}'
                  ' ${moneyText(price)}',
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: tone.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(AppLocalization.get(context, bodyKey)),
          if (expiresAt != null) ...[
            const SizedBox(height: AppSpacing.xs),
            StoreOrderCountdown(
              answerBy: expiresAt,
              labelKey: 'store_answer_left_customer',
              timeUpKey: 'store_price_change_time_up',
            ),
          ],
        ],
      ),
    );
  }
}

/// The price agreed and the new one side by side, what changed and how
/// long the customer has to answer.
class PriceChangeCompare extends StatelessWidget {
  final double? previous;
  final double price;
  final String note;
  final DateTime? expiresAt;

  /// What a refusal keeps.
  final String bodyKey;

  const PriceChangeCompare({
    super.key,
    required this.previous,
    required this.price,
    this.note = '',
    this.expiresAt,
    this.bodyKey = 'store_price_change_ask_body',
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final warning = appToneStyle(context, AppTone.warning);
    Widget column(String label, double? value, {bool isNew = false}) =>
        Expanded(
          child: Column(
            children: [
              Text(label, style: theme.textTheme.bodySmall),
              const SizedBox(height: AppSpacing.xxs),
              Text(
                value == null ? '—' : moneyText(value),
                style: theme.textTheme.titleLarge?.copyWith(
                  fontWeight: FontWeight.w800,
                  color: isNew ? warning.foreground : null,
                  decoration: isNew ? null : TextDecoration.lineThrough,
                ),
              ),
            ],
          ),
        );
    final expiresAt = this.expiresAt;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            column(t('store_price_change_old'), previous),
            Icon(
              Directionality.of(context) == TextDirection.rtl
                  ? Icons.arrow_back
                  : Icons.arrow_forward,
              color: warning.foreground,
            ),
            column(t('store_price_change_new'), price, isNew: true),
          ],
        ),
        if (note.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.sm),
          Text(
            '${t('store_price_change_why')}: $note',
            key: const Key('priceChangeWhy'),
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        ],
        const SizedBox(height: AppSpacing.sm),
        Text(t(bodyKey), style: theme.textTheme.bodySmall),
        if (expiresAt != null) ...[
          const SizedBox(height: AppSpacing.xs),
          StoreOrderCountdown(
            answerBy: expiresAt,
            labelKey: 'store_answer_left_you',
            timeUpKey: 'store_price_change_time_up',
          ),
        ],
      ],
    );
  }
}
