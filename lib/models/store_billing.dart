/// What a store pays the platform (swifora_backend/src/services/storeBilling.js):
/// its plan (none, a subscription each cycle, or a commission on each order
/// it makes ready), what it owes, the cycle and its deadlines, the latest
/// lines and the invoices issued with its payments.
library;

import '../services/money.dart' as money;
import 'invoice_company.dart';

export 'invoice_company.dart' show InvoiceCompany;

/// Where collection stands: off (no collection), a running cycle, the grace
/// days after a notice, or frozen (closed until it pays).
enum StoreBillingStage { off, cycle, grace, frozen }

StoreBillingStage _stageOf(Object? value) => switch (value) {
  'cycle' => StoreBillingStage.cycle,
  'grace' => StoreBillingStage.grace,
  'frozen' => StoreBillingStage.frozen,
  _ => StoreBillingStage.off,
};

DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toLocal() : null;

double _money(Object? value) => (value as num?)?.toDouble() ?? 0;

double? _maybeMoney(Object? value) => (value as num?)?.toDouble();

List<Map<String, dynamic>> _maps(Object? value) => value is List
    ? value
          .whereType<Map>()
          .map((item) => Map<String, dynamic>.from(item))
          .toList()
    : const [];

/// One line of the store's account: a commission, a subscription, an
/// adjustment by the team, or a payment (negative).
class StoreBillingEntry {
  final String id;
  final String kind;
  final double amount;
  final DateTime? at;
  final String storeOrderId;
  final double? goodsPrice;
  final String rateType;
  final double? rateValue;
  final String method;
  final String note;
  final bool voided;

  /// Why it is voided, in the server's words for it: payment_undone,
  /// exemption_undone, or a cancelled delivery's.
  final String voidReason;
  final bool invoiced;

  /// Of «بوصّلها أنا»: 0 because of the free month (an older server does not
  /// say why it is 0: that is the only reason it knew).
  final bool free;

  /// Whether VAT is in [amount]; an older server's own delivery always had it.
  final bool vat;

  const StoreBillingEntry({
    required this.id,
    required this.kind,
    required this.amount,
    this.at,
    this.storeOrderId = '',
    this.goodsPrice,
    this.rateType = '',
    this.rateValue,
    this.method = '',
    this.note = '',
    this.voided = false,
    this.voidReason = '',
    this.invoiced = false,
    this.free = false,
    this.vat = true,
  });

  factory StoreBillingEntry.fromJson(Map<String, dynamic> json) =>
      StoreBillingEntry(
        id: json['id']?.toString() ?? '',
        kind: json['kind']?.toString() ?? '',
        amount: _money(json['amount']),
        at: _date(json['at']),
        storeOrderId: json['storeOrderId']?.toString() ?? '',
        goodsPrice: _maybeMoney(json['goodsPrice']),
        rateType: json['rateType']?.toString() ?? '',
        rateValue: _maybeMoney(json['rateValue']),
        method: json['method']?.toString() ?? '',
        note: json['note']?.toString() ?? '',
        voided: json['voided'] == true,
        voidReason: json['voidReason']?.toString() ?? '',
        invoiced: json['invoiced'] == true,
        free: json['free'] is bool
            ? json['free'] == true
            : _money(json['amount']) == 0,
        vat: json['vat'] == null || _money(json['vat']) > 0,
      );
}

/// An invoice in the list.
class StoreInvoiceSummary {
  final String id;
  final String code;
  final DateTime? issuedAt;
  final double totalDue;
  final double paidAmount;
  final double remaining;
  final bool partial;

  /// Its payment was undone by the team.
  final bool voided;

  const StoreInvoiceSummary({
    required this.id,
    required this.code,
    this.issuedAt,
    this.totalDue = 0,
    this.paidAmount = 0,
    this.remaining = 0,
    this.partial = false,
    this.voided = false,
  });

  factory StoreInvoiceSummary.fromJson(Map<String, dynamic> json) =>
      StoreInvoiceSummary(
        id: json['id']?.toString() ?? '',
        code: json['code']?.toString() ?? '',
        issuedAt: _date(json['issuedAt']),
        totalDue: _money(json['totalDue']),
        paidAmount: _money(json['paidAmount']),
        remaining: _money(json['remaining']),
        partial: json['partial'] == true,
        voided: json['voided'] == true,
      );
}

/// One line of an invoice.
class StoreInvoiceLine {
  final String kind;
  final DateTime? at;
  final double amount;
  final String description;

  const StoreInvoiceLine({
    required this.kind,
    required this.amount,
    this.at,
    this.description = '',
  });

  factory StoreInvoiceLine.fromJson(Map<String, dynamic> json) =>
      StoreInvoiceLine(
        kind: json['kind']?.toString() ?? '',
        at: _date(json['at']),
        amount: _money(json['amount']),
        description: json['description']?.toString() ?? '',
      );
}

/// One row of the invoice's activity summary (received, agreed, ...), with
/// the server's Arabic label for keys the app has no text for.
class StoreInvoiceSummaryRow {
  final String key;
  final String label;
  final int value;

  const StoreInvoiceSummaryRow({
    required this.key,
    this.label = '',
    this.value = 0,
  });

  factory StoreInvoiceSummaryRow.fromJson(Map<String, dynamic> json) =>
      StoreInvoiceSummaryRow(
        key: json['key']?.toString() ?? '',
        label: json['label']?.toString() ?? '',
        value: (json['value'] as num?)?.toInt() ?? 0,
      );
}

/// One order of the invoice's period: agreed with the customer, what it
/// sold and what the platform took on it. The customer by ID only.
class StoreInvoiceOrder {
  final String orderNumber;
  final DateTime? agreedAt;
  final String customerPublicId;
  final String statusKey;
  final String status;
  final double goodsPrice;
  final double commission;
  final double vat;
  final double insurance;

  const StoreInvoiceOrder({
    required this.orderNumber,
    this.agreedAt,
    this.customerPublicId = '',
    this.statusKey = '',
    this.status = '',
    this.goodsPrice = 0,
    this.commission = 0,
    this.vat = 0,
    this.insurance = 0,
  });

  factory StoreInvoiceOrder.fromJson(Map<String, dynamic> json) =>
      StoreInvoiceOrder(
        orderNumber: json['orderNumber']?.toString() ?? '',
        agreedAt: _date(json['agreedAt']),
        customerPublicId: json['customerPublicId']?.toString() ?? '',
        statusKey: json['statusKey']?.toString() ?? '',
        status: json['status']?.toString() ?? '',
        goodsPrice: _money(json['goodsPrice']),
        commission: _money(json['commission']),
        vat: _money(json['vat']),
        insurance: _money(json['insurance']),
      );
}

/// An invoice opened: the store, its lines, what was due, paid and left.
class StoreInvoice {
  final String id;
  final String code;
  final DateTime? issuedAt;
  final String method;

  /// The company's tax details at the top, or null when none are set.
  final InvoiceCompany? company;
  final String storeName;
  final String storePublicId;
  final String storePhone;
  final String storePlace;
  final DateTime? periodFrom;
  final DateTime? periodTo;

  /// The period's activity (empty on invoices issued before it was kept)
  /// and its orders, as on the driver's invoice.
  final List<StoreInvoiceSummaryRow> summary;
  final List<StoreInvoiceOrder> orders;
  final double goodsTotal;
  final List<StoreInvoiceLine> lines;
  final double totalDue;
  final double paidAmount;
  final double remaining;
  final bool partial;

  /// Its payment was undone by the team.
  final bool voided;

  /// The plan when issued (per_order, subscription or ''), the VAT of the
  /// lines with its percent, and the lines' total before it.
  final String plan;
  final double vatPercent;
  final double vatTotal;
  final double totalBeforeVat;

  const StoreInvoice({
    required this.id,
    required this.code,
    this.issuedAt,
    this.method = '',
    this.company,
    this.storeName = '',
    this.storePublicId = '',
    this.storePhone = '',
    this.storePlace = '',
    this.periodFrom,
    this.periodTo,
    this.summary = const [],
    this.orders = const [],
    this.goodsTotal = 0,
    this.lines = const [],
    this.totalDue = 0,
    this.paidAmount = 0,
    this.remaining = 0,
    this.partial = false,
    this.voided = false,
    this.plan = '',
    this.vatPercent = 0,
    this.vatTotal = 0,
    this.totalBeforeVat = 0,
  });

  factory StoreInvoice.fromJson(Map<String, dynamic> json) {
    final store = json['store'];
    return StoreInvoice(
      id: json['id']?.toString() ?? '',
      code: json['code']?.toString() ?? '',
      issuedAt: _date(json['issuedAt']),
      method: json['method']?.toString() ?? '',
      company: InvoiceCompany.fromJson(json['company']),
      storeName: store is Map ? store['name']?.toString() ?? '' : '',
      storePublicId: store is Map ? store['publicId']?.toString() ?? '' : '',
      storePhone: store is Map ? store['phone']?.toString() ?? '' : '',
      storePlace: store is Map
          ? [store['governorate'], store['area']]
                .map((part) => part?.toString() ?? '')
                .where((part) => part.isNotEmpty)
                .join(' - ')
          : '',
      periodFrom: _date(json['periodFrom']),
      periodTo: _date(json['periodTo']),
      summary: _maps(
        json['summaryRows'],
      ).map(StoreInvoiceSummaryRow.fromJson).toList(),
      orders: _maps(json['orders']).map(StoreInvoiceOrder.fromJson).toList(),
      goodsTotal: _money(json['goodsTotal']),
      lines: _maps(json['lines']).map(StoreInvoiceLine.fromJson).toList(),
      totalDue: _money(json['totalDue']),
      paidAmount: _money(json['paidAmount']),
      remaining: _money(json['remaining']),
      partial: json['partial'] == true,
      voided: json['voided'] == true,
      plan: json['plan']?.toString() ?? '',
      vatPercent: _money(json['vatPercent']),
      vatTotal: _money(json['vatTotal']),
      totalBeforeVat: _money(json['totalBeforeVat']),
    );
  }
}

/// The store's account with the platform.
class StoreBilling {
  /// none, subscription or commission.
  final String plan;
  final double? subscriptionAmount;

  /// percent or fixed.
  final String commissionType;
  final double? commissionValue;
  final bool enabled;
  final StoreBillingStage stage;
  final int cycleDays;
  final DateTime? cycleEndsAt;
  final DateTime? graceEndsAt;
  final DateTime? frozenAt;

  /// Wrong codes paused typing them until then.
  final DateTime? codeLockedUntil;

  /// How many hours a payment code works (an older server does not say it).
  final int codeHours;
  final double owed;

  /// What a payment of all of it takes now, from a server that says it.
  final double? payable;
  final List<StoreBillingEntry> entries;
  final List<StoreInvoiceSummary> invoices;

  const StoreBilling({
    this.plan = 'none',
    this.subscriptionAmount,
    this.commissionType = '',
    this.commissionValue,
    this.enabled = false,
    this.stage = StoreBillingStage.off,
    this.cycleDays = 30,
    this.cycleEndsAt,
    this.graceEndsAt,
    this.frozenAt,
    this.codeLockedUntil,
    this.codeHours = 24,
    this.owed = 0,
    this.payable,
    this.entries = const [],
    this.invoices = const [],
  });

  bool get frozen => stage == StoreBillingStage.frozen;

  /// A payment is asked for: its grace days run with one shekel or more
  /// owed, or it is closed until it pays.
  bool get due =>
      frozen || (stage == StoreBillingStage.grace && payableNow >= 1);

  /// The whole shekels to pay now (the owner, 2026-12-23).
  double get payableNow => money.payableNow(owed, payable);

  factory StoreBilling.fromJson(Object? value) {
    if (value is! Map) return const StoreBilling();
    final json = Map<String, dynamic>.from(value);
    return StoreBilling(
      plan: json['plan']?.toString() ?? 'none',
      subscriptionAmount: _maybeMoney(json['subscriptionAmount']),
      commissionType: json['commissionType']?.toString() ?? '',
      commissionValue: _maybeMoney(json['commissionValue']),
      enabled: json['enabled'] == true,
      stage: _stageOf(json['stage']),
      cycleDays: (json['cycleDays'] as num?)?.toInt() ?? 30,
      cycleEndsAt: _date(json['cycleEndsAt']),
      graceEndsAt: _date(json['graceEndsAt']),
      frozenAt: _date(json['frozenAt']),
      codeLockedUntil: _date(json['codeLockedUntil']),
      codeHours: (json['codeHours'] as num?)?.toInt() ?? 24,
      owed: _money(json['owed']),
      payable: _maybeMoney(json['payable']),
      entries: _maps(json['entries']).map(StoreBillingEntry.fromJson).toList(),
      invoices: _maps(
        json['invoices'],
      ).map(StoreInvoiceSummary.fromJson).toList(),
    );
  }
}

/// A payment code the store typed was accepted.
class StoreCodeResult {
  final double amount;
  final double remaining;
  final bool partial;
  final bool unfrozen;
  final String invoiceCode;
  final StoreBilling billing;

  const StoreCodeResult({
    required this.amount,
    required this.remaining,
    required this.billing,
    this.partial = false,
    this.unfrozen = false,
    this.invoiceCode = '',
  });

  factory StoreCodeResult.fromJson(Map<String, dynamic> json) {
    final invoice = json['invoice'];
    return StoreCodeResult(
      amount: _money(json['amount']),
      remaining: _money(json['remaining']),
      partial: json['partial'] == true,
      unfrozen: json['unfrozen'] == true,
      invoiceCode: invoice is Map ? invoice['code']?.toString() ?? '' : '',
      billing: StoreBilling.fromJson(json['billing']),
    );
  }
}
