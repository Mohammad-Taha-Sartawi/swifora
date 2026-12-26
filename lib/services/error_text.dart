import 'package:dio/dio.dart';

import 'account_deletion_service.dart';
import 'location_catalog.dart';
import 'report_service.dart';

/// Every failure the user sees, as a sentence in the app's language.
///
/// The server answers some failures in English ("Order not found"), some
/// only with a code (a 409 `ORDER_NOT_AVAILABLE` when the customer took the
/// order back as the driver tapped Start), and a request that never reached
/// it has no answer at all. [FriendlyErrorInterceptor] rewrites every failed
/// request's `error` (and `message`) to the text from [forDio], so the
/// services' existing `data['error']` reads get it; screens and blocs show
/// any caught error through [of], which also turns technical text into a
/// plain sentence.
///
/// Arabic text from the server is kept as it is: it was written for the user.
class ErrorText {
  ErrorText._();

  /// The app's language, kept in step by AppBloc.
  static String languageCode = 'ar';

  static bool get _ar => languageCode != 'en';

  static String text(String key) =>
      (_strings[key] ?? _strings['generic']!)[_ar ? 'ar' : 'en']!;

  static final RegExp _arabic = RegExp('[؀-ۿ]');

  static bool hasArabic(String value) => _arabic.hasMatch(value);

  /// What to tell the user about a caught [error].
  static String of(Object error) {
    if (error is DioException) return forDio(error);
    final message = _messageOf(error).trim();
    if (message.isEmpty) return text('generic');
    if (hasArabic(message)) return message;
    final known = _englishKeys[message];
    if (known != null) return text(known);
    // An English sentence is fine for an English-speaking user; code-level
    // text (a TypeError, "DioException [...]") is not.
    if (!_ar && error is! Error && _readable(message)) return message;
    return text('generic');
  }

  /// What to tell the user about a failed request.
  static String forDio(DioException error) {
    final response = error.response;
    if (response == null) {
      return text(switch (error.type) {
        DioExceptionType.connectionTimeout ||
        DioExceptionType.sendTimeout ||
        DioExceptionType.receiveTimeout => 'timeout',
        DioExceptionType.cancel => 'generic',
        _ => 'network',
      });
    }
    return forResponse(response.statusCode, response.data);
  }

  /// What to tell the user about the server's answer [data] with [status]:
  /// its code, else its own Arabic text, else its known English text, else
  /// what the status means.
  static String forResponse(int? status, Object? data) {
    final body = data is Map ? data : const {};
    final codeKey = _codeKeys[body['code']?.toString()];
    if (codeKey != null) {
      return text(codeKey).replaceAll('{governorate}', _governorate(body));
    }
    if (!_ar) {
      final english = _codesInEnglish[body['code']?.toString()];
      if (english != null) return english;
    }
    final server = (body['error'] ?? body['message'])?.toString().trim() ?? '';
    if (server.isNotEmpty && hasArabic(server)) return server;
    final known = _englishKeys[server];
    if (known != null) return text(known);
    if (!_ar && server.isNotEmpty && _readable(server)) return server;
    return text(switch (status) {
      429 => 'rate_limited',
      502 || 503 || 504 => 'unavailable',
      404 => 'not_found',
      401 => 'session',
      403 => 'forbidden',
      final int s when s >= 500 => 'server',
      _ => 'generic',
    });
  }

  /// The governorate an answer names, or «another one».
  static String _governorate(Map body) {
    final name = '${body['governorate'] ?? ''}'.trim();
    if (name.isEmpty) return text('another_governorate');
    return _ar ? name : LocationCatalog.englishName(name);
  }

  static String _messageOf(Object error) {
    if (error is ReportException) return error.message;
    if (error is AccountDeletionException) return error.message;
    var message = error.toString();
    for (final prefix in const ['Exception: ', 'Exception']) {
      if (message.startsWith(prefix)) {
        message = message.substring(prefix.length);
        break;
      }
    }
    return message;
  }

  static bool _readable(String value) =>
      value.length <= 200 &&
      !RegExp(
        r'Exception|Error\b|Instance of|DioException|[\[\]{}<>]|https?://',
      ).hasMatch(value);

  /// Codes whose Arabic from the server is kept (a driver's vehicle and its
  /// papers, his fixed governorate): these are for the app in English.
  static const Map<String, String> _codesInEnglish = {
    'GOVERNORATE_LOCKED':
        "You can't change your governorate yourself. Talk to support and they will change it for you.",
    'VEHICLE_TYPE_REQUIRED': 'Choose your vehicle.',
    'PAPERS_WAY_REQUIRED': 'Choose which papers you will send.',
    'PAPER_MISSING': 'A picture is missing.',
    'PAPER_NOT_NEEDED': 'This picture is not needed for your vehicle.',
    'LICENCE_DAY_REQUIRED': 'Choose the day the licence ends.',
    'LICENCE_OVER':
        'This licence is over. Send a valid one, or choose the right day.',
    'PAPERS_UNREADABLE': 'The pictures did not arrive whole. Send them again.',
    'PAPER_TOO_LARGE': 'This picture is too large. Take it again.',
    'PAPER_NOT_PICTURE': 'This file is not a picture. Take it again.',
    'PAPERS_CHANGED':
        'Our team changed something in your file just now. Check it and send again.',
    'SIGNUP_UNREADABLE': 'Your details did not arrive whole. Send them again.',
  };

  /// Server codes whose text is English or too technical.
  static const Map<String, String> _codeKeys = {
    'ORDER_NOT_AVAILABLE': 'order_not_available',
    'EMAIL_NOT_VERIFIED': 'email_not_verified',
    'EMAIL_VERIFICATION_RATE_LIMITED': 'rate_limited',
    'OFFER_NOT_AVAILABLE': 'offer_not_available',
    'PROVIDER_BUSY': 'provider_busy',
    'PROVIDER_TAKEN': 'provider_taken',
    'PROVIDER_UNAVAILABLE': 'provider_unavailable',
    'COMMISSION_FROZEN': 'commission_frozen',
    'PAPERS_MISSING': 'papers_missing',
    'OFFER_COOLDOWN': 'offer_cooldown',
    'INVALID_TRANSITION': 'invalid_transition',
    'DELIVERY_STARTED': 'delivery_started',
    'STORE_ORDER_NOT_CANCELLABLE': 'store_order_not_cancellable',
    'OFFER_PRICE_CHANGED': 'offer_price_changed',
    'RATE_LIMITED': 'rate_limited',
    'AUTH_RATE_LIMITED': 'rate_limited',
    'CONTACT_RATE_LIMITED': 'rate_limited',
    'REGISTRATION_RATE_LIMITED': 'rate_limited',
    'PASSWORD_RECOVERY_RATE_LIMITED': 'rate_limited',
    'DATABASE_UNAVAILABLE': 'unavailable',
    'MESSAGE_REQUIRED': 'message_required',
    'CONTACT_MESSAGE_REQUIRED': 'message_required',
    'MESSAGE_TOO_LONG': 'message_too_long',
    'CONTACT_NOT_FOUND': 'conversation_not_found',
    // A rep's code, said in the sign-up's field and in a refused sign-up.
    'REP_CODE_INVALID': 'rep_code_invalid',
    'REP_CODE_NEEDS_PLACE': 'rep_code_needs_place',
    'REP_CODE_OTHER_GOVERNORATE': 'rep_code_other_governorate',
  };

  /// The server's English texts (swifora_backend/src), and the services'
  /// own English fallbacks that say something specific.
  static const Map<String, String> _englishKeys = {
    'Order not found': 'order_not_found',
    'Order is no longer available': 'order_not_available',
    'Order not available': 'order_not_available',
    'Order service is temporarily unavailable': 'unavailable',
    'Database temporarily unavailable': 'unavailable',
    'Password recovery is temporarily unavailable.': 'unavailable',
    'Server error': 'server',
    'User not found': 'account_not_found',
    'Provider not found': 'account_not_found',
    'Not found': 'not_found',
    'Invoice not found': 'invoice_not_found',
    'Conversation not found': 'conversation_not_found',
    'Contact request not found': 'conversation_not_found',
    'Invalid conversation id': 'conversation_not_found',
    'Message is required': 'message_required',
    'Message is too long': 'message_too_long',
    'Too many requests. Please try again later.': 'rate_limited',
    'Too many messages. Please try again later.': 'rate_limited',
    'Too many contact requests. Please try again later.': 'rate_limited',
    'Too many authentication attempts. Please try again later.': 'rate_limited',
    'Too many registration attempts. Please try again later.': 'rate_limited',
    'Too many password recovery attempts. Please try again later.':
        'rate_limited',
    'Authentication required': 'session',
    'Invalid session': 'session',
    'Unauthorized': 'session',
    'Account is not active': 'account_inactive',
    'Forbidden': 'forbidden',
    'Origin not allowed': 'forbidden',
    'Password change required': 'password_change_required',
    'Current password is incorrect': 'current_password_wrong',
    'Email is already in use': 'email_in_use',
    'Email already registered': 'email_in_use',
    'Email already pending review': 'email_pending',
    'Invalid email address': 'email_invalid',
    'New password and confirmation do not match': 'password_mismatch',
    'New email and confirmation do not match': 'email_mismatch',
    'Current password, new password, and confirmation are required':
        'fields_required',
    'Current password, new email, and confirmation are required':
        'fields_required',
    'Email unchanged': 'email_unchanged',
    'Phone required': 'phone_required',
    'Cannot remove primary phone. Set another as primary first.':
        'primary_phone',
    'Consent to the GPS use is required': 'gps_consent',
    'Only drivers can change the order scope': 'drivers_only',
    'Only drivers can change this setting': 'drivers_only',
    'Rating must be an integer from 1 to 5': 'rating_invalid',
    'Only completed orders can be rated': 'rating_not_completed',
    'Order has already been rated': 'already_rated',
    'Order has no assigned provider': 'no_driver',
    'Order is outside your area': 'outside_area',
    'You have already submitted an offer for this order': 'offer_exists',
    'Invalid coordinates': 'location_invalid',
    'Location update rejected': 'location_invalid',
    'Failed to load locations': 'locations_failed',
    'Failed to resolve location': 'locations_failed',
    'Invalid or expired password recovery code.': 'recovery_code_invalid',
    'Cannot connect to server. Check your network.': 'network',
  };

  static const Map<String, Map<String, String>> _strings = {
    'rep_code_invalid': {
      'ar': 'كود المندوب مش صحيح. تأكد منه، أو امسحه وكمّل بدونه.',
      'en':
          'This rep code is not right. Check it, or clear it and go on without it.',
    },
    'rep_code_needs_place': {
      'ar': 'اختار محافظتك أول، وبعدها اكتب كود المندوب.',
      'en': 'Choose your governorate first, then type the rep code.',
    },
    'rep_code_other_governorate': {
      'ar': 'هالكود لمحافظة {governorate}. امسحه وكمّل بدونه.',
      'en': 'This code is for {governorate}. Clear it and go on without it.',
    },
    'another_governorate': {'ar': 'ثانية', 'en': 'another governorate'},
    'email_not_verified': {
      'ar':
          'أكّد بريدك الإلكتروني أولاً: افتح الرسالة التي أرسلناها إلى بريدك واضغط رابط التأكيد. حتى ذلك يمكنك تصفّح التطبيق فقط.',
      'en':
          'Confirm your email first: open the message we sent you and tap the link. Until then you can only browse the app.',
    },
    'generic': {
      'ar': 'تعذّر إتمام العملية. حاول مرة أخرى.',
      'en': 'Something went wrong. Please try again.',
    },
    'network': {
      'ar': 'تعذّر الاتصال بالخادم. تحقّق من اتصال الإنترنت وحاول مرة أخرى.',
      'en':
          "Couldn't reach the server. Check your internet connection and try again.",
    },
    'timeout': {
      'ar': 'انتهت مهلة الاتصال. تحقّق من الإنترنت وحاول مرة أخرى.',
      'en': 'The connection timed out. Check your internet and try again.',
    },
    'unavailable': {
      'ar': 'الخدمة غير متاحة مؤقتاً. حاول بعد قليل.',
      'en': 'The service is temporarily unavailable. Try again shortly.',
    },
    'server': {
      'ar': 'حدث خطأ في الخادم. حاول مرة أخرى بعد قليل.',
      'en': 'A server error occurred. Try again shortly.',
    },
    'rate_limited': {
      'ar': 'محاولات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.',
      'en': 'Too many attempts. Wait a moment and try again.',
    },
    'session': {
      'ar': 'انتهت الجلسة. سجّل الدخول مرة أخرى.',
      'en': 'Your session has ended. Please sign in again.',
    },
    'forbidden': {
      'ar': 'لا تملك صلاحية لهذه العملية.',
      'en': "You don't have permission to do this.",
    },
    'not_found': {
      'ar': 'لم يُعثر على ما تطلبه.',
      'en': "What you asked for wasn't found.",
    },
    'order_not_found': {
      'ar': 'الطلب غير موجود.',
      'en': 'The order was not found.',
    },
    'order_not_available': {
      'ar': 'الطلب لم يعد متاحاً.',
      'en': 'This order is no longer available.',
    },
    'offer_not_available': {
      'ar': 'العرض لم يعد متاحاً.',
      'en': 'This offer is no longer available.',
    },
    'offer_price_changed': {
      'ar': 'غيّر السائق سعر عرضه. راجع السعر الجديد قبل القبول.',
      'en':
          'The driver changed the offer price. Check the new price before accepting.',
    },
    'provider_busy': {
      'ar': 'السائق مشغول حالياً بطلب آخر.',
      'en': 'The driver is busy with another order.',
    },
    'provider_taken': {
      'ar': 'قبل السائق طلباً آخر ولم يعد متاحاً، فأُلغي عرضه.',
      'en':
          'The driver accepted another order and is no longer available; the offer was cancelled.',
    },
    'provider_unavailable': {
      'ar': 'السائق لا يستقبل الطلبات حالياً.',
      'en': 'The driver is not receiving orders right now.',
    },
    'commission_frozen': {
      'ar':
          'الخدمة مجمّدة لعدم دفع عمولة المنصة المستحقة. أكّد الدفع من شاشة «ادفع الآن».',
      'en':
          'The service is frozen until the due platform commission is paid. Confirm the payment from "Pay now".',
    },
    'papers_missing': {
      'ar':
          'وقفت عنك الطلبات والعروض الجديدة لأنه لسا ناقصك وثائق. ارفعها من حسابك من «وثائقي».',
      'en':
          'New orders and offers are stopped because some of your papers are missing. Send them from "My papers" in your account.',
    },
    'offer_cooldown': {
      'ar': 'لا يمكنك إرسال عرض جديد الآن. انتظر قليلاً ثم حاول.',
      'en': "You can't send another offer yet. Wait a moment and try again.",
    },
    'invalid_transition': {
      'ar': 'لا يمكن تنفيذ هذه الخطوة على الطلب في حالته الحالية.',
      'en': "This step can't be done on the order in its current state.",
    },
    'store_order_not_cancellable': {
      'ar':
          'لا يمكن إلغاء طلبية المتجر بعد موافقتك على سعرها، لأن المتجر جهّزها خصيصاً لك. للمساعدة تواصل مع الدعم.',
      'en':
          'A store order can\'t be cancelled once you agreed to its price: the store made it for you. Contact support for help.',
    },
    'delivery_started': {
      'ar': 'بدأ السائق التوصيل بالفعل.',
      'en': 'The driver has already started the delivery.',
    },
    'account_not_found': {
      'ar': 'الحساب غير موجود.',
      'en': 'The account was not found.',
    },
    'account_inactive': {
      'ar': 'الحساب غير مفعّل. تواصل مع الدعم.',
      'en': 'The account is not active. Contact support.',
    },
    'invoice_not_found': {
      'ar': 'الفاتورة غير موجودة.',
      'en': 'The invoice was not found.',
    },
    'conversation_not_found': {
      'ar': 'المحادثة غير موجودة.',
      'en': 'The conversation was not found.',
    },
    'message_required': {
      'ar': 'اكتب رسالتك أولاً.',
      'en': 'Write your message first.',
    },
    'message_too_long': {
      'ar': 'الرسالة أطول من الحد المسموح.',
      'en': 'The message is too long.',
    },
    'password_change_required': {
      'ar': 'يجب تغيير كلمة المرور أولاً.',
      'en': 'You need to change your password first.',
    },
    'current_password_wrong': {
      'ar': 'كلمة المرور الحالية غير صحيحة.',
      'en': 'The current password is incorrect.',
    },
    'email_in_use': {
      'ar': 'هذا البريد مستخدم في حساب آخر.',
      'en': 'This email is already used by another account.',
    },
    'email_pending': {
      'ar': 'يوجد طلب تسجيل بهذا البريد قيد المراجعة.',
      'en': 'A sign-up with this email is waiting for review.',
    },
    'email_invalid': {
      'ar': 'البريد الإلكتروني غير صالح.',
      'en': 'The email address is not valid.',
    },
    'password_mismatch': {
      'ar': 'كلمة المرور الجديدة وتأكيدها غير متطابقين.',
      'en': "The new password and its confirmation don't match.",
    },
    'email_mismatch': {
      'ar': 'البريد الجديد وتأكيده غير متطابقين.',
      'en': "The new email and its confirmation don't match.",
    },
    'fields_required': {
      'ar': 'املأ جميع الحقول المطلوبة.',
      'en': 'Fill in all the required fields.',
    },
    'email_unchanged': {
      'ar': 'البريد الجديد هو نفس البريد الحالي.',
      'en': 'The new email is the same as the current one.',
    },
    'phone_required': {
      'ar': 'أدخل رقم الهاتف.',
      'en': 'Enter the phone number.',
    },
    'primary_phone': {
      'ar': 'لا يمكن حذف الرقم الأساسي. اجعل رقماً آخر أساسياً أولاً.',
      'en':
          "The main number can't be removed. Make another number the main one first.",
    },
    'gps_consent': {
      'ar': 'يجب الموافقة على استخدام الموقع أولاً.',
      'en': 'You need to agree to the location use first.',
    },
    'drivers_only': {
      'ar': 'هذا الإعداد للسائقين فقط.',
      'en': 'This setting is for drivers only.',
    },
    'rating_invalid': {
      'ar': 'اختر تقييماً من 1 إلى 5.',
      'en': 'Choose a rating from 1 to 5.',
    },
    'rating_not_completed': {
      'ar': 'يمكن التقييم بعد اكتمال الطلب فقط.',
      'en': 'You can rate only after the order is completed.',
    },
    'already_rated': {
      'ar': 'تم تقييم هذا الطلب مسبقاً.',
      'en': 'This order was already rated.',
    },
    'no_driver': {
      'ar': 'لا يوجد سائق لهذا الطلب.',
      'en': 'This order has no driver.',
    },
    'outside_area': {
      'ar': 'الطلب خارج منطقتك.',
      'en': 'The order is outside your area.',
    },
    'offer_exists': {
      'ar': 'أرسلت عرضاً لهذا الطلب مسبقاً.',
      'en': 'You already sent an offer for this order.',
    },
    'location_invalid': {
      'ar': 'تعذّر قبول موقعك. تأكّد من تشغيل الموقع وحاول مرة أخرى.',
      'en':
          "Your location couldn't be accepted. Make sure location is on and try again.",
    },
    'locations_failed': {
      'ar': 'تعذّر تحميل المواقع. حاول مرة أخرى.',
      'en': "Locations couldn't be loaded. Please try again.",
    },
    'recovery_code_invalid': {
      'ar': 'رمز الاستعادة غير صحيح أو منتهي الصلاحية.',
      'en': 'The recovery code is wrong or has expired.',
    },
  };
}

/// Puts the text from [ErrorText.forDio] in every failed request's answer
/// (`error`, and `message` when the answer has one), keeping the server's
/// `code` and other fields. A request that got no answer gets one, with
/// code `NETWORK`, so callers reading `data['error']` have a sentence too.
class FriendlyErrorInterceptor extends Interceptor {
  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    final friendly = ErrorText.forDio(err);
    final response = err.response;
    if (response == null) {
      if (err.type == DioExceptionType.cancel) {
        handler.next(err);
        return;
      }
      handler.next(
        err.copyWith(
          response: Response<dynamic>(
            requestOptions: err.requestOptions,
            data: <String, dynamic>{'error': friendly, 'code': 'NETWORK'},
          ),
        ),
      );
      return;
    }
    final data = response.data;
    final body = data is Map
        ? Map<String, dynamic>.from(data)
        : <String, dynamic>{};
    final original = body['error'] ?? body['message'];
    if (original != null) body['serverError'] = original;
    body['error'] = friendly;
    if (body.containsKey('message')) body['message'] = friendly;
    response.data = body;
    handler.next(err);
  }
}
