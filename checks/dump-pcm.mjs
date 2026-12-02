// Dumps decoded PCM (L/R f32) and the JS-STFT magnitude head (512 frames,
// layout [ch][frame][bin]) so the python reference can compare both exactly.
import { readFileSync, writeFileSync } from "node:fs";
import decode from "audio-decode";

const raw = readFileSync("public/audio/sample/original.mp3");
const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const d = await decode(ab);
const chans = Array.isArray(d.channelData)
  ? d.channelData
  : [d.getChannelData(0), d.getChannelData(1)];
const [L, R] = chans;
writeFileSync(".cache/pcm_l.f32", Buffer.from(L.buffer, L.byteOffset, L.length * 4));
writeFileSync(".cache/pcm_r.f32", Buffer.from(R.buffer, R.byteOffset, R.length * 4));

const NFFT = 4096, HOP = 1024, KEPT = 1024, FRAMES = 512;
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
const out = new Float32Array(2 * FRAMES * KEPT);
const bRe = new Float32Array(NFFT), bIm = new Float32Array(NFFT);
for (let c = 0; c < 2; c++) {
  const x = c === 0 ? L : R;
  for (let f = 0; f < FRAMES; f++) {
    const start = f * HOP;
    for (let i = 0; i < NFFT; i++) { const s = start + i; bRe[i] = s < x.length ? x[s] * win[i] : 0; bIm[i] = 0; }
    fft(bRe, bIm, false);
    const dst = (c * FRAMES + f) * KEPT;
    for (let b = 0; b < KEPT; b++) out[dst + b] = Math.sqrt(bRe[b] * bRe[b] + bIm[b] * bIm[b]);
  }
}
writeFileSync(".cache/nodestft_head.f32", Buffer.from(out.buffer, 0, out.length * 4));
console.log("dumped pcm + nodestft:", L.length, "samples @", d.sampleRate);
