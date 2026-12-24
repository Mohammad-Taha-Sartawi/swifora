import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// Where one kind of paper stands: [arrived], [missing], or a licence that
/// ran out with no newer picture ([expired]).
enum PaperState { arrived, missing, expired }

/// A paper the driver sent himself from the app.
class MyPaper {
  const MyPaper({required this.id, required this.contentType, this.uploadedAt});

  final String id;
  final String contentType;
  final DateTime? uploadedAt;

  bool get isPicture => contentType.startsWith('image/');
}

/// One kind of paper («رخصة القيادة»…), as the driver sees it. What the team
/// added shows only in [state].
class DriverPaper {
  const DriverPaper({
    required this.kind,
    required this.label,
    required this.required,
    required this.state,
    this.mine = const [],
  });

  final String kind;

  /// The server's Arabic name, for a kind this app has no words for.
  final String label;
  final bool required;
  final PaperState state;
  final List<MyPaper> mine;

  factory DriverPaper.fromJson(Map<String, dynamic> json) => DriverPaper(
    kind: json['kind']?.toString() ?? '',
    label: json['label']?.toString() ?? '',
    required: json['required'] == true,
    state: PaperState.values.asNameMap()[json['state']] ?? PaperState.missing,
    mine: [
      for (final paper in (json['mine'] as List? ?? const []).whereType<Map>())
        MyPaper(
          id: paper['id']?.toString() ?? '',
          contentType: paper['contentType']?.toString() ?? '',
          uploadedAt: DateTime.tryParse(paper['uploadedAt']?.toString() ?? ''),
        ),
    ],
  );
}

/// The team's last day for the papers still missing: after [day] no new
/// orders come until they arrive ([frozen]).
class PapersDue {
  const PapersDue({
    required this.day,
    required this.frozen,
    this.missing = const [],
  });

  /// YYYY-MM-DD.
  final String day;
  final bool frozen;

  /// The kinds still missing; empty where the server does not say them.
  final List<String> missing;

  /// The day as the app writes days (DD/MM/YYYY).
  String get dayText => day.split('-').reversed.join('/');

  static PapersDue? fromJson(Object? json) {
    if (json is! Map || (json['day']?.toString() ?? '').isEmpty) return null;
    final missing = json['missing'];
    return PapersDue(
      day: json['day'].toString(),
      frozen: json['frozen'] == true,
      missing: missing is List ? missing.map((k) => '$k').toList() : const [],
    );
  }
}

class DriverPapers {
  const DriverPapers({required this.papers, this.due});

  final List<DriverPaper> papers;
  final PapersDue? due;

  factory DriverPapers.fromJson(Object? json) {
    final data = json is Map ? json : const {};
    return DriverPapers(
      papers: [
        for (final paper
            in (data['papers'] as List? ?? const []).whereType<Map>())
          DriverPaper.fromJson(Map<String, dynamic>.from(paper)),
      ],
      due: PapersDue.fromJson(data['due']),
    );
  }
}

/// «وثائقي»: the signed-in driver's own papers (routes/driverPapers.js).
class DriverPapersService {
  Dio? _client;

  Dio get _dio => _client ??= MobileApiClient.create(baseUrl: ApiConfig.apiUrl);

  Options _options(String token, [ResponseType? type]) =>
      Options(headers: {'Authorization': 'Bearer $token'}, responseType: type);

  Future<DriverPapers> load(String token) async {
    final response = await _dio.get('/users/papers', options: _options(token));
    return DriverPapers.fromJson(response.data);
  }

  /// Sends [bytes] as the paper [kind]; answers the page as it is now.
  Future<DriverPapers> send(String token, String kind, Uint8List bytes) async {
    // Named by its content: a gallery may name a PNG «.jpg», and the server
    // refuses a file that is not what it says.
    final type = bytes.length > 1 && bytes[0] == 0x89 && bytes[1] == 0x50
        ? 'png'
        : 'jpeg';
    final response = await _dio.post(
      '/users/papers',
      data: FormData.fromMap({
        'kind': kind,
        'file': MultipartFile.fromBytes(
          bytes,
          filename: 'paper.$type',
          contentType: DioMediaType('image', type),
        ),
      }),
      options: _options(token),
    );
    return DriverPapers.fromJson(response.data);
  }

  /// The picture of a paper he sent himself.
  Future<Uint8List> picture(String token, String id) async {
    final response = await _dio.get<List<int>>(
      '/users/papers/${Uri.encodeComponent(id)}/file',
      options: _options(token, ResponseType.bytes),
    );
    return Uint8List.fromList(response.data ?? const []);
  }
}
