// Builds the split engine's worker as one self-contained classic script at
// dist/runtime/split.worker.js — the single same-origin script
// lib/split/worker-client.ts boots with new Worker("/runtime/split.worker.js").
// Runs in postbuild, when dist/ already exists.
import { build } from "esbuild";
import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "dist", "runtime", "split.worker.js");
mkdirSync(dirname(out), { recursive: true });

await build({
  entryPoints: [resolve(root, "lib", "split", "dsp.worker.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  minify: true,
  outfile: out,
  logLevel: "info",
});

const size = statSync(out).size;
if (size <= 0) throw new Error("split.worker.js came out empty");
console.log(`[build-worker] dist/runtime/split.worker.js ${size} bytes`);
