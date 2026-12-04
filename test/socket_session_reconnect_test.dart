// The server ended the live connection when the token it was opened with
// expired, although the app had renewed the session in the background
// since; the app read that as a revoked session and signed the driver or
// customer out mid-work. Now a disconnect by the server makes the app
// connect again (with the current token); only a refused handshake, or a
// server that keeps ending the connection, signs out.
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/socket_service.dart';

void main() {
  late SocketService socket;
  late int revoked;
  late int reconnects;

  setUp(() {
    socket = SocketService.forTest();
    revoked = 0;
    reconnects = 0;
    socket.onSessionRevoked.listen((_) => revoked += 1);
    socket.reconnectForTest = () => reconnects += 1;
  });

  Future<void> settle() => Future<void>.delayed(Duration.zero);

  test('a disconnect by the server reconnects instead of signing out',
      () async {
    socket.debugDisconnected('io server disconnect');
    await settle();

    expect(revoked, 0);
    expect(reconnects, 1);
  });

  test('a refused reconnect (session really revoked) signs out', () async {
    socket.debugDisconnected('io server disconnect');
    socket.debugConnectError('Invalid authentication');
    await settle();

    expect(reconnects, 1);
    expect(revoked, 1);
  });

  test('other disconnects (network, app closing) do nothing', () async {
    socket.debugDisconnected('transport close');
    socket.debugDisconnected('io client disconnect');
    socket.debugDisconnected('ping timeout');
    await settle();

    expect(revoked, 0);
    expect(reconnects, 0);
  });

  test('a server that keeps ending the connection signs out', () async {
    final start = DateTime(2026, 12, 4, 10);
    for (var i = 0; i < 3; i += 1) {
      socket.debugDisconnected(
        'io server disconnect',
        now: start.add(Duration(seconds: 10 * i)),
      );
    }
    await settle();
    expect(reconnects, 3);
    expect(revoked, 0);

    socket.debugDisconnected(
      'io server disconnect',
      now: start.add(const Duration(seconds: 40)),
    );
    await settle();
    expect(reconnects, 3);
    expect(revoked, 1);
  });

  test('disconnects far apart (one per token expiry) keep reconnecting',
      () async {
    final start = DateTime(2026, 12, 4, 10);
    for (var i = 0; i < 6; i += 1) {
      socket.debugDisconnected(
        'io server disconnect',
        now: start.add(Duration(hours: 12 * i)),
      );
    }
    await settle();

    expect(reconnects, 6);
    expect(revoked, 0);
  });
}
