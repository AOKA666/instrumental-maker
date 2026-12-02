/**
 * On-device stem separation engine — Spleeter U-Nets (Best-Practice 4stems
 * ONNX export of Deezer's Spleeter, Apache-2.0), run by onnxruntime-web
 * entirely in the visitor's browser. Nothing a visitor splits is ever sent
 * anywhere: only the model weights are downloaded (same-origin, each file
 * sha256-pinned and verified), and the audio itself never leaves the page.
 *
 * Recipe mirrors the validated numpy/onnxruntime reference (checks/
 * verify-spleeter.mjs — node STFT vs numpy 6.1e-05; masks vs the python CPU
 * runtime corr 1.00000 on the same tensors):
 * - STFT n_fft 4096, hop 1024, periodic Hann, front pad N_FFT−HOP = 3072
 *   zeros (the model card's STFT contract), tail zero-padded
 * - magnitudes of the first 1024 bins packed channel-major [2, splits, 512, 1024]
 * - every stem's U-Net estimates its magnitude spectrogram e_s; the per-bin
 *   Wiener masks are (e_s² + ε/4) / (Σ_s e_s² + ε), ε = 1e-10 — the four
 *   masks sum to 1, so the stems add back to the mix exactly
 * - ALL FOUR models run in both modes: the vocals U-Net alone claims ~96% of
 *   a vocal song's energy, so a vocals-only residual mask collapses to the
 *   original sound; the differentiated split only exists across the four
 *   claims (measured: vocals 0.72 / drums 0.02 / bass 0.01 / other 0.24)
 * - 2-stem mode = the same four estimates: vocals takes mask_v, instrumental
 *   takes 1 − mask_v (vocals + instrumental = mix exactly)
 * - bins 1024..2048 extend each frame's mask by its mean over the 1024
 *   modeled bins (the card's "average" band rule; the extended masks still
 *   sum to 1, so the stems still add back to the mix exactly)
 * - iSTFT overlap-add divided by a WOLA envelope computed once for the whole
 *   output (per-stem accumulation was a 1/4-gain bug)
 * - processing in 4-split chunks is bit-identical to whole-track processing
 *   (U-Net windows never straddle chunk borders; verified head-512 corr 1.0)
 */

import { CH, EPS, HOP, KEPT, NFB, SPLIT, envelopeFor, fft, framesFor, hannWindow, istftInto, stftInto } from "./stft";

export const SR = 44100;
export const SOURCES_4 = ["vocals", "drums", "bass", "other"] as const;

const ORT_VERSION = "1.23.2";
const MODEL_BASE = "/runtime/model/spleeter-v1";
const CACHE_NAME = "instrumental-maker-model-spleeter-v1";

/** One entry per U-Net; each file is verified against this digest on download. */
export const MODEL_FILES: ReadonlyArray<{ stem: string; file: string; bytes: number; sha256: string }> = [
  {
    stem: "vocals",
    file: "vocals.fp16.onnx",
    bytes: 19714141,
    sha256: "db47148ab1c52709ce694893f532c91abfe3edc4d46238939570e036a22878ca",
  },
  {
    stem: "drums",
    file: "drums.fp16.onnx",
    bytes: 19714140,
    sha256: "7ae4002e5633634674f74dc3356d5875b0da894d59ce0f60e844bb8f9cb8aa92",
  },
  {
    stem: "bass",
    file: "bass.fp16.onnx",
    bytes: 19714139,
    sha256: "ba4c4949a27222492cca49859901a873b4b71461dc48c7c5a51f93d31eb11f55",
  },
  {
    stem: "other",
    file: "other.fp16.onnx",
    bytes: 19714140,
    sha256: "3cc59116cb7195946ab9596d8ca25984d09c0f8a70db8cf85d063132f97bc61d",
  },
];

/** Total model bytes downloaded once, then cached in the browser. */
export const MODEL_BYTES = MODEL_FILES.reduce((sum, f) => sum + f.bytes, 0);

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

async function sha256Hex(buf: Uint8Array): Promise<string> {
  // Copy into a plain ArrayBuffer: Node's Buffer pool and some browsers'
  // views are not accepted directly by subtle.digest.
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest("SHA-256", ab);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Pluggable engine IO. The browser path downloads each model file from this
 * site's own origin (streaming progress, Cache API, per-file sha256 verify)
 * and imports the pinned onnxruntime-web bundle; tests inject their own IO to
 * run the very same engine in Node.
 */
export interface EngineIo {
  loadModelBytes(
    def: { file: string; bytes: number; sha256: string },
    onBytes?: (received: number, total: number) => void,
  ): Promise<Uint8Array>;
  loadOrt(): Promise<OrtAny>;
}

const browserIo: EngineIo = {
  async loadModelBytes(def, onBytes) {
    const url = `${MODEL_BASE}/${def.file}`;
    const cache: Cache | null = typeof caches !== "undefined" ? await caches.open(CACHE_NAME) : null;
    const hit = cache ? await cache.match(url) : undefined;
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      if (buf.length === def.bytes) return buf;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error("model-download-" + res.status);
    let bytes: Uint8Array;
    const reader = res.body?.getReader();
    if (reader) {
      const parts: Uint8Array[] = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.byteLength;
        onBytes?.(got, def.bytes);
      }
      bytes = new Uint8Array(got);
      let at = 0;
      for (const p of parts) {
        bytes.set(p, at);
        at += p.byteLength;
      }
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
      onBytes?.(bytes.length, def.bytes);
    }
    if (bytes.length !== def.bytes) throw new Error("model-size");
    const hex = await sha256Hex(bytes);
    if (hex !== def.sha256) {
      if (cache) await cache.delete(url);
      throw new Error("model-checksum");
    }
    if (cache) {
      try {
        // bytes is a freshly allocated, exactly-sized view; hand Response its
        // own ArrayBuffer (BodyInit rejects a Buffer-pool view under strict TS)
        await cache.put(
          url,
          new Response(bytes.buffer as ArrayBuffer, {
            headers: { "content-type": "application/octet-stream" },
          }),
        );
      } catch {
        /* private mode: caching is best-effort */
      }
    }
    return bytes;
  },
  async loadOrt() {
    const ort = await dynamicImport(`/runtime/ort/${ORT_VERSION}/ort.all.bundle.min.mjs`);
    // Full origin URL: the wasm worker is created from a blob, and a
    // root-relative path cannot be resolved from inside a blob module
    // worker — that import dies silently and the job never starts.
    ort.env.wasm.wasmPaths = `${location.origin}/runtime/ort/${ORT_VERSION}/`;
    // Single-threaded WASM: measured faster per run on the preview runtime
    // (~0.3 s vs 0.5–8 s for the 4-thread path, which collapses under load),
    // needs no pthread workers or cross-origin isolation, and removes the
    // stalled-worker failure class entirely.
    ort.env.wasm.numThreads = 1;
    return ort;
  },
};

interface LoadedEngine {
  ort: OrtAny;
  sessions: OrtAny[];
}

let enginePromise: Promise<LoadedEngine> | null = null;

function createSession(ort: OrtAny, bytes: Uint8Array): Promise<OrtAny> {
  // A session create that never resolves (its pthread workers were blocked
  // from starting) must fail loudly instead of hanging the Model stage
  // forever; getEngine resets enginePromise on rejection so a retry works.
  return new Promise<OrtAny>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("engine load timed out")), 120_000);
    ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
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
}

/** Download all model files (once) and create the four U-Net sessions. */
export function getEngine(
  onModelProgress?: (frac: number) => void,
  signal?: AbortSignal,
  io?: EngineIo,
): Promise<LoadedEngine> {
  if (!enginePromise) {
    const loader = io ?? browserIo;
    enginePromise = (async () => {
      // All four files download in parallel; progress is the share of total
      // bytes arrived so far.
      const ortPromise = loader.loadOrt();
      const counts = new Array<number>(MODEL_FILES.length).fill(0);
      const buffers = await Promise.all(
        MODEL_FILES.map((def, i) =>
          loader.loadModelBytes(def, (received) => {
            if (signal?.aborted) throw new StopError();
            counts[i] = received;
            let got = 0;
            for (const c of counts) got += c;
            onModelProgress?.(got / MODEL_BYTES);
          }),
        ),
      );
      let done = 0;
      for (const bytes of buffers) done += bytes.length;
      if (done !== MODEL_BYTES) throw new Error("model-size");
      if (signal?.aborted) throw new StopError();
      const ort = await ortPromise;
      if (io) ort.env.wasm.numThreads = 1;
      ort.env.logLevel = "error";
      // Sessions in parallel too (each still guarded by its own timeout).
      const sessions: OrtAny[] = await Promise.all(buffers.map((bytes) => createSession(ort, bytes)));
      return { ort, sessions };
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
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
  /** 2-stem mode: ["instrumental", "vocals"]; 4-stem: SOURCES_4. */
  names: string[];
  /** (lane * 2 + channel) * length + t, lane order = names order */
  channels: Float32Array[];
  length: number;
}

/** Worker-facing pieces for lib/split/infer.worker.ts / lib/split/split.worker.ts. */

/** Load the pinned onnxruntime-web build from this site's own origin. */
export function loadOrtRuntime() {
  return browserIo.loadOrt();
}

/**
 * One U-Net pass on a packed magnitude chunk — the same tensor shape and
 * output read as the local (no-pool) path above.
 */
export async function runUnet(
  ort: { Tensor: any },
  session: { inputNames: string[]; outputNames: string[]; run: (feeds: Record<string, any>) => Promise<any> },
  mag: Float32Array,
  bCount: number,
): Promise<Float32Array> {
  const x = new ort.Tensor("float32", mag, [2, bCount, SPLIT, KEPT]);
  const res = await session.run({ [session.inputNames[0]]: x });
  return res[session.outputNames[0]].data as Float32Array;
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Split a stereo mix on the visitor's device. left/right must be the same
 * length at 44.1 kHz. stems "2" → instrumental + vocals (exact complement),
 * stems "4" → vocals, drums, bass, other. Both run the same four U-Nets and
 * Wiener-normalize their estimates; the stems add back to the mix exactly.
 */
export async function separate(
  left: Float32Array,
  right: Float32Array,
  opts: {
    stems?: "2" | "4";
    onProgress?: (p: ProgressInfo) => void;
    shouldStop?: () => boolean;
    onModelProgress?: (frac: number) => void;
    signal?: AbortSignal;
    /** Injected by the node harness; the browser path is used otherwise. */
    io?: EngineIo;
    /**
     * Runs the four U-Nets for one chunk and returns each model's magnitude
     * estimate. The worker-pool path (lib/split/split.worker.ts) provides this
     * so the four passes run on parallel cores; without it the sessions of
     * getEngine run here, one after another.
     */
    est?: (mag: Float32Array, bCount: number, modelIndex: number) => Promise<Float32Array>;
  } = {},
): Promise<SeparatedStems> {
  const mode = opts.stems ?? "4";
  const nOut = mode === "2" ? 2 : 4;
  const engine = opts.est
    ? null
    : await getEngine(opts.onModelProgress, opts.signal, opts.io);
  const total = left.length;
  const frames = framesFor(total);
  const splits = Math.ceil(frames / SPLIT);
  const chunks = Math.ceil(splits / CH);
  const totalRuns = chunks * MODEL_FILES.length;

  // Whole-output accumulators + the WOLA envelope, computed once.
  const accs: Float32Array[] = [];
  for (let s = 0; s < nOut; s++) accs.push(new Float32Array(total), new Float32Array(total));
  const env = envelopeFor(total, frames);
  const re = new Float32Array(2 * frames * NFB);
  const im = new Float32Array(2 * frames * NFB);

  // Per-lane lane→model mapping. Mode 2 takes the vocals estimate only:
  // lane 0 (instrumental) applies 1 − mask_v, lane 1 (vocals) applies mask_v.
  const lanes: Array<{ ei: number; complement: boolean }> =
    mode === "2"
      ? [
          { ei: 0, complement: true },
          { ei: 0, complement: false },
        ]
      : SOURCES_4.map((_, s) => ({ ei: s, complement: false }));

  const t0 = performance.now();
  let runIdx = 0;
  const tick = async (frac: number) => {
    const elapsed = (performance.now() - t0) / 1000;
    opts.onProgress?.({
      stage: "separating",
      frac: (runIdx + frac) / totalRuns,
      seg: runIdx + 1,
      segs: totalRuns,
      etaSec: runIdx >= 4 ? (elapsed / (runIdx + frac)) * (totalRuns - runIdx - frac) : undefined,
    });
    await yieldToUi();
  };

  const scratchRe = new Float32Array(2 * CH * SPLIT * NFB);
  const scratchIm = new Float32Array(2 * CH * SPLIT * NFB);

  for (let k = 0; k < chunks; k++) {
    if (opts.shouldStop?.() || opts.signal?.aborted) throw new StopError();
    const b0 = k * CH;
    const bCount = Math.min(CH, splits - b0);
    const f0 = b0 * SPLIT;
    const nF = bCount * SPLIT;

    stftInto(left, right, f0, nF, frames, re, im);

    // magnitudes of the first KEPT bins, channel-major [2, bCount, SPLIT, KEPT]
    const magBuf = new Float32Array(2 * nF * KEPT);
    for (let c = 0; c < 2; c++) {
      for (let gf = f0; gf < f0 + nF; gf++) {
        if (gf >= frames) continue;
        const src = (c * frames + gf) * NFB;
        const dst = (c * nF + (gf - f0)) * KEPT;
        for (let bin = 0; bin < KEPT; bin++) {
          const r = re[src + bin];
          const i2 = im[src + bin];
          magBuf[dst + bin] = Math.sqrt(r * r + i2 * i2);
        }
      }
    }

    const est: Float32Array[] = opts.est
      ? await Promise.all(MODEL_FILES.map((_, mi) => opts.est!(magBuf, bCount, mi)))
      : await runLocal(engine!, magBuf, bCount, opts, tick);
    await tick(1);

    // Wiener denominators: Σ_s e_s² + ε  (n = 4 in both modes)
    const denomBuf = new Float32Array(2 * nF * KEPT);
    for (let c = 0; c < 2; c++) {
      const base = c * nF * KEPT;
      for (let i = 0; i < nF * KEPT; i++) {
        let d = EPS;
        for (let mi = 0; mi < MODEL_FILES.length; mi++) {
          const v = est[mi][base + i];
          d += v * v;
        }
        denomBuf[base + i] = d;
      }
    }

    // Per-frame mean of each estimate's Wiener mask over the modeled bins —
    // extends the mask to bins KEPT..NFB (the card's "average" band rule;
    // the four extended masks still sum to 1 at every bin).
    const meanMask = est.map((e) => {
      const m = new Float32Array(2 * nF);
      for (let c = 0; c < 2; c++) {
        for (let lf = 0; lf < nF; lf++) {
          const base = (c * nF + lf) * KEPT;
          let s = 0;
          for (let bin = 0; bin < KEPT; bin++) {
            const v = e[base + bin];
            s += (v * v + EPS / MODEL_FILES.length) / denomBuf[base + bin];
          }
          m[c * nF + lf] = s / KEPT;
        }
      }
      return m;
    });

    for (let li = 0; li < nOut; li++) {
      const { ei, complement } = lanes[li];
      for (let c = 0; c < 2; c++) {
        for (let gf = f0; gf < f0 + nF; gf++) {
          const real = gf < frames;
          const src = (c * frames + gf) * NFB;
          const dst = (c * nF + (gf - f0)) * NFB;
          const mBase = (c * nF + (gf - f0)) * KEPT;
          for (let bin = 0; bin < NFB; bin++) {
            if (!real) {
              scratchRe[dst + bin] = 0;
              scratchIm[dst + bin] = 0;
              continue;
            }
            let msk: number;
            if (bin < KEPT) {
              const v = est[ei][mBase + bin];
              msk = (v * v + EPS / MODEL_FILES.length) / denomBuf[mBase + bin];
            } else {
              msk = meanMask[ei][c * nF + (gf - f0)];
            }
            if (complement) msk = 1 - msk;
            scratchRe[dst + bin] = re[src + bin] * msk;
            scratchIm[dst + bin] = im[src + bin] * msk;
          }
        }
        // istftInto reads one channel's [nF][NFB] block, so hand it this
        // channel's slice — an unoffset call read channel 0 for both, making
        // every stem's R channel a copy of its L (rel(R−L)/rmsR ≈ 0.76 on
        // the sample song; found against the card's recipe).
        istftInto(
          scratchRe.subarray(c * nF * NFB),
          scratchIm.subarray(c * nF * NFB),
          nF,
          f0,
          accs[li * 2 + c],
        );
      }
    }

    runIdx += MODEL_FILES.length;
    const done = runIdx;
    const elapsed = (performance.now() - t0) / 1000;
    opts.onProgress?.({
      stage: "separating",
      frac: done / totalRuns,
      seg: done,
      segs: totalRuns,
      etaSec: (elapsed / done) * (totalRuns - done),
    });
    await yieldToUi();
  }

  opts.onProgress?.({ stage: "finishing", frac: 1 });
  const out: Float32Array[] = [];
  for (let li = 0; li < nOut; li++) {
    for (let c = 0; c < 2; c++) {
      const acc = accs[li * 2 + c];
      const o = new Float32Array(total);
      for (let i = 0; i < total; i++) {
        const e = env[i];
        o[i] = e > 1e-8 ? acc[i] / e : 0;
      }
      out.push(o);
    }
  }
  const names =
    mode === "2" ? ["instrumental", "vocals"] : [...SOURCES_4];
  return { sampleRate: SR, names, channels: out, length: total };
}

/**
 * Run the four U-Nets sequentially on this thread (no worker pool). This is
 * the node-harness path; in the browser the coordinator worker provides
 * opts.est so the four passes run on parallel cores.
 */
async function runLocal(
  engine: { ort: any; sessions: Array<{ inputNames: string[]; outputNames: string[]; run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: Float32Array }>> }>; },
  magBuf: Float32Array,
  bCount: number,
  opts: { shouldStop?: () => boolean; signal?: AbortSignal },
  tick: (frac: number) => Promise<void>,
): Promise<Float32Array[]> {
  const { ort, sessions } = engine;
  const inputName = sessions[0].inputNames[0];
  const outputName = sessions[0].outputNames[0];
  const x = new ort.Tensor("float32", magBuf, [2, bCount, SPLIT, KEPT]);
  const est: Float32Array[] = [];
  for (let mi = 0; mi < MODEL_FILES.length; mi++) {
    if (opts.shouldStop?.() || opts.signal?.aborted) throw new StopError();
    await tick(mi / MODEL_FILES.length);
    const res = await sessions[mi].run({ [inputName]: x });
    est.push(res[outputName].data as Float32Array);
  }
  return est;
}

/** Sum the three instrument stems into an instrumental pair (4-stem mode). */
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
