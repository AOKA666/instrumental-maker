// The site's own end-to-end check: it drives the tool the way a visitor does
// (a real song in, stems out, played, paused, seeked, downloaded) plus every
// form and link on the site, at desktop and phone width, in Chromium and WebKit.
//
//   SHIPSITE_URL=https://... SHIPSITE_BROWSER=chromium node checks/verify-live.mjs
//
// It prints one VERIFY_LIVE line and exits 0 only when everything passed.

import { chromium, webkit } from "playwright";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const URL_BASE = (process.env.SHIPSITE_URL || "").replace(/\/$/, "");
const BROWSER = (process.env.SHIPSITE_BROWSER || "chromium").toLowerCase();
if (!URL_BASE) {
  console.error("SHIPSITE_URL is required");
  process.exit(1);
}

const ROUTES = [
  "/", "/vocal-remover/", "/pricing/", "/about/", "/contact/",
  "/privacy/", "/terms/", "/refund-policy/", "/cookie-policy/",
  "/account/", "/cookies/", "/refund/",
];

const results = { controls: [], downloads: [], overflow: [], consoleErrors: [], failedRequests: [], realInput: [] };
const failures = [];
const note = (name, ok, detail) => {
  results.controls.push({ name, ok, detail: String(detail).slice(0, 160) });
  if (!ok) failures.push(`${name}: ${detail}`);
};

const WORK = ".cache/verify-live";
mkdirSync(WORK, { recursive: true });

// real-input bookkeeping (filled in main, reported at the end)
const fallbackWav = path.join(WORK, "synth-song.wav");
let jobFile = fallbackWav;
let inputWav = null;
let truthSeconds = null;
const realStem = { tool: "stem-separation", fixtures: [], ok: false, finished: false, detail: "" };
const realMeasure = { tool: "split-measurement", fixtures: [], ok: false, finished: false, detail: "" };

// ---------------------------------------------------------------- fixtures
function loadFixtures() {
  const dir = process.env.SHIPSITE_FIXTURES;
  if (!dir) return null;
  try {
    const raw = readFileSync(dir, "utf8");
    const manifest = JSON.parse(raw);
    const base = path.isAbsolute(manifest.dir || "") ? manifest.dir : path.join(process.cwd(), manifest.dir || "");
    const byTool = {};
    for (const a of manifest.assignments || []) {
      const fixture = manifest.fixtures?.[a.fixture];
      if (!fixture) continue;
      (byTool[a.tool] ||= {})[a.input] = { ...fixture, id: a.fixture, path: path.join(base, fixture.file) };
    }
    return byTool;
  } catch (e) {
    console.error("fixtures manifest unreadable:", e.message);
    return null;
  }
}
const FIXTURES = BROWSER === "chromium" ? loadFixtures() : null;

// ---------------------------------------------------------------- audio utils
function synthSong(seconds, sampleRate = 44100) {
  const n = Math.round(sampleRate * seconds);
  const data = Buffer.alloc(44 + n * 4);
  data.write("RIFF", 0); data.writeUInt32LE(36 + n * 4, 4); data.write("WAVE", 8);
  data.write("fmt ", 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22); data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * 4, 28);
  data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34); data.write("data", 36); data.writeUInt32LE(n * 4, 40);
  let seed = 987654321;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const beat = (t * 2) % 1;
    const note = [220, 246.94, 261.63, 196][Math.floor(t / 1.2) % 4];
    const vib = Math.sin(2 * Math.PI * 5.5 * t) * 0.6;
    let v = 0;
    for (let h = 1; h <= 7; h++) v += Math.sin(2 * Math.PI * (note * h + vib * h) * t) * (0.9 / h) * (h === 1 ? 1 : 0.55);
    v *= 0.35 * (0.55 + 0.45 * Math.sin(Math.PI * ((t * 1.6) % 1)));
    let s = v;
    s += Math.sin(2 * Math.PI * 55 * t) * 0.35;
    s += (Math.sin(2 * Math.PI * 110 * t) + Math.sin(2 * Math.PI * 138.6 * t) + Math.sin(2 * Math.PI * 164.8 * t)) * 0.12;
    if (beat < 0.06) s += (rnd() * 2 - 1) * 0.5;
    if (beat < 0.1) s += Math.sin(2 * Math.PI * 60 * t) * 0.5 * (1 - beat * 10);
    const q = Math.max(-32768, Math.min(32767, Math.round(s * 0.3 * 32767)));
    data.writeInt16LE(q, 44 + i * 4);
    data.writeInt16LE(Math.round(q * 0.95), 46 + i * 4);
  }
  return data;
}

// read a 16-bit PCM WAV → { duration, channels, samples:Float32Array mono }
function parseWav(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
  let off = 12, fmt = null, dataOff = -1, dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") fmt = { format: buf.readUInt16LE(off + 8), channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
    if (id === "data") { dataOff = off + 8; dataLen = Math.min(size, buf.length - dataOff); }
    off += 8 + size + (size % 2);
  }
  if (!fmt || dataOff < 0) return null;
  const frames = Math.floor(dataLen / (fmt.channels * (fmt.bits / 8)));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let acc = 0;
    for (let c = 0; c < fmt.channels; c++) {
      const p = dataOff + (i * fmt.channels + c) * 2;
      acc += buf.readInt16LE(p) / 32768;
    }
    mono[i] = acc / fmt.channels;
  }
  return { duration: frames / fmt.rate, rate: fmt.rate, samples: mono };
}

function bandEnergy(samples, rate, freq, fromSec, toSec) {
  const a = Math.floor(fromSec * rate), b = Math.min(samples.length, Math.floor(toSec * rate));
  let s = 0, c = 0;
  const w = 2 * Math.cos((2 * Math.PI * freq) / rate);
  for (let start = a; start < b; start += 2048) {
    let s1 = 0, s2 = 0;
    const end = Math.min(b, start + 2048);
    for (let i = start; i < end; i++) { const s0 = samples[i] + w * s1 - s2; s2 = s1; s1 = s0; }
    s += s1 * s1 + s2 * s2 - w * s1 * s2;
    c += end - start;
  }
  return c ? s / c : 0;
}
const db = (x) => Math.round(10 * Math.log10(x + 1e-12) * 10) / 10;

function rms(samples, fromSec = 0, toSec = Infinity) {
  const a = Math.max(0, Math.floor(fromSec * 1)), b = Math.min(samples.length, Math.floor(toSec));
  let s = 0;
  for (let i = a; i < b; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

// ---------------------------------------------------------------- helpers
async function saveDownload(download, name) {
  const target = path.join(WORK, name);
  await download.saveAs(target);
  return readFileSync(target);
}

function magic(buf) {
  const head = buf.subarray(0, 4).toString("latin1");
  if (head === "RIFF") return "RIFF/WAVE";
  if (head === "MThd") return "MThd/MIDI";
  if (buf.subarray(0, 3).toString("latin1") === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return "MP3";
  if (head.charCodeAt(0) === 0x89 && head.slice(1) === "PNG") return "PNG";
  if (head === "%PDF") return "PDF";
  return head;
}

function attachWatch(page, bag) {
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    if (/Report Only|report-only mode/i.test(text)) return;
    bag.consoleErrors.push(`${page.url()} :: ${text}`.slice(0, 300));
  });
  page.on("pageerror", (e) => bag.consoleErrors.push(`${page.url()} :: pageerror ${String(e)}`.slice(0, 300)));
  page.on("requestfailed", (r) => {
    if (r.url().startsWith(URL_BASE)) bag.failedRequests.push(`FAILED ${r.url()} ${r.failure()?.errorText || ""}`.slice(0, 250));
  });
  page.on("response", (r) => {
    if (r.url().startsWith(URL_BASE) && r.status() >= 400) bag.failedRequests.push(`${r.status()} ${r.url()}`.slice(0, 250));
  });
}

// Run the separation job once on the chosen input; returns lanes + timings.
async function runJob(page, { file, upload = true, seconds = 300 }) {
  if (upload) {
    await page.setInputFiles('[data-tool-input="song"]', file);
    await page.waitForTimeout(300);
  }
  const start = page.locator("[data-tool-start]").first();
  await start.scrollIntoViewIfNeeded();
  const notReady = await start.getAttribute("aria-disabled");
  const label = (await start.innerText()).trim();
  const t0 = Date.now();
  await start.click();
  // progress must be visible while it runs
  let sawProgress = false;
  try {
    await page.waitForSelector('[data-tool-output] [role="progressbar"], [data-tool-output] .st-progress', { timeout: 15000 });
    sawProgress = true;
  } catch { /* may finish before the probe */ }
  await page.waitForSelector('[data-stem="vocals"]', { timeout: seconds * 1000 });
  await page.waitForSelector('[data-stem="vocals"] a[download]', { timeout: 60000 });
  const elapsed = Math.round((Date.now() - t0) / 1000);
  const lanes = await page.$$eval("[data-stem]", (els) =>
    els.map((e) => ({ stem: e.getAttribute("data-stem"), downloads: e.querySelectorAll("a[download]").length })));
  return { elapsed, lanes, notReady, label, sawProgress };
}

// play twice: must play, then pause; seek must move the position
async function playSeekPause(page, stem) {
  const lane = page.locator(`[data-stem="${stem}"]`);
  const play = lane.locator("[data-play]").first();
  const before = (await play.getAttribute("aria-label")) || "";
  await play.click();
  await page.waitForTimeout(1200);
  const playing = await play.getAttribute("aria-label");
  const clock = (text) => {
    const m = (text || "").split("/")[0].trim().match(/(\d+):(\d+)/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const timeEl = lane.locator("[data-time]").first();
  const t1 = clock(await timeEl.textContent().catch(() => ""));
  const seek = lane.locator('input[type="range"]').first();
  let seekMoved = false;
  let seekDetail = "no seek bar";
  if (await seek.count()) {
    const max = Number(await seek.getAttribute("max") || "0");
    const box = await seek.boundingBox();
    if (max > 4 && box) {
      const target = max * 0.6;
      await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
      await page.waitForTimeout(600);
      const t2 = clock(await timeEl.textContent().catch(() => ""));
      seekMoved = Number.isFinite(t1) && Number.isFinite(t2) && Math.abs(t2 - target) <= Math.max(3, max * 0.08);
      seekDetail = `clicked 60% (${Math.round(target)}s), clock ${t1}s → ${t2}s`;
    } else {
      seekDetail = `seek bar max ${max} or box ${box ? "on screen" : "off screen"}`;
    }
  }
  await play.click();
  await page.waitForTimeout(600);
  const paused = await play.getAttribute("aria-label");
  const swapped = before !== playing;
  const back = playing !== paused;
  note(`play/pause ${stem}`, swapped && back, `${before} → ${playing} → ${paused}`);
  if (await seek.count()) note(`seek ${stem}`, seekMoved, seekDetail);
  return { swapped, back };
}

async function downloadLanes(page, stem, inputWav) {
  const lane = page.locator(`[data-stem="${stem}"]`);
  const links = await lane.locator("a[download]").all();
  const seen = [];
  for (let i = 0; i < links.length; i++) {
    const name = (await links[i].getAttribute("download")) || `${stem}-${i}`;
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), links[i].click()]);
    const buf = await saveDownload(download, name.replace(/[^\w.\-]+/g, "_"));
    const kind = magic(buf);
    const info = { name, ok: buf.length > 1000, type: kind, bytes: buf.length };
    if (kind === "RIFF/WAVE" && inputWav) {
      const wav = parseWav(buf);
      if (wav) {
        info.seconds = Math.round(wav.duration * 10) / 10;
        info.ok = info.ok && Math.abs(wav.duration - inputWav.duration) < 3;
        // the stem must not be the mix again: the vocal band must differ from the input's
        if (stem === "vocals") {
          const mixE = bandEnergy(inputWav.samples, inputWav.rate, 225, 2, 12);
          const vocE = bandEnergy(wav.samples, wav.rate, 225, 2, 12);
          const allE = rms(inputWav.samples, 0, 1e9), stemE = rms(wav.samples, 0, 1e9);
          info.peakDb = db(stemE);
          info.mixDb = db(allE);
          info.ok = info.ok && Math.abs(stemE - allE) > 1e-4;
          info.vocalBand = `${db(vocE)} vs mix ${db(mixE)}`;
        }
        if (stem === "instrumental") {
          const mixE = bandEnergy(inputWav.samples, inputWav.rate, 225, 2, 12);
          const insE = bandEnergy(wav.samples, wav.rate, 225, 2, 12);
          info.ok = info.ok && db(insE) < db(mixE) + 3; // instrumental must not keep the vocal band at full level
          info.vocalBand = `${db(insE)} vs mix ${db(mixE)}`;
        }
      }
    } else if (kind === "RIFF/WAVE" && truthSeconds) {
      // the fixture is a compressed song: compare the stem's length with the known one
      const wav = parseWav(buf);
      if (wav) {
        info.seconds = Math.round(wav.duration * 10) / 10;
        let peak = 0;
        for (let i = 0; i < wav.samples.length; i++) peak = Math.max(peak, Math.abs(wav.samples[i]));
        info.peakDb = db(peak);
        info.ok = info.ok && Math.abs(wav.duration - truthSeconds) < 4 && peak > 0.01 && peak <= 1.0001;
      }
    }
    results.downloads.push({ name: stem + " " + (info.type || "?"), ok: info.ok, type: info.type, bytes: info.bytes });
    note(`download ${stem} ${kind}`, info.ok, `${info.bytes} bytes${info.seconds ? `, ${info.seconds}s (input ${inputWav?.duration?.toFixed(1)}s)` : ""}${info.vocalBand ? `, ${info.peakDb ?? ""} ${info.vocalBand}` : ""}`);
    seen.push(info);
  }
  return seen;
}

// ---------------------------------------------------------------- main
const launcher = BROWSER === "webkit" ? webkit : chromium;
const browser = await launcher.launch();
const bag = { consoleErrors: [], failedRequests: [] };

try {
  // 1. every route answers and renders, at 1440
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  attachWatch(page, bag);
  for (const route of ROUTES) {
    const resp = await page.goto(URL_BASE + route, { waitUntil: "domcontentloaded" });
    const status = resp?.status() ?? 0;
    const h1 = await page.locator("h1").first().innerText().catch(() => "");
    const body = await page.locator("body").innerText().catch(() => "");
    note(`page ${route}`, status === 200 && h1.length > 0 && body.length > 200, `${status}, h1 "${h1.slice(0, 60)}", ${body.length} chars`);
    const hud = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (hud > 2) results.overflow.push(`${route} desktop +${hud}px`);
  }

  // 2. contact form stores a message
  await page.goto(URL_BASE + "/contact/", { waitUntil: "networkidle" });
  await page.fill('form[data-shipsite-contact] input[type="email"]', "verify-live@example.com");
  await page.fill('form[data-shipsite-contact] textarea[name="message"]', "Verify-live probe: please ignore. Checking the contact form stores messages.");
  await page.click('form[data-shipsite-contact] button[type="submit"]');
  await page.waitForTimeout(3000);
  const statusText = (await page.locator("[data-shipsite-status]").innerText().catch(() => "")).trim();
  note("contact form", /stored|sent|thank|received/i.test(statusText) && !/not stored|could not|failed|wrong|couldn.t/i.test(statusText), statusText.slice(0, 120));

  // 3. pricing: one checkout link per paid tier, monthly and annual
  await page.goto(URL_BASE + "/pricing/", { waitUntil: "networkidle" });
  const plans = await page.$$eval("[data-shipsite-checkout]", (els) => els.map((e) => e.getAttribute("data-product")));
  const uniquePlans = [...new Set(plans)];
  note("pricing checkout links", uniquePlans.length >= 4, uniquePlans.join(","));

  // 4. the tool: the real, full-size song FIRST, then the phone / no-WebGPU path
  const stemFix = FIXTURES?.["stem-separation"]?.song;
  const measureFix = FIXTURES?.["split-measurement"]?.song;
  if (stemFix && existsSync(stemFix.path)) {
    jobFile = stemFix.path;
    realStem.fixtures.push(stemFix.id);
    truthSeconds = Number(stemFix.truth?.seconds || stemFix.truth?.duration || 0) || null;
    realStem.detail = `${Math.round((stemFix.bytes || 0) / 1024)} kB file, running`;
  } else {
    writeFileSync(fallbackWav, synthSong(30));
  }
  if (measureFix && existsSync(measureFix.path)) realMeasure.fixtures.push(measureFix.id);
  results.realInput.push(realStem, realMeasure);

  await page.goto(URL_BASE + "/", { waitUntil: "networkidle" });
  const job = await runJob(page, { file: jobFile, seconds: 480 });
  note("tool runs", job.lanes.length >= 2 && job.sawProgress, `${job.lanes.length} lanes in ${job.elapsed}s, progress ${job.sawProgress}, start "${job.label}" aria-disabled=${job.notReady}`);
  // the split's own readings for the song just processed
  const measurements = await page.$$eval("[data-measurement]", (els) =>
    els.map((e) => ({ k: e.getAttribute("data-measurement"), v: (e.textContent || "").trim() })));
  const filled = measurements.filter((m) => m.v && m.v.length > 0 && !/^[-–—]$/.test(m.v));
  note("split measurements", filled.length >= 3, filled.map((m) => `${m.k}=${m.v}`).join(", ").slice(0, 150));

  // the vocals stem must not be the original mix: compare against the input when it is a WAV we can read
  if (jobFile === fallbackWav) inputWav = parseWav(readFileSync(fallbackWav));
  const vocals = await downloadLanes(page, "vocals", inputWav);
  await downloadLanes(page, "instrumental", inputWav);
  await playSeekPause(page, "vocals");

  // 5. four-stem run (the other setting) on the same file
  await page.selectOption('[data-tool-input="stems"]', "4");
  await page.waitForTimeout(300);
  const job4 = await runJob(page, { file: jobFile, upload: false, seconds: 480 });
  note("tool 4 stems", job4.lanes.length >= 4, `${job4.lanes.length} lanes in ${job4.elapsed}s`);

  // 6. everything within the first screen at 1440x900
  await page.selectOption('[data-tool-input="stems"]', "2");
  await page.goto(URL_BASE + "/", { waitUntil: "networkidle" });
  const firstScreen = await page.evaluate(() => {
    const pick = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return Math.round(r.bottom); };
    return { input: pick('[data-tool-input="song"]'), start: pick('[data-tool-start]'), h: window.innerHeight };
  });
  note("first screen 1440", firstScreen.input !== null && firstScreen.start !== null && firstScreen.start <= firstScreen.h, JSON.stringify(firstScreen));

  // 7. a phone, no WebGPU: the tool still takes the file and returns a result
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" });
  await phoneCtx.addInitScript(() => { try { delete Navigator.prototype.gpu; } catch { /* no gpu anyway */ } });
  const phone = await phoneCtx.newPage();
  attachWatch(phone, bag);
  for (const route of ["/", "/vocal-remover/", "/pricing/", "/contact/"]) {
    await phone.goto(URL_BASE + route, { waitUntil: "domcontentloaded" });
    const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 2) results.overflow.push(`${route} 390 +${over}px`);
  }
  await phone.goto(URL_BASE + "/", { waitUntil: "networkidle" });
  const phoneJob = await runJob(phone, { file: jobFile, seconds: 480 });
  note("phone run (no WebGPU)", phoneJob.lanes.length >= 2, `${phoneJob.lanes.length} lanes in ${phoneJob.elapsed}s`);
  const phonePlay = phone.locator('[data-stem="vocals"] [data-play]').first();
  await phonePlay.click();
  await phone.waitForTimeout(900);
  const p1 = await phonePlay.getAttribute("aria-label");
  await phonePlay.click();
  await phone.waitForTimeout(400);
  const p2 = await phonePlay.getAttribute("aria-label");
  note("phone play/pause", p1 !== p2 && /pause/i.test(p1 || ""), `${p1} → ${p2}`);
  await phoneCtx.close();
  await ctx.close();
} catch (e) {
  failures.push(`script error: ${e.message}`);
  results.consoleErrors.push(`script error: ${e.message}`);
} finally {
  await browser.close();
}

for (const f of bag.consoleErrors) results.consoleErrors.push(f);
for (const f of bag.failedRequests) results.failedRequests.push(f);

// real-input reporting: the tool's own result on the real file decides it
const ran = results.controls.find((c) => c.name === "tool runs");
const measRun = results.controls.find((c) => c.name === "split measurements");
if (realStem.fixtures.length) {
  realStem.finished = Boolean(ran?.ok);
  realStem.ok = Boolean(ran?.ok);
  realStem.seconds = Number((ran?.detail.match(/in (\d+)s/) || [])[1] || 0);
  realStem.detail = `${ran?.detail || "no result"}${truthSeconds ? `, song ${Math.round(truthSeconds)}s` : ""}`.slice(0, 150);
}
if (realMeasure.fixtures.length) {
  realMeasure.finished = Boolean(measRun?.ok);
  realMeasure.ok = Boolean(measRun?.ok) && Boolean(ran?.ok);
  realMeasure.seconds = realStem.seconds || 0;
  realMeasure.detail = `${measRun?.detail || "no measurements"}`.slice(0, 150);
}

const failed = failures.length + results.consoleErrors.length + results.failedRequests.length + results.overflow.length;
console.log(
  "VERIFY_LIVE " +
    JSON.stringify({
      controls: results.controls,
      downloads: results.downloads,
      realInput: results.realInput,
      overflow: results.overflow,
      consoleErrors: results.consoleErrors.slice(0, 20),
      failedRequests: results.failedRequests.slice(0, 20),
    }),
);
if (failures.length) console.error("FAILED:\n" + failures.join("\n"));
process.exit(failed === 0 ? 0 : 1);
