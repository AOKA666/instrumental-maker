import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { extname, join } from "node:path";

// Scratch probe: loads dist/ with the deployed Worker's headers, uploads a
// real 4-second WAV (the acceptance sample's shape), selects stems, starts the
// split, and waits for the success signal ("Download instrumental"). Reveals
// worker-load failures and the true end-to-end time with threads active.
const root = "dist";
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain" };
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  let f = join(root, p);
  if (!existsSync(f)) { res.writeHead(404, { "Content-Type": "text/html" }); res.end("<h1>404</h1>"); return; }
  const type = mime[extname(f)] ?? "application/octet-stream";
  const extra = type.startsWith("text/html") ? { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" } : {};
  res.writeHead(200, { "Content-Type": type, ...extra });
  res.end(readFileSync(f));
});
await new Promise(r => server.listen(4311, r));
mkdirSync(".cache/fixtures", { recursive: true });
const sr = 44100, secs = 4, n = sr * secs, buf = Buffer.alloc(44 + n * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) {
  const t = i / sr;
  const beat = (i % Math.floor(sr / 2)) < sr / 16 ? 0.5 : 0;
  const v = Math.sin(2 * Math.PI * 220 * t) * 0.35 + Math.sin(2 * Math.PI * 587 * t) * 0.15 + beat * Math.sin(2 * Math.PI * 90 * t);
  for (let c = 0; c < 2; c++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + (i * 2 + c) * 2);
}
writeFileSync(".cache/fixtures/song4.wav", buf);

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = []; const failed = [];
page.on("console", m => { if (m.type() === "error" || m.type() === "warning") errors.push(m.type() + ": " + m.text().slice(0, 180)); });
page.on("pageerror", e => errors.push("PAGEERROR " + String(e).slice(0, 180)));
page.on("requestfailed", r => failed.push(r.url().slice(0, 120) + " :: " + (r.failure()?.errorText ?? "")));
page.on("worker", w => { console.log("WORKER-OPEN", w.url().slice(0, 100)); });
await page.goto("http://localhost:4311/", { waitUntil: "load", timeout: 60000 });
console.log("ENV", JSON.stringify(await page.evaluate(() => ({ coi: self.crossOriginIsolated, hc: navigator.hardwareConcurrency, gpu: "gpu" in navigator }))));
await page.setInputFiles('input[name="song"]', ".cache/fixtures/song4.wav");
console.log("FILE-OK");
try { await page.selectOption('[data-tool-input="stems"]', "2"); console.log("SELECT-OK"); }
catch (e) { console.log("SELECT-FAIL", String(e).split("\n")[0].slice(0, 140)); }
const t0 = Date.now();
await page.locator("[data-tool-primary]").click();
console.log("CLICKED-PRIMARY");
let done = false;
try {
  await page.waitForFunction(() => /download instrumental/i.test(document.body.innerText), null, { timeout: 300000, polling: 2000 });
  done = true;
} catch { /* keep the timing below */ }
const secsElapsed = Math.round((Date.now() - t0) / 1000);
console.log(done ? `SPLIT-DONE in ${secs}s` : `SPLIT-NEVER at ${secs}s`);
console.log("LANES", await page.locator(".lane").count(), "AUDIOS", await page.locator("audio").count());
console.log("BODY", (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 500));
console.log("CONSOLE", JSON.stringify(errors.slice(0, 10)));
console.log("FAILED-REQ", JSON.stringify(failed.slice(0, 10)));
await browser.close(); server.close();
