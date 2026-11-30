// Postbuild step: place the pinned Demucs runtime model parts and the
// onnxruntime-web WASM runtime into dist/, so the page loads the engine from
// this site's own origin. Every build fetches the same bytes: the parts come
// from the site's R2 bucket at a pinned version, and the joined model is
// verified against a pinned sha256 before anything is written.
//
// dist/runtime/model/v1/  — 8 model parts (each <= 25 MB; the page joins them)
// dist/runtime/ort/1.23.2 — the onnxruntime-web wasm + loader files
// The joined model itself is NEVER written into dist (25 MB per-file deploy
// limit); it is assembled in the visitor's browser and cached there.
import { createHash } from "node:crypto";
import { mkdirSync, copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const MODEL_BASE =
  "https://pub-3018548979e3456997feb174ae970534.r2.dev";
const MODEL_PARTS = [
  "htdemucs-4s.fp32.part-00",
  "htdemucs-4s.fp32.part-01",
  "htdemucs-4s.fp32.part-02",
  "htdemucs-4s.fp32.part-03",
  "htdemucs-4s.fp32.part-04",
  "htdemucs-4s.fp32.part-05",
  "htdemucs-4s.fp32.part-06",
  "htdemucs-4s.fp32.part-07",
];
const MODEL_SHA256 = "0121707c746a344f865b0e7180711dcbd3471d755759b927ebe8fa3bb32efff6";
const MODEL_BYTES = 174267060;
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
const cacheDir = path.join(root, ".cache", "runtime-model-v1");
const distModelDir = path.join(root, "dist", "runtime", "model", "v1");
const distOrtDir = path.join(root, "dist", "runtime", "ort", ORT_VERSION);
mkdirSync(cacheDir, { recursive: true });
mkdirSync(distModelDir, { recursive: true });
mkdirSync(distOrtDir, { recursive: true });

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

async function fetchPart(url, file) {
  const cached = path.join(cacheDir, file);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const out = path.join(cacheDir, file);
  writeFileSync(out, buf);
  return out;
}

import { writeFileSync } from "node:fs";

// 1. Model parts: fetch (with one retry each), verify sizes, copy into dist/.
for (let i = 0; i < MODEL_PARTS.length; i++) {
  const file = MODEL_PARTS[i];
  const out = path.join(distModelDir, file);
  const cached = path.join(cacheDir, file);
  if (existsSync(cached) && statSync(cached).size > 0) {
    copyFileSync(cached, out);
    console.log(`model part ${file}: cached copy -> dist`);
    continue;
  }
  const url = `${MODEL_BASE}/${file}`;
  let ok = false;
  for (const attempt of [1, 2]) {
    try {
      await fetchPart(url, file);
      ok = true;
      break;
    } catch (err) {
      console.error(`model part ${file} attempt ${attempt} failed: ${err.message}`);
    }
  }
  if (!ok) throw new Error(`could not fetch ${url}`);
  copyFileSync(cached, out);
  console.log(`model part ${file}: fetched -> dist`);
}

// 2. Verify the joined model hash from the dist parts (build-side integrity).
{
  const joined = Buffer.concat(
    MODEL_PARTS.map((f) => readFileSync(path.join(distModelDir, f)))
  );
  if (joined.length !== MODEL_BYTES) {
    throw new Error(`joined model is ${joined.length} bytes, expected ${MODEL_BYTES}`);
  }
  const got = sha256(joined);
  if (got !== MODEL_SHA256) {
    throw new Error(`joined model sha256 ${got} != pinned ${MODEL_SHA256}`);
  }
  console.log(`model integrity ok: ${MODEL_BYTES} bytes, sha256 ${got.slice(0, 12)}…`);
}

// 3. onnxruntime-web runtime files, from the pinned npm install in node_modules.
const ortDist = path.join(root, "node_modules", "onnxruntime-web", "dist");
for (const f of ORT_FILES) {
  const src = path.join(ortDist, f);
  if (!existsSync(src)) throw new Error(`missing onnxruntime-web dist file: ${f}`);
  copyFileSync(src, path.join(distOrtDir, f));
  console.log(`ort ${f}: ${statSync(src).size} bytes -> dist`);
}

console.log("runtime files ready under dist/runtime/");
