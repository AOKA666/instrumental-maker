// Probe: per-model output statistics on the site's real sample song, using
// the SHIPPED stft/packing (lib/split/stft.ts) — answers whether est[1..3]
// (drums/bass/other) are real estimates or dead, and whether Σe² ≈ Σmag²
// (the Wiener-normalization precondition the masks rely on).
import { readFileSync } from "node:fs";
import * as ORT from "onnxruntime-web";
import { stftInto, framesFor, NFB, KEPT, SPLIT, CH } from "../lib/split/stft.ts";

ORT.env.wasm.numThreads = 1;
ORT.env.logLevel = "error";

const FILES = ["vocals", "drums", "bass", "other"].map((s) => `bp4-${s}.fp16.onnx`);
const sessions = [];
for (const f of FILES) {
  const s = await ORT.InferenceSession.create(readFileSync(`.cache/models/${f}`), {
    executionProviders: ["wasm"],
  });
  sessions.push(s);
  console.log(`session ${f}: in=${s.inputNames} out=${s.outputNames}`);
}

const { default: decodeAudio } = await import("audio-decode");
const d = await decodeAudio(readFileSync(process.argv[2] ?? "public/audio/sample/original.mp3"));
const L0 = d.channelData[0], R0 = d.channelData[1];
const total = Math.min(L0.length, 10 * 44100);
const L = L0.subarray(0, total), R = R0.subarray(0, total);
const frames = framesFor(total);
const splits = Math.ceil(frames / SPLIT);
const bCount = Math.min(CH, splits);
const nF = bCount * SPLIT;
console.log(`10 s clip: frames=${frames} splits=${splits} bCount=${bCount} nF=${nF}`);

const re = new Float32Array(2 * frames * NFB);
const im = new Float32Array(2 * frames * NFB);
stftInto(L, R, 0, nF, frames, re, im);

const mag = new Float32Array(2 * nF * KEPT);
for (let c = 0; c < 2; c++) {
  for (let gf = 0; gf < Math.min(nF, frames); gf++) {
    const src = (c * frames + gf) * NFB;
    const dst = (c * nF + gf) * KEPT;
    for (let k = 0; k < KEPT; k++) {
      const r = re[src + k], ii = im[src + k];
      mag[dst + k] = Math.sqrt(r * r + ii * ii);
    }
  }
}
let magE2 = 0;
for (const v of mag) magE2 += v * v;
console.log(`mag rms=${Math.sqrt(magE2 / mag.length).toFixed(4)}`);

const stats = [];
for (let mi = 0; mi < 4; mi++) {
  const x = new ORT.Tensor("float32", mag, [2, bCount, SPLIT, KEPT]);
  const res = await sessions[mi].run({ [sessions[mi].inputNames[0]]: x });
  const y = res[sessions[mi].outputNames[0]].data;
  let s = 0, e2 = 0, mn = Infinity, mx = -Infinity;
  for (let i = 0; i < y.length; i++) {
    const v = y[i];
    s += v; e2 += v * v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  stats.push({ name: FILES[mi], e2, len: y.length });
  console.log(
    `${FILES[mi]}: len=${y.length} rms=${Math.sqrt(e2 / y.length).toFixed(4)} ` +
      `mean=${(s / y.length).toFixed(5)} min=${mn.toFixed(5)} max=${mx.toFixed(4)}`,
  );
}
const sumE2 = stats.reduce((a, s) => a + s.e2, 0);
console.log(`Σe²/Σmag² = ${(sumE2 / magE2).toFixed(3)}  (~1 → estimates reconstruct the mix; <<1 → dead outputs)`);
const y0 = (
  await sessions[0].run({
    [sessions[0].inputNames[0]]: new ORT.Tensor("float32", mag, [2, bCount, SPLIT, KEPT]),
  })
)[sessions[0].outputNames[0]].data;
const half = y0.length / 2;
let e0 = 0, e1 = 0;
for (let i = 0; i < half; i++) {
  e0 += y0[i] * y0[i];
  e1 += y0[half + i] * y0[half + i];
}
console.log(`vocals est channel energies: c0=${Math.sqrt(e0 / half).toFixed(4)} c1=${Math.sqrt(e1 / half).toFixed(4)}`);
console.log("ESTPROBE DONE");
