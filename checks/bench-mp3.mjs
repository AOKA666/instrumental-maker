// Benchmark: how long the lamejs fork takes to MP3-encode the credited 55 s
// sample stereo @192 kbps — decides whether MP3 blobs are prepared inside the
// "Assembling the stems" stage (ready before the result renders) or after it.
// Run: npx tsx checks/bench-mp3.mjs
import { readFileSync } from "node:fs";

const mod = await import("@breezystack/lamejs");
const Mp3Encoder = mod.Mp3Encoder ?? mod.default?.Mp3Encoder;
if (!Mp3Encoder) throw new Error("Mp3Encoder not found in @breezystack/lamejs exports: " + Object.keys(mod).join(","));

const { default: decodeAudioFile } = await import("audio-decode");
const d = await decodeAudioFile(readFileSync("public/audio/sample/original.mp3"));
const L = d.channelData[0];
const R = d.channelData[1];

function i16(x) {
  const o = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const s = Math.max(-1, Math.min(1, x[i]));
    o[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return o;
}

const enc = new Mp3Encoder(2, 44100, 192);
const l = i16(L);
const r = i16(R);
const STEP = 1152 * 20;
let bytes = 0;
const t0 = performance.now();
for (let i = 0; i < l.length; i += STEP) {
  const b = enc.encodeBuffer(
    l.subarray(i, Math.min(i + STEP, l.length)),
    r.subarray(i, Math.min(i + STEP, r.length)),
  );
  bytes += b.length;
}
bytes += enc.flush().length;
const dt = (performance.now() - t0) / 1000;
const secs = L.length / 44100;
console.log(`mp3 192k stereo ${secs.toFixed(1)}s -> ${dt.toFixed(2)} s (${(secs / dt).toFixed(1)}x realtime), ${bytes} bytes`);
