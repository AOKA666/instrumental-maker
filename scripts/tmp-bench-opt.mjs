import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("http://127.0.0.1:8798/", { waitUntil: "load" });
const out = await page.evaluate(async () => {
  const res = {};
  let t = performance.now();
  const ort = await import("/runtime/ort/1.23.2/ort.all.bundle.min.mjs");
  res.importOrt = Math.round(performance.now() - t);
  ort.env.wasm.wasmPaths = location.origin + "/runtime/ort/1.23.2/";
  const buf = await (await fetch("/runtime/model/spleeter-v1/vocals.fp16.onnx")).arrayBuffer();
  const bytes = new Uint8Array(buf);
  for (const level of ["all", "basic"]) {
    const r = {};
    try {
      t = performance.now();
      const s = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: level });
      r.create = Math.round(performance.now() - t);
      for (const shape of [[2, 4, 512, 512], [2, 4, 512, 1024], [2, 4, 512, 256]]) {
        try {
          const size = shape.reduce((a, b) => a * b, 1);
          const feed = {};
          feed[s.inputNames[0]] = new ort.Tensor("float32", new Float32Array(size).fill(0.05), shape);
          t = performance.now();
          await s.run(feed);
          r.run1 = Math.round(performance.now() - t);
          r.shape = shape.join("x");
          t = performance.now();
          await s.run(feed);
          r.run2 = Math.round(performance.now() - t);
          break;
        } catch (e) {
          r.shapeErr = String(e).slice(0, 120);
        }
      }
    } catch (e) {
      r.err = String(e).slice(0, 160);
    }
    res[level] = r;
  }
  return res;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
