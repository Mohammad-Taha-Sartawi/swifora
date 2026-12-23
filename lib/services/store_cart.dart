import 'package:flutter/foundation.dart';

import 'store_catalog_service.dart';
import 'store_weight.dart';

/// A cart kept on the phone: its lines and its note for the store.
typedef SavedStoreCart = ({List<StoreCartEntry> lines, String note});

/// What the store's list changed in a cart: how many lines were taken out,
/// and the names of the items whose price is another one now.
typedef StoreCartChanges = ({int removed, List<String> repriced});

/// One line of the customer's cart: an item, its chosen options, how many
/// (or how many kilos, in quarters, for an item sold by weight), and a note
/// for the store.
class StoreCartEntry {
  final StoreCatalogItem item;
  final List<StoreItemOption> options;
  final double quantity;
  final String note;

  /// «بمبلغ» (the owner, 2026-12-19): the shekels a weight is ordered for
  /// («بدي بـ20»), the line's total; null for a weight or pieces.
  final double? amount;

  const StoreCartEntry({
    required this.item,
    this.options = const [],
    this.quantity = 1,
    this.note = '',
    this.amount,
  });

  bool get byAmount => amount != null;

  /// The item with its options, for one.
  double get unitPrice => _money(
    item.price + options.fold<double>(0, (sum, option) => sum + option.price),
  );

  double get lineTotal => amount ?? _money(unitPrice * quantity);

  /// Kilos: those ordered, or about what [amount] buys (to the gram).
  double get kilos =>
      byAmount ? storeAmountKilos(amount!, unitPrice) : quantity;

  /// The same item with the same options and note: one line.
  bool sameAs(StoreCartEntry other) =>
      item.id == other.item.id &&
      note == other.note &&
      byAmount == other.byAmount &&
      listEquals(
        options.map((option) => option.id).toList()..sort(),
        other.options.map((option) => option.id).toList()..sort(),
      );

  /// No choices and no note: the line «أضف» on the list adds to.
  bool get plain => options.isEmpty && note.isEmpty;

  StoreCartEntry copyWith({
    StoreCatalogItem? item,
    List<StoreItemOption>? options,
    double? quantity,
    double? amount,
  }) => StoreCartEntry(
    item: item ?? this.item,
    options: options ?? this.options,
    quantity: quantity ?? this.quantity,
    note: note,
    amount: amount ?? this.amount,
  );

  /// As the server takes it (POST /api/store-orders, items).
  Map<String, dynamic> toJson() => {
    'itemId': item.id,
    // For an amount: the shekels; the server works out the weight.
    if (byAmount)
      'amount': amount
    // Whole pieces go as whole numbers; kilos as 0.25, 1.5…
    else
      'quantity': item.byWeight ? quantity : quantity.round(),
    'optionIds': [for (final option in options) option.id],
    if (note.isNotEmpty) 'note': note,
  };
}

/// A line as it is kept on the phone: what was chosen, and enough of the
/// item to show it before the store's list is read.
Map<String, dynamic> _encodeLine(StoreCartEntry line) => {
  'item': {
    'id': line.item.id,
    'name': line.item.name,
    'price': line.item.price,
    'unit': line.item.unit,
    'sellBy': line.item.byWeight ? 'weight' : 'piece',
  },
  'options': [
    for (final option in line.options) {'id': option.id, ...option.toJson()},
  ],
  'quantity': line.quantity,
  if (line.byAmount) 'amount': line.amount,
  if (line.note.isNotEmpty) 'note': line.note,
};

StoreCartEntry? _decodeLine(Object? json) {
  if (json is! Map || json['item'] is! Map) return null;
  final item = StoreCatalogItem.fromCustomerJson({
    ...json['item'] as Map,
    'available': true,
  });
  final quantity = json['quantity'];
  final amount = json['amount'];
  if (item.id.isEmpty || quantity is! num || quantity <= 0) return null;
  if (amount != null && (amount is! num || amount <= 0)) return null;
  return StoreCartEntry(
    item: item,
    options: [
      for (final option
          in json['options'] is List ? json['options'] as List : const [])
        if (option is Map) StoreItemOption.fromJson(option),
    ],
    quantity: StoreCart.fit(item, quantity.toDouble()),
    note: json['note'] is String ? json['note'] as String : '',
    amount: (amount as num?)?.toDouble(),
  );
}

double _money(double value) => (value * 100).roundToDouble() / 100;

/// The customer's cart at one official store (owner 2026-12-15): lines, a
/// note for the store, the total. Kept on the phone between visits
/// (StoreCartStorage). The server prices it again from the store's list
/// when it is sent.
class StoreCart extends ChangeNotifier {
  /// The server's limits (src/services/storeCart.js).
  static const maxLines = 50;
  static const maxQuantity = 50;
  static const maxLineNoteLength = 200;
  static const maxNoteLength = 300;

  final List<StoreCartEntry> _lines = [];
  String _note = '';
  bool _disposed = false;

  String get note => _note;
  set note(String value) {
    if (value == _note) return;
    _note = value;
    notifyListeners();
  }

  @override
  void notifyListeners() {
    // An order still on its way may end after the store's page is closed.
    if (!_disposed) super.notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  /// As it is kept on the phone, and read back ([decode]).
  Map<String, dynamic> encode() => {
    'note': _note,
    'lines': [for (final line in _lines) _encodeLine(line)],
  };

  /// The cart [json] holds, or null when there is nothing in it. A line
  /// that cannot be read is left out.
  static SavedStoreCart? decode(Object? json) {
    if (json is! Map || json['lines'] is! List) return null;
    final lines = (json['lines'] as List)
        .map(_decodeLine)
        .whereType<StoreCartEntry>()
        .take(maxLines)
        .toList();
    if (lines.isEmpty) return null;
    return (
      lines: lines,
      note: json['note'] is String ? json['note'] as String : '',
    );
  }

  /// Puts a kept cart back, before anything added meanwhile.
  void restore(SavedStoreCart saved) {
    final added = List.of(_lines);
    _lines
      ..clear()
      ..addAll(saved.lines);
    if (_note.isEmpty) _note = saved.note;
    for (final line in added) {
      add(line);
    }
    notifyListeners();
  }

  List<StoreCartEntry> get lines => List.unmodifiable(_lines);
  bool get isEmpty => _lines.isEmpty;

  /// How many in all: the pieces, and one for each line sold by weight.
  int get count => _lines.fold(
    0,
    (sum, line) => sum + (line.item.byWeight ? 1 : line.quantity.round()),
  );

  double get total =>
      _money(_lines.fold<double>(0, (sum, line) => sum + line.lineTotal));

  /// How many of [itemId] are in the cart (all its lines): pieces, or
  /// kilos for an item sold by weight.
  double quantityOf(String itemId) => _lines
      .where((line) => line.item.id == itemId)
      .fold(0.0, (sum, line) => sum + line.kilos);

  /// [amount] made right for a kilo price of [unitPrice]: whole money,
  /// from 5 ₪ to what 50 kilos cost.
  static double fitAmount(double amount, double unitPrice) {
    final most = storeMaxAmount(unitPrice);
    final value = (amount * 100).roundToDouble() / 100;
    if (most < storeMinAmount) return value;
    return value.clamp(storeMinAmount, most);
  }

  /// [quantity] made right for [item]: whole pieces 1–50, or kilos in
  /// quarters from a quarter to 50.
  static double fit(StoreCatalogItem item, double quantity) => item.byWeight
      ? storeWeightFit(quantity)
      : quantity.round().clamp(1, maxQuantity).toDouble();

  /// Adds a line, or more of the same line.
  void add(StoreCartEntry entry) {
    final index = _lines.indexWhere((line) => line.sameAs(entry));
    if (index >= 0) {
      final line = _lines[index];
      _lines[index] = line.byAmount
          ? line.copyWith(
              amount: fitAmount(line.amount! + entry.amount!, line.unitPrice),
            )
          : line.copyWith(
              quantity: fit(line.item, line.quantity + entry.quantity),
            );
    } else if (_lines.length < maxLines) {
      _lines.add(
        entry.byAmount
            ? entry.copyWith(amount: fitAmount(entry.amount!, entry.unitPrice))
            : entry.copyWith(quantity: fit(entry.item, entry.quantity)),
      );
    }
    notifyListeners();
  }

  /// A line's quantity; 0 takes it out.
  void setQuantity(int index, double quantity) {
    if (index < 0 || index >= _lines.length) return;
    if (quantity <= 0) {
      _lines.removeAt(index);
    } else {
      _lines[index] = _lines[index].copyWith(
        quantity: fit(_lines[index].item, quantity),
      );
    }
    notifyListeners();
  }

  /// One step more or less of a line: a piece, a quarter of a kilo, or
  /// 5 ₪ of a line ordered for an amount.
  void step(int index, {required bool more}) {
    if (index < 0 || index >= _lines.length) return;
    final line = _lines[index];
    if (line.byAmount) {
      _lines[index] = line.copyWith(
        amount: fitAmount(
          line.amount! + (more ? storeAmountStep : -storeAmountStep),
          line.unitPrice,
        ),
      );
      notifyListeners();
      return;
    }
    final by = line.item.byWeight ? storeWeightStep : 1.0;
    setQuantity(index, line.quantity + (more ? by : -by));
  }

  /// The plain line of [item] (no choices, no note), or -1: what «+» and
  /// «−» on the store's list change.
  int plainLineOf(String itemId) =>
      _lines.indexWhere((line) => line.item.id == itemId && line.plain);

  /// «+» on the list: one more piece, without opening the item's page.
  void addOne(StoreCatalogItem item) =>
      add(StoreCartEntry(item: item, quantity: 1));

  /// «−» on the list: one less of its plain line.
  void removeOne(StoreCatalogItem item) {
    final index = plainLineOf(item.id);
    if (index >= 0) step(index, more: false);
  }

  /// Takes out every line of [itemId] (the store no longer has it).
  void removeItem(String itemId) {
    _lines.removeWhere((line) => line.item.id == itemId);
    notifyListeners();
  }

  void clear() {
    _lines.clear();
    _note = '';
    notifyListeners();
  }

  /// The store's list read again: each line takes the item's price and
  /// options now; a line whose item is gone, ran out, is sold another way
  /// (by the piece, by the kilo), or whose chosen options no longer exist
  /// is taken out. Returns what changed.
  StoreCartChanges refresh(Iterable<StoreCatalogItem> items) {
    final byId = {for (final item in items) item.id: item};
    var removed = 0;
    final repriced = <String>{};
    for (var index = _lines.length - 1; index >= 0; index--) {
      final line = _lines[index];
      final item = byId[line.item.id];
      final options = item == null
          ? null
          : [
              for (final chosen in line.options)
                ...item.optionGroups
                    .expand((group) => group.options)
                    .where((option) => option.id == chosen.id),
            ];
      if (item == null ||
          item.status != StoreItemStatus.available ||
          item.byWeight != line.item.byWeight ||
          options == null ||
          options.length != line.options.length) {
        _lines.removeAt(index);
        removed++;
      } else {
        final now = line.copyWith(item: item, options: options);
        if (now.unitPrice != line.unitPrice) repriced.add(item.name);
        _lines[index] = now.byAmount
            ? now.copyWith(amount: fitAmount(now.amount!, now.unitPrice))
            : now;
      }
    }
    notifyListeners();
    return (removed: removed, repriced: repriced.toList().reversed.toList());
  }
}
