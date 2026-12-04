import 'dart:math';

/// One id per new order, sent with it: when the answer is lost and the
/// customer sends again, the server returns the order it already made
/// instead of making a second one. The same content keeps the same id; a
/// changed order gets a new one.
class OrderRequestId {
  OrderRequestId({Random? random}) : _random = random ?? Random.secure();

  final Random _random;
  String? _id;
  String? _content;

  /// The id for an order with this [content] (its fields, joined).
  String forContent(String content) {
    if (_id == null || _content != content) {
      _id = List.generate(
        16,
        (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0'),
      ).join();
      _content = content;
    }
    return _id!;
  }
}
