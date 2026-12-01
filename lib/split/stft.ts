/**
 * STFT / iSTFT matching the exported Demucs graph's conventions exactly
 * (validated against torch: stft windowed-rfft x STFT_SCALE, roundtrip 1.3e-15):
 * - torch.stft(..., hann_periodic(4096), hop 1024, normalized=True, center=True, pad_mode="reflect")
 *   then the Nyquist bin is dropped -> 2048 bins.
 * - torch.istft(..., normalized=True, center=True, length): zero Nyquist restored,
 *   window-overlap-add, divided by the w^2 envelope, cropped to `length`,
 *   scaled back up.
 */
import { fft } from "./fft";

export const NFFT = 4096;
export const HOP = 1024;
export const PAD = NFFT / 2;
export const STFT_SCALE = 1 / 64;
export const ISTFT_SCALE = 64;

let windowCache: Float32Array | null = null;

/** Hann window, periodic — exactly torch.hann_window(n). */
export function hannPeriodic(n = NFFT): Float32Array {
  if (windowCache && windowCache.length === n) return windowCache;
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
  windowCache = w;
  return w;
}

export function framesFor(length: number): number {
  return 1 + Math.floor(length / HOP);
}

/** Reflect padding, torch pad_mode="reflect" (edge sample not repeated, period 2(n-1)). */
export function reflectPad(x: Float32Array, pad: number): Float32Array {
  const n = x.length;
  const out = new Float32Array(n + 2 * pad);
  const p = 2 * (n - 1);
  for (let i = -pad; i < n + pad; i++) {
    let m = i % p;
    if (m < 0) m += p;
    if (m >= n) m = p - m;
    out[i + pad] = x[m];
  }
  return out;
}

export type Tick = (frac: number) => Promise<void>;

/**
 * Magnitude input for the graph: Float32Array laid out [1, 4, 2048, frames]
 * with (c*2 + ri) on axis 1 (re then im per channel), k over 2048 kept bins,
 * f over frames. `channels` = [left, right], each exactly `length` samples.
 */
export async function stftMag(
  channels: [Float32Array, Float32Array],
  length: number,
  tick?: Tick,
): Promise<Float32Array> {
  const frames = framesFor(length);
  const win = hannPeriodic();
  const out = new Float32Array(4 * 2048 * frames);
  const bufRe = new Float32Array(NFFT);
  const bufIm = new Float32Array(NFFT);
  for (let c = 0; c < 2; c++) {
    const padded = reflectPad(channels[c], PAD);
    for (let f = 0; f < frames; f++) {
      const start = f * HOP;
      for (let i = 0; i < NFFT; i++) {
        bufRe[i] = padded[start + i] * win[i];
        bufIm[i] = 0;
      }
      fft(bufRe, bufIm, false);
      const reBase = c * 2 * 2048 * frames;
      const imBase = (c * 2 + 1) * 2048 * frames;
      for (let k = 0; k < 2048; k++) {
        out[reBase + k * frames + f] = bufRe[k] * STFT_SCALE;
        out[imBase + k * frames + f] = bufIm[k] * STFT_SCALE;
      }
      if (tick && f % 56 === 55) await tick((c * frames + f + 1) / (2 * frames));
    }
  }
  return out;
}

/**
 * Inverse spectro domain -> time domain: Float32Array [stems*2*length],
 * (s*2 + ch)*length + t. `zc` laid out [stems, 2, 2, 2048, frames]:
 * (((s*2+ch)*2+ri)*2048 + k)*frames + f.
 */
export async function ispec(
  zc: Float32Array,
  stems: number,
  frames: number,
  length: number,
  outBuf?: Float32Array,
  tick?: Tick,
): Promise<Float32Array> {
  const win = hannPeriodic();
  const total = length + 2 * PAD;
  const out = outBuf && outBuf.length === stems * 2 * length ? outBuf : new Float32Array(stems * 2 * length);
  out.fill(0);
  // w^2 envelope (identical for every stem/channel)
  let env = envelopeCache.get(frames);
  if (!env) {
    env = new Float32Array(total);
    for (let f = 0; f < frames; f++) {
      const start = f * HOP;
      for (let i = 0; i < NFFT; i++) env[start + i] += win[i] * win[i];
    }
    envelopeCache.set(frames, env);
  }
  const bufRe = new Float32Array(NFFT);
  const bufIm = new Float32Array(NFFT);
  for (let s = 0; s < stems; s++) {
    for (let ch = 0; ch < 2; ch++) {
      const acc = new Float32Array(total);
      const base = (s * 2 + ch) * 2 * 2048 * frames;
      const imBase = base + 2048 * frames;
      for (let f = 0; f < frames; f++) {
        const start = f * HOP;
        for (let k = 0; k < 2048; k++) {
          bufRe[k] = zc[base + k * frames + f];
          bufIm[k] = zc[imBase + k * frames + f];
        }
        bufRe[2048] = 0;
        bufIm[2048] = 0;
        for (let k = 2049; k < NFFT; k++) {
          bufRe[k] = bufRe[NFFT - k];
          bufIm[k] = -bufIm[NFFT - k];
        }
        fft(bufRe, bufIm, true);
        for (let i = 0; i < NFFT; i++) acc[start + i] += bufRe[i] * win[i];
        if (tick && f % 56 === 55) await tick(f / frames);
      }
      const oBase = (s * 2 + ch) * length;
      for (let t = 0; t < length; t++) {
        const e = env[PAD + t];
        out[oBase + t] = e > 1e-8 ? (acc[PAD + t] / e) * ISTFT_SCALE : 0;
      }
    }
  }
  return out;
}

const envelopeCache = new Map<number, Float32Array>();
