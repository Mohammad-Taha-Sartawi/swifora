// Writes the new-order notification sound,
// android/app/src/main/res/raw/new_order.wav: two quick rising chimes
// (E6 then A6, each played twice), about 0.9 s, 16-bit mono PCM.
//
// The sound is made here rather than taken from elsewhere so its origin and
// licence are plain. Run from the project root after changing it:
//   dart run tool/generate_new_order_sound.dart
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

const sampleRate = 22050;

/// One chime: a sine with a soft overtone, a 5 ms attack and an
/// exponential decay, so it rings without clicking.
List<double> chime(double frequency, double seconds) {
  final count = (sampleRate * seconds).round();
  return List.generate(count, (i) {
    final t = i / sampleRate;
    final attack = math.min(1.0, t / 0.005);
    final decay = math.exp(-t * 9);
    final wave =
        math.sin(2 * math.pi * frequency * t) +
        0.3 * math.sin(2 * math.pi * frequency * 2 * t);
    return wave / 1.3 * attack * decay;
  });
}

List<double> silence(double seconds) =>
    List.filled((sampleRate * seconds).round(), 0.0);

Uint8List wav(List<double> samples, {double volume = 0.8}) {
  final data = ByteData(44 + samples.length * 2);
  void ascii(int offset, String text) {
    for (var i = 0; i < text.length; i++) {
      data.setUint8(offset + i, text.codeUnitAt(i));
    }
  }

  ascii(0, 'RIFF');
  data.setUint32(4, 36 + samples.length * 2, Endian.little);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  data.setUint32(16, 16, Endian.little); // PCM header size
  data.setUint16(20, 1, Endian.little); // PCM
  data.setUint16(22, 1, Endian.little); // mono
  data.setUint32(24, sampleRate, Endian.little);
  data.setUint32(28, sampleRate * 2, Endian.little); // bytes per second
  data.setUint16(32, 2, Endian.little); // bytes per sample
  data.setUint16(34, 16, Endian.little); // bits per sample
  ascii(36, 'data');
  data.setUint32(40, samples.length * 2, Endian.little);
  for (var i = 0; i < samples.length; i++) {
    final value = (samples[i] * volume * 32767).round().clamp(-32768, 32767);
    data.setInt16(44 + i * 2, value, Endian.little);
  }
  return data.buffer.asUint8List();
}

void main() {
  final samples = [
    ...chime(1318.5, 0.16),
    ...chime(1760.0, 0.24),
    ...silence(0.06),
    ...chime(1318.5, 0.16),
    ...chime(1760.0, 0.28),
  ];
  final file = File('android/app/src/main/res/raw/new_order.wav');
  file.parent.createSync(recursive: true);
  file.writeAsBytesSync(wav(samples));
  stdout.writeln('${file.path}: ${file.lengthSync()} bytes');
}
