import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import 'ui/app_tone.dart';

/// The icon and colour of a تسوّق section, picked from its name (the
/// sections are named in the dashboard: صيدليات، سوبرماركت، مطاعم…), so
/// each one is recognised at a glance. A name nothing matches gets the
/// plain store icon.
@immutable
class StoreSectionVisual {
  final IconData icon;
  final AppTone tone;

  const StoreSectionVisual(this.icon, this.tone);

  static const fallback = StoreSectionVisual(
    Icons.storefront_outlined,
    AppTone.primary,
  );

  /// First match wins: the more particular kinds come first (a
  /// "خضروات وفواكه" section is not a supermarket, "معجنات" not a
  /// restaurant).
  static const List<(List<String>, StoreSectionVisual)> _kinds = [
    (
      ['صيدل', 'دواء', 'ادويه', 'pharma', 'drug'],
      StoreSectionVisual(Icons.local_pharmacy, AppTone.success),
    ),
    (
      ['معجنات', 'pastr'],
      StoreSectionVisual(Icons.bakery_dining, AppTone.accent),
    ),
    (
      ['مخبز', 'مخابز', 'خبز', 'فرن', 'افران', 'baker', 'bread'],
      StoreSectionVisual(Icons.breakfast_dining, AppTone.accent),
    ),
    (
      ['حلويات', 'حلو', 'كيك', 'sweet', 'dessert', 'cake'],
      StoreSectionVisual(Icons.cake, AppTone.danger),
    ),
    (
      ['محمص', 'محامص', 'مكسرات', 'بزر', 'roast'],
      StoreSectionVisual(Icons.coffee, AppTone.warning),
    ),
    (
      ['قهوه', 'كافي', 'مقهي', 'مقاهي', 'coffee', 'cafe'],
      StoreSectionVisual(Icons.local_cafe, AppTone.warning),
    ),
    (
      ['لحوم', 'ملحمه', 'ملاحم', 'دواجن', 'meat', 'butcher'],
      StoreSectionVisual(Icons.kebab_dining, AppTone.danger),
    ),
    (
      ['خضار', 'خضر', 'فواكه', 'فاكهه', 'vegetable', 'fruit'],
      StoreSectionVisual(Icons.eco, AppTone.success),
    ),
    (
      ['سوبر', 'ماركت', 'بقاله', 'تموين', 'market', 'grocer'],
      StoreSectionVisual(Icons.local_grocery_store, AppTone.info),
    ),
    (
      ['مطعم', 'مطاعم', 'وجبات', 'مشاوي', 'اكل', 'restaurant', 'food'],
      StoreSectionVisual(Icons.restaurant, AppTone.warning),
    ),
    (
      ['ملابس', 'ازياء', 'cloth', 'fashion'],
      StoreSectionVisual(Icons.checkroom, AppTone.primary),
    ),
    (
      ['احذيه', 'حذاء', 'shoe'],
      StoreSectionVisual(Icons.roller_skating, AppTone.info),
    ),
    (
      ['الكترون', 'جوال', 'موبايل', 'هواتف', 'electronic', 'mobile', 'phone'],
      StoreSectionVisual(Icons.devices, AppTone.info),
    ),
    (
      ['العاب', 'toy'],
      StoreSectionVisual(Icons.toys, AppTone.warning),
    ),
    (
      ['هدايا', 'اكسسوار', 'gift', 'accessor'],
      StoreSectionVisual(Icons.card_giftcard, AppTone.danger),
    ),
    (
      ['قرطاس', 'مكتبه', 'مكتبات', 'كتب', 'station', 'book'],
      StoreSectionVisual(Icons.edit, AppTone.primary),
    ),
    (
      ['ورد', 'زهور', 'flower'],
      StoreSectionVisual(Icons.local_florist, AppTone.danger),
    ),
    (
      ['حيوان', 'اليف', 'pets'],
      StoreSectionVisual(Icons.pets, AppTone.warning),
    ),
    (
      ['تجميل', 'عطور', 'عطر', 'مكياج', 'beauty', 'perfume', 'cosmetic'],
      StoreSectionVisual(Icons.spa, AppTone.danger),
    ),
    (
      ['اثاث', 'مفروشات', 'furniture'],
      StoreSectionVisual(Icons.chair, AppTone.neutral),
    ),
    (
      ['ادوات', 'بناء', 'hardware', 'tool'],
      StoreSectionVisual(Icons.hardware, AppTone.neutral),
    ),
  ];

  /// Arabic letters folded (أ إ آ to ا، ة to ه، ى to ي, no diacritics or
  /// tatweel) and English lower-cased, so "صيدلية" and "الصيدليات" match.
  static String _fold(String name) => name
      .toLowerCase()
      .replaceAll(RegExp('[ً-ْـ]'), '')
      .replaceAll(RegExp('[أإآ]'), 'ا')
      .replaceAll('ة', 'ه')
      .replaceAll('ى', 'ي');

  static StoreSectionVisual forName(String name) {
    final folded = _fold(name);
    for (final (words, visual) in _kinds) {
      if (words.any(folded.contains)) return visual;
    }
    return fallback;
  }
}

/// How many stores a section has, as the تسوّق page shows it: up to 10 the
/// exact number ("3 متاجر"), above that "أكثر من" a round ten below it
/// (83 stores: "أكثر من 80 متجراً"), so the words stay true. A section with
/// none yet says "قريباً".
String storeSectionCountText(BuildContext context, int count) {
  String text(String key, int n) =>
      AppLocalization.get(context, key).replaceAll('{n}', '$n');

  if (count <= 0) return AppLocalization.get(context, 'shop_section_soon');
  if (count == 1) return AppLocalization.get(context, 'shop_section_count_one');
  if (count == 2) return AppLocalization.get(context, 'shop_section_count_two');
  if (count <= 10) return text('shop_section_count_few', count);

  final rounded = ((count - 1) ~/ 10) * 10;
  final lastTwo = rounded % 100;
  if (lastTwo == 0) return text('shop_section_more_than_hundreds', rounded);
  if (lastTwo <= 10) return text('shop_section_more_than_few', rounded);
  return text('shop_section_more_than_many', rounded);
}
