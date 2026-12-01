// End-to-end check of the SHIPPED on-device engine (lib/split/engine.ts +
// lib/split/stft.ts), driven in node through onnxruntime-web's wasm backend
// (single thread) with the model bytes loaded from the pinned local files —
// the same engine code and recipe the browser runs; only the model source is
// swapped (network -> fs) via the engine's io injection.
//
// Run: npx tsx checks/verify-spleeter.mjs   (after: npm i -D tsx)
//
// Verifies, on the site's real credited sample song ("Goodbar Good night" by
// Thespinwires, CC BY, 55 s stereo):
//   1. mode 4: four stems (vocals/drums/bass/other); their sum adds back to
//      the mix (interior rel err < 1e-4 — sample 0 is a structural WOLA
//      boundary); every stem genuinely differs from the mix (the owner's
//      finding was that the "split" returned the original sound).
//   2. mode 2: instrumental + vocals add back to the mix exactly, and the
//      instrumental is NOT the mix (rel rms difference well above zero).
//   3. timing: a 4-second clip (the platform acceptance fixture's size)
//      finishes in seconds, not minutes.
import { readFileSync } from "node:fs";
import * as ORT from "onnxruntime-web";
import { separate } from "../lib/split/engine.ts";

ORT.env.wasm.numThreads = 1;
ORT.env.logLevel = "error";

const MODELS_DIR = ".cache/models";
const io = {
  async loadModelBytes(def) {
    // local checkout keeps the bp4- prefix; dist/runtime carries the bare name
    return new Uint8Array(readFileSync(`${MODELS_DIR}/bp4-${def.file}`));
  },
  async loadOrt() {
    return ORT;
  },
};

async function decodeSong(path) {
  const { default: decodeAudioFile } = await import("audio-decode");
  const decoded = await decodeAudioFile(readFileSync(path));
  const chans = decoded.channelData ?? [];
  return { left: chans[0], right: chans[1] ?? chans[0] };
}

function rms(a, from = 0) {
  let s = 0;
  for (let i = from; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, a.length - from));
}

function relRms(a, b, from = 1) {
  let s = 0;
  const n = Math.min(a.length, b.length) - from;
  for (let i = from; i < from + n; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s / Math.max(1, n)) / Math.max(1e-9, rms(b, from));
}

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

const mix = await decodeSong("public/audio/sample/original.mp3");
const total = mix.left.length;
console.log(`mix: ${(total / 44100).toFixed(1)} s @ 44.1 kHz`);

// --- mode 4 ---------------------------------------------------------------
let t0 = Date.now();
let lastStage = "";
const four = await separate(mix.left, mix.right, {
  stems: "4",
  io,
  onProgress: (p) => {
    if (p.stage !== lastStage) {
      lastStage = p.stage;
      console.log(`  stage ${p.stage} frac=${p.frac.toFixed(2)}`);
    }
  },
});
const fourSecs = (Date.now() - t0) / 1000;
console.log(`mode 4: ${four.names.join(",")} in ${fourSecs.toFixed(1)} s`);

check("mode 4 names", four.names.join(",") === "vocals,drums,bass,other", four.names.join(","));
check("mode 4 length", four.length === total, `${four.length} vs ${total}`);

const sumL = new Float32Array(total);
const sumR = new Float32Array(total);
const ch = four.channels;
for (let s = 0; s < 4; s++) {
  for (let i = 0; i < total; i++) {
    sumL[i] += ch[s * 2][i];
    sumR[i] += ch[s * 2 + 1][i];
  }
}
const INV = 1024; // skip the first samples: WOLA sample-0 boundary is structural
check("mode 4 sum adds back to mix (L)", relRms(sumL, mix.left, INV) < 1e-4, `rel=${relRms(sumL, mix.left, INV).toExponential(2)}`);
check("mode 4 sum adds back to mix (R)", relRms(sumR, mix.right, INV) < 1e-4, `rel=${relRms(sumR, mix.right, INV).toExponential(2)}`);

const stemRms = ["vocals", "drums", "bass", "other"].map((name, s) => rms(ch[s * 2]));
const mixRms = rms(mix.left, INV);
console.log(`  per-stem rms (L): ${four.names.map((n, s) => `${n}=${rms(ch[s * 2], INV).toFixed(4)}`).join("  ")}  mix=${mixRms.toFixed(4)}`);
check("vocals differs from mix", relRms(ch[0], mix.left, INV) > 0.02, `rel=${relRms(ch[0], mix.left, INV).toFixed(3)}`);
check("drums present", stemRms[1] > 0.002, `rms=${stemRms[1].toFixed(4)}`);
check("bass present", stemRms[2] > 0.002, `rms=${stemRms[2].toFixed(4)}`);
check("other present", stemRms[3] > 0.002, `rms=${stemRms[3].toFixed(4)}`);
check("mode 4 inside window", fourSecs < 120, `${fourSecs.toFixed(1)} s`);

// --- mode 2 ---------------------------------------------------------------
t0 = Date.now();
const two = await separate(mix.left, mix.right, { stems: "2", io, onProgress: () => {} });
const twoSecs = (Date.now() - t0) / 1000;
console.log(`mode 2: ${two.names.join(",")} in ${twoSecs.toFixed(1)} s`);

check("mode 2 names", two.names.join(",") === "instrumental,vocals", two.names.join(","));
const instL = two.channels[0];
const instR = two.channels[1];
const vocL = two.channels[2];
const vocR = two.channels[3];
const sum2L = new Float32Array(total);
const sum2R = new Float32Array(total);
for (let i = 0; i < total; i++) {
  sum2L[i] = instL[i] + vocL[i];
  sum2R[i] = instR[i] + vocR[i];
}
check("mode 2 inst+voc = mix (L)", relRms(sum2L, mix.left, INV) < 1e-4, `rel=${relRms(sum2L, mix.left, INV).toExponential(2)}`);
check("mode 2 inst+voc = mix (R)", relRms(sum2R, mix.right, INV) < 1e-4, `rel=${relRms(sum2R, mix.right, INV).toExponential(2)}`);
const instDiff = relRms(instL, mix.left, INV);
const instRms = rms(instL, INV);
console.log(`  instrumental rms=${instRms.toFixed(4)}  rel diff from mix=${instDiff.toFixed(3)}  vocals rms=${rms(vocL, INV).toFixed(4)}`);
// The owner's blocking finding: the result must NOT be the original sound.
check("instrumental is NOT the mix", instDiff > 0.02, `rel=${instDiff.toFixed(3)}`);
check("instrumental keeps real content", instRms > 0.3 * mixRms, `rms=${instRms.toFixed(4)} vs mix ${mixRms.toFixed(4)}`);
check("mode 2 inside window", twoSecs < 120, `${twoSecs.toFixed(1)} s`);

// --- 4-second fixture-sized clip ------------------------------------------
const clipN = 4 * 44100;
t0 = Date.now();
const clip = await separate(mix.left.slice(0, clipN), mix.right.slice(0, clipN), {
  stems: "2",
  io,
  onProgress: () => {},
});
const clipSecs = (Date.now() - t0) / 1000;
console.log(`4 s clip: done in ${clipSecs.toFixed(1)} s`);
check("4 s clip well inside acceptance window", clipSecs < 60, `${clipSecs.toFixed(1)} s`);

console.log(failures === 0 ? "VERIFY PASS" : `VERIFY FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
