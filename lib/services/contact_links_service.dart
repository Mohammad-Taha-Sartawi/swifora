import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_config.dart';
import 'legal_defaults.dart';
import 'mobile_api_client.dart';

/// The ways to reach Swifora, in the order «تواصل معنا» shows them. The names
/// are the server's keys (its services/contactLinks.js).
enum ContactWay {
  whatsapp,
  phone,
  facebook,
  instagram,
  tiktok,
  threads,
  whatsappChannel,
  email,
  website;

  /// What opens [value], or null when it is not one this way can open.
  Uri? uri(String value) {
    switch (this) {
      case ContactWay.whatsapp:
        final digits = value.replaceAll(RegExp(r'\D'), '');
        return digits.length < 9 ? null : Uri.https('wa.me', '/$digits');
      case ContactWay.phone:
        final number = value.replaceAll(RegExp(r'[^\d+]'), '');
        return number.length < 9 ? null : Uri(scheme: 'tel', path: number);
      case ContactWay.email:
        return value.contains('@') ? Uri(scheme: 'mailto', path: value) : null;
      default:
        final link = Uri.tryParse(value);
        return link != null && link.scheme == 'https' && link.host.isNotEmpty
            ? link
            : null;
    }
  }
}

/// Where people reach Swifora, as the owner filled it in the dashboard (the
/// owner, 2026-12-24). One he left empty is not here.
class ContactLinks {
  final Map<ContactWay, String> values;

  const ContactLinks(this.values);

  /// What the app knows by itself, until the server has answered once: the
  /// phone and the email of the terms of use it comes with.
  static final standard = _writtenInTerms();

  static ContactLinks _writtenInTerms() {
    String line(String label) =>
        RegExp(
          '^- $label: (\\S+)\$',
          multiLine: true,
        ).firstMatch(LegalDefaults.terms)?.group(1) ??
        '';
    final phone = line('الهاتف');
    return ContactLinks({
      if (phone.isNotEmpty) ...{
        ContactWay.whatsapp: phone,
        ContactWay.phone: phone,
      },
      if (line('البريد الإلكتروني') case final email when email.isNotEmpty)
        ContactWay.email: email,
    });
  }

  /// The server's answer without what cannot be opened, or null when it is
  /// not one.
  static ContactLinks? tryParse(Object? data) {
    if (data is! Map || !data.containsKey(ContactWay.whatsapp.name)) {
      return null;
    }
    return ContactLinks({
      for (final way in ContactWay.values)
        if (data[way.name] case final String value
            when way.uri(value.trim()) != null)
          way: value.trim(),
    });
  }

  Map<String, String> toJson() => {
    for (final way in ContactWay.values) way.name: values[way] ?? '',
  };
}

/// Reads «تواصل معنا» (public, so it works before signing in too) and keeps
/// the last answer for when there is no internet.
class ContactLinksService {
  static const _savedKey = 'contact_links';

  late final Dio _dio = MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 15),
  );

  /// The last answer of the server, or what the app comes with.
  Future<ContactLinks> known() async {
    try {
      final saved = (await SharedPreferences.getInstance()).getString(
        _savedKey,
      );
      if (saved != null) {
        return ContactLinks.tryParse(jsonDecode(saved)) ??
            ContactLinks.standard;
      }
    } catch (_) {
      // Unreadable: as if nothing was kept.
    }
    return ContactLinks.standard;
  }

  /// The server's answer now; null when there is none (offline, or a server
  /// from before the page).
  Future<ContactLinks?> fetch() async {
    final ContactLinks? links;
    try {
      links = ContactLinks.tryParse((await _dio.get('/contact-links')).data);
    } on DioException {
      return null;
    }
    if (links == null) return null;
    try {
      await (await SharedPreferences.getInstance()).setString(
        _savedKey,
        jsonEncode(links.toJson()),
      );
    } catch (_) {
      // Not kept: it is asked for again next time.
    }
    return links;
  }
}
