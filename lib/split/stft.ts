/**
 * STFT / iSTFT contract for the on-device split engine: periodic Hann
 * window, n_fft 4096, hop 1024, front-padded with N_FFT − HOP = 3072 zeros
 * (frames read the signal shifted, so real audio never sits on the Hann
 * ramp-in — unpadded, W² at sample 0 is ~1e-13 and the WOLA division there
 * amplifies float noise; the round-trip error measures 2.3 unpadded vs
 * 1e-15 padded). The tail is zero-padded so every frame is complete. The
 * inverse FFT divides by n, so an STFT→iSTFT round trip is unity gain and
 * masks that sum to 1 reproduce the mix exactly. checks/verify-split.mts
 * must pass before any engine change ships.
 */

export const NFFT = 4096;
export const HOP = 1024;
/** Front pad: frame f is computed on the signal prefixed with PAD zeros,
 *  i.e. frame f reads samples [f*HOP − PAD, f*HOP − PAD + NFFT). */
export const PAD = NFFT - HOP;
/** Modeled magnitude bins per frame: the first 1024 bins of the 2049-bin
 *  rfft (n_fft 4096) — the U-Nets see 1024 bins; bins 1024..2048 reuse the
 *  top modeled bin's mask. */
export const KEPT = NFFT / 4;
/** rfft bin count including Nyquist. */
export const NFB = NFFT / 2 + 1;
/** Frame rows per model input. */
export const SPLIT = 512;
/** Splits packed into one session run. */
export const CH = 4;
/** Wiener-mask epsilon (sherpa impl.h). */
export const EPS = 1e-10;
export const SR = 44100;

/** Frames needed for `length` samples: n = ceil((PAD + length) / HOP) — the
 *  model card's formula INCLUDING its ≤3 trailing frames. Those frames do
 *  contribute: without them the last ~HOP samples sit on a single frame
 *  whose Hann value falls toward 0, and the WOLA division there (divide by
 *  win² ≈ 1e-8) amplifies the FFT's absolute float noise to ~1e-3 — the
 *  measured "stems add back" error lived at sample length−2. With them the
 *  tail gets the interior envelope (Σ win² = 1.5) and the round trip holds
 *  ~1e-7, same as the padded front. */
export function framesFor(length: number): number {
  return Math.ceil((length + PAD) / HOP);
}

const twiddleCache = new Map<string, { cos: Float32Array; sin: Float32Array }>();
function twiddles(n: number, inverse: boolean) {
  const key = (inverse ? "i" : "f") + n;
  let t = twiddleCache.get(key);
  if (!t) {
    const cos = new Float32Array(n / 2);
    const sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      const a = ((inverse ? 2 : -2) * Math.PI * i) / n;
      cos[i] = Math.cos(a);
      sin[i] = Math.sin(a);
    }
    t = { cos, sin };
    twiddleCache.set(key, t);
  }
  return t;
}

export function fft(re: Float32Array, im: Float32Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tRe = re[i];
      re[i] = re[j];
      re[j] = tRe;
      const tIm = im[i];
      im[i] = im[j];
      im[j] = tIm;
    }
  }
  const { cos, sin } = twiddles(n, inverse);
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let base = 0; base < n; base += len) {
      for (let k = 0; k < half; k++) {
        const tw = k * step;
        const wRe = cos[tw];
        const wIm = sin[tw];
        const a = base + k;
        const b = a + half;
        const vRe = re[b] * wRe - im[b] * wIm;
        const vIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - vRe;
        im[b] = im[a] - vIm;
        re[a] += vRe;
        im[a] += vIm;
      }
    }
  }
  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }
}

const winCache = new Map<number, Float32Array>();
export function hannWindow(n = NFFT): Float32Array {
  let w = winCache.get(n);
  if (!w) {
    w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
    winCache.set(n, w);
  }
  return w;
}

/**
 * STFT frames [f0, f0+nFrames) of both channels into re/im laid out
 * [channel][frame][bin] over framesTotal frames. Samples beyond the signal
 * length read as silence, so the padded tail frames transform to zeros.
 */
export function stftInto(
  L: Float32Array,
  R: Float32Array,
  f0: number,
  nFrames: number,
  framesTotal: number,
  re: Float32Array,
  im: Float32Array,
): void {
  const win = hannWindow();
  const total = L.length;
  const bRe = new Float32Array(NFFT);
  const bIm = new Float32Array(NFFT);
  for (let c = 0; c < 2; c++) {
    const x = c === 0 ? L : R;
    for (let i = 0; i < nFrames; i++) {
      const gf = f0 + i;
      const start = gf * HOP - PAD;
      for (let j = 0; j < NFFT; j++) {
        const s = start + j;
        bRe[j] = s >= 0 && s < total ? x[s] * win[j] : 0;
        bIm[j] = 0;
      }
      fft(bRe, bIm, false);
      const base = (c * framesTotal + gf) * NFB;
      for (let k = 0; k < NFB; k++) {
        re[base + k] = bRe[k];
        im[base + k] = bIm[k];
      }
    }
  }
}

/** Chunked STFT: frames [f0, f0+nFrames) of both channels into re/im laid
 *  out [channel][localFrame][bin] — the destination is indexed by the local
 *  frame, so the caller feeds a small chunk buffer (istftInto is already
 *  local-indexed). Samples beyond the signal length read as silence. */
export function stftChunkInto(
  L: Float32Array,
  R: Float32Array,
  f0: number,
  nFrames: number,
  re: Float32Array,
  im: Float32Array,
): void {
  const win = hannWindow();
  const total = L.length;
  const bRe = new Float32Array(NFFT);
  const bIm = new Float32Array(NFFT);
  for (let c = 0; c < 2; c++) {
    const x = c === 0 ? L : R;
    for (let i = 0; i < nFrames; i++) {
      const gf = f0 + i;
      const start = gf * HOP - PAD;
      for (let j = 0; j < NFFT; j++) {
        const s = start + j;
        bRe[j] = s >= 0 && s < total ? x[s] * win[j] : 0;
        bIm[j] = 0;
      }
      fft(bRe, bIm, false);
      const base = (c * nFrames + i) * NFB;
      for (let k = 0; k < NFB; k++) {
        re[base + k] = bRe[k];
        im[base + k] = bIm[k];
      }
    }
  }
}

const bRe2 = new Float32Array(NFFT);
const bIm2 = new Float32Array(NFFT);

/**
 * Inverse transform of frames [f0, f0+nFrames) of one channel's complex
 * spectrogram, overlap-added into acc. The caller divides by the WOLA
 * envelope once, after all frames of all stems are accumulated.
 */
export function istftInto(
  specRe: Float32Array,
  specIm: Float32Array,
  nFrames: number,
  f0: number,
  acc: Float32Array,
): void {
  const win = hannWindow();
  const outLen = acc.length;
  for (let i = 0; i < nFrames; i++) {
    const start = (f0 + i) * HOP - PAD;
    if (start >= outLen) break;
    for (let k = 0; k < NFB; k++) {
      bRe2[k] = specRe[i * NFB + k];
      bIm2[k] = specIm[i * NFB + k];
    }
    for (let k = NFB; k < NFFT; k++) {
      bRe2[k] = bRe2[NFFT - k];
      bIm2[k] = -bIm2[NFFT - k];
    }
    fft(bRe2, bIm2, true);
    const j0 = Math.max(0, -start);
    const lim = Math.min(NFFT, outLen - start);
    for (let j = j0; j < lim; j++) acc[start + j] += bRe2[j] * win[j];
  }
}

/**
 * WOLA envelope over framesTotal frames — computed ONCE for the whole output,
 * never accumulated per stem (a shared accumulator multiplied by the stem
 * count was a 1/4-gain bug in the first draft of this pipeline).
 */
export function envelopeFor(total: number, framesTotal: number): Float32Array {
  const win = hannWindow();
  const env = new Float32Array(total);
  for (let f = 0; f < framesTotal; f++) {
    const start = f * HOP - PAD;
    if (start >= total) break;
    const j0 = Math.max(0, -start);
    const lim = Math.min(NFFT, total - start);
    for (let j = j0; j < lim; j++) env[start + j] += win[j] * win[j];
  }
  return env;
}
