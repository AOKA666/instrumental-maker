/**
 * Inference worker for the on-device split: holds one or more Spleeter U-Net
 * sessions (one per assigned model index) and runs packed magnitude chunks
 * for the coordinator worker. While idle after separation it also encodes
 * MP3 lanes. Nothing here touches the network — model bytes arrive from the
 * coordinator and audio bytes arrive from and go back to the page: the
 * visitor's audio never leaves their device.
 */
import { encodeMp3 } from "./mp3";
import { loadOrtRuntime, runUnet } from "./model";

type InitMsg = { type: "init"; models: Array<{ index: number; bytes: ArrayBuffer }> };
type RunMsg = { type: "run"; runId: number; modelIndex: number; mag: ArrayBuffer; bCount: number };
type EncodeMsg = { type: "encode"; id: number; left: ArrayBuffer; right: ArrayBuffer; sampleRate: number };
type AbortMsg = { type: "abort" };
type Incoming = InitMsg | RunMsg | EncodeMsg | AbortMsg;

let ort: any = null;
const sessions = new Map<number, any>();
let busy = false;
let lastSeen = Date.now();

const post = (msg: unknown, transfer?: Transferable[]) => (self as unknown as { postMessage: (m: unknown, t?: Transferable[]) => void }).postMessage(msg, transfer ?? []);

async function ensureSession(modelIndex: number, bytes: ArrayBuffer): Promise<void> {
  if (sessions.has(modelIndex)) return;
  const created = ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("the separation model took too long to initialise")), 120_000),
  );
  sessions.set(modelIndex, await Promise.race([created, timeout]));
}

self.onmessage = async (e: MessageEvent<Incoming>) => {
  lastSeen = Date.now();
  const m = e.data;
  try {
    if (m.type === "init") {
      ort = await loadOrtRuntime();
      for (const def of m.models) await ensureSession(def.index, def.bytes);
      post({ type: "ready" });
    } else if (m.type === "run") {
      busy = true;
      const est = await runUnet(ort, sessions.get(m.modelIndex), new Float32Array(m.mag), m.bCount);
      busy = false;
      post({ type: "est", runId: m.runId, modelIndex: m.modelIndex, est: est.buffer }, [est.buffer]);
    } else if (m.type === "encode") {
      busy = true;
      const blob = await encodeMp3([new Float32Array(m.left), new Float32Array(m.right)], m.sampleRate, 192);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      busy = false;
      post({ type: "encoded", id: m.id, bytes: bytes.buffer }, [bytes.buffer]);
    } else if (m.type === "abort") {
      (self as unknown as { close: () => void }).close();
    }
  } catch (err) {
    busy = false;
    post({
      type: "worker-error",
      runId: (m as RunMsg).runId,
      encodeId: (m as EncodeMsg).id,
      message: String((err as Error)?.message ?? err).slice(0, 300),
    });
  }
};

// A worker that has heard nothing for a minute and is not mid-run releases
// itself; this covers a coordinator that died without cleaning up.
setInterval(() => {
  if (!busy && Date.now() - lastSeen > 60_000) (self as unknown as { close: () => void }).close();
}, 15_000);
