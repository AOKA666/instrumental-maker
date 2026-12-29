import * as ort from "./ort.webgpu.min.mjs";
import { DemucsProcessor, CONSTANTS } from "demucs-web";

const MODEL_BYTES = 180534758;
const CHUNK_BYTES = 21000000;
const MODEL_CACHE = "htdemucs-e5e425-v1";

const canThread = Boolean(self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined");
const defaultThreads = canThread ? Math.max(1, Math.min(4, self.navigator?.hardwareConcurrency || 2)) : 1;
ort.env.wasm.wasmPaths = new URL(".", self.location.href).href;

async function readChunk(pos, expected) {
  const rel = "./" + pos + ".bin";
  const url = new URL(rel, self.location.href).href;
  let cache = null;
  try {
    if ("caches" in self) cache = await caches.open(MODEL_CACHE);
  } catch {
    cache = null;
  }
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        const part = new Uint8Array(await hit.arrayBuffer());
        if (part.length === expected) return part;
        await cache.delete(url);
      }
    } catch {
      // Fall through to network fetch.
    }
  }
  const response = await fetch(rel, { cache: "force-cache" });
  if (!response.ok) throw Error("Model download failed (" + response.status + ")");
  const clone = cache ? response.clone() : null;
  const part = new Uint8Array(await response.arrayBuffer());
  if (part.length !== expected) throw Error("Incomplete model chunk at " + pos);
  if (cache && clone) {
    cache.put(url, clone).catch(() => {});
  }
  return part;
}

async function loadModelBuffer() {
  const model = new Uint8Array(MODEL_BYTES);
  for (let pos = 0; pos < model.length; pos += CHUNK_BYTES) {
    const expected = Math.min(CHUNK_BYTES, model.length - pos);
    const part = await readChunk(pos, expected);
    model.set(part, pos);
    postMessage({ frac: 0.18 * (pos + part.length) / model.length, stage: "model" });
  }
  return model.buffer;
}

async function run({ left, right, stems, cpu, singleThread }) {
  ort.env.wasm.numThreads = singleThread ? 1 : defaultThreads;
  const modelBuffer = await loadModelBuffer();
  const stride = Math.floor(CONSTANTS.TRAINING_SAMPLES * (1 - CONSTANTS.SEGMENT_OVERLAP));
  const totalSegments = Math.max(1, Math.ceil(left.length / stride));
  const useWasmOnly = Boolean(cpu || !self.navigator?.gpu);
  const processor = new DemucsProcessor({
    ort,
    sessionOptions: { executionProviders: useWasmOnly ? ["wasm"] : ["webgpu", "wasm"] },
    onProgress: ({ currentSegment }) =>
      postMessage({ frac: 0.2 + 0.75 * Math.min(1, currentSegment / totalSegments), stage: "separating" }),
  });
  await processor.loadModel(modelBuffer);
  postMessage({ frac: 0.2, stage: "separating" });
  const result = await processor.separate(left, right);
  const v = result.vocals;
  const names = stems === "2" ? ["instrumental", "vocals"] : ["vocals", "drums", "bass", "other"];
  if (stems === "2") {
    for (let i = 0; i < left.length; i++) {
      left[i] -= v.left[i];
      right[i] -= v.right[i];
    }
    result.instrumental = { left, right };
  }
  const channels = names.flatMap((key) => [result[key].left, result[key].right]);
  for (const channel of channels) if (!channel.every(Number.isFinite)) throw Error("Invalid audio");
  postMessage({ names, channels, sampleRate: 44100 }, channels.map((c) => c.buffer));
}

self.onmessage = ({ data }) => run(data).catch((e) => postMessage({ error: String(e) }));
