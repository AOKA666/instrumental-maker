/**
 * Split coordinator worker: downloads and checksum-verifies the four Spleeter
 * U-Nets once (Cache API, byte-accurate progress), spreads the four U-Net
 * passes of every chunk across a pool of inference workers (one model per
 * worker on typical machines), assembles the stems, and encodes the WAV and
 * MP3 downloads — all off the page's main thread. Audio bytes arrive from
 * and go back to the page by transfer; nothing is ever sent to a server.
 */
import { encodeMp3 } from "./mp3";
import { encodeWav16 } from "./wav";
import {
  MODEL_BYTES,
  MODEL_FILES,
  NotAudioError,
  SR,
  StopError,
  instrumentalOf,
  separate,
} from "./model";

// Keep these two in sync with lib/split/model.ts (the two paths share one cache).
const MODEL_BASE = "/runtime/model/spleeter-v1";
const CACHE_NAME = "instrumental-maker-model-spleeter-v1";

type StartMsg = {
  type: "start";
  leftBuf: ArrayBuffer;
  rightBuf: ArrayBuffer;
  sampleRate: number;
  stems: "2" | "4";
};
type Incoming = StartMsg | { type: "cancel" };

const post = (msg: unknown, transfer?: Transferable[]) =>
  (self as unknown as { postMessage: (m: unknown, t?: Transferable[]) => void }).postMessage(msg, transfer ?? []);

let workers: Worker[] = [];
let stopping = false;
const pending = new Map<number, { resolve: (f: Float32Array) => void; reject: (e: Error) => void }>();
const encodePending = new Map<number, { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }>();
let runSeq = 0;
let encodeSeq = 0;

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function streamDownload(url: string, expected: number, onFrac: (f: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`model download failed (${res.status})`);
  if (!res.body) return res.arrayBuffer();
  const size = expected || Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    onFrac(size ? Math.min(1, got / size) : 0.5);
    if (stopping) {
      try {
        await reader.cancel();
      } catch {}
      throw new StopError();
    }
  }
  const all = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return all.buffer;
}

async function downloadModel(
  def: { file: string; sha256: string; bytes: number },
  onFrac: (f: number) => void,
): Promise<ArrayBuffer> {
  const url = `${MODEL_BASE}/${def.file}`;
  try {
    // A pinned copy from an earlier split is reused only while its checksum holds.
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) {
      const cached = await hit.arrayBuffer();
      if ((await sha256Hex(cached)) === def.sha256) {
        onFrac(1);
        return cached;
      }
      await cache.delete(url);
    }
    const bytes = await streamDownload(url, def.bytes, onFrac);
    if ((await sha256Hex(bytes)) !== def.sha256) throw new Error("the model download failed its checksum");
    try {
      await cache.put(url, new Response(new Uint8Array(bytes), { headers: { "content-type": "application/octet-stream" } }));
    } catch {}
    return bytes;
  } catch (err) {
    if (err instanceof StopError || String((err as Error)?.message).includes("checksum")) throw err;
    // Private mode or an environment without Cache API: plain fetch, still verified.
    const bytes = await streamDownload(url, def.bytes, onFrac);
    if ((await sha256Hex(bytes)) !== def.sha256) throw new Error("the model download failed its checksum");
    return bytes;
  }
}

function killWorkers(): void {
  for (const w of workers) {
    try {
      w.postMessage({ type: "abort" });
    } catch {}
    w.terminate();
  }
  workers = [];
  for (const p of pending.values()) p.reject(new Error("cancelled"));
  pending.clear();
  for (const p of encodePending.values()) p.reject(new Error("cancelled"));
  encodePending.clear();
}

function startPool(bytes: ArrayBuffer[]): Promise<void> {
  const hc = (self.navigator && (self.navigator as Navigator).hardwareConcurrency) || 2;
  const pool = Math.max(1, Math.min(4, hc));
  const groups: Array<Array<{ index: number; bytes: ArrayBuffer }>> = Array.from({ length: pool }, () => []);
  MODEL_FILES.forEach((def, mi) => groups[mi % pool].push({ index: mi, bytes: bytes[mi] }));
  return new Promise<void>((resolve, reject) => {
    let readyCount = 0;
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error("the separation engine took too long to start"));
    }, 180_000);
    const fail = (m: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(m));
    };
    for (let wi = 0; wi < pool; wi++) {
      const w = new Worker(new URL("./infer.worker.ts", import.meta.url), { type: "module" });
      workers.push(w);
      w.onmessage = (e: MessageEvent<any>) => {
        const m = e.data;
        if (m.type === "ready") {
          readyCount += 1;
          if (readyCount === pool && !settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        } else if (m.type === "est") {
          const p = pending.get(m.runId);
          pending.delete(m.runId);
          p?.resolve(new Float32Array(m.est));
        } else if (m.type === "encoded") {
          const p = encodePending.get(m.id);
          encodePending.delete(m.id);
          p?.resolve(m.bytes);
        } else if (m.type === "worker-error") {
          if (m.runId != null) {
            const p = pending.get(m.runId);
            pending.delete(m.runId);
            p?.reject(new Error(m.message));
          }
          if (m.encodeId != null) {
            const p = encodePending.get(m.encodeId);
            encodePending.delete(m.encodeId);
            p?.reject(new Error(m.message));
          }
        }
      };
      w.onerror = () => fail("the separation engine failed to start");
    }
    for (let wi = 0; wi < pool; wi++) {
      workers[wi].postMessage({ type: "init", models: groups[wi] }, groups[wi].map((g) => g.bytes));
    }
  });
}

function computePeaks(l: Float32Array, r: Float32Array): Float32Array {
  const BARS = 96;
  const peaks = new Float32Array(BARS);
  const per = Math.max(1, Math.floor(l.length / BARS));
  for (let b = 0; b < BARS; b++) {
    const start = b * per;
    const end = Math.min(l.length, start + per);
    let peak = 0;
    const stride = Math.max(1, Math.floor((end - start) / 256));
    for (let i = start; i < end; i += stride) {
      const a = Math.abs(l[i]) > Math.abs(r[i]) ? Math.abs(l[i]) : Math.abs(r[i]);
      if (a > peak) peak = a;
    }
    peaks[b] = peak;
  }
  return peaks;
}

async function run(job: StartMsg): Promise<void> {
  const { leftBuf, rightBuf, stems } = job;
  const left = new Float32Array(leftBuf);
  const right = new Float32Array(rightBuf);
  const totalBytes = MODEL_BYTES;
  let loaded = 0;
  try {
    post({ type: "progress", stage: "model", frac: 0.02, loadedBytes: 0, totalBytes });
    const bytes: ArrayBuffer[] = new Array(MODEL_FILES.length);
    for (let i = 0; i < MODEL_FILES.length; i++) {
      const def = MODEL_FILES[i];
      bytes[i] = await downloadModel(def, (f) => {
        const done = loaded + f * def.bytes;
        post({
          type: "progress",
          stage: "model",
          frac: 0.02 + 0.28 * (done / totalBytes),
          loadedBytes: Math.round(done),
          totalBytes,
        });
      });
      loaded += def.bytes;
      if (stopping) throw new StopError();
    }
    post({ type: "progress", stage: "model", frac: 0.31, loadedBytes: totalBytes, totalBytes });
    await startPool(bytes);
    if (stopping) throw new StopError();

    const result = await separate(left, right, {
      stems,
      est: (mag, bCount, mi) =>
        new Promise<Float32Array>((resolve, reject) => {
          const runId = ++runSeq;
          pending.set(runId, { resolve, reject });
          const copy = mag.slice();
          workers[mi % workers.length].postMessage(
            { type: "run", runId, modelIndex: mi, mag: copy.buffer, bCount },
            [copy.buffer],
          );
        }),
      onProgress: (p) => {
        post({
          type: "progress",
          stage: p.stage === "finishing" ? "finishing" : "separating",
          frac: p.stage === "finishing" ? 0.88 + 0.06 * p.frac : 0.31 + 0.55 * p.frac,
          seg: p.seg,
          segs: p.segs,
          etaSec: p.etaSec ?? null,
        });
      },
      shouldStop: () => stopping,
    });
    if (stopping) throw new StopError();

    const sr = result.sampleRate || SR;
    const names = stems === "2" ? ["instrumental", "vocals"] : ["vocals", "drums", "bass", "other"];
    const pairs: Array<{ name: string; l: Float32Array; r: Float32Array }> = names.map((name, i) => ({
      name,
      l: result.channels[2 * i],
      r: result.channels[2 * i + 1],
    }));
    if (stems === "4") {
      const [il, ir] = instrumentalOf(result);
      pairs.push({ name: "instrumental", l: il, r: ir });
    }

    // All MP3 lanes encode in parallel on the now-idle inference workers.
    const mp3Promises = pairs.map(({ l, r }, i) => {
      const id = ++encodeSeq;
      const p = new Promise<ArrayBuffer>((resolve, reject) => encodePending.set(id, { resolve, reject }));
      const lb = l.slice();
      const rb = r.slice();
      workers[i % workers.length].postMessage(
        { type: "encode", id, left: lb.buffer, right: rb.buffer, sampleRate: sr },
        [lb.buffer, rb.buffer],
      );
      return p;
    });

    const lanes: Array<{ name: string; peaks: ArrayBuffer; durationSec: number; wav: ArrayBuffer; mp3: ArrayBuffer }> = [];
    const durationSec = result.length / sr;
    for (let i = 0; i < pairs.length; i++) {
      const { name, l, r } = pairs[i];
      const wav = await (await encodeWav16([l, r], sr)).arrayBuffer();
      post({ type: "progress", stage: "finishing", frac: 0.88 + 0.06 * (i / pairs.length), seg: i + 1, segs: pairs.length, etaSec: null });
      const mp3 = await mp3Promises[i];
      if (stopping) throw new StopError();
      lanes.push({ name, peaks: computePeaks(l, r).buffer as ArrayBuffer, durationSec, wav, mp3 });
      post({ type: "progress", stage: "finishing", frac: 0.88 + 0.06 * ((i + 1) / pairs.length), seg: i + 1, segs: pairs.length, etaSec: null });
    }

    killWorkers();
    post({ type: "done", lanes, length: result.length, sampleRate: sr, stems }, lanes.flatMap((l) => [l.peaks, l.wav, l.mp3]));
  } catch (err) {
    killWorkers();
    if (stopping || err instanceof StopError) {
      post({ type: "cancelled" });
      (self as unknown as { close: () => void }).close();
    } else if (err instanceof NotAudioError) {
      post({ type: "error", key: "notAudio", message: String((err as Error).message).slice(0, 300) });
    } else {
      post({ type: "error", key: "failed", message: String((err as Error)?.message ?? err).slice(0, 300) });
    }
  }
}

self.onmessage = (e: MessageEvent<Incoming>) => {
  const m = e.data;
  if (m.type === "start") {
    stopping = false;
    void run(m);
  } else if (m.type === "cancel") {
    stopping = true;
  }
};
