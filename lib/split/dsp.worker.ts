/// The split job runs on its own thread: decode stays on the page (AudioContext
/// is a window API), the REPET+HPSS separation and the WAV encodes happen here.
/// A dedicated worker keeps the job off the page's main thread — on a busy or
/// backgrounded tab the main thread's task queue (and its clamped timers) is
/// exactly what crawled a main-thread run past the page's own watchdogs, so
/// the heavy stages must not depend on it.
///
/// The MP3 encodes run here too, one per lane, inside the finishing stage and
/// before the job is reported done: the page only ever shows a lane once its
/// MP3 blob has arrived, so every visible result carries a ready MP3 download.
/// (The old lamejs path returned header-only files in this worker; the wasm
/// encoder does not, and a lamejs fallback still completes here first.)
///
/// Protocol (one job per worker instance; the client terminates the worker
/// when the job ends or is stopped):
///   in:  { type: "run", id, stems, left, right }   (plane buffers, transferred)
///        { type: "stop", id }
///   out: { type: "progress", id, p }
///        { type: "wav", id, key, blob }
///        { type: "mp3", id, key, bytes }
///        { type: "channels", id, names, sampleRate, length, channels }
///        { type: "error", id, name, message }
import { separate, StopError } from "./engine";
import { encodeWav16 } from "./wav";
import { encodeMp3, MP3_KBPS } from "./mp3";

type RunMsg = {
  type: "run";
  id: number;
  stems: "2" | "4";
  left: ArrayBuffer;
  right: ArrayBuffer;
};
type InMsg = RunMsg | { type: "stop"; id: number };

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<InMsg>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

let stopped = false;

ctx.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === "stop") {
    stopped = true;
    return;
  }
  stopped = false;
  const { id, stems } = m;
  const left = new Float32Array(m.left);
  const right = new Float32Array(m.right);
  let lastPost = 0;

  separate(left, right, {
    stems,
    shouldStop: () => stopped,
    onProgress: (p) => {
      // Throttled: the page gets ~2 updates a second, not one per DSP chunk —
      // each message is main-thread work, and thousands of them were part of
      // the original crawl.
      const now = Date.now();
      if (now - lastPost < 400) return;
      lastPost = now;
      ctx.postMessage({ type: "progress", id, p });
    },
  })
    .then(async (result) => {
      const names = result.names;
      // The finishing stage keeps the page's progress bar and its stall
      // watchdog alive: these posts are the progress the page's touch() sees
      // after separation has finished.
      const postFinishing = (frac: number) => {
        ctx.postMessage({ type: "progress", id, p: { stage: "finishing", frac } });
      };
      // WAV per lane first: quick, and it lets the page hold real download
      // links. Both formats of every lane exist before the panels arrive.
      for (let l = 0; l < names.length; l++) {
        if (stopped) throw new StopError();
        const blob = encodeWav16(
          [result.channels[l * 2], result.channels[l * 2 + 1]],
          result.sampleRate,
        );
        ctx.postMessage({ type: "wav", id, key: names[l], blob });
        postFinishing((0.3 * (l + 1)) / names.length);
      }
      // MP3 per lane, right here, before the page is told the job is done: a
      // result panel only ever appears for a lane whose MP3 blob already
      // exists, so its MP3 download is offered the instant it is visible.
      for (let l = 0; l < names.length; l++) {
        if (stopped) throw new StopError();
        const bytes = await encodeMp3(
          [result.channels[l * 2], result.channels[l * 2 + 1]],
          result.sampleRate,
          MP3_KBPS,
        );
        ctx.postMessage(
          { type: "mp3", id, key: names[l], bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) },
        );
        postFinishing(0.3 + (0.6 * (l + 1)) / names.length);
      }
      // Hand the stems to the page last (transferred — zero copy, and the
      // worker is done with them).
      const buffers = result.channels.map((c) => c.buffer);
      ctx.postMessage(
        {
          type: "channels",
          id,
          names,
          sampleRate: result.sampleRate,
          length: result.length,
          channels: buffers,
        },
        buffers,
      );
      ctx.postMessage({ type: "done", id });
    })
    .catch((err: unknown) => {
      ctx.postMessage({
        type: "error",
        id,
        name: err instanceof Error ? err.name : "Error",
        message: err instanceof Error ? err.message : String(err),
      });
    });
};
