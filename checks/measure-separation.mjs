// Measure that the split really separates: a mix with a KNOWN layout is run
// through the site's own engine (lib/split/engine.ts, bundled with esbuild) and
// each part is checked against where it must land.
//
//   centre vocal  : 440 Hz + 880 Hz tone, identical in L and R
//   guitar        : 220 Hz, hard left only (side material)
//   bass          : 110 Hz, hard right only (side material)
//
// Bounds: the stems must add back to the mix, the vocal tone must end up in the
// vocals stem and the side material in the instrumental, and neither stem clips.
import { build } from "esbuild";
import { writeFileSync, mkdirSync } from "node:fs";

const out = await build({
  stdin: { contents: `import { separate } from "./lib/split/engine"; export { separate };`, resolveDir: process.cwd(), loader: "ts", sourcefile: "measure-entry.ts" },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  logLevel: "silent",
});
const mod = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));

const SR = 44100;
const SECONDS = 8;
const N = SR * SECONDS;
const L = new Float32Array(N);
const R = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const vocal = 0.30 * (Math.sin(2 * Math.PI * 440 * t) + 0.5 * Math.sin(2 * Math.PI * 880 * t));
  const guitar = 0.30 * Math.sin(2 * Math.PI * 220 * t);
  const bass = 0.30 * Math.sin(2 * Math.PI * 110 * t);
  L[i] = vocal + guitar;
  R[i] = vocal + bass;
}

const t0 = Date.now();
const res = await mod.separate(L, R, { stems: "2", onProgress: () => {} });
const seconds = (Date.now() - t0) / 1000;
const idx = (name) => res.names.indexOf(name);
const vocL = res.channels[idx("vocals") * 2];
const vocR = res.channels[idx("vocals") * 2 + 1];
const insL = res.channels[idx("instrumental") * 2];
const insR = res.channels[idx("instrumental") * 2 + 1];
if (!vocL || !insL) {
  console.log(JSON.stringify({ name: "stems present", ok: false, value: res.names.join(","), unit: "", detail: "vocals and instrumental must both come back" }));
  process.exit(1);
}

const rms = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
};
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
const peak = (a) => {
  let p = 0;
  for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
};
// single-bin DFT magnitude at `f` (Hann-windowed whole signal)
const tone = (a, f) => {
  let re = 0, im = 0;
  const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < a.length; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (a.length - 1));
    const x = a[i] * win;
    re += x * Math.cos(w * i);
    im -= x * Math.sin(w * i);
  }
  return Math.hypot(re, im);
};

const rows = [];
const report = (name, ok, value, unit, detail) => {
  rows.push({ name, ok, value: typeof value === "number" ? Math.round(value * 100) / 100 : value, unit, detail });
  console.log("MEASURE " + JSON.stringify(rows[rows.length - 1]));
};

// 1. the two stems put the mix back together (nothing invented, nothing dropped)
const errL = rms(L.map((x, i) => x - (vocL[i] + insL[i])));
const errR = rms(R.map((x, i) => x - (vocR[i] + insR[i])));
const addback = db(Math.max(errL, errR)) - db(Math.max(rms(L), rms(R)));
report("stems add back to the mix", addback <= -30, addback, "dB", "vocals + instrumental vs input, bound <= -30 dB");

// 2. the centre vocal tone landed in the vocals stem, not in the instrumental
const toneV = db(tone(vocL, 440) + tone(vocR, 440));
const toneI = db(tone(insL, 440) + tone(insR, 440));
const toneRatio = toneV - toneI;
report("440 Hz vocal tone sits in the vocals stem", toneRatio >= 12, toneRatio, "dB", "vocals vs instrumental at 440 Hz, bound >= +12 dB");

// 3. the hard-panned low material stayed in the instrumental
const lowV = db(tone(vocL, 110) + tone(vocR, 110) + tone(vocL, 220) + tone(vocR, 220));
const lowI = db(tone(insL, 110) + tone(insR, 110) + tone(insL, 220) + tone(insR, 220));
const lowRatio = lowI - lowV;
report("110/220 Hz side material stays in the instrumental", lowRatio >= 12, lowRatio, "dB", "instrumental vs vocals at 110+220 Hz, bound >= +12 dB");

// 4. the side signal (L-R) is not carried by the vocals stem
const side = (l, r) => rms(l.map((x, i) => x - r[i]));
const sideRatio = db(side(vocL, vocR)) - db(side(L, R));
report("the vocals stem is not the original mix", sideRatio <= -10, sideRatio, "dB", "vocals L-R vs mix L-R, bound <= -10 dB");

// 5. no stem clips and none is silent
for (const [name, a, b] of [["vocals", vocL, vocR], ["instrumental", insL, insR]]) {
  const p = db(Math.max(peak(a), peak(b)));
  report(`${name} peak`, p <= -0.1 && p >= -20, p, "dBFS", "bound -20..-0.1 dBFS");
}

report("split time on 8 s", seconds <= 30, seconds, "s", "bound <= 30 s");

mkdirSync(".cache", { recursive: true });
writeFileSync(".cache/measure-separation.json", JSON.stringify(rows, null, 1));
process.exit(rows.every((r) => r.ok) ? 0 : 1);
