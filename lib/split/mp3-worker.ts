// Module worker: MP3 encoding for the result's download anchors.
// lamejs misbehaves inside the split worker (header-only files), but in a
// plain worker of its own it produces a valid stream, and the page thread
// stays free so playback starts immediately after a split.
import { encodeMp3 } from "./mp3";

type Request = { id: number; left: Float32Array; right: Float32Array; sampleRate: number };

const ctx = self as unknown as Worker;

ctx.onmessage = async (e: MessageEvent<Request>) => {
  const { id, left, right, sampleRate } = e.data;
  try {
    const blob = await encodeMp3([left, right], sampleRate, 192);
    const buf = await blob.arrayBuffer();
    ctx.postMessage({ id, buf }, [buf]);
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : "mp3 failed" });
  }
};
