// The sample audio served at /audio/sample/original.mp3 and
// /audio/sample/instrumental.mp3. The patch contract carries UTF-8 source
// only (no recorded or binary assets), so the build renders a short demo song
// into WAV bytes instead of shipping a licensed track: a 16-second C-major
// pop loop (pad chords, bass, drums and a lead part) synthesized
// deterministically below. original.mp3 is the full mix; instrumental.mp3 is
// the same mix without its lead part — what this site's own split would hand
// back for it. Because the audio is synthesized rather than licensed, the
// credit line beside the player says exactly that
// (components/native/SplitTool.tsx).

export const SAMPLE_RATE = 44100;
export const SAMPLE_SECONDS = 16;

// Deterministic PRNG so both routes render byte-identical mixes, build after
// build, and the instrumental differs from the original only by the lead.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear attack/release envelope over a note of `length` seconds. */
function envelope(t: number, attack: number, release: number, length: number): number {
  if (t < 0 || t > length) return 0;
  return Math.min(1, t / attack, (length - t) / release);
}

export function renderDemoTrack(withLead: boolean): ArrayBuffer {
  const sr = SAMPLE_RATE;
  const total = SAMPLE_SECONDS * sr;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const noise = mulberry32(0xc0ffee);
  const beat = 0.5; // 120 BPM
  const bar = beat * 4;

  // I–V–vi–IV in C, one chord per bar.
  const progression: number[][] = [
    [261.63, 329.63, 392.0], // C
    [392.0, 493.88, 587.33], // G
    [440.0, 523.25, 659.26], // Am
    [349.23, 440.0, 523.25], // F
  ];

  const addTone = (
    buf: Float32Array,
    freq: number,
    t0: number,
    dur: number,
    gain: number,
    partials: Array<[number, number]>,
    detune = 1,
  ): void => {
    const start = Math.max(0, Math.floor(t0 * sr));
    const end = Math.min(total, Math.ceil((t0 + dur) * sr));
    for (let i = start; i < end; i++) {
      const t = (i - start) / sr;
      const amp = envelope(t, 0.02, dur * 0.5, dur);
      let s = 0;
      for (const [mult, weight] of partials) {
        s += weight * Math.sin(2 * Math.PI * freq * mult * detune * t);
      }
      buf[i] += gain * amp * s;
    }
  };

  const addKick = (t0: number): void => {
    const start = Math.floor(t0 * sr);
    const end = Math.min(total, start + Math.floor(0.16 * sr));
    for (let i = start; i < end; i++) {
      const t = (i - start) / sr;
      const f = 40 + 90 * Math.exp(-t * 18);
      const s = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 22);
      left[i] += 0.5 * s;
      right[i] += 0.5 * s;
    }
  };

  const addSnare = (t0: number): void => {
    const start = Math.floor(t0 * sr);
    const end = Math.min(total, start + Math.floor(0.14 * sr));
    for (let i = start; i < end; i++) {
      const t = (i - start) / sr;
      const s = ((noise() * 2 - 1) * 0.7 + Math.sin(2 * Math.PI * 185 * t) * 0.3) * Math.exp(-t * 26);
      left[i] += 0.3 * s;
      right[i] += 0.3 * s;
    }
  };

  const addHat = (t0: number): void => {
    const start = Math.floor(t0 * sr);
    const end = Math.min(total, start + Math.floor(0.05 * sr));
    let prev = 0;
    for (let i = start; i < end; i++) {
      const t = (i - start) / sr;
      const n = noise() * 2 - 1;
      const s = (n - prev) * Math.exp(-t * 60);
      prev = n;
      left[i] += 0.12 * s;
      right[i] += 0.12 * s;
    }
  };

  const addLead = (buf: Float32Array, freq: number, t0: number, dur: number, gain: number, detune: number): void => {
    const start = Math.max(0, Math.floor(t0 * sr));
    const end = Math.min(total, Math.ceil((t0 + dur) * sr));
    for (let i = start; i < end; i++) {
      const t = (i - start) / sr;
      const vibrato = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t);
      const phase = (freq * detune * vibrato * t) % 1;
      const tri = 4 * Math.abs(phase - 0.5) - 1;
      buf[i] += gain * envelope(t, 0.03, 0.18, dur) * tri;
    }
  };

  const bars = Math.floor(SAMPLE_SECONDS / bar);
  const motif = [0, 2, 1, 2]; // one lead note per beat, chord-tone degrees
  const widths: Array<[Float32Array, number]> = [
    [left, 1.0008],
    [right, 0.9992],
  ];
  for (let b = 0; b < bars; b++) {
    const chord = progression[b % 4];
    const t0 = b * bar;
    // pad
    for (const [buf, detune] of widths) {
      for (const freq of chord) {
        addTone(buf, freq, t0, bar, 0.14, [[1, 0.55], [2, 0.22], [3, 0.1]], detune);
      }
    }
    // bass: root and fifth, one pluck per beat
    for (let k = 0; k < 4; k++) {
      const freq = k % 2 === 0 ? chord[0] / 2 : chord[2] / 2;
      addTone(left, freq, t0 + k * beat, 0.42, 0.2, [[1, 0.85], [2, 0.15]]);
      addTone(right, freq, t0 + k * beat, 0.42, 0.2, [[1, 0.85], [2, 0.15]]);
    }
    // drums: kick on 1 and 3, snare on 2 and 4, hats on the offbeats
    addKick(t0);
    addKick(t0 + 2 * beat);
    addSnare(t0 + beat);
    addSnare(t0 + 3 * beat);
    for (let k = 0; k < 4; k++) addHat(t0 + k * beat + beat / 2);
    // lead: the part the split removes — present only in the original
    if (withLead) {
      for (let k = 0; k < 4; k++) {
        const freq = chord[motif[k]] * 2;
        addLead(left, freq, t0 + k * beat, 0.45, 0.13, 1.0006);
        addLead(right, freq, t0 + k * beat, 0.45, 0.13, 0.9994);
      }
    }
  }

  // normalize, then master fades so the loop starts and ends in silence
  let peak = 0;
  for (let i = 0; i < total; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const gain = peak > 0 ? 0.82 / peak : 1;
  const fadeIn = Math.floor(0.05 * sr);
  const fadeOut = Math.floor(0.4 * sr);
  for (let i = 0; i < total; i++) {
    let g = gain;
    if (i < fadeIn) g *= i / fadeIn;
    const toEnd = total - i;
    if (toEnd < fadeOut) g *= toEnd / fadeOut;
    left[i] *= g;
    right[i] *= g;
  }

  // 16-bit PCM WAV, stereo, built as a plain ArrayBuffer so the route
  // handlers can hand it straight to `new Response(...)` (a BodyInit).
  const bytes = 44 + total * 4;
  const out = new ArrayBuffer(bytes);
  const view = new DataView(out);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, total * 4, true);
  let o = 44;
  for (let i = 0; i < total; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(o, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(o + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    o += 4;
  }
  return out;
}
