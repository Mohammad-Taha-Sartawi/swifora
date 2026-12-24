// What the App Store needs from the iPhone project (owner decision
// 2026-12-12): permission texts in Arabic and English, Apple's privacy
// manifest, and "no special encryption" so each upload skips that question.
// The iPhone build itself runs on a Mac; these checks keep the files right.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  final infoPlist = File('ios/Runner/Info.plist').readAsStringSync();
  final project = File(
    'ios/Runner.xcodeproj/project.pbxproj',
  ).readAsStringSync();

  /// The keys of the permission texts in Info.plist.
  final usageKeys = RegExp(
    r'<key>(NS\w+UsageDescription)</key>',
  ).allMatches(infoPlist).map((m) => m.group(1)!).toSet();

  Map<String, String> stringsOf(String language) {
    final text = File(
      'ios/Runner/$language.lproj/InfoPlist.strings',
    ).readAsStringSync();
    return {
      for (final m in RegExp(
        r'^"(\w+)" = "((?:[^"\\]|\\.)*)";\s*$',
        multiLine: true,
      ).allMatches(text))
        m.group(1)!: m.group(2)!,
    };
  }

  test('every permission text exists in Arabic and English', () {
    expect(usageKeys, isNotEmpty);
    for (final language in ['ar', 'en']) {
      final strings = stringsOf(language);
      expect(strings.keys.toSet(), usageKeys, reason: language);
      for (final value in strings.values) {
        expect(value.trim(), isNotEmpty, reason: language);
      }
    }
    // The Arabic file is really Arabic.
    for (final value in stringsOf('ar').values) {
      expect(RegExp(r'[؀-ۿ]').hasMatch(value), isTrue);
    }
  });

  test('the photo texts name every use: chats, reports, delivery, store', () {
    const uses = {
      'ar': [
        'محادثة الطلب',
        'تسليمه',
        'متجرك',
        'أصنافه',
        'محادثة الدعم',
        'البلاغات',
      ],
      'en': [
        "order's chat",
        'delivered order',
        "store's photos",
        'item',
        'support chat',
        'report',
      ],
    };
    for (final MapEntry(key: language, value: words) in uses.entries) {
      final strings = stringsOf(language);
      for (final key in [
        'NSPhotoLibraryUsageDescription',
        'NSCameraUsageDescription',
      ]) {
        for (final word in words) {
          // The delivery photo is taken with the camera only.
          if (key.contains('Library') && word == words[1]) continue;
          expect(strings[key], contains(word), reason: '$language $key');
        }
        if (language == 'en') expect(infoPlist, contains(strings[key]!));
      }
    }
  });

  test('the texts and the privacy manifest are in the app bundle', () {
    expect(project, contains('path = en.lproj/InfoPlist.strings;'));
    expect(project, contains('path = ar.lproj/InfoPlist.strings;'));
    expect(project, contains('InfoPlist.strings in Resources */,'));
    expect(project, contains('PrivacyInfo.xcprivacy in Resources */,'));
    expect(
      RegExp(r'knownRegions = \([^)]*\bar,', multiLine: true).hasMatch(project),
      isTrue,
    );
  });

  test('the privacy manifest declares no tracking and what is collected', () {
    final manifest = File(
      'ios/Runner/PrivacyInfo.xcprivacy',
    ).readAsStringSync();
    expect(
      RegExp(r'<key>NSPrivacyTracking</key>\s*<false/>').hasMatch(manifest),
      isTrue,
    );
    for (final type in [
      'PreciseLocation',
      'Name',
      'EmailAddress',
      'PhoneNumber',
      'PhotosorVideos',
      'CrashData',
    ]) {
      expect(manifest, contains('NSPrivacyCollectedDataType$type'));
    }
    expect(manifest, contains('NSPrivacyAccessedAPICategoryUserDefaults'));
    // Balanced, so the file parses.
    for (final tag in ['dict', 'array']) {
      expect(
        '<$tag>'.allMatches(manifest).length,
        '</$tag>'.allMatches(manifest).length,
        reason: tag,
      );
    }
  });

  test('the app says it uses no special encryption', () {
    expect(
      RegExp(
        r'<key>ITSAppUsesNonExemptEncryption</key>\s*<false/>',
      ).hasMatch(infoPlist),
      isTrue,
    );
  });
}
