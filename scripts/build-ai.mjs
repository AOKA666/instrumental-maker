import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, copyFile, stat } from "node:fs/promises";
import { build } from "esbuild";

const dir = "public/runtime/ht-e5e425";
const CHUNK_BYTES = 21_000_000; // Each Cloudflare Workers static asset must fit within 25 MiB.

const MODELS = [
  {
    name: "spleeter-vocals-fp16.onnx",
    prefix: "sp24cef8-",
    url: "https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/main/vocals.fp16.onnx",
    sha256: "24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668",
    bytes: 19_681_017,
  },
  {
    name: "UVR-MDX-NET-Inst_HQ_4.onnx",
    prefix: "mdx3c4b5b-",
    url: "https://huggingface.co/aaatmy/uvr-mdx-net-onnx/resolve/main/UVR-MDX-NET-Inst_HQ_4.onnx",
    sha256: "3c4b5b9b05090fdf238f38ba5046813982d50e2a652e9cb3324ea79720c3c9c8",
    bytes: 59_074_342,
  },
  {
    name: "htdemucs_embedded.onnx",
    prefix: "",
    url: "https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx",
    sha256: "e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077",
    bytes: 180_534_758,
  },
];

async function chunksReady(spec) {
  for (let offset = 0; offset < spec.bytes; offset += CHUNK_BYTES) {
    const expected = Math.min(CHUNK_BYTES, spec.bytes - offset);
    try {
      const info = await stat(`${dir}/${spec.prefix}${offset}.bin`);
      if (info.size !== expected) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function prepareModel(spec) {
  if (await chunksReady(spec)) return;
  const cachePath = `.cache/${spec.name}`;
  const model = await readFile(cachePath).catch(async () => {
    const res = await fetch(spec.url);
    if (!res.ok) throw Error(`${spec.name} download failed: ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    await mkdir(".cache", { recursive: true }).catch(() => {});
    await writeFile(cachePath, buf).catch(() => {});
    return buf;
  });
  if (model.length !== spec.bytes) {
    throw Error(`${spec.name} size mismatch: expected ${spec.bytes}, got ${model.length}`);
  }
  const actualHash = createHash("sha256").update(model).digest("hex");
  if (actualHash !== spec.sha256) {
    throw Error(`${spec.name} checksum mismatch: ${actualHash}`);
  }
  for (let offset = 0; offset < model.length; offset += CHUNK_BYTES) {
    await writeFile(`${dir}/${spec.prefix}${offset}.bin`, model.subarray(offset, offset + CHUNK_BYTES));
  }
}

await mkdir(dir, { recursive: true });
await Promise.all(MODELS.map(prepareModel));

for (const file of ["ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.mjs", "ort.webgpu.min.mjs"]) {
  await copyFile(`node_modules/onnxruntime-web/dist/${file}`, `${dir}/${file}`);
}
await copyFile("node_modules/demucs-web/LICENSE", `${dir}/demucs-web-LICENSE.txt`);

await build({
  entryPoints: ["lib/split/ai.worker.js"],
  bundle: true,
  minify: true,
  format: "esm",
  target: ["chrome100", "safari16", "firefox115"],
  outfile: `${dir}/ai.js`,
  external: ["./ort.webgpu.min.mjs"],
});
