// Measure the split's click->sound budget per stage, both stems modes, cold
// contexts, plus in-page micro-benchmarks of the load pipeline pieces.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const FIXTURE_BARS = [
  [130.81, 261.63, 329.63, 392],
  [174.61, 261.63, 349.23, 440],
  [196, 293.66, 392, 493.88],
  [130.81, 261.63, 329.63, 392],
];
const FIXTURE_AMP = 0.28;
const n = 32000;
const u8 = new Uint8Array(44 + n);
const dv = new DataView(u8.buffer);
const ascii = (off, s) => {
  for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
};
ascii(0, "RIFF");
dv.setUint32(4, 36 + n, true);
ascii(8, "WAVE");
ascii(12, "fmt ");
dv.setUint32(16, 16, true);
dv.setUint16(20, 1, true);
dv.setUint16(22, 1, true);
dv.setUint32(24, 8000, true);
dv.setUint32(28, 8000, true);
dv.setUint16(32, 1, true);
dv.setUint16(34, 8, true);
ascii(36, "data");
dv.setUint32(40, n, true);
let frac = 0;
for (const bar of FIXTURE_BARS) {
  for (let i = 0; i < 8000; i++) {
    const t = i / 8000;
    let v = 0;
    for (const f of bar) v += Math.sin(2 * Math.PI * f * t + frac * 0.37);
    v = ((v / bar.length) * FIXTURE_AMP + 0.5) * 255;
    u8[44 + frac * 8000 + i] = Math.max(0, Math.min(255, Math.round(v)));
  }
  frac++;
}
writeFileSync("/tmp/test-music.wav", Buffer.from(u8));

const browser = await chromium.launch();

async function runSample(mode) {
  const page = await browser.newPage();
  const events = [];
  page.on("console", (m) => events.push(`[${m.type()}] ${m.text().slice(0, 200)}`));
  page.on("pageerror", (e) => events.push("pageerror " + String(e).slice(0, 200)));
  await page.addInitScript(() => {
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...a) {
      window.__plays = (window.__plays || 0) + 1;
      return orig.apply(this, a);
    };
  });
  await page.goto("http://127.0.0.1:8798/", { waitUntil: "load" });
  await page.locator('input[type="file"]').first().setInputFiles({ name: "test-music.wav", mimeType: "audio/wav", buffer: Buffer.from(u8) });
  await page.selectOption("select", mode);
  const t0 = Date.now();
  await page.getByRole("button", { name: /Separate the stems/i }).click();
  let last = "";
  for (let i = 0; i < 150; i++) {
    await page.waitForTimeout(100);
    const st = await page.evaluate(() => ({
      state: document.querySelector("[data-tool]")?.getAttribute("data-state") ?? "?",
      chip: document.querySelector(".stage-chip.current")?.textContent ?? "",
      now: document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? "",
      lanes: document.querySelectorAll(".lane").length,
      plays: window.__plays || 0,
    }));
    const sig = `${st.state}/${st.chip}/${st.now}/lanes=${st.lanes}/p=${st.plays}`;
    if (sig !== last) {
      console.log(`[mode ${mode}] +${((Date.now() - t0) / 1000).toFixed(2)}s ${sig}`);
      last = sig;
    }
    if (st.state === "success" || st.state === "error") break;
  }
  const res = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((e) => e.name.includes("/runtime/"))
      .map((e) => `${e.name.split("/").slice(-2).join("/")} ${(e.transferSize / 1e6).toFixed(1)}MB dur=${(e.duration / 1000).toFixed(2)}s`),
  );
  console.log(`[mode ${mode}] /runtime/ resources:\n  ${res.join("\n  ")}`);
  if (events.length) console.log(`[mode ${mode}] events:\n  ${events.slice(0, 12).join("\n  ")}`);
  await page.close();
}

async function microBench() {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:8798/", { waitUntil: "load" });
  const out = await page.evaluate(async () => {
    const r = {};
    let t = performance.now();
    const ort = await import("/runtime/ort/1.23.2/ort.all.bundle.min.mjs");
    r.importOrt = performance.now() - t;
    ort.env.wasm.wasmPaths = location.origin + "/runtime/ort/1.23.2/";
    ort.env.wasm.numThreads = 1;
    t = performance.now();
    const buf = await (await fetch("/runtime/model/spleeter-v1/vocals.fp16.onnx")).arrayBuffer();
    r.fetchModel = performance.now() - t;
    t = performance.now();
    await crypto.subtle.digest("SHA-256", buf);
    r.sha256 = performance.now() - t;
    t = performance.now();
    const s = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    r.sessionCreate = performance.now() - t;
    return r;
  });
  console.log("microBench(ms):", JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Math.round(v)]))));
  await page.close();
}

await microBench();
await runSample("2");
await runSample("4");
await browser.close();
console.log("bench-done");
