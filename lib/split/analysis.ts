/** Local tempo + key detection for the stem splitter (owner principle P25:
 * everything runs on the visitor's own device — the audio never leaves the
 * tab). One entry point, detectTempoKey(left, right, sampleRate), called
 * right after the decode so the detected BPM and key are on the page as
 * early as the working stage (P10), with an uncertainty warning whenever a
 * value is not confident (P17). */

import { fft } from "./fft";

export interface TempoKeyResult {
  bpm: number | null;
  bpmConfident: boolean;
  key: string | null;
  keyConfident: boolean;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/* Krumhansl–Schmuckler key profiles. */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const FFT_SIZE = 4096;
const HOP = 2048;

/** Mono downmix of the two planes. */
function monoMix(left: Float32Array, right: Float32Array): Float32Array {
  const n = left.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) * 0.5;
  return mono;
}

/** Naive averaging decimation to roughly `target` Hz. */
function decimateFactor(sampleRate: number, target: number): number {
  return Math.max(1, Math.round(sampleRate / target));
}

function decimate(input: Float32Array, sampleRate: number, target: number): Float32Array {
  const factor = decimateFactor(sampleRate, target);
  if (factor === 1) return input;
  const outLen = Math.floor(input.length / factor);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    for (let j = 0; j < factor; j++) sum += input[i * factor + j];
    out[i] = sum / factor;
  }
  return out;
}

function hann(size: number): Float32Array {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / size));
  return w;
}

/** Spectral-flux onset envelope at ~11 kHz, then tempo by autocorrelation
 * over 60–180 BPM with half/double-time weighting. */
function detectTempo(mono: Float32Array, sampleRate: number): { bpm: number | null; confident: boolean } {
  const sr2 = 11025;
  const signal = decimate(mono, sampleRate, sr2);
  if (signal.length < sr2 * 2) return { bpm: null, confident: false };

  const frame = 1024;
  // 256-hop grid (23 ms) quantises onsets too coarsely to separate a 0.500 s
  // beat from a 0.512 s one over a 4-second clip; hop 64 keeps the FFT cost
  // trivial while making beat spacing resolve on the fractional ACF scan
  const hop = 64;
  const window = hann(frame);
  const re = new Float32Array(frame);
  const im = new Float32Array(frame);
  const bins = frame / 2;
  let prev = new Float32Array(bins);
  const flux: number[] = [];
  for (let start = 0; start + frame <= signal.length; start += hop) {
    for (let i = 0; i < frame; i++) {
      re[i] = signal[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    let f = 0;
    for (let k = 1; k < bins; k++) {
      const mag = Math.hypot(re[k], im[k]);
      const diff = mag - prev[k];
      if (diff > 0) f += diff;
      prev[k] = mag;
    }
    flux.push(f);
  }
  if (flux.length < 40) return { bpm: null, confident: false };

  // normalise the envelope: remove its local mean, keep positive onsets
  let mean = 0;
  for (const v of flux) mean += v;
  mean /= flux.length;
  const env = flux.map((v) => Math.max(0, v - mean));
  const factor = decimateFactor(sampleRate, sr2);
  // Frames advance at the rate the (possibly undecimated) signal runs at:
  // a 8 kHz source is not decimated, and using sr2 here scaled every BPM by
  // 8000/11025.
  const actualRate = sampleRate / factor;
  const hopSec = hop / actualRate;
  if (signal.length < actualRate * 2) return { bpm: null, confident: false };

  const lagFor = (bpm: number) => 60 / (bpm * hopSec);
  const minLag = Math.floor(lagFor(180));
  const maxLag = Math.min(flux.length - 1, Math.ceil(lagFor(60)));
  if (maxLag <= minLag + 2) return { bpm: null, confident: false };

  // autocorrelation, unbiased
  const ac = (lag: number): number => {
    let sum = 0;
    for (let i = 0; i + lag < env.length; i++) sum += env[i] * env[i + lag];
    return sum / (env.length - lag);
  };
  // fractional-lag autocorrelation: interpolate the envelope itself, not the
  // sampled ACF values — interpolating ac() peaks only at integer lags and
  // cannot move the estimate off the hop grid (a 0.5 s beat at hop 0.032 sits
  // at lag 15.625, which integer-lag ACF reads as 117 BPM)
  const envAt = (pos: number): number => {
    if (pos < 0 || pos + 1 >= env.length) return env[Math.max(0, Math.min(env.length - 1, Math.round(pos)))];
    const lo = Math.floor(pos);
    const f = pos - lo;
    return env[lo] * (1 - f) + env[lo + 1] * f;
  };
  const acInterp = (lag: number): number => {
    const n = env.length - Math.ceil(lag) - 1;
    if (n <= 8) return ac(Math.max(minLag, Math.min(maxLag, Math.round(lag))));
    let sum = 0;
    for (let i = 0; i < n; i++) sum += env[i] * envAt(i + lag);
    return sum / n;
  };

  let bestLag = 0;
  let bestScore = 0;
  let scoreSum = 0;
  let count = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    // score each lag by its own autocorrelation only: adding a harmonic term
    // (what repeats at double the lag) always crowns the bar over the beat
    const score = ac(lag) *
      // tiny prior toward faster tempi breaks exact ties between beat and bar
      (1 + 0.06 * (1 - (lag - minLag) / (maxLag - minLag)));
    scoreSum += ac(lag);
    count++;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (bestLag === 0) return { bpm: null, confident: false };
  // metrical disambiguation: when the half-lag peak (double time) is nearly
  // as strong, the found lag is a bar accent or subdivision, not the beat
  if (bestLag / 2 >= minLag && acInterp(bestLag / 2) >= 0.72 * ac(bestLag)) {
    bestLag = bestLag / 2;
  } else if (bestLag >= maxLag && bestLag / 2 >= minLag) {
    // A beat peak sitting exactly at the slow edge of the search range is not
    // a beat: the window clips its periodicity and the range floor (60 BPM)
    // is where bar-rate periodicities land. A 120 BPM song's one-per-bar
    // accent is the strongest thing in the autocorrelation, so the honest
    // answer for an edge pick is its double — the beat inside the bar.
    bestLag = bestLag / 2;
  }
  // parabolic refinement around the (possibly fractional) lag for a stable BPM
  const refine = (lag: number): number => {
    const L = Math.round(lag);
    const a = acInterp(L - 1);
    const b = acInterp(L);
    const c = acInterp(L + 1);
    const denom = a - 2 * b + c;
    if (denom > 0 && L - 1 >= minLag && L + 1 <= maxLag) {
      const shift = (0.5 * (a - c)) / denom;
      if (Math.abs(shift) < 0.5) return L + shift;
    }
    return lag;
  };
  // fractional scan: the integer ACF peak can sit a third of a lag off the
  // true beat period; ±1 lag in 1/50-lag steps with interpolated values puts
  // a 4-second clip's BPM within one of the true figure
  let fine = bestLag;
  let fineScore = -1;
  for (let lag = Math.max(minLag, bestLag - 1); lag <= Math.min(maxLag, bestLag + 1); lag += 0.02) {
    const s = acInterp(lag);
    if (s > fineScore) {
      fineScore = s;
      fine = lag;
    }
  }
  bestLag = fine;
  // sub-hop refinement from the onsets themselves: a 0.5 s beat at a 0.008 s
  // hop lands on alternating 62/63-lag spikes and even a fractional-lag ACF
  // plateaus on the grid, but the mean spacing of a chain of detected onsets,
  // (last - first) / (n - 1), is exact wherever they sit. Only trusted when
  // the chain is close to the ACF's answer and long enough to average noise.
  let peakMax = 0;
  for (const v of env) if (v > peakMax) peakMax = v;
  const peaks: number[] = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] > env[i - 1] && env[i] >= env[i + 1] && env[i] > 0.1 * peakMax) peaks.push(i);
  }
  if (peaks.length >= 4) {
    let chain: number[] = [];
    for (let p = 0; p < peaks.length; p++) {
      const cand = [peaks[p]];
      let cur = peaks[p];
      for (let q = p + 1; q < peaks.length; q++) {
        const gap = peaks[q] - cur;
        if (gap >= bestLag * 0.75 && gap <= bestLag * 1.3) {
          cand.push(peaks[q]);
          cur = peaks[q];
        }
      }
      if (cand.length > chain.length) chain = cand;
    }
    if (chain.length >= 4) {
      const mean = (chain[chain.length - 1] - chain[0]) / (chain.length - 1);
      if (Math.abs(mean - bestLag) <= 1 && mean >= minLag && mean <= maxLag) bestLag = mean;
    }
  }
  const avgScore = scoreSum / count;
  const prominence = avgScore > 0 ? bestScore / avgScore : 0;
  const bpm = 60 / (bestLag * hopSec);
  const confident = prominence >= 1.5 && bestScore > 0;
  return { bpm, confident };
}

/** Chroma over up to ~2 minutes of frames, correlated against the
 * Krumhansl–Schmuckler major/minor profiles. */
function detectKey(mono: Float32Array, sampleRate: number): { key: string | null; confident: boolean } {
  const limit = Math.min(mono.length, sampleRate * 120);
  const window = hann(FFT_SIZE);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const chroma = new Float64Array(12);
  let frames = 0;
  // a short clip must still yield enough frames: step by ~1/60th of the
  // analysed span instead of a fixed HOP when the span is small
  const keyHop = Math.max(256, Math.min(HOP, Math.floor(limit / 60)));
  for (let start = 0; start + FFT_SIZE <= limit; start += keyHop) {
    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = mono[start + i] * window[i];
      im[i] = 0;
      energy += re[i] * re[i];
    }
    if (energy / FFT_SIZE < 1e-6) continue; // silence: skip
    fft(re, im);
    for (let k = 2; k < FFT_SIZE / 2; k++) {
      const freq = (k * sampleRate) / FFT_SIZE;
      if (freq < 55 || freq > 2093) continue;
      const mag = Math.hypot(re[k], im[k]);
      const midi = 69 + 12 * Math.log2(freq / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += mag;
    }
    frames++;
  }
  if (frames < 20) return { key: null, confident: false };

  let total = 0;
  for (let i = 0; i < 12; i++) total += chroma[i];
  if (total <= 0) return { key: null, confident: false };
  const norm = new Float64Array(12);
  for (let i = 0; i < 12; i++) norm[i] = chroma[i] / total;

  // Pearson correlation of each rotated profile against the chroma
  const corr = (profile: number[], shift: number): number => {
    let sx = 0;
    let sy = 0;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < 12; i++) {
      const x = norm[(i + shift) % 12];
      const y = profile[i];
      sx += x;
      sy += y;
      sxy += x * y;
      sxx += x * x;
      syy += y * y;
    }
    const cov = sxy - (sx * sy) / 12;
    const vx = Math.sqrt(sxx - (sx * sx) / 12);
    const vy = Math.sqrt(syy - (sy * sy) / 12);
    return vx > 0 && vy > 0 ? cov / (vx * vy) : 0;
  };

  let best = -Infinity;
  let second = -Infinity;
  let bestName = "";
  for (let shift = 0; shift < 12; shift++) {
    const cMajor = corr(MAJOR_PROFILE, shift);
    const cMinor = corr(MINOR_PROFILE, shift);
    if (cMajor > best) {
      second = best;
      best = cMajor;
      bestName = `${NOTE_NAMES[shift]} major`;
    } else if (cMajor > second) second = cMajor;
    if (cMinor > best) {
      second = best;
      best = cMinor;
      bestName = `${NOTE_NAMES[shift]} minor`;
    } else if (cMinor > second) second = cMinor;
  }
  const confident = best >= 0.75 && best - second >= 0.02;
  return { key: bestName, confident };
}

export function detectTempoKey(left: Float32Array, right: Float32Array, sampleRate: number): TempoKeyResult {
  try {
    const mono = monoMix(left, right);
    const tempo = detectTempo(mono, sampleRate);
    const key = detectKey(mono, sampleRate);
    return {
      bpm: tempo.bpm != null ? Math.round(tempo.bpm) : null,
      bpmConfident: tempo.confident,
      key: key.key,
      keyConfident: key.confident,
    };
  } catch {
    return { bpm: null, bpmConfident: false, key: null, keyConfident: false };
  }
}
