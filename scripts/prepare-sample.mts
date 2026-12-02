/**
 * Regenerates the shipped demo pair in public/audio/sample/ from pinned,
 * CC BY 3.0 ccMixter sources. Run from the repo root:
 *   npx tsx scripts/prepare-sample.mts
 *
 * The old sample was the "Goodbar Good night" ACAPELLA excerpt — a vocals-only
 * stem — so the tool's own demo split produced a near-silent instrumental and
 * the core feature looked broken. The replacement is a real full production:
 *
 *   mix: "Such A Good Night" by Radioontheshelf
 *        https://ccmixter.org/files/Radioontheshelf/66309  (CC BY 3.0)
 *        full band + clear lead vocals (the "Goodbar Good night" pell by
 *        The Spin Wires / Thespinwires, https://ccmixter.org/files/Thespinwires/66151)
 *
 * The 60-115 s window is the excerpt with the strongest joint vocal + band
 * energy (engine-measured: voc/mix 0.50, inst/mix 0.83).
 *
 * instrumental.mp3 is the engine's own mode-2 output for this exact excerpt,
 * so the page's "After the split" strip plays what the tool really produces.
 * Needs .cache/candidates/radio.mp3 (the pinned mix) and the pinned models in
 * .cache/models/bp4-*.fp16.onnx (sha256s in lib/split/model.ts).
 */
import { readFile, writeFile } from "node:fs/promises";
import { SR, separate } from "../lib/split/model.ts";
import { encodeMp3 } from "../lib/split/mp3.ts";

let decode: (b: ArrayBuffer) => Promise<any>;
try {
  ({ default: decode } = await import("audio-decode"));
} catch {
  ({ default: decode } = await import("@audio/decode"));
}

const io = {
  loadOrt: async () => {
    const ort = await import("onnxruntime-web");
    ort.env.wasm.numThreads = 1;
    return ort;
  },
  loadModelBytes: async (d: { file: string }) => new Uint8Array(await readFile(`.cache/models/bp4-${d.file}`)),
};

const MIX_START_S = 60;
const MIX_END_S = 115;

const buf = await decode(await readFile(".cache/candidates/radio.mp3"));
const chans: Float32Array[] = typeof buf.getChannelData === "function" ? [buf.getChannelData(0), buf.getChannelData(1)] : buf.channelData;
const L: Float32Array = chans[0];
const R: Float32Array = chans.length > 1 ? chans[1] : chans[0];
const sr: number = buf.sampleRate;
if (Math.round(sr) !== SR) throw new Error(`expected ${SR} Hz source, got ${sr}`);
const a = Math.floor(MIX_START_S * sr);
const b = Math.floor(MIX_END_S * sr);
const left = L.slice(a, b);
const right = R.slice(a, b);

await writeFile(
  "public/audio/sample/original.mp3",
  Buffer.from(await (await encodeMp3([left, right], sr, 192)).arrayBuffer()),
);
console.log(`original.mp3 written (${((b - a) / sr).toFixed(1)} s)`);

const split = await separate(left, right, { stems: "2", io });
const instL = split.channels[0];
const instR = split.channels[1];
await writeFile(
  "public/audio/sample/instrumental.mp3",
  Buffer.from(await (await encodeMp3([instL, instR], SR, 192)).arrayBuffer()),
);
console.log("instrumental.mp3 written (the engine's real mode-2 output for this excerpt)");
