// The site's own smoke test for the on-device split: serves dist/, loads the
// tool with a real-length generated song (8 s stereo), runs the split and
// reports how long the tool takes to reach its success state. Run directly:
//   node checks/smoke-split.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const port = 4599;

// --- a real-shaped input: 8 s stereo 44.1 kHz, chords + harmonics + noise ---
function makeWav() {
  const sr = 44100;
  const dur = 8;
  const n = sr * dur;
  const data = Buffer.alloc(n * 2 * 2);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const note = [220, 277.18, 329.63][Math.floor(t * 2) % 3];
    const tone =
      0.22 * Math.sin(2 * Math.PI * note * t) +
      0.12 * Math.sin(2 * Math.PI * note * 2 * t) +
      0.06 * Math.sin(2 * Math.PI * note * 3 * t);
    const noise = (Math.sin(t * 97) + Math.sin(t * 181)) * 0.05;
    for (let c = 0; c < 2; c++) {
      const v = Math.max(-1, Math.min(1, tone + noise * (c ? 1.1 : 0.9)));
      data.writeInt16LE(Math.round(v * 32767 * 0.8), (i * 2 + c) * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sr, 24);
  header.writeUInt32LE(sr * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const wav = makeWav();
fs.writeFileSync("/tmp/im-smoke-song.wav", wav);

// --- static file server for dist/ ---
const mime = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json",
  ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png",
  ".woff2": "font/woff2", ".bin": "application/octet-stream",
};
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = path.join(dist, urlPath);
  if (urlPath.endsWith("/") || !path.extname(urlPath)) file = path.join(dist, urlPath, "index.html");
  fs.readFile(file, (err, body) => {
    if (err) {
      res.writeHead(404); res.end("not found"); return;
    }
    const type = mime[path.extname(file)] ?? "application/octet-stream";
    // Match the deployed Worker: HTML documents carry COOP/COEP so the page is
    // crossOriginIsolated and the split runs on real threads.
    const extra = type === "text/html"
      ? { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" }
      : {};
    res.writeHead(200, { "Content-Type": type, ...extra });
    res.end(body);
  });
});
await new Promise((r) => server.listen(port, "127.0.0.1", r));

// --- drive the tool ---
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text().slice(0, 180));
});
page.on("pageerror", (e) => errors.push(`pageerror ${String(e).slice(0, 180)}`));
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });

const env = await page.evaluate(() => ({
  gpu: Boolean(navigator.gpu),
  coi: self.crossOriginIsolated,
  cores: navigator.hardwareConcurrency,
}));
console.log("ENV", JSON.stringify(env));

await page.setInputFiles('input[data-tool-input="song"]', "/tmp/im-smoke-song.wav");
await page.selectOption('select[name="stems"]', "4");
const t0 = Date.now();
await page.click("[data-tool-primary]");

let state = "unknown";
let lanes = 0;
for (let i = 0; i < 420; i++) {
  await page.waitForTimeout(1000);
  try {
    state = (await page.getAttribute("[data-tool]", "data-state")) ?? "none";
  } catch { /* card still mounted */ }
  if (i % 10 === 0) {
    const bar = await page.getAttribute('[role="progressbar"]', "aria-valuenow").catch(() => null);
    console.log(`t=${Math.round((Date.now() - t0) / 1000)}s state=${state} progress=${bar}`);
  }
  if (state === "success" || state === "error") break;
}
lanes = await page.locator(".lane-main").count();
const seconds = Math.round((Date.now() - t0) / 1000);
console.log(`DONE state=${state} seconds=${seconds} lanes=${lanes}`);
if (errors.length) console.log("CONSOLE-ERRORS:\n" + errors.slice(0, 8).join("\n"));
await browser.close();
server.close();
process.exit(state === "success" && lanes > 0 ? 0 : 1);
