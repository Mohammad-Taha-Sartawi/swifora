import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';
import 'vehicle_papers.dart';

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
  const DriverPapers({
    required this.papers,
    this.due,
    this.state,
    this.vehicleType = '',
    this.vehicleLabel = '',
    this.licenceDay = '',
    this.licenceOver = false,
    this.missing = const [],
    this.submission,
    this.choices = const [],
  });

  final List<DriverPaper> papers;
  final PapersDue? due;

  /// Null from a server from before the driver chose his vehicle himself.
  final PapersState? state;

  /// What his file says now: the vehicle, its Arabic name (for one this app
  /// has no words for), and the day his licence ends.
  final String vehicleType;
  final String vehicleLabel;
  final String licenceDay;

  /// That day has passed: new orders are stopped for it, also while what he
  /// sent waits, until the team accepts the new licence.
  final bool licenceOver;

  /// What his file lacks: `vehicle_type` or a kind of paper.
  final List<String> missing;
  final PapersSubmission? submission;

  /// What he may choose. Empty from a server from before: there the papers
  /// are sent one by one.
  final List<VehicleChoice> choices;

  factory DriverPapers.fromJson(Object? json) {
    final data = json is Map ? json : const {};
    final vehicle = data['vehicle'] is Map ? data['vehicle'] as Map : const {};
    return DriverPapers(
      state: PapersState.of(data['state']),
      vehicleType: vehicle['type']?.toString() ?? '',
      vehicleLabel: vehicle['label']?.toString() ?? '',
      licenceDay: vehicle['licenceDay']?.toString() ?? '',
      licenceOver: vehicle['licenceOver'] == true,
      missing: [
        for (final kind in data['missing'] as List? ?? const []) '$kind',
      ],
      submission: PapersSubmission.fromJson(data['submission']),
      choices: VehicleChoice.listFrom(data['choices']),
      papers: [
        for (final paper
            in (data['papers'] as List? ?? const []).whereType<Map>())
          DriverPaper.fromJson(Map<String, dynamic>.from(paper)),
      ],
      due: PapersDue.fromJson(data['due']),
    );
  }
}

/// A notice about his papers or his licence (missing, stopped for them,
/// accepted, refused, ending): it opens «وثائقي». [notice] is what the server
/// sent with it; one that does not name the notice is known by its title.
bool isPapersNotice(Map<String, dynamic> notice) {
  if (notice['type'] != 'account_status') return false;
  final name = notice['notice']?.toString() ?? '';
  if (name.isNotEmpty) {
    return name.startsWith('papers_') || name.startsWith('licence_');
  }
  final title = notice['title']?.toString() ?? '';
  return title.contains('وثائق') || title.contains('رخصتك');
}

/// «وثائقي»: the signed-in driver's own papers (routes/driverPapers.js).
class DriverPapersService {
  Dio? _client;

  Dio get _dio => _client ??= MobileApiClient.create(baseUrl: ApiConfig.apiUrl);

  Options _options(String token, [ResponseType? type]) =>
      Options(headers: {'Authorization': 'Bearer $token'}, responseType: type);

  Future<DriverPapers> load(String token) async {
    final response = await _dio.get(
      '/users/papers',
      // This app sends the vehicle with its papers: the owner sees whose app
      // cannot yet.
      queryParameters: {'form': '1'},
      options: _options(token),
    );
    return DriverPapers.fromJson(response.data);
  }

  /// Sends the vehicle and its papers together, in place of what still
  /// waits; answers the page as it is now.
  Future<DriverPapers> submit(
    String token,
    VehiclePapers papers, {
    void Function(double)? onProgress,
    CancelToken? cancel,
  }) async {
    final response = await _dio.post(
      '/users/papers/submission',
      data: papers.toForm(),
      options: papersOptions(headers: _options(token).headers),
      onSendProgress: papersProgress(onProgress),
      cancelToken: cancel,
    );
    return DriverPapers.fromJson(response.data);
  }

  /// Sends [bytes] as the paper [kind]; answers the page as it is now.
  Future<DriverPapers> send(String token, String kind, Uint8List bytes) async {
    final response = await _dio.post(
      '/users/papers',
      data: FormData.fromMap({'kind': kind, 'file': paperFile(bytes)}),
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
