import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../bloc/offer/offer_bloc.dart';
import '../bloc/offer/offer_event.dart';
import '../bloc/offer/offer_state.dart';
import '../services/responsive.dart';
import '../services/socket_service.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/money_settings_service.dart';
import '../services/offer_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../bloc/app/app_bloc.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/ui/latin_digits_formatter.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';

class SubmitOfferScreen extends StatefulWidget {
  final String token, orderId;

  /// The order being priced, when the opening screen has it: its
  /// description, city/village and delivery location are shown on top.
  final Map<String, dynamic>? order;

  const SubmitOfferScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.order,
  });
  @override
  State<SubmitOfferScreen> createState() => _SubmitOfferScreenState();
}

class _SubmitOfferScreenState extends State<SubmitOfferScreen> {
  final _priceController = TextEditingController();
  final _timeController = TextEditingController();
  final _formKey = GlobalKey<FormState>();
  int _estimatedTime = 0;
  int _quickPrice = 0;
  int _cooldownSeconds = 0;
  Timer? _cooldownTimer;

  /// The order as shown: the customer may change what it asks for until
  /// the first offer (the owner, 2026-12-20); the change shows at once.
  Map<String, dynamic>? _order;
  StreamSubscription? _editSub;

  @override
  void initState() {
    super.initState();
    _order = widget.order;
    unawaited(MoneySettingsService().refreshPricing(widget.token));
    _editSub = SocketService.instance.onNewOrder.listen((data) {
      if (!mounted || data['edited'] != true) return;
      if (data['_id']?.toString() != widget.orderId) return;
      setState(() => _order = {...?_order, ...data});
      AppFeedback.info(
        context,
        AppLocalization.get(context, 'order_edited_by_customer'),
      );
    });
  }

  @override
  void dispose() {
    _editSub?.cancel();
    _cooldownTimer?.cancel();
    _priceController.dispose();
    _timeController.dispose();
    super.dispose();
  }

  void _startCooldown(int seconds) {
    _cooldownTimer?.cancel();
    setState(() => _cooldownSeconds = seconds);

    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }

      setState(() {
        _cooldownSeconds -= 1;

        if (_cooldownSeconds <= 0) {
          _cooldownSeconds = 0;
          timer.cancel();
        }
      });
    });
  }

  void _setTime(int minutes) {
    setState(() {
      _estimatedTime = minutes;
      _timeController.text = '$minutes';
    });
  }

  void _setPrice(int price) {
    setState(() {
      _quickPrice = price;
      _priceController.text = '$price';
    });
  }

  /// The order being priced, as its card reads (the owner, 2026-12-08):
  /// the way, what was asked for, and the goods price to collect.
  Widget _buildOrderSummary(BuildContext context, Map<String, dynamic> order) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      key: const Key('offerOrderSummary'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        border: Border.all(color: scheme.outlineVariant),
        borderRadius: BorderRadiusDirectional.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            AppLocalization.get(context, 'offer_order_summary'),
            style: TextStyle(
              fontWeight: FontWeight.bold,
              color: scheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 10),
          OrderCardHeader(order: order),
          const SizedBox(height: 12),
          OrderRoute(order: order, storeActions: true),
          const SizedBox(height: 10),
          OrderItemsBox(order: order),
          if (OrderCardParts.goodsPriceOf(order) != null) ...[
            const SizedBox(height: 10),
            GoodsPriceStrip(order: order, forDriver: true),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<OfferPricing>(
    valueListenable: MoneySettingsService.pricing,
    builder: (context, pricing, _) => _buildForm(context, pricing),
  );

  Widget _buildForm(BuildContext context, OfferPricing pricing) {
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;
    final dangerTone = appToneStyle(context, AppTone.danger);
    const times = [5, 10, 15, 20];
    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'submit_offer')),
          centerTitle: true,
        ),
        body: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: SingleChildScrollView(
                padding: EdgeInsets.symmetric(
                  horizontal: Responsive.paddingHorizontal(context),
                  vertical: Responsive.paddingVertical(context),
                ),
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_order != null) ...[
                        _buildOrderSummary(context, _order!),
                        const SizedBox(height: 16),
                      ],
                      if (_cooldownSeconds > 0) ...[
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 12,
                          ),
                          decoration: BoxDecoration(
                            color: dangerTone.background,
                            borderRadius: BorderRadiusDirectional.circular(
                              AppRadius.md,
                            ),
                            border: Border.all(color: dangerTone.border),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                Icons.timer_off_outlined,
                                color: dangerTone.foreground,
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      AppLocalization.get(
                                        context,
                                        'offer_cooldown_active',
                                      ),
                                      style: TextStyle(
                                        color: dangerTone.foreground,
                                        fontWeight: FontWeight.bold,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      AppLocalization.get(
                                        context,
                                        'cooldown_remaining',
                                      ).replaceAll('%d', '$_cooldownSeconds'),
                                      style: TextStyle(
                                        color: dangerTone.foreground,
                                        fontSize: 12,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 12),
                      ],
                      // ChoiceChip provides native selected semantics and a
                      // checkmark, so selection is not color-only.
                      Wrap(
                        spacing: AppSpacing.sm,
                        runSpacing: AppSpacing.sm,
                        children: pricing.quickPrices
                            .map(
                              (p) => ChoiceChip(
                                label: Text(moneyText(p)),
                                selected: _quickPrice == p,
                                onSelected: (_) => _setPrice(p),
                              ),
                            )
                            .toList(),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _priceController,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        inputFormatters: const [
                          LatinDigitsFormatter(allowDecimal: true),
                        ],
                        maxLength: 9,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: AppLocalization.get(
                            context,
                            'delivery_price',
                          ),
                          prefixIcon: const Icon(
                            Icons.monetization_on_outlined,
                          ),
                          helperText:
                              AppLocalization.get(
                                context,
                                'min_offer_price_hint',
                              ).replaceAll(
                                '{min}',
                                moneyNumber(pricing.minPrice),
                              ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        validator: (v) {
                          if (v == null || v.isEmpty) {
                            return AppLocalization.get(
                              context,
                              'price_required',
                            );
                          }
                          final p = Validators.parseAmount(v);
                          if (p == null ||
                              p <= 0 ||
                              p > OfferService.maxOfferPrice) {
                            return AppLocalization.get(
                              context,
                              'invalid_price',
                            );
                          }
                          if (p < pricing.minPrice) {
                            return AppLocalization.get(
                              context,
                              'price_below_minimum',
                            ).replaceAll(
                              '{min}',
                              moneyNumber(pricing.minPrice),
                            );
                          }
                          return null;
                        },
                      ),
                      const SizedBox(height: 20),
                      Text(
                        AppLocalization.get(context, 'delivery_time'),
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: scheme.onSurface,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: AppSpacing.sm,
                        runSpacing: AppSpacing.sm,
                        children: times
                            .map(
                              (t) => ChoiceChip(
                                label: Text(
                                  '$t ${AppLocalization.get(context, 'minutes_suffix')}',
                                ),
                                selected: _estimatedTime == t,
                                onSelected: (_) => _setTime(t),
                              ),
                            )
                            .toList(),
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _timeController,
                        keyboardType: TextInputType.number,
                        inputFormatters: const [LatinDigitsFormatter()],
                        maxLength: 4,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: AppLocalization.get(
                            context,
                            'custom_time',
                          ),
                          prefixIcon: const Icon(Icons.timer_outlined),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        onChanged: (v) {
                          final t = Validators.parseWholeNumber(v);
                          if (t != null) setState(() => _estimatedTime = t);
                        },
                        validator: (v) {
                          if (v == null || v.trim().isEmpty) {
                            return AppLocalization.get(
                              context,
                              'time_required',
                            );
                          }

                          final t = Validators.parseWholeNumber(v);

                          if (t == null ||
                              t <= 0 ||
                              t > OfferService.maxEstimatedMinutes) {
                            return AppLocalization.get(context, 'invalid_time');
                          }

                          return null;
                        },
                      ),
                      const SizedBox(height: 24),
                      BlocConsumer<OfferBloc, OfferState>(
                        listener: (context, state) {
                          if (state is OfferCooldown) {
                            _startCooldown(state.seconds);
                          }
                          if (state is OfferProviderBusy) {
                            AppFeedback.error(
                              context,
                              AppLocalization.get(
                                context,
                                'provider_busy_offer',
                              ),
                            );
                          }
                          if (state is OfferProviderUnavailable) {
                            AppFeedback.error(
                              context,
                              AppLocalization.get(
                                context,
                                'provider_unavailable_offer',
                              ),
                            );
                          }
                          if (state is OfferCommissionFrozen) {
                            AppFeedback.error(
                              context,
                              AppLocalization.get(
                                context,
                                'commission_frozen_offer',
                              ),
                            );
                          }
                          if (state is OfferAlreadySubmitted) {
                            AppFeedback.warning(
                              context,
                              AppLocalization.get(
                                context,
                                'offer_already_submitted',
                              ),
                            );
                            Navigator.pop(context, true);
                          }
                          if (state is OfferSuccess) {
                            AppFeedback.success(
                              context,
                              AppLocalization.get(context, 'offer_sent'),
                            );
                            Navigator.pop(context, true);
                          }
                          if (state is OfferError) {
                            AppFeedback.error(context, state.message);
                          }
                        },
                        builder: (context, state) {
                          final loading = state is OfferLoading;
                          return SizedBox(
                            width: double.infinity,
                            child: ElevatedButton(
                              onPressed: loading || _cooldownSeconds > 0
                                  ? null
                                  : _submit,
                              child: loading
                                  ? const AppButtonLoadingIndicator()
                                  : Text(
                                      AppLocalization.get(
                                        context,
                                        'send_offer',
                                      ),
                                      style: const TextStyle(
                                        fontSize: 16,
                                        fontWeight: FontWeight.bold,
                                      ),
                                    ),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _submit() {
    if (!_formKey.currentState!.validate()) return;
    final estimatedTime = Validators.parseWholeNumber(_timeController.text);
    final price = Validators.parseAmount(_priceController.text);
    if (estimatedTime == null || price == null) return;
    context.read<OfferBloc>().add(
      SubmitOfferEvent(
        token: widget.token,
        orderId: widget.orderId,
        price: price,
        estimatedTime: estimatedTime,
      ),
    );
  }
}
