import {StopError, type ProgressInfo} from "./engine";

type Result = { names: string[]; channels: Float32Array[]; sampleRate: number };

export async function separateAI(left: Float32Array, right: Float32Array, stems: string,
  shouldStop: () => boolean, progress: (p: ProgressInfo) => void) {
  function run(cpu: boolean) {
    return new Promise<Result>((resolve, reject) => {
      const worker = new Worker("/runtime/ht-e5e425/ai.js", {type:"module"});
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
      worker.onerror = e => { cleanup(); reject(new Error(e.message)); };
      worker.onmessage = ({data}) => {
        if (typeof data.frac === "number") {
          progress({stage:"separating", frac:data.frac});
          return;
        }
        cleanup();
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.postMessage({left,right,stems,cpu});
    });
  }
  try { return await run(false); }
  catch (error) {
    if (error instanceof StopError || shouldStop() || !("gpu" in navigator)) throw error;
    return run(true);
  }
}
