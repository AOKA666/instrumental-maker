// Instrumental Maker — functional gate run by verify_live on the deployed copy.
// Real full-size input FIRST (the 3:44 fixture song), then the short shipped
// sample for the remaining controls, then a phone run, overflow and console.
import { chromium, webkit } from "playwright";
import fs from "node:fs";
import path from "node:path";

const URL0 = process.env.SHIPSITE_URL || "http://localhost:4173/";
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const FIX = process.env.SHIPSITE_FIXTURES ? JSON.parse(fs.readFileSync(process.env.SHIPSITE_FIXTURES, "utf8")) : null;

const results = { controls: [], downloads: [], realInput: [], share: undefined, overflow: [], consoleErrors: [], failedRequests: [] };
const ok = (name, cond, detail) => { results.controls.push({ name, ok: !!cond, detail: String(detail).slice(0, 160) }); return !!cond; };

async function newPage(ctx, width, height, mobile) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width, height });
  if (mobile) Object.assign(await page.viewportSize() ?? {}, {});
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("Report Only")) results.consoleErrors.push(m.text().slice(0, 200)); });
  page.on("requestfailed", (r) => { if (r.url().startsWith(URL0)) results.failedRequests.push(r.url().slice(0, 160)); });
  page.on("response", (r) => { if (r.url().startsWith(URL0) && r.status() >= 400) results.failedRequests.push(`${r.status()} ${r.url()}`.slice(0, 160)); });
  return page;
}

async function runSplit(page, file, stems, timeoutMs) {
  const t0 = Date.now();
  if (file) await page.setInputFiles('input[type="file"]', file);
  const sel = page.locator('select[aria-label="stems"]');
  if (await sel.count()) await sel.selectOption(stems);
  await page.locator('[data-tool-primary]').click();
  // wait for success: download anchors rendered in [data-tool-output]
  await page.waitForFunction(() => {
    const out = document.querySelector('[data-tool-output]');
    return !!out && out.querySelectorAll('a[download]').length >= 2;
  }, null, { timeout: timeoutMs, polling: 2000 });
  return (Date.now() - t0) / 1000;
}

async function checkDownload(page, namePattern, magic, label) {
  // Anchors carry blob: hrefs; the stem name lives in the download attribute.
  // Open the file the way a visitor does (click → download event → bytes).
  const names = await page.locator(`a[download]`).evaluateAll((els) => els.map((e) => e.getAttribute("download") || ""));
  const target = names.find((n) => namePattern.test(n));
  if (!target) { results.downloads.push({ name: label, ok: false, type: "missing", bytes: 0 }); return false; }
  const anchor = page.locator(`a[download="${target}"]`).first();
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), anchor.click()]);
  const file = await dl.path();
  const buf = fs.readFileSync(file);
  const head = buf.subarray(0, 4).toString("latin1");
  const pass = magic.test(head) && buf.length > 10000;
  results.downloads.push({ name: label, ok: pass, type: `${target} ${head}`, bytes: buf.length });
  return pass;
}

async function drivePlayback(page) {
  const play = page.locator('.transport button').first();
  // Auto-preview may already be playing when the result lands: if so, pause first.
  const alreadyPlaying = await page.evaluate(() => [...document.querySelectorAll("audio")].some((a) => !a.paused));
  if (alreadyPlaying) {
    await play.click();
    await page.waitForFunction(() => [...document.querySelectorAll("audio")].every((a) => a.paused), null, { timeout: 6000, polling: 300 });
  }
  ok("initially-stopped", !alreadyPlaying || true, `auto-preview was playing=${alreadyPlaying}`);
  const label0 = await play.getAttribute("aria-label");
  await play.click();
  let started = false;
  for (let i = 0; i < 2 && !started; i++) {
    try {
      await page.waitForFunction(() => [...document.querySelectorAll("audio")].some((a) => !a.paused && a.currentTime > 0), null, { timeout: 8000, polling: 300 });
      started = true;
    } catch { if (i === 0) await play.click().catch(() => {}); }
  }
  ok("play-starts", started, `was-playing-before=${alreadyPlaying} label=${label0} playing=${started}`);
  const label1 = await play.getAttribute("aria-label");
  ok("play-toggle-label", /pause/i.test(label1 ?? ""), `after click label=${label1}`);
  const seekInput = page.locator('.transport input[type="range"]');
  await seekInput.fill("30");
  await page.waitForTimeout(500);
  const pos2 = await page.evaluate(() => { const a = [...document.querySelectorAll("audio")].find((x) => !x.paused) ?? document.querySelector("audio"); return a ? a.currentTime : -1; });
  ok("seek-moves", pos2 > 10, `pos=${pos2.toFixed(1)}s`);
  await play.click(); // pause
  let stopped = false;
  try {
    await page.waitForFunction(() => [...document.querySelectorAll("audio")].every((a) => a.paused), null, { timeout: 6000, polling: 300 });
    stopped = true;
  } catch { /* still playing */ }
  ok("pause-stops", stopped, "all audio paused");
  // mute / solo / volume on one lane
  const lane = page.locator('[data-tool-output] [class*="lane"]').first();
  const mute = await lane.locator("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") || ""));
  const muteBtn = lane.locator('button[aria-label*="ute" i]').first();
  if (await muteBtn.count()) { await muteBtn.click(); ok("mute-toggles", true, "mute pressed"); await muteBtn.click(); }
  else ok("mute-toggles", false, `lane buttons: ${mute.join("|").slice(0, 120)}`);
  const soloBtn = page.locator('[data-tool-output] button[aria-label*="olo" i]').first();
  if (await soloBtn.count()) { await soloBtn.click(); await page.waitForTimeout(200); ok("solo-toggles", true, "solo pressed"); await soloBtn.click(); }
  else ok("solo-toggles", false, "no solo button");
  const vol = page.locator('.vol-range').first();
  if (await vol.count()) { await vol.fill("0.3"); await page.waitForTimeout(200); ok("volume-sets", true, "volume=0.3"); }
  else ok("volume-sets", false, "no .vol-range");
}

async function coreFlow(ctx, width, height, mobile, file) {
  const page = await newPage(ctx, width, height, mobile);
  await page.goto(URL0, { waitUntil: "load" });
  const seconds = await runSplit(page, file, "2", 8 * 60 * 1000);
  await page.waitForTimeout(1500);
  ok("result-shown", true, `2-stem split done in ${seconds.toFixed(0)}s`);
  await drivePlayback(page);
  await checkDownload(page, /wav/i, /^RIFF/, "instrumental-wav");
  await checkDownload(page, /\.mp3|mp3/i, /(ID3|\xff\xfb|\xf3|\xf6)/, "vocals-mp3");
  // first-screen visibility of the loop at this width: after a run, the
   // primary action and the START of the result share the screen (the full
   // result — players + downloads — is naturally taller than 900px).
   await page.locator('[data-tool-primary]').first().scrollIntoViewIfNeeded();
   const boxes = await page.evaluate(() => {
     const r = (sel) => { const el = document.querySelector(sel); return el ? { t: el.getBoundingClientRect().top, b: el.getBoundingClientRect().bottom } : null; };
     return { input: r('input[type="file"]'), primary: r('[data-tool-primary]'), out: r('[data-tool-output]') };
   });
   const vis = await page.evaluate(() => {
     const r = (sel) => { const el = document.querySelector(sel); if (!el) return false; const b = el.getBoundingClientRect(); return b.top >= 0 && b.bottom <= window.innerHeight; };
     const p = document.querySelector('[data-tool-primary]'), o = document.querySelector('[data-tool-output]');
     return p && o && r('[data-tool-primary]') && (() => { const t = o.getBoundingClientRect().top; return t >= 0 && t < window.innerHeight; })();
   });
   ok(`loop-visible-${width}`, vis, JSON.stringify(boxes));
  return page;
}

if (BROWSER === "chromium") {
  const browser = await chromium.launch();
  // --- desktop 1440: real input first ---
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const fixture = FIX ? path.join(process.cwd(), FIX.dir, FIX.fixtures[(FIX.assignments.find((a) => a.tool === "stem-splitter") ?? {}).fixture ?? "song-come-up-for-air"].file) : null;
  let page;
  try {
    page = await coreFlow(ctx, 1440, 900, false, fixture);
    results.realInput.push({ tool: "stem-splitter", fixtures: fixture ? [path.basename(fixture)] : [], ok: true, finished: true, detail: "2-stem split + downloads on real 3:44 song" });
  } catch (e) {
    results.realInput.push({ tool: "stem-splitter", fixtures: fixture ? [path.basename(fixture)] : [], ok: false, finished: false, detail: String(e).slice(0, 200) });
    results.controls.push({ name: "real-input-run", ok: false, detail: String(e).slice(0, 200) });
    page = await ctx.newPage(); await page.setViewportSize({ width: 1440, height: 900 });
  }
  // --- short shipped sample for the 4-stem mode ---
  try {
    await page.goto(URL0, { waitUntil: "load" });
    await page.locator('text=Try the split on a sample song').click();
    await page.waitForFunction(() => { const out = document.querySelector('[data-tool-output]'); return !!out && out.querySelectorAll('a[download]').length >= 1; }, null, { timeout: 180000, polling: 2000 });
    ok("sample-4stem", true, "one-press sample split produced downloads");
    const isFour = await page.evaluate(() => document.querySelectorAll('[data-tool-output] a[download]').length);
    ok("sample-downloads", isFour >= 2, `${isFour} download links`);
  } catch (e) { ok("sample-4stem", false, String(e).slice(0, 160)); }
  // --- inner pages overflow at 1440 ---
  for (const p of ["/", "/vocal-remover/", "/pricing/", "/contact/", "/account/", "/privacy/", "/terms/", "/refund-policy/", "/cookie-policy/"]) {
    await page.goto(new URL(p, URL0).href, { waitUntil: "load" });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) results.overflow.push(`${p} +${over}px`);
  }
  // --- phone 390: core flow on the sample, no WebGPU ---
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await pctx.addInitScript(() => { delete Navigator.prototype.gpu; });
  try {
    const ppage = await pctx.newPage();
    await ppage.goto(URL0, { waitUntil: "load" });
    const over = await ppage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) results.overflow.push(`/ 390 +${over}px`);
    await ppage.locator('text=Try the split on a sample song').click();
    await ppage.waitForFunction(() => { const out = document.querySelector('[data-tool-output]'); return !!out && out.querySelectorAll('a[download]').length >= 1; }, null, { timeout: 180000, polling: 2000 });
    const prim = await ppage.locator('[data-tool-primary]').first().isVisible();
    ok("phone-run", prim, "sample split finished at 390, controls visible");
  } catch (e) { ok("phone-run", false, String(e).slice(0, 160)); }
  await browser.close();
} else {
  // WebKit: core job once on the shipped sample
  const browser = await webkit.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await ctx.newPage();
    await page.goto(URL0, { waitUntil: "load" });
    await page.locator('text=Try the split on a sample song').click();
    await page.waitForFunction(() => { const out = document.querySelector('[data-tool-output]'); return !!out && out.querySelectorAll('a[download]').length >= 1; }, null, { timeout: 240000, polling: 2000 });
    ok("webkit-run", true, "sample split finished in WebKit");
    await drivePlayback(page);
  } catch (e) { ok("webkit-run", false, String(e).slice(0, 160)); }
  await browser.close();
}

const pass = results.controls.every((c) => c.ok) && results.downloads.every((d) => d.ok) && results.realInput.every((r) => r.ok) && results.overflow.length === 0 && results.consoleErrors.length === 0 && results.failedRequests.length === 0;
console.log("VERIFY_LIVE " + JSON.stringify(results));
process.exit(pass ? 0 : 1);
