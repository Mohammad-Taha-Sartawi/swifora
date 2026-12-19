// Writes Swifora's own notification sound, «طلب جديد» (the owner's choice,
// 2026-12-18; the sound of every notification on Android and iPhone):
// four rising marimba notes (G5 B5 D6 G6), played twice, 1.5 s, 44.1 kHz
// 16-bit mono PCM, to
//   android/app/src/main/res/raw/new_order.wav  (channels in MainActivity.kt)
//   ios/Runner/new_order.wav                    (named in every iPhone push)
// Made here rather than taken from elsewhere, so its origin and licence are
// plain. Run from the project root after changing it:
//   node tool/generate_swifora_sound.js
// Keep the file name: Android channels on phones point at it.
const fs = require('fs');

const SR = 44100;
const note = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
// [ratio, amplitude, decay seconds]: a marimba-like bar.
const MARIMBA = [[1, 1, 0.28], [3.9, 0.3, 0.05], [9.2, 0.08, 0.015]];

function tone(out, { at, midi, dur = 0.9, gain }) {
  const f = note(midi);
  const start = Math.floor(at * SR);
  const len = Math.floor(dur * SR);
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SR;
    const attack = Math.min(1, t / 0.004); // no click
    let s = 0;
    for (const [ratio, amp, decay] of MARIMBA) s += amp * Math.sin(2 * Math.PI * f * ratio * t) * Math.exp(-t / decay);
    out[start + i] += gain * attack * s;
  }
}

function render() {
  const out = new Float32Array(Math.ceil(SR * 1.5));
  for (const at of [0, 0.55]) {
    [79, 83, 86, 91].forEach((midi, k) => tone(out, { at: at + k * 0.075, midi, gain: 0.5 + k * 0.05 }));
  }
  return out;
}

function wav(data) {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const scale = peak ? 0.89 / peak : 1;
  const fade = Math.floor(0.015 * SR); // 15 ms out: no click at the end
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(data.length * 2, 40);
  data.forEach((v, i) => {
    const tail = data.length - i < fade ? (data.length - i) / fade : 1;
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * scale * tail)) * 32767), 44 + i * 2);
  });
  return buf;
}

const bytes = wav(render());
for (const file of ['android/app/src/main/res/raw/new_order.wav', 'ios/Runner/new_order.wav']) {
  fs.writeFileSync(file, bytes);
  console.log(`${file}: ${bytes.length} bytes`);
}
