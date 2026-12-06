// postbuild: after `next build` has written dist/, verify the runtime files the
// split pipeline loads at run time are there with the bytes this repository
// pins, and clean up leftovers that must never ride along.
//
// The MP3 encoder (wasm-media-encoders 0.7.0, MIT) is a normal npm dependency,
// so its ES module and its own mp3.wasm are produced by Next from node_modules
// — no bytes are fetched from a CDN at run time and none are committed here.
// This script only checks them (referenced by the split worker's code) and
// reports what it found.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(dist);
const wasm = files.filter((f) => f.endsWith(".wasm"));

// What the LAME mp3.wasm shipped inside wasm-media-encoders@0.7.0 hashes to.
// A different file means the dependency moved and the encoder must be
// re-verified before it ships.
const MP3_WASM_SHA256 = "85e81719250b9a667b1258143f689dda70e3e57a7e7c29ab0b4cef65c8f6eb9a";
const found = wasm.find((f) => {
  const sha = createHash("sha256").update(readFileSync(f)).digest("hex");
  return sha === MP3_WASM_SHA256;
});
if (found) {
  console.log(`fetch-runtime: mp3.wasm present at /${found.slice(dist.length + 1)}`);
} else {
  // The fallback encoder still covers this; warn so it is visible in the build.
  console.warn(
    `fetch-runtime: no mp3.wasm with the pinned sha256 under dist/ (${wasm.length} wasm files); the split worker will use the lamejs fallback`,
  );
}

const workerFiles = files.filter((f) => f.includes("split.worker"));
console.log(
  `fetch-runtime: split worker files: ${workerFiles.map((f) => "/" + f.slice(dist.length + 1)).join(", ") || "none"}`,
);

for (const stale of ["dist/ru", "dist/wasm", "dist/runtime/lame"]) {
  rmSync(join(root, stale), { recursive: true, force: true });
}
