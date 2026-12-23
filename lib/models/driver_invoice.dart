/// A driver's sales invoice: issued by the server on every commission
/// payment (from the dashboard or with a payment code), for the period since
/// the previous payment. See `GET /api/provider/invoices`.
library;

import 'invoice_company.dart';

double _money(Object? value) => (value as num?)?.toDouble() ?? 0;

int _count(Object? value) => (value as num?)?.toInt() ?? 0;

DateTime? _date(Object? value) =>
    value == null ? null : DateTime.tryParse(value.toString());

/// The activity counts an invoice shows, in display order.
const List<String> driverInvoiceSummaryKeys = [
  'received',
  'offersSent',
  'accepted',
  'completed',
  'rejectedByDriver',
  'notSelected',
  'offersExpired',
  'offersWithdrawn',
  'offersCancelled',
  'revoked',
  'cancelledAfterAcceptance',
];

/// One line of the invoices list.
class DriverInvoiceSummary {
  final String id;
  final String code;
  final DateTime? issuedAt;
  final DateTime? periodFrom;
  final DateTime? periodTo;
  final int ordersCount;
  final double gross;
  final double commission;
  final double paidAmount;
  final String method;
  final bool voided;

  const DriverInvoiceSummary({
    required this.id,
    required this.code,
    this.issuedAt,
    this.periodFrom,
    this.periodTo,
    this.ordersCount = 0,
    this.gross = 0,
    this.commission = 0,
    this.paidAmount = 0,
    this.method = '',
    this.voided = false,
  });

  factory DriverInvoiceSummary.fromJson(Map<String, dynamic> json) {
    return DriverInvoiceSummary(
      id: json['id']?.toString() ?? '',
      code: json['code']?.toString() ?? '',
      issuedAt: _date(json['issuedAt']),
      periodFrom: _date(json['periodFrom']),
      periodTo: _date(json['periodTo']),
      ordersCount: _count(json['ordersCount']),
      gross: _money(json['gross']),
      commission: _money(json['commission']),
      paidAmount: _money(json['paidAmount']),
      method: json['method']?.toString() ?? '',
      voided: json['voided'] == true,
    );
  }
}

/// An order the invoice covers (accepted in the paid period).
class DriverInvoiceOrder {
  final String orderNumber;
  final String type;
  final String typeKey;
  final String description;

  /// The customer's ID. The driver's copy never carries the customer's
  /// name (privacy); the dashboard's copy shows both.
  final String customerPublicId;
  final DateTime? acceptedAt;
  final String status;
  final String statusKey;
  final double price;
  final double commission;
  final double net;

  const DriverInvoiceOrder({
    this.orderNumber = '',
    this.type = '',
    this.typeKey = '',
    this.description = '',
    this.customerPublicId = '',
    this.acceptedAt,
    this.status = '',
    this.statusKey = '',
    this.price = 0,
    this.commission = 0,
    this.net = 0,
  });

  factory DriverInvoiceOrder.fromJson(Map<String, dynamic> json) {
    return DriverInvoiceOrder(
      orderNumber: json['orderNumber']?.toString() ?? '',
      type: json['type']?.toString() ?? '',
      typeKey: json['typeKey']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      customerPublicId: json['customerPublicId']?.toString() ?? '',
      acceptedAt: _date(json['acceptedAt']),
      status: json['status']?.toString() ?? '',
      statusKey: json['statusKey']?.toString() ?? '',
      price: _money(json['price']),
      commission: _money(json['commission']),
      net: _money(json['net']),
    );
  }
}

/// The whole invoice.
class DriverInvoice {
  final String id;
  final String code;
  final DateTime? issuedAt;
  final DateTime? periodFrom;
  final DateTime? periodTo;
  final String method;

  /// The company's tax details at the top, or null when none are set.
  final InvoiceCompany? company;
  final String driverName;
  final String driverPublicId;

  /// The driver's account is verified: the invoice shows the mark.
  final bool driverVerified;
  final Map<String, int> summary;

  /// Part of the period is before the detailed log started: some counts
  /// (orders received, expired or withdrawn offers) may be incomplete.
  final DateTime? partialBefore;
  final List<DriverInvoiceOrder> orders;
  final double gross;
  final double commission;

  /// The plan when issued (per_order or subscription), the VAT inside
  /// [commission] with its percent, and the subscriptions charged.
  final String plan;
  final double commissionBeforeVat;
  final double vat;
  final double vatPercent;
  final double subscription;
  final double adjustment;

  /// The order insurance collected for the platform, less what customers'
  /// debts paid back (services/insurance.js).
  final double insurance;

  /// Paid in part earlier in the period, already taken off [totalDue]
  /// (0 from an older server, which leaves it out).
  final double partialPaid;
  final double totalDue;
  final double net;
  final double paidAmount;
  final double remaining;
  final bool voided;

  const DriverInvoice({
    required this.id,
    required this.code,
    this.issuedAt,
    this.periodFrom,
    this.periodTo,
    this.method = '',
    this.company,
    this.driverName = '',
    this.driverPublicId = '',
    this.driverVerified = false,
    this.summary = const {},
    this.partialBefore,
    this.orders = const [],
    this.gross = 0,
    this.commission = 0,
    this.plan = 'per_order',
    this.commissionBeforeVat = 0,
    this.vat = 0,
    this.vatPercent = 0,
    this.subscription = 0,
    this.adjustment = 0,
    this.insurance = 0,
    this.partialPaid = 0,
    this.totalDue = 0,
    this.net = 0,
    this.paidAmount = 0,
    this.remaining = 0,
    this.voided = false,
  });

  factory DriverInvoice.fromJson(Map<String, dynamic> json) {
    final driver = json['driver'] is Map
        ? Map<String, dynamic>.from(json['driver'] as Map)
        : const <String, dynamic>{};
    final summary = json['summary'] is Map
        ? Map<String, dynamic>.from(json['summary'] as Map)
        : const <String, dynamic>{};
    final orders = json['orders'] is List ? json['orders'] as List : const [];
    return DriverInvoice(
      id: json['id']?.toString() ?? '',
      code: json['code']?.toString() ?? '',
      issuedAt: _date(json['issuedAt']),
      periodFrom: _date(json['periodFrom']),
      periodTo: _date(json['periodTo']),
      method: json['method']?.toString() ?? '',
      company: InvoiceCompany.fromJson(json['company']),
      driverName: driver['name']?.toString() ?? '',
      driverPublicId: driver['publicId']?.toString() ?? '',
      driverVerified: json['driverVerified'] == true,
      summary: {
        for (final key in driverInvoiceSummaryKeys) key: _count(summary[key]),
      },
      partialBefore: _date(json['partialBefore']),
      orders: orders
          .whereType<Map>()
          .map(
            (order) =>
                DriverInvoiceOrder.fromJson(Map<String, dynamic>.from(order)),
          )
          .toList(),
      gross: _money(json['gross']),
      commission: _money(json['commission']),
      plan: json['plan'] == 'subscription' ? 'subscription' : 'per_order',
      commissionBeforeVat: json['commissionBeforeVat'] == null
          ? _money(json['commission'])
          : _money(json['commissionBeforeVat']),
      vat: _money(json['vat']),
      vatPercent: _money(json['vatPercent']),
      subscription: _money(json['subscription']),
      adjustment: _money(json['adjustment']),
      insurance: _money(json['insurance']),
      partialPaid: _money(json['partialPaid']),
      totalDue: _money(json['totalDue']),
      net: _money(json['net']),
      paidAmount: _money(json['paidAmount']),
      remaining: _money(json['remaining']),
      voided: json['voided'] == true,
    );
  }
}
