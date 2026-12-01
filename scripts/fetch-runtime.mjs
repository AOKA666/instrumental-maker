// Postbuild step: place the pinned Spleeter (BP4 ONNX) model files and the
// onnxruntime-web WASM runtime into dist/, so the page loads the engine from
// this site's own origin. Every build fetches the same bytes: each model file
// comes from a pinned Hugging Face URL and is verified against a pinned
// sha256 before anything is written into dist/.
//
// dist/runtime/model/spleeter-v1/ — 4 fp16 ONNX models (each <= 25 MB)
// dist/runtime/ort/1.23.2         — the onnxruntime-web wasm + loader files
import { createHash } from "node:crypto";
import { mkdirSync, copyFileSync, writeFileSync, existsSync, readFileSync, statSync, rmSync } from "node:fs";
import path from "node:path";

const MODEL_BASE =
  "https://huggingface.co/Best-Practice/spleeter-4stems-onnx/resolve/main";
const MODELS = [
  {
    file: "vocals.fp16.onnx",
    bytes: 19714141,
    sha256: "db47148ab1c52709ce694893f532c91abfe3edc4d46238939570e036a22878ca",
  },
  {
    file: "drums.fp16.onnx",
    bytes: 19714140,
    sha256: "7ae4002e5633634674f74dc3356d5875b0da894d59ce0f60e844bb8f9cb8aa92",
  },
  {
    file: "bass.fp16.onnx",
    bytes: 19714139,
    sha256: "ba4c4949a27222492cca49859901a873b4b71461dc48c7c5a51f93d31eb11f55",
  },
  {
    file: "other.fp16.onnx",
    bytes: 19714140,
    sha256: "3cc59116cb7195946ab9596d8ca25984d09c0f8a70db8cf85d063132f97bc61d",
  },
];
const ORT_VERSION = "1.23.2";
const ORT_FILES = [
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort.all.bundle.min.mjs",
  "ort.bundle.min.mjs",
];

const root = process.cwd();
const cacheDir = path.join(root, ".cache", "runtime-model-spleeter-v1");
const distModelDir = path.join(root, "dist", "runtime", "model", "spleeter-v1");
const distOrtDir = path.join(root, "dist", "runtime", "ort", ORT_VERSION);
mkdirSync(cacheDir, { recursive: true });
mkdirSync(distModelDir, { recursive: true });
mkdirSync(distOrtDir, { recursive: true });

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// 1. Model files: fetch each pinned URL (redirects followed, one retry),
//    verify size + sha256, then write into dist/.
for (const m of MODELS) {
  const cached = path.join(cacheDir, m.file);
  const out = path.join(distModelDir, m.file);
  const cachedOk =
    existsSync(cached) &&
    statSync(cached).size === m.bytes &&
    sha256(readFileSync(cached)) === m.sha256;
  if (cachedOk) {
    copyFileSync(cached, out);
    console.log(`model ${m.file}: cached copy -> dist`);
    continue;
  }
  const url = `${MODEL_BASE}/${m.file}`;
  let ok = false;
  for (const attempt of [1, 2]) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length !== m.bytes) {
        throw new Error(`${buf.length} bytes, expected ${m.bytes}`);
      }
      const got = sha256(buf);
      if (got !== m.sha256) {
        throw new Error(`sha256 ${got.slice(0, 12)}… != pinned ${m.sha256.slice(0, 12)}…`);
      }
      writeFileSync(cached, buf);
      ok = true;
      break;
    } catch (err) {
      console.error(`model ${m.file} attempt ${attempt} failed: ${err.message}`);
    }
  }
  if (!ok) throw new Error(`could not fetch ${url}`);
  copyFileSync(cached, out);
  console.log(`model ${m.file}: fetched + verified -> dist (${m.bytes} bytes)`);
}

// 2. Remove the retired htdemucs parts so an incremental dist/ never deploys
//    a model this engine no longer loads.
rmSync(path.join(root, "dist", "runtime", "model", "v1"), { recursive: true, force: true });

// 3. onnxruntime-web runtime files, from the pinned npm install in node_modules.
const ortDist = path.join(root, "node_modules", "onnxruntime-web", "dist");
for (const f of ORT_FILES) {
  const src = path.join(ortDist, f);
  if (!existsSync(src)) throw new Error(`missing onnxruntime-web dist file: ${f}`);
  copyFileSync(src, path.join(distOrtDir, f));
  console.log(`ort ${f}: ${statSync(src).size} bytes -> dist`);
}

console.log("runtime files ready under dist/runtime/");
