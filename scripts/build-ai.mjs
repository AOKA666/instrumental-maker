import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { build } from "esbuild";
const dir = "public/runtime/ht-e5e425";
await mkdir(dir, { recursive: true });
const model = await readFile(".cache/htdemucs_embedded.onnx").catch(async () => {
  const res = await fetch("https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx");
  if (!res.ok) throw Error("HTDemucs download failed: " + res.status);
  return Buffer.from(await res.arrayBuffer());
});
if (createHash("sha256").update(model).digest("hex") !== "e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077") throw Error("HTDemucs checksum mismatch");
// Each Workers static asset must fit within 25 MiB.
for (let offset=0; offset<model.length; offset+=21000000) {
  await writeFile(dir + "/" + offset + ".bin", model.subarray(offset, offset+21000000));
}
for (const file of ["ort-wasm-simd-threaded.jsep.wasm","ort-wasm-simd-threaded.jsep.mjs","ort.webgpu.min.mjs"]) {
  await copyFile("node_modules/onnxruntime-web/dist/"+file,dir+"/"+file);
}
await copyFile("node_modules/demucs-web/LICENSE",dir+"/demucs-web-LICENSE.txt");
await build({entryPoints:["lib/split/ai.worker.js"],bundle:true,format:"esm",outfile:dir+"/ai.js",external:["./ort.webgpu.min.mjs"]});
