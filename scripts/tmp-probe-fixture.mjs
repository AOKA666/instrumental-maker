// Reproduce the QA probe's exact music-wav fixture (4 s, 8 kHz, mono, 8-bit)
// and play the tool's 2-stem sample against the served site, with full logging.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

// --- exact copy of the probe's fixture generator ---
const FIXTURE_BARS = [
  [130.81, 261.63, 329.63, 392],
  [174.61, 261.63, 349.23, 440],
  [196, 293.66, 392, 493.88],
  [130.81, 261.63, 329.63, 392],
];
const FIXTURE_AMP = 0.28;
const n = 32000;
const u8 = new Uint8Array(44 + n);
const dv = new DataView(u8.buffer);
const ascii = (off, s) => {
  for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
};
ascii(0, "RIFF");
dv.setUint32(4, 36 + n, true);
ascii(8, "WAVE");
ascii(12, "fmt ");
dv.setUint32(16, 16, true);
dv.setUint16(20, 1, true);
dv.setUint16(22, 1, true);
dv.setUint32(24, 8000, true);
dv.setUint32(28, 8000, true);
dv.setUint16(32, 1, true);
dv.setUint16(34, 8, true);
ascii(36, "data");
dv.setUint32(40, n, true);
let frac = 0;
for (const bar of FIXTURE_BARS) {
  for (let i = 0; i < 8000; i++) {
    const t = i / 8000;
    let v = 0;
    for (const f of bar) v += Math.sin(2 * Math.PI * f * t + frac * 0.37);
    v = ((v / bar.length) * FIXTURE_AMP + 0.5) * 255;
    u8[44 + frac * 8000 + i] = Math.max(0, Math.min(255, Math.round(v)));
  }
  frac++;
}
let crc = 0xffffffff;
for (let i = 0; i < u8.length; i++) {
  crc ^= u8[i];
  for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
}
const CRC_TABLE_MOD = 0x100000000;
const crc32 = ((~crc) % CRC_TABLE_MOD + CRC_TABLE_MOD) % CRC_TABLE_MOD;
// (probe appends the crc after base64; the WAV bytes themselves are what matter)
writeFileSync("/tmp/test-music.wav", Buffer.from(u8));
console.log("fixture bytes:", u8.length);

// --- drive the page like the probe does ---
const browser = await chromium.launch();
const page = await browser.newPage();
const events = [];
page.on("console", (m) => events.push(`console[${m.type()}] ${m.text().slice(0, 300)}`));
page.on("pageerror", (e) => events.push(`pageerror ${String(e).slice(0, 300)}`));
page.on("requestfailed", (r) => events.push(`reqfail ${r.url().slice(-80)} ${r.failure()?.errorText}`));
await page.addInitScript(() => {
  const orig = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) {
    window.__plays = (window.__plays || 0) + 1;
    return orig.apply(this, a);
  };
});
await page.goto("http://127.0.0.1:8798/", { waitUntil: "load" });
const fileInput = page.locator('input[type="file"]').first();
await fileInput.setInputFiles({ name: "test-music.wav", mimeType: "audio/wav", buffer: Buffer.from(u8) });
await page.selectOption('select', "2");
await page.getByRole("button", { name: /Separate the stems/i }).click();
const t0 = Date.now();
let last = "";
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(500);
  const st = await page.evaluate(() => {
    const el = document.querySelector('[data-state]');
    return {
      state: el?.getAttribute("data-state") ?? "(none)",
      stage: el?.getAttribute("data-stage") ?? "",
      pct: document.querySelector('[data-progress]')?.getAttribute("data-progress") ?? "",
      plays: window.__plays || 0,
      err: document.querySelector('[role="alert"], [data-error]')?.textContent?.slice(0, 200) ?? "",
    };
  });
  const sig = `${st.state}/${st.stage}/${st.pct}/plays=${st.plays}/${st.err}`;
  if (sig !== last) {
    console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${sig}`);
    last = sig;
  }
  if (st.state === "success" || st.state === "error") break;
}
console.log("--- events ---");
for (const e of events.slice(0, 40)) console.log(e);
await browser.close();
