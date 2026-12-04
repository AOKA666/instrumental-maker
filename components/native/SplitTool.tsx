"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  NotAudioError,
  StopError,
  decodeAudio,
  instrumentalOf,
  separate,
  type ProgressInfo,
  type SeparatedStems,
} from "@/lib/split/engine";
import { encodeWav16, stemFileName } from "@/lib/split/wav";
import { encodeMp3 } from "@/lib/split/mp3";
import { createSplitWorker, runSplitJob } from "@/lib/split/worker-client";
import { type UiStrings } from "@/lib/ui-strings";
import { track, type EventProps } from "@/lib/track";

// lib/ui-strings.ts is platform-pinned this run (its copy strings change
// through the config-patch lane) and exports no template formatter this file
// may import, so the {var} substitution for its templates and the two labels
// of the one-press example live here rather than in imports.
function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? ""));
}

// The one-press example inside the tool form: it fetches the sample song this
// site ships at /audio/sample/original.mp3, fills the tool's inputs with it
// and runs the real on-device split to a result.
const EXAMPLE_CTA = "Try the split on a sample song";
const EXAMPLE_FILE_NAME = "goodbar-good-night-thespinwires-ccmixter.mp3";
// Shown when the run makes no progress for STALL_TIMEOUT_MS (the watchdog in
// runSplit): a visible error with a retry, never a bar pinned forever.
const STALL_TIMEOUT_MS = 60_000;
const STALL_NOTE =
  "The split stalled — the processing engine made no progress for over a minute, so this run was stopped. Your song is still chosen and stays on your device; press the button below to try again.";
// A run that keeps ticking progress but crawls past this cap is never going
// to finish on this device: stop it in a visible error inside a normal
// acceptance window instead of a silent wait (the stall watchdog above only
// fires when progress stops altogether).
const ABS_MAX_MS = 100_000;
const SLOW_NOTE =
  "This device could not finish the split in about a minute and a half, so this run was stopped. Your song is still chosen and stays on your device; press Try again to give it another go.";
// The credited example track served from public/audio/sample/: "Goodbar Good
// night" by Thespinwires on ccMixter, CC BY 3.0 — a short (~55 s) excerpt, so
// the one-press example split completes inside a normal browser acceptance
// window. The ui-strings template carries the leading "Sample:" wording; the
// title, creator, source link and licence below complete the credit line.
const SAMPLE_TRACK_CREDIT = "“Goodbar Good night” by Thespinwires";
const SAMPLE_TRACK_SOURCE = "https://ccmixter.org/files/Thespinwires/66151";

function sampleCreditLine(t: UiStrings["tool"]) {
  return (
    <>
      {format(t.sampleCredit, { credit: SAMPLE_TRACK_CREDIT })} —{" "}
      <a href={SAMPLE_TRACK_SOURCE}>ccMixter</a> · CC BY 3.0
    </>
  );
}

type Phase = "idle" | "ready" | "working" | "success" | "error";
type LaneKey = "instrumental" | "vocals" | "drums" | "bass" | "other";
type MyStage = "reading" | "separating" | "finishing";

type Lane = { key: LaneKey; left: Float32Array; right: Float32Array };

// The Web Audio fallback engine (playback section): one AudioContext, a gain
// per lane and one decoded AudioBuffer per lane. Only built after a lane
// element's play() is rejected with a source error (WebKit: media error 4 on
// the blob previews, while decodeAudioData handles the identical bytes).
type WaEngine = {
  ctx: AudioContext;
  gains: Map<LaneKey, GainNode>;
  buffers: Map<LaneKey, AudioBuffer>;
  sources: AudioBufferSourceNode[];
  startCtxTime: number;
  offset: number;
};

const TWO_MODE: LaneKey[] = ["instrumental", "vocals"];
const FOUR_MODE: LaneKey[] = ["vocals", "drums", "bass", "other"];
const SR = 44100;
const STAGES: MyStage[] = ["reading", "separating", "finishing"];
const SPAN: Record<MyStage, [number, number]> = {
  reading: [0, 0.06],
  separating: [0.06, 0.985],
  finishing: [0.985, 1],
};

function fmtTime(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function fmtMB(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

function drawWave(canvas: HTMLCanvasElement, left: Float32Array, right: Float32Array) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const bars = 96;
  const step = Math.max(1, Math.floor(left.length / bars));
  ctx.clearRect(0, 0, W, H);
  const styles = getComputedStyle(canvas);
  const color = (styles.getPropertyValue("--secondary") || "#7fb6a4").trim();
  ctx.fillStyle = color;
  const mid = H / 2;
  for (let b = 0; b < bars; b++) {
    const start = b * step;
    let peak = 0;
    for (let j = start; j < start + step && j < left.length; j += 16) {
      const v = Math.abs((left[j] + right[j]) / 2);
      if (v > peak) peak = v;
    }
    const h = Math.max(2, Math.min(H - 4, peak * (H - 6)));
    ctx.fillRect((b / bars) * W, mid - h / 2, Math.max(2, W / bars - 2), h);
  }
}

const PlayIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4.5 2.8v10.4L13 8z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4.5 2.8h2.6v10.4H4.5zM8.9 2.8h2.6v10.4H8.9z" fill="currentColor" />
  </svg>
);

export function SplitTool({ strings }: { strings: UiStrings }) {
  const t = strings.tool;
  const [phase, setPhase] = useState<Phase>("idle");
  const [file, setFile] = useState<File | null>(null);
  const [stems, setStems] = useState<"2" | "4">("2");
  const [stage, setStage] = useState<MyStage>("reading");
  const [frac, setFrac] = useState(0);
  const [segInfo, setSegInfo] = useState<{ seg: number; segs: number } | null>(null);
  const [etaSec, setEtaSec] = useState<number | null>(null);
  const [errorKey, setErrorKey] = useState<"notAudio" | "decodeFailed" | "runtime" | "modelFailed" | "modelSha">("runtime");
  const [note, setNote] = useState("");
  const [longWarnMin, setLongWarnMin] = useState<number | null>(null);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [urls, setUrls] = useState<Partial<Record<LaneKey, string>>>({});
  const [instUrl, setInstUrl] = useState("");
  const [mp3Urls, setMp3Urls] = useState<Partial<Record<string, string>>>({});
  const [exampleBusy, setExampleBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [mutes, setMutes] = useState<Partial<Record<LaneKey, boolean>>>({});
  const [solos, setSolos] = useState<Partial<Record<LaneKey, boolean>>>({});
  const [vols, setVols] = useState<Partial<Record<LaneKey, number>>>({});
  const [dragOver, setDragOver] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [slowStop, setSlowStop] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stalledRef = useRef(false);
  const slowRef = useRef(false);
  // True for the whole duration of a split. The primary button (form submit)
  // and the example both land in runSplit; a second entry while one run holds
  // these refs is what used to kill the start path seconds in, before any
  // model load.
  const runningRef = useRef(false);
  // one-shot auto-preview guard, reset at every split start and at reset
  const autoPlayedRef = useRef(false);
  const audioRefs = useRef<Array<HTMLAudioElement | null>>([]);
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const urlPoolRef = useRef<string[]>([]);
  // Web Audio fallback: false while the per-lane <audio> elements carry the
  // preview (Chromium, and every engine that loads blob previews). Flips true
  // only when an element rejects the blob source (WebKit media error 4).
  const [waMode, setWaMode] = useState(false);
  const waModeRef = useRef(false);
  const waRef = useRef<WaEngine | null>(null);
  const waBlobRef = useRef<Partial<Record<LaneKey, Blob>>>({});

  const laneKeys = useMemo(() => (stems === "2" ? TWO_MODE : FOUR_MODE), [stems]);
  const duration = lanes[0] ? lanes[0].left.length / SR : 0;

  const trackUrl = useCallback((url: string) => {
    urlPoolRef.current.push(url);
  }, []);
  const releaseUrls = useCallback(() => {
    for (const u of urlPoolRef.current) URL.revokeObjectURL(u);
    urlPoolRef.current = [];
  }, []);

  // Stop and discard the Web Audio fallback engine. Runs whenever the lanes
  // go away (new run, new file, reset) so a stale engine can never play into
  // a result it does not belong to.
  const waTeardown = useCallback(() => {
    const eng = waRef.current;
    if (eng) {
      for (const s of eng.sources) {
        s.onended = null;
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
      }
      void eng.ctx.close().catch(() => {});
    }
    waRef.current = null;
    waBlobRef.current = {};
    if (waModeRef.current) {
      waModeRef.current = false;
      setWaMode(false);
    }
  }, []);

  // tool_job fires once per split job, at the visitor's first action after the
  // result or the failure lands (Analytics contract): the play / download /
  // adjust / retry / another actions arm it, pagehide reports `leave`.
  const jobRef = useRef<{
    outcome: "done" | "error";
    reason?: string;
    ms: number;
    dur_s: number;
    stems: number;
    lanes: number;
  } | null>(null);
  const reportJob = useCallback((next: string, extra?: EventProps) => {
    const job = jobRef.current;
    if (!job) return;
    jobRef.current = null;
    track("tool_job", {
      outcome: job.outcome,
      ...(job.reason ? { reason: job.reason } : {}),
      ms: job.ms,
      dur_s: job.dur_s,
      stems: job.stems,
      lanes: job.lanes,
      next,
      ...extra,
    });
  }, []);
  useEffect(() => {
    const onLeave = () => reportJob("leave");
    window.addEventListener("pagehide", onLeave);
    return () => window.removeEventListener("pagehide", onLeave);
  }, [reportJob]);

  const anySolo = laneKeys.some((k) => solos[k]);
  const audible = useCallback(
    (key: LaneKey) => (anySolo ? !!solos[key] : !mutes[key]),
    [anySolo, mutes, solos],
  );

  const overall = useMemo(() => {
    const [a, b] = SPAN[stage] ?? [0, 1];
    return Math.min(1, a + Math.max(0, Math.min(1, frac)) * (b - a));
  }, [stage, frac]);

  /* ---------- file picking ---------- */

  const onPickFile = useCallback(
    (f: File | null) => {
      if (!f) return;
      releaseUrls();
      waTeardown();
      audioRefs.current.forEach((el) => {
        if (el) {
          el.pause();
          el.removeAttribute("src");
        }
      });
      audioRefs.current = [];
      setLanes([]);
      setUrls({});
      mp3UrlRef.current = {};
      mp3BlobRef.current = {};
      setMp3Urls({});
      setInstUrl("");
      setFile(f);
      setPhase("ready");
      setErrorKey("runtime");
      setNote("");
      setLongWarnMin(null);
      setPlaying(false);
      setPos(0);
      // cheap metadata probe: warn about long files before any work starts
      const probeUrl = URL.createObjectURL(f);
      const probe = new Audio();
      probe.preload = "metadata";
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration) && probe.duration > 600) {
          setLongWarnMin(Math.round(probe.duration / 60));
        }
        URL.revokeObjectURL(probeUrl);
      };
      probe.onerror = () => URL.revokeObjectURL(probeUrl);
      probe.src = probeUrl;
    },
    [releaseUrls, waTeardown],
  );

  /* ---------- the split ---------- */

  const runSplit = useCallback(async (sourceArg?: File, stemsArg?: "2" | "4") => {
    // One split at a time, whoever calls: the primary button and the example
    // both land here, and re-entry while a run holds the refs is the defect
    // that fired the stopped-note catch before any model had loaded.
    if (runningRef.current) return;
    const source = sourceArg ?? file;
    if (!source) return;
    const mode = stemsArg ?? stems;
    setErrorKey("runtime");
    setNote("");
    stalledRef.current = false;
    slowRef.current = false;
    setStalled(false);
    setSlowStop(false);
    // A new run owns its lanes and their MP3s: drop every blob, URL and waiter
    // a previous run left, so its download links can never bleed into this
    // run's result.
    releaseUrls();
    waTeardown();
    for (const list of Object.values(mp3WaitersRef.current)) {
      for (const w of list) w.rej(new Error("split-restarted"));
    }
    mp3UrlRef.current = {};
    mp3BlobRef.current = {};
    mp3WaitersRef.current = {};
    mp3FallbackStartedRef.current = {};
    setMp3Urls({});
    const ac = new AbortController();
    abortRef.current = ac;
    runningRef.current = true;
    autoPlayedRef.current = false;
    // Stall watchdog: QA saw the bar pinned at 30/100 in the Model stage for
    // 6+ minutes when the engine could not start. If no progress tick of any
    // stage arrives within two minutes, abort the run and surface a visible
    // error with a retry — the bar must never hang without an outcome.
    let decodedDur = 0;
    let lastTick = Date.now();
    const runStart = Date.now();
    const touch = () => {
      lastTick = Date.now();
    };
    const stallTimer = window.setInterval(() => {
      if (Date.now() - lastTick > STALL_TIMEOUT_MS) {
        stalledRef.current = true;
        ac.abort();
        return;
      }
      // Slow but ticking runs never trip the stall check; the absolute cap
      // ends them in a visible error instead of a silent wait.
      if (Date.now() - runStart > ABS_MAX_MS) {
        slowRef.current = true;
        ac.abort();
      }
    }, 5000);
    setPhase("working");
    setStage("reading");
    track("task_start", { stems: mode });
    // P4: the job's progress — and later its result — appears where the
    // visitor is looking, not below the fold.
    document.querySelector("[data-tool-output]")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFrac(0);
    setSegInfo(null);
    setEtaSec(null);
    try {
      const decoded = await decodeAudio(source);
      decodedDur = decoded.duration;
      if (decoded.duration > 600 && longWarnMin === null) {
        setLongWarnMin(Math.round(decoded.duration / 60));
      }
      // The split runs on its own thread whenever Workers are available: the
      // job cannot be starved by everything else the tab is doing, and the
      // page keeps painting. The in-tab path stays as the fallback.
      const splitWorker = createSplitWorker();
      let result: SeparatedStems & { wavs?: Map<string, Blob> };
      if (splitWorker) {
        try {
          const handle = runSplitJob(splitWorker, decoded.left, decoded.right, mode, {
            onProgress: (p: ProgressInfo) => {
              touch();
              setStage(p.stage as MyStage);
              setFrac(p.frac);
              setEtaSec(typeof p.etaSec === "number" ? p.etaSec : null);
            },
          });
          const onAbort = () => handle.stop();
          ac.signal.addEventListener("abort", onAbort, { once: true });
          try {
            result = await handle.done;
          } finally {
            ac.signal.removeEventListener("abort", onAbort);
            splitWorker.terminate();
          }
        } catch (err) {
          splitWorker.terminate();
          if (ac.signal.aborted || err instanceof StopError) throw err;
          // The worker could not start or died mid-job: its message planes are
          // transferred, so the page's arrays left with it. Decode again and
          // run the in-tab engine so the visitor still gets their split
          // instead of an error.
          const redone = await decodeAudio(source);
          result = await separate(redone.left, redone.right, {
            stems: mode,
            onProgress: (p: ProgressInfo) => {
              touch();
              setStage(p.stage as MyStage);
              setFrac(p.frac);
              setEtaSec(typeof p.etaSec === "number" ? p.etaSec : null);
            },
            shouldStop: () => ac.signal.aborted,
          });
        }
      } else {
        result = await separate(decoded.left, decoded.right, {
          stems: mode,
          onProgress: (p: ProgressInfo) => {
            touch();
            setStage(p.stage as MyStage);
            setFrac(p.frac);
            setEtaSec(typeof p.etaSec === "number" ? p.etaSec : null);
          },
          shouldStop: () => ac.signal.aborted,
        });
      }
      // build the lanes the visitor sees, encode WAV previews as we go
      const ch = result.channels;
      // Mode 2: the engine returns the instrumental as the exact Wiener
      // complement (1 − vocals mask), so vocals + instrumental = mix. The old
      // code summed channels here and leaked vocals into the instrumental's
      // right channel — the result sounded like the original song.
      const built: Lane[] =
        mode === "2"
          ? [
              { key: "instrumental", left: ch[0], right: ch[1] },
              { key: "vocals", left: ch[2], right: ch[3] },
            ]
          : [
              { key: "vocals", left: ch[0], right: ch[1] },
              { key: "drums", left: ch[2], right: ch[3] },
              { key: "bass", left: ch[4], right: ch[5] },
              { key: "other", left: ch[6], right: ch[7] },
            ];
      setStage("finishing");
      setFrac(SPAN.finishing[0]);
      setLanes(built);
      const nextUrls: Partial<Record<LaneKey, string>> = {};
      for (let i = 0; i < built.length; i++) {
        const prebuilt = result.wavs?.get(built[i].key);
        // Keep the exact blob each lane URL points at: if this engine's media
        // element path rejects the blob preview, the Web Audio fallback
        // decodes these very blobs (decodeAudioData) instead of re-encoding.
        const blob = prebuilt ?? encodeWav16([built[i].left, built[i].right], SR);
        waBlobRef.current[built[i].key] = blob;
        const url = URL.createObjectURL(blob);
        trackUrl(url);
        nextUrls[built[i].key] = url;
        touch();
        setUrls({ ...nextUrls });
        const [a, b] = SPAN.finishing;
        setFrac(a + ((i + 1) / (built.length + 1)) * (b - a));
        if (!prebuilt) await new Promise((r) => setTimeout(r, 0));
      }
      if (mode === "4") {
        const inst = instrumentalOf(result);
        const iu = URL.createObjectURL(encodeWav16(inst, SR));
        trackUrl(iu);
        setInstUrl(iu);
      }
      setFrac(1);
      setMutes({});
      setSolos({});
      setVols(Object.fromEntries(built.map((l) => [l.key, 1])) as Partial<Record<LaneKey, number>>);
      setPos(0);
      track("task_complete", { stems: mode });
      jobRef.current = { outcome: "done", ms: Date.now() - runStart, dur_s: Math.round(decodedDur), stems: Number(mode), lanes: built.length };
      setPlaying(false);
      setPhase("success");
    } catch (err) {
      // A visible failure reports task_error (a short site-owned reason code,
      // never the error's text) and arms tool_job for the visitor's next move.
      const jobBase = { ms: Date.now() - runStart, dur_s: Math.round(decodedDur), stems: Number(mode), lanes: 0 };
      if (stalledRef.current) {
        setStalled(true);
        setErrorKey("runtime");
        setPhase("error");
        track("task_error", { reason: "stalled" });
        jobRef.current = { outcome: "error", reason: "stalled", ...jobBase };
      } else if (slowRef.current) {
        setSlowStop(true);
        setErrorKey("runtime");
        setPhase("error");
        track("task_error", { reason: "timeout" });
        jobRef.current = { outcome: "error", reason: "timeout", ...jobBase };
      } else if (ac.signal.aborted || err instanceof StopError) {
        setNote(t.stoppedNote);
        setPhase("ready");
      } else if (err instanceof NotAudioError) {
        setErrorKey("notAudio");
        setPhase("error");
        track("task_error", { reason: "not_audio" });
        jobRef.current = { outcome: "error", reason: "not_audio", ...jobBase };
      } else {
        const msg = err instanceof Error ? err.message : "";
        const isSha = msg.startsWith("model-sha") || msg.startsWith("model-checksum");
        const isModel = msg.startsWith("model");
        const reason = isSha ? "model_sha" : isModel ? "model_failed" : "runtime";
        setErrorKey(isSha ? "modelSha" : isModel ? "modelFailed" : "runtime");
        setPhase("error");
        track("task_error", { reason });
        jobRef.current = { outcome: "error", reason, ...jobBase };
      }
    } finally {
      window.clearInterval(stallTimer);
      runningRef.current = false;
      abortRef.current = null;
    }
  }, [file, stems, longWarnMin, t.stoppedNote, trackUrl, waTeardown]);

  const resetAll = useCallback(() => {
    abortRef.current?.abort();
    waTeardown();
    autoPlayedRef.current = false;
    audioRefs.current.forEach((el) => {
      if (el) {
        el.pause();
        el.removeAttribute("src");
      }
    });
    audioRefs.current = [];
    releaseUrls();
    setLanes([]);
    setUrls({});
    for (const list of Object.values(mp3WaitersRef.current)) {
      for (const w of list) w.rej(new Error("split-reset"));
    }
    mp3UrlRef.current = {};
    mp3BlobRef.current = {};
    mp3WaitersRef.current = {};
    mp3FallbackStartedRef.current = {};
    setMp3Urls({});
    setInstUrl("");
    setFile(null);
    setPhase("idle");
    setErrorKey("runtime");
    setNote("");
    setLongWarnMin(null);
    setPos(0);
    setPlaying(false);
    setStage("reading");
    setFrac(0);
    setSegInfo(null);
    setEtaSec(null);
  }, [releaseUrls, waTeardown]);

  const onPrimary = useCallback(() => {
    if (runningRef.current) {
      abortRef.current?.abort();
      return;
    }
    if (phase === "success") {
      // the primary button reads "Split another song" on the result
      resetAll();
      return;
    }
    if (!file) {
      fileInputRef.current?.click();
      return;
    }
    void runSplit();
  }, [phase, file, runSplit, resetAll]);

  // The one-press example: load the shipped sample song, fill the tool with
  // it (song + 2-stem mode) and run the real split to a result.
  const runExample = useCallback(async () => {
    if (runningRef.current || exampleBusy) return;
    setNote("");
    setExampleBusy(true);
    try {
      const res = await fetch("/audio/sample/original.mp3", { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error("sample-missing");
      const blob = await res.blob();
      // the shipped sample is the credited ccMixter excerpt (~55 s, 192 kbps
      // MP3), not the synthesized demo
      const sampleFile = new File([blob], EXAMPLE_FILE_NAME, { type: "audio/mpeg" });
      setStems("2");
      onPickFile(sampleFile);
      await runSplit(sampleFile, "2");
    } catch {
      setNote(t.sampleUnavailable);
    } finally {
      setExampleBusy(false);
    }
  }, [exampleBusy, onPickFile, runSplit, t.sampleUnavailable]);

  /* ---------- playback (one <audio> per lane, kept in sync) ----------
     The element path is primary. If this engine rejects the blob previews
     (WebKit: media error 4, SRC_NOT_SUPPORTED, on blob: sources — the same
     bytes decode fine through decodeAudioData), the transport switches to the
     Web Audio engine below: the visitor's controls keep driving the same
     playing/pos state, mute/solo/volume/seek keep working, and the preview is
     audible again. Chromium never switches. */

  const buildWaEngine = useCallback(async (): Promise<WaEngine> => {
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) throw new Error("this browser has no Web Audio");
    const ctx = new Ctor();
    if (ctx.state !== "running") {
      try {
        await ctx.resume();
      } catch {
        /* resume again at play time */
      }
    }
    const master = ctx.createGain();
    master.connect(ctx.destination);
    const gains = new Map<LaneKey, GainNode>();
    for (const lane of lanes) {
      const gain = ctx.createGain();
      gain.connect(master);
      gains.set(lane.key, gain);
    }
    // Decode the exact WAV blobs the lane URLs point at — the produced blobs
    // stay the source of truth even on the fallback path.
    const buffers = new Map<LaneKey, AudioBuffer>();
    await Promise.all(
      lanes.map(async (lane) => {
        const blob = waBlobRef.current[lane.key];
        if (!blob) return;
        const raw = await blob.arrayBuffer();
        buffers.set(lane.key, await ctx.decodeAudioData(raw));
      }),
    );
    return { ctx, gains, buffers, sources: [], startCtxTime: 0, offset: 0 };
  }, [lanes]);

  const waElapsed = (eng: WaEngine) =>
    Math.max(0, Math.min(duration, eng.offset + (eng.ctx.currentTime - eng.startCtxTime)));

  const waStopSources = (eng: WaEngine) => {
    for (const s of eng.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    eng.sources = [];
  };

  const waPlay = useCallback(
    async (p: number) => {
      try {
        if (!waRef.current) waRef.current = await buildWaEngine();
        const eng = waRef.current;
        if (!eng) return;
        if (eng.ctx.state !== "running") {
          try {
            await eng.ctx.resume();
          } catch {
            /* WebKit resumes async; start() below still schedules */
          }
        }
        const target = Math.max(0, Math.min(duration, p));
        waStopSources(eng);
        const when = eng.ctx.currentTime + 0.06;
        const started: AudioBufferSourceNode[] = [];
        for (const lane of lanes) {
          const buf = eng.buffers.get(lane.key);
          const gain = eng.gains.get(lane.key);
          if (!buf || !gain) continue;
          const src = eng.ctx.createBufferSource();
          src.buffer = buf;
          src.connect(gain);
          gain.gain.value = audible(lane.key) ? Math.max(0, Math.min(1, vols[lane.key] ?? 1)) : 0;
          src.start(when, target);
          started.push(src);
        }
        eng.sources = started;
        eng.offset = target;
        eng.startCtxTime = when;
        const first = started[0];
        if (first) {
          first.onended = () => {
            const live = waRef.current;
            if (!live || live.sources[0] !== first) return;
            setPlaying(false);
            setPos(duration);
          };
        }
        setPlaying(true);
        setPos(target);
      } catch (error) {
        setPlaying(false);
        setNote(`Playback could not start: ${error instanceof Error ? error.message : "please try Play again"}`);
      }
    },
    [buildWaEngine, lanes, duration, audible, vols],
  );

  const waPause = useCallback(() => {
    const eng = waRef.current;
    if (!eng) return;
    const elapsed = waElapsed(eng);
    waStopSources(eng);
    eng.offset = elapsed;
    setPlaying(false);
    setPos(elapsed);
  }, [duration]);

  // One-time switch to the fallback transport. playNow replays the position
  // the element path was trying to start at (the auto-preview or a visitor's
  // press); otherwise the mode flips silently and the next press uses it.
  const activateWa = useCallback(
    (atPos: number, playNow: boolean) => {
      if (waModeRef.current) return;
      waModeRef.current = true;
      setWaMode(true);
      audioRefs.current.forEach((el) => {
        try {
          el?.pause();
        } catch {
          /* element already dead */
        }
      });
      if (playNow) void waPlay(atPos);
    },
    [waPlay],
  );

  const pauseAll = useCallback(() => {
    if (waModeRef.current) {
      waPause();
      return;
    }
    audioRefs.current.forEach((el) => el?.pause());
    setPlaying(false);
  }, [waPause]);

  const startAt = useCallback(
    (p: number) => {
      if (waModeRef.current) {
        void waPlay(p);
        return;
      }
      audioRefs.current.forEach((el, i) => {
        if (!el) return;
        const key = laneKeys[i];
        if (!key) return;
        el.muted = !audible(key);
        el.volume = Math.max(0, Math.min(1, vols[key] ?? 1));
        if (Math.abs(el.currentTime - p) > 0.1) {
          try {
            el.currentTime = p;
          } catch {
            /* not seekable yet */
          }
        }
        if (!el.muted) void el.play().catch((error: unknown) => {
          const name = error instanceof DOMException ? error.name : error instanceof Error ? error.name : "";
          if (name === "NotAllowedError") {
            // autoplay policy, not a broken source: surface the usual note
            setPlaying(false);
            audioRefs.current.forEach((audio) => audio?.pause());
            setNote(`Playback could not start: ${error instanceof Error ? error.message : "please try Play again"}`);
            return;
          }
          // Source rejected (WebKit: media error 4 on the blob previews):
          // hand the same transport to Web Audio, which decodes these blobs.
          activateWa(p, true);
        });
      });
      setPlaying(true);
      setPos(p);
    },
    [audible, vols, laneKeys, waPlay, activateWa],
  );

  const seek = useCallback(
    (p: number) => {
      const target = Math.max(0, Math.min(duration, p));
      setPos(target);
      if (waModeRef.current) {
        const eng = waRef.current;
        if (eng) {
          if (playing) void waPlay(target);
          else eng.offset = target;
        }
        return;
      }
      audioRefs.current.forEach((el) => {
        if (!el) return;
        try {
          el.currentTime = target;
        } catch {
          /* not seekable yet */
        }
      });
    },
    [duration, playing, waPlay],
  );

  const toggleTransport = useCallback(() => {
    if (playing) {
      pauseAll();
      return;
    }
    startAt(pos >= duration - 0.05 ? 0 : pos);
  }, [playing, pos, duration, pauseAll, startAt]);

  const isLaneAudition = useCallback(
    (key: LaneKey) => !!solos[key] && laneKeys.every((k) => (k === key ? true : !solos[k])),
    [solos, laneKeys],
  );

  const toggleLanePlay = useCallback(
    (key: LaneKey) => {
      if (playing && isLaneAudition(key)) {
        pauseAll();
        return;
      }
      setSolos(Object.fromEntries(laneKeys.map((k) => [k, k === key])) as Partial<Record<LaneKey, boolean>>);
      if (!playing) startAt(pos >= duration - 0.05 ? 0 : pos);
    },
    [playing, isLaneAudition, pauseAll, laneKeys, startAt, pos, duration],
  );

  // position ticker + end-of-song
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (waModeRef.current) {
        const eng = waRef.current;
        if (!eng) return;
        const at = waElapsed(eng);
        setPos(at);
        if (duration > 0 && duration - at < 0.03) {
          setPlaying(false);
          setPos(duration);
        }
        return;
      }
      const el = audioRefs.current[0];
      if (!el) return;
      setPos(el.currentTime);
      if (el.ended || (duration > 0 && duration - el.currentTime < 0.03)) {
        setPlaying(false);
        setPos(duration);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [playing, duration]);

  // apply mute / solo / volume changes to the live elements
  useEffect(() => {
    if (waModeRef.current) {
      const eng = waRef.current;
      if (eng) {
        for (const key of laneKeys) {
          const gain = eng.gains.get(key);
          if (gain) gain.gain.value = audible(key) ? Math.max(0, Math.min(1, vols[key] ?? 1)) : 0;
        }
      }
      return;
    }
    audioRefs.current.forEach((el, i) => {
      const key = laneKeys[i];
      if (!el || !key) return;
      el.muted = !audible(key);
      el.volume = Math.max(0, Math.min(1, vols[key] ?? 1));
    });
  }, [mutes, solos, vols, audible, laneKeys]);

  // Auto-preview: the moment the result lands, start audible playback of the
  // lanes — a result that stays silent until a second click reads as "no
  // sound started". One-shot per run (autoPlayedRef); runs after the lane
  // <audio> elements are mounted, so their play() is what an acceptance
  // counts as started media elements.
  useEffect(() => {
    if (phase !== "success" || lanes.length === 0 || autoPlayedRef.current) return;
    autoPlayedRef.current = true;
    startAt(0);
  }, [phase, lanes, startAt]);

  // draw waveforms once lanes exist
  useEffect(() => {
    canvasRefs.current.forEach((c, i) => {
      const lane = lanes[i];
      if (c && lane) drawWave(c, lane.left, lane.right);
    });
  }, [lanes]);

  /* ---------- lane controls ---------- */

  const laneLabel = useCallback((key: LaneKey) => t.lanes[key] ?? key, [t]);

  const lanePlaying = useCallback(
    (key: LaneKey) => playing && isLaneAudition(key),
    [playing, isLaneAudition],
  );

  const toggleMute = useCallback((key: LaneKey) => {
    setMutes((m) => ({ ...m, [key]: !m[key] }));
  }, []);
  const toggleSolo = useCallback((key: LaneKey) => {
    setSolos((s) => ({ ...s, [key]: !s[key] }));
  }, []);
  const setVol = useCallback((key: LaneKey, v: number) => {
    setVols((old) => ({ ...old, [key]: v }));
  }, []);

  const saveBlob = useCallback(
    (blob: Blob, name: string) => {
      track("export", { format: name.endsWith(".mp3") ? "mp3" : "wav" });
      const url = URL.createObjectURL(blob);
      trackUrl(url);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    [trackUrl],
  );

  const mp3UrlRef = useRef<Partial<Record<LaneKey, string>>>({});
  const mp3BlobRef = useRef<Partial<Record<LaneKey, Blob>>>({});
  const mp3WaitersRef = useRef<Partial<Record<LaneKey, Array<{ res: (b: Blob) => void; rej: (e: unknown) => void }>>>>({});
  const mp3FallbackStartedRef = useRef<Partial<Record<LaneKey, boolean>>>({});

  // Lands each lane's finished MP3 blob: create its object URL and wake any
  // visitor waiting on that lane's download link.
  const receiveMp3 = useCallback(
    (key: string, blob: Blob) => {
      mp3BlobRef.current[key] = blob;
      const waiters = mp3WaitersRef.current[key] ?? [];
      mp3WaitersRef.current[key] = [];
      for (const w of waiters) w.res(blob);
      const url = URL.createObjectURL(blob);
      trackUrl(url);
      mp3UrlRef.current = { ...mp3UrlRef.current, [key]: url };
      setMp3Urls(mp3UrlRef.current);
    },
    [trackUrl],
  );
  const ensureMp3 = useCallback(
    async (key: LaneKey): Promise<string> => {
      const ready = mp3UrlRef.current[key];
      if (ready) return ready;
      const blob = await new Promise<Blob>((res, rej) => {
        const list = mp3WaitersRef.current[key] ?? [];
        mp3WaitersRef.current[key] = list;
        list.push({ res, rej });
        // Nothing pending: encode on this thread. lamejs misbehaves inside
        // the split worker (header-only files), so MP3 always encodes here —
        // MessageChannel-yielded, so the page keeps painting meanwhile.
        if (!mp3FallbackStartedRef.current[key]) {
          mp3FallbackStartedRef.current[key] = true;
          const lane = lanes.find((l) => l.key === key);
          if (!lane) {
            mp3FallbackStartedRef.current[key] = false;
            rej(new Error("missing-lane"));
            return;
          }
          encodeMp3([lane.left, lane.right], SR, 192)
            .then((b) => receiveMp3(key, b))
            .catch((e) => {
              const waiting = mp3WaitersRef.current[key] ?? [];
              mp3WaitersRef.current[key] = [];
              mp3FallbackStartedRef.current[key] = false;
              for (const w of waiting) w.rej(e);
            });
        }
      });
      return mp3UrlRef.current[key] ?? URL.createObjectURL(blob);
    },
    [lanes, receiveMp3],
  );

  // MP3 encodes run on the page once the result is up (see ensureMp3): the
  // lane's pending note swaps to a real <a download> as each blob lands.
  // Lanes that already have their MP3 are skipped.
  useEffect(() => {
    if (phase !== "success" || lanes.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const lane of lanes) {
        if (cancelled) return;
        if (mp3UrlRef.current[lane.key]) continue;
        try {
          await ensureMp3(lane.key);
        } catch {
          /* leave the pending note; the next split retries */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [phase, lanes, ensureMp3]);

  const waveSeek = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      seek(((e.clientX - r.left) / Math.max(1, r.width)) * duration);
    },
    [seek, duration],
  );

  /* ---------- render ---------- */

  const primaryLabel =
    phase === "idle" ? t.primaryNotReady : phase === "working" ? t.primaryStop : phase === "success" ? t.reset : t.primaryReady;
  const primaryCls = phase === "success" ? "btn btn-secondary" : "btn btn-primary";

  const chipLabel = (st: MyStage) =>
    st === "reading" ? t.chipReading : st === "separating" ? t.chipSeparating : t.chipFinishing;
  const stageLineLabel =
    stage === "reading"
      ? t.stageReading
      : stage === "separating"
        ? t.stageSeparating
        : t.stageFinishing;

  return (
    <section
      className="tool-card"
      data-tool="on-device-split"
      data-capability="on-device-split"
      data-operation="tool-spec"
      data-tool-implementation="supported"
      data-state={phase === "ready" ? "idle" : phase}
      aria-label={t.accessibilityName}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          // single dispatch: the submit path is the only trigger for the
          // primary action (a click handler here fired it a second time)
          if (phase === "error") reportJob("retry");
          else if (phase === "success") reportJob("another");
          onPrimary();
        }}
      >
        <div className="tool-head">
          <h2>{t.toolTitle}</h2>
        </div>
        <div className="tool-controls">
          <div className="field">
            <div
              className={`upload${dragOver ? " dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                onPickFile(e.dataTransfer.files?.[0] ?? null);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                name="song"
                accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aiff,.aif"
                data-tool-input="song"
                onChange={(e) => onPickFile(e.currentTarget.files?.[0] ?? null)}
                aria-label={t.songLabel}
              />
              <strong>{t.dropTitle}</strong>
              <span className="file-name">{file ? `${file.name} — ${fmtMB(file.size)}` : t.dropHint}</span>
              <button type="button" className="btn btn-secondary" onClick={() => fileInputRef.current?.click()}>
                {t.choose}
              </button>
            </div>
            {longWarnMin !== null && (
              <p className="tool-alert" role="status">
                {format(t.longFileWarn, { minutes: String(longWarnMin) })}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="im-stems">{t.stemsLabel}</label>
            <select
              id="im-stems"
              name="stems"
              className="select"
              data-tool-input="stems"
              aria-label="stems"
              value={stems}
              onChange={(e) => setStems(e.currentTarget.value === "4" ? "4" : "2")}
            >
              <option value="2">{t.option2}</option>
              <option value="4">{t.option4}</option>
            </select>
          </div>
        </div>
        <div className="tool-actions capability-actions">
          <button
            type="submit"
            data-tool-primary
            data-jtbd-action
            className={`${primaryCls} primary`}
            aria-disabled={phase === "idle" ? true : undefined}
          >
            {phase === "working" && (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.5 3.5h9v9h-9z" fill="currentColor" />
              </svg>
            )}
            {primaryLabel}
          </button>
          {note && (
            <p className="tool-note" role="status">
              {note}
            </p>
          )}
        </div>
        <div className="example-row">
          <button
            type="button"
            className="btn btn-secondary"
            data-shipsite-example
            disabled={exampleBusy || phase === "working"}
            onClick={() => {
              reportJob("another");
              void runExample();
            }}
          >
            {exampleBusy ? t.sampleLoading : EXAMPLE_CTA}
          </button>
          <p className="example-credit" data-shipsite-example-credit>
            {sampleCreditLine(t)}
          </p>
        </div>
      </form>

      <div data-tool-output>
        {phase === "working" && (
          <div className="working" aria-live="polite">
            <div className="stages" aria-hidden="true">
              {STAGES.map((st) => {
                const idx = STAGES.indexOf(st);
                const cur = STAGES.indexOf(stage);
                return (
                  <span key={st} className={`stage-chip${st === stage ? " current" : idx < cur ? " done" : ""}`}>
                    {chipLabel(st)}
                  </span>
                );
              })}
            </div>
            <div
              className="progress"
              role="progressbar"
              aria-label={t.progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(overall * 100)}
            >
              <span style={{ width: `${(overall * 100).toFixed(1)}%` }} />
            </div>
            <p className="stage-line">
              <span>{stageLineLabel}</span>
              {segInfo && stage === "separating" && (
                <span>{format(t.segment, { done: String(segInfo.seg), total: String(segInfo.segs) })}</span>
              )}
              {etaSec !== null && stage === "separating" && (
                <span>{format(t.etaNote, { minutes: String(Math.max(1, Math.ceil(etaSec / 60))) })}</span>
              )}
            </p>
          </div>
        )}

        {phase === "success" && lanes.length > 0 && (
          <>
            <div className="result-head">
              <p className="result-title">
                {t.resultTitle} <span className="result-duration">{fmtTime(duration)}</span>
              </p>
              {stems === "4" && instUrl && (
                <>
                  <a
                    className="btn btn-primary"
                    href={instUrl}
                    download={stemFileName(file?.name ?? "song", "instrumental", "wav")}
                    onClick={() => reportJob("download", { fmt: "wav" })}
                  >
                    {t.downloadInstrumental}
                  </a>
                  {!waMode && (
                    <audio
                      className="inst-player"
                      data-stem-preview="instrumental"
                      src={instUrl}
                      controls
                      preload="auto"
                      aria-label="Instrumental preview player"
                    />
                  )}
                </>
              )}
            </div>
            <div className="transport" role="group" aria-label={t.transportLabel}>
              <button
                type="button"
                className="play-btn"
                onClick={() => {
                  reportJob("play");
                  toggleTransport();
                }}
                aria-label={playing ? t.pause : t.play}
                aria-pressed={playing}
              >
                {playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <span className="seek" style={{ "--fill": `${duration ? Math.min(100, (pos / duration) * 100) : 0}%` } as CSSProperties}>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(pos, duration || 0)}
                  onChange={(e) => {
                    reportJob("adjust");
                    seek(Number(e.currentTarget.value));
                  }}
                  aria-label={t.seek}
                />
              </span>
              <span className="time">
                {fmtTime(pos)} / {fmtTime(duration)}
              </span>
            </div>
            <ul className="lanes">
              {lanes.map((lane, i) => {
                const stem = laneLabel(lane.key);
                const isInstPromo = lane.key === "instrumental" && stems === "2";
                return (
                  <li className="lane" key={lane.key}>
                    <span className="lane-name">{stem}</span>
                    <div className="lane-main">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => {
                          reportJob("play", { lane: lane.key });
                          toggleLanePlay(lane.key);
                        }}
                        aria-pressed={lanePlaying(lane.key)}
                        aria-label={lanePlaying(lane.key) ? format(t.pauseLane, { stem }) : format(t.playLane, { stem })}
                      >
                        {lanePlaying(lane.key) ? <PauseIcon /> : <PlayIcon />}
                      </button>
                      <button
                        type="button"
                        className="wave"
                        onClick={(e) => {
                          reportJob("adjust");
                          waveSeek(e);
                        }}
                        aria-label={format(t.waveformFor, { stem })}
                      >
                        <canvas
                          ref={(el) => {
                            canvasRefs.current[i] = el;
                          }}
                          width={640}
                          height={44}
                          aria-hidden="true"
                        />
                      </button>
                      <label className="vol">
                        <span className="visually-hidden">{format(t.laneVolume, { stem })}</span>
                        <input
                          type="range"
                          className="vol-range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={vols[lane.key] ?? 1}
                          onChange={(e) => {
                            reportJob("adjust", { lane: lane.key });
                            setVol(lane.key, Number(e.currentTarget.value));
                          }}
                          style={{ "--fill": `${(vols[lane.key] ?? 1) * 100}%` } as CSSProperties}
                        />
                        <output>{Math.round((vols[lane.key] ?? 1) * 100)}</output>
                      </label>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-pressed={!!mutes[lane.key]}
                        aria-label={format(t.laneMute, { stem })}
                        onClick={() => {
                          reportJob("adjust", { lane: lane.key });
                          toggleMute(lane.key);
                        }}
                      >
                        {t.mute}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-pressed={!!solos[lane.key]}
                        aria-label={format(t.laneSolo, { stem })}
                        onClick={() => {
                          reportJob("adjust", { lane: lane.key });
                          toggleSolo(lane.key);
                        }}
                      >
                        {t.solo}
                      </button>
                    </div>
                    <span className="lane-downloads">
                      {urls[lane.key] && isInstPromo ? (
                        <a
                          className="btn btn-primary btn-dl"
                          href={urls[lane.key]}
                          download={stemFileName(file?.name ?? "song", "instrumental", "wav")}
                          onClick={() => reportJob("download", { fmt: "wav", lane: lane.key })}
                        >
                          {t.downloadInstrumental}
                        </a>
                      ) : (
                        urls[lane.key] && (
                          <a
                            className="quiet-link"
                            href={urls[lane.key]}
                            download={stemFileName(file?.name ?? "song", stem, "wav")}
                            onClick={() => reportJob("download", { fmt: "wav", lane: lane.key })}
                          >
                            {t.wavLabel}
                          </a>
                        )
                      )}
                      {mp3Urls[lane.key] ? (
                        <a
                          className="quiet-link"
                          href={mp3Urls[lane.key]}
                          download={stemFileName(file?.name ?? "song", laneLabel(lane.key), "mp3")}
                          onClick={() => reportJob("download", { fmt: "mp3", kbps: 192, lane: lane.key })}
                        >
                          {t.mp3Label}
                        </a>
                      ) : (
                        <span className="dl-pending">{t.encodingMp3}</span>
                      )}
                    </span>
                    {urls[lane.key] && !waMode ? (
                      <audio
                        key={lane.key}
                        ref={(el) => {
                          audioRefs.current[i] = el;
                        }}
                        className="lane-player"
                        data-stem-preview={lane.key}
                        src={urls[lane.key]}
                        controls
                        preload="auto"
                        aria-label={`${laneLabel(lane.key)} preview player`}
                        onError={() => {
                          if (!waModeRef.current) activateWa(playing ? pos : 0, playing);
                        }}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {phase === "error" && (
          <div className="tool-error" role="alert">
            <p className="tool-error-title">{t.errorTitle}</p>
            <p>{stalled ? STALL_NOTE : slowStop ? SLOW_NOTE : strings.errors[errorKey]}</p>
            {file && (
              <button
                type="button"
                className="btn btn-secondary"
                data-shipsite-retry
                onClick={() => {
                  reportJob("retry");
                  void runSplit();
                }}
              >
                {t.retryLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Credited sample strip: original vs after-the-split, one press away. */
/* Assets are the credited ccMixter excerpt served from                */
/* public/audio/sample/; if they are not served yet the strip says so  */
/* instead of pretending.                                              */
/* ------------------------------------------------------------------ */

export function SampleSplit({ strings }: { strings: UiStrings }) {
  const t = strings.tool;
  const [mode, setMode] = useState<"original" | "split">("original");
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const origRef = useRef<HTMLAudioElement | null>(null);
  const splitRef = useRef<HTMLAudioElement | null>(null);

  const activeEl = () => (mode === "original" ? origRef.current : splitRef.current);
  const otherEl = () => (mode === "original" ? splitRef.current : origRef.current);

  const start = useCallback(() => {
    const el = activeEl();
    if (!el) return;
    setLoading(true);
    el.play()
      .then(() => {
        setLoading(false);
        setPlaying(true);
      })
      .catch(() => {
        setLoading(false);
        setFailed(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const stop = useCallback(() => {
    [origRef.current, splitRef.current].forEach((el) => el?.pause());
    setPlaying(false);
  }, []);

  const switchTo = useCallback(
    (m: "original" | "split") => {
      if (m === mode) return;
      const from = activeEl();
      const to = m === "original" ? origRef.current : splitRef.current;
      setMode(m);
      if (from && to) {
        const p = from.currentTime;
        from.pause();
        try {
          if (Math.abs(to.currentTime - p) > 0.15) to.currentTime = p;
        } catch {
          /* ignore */
        }
        if (playing) {
          to.play().catch(() => setFailed(true));
        }
      }
    },
    [mode, playing],
  );

  return (
    <div className="sample-strip">
      <p className="sample-title">{t.trySample}</p>
      <div className="sample-controls">
        <button type="button" className="btn btn-secondary" onClick={playing ? stop : start} aria-pressed={playing}>
          {playing ? t.sampleStop : t.samplePlay}
        </button>
        <span className="sample-toggle" role="group" aria-label={t.sampleToggle}>
          <button type="button" className={`chip${mode === "original" ? " on" : ""}`} aria-pressed={mode === "original"} onClick={() => switchTo("original")}>
            {t.sampleOriginal}
          </button>
          <button type="button" className={`chip${mode === "split" ? " on" : ""}`} aria-pressed={mode === "split"} onClick={() => switchTo("split")}>
            {t.sampleSplit}
          </button>
        </span>
      </div>
      {loading && (
        <p role="status">
          {t.sampleLoading}
        </p>
      )}
      {failed && (
        <p role="status">
          {t.sampleUnavailable}
        </p>
      )}
      <p className="sample-credit">{sampleCreditLine(t)}</p>
      <audio ref={origRef} src="/audio/sample/original.mp3" preload="none" className="sr-media" aria-hidden="true" tabIndex={-1} />
      <audio ref={splitRef} src="/audio/sample/instrumental.mp3" preload="none" className="sr-media" aria-hidden="true" tabIndex={-1} />
    </div>
  );
}
