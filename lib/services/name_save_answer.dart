/// What the server did with a new name. A driver's new name waits for the
/// team's approval (2026-12-24): the answer is still a success, with this code
/// and the name customers go on seeing.
class NameSaveAnswer {
  const NameSaveAnswer._(this.shownName);

  factory NameSaveAnswer.of(Object? body) {
    final waits = body is Map && body['code'] == 'NAME_WAITS_APPROVAL';
    return NameSaveAnswer._(waits ? (body['fullName'] ?? '').toString() : null);
  }

  /// The name still in use while the new one waits; null when it was saved.
  final String? shownName;

  bool get waitsForApproval => shownName != null;
}
