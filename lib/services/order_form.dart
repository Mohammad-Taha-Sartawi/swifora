/// The new order form, one per type (the owner, 2026-12-18): a product asks
/// what to bring and from which shop; a ride asks from where, to where and
/// how many ride; goods ask from where, to where, what, how big and whether
/// loading help is wanted.
///
/// The answers go to the server apart ([fields]) and also written out in
/// the description ([description]), so drivers on older apps read them too.
class OrderForm {
  final String type;

  /// The customer's own words: what to bring, the goods, or a note.
  final String details;
  final String location;
  final String pickup;
  final Map<String, double>? pickupPoint;
  final int? passengers;

  /// A ride: the car the customer requires (the owner, 2026-12-21):
  /// public, private or both ([vehicleKinds]).
  final String? vehicleKind;
  final String? goodsSize;
  final bool loadingHelp;
  final String shopName;

  const OrderForm({
    required this.type,
    required this.details,
    required this.location,
    this.pickup = '',
    this.pickupPoint,
    this.passengers,
    this.vehicleKind,
    this.goodsSize,
    this.loadingHelp = false,
    this.shopName = '',
  });

  static const vehicleKinds = ['public', 'private', 'any'];

  static const _vehicleNames = {
    'public': 'مركبة عمومية',
    'private': 'مركبة خاصة',
    'any': 'عمومية أو خاصة',
  };

  static const goodsSizes = ['small', 'medium', 'large'];
  static const maxPassengers = 4;

  /// Same limit as the server (orders.js).
  static const maxDescription = 2000;

  static const _sizeNames = {
    'small': 'صغيرة',
    'medium': 'وسط',
    'large': 'كبيرة (بدها سيارة كبيرة)',
  };

  static String passengersText(int count) =>
      count >= maxPassengers ? '$maxPassengers أو أكثر' : '$count';

  /// The description every driver's app shows.
  String get description {
    final lines = switch (type) {
      'people' => [
        'من: $pickup',
        'إلى: $location',
        if (passengers != null) 'عدد الركاب: ${passengersText(passengers!)}',
        if (vehicleKind != null)
          'نوع المركبة: ${_vehicleNames[vehicleKind] ?? vehicleKind}',
        if (details.isNotEmpty) 'ملاحظة: $details',
      ],
      'goods' => [
        'من: $pickup',
        'إلى: $location',
        'البضاعة: $details',
        if (goodsSize != null) 'الحجم: ${_sizeNames[goodsSize] ?? goodsSize}',
        if (loadingHelp) 'بدّه مساعدة بالتحميل',
      ],
      _ => [details, if (shopName.isNotEmpty) 'من محل: $shopName'],
    };
    final text = lines.join('\n').trim();
    return text.length > maxDescription
        ? text.substring(0, maxDescription)
        : text;
  }

  /// The answers as the server takes them, for this type only.
  Map<String, Object?> get fields => {
    'details': details,
    if (type == 'people' || type == 'goods') ...{
      'pickup': pickup,
      'pickupPoint': ?pickupPoint,
    },
    if (type == 'people') ...{
      'passengers': passengers,
      'vehicleKind': vehicleKind,
    },
    if (type == 'goods') ...{
      'goodsSize': goodsSize,
      'loadingHelp': loadingHelp,
    },
    if (type == 'product') 'shopName': shopName,
  };
}
