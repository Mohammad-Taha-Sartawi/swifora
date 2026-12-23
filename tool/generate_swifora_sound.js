// Writes Swifora's own notification sounds, «توقيع سويفورا» (the owner's
// choice, 2026-12-23): three strikes on the rhythm of the name,
// سوي - فو - را, the last one long and open.
//   swifora_order.wav   a new order, for a driver or a store: the three
//                       strikes twice, the second time higher (2.9 s)
//   swifora_notice.wav  every other notification: once (1.6 s)
// 44.1 kHz 16-bit mono PCM, to android/app/src/main/res/raw (channels in
// NotificationChannels.kt) and ios/Runner (named in every iPhone push).
// Made here rather than taken from elsewhere, so their origin and licence
// are plain. Run from the project root after changing them:
//   node tool/generate_swifora_sound.js
// A different sound needs new Android channel ids, here and on the server:
// a channel keeps the sound it was created with.
const fs = require('fs');

const SR = 44100;
const TAU = 2 * Math.PI;
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const silence = (seconds) => new Float64Array(Math.round(seconds * SR));

/** Adds [voice] (seconds since its start -> level) to [out], ending softly. */
function add(out, at, seconds, voice) {
  const start = Math.round(at * SR);
  const length = Math.min(out.length - start, Math.round(seconds * SR));
  for (let i = 0; i < length; i++) out[start + i] += voice(i / SR) * Math.min(1, (length - i) / 400);
}

/** A bright plucked note that softens as it rings. */
function pluck(out, at, midi, gain, decay, bright) {
  const f = hz(midi);
  add(out, at, decay * 5, (t) => {
    const level = Math.exp(-t / decay) * Math.min(1, t / 0.002);
    const edge = bright * Math.exp(-t / (decay * 0.28));
    return gain * level * (
      Math.sin(TAU * f * t + edge * Math.sin(TAU * f * 2 * t))
      + 0.35 * Math.sin(TAU * f * 1.004 * t + edge * 0.6 * Math.sin(TAU * f * 3 * t))
      + 0.18 * Math.sin(TAU * f * 2 * t)
    );
  });
}

/** A soft wide chord under the last strike. */
function pad(out, at, notes, gain, decay) {
  for (const midi of notes) {
    const f = hz(midi);
    add(out, at, decay * 4, (t) => {
      const level = Math.min(1, t / 0.012) * Math.exp(-t / decay);
      let s = 0;
      for (let k = 1; k <= 7; k++) {
        for (const detune of [0.996, 1, 1.004]) {
          s += Math.sin(TAU * f * detune * k * t + k) * Math.exp(-(k - 1) * (0.35 + t * 4)) / k;
        }
      }
      return gain * level * s / 3;
    });
  }
}

/** A deep hit, with a click a phone's small speaker can play. */
function thump(out, at, gain) {
  let phase = 0;
  add(out, at, 0.32, (t) => {
    phase += TAU * (62 + 148 * Math.exp(-t / 0.028)) / SR;
    return gain * Math.exp(-t / 0.09) * (Math.tanh(2.2 * Math.sin(phase)) * 0.8)
      + gain * 0.35 * Math.exp(-t / 0.006) * Math.sin(TAU * 1750 * t);
  });
}

/** سوي - فو - را, [up] semitones higher. */
function signature(out, at, gain = 1, up = 0) {
  pluck(out, at, 79 + up, 0.75 * gain, 0.12, 2.5);
  pluck(out, at + 0.13, 76 + up, 0.8 * gain, 0.12, 2.5);
  thump(out, at + 0.33, 0.55 * gain);
  pluck(out, at + 0.33, 84 + up, gain, 0.34, 3.2);
  pad(out, at + 0.33, [72 + up, 79 + up, 83 + up], 0.16 * gain, 0.3);
}

function room(dry, wet) {
  const sum = new Float64Array(dry.length);
  for (const [delay, feedback] of [[1557, 0.74], [1617, 0.73], [1491, 0.75], [1422, 0.76], [1277, 0.77]]) {
    const comb = new Float64Array(dry.length);
    let low = 0;
    for (let i = 0; i < dry.length; i++) {
      low = low * 0.35 + (i >= delay ? comb[i - delay] : 0) * 0.65;
      comb[i] = dry[i] + feedback * low;
      sum[i] += comb[i] - dry[i];
    }
  }
  let tail = sum;
  for (const delay of [225, 556]) {
    const next = new Float64Array(tail.length);
    for (let i = 0; i < tail.length; i++) {
      next[i] = -0.5 * tail[i] + (i >= delay ? tail[i - delay] + 0.5 * next[i - delay] : 0);
    }
    tail = next;
  }
  return dry.map((v, i) => v + wet * tail[i]);
}

function wav(data) {
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const fade = Math.round(0.12 * SR); // no click at the end
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(data.length * 2, 40);
  data.forEach((v, i) => {
    const level = Math.tanh(1.5 * v / peak) / Math.tanh(1.5);
    buf.writeInt16LE(Math.round(level * 0.89 * Math.min(1, (data.length - i) / fade) * 32767), 44 + i * 2);
  });
  return buf;
}

const notice = silence(1.6);
signature(notice, 0);

const order = silence(2.9);
signature(order, 0);
signature(order, 0.95, 1.05, 2);
for (const [at, midi] of [[1.62, 86], [1.75, 90], [1.88, 93]]) pluck(order, at, midi, 0.55, 0.2, 2);

for (const [name, sound] of [['swifora_notice', notice], ['swifora_order', order]]) {
  const bytes = wav(room(sound, 0.05));
  for (const folder of ['android/app/src/main/res/raw', 'ios/Runner']) {
    fs.writeFileSync(`${folder}/${name}.wav`, bytes);
    console.log(`${folder}/${name}.wav: ${bytes.length} bytes`);
  }
}
