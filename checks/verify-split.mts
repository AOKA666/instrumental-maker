/**
 * Verifies the on-device split engine (lib/split/engine.ts) on synthetic
 * input with a known answer. Must pass before any engine change ships.
 *
 *   npx tsx checks/verify-split.mts
 *
 * What it holds the engine to (the owner's complaints, as invariants):
 *  - the stems add back to the input song exactly (a separation, not a
 *    filter bank of near-silent residuals — the old engine's instrumental
 *    measured RMS 0.0073 against a mix at 0.174);
 *  - every lane is audible on ordinary input;
 *  - the vocal content lands in the vocals lane and the backing in the
 *    instrumental (checked by correlation against the known sources);
 *  - the whole job is fast: the engine is pure DSP, so the sample run
 *    should finish in seconds, not minutes;
 *  - on the credited real sample (public/audio/sample/original.mp3, the
 *    file the tool itself offers) the vocals lane is NOT the mix again —
 *    the owner's complaint "the generated result is still the original
 *    sound" — and the real run stays inside the acceptance window.
 *
 * Prints one SHIPSITE_ACCEPTANCE line; package.json's postbuild runs this
 * gate, so a build whose engine fails it fails the build.
 */
import { readFileSync } from "node:fs";
import decode from "audio-decode";
import { separate } from "../lib/split/engine";

const SR = 44100;
const DUR = 30;
const n = SR * DUR;

// ---- known sources ----------------------------------------------------
const instL = new Float32Array(n);
const instR = new Float32Array(n);
const vocal = new Float32Array(n);

// Repeating backing, period 4 s (8 beats @ 120 bpm): bass line, chord pad,
// kick and hi-hat — the parts a split should hold in the instrumental.
// Seeded PRNG for every random draw in the fixture (hi-hat noise, vocal note
// order): the gate must give the same numbers on every run — an unseeded
// draw made this check pass or fail on the luck of one noise sample.
const bassNotes = [55, 65.41, 73.42, 55];
let seed = 7;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
for (let i = 0; i < n; i++) {
  const t = i / SR;
  const lp = t % 4; // position in the repeating loop
  const bar = Math.floor(lp); // 1 s = 2 beats
  const bt = lp - bar;
  const f = bassNotes[bar];
  const bEnv = Math.exp(-bt * 2.2) * (0.4 + 0.6 * Math.exp(-bt * 0.8));
  const bass = Math.sin(2 * Math.PI * f * t) * 0.34 * bEnv;
  const pad =
    (Math.sin(2 * Math.PI * 220 * t) * 0.1 +
      Math.sin(2 * Math.PI * 261.63 * t) * 0.08 +
      Math.sin(2 * Math.PI * 329.63 * t) * 0.07) *
    (0.8 + 0.2 * Math.sin(2 * Math.PI * 0.9 * t));
  // kick every half beat, hat on the off-beat — both repeat with the loop
  const kp = (t % 0.5) / 0.5;
  const kick = Math.sin(2 * Math.PI * (55 - 25 * kp) * (t % 0.5)) * Math.exp(-kp * 14) * 0.42;
  const hp = ((t + 0.25) % 0.5) / 0.5;
  const hat = (rand() * 2 - 1) * Math.exp(-hp * 26) * 0.11;
  const mono = bass + pad + kick + hat;
  instL[i] = mono * (1 + 0.06 * Math.sin(2 * Math.PI * 0.35 * t));
  instR[i] = mono * (1 - 0.06 * Math.sin(2 * Math.PI * 0.35 * t));
}

// Non-repeating lead vocal: a pentatonic melody with random note order and
// 0.7 s notes (never aligned with the 4 s backing loop), vibrato, and a
// consonant burst at each onset.
const pent = [523.25, 587.33, 659.25, 783.99, 880];
const noteDur = 0.7;
const nNotes = Math.ceil(DUR / noteDur);
const noteSeq = [];
for (let k = 0; k < nNotes; k++) noteSeq.push(pent[Math.floor(rand() * pent.length)]);
for (let i = 0; i < n; i++) {
  const t = i / SR;
  const k = Math.floor(t / noteDur);
  const nk = t - k * noteDur;
  const f = noteSeq[k];
  const vib = 1 + 0.02 * Math.sin(2 * Math.PI * 5.5 * t);
  const env =
    Math.min(1, nk / 0.04) * Math.exp(-nk * 1.1) * (nk < noteDur - 0.05 ? 1 : (noteDur - nk) / 0.05);
  let s = 0;
  for (let h = 1; h <= 6; h++) {
    s += (Math.sin(2 * Math.PI * f * vib * h * t) / h) * 0.9;
  }
  const onset = Math.exp(-nk * 90) * (rand() * 2 - 1) * 0.2;
  vocal[i] = (0.16 * s + onset) * env * 2.6;
}

const mixL = new Float32Array(n);
const mixR = new Float32Array(n);
for (let i = 0; i < n; i++) {
  mixL[i] = Math.max(-1, Math.min(1, instL[i] + vocal[i]));
  mixR[i] = Math.max(-1, Math.min(1, instR[i] + vocal[i]));
}

// ---- helpers ----------------------------------------------------------
const rms = (x: Float32Array) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
};
const corr = (a: Float32Array, b: Float32Array) => {
  let sa = 0, sb = 0, sab = 0;
  for (let i = 0; i < a.length; i += 16) {
    sa += a[i] * a[i];
    sb += b[i] * b[i];
    sab += a[i] * b[i];
  }
  return sab / Math.sqrt(sa * sb + 1e-30);
};
let failures = 0;
const check = (label: string, ok: boolean, detail: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
};
const maxAbsDiff = (a: Float32Array, b: Float32Array) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
};

// ---- run both modes ---------------------------------------------------
const mixRms = rms(mixL);
console.log(`mix RMS ${mixRms.toFixed(4)}; running separation on a ${DUR}s synthetic song…`);

for (const stems of ["2", "4"]) {
  const t0 = Date.now();
  const out = await separate(mixL, mixR, { stems });
  const dt = (Date.now() - t0) / 1000;
  console.log(`\nmode ${stems}-stem finished in ${dt.toFixed(2)} s (${out.names.join(", ")})`);
  check("mode: sample rate preserved", out.sampleRate === SR, `got ${out.sampleRate}`);
  check("mode: length preserved", out.length === n, `got ${out.length} want ${n}`);
  check("mode: lane count", out.channels.length === out.names.length * 2);

  const sumL = new Float32Array(n);
  const sumR = new Float32Array(n);
  for (let s = 0; s < out.names.length; s++) {
    for (let i = 0; i < n; i++) {
      sumL[i] += out.channels[s * 2][i];
      sumR[i] += out.channels[s * 2 + 1][i];
    }
  }
  const recon = Math.max(maxAbsDiff(sumL, mixL), maxAbsDiff(sumR, mixR));
  check("stems add back to the mix exactly", recon < 5e-4, `max sample error ${recon.toExponential(2)}`);

  const laneRms = out.names.map((name, s) => rms(out.channels[s * 2]));
  const weakest = Math.min(...laneRms);
  check(
    "every lane is audible",
    weakest >= 0.02 * mixRms,
    out.names.map((nm, s) => `${nm} ${(laneRms[s] / mixRms).toFixed(3)}x`).join(" "),
  );

  if (stems === "2") {
    const instL2 = out.channels[0];
    const vocL2 = out.channels[2];
    check(
      "instrumental is not a near-silent residual",
      rms(instL2) >= 0.35 * mixRms,
      `instrumental ${(rms(instL2) / mixRms).toFixed(3)}x of mix`,
    );
    check(
      "vocal content landed in the vocals lane",
      corr(vocL2, vocal) > corr(instL2, vocal),
      `corr(vocals, true vocal) ${corr(vocL2, vocal).toFixed(3)} vs corr(inst, true vocal) ${corr(instL2, vocal).toFixed(3)}`,
    );
    check(
      "backing landed in the instrumental lane",
      corr(instL2, instL) > corr(vocL2, instL),
      `corr(inst, true backing) ${corr(instL2, instL).toFixed(3)} vs corr(vocals, true backing) ${corr(vocL2, instL).toFixed(3)}`,
    );
    check("fast enough for the sample window", dt < 20, `${dt.toFixed(2)} s wall time`);
  } else {
    const inst = out.channels.slice(2, 6);
    const sumInst = new Float32Array(n);
    for (let i = 0; i < n; i++) for (const ch of [0, 1]) sumInst[i] += inst[ch][i];
    check(
      "instrumental (drums+bass+other) is usable",
      rms(sumInst) >= 0.3 * mixRms,
      `instrumental ${(rms(sumInst) / mixRms).toFixed(3)}x of mix`,
    );
    check("fast enough for the sample window", dt < 30, `${dt.toFixed(2)} s wall time`);
  }
}

// ---- real sample: the split must truly separate real music (P25) ---------
// The synthetic fixture proves routing against known sources; the credited
// ccMixter sample proves the owner's complaint ("the generated result is
// still the original sound") stays fixed on real music. Before the
// REPET-SIM background, the vocals lane held 92% of the mix's RMS at
// corr(vocals, mix) 0.976 — the result was the original sound again.
const metrics: Record<string, number> = {
  vocals_to_mix_corr: 1,
  vocals_rms_ratio: 1,
  instrumental_rms_ratio: 0,
  real_sample_s: 0,
};
try {
  const raw = readFileSync(new URL("../public/audio/sample/original.mp3", import.meta.url));
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const dec = (await decode(ab)) as unknown as {
    sampleRate: number;
    channelData: Float32Array[];
  };
  let L = dec.channelData[0];
  let R = dec.channelData[1];
  if (dec.sampleRate !== SR) {
    const nR = Math.max(1, Math.ceil((L.length * SR) / dec.sampleRate));
    const L2 = new Float32Array(nR);
    const R2 = new Float32Array(nR);
    const step = dec.sampleRate / SR;
    for (let i = 0; i < nR; i++) {
      const i0 = Math.min(L.length - 1, (i * step) | 0);
      L2[i] = L[i0];
      R2[i] = R[i0];
    }
    L = L2;
    R = R2;
  }
  const t0r = Date.now();
  const outR = await separate(L, R, { stems: "2" });
  const dtR = (Date.now() - t0r) / 1000;
  const instR = outR.channels[0];
  const vocR = outR.channels[2];
  const mixRms = rms(L);
  const vocRatio = rms(vocR) / mixRms;
  const instRatio = rms(instR) / mixRms;
  const corrVocMix = corr(vocR, L);
  const corrInstMix = corr(instR, L);
  check(
    "real sample: the vocals lane is not the mix again (P25)",
    corrVocMix <= 0.85,
    `corr(vocals, mix) ${corrVocMix.toFixed(3)} — was 0.976 before the REPET-SIM background`,
  );
  check(
    "real sample: vocals lane holds vocal energy, not the whole mix",
    vocRatio <= 0.62,
    `vocals ${vocRatio.toFixed(3)}x of mix RMS — was 0.921 before`,
  );
  check(
    "real sample: instrumental keeps the accompaniment",
    instRatio >= 0.5,
    `instrumental ${instRatio.toFixed(3)}x of mix RMS`,
  );
  check(
    "real sample: fast enough",
    dtR < 15,
    `${dtR.toFixed(2)} s wall time for ${(L.length / SR).toFixed(0)} s of audio`,
  );
  metrics.vocals_to_mix_corr = Math.round(corrVocMix * 1000) / 1000;
  metrics.vocals_rms_ratio = Math.round(vocRatio * 1000) / 1000;
  metrics.instrumental_rms_ratio = Math.round(instRatio * 1000) / 1000;
  metrics.real_sample_s = Math.round(dtR * 100) / 100;
} catch (err) {
  metrics.vocals_to_mix_corr = 1;
  check("real sample: gate ran", false, String(err));
}

console.log(
  `SHIPSITE_ACCEPTANCE ${JSON.stringify({ measured: true, pass: failures === 0, values: metrics })}`,
);

console.log(failures === 0 ? "\nverify-split: ALL PASS" : `\nverify-split: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
