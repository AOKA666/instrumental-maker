import { StopError, type ProgressInfo } from "./engine";

export type AiQuality = "fast" | "hd";
export type AiPreview = { names: string[]; channels: Float32Array[]; sampleRate: number; duration: number };
type Result = { names: string[]; channels: Float32Array[]; sampleRate: number };
/** Progress with model-download detail: the byte counters arrive only while
 * the model itself is loading; separating ticks carry neither. */
export type AiProgress = ProgressInfo & { modelLoadedBytes?: number; modelTotalBytes?: number };
/** Heartbeat from the model download, including the background prewarm's. */
export type AiModelTick = { frac: number; loadedBytes?: number; totalBytes?: number };

// v4: the worker now reports model-download byte progress (ai.worker.js).
const WORKER_URL = "/runtime/ht-e5e425/ai.js?v=4";

// Persistent warm worker: keeps the compiled ONNX InferenceSession alive across
// consecutive splits so 2nd+ songs skip model download and session compilation.
let sharedWorker: Worker | null = null;
let busy = false;
let seq = 0;

function getWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(WORKER_URL, { type: "module" });
  }
  return sharedWorker;
}

export function disposeAIWorker(): void {
  if (sharedWorker) {
    try {
      sharedWorker.terminate();
    } catch {
      /* ignore */
    }
    sharedWorker = null;
  }
  busy = false;
}

/** Quietly prefetch model chunks and warm the ONNX session before the user clicks Split. */
export function prewarmAI(stems: "2" | "4", quality: AiQuality = "fast"): void {
  if (typeof Worker === "undefined" || busy) return;
  try {
    const worker = getWorker();
    worker.postMessage({ type: "prewarm", id: ++seq, stems, quality });
  } catch {
    /* ignore */
  }
}

export async function separateAI(
  left: Float32Array,
  right: Float32Array,
  stems: string,
  shouldStop: () => boolean,
  progress: (p: AiProgress) => void,
  opts?: {
    quality?: AiQuality;
    onPreview?: (preview: AiPreview) => void;
    onModelTick?: (tick: AiModelTick) => void;
  },
): Promise<Result> {
  const quality: AiQuality = opts?.quality ?? "fast";
  const onPreview = opts?.onPreview;
  const onModelTick = opts?.onModelTick;

  function runAttempt(cpu: boolean, singleThread: boolean, forceHT: boolean) {
    return new Promise<Result>((resolve, reject) => {
      const id = ++seq;
      busy = true;
      const worker = getWorker();
      let settled = false;

      const finish = (terminate: boolean, cb: () => void) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        worker.removeEventListener("messageerror", onMessageError);
        busy = false;
        if (terminate) disposeAIWorker();
        cb();
      };

      const timer = setInterval(() => {
        if (shouldStop()) {
          finish(true, () => reject(new StopError()));
        }
      }, 120);

      const onError = (e: ErrorEvent) => {
        finish(true, () => reject(new Error(e.message || "AI worker error")));
      };
      const onMessageError = () => {
        finish(true, () => reject(new Error("AI worker message error")));
      };
      const onMessage = ({ data }: MessageEvent) => {
        if (!data || data.id !== id) return;
        if (data.type === "progress") {
          if (data.stage === "model" && data.id !== id) {
            // A background prewarm is downloading the model while this run
            // waits on the shared session: not this run's bar, but proof the
            // load is alive, so pass it on as a heartbeat.
            onModelTick?.({
              frac: typeof data.frac === "number" ? data.frac : 0,
              loadedBytes: typeof data.loadedBytes === "number" ? data.loadedBytes : undefined,
              totalBytes: typeof data.totalBytes === "number" ? data.totalBytes : undefined,
            });
            return;
          }
          progress({
            stage: "separating",
            frac: data.frac,
            etaSec: typeof data.etaSec === "number" && data.etaSec > 0 ? data.etaSec : undefined,
            modelLoadedBytes: typeof data.loadedBytes === "number" ? data.loadedBytes : undefined,
            modelTotalBytes: typeof data.totalBytes === "number" ? data.totalBytes : undefined,
          });
          return;
        }
        if (data.type === "preview") {
          onPreview?.({
            names: data.names,
            channels: data.channels,
            sampleRate: data.sampleRate,
            duration: data.duration,
          });
          return;
        }
        if (data.type === "error") {
          finish(true, () => reject(new Error(data.error || "AI separation failed")));
          return;
        }
        if (data.type === "result") {
          // Keep the warm worker alive for instant subsequent splits!
          finish(false, () =>
            resolve({
              names: data.names,
              channels: data.channels,
              sampleRate: data.sampleRate,
            }),
          );
        }
      };

      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.addEventListener("messageerror", onMessageError);
      worker.postMessage({ type: "run", id, left, right, stems, quality, cpu, singleThread, forceHT });
    });
  }

  const canThread =
    typeof crossOriginIsolated !== "undefined" && crossOriginIsolated && typeof SharedArrayBuffer !== "undefined";
  const hasGpu = typeof navigator !== "undefined" && "gpu" in navigator;

  // Fallback ladder:
  // 1. Selected model (2-stem Fast Spleeter 19.7 MB / HD MDX-Net 59 MB / 4-stem HTDemucs 180 MB) on WebGPU
  // 2. Same model on threaded CPU WASM
  // 3. Same model on single-thread CPU WASM
  // 4. For 2-stem, fallback to HTDemucs FP32 CPU WASM if primary model fails
  const attempts: { cpu: boolean; singleThread: boolean; forceHT: boolean }[] = [];
  if (hasGpu) attempts.push({ cpu: false, singleThread: false, forceHT: false });
  if (canThread) attempts.push({ cpu: true, singleThread: false, forceHT: false });
  attempts.push({ cpu: true, singleThread: true, forceHT: false });
  if (stems === "2") attempts.push({ cpu: true, singleThread: !canThread, forceHT: true });

  let lastError: unknown = new Error("AI separation failed");
  for (const attempt of attempts) {
    if (shouldStop()) throw new StopError();
    try {
      return await runAttempt(attempt.cpu, attempt.singleThread, attempt.forceHT);
    } catch (error) {
      if (error instanceof StopError || shouldStop()) throw error;
      lastError = error;
    }
  }
  throw lastError;
}
