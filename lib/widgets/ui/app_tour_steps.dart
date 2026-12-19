import 'package:flutter/material.dart';

import 'app_tour.dart';

/// The steps of the app's tour for each kind of account (the owner,
/// 2026-12-17). Each lights a button of the home screen by its key; one not
/// on the screen (no shop yet, no order on its way) is left out.
abstract final class AppTourSteps {
  static const _account = AppTourStep(
    target: Key('nav_nav_account'),
    titleAr: 'حسابي',
    titleEn: 'My account',
    bodyAr:
        'بياناتك والإعدادات واللغة. ومن هون بترجع تشوف هالشرح وقت ما بدك من «دليل الاستخدام».',
    bodyEn:
        'Your details, settings and language. «How to use the app» here shows this tour again any time.',
  );

  static const _support = AppTourStep(
    target: Key('headerSupportButton'),
    titleAr: 'الدعم',
    titleEn: 'Support',
    bodyAr:
        'إذا واجهتك مشكلة أو عندك سؤال، احكي معنا من هون وفريق سويفورا بيرد عليك.',
    bodyEn:
        'A problem or a question? Write to us here and the Swifora team answers.',
  );

  static const customer = <AppTourStep>[
    AppTourStep(
      target: Key('createOrderCta'),
      titleAr: 'اطلب توصيل',
      titleEn: 'Order a delivery',
      bodyAr:
          'من هون بتطلب سائق: بتكتب من وين لوين وشو بدك، والسائقين القريبين بيبعتولك أسعارهم، وإنت بتختار.',
      bodyEn:
          'Ask for a driver: say from where to where and what, drivers nearby send their prices, and you choose.',
    ),
    AppTourStep(
      target: Key('shopEntryRow'),
      titleAr: 'تسوّق من المتاجر',
      titleEn: 'Shop from stores',
      bodyAr:
          'المتاجر اللي قربك وأصنافها. بتطلب منها، والمتجر بيجهّز طلبك وسائق بيوصّله لعندك.',
      bodyEn:
          'Stores near you and what they sell. Order, the store prepares it and a driver brings it.',
    ),
    AppTourStep(
      target: Key('nearbyDriversTile'),
      titleAr: 'السائقين القريبين',
      titleEn: 'Drivers nearby',
      bodyAr: 'قديش سائق متاح حواليك هلأ.',
      bodyEn: 'How many drivers are free around you right now.',
    ),
    AppTourStep(
      target: Key('offersRow'),
      titleAr: 'عروض أسعار السائقين',
      titleEn: 'Drivers\' prices',
      bodyAr:
          'بعد ما تطلب، أسعار السائقين بتوصل هون. افتحها واختار العرض اللي بناسبك.',
      bodyEn:
          'After you order, the drivers\' prices arrive here. Open them and pick one.',
    ),
    AppTourStep(
      target: Key('inProgressRow'),
      titleAr: 'طلبات جاري العمل عليها',
      titleEn: 'Orders in progress',
      bodyAr: 'تابع طلبك والسائق ع الخريطة لحد ما يوصلك.',
      bodyEn: 'Follow your order and the driver on the map until it arrives.',
    ),
    AppTourStep(
      target: Key('customerStoreOrdersRow'),
      titleAr: 'طلباتي من المتاجر',
      titleEn: 'My store orders',
      bodyAr: 'طلباتك من المتاجر ووين وصلت: عند المتجر، مع السائق، أو وصلت.',
      bodyEn:
          'Your orders from stores and where they are: at the store, with the driver, or delivered.',
    ),
    _support,
    AppTourStep(
      target: Key('headerReportButton'),
      titleAr: 'الإبلاغ',
      titleEn: 'Report',
      bodyAr: 'إذا صار إشي مش منيح مع سائق أو متجر، بلّغنا من هون.',
      bodyEn: 'Something went wrong with a driver or a store? Tell us here.',
    ),
    AppTourStep(
      target: Key('nav_nav_orders'),
      titleAr: 'طلباتي',
      titleEn: 'My orders',
      bodyAr: 'كل طلباتك، الحالية والقديمة.',
      bodyEn: 'All your orders, current and past.',
    ),
    AppTourStep(
      target: Key('nav_nav_notifications'),
      titleAr: 'الإشعارات',
      titleEn: 'Notifications',
      bodyAr: 'كل جديد عن طلباتك ورسائل فريق سويفورا.',
      bodyEn: 'News about your orders and messages from the Swifora team.',
    ),
    _account,
  ];

  static const driver = <AppTourStep>[
    AppTourStep(
      target: Key('providerAvailabilityToggle'),
      titleAr: 'متاح أو مش متاح',
      titleEn: 'Available or not',
      bodyAr: 'شغّله لما تكون جاهز تشتغل عشان توصلك الطلبات، وطفّيه لما توقف.',
      bodyEn:
          'Turn it on when you are ready to work so orders reach you; off when you stop.',
    ),
    AppTourStep(
      target: Key('viewRequestsButton'),
      titleAr: 'عرض الطلبات',
      titleEn: 'View requests',
      bodyAr:
          'الطلبات الجديدة حواليك. افتح الطلب وابعت سعرك، وإذا الزبون اختارك بيوصلك إشعار.',
      bodyEn:
          'New orders around you. Open one and send your price; you are told if the customer picks you.',
    ),
    AppTourStep(
      target: Key('statActiveOrders'),
      titleAr: 'توصيل نشط',
      titleEn: 'Active delivery',
      bodyAr:
          'الطلب اللي شغّال عليه هلأ: الاستلام، بدء التوصيل، وبالآخر رمز التسليم من الزبون.',
      bodyEn:
          'The order you are on now: pick-up, start the delivery, and at the end the customer\'s code.',
    ),
    AppTourStep(
      target: Key('providerWorkHours'),
      titleAr: 'مواعيد دوامي',
      titleEn: 'My work hours',
      bodyAr: 'حدّد أيامك وساعاتك، وتوفّرك بيشتغل ويطفى لحاله.',
      bodyEn: 'Set your days and hours and your availability follows them.',
    ),
    AppTourStep(
      target: Key('driverCommissionCard'),
      titleAr: 'عمولة المنصة',
      titleEn: 'Platform commission',
      bodyAr: 'قديش عليك للمنصة، وكيف تدفع، وفواتيرك.',
      bodyEn: 'What you owe the platform, how to pay, and your invoices.',
    ),
    AppTourStep(
      target: Key('earningsHistoryRow'),
      titleAr: 'سجل الأرباح',
      titleEn: 'Earnings history',
      bodyAr: 'طلباتك وأرباحك وعمولة المنصة لآخر 12 شهر.',
      bodyEn: 'Your orders, earnings and commission for the last 12 months.',
    ),
    _support,
    AppTourStep(
      target: Key('nav_nav_requests'),
      titleAr: 'الطلبات',
      titleEn: 'Orders',
      bodyAr: 'كل طلباتك: النشطة والمكتملة والمرفوضة.',
      bodyEn: 'All your orders: active, completed and declined.',
    ),
    AppTourStep(
      target: Key('nav_nav_earnings'),
      titleAr: 'الأرباح',
      titleEn: 'Earnings',
      bodyAr: 'أرباحك بالتفصيل.',
      bodyEn: 'Your earnings in detail.',
    ),
    _account,
  ];

  static const store = <AppTourStep>[
    AppTourStep(
      target: Key('storeOpenSwitch'),
      titleAr: 'المتجر مفتوح للطلبات',
      titleEn: 'Open for orders',
      bodyAr:
          'لما يكون مفتوح، الزبائن بيقدروا يطلبوا منك. سكّره وقت ما بدك توقف تستقبل طلبات.',
      bodyEn:
          'While open, customers can order from you. Close it whenever you stop taking orders.',
    ),
    AppTourStep(
      target: Key('storeNewOrdersRow'),
      titleAr: 'الطلبات الجديدة',
      titleEn: 'New orders',
      bodyAr:
          'الطلبات اللي بتستنى ردك: شوف الأصناف، أكّد السعر، وابدأ التجهيز.',
      bodyEn:
          'Orders waiting for you: check the items, confirm the price and start preparing.',
    ),
    AppTourStep(
      target: Key('storePreparingOrdersRow'),
      titleAr: 'قيد التحضير',
      titleEn: 'Being prepared',
      bodyAr:
          'لما يوصل السائق، أعطيه رمز التسليم اللي بيطلع عندك بالطلب، بس بعد ما يدفع ثمن البضاعة.',
      bodyEn:
          'When the driver comes, give them the hand-over code shown on the order, only after they pay for the goods.',
    ),
    AppTourStep(
      target: Key('storeWithDriverOrdersRow'),
      titleAr: 'مع السائق',
      titleEn: 'With the driver',
      bodyAr: 'طلبات طلعت مع السائق وبطريقها للزبون.',
      bodyEn: 'Orders that left with the driver on their way to the customer.',
    ),
    AppTourStep(
      target: Key('storeCatalogRow'),
      titleAr: 'قائمتي',
      titleEn: 'My menu',
      bodyAr: 'أصنافك وأسعارها وصورها، اللي بيشوفها الزبون بصفحة متجرك.',
      bodyEn: 'Your items, prices and photos, as customers see them.',
    ),
    AppTourStep(
      target: Key('storeBillingRow'),
      titleAr: 'حسابي مع المنصة',
      titleEn: 'My account with the platform',
      bodyAr: 'قديش عليك للمنصة وكيف تدفع.',
      bodyEn: 'What you owe the platform and how to pay.',
    ),
    AppTourStep(
      target: Key('storeInfoTile'),
      titleAr: 'معلومات المتجر',
      titleEn: 'Store details',
      bodyAr: 'الهاتف والموقع وكلمة المرور.',
      bodyEn: 'Phone, location and password.',
    ),
    AppTourStep(
      target: Key('storeSupportButton'),
      titleAr: 'الدعم',
      titleEn: 'Support',
      bodyAr:
          'إذا واجهتك مشكلة أو عندك سؤال، احكي معنا من هون وفريق سويفورا بيرد عليك.',
      bodyEn:
          'A problem or a question? Write to us here and the Swifora team answers.',
    ),
    AppTourStep(
      target: Key('nav_nav_store_orders'),
      titleAr: 'الطلبات',
      titleEn: 'Orders',
      bodyAr: 'كل طلبات متجرك بمكان واحد.',
      bodyEn: 'All your store\'s orders in one place.',
    ),
    AppTourStep(
      target: Key('nav_nav_notifications'),
      titleAr: 'الإشعارات',
      titleEn: 'Notifications',
      bodyAr: 'كل جديد عن طلباتك ورسائل فريق سويفورا.',
      bodyEn: 'News about your orders and messages from the Swifora team.',
    ),
    _account,
  ];
}
