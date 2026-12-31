import * as ort from "./ort.webgpu.min.mjs";
import { fftRealRadix2, fftComplexRadix2, fft5120Real, ifft5120Complex, periodicHann, reflectPad } from "./fast-fft.js";

const CHUNK_BYTES = 21_000_000;
const DOWNLOAD_CONCURRENCY = 4;
const MODEL_CACHE = "im-ai-models-v3";

const MODELS = {
  spleeter: {
    id: "spleeter",
    prefix: "sp24cef8-",
    bytes: 19_681_017,
  },
  mdx: {
    id: "mdx",
    prefix: "mdx3c4b5b-",
    bytes: 59_074_342,
  },
  ht32: {
    id: "ht32",
    prefix: "",
    bytes: 180_534_758,
  },
};

// Configure WASM runtime. Up to 8 threads on cross-origin isolated pages for fast CPU fallback.
const canThread = Boolean(self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined");
const hwThreads = self.navigator?.hardwareConcurrency || 4;
const defaultThreads = canThread ? Math.max(2, Math.min(8, hwThreads > 2 ? hwThreads - 1 : hwThreads)) : 1;
ort.env.wasm.wasmPaths = new URL(".", self.location.href).href;

let gpuProbePromise = null;
async function probeWebGPU() {
  if (gpuProbePromise) return gpuProbePromise;
  gpuProbePromise = (async () => {
    if (!self.navigator?.gpu) return { webgpu: false, f16: false };
    try {
      const adapter = await self.navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) return { webgpu: false, f16: false };
      return { webgpu: true, f16: Boolean(adapter.features?.has?.("shader-f16")) };
    } catch {
      return { webgpu: false, f16: false };
    }
  })();
  return gpuProbePromise;
}

// Persistent session cache + in-flight dedup so prewarm + immediate click never
// download or compile the same model twice.
let activeSession = null; // { key, modelId, provider, session }
let pendingSession = null; // { key, promise }
let desiredKey = null;

async function releaseSession() {
  pendingSession = null;
  if (!activeSession) return;
  const s = activeSession.session;
  activeSession = null;
  try {
    await s.release?.();
  } catch {
    /* ignore */
  }
}

async function openModelCache() {
  try {
    if ("caches" in self) return await caches.open(MODEL_CACHE);
  } catch {
    /* ignore */
  }
  return null;
}

async function readChunk(cache, prefix, pos, expected, onBytes) {
  const rel = `./${prefix}${pos}.bin`;
  const url = new URL(rel, self.location.href).href;
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        const part = new Uint8Array(await hit.arrayBuffer());
        if (part.length === expected) {
          onBytes?.(part.length);
          return part;
        }
        await cache.delete(url);
      }
    } catch {
      // Fall through to network fetch.
    }
  }
  const response = await fetch(rel, { cache: "force-cache" });
  if (!response.ok) throw Error(`Model download failed (${response.status})`);
  const clone = cache ? response.clone() : null;
  // Stream the body so slow links report bytes as they land — a single
  // arrayBuffer() wait is what left the page frozen on "Loading AI model…".
  let part;
  if (response.body && onBytes) {
    const reader = response.body.getReader();
    const pieces = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      received += value.length;
      onBytes(value.length);
    }
    part = new Uint8Array(received);
    let at = 0;
    for (const piece of pieces) {
      part.set(piece, at);
      at += piece.length;
    }
  } else {
    part = new Uint8Array(await response.arrayBuffer());
    onBytes?.(part.length);
  }
  if (part.length !== expected) throw Error(`Incomplete model chunk at ${pos}`);
  if (cache && clone) {
    try {
      await cache.put(url, clone);
    } catch {
      /* quota exceeded or private browsing */
    }
  }
  return part;
}

async function loadModelBuffer(spec, onBytes) {
  const cache = await openModelCache();
  const model = new Uint8Array(spec.bytes);
  const offsets = [];
  for (let pos = 0; pos < spec.bytes; pos += CHUNK_BYTES) {
    offsets.push({ pos, expected: Math.min(CHUNK_BYTES, spec.bytes - pos) });
  }
  let loadedBytes = 0;
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, offsets.length) }, async () => {
    while (nextIdx < offsets.length) {
      const item = offsets[nextIdx++];
      const part = await readChunk(cache, spec.prefix, item.pos, item.expected, (n) => {
        loadedBytes += n;
        onBytes?.(loadedBytes, spec.bytes);
      });
      model.set(part, item.pos);
      onBytes?.(loadedBytes, spec.bytes);
    }
  });
  await Promise.all(workers);
  return model;
}

async function ensureSession(modelId, provider, singleThread, onProgress, isPrewarm = false) {
  const threads = singleThread ? 1 : defaultThreads;
  const key = `${modelId}:${provider}:${threads}`;
  const spec = MODELS[modelId];
  const done = { loaded: spec.bytes, total: spec.bytes };
  if (!isPrewarm) desiredKey = key;
  if (activeSession?.key === key) {
    onProgress?.(1, done);
    return activeSession.session;
  }
  if (pendingSession?.key === key) {
    const session = await pendingSession.promise;
    onProgress?.(1, done);
    return session;
  }
  if (pendingSession) {
    try {
      await pendingSession.promise;
    } catch {
      /* ignore */
    }
    if (isPrewarm && desiredKey && desiredKey !== key) return null;
  }
  await releaseSession();
  ort.env.wasm.numThreads = threads;
  const loadPromise = (async () => {
    let modelBytes = await loadModelBuffer(spec, (loaded, total) => onProgress?.((loaded / total) * 0.88, { loaded, total }));
    // If a real run requested a different model while prewarm was downloading,
    // skip compiling the unwanted session (chunks are already cached!).
    if (isPrewarm && desiredKey && desiredKey !== key) {
      modelBytes = null;
      return null;
    }
    const executionProviders = provider === "webgpu" ? ["webgpu", "wasm"] : ["wasm"];
    const session = await ort.InferenceSession.create(modelBytes, {
      executionProviders,
      graphOptimizationLevel: "basic",
    });
    // Allow GC of the raw ONNX buffer immediately after session creation.
    modelBytes = null;
    activeSession = { key, modelId, provider, session };
    return session;
  })();
  pendingSession = { key, promise: loadPromise };
  try {
    const session = await loadPromise;
    onProgress?.(1, done);
    return session;
  } finally {
    if (pendingSession?.promise === loadPromise) pendingSession = null;
  }
}

// ============================================================================
// Engine S: Spleeter 2-stem FP16 (19.7 MB, ~10-12s for 3-min song, streaming)
// Chunk-by-chunk STFT -> ONNX -> iSTFT keeps RAM tiny and emits an early
// ~23s preview after the first 2 chunks (~1.5s) on longer songs.
// ============================================================================

const SP_NFFT = 4096;
const SP_HOP = 1024;
const SP_BINS = 2049;
const SP_F = 1024;
const SP_T = 512; // ~11.89s per chunk
const SP_PAD = SP_NFFT >> 1;
const SP_HANN = periodicHann(SP_NFFT);

function reflectSample(arr, idx) {
  const n = arr.length;
  if (n <= 1) return n === 1 ? arr[0] : 0;
  let k = idx;
  if (k < 0) k = -k;
  if (k >= n) {
    const period = 2 * (n - 1);
    k = k % period;
    if (k >= n) k = period - k;
  }
  return arr[k];
}

async function runSpleeterFast(session, left, right, onProgress, onPreview) {
  const totalSamples = left.length;
  const paddedLen = totalSamples + 2 * SP_PAD;
  const rawFrames = Math.floor((paddedLen - SP_NFFT) / SP_HOP) + 1;
  const numChunks = Math.max(1, Math.ceil(rawFrames / SP_T));

  const istftLen = (rawFrames - 1) * SP_HOP + SP_NFFT;
  const winSum = new Float32Array(istftLen);
  for (let f = 0; f < rawFrames; f++) {
    const st = f * SP_HOP;
    for (let i = 0; i < SP_NFFT; i++) {
      const w = SP_HANN[i];
      winSum[st + i] += w * w;
    }
  }

  const accL = new Float32Array(istftLen);
  const accR = new Float32Array(istftLen);

  // Per-chunk scratch buffers (only ~16 MB total regardless of song length)
  const chunkReL = new Float32Array(SP_T * SP_BINS);
  const chunkImL = new Float32Array(SP_T * SP_BINS);
  const chunkReR = new Float32Array(SP_T * SP_BINS);
  const chunkImR = new Float32Array(SP_T * SP_BINS);
  const chunkElems = SP_T * SP_F;
  const chunkX = new Float32Array(2 * chunkElems);
  const winBuf = new Float32Array(SP_NFFT);
  const reOut = new Float32Array(SP_NFFT);
  const imOut = new Float32Array(SP_NFFT);
  const fullRe = new Float32Array(SP_NFFT);
  const fullIm = new Float32Array(SP_NFFT);

  const inName = session.inputNames[0];
  const outName = session.outputNames[0];
  // Emit a ~23s early preview on songs longer than ~24s (3+ chunks) right after chunk 1.
  const previewChunk = numChunks >= 3 ? 1 : -1;

  const tStart = performance.now();
  for (let k = 0; k < numChunks; k++) {
    const fStart = k * SP_T;
    const fCount = Math.min(SP_T, rawFrames - fStart);
    chunkX.fill(0);

    for (let lf = 0; lf < fCount; lf++) {
      const gf = fStart + lf;
      const sampleBase = gf * SP_HOP - SP_PAD;
      const bOff = lf * SP_BINS;
      const xOff = lf * SP_F;

      for (let i = 0; i < SP_NFFT; i++) {
        const s = sampleBase + i;
        winBuf[i] = (s >= 0 && s < totalSamples ? left[s] : reflectSample(left, s)) * SP_HANN[i];
      }
      fftRealRadix2(reOut, imOut, winBuf, SP_NFFT);
      for (let b = 0; b < SP_BINS; b++) {
        chunkReL[bOff + b] = reOut[b];
        chunkImL[bOff + b] = imOut[b];
      }
      for (let b = 0; b < SP_F; b++) {
        chunkX[xOff + b] = Math.hypot(reOut[b], imOut[b]);
      }

      for (let i = 0; i < SP_NFFT; i++) {
        const s = sampleBase + i;
        winBuf[i] = (s >= 0 && s < totalSamples ? right[s] : reflectSample(right, s)) * SP_HANN[i];
      }
      fftRealRadix2(reOut, imOut, winBuf, SP_NFFT);
      for (let b = 0; b < SP_BINS; b++) {
        chunkReR[bOff + b] = reOut[b];
        chunkImR[bOff + b] = imOut[b];
      }
      for (let b = 0; b < SP_F; b++) {
        chunkX[chunkElems + xOff + b] = Math.hypot(reOut[b], imOut[b]);
      }
    }

    const inp = new ort.Tensor("float32", chunkX, [2, 1, SP_T, SP_F]);
    const res = await session.run({ [inName]: inp });
    const vocSpec = res[outName].data;

    for (let lf = 0; lf < fCount; lf++) {
      const gf = fStart + lf;
      const bOff = lf * SP_BINS;
      const xOff = lf * SP_F;
      const st = gf * SP_HOP;

      for (let ch = 0; ch < 2; ch++) {
        const sRe = ch === 0 ? chunkReL : chunkReR;
        const sIm = ch === 0 ? chunkImL : chunkImR;
        const cOff = ch * chunkElems + xOff;
        for (let b = 0; b < SP_F; b++) {
          const mag = chunkX[cOff + b];
          let m = vocSpec[cOff + b] / (mag + 1e-8);
          if (m < 0) m = 0;
          else if (m > 1) m = 1;
          fullRe[b] = sRe[bOff + b] * m;
          fullIm[b] = sIm[bOff + b] * m;
        }
        // Above ~11 kHz: keep 100% in instrumental (cymbals/air stay sparkling)
        for (let b = SP_F; b < SP_BINS; b++) {
          fullRe[b] = 0;
          fullIm[b] = 0;
        }
        for (let b = 1; b < SP_BINS - 1; b++) {
          fullRe[SP_NFFT - b] = fullRe[b];
          fullIm[SP_NFFT - b] = -fullIm[b];
        }
        fftComplexRadix2(reOut, imOut, fullRe, fullIm, SP_NFFT, true);
        const target = ch === 0 ? accL : accR;
        for (let i = 0; i < SP_NFFT; i++) {
          target[st + i] += reOut[i] * SP_HANN[i];
        }
      }
    }

    inp.dispose?.();
    res[outName].dispose?.();

    const done = k + 1;
    const elapsed = (performance.now() - tStart) / 1000;
    const etaSec = done < numChunks ? (elapsed / done) * (numChunks - done) : 0;
    onProgress?.(done / numChunks, etaSec);

    if (k === previewChunk && onPreview) {
      const safeSamples = Math.min(totalSamples, (fStart + fCount) * SP_HOP - SP_PAD);
      if (safeSamples > 44100 * 6) {
        const pInstL = new Float32Array(safeSamples);
        const pInstR = new Float32Array(safeSamples);
        const pVocL = new Float32Array(safeSamples);
        const pVocR = new Float32Array(safeSamples);
        for (let i = 0; i < safeSamples; i++) {
          const ws = winSum[SP_PAD + i];
          const vl = ws > 1e-6 ? accL[SP_PAD + i] / ws : 0;
          const vr = ws > 1e-6 ? accR[SP_PAD + i] / ws : 0;
          pVocL[i] = vl;
          pVocR[i] = vr;
          pInstL[i] = left[i] - vl;
          pInstR[i] = right[i] - vr;
        }
        onPreview({
          names: ["instrumental", "vocals"],
          channels: [pInstL, pInstR, pVocL, pVocR],
          sampleRate: 44100,
          duration: safeSamples / 44100,
        });
      }
    }
  }

  const vocL = new Float32Array(totalSamples);
  const vocR = new Float32Array(totalSamples);
  const instL = new Float32Array(totalSamples);
  const instR = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const ws = winSum[SP_PAD + i];
    const vl = ws > 1e-6 ? accL[SP_PAD + i] / ws : 0;
    const vr = ws > 1e-6 ? accR[SP_PAD + i] / ws : 0;
    vocL[i] = vl;
    vocR[i] = vr;
    instL[i] = left[i] - vl;
    instR[i] = right[i] - vr;
  }

  return {
    names: ["instrumental", "vocals"],
    channels: [instL, instR, vocL, vocR],
  };
}

// ============================================================================
// Engine A: UVR-MDX-NET-Inst_HQ_4 (59 MB, studio-grade 2-stem HD mode)
// ============================================================================

const MDX_NFFT = 5120;
const MDX_HOP = 1024;
const MDX_DIM_F = 2560;
const MDX_DIM_T = 256;
const MDX_CHUNK = MDX_HOP * (MDX_DIM_T - 1); // 261,120 samples (~5.92s)
const MDX_TRIM = MDX_NFFT >> 1; // 2,560 samples
const MDX_GEN = MDX_CHUNK - 2 * MDX_TRIM; // 256,000 samples (~5.80s)
const MDX_COMPENSATE = 1.019;
const MDX_HANN = periodicHann(MDX_NFFT);

function mdxStftInto(chunkL, chunkR, tensorData) {
  const pad = MDX_TRIM;
  const paddedL = reflectPad(chunkL, pad, pad);
  const paddedR = reflectPad(chunkR, pad, pad);
  const windowed = new Float32Array(MDX_NFFT);
  const reOut = new Float32Array(MDX_NFFT);
  const imOut = new Float32Array(MDX_NFFT);
  const planeStride = MDX_DIM_F * MDX_DIM_T;

  for (let ch = 0; ch < 2; ch++) {
    const src = ch === 0 ? paddedL : paddedR;
    const reBase = ch * 2 * planeStride;
    const imBase = (ch * 2 + 1) * planeStride;
    for (let t = 0; t < MDX_DIM_T; t++) {
      const start = t * MDX_HOP;
      for (let i = 0; i < MDX_NFFT; i++) windowed[i] = src[start + i] * MDX_HANN[i];
      fft5120Real(reOut, imOut, windowed);
      for (let f = 0; f < MDX_DIM_F; f++) {
        const idx = f * MDX_DIM_T + t;
        tensorData[reBase + idx] = reOut[f];
        tensorData[imBase + idx] = imOut[f];
      }
    }
  }
}

function mdxIstftFrom(specData) {
  const totalLen = (MDX_DIM_T - 1) * MDX_HOP + MDX_NFFT;
  const fullRe = new Float32Array(MDX_NFFT);
  const fullIm = new Float32Array(MDX_NFFT);
  const outRe = new Float32Array(MDX_NFFT);
  const outIm = new Float32Array(MDX_NFFT);
  const planeStride = MDX_DIM_F * MDX_DIM_T;
  const winSum = new Float32Array(totalLen);
  for (let t = 0; t < MDX_DIM_T; t++) {
    const start = t * MDX_HOP;
    for (let i = 0; i < MDX_NFFT; i++) {
      const w = MDX_HANN[i];
      winSum[start + i] += w * w;
    }
  }

  const outL = new Float32Array(MDX_CHUNK);
  const outR = new Float32Array(MDX_CHUNK);
  const acc = new Float32Array(totalLen);

  for (let ch = 0; ch < 2; ch++) {
    acc.fill(0);
    const reBase = ch * 2 * planeStride;
    const imBase = (ch * 2 + 1) * planeStride;
    for (let t = 0; t < MDX_DIM_T; t++) {
      for (let f = 0; f < MDX_DIM_F; f++) {
        const idx = f * MDX_DIM_T + t;
        fullRe[f] = specData[reBase + idx];
        fullIm[f] = specData[imBase + idx];
      }
      fullRe[MDX_DIM_F] = 0;
      fullIm[MDX_DIM_F] = 0;
      for (let f = 1; f < MDX_DIM_F; f++) {
        fullRe[MDX_NFFT - f] = fullRe[f];
        fullIm[MDX_NFFT - f] = -fullIm[f];
      }
      ifft5120Complex(outRe, outIm, fullRe, fullIm);
      const start = t * MDX_HOP;
      for (let i = 0; i < MDX_NFFT; i++) {
        acc[start + i] += outRe[i] * MDX_HANN[i];
      }
    }
    const target = ch === 0 ? outL : outR;
    for (let i = 0; i < MDX_CHUNK; i++) {
      const ws = winSum[MDX_TRIM + i];
      target[i] = ws > 1e-8 ? acc[MDX_TRIM + i] / ws : 0;
    }
  }
  return { left: outL, right: outR };
}

async function runMdx2Stem(session, left, right, onProgress, onPreview) {
  const totalSamples = left.length;
  // Pad input by MDX_TRIM on both ends so every interior sample gets clean center context.
  const paddedLen = totalSamples + 2 * MDX_TRIM;
  const padL = new Float32Array(paddedLen);
  const padR = new Float32Array(paddedLen);
  padL.set(left, MDX_TRIM);
  padR.set(right, MDX_TRIM);

  // Small crossfade overlap (2048 samples ~46ms) across adjacent MDX_GEN blocks avoids any seam.
  const fade = 2048;
  const step = MDX_GEN - fade;
  const numChunks = Math.max(1, Math.ceil(Math.max(0, totalSamples - fade) / step));

  const instL = new Float32Array(totalSamples);
  const instR = new Float32Array(totalSamples);
  const weights = new Float32Array(totalSamples);
  const chunkL = new Float32Array(MDX_CHUNK);
  const chunkR = new Float32Array(MDX_CHUNK);
  const tensorData = new Float32Array(4 * MDX_DIM_F * MDX_DIM_T);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];

  const tStart = performance.now();
  for (let c = 0; c < numChunks; c++) {
    const outStart = c * step;
    const srcStart = outStart; // padL already shifted by MDX_TRIM, so srcStart..srcStart+MDX_CHUNK covers outStart-MDX_TRIM..outStart+MDX_GEN+MDX_TRIM
    const avail = Math.min(MDX_CHUNK, paddedLen - srcStart);
    chunkL.fill(0);
    chunkR.fill(0);
    if (avail > 0) {
      chunkL.set(padL.subarray(srcStart, srcStart + avail));
      chunkR.set(padR.subarray(srcStart, srcStart + avail));
    }

    mdxStftInto(chunkL, chunkR, tensorData);
    const inputTensor = new ort.Tensor("float32", tensorData, [1, 4, MDX_DIM_F, MDX_DIM_T]);
    const outputs = await session.run({ [inputName]: inputTensor });
    const outTensor = outputs[outputName];
    const specOut = outTensor.data;
    const wave = mdxIstftFrom(specOut);
    inputTensor.dispose?.();
    outTensor.dispose?.();

    const copyLen = Math.min(MDX_GEN, totalSamples - outStart);
    for (let i = 0; i < copyLen; i++) {
      let w = 1;
      if (c > 0 && i < fade) w = i / fade;
      if (c < numChunks - 1 && i >= MDX_GEN - fade) {
        const wOut = (MDX_GEN - i) / fade;
        if (wOut < w) w = wOut;
      }
      const pos = outStart + i;
      instL[pos] += wave.left[MDX_TRIM + i] * MDX_COMPENSATE * w;
      instR[pos] += wave.right[MDX_TRIM + i] * MDX_COMPENSATE * w;
      weights[pos] += w;
    }

    const done = c + 1;
    const elapsed = (performance.now() - tStart) / 1000;
    const etaSec = done < numChunks ? (elapsed / done) * (numChunks - done) : 0;
    onProgress?.(done / numChunks, etaSec);

    // Emit early ~22s preview after chunk 3 on longer tracks in HD mode too
    if (c === 3 && numChunks >= 6 && onPreview) {
      const safeSamples = Math.min(totalSamples, c * step + MDX_GEN - fade);
      if (safeSamples > 44100 * 6) {
        const pInstL = new Float32Array(safeSamples);
        const pInstR = new Float32Array(safeSamples);
        const pVocL = new Float32Array(safeSamples);
        const pVocR = new Float32Array(safeSamples);
        for (let i = 0; i < safeSamples; i++) {
          const w = weights[i];
          const il = w > 0 ? instL[i] / w : 0;
          const ir = w > 0 ? instR[i] / w : 0;
          pInstL[i] = il;
          pInstR[i] = ir;
          pVocL[i] = left[i] - il;
          pVocR[i] = right[i] - ir;
        }
        onPreview({
          names: ["instrumental", "vocals"],
          channels: [pInstL, pInstR, pVocL, pVocR],
          sampleRate: 44100,
          duration: safeSamples / 44100,
        });
      }
    }
  }

  const vocL = new Float32Array(totalSamples);
  const vocR = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    const w = weights[i];
    const il = w > 0 ? instL[i] / w : 0;
    const ir = w > 0 ? instR[i] / w : 0;
    instL[i] = il;
    instR[i] = ir;
    vocL[i] = left[i] - il;
    vocR[i] = right[i] - ir;
  }

  return {
    names: ["instrumental", "vocals"],
    channels: [instL, instR, vocL, vocR],
  };
}

// ============================================================================
// Engine B: Fast HTDemucs (FP16 on WebGPU shader-f16, FP32 fallback)
// ============================================================================

const HT_FFT = 4096;
const HT_HOP = 1024;
const HT_SAMPLES = 343_980;
const HT_BINS = 2048;
const HT_FRAMES = 336;
const HT_OVERLAP = 0.125; // ~0.98s crossfade (43k samples) — seamless, ~15% faster than 0.25
const HT_HANN = periodicHann(HT_FFT);
const HT_STFT_SCALE = 1 / Math.sqrt(HT_FFT);
const HT_ISTFT_SCALE = Math.sqrt(HT_FFT);

function htStft(signal, numFrames, frameRe, frameIm, winBuf) {
  const numBins = HT_FFT / 2 + 1;
  const specRe = new Float32Array(numFrames * numBins);
  const specIm = new Float32Array(numFrames * numBins);
  for (let frame = 0; frame < numFrames; frame++) {
    const start = frame * HT_HOP;
    for (let i = 0; i < HT_FFT; i++) winBuf[i] = signal[start + i] * HT_HANN[i];
    fftRealRadix2(frameRe, frameIm, winBuf, HT_FFT);
    const off = frame * numBins;
    for (let k = 0; k < numBins; k++) {
      specRe[off + k] = frameRe[k] * HT_STFT_SCALE;
      specIm[off + k] = frameIm[k] * HT_STFT_SCALE;
    }
  }
  return { re: specRe, im: specIm };
}

function htIstftTrack(freqOutput, trackIdx, targetLength, scratch) {
  const numChannels = 4;
  const paddedBins = HT_BINS + 1;
  const paddedFrames = HT_FRAMES + 4;
  const istftLen = (paddedFrames - 1) * HT_HOP + HT_FFT;
  const { fullRe, fullIm, outRe, outIm, acc, winSum } = scratch;
  const baseTrack = trackIdx * numChannels * HT_BINS * HT_FRAMES;
  const planeSize = HT_BINS * HT_FRAMES;
  const totalOffset = HT_FFT / 2 + Math.floor(HT_HOP / 2) * 3;

  const outL = new Float32Array(targetLength);
  const outR = new Float32Array(targetLength);

  for (let ch = 0; ch < 2; ch++) {
    acc.fill(0);
    const reBase = baseTrack + ch * 2 * planeSize;
    const imBase = baseTrack + (ch * 2 + 1) * planeSize;

    for (let f = 0; f < HT_FRAMES; f++) {
      for (let b = 0; b < HT_BINS; b++) {
        const srcIdx = b * HT_FRAMES + f;
        fullRe[b] = freqOutput[reBase + srcIdx];
        fullIm[b] = freqOutput[imBase + srcIdx];
      }
      fullRe[HT_BINS] = 0;
      fullIm[HT_BINS] = 0;
      for (let k = 1; k < paddedBins - 1; k++) {
        fullRe[HT_FFT - k] = fullRe[k];
        fullIm[HT_FFT - k] = -fullIm[k];
      }
      fftComplexRadix2(outRe, outIm, fullRe, fullIm, HT_FFT, true);
      const start = (f + 2) * HT_HOP;
      for (let i = 0; i < HT_FFT && start + i < istftLen; i++) {
        acc[start + i] += outRe[i] * HT_HANN[i] * HT_ISTFT_SCALE;
      }
    }
    const target = ch === 0 ? outL : outR;
    for (let i = 0; i < targetLength; i++) {
      const p = totalOffset + i;
      const ws = winSum[p];
      target[i] = ws > 1e-8 ? acc[p] / ws : 0;
    }
  }
  return { left: outL, right: outR };
}

async function runHTDemucs(session, left, right, stems, onProgress) {
  const totalSamples = left.length;
  const stride = Math.floor(HT_SAMPLES * (1 - HT_OVERLAP));
  const numSegments = totalSamples <= HT_SAMPLES ? 1 : Math.ceil((totalSamples - HT_SAMPLES) / stride) + 1;

  // In 2-stem mode (fallback), only compute track 3 (vocals) iSTFT — saves 75% of JS iSTFT time!
  const activeTracks = stems === "2" ? [3] : [0, 1, 2, 3];
  const outputs = activeTracks.map(() => ({
    left: new Float32Array(totalSamples),
    right: new Float32Array(totalSamples),
  }));
  const weights = new Float32Array(totalSamples);

  // Reusable scratch buffers
  const paddedL = new Float32Array(HT_SAMPLES);
  const paddedR = new Float32Array(HT_SAMPLES);
  const inputAudio = new Float32Array(2 * HT_SAMPLES);
  const inputSpec = new Float32Array(4 * HT_BINS * HT_FRAMES);
  const frameRe = new Float32Array(HT_FFT);
  const frameIm = new Float32Array(HT_FFT);
  const winBuf = new Float32Array(HT_FFT);

  const paddedFrames = HT_FRAMES + 4;
  const istftLen = (paddedFrames - 1) * HT_HOP + HT_FFT;
  const winSum = new Float32Array(istftLen);
  for (let f = 0; f < paddedFrames; f++) {
    const start = f * HT_HOP;
    for (let i = 0; i < HT_FFT && start + i < istftLen; i++) {
      const w = HT_HANN[i];
      winSum[start + i] += w * w;
    }
  }
  const istftScratch = {
    fullRe: new Float32Array(HT_FFT),
    fullIm: new Float32Array(HT_FFT),
    outRe: new Float32Array(HT_FFT),
    outIm: new Float32Array(HT_FFT),
    acc: new Float32Array(istftLen),
    winSum,
  };

  const le = Math.ceil(HT_SAMPLES / HT_HOP);
  const pad = Math.floor(HT_HOP / 2) * 3;
  const padRight = pad + le * HT_HOP - HT_SAMPLES;
  const centerPad = HT_FFT / 2;

  const overlapWindow = new Float32Array(HT_SAMPLES);
  const fadeSamples = Math.max(1, Math.floor(HT_SAMPLES * HT_OVERLAP));
  for (let i = 0; i < HT_SAMPLES; i++) {
    const fi = Math.min(i / fadeSamples, 1);
    const fo = Math.min((HT_SAMPLES - i) / fadeSamples, 1);
    overlapWindow[i] = Math.min(fi, fo);
  }

  const tStart = performance.now();
  for (let segIdx = 0; segIdx < numSegments; segIdx++) {
    const start = segIdx === numSegments - 1 && numSegments > 1 ? Math.max(0, totalSamples - HT_SAMPLES) : segIdx * stride;
    const segLen = Math.min(HT_SAMPLES, totalSamples - start);
    paddedL.fill(0);
    paddedR.fill(0);
    paddedL.set(left.subarray(start, start + segLen));
    paddedR.set(right.subarray(start, start + segLen));

    const stftInL = reflectPad(reflectPad(paddedL, pad, padRight), centerPad, centerPad);
    const stftInR = reflectPad(reflectPad(paddedR, pad, padRight), centerPad, centerPad);
    const numStftFrames = Math.floor((stftInL.length - HT_FFT) / HT_HOP) + 1;
    const stftL = htStft(stftInL, numStftFrames, frameRe, frameIm, winBuf);
    const stftR = htStft(stftInR, numStftFrames, frameRe, frameIm, winBuf);

    const numBinsFull = HT_FFT / 2 + 1;
    const planeSize = HT_BINS * HT_FRAMES;
    for (let f = 0; f < HT_FRAMES; f++) {
      const srcRow = (f + 2) * numBinsFull;
      for (let b = 0; b < HT_BINS; b++) {
        const dstIdx = b * HT_FRAMES + f;
        inputSpec[dstIdx] = stftL.re[srcRow + b];
        inputSpec[planeSize + dstIdx] = stftL.im[srcRow + b];
        inputSpec[2 * planeSize + dstIdx] = stftR.re[srcRow + b];
        inputSpec[3 * planeSize + dstIdx] = stftR.im[srcRow + b];
      }
    }

    inputAudio.set(paddedL, 0);
    inputAudio.set(paddedR, HT_SAMPLES);

    const feeds = {};
    const tInput = new ort.Tensor("float32", inputAudio, [1, 2, HT_SAMPLES]);
    const tSpec = new ort.Tensor("float32", inputSpec, [1, 4, HT_BINS, HT_FRAMES]);
    feeds[session.inputNames[0]] = tInput;
    if (session.inputNames.length > 1) feeds[session.inputNames[1]] = tSpec;

    const results = await session.run(feeds);
    tInput.dispose?.();
    tSpec.dispose?.();

    const outNames = session.outputNames;
    let freqData = null;
    let timeData = null;
    for (const name of outNames) {
      const tensor = results[name];
      if (!tensor?.dims) continue;
      if (tensor.dims.length === 4 && tensor.dims[2] === 2) {
        timeData = tensor.data;
      } else if (tensor.dims.length === 5 && tensor.dims[2] === 4) {
        freqData = tensor.data;
      }
    }
    if (!timeData && !freqData) throw Error("Unexpected HTDemucs output tensors");

    for (let ti = 0; ti < activeTracks.length; ti++) {
      const t = activeTracks[ti];
      const specWave = freqData ? htIstftTrack(freqData, t, HT_SAMPLES, istftScratch) : null;
      const timeBaseL = t * 2 * HT_SAMPLES;
      const timeBaseR = timeBaseL + HT_SAMPLES;
      const outL = outputs[ti].left;
      const outR = outputs[ti].right;
      for (let i = 0; i < segLen; i++) {
        const w = numSegments === 1 ? 1 : overlapWindow[i];
        const lv = (specWave ? specWave.left[i] : 0) + (timeData ? timeData[timeBaseL + i] : 0);
        const rv = (specWave ? specWave.right[i] : 0) + (timeData ? timeData[timeBaseR + i] : 0);
        outL[start + i] += lv * w;
        outR[start + i] += rv * w;
      }
    }
    for (let i = 0; i < segLen; i++) {
      weights[start + i] += numSegments === 1 ? 1 : overlapWindow[i];
    }

    for (const k of outNames) results[k].dispose?.();

    const done = segIdx + 1;
    const elapsed = (performance.now() - tStart) / 1000;
    const etaSec = done < numSegments ? (elapsed / done) * (numSegments - done) : 0;
    onProgress?.(done / numSegments, etaSec);
  }

  for (let ti = 0; ti < outputs.length; ti++) {
    const outL = outputs[ti].left;
    const outR = outputs[ti].right;
    for (let i = 0; i < totalSamples; i++) {
      const w = weights[i];
      if (w > 0) {
        outL[i] /= w;
        outR[i] /= w;
      }
    }
  }

  if (stems === "2") {
    const vocL = outputs[0].left;
    const vocR = outputs[0].right;
    const instL = new Float32Array(totalSamples);
    const instR = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) {
      instL[i] = left[i] - vocL[i];
      instR[i] = right[i] - vocR[i];
    }
    return {
      names: ["instrumental", "vocals"],
      channels: [instL, instR, vocL, vocR],
    };
  }

  // Order: vocals, drums, bass, other
  return {
    names: ["vocals", "drums", "bass", "other"],
    channels: [
      outputs[3].left,
      outputs[3].right,
      outputs[0].left,
      outputs[0].right,
      outputs[1].left,
      outputs[1].right,
      outputs[2].left,
      outputs[2].right,
    ],
  };
}

// ============================================================================
// Worker message router: supports "prewarm" and "run"
// ============================================================================

async function pickModelAndProvider(stems, quality, forceCpu, forceHT) {
  const gpu = forceCpu ? { webgpu: false, f16: false } : await probeWebGPU();
  const provider = gpu.webgpu ? "webgpu" : "wasm";
  if (stems === "2" && !forceHT) {
    return { modelId: quality === "hd" ? "mdx" : "spleeter", provider };
  }
  // Use FP32 HTDemucs for 4-stem splits (FP16 variants overflow on onnxruntime-web 1.22).
  return { modelId: "ht32", provider };
}

async function handlePrewarm({ id, stems, quality }) {
  const { modelId, provider } = await pickModelAndProvider(stems, quality || "fast", false, false);
  let lastPost = 0;
  // Report download bytes even for the background prewarm: a run that starts
  // mid-download joins this session and its page reads these ticks as a
  // heartbeat (the run's own onProgress only fires once it owns the session).
  await ensureSession(modelId, provider, false, (f, dl) => {
    const now = Date.now();
    if (dl && now - lastPost < 250) return;
    lastPost = now;
    postMessage({
      type: "progress",
      id,
      frac: f,
      stage: "model",
      modelId,
      loadedBytes: dl ? dl.loaded : undefined,
      totalBytes: dl ? dl.total : undefined,
    });
  }, true);
  postMessage({ type: "prewarmed", id, modelId, provider });
}

async function handleRun({ id, left, right, stems, quality, cpu, singleThread, forceHT }) {
  const { modelId, provider } = await pickModelAndProvider(stems, quality || "fast", Boolean(cpu), Boolean(forceHT));
  // Throttled: streamed byte ticks arrive quickly on a good link, and ~4
  // posts a second is plenty for the page's progress line.
  let lastModelPost = 0;
  const session = await ensureSession(modelId, provider, Boolean(singleThread), (f, dl) => {
    const now = Date.now();
    if (dl && now - lastModelPost < 250) return;
    lastModelPost = now;
    postMessage({
      type: "progress",
      id,
      frac: 0.18 * f,
      stage: "model",
      modelId,
      loadedBytes: dl ? dl.loaded : undefined,
      totalBytes: dl ? dl.total : undefined,
    });
  });
  postMessage({ type: "progress", id, frac: 0.2, stage: "separating", modelId });

  const emitPreview = (preview) => {
    postMessage(
      {
        type: "preview",
        id,
        names: preview.names,
        channels: preview.channels,
        sampleRate: preview.sampleRate,
        duration: preview.duration,
        modelId,
      },
      preview.channels.map((c) => c.buffer),
    );
  };

  const out =
    modelId === "spleeter"
      ? await runSpleeterFast(
          session,
          left,
          right,
          (f, etaSec) => {
            postMessage({ type: "progress", id, frac: 0.2 + 0.76 * f, stage: "separating", etaSec, modelId });
          },
          emitPreview,
        )
      : modelId === "mdx"
        ? await runMdx2Stem(
            session,
            left,
            right,
            (f, etaSec) => {
              postMessage({ type: "progress", id, frac: 0.2 + 0.76 * f, stage: "separating", etaSec, modelId });
            },
            emitPreview,
          )
        : await runHTDemucs(session, left, right, stems, (f, etaSec) => {
            postMessage({ type: "progress", id, frac: 0.2 + 0.76 * f, stage: "separating", etaSec, modelId });
          });

  for (const channel of out.channels) {
    if (!channel.every(Number.isFinite)) throw Error("Invalid audio output");
  }
  postMessage(
    { type: "result", id, names: out.names, channels: out.channels, sampleRate: 44100, modelId, provider },
    out.channels.map((c) => c.buffer),
  );
}

self.onmessage = ({ data }) => {
  if (!data) return;
  if (data.type === "prewarm") {
    handlePrewarm(data).catch(() => {
      postMessage({ type: "prewarmed", id: data.id, ok: false });
    });
    return;
  }
  handleRun(data).catch((e) => {
    // Drop broken session so the next attempt starts clean.
    releaseSession().finally(() => {
      postMessage({ type: "error", id: data.id, error: String(e?.message ?? e) });
    });
  });
};
