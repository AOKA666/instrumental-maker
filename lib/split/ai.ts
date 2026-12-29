import { StopError, type ProgressInfo } from "./engine";

type Result = { names: string[]; channels: Float32Array[]; sampleRate: number };

export async function separateAI(
  left: Float32Array,
  right: Float32Array,
  stems: string,
  shouldStop: () => boolean,
  progress: (p: ProgressInfo) => void,
) {
  function run(cpu: boolean, singleThread: boolean) {
    return new Promise<Result>((resolve, reject) => {
      const worker = new Worker("/runtime/ht-e5e425/ai.js", { type: "module" });
      const timer = setInterval(() => {
        if (shouldStop()) {
          cleanup();
          reject(new StopError());
        }
      }, 150);
      function cleanup() {
        clearInterval(timer);
        worker.terminate();
      }
      worker.onerror = (e) => {
        cleanup();
        reject(new Error(e.message));
      };
      worker.onmessage = ({ data }) => {
        if (typeof data.frac === "number") {
          progress({ stage: "separating", frac: data.frac });
          return;
        }
        cleanup();
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.postMessage({ left, right, stems, cpu, singleThread });
    });
  }

  // Fallback ladder: WebGPU (threaded WASM helper) -> threaded CPU WASM -> single-thread CPU WASM.
  // Model chunks are persisted in Cache API so retries do not re-download 180 MB.
  const canThread = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated && typeof SharedArrayBuffer !== "undefined";
  const attempts: { cpu: boolean; singleThread: boolean }[] = [];
  if ("gpu" in navigator) attempts.push({ cpu: false, singleThread: false });
  if (canThread) attempts.push({ cpu: true, singleThread: false });
  attempts.push({ cpu: true, singleThread: true });

  let lastError: unknown = new Error("AI separation failed");
  for (const attempt of attempts) {
    if (shouldStop()) throw new StopError();
    try {
      return await run(attempt.cpu, attempt.singleThread);
    } catch (error) {
      if (error instanceof StopError || shouldStop()) throw error;
      lastError = error;
    }
  }
  throw lastError;
}
