import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/order_form.dart';
import '../services/order_service.dart';
import '../widgets/ui/app_feedback.dart';

/// «عدّل طلبك» (the owner, 2026-12-20): the customer changes what a
/// drivers' order asks for, until the first price offer: its words, and per
/// type the shop, how many ride, or the goods' size and loading help. The
/// address and the pickup stay. Pops with the order as it is now.
class OrderEditScreen extends StatefulWidget {
  final String token;
  final Map<String, dynamic> order;

  /// For tests: the call that saves.
  final Future<Map<String, dynamic>> Function(
    String description,
    Map<String, Object?> form,
  )?
  save;

  const OrderEditScreen({
    super.key,
    required this.token,
    required this.order,
    this.save,
  });

  @override
  State<OrderEditScreen> createState() => _OrderEditScreenState();
}

class _OrderEditScreenState extends State<OrderEditScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _details;
  late final TextEditingController _shop;
  late String _type;
  int? _passengers;
  String? _vehicleKind;
  String? _goodsSize;
  bool _loadingHelp = false;
  bool _saving = false;

  /// An order from before the new form (no [details]): its words alone.
  late final bool _plain;

  @override
  void initState() {
    super.initState();
    final order = widget.order;
    _type = order['type']?.toString() ?? 'product';
    final details = order['details'];
    _plain = details is! String;
    _details = TextEditingController(
      text: _plain ? order['description']?.toString() ?? '' : details,
    );
    _shop = TextEditingController(text: order['shopName']?.toString() ?? '');
    _passengers = (order['passengers'] as num?)?.toInt();
    final vehicle = order['vehicleKind']?.toString();
    _vehicleKind = OrderForm.vehicleKinds.contains(vehicle) ? vehicle : null;
    final size = order['goodsSize']?.toString();
    _goodsSize = OrderForm.goodsSizes.contains(size) ? size : null;
    _loadingHelp = order['loadingHelp'] == true;
  }

  @override
  void dispose() {
    _details.dispose();
    _shop.dispose();
    super.dispose();
  }

  String _t(String key) => AppLocalization.get(context, key);

  String get _detailsLabel => _plain
      ? _t('order_description_label')
      : switch (_type) {
          'people' => _t('order_note'),
          'goods' => _t('order_goods_what'),
          _ => _t('order_what_to_bring'),
        };

  bool get _detailsRequired => _plain || _type != 'people';

  bool get _choiceMissing =>
      !_plain &&
      ((_type == 'people' && (_passengers == null || _vehicleKind == null)) ||
          (_type == 'goods' && _goodsSize == null));

  Future<void> _submit() async {
    if (_saving) return;
    final valid = _formKey.currentState?.validate() ?? false;
    if (!valid || _choiceMissing) {
      setState(() {});
      return;
    }
    final order = widget.order;
    final String description;
    final Map<String, Object?> form;
    if (_plain) {
      description = _details.text.trim();
      form = const {};
    } else {
      final answers = OrderForm(
        type: _type,
        details: _details.text.trim(),
        location: order['location']?.toString() ?? '',
        pickup: order['pickup']?.toString() ?? '',
        passengers: _type == 'people' ? _passengers : null,
        vehicleKind: _type == 'people' ? _vehicleKind : null,
        goodsSize: _type == 'goods' ? _goodsSize : null,
        loadingHelp: _type == 'goods' && _loadingHelp,
        shopName: _type == 'product' ? _shop.text.trim() : '',
      );
      description = answers.description;
      // The way stays: never sent.
      form = {...answers.fields}
        ..remove('pickup')
        ..remove('pickupPoint');
    }
    setState(() => _saving = true);
    try {
      final saved =
          await (widget.save?.call(description, form) ??
              OrderService().editOrderContent(
                widget.token,
                order['_id']?.toString() ?? order['id']?.toString() ?? '',
                description: description,
                form: form,
              ));
      if (!mounted) return;
      AppFeedback.success(context, _t('order_edit_saved'));
      Navigator.of(context).pop(saved);
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      AppFeedback.error(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  Widget _label(String text) => Padding(
    padding: const EdgeInsets.only(top: 16, bottom: 8),
    child: Text(
      text,
      style: Theme.of(
        context,
      ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
    ),
  );

  Widget _choices(
    String keyPrefix,
    List<(String, String)> options,
    String? value,
    ValueChanged<String> onChanged,
  ) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final (key, label) in options)
          ChoiceChip(
            key: Key('$keyPrefix:$key'),
            label: Text(label),
            selected: key == value,
            onSelected: (_) => onChanged(key),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final order = widget.order;
    final location = order['location']?.toString() ?? '';
    final pickup = order['pickup']?.toString() ?? '';
    return Scaffold(
      appBar: AppBar(title: Text(_t('order_edit_title'))),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Text(
                _t('order_edit_until_offer'),
                style: theme.textTheme.bodyMedium,
              ),
              if (_type == 'product' && !_plain) ...[
                _label(_t('order_shop')),
                TextFormField(
                  key: const Key('orderEditShop'),
                  controller: _shop,
                  maxLength: 100,
                  decoration: InputDecoration(hintText: _t('order_shop_hint')),
                ),
              ],
              if (_type == 'people' && !_plain) ...[
                _label(_t('order_passengers')),
                _choices(
                  'orderEditPassengers',
                  const [('1', '1'), ('2', '2'), ('3', '3'), ('4', '4+')],
                  _passengers?.toString(),
                  (value) => setState(() => _passengers = int.parse(value)),
                ),
                _label(_t('order_vehicle_kind')),
                _choices(
                  'orderEditVehicleKind',
                  [
                    ('public', _t('vehicle_kind_public')),
                    ('private', _t('vehicle_kind_private')),
                    ('any', _t('vehicle_kind_any')),
                  ],
                  _vehicleKind,
                  (value) => setState(() => _vehicleKind = value),
                ),
              ],
              _label(_detailsLabel),
              TextFormField(
                key: const Key('orderEditDetails'),
                controller: _details,
                minLines: 3,
                maxLines: 8,
                maxLength: OrderForm.maxDescription,
                validator: (value) =>
                    _detailsRequired && (value == null || value.trim().isEmpty)
                    ? _t('required')
                    : null,
              ),
              if (_type == 'goods' && !_plain) ...[
                _label(_t('order_goods_size')),
                _choices(
                  'orderEditGoodsSize',
                  [
                    ('small', _t('goods_size_small')),
                    ('medium', _t('goods_size_medium')),
                    ('large', _t('goods_size_large')),
                  ],
                  _goodsSize,
                  (value) => setState(() => _goodsSize = value),
                ),
                SwitchListTile(
                  key: const Key('orderEditLoadingHelp'),
                  contentPadding: EdgeInsets.zero,
                  title: Text(_t('order_loading_help')),
                  value: _loadingHelp,
                  onChanged: (value) => setState(() => _loadingHelp = value),
                ),
              ],
              if (_choiceMissing)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    _t('required'),
                    style: TextStyle(color: theme.colorScheme.error),
                  ),
                ),
              const SizedBox(height: 16),
              // Where it goes stays as it was sent.
              Card(
                margin: EdgeInsets.zero,
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (pickup.isNotEmpty)
                        Text(
                          _t('order_edit_from').replaceAll('{place}', pickup),
                        ),
                      if (location.isNotEmpty)
                        Text(
                          _t('order_edit_to').replaceAll('{place}', location),
                        ),
                      const SizedBox(height: 6),
                      Text(
                        _t('order_edit_address_stays'),
                        style: theme.textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 20),
              FilledButton.icon(
                key: const Key('orderEditSave'),
                onPressed: _saving ? null : _submit,
                icon: _saving
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.check),
                label: Text(_t('order_edit_save')),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
