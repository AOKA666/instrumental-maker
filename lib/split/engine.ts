/**
 * On-device stem separation engine (official MIT-licensed Demucs htdemucs, ONNX).
 *
 * The graph normalizes internally and un-normalizes its outputs, so segments are
 * fed raw and the overlap-add needs no re-scaling. Everything here mirrors the
 * numpy pipeline validated against the official apply_model (SDR 22-50 dB):
 * STFT scale 1/64 (torch normalized=True), iSTFT scale 64, triangle segment
 * weights 1..171990..1 normalized by max, stride 0.75*SEG.
 */

import { framesFor, ispec, stftMag } from "./stft";

export const SR = 44100;
export const SEG = 343980;
export const STRIDE = Math.trunc(SEG * 0.75);
export const SOURCES_4 = ["vocals", "drums", "bass", "other"] as const;

const MODEL_PARTS = 8;
const MODEL_BASE = "/runtime/model/v1";
const MODEL_SHA256 = "0121707c746a344f865b0e7180711dcbd3471d755759b927ebe8fa3bb32efff6";
export const MODEL_BYTES = 174267060;
const CACHE_NAME = "instrumental-maker-model-v1";

/* eslint-disable @typescript-eslint/no-explicit-any */
type OrtAny = any;

export class StopError extends Error {
  constructor() {
    super("stopped");
  }
}

/** Thrown when the file decodes but is not usable audio. */
export class NotAudioError extends Error {
  constructor(message: string) {
    super(message);
  }
}

function dynamicImport(url: string): Promise<OrtAny> {
  return (new Function("u", "return import(u)"))(url);
}

async function downloadModel(
  onProgress: (frac: number) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const joined = new Uint8Array(MODEL_BYTES);
  const cache: Cache | null = typeof caches !== "undefined" ? await caches.open(CACHE_NAME) : null;
  const urls: string[] = [];
  let done = 0;
  for (let i = 0; i < MODEL_PARTS; i++) {
    if (signal?.aborted) throw new StopError();
    const url = MODEL_BASE + "/htdemucs-4s.fp32.part-0" + i;
    urls.push(url);
    let part: ArrayBuffer | undefined;
    const hit = cache ? await cache.match(url) : undefined;
    if (hit) part = await hit.arrayBuffer();
    if (!part) {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error("model-download-" + res.status);
      const buf = await res.arrayBuffer();
      if (cache) {
        try {
          await cache.put(
            url,
            new Response(buf, { headers: { "content-type": "application/octet-stream" } }),
          );
        } catch {
          /* private mode: caching is best-effort */
        }
      }
      part = buf;
    }
    if (done + part.byteLength > MODEL_BYTES) throw new Error("model-size");
    joined.set(new Uint8Array(part), done);
    done += part.byteLength;
    onProgress(done / MODEL_BYTES);
  }
  if (done !== MODEL_BYTES) throw new Error("model-size");
  const digest = await crypto.subtle.digest("SHA-256", joined);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  if (hex !== MODEL_SHA256) {
    if (cache) {
      for (const url of urls) await cache.delete(url);
    }
    throw new Error("model-checksum");
  }
  return joined;
}

interface LoadedEngine {
  ort: OrtAny;
  session: OrtAny;
  inputNames: string[];
  outputNames: string[];
  lanes: number;
}

let enginePromise: Promise<LoadedEngine> | null = null;

/** Load (once) the model + onnxruntime session. WebGPU where available, WASM otherwise. */
export function getEngine(onModelProgress?: (frac: number) => void, signal?: AbortSignal) {
  if (!enginePromise) {
    enginePromise = (async () => {
      const joined = await downloadModel((f) => onModelProgress?.(f), signal);
      const ort = await dynamicImport("/runtime/ort/1.23.2/ort.all.bundle.min.mjs");
      // Full origin URL: the wasm worker is created from a blob, and a
      // root-relative path cannot be resolved from inside a blob module
      // worker — that import dies silently and the job never starts.
      ort.env.wasm.wasmPaths = `${location.origin}/runtime/ort/1.23.2/`;
      const hc = (navigator.hardwareConcurrency || 4) | 0;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, hc)) : 1;
      // A session create that never resolves (its pthread workers were blocked
      // from starting) must fail loudly instead of hanging the Model stage
      // forever; getEngine resets enginePromise on rejection so a retry works.
      const create = (eps: string[]) =>
        new Promise<OrtAny>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("engine load timed out")), 120_000);
          ort.InferenceSession.create(joined, {
            executionProviders: eps,
            graphOptimizationLevel: "all",
          }).then(
            (s: OrtAny) => {
              clearTimeout(timer);
              resolve(s);
            },
            (e: unknown) => {
              clearTimeout(timer);
              reject(e);
            },
          );
        });
      let session: OrtAny;
      try {
        session = await create(["webgpu", "wasm"]);
      } catch {
        session = await create(["wasm"]);
      }
      const lanes = 4;
      return {
        ort,
        session,
        inputNames: session.inputNames as string[],
        outputNames: session.outputNames as string[],
        lanes,
      };
    })();
    enginePromise.catch(() => {
      enginePromise = null;
    });
  }
  return enginePromise;
}

export interface DecodedAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/** Decode any browser-supported audio file to stereo 44.1 kHz (the model's rate). */
export async function decodeAudio(file: File): Promise<DecodedAudio> {
  const ab = await file.arrayBuffer();
  const AC: typeof AudioContext =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) throw new NotAudioError("This browser cannot decode audio.");
  const ctx = new AC();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(ab);
  } catch {
    await ctx.close();
    throw new NotAudioError("This file could not be decoded as audio.");
  }
  await ctx.close();
  if (decoded.duration < 0.05 || decoded.numberOfChannels < 1) {
    throw new NotAudioError("This file has no audible audio.");
  }
  if (decoded.sampleRate === SR && decoded.numberOfChannels === 2) {
    return {
      left: decoded.getChannelData(0),
      right: decoded.getChannelData(1),
      sampleRate: SR,
      duration: decoded.duration,
    };
  }
  const frames = Math.max(1, Math.ceil((decoded.duration * SR) | 0));
  const off = new OfflineAudioContext(2, frames, SR);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return {
    left: rendered.getChannelData(0),
    right: rendered.getChannelData(1),
    sampleRate: SR,
    duration: rendered.duration,
  };
}

export type Stage = "model" | "separating" | "finishing";

export interface ProgressInfo {
  stage: Stage;
  frac: number;
  seg?: number;
  segs?: number;
  etaSec?: number;
}

export interface SeparatedStems {
  sampleRate: number;
  names: string[];
  /** 8 channel views: (stem * 2 + channel) * length + t */
  channels: Float32Array[];
  length: number;
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Split a stereo mix into 4 stems on the visitor's device.
 * left/right must be the same length at 44.1 kHz.
 */
export async function separate(
  left: Float32Array,
  right: Float32Array,
  opts: {
    onProgress?: (p: ProgressInfo) => void;
    shouldStop?: () => boolean;
    onModelProgress?: (frac: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<SeparatedStems> {
  const { ort, session, inputNames, outputNames } = await getEngine(opts.onModelProgress, opts.signal);
  const total = left.length;
  const nseg = total <= SEG ? 1 : Math.ceil((total - SEG) / STRIDE) + 1;

  // Triangle weights, exactly the validated pipeline: 1..HALF then HALF..1, / max.
  const HALF = SEG >> 1;
  const weight = new Float32Array(SEG);
  for (let i = 0; i < HALF; i++) weight[i] = (i + 1) / HALF;
  for (let i = HALF; i < SEG; i++) weight[i] = (SEG - i) / HALF;

  const out = new Float32Array(8 * total);
  const wsum = new Float32Array(total);
  const frames = framesFor(SEG);
  const stemsSeg = new Float32Array(8 * SEG);
  const chunkL = new Float32Array(SEG);
  const chunkR = new Float32Array(SEG);
  const mixBuf = new Float32Array(2 * SEG);
  let segIdx = 0;
  const segDone = () => segIdx;
  const tick = async (frac: number) => {
    opts.onProgress?.({
      stage: "separating",
      frac: (segDone() + frac) / nseg,
      seg: segIdx + 1,
      segs: nseg,
    });
    await yieldToUi();
  };
  const t0 = performance.now();

  for (let off = 0; off < total; off += STRIDE, segIdx++) {
    if (opts.shouldStop?.()) throw new StopError();
    const clen = Math.min(SEG, total - off);
    chunkL.fill(0);
    chunkR.fill(0);
    chunkL.set(left.subarray(off, off + clen));
    chunkR.set(right.subarray(off, off + clen));

    const mag = await stftMag([chunkL, chunkR], SEG, tick);
    opts.onProgress?.({ stage: "separating", frac: (segIdx + 0.5) / nseg, seg: segIdx + 1, segs: nseg });

    const feeds: Record<string, OrtAny> = {};
    mixBuf.set(chunkL, 0);
    mixBuf.set(chunkR, SEG);
    feeds[inputNames[0]] = new ort.Tensor("float32", mixBuf, [1, 2, SEG]);
    feeds[inputNames[1]] = new ort.Tensor("float32", mag, [1, 4, 2048, frames]);
    const results = await session.run(feeds);
    if (opts.shouldStop?.()) throw new StopError();

    const zc = results[outputNames[0]].data as Float32Array;
    const xt = results[outputNames[1]].data as Float32Array;
    stemsSeg.fill(0);
    await ispec(zc, 4, frames, SEG, stemsSeg, tick);
    for (let i = 0; i < stemsSeg.length; i++) stemsSeg[i] += xt[i];

    for (let s = 0; s < 4; s++) {
      for (let c = 0; c < 2; c++) {
        const srcBase = (s * 2 + c) * SEG;
        const dstBase = (s * 2 + c) * total + off;
        for (let t = 0; t < clen; t++) out[dstBase + t] += stemsSeg[srcBase + t] * weight[t];
      }
    }
    for (let t = 0; t < clen; t++) wsum[off + t] += weight[t];

    const done = segIdx + 1;
    const elapsed = (performance.now() - t0) / 1000;
    const etaSec = done >= 2 ? (elapsed / done) * (nseg - done) : undefined;
    opts.onProgress?.({ stage: "separating", frac: done / nseg, seg: done, segs: nseg, etaSec });
    await yieldToUi();
  }

  opts.onProgress?.({ stage: "finishing", frac: 1 });
  for (let i = 0; i < out.length; i++) {
    const w = wsum[i % total];
    out[i] /= w > 1e-8 ? w : 1;
  }

  const channels: Float32Array[] = [];
  for (let s = 0; s < 4; s++) {
    for (let c = 0; c < 2; c++) {
      channels.push(out.subarray((s * 2 + c) * total, (s * 2 + c + 1) * total));
    }
  }
  return { sampleRate: SR, names: [...SOURCES_4], channels, length: total };
}

/** Sum the three instrument stems into an instrumental pair. */
export function instrumentalOf(stems: SeparatedStems): [Float32Array, Float32Array] {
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
