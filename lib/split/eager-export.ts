// Eager export of a split result: every lane gets its 16-bit PCM WAV and its
// MP3 encoded the moment the split finishes, each becoming a blob: URL that a
// real <a download> sits on. Nothing is built inside a click handler, so the
// result panel always offers a ready anchor per format.
//
// MP3 runs on a dedicated module worker (@breezystack/lamejs) so the encode of
// a full song never blocks the page thread: playback and scrubbing stay live
// while the MP3 anchors fill in.
import { encodeWav16 } from "./wav";

export type LaneAudio = { key: string; left: Float32Array; right: Float32Array };

type Mp3Request = { id: number; left: Float32Array; right: Float32Array; sampleRate: number };
type Mp3Reply = { id: number; buf?: ArrayBuffer; error?: string };

// One worker for the page's lifetime; the first MP3 encode pays the lamejs
// download and nothing pays it twice.
let mp3Worker: Worker | null = null;
let mp3InitFailed = false;
const mp3Pending = new Map<number, { res: (b: Blob) => void; rej: (e: unknown) => void }>();
let mp3Seq = 0;

function worker(): Worker | null {
  if (mp3Worker || mp3InitFailed) return mp3Worker;
  try {
    mp3Worker = new Worker(new URL("./mp3-worker.ts", import.meta.url), { type: "module" });
    mp3Worker.onmessage = (e: MessageEvent<Mp3Reply>) => {
      const p = mp3Pending.get(e.data.id);
      if (!p) return;
      mp3Pending.delete(e.data.id);
      // WebKit can deliver the worker's ArrayBuffer already detached; copy the
      // bytes out now so the Blob is built from memory this thread owns.
      const bytes = e.data.buf ? new Uint8Array(e.data.buf.slice(0)) : null;
      if (bytes && bytes.length > 0) p.res(new Blob([bytes], { type: "audio/mpeg" }));
      else p.rej(new Error(e.data.error ?? "mp3 failed"));
    };
    mp3Worker.onerror = (e) => {
      // The module worker could not load (an old browser, a blocked script):
      // stop handing jobs to it so a dead worker costs one timeout, not many.
      mp3InitFailed = true;
      for (const p of mp3Pending.values()) p.rej(new Error(e.message || "mp3 worker failed"));
      mp3Pending.clear();
      mp3Worker?.terminate();
      mp3Worker = null;
    };
  } catch {
    mp3InitFailed = true;
    mp3Worker = null;
  }
  return mp3Worker;
}

export async function encodeMp3InWorker(left: Float32Array, right: Float32Array, sampleRate: number): Promise<Blob> {
  // The first MP3 used to load and boot its encoder worker while the split was
  // still finishing, so it could be ready only after a visitor had already
  // looked for it. Start it the moment the first lane asks, so every lane's
  // MP3 lands in the same batch.
  return new Promise<Blob>((res, rej) => {
    const w = worker();
    if (!w) {
      rej(new Error("mp3 worker unavailable"));
      return;
    }
    const id = ++mp3Seq;
    mp3Pending.set(id, { res, rej });
    const msg: Mp3Request = { id, left, right, sampleRate };
    w.postMessage(msg);
  });
}

export type LaneExports = {
  wav: { blob: Blob; url: string };
  mp3: { blob: Blob; url: string };
};

/**
 * Encode one lane's WAV (always) and MP3 (best effort) and hand back ready
 * blob URLs. onStep reports 0..1 so the panel can show which format is ready.
 */
export async function exportLane(
  lane: LaneAudio,
  sampleRate: number,
  onStep?: (what: "wav" | "mp3", done: boolean) => void,
): Promise<LaneExports> {
  const wav = new Blob([encodeWav16([lane.left, lane.right], sampleRate)], { type: "audio/wav" });
  onStep?.("wav", true);
  const mp3 = await encodeMp3InWorker(lane.left, lane.right, sampleRate);
  onStep?.("mp3", true);
  return {
    wav: { blob: wav, url: URL.createObjectURL(wav) },
    mp3: { blob: mp3, url: URL.createObjectURL(mp3) },
  };
}
