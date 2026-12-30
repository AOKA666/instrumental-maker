/**
 * On-device stem separation engine — a repetition + transient spectral
 * separator that runs entirely in this tab on the CPU. No model download,
 * no runtime fetch, nothing is sent anywhere: the audio a visitor splits
 * never leaves the page. (The previous Spleeter ONNX engine shipped 79 MB
 * of fp16 weights, fetched them on first use and never finished on ordinary
 * hardware — it is gone; see .shipsite/memory.md.)
 *
 * Method, measured by checks/verify-split.mts (must pass before any engine
 * change ships):
 *  - STFT as lib/split/stft.ts: periodic Hann, n_fft 4096, hop 1024, front
 *    pad 3072 zeros, tail zero-padded. The mid channel (L+R)/2 magnitude
 *    spectrogram is the analysis signal.
 *  - Repeating background (REPET, Liutkus et al., IEEE/ACM TASLP 2014): a
 *    beat spectrum over log-spaced bands finds the repeating period; the
 *    background B is the per-bin median across the repeats of each period
 *    phase. Without a clear repetition the background falls back to a
 *    coarse phase-median grid (period clamped to frames/3), a long-term
 *    steady-state estimate.
 *  - Foreground F = max(0, mid − B): what does not repeat — lead vocals,
 *    foreground hooks — band-weighted to the vocal range.
 *  - Four-stem mode splits the accompaniment with a percussive/harmonic
 *    median filter (HPSS, Fitzgerald 2010): the broadband-flat median
 *    across frequency is the drums estimate; the harmonic remainder is
 *    split by a soft low-band window into bass and other.
 *  - Wiener-style soft masks built from those estimates are applied to the
 *    STEREO spectra; the masks sum to 1 at every bin, so the stems add back
 *    to the input song exactly (verified samplewise in verify-split.mts) —
 *    a real separation, not a near-silent residual. Masks multiply both
 *    channels of a bin alike, so each stem keeps the mix's stereo image.
 *  - iSTFT overlap-add divided once by a WOLA envelope (see envelopeFor).
 */

import {
  envelopeFor,
  fft,
  framesFor,
  hannWindow,
  HOP,
  istftInto,
  NFB,
  PAD,
  SR as STFT_SR,
} from "./stft";

const NFFT = (NFB - 1) * 2;

export const SR = STFT_SR;
export const SOURCES_4 = ["vocals", "drums", "bass", "other"] as const;

export class StopError extends Error {
  constructor() {
    super("The split was stopped.");
    this.name = "StopError";
  }
}

export class NotAudioError extends Error {
  constructor(message: string) {
    super(`not_audio: ${message}`);
    this.name = "NotAudioError";
  }
}

export interface DecodedAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/** Deadline for the native decode: a decoder that never answers must end in a
 * visible error inside the acceptance window, never a silent hang. */
const DECODE_TIMEOUT_MS = 20_000;

/** Stereo planes at SR from whatever buffer the decoder returned. A live
 * AudioContext usually decodes straight at (or near) SR; a browser that
 * still hands back another rate is resampled here in JS, so no native
 * rendering call is ever needed on this path. */
function resamplePlanes(decoded: AudioBuffer): { left: Float32Array; right: Float32Array } {
  const l0 = decoded.getChannelData(0);
  const r0 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : l0;
  if (decoded.sampleRate === SR) {
    return { left: Float32Array.from(l0), right: Float32Array.from(r0) };
  }
  const n = Math.max(1, Math.ceil((decoded.length * SR) / decoded.sampleRate));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const ratio = decoded.sampleRate / SR;
  const m = l0.length;
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.min(m - 1, pos | 0);
    const f = pos - i0;
    const i1 = i0 + 1 < m ? i0 + 1 : i0;
    left[i] = l0[i0] + (l0[i1] - l0[i0]) * f;
    right[i] = r0[i0] + (r0[i1] - r0[i0]) * f;
  }
  return { left, right };
}

/** Decode any browser-supported audio file to stereo 44.1 kHz (the engine's
 * rate). Decoding goes through a live AudioContext's decodeAudioData — the
 * exact path the rounds that measured ~5.5 s for the 55 s sample used on the
 * same ordinary-hardware browsers. Routing the decode through an
 * OfflineAudioContext (the round-8 patch) crawled past the deadline on those
 * same browsers, and the older OfflineAudioContext.startRendering() resample
 * never resolves on WebKit builds whose audio backend cannot render — so
 * this path never renders: a browser that decodes at another rate is
 * resampled in JS (resamplePlanes), and the decode itself is raced against a
 * deadline. */
export async function decodeAudio(file: File): Promise<DecodedAudio> {
  const ab = await file.arrayBuffer();
  const AC: typeof AudioContext | undefined =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) throw new NotAudioError("This browser cannot decode audio.");
  let ctx: AudioContext | null = null;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    ctx = new AC();
    const decoded = await Promise.race([
      ctx.decodeAudioData(ab),
      new Promise<never>((_, rej) => {
        deadline = setTimeout(
          () => rej(new NotAudioError("Decoding this file took too long and was stopped.")),
          DECODE_TIMEOUT_MS,
        );
      }),
    ]);
    if (decoded.duration < 0.05 || decoded.numberOfChannels < 1) {
      throw new NotAudioError("This file has no audible audio.");
    }
    const { left, right } = resamplePlanes(decoded);
    return {
      left,
      right,
      sampleRate: SR,
      duration: left.length / SR,
    };
  } catch (err) {
    if (err instanceof NotAudioError) throw err;
    throw new NotAudioError("This file could not be decoded as audio.");
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
    // Fire-and-forget, never awaited: the decode has settled and the planes
    // are ours, so a slow or wedged close() must not hold the result back —
    // an awaited audio promise is exactly the never-resolving kind the
    // WebKit hang taught this pipeline to avoid.
    if (ctx && typeof ctx.close === "function") {
      try {
        void ctx.close().catch(() => {});
      } catch {
        /* close is best-effort only */
      }
    }
  }
}

export type Stage = "separating" | "finishing";

export interface ProgressInfo {
  stage: Stage;
  frac: number;
  seg?: number;
  segs?: number;
  etaSec?: number;
}

export interface SeparatedStems {
  sampleRate: number;
  /** 2-stem mode: ["instrumental", "vocals"]; 4-stem: SOURCES_4. */
  names: string[];
  /** (lane * 2 + channel) * length + t, lane order = names order */
  channels: Float32Array[];
  length: number;
}

// Yields between chunks without touching the timer queues: setTimeout is
// clamped to >=1 s (and to once a minute after five minutes) in hidden or
// heavily shared pages — exactly where the split crawled for QA — while a
// MessageChannel macrotask always runs at full speed, in every engine.
const yieldToUi = (): Promise<void> => {
  if (typeof MessageChannel === "function") {
    return new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        ch.port2.close();
        resolve();
      };
      ch.port2.postMessage(0);
    });
  }
  return new Promise<void>((r) => setTimeout(r, 0));
};

const CHUNK = 256; // frames per yielded chunk
const EPSM = 1e-12; // Wiener floor: keeps masks finite in near-silence
// How hard centre content is pulled into the vocals stem: the mask is
// wVoc(k) * coherence^2 * CENTER_GAIN, so a little above 1 makes an in-phase
// lead vocal (coherence ~1) mostly leave the instrumental while a slightly
// decorrelated one still gets a share.
const CENTER_GAIN = 1.25;
const NBAND = 40; // beat-spectrum bands
const PERC_HALF = 15; // HPSS median-across-frequency half-window (31 bins ≈ 334 Hz)

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Chunked STFT into re/im laid out [channel][localFrame][bin]. */
function stftChunk(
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

/** Median of the first n values of buf, in place. */
function medianOf(buf: Float32Array, n: number): number {
  const view = buf.subarray(0, n);
  view.sort();
  const mid = n >> 1;
  return n % 2 === 1 ? view[mid] : 0.5 * (view[mid - 1] + view[mid]);
}

/** Sorted sliding window across frequency: percussive (HPSS) estimate of one frame row. */
function percussiveRow(row: number, out: Float32Array, wbuf: Float32Array): void {
  const wsize = 2 * PERC_HALF + 1;
  const at = (k: number) => {
    const idx = k < 0 ? 0 : k >= NFB ? NFB - 1 : k;
    return B[row + idx];
  };
  for (let j = 0; j < wsize; j++) wbuf[j] = at(j - PERC_HALF);
  wbuf.sort();
  out[0] = wbuf[PERC_HALF];
  for (let k = 1; k < NFB; k++) {
    // remove the bin leaving the window, add the one entering it
    const leaving = at(k - 1 - PERC_HALF);
    let lo = 0;
    let hi = wsize;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (wbuf[mid] < leaving) lo = mid + 1;
      else hi = mid;
    }
    wbuf.copyWithin(lo, lo + 1);
    const entering = at(k + PERC_HALF);
    lo = 0;
    hi = wsize - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (wbuf[mid] < entering) lo = mid + 1;
      else hi = mid;
    }
    wbuf.copyWithin(lo + 1, lo);
    wbuf[lo] = entering;
    out[k] = wbuf[PERC_HALF];
  }
}

// module-scope analysis buffers (single engine runs per tab; sized per run)
let B = new Float32Array(0); // repeating-background magnitude
let F = new Float32Array(0); // foreground magnitude (max(0, mid − B))

/**
 * Split a stereo mix on the visitor's device. left/right must be the same
 * length at 44.1 kHz. stems "2" → instrumental + vocals, stems "4" →
 * vocals, drums, bass, other. The masks sum to 1 at every bin, so the stems
 * add back to the mix exactly.
 */
export async function separate(
  left: Float32Array,
  right: Float32Array,
  opts: {
    stems?: "2" | "4";
    onProgress?: (p: ProgressInfo) => void;
    shouldStop?: () => boolean;
  } = {},
): Promise<SeparatedStems> {
  const mode = opts.stems ?? "4";
  const nOut = mode === "2" ? 2 : 4;
  const total = left.length;
  const frames = framesFor(total);
  if (frames < 4) throw new NotAudioError("This recording is too short to split.");
  const stopped = () => opts.shouldStop?.() ?? false;

  const t0 = Date.now();
  const report = (frac: number, etaSec?: number) =>
    opts.onProgress?.({ stage: "separating", frac, etaSec });

  try {
  // ---- pass 1: mid-channel magnitude spectrogram -------------------------
  const M = new Float32Array(frames * NFB);
  const re = new Float32Array(2 * CHUNK * NFB);
  const im = new Float32Array(2 * CHUNK * NFB);
  for (let f0 = 0; f0 < frames; f0 += CHUNK) {
    if (stopped()) throw new StopError();
    const nF = Math.min(CHUNK, frames - f0);
    stftChunk(left, right, f0, nF, re, im);
    for (let i = 0; i < nF; i++) {
      const bl = i * NFB;
      const br = (nF + i) * NFB;
      const dst = (f0 + i) * NFB;
      for (let k = 0; k < NFB; k++) {
        const mr = 0.5 * (re[bl + k] + re[br + k]);
        const mi = 0.5 * (im[bl + k] + im[br + k]);
        M[dst + k] = Math.sqrt(mr * mr + mi * mi);
      }
    }
    report(0.12 * ((f0 + nF) / frames));
    await yieldToUi();
  }

  // ---- pass 2a: repeating period from log+z beat spectrum ----------------
  // Log-compression + per-band z-normalization prevents a loud sweeping vocal
  // from dominating the autocorrelation (which previously locked onto vocal
  // vibrato/FM instead of the backing beat). Sub-harmonic selection picks the
  // shortest strong repeating period so the median averages over more repeats,
  // and parabolic interpolation refines it to a fractional frame period.
  const FPS = SR / HOP;
  let periodF: number;
  {
    const kMin = 2;
    const kMax = Math.min(NFB - 1, 1500);
    const edges = new Int32Array(NFB);
    const bandCnt = new Float32Array(NBAND);
    for (let k = kMin; k <= kMax; k++) {
      const b = Math.min(NBAND - 1, Math.floor((NBAND * Math.log(k / kMin)) / Math.log(kMax / kMin)));
      edges[k] = b;
      bandCnt[b] += 1;
    }
    const bandMag = new Float32Array(frames * NBAND);
    let totalMean = 0;
    for (let f = 0; f < frames; f++) {
      const row = f * NFB;
      const brow = f * NBAND;
      for (let k = kMin; k <= kMax; k++) {
        bandMag[brow + edges[k]] += M[row + k];
      }
      for (let b = 0; b < NBAND; b++) {
        if (bandCnt[b] > 0) bandMag[brow + b] /= bandCnt[b];
        totalMean += bandMag[brow + b];
      }
    }
    totalMean /= Math.max(1, frames * NBAND);
    const logScale = 10 / (totalMean + 1e-12);
    for (let i = 0; i < bandMag.length; i++) {
      bandMag[i] = Math.log1p(bandMag[i] * logScale);
    }

    // beat spectrum = sum over active bands of z-normalized autocorrelation
    const fftSize = 1 << Math.ceil(Math.log2(Math.max(4, 2 * frames)));
    const bre = new Float32Array(fftSize);
    const bim = new Float32Array(fftSize);
    const beat = new Float32Array(fftSize >> 1);
    let activeBands = 0;
    for (let b = 0; b < NBAND; b++) {
      let mean = 0;
      for (let f = 0; f < frames; f++) mean += bandMag[f * NBAND + b];
      mean /= frames;
      let varB = 0;
      for (let f = 0; f < frames; f++) {
        const d = bandMag[f * NBAND + b] - mean;
        varB += d * d;
      }
      if (varB < 1e-9) continue;
      const invStd = 1 / Math.sqrt(varB);
      for (let f = 0; f < frames; f++) {
        bre[f] = (bandMag[f * NBAND + b] - mean) * invStd;
        bim[f] = 0;
      }
      for (let f = frames; f < fftSize; f++) {
        bre[f] = 0;
        bim[f] = 0;
      }
      fft(bre, bim, false);
      for (let k = 0; k < fftSize; k++) {
        bre[k] = bre[k] * bre[k] + bim[k] * bim[k];
        bim[k] = 0;
      }
      fft(bre, bim, true);
      for (let l = 0; l < beat.length; l++) beat[l] += bre[l];
      activeBands += 1;
    }

    let lagMin = Math.round(0.75 * FPS);
    let lagMax = Math.min(Math.round(8 * FPS), Math.floor(frames / 3));
    if (lagMax < lagMin + 4) {
      lagMin = Math.max(2, Math.floor(frames / 6));
      lagMax = Math.floor(frames / 3);
    }
    if (activeBands < 1 || lagMax <= lagMin) {
      periodF = Math.max(1, Math.floor(frames / 3));
    } else {
      const ac = new Float32Array(lagMax + 1);
      let best = lagMin;
      let bestV = 0;
      for (let l = lagMin; l <= lagMax; l++) {
        const v = (beat[l] * frames) / (Math.max(1, frames - l) * activeBands);
        ac[l] = v;
        if (v > bestV) {
          bestV = v;
          best = l;
        }
      }
      if (bestV > 0.15) {
        let chosen = best;
        for (const div of [4, 3, 2]) {
          const sub = Math.round(best / div);
          if (sub < lagMin) continue;
          let localBest = sub;
          let localV = -1;
          for (let d = -2; d <= 2; d++) {
            const l = sub + d;
            if (l >= lagMin && l <= lagMax && ac[l] > localV) {
              localV = ac[l];
              localBest = l;
            }
          }
          if (localV >= 0.6 * bestV && localV >= 0.25) {
            chosen = localBest;
            break;
          }
        }
        periodF = chosen;
        if (chosen > lagMin && chosen < lagMax) {
          const a = ac[chosen - 1];
          const bb = ac[chosen];
          const c = ac[chosen + 1];
          const den = a - 2 * bb + c;
          if (Math.abs(den) > 1e-9) {
            periodF = chosen + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
          }
        }
      } else {
        periodF = Math.max(lagMin, Math.round(4 * FPS));
      }
      const maxP = Math.max(1, Math.floor(frames / 3));
      if (periodF > maxP) periodF = maxP;
    }
  }
  const period = Math.max(1, Math.min(Math.floor(frames / 3), Math.round(periodF)));

  // ---- pass 2b: repeating-background median + steady-state median --------
  // Measure temporal change across interior frames so a purely static stereo
  // mix (e.g. steady test tones) still relies on stereo centre extraction.
  let totalMag = 0;
  let totalDiff = 0;
  const fStart = Math.min(4, Math.max(1, frames - 1));
  const fEnd = Math.max(fStart, frames - 4);
  for (let f = fStart; f < fEnd; f++) {
    const r0 = f * NFB;
    const r1 = (f - 1) * NFB;
    for (let k = 2; k < 1000 && k < NFB; k++) {
      totalMag += M[r0 + k];
      totalDiff += Math.abs(M[r0 + k] - M[r1 + k]);
    }
  }
  const relChange = totalDiff / (totalMag + 1e-18);
  const dynActivity = Math.min(1, Math.max(0, (relChange - 0.01) / 0.05));

  B = new Float32Array(frames * NFB);
  {
    const kmax = Math.ceil(frames / periodF) + 2;
    const scratch = new Float32Array(kmax);
    const gStride = Math.max(1, Math.ceil(frames / 256));
    const gCount = Math.ceil(frames / gStride);
    const gScratch = new Float32Array(gCount);
    for (let bin = 0; bin < NFB; bin++) {
      if (bin % 64 === 0) {
        if (stopped()) throw new StopError();
        report(0.12 + 0.28 * (bin / NFB));
        await yieldToUi();
      }
      // periodic phase median (fractional-period aligned)
      for (let r = 0; r < period; r++) {
        let n = 0;
        for (let m = 0; ; m++) {
          const f = Math.round(r + m * periodF);
          if (f >= frames) break;
          scratch[n++] = M[f * NFB + bin];
        }
        const med = n > 0 ? medianOf(scratch, n) : 0;
        for (let m = 0; ; m++) {
          const f = Math.round(r + m * periodF);
          if (f >= frames) break;
          const idx = f * NFB + bin;
          B[idx] = Math.min(M[idx], med);
        }
      }
      // steady-state median (catches sustained chords/drones across the track)
      let gn = 0;
      for (let f = 0; f < frames; f += gStride) gScratch[gn++] = M[f * NFB + bin];
      const gMed = gn > 0 ? medianOf(gScratch, gn) : 0;
      for (let f = 0; f < frames; f++) {
        const idx = f * NFB + bin;
        const steady = Math.min(M[idx], gMed);
        if (steady > B[idx]) B[idx] = steady;
      }
    }
  }
  // foreground: what the background cannot explain
  for (let i = 0; i < M.length; i++) {
    const f = M[i] - B[i];
    M[i] = f > 0 ? f : 0;
  }
  F = M;

  // ---- pass 3a: build & lightly smooth the vocal soft mask ---------------
  const wVoc = new Float32Array(NFB);
  const wLow = new Float32Array(NFB);
  for (let k = 0; k < NFB; k++) {
    const hz = (k * SR) / NFFT;
    wVoc[k] = sigmoid((hz - 110) / 35) * sigmoid((10500 - hz) / 1800);
    wLow[k] = sigmoid((160 - hz) / 45);
  }
  const mvGrid = new Float32Array(frames * NFB);
  for (let f0 = 0; f0 < frames; f0 += CHUNK) {
    if (stopped()) throw new StopError();
    const nF = Math.min(CHUNK, frames - f0);
    stftChunk(left, right, f0, nF, re, im);
    for (let i = 0; i < nF; i++) {
      const row = (f0 + i) * NFB;
      const li = i * NFB;
      const ri0 = nF * NFB + li;
      for (let k = 0; k < NFB; k++) {
        const lr = re[li + k];
        const lin = im[li + k];
        const rr = re[ri0 + k];
        const rin = im[ri0 + k];
        // Signed stereo centre similarity (penalizes phase differences & panning)
        const power = lr * lr + lin * lin + rr * rr + rin * rin;
        const center = Math.max(0, (2 * (lr * rr + lin * rin)) / (power + 1e-18));
        const mCenter = Math.min(1, center * center * CENTER_GAIN);
        // REPET + steady-state Wiener foreground mask
        const fg = F[row + k];
        const bg = B[row + k];
        const fp = fg * fg;
        const mRep = fp / (fp + 0.85 * bg * bg + 1e-18);
        const mTime = 1 - dynActivity * (1 - mRep);
        let mv = wVoc[k] * mCenter * mTime;
        if (mv > 0.95) mv = 0.95;
        if (mv < 0) mv = 0;
        mvGrid[row + k] = mv;
      }
    }
    report(0.4 + 0.25 * ((f0 + nF) / frames));
    await yieldToUi();
  }

  // Light 2D separable [0.2, 0.6, 0.2] smoothing suppresses isolated musical
  // noise while preserving exact add-back (accompaniment always uses 1 - mv).
  {
    const rowBuf = new Float32Array(NFB);
    for (let f = 0; f < frames; f++) {
      const row = f * NFB;
      rowBuf[0] = mvGrid[row];
      rowBuf[NFB - 1] = mvGrid[row + NFB - 1];
      for (let k = 1; k < NFB - 1; k++) {
        rowBuf[k] = 0.2 * mvGrid[row + k - 1] + 0.6 * mvGrid[row + k] + 0.2 * mvGrid[row + k + 1];
      }
      mvGrid.set(rowBuf, row);
    }
    const prevRow = new Float32Array(NFB);
    const curRow = new Float32Array(NFB);
    prevRow.set(mvGrid.subarray(0, NFB));
    for (let f = 0; f < frames; f++) {
      const row = f * NFB;
      curRow.set(mvGrid.subarray(row, row + NFB));
      const nextOff = f < frames - 1 ? row + NFB : row;
      for (let k = 0; k < NFB; k++) {
        mvGrid[row + k] = 0.2 * prevRow[k] + 0.6 * curRow[k] + 0.2 * mvGrid[nextOff + k];
      }
      prevRow.set(curRow);
    }
  }

  // ---- pass 3b: apply soft masks over the stereo spectra, iSTFT per stem -
  const accs: Float32Array[] = [];
  for (let l = 0; l < nOut * 2; l++) accs.push(new Float32Array(total));
  const env = envelopeFor(total, frames);
  const laneRe = new Float32Array(CHUNK * NFB);
  const laneIm = new Float32Array(CHUNK * NFB);
  const percScratch = new Float32Array(NFB);
  const percWin = new Float32Array(2 * PERC_HALF + 1);
  const maskRows = [
    new Float32Array(CHUNK * NFB),
    new Float32Array(CHUNK * NFB),
    new Float32Array(CHUNK * NFB),
    new Float32Array(CHUNK * NFB),
  ];
  const tC = Date.now();
  for (let f0 = 0; f0 < frames; f0 += CHUNK) {
    if (stopped()) throw new StopError();
    const nF = Math.min(CHUNK, frames - f0);
    stftChunk(left, right, f0, nF, re, im);
    for (let i = 0; i < nF; i++) {
      const row = (f0 + i) * NFB;
      if (nOut === 4) percussiveRow(row, percScratch, percWin);
      const li = i * NFB;
      for (let k = 0; k < NFB; k++) {
        const mv = mvGrid[row + k];
        if (nOut === 2) {
          maskRows[0][li + k] = 1 - mv; // instrumental
          maskRows[1][li + k] = mv; // vocals
        } else {
          // the accompaniment keeps every bin the vocal mask leaves; HPSS on
          // the repeating background decides how it is shared between drums,
          // bass and other (the shares sum to the remainder, so the four stems
          // still add back to the song exactly).
          const bv = B[row + k];
          const pv = percScratch[k];
          let hv = bv - pv;
          if (hv < 0) hv = 0;
          const bw = hv * wLow[k];
          const eD = pv * pv;
          const eB = bw * bw;
          const eO = (hv - bw) * (hv - bw);
          const rest = 1 - mv;
          const denom = eD + eB + eO + 3 * EPSM;
          maskRows[0][li + k] = mv; // vocals
          maskRows[1][li + k] = (rest * (eD + EPSM)) / denom; // drums
          maskRows[2][li + k] = (rest * (eB + EPSM)) / denom; // bass
          maskRows[3][li + k] = (rest * (eO + EPSM)) / denom; // other
        }
      }
    }
    for (let l = 0; l < nOut; l++) {
      const mr = maskRows[l];
      for (let c = 0; c < 2; c++) {
        const base = c * nF * NFB;
        for (let k = 0; k < nF * NFB; k++) {
          laneRe[k] = re[base + k] * mr[k];
          laneIm[k] = im[base + k] * mr[k];
        }
        istftInto(laneRe, laneIm, nF, f0, accs[l * 2 + c]);
      }
    }
    const p = (f0 + nF) / frames;
    const elapsedC = (Date.now() - tC) / 1000;
    const eta = p > 0.15 ? (elapsedC * (1 - p)) / p : undefined;
    report(0.65 + 0.35 * p, eta);
    await yieldToUi();
  }

  // ---- finish: divide out the WOLA envelope ------------------------------
  // Divide whenever the envelope is nonzero: at the padded head and the
  // ramp-out tail a single frame with a tiny window value carries both the
  // numerator and the denominator, so the quotient keeps full float32
  // relative precision (an absolute floor here zeroed the last samples of
  // every export and broke the stems-add-back check).
  for (const acc of accs) {
    for (let i = 0; i < total; i++) {
      const e = env[i];
      acc[i] = e > 0 ? acc[i] / e : 0;
    }
  }
  opts.onProgress?.({ stage: "finishing", frac: 1 });
  return {
    sampleRate: SR,
    names: nOut === 2 ? ["instrumental", "vocals"] : [...SOURCES_4],
    channels: accs,
    length: total,
  };
  } finally {
    // Release module-scope analysis buffers (~340 MB on an 8-min track) so
    // completed or stopped runs never pin hundreds of megabytes in RAM.
    B = new Float32Array(0);
    F = new Float32Array(0);
  }
}

/** The playable/downloadable instrumental: drums+bass+other (4-stem mode) */
export function instrumentalOf(stems: SeparatedStems): [Float32Array, Float32Array] {
  if (stems.names[0] === "instrumental") return [stems.channels[0], stems.channels[1]];
  const n = stems.length;
  const idx: Record<string, number> = { vocals: 0, drums: 1, bass: 2, other: 3 };
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (const name of ["drums", "bass", "other"] as const) {
    const s = idx[name];
    const cl = stems.channels[s * 2];
    const cr = stems.channels[s * 2 + 1];
    for (let i = 0; i < n; i++) {
      L[i] += cl[i];
      R[i] += cr[i];
    }
  }
  return [L, R];
}
