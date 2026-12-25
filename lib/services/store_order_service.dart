import 'package:dio/dio.dart';

import 'api_config.dart';
import 'error_text.dart';
import 'insurance_service.dart';
import 'mobile_api_client.dart';
import 'store_service.dart';

/// Where a store order is (docs/stores/requirements.md, "Flow of a store
/// order"): with the store for its price, with the customer to agree, being
/// prepared, handed to the drivers ("جاهز للتسليم"), refused by the store or
/// cancelled by the customer.
/// A store order's step. [expired]: nobody answered in time (the store a
/// new order within 10 minutes, or the customer the price within 30).
enum StoreOrderStatus {
  pending,
  priced,
  preparing,
  ready,
  refused,
  cancelled,
  expired,
}

StoreOrderStatus _statusOf(Object? value) {
  for (final status in StoreOrderStatus.values) {
    if (status.name == value) return status;
  }
  return StoreOrderStatus.pending;
}

/// Where the delivery of a ready store order stands (the server's
/// `delivery.stage`): waiting for a driver, the driver on the way to the
/// store, picked up (with the hand-over code), delivered, the goods coming
/// back to the store and back, or cancelled.
enum StoreDeliveryStage {
  waitingDriver,
  driverOnWay,
  pickedUp,
  delivered,
  returning,
  returned,
  // The store refused the goods back: they stay with the driver.
  keptByDriver,
  cancelled,
}

StoreDeliveryStage? _stageOf(Object? value) => switch (value) {
  'waiting_driver' => StoreDeliveryStage.waitingDriver,
  'driver_on_way' => StoreDeliveryStage.driverOnWay,
  'picked_up' => StoreDeliveryStage.pickedUp,
  'delivered' => StoreDeliveryStage.delivered,
  'returning' => StoreDeliveryStage.returning,
  'returned' => StoreDeliveryStage.returned,
  'kept_by_driver' => StoreDeliveryStage.keptByDriver,
  'cancelled' => StoreDeliveryStage.cancelled,
  _ => null,
};

/// «استلام من المحل»: where a pickup order stands once it is ready (the
/// server's `pickup.stage`): waiting for the customer to come, handed over
/// to them, or cancelled because they did not come.
enum StorePickupStage { waitingCustomer, handedOver, noShow }

StorePickupStage? _pickupStageOf(Object? value) => switch (value) {
  'waiting_customer' => StorePickupStage.waitingCustomer,
  'handed_over' => StorePickupStage.handedOver,
  'no_show' => StorePickupStage.noShow,
  _ => null,
};

DateTime? _dateOf(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toLocal() : null;

const _httpMonths = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
final _httpDate = RegExp(
  r'^[A-Za-z]{3}, (\d{2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$',
);

/// The server's time when it answered, from the answer's `Date` header
/// ("Tue, 22 Dec 2026 10:00:00 GMT"); null when there is none to read (a
/// browser hides it from a page of another site).
DateTime? _answeredAt(Response? res) {
  final header = res?.headers['date']?.firstOrNull?.trim() ?? '';
  final match = _httpDate.firstMatch(header);
  if (match == null) return null;
  final month = _httpMonths.indexOf(match[2]!) + 1;
  if (month == 0) return null;
  return DateTime.utc(
    int.parse(match[3]!),
    month,
    int.parse(match[1]!),
    int.parse(match[4]!),
    int.parse(match[5]!),
    int.parse(match[6]!),
  ).toLocal();
}

/// The owner's times for store orders, as the server sends them with the
/// store's orders: the choices of «وقت التحضير» and how long the customer has
/// to answer a price. An older server sends none: the usual ones.
class StoreOrderTimes {
  static const usualPrepChoices = [10, 15, 20, 30, 45, 60];
  static const usualStoreMinutes = 10;
  static const usualCustomerMinutes = 30;

  final List<int> prepChoices;
  final int customerMinutes;

  const StoreOrderTimes({
    this.prepChoices = usualPrepChoices,
    this.customerMinutes = usualCustomerMinutes,
  });

  factory StoreOrderTimes.fromJson(Object? json) {
    if (json is! Map) return const StoreOrderTimes();
    final sent = json['prepChoices'];
    final choices = sent is List
        ? sent.whereType<num>().map((n) => n.toInt()).where((n) => n > 0)
        : const <int>[];
    return StoreOrderTimes(
      prepChoices: choices.isEmpty ? usualPrepChoices : choices.toList(),
      customerMinutes:
          (json['customerMinutes'] as num?)?.toInt() ?? usualCustomerMinutes,
    );
  }
}

/// What a store owes for an order it delivers itself («بوصّلها أنا»), as the
/// server says it: a fixed amount, or a percent of its delivery price.
class OwnDeliveryCommission {
  final bool percent;
  final double value;

  /// Whether VAT is added on top.
  final bool vat;

  const OwnDeliveryCommission({
    required this.value,
    this.percent = false,
    this.vat = true,
  });

  static OwnDeliveryCommission? fromJson(Object? json) {
    if (json is! Map || json['value'] is! num) return null;
    return OwnDeliveryCommission(
      value: (json['value'] as num).toDouble(),
      percent: json['type'] == 'percent',
      vat: ((json['vatPercent'] as num?) ?? 0) > 0,
    );
  }
}

/// A new price the store wrote after the customer agreed, waiting for the
/// customer's yes until [expiresAt] (then the agreed price stays).
class StorePriceChange {
  final double goodsPrice;

  /// What changed, in the store's words ("زدت ٢ بيبسي").
  final String note;
  final DateTime? expiresAt;

  const StorePriceChange({
    required this.goodsPrice,
    this.note = '',
    this.expiresAt,
  });

  static StorePriceChange? fromJson(Object? json) {
    if (json is! Map) return null;
    final price = (json['goodsPrice'] as num?)?.toDouble();
    if (price == null) return null;
    return StorePriceChange(
      goodsPrice: price,
      note: json['note']?.toString() ?? '',
      expiresAt: _dateOf(json['expiresAt']),
    );
  }
}

/// One line of an order from a store's list (owner 2026-12-15), as it was
/// when ordered: "2 × فطيرة جبنة (كبيرة، زعتر)".
class StoreCartLine {
  final String itemId;
  final String name;
  final String unit;

  /// The item's price with its chosen options, for one.
  final double unitPrice;

  /// Pieces, or kilos in quarters when [byWeight] (the owner, 2026-12-18).
  final double quantity;
  final bool byWeight;

  /// «بمبلغ» (2026-12-19): the shekels a weight was ordered for, then
  /// [quantity] is about what it weighs (to the gram); null otherwise.
  final double? amount;

  /// The chosen options' names ("كبيرة", "زعتر").
  final List<String> options;
  final String note;
  final double lineTotal;

  const StoreCartLine({
    required this.itemId,
    required this.name,
    this.unit = '',
    required this.unitPrice,
    required this.quantity,
    this.byWeight = false,
    this.amount,
    this.options = const [],
    this.note = '',
    required this.lineTotal,
  });

  factory StoreCartLine.fromJson(Map json) => StoreCartLine(
    itemId: json['itemId']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    unit: json['unit']?.toString() ?? '',
    unitPrice: (json['unitPrice'] as num?)?.toDouble() ?? 0,
    quantity: (json['quantity'] as num?)?.toDouble() ?? 1,
    byWeight: json['sellBy'] == 'weight',
    amount: json['amount'] is num && (json['amount'] as num) > 0
        ? (json['amount'] as num).toDouble()
        : null,
    options: (json['options'] is List ? json['options'] as List : const [])
        .whereType<Map>()
        .map((option) => option['name']?.toString() ?? '')
        .where((name) => name.isNotEmpty)
        .toList(),
    note: json['note']?.toString() ?? '',
    lineTotal: (json['lineTotal'] as num?)?.toDouble() ?? 0,
  );
}

/// A customer's order from a store, as the customer or the store sees it.
class StoreOrderItem {
  final String id;
  final StoreOrderStatus status;
  final String description;

  /// Where to deliver (the customer's address).
  final String location;

  /// The goods price the store wrote, in shekels.
  final double? goodsPrice;

  /// The order insurance on top of [goodsPrice] (the owner, 2026-12-13):
  /// the customer pays it with the goods, the store owes it to the platform.
  final double insuranceFee;

  /// A part of an earlier insurance debt the customer agreed to pay with
  /// this order (widgets/insurance_debt_dialog.dart); the driver collects it.
  final double debtCharge;
  final String refuseReason;

  /// The price before the store's last change, and what changed.
  final double? previousGoodsPrice;
  final String priceNote;

  /// A new price waiting for the customer's answer (while preparing).
  final StorePriceChange? priceChange;

  /// The delivery order made when the store pressed "جاهز للتسليم", and its
  /// status (pending, offered, accepted, fulfilling, completed...).
  final String? orderId;
  final String? orderStatus;
  final DateTime? createdAt;

  /// The store, for the customer.
  final String storeId;
  final String storeName;

  /// The store's ID and blue badge (the customer's side).
  final String storePublicId;
  final bool storeVerified;

  /// The store's governorate, and the number the customer gave (the
  /// customer's side): where "اطلب من متجر ثاني" starts.
  final String storeGovernorate;
  final String phone;

  /// The store's town or village inside its governorate (the customer's
  /// side; '' from a server that does not send it).
  final String storeArea;

  /// The customer's first name and place, for the store.
  final String customerName;
  final String customerArea;
  final String customerGovernorate;

  /// The customer's number, for the store of a pickup: from the agreed
  /// price until the order closes ('' otherwise, and on any delivery).
  final String customerPhone;

  /// The driver delivering it, for the store, once the customer accepted
  /// an offer (empty before).
  final String driverName;
  final String driverPhone;

  /// How many of this store's orders that driver carries now, when more
  /// than one (up to 3, the owner 2026-12-20): the store labels the bags.
  final int driverOrdersHere;

  /// The driver's and the customer's IDs, for a report about them (the
  /// store's side only).
  final String driverPublicId;
  final String customerPublicId;

  /// Until when the side the order waits for can answer (the store a new
  /// order, the customer the price); then it ends as [StoreOrderStatus.expired].
  final DateTime? answerBy;

  /// «عدّل الطلب» (the owner, 2026-12-20): the customer changed it before
  /// the store answered (the store's card says so).
  final DateTime? customerEditedAt;

  /// «وقت التحضير» (the owner, 2026-12-18): the minutes the store said, and
  /// when it should be ready while it is being prepared (null otherwise).
  final int? prepMinutes;
  final DateTime? readyBy;

  /// For an expired order, who did not answer: 'store' or 'customer'.
  final String expiredWaitingFor;

  /// How many minutes each side had to answer this order.
  final int storeAnswerMinutes;
  final int customerAnswerMinutes;

  /// Of an expired order: how many minutes passed without an answer.
  int get expiredMinutes => expiredWaitingFor == 'customer'
      ? customerAnswerMinutes
      : storeAnswerMinutes;

  /// For a cancelled order, who cancelled it ('customer', 'store' or
  /// 'admin') and the reason the store or the team wrote.
  final String cancelledBy;
  final String cancelReason;

  /// The customer's rating of the store for this order (1-5), or null; and
  /// whether they can rate it now (the order is ready, not rated yet).
  final int? myRating;
  final String myComment;
  final bool canRate;

  /// Once ready: where the delivery stands; for the store, the 4-digit
  /// hand-over code it gives the driver at pick-up (until then), and the
  /// customer's reason when they cancelled after it was ready.
  final StoreDeliveryStage? deliveryStage;
  final String handoverCode;

  /// The code the store gives the driver once it took the goods back
  /// (empty: none, or an older driver app that needs no code).
  final String returnCode;

  /// The customer's delivery code while the driver brings the goods.
  final String deliveryCode;
  final String deliveryCancelReason;

  /// No driver offered within 10 minutes: it was sent wider.
  final bool noDriverAlert;

  /// From the store's list (owner 2026-12-15): its lines and the note for
  /// the store; the lines' total now ([listTotal], the store may edit
  /// them before it confirms) and the total the customer sent; the
  /// store's discount when it confirmed; the three round amounts the store
  /// is offered as a discount (the store's side, while new).
  final bool isCart;
  final List<StoreCartLine> cartLines;
  final String cartNote;
  final double? listTotal;
  final double? customerTotal;
  final double discount;
  final List<double> discountOptions;

  /// «استلام من المحل»: the customer collects it at the store and pays the
  /// store; no delivery order, no driver, no codes (false from an older
  /// server, and for every delivery).
  final bool isPickup;

  /// «بوصّلها أنا» (the owner, 2026-12-25): the store takes it to the
  /// customer itself, for [storeDeliveryFee]; no driver and no codes. It
  /// closes like a pickup: the store presses «تم التسليم» or «الزبون ما
  /// استلم» ([pickupStage] and the times below are its own).
  final bool isStoreDelivery;
  final double? storeDeliveryFee;

  /// For the store, on a new order: it may price it as «بوصّلها أنا».
  final bool ownDeliveryAvailable;

  /// What it owes for that; null from an older server.
  final OwnDeliveryCommission? ownDeliveryCommission;

  /// For the store of its own delivery, once agreed: where to take it.
  final double? dropoffLat;
  final double? dropoffLng;

  /// Once a pickup is ready: where it stands (null before, and for a
  /// delivery).
  final StorePickupStage? pickupStage;

  /// When the store pressed ready; for a pickup, when it handed the order
  /// over, when it said the customer did not come, and from when it may
  /// say so (an hour after ready; only while it waits for the customer).
  final DateTime? readyAt;
  final DateTime? handedOverAt;
  final DateTime? noShowAt;
  final DateTime? noShowAllowedAt;

  /// The server's time when it sent this pickup (`pickup.serverNow`), the
  /// clock [noShowAllowedAt] is counted on; null when it does not say.
  final DateTime? serverNow;

  /// What the customer pays the store at the counter, as the server worked
  /// it out (goods + insurance + debt part); null until the store's price.
  final double? collectTotal;

  /// The store's place on the map, for the customer of a pickup.
  final double? storeLat;
  final double? storeLng;

  const StoreOrderItem({
    required this.id,
    required this.status,
    required this.description,
    this.location = '',
    this.goodsPrice,
    this.insuranceFee = 0,
    this.debtCharge = 0,
    this.refuseReason = '',
    this.previousGoodsPrice,
    this.priceNote = '',
    this.priceChange,
    this.orderId,
    this.orderStatus,
    this.createdAt,
    this.storeId = '',
    this.storeName = '',
    this.storePublicId = '',
    this.storeVerified = false,
    this.storeGovernorate = '',
    this.storeArea = '',
    this.phone = '',
    this.customerName = '',
    this.customerArea = '',
    this.customerGovernorate = '',
    this.customerPhone = '',
    this.customerPublicId = '',
    this.driverName = '',
    this.driverPhone = '',
    this.driverOrdersHere = 0,
    this.driverPublicId = '',
    this.answerBy,
    this.customerEditedAt,
    this.prepMinutes,
    this.readyBy,
    this.expiredWaitingFor = '',
    this.storeAnswerMinutes = StoreOrderTimes.usualStoreMinutes,
    this.customerAnswerMinutes = StoreOrderTimes.usualCustomerMinutes,
    this.cancelledBy = '',
    this.cancelReason = '',
    this.myRating,
    this.myComment = '',
    this.canRate = false,
    this.deliveryStage,
    this.handoverCode = '',
    this.returnCode = '',
    this.deliveryCode = '',
    this.deliveryCancelReason = '',
    this.noDriverAlert = false,
    this.isCart = false,
    this.cartLines = const [],
    this.cartNote = '',
    this.listTotal,
    this.customerTotal,
    this.discount = 0,
    this.discountOptions = const [],
    this.isPickup = false,
    this.isStoreDelivery = false,
    this.storeDeliveryFee,
    this.ownDeliveryAvailable = false,
    this.ownDeliveryCommission,
    this.dropoffLat,
    this.dropoffLng,
    this.pickupStage,
    this.readyAt,
    this.handedOverAt,
    this.noShowAt,
    this.noShowAllowedAt,
    this.serverNow,
    this.collectTotal,
    this.storeLat,
    this.storeLng,
  });

  /// Closed by the store, not by a driver: a pickup or its own delivery.
  bool get closedByStore => isPickup || isStoreDelivery;

  /// A pickup order that is ready and still waiting for the customer; or
  /// the store's own delivery on its way.
  bool get waitingForCustomer =>
      closedByStore &&
      status == StoreOrderStatus.ready &&
      pickupStage == StorePickupStage.waitingCustomer;

  /// Still with the store: waiting for its price, the customer's answer or
  /// being prepared; or a pickup the customer has not collected yet.
  bool get isActive =>
      status == StoreOrderStatus.pending ||
      status == StoreOrderStatus.priced ||
      status == StoreOrderStatus.preparing ||
      waitingForCustomer;

  /// A pickup that ended with no sale: cancelled by anyone («الزبون ما إجا»
  /// too), refused, or left unanswered. Nothing was collected for it and
  /// nothing of it is charged to the store.
  bool get pickupUnsold =>
      closedByStore &&
      (status == StoreOrderStatus.cancelled ||
          status == StoreOrderStatus.refused ||
          status == StoreOrderStatus.expired);

  /// What the customer pays the store at the counter (a pickup), or at the
  /// door (its own delivery, with the delivery price).
  double get pickupTotal =>
      collectTotal ??
      ((goodsPrice ?? 0) + (storeDeliveryFee ?? 0) + insuranceFee + debtCharge);

  /// The customer may still cancel it (before agreeing to the price).
  bool get canCancel =>
      status == StoreOrderStatus.pending || status == StoreOrderStatus.priced;

  /// The store may still change its price (until "جاهز للتسليم").
  bool get canChangePrice =>
      status == StoreOrderStatus.priced || status == StoreOrderStatus.preparing;

  factory StoreOrderItem.fromJson(Map<String, dynamic> json) {
    final store = json['store'];
    final customer = json['customer'];
    final driver = json['driver'];
    final rating = json['myRating'];
    final delivery = json['delivery'];
    // «استلام من المحل»: absent from an older server (a delivery). The
    // store's own delivery has the same object under its own name.
    final pickup = json['pickup'] ?? json['ownDelivery'];
    final dropoff = json['dropoff'];
    final storeLocation = store is Map ? store['location'] : null;
    String field(Object? map, String key) =>
        map is Map ? map[key]?.toString() ?? '' : '';
    // A number of [map], or null when it is missing or not a number.
    double? number(Object? map, String key) =>
        map is Map && map[key] is num ? (map[key] as num).toDouble() : null;
    // A time of the pickup object.
    DateTime? pickupDate(String key) =>
        pickup is Map ? _dateOf(pickup[key]) : null;
    return StoreOrderItem(
      id: json['id']?.toString() ?? '',
      status: _statusOf(json['status']),
      description: json['description']?.toString() ?? '',
      location: json['location']?.toString() ?? '',
      goodsPrice: (json['goodsPrice'] as num?)?.toDouble(),
      insuranceFee: (json['insuranceFee'] as num?)?.toDouble() ?? 0,
      debtCharge: (json['debtCharge'] as num?)?.toDouble() ?? 0,
      refuseReason: json['refuseReason']?.toString() ?? '',
      previousGoodsPrice: (json['previousGoodsPrice'] as num?)?.toDouble(),
      priceNote: json['priceNote']?.toString() ?? '',
      priceChange: StorePriceChange.fromJson(json['priceChange']),
      orderId: json['orderId']?.toString(),
      orderStatus: json['orderStatus']?.toString(),
      createdAt: _dateOf(json['createdAt']),
      storeId: field(store, 'id'),
      storeName: field(store, 'name'),
      storePublicId: field(store, 'publicId'),
      storeVerified: store is Map && store['verified'] == true,
      storeGovernorate: field(store, 'governorate'),
      storeArea: field(store, 'area'),
      phone: json['phone']?.toString() ?? '',
      customerName: field(customer, 'name'),
      customerArea: field(customer, 'area'),
      customerGovernorate: field(customer, 'governorate'),
      customerPhone: field(customer, 'phone'),
      customerPublicId: field(customer, 'publicId'),
      driverName: field(driver, 'name'),
      driverPhone: field(driver, 'phone'),
      driverOrdersHere: driver is Map
          ? (driver['ordersHere'] as num?)?.toInt() ?? 0
          : 0,
      driverPublicId: field(driver, 'publicId'),
      answerBy: _dateOf(json['answerBy']),
      customerEditedAt: _dateOf(json['customerEditedAt']),
      prepMinutes: (json['prepMinutes'] as num?)?.toInt(),
      readyBy: _dateOf(json['readyBy']),
      expiredWaitingFor: json['expiredWaitingFor']?.toString() ?? '',
      storeAnswerMinutes:
          (json['storeAnswerMinutes'] as num?)?.toInt() ??
          StoreOrderTimes.usualStoreMinutes,
      customerAnswerMinutes:
          (json['customerAnswerMinutes'] as num?)?.toInt() ??
          StoreOrderTimes.usualCustomerMinutes,
      cancelledBy: json['cancelledBy']?.toString() ?? '',
      cancelReason: json['cancelReason']?.toString() ?? '',
      myRating: rating is Map ? (rating['rating'] as num?)?.toInt() : null,
      myComment: rating is Map ? rating['comment']?.toString() ?? '' : '',
      canRate: json['canRate'] == true,
      deliveryStage: delivery is Map ? _stageOf(delivery['stage']) : null,
      handoverCode: field(delivery, 'handoverCode'),
      returnCode: field(delivery, 'returnCode'),
      deliveryCode: field(delivery, 'deliveryCode'),
      deliveryCancelReason: field(delivery, 'cancelReason'),
      noDriverAlert: delivery is Map && delivery['noDriverAlertAt'] != null,
      isCart: json['kind'] == 'cart',
      cartLines: (json['items'] is List ? json['items'] as List : const [])
          .whereType<Map>()
          .map(StoreCartLine.fromJson)
          .toList(),
      cartNote: json['cartNote']?.toString() ?? '',
      listTotal: (json['listTotal'] as num?)?.toDouble(),
      customerTotal: (json['customerTotal'] as num?)?.toDouble(),
      discount: (json['discount'] as num?)?.toDouble() ?? 0,
      discountOptions:
          (json['discountOptions'] is List
                  ? json['discountOptions'] as List
                  : const [])
              .whereType<num>()
              .map((amount) => amount.toDouble())
              .toList(),
      isPickup: json['fulfillment'] == 'pickup',
      isStoreDelivery: json['fulfillment'] == 'store',
      storeDeliveryFee: (json['storeDeliveryFee'] as num?)?.toDouble(),
      ownDeliveryAvailable: json['ownDeliveryAvailable'] == true,
      ownDeliveryCommission: OwnDeliveryCommission.fromJson(
        json['ownDeliveryCommission'],
      ),
      dropoffLat: number(dropoff, 'lat'),
      dropoffLng: number(dropoff, 'lng'),
      pickupStage: pickup is Map ? _pickupStageOf(pickup['stage']) : null,
      readyAt: _dateOf(json['readyAt']) ?? pickupDate('readyAt'),
      handedOverAt: pickupDate('handedOverAt'),
      noShowAt: pickupDate('noShowAt'),
      noShowAllowedAt: pickupDate('noShowAllowedAt'),
      serverNow: pickupDate('serverNow'),
      collectTotal: number(pickup, 'collectTotal'),
      storeLat: number(storeLocation, 'lat'),
      storeLng: number(storeLocation, 'lng'),
    );
  }
}

/// The store's orders on one tab, and how many are waiting on each step.
class StoreOrderList {
  final List<StoreOrderItem> orders;
  final int pending;
  final int priced;
  final int preparing;

  /// Ready orders the driver has not picked up yet (and goods coming back).
  final int withDriver;

  /// «استلام من المحل»: ready orders waiting for the customer to collect
  /// them (0 from an older server).
  final int pickup;

  /// «بوصّلها أنا»: ready orders the store is taking to the customer itself
  /// (0 from an older server).
  final int ownDelivery;

  /// Today's orders the customer agreed to (not cancelled or returned),
  /// and what their goods came to.
  final int todayOrders;
  final double todaySales;

  /// This month, the same; and the items of its list ordered most.
  final int monthOrders;
  final double monthSales;
  final List<({String name, int quantity})> topItems;

  /// The server's time when it sent the list (a pickup's own `serverNow`,
  /// else the answer's `Date` header): the clock «الزبون ما إجا» waits on.
  /// Null when the answer says neither.
  final DateTime? serverNow;

  final StoreOrderTimes times;

  const StoreOrderList({
    this.orders = const [],
    this.pending = 0,
    this.priced = 0,
    this.preparing = 0,
    this.withDriver = 0,
    this.pickup = 0,
    this.ownDelivery = 0,
    this.todayOrders = 0,
    this.todaySales = 0,
    this.monthOrders = 0,
    this.monthSales = 0,
    this.topItems = const [],
    this.serverNow,
    this.times = const StoreOrderTimes(),
  });
}

/// The store's tabs: new, being prepared, with the driver (ready, not
/// picked up yet), «استلام من المحل» (ready, waiting for the customer to
/// collect), «بوصّلها أنا» (ready, the store on its way to the customer),
/// past.
enum StoreOrderTab {
  newOrders,
  preparing,
  withDriver,
  pickup,
  ownDelivery,
  past,
}

/// "1" for 1.0, "25.50" for 25.5.
/// «مبيعاتي» (the owner, 2026-12-18): one period of the store's sales.
class StoreSalesPeriod {
  /// The orders customers agreed to, and their goods prices (without
  /// delivery or insurance).
  final int orders;
  final double sales;

  /// Refused, cancelled, expired or brought back.
  final int notCompleted;
  final List<({String name, int quantity})> topItems;

  const StoreSalesPeriod({
    this.orders = 0,
    this.sales = 0,
    this.notCompleted = 0,
    this.topItems = const [],
  });

  factory StoreSalesPeriod.fromJson(Object? json) {
    if (json is! Map) return const StoreSalesPeriod();
    final top = json['topItems'];
    return StoreSalesPeriod(
      orders: (json['orders'] as num?)?.toInt() ?? 0,
      sales: (json['sales'] as num?)?.toDouble() ?? 0,
      notCompleted: (json['notCompleted'] as num?)?.toInt() ?? 0,
      topItems: [
        for (final row in (top is List ? top : const []).whereType<Map>())
          if ((row['name']?.toString() ?? '').isNotEmpty)
            (
              name: row['name'].toString(),
              quantity: (row['quantity'] as num?)?.toInt() ?? 0,
            ),
      ],
    );
  }
}

/// Today, this month and last month, in Palestine time.
class StoreSalesReport {
  final StoreSalesPeriod today;
  final StoreSalesPeriod month;
  final StoreSalesPeriod lastMonth;

  const StoreSalesReport({
    this.today = const StoreSalesPeriod(),
    this.month = const StoreSalesPeriod(),
    this.lastMonth = const StoreSalesPeriod(),
  });

  factory StoreSalesReport.fromJson(Object? json) {
    final data = json is Map ? json : const {};
    return StoreSalesReport(
      today: StoreSalesPeriod.fromJson(data['today']),
      month: StoreSalesPeriod.fromJson(data['month']),
      lastMonth: StoreSalesPeriod.fromJson(data['lastMonth']),
    );
  }
}

/// Orders from stores: the customer's side (order, agree, cancel, follow)
/// and the store's (its orders, price or refuse, ready).
class StoreOrderService {
  StoreOrderService({Dio? dio}) : _client = dio;

  Dio? _client;

  /// The server's limits (src/services/storeOrders.js).
  static const maxDescriptionLength = 1000;
  static const maxLocationLength = 500;
  static const maxRefuseReasonLength = 200;
  static const maxGoodsPrice = 10000;
  static const maxPriceNoteLength = 200;

  Dio get _dio => _client ??= MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 30),
  );

  Options _bearer(String token) =>
      Options(headers: {'Authorization': 'Bearer $token'});

  StoreOrderItem _one(Response res) {
    final data = res.data;
    final order = data is Map ? data['order'] : null;
    if (order is! Map) throw const StoreRequestException('تعذر قراءة الطلب');
    return StoreOrderItem.fromJson(Map<String, dynamic>.from(order));
  }

  List<StoreOrderItem> _many(Object? list) => list is List
      ? list
            .whereType<Map>()
            .map(
              (item) =>
                  StoreOrderItem.fromJson(Map<String, dynamic>.from(item)),
            )
            .toList()
      : const [];

  Future<T> _call<T>(Future<T> Function() request) async {
    try {
      return await request();
    } on DioException catch (e) {
      final data = e.response?.data;
      // An insurance debt: the customer agrees to a part, then it is sent again.
      final debt = InsuranceDebtRequired.of(data);
      if (debt != null) throw debt;
      if (data is Map && data['error'] is String) {
        throw StoreRequestException(
          data['error'] as String,
          code: data['code']?.toString(),
          storeOrderId: data['storeOrderId']?.toString(),
          itemId: data['itemId']?.toString(),
          allowedAt: _dateOf(data['allowedAt']),
          serverNow: _dateOf(data['serverNow']) ?? _answeredAt(e.response),
        );
      }
      throw StoreRequestException(ErrorText.of(e));
    }
  }

  // ---- The customer ----

  /// Sends a new order to an open store. [requestId] is the same for the
  /// same content, so a retry after a lost answer is not a second order.
  /// [fulfillment]: 'pickup' for «استلام من المحل» (then [location] is ''
  /// and no [dropoff]); null sends nothing, a delivery as before. A store
  /// that does not offer pickup now answers with the code PICKUP_UNAVAILABLE.
  Future<StoreOrderItem> place({
    required String token,
    required String storeId,
    required String description,
    required String phone,
    required String location,
    String? requestId,
    Map<String, double>? dropoff,
    String? governorate,
    String? area,
    double? insuranceDebtPayment,
    String? fulfillment,
  }) => _call(() async {
    final res = await _dio.post(
      '/store-orders',
      data: {
        'storeId': storeId,
        'description': description,
        'phone': phone,
        'location': location,
        'requestId': ?requestId,
        // The exact delivery place, when the customer set it.
        'dropoff': ?dropoff,
        // The customer's area, for an account without one (a Google or
        // Apple sign-up): the server keeps it on the account.
        'governorate': ?governorate,
        'area': ?area,
        // A part of an insurance debt, paid with this order.
        'insuranceDebtPayment': ?insuranceDebtPayment,
        // «استلام من المحل»: only when the customer chose it.
        'fulfillment': ?fulfillment,
        // This app shows a store's own delivery («بوصّلها أنا») and its
        // price: the store may be offered it for this order.
        'storeDeliveryOk': true,
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// Sends a cart to an official store (owner 2026-12-15): its lines
  /// (item, quantity, chosen options, note) and a note for the store,
  /// priced by the server from the store's list. [seenTotal]: the total on
  /// the customer's screen (PRICES_CHANGED when the prices moved).
  /// [fulfillment]: as in [place].
  Future<StoreOrderItem> placeCart({
    required String token,
    required String storeId,
    required List<Map<String, dynamic>> items,
    required String note,
    required double seenTotal,
    required String phone,
    required String location,
    String? requestId,
    Map<String, double>? dropoff,
    String? governorate,
    String? area,
    double? insuranceDebtPayment,
    String? fulfillment,
  }) => _call(() async {
    final res = await _dio.post(
      '/store-orders',
      data: {
        'storeId': storeId,
        'items': items,
        'note': note,
        'seenTotal': seenTotal,
        'phone': phone,
        'location': location,
        'requestId': ?requestId,
        'dropoff': ?dropoff,
        'governorate': ?governorate,
        'area': ?area,
        'insuranceDebtPayment': ?insuranceDebtPayment,
        'fulfillment': ?fulfillment,
        'storeDeliveryOk': true,
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The customer's store orders: those still with the store first.
  Future<List<StoreOrderItem>> mine(String token) => _call(() async {
    final res = await _dio.get('/store-orders', options: _bearer(token));
    final data = res.data;
    return _many(data is Map ? data['orders'] : null);
  });

  Future<StoreOrderItem> one(String token, String id) => _call(() async {
    final res = await _dio.get(
      '/store-orders/${Uri.encodeComponent(id)}',
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The customer agrees to the store's price: the store starts preparing.
  /// [seenPrice] is the price on their screen: if the store changed it
  /// meanwhile, nothing is agreed and the error's code is PRICE_CHANGED.
  Future<StoreOrderItem> agree(String token, String id, {double? seenPrice}) =>
      _call(() async {
        final res = await _dio.put(
          '/store-orders/${Uri.encodeComponent(id)}/agree',
          data: {'goodsPrice': ?seenPrice},
          options: _bearer(token),
        );
        return _one(res);
      });

  /// The customer cancels before agreeing to the price.
  Future<StoreOrderItem> cancel(String token, String id) => _call(() async {
    final res = await _dio.put(
      '/store-orders/${Uri.encodeComponent(id)}/cancel',
      options: _bearer(token),
    );
    return _one(res);
  });

  /// «عدّل الطلب» (the owner, 2026-12-20): the customer changes their order
  /// until the store answers: a list order's lines ([keep] index →
  /// quantity, [add] item id → quantity, as the store's edit), or a written
  /// order's [description]. The store is told.
  Future<StoreOrderItem> editMine(
    String token,
    String id, {
    Map<int, double>? keep,
    Map<String, double> add = const {},
    double? seenTotal,
    String? description,
  }) => _call(() async {
    num wire(double quantity) =>
        quantity == quantity.roundToDouble() ? quantity.toInt() : quantity;
    final res = await _dio.put(
      '/store-orders/${Uri.encodeComponent(id)}/content',
      data: {
        if (keep != null) ...{
          'keep': [
            for (final entry in keep.entries)
              {'index': entry.key, 'quantity': wire(entry.value)},
          ],
          'add': [
            for (final entry in add.entries)
              {'itemId': entry.key, 'quantity': wire(entry.value)},
          ],
          'seenTotal': ?seenTotal,
        },
        'description': ?description,
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The customer answers the store's new price: [accept] takes it, else
  /// the agreed price stays. [seenPrice]: the new price on their screen.
  Future<StoreOrderItem> answerPriceChange(
    String token,
    String id, {
    required bool accept,
    double? seenPrice,
  }) => _call(() async {
    final res = await _dio.put(
      '/store-orders/${Uri.encodeComponent(id)}/price-change/'
      '${accept ? 'accept' : 'refuse'}',
      data: {if (accept && seenPrice != null) 'goodsPrice': seenPrice},
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The customer cancels rather than pay the store's new price (only while
  /// that change waits for them): the store stops, its commission goes.
  Future<StoreOrderItem> cancelOverPriceChange(String token, String id) =>
      _call(() async {
        final res = await _dio.put(
          '/store-orders/${Uri.encodeComponent(id)}/price-change/cancel',
          options: _bearer(token),
        );
        return _one(res);
      });

  /// The customer rates the store (1-5 stars, an optional comment) once the
  /// order is ready; the order as it is now.
  Future<StoreOrderItem> rate(
    String token,
    String id, {
    required int rating,
    String comment = '',
  }) => _call(() async {
    final res = await _dio.post(
      '/store-orders/${Uri.encodeComponent(id)}/rating',
      data: {'rating': rating, 'comment': comment},
      options: _bearer(token),
    );
    return _one(res);
  });

  // ---- The store ----

  /// The store's orders on [tab], with the counts of every tab.
  /// `pickup=1` says this app knows «استلام من المحل» orders: the server
  /// offers pickup at a store only once its app said so.
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) =>
      _call(() async {
        final res = await _dio.get(
          '/store-orders/store',
          queryParameters: {
            'tab': switch (tab) {
              StoreOrderTab.newOrders => 'new',
              StoreOrderTab.preparing => 'preparing',
              StoreOrderTab.withDriver => 'with_driver',
              StoreOrderTab.pickup => 'pickup',
              StoreOrderTab.ownDelivery => 'own_delivery',
              StoreOrderTab.past => 'past',
            },
            'pickup': '1',
            // This app knows «بوصّلها أنا»: the server offers it only then.
            'ownDelivery': '1',
          },
          options: _bearer(token),
        );
        final data = res.data is Map
            ? Map<String, dynamic>.from(res.data as Map)
            : const <String, dynamic>{};
        final counts = data['counts'] is Map
            ? Map<String, dynamic>.from(data['counts'] as Map)
            : const <String, dynamic>{};
        int count(String key) => (counts[key] as num?)?.toInt() ?? 0;
        final orders = _many(data['orders']);
        return StoreOrderList(
          orders: orders,
          serverNow:
              orders
                  .map((order) => order.serverNow)
                  .whereType<DateTime>()
                  .firstOrNull ??
              _answeredAt(res),
          pending: count('pending'),
          priced: count('priced'),
          preparing: count('preparing'),
          withDriver: count('withDriver'),
          pickup: count('pickup'),
          times: StoreOrderTimes.fromJson(data['times']),
          ownDelivery: count('ownDelivery'),
          todayOrders: count('todayOrders'),
          todaySales: (counts['todaySales'] as num?)?.toDouble() ?? 0,
          monthOrders: count('monthOrders'),
          monthSales: (counts['monthSales'] as num?)?.toDouble() ?? 0,
          topItems: [
            for (final row
                in (data['topItems'] is List
                        ? data['topItems'] as List
                        : const [])
                    .whereType<Map>())
              (
                name: row['name']?.toString() ?? '',
                quantity: (row['quantity'] as num?)?.toInt() ?? 0,
              ),
          ],
        );
      });

  /// «مبيعاتي»: today, this month and last month.
  Future<StoreSalesReport> sales(String token) => _call(() async {
    final res = await _dio.get(
      '/store-orders/store/sales',
      options: _bearer(token),
    );
    return StoreSalesReport.fromJson(res.data);
  });

  /// The store confirms an order from its list at [goodsPrice]: its total,
  /// or less (the discount it chose). [seenTotal]: the total it saw.
  Future<StoreOrderItem> confirm(
    String token,
    String id,
    double goodsPrice, {
    double? seenTotal,
    int? prepMinutes,
    double? storeDeliveryFee,
  }) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/confirm',
      data: {
        'goodsPrice': goodsPrice,
        'seenTotal': ?seenTotal,
        'prepMinutes': ?prepMinutes,
        // «بوصّلها أنا»: as in [price].
        if (storeDeliveryFee != null) ...{
          'ownDelivery': true,
          'storeDeliveryFee': storeDeliveryFee,
        },
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// «تعديل الطلب» before confirming: the lines it keeps ([keep]: index →
  /// quantity; a line left out is removed) and items it adds from its list
  /// ([add]: item id → quantity).
  Future<StoreOrderItem> editCart(
    String token,
    String id, {
    required Map<int, double> keep,
    Map<String, double> add = const {},
    double? seenTotal,
  }) => _call(() async {
    // Pieces go as whole numbers, kilos as 0.25, 1.5…
    num wire(double quantity) =>
        quantity == quantity.roundToDouble() ? quantity.toInt() : quantity;
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/items',
      data: {
        'keep': [
          for (final entry in keep.entries)
            {'index': entry.key, 'quantity': wire(entry.value)},
        ],
        'add': [
          for (final entry in add.entries)
            {'itemId': entry.key, 'quantity': wire(entry.value)},
        ],
        'seenTotal': ?seenTotal,
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The store accepts the order and writes the goods price, and how long
  /// it needs to prepare it. [storeDeliveryFee]: «بوصّلها أنا», the store
  /// delivers it itself for that price (null: a driver, as before); a
  /// server that no longer offers it answers OWN_DELIVERY_UNAVAILABLE.
  Future<StoreOrderItem> price(
    String token,
    String id,
    double goodsPrice, {
    int? prepMinutes,
    double? storeDeliveryFee,
  }) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/price',
      data: {
        'goodsPrice': goodsPrice,
        'prepMinutes': ?prepMinutes,
        if (storeDeliveryFee != null) ...{
          'ownDelivery': true,
          'storeDeliveryFee': storeDeliveryFee,
        },
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The store changes its price before "جاهز للتسليم": priced, it replaces
  /// the old one; preparing, it waits for the customer's yes.
  Future<StoreOrderItem> changePrice(
    String token,
    String id,
    double goodsPrice, {
    String note = '',
  }) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/price-change',
      data: {
        'goodsPrice': goodsPrice,
        if (note.trim().isNotEmpty) 'note': note.trim(),
      },
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The store refuses a new order, with an optional reason for the customer.
  Future<StoreOrderItem> refuse(
    String token,
    String id, {
    String reason = '',
  }) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/refuse',
      data: {if (reason.trim().isNotEmpty) 'reason': reason.trim()},
      options: _bearer(token),
    );
    return _one(res);
  });

  /// The store cannot finish an order it is preparing: it cancels it, with
  /// the reason the customer reads (required).
  Future<StoreOrderItem> cancelPreparing(
    String token,
    String id, {
    required String reason,
  }) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/cancel',
      data: {'reason': reason.trim()},
      options: _bearer(token),
    );
    return _one(res);
  });

  /// "جاهز للتسليم": the order goes to the drivers; a pickup order
  /// («جاهز للاستلام») waits for its customer instead, with no driver.
  /// `pickup: true` says this app knows pickup orders (an app that does not
  /// say so is refused for one, code PICKUP_APP_UPDATE_REQUIRED). The
  /// store's own delivery («طالع أوصّلها») goes on its way the same way;
  /// `ownDelivery: true` says this app knows it.
  Future<StoreOrderItem> ready(String token, String id) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/ready',
      data: const {'pickup': true, 'ownDelivery': true},
      options: _bearer(token),
    );
    return _one(res);
  });

  /// «تم التسليم»: the customer collected a ready pickup order and paid the
  /// store (or the store delivered its own delivery and was paid); the
  /// order is closed as sold. No code from the customer.
  Future<StoreOrderItem> pickedUp(String token, String id) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/picked-up',
      options: _bearer(token),
    );
    return _one(res);
  });

  /// «الزبون ما إجا»: the customer did not come for a ready pickup order;
  /// it is cancelled. For the store's own delivery, «الزبون ما استلم» at
  /// once: cancelled, and a case for the team. Only from an hour after ready: before that the
  /// server refuses with the code PICKUP_NO_SHOW_TOO_EARLY and says from
  /// when ([StoreRequestException.allowedAt]).
  Future<StoreOrderItem> noShow(String token, String id) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/no-show',
      options: _bearer(token),
    );
    return _one(res);
  });

  /// «رفض الاسترجاع»: the store will not take the goods back; they stay
  /// with the driver and the order is closed.
  Future<StoreOrderItem> refuseReturn(String token, String id) =>
      _call(() async {
        final res = await _dio.put(
          '/store-orders/store/${Uri.encodeComponent(id)}/refuse-return',
          options: _bearer(token),
        );
        return _one(res);
      });

  /// "استلمت البضاعة المرتجعة": the goods a driver could not deliver are
  /// back (and the store paid the driver back): the order is closed.
  /// `codes: true` says this app knows return codes: a return that has one
  /// is closed by the driver typing it, not here.
  Future<StoreOrderItem> returned(String token, String id) => _call(() async {
    final res = await _dio.put(
      '/store-orders/store/${Uri.encodeComponent(id)}/returned',
      data: const {'codes': true},
      options: _bearer(token),
    );
    return _one(res);
  });
}
