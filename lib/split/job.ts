/**
 * Main-thread client for the split coordinator worker
 * (lib/split/split.worker.ts). The page hands over copies of the decoded
 * channels by transfer and receives progress, then per-lane peaks and the
 * finished WAV/MP3 bytes. Cancelling stops the coordinator (which stops its
 * inference workers) and, if that never acknowledges, hard-terminates it.
 */
export interface LaneResult {
  name: string;
  /** 96 per-bar peak values (max of both channels) for the waveform. */
  peaks: Float32Array;
  durationSec: number;
  wavBytes: ArrayBuffer;
  mp3Bytes: ArrayBuffer;
}

export interface DoneResult {
  lanes: LaneResult[];
  length: number;
  sampleRate: number;
  stems: "2" | "4";
}

export type JobUpdate =
  | {
      type: "progress";
      stage: "model" | "separating" | "finishing";
      frac: number;
      seg?: number;
      segs?: number;
      etaSec?: number | null;
      loadedBytes?: number;
      totalBytes?: number;
    }
  | { type: "done"; result: DoneResult }
  | { type: "cancelled" }
  | { type: "error"; key: string; message: string };

type CoordinatorIncoming =
  | { type: "progress"; stage: "model" | "separating" | "finishing"; frac: number; seg?: number; segs?: number; etaSec?: number | null; loadedBytes?: number; totalBytes?: number }
  | { type: "done"; lanes: Array<{ name: string; peaks: ArrayBuffer; durationSec: number; wav: ArrayBuffer; mp3: ArrayBuffer }>; length: number; sampleRate: number; stems: "2" | "4" }
  | { type: "cancelled" }
  | { type: "error"; key: string; message: string };

export class SplitJob {
  private worker: Worker | null = null;
  private hardTimer: ReturnType<typeof setTimeout> | null = null;

  onEvent: (u: JobUpdate) => void = () => {};

  get active(): boolean {
    return this.worker !== null;
  }

  /** Starts a split. `left`/`right` are copied so the page keeps its decode. */
  start(left: Float32Array, right: Float32Array, sampleRate: number, stems: "2" | "4"): void {
    this.release();
    const worker = new Worker(new URL("./split.worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<CoordinatorIncoming>) => {
      const m = e.data;
      if (m.type === "done") {
        this.release();
        this.onEvent({
          type: "done",
          result: {
            length: m.length,
            sampleRate: m.sampleRate,
            stems: m.stems,
            lanes: m.lanes.map((l) => ({
              name: l.name,
              peaks: new Float32Array(l.peaks),
              durationSec: l.durationSec,
              wavBytes: l.wav,
              mp3Bytes: l.mp3,
            })),
          },
        });
        return;
      }
      if (m.type === "cancelled") {
        this.release();
        this.onEvent({ type: "cancelled" });
        return;
      }
      if (m.type === "error") {
        this.release();
        this.onEvent({ type: "error", key: m.key, message: m.message });
        return;
      }
      this.onEvent(m);
    };
    worker.onerror = (e: ErrorEvent) => {
      this.release();
      this.onEvent({ type: "error", key: "failed", message: String(e.message ?? "the separation engine failed").slice(0, 300) });
    };
    const l = left.slice();
    const r = right.slice();
    worker.postMessage({ type: "start", leftBuf: l.buffer, rightBuf: r.buffer, sampleRate, stems }, [l.buffer, r.buffer]);
  }

  cancel(): void {
    if (!this.worker) return;
    this.worker.postMessage({ type: "cancel" });
    // If the coordinator never acknowledges (stuck mid-message), terminate —
    // and still tell the page, so nothing waits forever.
    this.hardTimer = setTimeout(() => this.stop(), 4000);
  }

  /** Stops whatever may be running without waiting for an acknowledgement. */
  stop(): void {
    const had = this.worker !== null;
    this.release();
    // A terminated job is a cancelled job as far as the page is concerned;
    // without this, a hard stop would leave the page's run promise pending.
    if (had) this.onEvent({ type: "cancelled" });
  }

  private release(): void {
    if (this.hardTimer) {
      clearTimeout(this.hardTimer);
      this.hardTimer = null;
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
