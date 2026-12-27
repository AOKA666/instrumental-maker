// Bundles lib/split/dsp.worker.ts into public/runtime/split.worker.js, the file
// the page's `new Worker("/runtime/split.worker.js")` loads. Next's bundler does
// not see a worker created by URL string, so this runs as `prebuild`/`predev`
// and the bundle ships from public/ like any other static asset.
import { build } from "esbuild";
import { mkdir, stat } from "node:fs/promises";

const outfile = "public/runtime/split.worker.js";
await mkdir("public/runtime", { recursive: true });

await build({
  entryPoints: ["lib/split/dsp.worker.ts"],
  outfile,
  bundle: true,
  format: "iife",
  target: ["chrome100", "safari16", "firefox115"],
  minify: true,
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
});

const { size } = await stat(outfile);
console.log(`build-worker: ${outfile} (${(size / 1024).toFixed(1)} kB)`);

await import("./build-ai.mjs");
