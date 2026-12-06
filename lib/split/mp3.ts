// MP3 encoding for the split pipeline.
//
// The split worker calls encodeMp3 for every stem before the result lanes are
// shown, so each lane carries a ready MP3 download the moment it is visible.
// The encoder is LAME compiled to WebAssembly (wasm-media-encoders 0.7.0, MIT):
// the ES module build this file imports uses the package's own .wasm, which
// Next copies beside the code as a site asset — nothing is fetched from a CDN
// at run time. Where wasm cannot run, the maintained lamejs fork
// (@breezystack/lamejs) takes over, still before the result is returned.
//
// This module never touches the DOM: it is bundled into the split worker as
// well as reachable from the page.

// eslint-disable-next-line import/no-unresolved
import { createMp3Encoder } from "wasm-media-encoders";

export const MP3_KBPS = 128;

export const MP3_SAMPLE_RATE = 44100;

/**
 * Encode one stem to MP3 bytes (ID3-less MPEG frames). Tries the wasm encoder,
 * then the lamejs fallback. `onProgress` (0..1) is called as the frames are
 * produced so a worker can report a stage.
 */
export async function encodeMp3(
  channels: Float32Array[],
  sampleRate = MP3_SAMPLE_RATE,
  kbps = MP3_KBPS,
  onProgress?: (frac: number) => void,
): Promise<Uint8Array> {
  const chans = channels.length > 1 ? [channels[0], channels[1]] : [channels[0]];
  if (!chans[0] || chans[0].length === 0) throw new Error("no samples to encode");
  try {
    return await encodeWasm(chans, sampleRate, kbps, onProgress);
  } catch (err) {
    console.warn("split: wasm mp3 encoder unavailable, using lamejs", err);
  }
  return encodeLame(chans, sampleRate, kbps, onProgress);
}

type Mp3EncoderInstance = {
  configure: (opts: {
    sampleRate: number;
    channels: number;
    vbrQuality?: number;
    bitrate?: number;
  }) => void;
  encode: (channels: Float32Array[]) => Uint8Array;
  finalize: () => Uint8Array;
};

async function encodeWasm(
  channels: Float32Array[],
  sampleRate: number,
  kbps: number,
  onProgress?: (frac: number) => void,
): Promise<Uint8Array> {
  const enc = (await createMp3Encoder()) as Mp3EncoderInstance;
  enc.configure({ sampleRate, channels: channels.length, bitrate: kbps });
  const left = channels[0];
  const total = left.length;
  const step = Math.max(sampleRate, 1); // ~1 s of audio per encode() call
  type Piece = { src: Uint8Array; from: number; len: number };
  const pieces: Piece[] = [];
  let size = 0;
  const push = (buf: Uint8Array) => {
    if (!buf || buf.length === 0) return;
    // Owned by the encoder: copy.
    const copy = new Uint8Array(buf);
    pieces.push({ src: copy, from: 0, len: copy.length });
    size += copy.length;
  };
  for (let i = 0; i < total; i += step) {
    const end = Math.min(total, i + step);
    push(enc.encode(channels.map((c) => c.subarray(i, end))));
    if (size > 0 && onProgress) onProgress(end / total);
  }
  push(enc.finalize());
  if (size < 1024) throw new Error("mp3 wasm produced no audio");
  const out = new Uint8Array(size);
  let off = 0;
  for (const p of pieces) {
    out.set(p.src, off);
    off += p.len;
  }
  return out;
}

type LameCtor = new (ch: number, sr: number, kbps: number) => {
  encodeBuffer: (l: Int16Array, r?: Int16Array) => Uint8Array;
  flush: () => Uint8Array;
};

/** Fallback: the maintained lamejs fork, in yielding slices. */
async function encodeLame(
  channels: Float32Array[],
  sampleRate: number,
  kbps: number,
  onProgress?: (frac: number) => void,
): Promise<Uint8Array> {
  const mod = (await import("@breezystack/lamejs")) as {
    Mp3Encoder?: LameCtor;
    default?: { Mp3Encoder?: LameCtor };
  };
  const Mp3Encoder = mod.Mp3Encoder ?? mod.default?.Mp3Encoder;
  if (!Mp3Encoder) throw new Error("mp3 encoder unavailable");
  const left = channels[0];
  const right = channels[1] ?? channels[0];
  const enc = new Mp3Encoder(channels.length > 1 ? 2 : 1, sampleRate, kbps);
  const block = 1152 * 32;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const push = (buf: Uint8Array) => {
    if (buf && buf.length) {
      chunks.push(new Uint8Array(buf));
      total += buf.length;
    }
  };
  for (let i = 0; i < left.length; i += block) {
    const n = Math.min(block, left.length - i);
    const l = new Int16Array(n);
    const r = channels.length > 1 ? new Int16Array(n) : null;
    for (let j = 0; j < n; j++) {
      l[j] = to16(left[i + j]);
      if (r) r[j] = to16(right[i + j]);
    }
    push(r ? enc.encodeBuffer(l, r) : enc.encodeBuffer(l));
    if (onProgress && (i / block) % 8 === 7) onProgress((i + n) / left.length);
    // A worker has no DOM to paint; yielding there only slows the encode.
    if (typeof document !== "undefined" && (i / block) % 4 === 3) {
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  push(enc.flush());
  if (total < 1024) throw new Error("mp3 encode produced no audio");
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function to16(s: number): number {
  const v = s < -1 ? -1 : s > 1 ? 1 : s;
  return v < 0 ? v * 0x8000 : v * 0x7fff;
}
