/// Client side of the split worker (see dsp.worker.ts for the protocol).
/// One worker per job: create, run, terminate — a stopped job frees its thread
/// immediately and the next split starts fresh. Creation failures (no Worker
/// support) return null and the caller falls back to the in-page engine.
///
/// done resolves on the job's final "done" message — after the WAV blobs, the
/// MP3 bytes of every lane and the transferred stems have all arrived, so a
/// caller that renders the result on done renders every lane with its MP3
/// ready. The worker's finishing-stage progress posts keep the page's bar and
/// watchdog alive through both encode rounds.
import { StopError, type ProgressInfo, type SeparatedStems } from "./engine";

export type SplitJobResult = SeparatedStems & {
  wavs: Map<string, Blob>;
  mp3s: Map<string, Blob>;
};

export type SplitJobHandle = {
  done: Promise<SplitJobResult>;
  stop: () => void;
  /** Register a listener for each worker message, so a caller's watchdog can
   *  count work that reports progress only per lane (e.g. the MP3 encode). */
  onMessage: (fn: () => void) => void;
};

export function createSplitWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  // One self-contained classic script from the build (scripts/build-worker.mjs
  // -> dist/runtime/split.worker.js): a single same-origin request with no
  // import graph. Turbopack's worker factory (bootstrap chunk + #params +
  // a multi-file module import graph) failed to boot on the deployed Workers
  // while the identical build ran fine from a plain static server.
  try {
    return new Worker("/runtime/split.worker.js");
  } catch {
    return null;
  }
}

export type OutMsg =
  | { type: "progress"; id: number; p: ProgressInfo }
  | { type: "wav"; id: number; key: string; blob: Blob }
  | { type: "mp3"; id: number; key: string; bytes: ArrayBuffer }
  | {
      type: "channels";
      id: number;
      names: string[];
      sampleRate: number;
      length: number;
      channels: ArrayBuffer[];
    }
  | { type: "done"; id: number }
  | { type: "error"; id: number; name: string; message: string };

export function runSplitJob(
  worker: Worker,
  left: Float32Array,
  right: Float32Array,
  stems: "2" | "4",
  events: {
    onProgress?: (p: ProgressInfo) => void;
  },
): SplitJobHandle {
  const id = ++jobSeq;
  const wavs = new Map<string, Blob>();
  const mp3s = new Map<string, Blob>();
  let jobResult: SplitJobResult | null = null;
  let settled = false;
  let resolveDone: (r: SplitJobResult) => void = () => {};
  let rejectDone: (e: unknown) => void = () => {};
  const done = new Promise<SplitJobResult>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  const settle = (fn: () => void) => {
    if (settled) return;
    settled = true;
    cleanup();
    fn();
  };

  /** A message for this job that is not its "done" yet (worker keepalive). */
  let onAny: (() => void) | null = null;
  const onMessage = (ev: MessageEvent<OutMsg>) => {
    const m = ev.data;
    if (!m || m.id !== id) return;
    if (m.type === "progress") {
      events.onProgress?.(m.p);
    } else if (m.type === "wav") {
      wavs.set(m.key, m.blob);
    } else if (m.type === "mp3") {
      // Copy the bytes into a Blob this thread owns right away: some browsers
      // deliver a postMessage'd typed array as a view over moved memory.
      const bytes = m.bytes instanceof ArrayBuffer ? m.bytes : new Uint8Array(m.bytes).buffer;
      mp3s.set(m.key, new Blob([bytes], { type: "audio/mpeg" }));
    } else if (m.type === "channels") {
      // Stash the stems; done resolves only on "done", so the MP3 blobs posted
      // after this message are never lost to a removed listener or to the
      // caller terminating the worker as soon as the promise resolves.
      jobResult = {
        names: m.names,
        channels: m.channels.map((b) => new Float32Array(b)),
        sampleRate: m.sampleRate,
        length: m.length,
        wavs,
        mp3s,
      };
    } else if (m.type === "done") {
      settle(() => {
        if (jobResult) resolveDone(jobResult);
        else rejectDone(new Error("split-worker-done-without-result"));
      });
    } else if (m.type === "error") {
      settle(() =>
        rejectDone(m.name === "StopError" ? new StopError() : new Error(m.message)),
      );
    }
  };
  const onError = (ev: ErrorEvent) =>
    settle(() => rejectDone(new Error(ev.message || "split-worker-failed")));

  const cleanup = () => {
    worker.removeEventListener("message", onMessage);
    worker.removeEventListener("error", onError);
  };
  worker.addEventListener("message", onMessage);
  worker.addEventListener("error", onError);
  worker.addEventListener("message", () => onAny?.());

  // Transfer the plane buffers: zero copy, and the page no longer needs them
  // (the lanes come back from the worker).
  worker.postMessage(
    { type: "run", id, stems, left: left.buffer, right: right.buffer },
    [left.buffer, right.buffer],
  );

  return {
    done,
    /** Called on every worker message of this job (keeps long encodes alive). */
    onMessage: (fn: () => void) => {
      onAny = fn;
    },
    stop: () => {
      settle(() => rejectDone(new StopError()));
      try {
        worker.postMessage({ type: "stop", id });
      } catch {
        /* terminating anyway */
      }
      try {
        worker.terminate();
      } catch {
        /* already gone */
      }
    },
  };
}

let jobSeq = 0;
