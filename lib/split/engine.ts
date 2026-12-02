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
 *    phase-median background is the per-bin median across the repeats of
 *    each period phase. Music that never loops cleanly gets REPET-SIM
 *    (same paper): per frame, the K most band-similar frames within ±12 s
 *    estimate the background per bin by their median. The engine keeps
 *    whichever background explains more of the mix's magnitude — on real
 *    music the phase median alone collapses (92% of the credited sample's
 *    RMS landed in the vocals lane: the "result is still the original
 *    sound" the owner reported), while REPET-SIM keeps tracking the
 *    accompaniment under the lead. Measured by checks/verify-split.mts.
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
const NBAND = 40; // beat-spectrum bands
const SIMB = 128; // finer log bands for the REPET-SIM similarity search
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
function percussiveRow(src: Float32Array, row: number, out: Float32Array, wbuf: Float32Array): void {
  const wsize = 2 * PERC_HALF + 1;
  const at = (k: number) => {
    const idx = k < 0 ? 0 : k >= NFB ? NFB - 1 : k;
    return src[row + idx];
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

  // ---- pass 2a: repeating period from a band-grouped beat spectrum -------
  const FPS = SR / HOP;
  // log-spaced band energies per frame for the beat spectrum; the
  // similarity search builds its own finer projection in pass 2c
  const bandMag = new Float32Array(frames * NBAND);
  let period: number;
  {
    const edges = new Int32Array(NFB);
    for (let k = 2; k < NFB && k < 1500; k++) {
      const b = Math.min(NBAND - 1, Math.floor((NBAND * Math.log(k / 2)) / Math.log(750)));
      edges[k] = b;
    }
    const bandCnt = new Float32Array(NBAND);
    for (let f = 0; f < frames; f++) {
      const row = f * NFB;
      const brow = f * NBAND;
      for (let k = 2; k < NFB && k < 1500; k++) {
        const b = edges[k];
        bandMag[brow + b] += M[row + k];
        bandCnt[b] += 1;
      }
    }
    for (let b = 0; b < NBAND; b++) {
      if (bandCnt[b] > 0) {
        for (let f = 0; f < frames; f++) bandMag[f * NBAND + b] /= bandCnt[b];
      }
    }
    // beat spectrum = sum over bands of the series' autocorrelation
    const fftSize = 1 << Math.ceil(Math.log2(Math.max(4, 2 * frames)));
    const bre = new Float32Array(fftSize);
    const bim = new Float32Array(fftSize);
    const beat = new Float32Array(fftSize >> 1);
    for (let b = 0; b < NBAND; b++) {
      let mean = 0;
      for (let f = 0; f < frames; f++) mean += bandMag[f * NBAND + b];
      mean /= frames;
      for (let f = 0; f < frames; f++) {
        bre[f] = bandMag[f * NBAND + b] - mean;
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
    }
    let lagMin = Math.round(1.5 * FPS);
    let lagMax = Math.min(Math.round(8 * FPS), Math.floor(frames / 3));
    if (lagMax < lagMin + 4) {
      lagMin = Math.max(2, Math.floor(frames / 6));
      lagMax = Math.floor(frames / 3);
    }
    if (lagMax <= lagMin) {
      period = Math.max(1, Math.floor(frames / 3));
    } else {
      let best = lagMin;
      let bestV = -Infinity;
      let sum = 0;
      for (let l = lagMin; l <= lagMax; l++) {
        // normalize by the overlap: the raw autocorrelation decays with the
        // lag, so an unnormalized search would always favour short lags
        const v = beat[l] / Math.max(1, frames - l);
        if (v > bestV) {
          bestV = v;
          best = l;
        }
        sum += v;
      }
      const meanV = sum / (lagMax - lagMin + 1);
      // a real repetition shows as a clear PEAK in the beat spectrum (the
      // band series self-correlate at the period). The old valley search
      // picked anti-phase lags on real music; the phase-median background
      // then collapsed, and on the credited sample 92% of the mix's RMS
      // landed in the vocals lane — the "result is still the original
      // sound" the owner reported (P25). Measured on the sample by
      // checks/verify-split.mts.
      period = bestV > 1.12 * meanV ? best : Math.max(lagMin, Math.round(4 * FPS));
      if (period > Math.floor(frames / 3)) period = Math.max(1, Math.floor(frames / 3));
    }
  }

  // ---- pass 2b: repeating-background median per period phase -------------
  B = new Float32Array(frames * NFB);
  {
    const kmax = Math.ceil(frames / period);
    const scratch = new Float32Array(kmax);
    for (let bin = 0; bin < NFB; bin++) {
      if (bin % 64 === 0) {
        if (stopped()) throw new StopError();
        report(0.12 + 0.28 * (bin / NFB));
        await yieldToUi();
      }
      for (let r = 0; r < period; r++) {
        let n = 0;
        for (let f = r; f < frames; f += period) scratch[n++] = M[f * NFB + bin];
        const med = medianOf(scratch, n);
        for (let f = r; f < frames; f += period) B[f * NFB + bin] = med;
      }
    }
  }
  // ---- pass 2c: similarity background (REPET-SIM, Liutkus et al. 2014) ---
  // The phase median collapses on music that never loops cleanly: measured
  // on the credited sample, ~92% of the mix's RMS stayed in the vocals lane
  // (the owner's "the result is still the original sound"). REPET-SIM: per
  // frame, the K most band-similar frames in a ±12 s window estimate the
  // background per bin by their median — the accompaniment repeats under
  // the lead vocal, the lead does not.
  {
    const Bsim = new Float32Array(frames * NFB);
    const K = 4; // neighbours per frame
    const halfWin = Math.min(Math.round(12 * FPS), frames >> 1); // ±12 s: where the accompaniment repeats locally
    const guard = Math.min(Math.round(1.5 * FPS), frames >> 2); // adjacent frames share the lead's own note
    // finer log-band projection for the similarity search: at the beat
    // spectrum's 40 bands the nearest frames blur (measured: the vocals
    // lane held ~60% of the mix instead of ~55%), at 128 they track the
    // accompaniment under the lead closely
    const simMag = new Float32Array(frames * SIMB);
    {
      const sEdges = new Int32Array(NFB);
      const sCnt = new Float32Array(SIMB);
      for (let k = 2; k < NFB && k < 1500; k++) {
        sEdges[k] = Math.min(SIMB - 1, Math.floor((SIMB * Math.log(k / 2)) / Math.log(750)));
      }
      for (let f = 0; f < frames; f++) {
        const mrow = f * NFB;
        const brow = f * SIMB;
        for (let k = 2; k < NFB && k < 1500; k++) {
          simMag[brow + sEdges[k]] += M[mrow + k];
          sCnt[sEdges[k]] += 1;
        }
      }
      for (let b = 0; b < SIMB; b++) {
        const c = sCnt[b];
        if (c === 0) continue;
        for (let f = 0; f < frames; f++) simMag[f * SIMB + b] /= c;
      }
    }
    const candSim = new Float32Array(2 * halfWin + 1);
    const candIdx = new Int32Array(2 * halfWin + 1);
    const med = new Float32Array(K);
    for (let t = 0; t < frames; t++) {
      if ((t & 63) === 0) {
        if (stopped()) throw new StopError();
        report(0.4 + 0.12 * (t / frames));
        await yieldToUi();
      }
      const bt = t * SIMB;
      let nT = 0;
      for (let b = 0; b < SIMB; b++) nT += simMag[bt + b] * simMag[bt + b];
      if (nT <= 1e-20) continue; // silence here: the row keeps the phase median
      const lo = Math.max(0, t - halfWin);
      const hi = Math.min(frames - 1, t + halfWin);
      let kN = 0;
      for (let t2 = lo; t2 <= hi; t2++) {
        const d = t2 - t;
        if (d <= guard && d >= -guard) continue;
        const bb = t2 * SIMB;
        let dot = 0;
        let n2 = 0;
        for (let b = 0; b < SIMB; b++) {
          const v = simMag[bb + b];
          dot += v * simMag[bt + b];
          n2 += v * v;
        }
        const s = dot / Math.sqrt(nT * n2 + 1e-30);
        // keep the K most similar frames (a small ascending list)
        if (kN < K) {
          let j = kN++;
          candSim[j] = s;
          candIdx[j] = t2;
          while (j > 0 && candSim[j - 1] > candSim[j]) {
            const ts = candSim[j]; candSim[j] = candSim[j - 1]; candSim[j - 1] = ts;
            const ti = candIdx[j]; candIdx[j] = candIdx[j - 1]; candIdx[j - 1] = ti;
            j--;
          }
        } else if (s > candSim[0]) {
          candSim[0] = s;
          candIdx[0] = t2;
          let j = 0;
          while (j < K - 1 && candSim[j + 1] < candSim[j]) {
            const ts = candSim[j]; candSim[j] = candSim[j + 1]; candSim[j + 1] = ts;
            const ti = candIdx[j]; candIdx[j] = candIdx[j + 1]; candIdx[j + 1] = ti;
            j++;
          }
        }
      }
      if (kN === 0) continue;
      const row = t * NFB;
      for (let k = 0; k < NFB; k++) {
        for (let j = 0; j < kN; j++) med[j] = M[candIdx[j] * NFB + k];
        Bsim[row + k] = medianOf(med, kN);
      }
    }
    // whichever background explains more of the mix is the better repeating
    // model (F = max(0, mid − B) is what remains on top of it) — but with a
    // margin: on a near-perfect loop the phase median is already exact and
    // SIM explains only noise more there, so the proven one stays
    let sumPhase = 0;
    let sumSim = 0;
    for (let i = 0; i < B.length; i++) {
      sumPhase += B[i];
      sumSim += Bsim[i];
    }
    if (sumSim > 1.4 * sumPhase) B = Bsim;
  }
  // foreground: what the background cannot explain
  for (let i = 0; i < M.length; i++) {
    const f = M[i] - B[i];
    M[i] = f > 0 ? f : 0;
  }
  F = M;

  // ---- pass 3: soft masks over the stereo spectra, iSTFT per stem --------
  const wVoc = new Float32Array(NFB);
  const wLow = new Float32Array(NFB);
  for (let k = 0; k < NFB; k++) {
    const hz = (k * SR) / NFFT;
    wVoc[k] = sigmoid((hz - 110) / 35) * sigmoid((10500 - hz) / 1800);
    wLow[k] = sigmoid((160 - hz) / 45);
  }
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
      if (nOut === 4) percussiveRow(B, row, percScratch, percWin);
      const li = i * NFB;
      for (let k = 0; k < NFB; k++) {
        const bv = B[row + k];
        const fh = F[row + k];
        const vw = fh * wVoc[k];
        const eV = vw * vw;
        if (nOut === 2) {
          const bk = bv + fh - vw;
          const eI = bk * bk;
          const denom = eV + eI + EPSM;
          maskRows[0][li + k] = (eI + 0.5 * EPSM) / denom; // instrumental
          maskRows[1][li + k] = (eV + 0.5 * EPSM) / denom; // vocals
        } else {
          const pv = percScratch[k];
          let hv = bv - pv;
          if (hv < 0) hv = 0;
          const bw = hv * wLow[k];
          const ow = hv - bw;
          const eD = pv * pv;
          const eB = bw * bw;
          const eO = ow * ow;
          const denom = eV + eD + eB + eO + 4 * EPSM;
          maskRows[0][li + k] = (eV + EPSM) / denom; // vocals
          maskRows[1][li + k] = (eD + EPSM) / denom; // drums
          maskRows[2][li + k] = (eB + EPSM) / denom; // bass
          maskRows[3][li + k] = (eO + EPSM) / denom; // other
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
    const eta = p > 0.15 ? elapsedC * (1 - p) / p : undefined;
    report(0.52 + 0.48 * p, eta);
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
  // ---- self-check: a split that hands back the original mix is a failure --
  // Waveform/energy comparison of every lane against the source mix. If the
  // separation degenerated (a mask that keeps everything), the lanes come out
  // near-identical to the source — that is thrown, never returned dressed up
  // as stems. With Wiener-complement masks the lanes sum back to the mix
  // exactly, so at most one lane can legitimately approach the mix; two or
  // more near-identical lanes is the returned-original signature.
  {
    const step = Math.max(1, Math.floor(total / 262144));
    const nStems = accs.length / 2;
    const dot = new Float64Array(nStems);
    const energy = new Float64Array(nStems);
    let mixEnergy = 0;
    let count = 0;
    for (let i = 0; i < total; i += step) {
      const m = (left[i] + right[i]) / 2;
      mixEnergy += m * m;
      for (let s = 0; s < nStems; s++) {
        const c = (accs[s * 2][i] + accs[s * 2 + 1][i]) / 2;
        dot[s] += c * m;
        energy[s] += c * c;
      }
      count++;
    }
    if (mixEnergy > 0 && count > 0) {
      const mixRms = Math.sqrt(mixEnergy / count);
      let nearMixLanes = 0;
      for (let s = 0; s < nStems; s++) {
        const corr = energy[s] > 0 ? Math.abs(dot[s]) / Math.sqrt(energy[s] * mixEnergy) : 0;
        const laneRms = Math.sqrt(energy[s] / count);
        if (corr > 0.995 && laneRms > 0.9 * mixRms) nearMixLanes++;
      }
      if (nearMixLanes >= 2) {
        throw new Error(
          "separation-selfcheck: lanes are near-identical to the source mix — refusing to return the original as stems",
        );
      }
    }
  }
  opts.onProgress?.({ stage: "finishing", frac: 1 });
  return {
    sampleRate: SR,
    names: nOut === 2 ? ["instrumental", "vocals"] : [...SOURCES_4],
    channels: accs,
    length: total,
  };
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
