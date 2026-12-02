// No runtime fetch: the split engine is in-tab DSP (no ONNX runtime, no model
// download). This postbuild step only removes leftovers that must never ride
// along in a rebuilt dist/:
// - dist/runtime/ models and wasm from a retired ONNX build,
// - the raw .ts copy of lib/split/dsp.worker.ts that Turbopack also emits as a
//   static asset next to the compiled worker chunk (dead source, and it trips
//   the type check when a stale dist meets the next build).
import { readdirSync, rmSync, unlinkSync } from "node:fs";

const root = new URL("../dist", import.meta.url);

rmSync(new URL("runtime/", root), { recursive: true, force: true });

try {
  const media = readdirSync(new URL("_next/static/media", root));
  let removed = 0;
  for (const name of media) {
    if (name.endsWith(".ts")) {
      unlinkSync(new URL(`_next/static/media/${name}`, root));
      removed += 1;
    }
  }
  if (removed) console.log(`fetch-runtime: removed ${removed} stray .ts asset(s) from dist/_next/static/media`);
} catch {
  // no media dir (fresh build) - nothing to clean
}

console.log("fetch-runtime: nothing to fetch - the split runs entirely in the browser");
