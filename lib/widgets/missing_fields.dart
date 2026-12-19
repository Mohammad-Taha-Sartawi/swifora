import 'dart:async';

import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../services/localization_service.dart';
import 'ui/app_feedback.dart';

/// What is missing that is not a form field (a place on the map, a choice
/// among cards): its line, and where it is on the screen ([at]), so that
/// it is listed in its place and can be scrolled to.
class MissingItem {
  const MissingItem(this.text, {this.at});

  final String text;
  final BuildContext? at;
}

/// A failed form check says what is missing (the owner, 2026-12-13): not
/// "complete the required fields" but each field left empty or wrong, as
/// its label reads, with what is wrong in it.
///
/// [invalid] is [FormState.validateGranularly]'s answer and [items] what is
/// missing besides the form's fields. [names] names the fields whose label
/// is a text beside them and not in their decoration, by their key.
///
/// Shows them, scrolls to the first, and answers whether anything is
/// missing.
bool showMissingFields(
  BuildContext context,
  Set<FormFieldState<Object?>> invalid, {
  List<MissingItem> items = const [],
  Map<Key, String> names = const {},
}) {
  // A list from an earlier try is stale now: never queue behind it.
  ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
  final missing = _inScreenOrder(invalid, items, names);
  if (missing.isEmpty) return false;
  final text = missingFieldsText(context, missing.map((entry) => entry.text));
  // The keyboard would leave the list little room on a small phone.
  FocusManager.instance.primaryFocus?.unfocus();
  AppFeedback.error(
    context,
    text,
    // Long enough to read each line.
    duration: Duration(seconds: (3 + missing.length).clamp(4, 10)),
  );
  for (final entry in missing) {
    final at = entry.at;
    if (at != null && at.mounted) {
      unawaited(_reveal(at));
      break;
    }
  }
  return true;
}

/// One line as it is; several under «راجع هذه الحقول:».
String missingFieldsText(BuildContext context, Iterable<String> lines) {
  final list = lines.toList();
  if (list.length == 1) return list.single;
  final title = AppLocalization.get(context, 'missing_fields_title');
  return '$title\n${list.map((line) => '• $line').join('\n')}';
}

/// «رقم الجوال: مطلوب»: the field's name, then what is wrong in it.
String missingFieldLine(
  FormFieldState<Object?> field, {
  Map<Key, String> names = const {},
}) {
  final name = fieldNameOf(field, names: names);
  final error = field.errorText?.trim() ?? '';
  if (name == null || name.isEmpty) return error;
  return error.isEmpty ? name : '$name: $error';
}

/// The name the screen shows for [field]: the one given for its key, or
/// else the label of its decoration (the hint when it has no label).
String? fieldNameOf(
  FormFieldState<Object?> field, {
  Map<Key, String> names = const {},
}) {
  final named = names[field.widget.key];
  if (named != null) return _clean(named);
  String? found;
  void visit(Element element) {
    if (found != null) return;
    final widget = element.widget;
    if (widget is InputDecorator) {
      final decoration = widget.decoration;
      final label = decoration.label;
      found =
          decoration.labelText ??
          (label is Text ? label.data : null) ??
          decoration.hintText;
      return;
    }
    element.visitChildElements(visit);
  }

  final root = field.context;
  if (root is Element) root.visitChildElements(visit);
  final label = found;
  return label == null ? null : _clean(label);
}

/// Without the star or the colon a label may end with.
String _clean(String label) =>
    label.replaceAll(RegExp(r'[\s*:：]+$'), '').trim();

typedef _Missing = ({String text, BuildContext? at, double top, int order});

/// The fields and the items from the top of the screen down; what has no
/// place on the screen comes last, in the order given.
List<_Missing> _inScreenOrder(
  Set<FormFieldState<Object?>> invalid,
  List<MissingItem> items,
  Map<Key, String> names,
) {
  final all = <_Missing>[];
  void add(String text, BuildContext? at) {
    if (text.trim().isEmpty) return;
    all.add((text: text, at: at, top: _topOf(at), order: all.length));
  }

  for (final field in invalid) {
    add(missingFieldLine(field, names: names), field.context);
  }
  for (final item in items) {
    add(item.text, item.at);
  }
  all.sort((a, b) {
    final byPlace = a.top.compareTo(b.top);
    return byPlace != 0 ? byPlace : a.order.compareTo(b.order);
  });
  return all;
}

double _topOf(BuildContext? at) {
  if (at == null || !at.mounted) return double.infinity;
  final box = at.findRenderObject();
  if (box is! RenderBox || !box.attached || !box.hasSize) {
    return double.infinity;
  }
  return box.localToGlobal(Offset.zero).dy;
}

/// Room above a field for its label, when that is a text over it.
const double _labelRoom = 40;

/// Scrolls only as far as needed to bring [at] into view, with its label.
Future<void> _reveal(BuildContext at) async {
  const duration = Duration(milliseconds: 250);
  final box = at.findRenderObject();
  final position = Scrollable.maybeOf(at)?.position;
  final viewport = box == null ? null : RenderAbstractViewport.maybeOf(box);
  if (box != null && box.attached && position != null && viewport != null) {
    final top = viewport.getOffsetToReveal(box, 0).offset - _labelRoom;
    if (top < position.pixels) {
      await position.animateTo(
        math.max(position.minScrollExtent, top),
        duration: duration,
        curve: Curves.ease,
      );
    }
  }
  if (!at.mounted) return;
  await Scrollable.ensureVisible(
    at,
    duration: duration,
    alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
  );
}
