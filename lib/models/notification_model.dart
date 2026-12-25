class NotificationModel {
  final String id;
  final String orderId;
  final String type;

  /// Which of the server's notices it is ('papers_refused'), to open its page
  /// by; empty from an older server, or for one written by hand.
  final String notice;
  final String title;
  final String body;
  final bool read;
  final bool pinned;

  /// The user already confirmed this broadcast's pop-up.
  final bool acknowledged;
  final String createdAt;

  /// A group message's picture, and its button: what it opens and its words
  /// (the owner, 2026-12-24). Empty when it has none.
  final String image;
  final String link;
  final String buttonLabel;

  NotificationModel({
    required this.id,
    required this.orderId,
    required this.type,
    this.notice = '',
    required this.title,
    required this.body,
    required this.read,
    required this.createdAt,
    this.pinned = false,
    this.acknowledged = false,
    this.image = '',
    this.link = '',
    this.buttonLabel = '',
  });

  factory NotificationModel.fromJson(Map<String, dynamic> json) {
    return NotificationModel(
      id: json['_id']?.toString() ?? '',
      orderId: json['orderId']?.toString() ?? '',
      type: json['type'] ?? '',
      notice: json['notice']?.toString() ?? '',
      title: json['title'] ?? '',
      body: json['body'] ?? '',
      read: json['read'] ?? false,
      pinned: json['pinned'] ?? false,
      acknowledged: json['acknowledgedAt'] != null,
      createdAt: json['createdAt']?.toString() ?? '',
      image: json['image']?.toString() ?? '',
      link: json['link']?.toString() ?? '',
      buttonLabel: json['buttonLabel']?.toString() ?? '',
    );
  }
}
