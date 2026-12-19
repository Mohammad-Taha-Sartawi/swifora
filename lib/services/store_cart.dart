import 'package:flutter/foundation.dart';

import 'store_catalog_service.dart';
import 'store_weight.dart';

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

double _money(double value) => (value * 100).roundToDouble() / 100;

/// The customer's cart at one official store (owner 2026-12-15), while
/// they are on its page and its cart: lines, a note for the store, the
/// total. The server prices it again from the store's list when it is sent.
class StoreCart extends ChangeNotifier {
  /// The server's limits (src/services/storeCart.js).
  static const maxLines = 50;
  static const maxQuantity = 50;
  static const maxLineNoteLength = 200;
  static const maxNoteLength = 300;

  final List<StoreCartEntry> _lines = [];
  String note = '';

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
            ? entry.copyWith(
                amount: fitAmount(entry.amount!, entry.unitPrice),
              )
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
    note = '';
    notifyListeners();
  }

  /// The store's list read again: each line takes the item's price and
  /// options now; a line whose item is gone, ran out, or whose chosen
  /// options no longer exist is taken out. Returns how many were taken out.
  int refresh(Iterable<StoreCatalogItem> items) {
    final byId = {for (final item in items) item.id: item};
    var removed = 0;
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
          options == null ||
          options.length != line.options.length) {
        _lines.removeAt(index);
        removed++;
      } else {
        _lines[index] = line.copyWith(item: item, options: options);
      }
    }
    notifyListeners();
    return removed;
  }
}
