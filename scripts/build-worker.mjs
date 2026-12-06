// The split worker is bundled by esbuild into ONE self-contained classic
// script (dist/runtime/split.worker.js). Turbopack's own worker factory
// (bootstrap chunk + #params + a multi-file module import graph) failed to
// boot on the deployed Workers while the identical build ran fine from a
// plain static server — a single-file classic worker has no import graph to
// fail and loads with one same-origin request.
//
// The page-side fallback encoder is a second bundle (dist/runtime/mp3-page.js)
// that publishes window.__splitEncodeMp3; it is only loaded when the worker
// above could not boot and the page has to encode MP3 itself.
import { build } from "esbuild";

await build({
  entryPoints: ["lib/split/dsp.worker.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: "dist/runtime/split.worker.js",
  legalComments: "none",
  logLevel: "warning",
});
console.log("build-worker: dist/runtime/split.worker.js");

await build({
  entryPoints: ["lib/split/mp3-page.global.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: "dist/runtime/mp3-page.js",
  legalComments: "none",
  logLevel: "warning",
});
console.log("build-worker: dist/runtime/mp3-page.js");
