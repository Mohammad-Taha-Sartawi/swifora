/// Why the session ended, kept for the sign-in screen (the owner,
/// 2026-12-16): the team froze or deleted the account while the app was
/// open. The home screen goes back to sign-in at once; the sign-in screen
/// then shows the reason in the red window (widgets/ui/important_alert.dart)
/// instead of saying nothing.
enum ImportantNoticeKind { frozen, deleted }

class ImportantNotice {
  final ImportantNoticeKind kind;

  /// The server's own words (with the freeze reason), or empty.
  final String message;

  const ImportantNotice(this.kind, [this.message = '']);

  static ImportantNotice? _pending;

  /// Keeps [notice] until the sign-in screen takes it. A deletion is not
  /// replaced by a later freeze message.
  static void keep(ImportantNotice notice) {
    if (_pending?.kind == ImportantNoticeKind.deleted &&
        notice.kind != ImportantNoticeKind.deleted) {
      return;
    }
    _pending = notice;
  }

  /// The notice waiting to be shown, once.
  static ImportantNotice? take() {
    final notice = _pending;
    _pending = null;
    return notice;
  }

  /// What a refusal from the server says, by its `state`
  /// (services/accountFreeze.js): frozen or deleted, else null.
  static ImportantNoticeKind? kindOfState(Object? state) => switch (state) {
    'frozen' => ImportantNoticeKind.frozen,
    'deleted' => ImportantNoticeKind.deleted,
    _ => null,
  };
}
