import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../bloc/offer/offer_bloc.dart';
import '../bloc/offer/offer_event.dart';
import '../bloc/offer/offer_state.dart';
import '../services/responsive.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/offer_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../bloc/app/app_bloc.dart';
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

  @override
  void dispose() {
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

  Widget _buildOrderSummary(BuildContext context, Map<String, dynamic> order) {
    final scheme = Theme.of(context).colorScheme;
    final description = (order['description'] ?? '').toString().trim();
    final area = LocationCatalog.localize(
      context,
      (order['area'] ?? '').toString(),
    ).trim();
    final location = (order['location'] ?? '').toString().trim();
    Widget line(IconData icon, String label, String value, Key key) => Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 18, color: scheme.onSurfaceVariant),
          const SizedBox(width: 8),
          Expanded(
            child: Text.rich(
              key: key,
              TextSpan(
                children: [
                  TextSpan(
                    text: '$label: ',
                    style: TextStyle(color: scheme.onSurfaceVariant),
                  ),
                  TextSpan(
                    text: value,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
    return Container(
      key: const Key('offerOrderSummary'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            AppLocalization.get(context, 'offer_order_summary'),
            style: const TextStyle(fontWeight: FontWeight.bold),
          ),
          if (description.isNotEmpty)
            line(
              Icons.notes_rounded,
              AppLocalization.get(context, 'description'),
              description,
              const Key('offerSummaryDescription'),
            ),
          if (area.isNotEmpty)
            line(
              Icons.location_on_outlined,
              AppLocalization.get(context, 'area_region'),
              area,
              const Key('offerSummaryArea'),
            ),
          if (location.isNotEmpty)
            line(
              Icons.place_outlined,
              AppLocalization.get(context, 'delivery_location_label'),
              location,
              const Key('offerSummaryLocation'),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;
    final dangerTone = appToneStyle(context, AppTone.danger);
    final accentTone = appToneStyle(context, AppTone.accent);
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
                      if (widget.order != null) ...[
                        _buildOrderSummary(context, widget.order!),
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
                        children: OfferService.quickPrices
                            .map(
                              (p) => ChoiceChip(
                                label: Text('$p ILS'),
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
                                '${OfferService.minOfferPrice}',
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
                          if (p < OfferService.minOfferPrice) {
                            return AppLocalization.get(
                              context,
                              'price_below_minimum',
                            ).replaceAll(
                              '{min}',
                              '${OfferService.minOfferPrice}',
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
                              style: ElevatedButton.styleFrom(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 16,
                                ),
                                backgroundColor: accentTone.solid,
                                foregroundColor: accentTone.onSolid,
                                shape: RoundedRectangleBorder(
                                  borderRadius:
                                      BorderRadiusDirectional.circular(
                                        AppRadius.md,
                                      ),
                                ),
                              ),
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
