import 'package:flutter/material.dart';

class AppLocalization {
  final Locale locale;
  AppLocalization(this.locale);

  static bool _isAr(Locale l) => l.languageCode == 'ar';

  static String of(BuildContext context) {
    final loc = Localizations.localeOf(context).languageCode;
    return loc;
  }

  static bool isArabic(BuildContext context) => of(context) == 'ar';

  // Centralized string lookup
  static String get(BuildContext context, String key) {
    final ar = _isAr(Localizations.localeOf(context));
    return _strings[key]?[ar ? 'ar' : 'en'] ?? key;
  }

  /// The text of [key] in [languageCode] ('ar' or 'en'), whatever the app's
  /// language: for words sent to the server that others read.
  static String getForLanguage(String languageCode, String key) =>
      _strings[key]?[languageCode == 'ar' ? 'ar' : 'en'] ?? key;

  static final Map<String, Map<String, String>> _strings = {
    // Sign in with Google
    'continue_with_google': {
      'ar': 'المتابعة باستخدام Google',
      'en': 'Continue with Google',
    },
    // Sign in with Apple (iPhone)
    'continue_with_apple': {
      'ar': 'المتابعة باستخدام Apple',
      'en': 'Continue with Apple',
    },
    'apple_sign_in_failed': {
      'ar': 'تعذّر تسجيل الدخول عبر Apple. حاول مرة أخرى.',
      'en': "Couldn't sign in with Apple. Please try again.",
    },
    'or_divider': {'ar': 'أو', 'en': 'or'},
    'google_sign_in_failed': {
      'ar': 'تعذّر تسجيل الدخول عبر Google. حاول مرة أخرى.',
      'en': "Couldn't sign in with Google. Please try again.",
    },
    'google_complete_title': {'ar': 'إكمال التسجيل', 'en': 'Complete sign-up'},
    'google_complete_hint_customer': {
      'ar': 'خطوة أخيرة: أضف رقم هاتفك ومنطقتك ليصلك السائقون.',
      'en': 'One last step: add your phone and area so drivers can reach you.',
    },
    'google_complete_hint_driver': {
      'ar':
          'أكمل بيانات السائق: الهاتف والمحافظة والمدينة ونوع الخدمات. يُراجع طلبك من الإدارة قبل التفعيل.',
      'en':
          'Complete your driver details: phone, governorate, city and services. Your request is reviewed before activation.',
    },
    'google_complete_submit_customer': {
      'ar': 'إنشاء الحساب',
      'en': 'Create account',
    },
    'google_complete_submit_driver': {
      'ar': 'إرسال طلب التسجيل',
      'en': 'Send sign-up request',
    },
    'name_invalid': {
      'ar': 'اكتب الاسم الكامل (من حرفين إلى 80 حرفاً)',
      'en': 'Enter the full name (2 to 80 characters)',
    },
    'something_went_wrong': {
      'ar': 'تعذّر إتمام الطلب. حاول مرة أخرى.',
      'en': 'Something went wrong. Please try again.',
    },
    'contact_need_email_or_phone': {
      'ar': 'أدخل بريداً إلكترونياً أو رقم هاتف لنرد عليك',
      'en': 'Enter an email or a phone number so we can reply',
    },
    'phone_invalid_hint': {
      'ar':
          'رقم غير صحيح. أدخل رقم جوال من 10 أرقام يبدأ بـ 05، مثل 0599123456',
      'en':
          'Invalid number. Enter a 10-digit mobile number starting with 05, e.g. 0599123456',
    },
    'email_incomplete': {
      'ar': 'البريد غير صحيح. اكتبه كاملاً، مثل name@gmail.com',
      'en': 'Invalid email. Enter the full address, e.g. name@gmail.com',
    },
    'email_typo': {
      'ar': 'يبدو أن في البريد خطأً إملائياً. هل تقصد %s؟',
      'en': 'This email looks misspelled. Did you mean %s?',
    },
    // Privacy policy and terms of use
    'privacy_policy': {'ar': 'سياسة الخصوصية', 'en': 'Privacy policy'},
    'terms_of_use': {'ar': 'شروط الاستخدام', 'en': 'Terms of use'},
    'legal_load_failed': {
      'ar': 'تعذّر تحميل النص. تحقق من الاتصال وحاول مرة أخرى.',
      'en': "Couldn't load the text. Check your connection and try again.",
    },
    'legal_not_published': {
      'ar': 'لم يُنشر هذا النص بعد.',
      'en': "This text hasn't been published yet.",
    },
    'legal_updated_at': {'ar': 'آخر تحديث: %s', 'en': 'Last updated: %s'},
    // Ratings: clear numbered stars; customer rating for drivers
    'rating_word_1': {'ar': 'سيء جداً', 'en': 'Very poor'},
    'rating_word_2': {'ar': 'سيء', 'en': 'Poor'},
    'rating_word_3': {'ar': 'مقبول', 'en': 'Okay'},
    'rating_word_4': {'ar': 'جيد جداً', 'en': 'Very good'},
    'rating_word_5': {'ar': 'ممتاز', 'en': 'Excellent'},
    'rating_value_of_five': {'ar': '%d من 5', 'en': '%d out of 5'},
    'rating_pick_hint': {
      'ar': 'اضغط على نجمة: 1 الأقل و5 الأفضل',
      'en': 'Tap a star: 1 is lowest, 5 is best',
    },
    'rating_send': {'ar': 'إرسال التقييم', 'en': 'Send rating'},
    'positive_ratings_by_drivers': {
      'ar': 'أعجب به %d سائق',
      'en': 'Liked by %d drivers',
    },
    'customer_no_ratings': {
      'ar': 'زبون جديد — لا توجد تقييمات بعد',
      'en': 'New customer — no ratings yet',
    },
    // Home: availability, broadcast pop-up
    'broadcast_confirm': {'ar': 'تم', 'en': 'OK'},
    'broadcast_picture': {'ar': 'صورة الرسالة', 'en': 'Message picture'},
    // A newer version of the app in Google Play or the App Store
    // (widgets/ui/app_update_gate.dart).
    'app_update_now': {'ar': 'تحديث الآن', 'en': 'Update now'},
    'app_update_later': {'ar': 'لاحقاً', 'en': 'Later'},
    'app_update_default_title': {
      'ar': 'تحديث جديد متوفر',
      'en': 'A new update is available',
    },
    'app_update_default_body': {
      'ar':
          'نسخة جديدة من سويفورا متوفرة بالمتجر. حدّث التطبيق لتحصل على أحدث الميزات والإصلاحات.',
      'en':
          'A new version of Swifora is available in the store. Update the app to get the latest features and fixes.',
    },
    'app_update_required_note': {
      'ar': 'هذا التحديث مطلوب لمتابعة استخدام التطبيق.',
      'en': 'This update is required to keep using the app.',
    },
    'app_update_store_failed': {
      'ar':
          'تعذر فتح المتجر. افتح متجر التطبيقات (Google Play أو App Store) وابحث عن Swifora.',
      'en':
          'Could not open the store. Open Google Play or the App Store and search for Swifora.',
    },
    // Maintenance mode, switched on in the dashboard
    // (screens/maintenance_screen.dart).
    'maintenance_title': {
      'ar': 'التطبيق قيد الصيانة',
      'en': 'Swifora is under maintenance',
    },
    'maintenance_default_message': {
      'ar': 'نعمل على تحسين الخدمة، نعود خلال وقت قصير.',
      'en': 'We are improving the service and will be back shortly.',
    },
    'maintenance_note': {
      'ar': 'بياناتك محفوظة، وستعود إلى حيث كنت عند انتهاء الصيانة.',
      'en':
          'Your data is safe. You will return to where you were once maintenance ends.',
    },
    'maintenance_retry': {'ar': 'حاول مرة أخرى', 'en': 'Try again'},
    'maintenance_still_on': {
      'ar': 'ما زالت الصيانة جارية. يُرجى المحاولة مرة أخرى بعد قليل.',
      'en': 'Maintenance is still in progress. Please try again shortly.',
    },
    'maintenance_no_connection': {
      'ar': 'تعذّر الاتصال بالخادم. تحقق من اتصالك بالإنترنت وحاول مرة أخرى.',
      'en': 'Could not reach the server. Check your connection and try again.',
    },
    'broadcast_confirm_in': {'ar': '%s (%d)', 'en': '%s (%d)'},
    'availability_title': {'ar': 'استقبال الطلبات', 'en': 'Receiving orders'},
    'availability_on_short': {
      'ar': 'مفعّل — تصلك الطلبات الجديدة',
      'en': 'On — new orders reach you',
    },
    'availability_off_short': {
      'ar': 'متوقف — لن تصلك طلبات جديدة',
      'en': 'Paused — no new orders',
    },
    // UX safety: confirmations
    'accept_offer_confirm_title': {
      'ar': 'قبول هذا العرض؟',
      'en': 'Accept this offer?',
    },
    'accept_offer_confirm_message': {
      'ar': 'ستقبل عرض %s بسعر %s. بعد القبول يبدأ السائق بتنفيذ طلبك.',
      'en':
          'You\'re accepting %s\'s offer of %s. After you accept, the driver starts on your order.',
    },
    'accept_offer_confirm': {'ar': 'قبول العرض', 'en': 'Accept offer'},
    'driver_generic': {'ar': 'السائق', 'en': 'the driver'},
    'approve_delivery_confirm_title': {
      'ar': 'تأكيد استلام الطلب؟',
      'en': 'Confirm you received the order?',
    },
    'approve_delivery_confirm_message': {
      'ar':
          'أكّد فقط إذا وصلك الطلب. بعد التأكيد يُغلق الطلب ولا يمكن التراجع.',
      'en':
          'Only confirm if your order has arrived. Once confirmed, the order is closed and this can\'t be undone.',
    },
    'start_delivery_confirm_title': {
      'ar': 'بدء التوصيل الآن؟',
      'en': 'Start the delivery now?',
    },
    'start_delivery_confirm_message': {
      'ar':
          'سيعرف الزبون أنك في الطريق، ولن تستطيع قبول طلب آخر حتى تنتهي من هذا الطلب.',
      'en':
          'The customer will see that you\'re on your way, and you can\'t take another order until this one is done.',
    },
    // Android's persistent notification while the driver's location is
    // shared with the customer during a delivery (also in the background).
    'delivery_location_notice_title': {
      'ar': 'توصيل جارٍ',
      'en': 'Delivery in progress',
    },
    'delivery_location_notice_text': {
      'ar': 'سويفورا تشارك موقعك مع الزبون أثناء التوصيل',
      'en':
          'Swifora is sharing your location with the customer during the delivery',
    },
    'delivery_location_notice_channel': {
      'ar': 'الموقع أثناء التوصيل',
      'en': 'Location during delivery',
    },
    'chat_with_customer': {
      'ar': 'محادثة الزبون',
      'en': 'Chat with the customer',
    },
    'chat_with_driver': {'ar': 'محادثة السائق', 'en': 'Chat with the driver'},
    'chat_with_store': {'ar': 'محادثة المتجر', 'en': 'Chat with the store'},
    'store_chat_button': {'ar': 'محادثة المتجر', 'en': 'Chat with the store'},
    'store_chat_button_customer': {
      'ar': 'محادثة الزبون',
      'en': 'Chat with the customer',
    },
    'store_chat_unread': {'ar': 'رسائل جديدة', 'en': 'New messages'},
    'store_contact_pickup': {
      'ar': 'المتجر (الاستلام منه)',
      'en': 'Store (pick up here)',
    },
    'store_contact_call_store': {'ar': 'اتصل بالمتجر', 'en': 'Call the store'},
    'store_contact_driver': {
      'ar': 'السائق الذي يوصل الطلب',
      'en': 'The driver delivering it',
    },
    'store_contact_call_driver': {
      'ar': 'اتصل بالسائق',
      'en': 'Call the driver',
    },
    'store_chat_read_only': {'ar': 'قراءة المحادثة', 'en': 'Read the chat'},
    'store_chat_price_note': {
      'ar':
          'ما تتفقان عليه في المحادثة لا يغيّر السعر الذي كتبه المتجر. تنتهي المحادثة عندما يصبح الطلب جاهزاً للتسليم.',
      'en':
          'What you agree on in the chat does not change the price the store wrote. The chat ends when the order is ready for pickup.',
    },
    'store_chat_closed': {
      'ar':
          'انتهت محادثة المتجر لهذا الطلب: يمكنك قراءتها فقط. بعد التجهيز تتم المحادثة مع السائق.',
      'en':
          'The store chat for this order has ended: you can only read it. After it is ready, you chat with the driver.',
    },
    'store_chat_empty_store': {
      'ar': 'إذا احتجت توضيحاً أو لم يتوفر غرض، اسأل الزبون هنا.',
      'en':
          'If you need details or an item is not available, ask the customer here.',
    },
    'store_chat_empty_customer': {
      'ar': 'يمكنك مراسلة المتجر هنا بخصوص طلبك حتى يصبح جاهزاً.',
      'en':
          'You can message the store about your order here until it is ready.',
    },
    'qr_store_item_unavailable': {
      'ar': 'هذا الغرض غير متوفر، هل يناسبك بديل؟',
      'en': 'This item is not available. Would a substitute work for you?',
    },
    'qr_store_confirm_details': {
      'ar': 'ممكن توضّح لي الطلب أكثر؟',
      'en': 'Could you tell me more about the order?',
    },
    'qr_store_preparing': {
      'ar': 'نجهّز طلبك الآن',
      'en': 'We are preparing your order now',
    },
    'qr_store_any_substitute': {
      'ar': 'أي بديل مناسب لا مشكلة',
      'en': 'Any suitable substitute is fine',
    },
    'qr_store_no_substitute': {
      'ar': 'بدون بديل، شكراً',
      'en': 'No substitute, thank you',
    },
    'order_chat_price_note': {
      'ar': 'ما تتفقان عليه في المحادثة لا يغيّر سعر الطلب في التطبيق.',
      'en':
          'What you agree on in the chat does not change the order price in the app.',
    },
    'order_chat_closed': {
      'ar': 'انتهى الطلب: يمكنك قراءة المحادثة فقط.',
      'en': 'The order is closed: you can only read this chat.',
    },
    'order_chat_empty_title': {
      'ar': 'لا توجد رسائل بعد',
      'en': 'No messages yet',
    },
    'order_chat_empty_provider': {
      'ar': 'إذا لم يتوفر الطلب كما هو أو احتجت توضيحاً، اسأل الزبون هنا.',
      'en':
          'If the order is not available as it is, or you need details, ask the customer here.',
    },
    'order_chat_empty_customer': {
      'ar': 'يمكنك مراسلة السائق هنا بخصوص طلبك.',
      'en': 'You can message the driver about your order here.',
    },
    'order_chat_load_failed': {
      'ar': 'تعذر تحميل المحادثة. تحقق من الاتصال وحاول مرة أخرى.',
      'en': 'Could not load the chat. Check your connection and try again.',
    },
    'order_chat_hint': {'ar': 'اكتب رسالة', 'en': 'Write a message'},
    'order_chat_attach': {'ar': 'إرسال صورة', 'en': 'Send a picture'},
    'order_chat_camera': {'ar': 'التقاط صورة', 'en': 'Take a picture'},
    'order_chat_gallery': {
      'ar': 'اختيار من المعرض',
      'en': 'Choose from the gallery',
    },
    'order_chat_image': {
      'ar': 'صورة، اضغط لتكبيرها',
      'en': 'Picture, tap to enlarge',
    },
    'order_chat_image_failed': {
      'ar': 'تعذر عرض الصورة',
      'en': 'Could not show the picture',
    },
    'order_chat_pick_failed': {
      'ar': 'تعذر فتح الكاميرا أو المعرض. تحقق من صلاحيات التطبيق.',
      'en': 'Could not open the camera or gallery. Check the app permissions.',
    },
    'qr_item_unavailable': {
      'ar': 'الغرض غير متوفر، هل تريد بديلاً؟',
      'en': 'The item is not available. Do you want a substitute?',
    },
    'qr_on_the_way': {
      'ar': 'أنا في الطريق إليك',
      'en': 'I am on my way to you',
    },
    'qr_arrived': {
      'ar': 'وصلت، أنا عند الباب',
      'en': 'I have arrived, I am at the door',
    },
    'qr_ok_thanks': {'ar': 'تمام، شكراً لك', 'en': 'OK, thank you'},
    'qr_coming_now': {'ar': 'أنا قادم الآن', 'en': 'I am coming now'},
    'qr_wait_minute': {
      'ar': 'انتظرني دقيقة من فضلك',
      'en': 'Please wait a minute',
    },
    'cannot_deliver_chat_hint': {
      'ar':
          'جرّب أولاً مراسلة الزبون من زر «محادثة الزبون»، فقد يقبل بديلاً أو يرد عليك.',
      'en':
          'Try messaging the customer first with "Chat with the customer": they may accept a substitute or answer you.',
    },
    'cannot_deliver': {'ar': 'لا أستطيع التوصيل', 'en': "I can't deliver"},
    'delivery_problem': {'ar': 'مشكلة في التوصيل', 'en': 'Delivery problem'},
    'cannot_deliver_message': {
      'ar':
          'سيعود الطلب للزبون ليختار سائقاً آخر، ولن يظهر لك مرة أخرى. يُسأل الزبون إن كان الطلب قد وصله. عدد المرات المسموح بها محدود.',
      'en':
          'The order goes back to the customer to choose another driver, and you will not see it again. The customer is asked whether it arrived. You can use this a limited number of times.',
    },
    'delivery_problem_message': {
      'ar':
          'إن كان الزبون لا يرد تنتظره 10 دقائق. طلب المتجر تعيده بعدها للمتجر فيعطيك رمز الاسترجاع، وغيره يتابعه فريق سويفورا معك ومع الزبون. يُحسب من عدد المرات المسموح بها.',
      'en':
          'If the customer does not answer you wait 10 minutes. A store order then goes back to the store, which gives you the return code; other orders are followed by the team. It counts toward your limited number of times.',
    },
    'return_reason_title': {'ar': 'السبب', 'en': 'Reason'},
    'return_reason_customer_unreachable': {
      'ar': 'الزبون لا يرد',
      'en': 'The customer does not answer',
    },
    'return_reason_customer_refused': {
      'ar': 'الزبون رفض الاستلام',
      'en': 'The customer refused the order',
    },
    'return_reason_item_unavailable': {
      'ar': 'الغرض غير متوفر',
      'en': 'The item is not available',
    },
    'return_reason_vehicle_breakdown': {
      'ar': 'عطل في المركبة',
      'en': 'Vehicle breakdown',
    },
    'return_reason_other': {'ar': 'سبب آخر', 'en': 'Another reason'},
    'return_reason_other_hint': {
      'ar': 'اكتب شو السبب',
      'en': 'Write the reason',
    },
    'cannot_deliver_limit_note': {
      'ar':
          'استخدمت خيار «لا أستطيع التوصيل» كل المرات المسموح بها حالياً. لأي مشكلة في هذا الطلب تواصل مع الدعم.',
      'en':
          "You used \"I can't deliver\" as many times as allowed for now. For a problem with this order, contact support.",
    },
    'cannot_deliver_use': {
      'ar': 'استعملته {used} من {limit} خلال آخر {days}.',
      'en': 'Used {used} of {limit} in the last {days}.',
    },
    'delivery_issue_note': {
      'ar':
          'أبلغ السائق عن مشكلة في توصيل طلبك (%s). فريق سويفورا يتابع الموضوع ويتواصل معك.',
      'en':
          'The driver reported a problem delivering your order (%s). The Swifora team is following it up and will contact you.',
    },
    'delivery_issue_unreachable': {
      'ar':
          'حاول السائق الوصول إليك ولم يتمكن. ردّ على هاتفك أو راسله من محادثة الطلب الآن: بعد 10 دقائق قد تُعاد الطلبية ويُسجَّل ذلك على حسابك.',
      'en':
          'The driver tried to reach you and could not. Answer your phone or message them in the order chat now: after 10 minutes the order may be taken back and this is recorded on your account.',
    },
    'delivery_return_question': {
      'ar': 'أبلغ السائق أنه لا يستطيع توصيل طلبك (%s). هل وصلك الطلب؟',
      'en':
          'The driver said they cannot deliver your order (%s). Did it arrive?',
    },
    'thanks_for_answer': {
      'ar': 'شكراً، وصلنا ردك',
      'en': 'Thanks, we got your answer',
    },
    'delivery_return_received': {'ar': 'وصلني', 'en': 'It arrived'},
    'delivery_return_not_received': {
      'ar': 'لم يصلني',
      'en': "It didn't arrive",
    },
    'delivery_return_received_confirm_title': {
      'ar': 'هل وصلك الطلب فعلاً؟',
      'en': 'Did the order really arrive?',
    },
    'delivery_return_received_confirm_message': {
      'ar':
          'سيكتمل الطلب باسم السائق الذي أعاده وتُبلَّغ الإدارة. اختر هذا فقط إذا استلمت الطلب.',
      'en':
          'The order is completed under the driver who returned it and the team is told. Choose this only if you received the order.',
    },
    'complete_delivery_confirm_title': {
      'ar': 'هل سلّمت الطلب؟',
      'en': 'Did you hand over the order?',
    },
    'complete_delivery_confirm_message': {
      'ar': 'سنطلب من الزبون تأكيد الاستلام. اضغط فقط بعد تسليم الطلب.',
      'en':
          'We\'ll ask the customer to confirm receipt. Only tap this after you\'ve handed the order over.',
    },
    'conflict_title': {
      'ar': 'تعذّر إكمال العملية',
      'en': 'Couldn\'t complete this',
    },
    'conflict_delete': {'ar': 'لا، احذف الطلب', 'en': 'No, delete the order'},
    'conflict_resend': {'ar': 'نعم، أعد الإرسال', 'en': 'Yes, resend'},
    'conflict_back_to_offers': {
      'ar': 'العودة إلى العروض',
      'en': 'Back to offers',
    },
    'offer_accepted_success': {'ar': 'تم قبول العرض', 'en': 'Offer accepted'},
    'delete_order': {'ar': 'حذف الطلب', 'en': 'Delete order'},
    'delete_order_confirm_title': {
      'ar': 'حذف الطلب؟',
      'en': 'Delete this order?',
    },
    'delete_order_confirm_message': {
      'ar': 'سيُحذف الطلب ولن يصل إلى السائقين. لا يمكن التراجع عن ذلك.',
      'en':
          'The order will be deleted and won\'t reach any drivers. This can\'t be undone.',
    },
    'delete_phone_confirm_title': {
      'ar': 'حذف الرقم؟',
      'en': 'Delete this number?',
    },
    'delete_phone_confirm_message': {
      'ar': 'سيُحذف الرقم %s من حسابك.',
      'en': 'The number %s will be removed from your account.',
    },
    // UX safety: loading, empty and error states
    'refresh_failed': {
      'ar': 'تعذّر التحديث. تحقق من الاتصال وحاول مرة أخرى.',
      'en': 'Couldn\'t refresh. Check your connection and try again.',
    },
    'offers_load_failed': {
      'ar': 'تعذّر تحميل العروض لهذا الطلب.',
      'en': 'Couldn\'t load the offers for this order.',
    },
    'no_orders_customer_hint': {
      'ar': 'عندما تنشئ طلباً سيظهر هنا مع حالته.',
      'en': 'When you create an order, it\'ll show up here with its status.',
    },
    'no_active_orders_title': {
      'ar': 'لا توجد طلبات نشطة',
      'en': 'No active orders',
    },
    'no_active_orders_driver_hint': {
      'ar': 'الطلبات التي يقبلها الزبائن منك ستظهر هنا.',
      'en': 'Orders customers accept from you will appear here.',
    },
    'no_notifications_hint': {
      'ar': 'سنخبرك هنا بالعروض الجديدة وتحديثات طلباتك.',
      'en': 'We\'ll let you know here about new offers and order updates.',
    },
    'support_start_title': {
      'ar': 'ابدأ محادثة مع فريق الدعم',
      'en': 'Start a conversation with support',
    },
    'support_start_hint': {
      'ar': 'اكتب سؤالك أو مشكلتك وسيرد عليك فريق الدعم هنا.',
      'en':
          'Write your question or problem and the support team will reply here.',
    },
    'support_history_failed': {
      'ar': 'تعذّر تحميل المحادثة.',
      'en': 'Couldn\'t load the conversation.',
    },
    'support_message_hint': {
      'ar': 'اكتب رسالتك...',
      'en': 'Write your message…',
    },
    'call_number': {'ar': 'اتصال بالرقم', 'en': 'Call'},
    'call_failed': {
      'ar': 'تعذّر فتح تطبيق الاتصال.',
      'en': 'Couldn\'t open the phone app.',
    },
    'unknown': {'ar': 'غير معروف', 'en': 'Unknown'},
    // Reports
    'report_id_label': {'ar': 'رقم المستخدم (ID)', 'en': 'User ID'},
    'copy_id': {'ar': 'نسخ المعرف', 'en': 'Copy ID'},
    'id_copied': {'ar': 'تم نسخ المعرف %s', 'en': 'ID %s copied'},
    'paste_id': {'ar': 'لصق المعرف', 'en': 'Paste ID'},
    'paste_id_empty': {
      'ar': 'لا يوجد معرف منسوخ للصقه.',
      'en': 'There is no copied ID to paste.',
    },
    'report_id_hint': {
      'ar': 'رقم ID للشخص الذي تبلغ عنه',
      'en': 'The ID of the person you are reporting',
    },
    'report_add_picture': {
      'ar': 'أضف صورة (اختياري)',
      'en': 'Add a picture (optional)',
    },
    'report_remove_picture': {'ar': 'شيل الصورة', 'en': 'Remove the picture'},
    'report_content_label': {'ar': 'وصف المشكلة', 'en': 'What happened'},
    'report_content_hint': {
      'ar': 'اشرح المشكلة التي تواجهها',
      'en': 'Describe the problem',
    },
    'report_submit': {'ar': 'إرسال البلاغ', 'en': 'Send report'},
    'recent_reports': {'ar': 'آخر البلاغات', 'en': 'Recent reports'},
    'no_previous_reports': {
      'ar': 'لا توجد بلاغات سابقة',
      'en': 'No previous reports',
    },
    'report_history_failed': {
      'ar': 'تعذّر تحميل البلاغات السابقة.',
      'en': 'Couldn\'t load your previous reports.',
    },
    'report_status_in_review': {'ar': 'قيد المراجعة', 'en': 'In review'},
    'report_status_in_progress': {'ar': 'قيد المعالجة', 'en': 'In progress'},
    'report_status_resolved': {'ar': 'تم الحل', 'en': 'Resolved'},
    'report_status_rejected': {'ar': 'مرفوض', 'en': 'Rejected'},
    // Profile
    'profile_title': {'ar': 'الملف الشخصي', 'en': 'Profile'},
    'profile_name': {'ar': 'الاسم', 'en': 'Name'},
    'profile_name_updated': {'ar': 'تم تحديث الاسم', 'en': 'Name updated'},
    'profile_name_waits': {
      'ar': 'وصلنا اسمك الجديد. بيظهر للزبائن بعد ما يوافق عليه الفريق.',
      'en': 'We got your new name. Customers see it once the team approves it.',
    },
    'profile_confirm_email_change': {
      'ar': 'تأكيد تغيير البريد',
      'en': 'Confirm email change',
    },
    'profile_email_unchanged': {
      'ar': 'البريد لم يتغير',
      'en': 'The email hasn\'t changed',
    },
    'profile_email_updated': {
      'ar': 'تم تحديث البريد. سجّل الدخول مجدداً بالبريد الجديد.',
      'en': 'Email updated. Sign in again with the new email.',
    },
    'profile_enter_current_password': {
      'ar': 'أدخل كلمة المرور الحالية',
      'en': 'Enter your current password',
    },
    'profile_password_changed': {
      'ar': 'تم تغيير كلمة المرور',
      'en': 'Password changed',
    },
    'profile_phones': {'ar': 'أرقام الهاتف', 'en': 'Phone numbers'},
    'profile_add_phone_hint': {
      'ar': 'أضف رقم هاتف',
      'en': 'Add a phone number',
    },
    'profile_make_primary': {'ar': 'اجعله أساسياً', 'en': 'Make primary'},
    'profile_primary_phone': {'ar': 'الرقم الأساسي', 'en': 'Primary number'},
    'profile_location_title': {
      'ar': 'المحافظة والقرية / المدينة',
      'en': 'Governorate and town/city',
    },
    'profile_location_hint': {
      'ar': 'تُستخدم هذه المنطقة في إرسال واستقبال الطلبات داخل التطبيق.',
      'en': 'This area is used to send and receive orders in the app.',
    },
    'profile_areas_failed': {
      'ar': 'تعذر تحميل قائمة المناطق. حاول فتح الصفحة مرة أخرى.',
      'en': 'Couldn\'t load the list of areas. Try opening this page again.',
    },
    'profile_pick_location_first': {
      'ar': 'يرجى اختيار المحافظة والقرية/المدينة أولاً.',
      'en': 'Please choose your governorate and town/city first.',
    },
    'profile_location_updated': {
      'ar':
          'تم تحديث المحافظة والقرية. الطلبات الجديدة ستستخدم المنطقة الجديدة.',
      'en': 'Location updated. New orders will use the new area.',
    },
    'profile_whole_governorate': {'ar': 'من %s نفسها', 'en': 'Anywhere in %s'},
    'profile_scope_carried': {
      'ar':
          'خيار العمل على مستوى المحافظة مفعّل، وسيُطبّق تلقائياً على المحافظة الجديدة.',
      'en':
          'Governorate-wide work is on and will apply to the new governorate automatically.',
    },
    'profile_location_note': {
      'ar':
          'تغيير المنطقة يؤثر على الطلبات الجديدة فقط. الطلبات الحالية تبقى في منطقتها الأصلية.',
      'en':
          'Changing the area only affects new orders. Current orders stay in their original area.',
    },
    'profile_save_location': {
      'ar': 'حفظ المحافظة والقرية',
      'en': 'Save location',
    },
    'town_city': {'ar': 'القرية / المدينة', 'en': 'Town / city'},
    'saving': {'ar': 'جاري الحفظ...', 'en': 'Saving…'},
    // App
    'app_name': {'ar': 'سويفورا', 'en': 'Swifora'},
    'app_name_latin': {'ar': 'SWIFORA', 'en': 'SWIFORA'},
    'app_tagline': {
      'ar': 'خدمة توصيل سريعة وموثوقة',
      'en': 'Fast, reliable delivery',
    },
    'show_password': {'ar': 'إظهار كلمة المرور', 'en': 'Show password'},
    'hide_password': {'ar': 'إخفاء كلمة المرور', 'en': 'Hide password'},
    'nav_home': {'ar': 'الرئيسية', 'en': 'Home'},
    'nav_orders': {'ar': 'طلباتي', 'en': 'My orders'},
    'nav_requests': {'ar': 'الطلبات', 'en': 'Orders'},
    'nav_earnings': {'ar': 'الأرباح', 'en': 'Earnings'},
    'nav_notifications': {'ar': 'الإشعارات', 'en': 'Notifications'},
    'nav_account': {'ar': 'حسابي', 'en': 'Account'},
    'nav_store_orders': {'ar': 'الطلبات', 'en': 'Orders'},
    'store_report_title': {'ar': 'الإبلاغ', 'en': 'Report'},
    'store_order_report': {'ar': 'إبلاغ', 'en': 'Report'},
    'store_order_report_customer': {
      'ar': 'الإبلاغ عن الزبون',
      'en': 'Report the customer',
    },
    'store_order_report_driver': {
      'ar': 'الإبلاغ عن السائق',
      'en': 'Report the driver',
    },
    'delete_account': {'ar': 'حذف الحساب', 'en': 'Delete account'},
    'delete_account_declined': {
      'ar':
          'لم تتم الموافقة على طلب حذف حسابك السابق. السبب: %s. حسابك ما زال فعّالاً، ويمكنك إرسال طلب جديد بعد معالجة السبب.',
      'en':
          'Your last request to delete the account was declined. Reason: %s. Your account is still active; you can send a new request once this is settled.',
    },
    'delete_account_title': {
      'ar': 'طلب حذف الحساب',
      'en': 'Request account deletion',
    },
    'delete_account_explain_driver': {
      'ar':
          'يصل طلبك إلى فريق سويفورا للمراجعة. نتحقق أولاً من أي عمولة مستحقة للمنصة لم تُدفع بعد، ثم يُحذف حسابك. تُحفظ بياناتك 3 أشهر بعد الحذف، ثم تُحذف نهائياً.',
      'en':
          'Your request goes to the Swifora team for review. We first check for any platform commission still unpaid; then your account is deleted. Your data is kept for 3 months after that, then deleted for good.',
    },
    'delete_account_explain_customer': {
      'ar':
          'يصل طلبك إلى فريق سويفورا للمراجعة. إن كانت لديك طلبات لم تكتمل بعد ننتظر انتهاءها، ثم يُحذف حسابك. تُحفظ بياناتك 3 أشهر بعد الحذف، ثم تُحذف نهائياً.',
      'en':
          'Your request goes to the Swifora team for review. If you have orders not finished yet we wait for them; then your account is deleted. Your data is kept for 3 months after that, then deleted for good.',
    },
    'delete_account_explain_store': {
      'ar':
          'يصل طلبك إلى فريق سويفورا للمراجعة. لا يُحذف المتجر ما دام عنده طلب لم يُسلَّم بعد أو رسوم مستحقة للمنصة لم تُدفع. بعد الحذف يختفي متجرك من التطبيق، وتُحفظ بياناته 3 أشهر ثم تُحذف نهائياً.',
      'en':
          'Your request goes to the Swifora team for review. The store is not deleted while it has an order not delivered yet or platform fees still unpaid. Once deleted, your store disappears from the app; its data is kept for 3 months, then deleted for good.',
    },
    'delete_account_explain_withdraw': {
      'ar': 'يمكنك التراجع عن الطلب ما دام قيد المراجعة.',
      'en': 'You can withdraw the request while it is under review.',
    },
    'delete_account_send': {
      'ar': 'إرسال طلب الحذف',
      'en': 'Send deletion request',
    },
    // Why the account is being deleted (keys match
    // swifora_backend/src/services/deletionReasons.js).
    'delete_reason_title': {
      'ar': 'لماذا تريد حذف حسابك؟',
      'en': 'Why do you want to delete your account?',
    },
    'delete_reason_hint': {
      'ar': 'اختيارك يساعدنا على تحسين سويفورا.',
      'en': 'Your answer helps us improve Swifora.',
    },
    'delete_reason_not_using': {
      'ar': 'لم أعد أستخدم التطبيق',
      'en': 'I no longer use the app',
    },
    'delete_reason_not_using_driver': {
      'ar': 'لم أعد أعمل في التوصيل',
      'en': 'I no longer work in delivery',
    },
    'delete_reason_cost': {'ar': 'الأسعار مرتفعة', 'en': 'Prices are too high'},
    'delete_reason_cost_driver': {
      'ar': 'العمولة أو الاشتراك مرتفع',
      'en': 'The commission or subscription is too high',
    },
    'delete_reason_service': {
      'ar': 'التوصيل بطيء أو الخدمة غير جيدة',
      'en': 'Delivery is slow or the service is poor',
    },
    'delete_reason_few_orders': {
      'ar': 'الطلبات قليلة',
      'en': 'There are too few orders',
    },
    'delete_reason_other_app': {
      'ar': 'أستخدم تطبيقاً آخر',
      'en': 'I use another app',
    },
    'delete_reason_other_app_driver': {
      'ar': 'أعمل مع تطبيق آخر',
      'en': 'I work with another app',
    },
    'delete_reason_bad_experience': {
      'ar': 'تجربة سيئة مع الزبائن',
      'en': 'A bad experience with customers',
    },
    'delete_reason_privacy': {
      'ar': 'مخاوف على خصوصيتي وبياناتي',
      'en': 'Concerns about my privacy and data',
    },
    'delete_reason_new_account': {
      'ar': 'سأنشئ حساباً جديداً',
      'en': 'I will create a new account',
    },
    'delete_reason_closing': {
      'ar': 'أغلقت المتجر أو توقفت عن البيع',
      'en': 'I closed the store or stopped selling',
    },
    'delete_reason_cost_store': {
      'ar': 'الرسوم أو الاشتراك مرتفع',
      'en': 'The fees or subscription are too high',
    },
    'delete_reason_other_app_store': {
      'ar': 'أعمل مع تطبيق آخر',
      'en': 'I work with another app',
    },
    'delete_reason_hard_to_use': {
      'ar': 'التطبيق صعب الاستخدام',
      'en': 'The app is hard to use',
    },
    'delete_reason_other': {'ar': 'سبب آخر', 'en': 'Another reason'},
    'delete_reason_text_label': {
      'ar': 'أخبرنا أكثر (اختياري)',
      'en': 'Tell us more (optional)',
    },
    'delete_reason_text_label_required': {
      'ar': 'اكتب السبب',
      'en': 'Write the reason',
    },
    'delete_reason_pick_first': {
      'ar': 'اختر سبب حذف الحساب أولاً',
      'en': 'Choose a reason first',
    },
    'delete_reason_write_first': {
      'ar': 'اكتب سبب حذف الحساب',
      'en': 'Write the reason for deleting the account',
    },
    'delete_account_confirm_title': {
      'ar': 'حذف حسابك؟',
      'en': 'Delete your account?',
    },
    'delete_account_confirm': {
      'ar':
          'سيُرسل طلب حذف حسابك إلى الإدارة. بعد الموافقة عليه لا يمكن استرجاع الحساب.',
      'en':
          'Your deletion request will be sent to the admins. Once approved, the account cannot be restored.',
    },
    'delete_account_sent': {
      'ar': 'تم إرسال طلب حذف الحساب',
      'en': 'Deletion request sent',
    },
    'delete_account_pending': {
      'ar': 'طلب حذف حسابك قيد المراجعة',
      'en': 'Your deletion request is under review',
    },
    'delete_account_sent_on': {'ar': 'أُرسل في %s', 'en': 'Sent on %s'},
    'delete_account_withdraw': {
      'ar': 'التراجع عن طلب الحذف',
      'en': 'Withdraw the request',
    },
    'delete_account_withdrawn': {
      'ar': 'تم إلغاء طلب حذف الحساب',
      'en': 'Deletion request withdrawn',
    },
    'stat_new_requests': {'ar': 'طلبات جديدة', 'en': 'New requests'},
    'stat_my_offers': {'ar': 'عروضي', 'en': 'My offers'},
    'stat_active_delivery': {'ar': 'توصيل نشط', 'en': 'Active delivery'},
    'active_delivery_body': {
      'ar': 'افتح الطلب لمتابعة التوصيل وتأكيد التسليم',
      'en': 'Open the order to continue and confirm delivery',
    },
    'follow_delivery': {'ar': 'متابعة التوصيل', 'en': 'Follow delivery'},
    // Up to 3 orders of one store with one driver (the owner, 2026-12-20).
    'store_batch_open': {
      'ar':
          'معك %1 من %2 من «%3». بتقدر تاخد طلبات كمان من نفس المتجر قبل ما تستلم.',
      'en':
          'You have %1 of %2 orders from «%3». You can take more from the same store before you pick up.',
    },
    'store_batch_full': {
      'ar': 'معك %1 طلبات من «%2». استلم كل طلب بكوده من المتجر.',
      'en':
          'You have %1 orders from «%2». Pick up each one with its own code from the store.',
    },
    'store_batch_see_orders': {
      'ar': 'شوف طلبات المتجر',
      'en': 'See the store\'s orders',
    },
    'store_batch_list_title': {
      'ar': 'طلبات جديدة من «%s»',
      'en': 'New orders from «%s»',
    },
    'store_batch_list_body': {
      'ar': 'معك %1 من %2. بعد ما تستلم وتطلع من المتجر، ما بتقدر تزيد.',
      'en':
          'You have %1 of %2. Once you pick up and leave the store, you can\'t add more.',
    },
    'store_batch_bag': {'ar': 'على الكيس: %s', 'en': 'On the bag: %s'},
    'offer_same_store_one': {
      'ar':
          'معه طلب ثاني من نفس المتجر، يعني ممكن يوقّف عند زبون ثاني بالطريق.',
      'en':
          'Carries another order from the same store, so they may stop for another customer on the way.',
    },
    'offer_same_store_many': {
      'ar':
          'معه %d طلبات ثانية من نفس المتجر، يعني ممكن يوقّف عند زبائن ثانيين بالطريق.',
      'en':
          'Carries %d other orders from the same store, so they may stop for other customers on the way.',
    },
    'store_driver_orders_here': {
      'ar': 'هالسائق معه %d طلبات منك. اكتب على الكيس: %s',
      'en': 'This driver carries %d of your orders. Write on the bag: %s',
    },
    'stale_figures_note': {
      'ar': 'آخر أرقام محفوظة — تعذّر التحديث',
      'en': 'Last saved figures — refresh failed',
    },
    'what_to_deliver': {
      'ar': 'ماذا تريد أن نوصل لك؟',
      'en': 'What should we deliver for you?',
    },
    'order_description_label': {'ar': 'وصف الطلب', 'en': 'Order description'},
    'frequent_items_title': {
      'ar': 'طلباتك المتكررة',
      'en': 'Your frequent items',
    },
    'frequent_items_save': {'ar': 'احفظ النص', 'en': 'Save text'},
    'frequent_items_empty': {
      'ar': 'اكتب ما تطلبه كثيراً واحفظه، لتضيفه بلمسة في المرة القادمة.',
      'en':
          'Write something you order often and save it, to add it with a tap next time.',
    },
    'frequent_items_use': {
      'ar': 'أضِفه إلى الوصف',
      'en': 'Add to the description',
    },
    'frequent_items_remove': {
      'ar': 'احذفه من طلباتك المتكررة',
      'en': 'Remove from your frequent items',
    },
    'frequent_items_saved': {
      'ar': 'تم الحفظ في طلباتك المتكررة.',
      'en': 'Saved to your frequent items.',
    },
    'frequent_items_too_long': {
      'ar': 'يمكن حفظ نص حتى %d حرف فقط.',
      'en': 'Only a text of up to %d characters can be saved.',
    },
    'frequent_items_full': {
      'ar': 'لا يمكن حفظ أكثر من %d. احذف واحداً أولاً.',
      'en': 'You cannot save more than %d. Remove one first.',
    },
    'frequent_items_failed': {
      'ar': 'تعذر الحفظ. حاول مرة أخرى.',
      'en': 'Could not save. Try again.',
    },
    'frequent_items_description_full': {
      'ar': 'الوصف وصل إلى الحد الأقصى.',
      'en': 'The description is at its limit.',
    },
    'order_description_hint': {
      'ar':
          'مثال: دواء من صيدلية، أو طلب بقالة… أخبر السائق ماذا يحتاج أن يحضر لك',
      'en':
          'E.g. medicine from a pharmacy, or groceries… tell the driver what to bring',
    },
    'order_place_label': {'ar': 'منطقتك', 'en': 'Your area'},
    'order_place_hint': {
      'ar': 'نرسل طلبك إلى السائقين في منطقتك، ونحفظها لطلباتك القادمة.',
      'en':
          'Your order goes to drivers in your area. We remember it for next time.',
    },
    'delivery_location_label': {
      'ar': 'موقع التوصيل',
      'en': 'Delivery location',
    },
    'delivery_location_visibility_note': {
      'ar':
          'يظهر هذا الوصف للسائقين ليحددوا السعر؛ تفاصيل مثل رقم البيت أعطها للسائق بعد القبول.',
      'en':
          'Drivers see this to price your order; give details like the house number to the driver after you accept.',
    },
    'offer_order_summary': {
      'ar': 'الطلب الذي تسعّره',
      'en': 'The order you are pricing',
    },
    'delivery_location_hint': {
      'ar': 'المدينة، الحي، وأقرب معلم واضح',
      'en': 'City, neighbourhood and the nearest clear landmark',
    },
    // The exact delivery place on the map (the owner, 2026-12-10).
    'dropoff_ask_title': {
      'ar': 'حدّد موقعك الدقيق على الخريطة',
      'en': 'Set your exact place on the map',
    },
    'dropoff_ask_body': {
      'ar':
          'لسرعة ودقة وصول السائق إليك، حدّد مكان التسليم بالضبط. يظهر للسائق فقط بعد أن تقبل عرضه.',
      'en':
          'So the driver reaches you quickly and exactly, set the delivery place. The driver sees it only after you accept their offer.',
    },
    'dropoff_set_title': {
      'ar': 'تم تحديد موقعك على الخريطة',
      'en': 'Your place is set on the map',
    },
    'dropoff_set_body': {
      'ar': 'سيصل السائق إلى هذه النقطة بالضبط بعد قبول عرضه.',
      'en': 'The driver will come to this exact point once you accept.',
    },
    'dropoff_pick': {
      'ar': 'حدّد موقعي على الخريطة',
      'en': 'Set my place on the map',
    },
    'dropoff_change': {'ar': 'تعديل الموقع', 'en': 'Change the place'},
    'dropoff_clear': {'ar': 'إزالة', 'en': 'Remove'},
    'dropoff_title': {'ar': 'مكان التسليم', 'en': 'Delivery place'},
    'dropoff_picker_hint': {
      'ar':
          'اضغط على مكان التسليم بالضبط (بيتك أو مدخل العمارة)، أو استخدم موقعك الحالي إذا كنت هناك.',
      'en':
          'Tap the exact delivery place (your home or the building entrance), or use your current location if you are there.',
    },
    'dropoff_outside': {
      'ar': 'الموقع خارج فلسطين. اختر مكان التسليم على الخريطة.',
      'en':
          'This place is outside Palestine. Choose the delivery place on the map.',
    },
    // The last delivery places, kept on the phone only, and the store
    // search at the top of تسوّق (the owner, 2026-12-12).
    'dropoff_saved_title': {'ar': 'أماكن سابقة', 'en': 'Earlier places'},
    'dropoff_saved_on_map': {
      'ar': 'مكان على الخريطة {date}',
      'en': 'Place on the map {date}',
    },
    'dropoff_saved_choose': {
      'ar': 'تحديد هذا المكان: {place}',
      'en': 'Use this place: {place}',
    },
    'dropoff_saved_remove': {
      'ar': 'إزالة من الأماكن السابقة',
      'en': 'Remove from earlier places',
    },
    'shop_search_sections': {'ar': 'الأقسام', 'en': 'Sections'},
    'shop_search_stores': {
      'ar': 'المتاجر بهذا الاسم',
      'en': 'Stores with this name',
    },
    'shop_search_no_stores': {
      'ar': 'لا توجد متاجر بهذا الاسم',
      'en': 'No stores with this name',
    },
    'shop_search_items': {'ar': 'منتجات', 'en': 'Products'},
    'shop_search_sold_out': {'ar': 'نفد', 'en': 'Sold out'},
    'directions_to_customer': {
      'ar': 'الطريق للزبون',
      'en': 'Way to the customer',
    },
    'directions_choose_app_customer': {
      'ar': 'افتح الطريق إلى موقع الزبون في:',
      'en': "Open the way to the customer's place in:",
    },
    'driver_distance_km': {
      'ar': 'السائق على بعد %s كم منك',
      'en': 'The driver is %s km away',
    },
    'driver_distance_m': {
      'ar': 'السائق على بعد %s متر منك',
      'en': 'The driver is %s m away',
    },
    'your_place': {'ar': 'موقعك', 'en': 'Your place'},
    'clearer_description_helper': {
      'ar': 'كلما كان الوصف أوضح، كانت عروض السائقين أدق.',
      'en': 'The clearer the description, the more accurate the offers.',
    },
    'contact_phone_label': {'ar': 'رقم الهاتف للتواصل', 'en': 'Contact phone'},
    'order_reaches_drivers': {
      'ar': 'سيصل طلبك إلى السائقين المتاحين في منطقتك',
      'en': 'Your order goes to available drivers in your area',
    },

    // Roles
    'customer': {'ar': 'زبون', 'en': 'Customer'},
    'provider': {'ar': 'سائق', 'en': 'Provider'},
    'customer_subtitle': {'ar': 'أحتاج توصيل', 'en': 'Need delivery'},
    'provider_subtitle': {'ar': 'أقدم خدمة التوصيل', 'en': 'Offer delivery'},

    // Stores (تسوّق): sign-in, sign-up and the store's home.
    'store_role': {'ar': 'متجر', 'en': 'Store'},
    'store_role_subtitle': {
      'ar': 'أستقبل طلبات الزبائن',
      'en': 'I receive customer orders',
    },
    'store_no_account': {
      'ar': 'ليس لديك متجر مسجل؟ ',
      'en': 'No store account yet? ',
    },
    'store_register': {'ar': 'سجّل متجرك', 'en': 'Register your store'},
    'store_register_title': {'ar': 'تسجيل متجر', 'en': 'Register a store'},
    'store_register_intro': {
      'ar':
          'املأ بيانات متجرك. تراجع الإدارة الطلب، وبعد الموافقة تدخل بالبريد الإلكتروني وكلمة المرور.',
      'en':
          'Fill in your store\'s details. The team reviews the request; once approved, sign in with the email and password.',
    },
    'store_register_load_failed': {
      'ar':
          'تعذر تحميل أقسام المتاجر والمحافظات. تحقق من الاتصال وحاول مرة أخرى.',
      'en':
          'Could not load the store sections and governorates. Check the connection and try again.',
    },
    'store_details': {'ar': 'بيانات المتجر', 'en': 'Store details'},
    'store_name': {'ar': 'اسم المتجر', 'en': 'Store name'},
    'store_name_short': {
      'ar': 'اسم المتجر حرفان على الأقل',
      'en': 'The store name needs at least 2 letters',
    },
    'store_section': {'ar': 'قسم المتجر', 'en': 'Store section'},
    'store_section_note': {
      'ar': 'ماذا يبيع متجرك؟',
      'en': 'What does your store sell?',
    },
    'store_section_note_hint': {
      'ar':
          'لم تجد قسمك في القائمة؟ اكتب ماذا تبيع، والإدارة تحدّد القسم عند قبول طلبك.',
      'en':
          'Your section is not in the list? Write what you sell; the team picks the section when it approves you.',
    },
    'store_section_note_hint_none': {
      'ar':
          'مثلاً: منقوشة وفطائر، خضار وفواكه. الإدارة تحدّد قسم متجرك عند قبول طلبك.',
      'en':
          'For example: pastries, or fruit and vegetables. The team picks your store\'s section when it approves you.',
    },
    'store_section_note_short': {
      'ar': 'اكتب حرفين على الأقل',
      'en': 'At least 2 letters',
    },
    'store_section_clear': {
      'ar': 'قسمي غير موجود',
      'en': 'My section is not listed',
    },
    'store_section_pick_title': {
      'ar': 'اختر قسم متجرك',
      'en': 'Choose your store\'s section',
    },
    'store_section_pick_hint': {
      'ar': 'يظهر متجرك للزبائن داخل هذا القسم في صفحة تسوّق',
      'en': 'Customers find your store in this section of the Shop page',
    },
    'store_section_search': {'ar': 'ابحث عن قسم', 'en': 'Search sections'},
    'commission_plan_title': {'ar': 'خطة العمولة', 'en': 'Commission plan'},
    'commission_plan_pick_hint': {
      'ar':
          'اختر كيف تدفع عمولة المنصة. يمكنك تغييرها لاحقاً من حسابك عندما لا تكون عليك مستحقات.',
      'en':
          'Choose how you pay the platform. You can change it later from your account when nothing is owed.',
    },
    'commission_plan_account_hint': {
      'ar':
          'تتغير الخطة فوراً عندما لا تكون عليك مستحقات. الاشتراك يُحسب عليك أول كل شهر ويُدفع خلال الشهر، وإذا دفعته يمكنك العودة إلى العمولة على كل طلب متى شئت.',
      'en':
          'The plan changes at once when nothing is owed. The subscription is charged at the start of each month and paid during it; once paid you can go back to per order any time.',
    },
    'commission_plan_required': {
      'ar': 'اختر خطة العمولة',
      'en': 'Choose a commission plan',
    },
    'commission_plan_per_order': {
      'ar': 'عمولة على كل طلب ناجح',
      'en': 'A fee per successful order',
    },
    'commission_plan_per_order_fixed': {
      'ar': '{amount} ₪ على كل طلب ناجح + ضريبة القيمة المضافة {vat}%',
      'en': '{amount} ₪ per successful order + {vat}% VAT',
    },
    'commission_plan_per_order_percent': {
      'ar': '{amount}% من سعر كل طلب ناجح + ضريبة القيمة المضافة {vat}%',
      'en': '{amount}% of each successful order + {vat}% VAT',
    },
    'commission_plan_subscription': {
      'ar': 'اشتراك شهري ثابت',
      'en': 'Fixed monthly subscription',
    },
    'commission_plan_subscription_details': {
      'ar':
          '{amount} ₪ كل شهر مهما كان عدد طلباتك، تُحسب أول كل شهر وتُدفع خلاله. ضريبة القيمة المضافة: 0.00 ₪',
      'en':
          '{amount} ₪ every month, however many orders, charged at the start of each month and paid during it. VAT: 0.00 ₪',
    },
    'commission_plan_current': {'ar': 'خطتك الحالية', 'en': 'Your plan now'},
    'commission_plan_pending': {
      'ar': 'تبدأ في {date}',
      'en': 'Starts on {date}',
    },
    'commission_plan_changed': {
      'ar': 'تم تغيير خطة العمولة',
      'en': 'Commission plan changed',
    },
    'commission_plan_scheduled': {
      'ar': 'ستبدأ العمولة على كل طلب عند نهاية دورة اشتراكك الحالية.',
      'en':
          'The per-order fee starts when your current subscription cycle ends.',
    },
    'commission_plan_change_failed': {
      'ar': 'تعذر تغيير الخطة. حاول مرة أخرى.',
      'en': 'Could not change the plan. Try again.',
    },
    'commission_plan_load_failed': {
      'ar': 'تعذر تحميل خطة العمولة',
      'en': 'Could not load the commission plan',
    },
    'commission_plan_dues_title': {
      'ar': 'لا يمكن تغيير الخطة الآن',
      'en': 'The plan cannot change now',
    },
    'commission_plan_dues_body': {
      'ar':
          'لا يمكن تغيير عمولة المنصة إلا بعد دفع كامل المستحقات في محفظتك ({amount} ₪).',
      'en':
          'The platform commission can change only after all dues in your wallet are paid ({amount} ₪).',
    },
    'commission_plan_pay_dues': {'ar': 'دفع المستحقات', 'en': 'Pay dues'},
    'commission_plan_confirm_title': {
      'ar': 'تغيير خطة العمولة؟',
      'en': 'Change the commission plan?',
    },
    'commission_plan_confirm_subscription': {
      'ar':
          'يبدأ اشتراكك الشهري الآن: {amount} ₪ كل شهر، وعن هذا الشهر تدفع عن الأيام الباقية منه فقط. يُضاف المبلغ إلى مستحقاتك فوراً وتدفعه قبل نهاية الشهر. بعدها يُضاف اشتراك كل شهر جديد في أوله. لا عمولة على الطلبات خلال الاشتراك.',
      'en':
          'Your subscription starts now: {amount} ₪ a month, and for this month only the days left in it. It is added to your dues at once, to pay before the month ends. Each new month\'s fee is added when it starts. No fee per order meanwhile.',
    },
    'commission_plan_confirm_per_order': {
      'ar':
          'تبدأ العمولة على كل طلب من الآن، ولا يُحسب عليك اشتراك الشهر القادم.',
      'en':
          'The per-order fee starts now, and no next month\'s subscription is charged.',
    },
    'commission_plan_none': {'ar': 'لم تُحدد بعد', 'en': 'Not chosen yet'},
    'invoice_vat_line': {
      'ar': 'ضريبة القيمة المضافة {vat}%',
      'en': 'VAT {vat}%',
    },
    'invoice_vat_zero': {'ar': 'ضريبة القيمة المضافة', 'en': 'VAT'},
    'invoice_commission_before_vat': {
      'ar': 'العمولة قبل الضريبة',
      'en': 'Commission before VAT',
    },
    'invoice_subscription_line': {
      'ar': 'الاشتراك الشهري',
      'en': 'Monthly subscription',
    },
    'store_section_no_match': {
      'ar': 'لا يوجد قسم بهذا الاسم',
      'en': 'No section has this name',
    },
    'store_description': {'ar': 'وصف المتجر', 'en': 'Store description'},
    'store_description_hint': {
      'ar': 'اختياري: ماذا يبيع متجرك؟',
      'en': 'Optional: what does your store sell?',
    },
    'store_phone': {'ar': 'هاتف المتجر', 'en': 'Store phone'},
    'store_place': {'ar': 'موقع المتجر', 'en': 'Store location'},
    'shop_title': {'ar': 'تسوّق', 'en': 'Shop'},
    'shop_section_soon': {'ar': 'قريباً', 'en': 'Coming soon'},
    'shop_section_count_one': {'ar': 'متجر واحد', 'en': '1 store'},
    'shop_section_count_two': {'ar': 'متجران', 'en': '2 stores'},
    'shop_section_count_few': {'ar': '{n} متاجر', 'en': '{n} stores'},
    'shop_section_more_than_hundreds': {
      'ar': 'أكثر من {n} متجر',
      'en': 'More than {n} stores',
    },
    'shop_section_more_than_few': {
      'ar': 'أكثر من {n} متاجر',
      'en': 'More than {n} stores',
    },
    'shop_section_more_than_many': {
      'ar': 'أكثر من {n} متجراً',
      'en': 'More than {n} stores',
    },
    'shop_entry_title': {'ar': 'تسوّق من المتاجر', 'en': 'Shop from stores'},
    // «خصومات وعروض المتاجر» (the owner, 2026-12-17).
    'store_deal_action': {'ar': 'ضع في العروض', 'en': 'Put on offer'},
    'store_deal_action_hint': {
      'ar': 'سعر أقل لعدد أيام تختاره',
      'en': 'A lower price for the days you choose',
    },
    'store_deal_edit': {'ar': 'تعديل العرض', 'en': 'Edit the offer'},
    'store_deal_stop': {'ar': 'إيقاف العرض', 'en': 'Stop the offer'},
    'store_deal_stop_hint': {
      'ar': 'يرجع الصنف لسعره فوراً',
      'en': 'The item goes back to its price now',
    },
    'store_deal_title': {
      'ar': 'ضع الصنف في العروض',
      'en': 'Put the item on offer',
    },
    'store_deal_now_price': {
      'ar': 'سعره الآن: {price}',
      'en': 'Its price now: {price}',
    },
    'store_deal_price_label': {'ar': 'سعر العرض', 'en': 'Offer price'},
    'store_deal_price_help': {
      'ar': 'الزبون بيشوف {old} مشطوب وجنبه {new}',
      'en': 'Customers see {old} struck through and {new} next to it',
    },
    'store_deal_price_error': {
      'ar': 'سعر العرض لازم يكون أقل من {price}',
      'en': 'The offer price must be below {price}',
    },
    'store_deal_days_label': {'ar': 'مدة العرض', 'en': 'How long'},
    'store_deal_day_1': {'ar': 'يوم', 'en': '1 day'},
    'store_deal_day_3': {'ar': '3 أيام', 'en': '3 days'},
    'store_deal_day_7': {'ar': 'أسبوع', 'en': 'A week'},
    'store_deal_day_14': {'ar': 'أسبوعين', 'en': '2 weeks'},
    'store_deal_day_30': {'ar': 'شهر', 'en': 'A month'},
    'store_deal_days_custom': {'ar': 'عدد أيام…', 'en': 'Number of days…'},
    'store_deal_days_field': {
      'ar': 'كم يوم؟ (من 1 إلى 30)',
      'en': 'How many days? (1 to 30)',
    },
    'store_deal_days_error': {
      'ar': 'من يوم إلى 30 يوماً',
      'en': 'From 1 to 30 days',
    },
    'store_deal_ends': {
      'ar': 'ينتهي العرض {date}، ويرجع سعره لحاله',
      'en': 'The offer ends {date}, then the price goes back by itself',
    },
    'store_deal_instant_note': {
      'ar': 'بيظهر للزبائن فوراً في «خصومات وعروض المتاجر»',
      'en': 'Customers see it at once in «Store deals»',
    },
    'store_deal_start': {'ar': 'ابدأ العرض', 'en': 'Start the offer'},
    'store_deal_save': {'ar': 'احفظ العرض', 'en': 'Save the offer'},
    'store_deal_started': {
      'ar': 'بدأ العرض: الزبائن بيشوفوه الآن',
      'en': 'The offer started: customers see it now',
    },
    'store_deal_stopped': {
      'ar': 'وقّفنا العرض، ورجع «{name}» لسعره',
      'en': 'The offer stopped; «{name}» is back to its price',
    },
    'store_deal_chip': {'ar': '{percent} · {left}', 'en': '{percent} · {left}'},
    'store_deal_off': {'ar': 'خصم {percent}%', 'en': '{percent}% off'},
    'store_deal_last_day': {'ar': 'آخر يوم', 'en': 'Last day'},
    'store_deal_two_days': {'ar': 'باقي يومين', 'en': '2 days left'},
    'store_deal_days_left': {'ar': 'باقي {n} أيام', 'en': '{n} days left'},
    'store_deal_days_left_many': {
      'ar': 'باقي {n} يوماً',
      'en': '{n} days left',
    },
    'store_deal_instead': {
      'ar': '{price} بدل {old}',
      'en': '{price} instead of {old}',
    },
    'deals_title': {'ar': 'خصومات وعروض المتاجر', 'en': 'Store deals'},
    'deals_home_one': {
      'ar': 'عرض واحد · خصم {percent}%',
      'en': '1 offer · {percent}% off',
    },
    'deals_home_two': {
      'ar': 'عرضان · خصم لحد {percent}%',
      'en': '2 offers · up to {percent}% off',
    },
    'deals_home_few': {
      'ar': '{n} عروض · خصم لحد {percent}%',
      'en': '{n} offers · up to {percent}% off',
    },
    'deals_home_many': {
      'ar': '{n} عرضاً · خصم لحد {percent}%',
      'en': '{n} offers · up to {percent}% off',
    },
    'deals_all': {'ar': 'الكل', 'en': 'All'},
    'deals_empty_title': {'ar': 'ما في عروض الآن', 'en': 'No offers right now'},
    'deals_empty_body': {
      'ar': 'لما متجر في محافظتك يحط صنف بالعروض بيظهر هون.',
      'en':
          'When a store in your governorate puts an item on offer, it shows here.',
    },
    'deals_open_store': {'ar': 'المتجر', 'en': 'Store'},
    'shop_store_deals': {'ar': 'عروض المتجر', 'en': 'Store offers'},
    'deals_store_closed': {'ar': 'مغلق الآن', 'en': 'Closed now'},
    'shop_no_sections': {
      'ar': 'لا توجد أقسام متاجر حالياً.',
      'en': 'There are no store sections right now.',
    },
    'shop_search_hint': {
      'ar': 'ابحث عن متجر بالاسم',
      'en': 'Search for a store by name',
    },
    'shop_clear_search': {'ar': 'مسح البحث', 'en': 'Clear the search'},
    'shop_sections_search_intro': {
      'ar':
          'ابحث عن منتج أو متجر أو قسم (مثل: شاورما، دواء، حلويات) ونُظهر لك مين عنده.',
      'en':
          'Search for a product, a store or a section (like shawarma, medicine, sweets) and we show you who has it.',
    },
    'shop_sections_search_hint': {
      'ar': 'ماذا تريد أن تشتري اليوم؟',
      'en': 'What do you want to buy today?',
    },
    'shop_sections_no_match': {
      'ar': 'لا يوجد قسم يناسب «{q}». جرّب كلمة أخرى.',
      'en': 'No section fits "{q}". Try another word.',
    },
    'shop_search_everywhere': {
      'ar': 'البحث يشمل كل المحافظات.',
      'en': 'The search covers every governorate.',
    },
    'shop_governorate': {'ar': 'المحافظة', 'en': 'Governorate'},
    'shop_all_governorates': {'ar': 'كل المحافظات', 'en': 'All governorates'},
    'shop_no_stores': {
      'ar': 'لا توجد متاجر في هذا القسم هنا بعد.',
      'en': 'There are no stores in this section here yet.',
    },
    'shop_no_stores_hint': {
      'ar': 'جرّب محافظة أخرى أو ابحث باسم المتجر.',
      'en': 'Try another governorate or search by the store\'s name.',
    },
    'shop_no_results': {
      'ar': 'لا يوجد متجر بهذا الاسم.',
      'en': 'No store has that name.',
    },
    'shop_more': {'ar': 'عرض المزيد', 'en': 'Show more'},
    'shop_open': {'ar': 'مفتوح', 'en': 'Open'},
    'shop_closed': {'ar': 'مغلق', 'en': 'Closed'},
    'shop_store_location': {
      'ar': 'عرض الموقع على الخريطة',
      'en': 'Show on the map',
    },
    'shop_store_map_choose': {
      'ar': 'افتح موقع المتجر في:',
      'en': 'Open the store\'s place in:',
    },
    // Orders from stores (stage 3).
    'shop_order_button': {
      'ar': 'اطلب من المتجر',
      'en': 'Order from this store',
    },
    'shop_order_how': {
      'ar':
          'اكتب ما تريد، فيكتب المتجر ثمن البضاعة. بعد موافقتك يحضّر طلبك، ثم يُرسل للسائقين وتختار عرض التوصيل المناسب.',
      'en':
          'Write what you want and the store writes the goods price. Once you agree it prepares your order, then it goes to the drivers and you choose a delivery offer.',
    },
    'store_order_form_title': {
      'ar': 'طلب من المتجر',
      'en': 'Order from the store',
    },
    'store_order_what': {
      'ar': 'ماذا تريد من المتجر؟',
      'en': 'What would you like from the store?',
    },
    'store_order_what_hint': {
      'ar': 'مثال: 2 شاورما وبيبسي',
      'en': 'For example: 2 shawarma and a Pepsi',
    },
    'store_order_send': {
      'ar': 'أرسل الطلب للمتجر',
      'en': 'Send the order to the store',
    },
    'store_order_sent': {
      'ar': 'أُرسل طلبك للمتجر.',
      'en': 'Your order was sent to the store.',
    },
    'store_order_title': {'ar': 'طلبك من المتجر', 'en': 'Your store order'},
    'store_order_your_order': {'ar': 'طلبك', 'en': 'Your order'},
    'store_order_address': {'ar': 'عنوان التوصيل', 'en': 'Delivery address'},
    'store_order_goods_price': {'ar': 'ثمن البضاعة', 'en': 'Goods price'},
    'store_order_status_pending': {
      'ar': 'بانتظار المتجر',
      'en': 'Waiting for the store',
    },
    'store_order_status_pending_body': {
      'ar': 'وصل طلبك للمتجر، وسيكتب ثمن البضاعة.',
      'en': 'The store has your order and will write the goods price.',
    },
    'store_order_status_priced': {
      'ar': 'المتجر حدّد السعر',
      'en': 'The store set the price',
    },
    'store_order_status_priced_body': {
      'ar':
          'وافق على السعر ليبدأ المتجر بالتحضير. بعد الموافقة لا يمكن إلغاء الطلب.',
      'en':
          'Agree to the price and the store starts preparing. After agreeing the order can\'t be cancelled.',
    },
    'store_order_status_preparing': {
      'ar': 'المتجر يحضّر طلبيتك',
      'en': 'The store is preparing your order',
    },
    'store_order_status_preparing_body': {
      'ar': 'عندما تجهز تُرسل للسائقين وتصلك عروض التوصيل.',
      'en':
          'When it\'s ready it goes to the drivers and their delivery offers reach you.',
    },
    'store_order_status_ready': {
      'ar': 'طلبيتك جاهزة للتسليم',
      'en': 'Your order is ready for pick-up',
    },
    'store_order_status_ready_body': {
      'ar':
          'أرسلناها للسائقين. اختر عرض التوصيل المناسب، وادفع للسائق ثمن البضاعة مع أجرة التوصيل.',
      'en':
          'We sent it to the drivers. Choose a delivery offer and pay the driver the goods price with the delivery price.',
    },
    'store_order_status_refused': {
      'ar': 'اعتذر المتجر عن طلبك',
      'en': 'The store declined your order',
    },
    'store_order_status_refused_body': {
      'ar': 'يمكنك الطلب من متجر آخر.',
      'en': 'You can order from another store.',
    },
    'store_order_status_cancelled': {
      'ar': 'ألغيت هذا الطلب',
      'en': 'You cancelled this order',
    },
    'store_order_status_cancelled_body': {
      'ar': 'أُبلغ المتجر بالإلغاء.',
      'en': 'The store was told.',
    },
    'store_order_status_cancelled_store': {
      'ar': 'اعتذر المتجر عن إكمال طلبك',
      'en': 'The store could not finish your order',
    },
    'store_order_status_cancelled_store_body': {
      'ar': 'يمكنك الطلب من متجر آخر.',
      'en': 'You can order from another store.',
    },
    'store_order_status_cancelled_admin': {
      'ar': 'ألغت إدارة سويفورا هذا الطلب',
      'en': 'Swifora cancelled this order',
    },
    'store_order_status_cancelled_admin_body': {
      'ar': 'تواصل مع الدعم إذا احتجت المساعدة.',
      'en': 'Contact support if you need help.',
    },
    'store_order_status_expired': {
      'ar': 'انتهت مهلة الطلب',
      'en': 'The order timed out',
    },
    'store_order_status_expired_store_body': {
      'ar': 'لم يرد المتجر خلال {time} فأُلغي الطلب. يمكنك الطلب من متجر آخر.',
      'en':
          'The store did not answer within {time}, so the order was cancelled. You can order from another store.',
    },
    'store_order_status_expired_customer_body': {
      'ar': 'لم توافق على السعر خلال {time} فأُلغي الطلب. يمكنك الطلب من جديد.',
      'en':
          'You did not agree to the price within {time}, so the order was cancelled. You can order again.',
    },
    // «استلام من المحل» (2026-12-22): the customer collects the order at the
    // store and pays the store; no driver. The customer's side.
    'store_pickup_label': {
      'ar': 'استلام من المحل',
      'en': 'Pick-up from the store',
    },
    'store_pickup_choice_label': {
      'ar': 'كيف بدك تستلم طلبك؟',
      'en': 'How do you want to get your order?',
    },
    'store_pickup_option_delivery': {'ar': 'توصيل', 'en': 'Delivery'},
    'store_pickup_option_pickup': {
      'ar': 'استلام من المحل',
      'en': 'Pick up at the store',
    },
    'store_pickup_form_info': {
      'ar':
          'بتيجي تستلم طلبك من {store} وبتدفع للمتجر مباشرة. ما في سائق ولا أجرة توصيل.',
      'en':
          'You collect your order at {store} and pay the store directly. No driver and no delivery price.',
    },
    'store_pickup_order_how': {
      'ar':
          'اكتب ما تريد، فيكتب المتجر ثمن البضاعة. بعد موافقتك يحضّر طلبك، ولما يجهز بنبلّغك لتيجي تستلمه من المحل.',
      'en':
          'Write what you want and the store writes the goods price. Once you agree it prepares your order, and we tell you when to come and collect it.',
    },
    'store_pickup_cart_note': {
      'ar': 'بدون توصيل: بتستلم الطلب من المحل وبتدفع للمتجر.',
      'en':
          'No delivery: you collect the order at the store and pay the store.',
    },
    'store_pickup_debt_how': {
      'ar':
          'لتقديم طلب، وافق على دفع جزء منه مع هذا الطلب (2.00 ₪ على الأقل). تدفعه للمتجر مع ثمن البضاعة عند الاستلام، ويصل لمن تضرّر.',
      'en':
          'To order, agree to pay a part of it with this order (at least 2.00 ₪). You pay it to the store with the goods price when you collect, and it goes to whoever was harmed.',
    },
    'store_pickup_status_preparing_body': {
      'ar': 'لما يجهز بنبعتلك إشعار لتيجي تستلمه من المحل.',
      'en': "When it's ready we notify you to come and collect it.",
    },
    'store_pickup_status_ready': {
      'ar': 'طلبك جاهز للاستلام',
      'en': 'Your order is ready to collect',
    },
    'store_pickup_status_ready_body': {
      'ar': 'تعال استلمه من المحل وادفع للمتجر المبلغ المكتوب تحت.',
      'en':
          'Come and collect it at the store and pay the store the amount below.',
    },
    'store_pickup_status_done': {
      'ar': 'تم تسليم طلبك',
      'en': 'Your order was handed to you',
    },
    'store_pickup_status_done_body': {
      'ar': 'استلمت طلبك من المحل. شكراً لك.',
      'en': 'You collected your order at the store. Thank you.',
    },
    'store_pickup_status_no_show': {
      'ar': 'أُلغي الطلب لأنك لم تستلمه',
      'en': 'Cancelled: you did not collect it',
    },
    'store_pickup_status_no_show_body': {
      'ar': 'انتظرك المتجر أكثر من ساعة بعد جاهزية الطلب ولم تحضر لاستلامه.',
      'en':
          'The store waited more than an hour after the order was ready and you did not come.',
    },
    'store_pickup_pay_title': {
      'ar': 'المبلغ الذي تدفعه للمتجر',
      'en': 'What you pay the store',
    },
    'store_pickup_pay_total': {'ar': 'المجموع', 'en': 'Total'},
    'store_pickup_debt_note': {
      'ar': 'وافقت تدفعه لما طلبت. بتدفعه للمتجر مع ثمن البضاعة.',
      'en':
          'You agreed to pay it when ordering. Pay it to the store with the goods price.',
    },
    'store_pickup_chat_note': {
      'ar':
          'ما تتفقان عليه في المحادثة لا يغيّر السعر الذي كتبه المتجر. تنتهي المحادثة عند تسليم الطلب.',
      'en':
          'What you agree on in the chat does not change the price the store wrote. The chat ends when the order is handed over.',
    },
    'store_pickup_chat_closed': {
      'ar': 'انتهت محادثة المتجر لهذا الطلب: يمكنك قراءتها فقط.',
      'en': 'The store chat for this order has ended: you can only read it.',
    },
    'store_pickup_chat_empty_customer': {
      'ar': 'يمكنك مراسلة المتجر هنا بخصوص طلبك حتى تستلمه.',
      'en':
          'You can message the store about your order here until you collect it.',
    },
    // The customer agrees to the price of a pickup: no door and no driver;
    // what happens when they do not come is the store's «الزبون ما إجا».
    'store_pickup_agree_body': {
      'ar':
          'يبدأ المتجر بتجهيز طلبيتك خصيصاً لك فوراً، فلا يمكنك بعد الموافقة إلغاؤها أو إرجاعها. إن لم تأتِ لاستلامها من المحل خلال ساعة من جاهزيتها يحق للمتجر إلغاؤها.',
      'en':
          'The store starts making your order for you at once, so after you agree you can\'t cancel or return it. If you don\'t come to collect it at the store within an hour of it being ready, the store may cancel it.',
    },
    'store_pickup_agree_warning': {
      'ar':
          'انتبه: الطلبية تُجهَّز خصيصاً لك. بعد الموافقة على السعر لا يمكن إلغاؤها أو إرجاعها، ويظهر رقم هاتفك للمتجر ليتواصل معك.',
      'en':
          'Note: the order is made for you. Once you agree to the price it can\'t be cancelled or returned, and the store sees your phone number to contact you.',
    },
    'store_pickup_phone_hint': {
      'ar': 'هذا الرقم لن يظهر للمتجر إلا بعد الاتفاق على السعر',
      'en': 'The store sees this number only once the price is agreed',
    },
    // The customer of a pickup, on the store's card.
    'store_pickup_contact_customer': {
      'ar': 'الزبون الذي سيستلم الطلب',
      'en': 'The customer collecting it',
    },
    'store_pickup_call_customer': {
      'ar': 'اتصل بالزبون',
      'en': 'Call the customer',
    },
    // The open-order notice on the page of a store that offers pickup: the
    // open order may be either way.
    'shop_open_order_body_pickup': {
      'ar':
          'إن نسيت شيئاً اكتبه للمتجر في محادثة الطلب، وسيعدّل السعر إن لزم. تقدر تطلب من جديد بعد توصيل طلبك أو استلامه.',
      'en':
          'If you forgot something, write it to the store in the order chat; it will change the price if needed. You can order again once it is delivered or collected.',
    },
    'store_answer_left_store': {
      'ar': 'باقي لرد المتجر',
      'en': 'Time left for the store to answer',
    },
    'store_answer_left_you': {
      'ar': 'باقي لك للموافقة على السعر',
      'en': 'Time left for you to agree to the price',
    },
    'store_answer_left_you_store': {
      'ar': 'باقي لك للرد على الطلب',
      'en': 'Time left for you to answer',
    },
    'store_answer_left_customer': {
      'ar': 'باقي لموافقة الزبون',
      'en': 'Time left for the customer to agree',
    },
    'store_answer_time_up': {
      'ar': 'انتهت المهلة، يتم إلغاء الطلب…',
      'en': 'Time is up, the order is being cancelled…',
    },
    'store_price_change_time_up': {
      'ar': 'انتهت المهلة، يبقى السعر المتفق عليه',
      'en': 'Time is up, the agreed price stays',
    },
    'store_price_change_button': {'ar': 'تعديل السعر', 'en': 'Change price'},
    'price_change_title': {'ar': 'تعديل السعر', 'en': 'Change the price'},
    'store_price_change_current': {'ar': 'السعر الحالي', 'en': 'Price now'},
    'store_price_change_new': {'ar': 'السعر الجديد', 'en': 'New price'},
    'store_price_change_old': {'ar': 'السعر المتفق عليه', 'en': 'Agreed price'},
    'store_price_change_note': {'ar': 'شو تغيّر؟', 'en': 'What changed?'},
    'price_change_note_hint': {
      'ar': 'مثلاً: زدت ٢ بيبسي، أو الطريق أبعد من المتوقع',
      'en': 'E.g. added 2 Pepsi, or the way is longer than expected',
    },
    'driver_price_change_invalid': {
      'ar': 'اكتب سعراً بين {min} و 100000.00 ₪.',
      'en': 'Write a price between {min} and 100000.00 ₪.',
    },
    'driver_price_change_info': {
      'ar':
          'الزبون قبل عرضك: السعر الجديد يصله، فيوافق عليه، أو يبقي السعر القديم، أو يختار سائقاً آخر، أو يلغي الطلب. إن لم يرد خلال 30 دقيقة يبقى السعر المقبول.',
      'en':
          'The customer accepted your offer: the new price goes to them to accept, keep the old price, choose another driver or cancel the order. With no answer within 30 minutes, the accepted price stays.',
    },
    'driver_price_change_waiting_body': {
      'ar': 'لا يمكن «بدء التوصيل» حتى يرد الزبون أو تنتهي المهلة.',
      'en': '"Start delivery" waits until the customer answers or time is up.',
    },
    'driver_price_change_sent': {
      'ar': 'أُرسل السعر الجديد للزبون. انتظر موافقته قبل «بدء التوصيل».',
      'en':
          'The new price was sent to the customer. Wait for their answer before "Start delivery".',
    },
    'driver_offer_price_info': {
      'ar':
          'السعر الجديد يحل محل عرضك ويصل للزبون فوراً، ويبدأ وقت العرض من جديد.',
      'en':
          'The new price replaces your offer and reaches the customer at once; the offer time starts again.',
    },
    'driver_offer_price_changed': {
      'ar': 'تم تعديل سعر عرضك وأُبلغ الزبون.',
      'en': 'Your offer price was changed and the customer told.',
    },
    'order_price_change_title': {
      'ar': 'غيّر السائق سعر التوصيل',
      'en': 'The driver changed the delivery price',
    },
    'order_price_change_body': {
      'ar':
          'وافق على السعر الجديد، أو أبقِ السعر القديم بلا زيادة، أو ناقشه '
          'مع السائق في المحادثة. إن لم ترد خلال المهلة يبقى السعر القديم.',
      'en':
          'Accept the new price, keep the old one with no increase, or talk '
          'it over with the driver in the chat. With no answer in time, the '
          'old price stays.',
    },
    'order_price_change_discuss': {
      'ar': 'ناقش السعر مع السائق في المحادثة',
      'en': 'Discuss it with the driver in the chat',
    },
    'order_price_change_other_driver': {
      'ar': 'اختيار سائق آخر',
      'en': 'Choose another driver',
    },
    'order_price_change_none': {
      'ar': 'لا يوجد سعر جديد بانتظار ردك.',
      'en': 'No new price is waiting for your answer.',
    },
    'order_price_change_open': {
      'ar': 'السائق طلب تعديل السعر — رد الآن',
      'en': 'The driver asked to change the price — answer now',
    },
    'store_price_change_same': {
      'ar': 'هذا هو السعر الحالي. اكتب السعر الجديد.',
      'en': 'That is the price now. Write the new one.',
    },
    'store_price_change_priced_info': {
      'ar':
          'الزبون لم يوافق بعد: السعر الجديد يحل محل القديم ويبدأ وقت موافقته من جديد.',
      'en':
          'The customer has not agreed yet: the new price replaces the old one and their time starts again.',
    },
    'store_price_change_agreed_info': {
      'ar':
          'الزبون وافق على السعر: السعر الجديد يصله، فيوافق عليه، أو يبقي السعر القديم، أو يلغي الطلب. إن لم يرد خلال {time} يبقى السعر القديم.',
      'en':
          'The customer agreed already: the new price goes to them to accept, keep the old price or cancel the order. With no answer within {time}, the old price stays.',
    },
    'store_price_change_send': {'ar': 'حفظ السعر', 'en': 'Save price'},
    'store_price_change_send_ask': {
      'ar': 'أرسل للزبون',
      'en': 'Send to the customer',
    },
    'store_price_change_done': {
      'ar': 'تم تعديل السعر وأُبلغ الزبون.',
      'en': 'The price was changed and the customer told.',
    },
    'store_price_change_sent': {
      'ar': 'أُرسل السعر الجديد للزبون. انتظر موافقته قبل «جاهز للتسليم».',
      'en':
          'The new price was sent to the customer. Wait for their answer before "Ready for pick-up".',
    },
    'store_price_change_waiting': {
      'ar': 'بانتظار موافقة الزبون على',
      'en': 'Waiting for the customer to accept',
    },
    'store_price_change_waiting_body': {
      'ar': 'لا يمكن «جاهز للتسليم» حتى يرد الزبون أو تنتهي المهلة.',
      'en':
          '"Ready for pick-up" waits until the customer answers or time is up.',
    },
    'store_price_change_ask_body': {
      'ar': 'إن رفضت يبقى السعر المتفق عليه ويكمل المتجر طلبك.',
      'en': 'If you refuse, the agreed price stays and the store goes on.',
    },
    // A new price after the customer agreed (the owner, 2026-12-10).
    'store_price_change_again_title': {
      'ar': 'غيّر المتجر السعر مرة أخرى',
      'en': 'The store changed the price again',
    },
    'store_price_change_again_body': {
      'ar':
          'وافق على السعر الجديد، أو أبقِ السعر القديم بلا زيادة، أو ناقشه '
          'مع المتجر في المحادثة. إن لم ترد خلال المهلة يبقى السعر القديم.',
      'en':
          'Accept the new price, keep the old one with no increase, or talk '
          'it over with the store in the chat. With no answer in time, the '
          'old price stays.',
    },
    'store_price_change_accept_new': {
      'ar': 'موافق على السعر الجديد',
      'en': 'Accept the new price',
    },
    'store_order_place_needed': {
      'ar': 'اختر منطقتك مرة واحدة ليصل طلبك إلى السائقين القريبين، ثم أرسله.',
      'en':
          'Choose your area once so nearby drivers get your order, then send it.',
    },
    'store_order_other_store': {
      'ar': 'اطلب من متجر ثاني',
      'en': 'Order from another store',
    },
    'store_price_change_keep_old': {
      'ar': 'خلّيه على السعر القديم',
      'en': 'Keep the old price',
    },
    'store_price_change_discuss': {
      'ar': 'ناقش السعر في المحادثة',
      'en': 'Discuss it in the chat',
    },
    'store_price_change_pinned_title': {
      'ar': 'السعر الجديد بانتظار موافقتك',
      'en': 'The new price waits for your answer',
    },
    'store_price_change_from_to': {
      'ar': 'من {old} إلى {new}',
      'en': 'From {old} to {new}',
    },
    'store_price_change_cancel_order': {
      'ar': 'إلغاء الطلب',
      'en': 'Cancel the order',
    },
    'store_price_change_cancel_title': {
      'ar': 'إلغاء الطلب؟',
      'en': 'Cancel the order?',
    },
    'store_price_change_cancel_body': {
      'ar': 'سيتوقف المتجر عن تحضير طلبك ويُلغى. لا يمكن التراجع عن ذلك.',
      'en':
          'The store stops preparing your order and it is cancelled. '
          'This cannot be undone.',
    },
    'store_price_change_cancelled': {
      'ar': 'تم إلغاء الطلب.',
      'en': 'The order is cancelled.',
    },
    'store_price_change_why': {'ar': 'السبب', 'en': 'Why'},
    'store_price_change_accepted': {
      'ar': 'تم. السعر الجديد هو المعتمد الآن.',
      'en': 'Done. The new price is the price now.',
    },
    'store_price_change_kept': {
      'ar': 'بقي السعر المتفق عليه.',
      'en': 'The agreed price stays.',
    },
    'store_price_changed_from': {
      'ar': 'تغيّر السعر من',
      'en': 'Price changed from',
    },
    'shop_open_order_title': {
      'ar': 'عندك طلب مفتوح من هذا المتجر',
      'en': 'You have an open order from this store',
    },
    'shop_open_order_body': {
      'ar':
          'إن نسيت شيئاً اكتبه للمتجر في محادثة الطلب، وسيعدّل السعر إن لزم. تقدر تطلب من جديد بعد توصيل طلبك.',
      'en':
          'If you forgot something, write it to the store in the order chat; it will change the price if needed. You can order again once it is delivered.',
    },
    'shop_open_order_view': {'ar': 'عرض الطلب', 'en': 'View order'},
    'shop_open_order_chat': {
      'ar': 'محادثة المتجر',
      'en': 'Chat with the store',
    },
    // How long a side had to answer a store order (the owner sets it).
    'store_answer_time_few': {'ar': '{n} دقائق', 'en': '{n} minutes'},
    'store_answer_time_many': {'ar': '{n} دقيقة', 'en': '{n} minutes'},
    'store_order_past_expired_store': {
      'ar': 'انتهت المهلة: لم ترد خلال {time}',
      'en': 'Timed out: you did not answer within {time}',
    },
    'store_order_past_expired_customer': {
      'ar': 'انتهت المهلة: لم يوافق الزبون خلال {time}',
      'en': 'Timed out: the customer did not agree within {time}',
    },
    'store_ratings_title': {'ar': 'تقييم متجري', 'en': 'My store\'s rating'},
    'store_ratings_empty_title': {
      'ar': 'لا تقييمات بعد',
      'en': 'No ratings yet',
    },
    'store_ratings_empty_body': {
      'ar': 'يقيّم الزبائن متجرك بعد أن تجهّز طلباتهم.',
      'en': 'Customers rate your store after you get their orders ready.',
    },
    'store_rating_none': {'ar': 'لا تقييمات بعد', 'en': 'No ratings yet'},
    'shop_open_now': {'ar': 'مفتوح الآن', 'en': 'Open now'},
    'shop_closed_now': {'ar': 'مغلق الآن', 'en': 'Closed now'},
    'shop_today_hours': {'ar': 'اليوم: {hours}', 'en': 'Today: {hours}'},
    'shop_hours_link': {'ar': 'الدوام', 'en': 'Hours'},
    'shop_map_link': {'ar': 'الخريطة', 'en': 'Map'},
    'shop_rating_none_hint': {
      'ar': 'يظهر بعد أول تقييم من زبون',
      'en': 'Shows after the first customer rating',
    },
    'store_rating_count': {'ar': '{n} تقييم', 'en': '{n} ratings'},
    'store_rate_button': {'ar': 'قيّم المتجر', 'en': 'Rate the store'},
    'store_rate_title': {'ar': 'قيّم المتجر', 'en': 'Rate the store'},
    'store_rate_body': {
      'ar': 'كيف كانت تجربتك مع {store}؟ تقييمك يظهر للزبائن الآخرين.',
      'en': 'How was {store}? Other customers see your rating.',
    },
    'store_rate_done': {
      'ar': 'شكراً، وصل تقييمك للمتجر',
      'en': 'Thank you, your rating was sent',
    },
    'store_rate_yours': {
      'ar': 'تقييمك للمتجر',
      'en': 'Your rating of the store',
    },
    'store_order_reason': {'ar': 'السبب', 'en': 'Reason'},
    'store_order_agree': {
      'ar': 'موافق، ابدأ التحضير',
      'en': 'Agree, start preparing',
    },
    'store_order_cancel': {'ar': 'إلغاء الطلب', 'en': 'Cancel the order'},
    'store_order_cancel_title': {
      'ar': 'إلغاء الطلب؟',
      'en': 'Cancel the order?',
    },
    'store_order_cancel_body': {
      'ar': 'سيُلغى طلبك ويُبلَّغ المتجر.',
      'en': 'Your order is cancelled and the store is told.',
    },
    'store_order_agree_title': {
      'ar': 'الموافقة على السعر؟',
      'en': 'Agree to the price?',
    },
    'store_order_agree_body': {
      'ar':
          'يبدأ المتجر بتجهيز طلبيتك خصيصاً لك فوراً، فلا يمكنك بعد الموافقة إلغاؤها أو إرجاعها. رفض استلامها عند الباب أو عدم الرد على السائق يُسجَّل مخالفة على حسابك، وتكرارها يجمّد الحساب.',
      'en':
          'The store starts making your order for you at once, so after you agree you can\'t cancel or return it. Refusing it at the door or not answering the driver is recorded against your account, and doing it again freezes the account.',
    },
    'store_order_agree_warning': {
      'ar':
          'انتبه: الطلبية تُجهَّز خصيصاً لك. بعد الموافقة على السعر لا يمكن إلغاؤها أو إرجاعها، ورفض استلامها يُسجَّل مخالفة على حسابك.',
      'en':
          'Note: the order is made for you. Once you agree to the price it can\'t be cancelled or returned, and refusing it is recorded against your account.',
    },
    'store_order_view_offers': {
      'ar': 'عرض عروض التوصيل',
      'en': 'See the delivery offers',
    },
    'store_order_delivery': {'ar': 'التوصيل', 'en': 'Delivery'},
    'store_order_delivery_pending': {
      'ar': 'بانتظار عروض السائقين',
      'en': 'Waiting for drivers\' offers',
    },
    'store_order_delivery_offered': {
      'ar': 'وصلت عروض من السائقين',
      'en': 'Drivers sent offers',
    },
    'store_order_delivery_accepted': {
      'ar': 'قبلت عرض سائق',
      'en': 'You accepted a driver\'s offer',
    },
    'store_order_delivery_fulfilling': {
      'ar': 'السائق في الطريق',
      'en': 'The driver is on the way',
    },
    'store_order_delivery_completed': {'ar': 'تم التوصيل', 'en': 'Delivered'},
    'store_order_delivery_cancelled': {
      'ar': 'أُلغي التوصيل',
      'en': 'Delivery cancelled',
    },
    'store_order_delivery_expired': {
      'ar': 'انتهت مدة العروض',
      'en': 'The offers period ended',
    },
    'customer_store_orders_title': {
      'ar': 'طلباتي من المتاجر',
      'en': 'My store orders',
    },
    'customer_store_orders_active': {
      'ar': 'طلبات عند المتاجر: {n}',
      'en': 'Orders with stores: {n}',
    },
    'customer_store_orders_empty': {
      'ar': 'لا توجد طلبات من المتاجر بعد.',
      'en': 'No store orders yet.',
    },
    'store_orders_title': {'ar': 'طلبات المتجر', 'en': 'Store orders'},
    'store_orders_tab_new': {'ar': 'جديدة', 'en': 'New'},
    'store_orders_tab_preparing': {'ar': 'قيد التحضير', 'en': 'Preparing'},
    'store_orders_tab_past': {'ar': 'السابقة', 'en': 'Past'},
    'store_billing_title': {
      'ar': 'حسابي مع المنصة',
      'en': 'My account with the platform',
    },
    'store_billing_owed': {'ar': 'عليك الآن', 'en': 'You owe now'},
    'store_billing_owed_short': {
      'ar': 'عليك {amount} ₪',
      'en': 'You owe {amount} ₪',
    },
    'store_billing_plan_none': {
      'ar': 'بلا رسوم على متجرك حالياً',
      'en': 'No fees on your store for now',
    },
    'store_billing_plan_subscription': {
      'ar': 'اشتراك {amount} ₪ كل {days} يوماً',
      'en': 'Subscription of {amount} ₪ every {days} days',
    },
    'store_billing_plan_subscription_month': {
      'ar': 'اشتراك {amount} ₪ كل شهر',
      'en': 'Subscription of {amount} ₪ every month',
    },
    'store_billing_plan_percent': {
      'ar': 'عمولة {rate}% من ثمن البضاعة لكل طلب',
      'en': 'Commission of {rate}% of the goods price per order',
    },
    'store_billing_plan_fixed': {
      'ar': 'عمولة {amount} ₪ لكل طلب',
      'en': 'Commission of {amount} ₪ per order',
    },
    'store_billing_cycle_ends': {
      'ar': 'تنتهي الدورة الحالية: {date}',
      'en': 'The current cycle ends: {date}',
    },
    'store_billing_grace_ends': {
      'ar': 'آخر موعد للدفع: {date}',
      'en': 'Pay by: {date}',
    },
    'store_billing_frozen_since': {
      'ar': 'المتجر مغلق لعدم الدفع منذ {date}',
      'en': 'Closed for not paying since {date}',
    },
    'store_billing_due_notice': {
      'ar': 'عليك {amount} ₪ للمنصة. ادفعها قبل {date} حتى لا يُغلق متجرك.',
      'en':
          'You owe the platform {amount} ₪. Pay by {date} so your store is not closed.',
    },
    'store_billing_frozen_notice': {
      'ar':
          'متجرك مغلق مؤقتاً لعدم دفع {amount} ₪ للمنصة. ادفعها وأدخل رمز تأكيد الدفع فيُفتح من جديد.',
      'en':
          'Your store is closed for not paying {amount} ₪ to the platform. Pay and enter the payment code to reopen it.',
    },
    'store_billing_how_to_pay': {
      'ar':
          'لدفع مستحقات المنصة تواصل مع فريق المبيعات على واتساب، وبعد الدفع يرسل لك رمز تأكيد تُدخله هنا.',
      'en':
          'To pay the platform, contact the sales team on WhatsApp. After you pay they send you a code to enter here.',
    },
    'store_billing_code_instructions': {
      'ar':
          'أدخل رمز تأكيد الدفع (8 أرقام) كما وصلك من فريق المبيعات. يعمل مرة واحدة ولمدة {hours} ساعة.',
      'en':
          'Enter the 8-digit payment code the sales team sent you. It works once, for {hours} hours.',
    },
    'store_billing_code_format': {
      'ar': 'رمز تأكيد الدفع 8 أرقام.',
      'en': 'The payment code is 8 digits.',
    },
    'store_billing_attempts_left': {
      'ar': 'المحاولات المتبقية: {n}',
      'en': 'Attempts left: {n}',
    },
    'store_billing_paid': {
      'ar': 'تم تأكيد دفع {amount} ₪. الفاتورة {invoice}.',
      'en': 'Payment of {amount} ₪ confirmed. Invoice {invoice}.',
    },
    'store_billing_paid_partial': {
      'ar':
          'تم تأكيد دفعة {amount} ₪. الباقي {remaining} ₪. الفاتورة {invoice}.',
      'en':
          'Payment of {amount} ₪ confirmed. {remaining} ₪ left. Invoice {invoice}.',
    },
    'store_billing_paid_label': {'ar': 'المدفوع', 'en': 'Paid'},
    'store_billing_remaining_label': {'ar': 'الباقي', 'en': 'Left'},
    'store_billing_no_invoices': {
      'ar': 'لا توجد فواتير بعد: تصدر فاتورة مع كل دفعة.',
      'en': 'No invoices yet: one is issued with each payment.',
    },
    'store_billing_entries': {'ar': 'الحركات', 'en': 'Activity'},
    'store_billing_no_entries': {
      'ar': 'لا توجد حركات بعد.',
      'en': 'Nothing yet.',
    },
    'store_billing_kind_commission': {
      'ar': 'عمولة طلب',
      'en': 'Order commission',
    },
    'store_billing_kind_subscription': {
      'ar': 'اشتراك الدورة',
      'en': 'Cycle subscription',
    },
    'store_billing_kind_adjustment': {
      'ar': 'تعديل من الإدارة',
      'en': 'Adjustment by the team',
    },
    'store_billing_kind_payment': {'ar': 'دفعة', 'en': 'Payment'},
    // The order insurance, and a customer's insurance debt the store collected
    // at a pickup («استلام من المحل»): followed by the order's number.
    'store_billing_kind_own_delivery': {
      'ar': 'توصيل بنفسك، طلب',
      'en': 'Delivered yourself, order',
    },
    'store_billing_own_delivery_rate': {
      'ar': 'زي السائق: {rate}',
      'en': "A driver's: {rate}",
    },
    'store_billing_own_delivery_free': {
      'ar': 'ببلاش بالشهر المجاني',
      'en': 'Free in your free month',
    },
    'store_billing_sale_in_subscription': {
      'ar': 'عمولة البيع: 0 ₪ (مشمولة بالاشتراك)',
      'en': 'Sale commission: 0 ₪ (in your subscription)',
    },
    'store_billing_kind_insurance': {
      'ar': 'تأمين طلب',
      'en': 'Order insurance',
    },
    'store_billing_kind_insurance_debt': {
      'ar': 'دين تأمين على زبون قبضته للمنصة، طلب',
      'en': 'Customer insurance debt you collected for the platform, order',
    },
    'store_billing_rate_percent': {
      'ar': '{rate}% من {price}',
      'en': '{rate}% of {price}',
    },
    'store_billing_rate_fixed': {
      'ar': '{amount} للطلب',
      'en': '{amount} per order',
    },
    'store_billing_voided': {
      'ar': 'أُلغيت: أُلغي التوصيل',
      'en': 'Cancelled: the delivery was cancelled',
    },
    // The team undid a payment, or a commission it had let an order off.
    'store_billing_voided_by_team': {
      'ar': 'أُلغيت: تراجع عنها فريق سويفورا',
      'en': 'Cancelled: the Swifora team undid it',
    },
    'store_invoice_title': {'ar': 'الفاتورة', 'en': 'Invoice'},
    // The store's invoice, as detailed as the driver's (2026-12-18).
    'invoice_store': {'ar': 'المتجر', 'en': 'Store'},
    'invoice_store_id': {'ar': 'ID المتجر', 'en': 'Store ID'},
    'invoice_method_store_code': {
      'ar': 'رمز تأكيد في التطبيق',
      'en': 'Confirmation code in the app',
    },
    'invoice_method_store_code_partial': {
      'ar': 'دفعة جزئية برمز تأكيد في التطبيق',
      'en': 'Part payment with a confirmation code in the app',
    },
    'store_invoice_orders': {'ar': 'الطلبات', 'en': 'Orders'},
    'store_invoice_no_orders': {
      'ar': 'ما في طلبات بهالفترة.',
      'en': 'No orders in this period.',
    },
    'store_invoice_agreed_at': {'ar': 'تاريخ الموافقة', 'en': 'Agreed on'},
    'store_invoice_goods': {'ar': 'ثمن البضاعة', 'en': 'Goods'},
    'store_invoice_goods_total': {
      'ar': 'مجموع ثمن البضاعة المباعة',
      'en': 'Goods sold in total',
    },
    'store_invoice_lines': {'ar': 'بنود الحساب', 'en': 'Account lines'},
    'store_invoice_line': {'ar': 'البند', 'en': 'Line'},
    'store_invoice_summary_received': {
      'ar': 'طلبات وصلتك',
      'en': 'Orders received',
    },
    'store_invoice_summary_priced': {
      'ar': 'طلبات حطيت سعرها',
      'en': 'Orders you priced',
    },
    'store_invoice_summary_agreed': {
      'ar': 'طلبات وافق عليها الزبون',
      'en': 'Orders the customer agreed to',
    },
    'store_invoice_summary_delivered': {
      'ar': 'طلبات توصّلت للزبون',
      'en': 'Orders delivered',
    },
    'store_invoice_summary_refused': {
      'ar': 'طلبات رفضتها',
      'en': 'Orders you refused',
    },
    'store_invoice_summary_cancelled': {
      'ar': 'طلبات انلغت',
      'en': 'Orders cancelled',
    },
    'store_invoice_summary_expired': {
      'ar': 'طلبات انتهت مهلتها',
      'en': 'Orders that timed out',
    },
    'store_invoice_summary_returned': {
      'ar': 'طلبات رجعت للمتجر',
      'en': 'Orders returned to the store',
    },
    'store_invoice_status_delivered': {'ar': 'توصّل', 'en': 'Delivered'},
    'store_invoice_status_returned': {
      'ar': 'رجع للمتجر',
      'en': 'Returned to the store',
    },
    'store_invoice_status_preparing': {
      'ar': 'قيد التحضير',
      'en': 'Being prepared',
    },
    'store_invoice_status_ready': {'ar': 'مع السائق', 'en': 'With the driver'},
    'store_invoice_status_cancelled': {'ar': 'انلغى', 'en': 'Cancelled'},
    'store_invoice_status_expired': {'ar': 'انتهت مهلته', 'en': 'Timed out'},
    'store_invoice_no_lines': {
      'ar': 'دفعة من مستحقات سابقة.',
      'en': 'A payment of earlier dues.',
    },
    'store_invoice_partial': {
      'ar': 'دفعة جزئية: الباقي يبقى عليك حتى تدفعه.',
      'en': 'A partial payment: the rest stays owed until paid.',
    },
    'store_account_title': {'ar': 'حساب المتجر', 'en': 'Store account'},
    'store_account_store_name': {'ar': 'اسم المتجر', 'en': 'Store name'},
    'store_account_section': {'ar': 'القسم', 'en': 'Section'},
    'store_account_id': {'ar': 'رقم الحساب', 'en': 'Account number'},
    // «اطلب تغيير بيانات المتجر» (the owner, 2026-12-17).
    'store_change_title': {
      'ar': 'تغيير بيانات المتجر',
      'en': 'Change store details',
    },
    'store_change_hint': {
      'ar':
          'اسم المتجر وقسمه وعنوانه ورقمه يغيّرها فريق سويفورا. اكتب ما تريد تغييره، ونعدّله لك.',
      'en':
          'The Swifora team changes the store name, section, address and phone. Write what you want changed and we will do it.',
    },
    'store_change_button': {
      'ar': 'اطلب تغيير بيانات المتجر',
      'en': 'Request a change',
    },
    'store_change_pending_title': {
      'ar': 'طلبك عند الفريق',
      'en': 'Your request is with the team',
    },
    'store_change_pending_hint': {
      'ar': 'نردّ عليك بإشعار',
      'en': 'We will reply with a notification',
    },
    'store_change_sent_at': {'ar': 'أُرسل {date}', 'en': 'Sent {date}'},
    'store_change_rejected': {
      'ar': 'لم يُقبل طلبك الأخير: {reason}',
      'en': 'Your last request was not accepted: {reason}',
    },
    'store_change_done': {
      'ar': 'تم تعديل بياناتك حسب طلبك الأخير.',
      'en': 'Your details were changed as you asked.',
    },
    'store_change_sheet_hint': {
      'ar':
          'اكتب ما تريد تغييره بالتفصيل: الاسم الجديد، أو العنوان، أو الرقم، أو أي شيء آخر.',
      'en':
          'Write in detail what you want changed: the new name, address, phone or anything else.',
    },
    'store_change_field_label': {
      'ar': 'ما الذي تريد تغييره؟',
      'en': 'What do you want changed?',
    },
    'store_change_field_example': {
      'ar': 'مثلاً: غيّروا اسم المتجر إلى «مخبز الياسمين»',
      'en': 'For example: change the store name to “Jasmine Bakery”',
    },
    'store_change_too_short': {
      'ar': 'اكتب {min} أحرف على الأقل.',
      'en': 'Write at least {min} characters.',
    },
    'store_change_send': {'ar': 'إرسال الطلب', 'en': 'Send request'},
    'store_change_sent': {
      'ar': 'وصل طلبك للفريق، ونردّ عليك بإشعار.',
      'en': 'The team got your request and will reply with a notification.',
    },
    'store_orders_tab_with_driver': {
      'ar': 'مع السائق',
      'en': 'With the driver',
    },
    'store_orders_with_driver_count': {
      'ar': 'لم يستلمها السائق بعد: {n}',
      'en': 'Not picked up yet: {n}',
    },
    'store_orders_empty_with_driver': {
      'ar': 'لا توجد طلبات جاهزة بانتظار السائق.',
      'en': 'No ready orders waiting for a driver.',
    },
    'store_delivery_waiting_driver': {
      'ar': 'بانتظار سائق',
      'en': 'Waiting for a driver',
    },
    'store_delivery_waiting_wider': {
      'ar': 'بانتظار سائق (أُرسلت لسائقي المحافظة)',
      'en': 'Waiting for a driver (sent to the whole governorate)',
    },
    'store_delivery_driver_on_way': {
      'ar': 'السائق في الطريق إليك',
      'en': 'The driver is on the way to you',
    },
    'store_delivery_picked_up': {
      'ar': 'استلم السائق البضاعة',
      'en': 'The driver picked the goods up',
    },
    'store_delivery_delivered': {'ar': 'تم التوصيل', 'en': 'Delivered'},
    'store_delivery_returning': {
      'ar': 'السائق يعيد البضاعة إليك',
      'en': 'The driver is bringing the goods back',
    },
    'store_delivery_returned': {
      'ar': 'استلمت البضاعة المرتجعة',
      'en': 'The goods are back',
    },
    'store_delivery_cancelled': {
      'ar': 'أُلغي التوصيل',
      'en': 'Delivery cancelled',
    },
    'store_handover_code': {'ar': 'رمز التسليم', 'en': 'Hand-over code'},
    'store_handover_code_note': {
      'ar': 'أعطه للسائق عند استلام الطلبية فقط، بعد أن يدفع ثمن البضاعة.',
      'en':
          'Give it to the driver only when they pick up and pay for the goods.',
    },
    'store_goods_returned_title': {
      'ar': 'استلمت البضاعة المرتجعة؟',
      'en': 'Got the goods back?',
    },
    'store_goods_returned_body': {
      'ar':
          'أكّد فقط بعد أن تصلك البضاعة وتعيد للسائق ثمنها. يُغلق الطلب ويُبلَّغ السائق والزبون.',
      'en':
          'Confirm only once the goods are back and you paid the driver back. The order is closed and the driver and the customer are told.',
    },
    'store_goods_returned_button': {
      'ar': 'استلمت البضاعة المرتجعة',
      'en': 'I got the goods back',
    },
    'store_goods_returned_done': {
      'ar': 'أُغلق الطلب.',
      'en': 'The order is closed.',
    },
    'store_order_delivery_returning': {
      'ar': 'تعذّر التوصيل، والسائق يعيد البضاعة للمتجر',
      'en': 'Delivery failed; the driver is taking the goods back to the store',
    },
    'store_order_delivery_returned': {
      'ar': 'أُعيدت البضاعة للمتجر وأُلغي الطلب',
      'en': 'The goods went back to the store; the order is cancelled',
    },
    // Taking a store order's goods back (services/storeReturns.js).
    'return_wait_title': {'ar': 'انتظر الزبون', 'en': 'Wait for the customer'},
    'return_wait_body': {
      'ar': 'حاول الاتصال بالزبون أو مراسلته. إن ردّ سلّمه الطلب كالمعتاد.',
      'en':
          'Try to call or message the customer. If they answer, deliver as usual.',
    },
    'return_team_title': {
      'ar': 'فريق سويفورا يتابع الطلب',
      'en': 'The Swifora team is on it',
    },
    'return_team_body': {
      'ar': 'وصل بلاغك للفريق، وسيتواصل معك ومع الزبون.',
      'en':
          'Your report reached the team; they will contact you and the customer.',
    },
    'return_ready_title': {
      'ar': 'أعد البضاعة للمتجر',
      'en': 'Take the goods back to the store',
    },
    'return_ready_body': {
      'ar':
          'اضغط «استرجاع» وارجع للمتجر الذي استلمت منه. يعيد لك ثمن البضاعة ويعطيك رمز الاسترجاع.',
      'en':
          'Press Return and go back to the store you picked up from. It pays you back and gives you the return code.',
    },
    'return_start_button': {'ar': 'استرجاع', 'en': 'Return'},
    'return_started_title': {
      'ar': 'رمز الاسترجاع عند المتجر',
      'en': 'The store has the return code',
    },
    'return_started_body': {
      'ar':
          'سلّم البضاعة للمتجر الذي استلمت منه، فيعيد لك ثمنها ويعطيك رمز الاسترجاع لتكتبه هنا.',
      'en':
          'Hand the goods to the store you picked up from; it pays you back and gives you the return code to type here.',
    },
    'return_code_button': {
      'ar': 'أدخل رمز الاسترجاع',
      'en': 'Enter the return code',
    },
    'return_code_title': {'ar': 'رمز الاسترجاع', 'en': 'Return code'},
    'return_code_note': {
      'ar':
          'سلّم البضاعة لـ{store} وخذ ثمنها {price} ₪، ثم اكتب الرمز المكوّن من 4 أرقام الذي يعطيك إياه.',
      'en':
          'Hand the goods to {store}, take back their price ({price} ₪), then type the 4-digit code it gives you.',
    },
    'return_code_label': {'ar': 'رمز الاسترجاع', 'en': 'Return code'},
    'return_code_send': {'ar': 'تأكيد الاسترجاع', 'en': 'Confirm the return'},
    'store_return_confirm_button': {
      'ar': 'تأكيد الاسترجاع',
      'en': 'Confirm the return',
    },
    'store_return_refuse_button': {
      'ar': 'رفض الاسترجاع',
      'en': 'Refuse the return',
    },
    'store_return_code_title': {'ar': 'رمز الاسترجاع', 'en': 'Return code'},
    'store_return_code_body': {
      'ar':
          'بعد أن تستلم البضاعة وتعيد للسائق ثمنها، أعطه هذا الرمز ليكتبه، فيُغلق الطلب.',
      'en':
          'Once you have the goods back and paid the driver back, give them this code to type, and the order closes.',
    },
    'store_return_refuse_title': {
      'ar': 'رفض استرجاع البضاعة؟',
      'en': 'Refuse the goods back?',
    },
    'store_return_refuse_body': {
      'ar':
          'تبقى البضاعة مع السائق الذي دفع لك ثمنها، ويُغلق الطلب، وتبقى عمولة الطلب عليك.',
      'en':
          'The goods stay with the driver, who paid you for them; the order closes and you still owe its commission.',
    },
    'store_return_refuse_done': {
      'ar': 'رُفض الاسترجاع وأُغلق الطلب.',
      'en': 'Return refused; the order is closed.',
    },
    'store_delivery_kept_by_driver': {
      'ar': 'بقيت البضاعة مع السائق',
      'en': 'The goods stayed with the driver',
    },
    'store_order_delivery_kept': {
      'ar': 'تعذّر التوصيل، ورفض المتجر استرجاع البضاعة فبقيت مع السائق',
      'en':
          'Delivery failed; the store refused the goods back, so they stayed with the driver',
    },
    'delivery_code_title': {'ar': 'رمز الاستلام', 'en': 'Delivery code'},
    'delivery_code_note_start': {
      'ar': 'أعطِ هذا الرمز للسائق ',
      'en': 'Give this code to the driver ',
    },
    'delivery_code_note_bold': {
      'ar': 'فقط بعد ما تستلم طلبك وتتأكد منه',
      'en': 'only once you have your order and checked it',
    },
    'delivery_code_note_end': {
      'ar': '. الرمز هو تأكيدك على الاستلام، وبيحفظ حقك وحق السائق.',
      'en':
          '. The code is your confirmation that you received it, and it protects you and the driver.',
    },
    'delivery_code_someone_else': {
      'ar': 'إذا حدا غيرك رح يستلم، ابعتله الرمز.',
      'en': 'If someone else will receive it, send them the code.',
    },
    'delivery_code_copy': {'ar': 'نسخ الرمز', 'en': 'Copy code'},
    'delivery_code_share': {'ar': 'إرسال الرمز', 'en': 'Send code'},
    'delivery_code_copied': {'ar': 'تم نسخ الرمز', 'en': 'Code copied'},
    'delivery_code_share_text': {
      'ar':
          'رمز استلام طلبي من سويفورا: {code}\nأعطِه للسائق فقط بعد ما تستلم الطلب وتتأكد منه.',
      'en':
          'My Swifora delivery code: {code}\nGive it to the driver only once you have the order and checked it.',
    },
    'delivery_code_share_copied': {
      'ar': 'تم نسخ الرسالة مع الرمز، الصقها في المحادثة.',
      'en': 'The message with the code is copied: paste it in a chat.',
    },
    'delivery_code_dialog_title': {
      'ar': 'تسليم الطلب للزبون',
      'en': 'Handing the order to the customer',
    },
    'delivery_code_dialog_note_start': {
      'ar': 'بعد ما يستلم الزبون الطلب، اطلب منه ',
      'en': 'Once the customer has the order, ask them for the ',
    },
    'delivery_code_dialog_note_end': {
      'ar': ' (4 أرقام) واكتبه هنا لإنهاء التوصيل.',
      'en': ' (4 digits) and type it here to finish the delivery.',
    },
    'delivery_code_send': {'ar': 'تم التسليم', 'en': 'Delivered'},
    'delivery_without_code_link': {
      'ar': 'الزبون ما معه الرمز',
      'en': 'The customer has no code',
    },
    'delivery_without_code_title': {
      'ar': 'التسليم بدون رمز',
      'en': 'Delivering without the code',
    },
    'delivery_without_code_message': {
      'ar':
          'سنطلب من الزبون تأكيد الاستلام من التطبيق، وما بيكتمل الطلب إلا إذا أكّد هو أو الدعم. الأفضل تطلب منه الرمز: موجود عنده بصفحة طلباته وبالإشعار.',
      'en':
          'The customer is asked to confirm in the app; the order completes only when they or support confirm. Better ask them for the code: it is on their orders page and in the notification.',
    },
    'code_paste': {'ar': 'لصق الرمز', 'en': 'Paste code'},
    'awaiting_confirmation_no_code_note': {
      'ar':
          'سلّمت بدون رمز، فالطلب بيكتمل لما يأكّد الزبون من تطبيقه أو يتأكد الدعم منه. ما في إشي مطلوب منك، وبتقدر تكمل شغلك.',
      'en':
          'Delivered without the code: the order completes when the customer confirms in their app, or support checks with them. Nothing else is needed from you.',
    },
    'awaiting_confirmation_type_code': {
      'ar': 'أعطاني الزبون الرمز',
      'en': 'The customer gave me the code',
    },
    'delivery_without_code_send': {
      'ar': 'اطلب التأكيد من الزبون',
      'en': 'Ask the customer to confirm',
    },
    'delivery_code_completed': {
      'ar': 'تم تسليم الطلب واكتمل بنجاح',
      'en': 'Delivered: the order is complete',
    },
    'handover_code_title': {
      'ar': 'استلام الطلبية من المتجر',
      'en': 'Picking the order up from the store',
    },
    'handover_code_note': {
      'ar':
          'ادفع لـ{store} ثمن البضاعة {price} ₪، واطلب منه رمز التسليم (4 أرقام) واكتبه هنا لبدء التوصيل.',
      'en':
          'Pay {store} the goods price, {price} ₪, ask for the 4-digit hand-over code and type it here to start the delivery.',
    },
    'handover_the_store': {'ar': 'المتجر', 'en': 'the store'},
    'handover_code_label': {'ar': 'رمز التسليم', 'en': 'Hand-over code'},
    'handover_code_send': {
      'ar': 'استلمت، ابدأ التوصيل',
      'en': 'Picked up: start delivering',
    },
    'cancel_order_store': {
      'ar':
          'جهّز المتجر طلبيتك. سيُبلَّغ المتجر بالإلغاء وسببه، ويُسجَّل الإلغاء على حسابك.',
      'en':
          'The store already prepared your order. The store is told you cancelled and why, and it is kept on your account.',
    },
    'store_orders_new_count': {'ar': 'جديدة: {n}', 'en': 'New: {n}'},
    'store_orders_waiting_count': {
      'ar': 'بانتظار الزبون: {n}',
      'en': 'Waiting for the customer: {n}',
    },
    'store_orders_preparing_count': {
      'ar': 'قيد التحضير: {n}',
      'en': 'Preparing: {n}',
    },
    'store_orders_empty_new': {
      'ar': 'لا توجد طلبات جديدة. تصلك الطلبات وأنت مفتوح، مع صوت تنبيه.',
      'en':
          'No new orders. Orders reach you while you are open, with an alert sound.',
    },
    'store_orders_empty_new_open': {
      'ar': 'لا طلبات جديدة الآن',
      'en': 'No new orders right now',
    },
    'store_orders_empty_new_open_body': {
      'ar': 'متجرك مفتوح. عند وصول طلب تسمع تنبيهاً ويظهر هنا.',
      'en':
          'Your store is open. When an order arrives you hear an alert and it shows here.',
    },
    'store_orders_empty_new_closed': {
      'ar': 'متجرك مغلق، لا تصلك طلبات',
      'en': 'Your store is closed, no orders reach you',
    },
    'store_open_now': {'ar': 'افتح المتجر', 'en': 'Open the store'},
    'store_today_orders': {'ar': 'طلبات اليوم', 'en': 'Today\'s orders'},
    'store_today_sales': {'ar': 'مبيعات اليوم', 'en': 'Today\'s sales'},
    'store_orders_preparing_link': {
      'ar': 'لديك {n} قيد التحضير',
      'en': 'You have {n} being prepared',
    },
    'store_orders_empty_preparing': {
      'ar': 'لا توجد طلبات قيد التحضير.',
      'en': 'No orders being prepared.',
    },
    'store_orders_empty_past': {
      'ar': 'لا توجد طلبات سابقة.',
      'en': 'No past orders.',
    },
    'store_order_customer': {'ar': 'الزبون', 'en': 'Customer'},
    'store_order_accept_price': {
      'ar': 'قبول وكتابة السعر',
      'en': 'Accept and write the price',
    },
    'store_order_refuse': {'ar': 'رفض', 'en': 'Decline'},
    'store_order_price_title': {'ar': 'ثمن البضاعة', 'en': 'Goods price'},
    'store_order_price_hint': {'ar': 'بالشيكل', 'en': 'In shekels'},
    'store_order_price_note': {
      'ar': 'يراه الزبون قبل أن يوافق، ويدفعه لك السائق عند الاستلام.',
      'en':
          'The customer sees it before agreeing; the driver pays it to you on pick-up.',
    },
    'store_order_price_invalid': {
      'ar': 'اكتب سعراً أكبر من 0 وحتى 10000.',
      'en': 'Write a price above 0 and up to 10000.',
    },
    'store_order_price_send': {
      'ar': 'إرسال السعر للزبون',
      'en': 'Send the price to the customer',
    },
    'store_order_waiting_customer': {
      'ar': 'بانتظار موافقة الزبون على السعر',
      'en': 'Waiting for the customer to agree to the price',
    },
    'store_order_refuse_title': {
      'ar': 'رفض الطلب؟',
      'en': 'Decline the order?',
    },
    'store_order_refuse_hint': {
      'ar': 'السبب (اختياري، يراه الزبون)',
      'en': 'Reason (optional, the customer sees it)',
    },
    'store_order_ready_button': {
      'ar': 'جاهز للتسليم',
      'en': 'Ready for pick-up',
    },
    'store_order_ready_title': {
      'ar': 'الطلب جاهز للتسليم؟',
      'en': 'Is the order ready for pick-up?',
    },
    'store_order_ready_body': {
      'ar': 'يُرسل الطلب للسائقين، ويدفع لك السائق ثمن البضاعة عند الاستلام.',
      'en':
          'The order goes to the drivers; the driver pays you the goods price on pick-up.',
    },
    'store_order_ready_done': {
      'ar': 'أُرسل الطلب للسائقين.',
      'en': 'The order went to the drivers.',
    },
    'live_open_action': {'ar': 'عرض', 'en': 'View'},
    'store_order_new_arrived': {
      'ar': 'وصل طلب جديد',
      'en': 'A new order arrived',
    },
    'store_order_past_ready': {
      'ar': 'أُرسل للسائقين',
      'en': 'Sent to the drivers',
    },
    'store_order_past_refused': {'ar': 'رفضته', 'en': 'You declined it'},
    'store_order_past_cancelled': {
      'ar': 'ألغاه الزبون',
      'en': 'The customer cancelled it',
    },
    'store_order_past_cancelled_store': {
      'ar': 'ألغيته أثناء التحضير',
      'en': 'You cancelled it while preparing',
    },
    'store_order_past_cancelled_admin': {
      'ar': 'ألغته الإدارة',
      'en': 'Swifora cancelled it',
    },
    'store_order_cancel_preparing': {'ar': 'إلغاء الطلب', 'en': 'Cancel order'},
    'store_order_cancel_preparing_title': {
      'ar': 'لا تستطيع إكمال الطلب؟',
      'en': 'Can\'t finish the order?',
    },
    'store_order_cancel_preparing_hint': {
      'ar': 'السبب (يراه الزبون)، مثل: نفدت الكمية',
      'en': 'Reason (the customer sees it), e.g. out of stock',
    },
    'store_order_cancel_preparing_required': {
      'ar': 'اكتب السبب للزبون.',
      'en': 'Write the reason for the customer.',
    },
    // «بوصّلها أنا» (the owner, 2026-12-25): the store delivers an order
    // itself, for its own delivery price; the platform charges it a
    // driver's commission on it (1 ₪ + VAT, nothing in its free month).
    'store_own_delivery_who': {
      'ar': 'مين بيوصّل الطلب؟',
      'en': 'Who delivers the order?',
    },
    'store_own_delivery_driver': {
      'ar': 'سائق سويفورا',
      'en': 'A Swifora driver',
    },
    'store_own_delivery_driver_hint': {
      'ar': 'الزبون بيختار سائق بعد ما يجهز الطلب',
      'en': 'The customer picks a driver once it is ready',
    },
    'store_own_delivery_mine': {'ar': 'بوصّلها أنا', 'en': 'I deliver it'},
    'store_own_delivery_mine_hint': {
      'ar': 'إنت بتوصّلها للزبون بسعر التوصيل اللي بتكتبه',
      'en': 'You take it to the customer for the delivery price you write',
    },
    'store_own_delivery_fee': {'ar': 'سعر التوصيل', 'en': 'Delivery price'},
    'store_own_delivery_fee_invalid': {
      'ar': 'اكتب سعر توصيل صحيح: 0 أو أكثر.',
      'en': 'Write a valid delivery price: 0 or more.',
    },
    'store_own_delivery_charge_note': {
      'ar':
          'الزبون بيشوف سعر البضاعة والتوصيل مع بعض قبل ما يوافق. عمولة سويفورا على التوصيل زي السائق: {rate} (ببلاش بالشهر المجاني).',
      'en':
          'The customer sees the goods and delivery prices together before agreeing. Swifora\'s commission on the delivery is a driver\'s: {rate} (free in your free month).',
    },
    // {rate} above: the platform's amount as the server says it.
    'store_own_delivery_percent': {
      'ar': '{n}% من سعر التوصيل',
      'en': '{n}% of the delivery price',
    },
    'store_own_delivery_plus_vat': {'ar': ' + ضريبة', 'en': ' + VAT'},
    'store_own_badge': {'ar': 'بوصّلها أنا', 'en': 'I deliver it'},
    'store_own_tab': {'ar': 'بوصّلها أنا', 'en': 'I deliver'},
    'store_own_tab_empty': {
      'ar':
          'ما في طلبات طالع توصّلها. هون بتظهر الطلبات اللي اخترت توصّلها بنفسك بعد ما تضغط «طالع أوصّلها».',
      'en':
          'No orders on their way with you. Orders you chose to deliver yourself show here once you press «On my way».',
    },
    'store_own_address_title': {
      'ar': 'عنوان الزبون',
      'en': "The customer's address",
    },
    'store_own_contact_customer': {
      'ar': 'الزبون اللي بتوصّله',
      'en': 'The customer you deliver to',
    },
    'store_own_collect_fee': {
      'ar': 'سعر التوصيل: {amount} ₪ (إلك)',
      'en': 'Delivery price: {amount} ₪ (yours)',
    },
    'store_own_ready_button': {'ar': 'طالع أوصّلها', 'en': 'On my way'},
    'store_own_ready_title': {
      'ar': 'طالع توصّل الطلب؟',
      'en': 'Leaving to deliver the order?',
    },
    'store_own_ready_body': {
      'ar':
          'منبلّغ الزبون إنك بالطريق. بتقبض منه {amount} ₪ عند الباب، وبعدها بتضغط «تم التسليم».',
      'en':
          'We tell the customer you are on your way. You collect {amount} ₪ at the door, then press «Delivered».',
    },
    'store_own_ready_done': {
      'ar': 'انبلّغ الزبون إنك بالطريق.',
      'en': 'The customer was told you are on your way.',
    },
    'store_own_stage_on_way': {
      'ar': 'بالطريق معك للزبون',
      'en': 'On its way with you',
    },
    'store_own_stage_done': {
      'ar': 'وصّلته للزبون',
      'en': 'Delivered to the customer',
    },
    'store_own_stage_no_show': {
      'ar': 'الزبون ما استلم',
      'en': 'The customer did not take it',
    },
    'store_own_done_title': {
      'ar': 'وصّلت الطلب؟',
      'en': 'Did you deliver the order?',
    },
    'store_own_done_body': {
      'ar': 'تأكد إنك قبضت {amount} ₪ من الزبون. ما في رجعة بعد التأكيد.',
      'en':
          'Make sure you collected {amount} ₪ from the customer. This cannot be undone.',
    },
    'store_own_done_body_debt': {
      'ar':
          'تأكد إنك قبضت {amount} ₪ من الزبون، منها {debt} ₪ دين تأمين بينحسب عليك للمنصة. ما في رجعة بعد التأكيد.',
      'en':
          'Make sure you collected {amount} ₪ from the customer; {debt} ₪ of it is an insurance debt booked on you for the platform. This cannot be undone.',
    },
    'store_own_no_show_button': {
      'ar': 'الزبون ما استلم',
      'en': 'Customer did not take it',
    },
    'store_own_no_show_title': {
      'ar': 'الزبون ما استلم الطلب؟',
      'en': 'The customer did not take the order?',
    },
    'store_own_no_show_body': {
      'ar':
          'بينلغى الطلب وبينبلّغ الزبون، وما بتنحسب عليك عمولته. فريق سويفورا بيراجع الحالة وتأمين الزبون بيروح إلك زي مع السائق. ما في رجعة.',
      'en':
          'The order is cancelled and the customer is told; its commission is not charged to you. The Swifora team reviews it and the customer\'s insurance goes to you, as with a driver. This cannot be undone.',
    },
    'store_own_no_show_toast': {
      'ar': 'انلغى الطلب، والفريق بيراجع التأمين.',
      'en': 'The order was cancelled; the team reviews the insurance.',
    },
    'store_own_pay_title': {
      'ar': 'المتجر جايبلك الطلب، بتدفعله عند الباب',
      'en': 'The store is bringing it; pay it at the door',
    },
    'store_own_fee_label': {
      'ar': 'التوصيل من المتجر',
      'en': 'Delivery by the store',
    },
    'store_own_price_title': {
      'ar': 'السعر مع التوصيل (المتجر بيوصّلها بنفسه)',
      'en': 'Price with delivery (the store delivers it)',
    },
    'store_own_breakdown': {
      'ar': 'بضاعة {goods} ₪ + توصيل من المتجر {fee} ₪ + تأمين {insurance} ₪',
      'en':
          'Goods {goods} ₪ + delivery by the store {fee} ₪ + insurance {insurance} ₪',
    },
    'store_own_status_priced_body': {
      'ar':
          'المتجر كتب السعر، وهو اللي رح يوصّل الطلب بنفسه. شوف المجموع مع التوصيل تحت ووافق إذا مناسب.',
      'en':
          'The store wrote its price and will deliver the order itself. See the total with delivery below and agree if it suits you.',
    },
    'store_own_status_preparing_body': {
      'ar': 'المتجر بيجهّز طلبك، وهو اللي رح يوصّله إلك بدون سائق.',
      'en':
          'The store is preparing your order and will bring it itself, no driver.',
    },
    'store_own_status_on_way': {
      'ar': 'طلبك طلع للتوصيل',
      'en': 'Your order is on its way',
    },
    'store_own_status_on_way_body': {
      'ar': 'المتجر بالطريق إلك. ادفعله المجموع عند الباب.',
      'en': 'The store is on its way to you. Pay it the total at the door.',
    },
    'store_own_status_done': {
      'ar': 'وصلك طلبك',
      'en': 'Your order was delivered',
    },
    'store_own_status_done_body': {
      'ar': 'المتجر سلّمك الطلب. صحتين!',
      'en': 'The store handed you the order. Enjoy!',
    },
    'store_own_status_no_show': {
      'ar': 'انلغى الطلب: ما استلمته',
      'en': 'Cancelled: you did not take it',
    },
    'store_own_status_no_show_body': {
      'ar':
          'المتجر وصل وقال إنك ما استلمت الطلب. فريق سويفورا بيراجع الحالة، وإذا في إشي تواصل مع الدعم.',
      'en':
          'The store came and said you did not take the order. The Swifora team reviews it; contact support if something is wrong.',
    },
    'store_own_agree_warning': {
      'ar':
          'انتبه: الطلبية بتتجهّز خصيصاً إلك والمتجر بيوصّلها بنفسه. بعد الموافقة ما بتقدر تلغيها، ورفض استلامها عند الباب بيروح فيه تأمينك للمتجر.',
      'en':
          'Note: the order is made for you and the store delivers it itself. Once you agree you can\'t cancel it, and refusing it at the door gives your insurance to the store.',
    },
    'store_own_agree_body': {
      'ar':
          'المتجر بيبلّش يجهّز طلبيتك فوراً وبيوصّلها إلك بنفسه، فما بتقدر تلغيها بعد الموافقة. بتدفع المجموع مع التوصيل عند الباب.',
      'en':
          'The store starts making your order at once and brings it itself, so you can\'t cancel after agreeing. You pay the total with delivery at the door.',
    },
    // «استلام من المحل» (2026-12-22): the store's side: its tab, the money it
    // collects, «تم التسليم» and «الزبون ما إجا» (from an hour after ready).
    'store_pickup_badge': {
      'ar': 'الزبون جاي يستلم',
      'en': 'The customer collects it',
    },
    'store_pickup_tab': {'ar': 'استلام من المحل', 'en': 'Pick-up'},
    'store_pickup_tab_empty': {
      'ar':
          'لا توجد طلبات بانتظار الزبون. هنا تظهر الطلبات الجاهزة التي اختار الزبون استلامها من محلك.',
      'en':
          'No orders waiting for a customer. Ready orders the customer chose to collect at your store show here.',
    },
    'store_pickup_waiting_count': {
      'ar': 'بانتظار الزبون ليستلم: {n}',
      'en': 'Waiting for the customer: {n}',
    },
    'store_pickup_ready_button': {
      'ar': 'جاهز للاستلام',
      'en': 'Ready to collect',
    },
    'store_pickup_ready_title': {
      'ar': 'الطلب جاهز للاستلام؟',
      'en': 'Is the order ready to collect?',
    },
    'store_pickup_ready_body': {
      'ar':
          'نبلّغ الزبون أن طلبه جاهز ليأتي ويستلمه من محلك ويدفع لك مباشرة. لا يوجد سائق.',
      'en':
          'We tell the customer it is ready so he comes, collects it at your store and pays you directly. There is no driver.',
    },
    'store_pickup_ready_done': {
      'ar': 'أُبلغ الزبون أن طلبه جاهز.',
      'en': 'The customer was told it is ready.',
    },
    'store_pickup_collect_insurance': {
      'ar': 'تأمين الطلب: {amount} ₪ (تدفعه للمنصة مع عمولتها)',
      'en':
          'Order insurance: {amount} ₪ (you pay it to the platform with its commission)',
    },
    'store_pickup_collect_debt': {
      'ar': 'دين تأمين على الزبون: {amount} ₪ (تقبضه منه وتدفعه للمنصة)',
      'en':
          "Customer's insurance debt: {amount} ₪ (collect it and pay it to the platform)",
    },
    'store_pickup_collect_total': {
      'ar': 'المجموع الذي تقبضه من الزبون: {amount} ₪',
      'en': 'Total to collect from the customer: {amount} ₪',
    },
    'store_pickup_stage_waiting': {
      'ar': 'جاهز، بانتظار الزبون',
      'en': 'Ready, waiting for the customer',
    },
    'store_pickup_stage_done': {
      'ar': 'سلّمته للزبون',
      'en': 'Handed to the customer',
    },
    'store_pickup_stage_no_show': {
      'ar': 'الزبون ما إجا',
      'en': 'The customer did not come',
    },
    'store_pickup_done_button': {'ar': 'تم التسليم', 'en': 'Handed over'},
    'store_pickup_done_title': {
      'ar': 'سلّمت الطلب للزبون؟',
      'en': 'Did you hand the order to the customer?',
    },
    'store_pickup_done_body': {
      'ar': 'تأكد أنك قبضت {amount} ₪ من الزبون. لا يمكن التراجع بعد التأكيد.',
      'en':
          'Make sure you collected {amount} ₪ from the customer. This cannot be undone.',
    },
    'store_pickup_done_body_debt': {
      'ar':
          'تأكد أنك قبضت {amount} ₪ من الزبون، منها {debt} ₪ دين تأمين يُسجَّل عليك للمنصة. لا يمكن التراجع بعد التأكيد.',
      'en':
          'Make sure you collected {amount} ₪ from the customer; {debt} ₪ of it is an insurance debt booked on you for the platform. This cannot be undone.',
    },
    'store_pickup_done_toast': {
      'ar': 'تم تسليم الطلب.',
      'en': 'The order was handed over.',
    },
    'store_pickup_no_show_wait': {
      'ar': 'إن لم يأتِ الزبون، يظهر زر «الزبون ما إجا» بعد',
      'en': 'If the customer does not come, «did not come» appears in',
    },
    'store_pickup_no_show_button': {
      'ar': 'الزبون ما إجا',
      'en': 'The customer did not come',
    },
    'store_pickup_no_show_title': {
      'ar': 'الزبون ما إجا؟',
      'en': 'The customer did not come?',
    },
    'store_pickup_no_show_body': {
      'ar':
          'يُلغى الطلب ويُبلَّغ الزبون، ولا تُحسب عليك عمولته ولا تأمينه. لا يمكن التراجع.',
      'en':
          'The order is cancelled and the customer is told; its commission and insurance are not charged to you. This cannot be undone.',
    },
    'store_pickup_no_show_toast': {
      'ar': 'أُلغي الطلب وأُبلغ الزبون.',
      'en': 'The order was cancelled and the customer was told.',
    },
    // A pickup on the store's side where a delivery's words name the driver
    // or «جاهز للتسليم»: the price window and a price changed while preparing.
    'store_pickup_price_note': {
      'ar':
          'يراه الزبون قبل أن يوافق، ويدفعه لك الزبون عند استلام طلبه من محلك.',
      'en':
          'The customer sees it before agreeing and pays it to you when collecting the order at your store.',
    },
    'store_pickup_price_change_sent': {
      'ar': 'أُرسل السعر الجديد للزبون. انتظر موافقته قبل «جاهز للاستلام».',
      'en':
          'The new price was sent to the customer. Wait for their answer before "Ready to collect".',
    },
    'store_pickup_price_change_waiting_body': {
      'ar': 'لا يمكن «جاهز للاستلام» حتى يرد الزبون أو تنتهي المهلة.',
      'en':
          '"Ready to collect" waits until the customer answers or time is up.',
    },
    'shop_store_closed_note': {
      'ar': 'المتجر مغلق الآن ولا يستقبل طلبات.',
      'en': 'The store is closed and isn\'t taking orders now.',
    },
    // A store's working hours (ساعات الدوام, 2026-12-12): set by the store
    // in «حسابي», shown to customers; display only.
    'store_hours_title': {'ar': 'ساعات الدوام', 'en': 'Working hours'},
    'store_hours_account_hint': {
      'ar': 'حدّد أوقات عمل متجرك لكل يوم',
      'en': 'Set your store\'s hours for each day',
    },
    'store_hours_not_set': {'ar': 'لم تُحدَّد بعد', 'en': 'Not set yet'},
    'store_hours_auto_title': {
      'ar': 'افتح وسكّر المتجر تلقائياً حسب ساعات الدوام',
      'en': 'Open and close the store by these hours',
    },
    'store_hours_auto_body': {
      'ar':
          'بيفتح المتجر لما تبلّش أي فترة، وبيسكّر لما تخلص. وبتقدر تفتح أو تسكّر بإيدك بينهم.',
      'en':
          'The store opens when a period starts and closes when it ends. You can still open or close it yourself in between.',
    },
    'store_hours_auto_hint': {
      'ar': 'المتجر بيفتح ويسكّر تلقائياً حسبها',
      'en': 'The store opens and closes by them',
    },
    'work_hours_title': {'ar': 'مواعيد دوامي', 'en': 'My working hours'},
    // «وثائقي»: the driver's papers (driver_papers_screen.dart).
    'papers_title': {'ar': 'وثائقي', 'en': 'My papers'},
    'papers_row_hint': {
      'ar': 'مركبتك ووثائقها: شوف وين صارت، أو غيّرها',
      'en': 'Your vehicle and its papers: see where they stand, or change them',
    },
    'papers_note': {
      'ar':
          'صوّر الوثيقة كاملة وواضحة. بتشوفها إنت وفريق سويفورا بس، وصورتك الشخصية ما بتظهر للزبون إلا بعد ما يراجعها الفريق.',
      'en':
          'Take a clear picture of the whole paper. Only you and the Swifora team see it; your personal photo is shown to a customer only after the team checks it.',
    },
    'papers_kind_driver_license': {
      'ar': 'رخصة القيادة',
      'en': "Driver's licence",
    },
    'papers_kind_identity_document': {
      'ar': 'الهوية الشخصية',
      'en': 'Identity card',
    },
    'papers_kind_vehicle_license': {
      'ar': 'رخصة المركبة',
      'en': 'Vehicle licence',
    },
    'papers_kind_personal_photo': {'ar': 'صورة شخصية', 'en': 'Personal photo'},
    'papers_kind_other': {'ar': 'وثيقة ثانية', 'en': 'Another paper'},
    'papers_arrived': {'ar': 'وصلت', 'en': 'Arrived'},
    'papers_missing': {'ar': 'ناقصة', 'en': 'Missing'},
    'papers_expired': {'ar': 'منتهية', 'en': 'Expired'},
    'papers_optional': {'ar': 'مش مبعوتة', 'en': 'Not sent'},
    'papers_required': {'ar': 'مطلوبة', 'en': 'Required'},
    'papers_send': {'ar': 'صوّرها وابعتها', 'en': 'Take a picture and send'},
    'papers_replace': {'ar': 'بدّلها بصورة جديدة', 'en': 'Replace the picture'},
    'papers_show': {'ar': 'شوفها', 'en': 'View'},
    'papers_sent_at': {'ar': 'بعتها يوم {date}', 'en': 'You sent it on {date}'},
    'papers_sent': {'ar': 'وصلت الصورة لفريقنا', 'en': 'The picture arrived'},
    'papers_due_title': {'ar': 'ناقصك وثائق', 'en': 'Some papers are missing'},
    'papers_due_day': {
      'ar': 'آخر يوم لتبعت الناقص: {date}. بعده بتوقف عنك الطلبات الجديدة.',
      'en':
          'Last day to send what is missing: {date}. After it, new orders stop.',
    },
    'papers_due_frozen': {
      'ar':
          'وقفت عنك الطلبات الجديدة لأنه لسا ناقصك وثائق. أول ما تبعتها بترجع لحالها.',
      'en':
          'New orders are stopped because papers are missing. They come back as soon as you send them.',
    },
    'papers_due_missing': {'ar': 'الناقص: {names}', 'en': 'Missing: {names}'},
    // The vehicle he chooses, with its papers in one go (2026-12-25).
    'papers_fill_title': {'ar': 'كمّل ملفك', 'en': 'Complete your file'},
    'papers_pictures_title': {
      'ar': 'صور وثائقك',
      'en': 'Pictures of your papers',
    },
    'papers_others_title': {
      'ar': 'صورتك الشخصية ووثائق ثانية',
      'en': 'Your photo and other papers',
    },
    'papers_due_until': {
      'ar': 'معك لحد {date}. بعدها بتوقف عنك الطلبات الجديدة لحد ما تكمّل.',
      'en':
          'You have until {date}. After it, new orders stop until you complete it.',
    },
    'papers_owed_driver_license': {
      'ar': 'رخصة القيادة (أو الهوية مع رخصة المركبة)',
      'en': "your driver's licence (or your ID with the vehicle licence)",
    },
    'papers_owed_identity_document': {
      'ar': 'الهوية الشخصية',
      'en': 'your identity card',
    },
    'papers_owed_vehicle_license': {
      'ar': 'رخصة المركبة',
      'en': 'the vehicle licence',
    },
    'vehicle_question': {'ar': 'شو مركبتك؟', 'en': 'What do you drive?'},
    'vehicle_question_hint': {
      'ar': 'إنت بتختار. ومركبتك بتحدّد شو بيوصلك من طلبات:',
      'en': 'You choose. Your vehicle decides which orders you get:',
    },
    'vehicle_type_required': {
      'ar': 'اختار نوع مركبتك.',
      'en': 'Choose your vehicle.',
    },
    'vehicle_public_car': {'ar': 'عمومي', 'en': 'Public car'},
    'vehicle_private_car': {'ar': 'خصوصي', 'en': 'Private car'},
    'vehicle_motorcycle': {'ar': 'دراجة نارية', 'en': 'Motorcycle'},
    'vehicle_ebike': {'ar': 'دراجة كهربائية', 'en': 'Electric bike'},
    'vehicle_orders_public_car': {
      'ar': 'بتوصلك كل أنواع الطلبات',
      'en': 'You get every kind of order',
    },
    'vehicle_orders_private_car': {
      'ar':
          'كل الطلبات بدون توصيل أشخاص، إلا إذا الزبون اختار سيارة خاصة أو الاثنين معاً',
      'en':
          'Every order except rides, unless the customer chose a private car or both kinds',
    },
    'vehicle_orders_motorcycle': {
      'ar': 'طلبات المنتجات بس',
      'en': 'Product orders only',
    },
    'vehicle_orders_ebike': {
      'ar': 'طلبات المنتجات بس',
      'en': 'Product orders only',
    },
    'papers_way_question': {'ar': 'شو بدك تبعت؟', 'en': 'What will you send?'},
    'papers_way_licence': {'ar': 'رخصتي الشخصية', 'en': "My driver's licence"},
    'papers_way_licence_hint': {
      'ar': 'بتكفي لحالها',
      'en': 'It is enough by itself',
    },
    'papers_way_licence_both': {
      'ar': 'ومعها رخصة المركبة، لأن الفريق طلبها',
      'en': 'With the vehicle licence, as the team asked',
    },
    'papers_way_identity': {
      'ar': 'هويتي ورخصة المركبة',
      'en': 'My ID and the vehicle licence',
    },
    'papers_way_identity_hint': {
      'ar': 'إذا رخصتك الشخصية مش معك',
      'en': "If you don't have your driver's licence with you",
    },
    'papers_pictures_licence': {
      'ar': 'صورة الرخصة',
      'en': 'Pictures of the licence',
    },
    'papers_pictures_identity': {
      'ar': 'صورة الهوية',
      'en': 'Pictures of the ID',
    },
    'papers_pictures_vehicle': {
      'ar': 'صورة رخصة المركبة',
      'en': 'Picture of the vehicle licence',
    },
    'paper_licenceFront': {
      'ar': 'رخصة القيادة من قدّام',
      'en': "Driver's licence, front",
    },
    'paper_licenceBack': {
      'ar': 'رخصة القيادة من ورا',
      'en': "Driver's licence, back",
    },
    'paper_identityFront': {'ar': 'الهوية من قدّام', 'en': 'ID, front'},
    'paper_identityBack': {'ar': 'الهوية من ورا', 'en': 'ID, back'},
    'paper_vehicleLicence': {'ar': 'رخصة المركبة', 'en': 'Vehicle licence'},
    'paper_side_front': {'ar': 'من قدّام', 'en': 'Front'},
    'paper_side_back': {'ar': 'من ورا', 'en': 'Back'},
    'paper_side_whole': {'ar': 'رخصة المركبة', 'en': 'Vehicle licence'},
    'paper_take_front': {'ar': 'صوّرها من قدّام', 'en': 'Take the front'},
    'paper_take_back': {'ar': 'صوّرها من ورا', 'en': 'Take the back'},
    'paper_take_whole': {
      'ar': 'صوّر رخصة المركبة',
      'en': 'Take the vehicle licence',
    },
    'papers_tile_empty': {
      'ar': 'اضغط لتصوّرها',
      'en': 'Press to take the picture',
    },
    'papers_tile_done': {
      'ar': 'موجودة. اضغط لتشوفها أو تغيّرها',
      'en': 'Taken. Press to view or change it',
    },
    'papers_picture_missing': {
      'ar': 'ناقص صورة: {name}',
      'en': 'Missing picture: {name}',
    },
    'papers_day_label': {'ar': 'الرخصة بتخلص يوم', 'en': 'The licence ends on'},
    'papers_day_pick': {'ar': 'اختار اليوم', 'en': 'Choose the day'},
    'papers_day_day': {'ar': 'اليوم', 'en': 'Day'},
    'papers_day_month': {'ar': 'الشهر', 'en': 'Month'},
    'papers_day_year': {'ar': 'السنة', 'en': 'Year'},
    'papers_day_as_written': {
      'ar': 'اختارهم زي ما هم مكتوبين على الرخصة.',
      'en': 'Choose them as they are written on the licence.',
    },
    'papers_day_not_real': {
      'ar': 'هاليوم مش موجود بهالشهر.',
      'en': 'This month has no such day.',
    },
    'papers_day_past': {
      'ar': 'هاليوم راح. إذا رخصتك خلصت، جدّدها وابعت الجديدة.',
      'en':
          'This day has passed. If your licence is over, renew it and send the new one.',
    },
    'papers_day_required': {
      'ar': 'اختار اليوم اللي بتخلص فيه الرخصة، زي ما هو مكتوب عليها.',
      'en': 'Choose the day the licence ends, as written on it.',
    },
    'papers_private_note': {
      'ar': 'صورك بتشوفها إنت وفريق المراجعة بس. ما بتظهر لأي زبون أو متجر.',
      'en':
          'Only you and our review team see these pictures. No customer or store does.',
    },
    'papers_camera_permission': {
      'ar':
          'سويفورا ما معها إذن الكاميرا أو الصور. اسمح إلها من إعدادات الجوال.',
      'en':
          'Swifora may not use the camera or photos. Allow it in the phone settings.',
    },
    'papers_open_settings': {'ar': 'الإعدادات', 'en': 'Settings'},
    'papers_no_camera': {
      'ar': 'ما لقينا كاميرا بهالجهاز. اختار صورة من المعرض.',
      'en':
          'No camera was found on this device. Choose a picture from the gallery.',
    },
    'papers_not_picture': {
      'ar': 'هالملف مش صورة بنقدر نفتحها. صوّرها من جديد.',
      'en': 'This file is not a picture we can open. Take it again.',
    },
    'papers_camera_failed': {
      'ar': 'ما زبطت الصورة. جرّب كمان مرة.',
      'en': 'The picture did not work. Try again.',
    },
    'papers_submit': {'ar': 'ابعت للمراجعة', 'en': 'Send for review'},
    'papers_submit_again': {'ar': 'جرّب كمان مرة', 'en': 'Try again'},
    'papers_sending': {
      'ar': 'عم تنبعت الصور… {percent}%',
      'en': 'Sending the pictures… {percent}%',
    },
    'papers_sending_last': {
      'ar': 'وصلت الصور، لحظة بس…',
      'en': 'The pictures arrived, one moment…',
    },
    'papers_kept': {
      'ar': 'صورك لسا هون، ما راح منها إشي.',
      'en': 'Your pictures are still here, nothing is lost.',
    },
    'papers_leave_body': {
      'ar': 'صورك لسا ما انبعتت، وإذا طلعت بتروح.',
      'en': 'Your pictures are not sent yet. If you leave, they are lost.',
    },
    'papers_leave_sending': {
      'ar': 'صورك لسا عم تنبعت، وإذا طلعت بيوقف الإرسال.',
      'en':
          'Your pictures are still being sent. If you leave, the sending stops.',
    },
    'papers_waiting_title': {
      'ar': 'وصلت، والفريق بيراجعها',
      'en': 'They arrived, the team is reviewing them',
    },
    'papers_waiting_text': {
      'ar': 'أول ما نخلص بيوصلك إشعار.',
      'en': 'You get a notification once we are done.',
    },
    'papers_waiting_work': {
      'ar': 'كمّل شغلك عادي، ما بيتغيّر عليك إشي لحد ما نخلص.',
      'en': 'Keep working as usual, nothing changes until we are done.',
    },
    'papers_vehicle': {'ar': 'المركبة', 'en': 'Vehicle'},
    'papers_ends': {'ar': 'الرخصة بتخلص يوم', 'en': 'The licence ends on'},
    'papers_team_review': {'ar': 'مراجعة الفريق', 'en': 'Team review'},
    'papers_after_accept': {
      'ar': 'بعد القبول بيصير ملفك كامل، والطلبات بتوصلك حسب مركبتك.',
      'en':
          'Once accepted your file is complete, and orders follow your vehicle.',
    },
    'papers_change_sent': {'ar': 'بدّل اللي بعته', 'en': 'Replace what I sent'},
    'papers_refused_title': {
      'ar': 'لازم تبعت وثائقك من جديد',
      'en': 'Please send your papers again',
    },
    'papers_reason': {'ar': 'السبب: {reason}', 'en': 'The reason: {reason}'},
    'papers_tips': {'ar': 'نصايح لصورة واضحة:', 'en': 'For a clear picture:'},
    'papers_tip_light': {
      'ar': 'صوّر بمكان ضوّه منيح',
      'en': 'Take it in good light',
    },
    'papers_tip_whole': {
      'ar': 'خلّي الوثيقة كلها جوّا الصورة',
      'en': 'Keep the whole paper inside the picture',
    },
    'papers_tip_flash': {
      'ar': 'بدون لمعة الفلاش',
      'en': 'No glare from the flash',
    },
    'papers_again': {'ar': 'صوّر من جديد', 'en': 'Take new pictures'},
    'papers_complete_title': {'ar': 'ملفك كامل', 'en': 'Your file is complete'},
    'papers_complete_text': {
      'ar': 'الطلبات بتوصلك حسب مركبتك.',
      'en': 'Orders follow your vehicle.',
    },
    'papers_change': {
      'ar': 'غيّر المركبة أو الوثائق',
      'en': 'Change the vehicle or the papers',
    },
    'papers_change_refused_file': {
      'ar': 'ملفك ضلّ زي ما كان.',
      'en': 'Your file stays as it was.',
    },
    // His licence ran out: new orders are stopped until the new one is accepted.
    'papers_licence_over_title': {
      'ar': 'رخصتك خلصت',
      'en': 'Your licence is over',
    },
    'papers_licence_over': {
      'ar':
          'رخصتك خلصت يوم {date}، ووقفت عنك الطلبات الجديدة. ابعت الجديدة، وأول ما نقبلها بترجع.',
      'en':
          'Your licence ended on {date}, and new orders are stopped. Send the new one; they come back once we accept it.',
    },
    'papers_licence_over_waiting': {
      'ar':
          'الطلبات الجديدة واقفة لأن الرخصة اللي بملفك خلصت، وبترجع أول ما نقبل اللي بعته.',
      'en':
          'New orders are stopped because the licence in your file is over. They come back once we accept what you sent.',
    },
    'papers_licence_soon': {
      'ar': 'رخصتك قرّبت تخلص. جدّدها وابعتها من هون قبل يوم {date}.',
      'en': 'Your licence ends soon. Renew it and send it here before {date}.',
    },
    'papers_licence_send': {
      'ar': 'ابعت الرخصة الجديدة',
      'en': 'Send the new licence',
    },
    'papers_change_refused_title': {
      'ar': 'ما انقبل التغيير',
      'en': 'The change was not accepted',
    },
    'papers_change_refused_text': {
      'ar': 'ملفك ضلّ زي ما كان، والطلبات بتضل توصلك مثل قبل.',
      'en': 'Your file stays as it was, and orders keep coming as before.',
    },
    'papers_home_missing_title': {
      'ar': 'كمّل ملفك',
      'en': 'Complete your file',
    },
    'papers_home_missing_text': {
      'ar': 'اختار مركبتك وابعت صور وثائقك من هون',
      'en': 'Choose your vehicle and send your papers here',
    },
    'papers_home_refused_text': {
      'ar': 'افتحها وشوف السبب',
      'en': 'Open it to see why',
    },
    'papers_home_waiting_title': {
      'ar': 'وثائقك عند الفريق',
      'en': 'The team has your papers',
    },
    'papers_home_waiting_text': {
      'ar': 'عم بيراجعها، وإنت كمّل شغلك عادي',
      'en': 'They are being reviewed, keep working as usual',
    },
    'signup_papers_not_kept': {
      'ar':
          'بس صور وثائقك ما انحفظت، لأنه وصلتنا طلبات كثير. بعد ما نقبل طلبك ابعتها من «وثائقي» بحسابك.',
      'en':
          'The pictures of your papers were not kept, as we got many requests. Once you are accepted, send them from "My papers".',
    },
    // The optional rep's code in a driver's or a store's sign-up.
    'rep_code_title': {
      'ar': 'معك كود مندوب؟ (اختياري)',
      'en': 'Have a rep code? (optional)',
    },
    'rep_code_name': {'ar': 'كود المندوب', 'en': 'Rep code'},
    'rep_code_hint': {
      'ar': 'اكتب الكود أو الصقه',
      'en': 'Type or paste the code',
    },
    'rep_code_paste': {'ar': 'الصق الكود', 'en': 'Paste the code'},
    'rep_code_clear': {'ar': 'امسح الكود', 'en': 'Clear the code'},
    'rep_code_checking': {
      'ar': 'بنتأكد من الكود...',
      'en': 'Checking the code…',
    },
    'rep_code_right': {
      'ar': 'تمام، الكود صحيح لمحافظة %s',
      'en': 'Good, this code works for %s',
    },
    'rep_code_needs_place': {
      'ar': 'اختار محافظتك عشان نتأكد من الكود.',
      'en': 'Choose your governorate so we can check the code.',
    },
    'rep_code_short': {
      'ar': 'الكود ناقص، لازم يكون 16 حرف ورقم. كمّله، أو امسحه وكمّل بدونه.',
      'en':
          'The code is not complete: it has 16 letters and digits. Finish it, or clear it and go on without it.',
    },
    'rep_code_unknown': {
      'ar':
          'ما قدرنا نتأكد من الكود هلأ. كمّل عادي، وبنتأكد منه لما تبعت التسجيل.',
      'en':
          "We couldn't check the code now. Go on, and we will check it when you send the sign-up.",
    },
    'rep_code_off': {
      'ar': 'أكواد المندوبين مش شغّالة هلأ. كمّل التسجيل عادي.',
      'en': 'Rep codes are not working right now. Go on with the sign-up.',
    },
    'rep_code_none': {
      'ar': 'ما معك كود؟ اتركها فاضية وكمّل عادي.',
      'en': 'No code? Leave it empty and go on.',
    },
    'rep_code_nothing_copied': {
      'ar': 'ما لقينا كود منسوخ. انسخ الكود من رسالة المندوب، وارجع الصقه هون.',
      'en':
          "No copied code was found. Copy it from the rep's message, then paste it here.",
    },
    // A driver's or a store's governorate: only the team changes it.
    'my_place_title': {'ar': 'موقعي', 'en': 'My place'},
    'governorate_fixed': {
      'ar': 'المحافظة ثابتة. إذا نقلت لمحافظة ثانية، احكي معنا وبنغيّرها إلك.',
      'en':
          'The governorate is fixed. If you moved to another one, talk to us and we will change it for you.',
    },
    'talk_to_support': {'ar': 'احكي مع الدعم', 'en': 'Talk to support'},
    'my_town_save': {'ar': 'احفظ القرية', 'en': 'Save the town'},
    'my_town_saved': {
      'ar': 'انحفظت. الطلبات الجديدة بتمشي على مكانك الجديد.',
      'en': 'Saved. New orders will use your new place.',
    },
    'signup_step_vehicle': {'ar': 'مركبتك', 'en': 'Your vehicle'},
    'signup_step_papers': {'ar': 'وثائقك', 'en': 'Your papers'},
    'work_hours_row_hint': {
      'ar': 'حدّد أيام وساعات شغلك، وخلّي توفرك يشتغل ويطفى لحاله',
      'en': 'Set your days and hours, and let your availability switch itself',
    },
    'work_hours_note': {
      'ar':
          'حدّد الأيام والساعات اللي بتشتغل فيها. هاي المواعيد إلك، وما بتظهر للزبائن.',
      'en':
          'Set the days and hours you work. They are for you; customers don\'t see them.',
    },
    'work_hours_all_closed': {
      'ar': 'كل الأيام مسكّرة.',
      'en': 'Every day is off.',
    },
    'work_hours_auto_title': {
      'ar': 'شغّل توفري تلقائياً حسب مواعيدي',
      'en': 'Switch my availability by these hours',
    },
    'work_hours_auto_body': {
      'ar':
          'بتصير متاح لاستقبال الطلبات لما تبلّش أي فترة، وبيطفى توفرك لما تخلص. وبتقدر تشغّل أو تطفي بإيدك بينهم.',
      'en':
          'You become available when a period starts and unavailable when it ends. You can still switch it yourself in between.',
    },
    'work_hours_auto_needs_day': {
      'ar': 'افتح يوم واحد على الأقل حتى يشتغل التلقائي.',
      'en': 'Turn on at least one day for the automatic switch.',
    },
    'store_hours_note': {
      'ar':
          'تظهر هذه الأوقات للزبائن في صفحة متجرك. وإذا شغّلت الفتح والإغلاق التلقائي، بيفتح المتجر ويسكّر حسبها.',
      'en':
          'Customers see these hours on your store page. With the automatic switch on, the store opens and closes by them.',
    },
    'store_hours_all_closed': {
      'ar': 'كل الأيام مغلقة، فلن تظهر ساعات الدوام للزبائن.',
      'en': 'Every day is closed, so customers won\'t see any hours.',
    },
    'store_hours_day_0': {'ar': 'السبت', 'en': 'Saturday'},
    'store_hours_day_1': {'ar': 'الأحد', 'en': 'Sunday'},
    'store_hours_day_2': {'ar': 'الاثنين', 'en': 'Monday'},
    'store_hours_day_3': {'ar': 'الثلاثاء', 'en': 'Tuesday'},
    'store_hours_day_4': {'ar': 'الأربعاء', 'en': 'Wednesday'},
    'store_hours_day_5': {'ar': 'الخميس', 'en': 'Thursday'},
    'store_hours_day_6': {'ar': 'الجمعة', 'en': 'Friday'},
    'store_hours_open_day': {'ar': 'يعمل', 'en': 'Open'},
    'store_hours_closed_day': {'ar': 'مغلق', 'en': 'Closed'},
    'store_hours_from': {'ar': 'من', 'en': 'From'},
    'store_hours_to': {'ar': 'إلى', 'en': 'To'},
    'store_hours_next_day': {
      'ar': 'ينتهي في اليوم التالي',
      'en': 'Ends the next day',
    },
    'store_hours_add_period': {
      'ar': 'إضافة فترة ثانية',
      'en': 'Add a second period',
    },
    'store_hours_remove_period': {
      'ar': 'حذف الفترة الثانية',
      'en': 'Remove the second period',
    },
    'store_hours_copy_all': {'ar': 'نسخ لكل الأيام', 'en': 'Copy to all days'},
    'store_hours_copied': {
      'ar': 'نُسخت أوقات يوم {day} إلى كل الأيام.',
      'en': '{day}\'s hours were copied to every day.',
    },
    'store_hours_save': {'ar': 'حفظ ساعات الدوام', 'en': 'Save hours'},
    'store_hours_saved': {
      'ar': 'تم حفظ ساعات الدوام.',
      'en': 'Working hours saved.',
    },
    'store_hours_save_failed': {
      'ar': 'تعذّر حفظ ساعات الدوام، حاول مرة أخرى.',
      'en': 'Couldn\'t save the hours. Please try again.',
    },
    'store_hours_same_time': {
      'ar': 'وقت البداية ووقت النهاية متساويان يوم {day}.',
      'en': 'The start and end times are the same on {day}.',
    },
    'store_hours_overlap': {
      'ar': 'فترتا الدوام متداخلتان يوم {day}.',
      'en': 'The two periods overlap on {day}.',
    },
    'shop_opens_today': {'ar': 'يفتح اليوم {time}', 'en': 'Opens today {time}'},
    'shop_opens_tomorrow': {
      'ar': 'يفتح غداً {time}',
      'en': 'Opens tomorrow {time}',
    },
    'shop_opens_on': {'ar': 'يفتح {day} {time}', 'en': 'Opens {day} {time}'},
    'store_open_switch': {
      'ar': 'المتجر مفتوح للطلبات',
      'en': 'Open for orders',
    },
    'store_open_on': {
      'ar': 'الزبائن يرون متجرك مفتوحاً.',
      'en': 'Customers see your store as open.',
    },
    'store_open_off': {
      'ar': 'متجرك مغلق ويظهر للزبائن مغلقاً.',
      'en': 'Your store is closed and customers see it as closed.',
    },
    'store_open_failed': {
      'ar': 'تعذّر تغيير حالة المتجر، حاول مرة أخرى.',
      'en': 'Couldn\'t change the store\'s state. Try again.',
    },
    'store_location_choose': {
      'ar': 'حدد موقع المتجر على الخريطة',
      'en': 'Set the store\'s place on the map',
    },
    'store_location_set': {
      'ar': 'تم تحديد الموقع على الخريطة (اضغط للتعديل)',
      'en': 'Place set on the map (tap to change)',
    },
    'store_location_required': {
      'ar': 'موقع المتجر على الخريطة مطلوب',
      'en': 'The store\'s place on the map is required',
    },
    'store_location_title': {'ar': 'موقع المتجر', 'en': 'Store location'},
    'store_location_hint': {
      'ar':
          'اضغط على مكان المتجر في الخريطة، أو استخدم موقعك الحالي إذا كنت في المتجر.',
      'en':
          'Tap the store\'s place on the map, or use your current location if you are at the store.',
    },
    'store_location_mine': {'ar': 'موقعي الحالي', 'en': 'My current location'},
    'store_location_confirm': {'ar': 'تأكيد الموقع', 'en': 'Confirm location'},
    'store_location_outside': {
      'ar': 'الموقع خارج فلسطين. اختر مكان المتجر على الخريطة.',
      'en':
          'This place is outside Palestine. Choose the store\'s place on the map.',
    },
    'store_location_permission': {
      'ar': 'اسمح للتطبيق باستخدام الموقع، أو اختر المكان على الخريطة.',
      'en':
          'Allow the app to use the location, or choose the place on the map.',
    },
    'store_location_failed': {
      'ar': 'تعذر تحديد موقعك الحالي. اختر المكان على الخريطة.',
      'en': 'Could not get your current location. Choose the place on the map.',
    },
    'store_owner_account': {
      'ar': 'حساب صاحب المتجر',
      'en': 'Store owner\'s account',
    },
    'store_owner_name': {'ar': 'اسم صاحب المتجر', 'en': 'Store owner\'s name'},
    // A failed form check names each field (widgets/missing_fields.dart).
    'missing_fields_title': {
      'ar': 'راجع هذه الحقول:',
      'en': 'Check these fields:',
    },
    'missing_order_type': {
      'ar': 'نوع الطلب: اختر ماذا نوصل لك',
      'en': 'Order type: choose what we deliver',
    },
    'store_register_submit': {
      'ar': 'إرسال طلب التسجيل',
      'en': 'Send the registration request',
    },
    'store_register_review_note': {
      'ar':
          'يصلك الرد بإشعار على جوالك بعد مراجعة الإدارة لطلبك، فخلّي الإشعارات مفعّلة.',
      'en':
          'You will get the answer as a notification once the team has reviewed your request, so keep notifications on.',
    },
    'store_request_sent': {
      'ar': 'تم إرسال طلب تسجيل المتجر. حسابك قيد المراجعة من قبل الإدارة.',
      'en':
          'The store registration request was sent. Your account is under review.',
    },
    'store_home_new_alert': {
      'ar': 'طلبات جديدة بانتظارك: {n}',
      'en': 'New orders waiting for you: {n}',
    },
    'store_home_new_alert_body': {
      'ar': 'ردّ بالسعر حتى لا ينتظر الزبون.',
      'en': 'Reply with a price so the customer is not kept waiting.',
    },
    'store_home_past_orders': {'ar': 'الطلبات السابقة', 'en': 'Past orders'},
    'store_home_info': {'ar': 'معلومات المتجر', 'en': 'Store details'},
    'store_home_info_body': {
      'ar': 'الهاتف والموقع وكلمة المرور',
      'en': 'Phone, place and password',
    },

    // The blue badge an admin grants to an account.
    'verified_account': {'ar': 'حساب موثّق', 'en': 'Verified account'},

    // Auth
    'sign_in': {'ar': 'تسجيل الدخول', 'en': 'Sign In'},
    'sign_up': {'ar': 'إنشاء حساب', 'en': 'Sign Up'},
    'create_account': {'ar': 'إنشاء حساب', 'en': 'Create Account'},
    // Sign-up in steps (owner's pick «ب», 2026-12-22).
    'signup_title': {'ar': 'إنشاء حساب جديد', 'en': 'Create a new account'},
    'signup_step_info': {'ar': 'معلوماتك', 'en': 'Your details'},
    'signup_step_account': {'ar': 'حساب الدخول', 'en': 'Sign-in details'},
    'signup_step_of': {
      'ar': 'الخطوة {n} من {total}',
      'en': 'Step {n} of {total}',
    },
    'signup_next': {'ar': 'التالي', 'en': 'Next'},
    'signup_previous': {'ar': 'السابق', 'en': 'Back'},
    'full_name': {'ar': 'الاسم الكامل', 'en': 'Full Name'},
    'phone_number': {'ar': 'رقم الهاتف', 'en': 'Phone Number'},
    'email': {'ar': 'البريد الإلكتروني', 'en': 'Email'},
    'password': {'ar': 'كلمة المرور', 'en': 'Password'},
    'current_password': {'ar': 'كلمة المرور الحالية', 'en': 'Current Password'},
    'forced_password_title': {
      'ar': 'تغيير كلمة المرور مطلوب',
      'en': 'Password Change Required',
    },
    'forced_password_body': {
      'ar':
          'تم تعيين كلمة مرور جديدة لحسابك من قبل الإدارة. يجب تغييرها الآن قبل استخدام التطبيق.',
      'en':
          'Your password was set by the administration. You must change it now before using the app.',
    },
    'forced_password_hint': {
      'ar': 'أدخل كلمة المرور المؤقتة التي حصلت عليها من الإدارة.',
      'en': 'Enter the temporary password provided by the administration.',
    },
    'forced_password_cannot_leave': {
      'ar': 'يجب تغيير كلمة المرور للمتابعة.',
      'en': 'You must change your password to continue.',
    },
    'change_password': {'ar': 'تغيير كلمة المرور', 'en': 'Change Password'},
    'password_changed_success': {
      'ar': 'تم تغيير كلمة المرور بنجاح. يمكنك استخدام التطبيق الآن.',
      'en': 'Password changed successfully. You can use the app now.',
    },
    'current_password_invalid': {
      'ar': 'كلمة المرور الحالية غير صحيحة',
      'en': 'The current password is incorrect',
    },
    'password_change_failed': {
      'ar': 'تعذر تغيير كلمة المرور. حاول مرة أخرى.',
      'en': 'Could not change the password. Please try again.',
    },
    'password_change_session_failed': {
      'ar':
          'تم تغيير كلمة المرور، لكن تعذر تحديث الجلسة. أعد تشغيل التطبيق وسجّل الدخول بكلمة المرور الجديدة.',
      'en':
          'The password was changed, but the session could not be refreshed. Restart the app and sign in with the new password.',
    },
    'area_region': {'ar': 'المنطقة', 'en': 'Area / Region'},
    'governorate': {'ar': 'المحافظة', 'en': 'Governorate'},
    'city_village': {'ar': 'المدينة / القرية', 'en': 'City / Village'},
    'area_search_hint': {
      'ar': 'ابحث عن مدينتك أو قريتك',
      'en': 'Search for your town or village',
    },
    'area_search_empty': {
      'ar': 'لا يوجد مكان بهذا الاسم. جرّب جزءًا من الاسم.',
      'en': 'No place by that name. Try part of the name.',
    },
    'no_account': {'ar': 'ليس لديك حساب؟ ', 'en': "Don't have an account? "},
    'have_account': {
      'ar': 'لديك حساب بالفعل؟ ',
      'en': 'Already have an account? ',
    },
    'required': {'ar': 'مطلوب', 'en': 'Required'},
    'invalid_email': {'ar': 'بريد إلكتروني غير صالح', 'en': 'Invalid email'},
    'min_password': {'ar': 'بين 12 و128 حرفاً', 'en': '12-128 characters'},
    'confirm_password': {'ar': 'تأكيد كلمة المرور', 'en': 'Confirm Password'},
    'password_mismatch': {
      'ar': 'كلمتا المرور غير متطابقتين',
      'en': 'Passwords do not match',
    },
    'forgot_password': {'ar': 'نسيت كلمة المرور؟', 'en': 'Forgot password?'},
    'password_recovery': {
      'ar': 'استعادة كلمة المرور',
      'en': 'Password Recovery',
    },
    'recovery_email_instructions': {
      'ar': 'أدخل البريد الإلكتروني المرتبط بحسابك.',
      'en': 'Enter the email address associated with your account.',
    },
    'send_recovery_code': {
      'ar': 'إرسال رمز الاستعادة',
      'en': 'Send Recovery Code',
    },
    'recovery_code': {'ar': 'رمز الاستعادة', 'en': 'Recovery Code'},
    'recovery_code_generic_notice': {
      'ar':
          'إذا كان هناك حساب مؤهل مرتبط بهذا البريد، فسيتم إرسال رمز الاستعادة إليه.',
      'en':
          'If an eligible account exists for this email, a recovery code will be sent.',
    },
    'new_password': {'ar': 'كلمة المرور الجديدة', 'en': 'New Password'},
    'reset_password': {'ar': 'تغيير كلمة المرور', 'en': 'Reset Password'},
    'change_recovery_email': {
      'ar': 'استخدام بريد إلكتروني آخر',
      'en': 'Use a different email',
    },
    'invalid_recovery_code': {
      'ar': 'يجب أن يتكون رمز الاستعادة من 8 أرقام.',
      'en': 'Recovery code must contain exactly 8 digits.',
    },
    'recovery_invalid': {
      'ar': 'رمز الاستعادة غير صالح أو منتهي الصلاحية.',
      'en': 'The recovery code is invalid or expired.',
    },
    'recovery_rate_limited': {
      'ar': 'تم إجراء محاولات كثيرة. حاول مرة أخرى لاحقاً.',
      'en': 'Too many recovery attempts. Please try again later.',
    },
    'recovery_unavailable': {
      'ar': 'خدمة استعادة كلمة المرور غير متاحة حالياً.',
      'en': 'Password recovery is temporarily unavailable.',
    },
    'recovery_failed': {
      'ar': 'تعذر إكمال استعادة كلمة المرور. حاول مرة أخرى.',
      'en': 'Password recovery could not be completed. Please try again.',
    },
    'recovery_reset_success': {
      'ar': 'تم تغيير كلمة المرور. سجل الدخول باستخدام كلمة المرور الجديدة.',
      'en': 'Password changed. Sign in with your new password.',
    },

    // Home
    'new_order': {'ar': 'إنشاء طلب جديد', 'en': 'New Order'},
    'my_orders': {'ar': 'طلباتي', 'en': 'My Orders'},
    'offers_title': {'ar': 'عروض اسعار السائقين', 'en': 'Driver Price Offers'},
    'in_progress_orders_btn': {
      'ar': 'طلبات جاري العمل عليها',
      'en': 'Orders in Progress',
    },

    // Order types
    'product': {'ar': 'طلب منتج', 'en': 'Product Order'},
    'people': {'ar': 'طلب توصيل أشخاص', 'en': 'People Transport'},
    'goods': {'ar': 'طلب نقل بضاعة', 'en': 'Goods Transport'},
    // The new order form, per type (the owner, 2026-12-18).
    'order_what_to_bring': {
      'ar': 'شو بدك نجيبلك؟',
      'en': 'What should we bring you?',
    },
    'order_shop': {'ar': 'من أي محل؟', 'en': 'From which shop?'},
    'order_shop_hint': {
      'ar': 'اسم المحل أو مكانه',
      'en': 'The shop\'s name or place',
    },
    'order_to_product': {'ar': 'لوين نوصّله؟', 'en': 'Deliver it where?'},
    'order_from_people': {
      'ar': 'من وين بدك تطلع؟',
      'en': 'Where do you start from?',
    },
    'order_to_people': {'ar': 'لوين رايح؟', 'en': 'Where are you going?'},
    'order_passengers': {'ar': 'كم راكب؟', 'en': 'How many riders?'},
    'order_passengers_missing': {
      'ar': 'اختار كم راكب.',
      'en': 'Choose how many ride.',
    },
    // A ride's required car (the owner, 2026-12-21).
    'order_vehicle_kind': {'ar': 'شو نوع المركبة؟', 'en': 'Which kind of car?'},
    'order_vehicle_kind_missing': {
      'ar': 'اختار نوع المركبة.',
      'en': 'Choose the kind of car.',
    },
    'order_vehicle_kind_hint': {
      'ar': 'عمومية: تاكسي أو سرفيس · خاصة: نمرة خصوصي',
      'en': 'Public: a taxi or service car · Private: a private plate',
    },
    'vehicle_kind_public': {'ar': 'عمومية', 'en': 'Public'},
    'vehicle_kind_private': {'ar': 'خاصة', 'en': 'Private'},
    'vehicle_kind_any': {'ar': 'الاثنين معاً', 'en': 'Either'},
    'order_fact_vehicle_kind': {
      'ar': 'نوع المركبة: {kind}',
      'en': 'Car: {kind}',
    },
    'vehicle_kind_any_fact': {
      'ar': 'عمومية أو خاصة',
      'en': 'public or private',
    },
    'private_car_warning_title': {'ar': 'احذر', 'en': 'Warning'},
    'private_car_warning_body': {
      'ar':
          'إنت غير مخوّل بنقل ركاب. قد تنطوي عليك مخاطر قانونية عالية بسبب نقل أشخاص بمركبة خصوصي.',
      'en':
          'You are not licensed to carry passengers. Carrying people in a private car may put you at high legal risk.',
    },
    'private_car_warning_check': {
      'ar': 'قرأت التحذير وبتحمّل المسؤولية',
      'en': 'I read the warning and take responsibility',
    },
    'private_car_warning_go': {
      'ar': 'فهمت، بدي أكمل',
      'en': 'I understand, continue',
    },
    'order_note': {'ar': 'ملاحظة', 'en': 'Note'},
    'order_note_hint': {'ar': 'شنط، كرسي أطفال…', 'en': 'Bags, a child seat…'},
    'order_from_goods': {'ar': 'من وين نحمّل؟', 'en': 'Load from where?'},
    'order_to_goods': {'ar': 'لوين نوصّلها؟', 'en': 'Deliver them where?'},
    'order_goods_what': {'ar': 'شو البضاعة؟', 'en': 'What are the goods?'},
    'order_goods_hint': {
      'ar': 'ثلاجة، كراتين، أثاث…',
      'en': 'A fridge, boxes, furniture…',
    },
    'order_goods_size': {'ar': 'قدّيش حجمها؟', 'en': 'How big are they?'},
    'order_goods_size_missing': {
      'ar': 'اختار حجم البضاعة.',
      'en': 'Choose the goods\' size.',
    },
    'goods_size_small': {'ar': 'صغيرة', 'en': 'Small'},
    'goods_size_medium': {'ar': 'وسط', 'en': 'Medium'},
    'goods_size_large': {'ar': 'كبيرة', 'en': 'Large'},
    'goods_size_large_hint': {
      'ar': 'كبيرة = بدها سيارة كبيرة',
      'en': 'Large = needs a big vehicle',
    },
    'order_loading_help': {
      'ar': 'بدك مساعدة بالتحميل؟',
      'en': 'Need help loading?',
    },
    'optional': {'ar': 'اختياري', 'en': 'optional'},
    // On the order cards: what the new form asked.
    'order_fact_passengers': {'ar': 'الركاب: {n}', 'en': 'Riders: {n}'},
    'order_fact_four_plus': {'ar': '4 أو أكثر', 'en': '4 or more'},
    'order_fact_size': {'ar': 'الحجم: {size}', 'en': 'Size: {size}'},
    'order_fact_loading_help': {
      'ar': 'بدّه مساعدة بالتحميل',
      'en': 'Wants loading help',
    },
    'order_fact_shop': {'ar': 'من محل: {shop}', 'en': 'From: {shop}'},
    'pickup_title': {'ar': 'مكان الاستلام', 'en': 'Pick-up place'},
    'pickup_picker_hint': {
      'ar':
          'اضغط على المكان اللي بيطلع منه السائق بالضبط، أو استخدم موقعك الحالي إذا كنت هناك.',
      'en':
          'Tap the exact place the driver starts from, or use your current place if you are there.',
    },
    'pickup_ask_title': {
      'ar': 'حدّد مكان الاستلام على الخريطة',
      'en': 'Set the pick-up place on the map',
    },
    'pickup_ask_body': {
      'ar': 'عشان يوصل السائق بسرعة. بيشوفه بس بعد ما تقبل عرضه.',
      'en': 'So the driver finds it fast. They see it only after you accept.',
    },
    'pickup_set_title': {
      'ar': 'تم تحديد مكان الاستلام',
      'en': 'The pick-up place is set',
    },
    'pickup_set_body': {
      'ar': 'السائق بيجي لهالنقطة بالضبط بعد قبول عرضه.',
      'en': 'The driver will come to this exact point once you accept.',
    },
    'directions_to_pickup': {
      'ar': 'الطريق لمكان الاستلام',
      'en': 'Way to the pick-up',
    },
    'directions_choose_app_pickup': {
      'ar': 'افتح الطريق لمكان الاستلام في:',
      'en': 'Open the way to the pick-up in:',
    },
    'phone_hint': {
      'ar': 'هذا الرقم لن يظهر للسائق إلا عند قبولك لعرض السعر',
      'en': 'Phone hidden until you accept an offer',
    },
    'submit_order': {'ar': 'إرسال الطلب', 'en': 'Submit Order'},
    'order_sent': {
      'ar': 'تم إرسال الطلب إلى مقدمي الخدمة',
      'en': 'Order sent to providers',
    },

    // Order statuses
    'status_pending': {'ar': 'قيد الانتظار', 'en': 'Pending'},
    'status_offered': {'ar': 'عروض متوفرة', 'en': 'Offers Available'},
    'status_accepted': {'ar': 'تم قبول عرض', 'en': 'Offer Accepted'},
    'status_fulfilling': {
      'ar': 'جاري العمل على الطلب',
      'en': 'Working on Order',
    },
    'status_completed': {'ar': 'تم انجاز الطلب', 'en': 'Order Completed'},

    // Provider dashboard
    'daily_earnings': {'ar': 'أرباحك هذا اليوم', 'en': 'Daily Earnings'},
    'monthly_earnings': {'ar': 'أرباحك هذا الشهر', 'en': 'Monthly Earnings'},
    'driver_rating': {'ar': 'تقييم السائق', 'en': 'Driver Rating'},
    'no_ratings_yet': {'ar': 'لا توجد تقييمات بعد', 'en': 'No ratings yet'},
    'rating_count': {'ar': '%d تقييم', 'en': '%d ratings'},
    'rating_average': {'ar': '%s من 5', 'en': '%s out of 5'},
    'positive_ratings_count': {
      'ar': 'أعجب به %d زبون',
      'en': '%d customers liked the service',
    },
    'ad_label': {'ar': 'إعلان', 'en': 'Ad'},
    'ad_ends_in': {'ar': 'ينتهي بعد', 'en': 'Ends in'},
    'ad_ended': {'ar': 'انتهى الإعلان', 'en': 'Ad ended'},
    'ad_position': {'ar': 'الإعلان %1 من %2', 'en': 'Ad %1 of %2'},
    'rating_prompt_title': {
      'ar': 'كيف ترى أداء هذا السائق؟',
      'en': "How was this driver's performance?",
    },
    'rating_prompt_body': {
      'ar': 'اختر عدد النجوم، وأضف تعليقاً إن أردت، ثم اضغط إرسال التقييم.',
      'en':
          'Choose the stars, add a comment if you like, then send the rating.',
    },
    'directions': {'ar': 'الاتجاهات', 'en': 'Directions'},
    'directions_to_store': {'ar': 'الطريق للمتجر', 'en': 'Way to the store'},
    // Order cards (the owner, 2026-12-08): from where to where, what, and
    // the goods price to collect.
    'order_from_store': {'ar': 'طلبية من متجر', 'en': 'Store order'},
    // Home screens (the owner, 2026-12-08).
    'nearby_drivers_tile': {'ar': '%d سائق قربك', 'en': '%d drivers nearby'},
    'availability_on_title': {
      'ar': 'متاح لاستقبال الطلبات',
      'en': 'Available for orders',
    },
    'availability_off_title': {
      'ar': 'متوقف عن استقبال الطلبات',
      'en': 'Not taking orders',
    },
    'route_pickup_from': {'ar': 'الاستلام من', 'en': 'Pick up from'},
    'route_deliver_to': {'ar': 'التوصيل إلى', 'en': 'Deliver to'},
    'route_call_store': {'ar': 'اتصل', 'en': 'Call'},
    'order_items': {'ar': 'الطلبية', 'en': 'The order'},
    'goods_price_amount': {'ar': 'ثمن البضاعة %s ₪', 'en': 'Goods: %s ₪'},
    'goods_price_driver_hint': {
      'ar': 'تدفعه للمتجر، وتأخذه من الزبون مع أجرتك',
      'en':
          'You pay it to the store and take it from the customer with your fee',
    },
    'goods_price_customer_hint': {
      'ar': 'تدفعه للسائق مع أجرة التوصيل',
      'en': 'You pay it to the driver with the delivery price',
    },
    'directions_choose_app_store': {
      'ar': 'افتح الطريق إلى المتجر في:',
      'en': 'Open the way to the store in:',
    },
    'directions_choose_app': {
      'ar': 'افتح الطريق إلى مكان التسليم في:',
      'en': 'Open the way to the delivery place in:',
    },
    'directions_other_app': {'ar': 'تطبيق خرائط آخر', 'en': 'Another maps app'},
    'directions_apple_maps': {'ar': 'خرائط Apple', 'en': 'Apple Maps'},
    'directions_failed': {
      'ar': 'تعذّر فتح تطبيق الخرائط.',
      'en': "Couldn't open the maps app.",
    },
    'rate_driver': {'ar': 'تقييم السائق', 'en': 'Rate the driver'},
    'order_again': {'ar': 'اطلب مرة ثانية', 'en': 'Order again'},
    'order_again_note': {
      'ar':
          'هذا الطلب منسوخ من طلب سابق. راجع التفاصيل وعدّلها إن لزم، ثم أرسله.',
      'en':
          'Copied from an earlier order. Check the details, change them if needed, then send it.',
    },
    'your_rating': {'ar': 'تقييمك: %d من 5', 'en': 'Your rating: %d of 5'},
    'rating_comment_hint': {
      'ar': 'تعليق اختياري عن الخدمة',
      'en': 'Optional comment about the service',
    },
    'guest_waiting_reply': {
      'ar':
          'وصلت رسالتك. سيظهر رد فريق الدعم هنا، وعلى بريدك الإلكتروني أيضاً.',
      'en':
          'Message received. The support reply will appear here and in your email.',
    },
    'guest_thread_closed': {
      'ar': 'لم تعد هذه المحادثة متاحة. يمكنك إرسال رسالة جديدة.',
      'en':
          'This conversation is no longer available. You can send a new message.',
    },
    'guest_new_message': {'ar': 'رسالة جديدة', 'en': 'New message'},
    'rate_customer_title': {
      'ar': 'كيف كان التعامل مع هذا الزبون؟',
      'en': 'How was this customer?',
    },
    'rate_customer_body': {
      'ar': 'تقييمك يساعد السائقين الآخرين. اختر عدد النجوم.',
      'en': 'Your rating helps other drivers. Choose the stars.',
    },
    'rating_received_live': {
      'ar': 'وصلك تقييم جديد: %d من 5.',
      'en': 'You got a new rating: %d out of 5.',
    },
    'rating_received_live_plain': {
      'ar': 'وصلك تقييم جديد.',
      'en': 'You got a new rating.',
    },
    'rating_thanks': {
      'ar': 'شكراً لك، تم إرسال تقييمك.',
      'en': 'Thank you, your rating was submitted.',
    },
    'today_orders': {'ar': ' طلبات اليوم', 'en': ' orders today'},
    'pending_orders_btn': {
      'ar': 'طلبات جديدة تنتظر تقديم عرض سعر',
      'en': 'New Orders Awaiting Your Offer',
    },
    'offered_orders_btn': {
      'ar': 'الطلبات التي تم تقديم عرض سعر لها',
      'en': 'Orders With Submitted Offers',
    },
    'active_orders_btn': {
      'ar': 'طلباتي النشطة - التوصيل والتسليم',
      'en': 'My Active Orders - Delivery',
    },
    'rejected_orders_btn': {
      'ar': 'تقرير الطلبات والعروض',
      'en': 'Orders and Offers Report',
    },
    'offer_not_selected_status': {
      'ar': 'تم اختيار سائق آخر',
      'en': 'Another driver selected',
    },
    'offer_not_selected_reason': {
      'ar': 'الزبون قام باعتماد عرض سعر من سائق آخر لهذا الطلب.',
      'en':
          "The customer approved another driver's price offer for this order.",
    },
    'your_offer_price': {
      'ar': 'عرض سعرك هو %s ₪',
      'en': 'Your price offer is %s ₪',
    },
    'winning_offer_price': {
      'ar': 'عرض سعر السائق الذي تم اعتماده هو %s ₪',
      'en': "The approved driver's price offer is %s ₪",
    },
    'view_reports': {'ar': 'عرض التقارير', 'en': 'View reports'},
    'reject_order': {'ar': 'رفض الطلب', 'en': 'Reject Order'},
    'reject_order_confirm': {
      'ar': 'هل تريد رفض هذا الطلب؟ سيُخفى عن قائمة طلباتك فقط.',
      'en': 'Reject this order? It will be hidden from your new orders only.',
    },
    'order_rejected': {'ar': 'تم رفض الطلب', 'en': 'Order rejected'},
    'no_rejected_orders': {
      'ar': 'لا توجد سجلات في التقرير',
      'en': 'No records in this report',
    },
    'reject_reason_driver': {
      'ar': 'تم رفض الطلب من جهتك',
      'en': 'You rejected this order',
    },
    'reject_reason_expired': {
      'ar': 'انتهاء مدة عرض السعر',
      'en': 'Price offer duration expired',
    },
    'platform_commission': {
      'ar': 'عمولة المنصة (مستحقة الدفع):',
      'en': 'Platform Commission (Due):',
    },
    'availability_updated': {
      'ar': 'تم تحديث حالة التوفر',
      'en': 'Availability updated',
    },
    'no_available_drivers': {
      'ar': 'لا يوجد سائقون متاحون حالياً في منطقتك',
      'en': 'No drivers are currently available in your area',
    },
    'recommend_driver_share_hint': {
      'ar': 'يمكنك أن تشارك التطبيق مع سائق توصي به.',
      'en': 'You can share the app with a driver you recommend.',
    },
    'pay_now': {'ar': 'ادفع الآن', 'en': 'Pay now'},
    'commission_payment_title': {
      'ar': 'دفع عمولة المنصة',
      'en': 'Pay platform commission',
    },
    'commission_due_amount': {'ar': 'المبلغ المستحق', 'en': 'Amount due'},
    'payment_method': {'ar': 'طريقة الدفع', 'en': 'Payment method'},
    'payment_contact_sales_whatsapp': {
      'ar':
          'لترتيب دفع عمولة المنصة، تواصل مع فريق المبيعات عبر واتساب على الرقم التالي:',
      'en':
          'To arrange payment of the platform commission, contact our sales team on WhatsApp at:',
    },
    'pay_bank_holder': {
      'ar': 'صاحب الحساب: {name}',
      'en': 'Account holder: {name}',
    },
    'pay_bank_account': {
      'ar': 'رقم الحساب أو IBAN',
      'en': 'Account number or IBAN',
    },
    'pay_wallet_number': {'ar': 'رقم المحفظة', 'en': 'Wallet number'},
    'pay_copy_number': {'ar': 'نسخ الرقم', 'en': 'Copy the number'},
    'pay_copied': {'ar': 'تم نسخ الرقم.', 'en': 'Number copied.'},
    'pay_send_receipt': {
      'ar': 'بعد التحويل ابعت صورة الوصل على واتساب، وبنبعتلك رمز التأكيد.',
      'en':
          'After the transfer, send a picture of the receipt on WhatsApp and we send you the confirmation code.',
    },
    'payment_whatsapp_label': {
      'ar': 'رقم واتساب المبيعات',
      'en': 'Sales WhatsApp number',
    },
    'copy_whatsapp_number': {
      'ar': 'نسخ رقم واتساب',
      'en': 'Copy WhatsApp number',
    },
    'whatsapp_number_copied': {
      'ar': 'تم نسخ رقم واتساب.',
      'en': 'WhatsApp number copied.',
    },
    'payment_follow_up_note': {
      'ar':
          'بعد ترتيب الدفع، يرسل لك فريق المبيعات رمز تأكيد خاصاً بحسابك تُدخله في «تأكيد الدفع» أدناه، فيُحدَّث عداد المستحقات فوراً.',
      'en':
          'After arranging payment, the sales team sends you a confirmation code for your account. Enter it in "Confirm payment" below and the due commission updates at once.',
    },
    'payment_code_section_title': {
      'ar': 'تأكيد الدفع',
      'en': 'Confirm payment',
    },
    'payment_code_instructions': {
      'ar':
          'أدخل رمز تأكيد الدفع المكوّن من 8 أرقام كما وصلك من فريق المبيعات.',
      'en':
          'Enter the 8-digit payment confirmation code the sales team sent you.',
    },
    'payment_code_label': {
      'ar': 'رمز تأكيد الدفع',
      'en': 'Payment confirmation code',
    },
    'payment_code_hint': {'ar': '8 أرقام', 'en': '8 digits'},

    // Driver earnings history (last 12 months, and one month's days)
    'earnings_history': {'ar': 'سجل الأرباح', 'en': 'Earnings history'},
    'earnings_history_subtitle': {
      'ar': 'طلباتك وأرباحك وعمولة المنصة لآخر 12 شهراً',
      'en': 'Your orders, earnings and platform commission for 12 months',
    },
    'earnings_history_note': {
      'ar': 'تُحسب الطلبات والأرباح بحسب وقت قبول الزبون للعرض، بتوقيت فلسطين.',
      'en':
          'Orders and earnings count from when the customer accepted the offer, in Palestine time.',
    },
    'earnings_history_load_error': {
      'ar': 'تعذّر تحميل سجل الأرباح.',
      'en': "Couldn't load your earnings history.",
    },
    'earnings_history_empty_title': {
      'ar': 'لا توجد أرباح بعد',
      'en': 'No earnings yet',
    },
    'earnings_history_empty_message': {
      'ar': 'تظهر هنا أرباحك عن كل شهر بعد أن يقبل الزبائن عروضك.',
      'en':
          'Your earnings for each month appear here once customers accept your offers.',
    },
    'earnings_month_load_error': {
      'ar': 'تعذّر تحميل أيام هذا الشهر.',
      'en': "Couldn't load this month's days.",
    },
    'earnings_month_empty_title': {
      'ar': 'لا توجد طلبات في هذا الشهر',
      'en': 'No orders this month',
    },
    'earnings_month_empty_message': {
      'ar': 'لم يُقبل أي عرض من عروضك خلال هذا الشهر.',
      'en': 'None of your offers were accepted this month.',
    },
    'earnings_month_total': {'ar': 'مجموع الشهر', 'en': 'Month total'},
    'earnings_current_month': {'ar': 'هذا الشهر', 'en': 'This month'},
    'earnings_today': {'ar': 'اليوم', 'en': 'Today'},
    'earnings_orders': {'ar': 'الطلبات', 'en': 'Orders'},
    'earnings_driver': {'ar': 'أرباحك', 'en': 'Your earnings'},
    'earnings_commission': {'ar': 'عمولة المنصة', 'en': 'Platform commission'},
    'earnings_month_1': {'ar': 'كانون الثاني', 'en': 'January'},
    'earnings_month_2': {'ar': 'شباط', 'en': 'February'},
    'earnings_month_3': {'ar': 'آذار', 'en': 'March'},
    'earnings_month_4': {'ar': 'نيسان', 'en': 'April'},
    'earnings_month_5': {'ar': 'أيار', 'en': 'May'},
    'earnings_month_6': {'ar': 'حزيران', 'en': 'June'},
    'earnings_month_7': {'ar': 'تموز', 'en': 'July'},
    'earnings_month_8': {'ar': 'آب', 'en': 'August'},
    'earnings_month_9': {'ar': 'أيلول', 'en': 'September'},
    'earnings_month_10': {'ar': 'تشرين الأول', 'en': 'October'},
    'earnings_month_11': {'ar': 'تشرين الثاني', 'en': 'November'},
    'earnings_month_12': {'ar': 'كانون الأول', 'en': 'December'},

    // Driver sales invoices (one per confirmed commission payment)
    'my_invoices': {'ar': 'فواتيري', 'en': 'My invoices'},
    'invoices_empty_title': {
      'ar': 'لا توجد فواتير بعد',
      'en': 'No invoices yet',
    },
    'invoices_empty_message': {
      'ar': 'تصدر فاتورة تلقائياً عند كل دفعة عمولة مؤكدة.',
      'en':
          'An invoice is issued automatically for every confirmed commission payment.',
    },
    'invoices_load_error': {
      'ar': 'تعذّر تحميل الفواتير.',
      'en': "Couldn't load your invoices.",
    },
    'invoice_load_error': {
      'ar': 'تعذّر تحميل الفاتورة.',
      'en': "Couldn't load the invoice.",
    },
    'invoice_voided': {'ar': 'ملغاة', 'en': 'Voided'},
    'invoice_voided_banner': {
      'ar': 'أُلغيت هذه الفاتورة لأن الدفعة التي صدرت عنها أُلغيت.',
      'en': 'This invoice was voided because its payment was undone.',
    },
    'invoice_orders_count': {'ar': '{count} طلب', 'en': '{count} orders'},
    'invoice_details': {'ar': 'فاتورة مبيعات', 'en': 'Sales invoice'},
    'invoice_number': {'ar': 'رقم الفاتورة', 'en': 'Invoice number'},
    'invoice_issued_at': {'ar': 'تاريخ الإصدار', 'en': 'Issued on'},
    'invoice_period': {'ar': 'الفترة', 'en': 'Period'},
    'invoice_method': {'ar': 'طريقة الدفع', 'en': 'Payment method'},
    'invoice_method_manual_admin': {
      'ar': 'عبر فريق المبيعات',
      'en': 'Via the sales team',
    },
    'invoice_method_driver_code': {
      'ar': 'رمز تأكيد في التطبيق',
      'en': 'Confirmation code in the app',
    },
    'invoice_method_driver_code_partial': {
      'ar': 'دفعة جزئية برمز تأكيد في التطبيق',
      'en': 'Part payment with a confirmation code in the app',
    },
    // A method this app has no name for yet: never the raw code.
    'invoice_method_other': {'ar': 'طريقة أخرى', 'en': 'Another method'},
    'invoice_activity': {'ar': 'ملخص النشاط', 'en': 'Activity summary'},
    'invoice_partial_note': {
      'ar':
          'جزء من هذه الفترة قبل بدء السجل التفصيلي، فقد تكون بعض الأعداد أقل من الواقع.',
      'en':
          'Part of this period is before detailed logging began, so some counts may be lower than actual.',
    },
    'invoice_summary_received': {'ar': 'طلبات وصلتك', 'en': 'Orders received'},
    'invoice_summary_offersSent': {
      'ar': 'عروض أسعار أرسلتها',
      'en': 'Price offers sent',
    },
    'invoice_summary_accepted': {
      'ar': 'طلبات قُبل عرضك فيها',
      'en': 'Orders where your offer was accepted',
    },
    'invoice_summary_completed': {
      'ar': 'طلبات أكملت توصيلها',
      'en': 'Orders delivered',
    },
    'invoice_summary_rejectedByDriver': {
      'ar': 'طلبات رفضتها',
      'en': 'Orders you rejected',
    },
    'invoice_summary_notSelected': {
      'ar': 'عروض لم تُقبل (اختار الزبون غيرك)',
      'en': 'Offers not accepted (customer chose another driver)',
    },
    'invoice_summary_offersExpired': {
      'ar': 'عروض انتهت مدة قبولها',
      'en': 'Offers whose acceptance window expired',
    },
    'invoice_summary_offersWithdrawn': {
      'ar': 'عروض سحبتها',
      'en': 'Offers you withdrew',
    },
    'invoice_summary_offersCancelled': {
      'ar': 'عروض أُلغيت (إلغاء الطلب أو إعادة إرساله)',
      'en': 'Offers cancelled (order cancelled or resent)',
    },
    'invoice_summary_revoked': {
      'ar': 'طلبات ألغى الزبون قبولها',
      'en': 'Acceptances the customer revoked',
    },
    'invoice_summary_cancelledAfterAcceptance': {
      'ar': 'طلبات أُلغيت بعد قبولها',
      'en': 'Orders cancelled after acceptance',
    },
    'invoice_orders': {'ar': 'الطلبات المشمولة', 'en': 'Orders covered'},
    'invoice_no_orders': {
      'ar': 'لا توجد طلبات مقبولة في هذه الفترة.',
      'en': 'No accepted orders in this period.',
    },
    'invoice_order_price': {'ar': 'السعر', 'en': 'Price'},
    'invoice_order_commission': {'ar': 'العمولة', 'en': 'Commission'},
    'invoice_order_net': {'ar': 'الصافي', 'en': 'Net'},
    'invoice_totals': {'ar': 'الحساب', 'en': 'Totals'},
    'invoice_gross': {'ar': 'قيمة الطلبات', 'en': 'Orders value'},
    'invoice_commission': {'ar': 'عمولة المنصة', 'en': 'Platform commission'},
    'invoice_adjustment': {'ar': 'تعديل من الإدارة', 'en': 'Admin adjustment'},
    'invoice_insurance': {
      'ar': 'تأمين الطلبات (قبضته للمنصة، بعد التعويضات)',
      'en': 'Order insurance (collected for the platform, after compensation)',
    },
    'invoice_total_due': {'ar': 'إجمالي المستحق', 'en': 'Total due'},
    'invoice_paid': {'ar': 'المدفوع', 'en': 'Paid'},
    'invoice_remaining': {'ar': 'المتبقي', 'en': 'Remaining'},
    'invoice_net': {'ar': 'صافي ربحك', 'en': 'Your net earnings'},
    'invoice_driver': {'ar': 'السائق', 'en': 'Driver'},
    'invoice_driver_id': {'ar': 'ID السائق', 'en': 'Driver ID'},
    'invoice_customer_id': {'ar': 'ID الزبون', 'en': 'Customer ID'},
    'invoice_order_number': {'ar': 'رقم الطلب', 'en': 'Order no.'},
    'invoice_order_date': {'ar': 'تاريخ القبول', 'en': 'Accepted on'},
    'invoice_order_type': {'ar': 'النوع', 'en': 'Type'},
    'invoice_order_status': {'ar': 'الحالة', 'en': 'Status'},
    'invoice_print': {'ar': 'طباعة أو حفظ PDF', 'en': 'Print or save PDF'},
    'invoice_share': {'ar': 'مشاركة نسخة', 'en': 'Share a copy'},
    'invoice_pdf_error': {
      'ar': 'تعذّر تجهيز ملف الفاتورة. حاول مرة أخرى.',
      'en': "Couldn't prepare the invoice file. Please try again.",
    },
    'invoice_footer': {
      'ar': 'Swifora — فاتورة صادرة إلكترونياً',
      'en': 'Swifora — electronically issued invoice',
    },
    // The company's tax details at the top of every invoice (driver and
    // store); the name and the address are shown as the dashboard saved them.
    'invoice_company_dealer_number': {
      'ar': 'رقم المشتغل المرخص',
      'en': 'Licensed dealer no.',
    },
    'invoice_company_phone': {'ar': 'هاتف', 'en': 'Phone'},
    'payment_code_submit': {'ar': 'تأكيد الدفع', 'en': 'Confirm payment'},
    'payment_code_format_error': {
      'ar': 'أدخل رمز التأكيد المكوّن من 8 أرقام.',
      'en': 'Enter the 8-digit confirmation code.',
    },
    'payment_code_invalid': {
      'ar': 'رمز التأكيد غير صحيح.',
      'en': 'The confirmation code is incorrect.',
    },
    'payment_code_attempts_left': {
      'ar': 'المحاولات المتبقية: {count}',
      'en': 'Attempts left: {count}',
    },
    'payment_code_expired': {
      'ar': 'انتهت صلاحية رمز التأكيد. اطلب رمزاً جديداً من فريق المبيعات.',
      'en':
          'The confirmation code has expired. Ask the sales team for a new one.',
    },
    'payment_code_used': {
      'ar': 'تم استخدام رمز التأكيد هذا مسبقاً.',
      'en': 'This confirmation code has already been used.',
    },
    'payment_code_locked': {
      'ar':
          'تم إيقاف إدخال الرمز مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ساعة أو تواصل مع الدعم.',
      'en':
          'Code entry is paused after repeated wrong attempts. Try again in an hour or contact support.',
    },
    'payment_code_network': {
      'ar': 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مجدداً.',
      'en': 'Could not reach the server. Check your connection and try again.',
    },
    'payment_code_success': {
      'ar': 'تم تأكيد دفع المستحقات',
      'en': 'Payment confirmed',
    },
    'payment_code_success_partial': {
      'ar': 'تم تأكيد دفع {amount} من عمولة المنصة.',
      'en': 'Payment of {amount} of the platform commission confirmed.',
    },
    'payment_code_success_partial_unfrozen': {
      'ar': 'تم تأكيد دفع {amount} من عمولة المنصة وإعادة تفعيل حسابك.',
      'en':
          'Payment of {amount} of the platform commission confirmed, and your account is active again.',
    },
    'payment_code_remaining': {
      'ar': 'المتبقي عليك {amount}.',
      'en': 'You still owe {amount}.',
    },
    'payment_code_remaining_by': {
      'ar':
          'المتبقي عليك {amount}، ادفعه قبل {date} حتى لا تُجمَّد الخدمة لديك.',
      'en':
          'You still owe {amount}; pay it before {date} so your service is not frozen.',
    },
    'payment_code_success_unfrozen': {
      'ar': 'تم تأكيد دفع المستحقات وإعادة تفعيل حسابك',
      'en': 'Payment confirmed and your account is active again',
    },
    'commission_grace_title': {
      'ar': 'عمولة المنصة مستحقة',
      'en': 'Platform commission due',
    },
    'commission_grace_message': {
      'ar':
          'عليك دفع عمولة المنصة المستحقة ({amount} ₪) قبل {deadline}، وإلا سيتم تجميد الخدمة لديك.',
      'en':
          'Pay the platform commission due ({amount} ₪) before {deadline}, or your service will be frozen.',
    },
    'commission_frozen_title': {
      'ar': 'تم تجميد الحساب',
      'en': 'Account frozen',
    },
    'commission_frozen_message': {
      'ar':
          'تم تجميد حسابك لعدم دفع عمولة المنصة المستحقة ({amount} ₪). تواصل مع الدعم، وبعد الدفع أدخل رمز تأكيد الدفع لإعادة تفعيل حسابك.',
      'en':
          'Your account is frozen because the platform commission due ({amount} ₪) was not paid. Contact support, then enter the payment confirmation code to reactivate your account.',
    },
    'commission_frozen_offer': {
      'ar':
          'الخدمة مجمّدة لعدم دفع عمولة المنصة المستحقة. أكّد الدفع من «ادفع الآن» لإعادة تفعيلها.',
      'en':
          'Your service is frozen until the due platform commission is paid. Confirm the payment from "Pay now" to reactivate it.',
    },
    'commission_pay_later': {'ar': 'لاحقاً', 'en': 'Later'},
    'commission_due_note': {
      'ar': 'تُحتسب على الطلبات الناجحة المكتملة',
      'en': 'Calculated from completed successful orders',
    },
    'successful_orders': {'ar': 'طلب ناجح', 'en': 'Successful Orders'},

    // Offers
    'delivery_price': {'ar': 'سعر التوصيل (₪)', 'en': 'Delivery Price (₪)'},
    'delivery_time': {
      'ar': 'الوقت المطلوب لتوصيل الطرد',
      'en': 'Estimated Delivery Time',
    },
    'custom_time': {'ar': 'وقت مخصص (دقائق)', 'en': 'Custom Time (minutes)'},
    'offer_time': {'ar': 'الوقت المطلوب', 'en': 'Required time'},
    'submit_offer': {'ar': 'تقديم عرض سعر', 'en': 'Submit Offer'},
    'send_offer': {'ar': 'إرسال العرض', 'en': 'Send Offer'},
    'price_required': {'ar': 'السعر مطلوب', 'en': 'Price required'},
    'invalid_price': {
      'ar': 'أدخل السعر بالأرقام فقط، مثل 15 أو 12.5',
      'en': 'Enter the price in numbers only, like 15 or 12.5',
    },
    'price_below_minimum': {
      'ar': 'أقل سعر مسموح هو {min} ₪',
      'en': 'The lowest allowed price is {min} ₪',
    },
    'min_offer_price_hint': {
      'ar': 'أقل سعر مسموح: {min} ₪',
      'en': 'Lowest allowed price: {min} ₪',
    },
    'time_required': {'ar': 'الوقت مطلوب', 'en': 'Time required'},
    'invalid_time': {
      'ar': 'أدخل الوقت بالدقائق من 1 إلى 1440',
      'en': 'Enter the time in minutes, from 1 to 1440',
    },
    'offer_sent': {'ar': 'تم إرسال عرض السعر', 'en': 'Offer sent successfully'},
    'delivery_progress': {
      'ar': 'مضى: %d من %t دقيقة',
      'en': 'Elapsed: %d of %t minutes',
    },
    'delivery_remaining': {
      'ar': 'المتبقي: %d دقيقة',
      'en': 'Remaining: %d minutes',
    },
    'delivery_overdue': {'ar': 'تجاوز الوقت المحدد', 'en': 'Overdue'},
    'delivery_not_started': {
      'ar': 'بانتظار بدء السائق للتوصيل',
      'en': 'Waiting for the driver to start delivery',
    },
    'track_driver': {'ar': 'تتبع السائق', 'en': 'Track driver'},
    // The map's blue line and time of arrival (2026-12-18).
    'route_minutes': {'ar': '%s دقايق', 'en': '%s min'},
    'route_minute': {'ar': 'دقيقة', 'en': '1 min'},
    'route_arrives_you': {'ar': 'بيوصلك الساعة %s', 'en': 'Arrives at %s'},
    'route_arrives_driver': {'ar': 'بتوصل الساعة %s', 'en': 'You arrive at %s'},
    // The driver's own way on the map (the owner, 2026-12-20).
    'driver_route_title': {'ar': 'الطريق', 'en': 'The way'},
    'driver_route_open': {
      'ar': 'شوف الطريق عالخريطة',
      'en': 'See the way on the map',
    },
    'driver_route_to_store': {
      'ar': 'رايح عالمتجر تستلم الطلب',
      'en': 'Heading to the store for the order',
    },
    'driver_route_to_customer': {
      'ar': 'رايح عالزبون',
      'en': 'Heading to the customer',
    },
    'driver_route_none': {
      'ar':
          'ما قدرنا نرسم الطريق: موقعك لسا ما وصل، أو الزبون ما حدّد مكانه عالخريطة.',
      'en':
          "We can't draw the way: your position hasn't arrived yet, or the customer didn't set their place on the map.",
    },
    'driver_route_spoken': {
      'ar': 'افتح الطريق بالصوت (Google Maps / Waze)',
      'en': 'Spoken directions (Google Maps / Waze)',
    },
    'route_arrives_store': {
      'ar': 'بيوصل محلك الساعة %s',
      'en': 'At your store at %s',
    },
    'route_km': {'ar': '%s كم', 'en': '%s km'},
    'route_m': {'ar': '%s متر', 'en': '%s m'},
    'route_via_store': {
      'ar': 'السائق رايح يستلم طلبك من %s',
      'en': 'The driver is picking up your order at %s',
    },
    'route_via_store_plain': {
      'ar': 'السائق رايح يستلم طلبك من المتجر',
      'en': 'The driver is picking up your order at the store',
    },
    'route_on_way': {'ar': 'السائق جايك', 'en': 'The driver is on the way'},
    'route_to_store': {
      'ar': 'جهّز الطلب، السائق جاي يستلم',
      'en': 'Get the order ready, the driver is coming',
    },
    'route_approximate': {'ar': 'وقت تقريبي', 'en': 'Approximate time'},
    'route_stale': {
      'ar': 'آخر موقع للسائق من أكثر من 5 دقايق',
      'en': "The driver's last position is over 5 minutes old",
    },
    'route_center': {'ar': 'رجّع الخريطة', 'en': 'Recenter the map'},
    'route_chat': {'ar': 'محادثة', 'en': 'Chat'},
    'store_track_driver': {'ar': 'تتبّع السائق', 'en': 'Track the driver'},
    'driver_location': {'ar': 'موقع السائق', 'en': 'Driver location'},
    // The accepted driver's photo and plate (widgets/ui/driver_photo_avatar.dart).
    'driver_photo': {'ar': 'صورة السائق', 'en': "Driver's photo"},
    'vehicle_plate': {'ar': 'رقم المركبة', 'en': 'Plate number'},
    'driver_location_unavailable': {
      'ar': 'لم يرسل السائق موقعه بعد',
      'en': "The driver hasn't shared a location yet",
    },
    'driver_location_updated': {
      'ar': 'آخر تحديث للموقع متاح',
      'en': 'Location is up to date',
    },
    'driver_location_updated_at': {
      'ar': 'آخر تحديث للموقع: %s',
      'en': 'Location updated at %s',
    },
    'awaiting_delivery_confirmation': {
      'ar': 'بانتظار تأكيد التسليم',
      'en': 'Awaiting delivery confirmation',
    },
    'delivery_confirmation_requested_title': {
      'ar': 'السائق يطلب تأكيد التسليم',
      'en': 'Driver requested delivery confirmation',
    },
    'delivery_confirmation_requested_body': {
      'ar':
          'يرجى تأكيد استلام الطلب أو عدم الموافقة على التسليم. إذا لم تردّ يكتمل الطلب تلقائياً بعد وقت قصير.',
      'en':
          'Please approve the delivery or reject it. If you do not answer, the order is completed automatically after a short while.',
    },
    'delivery_confirmation_no_code_body': {
      'ar':
          'قال السائق إنه سلّمك الطلب بدون رمز الاستلام. إذا وصلك وافق على التسليم، وإذا ما وصلك ارفضه. الطلب ما بيكتمل بدون تأكيدك.',
      'en':
          'The driver says they delivered your order without the delivery code. Approve it if you have the order, or reject it if you do not. It does not complete without your answer.',
    },
    'approve_delivery': {
      'ar': 'الموافقة على التسليم',
      'en': 'Approve delivery',
    },
    'reject_delivery': {
      'ar': 'عدم الموافقة على التسليم',
      'en': 'Reject delivery',
    },
    'delivery_approved_message': {
      'ar': 'تم تأكيد التسليم وإكمال الطلب.',
      'en': 'Delivery confirmed and order completed.',
    },
    'delivery_rejected_message': {
      'ar': 'تم رفض تأكيد التسليم. سيبقى الطلب قيد التنفيذ.',
      'en': 'Delivery confirmation rejected. The order remains in progress.',
    },
    'reject_delivery_confirm_title': {
      'ar': 'رفض تأكيد التسليم؟',
      'en': 'Reject delivery confirmation?',
    },
    'reject_delivery_confirm_message': {
      'ar':
          'سيتم إبلاغ السائق بأنك لم توافق على التسليم، وسيبقى الطلب قيد التنفيذ.',
      'en':
          'The driver will be notified that you rejected the delivery, and the order will remain in progress.',
    },
    'waiting_customer_confirmation': {
      'ar': 'تم إرسال طلب تأكيد التسليم إلى الزبون.',
      'en': 'Delivery confirmation request sent to the customer.',
    },
    'delivery_confirmed_provider': {
      'ar': 'أكد الزبون استلام الطلب وتم إكماله.',
      'en': 'The customer confirmed delivery and the order was completed.',
    },
    'delivery_rejected_provider': {
      'ar': 'رفض الزبون تأكيد التسليم. يمكنك إعادة المحاولة.',
      'en': 'The customer rejected the delivery. You can try again.',
    },
    'offer_already_submitted': {
      'ar': 'لقد قدمت عرض سعر لهذا الطلب مسبقاً.',
      'en': 'You have already submitted an offer for this order.',
    },
    'provider_busy_offer': {
      'ar':
          'لا يمكنك تقديم عرض الآن لأن لديك طلباً نشطاً. أكمل طلبك الحالي أولاً.',
      'en':
          'You cannot submit an offer while you have an active order. Complete your current order first.',
    },
    'provider_unavailable_offer': {
      'ar':
          'استقبال الطلبات متوقف. فعّل خيار استقبال الطلبات أولاً لتتمكن من تقديم عرض سعر.',
      'en':
          'Order reception is paused. Enable receiving orders before submitting your offer.',
    },
    'offer_cooldown_active': {
      'ar': 'لا يمكن تقديم عرض سعر حاليا',
      'en': 'You cannot submit an offer right now',
    },
    'cooldown_remaining': {
      'ar': 'متبقي: %d ثانية',
      'en': 'Remaining: %d seconds',
    },
    'resend_order': {
      'ar': 'إعادة إرسال الطلب للسائقين',
      'en': 'Resend Order to Drivers',
    },
    'order_resent': {
      'ar': 'تم إعادة إرسال الطلب للسائقين',
      'en': 'Order resent to drivers',
    },
    'offer_expires_in': {
      'ar': 'ينتهي العرض خلال %s',
      'en': 'Offer expires in %s',
    },
    'offer_expired': {'ar': 'انتهت صلاحية العرض', 'en': 'Offer expired'},
    'offer_window_expired': {
      'ar': 'انتهت مدة قبول السعر',
      'en': 'Price offer acceptance period expired',
    },
    'offer_window_expired_short': {'ar': 'انتهت المدة', 'en': 'Expired'},
    'driver_taken_notification_title': {
      'ar': 'السائق لم يعد متاحاً',
      'en': 'Driver no longer available',
    },
    'driver_taken_notification_body': {
      'ar':
          'هذا السائق استلم طلباً آخر، لذلك أُلغي عرض سعره. يمكنك إعادة إرسال الطلب مرة أخرى لسائق آخر متاح، أو قبول عرض سائق آخر.',
      'en':
          'This driver took another order, so their offer was cancelled. You can resend the order to another available driver, or accept another driver offer.',
    },
    'offer_rejected_by_team_body': {
      'ar': 'رفض فريق Swifora عرضك على هذا الطلب.',
      'en': 'The Swifora team declined your offer on this order.',
    },
    'offer_removed_by_team': {
      'ar': 'أزال فريق Swifora أحد العروض على طلبك.',
      'en': 'The Swifora team removed an offer on your order.',
    },
    'another_driver_selected_body': {
      'ar': 'تم قبول عرض سائق آخر لهذا الطلب بقيمة %s ₪.',
      'en': 'Another driver offer was accepted for this order at %s ₪.',
    },
    'continue_viewing_offers': {
      'ar': 'متابعة العروض',
      'en': 'Continue viewing offers',
    },
    'driver_taken_short': {
      'ar': 'هذا السائق استلم طلباً آخر',
      'en': 'This driver took another order',
    },
    'order_suspended': {'ar': 'الطلب معلق', 'en': 'Order suspended'},
    'order_suspended_report_in': {
      'ar': 'سيُنقل الطلب إلى التقارير خلال %d ثانية',
      'en': 'Order will move to reports in %d seconds',
    },
    'your_price': {'ar': 'سعر التوصيل', 'en': 'Delivery Price'},
    'offers_list': {'ar': 'عروض الأسعار', 'en': 'Price Offers'},
    // What the customer asked for, at the top of the offers (the owner,
    // 2026-12-19: to check what they wrote while drivers price it).
    'offers_your_order': {'ar': 'طلبك', 'en': 'Your order'},
    // «عدّل الطلب» (the owner, 2026-12-20): until someone answers it.
    'order_edit': {'ar': 'عدّل الطلب', 'en': 'Edit order'},
    'order_edit_title': {'ar': 'عدّل طلبك', 'en': 'Edit your order'},
    'order_edit_until_offer': {
      'ar': 'بتقدر تعدّله لحد ما يوصلك أول عرض سعر.',
      'en': 'You can edit it until the first price offer arrives.',
    },
    'order_edit_until_store': {
      'ar': 'بتقدر تعدّله لحد ما يرد عليك المتجر.',
      'en': 'You can edit it until the store answers.',
    },
    'order_edit_address_stays': {
      'ar': 'العنوان ما بيتغيّر. إذا بدك عنوان ثاني ألغِ الطلب واطلب من جديد.',
      'en': 'The address stays. For another address, cancel and order again.',
    },
    'order_edited_by_customer': {
      'ar': 'الزبون عدّل الطلب، اقرأه من جديد.',
      'en': 'The customer edited the order; read it again.',
    },
    'store_order_customer_edited': {
      'ar': 'الزبون عدّل طلبه',
      'en': 'The customer edited the order',
    },
    'order_edit_save': {'ar': 'احفظ التعديل', 'en': 'Save changes'},
    'order_edit_saved': {'ar': 'تم تعديل طلبك', 'en': 'Your order was updated'},
    'order_edit_store_cart_hint': {
      'ar': 'غيّر الكميات أو شيل أصناف، أو زيد من قائمة المتجر.',
      'en': 'Change quantities, remove items, or add from the store’s list.',
    },
    'order_edit_add_items': {'ar': 'زيد أصناف', 'en': 'Add items'},
    'no_offers_in_time': {
      'ar':
          'لم تصل عروض على طلبك في الوقت المحدد. أعد إرساله للسائقين أو ألغِه.',
      'en':
          'No offers came in time. Send it to the drivers again or cancel it.',
    },
    'awaiting_driver_offers': {
      'ar': 'قيد انتظار عروض السائقين',
      'en': 'Waiting for driver offers',
    },
    'order_rejected_by_drivers_count': {
      'ar': 'تم رفض طلبك من قبل %d سائقين',
      'en': 'Your order was rejected by %d drivers',
    },
    'no_offers': {'ar': 'لا توجد عروض بعد', 'en': 'No offers yet'},
    'accepted': {'ar': 'مقبول', 'en': 'Accepted'},
    'rejected': {'ar': 'مرفوض', 'en': 'Rejected'},

    // Notifications
    'notifications': {'ar': 'الإشعارات', 'en': 'Notifications'},
    'mark_all_read': {'ar': 'تحديد الكل كمقروء', 'en': 'Mark All as Read'},
    'no_notifications': {'ar': 'لا توجد إشعارات', 'en': 'No notifications'},

    // Pending orders
    'new_orders_title': {'ar': 'الطلبات الجديدة', 'en': 'New Orders'},
    'no_new_orders': {'ar': 'لا توجد طلبات جديدة', 'en': 'No new orders'},
    'hidden_phone': {'ar': 'رقم مخفي', 'en': 'Hidden Phone'},
    'submit_offer_btn': {'ar': 'تقديم عرض سعر', 'en': 'Submit Offer'},

    // General
    'loading': {'ar': 'جاري التحميل...', 'en': 'Loading...'},
    'error': {'ar': 'خطأ', 'en': 'Error'},
    'back': {'ar': 'رجوع', 'en': 'Back'},
    'save': {'ar': 'حفظ', 'en': 'Save'},
    'cancel': {'ar': 'إلغاء', 'en': 'Cancel'},
    'confirm': {'ar': 'تأكيد', 'en': 'Confirm'},
    'cancel_order': {'ar': 'إلغاء الطلب', 'en': 'Cancel Order'},
    'cancel_order_confirm': {
      'ar': 'هل أنت متأكد من إلغاء هذا الطلب؟',
      'en': 'Are you sure you want to cancel this order?',
    },
    'order_cancelled': {'ar': 'تم إلغاء الطلب', 'en': 'Order cancelled'},
    'cancel_order_accepted_confirm': {
      'ar':
          'لم يبدأ السائق التوصيل بعد. إن ألغيت الطلب سيُبلَّغ السائق ولن يُرسل الطلب لسائقين آخرين.',
      'en':
          'The driver has not started the delivery yet. If you cancel, the driver is told and the order is not sent to other drivers.',
    },
    'cancel_reason_title': {'ar': 'سبب الإلغاء', 'en': 'Reason for cancelling'},
    'reject_reason_title': {
      'ar': 'لماذا لا توافق على التسليم؟',
      'en': "Why don't you confirm the delivery?",
    },
    'reject_reason_not_received': {
      'ar': 'لم يصلني الطلب',
      'en': 'The order did not reach me',
    },
    'reject_reason_not_as_ordered': {
      'ar': 'الطلب غير مطابق لما طلبته',
      'en': 'It is not what I ordered',
    },
    'reject_reason_damaged_or_missing': {
      'ar': 'وصل الطلب تالفاً أو ناقصاً',
      'en': 'It arrived damaged or incomplete',
    },
    'reject_reason_other': {'ar': 'سبب آخر', 'en': 'Another reason'},
    'reject_reason_other_label': {'ar': 'اكتب السبب', 'en': 'Write the reason'},
    'cancel_reason_changed_mind': {
      'ar': 'غيّرت رأيي',
      'en': 'I changed my mind',
    },
    'cancel_reason_found_alternative': {
      'ar': 'وجدت طريقة أخرى',
      'en': 'I found another way',
    },
    'cancel_reason_driver_late': {
      'ar': 'تأخّر السائق',
      'en': 'The driver is late',
    },
    'cancel_reason_other': {'ar': 'سبب آخر', 'en': 'Another reason'},
    'keep_order': {'ar': 'إبقاء الطلب', 'en': 'Keep the order'},
    'no_orders': {'ar': 'لا توجد طلبات', 'en': 'No orders'},
    'order_details': {'ar': 'تفاصيل الطلب', 'en': 'Order Details'},
    'orders_report': {'ar': 'تقرير الطلبات', 'en': 'Orders Report'},
    'report_filter_all': {'ar': 'الكل', 'en': 'All'},
    'report_filter_active': {'ar': 'جارية', 'en': 'Under way'},
    'report_filter_done': {'ar': 'مكتملة', 'en': 'Delivered'},
    'report_filter_not_done': {'ar': 'لم تتم', 'en': 'Not done'},
    'report_filter_empty': {
      'ar': 'لا توجد طلبات هنا.',
      'en': 'No orders here.',
    },
    'report_day_today': {'ar': 'اليوم', 'en': 'Today'},
    'report_day_yesterday': {'ar': 'أمس', 'en': 'Yesterday'},
    'report_store_order_from': {'ar': 'طلبية من %s', 'en': 'Order from %s'},
    'report_items_to': {'ar': '%items ← %to', 'en': '%items → %to'},
    'report_goods_price': {'ar': 'بضاعة %s ₪', 'en': 'Goods %s ₪'},
    'report_delivery_price': {'ar': 'توصيل %s ₪', 'en': 'Delivery %s ₪'},
    'report_order_again': {'ar': 'اطلب ثانية', 'en': 'Order again'},
    'report_rate': {'ar': 'قيّم', 'en': 'Rate'},
    'report_filter_delivered': {'ar': 'تم توصيلها', 'en': 'Delivered'},
    'report_filter_not_selected': {
      'ar': 'لم يُختر عرضي',
      'en': 'Offer not chosen',
    },
    'report_filter_rejected': {'ar': 'مرفوضة', 'en': 'Refused'},
    'order_report': {'ar': 'تقرير الطلب', 'en': 'Order Report'},
    'offers_history': {'ar': 'سجل العروض', 'en': 'Offers History'},
    'order_rejected_by_drivers': {
      'ar': 'تم رفض الطلب من السائقين',
      'en': 'The order was rejected by drivers',
    },
    'status_cancelled': {'ar': 'تم إلغاء الطلب', 'en': 'Order Cancelled'},
    'status_expired': {'ar': 'انتهت صلاحية الطلب', 'en': 'Order Expired'},
    'orders_load_failed': {
      'ar': 'تعذّر تحميل طلباتك. تحقّق من الاتصال ثم أعد المحاولة.',
      'en': 'Could not load your orders. Check your connection and try again.',
    },
    'dashboard_load_failed': {
      'ar': 'تعذّر تحميل لوحة التحكم. تحقّق من الاتصال ثم أعد المحاولة.',
      'en':
          'Could not load your dashboard. Check your connection and try again.',
    },
    'dashboard_refresh_failed': {
      'ar': 'تعذّر تحديث البيانات. الأرقام المعروضة هي آخر قيم محفوظة.',
      'en': 'Could not refresh. The figures shown are the last known values.',
    },
    'order_date': {'ar': 'تاريخ الطلب', 'en': 'Order Date'},
    'description': {'ar': 'الوصف', 'en': 'Description'},
    'images': {'ar': 'الصور', 'en': 'Images'},
    'settings': {'ar': 'الإعدادات', 'en': 'Settings'},
    'language': {'ar': 'اللغة', 'en': 'Language'},
    'theme': {'ar': 'المظهر', 'en': 'Theme'},
    'light': {'ar': 'فاتح', 'en': 'Light'},
    'dark': {'ar': 'داكن', 'en': 'Dark'},

    // Offers screen
    'accept': {'ar': 'قبول', 'en': 'Accept'},

    // Active orders
    'start_delivery': {'ar': 'بدء التوصيل', 'en': 'Start Delivering'},
    'confirm_delivery': {'ar': 'تأكيد التسليم', 'en': 'Confirm Delivery'},
    'status_updated': {'ar': 'تم تحديث الحالة', 'en': 'Status Updated'},
    'price': {'ar': 'السعر', 'en': 'Price'},

    // Reports
    'report_driver': {'ar': 'الابلاغ عن سائق', 'en': 'Report a Driver'},
    'report_customer': {'ar': 'الابلاغ عن زبون', 'en': 'Report a Customer'},
    'report_store': {'ar': 'الابلاغ عن متجر', 'en': 'Report a Store'},
    // «بلّغ» from where it happened (the owner, 2026-12-18).
    'report_the_store': {'ar': 'بلّغ عن المتجر', 'en': 'Report the store'},
    'report_the_driver': {'ar': 'بلّغ عن السائق', 'en': 'Report the driver'},
    'report_the_customer': {
      'ar': 'بلّغ عن الزبون',
      'en': 'Report the customer',
    },
    'report_this_item': {'ar': 'بلّغ عن هالصنف', 'en': 'Report this item'},
    'report_short': {'ar': 'بلّغ', 'en': 'Report'},
    'report_about': {'ar': 'البلاغ عن:', 'en': 'About:'},
    'report_order_driver': {'ar': 'سائق هالطلب', 'en': "This order's driver"},
    'report_order_customer': {
      'ar': 'زبون هالطلب',
      'en': "This order's customer",
    },
    'report_order_store': {'ar': 'متجر هالطلب', 'en': "This order's store"},
    'report_sent': {
      'ar': 'تم إرسال البلاغ بنجاح',
      'en': 'Report sent successfully',
    },
    'resolved': {'ar': 'تم الحل', 'en': 'Resolved'},
    'support_team': {'ar': 'الدعم الفني', 'en': 'Support Team'},
    'you': {'ar': 'أنت', 'en': 'You'},

    // Time
    'est_time': {
      'ar': 'الوقت المطلوب: %d دقيقة',
      'en': 'Estimated time: %d minutes',
    },
    'minutes_suffix': {'ar': 'د', 'en': 'm'},

    // Offered orders
    'no_offered_orders': {'ar': 'لا توجد طلبات', 'en': 'No orders'},
    'awaiting_response': {'ar': 'بانتظار الرد', 'en': 'Awaiting Response'},
    'withdraw_offer': {'ar': 'إلغاء عرض السعر', 'en': 'Withdraw offer'},
    'revoke_acceptance': {
      'ar': 'إلغاء قبول عرض السعر',
      'en': 'Cancel the accepted offer',
    },
    'revoke_acceptance_title': {
      'ar': 'إلغاء قبول عرض السعر؟',
      'en': 'Cancel the accepted offer?',
    },
    'revoke_acceptance_confirm': {
      'ar':
          'لم يبدأ السائق التوصيل بعد. إن ألغيت القبول سيُبلَّغ السائق، ويعود طلبك مفتوحاً لتصلك عروض جديدة.',
      'en':
          'The driver has not started the delivery yet. If you cancel, the driver is told and your order is open for new offers again.',
    },
    'revoke_acceptance_done': {
      'ar': 'تم إلغاء قبول عرض السعر. طلبك مفتوح الآن لعروض جديدة.',
      'en': 'Acceptance cancelled. Your order is open for new offers.',
    },
    'acceptance_revoked_body': {
      'ar':
          'ألغى الزبون قبول عرض سعرك قبل بدء التوصيل، فلم يعد الطلب مسنداً إليك.',
      'en':
          'The customer cancelled the acceptance of your offer before the delivery started; the order is no longer yours.',
    },
    'withdraw_offer_confirm_title': {
      'ar': 'إلغاء عرض السعر؟',
      'en': 'Withdraw your offer?',
    },
    'withdraw_offer_confirm': {
      'ar':
          'سيختفي عرضك عند الزبون، ويعود الطلب إلى قائمة الطلبات الجديدة، فتستطيع تقديم عرض جديد إن أردت.',
      'en':
          'The customer will no longer see your offer. The order goes back to your new orders, where you can send a new offer.',
    },
    'withdraw_offer_done': {
      'ar': 'تم إلغاء عرض السعر. الطلب عاد إلى الطلبات الجديدة.',
      'en': 'Offer withdrawn. The order is back in your new orders.',
    },
    'withdraw_offer_gone': {
      'ar': 'لم يعد بالإمكان إلغاء عرض السعر هذا: قُبل أو انتهت مدته.',
      'en':
          'This offer can no longer be withdrawn: it was accepted or has expired.',
    },
    'offer_withdrawn_by_driver': {
      'ar': 'ألغى أحد السائقين عرض السعر الذي قدّمه.',
      'en': 'A driver withdrew their price offer.',
    },

    // Contact form
    'name_field': {'ar': 'الاسم', 'en': 'Name'},
    'email_field': {'ar': 'البريد الإلكتروني', 'en': 'Email'},
    'phone_field': {'ar': 'رقم الجوال', 'en': 'Phone Number'},
    'message_field': {'ar': 'رسالتك', 'en': 'Your Message'},
    'message_hint': {
      'ar': 'اكتب مشكلتك هنا...',
      'en': 'Type your issue here...',
    },
    'contact_success': {
      'ar': 'تم إرسال رسالتك. سنتواصل معك قريباً.',
      'en': 'Message sent. We will contact you soon.',
    },
    'contact_failed': {
      'ar': 'فشل الإرسال. حاول مرة أخرى.',
      'en': 'Send failed. Try again.',
    },
    'retry': {'ar': 'إعادة المحاولة', 'en': 'Retry'},
    'governoratesLoading': {
      'ar': 'جاري تحميل المحافظات...',
      'en': 'Loading governorates...',
    },
    'governoratesLoadFailed': {
      'ar': 'تعذّر تحميل المحافظات. تحقق من الاتصال بالخادم ثم أعد المحاولة.',
      'en':
          'Could not load the governorates. Check the connection to the server and try again.',
    },
    'profile': {'ar': 'الملف الشخصي', 'en': 'Profile'},
    // The app's tour of its buttons (widgets/ui/app_tour.dart).
    'app_tour_title': {'ar': 'دليل الاستخدام', 'en': 'How to use the app'},
    'app_tour_menu': {'ar': 'دليل الاستخدام', 'en': 'How to use the app'},
    'app_tour_count': {'ar': '%n من %t', 'en': '%n of %t'},
    'app_tour_skip': {'ar': 'تخطي', 'en': 'Skip'},
    'app_tour_back': {'ar': 'السابق', 'en': 'Back'},
    'app_tour_next': {'ar': 'التالي', 'en': 'Next'},
    'app_tour_done': {'ar': 'تمام', 'en': 'Got it'},
    'logout': {'ar': 'تسجيل الخروج', 'en': 'Log out'},
    'send': {'ar': 'إرسال', 'en': 'Send'},
    'work_settings_section': {'ar': 'إعدادات العمل', 'en': 'Work settings'},
    'support_contact_title': {
      'ar': 'التواصل مع الدعم',
      'en': 'Contact support',
    },
    'contact_support': {'ar': 'التواصل مع الدعم', 'en': 'Contact support'},
    // «تواصل معنا»: Swifora's numbers and pages (the owner, 2026-12-24).
    'contact_us_title': {'ar': 'تواصل معنا', 'en': 'Contact us'},
    'contact_us_hint': {
      'ar': 'اكبس على الطريقة اللي بتناسبك.',
      'en': 'Tap the way that suits you.',
    },
    'contact_us_empty': {
      'ar': 'ما في طرق تواصل هلأ. راسلنا من محادثة الدعم.',
      'en': 'Nothing here right now. Write to us in the support chat.',
    },
    'contact_us_copied': {
      'ar': 'ما قدرنا نفتحه، فنسخناه إلك.',
      'en': 'We could not open it, so we copied it for you.',
    },
    'contact_us_whatsapp': {'ar': 'واتساب', 'en': 'WhatsApp'},
    'contact_us_phone': {'ar': 'اتصال', 'en': 'Call us'},
    'contact_us_facebook': {'ar': 'فيسبوك', 'en': 'Facebook'},
    'contact_us_instagram': {'ar': 'إنستغرام', 'en': 'Instagram'},
    'contact_us_tiktok': {'ar': 'تيك توك', 'en': 'TikTok'},
    'contact_us_threads': {'ar': 'ثريدز', 'en': 'Threads'},
    'contact_us_whatsappChannel': {
      'ar': 'قناة الواتساب',
      'en': 'WhatsApp channel',
    },
    'contact_us_email': {'ar': 'البريد الإلكتروني', 'en': 'Email'},
    'contact_us_website': {'ar': 'الموقع', 'en': 'Website'},
    'agree': {'ar': 'أوافق', 'en': 'Agree'},
    'decline': {'ar': 'أرفض', 'en': 'Decline'},

    // Legal dialogs (UX01-003). Dialog titles are ordinary UI and localized;
    // the bodies remain the approved Arabic-only legal documents and are
    // rendered explicitly RTL independent of the app locale.
    'legal_terms_title': {'ar': 'شروط الخدمة', 'en': 'Terms of Service'},
    'legal_privacy_title': {'ar': 'سياسة الخصوصية', 'en': 'Privacy Policy'},
    'legal_consent_title': {'ar': 'غيّرنا الشروط', 'en': 'Our terms changed'},
    'legal_consent_note': {
      'ar':
          'اقرأ النص الجديد ووافق عليه عشان تقدر تكمّل بطلبات جديدة. الطلبات اللي ماشية هلأ ما بتوقف.',
      'en':
          'Read the new text and agree to it to go on with new orders. Orders already running are not affected.',
    },
    'legal_consent_later': {'ar': 'مش هلأ', 'en': 'Not now'},
    'legal_consent_line': {
      'ar': 'وافق على الشروط الجديدة عشان ترجع للطلبات الجديدة. اضغط هون.',
      'en': 'Agree to the new terms to get back to new orders. Tap here.',
    },
    'legal_consent_failed': {
      'ar': 'ما انحفظت موافقتك. تأكد من الإنترنت وجرّب كمان مرة.',
      'en':
          'Your agreement was not saved. Check your connection and try again.',
    },
    'reject_terms_title': {'ar': 'الشروط مطلوبة', 'en': 'Agreement Required'},
    'reject_terms_body': {
      'ar':
          'الموافقة على شروط الخدمة وسياسة الخصوصية هي جزء أساسي من استخدام هذا التطبيق. لا يمكنك إنشاء حساب دون الموافقة عليهما.',
      'en':
          'Agreeing to the Terms of Service and Privacy Policy is a required part of using this app. You cannot create an account without agreeing to them.',
    },
    'ok': {'ar': 'حسناً', 'en': 'OK'},
    'email_verify_title': {
      'ar': 'أكّد بريدك الإلكتروني',
      'en': 'Confirm your email',
    },
    'email_verify_body': {
      'ar':
          'أرسلنا رابط تأكيد إلى {email}. افتح بريدك واضغط الرابط. حتى ذلك يمكنك تصفّح التطبيق فقط، دون طلبات أو إجراءات. إن لم تجد الرسالة فابحث في مجلد الرسائل غير المرغوب فيها.',
      'en':
          'We sent a confirmation link to {email}. Open your email and tap the link. Until then you can only browse the app, with no orders or actions. If you cannot find it, look in your spam folder.',
    },
    'email_verify_resend': {
      'ar': 'أعد إرسال رسالة التأكيد',
      'en': 'Resend the email',
    },
    'email_verify_resend_wait': {
      'ar': 'أعد الإرسال بعد {seconds} ث',
      'en': 'Resend in {seconds}s',
    },
    'email_verify_check': {'ar': 'أكّدت بريدي', 'en': 'I confirmed it'},
    'email_verify_sent': {
      'ar': 'أرسلنا رسالة تأكيد جديدة. الرابط السابق لم يعد يعمل.',
      'en': 'We sent a new email. The earlier link no longer works.',
    },
    'email_verify_done': {
      'ar': 'تم تأكيد بريدك. يمكنك الآن استخدام التطبيق كاملاً.',
      'en': 'Your email is confirmed. You can now use the whole app.',
    },
    'email_verify_not_yet': {
      'ar': 'لم يُؤكَّد بريدك بعد. افتح الرسالة واضغط الرابط الذي فيها.',
      'en': 'Your email is not confirmed yet. Open the email and tap its link.',
    },
    'email_confirm_old_body': {
      'ar':
          'لحماية حسابك، أكّد أن {email} بريدك: اضغط «أرسل رابط التأكيد» ثم افتح الرابط من بريدك. يمكنك استخدام التطبيق كالمعتاد.',
      'en':
          'To protect your account, confirm that {email} is yours: tap "Send the link", then open it from your email. You can use the app as usual.',
    },
    'email_confirm_old_deadline': {
      'ar': 'من {date} يصبح التطبيق للتصفّح فقط حتى تؤكّد بريدك.',
      'en': 'From {date} the app is for browsing only until you confirm.',
    },
    'email_confirm_old_send': {
      'ar': 'أرسل رابط التأكيد',
      'en': 'Send the link',
    },
    'email_confirm_old_later': {'ar': 'لاحقاً', 'en': 'Later'},
    'email_confirm_old_done': {
      'ar': 'تم تأكيد بريدك. شكراً لك.',
      'en': 'Your email is confirmed. Thank you.',
    },
    'email_verify_signup_title': {
      'ar': 'افتح بريدك الإلكتروني',
      'en': 'Open your email',
    },
    'email_verify_signup_body': {
      'ar':
          'أرسلنا رابط تأكيد إلى {email}. افتح بريدك واضغط الرابط ليتأكّد أن البريد لك. صلاحية الرابط 24 ساعة.',
      'en':
          'We sent a confirmation link to {email}. Open your email and tap the link to confirm it is yours. The link works for 24 hours.',
    },
    'email_verify_signup_browse': {
      'ar': 'حتى تضغط الرابط يمكنك تصفّح التطبيق فقط، دون طلبات أو إجراءات.',
      'en':
          'Until you tap the link you can only browse the app, with no orders or actions.',
    },
    'support_signature': {
      'ar': '{name} · {title} دعم',
      'en': '{name} · Support ({title})',
    },
    'support_tick_sending': {'ar': 'جارٍ الإرسال', 'en': 'Sending'},
    'support_tick_sent': {'ar': 'وصلت', 'en': 'Delivered'},
    'support_tick_seen': {'ar': 'شافها الدعم', 'en': 'Seen by support'},
    'support_signature_staff': {
      'ar': '{name} · {title}',
      'en': '{name} · Support team',
    },
    // The red window (widgets/ui/important_alert.dart) and the review of a
    // new sign-up (the owner, 2026-12-16).
    'important_alert_ok': {'ar': 'موافق', 'en': 'OK'},
    'account_frozen_title': {
      'ar': 'تم تجميد حسابك',
      'en': 'Your account was frozen',
    },
    'account_frozen_default': {
      'ar': 'تم تجميد حسابك. للاستفسار تواصل مع فريق الدعم.',
      'en': 'Your account was frozen. For questions, contact support.',
    },
    'account_deleted_title': {
      'ar': 'تم حذف حسابك',
      'en': 'Your account was deleted',
    },
    'account_deleted_default': {
      'ar': 'تم حذف هذا الحساب. يرجى إنشاء حساب جديد.',
      'en': 'This account was deleted. Please create a new account.',
    },
    'signup_rejected_title': {
      'ar': 'لم تتم الموافقة على طلبك',
      'en': 'Your request was not approved',
    },
    'signup_review_title': {
      'ar': 'تم استلام طلبك، وسيتم مراجعته',
      'en': 'We received your request; it will be reviewed',
    },
    'signup_review_time': {
      'ar': 'المراجعة تأخذ من ساعة إلى 24 ساعة.',
      'en': 'The review takes from one hour up to 24 hours.',
    },
    'signup_review_contact_phone': {
      'ar':
          'سنخبرك بالنتيجة على رقمك {phone}، وعلى بريدك الإلكتروني إن أدخلته.',
      'en':
          'We will tell you the result on your number {phone}, and by email if you entered one.',
    },
    'signup_review_contact': {
      'ar':
          'سنخبرك بالنتيجة على الرقم الذي أدخلته، وعلى بريدك الإلكتروني إن أدخلته.',
      'en':
          'We will tell you the result on the number you entered, and by email if you entered one.',
    },
    'signup_review_ok': {'ar': 'فهمت', 'en': 'Got it'},
    'account_under_review': {
      'ar': 'حسابك قيد المراجعة',
      'en': 'Your account is under review',
    },
    'signup_answer_notification': {
      'ar':
          'رح يوصلك إشعار على جوالك أول ما نوافق على طلبك، فخلّي الإشعارات مفعّلة.',
      'en':
          'You will get a notification on your phone as soon as we accept your request, so keep notifications on.',
    },
    'invalid_credentials': {
      'ar': 'البريد الإلكتروني أو كلمة المرور أو نوع الحساب غير صحيح',
      'en': 'Wrong email, password or account type',
    },

    // UX-03 shared UI foundation.
    'logout_confirm_title': {'ar': 'تسجيل الخروج؟', 'en': 'Log out?'},
    'logout_confirm_message': {
      'ar': 'ستحتاج إلى تسجيل الدخول مجدداً لاستخدام التطبيق.',
      'en': 'You will need to sign in again to use the app.',
    },
    'unread_notifications': {
      'ar': '%d إشعارات غير مقروءة',
      'en': '%d unread notifications',
    },
    'unread': {'ar': 'غير مقروء', 'en': 'Unread'},
    'pinned': {'ar': 'مثبت', 'en': 'Pinned'},
    'send_message': {'ar': 'إرسال الرسالة', 'en': 'Send message'},
    'message_failed_retry': {
      'ar': 'لم تُرسل — اضغط لإعادة المحاولة',
      'en': 'Not sent — tap to try again',
    },
    'add_phone': {'ar': 'إضافة رقم هاتف', 'en': 'Add phone number'},
    'edit_phone': {'ar': 'تعديل رقم الهاتف', 'en': 'Change phone number'},
    'new_phone_number': {'ar': 'الرقم الجديد', 'en': 'New number'},
    'phone_updated': {
      'ar': 'تم تحديث رقم الهاتف',
      'en': 'Phone number updated',
    },
    'phone_update_failed': {
      'ar': 'تعذر حفظ رقم الهاتف',
      'en': 'Could not save the phone number',
    },
    'delete': {'ar': 'حذف', 'en': 'Delete'},

    // Governorate-level work mode.
    'governorate_scope_customer_title': {
      'ar': 'إرسال الطلبات على مستوى المحافظة',
      'en': 'Send orders across the governorate',
    },
    'governorate_scope_customer_subtitle': {
      'ar':
          'عند التفعيل تصل طلباتك الجديدة إلى السائقين في كل قرى ومدن محافظة %s الذين فعّلوا هذا الخيار.',
      'en':
          'When enabled, your new orders can reach drivers across %s governorate who enabled this option.',
    },
    // Suggestions and feedback about the app.
    'feedback_title': {
      'ar': 'اقتراحات وملاحظات',
      'en': 'Suggestions and feedback',
    },
    'feedback_intro': {
      'ar':
          'نحب أن نسمع منك: اقترح ميزة، أو فكرة لتحسين التطبيق، أو أي ملاحظة على تجربتك. يقرأ فريق سويفورا كل رسالة.',
      'en':
          'We would love to hear from you: suggest a feature, an idea to improve the app, or any remark about your experience. The Swifora team reads every message.',
    },
    'feedback_category_label': {'ar': 'نوع الرسالة', 'en': 'Type'},
    'feedback_category_suggestion': {'ar': 'اقتراح', 'en': 'Suggestion'},
    'feedback_category_improvement': {'ar': 'تحسين', 'en': 'Improvement'},
    'feedback_category_feedback': {'ar': 'ملاحظة', 'en': 'Feedback'},
    'feedback_message_label': {'ar': 'رسالتك', 'en': 'Your message'},
    'feedback_message_hint': {
      'ar': 'اكتب اقتراحك أو ملاحظتك بالتفصيل…',
      'en': 'Write your suggestion or remark in detail…',
    },
    'feedback_message_required': {
      'ar': 'اكتب اقتراحك أو ملاحظتك (5 أحرف على الأقل).',
      'en': 'Write your suggestion or remark (at least 5 characters).',
    },
    'feedback_send': {'ar': 'إرسال', 'en': 'Send'},
    'feedback_sent': {
      'ar': 'شكراً لك! وصلت رسالتك إلى فريق سويفورا.',
      'en': 'Thank you! Your message reached the Swifora team.',
    },
    'feedback_failed': {
      'ar': 'تعذر إرسال الرسالة. حاول مرة أخرى.',
      'en': 'Could not send the message. Try again.',
    },
    // Driver: receive orders while in other governorates.
    'cross_gov_title': {
      'ar': 'استقبال الطلبات أثناء تواجدي في محافظات أخرى',
      'en': 'Receive orders while I am in other governorates',
    },
    'cross_gov_subtitle': {
      'ar':
          'تصلك طلبات زبائن محافظتك (%s) أثناء تواجدك في محافظات أخرى. يجمع التطبيق موقعك كل 10 دقائق حتى عندما يكون مغلقاً.',
      'en':
          'Get orders from customers of your governorate (%s) while you are in other governorates. The app collects your location every 10 minutes, even when it is closed.',
    },
    'cross_gov_consent_title': {
      'ar': 'السماح بجمع موقعك عبر GPS',
      'en': 'Allow collecting your location with GPS',
    },
    'cross_gov_consent_message': {
      'ar':
          'سيجمع التطبيق معلومات موقعك من خلال خدمة GPS كل 10 دقائق، حتى عندما يكون التطبيق مغلقاً أو غير مستخدم، وذلك لاستخدامها في استقبال الطلبات من زبائن محافظتك (%s) خلال تواجدك في محافظات أخرى.\n\nتشغيل GPS يزيد استهلاك بطارية جهازك، وبالسماح للتطبيق بتشغيله فأنت توافق على ذلك.\n\nفي الخطوة التالية اختر «السماح طوال الوقت» لموقع الجهاز.',
      'en':
          'The app will collect your location with GPS every 10 minutes, even when the app is closed or not in use, to use it for receiving orders from customers of your governorate (%s) while you are in other governorates.\n\nUsing the GPS increases your device battery use. By allowing the app to use it, you agree to this.\n\nIn the next step, choose "Allow all the time" for the device location.',
    },
    'cross_gov_consent_message_ios': {
      'ar':
          'سيجمع التطبيق معلومات موقعك من خلال خدمة GPS كل 10 دقائق، حتى عندما يكون التطبيق مغلقاً أو غير مستخدم، وذلك لاستخدامها في استقبال الطلبات من زبائن محافظتك (%s) خلال تواجدك في محافظات أخرى.\n\nتشغيل GPS يزيد استهلاك بطارية جهازك، وبالسماح للتطبيق بتشغيله فأنت توافق على ذلك.\n\nعلى الآيفون يُختار «دائماً» من الإعدادات: افتح الإعدادات ثم «الموقع» واختر «دائماً»، ثم ارجع وفعّل الخيار.',
      'en':
          'The app will collect your location with GPS every 10 minutes, even when the app is closed or not in use, to use it for receiving orders from customers of your governorate (%s) while you are in other governorates.\n\nUsing the GPS increases your device battery use. By allowing the app to use it, you agree to this.\n\nOn iPhone "Always" is chosen in Settings: open Settings, then "Location", choose "Always", then come back and turn the option on.',
    },
    'cross_gov_consent_allow': {
      'ar': 'أوافق وأسمح بتشغيل GPS',
      'en': 'I agree, allow GPS',
    },
    'cross_gov_disable_title': {
      'ar': 'تعطيل استقبال الطلبات في المحافظات الأخرى؟',
      'en': 'Stop orders in other governorates?',
    },
    'cross_gov_disable_message': {
      'ar':
          'بتعطيل هذا الخيار لن تستقبل طلبات من زبائن محافظتك (%s) أثناء تواجدك في محافظات أخرى، وسيتوقف التطبيق عن جمع موقعك لهذا الغرض.',
      'en':
          'If you turn this off, you will not receive orders from customers of your governorate (%s) while you are in other governorates, and the app stops collecting your location for this.',
    },
    'cross_gov_disable_confirm': {'ar': 'تعطيل', 'en': 'Turn off'},
    'cross_gov_foreground_only': {
      'ar':
          'لتعمل هذه الميزة والتطبيق مغلق يجب السماح بالموقع «طوال الوقت». اختر ذلك من الإعدادات ثم فعّل الخيار.',
      'en':
          'For this to work while the app is closed, location must be allowed "all the time". Choose it in the settings, then turn the option on.',
    },
    'cross_gov_foreground_only_ios': {
      'ar':
          'لتعمل هذه الميزة والتطبيق مغلق اختر للموقع «دائماً»: افتح الإعدادات ثم «الموقع» واختر «دائماً»، ثم فعّل الخيار.',
      'en':
          'For this to work while the app is closed, choose "Always" for location: open Settings, then "Location", choose "Always", then turn the option on.',
    },
    'cross_gov_enabled': {
      'ar': 'ستصلك الطلبات أثناء تواجدك في محافظات أخرى.',
      'en': 'You will get orders while you are in other governorates.',
    },
    'cross_gov_disabled': {
      'ar': 'لن تصلك طلبات أثناء تواجدك خارج محافظتك.',
      'en': 'You will not get orders while outside your governorate.',
    },
    'cross_gov_failed': {
      'ar': 'تعذر حفظ الإعداد. حاول مرة أخرى.',
      'en': 'Could not save the setting. Try again.',
    },
    // The team forbids it for this driver (the owner, 2026-12-24).
    'cross_gov_forbidden': {
      'ar': 'ممنوع عنك من فريق سويفورا. طلبات منطقتك بتضل توصلك عادي.',
      'en':
          'Not allowed for you by the Swifora team. Orders in your area still reach you.',
    },
    'cross_gov_forbidden_reason': {
      'ar': 'السبب: {reason}',
      'en': 'Reason: {reason}',
    },
    'cross_gov_saving': {'ar': 'جارٍ الحفظ…', 'en': 'Saving…'},
    'cross_gov_permission_denied': {
      'ar': 'لم يُسمح للتطبيق باستخدام الموقع، فلن يُفعَّل الخيار.',
      'en':
          'The app was not allowed to use your location, so the option stays off.',
    },
    'cross_gov_service_disabled': {
      'ar': 'خدمة الموقع (GPS) مطفأة في جهازك. شغّلها ثم فعّل الخيار.',
      'en':
          'Location (GPS) is off on your device. Turn it on, then enable the option.',
    },
    'open_settings': {'ar': 'فتح الإعدادات', 'en': 'Open settings'},
    // Customer home: drivers of the customer's governorate elsewhere.
    'away_drivers_title': {
      'ar': 'سائقو محافظتك',
      'en': 'Drivers of your governorate',
    },
    'away_drivers_total': {
      'ar': '%d سائق مسجّل في محافظة %s',
      'en': '%d drivers registered in %s',
    },
    'away_drivers_now_elsewhere': {
      'ar': 'المتواجدون حالياً في محافظات أخرى:',
      'en': 'In other governorates right now:',
    },
    'away_drivers_row': {'ar': '%d سائق', 'en': '%d drivers'},
    'away_drivers_hint': {
      'ar': 'يمكنك طلب توصيل من إحدى هذه المحافظات عند إنشاء طلب جديد.',
      'en':
          'You can order a delivery from one of these governorates when you create an order.',
    },
    // Create order: from another governorate.
    'pickup_other_gov_title': {
      'ar': 'الطلب من محافظة أخرى',
      'en': 'Order from another governorate',
    },
    'pickup_other_gov_subtitle': {
      'ar':
          'يُرسَل طلبك فقط لسائقي محافظتك المتواجدين الآن في المحافظة التي تختارها.',
      'en':
          'Your order goes only to drivers of your governorate who are in the governorate you choose right now.',
    },
    'pickup_governorate_label': {
      'ar': 'محافظة الاستلام',
      'en': 'Pickup governorate',
    },
    'pickup_governorate_required': {
      'ar': 'اختر محافظة الاستلام.',
      'en': 'Choose the pickup governorate.',
    },
    'pickup_governorate_option': {
      'ar': '%s (%d سائق)',
      'en': '%s (%d drivers)',
    },
    'governorate_scope_provider_title': {
      'ar': 'استقبال الطلبات من كل المحافظة',
      'en': 'Receive orders from the whole governorate',
    },
    'governorate_scope_provider_subtitle': {
      'ar':
          'عند التفعيل تستقبل الطلبات من كل قرى ومدن محافظة %s. عند الإيقاف تستقبل طلبات منطقتك فقط.',
      'en':
          'When on, you receive orders from every city and village in %s governorate. When off, only orders from your own area.',
    },
    'governorate_scope_enabled': {
      'ar': 'تم تفعيل العمل على مستوى المحافظة.',
      'en': 'Governorate-level mode enabled.',
    },
    'governorate_scope_disabled': {
      'ar': 'تم إيقاف العمل على مستوى المحافظة.',
      'en': 'Governorate-level mode disabled.',
    },
    'governorate_scope_update_failed': {
      'ar': 'تعذر تحديث إعداد مستوى المحافظة. حاول مرة أخرى.',
      'en': 'Could not update the governorate-level setting. Try again.',
    },
    'governorate_scope_loading': {'ar': 'جاري الحفظ...', 'en': 'Saving...'},
    'your_governorate': {'ar': 'محافظتك', 'en': 'your governorate'},
    'governorate_outside_area_title': {
      'ar': 'تحذير: هذا الطلب خارج منطقتك',
      'en': 'Warning: this order is outside your area',
    },
    'governorate_outside_area_message': {
      'ar':
          'الطلب من %s داخل محافظة %s، بينما منطقتك المسجلة هي %s. يمكنك المتابعة إذا كنت مستعداً للعمل خارج قريتك.',
      'en':
          'The order is from %s in %s governorate, while your registered area is %s. Continue only if you are willing to work outside your village.',
    },
    'governorate_outside_area_note': {
      'ar':
          'يظهر لك هذا الطلب لأنك فعّلت خيار العمل على مستوى المحافظة، وصاحب الطلب فعّله أيضاً.',
      'en':
          'You see this order because you enabled governorate-level mode and the customer enabled it too.',
    },
    'governorate_outside_area_confirm': {
      'ar': 'متابعة تقديم العرض',
      'en': 'Continue to offer',
    },
    'governorate_warning_wait': {
      'ar': 'يمكنك المتابعة بعد %d ثوانٍ.',
      'en': 'You can continue in %d seconds.',
    },
    'provider_outside_area_badge': {
      'ar': 'خارج منطقتك',
      'en': 'Outside your area',
    },
    'provider_outside_area_card': {
      'ar': 'هذا العرض من سائق خارج منطقتك: %s — محافظة %s.',
      'en':
          'This offer is from a driver outside your area: %s in %s governorate.',
    },
    'provider_outside_area_title': {
      'ar': 'السائق من خارج منطقتك',
      'en': 'Driver outside your area',
    },
    'provider_outside_area_message': {
      'ar':
          'هذا السائق من %s — محافظة %s، بينما طلبك في %s. هل تريد قبول عرضه؟',
      'en':
          'This driver is from %s in %s governorate, while your order is in %s. Accept this offer?',
    },
    'provider_outside_area_confirm': {'ar': 'قبول العرض', 'en': 'Accept offer'},
    // The order insurance (services/insurance_service.dart).
    'insurance_wallet_title': {'ar': 'محفظة التأمين', 'en': 'Insurance wallet'},
    'demo_bar_title': {'ar': 'حساب عرض', 'en': 'Demo account'},
    'demo_bar_customer': {'ar': 'زبون', 'en': 'Customer'},
    'demo_bar_driver': {'ar': 'سائق', 'en': 'Driver'},
    'demo_bar_store': {'ar': 'متجر', 'en': 'Store'},
    'insurance_wallet_home_partner': {
      'ar': 'اللي جمعته للمنصة واللي رجعلك',
      'en': 'What you collected for the platform, and got back',
    },
    'insurance_load_failed': {
      'ar': 'تعذّر تحميل المحفظة. اسحب للتحديث.',
      'en': 'Couldn’t load the wallet. Pull to refresh.',
    },
    'insurance_off_note': {
      'ar': 'التأمين غير مفعّل حالياً: لا يُضاف شيء على الأسعار.',
      'en': 'The insurance is off for now: nothing is added to prices.',
    },
    // An account the owner left out of the insurance.
    'insurance_exempt_note': {
      'ar':
          'حسابك بلا تأمين: ما بينزاد إشي على أسعار طلباتك الجديدة. الرصيد أو الدين القديم بيضل زي ما هو.',
      'en':
          'Your account has no insurance: nothing is added to the prices of your new orders. An earlier credit or debt stays as it is.',
    },
    'insurance_exempt_order': {
      'ar': 'هالطلب بلا تأمين: إذا الزبون رفض يستلم، ما في تعويض من التأمين.',
      'en':
          'This order has no insurance: if the customer refuses it, there is no compensation from the insurance.',
    },
    'insurance_about_customer': {
      'ar':
          'يُضاف %s ₪ تأمين على كل سعر تقبله. بعد استلام طلبك يصير رصيداً لك. إذا طلبت ولم تستلم بلا سبب، يقرّر فريق سويفورا تعويض السائق أو المتجر منه، والباقي يُدفع مع طلباتك القادمة. الرصيد يبقى ما دام حسابك فعّالاً، ويُعاد لك عند حذف الحساب.',
      'en':
          '%s ₪ of insurance is added to every price you accept. Once your order is delivered it becomes your credit. If you order and don’t take it without a reason, the Swifora team may pay the driver or store from it, and the rest is paid with your next orders. The credit stays while your account is active and is paid back when it is deleted.',
    },
    'insurance_about_partner': {
      'ar':
          'على كل سعر يقبله الزبون يُضاف %s ₪ تأمين تقبضه للمنصة. إذا لم يستلم الزبون طلبه، يقرّر الفريق تعويضك، ويُخصم التعويض مما عليك للمنصة.',
      'en':
          '%s ₪ of insurance is added to every price the customer accepts; you collect it for the platform. If a customer doesn’t take their order, the team decides your compensation, taken off what you owe the platform.',
    },
    'insurance_credit': {'ar': 'رصيد لك', 'en': 'Your credit'},
    'insurance_debt': {'ar': 'دين عليك', 'en': 'You owe'},
    'insurance_pending': {'ar': 'بانتظار التسليم', 'en': 'Awaiting delivery'},
    'insurance_collected': {
      'ar': 'قبضته للمنصة',
      'en': 'Collected for the platform',
    },
    'insurance_compensation': {'ar': 'وصلك تعويضاً', 'en': 'Paid back to you'},
    'insurance_charged': {
      'ar': 'سُجّل عليك لزبائن',
      'en': 'Charged for customers',
    },
    'insurance_line_pending': {
      'ar': 'بانتظار التسليم',
      'en': 'awaiting delivery',
    },
    'insurance_line_voided': {'ar': 'أُلغي', 'en': 'cancelled'},
    'insurance_debts_title': {
      'ar': 'طلبات لم تستلمها',
      'en': 'Orders you didn’t take',
    },
    'insurance_debt_left': {'ar': 'باقي %s ₪', 'en': '%s ₪ left'},
    'insurance_lines_title': {'ar': 'الحركات', 'en': 'History'},
    'insurance_no_lines': {'ar': 'لا توجد حركات بعد.', 'en': 'Nothing yet.'},
    'insurance_offer_breakdown': {
      'ar': '%s ₪ سعر السائق + %s ₪ تأمين',
      'en': 'Driver %s ₪ + insurance %s ₪',
    },
    'insurance_accept_price': {
      'ar': '%s ₪ (%s ₪ للسائق + %s ₪ تأمين يصير رصيداً لك بعد الاستلام)',
      'en':
          '%s ₪ (%s ₪ for the driver + %s ₪ insurance, your credit after delivery)',
    },
    'insurance_debt_title': {
      'ar': 'عليك مبلغ تأمين',
      'en': 'You owe an insurance amount',
    },
    'insurance_debt_message': {
      'ar': 'عليك %s ₪ بسبب طلبات لم تستلمها:',
      'en': 'You owe %s ₪ for orders you didn’t take:',
    },
    'insurance_debt_how': {
      'ar':
          'لتقديم طلب، وافق على دفع جزء منه مع هذا الطلب (2.00 ₪ على الأقل). تدفعه للسائق مع سعر الطلب، ويصل لمن تضرّر.',
      'en':
          'To order, agree to pay a part of it with this order (at least 2.00 ₪). You pay it to the driver with the order price, and it goes to whoever was harmed.',
    },
    'insurance_debt_amount': {
      'ar': 'المبلغ الذي تدفعه مع هذا الطلب (%s ₪ على الأقل)',
      'en': 'Amount you pay with this order (at least %s ₪)',
    },
    'insurance_debt_amount_error': {
      'ar': 'اكتب مبلغاً من %s إلى %s ₪.',
      'en': 'Enter an amount from %s to %s ₪.',
    },
    'insurance_debt_agree': {
      'ar': 'أوافق، أكمل الطلب',
      'en': 'I agree, continue',
    },
    'insurance_order_debt_title': {
      'ar': 'دين تأمين سابق عليك',
      'en': 'Your earlier insurance debt',
    },
    'insurance_order_debt_note': {
      'ar': 'وافقت تدفعه لما طلبت. بتدفعه للسائق مع التوصيل.',
      'en':
          'You agreed to pay it when ordering. Pay it to the driver on delivery.',
    },
    'insurance_goods_breakdown': {
      'ar': '%s ₪ ثمن البضاعة + %s ₪ تأمين',
      'en': '%s ₪ goods + %s ₪ insurance',
    },
    'insurance_store_note': {
      'ar':
          'يدفع الزبون %s ₪: منها %s ₪ تأمين يدفعه لك السائق وتدفعه للمنصة مع عمولتها.',
      'en':
          'The customer pays %s ₪: %s ₪ of it is insurance the driver pays you and you pay the platform with its commission.',
    },
    'customer_pay_total': {
      'ar': 'المجموع اللي بتدفعه للسائق: %s',
      'en': 'In all, you pay the driver %s',
    },
    'customer_pay_delivery': {'ar': 'التوصيل', 'en': 'Delivery'},
    'customer_pay_goods': {'ar': 'البضاعة', 'en': 'Goods'},
    'customer_pay_debt': {
      'ar': 'دين تأمين سابق وافقت تدفعه',
      'en': 'Earlier insurance debt you agreed to pay',
    },
    'customer_pay_breakdown': {
      'ar': '%s ₪ + %s ₪ تأمين',
      'en': '%s ₪ + %s ₪ insurance',
    },
    'customer_pay_credit_note': {
      'ar': 'التأمين (%s ₪) بيرجع رصيد إلك بمحفظة التأمين بعد ما تستلم.',
      'en':
          'The insurance (%s ₪) becomes credit in your insurance wallet after delivery.',
    },
    'insurance_collect_total': {
      'ar': 'اقبض من الزبون %s',
      'en': 'Collect %s from the customer',
    },
    'insurance_collect_yours': {'ar': 'لك', 'en': 'Yours'},
    'insurance_collect_store': {'ar': 'للمتجر', 'en': 'For the store'},
    'insurance_collect_platform': {'ar': 'للمنصة', 'en': 'For the platform'},
    'insurance_collect_platform_detail': {
      'ar': '%s (تأمين %s ₪ + دين سابق على الزبون %s ₪)',
      'en': '%s (insurance %s ₪ + the customer’s earlier debt %s ₪)',
    },
    // The official store (owner 2026-12-15): «قائمتي», «صنف جديد», an
    // order from the list (confirm with a discount, edit), this month.
    'store_catalog_title': {'ar': 'قائمتي', 'en': 'My menu'},
    // A store ordering a driver for itself (the owner, 2026-12-17).
    'store_direct_order_row': {'ar': 'اطلب سائق', 'en': 'Request a driver'},
    'store_direct_order_title': {'ar': 'اطلب سائق', 'en': 'Request a driver'},
    'store_direct_order_row_body': {
      'ar': 'جيب أغراض لمتجرك أو ابعث إشي مع سائق',
      'en': 'Get things for your store, or send something with a driver',
    },
    // Stopped for this store by the team (the owner, 2026-12-24).
    'store_direct_order_blocked_row': {
      'ar': 'موقوف لمتجرك من فريق سويفورا',
      'en': 'Stopped for your store by the Swifora team',
    },
    'store_direct_order_blocked': {
      'ar':
          'طلب السائق مباشرة موقوف لمتجرك. السبب: {reason}. طلبات زبائنك وتوصيلها شغّالة عادي. للاستفسار تواصل مع الدعم.',
      'en':
          'Requesting a driver is stopped for your store. Reason: {reason}. Your customers\' orders and their delivery go on as usual. Contact support to ask about it.',
    },
    'store_direct_order_note': {
      'ar':
          'موقع التوصيل معبّى بموقع متجرك «{name}». غيّره إذا بدّك السائق يوصّل لمكان ثاني.',
      'en':
          'The delivery place is your store "{name}". Change it to have the driver deliver somewhere else.',
    },
    'store_direct_order_address': {
      'ar': 'متجر {name} - {area}',
      'en': '{name} store - {area}',
    },
    'store_orders_section_customers': {
      'ar': 'طلبات الزبائن',
      'en': 'Customers\' orders',
    },
    'store_orders_section_drivers': {
      'ar': 'طلباتي من السائقين',
      'en': 'My driver orders',
    },
    'store_direct_orders_empty': {
      'ar': 'لما تطلب سائق، بيطلع طلبك هون ومعه عروض السائقين.',
      'en':
          'When you request a driver, your order and the drivers\' offers show here.',
    },
    'order_from_store_badge': {'ar': 'متجر', 'en': 'Store'},
    // «قائمتي», layout «أ» (the owner, 2026-12-17).
    'store_catalog_hint': {
      'ar':
          'المس الصنف لتعديله، والنقاط الثلاث لحالته (متوفر، نفد، مخفي) والعرض والنقل والحذف.',
      'en':
          'Tap an item to edit it, and the three dots for its status, offer, move or delete.',
    },
    'store_catalog_close': {'ar': 'إغلاق', 'en': 'Close'},
    'store_catalog_pictures': {'ar': 'صور صفحتك', 'en': 'Your page pictures'},
    'store_catalog_pictures_body': {
      'ar': 'الخلفية والصورة الشخصية',
      'en': 'Cover and profile photo',
    },
    'store_catalog_pictures_change': {'ar': 'تغيير', 'en': 'Change'},
    'store_catalog_items_label': {'ar': 'أصناف', 'en': 'Items'},
    'store_catalog_sections_label': {'ar': 'أقسام', 'en': 'Sections'},
    'store_catalog_add_item_short': {'ar': 'صنف', 'en': 'Item'},
    'store_catalog_item_actions': {'ar': 'خيارات الصنف', 'en': 'Item options'},
    'store_catalog_edit_hint': {
      'ar': 'الاسم والسعر والصورة والإضافات',
      'en': 'Name, price, picture and options',
    },
    'store_catalog_move_item': {
      'ar': 'نقل لقسم آخر',
      'en': 'Move to another section',
    },
    'store_catalog_move_to': {'ar': 'انقله إلى', 'en': 'Move it to'},
    'store_catalog_delete_hint': {
      'ar': 'يُحذف من قائمتك نهائيًا',
      'en': 'Removed from your menu for good',
    },
    'store_catalog_delete_tip': {
      'ar': 'إذا بدك توقفه مؤقتًا، اختر «نفد» أو «مخفي» بدل الحذف.',
      'en': 'To stop it for a while, choose "Sold out" or "Hidden" instead.',
    },
    'store_catalog_status_title': {'ar': 'حالة الصنف', 'en': 'Item status'},
    // «شوف متجرك زي الزبون» (the owner, 2026-12-22).
    'store_mirror_open': {
      'ar': 'شوف متجرك زي الزبون',
      'en': 'See your store as customers do',
    },
    'store_mirror_open_body': {
      'ar': 'افتح صفحتك متل ما بتطلع عند الزبائن',
      'en': 'Your page exactly as customers see it',
    },
    'store_mirror_title': {
      'ar': 'متجري عند الزبون',
      'en': 'My store, as customers see it',
    },
    'store_mirror_band': {
      'ar': 'هيك بيشوفك الزبون',
      'en': 'This is what customers see',
    },
    'store_mirror_band_only': {'ar': 'للعرض بس', 'en': 'View only'},
    'store_mirror_unseen': {'ar': 'مش ظاهرين هون:', 'en': 'Not shown here:'},
    'store_mirror_hidden': {'ar': 'أصناف مخفية {n}', 'en': '{n} hidden items'},
    'store_mirror_review': {
      'ar': 'صور بالمراجعة {n}',
      'en': '{n} pictures in review',
    },
    'store_mirror_section_off': {
      'ar': 'قسم متجرك موقّف هلأ، فالزبائن ما بيلاقوا متجرك. احكي مع الدعم.',
      'en':
          'Your store\'s section is off now, so customers cannot find your store. Talk to support.',
    },
    'store_mirror_add_here': {
      'ar': 'هون الزبون بيشوف زر «أضف للسلة». المراية للعرض بس.',
      'en': 'Customers see «Add to cart» here. This is view only.',
    },
    // «قائمتي», the owner's approved look (2026-12-22).
    'store_catalog_status_available_short': {
      'ar': 'الزبائن بيطلبوه',
      'en': 'Customers order it',
    },
    'store_catalog_status_sold_out_short': {
      'ar': 'بيبيّن «نفد»',
      'en': 'Shows «sold out»',
    },
    'store_catalog_status_hidden_short': {
      'ar': 'ما بيبيّن أبداً',
      'en': 'Never shown',
    },
    'store_catalog_pictures_short': {'ar': 'الصور', 'en': 'Pictures'},
    'store_catalog_items_one': {'ar': 'صنف واحد', 'en': '1 item'},
    'store_catalog_items_two': {'ar': 'صنفين', 'en': '2 items'},
    'store_catalog_items_few': {'ar': '{n} أصناف', 'en': '{n} items'},
    'store_catalog_items_many': {'ar': '{n} صنف', 'en': '{n} items'},
    'store_catalog_sections_one': {'ar': 'قسم واحد', 'en': '1 section'},
    'store_catalog_sections_two': {'ar': 'قسمين', 'en': '2 sections'},
    'store_catalog_sections_few': {'ar': '{n} أقسام', 'en': '{n} sections'},
    'store_catalog_sections_many': {'ar': '{n} قسم', 'en': '{n} sections'},
    'store_catalog_needs': {'ar': 'بدها انتباهك', 'en': 'Needs a look'},
    'store_catalog_needs_all': {'ar': 'الكل', 'en': 'All'},
    'store_catalog_need_soldOut': {'ar': 'نفد', 'en': 'Sold out'},
    'store_catalog_need_soldOut_title': {
      'ar': 'أصناف نفدت',
      'en': 'Sold out items',
    },
    'store_catalog_need_soldOut_body': {
      'ar': 'الزبائن بيشوفوها «نفد» وما بيقدروا يطلبوها',
      'en': 'Customers see them as sold out and cannot order them',
    },
    'store_catalog_need_hidden': {'ar': 'مخفي', 'en': 'Hidden'},
    'store_catalog_need_hidden_title': {
      'ar': 'أصناف مخفية',
      'en': 'Hidden items',
    },
    'store_catalog_need_hidden_body': {
      'ar': 'الزبائن ما بيشوفوها أبداً',
      'en': 'Customers never see them',
    },
    'store_catalog_need_review': {
      'ar': 'صور بالمراجعة',
      'en': 'Pictures in review',
    },
    'store_catalog_need_review_title': {
      'ar': 'صور بانتظار المراجعة',
      'en': 'Pictures waiting for review',
    },
    'store_catalog_need_review_body': {
      'ar': 'فريق سويفورا بيراجعها، وبتبيّن للزبائن بعد ما تنقبل',
      'en': 'The Swifora team reviews them; customers see them once accepted',
    },
    'store_catalog_need_team': {'ar': 'ملاحظات الفريق', 'en': 'Team notes'},
    'store_catalog_need_team_title': {
      'ar': 'ملاحظات من فريق سويفورا',
      'en': 'Notes from the Swifora team',
    },
    'store_catalog_need_team_body': {
      'ar': 'صورة ما انقبلت أو صنف أخفاه الفريق، والسبب مكتوب تحت كل صنف',
      'en':
          'A picture not accepted or an item the team hid; the reason is under each',
    },
    'store_catalog_need_deals': {'ar': 'عروض شغّالة', 'en': 'Running offers'},
    'store_catalog_need_deals_title': {
      'ar': 'عروض شغّالة',
      'en': 'Running offers',
    },
    'store_catalog_need_deals_body': {
      'ar': 'الزبائن بيشوفوها بصفحة الخصومات وبصفحة متجرك',
      'en': 'Customers see them on the deals page and your store page',
    },
    'store_catalog_available_again': {
      'ar': 'رجّعه متوفر',
      'en': 'Back in stock',
    },
    'store_catalog_show_again': {'ar': 'أظهره', 'en': 'Show it'},
    'store_catalog_in_section': {'ar': 'بقسم: {name}', 'en': 'In: {name}'},
    'store_catalog_add_item_in': {
      'ar': 'أضف صنف لـ«{name}»',
      'en': 'Add an item to «{name}»',
    },
    'store_item_available_hint': {
      'ar': 'يظهر للزبائن ويقدرون يطلبونه',
      'en': 'Customers see it and can order it',
    },
    'store_item_sold_out_hint': {
      'ar': 'يظهر للزبائن بدون طلب، لحد ما ترجّعه',
      'en': 'Customers see it but cannot order it, until you bring it back',
    },
    'store_item_hidden_hint': {
      'ar': 'لا يظهر للزبائن أبدًا',
      'en': 'Customers do not see it',
    },
    'store_catalog_home_body': {
      'ar': 'الأصناف والأسعار والصور',
      'en': 'Items, prices and pictures',
    },
    'store_catalog_count': {'ar': '{n} صنف', 'en': '{n} items'},
    'store_catalog_new_item': {'ar': 'صنف جديد', 'en': 'New item'},
    'store_catalog_empty_title': {
      'ar': 'قائمتك فاضية',
      'en': 'Your menu is empty',
    },
    'store_catalog_empty_body': {
      'ar':
          'ابدأ بقسم (مثل «معجنات» أو «مشروبات»)، ثم أضف أصنافه بأسعارها. الزبون يطلب منها مباشرة، ويبقى الطلب بالكتابة متاحاً.',
      'en':
          'Start with a section (like "Pastries" or "Drinks"), then add its items with their prices. Customers order from it directly; ordering by writing stays available.',
    },
    'store_catalog_category_new': {'ar': 'قسم جديد', 'en': 'New section'},
    'store_catalog_category_add': {'ar': 'قسم', 'en': 'Section'},
    'store_catalog_category_name': {'ar': 'اسم القسم', 'en': 'Section name'},
    'store_catalog_category_rename': {
      'ar': 'تغيير اسم القسم',
      'en': 'Rename section',
    },
    'store_catalog_category_delete': {
      'ar': 'حذف القسم',
      'en': 'Delete section',
    },
    'store_catalog_category_delete_body': {
      'ar': 'سيُحذف قسم «{name}».',
      'en': 'The section "{name}" will be deleted.',
    },
    'store_catalog_category_not_empty': {
      'ar': 'انقل أصناف القسم أو احذفها أولاً.',
      'en': 'Move or delete the section\'s items first.',
    },
    'store_catalog_category_menu': {
      'ar': 'خيارات القسم',
      'en': 'Section options',
    },
    'store_catalog_category_empty': {
      'ar': 'لا أصناف في هذا القسم بعد.',
      'en': 'No items in this section yet.',
    },
    'store_catalog_unavailable': {
      'ar': 'نفد أو مخفي',
      'en': 'Sold out or hidden',
    },
    'store_catalog_unavailable_body': {
      'ar': 'ابحث عنها وأرجعها متوفرة',
      'en': 'Find them and make them available again',
    },
    'store_catalog_unavailable_none': {
      'ar': 'كل أصنافك متوفرة',
      'en': 'All your items are available',
    },
    'store_catalog_search_hint': {
      'ar': 'ابحث باسم الصنف',
      'en': 'Search by item name',
    },
    'store_catalog_search_none': {
      'ar': 'لا صنف بهذا الاسم',
      'en': 'No item with this name',
    },
    'store_catalog_back_available': {
      'ar': 'رجع «{name}» متوفراً',
      'en': '"{name}" is available again',
    },
    // The store's page like a Facebook page (the owner, 2026-12-16).
    'store_catalog_logo': {'ar': 'الصورة الشخصية', 'en': 'Profile photo'},
    'store_catalog_cover': {'ar': 'الخلفية', 'en': 'Cover photo'},
    'store_home_pictures_change': {
      'ar': 'تغيير الصورة الشخصية والخلفية',
      'en': 'Change the profile photo and cover',
    },
    'store_home_pictures_button': {
      'ar': 'تغيير الصور',
      'en': 'Change pictures',
    },
    'store_home_edit': {'ar': 'تعديل', 'en': 'Edit'},
    'store_home_ratings_link': {'ar': 'التقييمات', 'en': 'Ratings'},
    'store_home_pictures_pending': {
      'ar': 'صورك الجديدة بانتظار موافقة الإدارة، وبعدها يراها الزبائن.',
      'en':
          'Your new pictures wait for the team; customers see them once approved.',
    },
    'store_catalog_brand_title': {
      'ar': 'صفحتك كما يراها الزبون',
      'en': 'Your page as customers see it',
    },
    'store_catalog_brand_hint': {
      'ar':
          'الصورة الشخصية مربعة وتظهر دائرية، وتظهر وحدها في قائمة المتاجر. الخلفية عريضة وتظهر أعلى صفحتك. الصورة بمقاس آخر تُقصّ من الوسط. تظهر للزبائن بعد موافقة الإدارة.',
      'en':
          'The profile photo is square and shown round; it alone shows in the stores list. The cover is wide and tops your page. Another size is cut from the middle. Customers see them once the team approves them.',
    },
    'store_catalog_picture_add': {'ar': 'أضف صورة', 'en': 'Add a picture'},
    'store_catalog_picture_change': {
      'ar': 'تغيير الصورة',
      'en': 'Change picture',
    },
    'store_catalog_picture_camera': {'ar': 'الكاميرا', 'en': 'Camera'},
    'store_catalog_picture_gallery': {'ar': 'من الصور', 'en': 'From photos'},
    'store_catalog_picture_remove': {
      'ar': 'إزالة الصورة',
      'en': 'Remove picture',
    },
    'store_catalog_picture_pending': {
      'ar': 'الصورة بانتظار المراجعة',
      'en': 'Picture waiting for review',
    },
    'store_catalog_picture_rejected': {
      'ar': 'لم تُقبل الصورة: {reason}',
      'en': 'Picture not accepted: {reason}',
    },
    'store_catalog_picture_sent': {
      'ar': 'أُرسلت الصورة للمراجعة. تظهر للزبائن بعد قبولها.',
      'en': 'Picture sent for review. Customers see it once accepted.',
    },
    'store_catalog_admin_hidden': {
      'ar': 'أخفاه فريق سويفورا: {reason}',
      'en': 'Hidden by the Swifora team: {reason}',
    },
    'store_item_available': {'ar': 'متوفر', 'en': 'Available'},
    'store_item_sold_out': {'ar': 'نفد', 'en': 'Sold out'},
    'store_item_hidden': {'ar': 'مخفي', 'en': 'Hidden'},
    'store_item_edit': {'ar': 'تعديل الصنف', 'en': 'Edit item'},
    // «صنف جديد», the owner's choice «ب» (2026-12-22).
    'store_item_step_name_price': {
      'ar': 'الاسم والسعر',
      'en': 'Name and price',
    },
    'store_item_step_choices': {
      'ar': 'الزبون بيختار إشي؟',
      'en': 'Does the customer pick anything?',
    },
    'store_item_optional': {'ar': '(مش ضروري)', 'en': '(optional)'},
    'store_item_live_preview': {
      'ar': 'هيك بيشوفه الزبون',
      'en': 'How the customer sees it',
    },
    'store_item_live_name': {'ar': 'اسم الصنف', 'en': 'Item name'},
    'store_item_price_from': {'ar': 'من {price}', 'en': 'from {price}'},
    'store_item_kilo': {'ar': 'كيلو', 'en': 'kilo'},
    'store_item_name': {'ar': 'اسمه', 'en': 'Its name'},
    'store_item_name_required': {
      'ar': 'اكتب اسم الصنف',
      'en': 'Write the item\'s name',
    },
    'store_item_price': {'ar': 'السعر', 'en': 'Price'},
    'store_item_price_invalid': {
      'ar': 'اكتب سعراً أكبر من 0 وحتى 10000',
      'en': 'Write a price above 0, up to 10000',
    },
    'store_item_unit': {'ar': 'بتبيعه بـ', 'en': 'Sold by'},
    'store_item_unit_hint': {'ar': 'حبة، كيلو، علبة', 'en': 'piece, kilo, can'},
    // How it is sold (the owner, 2026-12-18): by the piece or by the kilo.
    'store_item_sell_by': {
      'ar': 'بالحبة ولا بالوزن؟',
      'en': 'By the piece or by weight?',
    },
    'store_item_by_piece': {'ar': 'بالحبة', 'en': 'By the piece'},
    'store_item_by_weight': {'ar': 'بالوزن (كيلو)', 'en': 'By weight (kilo)'},
    'store_item_price_kilo': {'ar': 'سعر الكيلو', 'en': 'Price per kilo'},
    'store_item_weight_note': {
      'ar': 'الزبون بيختار ربع، نص، كيلو أو أي وزن، والسعر بينحسب لحاله.',
      'en':
          'The customer picks a quarter, half, a kilo or any weight; the price is worked out.',
    },
    'store_menu_per_kilo': {'ar': 'للكيلو', 'en': 'per kilo'},
    'store_menu_kg': {'ar': 'كغ', 'en': 'kg'},
    'store_menu_how_much': {'ar': 'كم بدك؟', 'en': 'How much?'},
    // «بمبلغ» (the owner, 2026-12-19): «بدي بـ20» of an item sold by weight.
    'store_menu_by_amount': {'ar': 'بمبلغ', 'en': 'By amount'},
    'store_menu_amount_label': {
      'ar': 'بكم شيكل بدك؟',
      'en': 'How many shekels’ worth?',
    },
    'store_menu_amount_hint': {'ar': 'اكتب المبلغ', 'en': 'Type the amount'},
    'store_menu_amount_min': {
      'ar': 'المبلغ من {min} ₪ فما فوق.',
      'en': 'From {min} ₪ up.',
    },
    'store_menu_amount_max': {
      'ar': 'أكثر مبلغ لهالصنف {max} ₪.',
      'en': 'At most {max} ₪ for this item.',
    },
    'store_menu_amount_fix': {'ar': 'صحّح المبلغ', 'en': 'Fix the amount'},
    'store_menu_about_weight': {
      'ar': 'حوالي {weight}، والمتجر بيوزن على المبلغ.',
      'en': 'About {weight}; the store weighs it to the amount.',
    },
    'store_cart_less_amount': {'ar': '5.00 ₪ أقل', 'en': '5.00 ₪ less'},
    'store_cart_more_amount': {'ar': '5.00 ₪ أكثر', 'en': '5.00 ₪ more'},
    'store_cart_about_weight': {'ar': 'حوالي {weight}', 'en': 'About {weight}'},
    'store_cart_less_weight': {
      'ar': 'ربع كيلو أقل',
      'en': 'A quarter kilo less',
    },
    'store_cart_more_weight': {
      'ar': 'ربع كيلو أكثر',
      'en': 'A quarter kilo more',
    },
    'store_menu_add_one': {'ar': 'أضف {name}', 'en': 'Add {name}'},
    'store_menu_choose': {'ar': 'اختار', 'en': 'Choose'},
    'store_menu_remove_one': {
      'ar': 'شيل وحدة من {name}',
      'en': 'One less {name}',
    },
    'store_catalog_category_ideas': {
      'ar': 'أفكار لأقسام متجرك:',
      'en': 'Ideas for your sections:',
    },
    'store_item_category': {'ar': 'وين بدك تحطه؟', 'en': 'Which section?'},
    'store_item_description': {
      'ar': 'احكي عنه بجملة (مش ضروري)',
      'en': 'One sentence about it (optional)',
    },
    'store_item_save': {'ar': 'حفظ الصنف', 'en': 'Save item'},
    'store_item_saved': {'ar': 'حُفظ الصنف', 'en': 'Item saved'},
    'store_item_saved_picture': {
      'ar': 'حُفظ الصنف، والصورة بانتظار المراجعة',
      'en': 'Item saved; the picture waits for review',
    },
    // Up to 3 pictures an item (the owner, 2026-12-20).
    'store_item_pictures': {'ar': 'الصور', 'en': 'Pictures'},
    'store_item_pictures_max': {'ar': '(لحد {n})', 'en': '(up to {n})'},
    'store_item_pictures_main_hint': {
      'ar': 'الأولى هي اللي بتطلع بالقائمة',
      'en': 'The first one shows in the list',
    },
    'store_item_pictures_count': {
      'ar': '{n} من {max} · اضغط على صورة لتخليها الرئيسية',
      'en': '{n} of {max} · tap a picture to make it the main one',
    },
    'store_item_picture_main': {'ar': 'الرئيسية', 'en': 'Main'},
    'store_item_picture_waiting': {'ar': 'بالمراجعة', 'en': 'In review'},
    'store_item_picture_refused': {'ar': 'مرفوضة', 'en': 'Refused'},
    'store_item_picture_on_save': {
      'ar': 'تُرسل للمراجعة عند الحفظ',
      'en': 'Sent for review when you save',
    },
    'store_item_delete': {'ar': 'حذف الصنف', 'en': 'Delete item'},
    'store_item_delete_body': {
      'ar': 'سيُحذف «{name}» من قائمتك. الطلبات السابقة تبقى كما هي.',
      'en':
          '"{name}" will be deleted from your menu. Past orders stay as they are.',
    },
    'store_item_group_name': {
      'ar': 'شو بيختار الزبون؟',
      'en': 'What does the customer pick?',
    },
    'store_item_group_name_required': {
      'ar': 'اكتب السؤال في كل مجموعة',
      'en': 'Write the question in every group',
    },
    'store_item_group_remove': {'ar': 'حذف السؤال', 'en': 'Remove question'},
    'store_item_group_required': {'ar': 'إجباري', 'en': 'Required'},
    'store_item_group_max_less': {'ar': 'أقل', 'en': 'Fewer'},
    'store_item_group_max_more': {'ar': 'أكثر', 'en': 'More'},
    'store_item_group_needs_option': {
      'ar': 'أضف جوابًا واحدًا على الأقل في «{name}»',
      'en': 'Add at least one answer in "{name}"',
    },
    'store_item_option_name': {'ar': 'الاختيار', 'en': 'Choice'},
    'store_item_option_price': {'ar': 'بيزيد ع السعر', 'en': 'Adds'},
    'store_item_option_remove': {'ar': 'شيله', 'en': 'Remove'},
    'store_item_option_duplicate': {
      'ar': 'في «{name}» جوابان بنفس الاسم',
      'en': '"{name}" has two answers with the same name',
    },
    'store_item_option_price_invalid': {
      'ar': 'سعر «{name}» من 0 إلى 1000',
      'en': 'The price of "{name}" is 0 to 1000',
    },
    // The choices, in plain words with examples by what the store sells
    // (the owner, 2026-12-17).
    'store_item_example': {'ar': 'مثال: {x}', 'en': 'e.g. {x}'},
    'store_item_options_help_title': {
      'ar': 'شو هي الخيارات؟',
      'en': 'What are choices?',
    },
    'store_item_options_ready': {
      'ar': 'أضف سؤالًا جاهزًا:',
      'en': 'Add a ready question:',
    },
    'store_item_options_other': {'ar': 'إشي ثاني', 'en': 'Something else'},
    'store_item_group_optional_note': {
      'ar': 'الزبون مش مجبور يختار منه',
      'en': 'The customer does not have to choose',
    },
    'store_item_group_max_title': {
      'ar': 'الزبون بياخد:',
      'en': 'The customer takes:',
    },
    'store_item_group_max_one': {'ar': 'واحد بس', 'en': 'Just one'},
    'store_item_group_max_many': {
      'ar': 'كم واحد بدّه',
      'en': 'As many as they like',
    },
    'store_item_preview_title': {
      'ar': 'هيك يشوفها الزبون',
      'en': 'How the customer sees it',
    },
    'store_item_preview_example': {
      'ar': 'مثال: هيك يشوفها الزبون',
      'en': 'Example: how the customer sees it',
    },
    'store_item_preview_optional': {'ar': 'اختياري', 'en': 'Optional'},
    'store_item_preview_one': {'ar': 'اختر 1', 'en': 'Choose 1'},
    'store_item_preview_up_to': {'ar': 'حتى {n}', 'en': 'Up to {n}'},
    'store_item_preview_free': {'ar': 'بدون زيادة', 'en': 'No extra'},
    'store_item_add_option': {'ar': 'زيد واحد كمان', 'en': 'Add one more'},
    'store_cart_total': {'ar': 'المجموع', 'en': 'Total'},
    'store_cart_confirm': {'ar': 'تأكيد الطلب', 'en': 'Confirm order'},
    'store_cart_confirmed': {
      'ar': 'أُكّد الطلب. ابدأ بالتحضير.',
      'en': 'Order confirmed. Start preparing.',
    },
    'store_cart_edit': {'ar': 'تعديل الطلب', 'en': 'Edit order'},
    'store_cart_edited': {
      'ar': 'عُدّل الطلب ووصل الزبونَ إشعار.',
      'en': 'Order edited; the customer was told.',
    },
    'store_cart_discount_given': {
      'ar': 'خصمك للزبون: {amount} ₪',
      'en': 'Your discount: {amount} ₪',
    },
    'store_cart_edit_title': {'ar': 'تعديل الطلب', 'en': 'Edit the order'},
    'store_cart_edit_body': {
      'ar':
          'بعد ما تتفق مع الزبون بالمحادثة: غيّر الكمية، أو اجعلها 0 لإزالة الصنف، أو أضف من قائمتك.',
      'en':
          'After agreeing with the customer in the chat: change a quantity, set it to 0 to remove the item, or add from your menu.',
    },
    'store_cart_edit_add': {'ar': 'أضف من قائمتك', 'en': 'Add from your menu'},
    'store_cart_edit_above': {
      'ar':
          'المجموع صار أكثر مما أرسله الزبون: بعد التأكيد يوافق الزبون من جديد.',
      'en':
          'The total is now more than the customer sent: after you confirm, the customer agrees again.',
    },
    'store_cart_edit_send': {'ar': 'إرسال التعديل', 'en': 'Send the change'},
    'store_cart_edit_empty': {
      'ar': 'لا يبقى الطلب فارغاً',
      'en': 'The order cannot be empty',
    },
    'store_cart_less': {'ar': 'أقل', 'en': 'Fewer'},
    'store_cart_more': {'ar': 'أكثر', 'en': 'More'},
    'store_cart_status_pending_body': {
      'ar': 'وصل طلبك للمتجر، وسيؤكده بنفس الأسعار أو بخصم لك.',
      'en':
          'The store has your order and will confirm it at these prices or with a discount for you.',
    },
    'store_cart_discount_from_store': {
      'ar': 'المتجر عطاك خصم {amount} ₪',
      'en': 'The store gave you {amount} ₪ off',
    },
    'store_cart_items_gone': {
      'ar': 'بعض الأصناف ما عادت متوفرة، شلناها من سلتك.',
      'en':
          'Some items are no longer available; they were taken out of your cart.',
    },
    'store_menu_added': {
      'ar': 'انضاف «{name}» للسلة',
      'en': '«{name}» added to the cart',
    },
    'store_menu_view_cart': {'ar': 'عرض السلة', 'en': 'View cart'},
    'store_menu_not_listed': {
      'ar': 'بدك إشي مش بالقائمة؟',
      'en': 'Want something not on the list?',
    },
    'store_menu_write_order': {'ar': 'اكتب طلبك', 'en': 'Write your order'},
    'store_menu_from': {'ar': 'من {amount}', 'en': 'From {amount}'},
    'store_menu_in_cart': {'ar': '{n} بالسلة', 'en': '{n} in the cart'},
    'store_menu_note': {'ar': 'ملاحظة للمتجر', 'en': 'Note for the store'},
    'store_menu_note_hint': {
      'ar': 'مثلاً: بدون بصل',
      'en': 'For example: no onions',
    },
    'store_menu_add': {
      'ar': 'أضف للسلة • {amount}',
      'en': 'Add to cart • {amount}',
    },
    'store_menu_choose_first': {
      'ar': 'اختار المطلوب أولاً',
      'en': 'Make the required choices first',
    },
    // Above each question for the customer (the owner, 2026-12-18:
    // plain words).
    'store_menu_optional': {'ar': 'اختار واحد', 'en': 'Pick one'},
    'store_menu_optional_many': {'ar': 'اختار اللي بدك', 'en': 'Pick any'},
    'store_menu_optional_up_to': {
      'ar': 'اختار لحد {n}',
      'en': 'Pick up to {n}',
    },
    'store_cart_title': {'ar': 'سلتك', 'en': 'Your cart'},
    'store_cart_send': {
      'ar': 'أرسل الطلب للمتجر',
      'en': 'Send the order to the store',
    },
    'store_cart_remove': {'ar': 'شيل من السلة', 'en': 'Remove from cart'},
    // Favourite stores (the owner, 2026-12-18).
    'store_favorites_title': {
      'ar': 'متاجري المفضلة',
      'en': 'My favourite stores',
    },
    'store_favorite_add': {'ar': 'أضف للمفضلة', 'en': 'Add to favourites'},
    'store_favorite_remove': {
      'ar': 'شيل من المفضلة',
      'en': 'Remove from favourites',
    },
    'store_favorite_added': {
      'ar': 'انضاف لمتاجرك المفضلة',
      'en': 'Added to your favourite stores',
    },
    'store_favorite_removed': {
      'ar': 'انشال من متاجرك المفضلة',
      'en': 'Removed from your favourite stores',
    },
    'store_closed_short': {'ar': 'مسكّر', 'en': 'Closed'},
    // «صوّر التسليم» (the owner, 2026-12-18).
    'delivery_photo_take': {
      'ar': 'صوّر التسليم (اختياري)',
      'en': 'Photo of the delivery (optional)',
    },
    'delivery_photo_done': {
      'ar': 'انضافت صورة التسليم · صوّر غيرها',
      'en': 'Delivery photo added · take another',
    },
    'delivery_photo_sent': {
      'ar': 'انبعتت صورة التسليم للزبون',
      'en': 'The delivery photo was sent to the customer',
    },
    'delivery_photo_title': {'ar': 'صورة التسليم', 'en': 'Delivery photo'},
    // A new order rings (the owner, 2026-12-18).
    'new_order_ring_driver': {
      'ar': 'طلب جديد قريب منك',
      'en': 'A new order near you',
    },
    'new_order_ring_store': {
      'ar': 'طلب جديد لمتجرك',
      'en': 'A new order for your store',
    },
    'new_order_ring_open': {'ar': 'افتح الطلب', 'en': 'Open the order'},
    'new_order_ring_silence': {'ar': 'سكّت', 'en': 'Silence'},
    // Before the driver's app asks for the location (the owner, 2026-12-18).
    'driver_location_disclosure_title': {
      'ar': 'سويفورا بتستخدم موقعك أثناء التوصيل',
      'en': 'Swifora uses your location while you deliver',
    },
    'driver_location_disclosure_1': {
      'ar': 'بنعرف وين إنت عشان نبعتلك الطلبات القريبة منك.',
      'en': 'We use where you are to send you orders near you.',
    },
    'driver_location_disclosure_2': {
      'ar':
          'أثناء التوصيل بنشارك موقعك مع الزبون، حتى لو التطبيق مسكّر أو مش مستخدم.',
      'en':
          'During a delivery your location is shared with the customer, even when the app is closed or not in use.',
    },
    'driver_location_disclosure_3': {
      'ar':
          'لما تكون مش متاح ما بنتابع موقعك، وبتقدر توقفه من إعدادات التلفون.',
      'en':
          'When you are not available we do not follow your location; you can turn it off in your phone settings.',
    },
    'driver_location_disclosure_ok': {
      'ar': 'موافق، كمّل',
      'en': 'OK, continue',
    },
    'driver_location_disclosure_later': {'ar': 'مش هلأ', 'en': 'Not now'},
    // «مبيعاتي» (the owner, 2026-12-18).
    'store_sales_title': {'ar': 'مبيعاتي', 'en': 'My sales'},
    'store_sales_row_body': {
      'ar': 'اليوم، هالشهر والشهر الماضي',
      'en': 'Today, this month and last month',
    },
    'store_sales_today': {'ar': 'اليوم', 'en': 'Today'},
    'store_sales_month': {'ar': 'هالشهر', 'en': 'This month'},
    'store_sales_last_month': {'ar': 'الشهر الماضي', 'en': 'Last month'},
    'store_sales_orders': {'ar': 'طلبات', 'en': 'Orders'},
    'store_sales_amount': {'ar': 'مبيعات', 'en': 'Sales'},
    'store_sales_missed': {'ar': 'ما تمّت', 'en': 'Not completed'},
    'store_sales_top': {'ar': 'الأكثر طلباً', 'en': 'Ordered most'},
    'store_sales_top_none': {
      'ar': 'ما في أصناف من قائمتك بهالفترة',
      'en': 'No items from your list in this period',
    },
    'store_sales_note': {
      'ar': 'المبالغ هي ثمن البضاعة المتّفق عليه مع الزبون، بدون التوصيل.',
      'en':
          'Amounts are the goods prices agreed with customers, without delivery.',
    },
    // «وقت التحضير» (the owner, 2026-12-18).
    'store_prep_title': {'ar': 'وقت التحضير', 'en': 'Preparation time'},
    'store_prep_minutes': {'ar': '{n} د', 'en': '{n} min'},
    'store_prep_hour': {'ar': 'ساعة', 'en': '1 hour'},
    'store_prep_ready_by': {
      'ar': 'جاهز تقريباً الساعة {time} (خلال {n} د)',
      'en': 'Ready at about {time} (in {n} min)',
    },
    'store_prep_ready_now': {
      'ar': 'المفروض يكون جاهز هلأ',
      'en': 'It should be ready now',
    },
    'store_prep_typical': {
      'ar': 'التحضير عادة {from}–{to} د',
      'en': 'Usually ready in {from}–{to} min',
    },
    'store_prep_typical_hint': {
      'ar': 'من آخر طلبات المتجر',
      'en': 'From the store\'s recent orders',
    },
    // Taking an item out, emptying the cart (the owner, 2026-12-17).
    'store_cart_clear': {'ar': 'إفراغ السلة', 'en': 'Empty cart'},
    'store_cart_remove_title': {
      'ar': 'تشيل «{item}» من السلة؟',
      'en': 'Remove “{item}” from the cart?',
    },
    'store_cart_remove_body': {
      'ar': 'بينشال الصنف بكل كميته.',
      'en': 'The item is removed with all its quantity.',
    },
    'store_cart_clear_title': {
      'ar': 'تفرّغ السلة كلها؟',
      'en': 'Empty the whole cart?',
    },
    'store_cart_clear_body': {
      'ar': 'بتنشال كل الأصناف، وبترجع لصفحة المتجر. ما بيوصل المتجر إشي.',
      'en':
          'Every item is removed and you go back to the store. Nothing is sent to the store.',
    },
    'store_cart_remove_no_ask': {
      'ar': 'لا تسألني مرة ثانية',
      'en': 'Don’t ask me again',
    },
    'store_cart_remove_ok': {'ar': 'شيل', 'en': 'Remove'},
    'store_cart_clear_ok': {'ar': 'إفراغ', 'en': 'Empty'},
    'store_cart_note': {
      'ar': 'ملاحظة للمتجر (اختياري)',
      'en': 'Note for the store (optional)',
    },
    'store_cart_note_hint': {
      'ar': 'أي إشي بدك المتجر يعرفه',
      'en': 'Anything the store should know',
    },
    'store_cart_items': {'ar': 'الأصناف', 'en': 'Items'},
    'store_cart_insurance': {'ar': 'التأمين', 'en': 'Insurance'},
    'store_cart_delivery_note': {
      'ar': 'سعر التوصيل منفصل: بتختاره من عروض السائقين لما يجهز الطلب.',
      'en':
          'Delivery is separate: you choose it from the drivers\' offers when the order is ready.',
    },
    'store_discount_title': {
      'ar': 'هل تود خصم للزبون؟',
      'en': 'Give the customer a discount?',
    },
    'store_discount_total': {'ar': 'مجموع الطلب', 'en': 'Order total'},
    'store_discount_off': {'ar': 'خصم {amount} ₪', 'en': '{amount} ₪ off'},
    'store_discount_manual': {
      'ar': 'أو اكتب المبلغ',
      'en': 'Or write the amount',
    },
    'store_discount_manual_hint': {'ar': 'مثلاً 230', 'en': 'e.g. 230'},
    'store_discount_manual_invalid': {
      'ar': 'مبلغ أقل من المجموع وأكبر من 0',
      'en': 'An amount below the total and above 0',
    },
    'store_discount_choose': {'ar': 'اختر مبلغاً', 'en': 'Choose an amount'},
    'store_discount_confirm_at': {
      'ar': 'تأكيد بـ {amount}',
      'en': 'Confirm at {amount}',
    },
    'store_discount_none': {
      'ar': 'تأكيد بدون خصم • {amount}',
      'en': 'Confirm without discount • {amount}',
    },
    'store_discount_note': {
      'ar': 'العمولة على المبلغ بعد الخصم.',
      'en': 'The commission is on the amount after the discount.',
    },
    'store_month_title': {'ar': 'هذا الشهر', 'en': 'This month'},
    'store_month_figures': {
      'ar': '{n} طلب • {amount} ₪',
      'en': '{n} orders • {amount} ₪',
    },
    'store_month_top': {'ar': 'الأكثر طلباً', 'en': 'Ordered most'},
    'stale_note': {
      'ar': 'ما قدرنا نحدّث، وهذا آخر ما وصلنا. اضغط للمحاولة من جديد.',
      'en':
          'Couldn\'t refresh. This is the last update we have. Tap to try again.',
    },
    'orders_refresh_failed': {
      'ar': 'ما قدرنا نحدّث الطلبات. جرّب مرة ثانية.',
      'en': 'Couldn\'t refresh the orders. Try again.',
    },
    'store_cart_prices_moved': {
      'ar': 'تغيّر السعر عند المتجر: {names}. حدّثنا المجموع بسلتك.',
      'en':
          'The store changed the price of: {names}. Your cart total is updated.',
    },
    'leave_form_title': {'ar': 'بدك تطلع؟', 'en': 'Leave this page?'},
    'leave_form_body': {
      'ar': 'اللي كتبته لسا ما انحفظ، وإذا طلعت بيروح.',
      'en': 'What you wrote is not saved yet. If you leave, it is lost.',
    },
    'leave_form_stay': {'ar': 'كمّل', 'en': 'Keep writing'},
    'leave_form_leave': {'ar': 'اطلع', 'en': 'Leave'},
    'offline_title': {'ar': 'ما في إنترنت', 'en': 'No internet'},
    'offline_body': {
      'ar':
          'حسابك لسا مفتوح على هالجوال. شغّل الواي فاي أو بيانات الجوال، وبيفتح لحاله.',
      'en':
          'You are still signed in on this phone. Turn on Wi-Fi or mobile data and we will take you straight to your account.',
    },
    'offline_retry': {'ar': 'جرّب مرة ثانية', 'en': 'Try again'},
    'offline_auto': {
      'ar': 'التطبيق بيجرّب لحاله كل كم ثانية',
      'en': 'We keep trying every few seconds',
    },
    'offline_still': {
      'ar': 'لسا ما في إنترنت. تأكد من الشبكة وجرّب مرة ثانية.',
      'en': 'Still no internet. Check your connection and try again.',
    },
    // The driver's home, earnings and work settings (the owner, 2026-12-23).
    'dues_title': {'ar': 'اللي عليك للمنصة', 'en': 'What you owe the platform'},
    'dues_commission': {'ar': 'عمولة المنصة', 'en': 'Platform commission'},
    'dues_orders': {'ar': 'عدد الطلبات: {n}', 'en': 'Orders: {n}'},
    'dues_free': {'ar': 'مجاناً', 'en': 'Free'},
    'dues_free_until': {
      'ar': 'شهرك المجاني لغاية {date}',
      'en': 'Your free month, until {date}',
    },
    'dues_vat': {'ar': 'ضريبة القيمة المضافة', 'en': 'VAT'},
    'dues_vat_hint': {
      'ar': '{vat}% على العمولة',
      'en': '{vat}% on the commission',
    },
    'dues_subscription': {
      'ar': 'الاشتراك الشهري',
      'en': 'Monthly subscription',
    },
    'dues_insurance': {'ar': 'تأمين الطلبات', 'en': 'Order insurance'},
    'dues_insurance_hint': {
      'ar': 'قبضته من الزبائن للمنصة، مش من ربحك',
      'en': 'Collected from customers for the platform, not from your earnings',
    },
    'dues_charged': {
      'ar': 'مبلغ سجّله الفريق عليك لزبون',
      'en': 'Charged by the team for a customer',
    },
    'dues_other': {'ar': 'باقي من قبل', 'en': 'Left from before'},
    'dues_other_hint': {
      'ar': 'من دفعة سابقة أو تعديل من الإدارة',
      'en': 'From an earlier payment or a change by the team',
    },
    'dues_other_credit': {
      'ar': 'رصيد إلك من قبل',
      'en': 'Your credit from before',
    },
    'dues_compensation': {'ar': 'تعويض إلك', 'en': 'Compensation for you'},
    'dues_compensation_hint': {
      'ar': 'عن طلبات ما استلمها الزبون',
      'en': 'For orders the customer did not take',
    },
    'dues_partial': {'ar': 'دفعات دفعتها', 'en': 'Parts you already paid'},
    'dues_total': {'ar': 'المجموع', 'en': 'Total'},
    'dues_credit': {
      'ar': 'إلك رصيد {amount} ₪، بينخصم من مستحقاتك الجاية.',
      'en': 'You have {amount} ₪ of credit, taken off your next dues.',
    },
    'dues_help': {'ar': 'كيف بينحسب؟', 'en': 'How is it calculated?'},
    'dues_example': {
      'ar': 'مثال: طلب سعّرته {price} ₪',
      'en': 'Example: an order you priced at {price} ₪',
    },
    'dues_example_collect': {
      'ar': 'بتقبض من الزبون',
      'en': 'You collect from the customer',
    },
    'dues_example_insurance': {
      'ar': 'تأمين الطلب، للمنصة',
      'en': 'Order insurance, for the platform',
    },
    'dues_example_commission': {
      'ar': 'العمولة، للمنصة',
      'en': 'Commission, for the platform',
    },
    'dues_example_commission_vat': {
      'ar': 'العمولة مع ضريبتها، للمنصة',
      'en': 'Commission with its VAT, for the platform',
    },
    'dues_example_left': {'ar': 'بيضل إلك', 'en': 'You keep'},
    'dues_help_subscription': {
      'ar': 'بتدفع {amount} ₪ كل شهر بدل العمولة على كل طلب.',
      'en':
          'You pay {amount} ₪ every month instead of a commission on each order.',
    },
    'dues_help_insurance_q': {
      'ar': 'شو هو التأمين؟',
      'en': 'What is the insurance?',
    },
    'dues_help_insurance_a': {
      'ar':
          'مبلغ {fee} ₪ بينزاد على سعرك وبيدفعه الزبون. إنت بتقبضه منه وبتدفعه للمنصة، وما بينقص من سعرك.',
      'en':
          '{fee} ₪ added to your price and paid by the customer. You collect it and pay it to the platform; nothing is taken from your price.',
    },
    'dues_help_benefit_q': {
      'ar': 'شو بستفيد منه؟',
      'en': 'What do I gain from it?',
    },
    'dues_help_benefit_a': {
      'ar':
          'إذا الزبون ما استلم طلبه، بلّغ عنه من الطلب. الفريق بيراجع البلاغ وبيقرّر تعويضك، والتعويض بينخصم من اللي عليك.',
      'en':
          'If a customer does not take the order, report it from the order. The team reviews it and decides your compensation, taken off what you owe.',
    },
    'dues_help_free_q': {
      'ar': 'وبالشهر المجاني؟',
      'en': 'And in the free month?',
    },
    'dues_help_free_a': {
      'ar': 'ما عليك عمولة لغاية {date}.',
      'en': 'No commission until {date}.',
    },
    'dues_help_free_insurance': {
      'ar': 'التأمين بيضل، لأنه مصاري الزبون مش عمولة عليك.',
      'en':
          'The insurance stays: it is the customer’s money, not a commission on you.',
    },
    'dues_help_agorot_q': {
      'ar': 'ليش بيضل كسور؟',
      'en': 'Why are there agorot left?',
    },
    'dues_help_agorot_a': {
      'ar': 'بتدفع بالشيكل الصحيح، والأغورات بتضل مسجّلة للمرة الجاية.',
      'en': 'You pay in whole shekels; the agorot stay recorded for next time.',
    },
    'driver_now_none_title': {
      'ar': 'ما في طلبات جديدة',
      'en': 'No new orders yet',
    },
    'driver_now_none_body': {
      'ar': 'أول ما يوصل طلب بيرنّ التلفون، وبيبيّن هون.',
      'en': 'Your phone rings as soon as one arrives, and it shows here.',
    },
    'driver_now_offers': {
      'ar': 'عروضك اللي بتستنى رد الزبون: {n}',
      'en': 'Your offers waiting for the customer: {n}',
    },
    'driver_now_new_title': {
      'ar': 'طلبات بتستنى سعرك',
      'en': 'orders waiting for your price',
    },
    // Beside the number 1, and in Arabic beside 11 and up.
    'driver_now_new_title_one': {
      'ar': 'طلب بيستنى سعرك',
      'en': 'order waiting for your price',
    },
    'driver_now_new_last': {
      'ar': 'آخر واحد إلى {area}',
      'en': 'The latest one is to {area}',
    },
    'driver_now_active_title': {
      'ar': 'معك توصيل هلّق',
      'en': 'You have a delivery now',
    },
    'driver_now_active_count': {
      'ar': 'عدد التوصيلات اللي معك: {n}',
      'en': 'Deliveries with you: {n}',
    },
    'driver_now_off_title': {'ar': 'إنت متوقف', 'en': 'You are off'},
    'driver_now_off_body': {
      'ar': 'ما رح توصلك طلبات جديدة لحد ما تشغّل الاستقبال.',
      'en': 'No new orders reach you until you start receiving again.',
    },
    'driver_now_off_waiting': {
      'ar': 'في طلبات بتستنى سعر: {n}',
      'en': 'Orders waiting for a price: {n}',
    },
    'driver_now_frozen_title': {
      'ar': 'خدمتك متوقفة لحد ما تدفع',
      'en': 'Your service is paused until you pay',
    },
    'driver_today_line': {
      'ar': 'أرباحك اليوم: {amount} ₪ · الطلبات: {n}',
      'en': 'Today: {amount} ₪ · orders: {n}',
    },
    'driver_action_start': {
      'ar': 'ابدأ استقبال الطلبات',
      'en': 'Start receiving orders',
    },
    'driver_action_view': {'ar': 'شوف الطلبات', 'en': 'See the orders'},
    'driver_action_waiting': {
      'ar': 'بنستنى طلب جديد…',
      'en': 'Waiting for a new order…',
    },
    'work_settings_hint': {
      'ar': 'مواعيد الدوام ونطاق المحافظة',
      'en': 'Working hours and governorate range',
    },
    'pay_whole_shekels': {
      'ar': 'ادفع الآن {amount} ₪، والباقي {rest} ₪ يبقى للمرة القادمة.',
      'en': 'Pay {amount} ₪ now; the other {rest} ₪ stays for next time.',
    },
    'pay_under_one_shekel': {
      'ar': 'أقل من شيكل واحد: لا شيء تدفعه الآن، ويبقى للمرة القادمة.',
      'en': 'Less than one shekel: nothing to pay now, it stays for next time.',
    },
    'pay_rest_next_time': {
      'ar': 'والباقي {rest} ₪ يبقى للمرة القادمة.',
      'en': 'The other {rest} ₪ stays for next time.',
    },
    'invoice_partial_paid': {'ar': 'دفعات سابقة', 'en': 'Earlier payments'},
    'password_too_obvious': {
      'ar': 'اختر كلمة مرور أصعب، غير الكلمات المعروفة.',
      'en': 'Choose a harder password, not a common one.',
    },
    'seconds_short': {'ar': '{n} ث', 'en': '{n} s'},
    'order_edit_from': {'ar': 'من: {place}', 'en': 'From: {place}'},
    'order_edit_to': {'ar': 'إلى: {place}', 'en': 'To: {place}'},
    // The customer's home, and reports by order (the owner, 2026-12-23).
    'customer_home_hello': {'ar': 'أهلاً', 'en': 'Hello'},
    'customer_code_when': {
      'ar': 'أعطيه بس بعد ما تستلم',
      'en': 'Give it only once you have your order',
    },
    'customer_choice_driver': {'ar': 'اطلب سائق', 'en': 'Order a driver'},
    'customer_choice_driver_hint': {
      'ar': 'بيوصّل أو بيجيبلك اللي بدك',
      'en': 'To deliver or bring what you need',
    },
    'customer_choice_shop': {'ar': 'تسوّق', 'en': 'Shop'},
    'customer_choice_shop_hint': {
      'ar': 'من متاجر منطقتك',
      'en': 'From stores near you',
    },
    'nearby_drivers_one': {
      'ar': 'سائق واحد قربك هلّق',
      'en': '1 driver nearby',
    },
    'nearby_drivers_two': {
      'ar': 'سائقين اثنين قربك هلّق',
      'en': '2 drivers nearby',
    },
    'nearby_drivers_few': {
      'ar': '%d سائقين قربك هلّق',
      'en': '%d drivers nearby',
    },
    'customer_now_prices': {
      'ar': 'وصلتك أسعار من السائقين',
      'en': 'Drivers sent you prices',
    },
    'customer_now_prices_one': {
      'ar': 'سعر وصلك من السائقين',
      'en': 'price from the drivers',
    },
    'customer_now_prices_many': {
      'ar': 'أسعار وصلتك من السائقين',
      'en': 'prices from the drivers',
    },
    'customer_now_on_order': {
      'ar': 'على طلبك: {what}',
      'en': 'On your order: {what}',
    },
    'customer_now_on_orders': {'ar': 'على {orders}', 'en': 'On {orders}'},
    'customer_now_driver': {'ar': 'السائق {name}', 'en': 'Driver {name}'},
    'customer_now_way': {
      'ar': 'طلبك بالطريق',
      'en': 'Your order is on the way',
    },
    'customer_now_way_many': {
      'ar': 'عندك {orders} بالطريق',
      'en': '{orders} on the way',
    },
    'customer_now_way_many_body': {
      'ar': 'اضغط هون وشوف رمز كل طلب',
      'en': 'Tap to see the code of each order',
    },
    'customer_now_confirm': {
      'ar': 'وصلك الطلب؟',
      'en': 'Did your order arrive?',
    },
    'customer_now_confirm_body': {
      'ar': 'السائق بيستنى تأكيدك',
      'en': 'The driver is waiting for you to confirm',
    },
    'customer_now_taken': {
      'ar': 'السائق أخذ طلبك',
      'en': 'A driver took your order',
    },
    'customer_now_taken_many': {
      'ar': 'السائقين أخذوا {orders}',
      'en': 'Drivers took {orders}',
    },
    'customer_now_new_price': {
      'ar': 'السائق اقترح سعر جديد',
      'en': 'The driver suggested a new price',
    },
    'customer_now_new_price_body': {
      'ar': 'بيستنى جوابك',
      'en': 'Waiting for your answer',
    },
    'customer_now_store_price': {
      'ar': 'المتجر بعتلك السعر',
      'en': 'The store sent you the price',
    },
    'customer_now_waiting': {
      'ar': 'بنستنى أسعار السائقين',
      'en': 'Waiting for the drivers\' prices',
    },
    'customer_now_no_price': {
      'ar': 'ما وصل سعر على طلبك',
      'en': 'No price came for your order',
    },
    'customer_act_resend': {'ar': 'ابعته مرة ثانية', 'en': 'Send it again'},
    'customer_now_store': {
      'ar': 'طلبك عند المتجر',
      'en': 'Your order is with the store',
    },
    'customer_now_store_ready': {
      'ar': 'طلبك جاهز، بتقدر تستلمه من المحل',
      'en': 'Your order is ready to collect from the store',
    },
    'customer_act_confirm': {'ar': 'أكّد الاستلام', 'en': 'Confirm you got it'},
    'customer_act_offers': {
      'ar': 'شوف الأسعار واختار',
      'en': 'See the prices and choose',
    },
    'customer_act_new_price': {
      'ar': 'شوف السعر وجاوب',
      'en': 'See the price and answer',
    },
    'customer_act_track': {
      'ar': 'تابع السائق عالخريطة',
      'en': 'Follow the driver on the map',
    },
    'customer_act_follow': {'ar': 'تابع طلبك', 'en': 'Follow your order'},
    'report_pick_order': {
      'ar': 'عن أي طلب بدك تبلّغ؟',
      'en': 'Which order is it about?',
    },
    'report_pick_who': {'ar': 'عن مين بدك تبلّغ؟', 'en': 'Who is it about?'},
    'report_no_orders': {
      'ar': 'ما في طلبات قريبة تبلّغ عنها.',
      'en': 'No recent orders to report.',
    },
    'report_by_id': {'ar': 'أو برقم ID', 'en': 'Or by ID'},
  };
}
