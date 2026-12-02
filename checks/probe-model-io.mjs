// Probe: how do the Spleeter ONNX graphs respond to controlled magnitude
// inputs?  Settles whether y is a magnitude estimate (correlated with x,
// same scale), an already-computed mask (y in [0,1], sums to 1 across stems),
// or a saturated head that needs a different input scale.
// Run: node checks/probe-model-io.mjs   (models under .cache/models/)
import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web";
import decode from "audio-decode";

ort.env.wasm.numThreads = 1;
ort.env.logLevel = "error";

const MODELS = {
  sp2_vocals: ".cache/models/sp2-vocals.fp16.onnx",
  sp2_accomp: ".cache/models/sp2-accompaniment.fp16.onnx",
  bp4_vocals: ".cache/models/bp4-vocals.fp16.onnx",
  bp4_drums: ".cache/models/bp4-drums.fp16.onnx",
  bp4_bass: ".cache/models/bp4-bass.fp16.onnx",
  bp4_other: ".cache/models/bp4-other.fp16.onnx",
};
const sessions = {};
for (const [name, path] of Object.entries(MODELS)) {
  sessions[name] = await ort.InferenceSession.create(readFileSync(path), {
    executionProviders: ["wasm"],
  });
}

function stats(label, x, y) {
  const n = x.length;
  let xm = 0, ym = 0, ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < n; i++) {
    xm += x[i]; ym += y[i];
    if (y[i] < ymin) ymin = y[i];
    if (y[i] > ymax) ymax = y[i];
  }
  xm /= n; ym /= n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = x[i] - xm, b = y[i] - ym;
    num += a * b; dx += a * a; dy += b * b;
  }
  const corr = num / Math.sqrt(dx * dy || 1);
  console.log(`  ${label}: xmean=${xm.toExponential(2)} ymean=${ym.toExponential(2)} ymin=${ymin.toExponential(2)} ymax=${ymax.toExponential(2)} y/x=${(ym / (xm + 1e-30)).toFixed(3)} corr=${corr.toFixed(3)}`);
}

const SHAPE = [2, 1, 512, 1024];
const N = 2 * 512 * 1024;
function constInput(v) {
  const a = new Float32Array(N);
  if (v) a.fill(v);
  return new ort.Tensor("float32", a, SHAPE);
}
function structuredInput(scale) {
  const a = new Float32Array(N);
  let s = 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  for (let c = 0; c < 2; c++)
    for (let f = 0; f < 512; f++)
      for (let b = 0; b < 1024; b++)
        a[(c * 512 + f) * 1024 + b] = scale * Math.exp(-b / 250) * (0.3 + rnd());
  return new ort.Tensor("float32", a, SHAPE);
}

for (const v of [0, 0.001, 1, 100]) {
  const t = constInput(v);
  for (const [name, s] of Object.entries(sessions)) {
    const r = await s.run({ x: t });
    stats(`${name} const=${v}`, t.data, r[Object.keys(r)[0]].data);
  }
}
{
  const t = structuredInput(10);
  for (const [name, s] of Object.entries(sessions)) {
    const r = await s.run({ x: t });
    stats(`${name} structured`, t.data, r[Object.keys(r)[0]].data);
  }
}

// ---- real music magnitudes through the JS STFT (512 frames = 11.9 s) ----
const NFFT = 4096, HOP = 1024, NFB = 2049, KEPT = 1024;
const win = new Float32Array(NFFT);
for (let i = 0; i < NFFT; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / NFFT));
const twCache = new Map();
function twiddles(n, inverse) {
  const key = (inverse ? "i" : "f") + n;
  let t = twCache.get(key);
  if (!t) {
    const cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      const a = ((inverse ? 2 : -2) * Math.PI * i) / n;
      cos[i] = Math.cos(a); sin[i] = Math.sin(a);
    }
    t = { cos, sin };
    twCache.set(key, t);
  }
  return t;
}
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tR = re[i]; re[i] = re[j]; re[j] = tR; const tI = im[i]; im[i] = im[j]; im[j] = tI; }
  }
  const { cos, sin } = twiddles(n, inverse);
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let base = 0; base < n; base += len)
      for (let k = 0; k < half; k++) {
        const tw = k * step, wRe = cos[tw], wIm = sin[tw];
        const a = base + k, b = a + half;
        const vRe = re[b] * wRe - im[b] * wIm;
        const vIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - vRe; im[b] = im[a] - vIm;
        re[a] += vRe; im[a] += vIm;
      }
  }
  if (inverse) { const inv = 1 / n; for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; } }
}
const FRAMES = 512;
const need = (FRAMES - 1) * HOP + NFFT;
const raw = readFileSync("public/audio/sample/original.mp3");
const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const decoded = await decode(ab);
const chans = Array.isArray(decoded.channelData) ? decoded.channelData : [decoded.getChannelData(0), decoded.getChannelData(1)];
const magBuf = new Float32Array(2 * FRAMES * KEPT);
const bRe = new Float32Array(NFFT), bIm = new Float32Array(NFFT);
for (let c = 0; c < 2; c++) {
  const x = chans[c];
  for (let f = 0; f < FRAMES; f++) {
    const start = f * HOP;
    for (let i = 0; i < NFFT; i++) { const s2 = start + i; bRe[i] = s2 < x.length ? x[s2] * win[i] : 0; bIm[i] = 0; }
    fft(bRe, bIm, false);
    const dst = (c * FRAMES + f) * KEPT;
    for (let b = 0; b < KEPT; b++) magBuf[dst + b] = Math.sqrt(bRe[b] * bRe[b] + bIm[b] * bIm[b]);
  }
}
let mmax = 0, mmean = 0;
for (let i = 0; i < magBuf.length; i++) { mmean += magBuf[i]; if (magBuf[i] > mmax) mmax = magBuf[i]; }
mmean /= magBuf.length;
console.log(`real magnitudes: mean=${mmean.toExponential(2)} max=${mmax.toExponential(2)}`);
const realTensor = new ort.Tensor("float32", magBuf, [2, 1, FRAMES, KEPT]);
const Y = {};
for (const [name, s] of Object.entries(sessions)) {
  const r = await s.run({ x: realTensor });
  Y[name] = r[Object.keys(r)[0]].data;
  stats(`${name} real`, magBuf, Y[name]);
}
// interpretive summaries on real audio
const cnt = magBuf.length;
{
  let sv = 0, sa = 0;
  for (let i = 0; i < cnt; i++) {
    const v = Y.sp2_vocals[i], a2 = Y.sp2_accomp[i];
    const d = v * v + a2 * a2 + 1e-10;
    sv += (v * v + 5e-11) / d;
  }
  console.log(`mode2 sherpa formula: mean mask_vocals=${(sv / cnt).toFixed(4)}`);
  let tv = 0, ta = 0;
  for (let i = 0; i < cnt; i++) { tv += Y.sp2_vocals[i]; ta += Y.sp2_accomp[i]; }
  console.log(`mode2 raw y as mask: mean y_v=${(tv / cnt).toFixed(4)} mean y_a=${(ta / cnt).toFixed(4)} sum=${((tv + ta) / cnt).toFixed(4)}`);
}
{
  const names = ["bp4_vocals", "bp4_drums", "bp4_bass", "bp4_other"];
  const sums = new Float64Array(cnt);
  for (const nm of names) for (let i = 0; i < cnt; i++) sums[i] += Y[nm][i] * Y[nm][i];
  const means = names.map(() => 0);
  for (let i = 0; i < cnt; i++) names.forEach((nm, k) => { means[k] += (Y[nm][i] * Y[nm][i] + 2.5e-11) / (sums[i] + 1e-10); });
  console.log(`mode4 sherpa formula: mean masks ${names.map((nm, k) => `${nm.replace("bp4_", "")}=${(means[k] / cnt).toFixed(4)}`).join(" ")}`);
  const rawMeans = names.map(() => 0);
  for (let i = 0; i < cnt; i++) names.forEach((nm, k) => { rawMeans[k] += Y[nm][i]; });
  console.log(`mode4 raw y as mask: means ${names.map((nm, k) => `${nm.replace("bp4_", "")}=${(rawMeans[k] / cnt).toFixed(4)}`).join(" ")} sum=${(rawMeans.reduce((a, b) => a + b, 0) / cnt).toFixed(4)}`);
}
console.log("PROBE DONE");
