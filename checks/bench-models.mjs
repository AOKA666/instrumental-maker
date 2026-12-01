// Benchmark: candidate Spleeter ONNX model variants × wasm thread counts, on
// the real credited sample song through the SHIPPED STFT (lib/split/stft.ts).
// Answers, with numbers, which model set ships for each split mode:
//   - sp2 (sherpa-onnx 2-stems): fp16 vs int8, and whether the int8 graph runs
//     at all on the wasm execution provider,
//   - bp4 (Best-Practice 4-stems): fp16 vs the locally quantized int8 pilot,
//   - numThreads 1 / 2 / 4 (node worker_threads here; the browser probe on the
//     served build re-measures under COOP/COEP before this ships).
// Also prints the mode-2 Wiener mask share so the B2 decision (does the sp2
// pair keep the instrumental real?) is settled on the same run.
// Run: THREADS=1 timeout 280 npx tsx checks/bench-models.mjs
import { readFileSync, existsSync } from "node:fs";
import * as ORT from "onnxruntime-web";
import { stftInto, framesFor, NFB, KEPT, SPLIT, CH } from "../lib/split/stft.ts";

ORT.env.logLevel = "error";
ORT.env.wasm.numThreads = Number(process.env.THREADS ?? "1");

const CANDIDATES = [
  ["sp2-vocals.fp16", ".cache/models/sp2-vocals.fp16.onnx"],
  ["sp2-accomp.fp16", ".cache/models/sp2-accompaniment.fp16.onnx"],
  ["sp2-vocals.int8", ".cache/models/sp2-vocals.int8.onnx"],
  ["sp2-accomp.int8", ".cache/models/sp2-accompaniment.int8.onnx"],
  ["bp4-vocals.fp16", ".cache/models/bp4-vocals.fp16.onnx"],
  ["bp4-vocals.int8", ".cache/models/bp4-vocals.int8.onnx"],
];

const { default: decodeAudioFile } = await import("audio-decode");
const d = await decodeAudioFile(readFileSync("public/audio/sample/original.mp3"));
const L = d.channelData[0];
const R = d.channelData[1];
const total = L.length;
const frames = framesFor(total);
const splits = Math.ceil(frames / SPLIT);
const chunks = Math.ceil(splits / CH);
const bCounts = [];
for (let k = 0; k < chunks; k++) bCounts.push(Math.min(CH, splits - k * CH));
console.log(
  `sample ${(total / 44100).toFixed(1)}s frames=${frames} splits=${splits} chunks=${chunks} shapes=[${bCounts.join(",")}]`,
);

const re = new Float32Array(2 * frames * NFB);
const im = new Float32Array(2 * frames * NFB);
stftInto(L, R, 0, splits * SPLIT, frames, re, im);
function mags(bCount, f0) {
  const nF = bCount * SPLIT;
  const m = new Float32Array(2 * nF * KEPT);
  for (let c = 0; c < 2; c++) {
    for (let gf = 0; gf < nF; gf++) {
      const g = f0 + gf;
      if (g >= frames) continue;
      const src = (c * frames + g) * NFB;
      const dst = (c * nF + gf) * KEPT;
      for (let k = 0; k < KEPT; k++) {
        const r = re[src + k];
        const ii = im[src + k];
        m[dst + k] = Math.sqrt(r * r + ii * ii);
      }
    }
  }
  return m;
}
const magSets = bCounts.map((b, k) => mags(b, k * CH * SPLIT));

console.log(`threads=${ORT.env.wasm.numThreads}`);
const loaded = {};
for (const [name, path] of CANDIDATES) {
  if (!existsSync(path)) {
    console.log(`${name}: (missing)`);
    continue;
  }
  let session;
  const tc = performance.now();
  try {
    session = await ORT.InferenceSession.create(readFileSync(path), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
  } catch (e) {
    console.log(`${name}: CREATE FAILED: ${e.message}`);
    continue;
  }
  const createS = (performance.now() - tc) / 1000;
  const inName = session.inputNames[0];
  const outName = session.outputNames[0];
  const outputs = [];
  let shapeMode = "rank4 [2,blocks,512,1024]";
  let tensors = magSets.map((m, i) => new ORT.Tensor("float32", m, [2, bCounts[i], SPLIT, KEPT]));
  try {
    const r = await session.run({ [inName]: tensors[tensors.length - 1] });
    outputs[tensors.length - 1] = r[outName].data;
  } catch (e1) {
    shapeMode = "rank3 [2,frames,1024]";
    try {
      tensors = magSets.map((m, i) => new ORT.Tensor("float32", m, [2, bCounts[i] * SPLIT, KEPT]));
      const r = await session.run({ [inName]: tensors[tensors.length - 1] });
      outputs[tensors.length - 1] = r[outName].data;
    } catch (e2) {
      console.log(`${name}: SHAPES REJECTED (${String(e1.message).slice(0, 70)} | ${String(e2.message).slice(0, 70)})`);
      await session.release();
      continue;
    }
  }
  const times = [];
  for (let i = 0; i < tensors.length; i++) {
    await session.run({ [inName]: tensors[i] }); // warm
    const a = performance.now();
    const r = await session.run({ [inName]: tensors[i] });
    outputs[i] = r[outName].data;
    times.push((performance.now() - a) / 1000);
  }
  const sum = times.reduce((a, b) => a + b, 0);
  console.log(
    `${name} ${shapeMode}: create=${createS.toFixed(1)}s runs=[${times.map((t) => t.toFixed(2)).join(" ")}]s per-model/example=${sum.toFixed(1)}s`,
  );
  loaded[name] = { session, outputs, inName, outName };
  await session.release();
}

// mode-2 mask share on real audio (the B2 number): does the sherpa sp2 pair
// leave a real instrumental (mean mask_vocals well below 1)?
if (loaded["sp2-vocals.fp16"] && loaded["sp2-accomp.fp16"]) {
  let sv = 0;
  let cnt = 0;
  for (let i = 0; i < chunks; i++) {
    const v = loaded["sp2-vocals.fp16"].outputs[i];
    const a = loaded["sp2-accomp.fp16"].outputs[i];
    const n = Math.min(v.length, a.length);
    for (let k = 0; k < n; k++) {
      const den = v[k] * v[k] + a[k] * a[k] + 1e-10;
      sv += (v[k] * v[k] + 5e-11) / den;
    }
    cnt += n;
  }
  console.log(`sp2 fp16: mean mask_vocals=${(sv / cnt).toFixed(4)} -> instrumental power share=${(1 - sv / cnt).toFixed(4)}`);
}
if (loaded["sp2-vocals.int8"] && loaded["sp2-accomp.int8"]) {
  let sv = 0;
  let cnt = 0;
  for (let i = 0; i < chunks; i++) {
    const v = loaded["sp2-vocals.int8"].outputs[i];
    const a = loaded["sp2-accomp.int8"].outputs[i];
    const n = Math.min(v.length, a.length);
    for (let k = 0; k < n; k++) {
      const den = v[k] * v[k] + a[k] * a[k] + 1e-10;
      sv += (v[k] * v[k] + 5e-11) / den;
    }
    cnt += n;
  }
  console.log(`sp2 int8: mean mask_vocals=${(sv / cnt).toFixed(4)} -> instrumental power share=${(1 - sv / cnt).toFixed(4)}`);
}
console.log("BENCH DONE");
