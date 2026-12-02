// Temporary reproduction harness (deleted after use): plays acceptance-like
// samples against the built site served by wrangler dev.
import { chromium } from "playwright";

const PORT = process.env.PORT || "8798";

function makeWav({ secs, rate = 44100, ch = 2 }) {
  const n = Math.floor(rate * secs);
  const buf = Buffer.alloc(44 + n * ch * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * ch * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * ch * 2, 28);
  buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36);
  buf.writeUInt32LE(n * ch * 2, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++)
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * (c ? 220 : 440) * i) / rate) * 0.3 * 32767), 44 + (i * ch + c) * 2);
  return buf;
}

const cases = [
  ["4s-stereo-44k", { secs: 4 }],
  ["0.2s-stereo-44k", { secs: 0.2 }],
  ["0.36s-mono-44k", { secs: 0.36, ch: 1 }],
];

const browser = await chromium.launch();
const context = await browser.newContext();
for (const [name, spec] of cases) {
  const page = await context.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(`${m.type()}: ${m.text().slice(0, 160)}`));
  page.on("pageerror", (e) => logs.push("pageerror: " + String(e).slice(0, 160)));
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "domcontentloaded" });
  const clickAt = Date.now();
  await page.evaluate(() => {
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      console.log(`[probe] play() at +${(performance.now() | 0)}ms`);
      return orig.apply(this, arguments);
    };
  });
  await page.locator('input[type="file"]').setInputFiles({ name: "test-music.wav", mimeType: "audio/wav", buffer: makeWav(spec) });
  await page.getByRole("button", { name: /Separate the stems/i }).click();
  let state = "";
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(250);
    state = (await page.locator("section[data-tool]").getAttribute("data-state").catch(() => "?")) || "?";
    if (state === "success" || state === "error") break;
  }
  const took = ((Date.now() - clickAt) / 1000).toFixed(1);
  const errLine = await page.locator('[data-tool] [role="alert"], [data-tool] .tool-error').first().textContent().catch(() => "");
  console.log(`[${name}] state=${state} click->${took}s plays=${logs.filter((l) => l.includes("play()")).length} err=${(errLine || "").slice(0, 140)}`);
  if (state !== "success") console.log(`[${name}] tail logs: ${logs.slice(-10).join(" | ")}`);
  await page.close();
}
await browser.close();
console.log("repro-done");
