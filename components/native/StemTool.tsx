"use client";

// The site's tool: split a song into stems on the visitor's own device (default
// HTDemucs AI or Quick DSP) or, on Maker/Studio plans, in the cloud via
// /api/split/cloud with longer durations and batch queues.
//
// DOM contract (QA drives the tool through it):
//   [data-tool-input="song"]  the file input
//   [data-tool-input="stems"] the stem-count select (2 or 4, plus 6 for Studio cloud)
//   [data-tool-output]        the result region
//   [data-stem="vocals"]      one stem lane, with [data-play] and the downloads

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NotAudioError, StopError, decodeAudio, separate, type ProgressInfo } from "@/lib/split/engine";
import { createSplitWorker, runSplitJob } from "@/lib/split/worker-client";
import {
  disposeAIWorker,
  prewarmAI,
  separateAI,
  type AiModelTick,
  type AiPreview,
  type AiProgress,
  type AiQuality,
} from "@/lib/split/ai";
import { encodeMp3 } from "@/lib/split/mp3";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { useAccount } from "@/components/AccountArea";
import { LimitCard, OfferCard, PaywallMoments, type PaywallOffer } from "@/components/Paywall";
import { reportExport, reportTaskComplete, reportTaskStart } from "./native-events";

const FREE_LIMIT_SECONDS = 8 * 60;
const MAX_MP3_STEMS = 2; // the two primary lanes get an MP3 with the result
const CLOUD_POLL_START_MS = 1000;
const CLOUD_POLL_MAX_MS = 2000;
const CLOUD_MAX_WAIT_MS = 8 * 60 * 1000;
// Model-load stall watchdog: the 2026-12-30 field report sat on a silent
// "Loading AI model…" for almost six minutes before cancelling. If the model
// download posts no bytes for this long, the page offers a retry and a
// faster mode instead of a frozen bar.
const MODEL_STALL_MS = 90_000;
// Local to this component: the shared strings module (lib/ui-strings.ts) is
// outside this change's writable scope, so the new timeout copy lives here.
const AI_MODEL_STALLED =
  "The AI model has not made any progress for {seconds} seconds. Your song is still here — retry the download, or switch to a faster mode.";
const AI_MODEL_RETRY = "Retry model load";

type SplitMode = "ai" | "ai-hd" | "quick" | "cloud";
type DemoTrack = "original" | "instrumental" | "vocals";
type LivePreview = {
  duration: number;
  instUrl: string;
  vocUrl: string;
};
type Phase = "idle" | "reading" | "working" | "encoding" | "done" | "error";

type PlanLimits = {
  cloud_runs_limit: number;
  cloud_runs_remaining: number;
  max_file_minutes: number;
  max_batch_files: number;
  stems_options: number[];
};

type CloudStatus = {
  loaded: boolean;
  storageReady: boolean;
  modelConnected: boolean;
};

type Lane = {
  /** lowercase key used on data-stem */
  key: string;
  name: string;
  channels: Float32Array[];
  peaks: number[];
  energy: number;
  wav: Blob;
  wavUrl: string;
  mp3: Blob | null;
  mp3Url: string | null;
  mp3Working: boolean;
};

type SplitOutcome = {
  runId: number;
  fileName: string;
  lanes: Lane[];
  seconds: number;
  sampleRate: number;
  duration: number;
  share: number;
  source: "device" | "cloud";
};

type BatchItem = {
  id: string;
  file: File;
  status: "waiting" | "running" | "done" | "error";
  error?: string;
  outcome?: SplitOutcome;
};

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function inferAudioMime(file: File): string {
  if (file.type && file.type.startsWith("audio/")) return file.type;
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  const map: Record<string, string> = {
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    aac: "audio/aac",
    ogg: "audio/ogg",
    flac: "audio/flac",
  };
  return map[ext] ?? "audio/mpeg";
}

function readWavDuration(buffer: ArrayBuffer): number | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  const tag = (at: number) =>
    String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let byteRate = 0;
  let dataSize = 0;
  let at = 12;
  while (at + 8 <= view.byteLength) {
    const id = tag(at);
    const len = view.getUint32(at + 4, true);
    if (id === "fmt " && at + 20 <= view.byteLength) {
      byteRate = view.getUint32(at + 16, true);
    } else if (id === "data") {
      dataSize = Math.min(len, view.byteLength - at - 8);
      break;
    }
    at += 8 + len + (len % 2);
  }
  return byteRate > 0 && dataSize > 0 ? dataSize / byteRate : null;
}

/** 16-bit PCM WAV, interleaved, in the browser. */
function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const numCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const blockAlign = numCh * 2;
  const bytes = 44 + frames * blockAlign;
  const buffer = new ArrayBuffer(bytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, frames * blockAlign, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      const sample = channels[c][i] ?? 0;
      const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Downsampled peak envelope for the lane's waveform. */
function peaksOf(channels: Float32Array[], buckets = 96): number[] {
  const first = channels[0];
  if (!first || first.length === 0) return new Array(buckets).fill(0.18);
  const step = Math.max(1, Math.floor(first.length / buckets));
  const peaks: number[] = [];
  for (let b = 0; b < buckets; b++) {
    let peak = 0;
    const start = b * step;
    const end = Math.min(first.length, start + step);
    for (let i = start; i < end; i += 4) {
      for (const channel of channels) {
        const v = Math.abs(channel[i] ?? 0);
        if (v > peak) peak = v;
      }
    }
    peaks.push(peak);
  }
  const max = Math.max(...peaks, 1e-6);
  return peaks.map((p) => Math.min(1, p / max));
}

function energyOf(channels: Float32Array[]): number {
  let sum = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 2) sum += channel[i] * channel[i];
  }
  return sum;
}

async function decodeCloudStem(blob: Blob): Promise<{ channels: Float32Array[]; sampleRate: number; duration: number } | null> {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    const buffer = await blob.arrayBuffer();
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(buffer.slice(0));
      const left = decoded.getChannelData(0).slice();
      const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1).slice() : left.slice();
      return { channels: [left, right], sampleRate: decoded.sampleRate, duration: decoded.duration };
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export default function StemTool({ t }: { t: UiStrings }) {
  const account = useAccount();
  const isPaid =
    account.status === "signed-in" &&
    (account.plan === "fast" || account.plan === "studio");

  const [planLimits, setPlanLimits] = useState<PlanLimits | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>({
    loaded: false,
    storageReady: false,
    modelConnected: false,
  });

  const [files, setFiles] = useState<File[]>([]);
  const [fileSeconds, setFileSeconds] = useState(0);
  const [mode, setMode] = useState<SplitMode>("ai");
  const [selection, setStems] = useState<"2" | "4" | "6">("2");
  const canSplitSix = mode === "cloud" && account.status === "signed-in" &&
    account.plan === "studio" && planLimits?.stems_options.includes(6);
  const stems = selection === "6" && !canSplitSix ? "4" : selection;
  const localStems = stems === "6" ? "4" : stems;
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ProgressInfo | null>(null);
  const [cloudStageLabel, setCloudStageLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitMinutes, setLimitMinutes] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SplitOutcome | null>(null);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [playing, setPlaying] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, number>>({});
  const [dragging, setDragging] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  // Model-load feedback: live download bytes, whether the model phase of the
  // AI run is active, and whether the stall watchdog has fired for this load.
  const [modelDownload, setModelDownload] = useState<{ loaded: number; total: number } | null>(null);
  const [modelLoadActive, setModelLoadActive] = useState(false);
  const [modelTimedOut, setModelTimedOut] = useState(false);

  // Instant 0-second hero A/B demo state (Original / Instrumental / Vocals)
  const [demoTrack, setDemoTrack] = useState<DemoTrack>("original");
  const [demoPlaying, setDemoPlaying] = useState(false);
  const [demoReady, setDemoReady] = useState(false);
  const [demoPos, setDemoPos] = useState(0);
  const [demoDur, setDemoDur] = useState(19);
  const demoAudioRefs = useRef<Record<DemoTrack, HTMLAudioElement | null>>({
    original: null,
    instrumental: null,
    vocals: null,
  });

  // Progressive live preview state while long songs are still separating
  const [livePreview, setLivePreview] = useState<LivePreview | null>(null);
  const [previewTrack, setPreviewTrack] = useState<"instrumental" | "vocals">("instrumental");
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewPos, setPreviewPos] = useState(0);
  const previewAudioRefs = useRef<{ instrumental: HTMLAudioElement | null; vocals: HTMLAudioElement | null }>({
    instrumental: null,
    vocals: null,
  });

  const file = files[0] ?? null;
  const ai = mode === "ai" || mode === "ai-hd";
  const aiQuality: AiQuality = mode === "ai-hd" ? "hd" : "fast";
  const cloud = mode === "cloud";
  const cloudReady = isPaid && cloudStatus.storageReady && cloudStatus.modelConnected;
  const maxBatch = cloud && isPaid ? (planLimits?.max_batch_files ?? (account.status === "signed-in" && account.plan === "studio" ? 10 : 5)) : 1;
  const maxFileMinutes = cloud && isPaid ? (planLimits?.max_file_minutes ?? (account.status === "signed-in" && account.plan === "studio" ? 30 : 20)) : 8;

  const makerOffer: PaywallOffer = useMemo(
    () => ({
      id: "maker-intro",
      tierId: "maker",
      button: t.toolPaywallCloudBtn,
      terms: t.toolPaywallCloudTerms,
      href: "/api/pay/checkout?plan=maker&offer=maker-intro",
    }),
    [t.toolPaywallCloudBtn, t.toolPaywallCloudTerms],
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const stopRef = useRef(false);
  const quickStopRef = useRef<(() => void) | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const urls = useRef<string[]>([]);
  const mp3Jobs = useRef<Set<string>>(new Set());
  const mp3Pending = useRef<Set<string>>(new Set());
  const runIdRef = useRef(0);
  const toolRef = useRef<HTMLDivElement | null>(null);
  const downloadTimer = useRef<number | null>(null);
  // Last heartbeat from the model download; the stall watchdog reads it.
  const modelTickRef = useRef(0);
  // Guard so a superseded run's stop/error handling cannot clobber the
  // retry (or faster-mode switch) that replaced it.
  const runTokenRef = useRef(0);
  const runSplitRef = useRef<() => Promise<void>>(async () => {});

  const working = phase === "reading" || phase === "working" || phase === "encoding";
  const [elapsedSec, setElapsedSec] = useState(0);

  const refreshPlanAndCloud = useCallback(async () => {
    try {
      const [planRes, statusRes] = await Promise.all([
        fetch("/api/pay/plan", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/split/cloud/status", { credentials: "same-origin", cache: "no-store" }),
      ]);
      if (planRes.ok) {
        const data = await planRes.json().catch(() => null);
        if (data?.limits) {
          setPlanLimits({
            cloud_runs_limit: Number(data.limits.cloud_runs_limit ?? 0),
            cloud_runs_remaining: Number(data.limits.cloud_runs_remaining ?? 0),
            max_file_minutes: Number(data.limits.max_file_minutes ?? 8),
            max_batch_files: Number(data.limits.max_batch_files ?? 1),
            stems_options: Array.isArray(data.limits.stems_options) ? data.limits.stems_options : [2, 4],
          });
        }
      }
      if (statusRes.ok) {
        const st = await statusRes.json().catch(() => null);
        setCloudStatus({
          loaded: true,
          storageReady: Boolean(st?.storage_ready),
          modelConnected: Boolean(st?.model_connected),
        });
      } else {
        setCloudStatus({ loaded: true, storageReady: false, modelConnected: false });
      }
    } catch {
      setCloudStatus({ loaded: true, storageReady: false, modelConnected: false });
    }
  }, []);

  useEffect(() => {
    if (!isPaid) {
      setPlanLimits(null);
      setCloudStatus({ loaded: false, storageReady: false, modelConnected: false });
      return;
    }
    void refreshPlanAndCloud();
  }, [isPaid, refreshPlanAndCloud]);

  useEffect(() => {
    if (!working) return;
    const started = performance.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((performance.now() - started) / 1000));
    }, 1000);
    return () => {
      window.clearInterval(id);
      setElapsedSec(0);
    };
  }, [working]);

  // Stall watchdog for the AI model load: no download byte and no session
  // tick for MODEL_STALL_MS → surface a timeout with retry and a faster
  // mode, while the split keeps running so any of the actions can fire.
  useEffect(() => {
    if (!modelLoadActive) {
      setModelTimedOut(false);
      return;
    }
    const id = window.setInterval(() => {
      if (performance.now() - modelTickRef.current >= MODEL_STALL_MS) setModelTimedOut(true);
    }, 2000);
    return () => window.clearInterval(id);
  }, [modelLoadActive]);

  useEffect(() => {
    return () => {
      stopRef.current = true;
      quickStopRef.current?.();
      quickStopRef.current = null;
      disposeAIWorker();
      for (const url of urls.current) URL.revokeObjectURL(url);
      if (downloadTimer.current !== null) window.clearTimeout(downloadTimer.current);
      downloadTimer.current = null;
      setDownloading(null);
    };
  }, []);

  const stopDemo = useCallback(() => {
    for (const el of Object.values(demoAudioRefs.current)) {
      if (el && !el.paused) el.pause();
    }
    setDemoPlaying(false);
  }, []);

  const stopPreview = useCallback(() => {
    for (const el of Object.values(previewAudioRefs.current)) {
      if (el && !el.paused) el.pause();
    }
    setPreviewPlaying(false);
  }, []);

  const startDemoOnTrack = useCallback(
    (target: DemoTrack, forcePlay: boolean) => {
      setDemoTrack(target);
      const tracks: DemoTrack[] = ["original", "instrumental", "vocals"];
      const urlsMap: Record<DemoTrack, string> = {
        original: "/samples/karaoke-sample.mp3",
        instrumental: "/samples/demo-instrumental.mp3",
        vocals: "/samples/demo-vocals.mp3",
      };
      if (!demoReady) {
        setDemoReady(true);
        for (const k of tracks) {
          const el = demoAudioRefs.current[k];
          if (el && !el.getAttribute("src")) {
            el.src = urlsMap[k];
            el.load();
          }
        }
      }
      // Pause any result lane or preview audio
      for (const other of Object.values(audioRefs.current)) {
        if (other && !other.paused) other.pause();
      }
      setPlaying(null);
      stopPreview();

      const shouldPlay = forcePlay || demoPlaying;
      const leader = demoAudioRefs.current[demoTrack] ?? demoAudioRefs.current[target];
      const syncTime = leader && Number.isFinite(leader.currentTime) ? leader.currentTime : 0;

      for (const k of tracks) {
        const el = demoAudioRefs.current[k];
        if (!el) continue;
        el.muted = k !== target;
        if (Math.abs(el.currentTime - syncTime) > 0.08) {
          try {
            el.currentTime = syncTime;
          } catch {
            /* metadata not ready yet */
          }
        }
      }

      if (shouldPlay) {
        const targetEl = demoAudioRefs.current[target];
        const playAll = tracks
          .map((k) => demoAudioRefs.current[k])
          .filter((el): el is HTMLAudioElement => Boolean(el))
          .map((el) => el.play().catch(() => {}));
        void Promise.all(playAll).then(() => {
          if (targetEl && !targetEl.paused) setDemoPlaying(true);
        });
      }
    },
    [demoPlaying, demoReady, demoTrack, stopPreview],
  );

  const toggleDemoPlay = useCallback(() => {
    if (demoPlaying) {
      stopDemo();
    } else {
      startDemoOnTrack(demoTrack, true);
    }
  }, [demoPlaying, demoTrack, startDemoOnTrack, stopDemo]);

  const switchPreviewTrack = useCallback(
    (target: "instrumental" | "vocals", forcePlay: boolean) => {
      setPreviewTrack(target);
      stopDemo();
      const other = target === "instrumental" ? "vocals" : "instrumental";
      const curEl = previewAudioRefs.current[previewTrack];
      const syncTime = curEl && Number.isFinite(curEl.currentTime) ? curEl.currentTime : 0;
      const tEl = previewAudioRefs.current[target];
      const oEl = previewAudioRefs.current[other];
      if (tEl) {
        tEl.muted = false;
        if (Math.abs(tEl.currentTime - syncTime) > 0.08) {
          try {
            tEl.currentTime = syncTime;
          } catch {}
        }
      }
      if (oEl) {
        oEl.muted = true;
        if (Math.abs(oEl.currentTime - syncTime) > 0.08) {
          try {
            oEl.currentTime = syncTime;
          } catch {}
        }
      }
      if (forcePlay || previewPlaying) {
        void Promise.all([tEl?.play().catch(() => {}), oEl?.play().catch(() => {})]).then(() => {
          if (tEl && !tEl.paused) setPreviewPlaying(true);
        });
      }
    },
    [previewPlaying, previewTrack, stopDemo],
  );

  const togglePreviewPlay = useCallback(() => {
    if (previewPlaying) {
      stopPreview();
    } else {
      switchPreviewTrack(previewTrack, true);
    }
  }, [previewPlaying, previewTrack, stopPreview, switchPreviewTrack]);

  // Pre-warm the selected on-device AI model in the background shortly after a
  // song is chosen (debounced so switching stems doesn't prewarm the wrong model).
  useEffect(() => {
    if (!file || !ai || working) return;
    const id = window.setTimeout(() => prewarmAI(localStems, aiQuality), 450);
    return () => window.clearTimeout(id);
  }, [file, ai, aiQuality, localStems, working]);

  const resetResult = useCallback(() => {
    runIdRef.current += 1;
    mp3Jobs.current.clear();
    mp3Pending.current.clear();
    stopDemo();
    stopPreview();
    for (const other of Object.values(audioRefs.current)) {
      if (other && !other.paused) other.pause();
    }
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current = [];
    audioRefs.current = {};
    setOutcome(null);
    setLivePreview(null);
    setPreviewPos(0);
    setBatchItems([]);
    setPlaying(null);
    setPositions({});
    setNotice(null);
    setError(null);
    setLimitMinutes(null);
    setCloudStageLabel(null);
    if (downloadTimer.current !== null) {
      window.clearTimeout(downloadTimer.current);
      downloadTimer.current = null;
    }
    setDownloading(null);
    setModelDownload(null);
    setModelLoadActive(false);
    setModelTimedOut(false);
  }, [stopDemo, stopPreview]);

  const handleDownloadClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>, format: "wav" | "mp3", key: string) => {
      const downloadKey = `${format}:${key}`;
      if (downloading === downloadKey) {
        event.preventDefault();
        return;
      }
      reportExport({ format, stem: key });
      setDownloading(downloadKey);
      if (downloadTimer.current !== null) window.clearTimeout(downloadTimer.current);
      downloadTimer.current = window.setTimeout(() => {
        downloadTimer.current = null;
        setDownloading(null);
      }, 1600);
    },
    [downloading],
  );

  const showDuration = useCallback((next: File) => {
    const url = URL.createObjectURL(next);
    const probe = new Audio();
    probe.preload = "metadata";
    probe.src = url;
    probe.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(probe.duration)) setFileSeconds(probe.duration);
      URL.revokeObjectURL(url);
    });
    probe.addEventListener("error", () => URL.revokeObjectURL(url));
  }, []);

  const pickFiles = useCallback(
    (list: File[]) => {
      resetResult();
      setProgress(null);
      setPhase("idle");
      const trimmed = list.slice(0, Math.max(1, maxBatch));
      setFiles(trimmed);
      setFileSeconds(0);
      if (trimmed[0]) {
        showDuration(trimmed[0]);
      }
      if (list.length > trimmed.length) {
        setNotice(formatMessage(t.toolBatchHint, { max: trimmed.length }));
      }
    },
    [maxBatch, resetResult, showDuration, t.toolBatchHint],
  );

  const loadSample = useCallback(async () => {
    setSampleError(false);
    setSampleLoading(true);
    try {
      const response = await fetch("/samples/karaoke-sample.mp3");
      if (!response.ok) throw new Error(`sample ${response.status}`);
      const blob = await response.blob();
      pickFiles([new File([blob], "karaoke-sample.mp3", { type: "audio/mpeg" })]);
    } catch {
      setSampleError(true);
    } finally {
      setSampleLoading(false);
    }
  }, [pickFiles]);

  const fail = useCallback((message: string) => {
    setError(message);
    setPhase("error");
    setProgress(null);
    setCloudStageLabel(null);
  }, []);

  // AI run progress: model download ticks carry the byte counters and keep
  // the stall watchdog alive; the first separating tick ends the model phase.
  const onAiProgress = useCallback((p: AiProgress) => {
    modelTickRef.current = performance.now();
    setModelTimedOut(false);
    if (typeof p.modelLoadedBytes === "number") {
      setModelDownload({ loaded: p.modelLoadedBytes, total: p.modelTotalBytes ?? 0 });
    } else {
      setModelDownload(null);
      setModelLoadActive(false);
    }
    setProgress(p);
  }, []);

  // Heartbeats from a download owned by the background prewarm while this
  // run waits on the shared session — same watchdog effect, same counters.
  const onModelTick = useCallback((tick: AiModelTick) => {
    modelTickRef.current = performance.now();
    setModelTimedOut(false);
    if (typeof tick.loadedBytes === "number" && (tick.totalBytes ?? 0) > 0) {
      setModelDownload({ loaded: tick.loadedBytes, total: tick.totalBytes as number });
      setModelLoadActive(true);
    }
  }, []);

  const startMp3 = useCallback((runId: number, key: string, channels: Float32Array[], sampleRate: number) => {
    const jobKey = `${runId}:${key}`;
    if (!channels[0]?.length || mp3Jobs.current.has(jobKey)) return;
    mp3Jobs.current.add(jobKey);
    const patchLanes = (lanes: Lane[], patch: Partial<Lane>) =>
      lanes.map((item) => (item.key === key ? { ...item, ...patch } : item));
    setOutcome((prev) => (prev && prev.runId === runId ? { ...prev, lanes: patchLanes(prev.lanes, { mp3Working: true }) } : prev));
    setBatchItems((prev) =>
      prev.map((row) =>
        row.outcome && row.outcome.runId === runId
          ? { ...row, outcome: { ...row.outcome, lanes: patchLanes(row.outcome.lanes, { mp3Working: true }) } }
          : row,
      ),
    );
    void (async () => {
      try {
        const mp3 = await encodeMp3(channels, sampleRate, 192);
        if (runIdRef.current < runId) return;
        const mp3Url = URL.createObjectURL(mp3);
        urls.current.push(mp3Url);
        setOutcome((prev) =>
          prev && prev.runId === runId
            ? { ...prev, lanes: patchLanes(prev.lanes, { mp3, mp3Url, mp3Working: false }) }
            : prev,
        );
        setBatchItems((prev) =>
          prev.map((row) =>
            row.outcome && row.outcome.runId === runId
              ? { ...row, outcome: { ...row.outcome, lanes: patchLanes(row.outcome.lanes, { mp3, mp3Url, mp3Working: false }) } }
              : row,
          ),
        );
      } catch {
        setOutcome((prev) =>
          prev && prev.runId === runId
            ? { ...prev, lanes: patchLanes(prev.lanes, { mp3Working: false }) }
            : prev,
        );
        setBatchItems((prev) =>
          prev.map((row) =>
            row.outcome && row.outcome.runId === runId
              ? { ...row, outcome: { ...row.outcome, lanes: patchLanes(row.outcome.lanes, { mp3Working: false }) } }
              : row,
          ),
        );
      } finally {
        mp3Jobs.current.delete(jobKey);
      }
    })();
  }, []);

  const runCloudSingle = useCallback(
    async (targetFile: File, onFrac: (frac: number, label: string) => void): Promise<SplitOutcome> => {
      const started = performance.now();
      onFrac(0.08, t.toolStageCloudUpload);
      const mime = inferAudioMime(targetFile);
      const uploadFile = targetFile.type === mime ? targetFile : new File([targetFile], targetFile.name, { type: mime });
      const form = new FormData();
      form.append("file", uploadFile);
      form.append("stems", stems);
      const idemKey = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const createRes = await fetch("/api/split/cloud", {
        method: "POST",
        credentials: "same-origin",
        headers: { "idempotency-key": idemKey },
        body: form,
      });
      const createBody = await createRes.json().catch(() => null);
      if (!createRes.ok) {
        const code = String(createBody?.error ?? "");
        if (createRes.status === 401 || code === "not_signed_in") throw new Error(t.toolErrorCloudSignIn);
        if (createRes.status === 403 || code === "upgrade_required") throw new Error(t.toolErrorCloudSignIn);
        if (createRes.status === 429 || code === "allowance_exhausted") throw new Error(t.toolErrorCloudAllowance);
        if (createRes.status === 503 || code === "replicate_not_connected" || code === "cloud_not_connected") {
          throw new Error(t.toolErrorCloudUnavailable);
        }
        throw new Error(createBody?.detail || t.toolErrorCloudFailed);
      }
      const jobId = String(createBody?.job?.id ?? "");
      if (!jobId) throw new Error(t.toolErrorCloudFailed);

      const pollStart = Date.now();
      let job = createBody.job;
      let pollTick = 0;
      while (job.status === "queued" || job.status === "running") {
        if (stopRef.current) throw new StopError();
        if (Date.now() - pollStart > CLOUD_MAX_WAIT_MS) throw new Error(t.toolErrorCloudFailed);
        pollTick += 1;
        onFrac(Math.min(0.84, 0.2 + pollTick * 0.05), t.toolStageCloudRunning);
        const pollDelay = pollTick <= 5 ? CLOUD_POLL_START_MS : CLOUD_POLL_MAX_MS;
        await new Promise((resolve) => setTimeout(resolve, pollDelay));
        if (stopRef.current) throw new StopError();
        const pollRes = await fetch(`/api/split/cloud/${encodeURIComponent(jobId)}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        const pollBody = await pollRes.json().catch(() => null);
        if (!pollRes.ok || !pollBody?.job) throw new Error(t.toolErrorCloudFailed);
        job = pollBody.job;
      }
      if (job.status !== "done" || !Array.isArray(job.urls) || job.urls.length === 0) {
        throw new Error(t.toolErrorCloudFailed);
      }

      onFrac(0.88, t.toolStageWrite);
      const stemUrls = job.urls as { label: string; url: string }[];
      if (stems === "6") {
        const labels = new Set(stemUrls.map(({ label }) => slug(label)));
        if (stemUrls.length !== 6 || !["vocals", "drums", "bass", "other", "guitar", "piano"].every(key => labels.has(key))) {
          throw new Error(t.toolErrorCloudFailed);
        }
      }
      const lanes: Lane[] = [];
      let sampleRate = 44100;
      let duration = 0;
      let totalEnergy = 0;
      let vocalEnergy = 0;

      for (const entry of stemUrls) {
        if (stopRef.current) throw new StopError();
        const res = await fetch(entry.url, { credentials: "same-origin" });
        if (!res.ok) throw new Error(t.toolErrorCloudFailed);
        const wavBlob = await res.blob();
        const wavUrl = URL.createObjectURL(wavBlob);
        urls.current.push(wavUrl);
        const decoded = await decodeCloudStem(wavBlob);
        const channels = decoded?.channels ?? [];
        const laneEnergy = energyOf(channels);
        totalEnergy += laneEnergy;
        const key = slug(entry.label);
        if (key === "vocals") vocalEnergy = laneEnergy;
        if (decoded) {
          sampleRate = decoded.sampleRate;
          if (decoded.duration > duration) duration = decoded.duration;
        } else if (duration === 0) {
          const headerDur = readWavDuration(await wavBlob.arrayBuffer().catch(() => new ArrayBuffer(0)));
          if (headerDur) duration = headerDur;
        }
        lanes.push({
          key,
          name: entry.label,
          channels,
          peaks: peaksOf(channels),
          energy: laneEnergy,
          wav: wavBlob,
          wavUrl,
          mp3: null,
          mp3Url: null,
          mp3Working: false,
        });
      }

      const seconds = (performance.now() - started) / 1000;
      const share = totalEnergy > 0 ? (vocalEnergy / totalEnergy) * 100 : 0;
      const runId = ++runIdRef.current;
      return {
        runId,
        fileName: targetFile.name,
        lanes,
        seconds,
        sampleRate,
        duration,
        share,
        source: "cloud",
      };
    },
    [stems, t],
  );

  const runSplit = useCallback(async () => {
    if (!file) {
      setError(t.toolErrorNotReady);
      inputRef.current?.focus();
      return;
    }
    if (cloud && !cloudReady) {
      setError(isPaid ? t.toolErrorCloudUnavailable : t.toolErrorCloudSignIn);
      return;
    }

    resetResult();
    stopRef.current = false;
    const runToken = ++runTokenRef.current;
    reportTaskStart({ stems, source: cloud ? "cloud" : "device" });
    setPhase("reading");
    setProgress({ stage: "separating", frac: 0.02 });
    toolRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });

    if (cloud) {
      setPhase("working");
      const queue: BatchItem[] = files.map((f, idx) => ({
        id: `${idx}-${f.name}`,
        file: f,
        status: "waiting",
      }));
      setBatchItems(queue);
      let lastOutcome: SplitOutcome | null = null;
      let anyError: string | null = null;

      for (let i = 0; i < queue.length; i++) {
        if (stopRef.current) {
          setPhase("idle");
          setProgress(null);
          setCloudStageLabel(null);
          setNotice(t.toolStopped);
          return;
        }
        const item = queue[i];
        setBatchItems((prev) =>
          prev.map((row, idx) => (idx === i ? { ...row, status: "running" } : row)),
        );
        try {
          const result = await runCloudSingle(item.file, (frac, label) => {
            const overall = (i + frac) / queue.length;
            setProgress({ stage: "separating", frac: overall });
            setCloudStageLabel(queue.length > 1 ? `${label} (${i + 1}/${queue.length})` : label);
          });
          lastOutcome = result;
          setOutcome(result);
          setBatchItems((prev) =>
            prev.map((row, idx) => (idx === i ? { ...row, status: "done", outcome: result } : row)),
          );
          reportTaskComplete({ stems, seconds: Math.round(result.seconds), source: "cloud" });
          const primary = ["instrumental", "vocals"]
            .map((key) => result.lanes.find((lane) => lane.key === key))
            .filter((lane): lane is Lane => Boolean(lane && lane.channels[0]?.length))
            .slice(0, MAX_MP3_STEMS);
          for (const lane of primary) startMp3(result.runId, lane.key, lane.channels, result.sampleRate);
        } catch (err) {
          if (err instanceof StopError) {
            setPhase("idle");
            setProgress(null);
            setCloudStageLabel(null);
            setNotice(t.toolStopped);
            return;
          }
          const msg = err instanceof Error ? err.message : t.toolErrorCloudFailed;
          anyError = msg;
          setBatchItems((prev) =>
            prev.map((row, idx) => (idx === i ? { ...row, status: "error", error: msg } : row)),
          );
        }
      }

      void refreshPlanAndCloud();
      setCloudStageLabel(null);
      if (lastOutcome) {
        setProgress({ stage: "finishing", frac: 1 });
        setPhase("done");
        setPositions({});
        if (anyError) setNotice(anyError);
      } else {
        fail(anyError ?? t.toolErrorCloudFailed);
      }
      return;
    }

    const started = performance.now();
    let left: Float32Array;
    let right: Float32Array;
    try {
      const decoded = await decodeAudio(file);
      if (decoded.duration > FREE_LIMIT_SECONDS + 1) {
        const mins = Math.max(9, Math.round(decoded.duration / 60));
        setLimitMinutes(mins);
        fail(formatMessage(t.toolErrorTooLong, { minutes: mins }));
        return;
      }
      left = decoded.left;
      right = decoded.right;
    } catch (err) {
      if (err instanceof NotAudioError) {
        const message = err.message.replace(/^not_audio:\s*/, "");
        if (/took too long/i.test(message)) {
          fail(t.toolErrorDecodeSlow);
          return;
        }
        fail(t.toolErrorDecode);
        return;
      }
      fail(t.toolErrorDecode);
      return;
    }
    if (stopRef.current) {
      setPhase("idle");
      setProgress(null);
      setNotice(t.toolStopped);
      return;
    }
    let mixEnergy = 0;
    for (let i = 0; i < left.length; i += 2) mixEnergy += left[i] * left[i] + right[i] * right[i];

    setPhase("working");
    let result: { names: string[]; channels: Float32Array[]; sampleRate: number; wavs?: Map<string, Blob> };
    try {
      if (ai) {
        const handlePreview = (preview: AiPreview) => {
          if (stopRef.current) return;
          const instIdx = preview.names.indexOf("instrumental");
          const vocIdx = preview.names.indexOf("vocals");
          if (instIdx < 0 || vocIdx < 0) return;
          const instWav = encodeWav([preview.channels[instIdx * 2], preview.channels[instIdx * 2 + 1]], preview.sampleRate);
          const vocWav = encodeWav([preview.channels[vocIdx * 2], preview.channels[vocIdx * 2 + 1]], preview.sampleRate);
          const instUrl = URL.createObjectURL(instWav);
          const vocUrl = URL.createObjectURL(vocWav);
          urls.current.push(instUrl, vocUrl);
          setPreviewTrack("instrumental");
          setPreviewPos(0);
          setLivePreview({ duration: preview.duration, instUrl, vocUrl });
        };
        // Arm the stall watchdog with a fresh tick, then surface the model
        // download's real bytes through onAiProgress while it runs.
        modelTickRef.current = performance.now();
        setModelLoadActive(true);
        try {
          result = await separateAI(left, right, localStems, () => stopRef.current, onAiProgress, {
            quality: aiQuality,
            onPreview: handlePreview,
            onModelTick,
          });
        } finally {
          setModelLoadActive(false);
          setModelDownload(null);
        }
      } else {
        const worker = createSplitWorker();
        if (worker) {
          const job = runSplitJob(worker, left, right, localStems, { onProgress: (p) => setProgress(p) });
          quickStopRef.current = job.stop;
          try {
            result = await job.done;
          } finally {
            quickStopRef.current = null;
            try {
              worker.terminate();
            } catch {
              /* ignore */
            }
          }
        } else {
          result = await separate(left, right, {
            stems: localStems,
            shouldStop: () => stopRef.current,
            onProgress: (p) => setProgress(p),
          });
        }
      }
    } catch (err) {
      // A retry or faster-mode switch replaced this run; let its state win.
      if (runTokenRef.current !== runToken) return;
      if (err instanceof StopError) {
        setPhase("idle");
        setProgress(null);
        setNotice(t.toolStopped);
        return;
      }
      fail(ai ? t.toolErrorAi : t.toolErrorGeneric);
      return;
    }
    if (runTokenRef.current !== runToken) return;
    const seconds = (performance.now() - started) / 1000;
    stopPreview();
    setLivePreview(null);
    setPhase("encoding");
    setProgress({ stage: "finishing", frac: 0.97 });

    const names = result.names;
    const laneChannels: { key: string; name: string; channels: Float32Array[] }[] = names.map((name, lane) => ({
      key: slug(name),
      name,
      channels: [result.channels[lane * 2], result.channels[lane * 2 + 1]],
    }));

    if (!laneChannels.some((lane) => lane.key === "instrumental")) {
      const rest = laneChannels.filter((lane) => lane.key !== "vocals");
      const base = result.channels[0];
      const instrumentalLeft = new Float32Array(base.length);
      const instrumentalRight = new Float32Array(base.length);
      for (const lane of rest) {
        for (let i = 0; i < base.length; i++) {
          instrumentalLeft[i] += lane.channels[0][i] ?? 0;
          instrumentalRight[i] += lane.channels[1][i] ?? 0;
        }
      }
      const vocalIndex = laneChannels.findIndex((lane) => lane.key === "vocals");
      const insertion = vocalIndex >= 0 ? vocalIndex + 1 : 0;
      laneChannels.splice(insertion, 0, {
        key: "instrumental",
        name: t.toolStemInstrumental,
        channels: [instrumentalLeft, instrumentalRight],
      });
    }

    const vocalLane = laneChannels.find((lane) => lane.key === "vocals");
    const share = mixEnergy > 0 && vocalLane ? (energyOf(vocalLane.channels) / mixEnergy) * 100 : 0;

    const built: Lane[] = laneChannels.map((lane) => {
      const wav = result.wavs?.get(lane.name) ?? encodeWav(lane.channels, result.sampleRate);
      const wavUrl = URL.createObjectURL(wav);
      urls.current.push(wavUrl);
      return {
        key: lane.key,
        name: lane.name,
        channels: lane.channels,
        peaks: peaksOf(lane.channels),
        energy: energyOf(lane.channels),
        wav,
        wavUrl,
        mp3: null,
        mp3Url: null,
        mp3Working: false,
      };
    });

    const duration = built[0]?.channels[0]?.length ? built[0].channels[0].length / result.sampleRate : 0;
    const runId = ++runIdRef.current;
    setOutcome({
      runId,
      fileName: file.name,
      lanes: built,
      seconds,
      sampleRate: result.sampleRate,
      duration,
      share,
      source: "device",
    });
    setProgress({ stage: "finishing", frac: 1 });
    setPhase("done");
    reportTaskComplete({ stems, seconds: Math.round(seconds), source: "device" });
    setPositions({});

    const primary = ["instrumental", "vocals"]
      .map((key) => built.find((lane) => lane.key === key))
      .filter((lane): lane is Lane => Boolean(lane))
      .slice(0, MAX_MP3_STEMS);
    for (const lane of primary) startMp3(runId, lane.key, lane.channels, result.sampleRate);
  }, [ai, aiQuality, cloud, cloudReady, fail, file, files, isPaid, localStems, onAiProgress, onModelTick, refreshPlanAndCloud, resetResult, runCloudSingle, startMp3, stems, stopPreview, t]);

  // Retry and faster-mode handlers fire after a state-changing timeout, so
  // they call the latest runSplit through a ref instead of a stale closure.
  useEffect(() => {
    runSplitRef.current = runSplit;
  }, [runSplit]);

  const requestMp3 = useCallback(
    (key: string) => {
      const lane = outcome?.lanes.find((item) => item.key === key);
      if (!outcome || !lane || lane.mp3Url || !lane.channels[0]?.length) return;
      mp3Pending.current.add(`${outcome.runId}:${key}`);
      startMp3(outcome.runId, key, lane.channels, outcome.sampleRate ?? 44100);
    },
    [outcome, startMp3],
  );

  useEffect(() => {
    if (!outcome) return;
    const lanes = outcome.lanes;
    for (const lane of lanes) {
      const pendingKey = `${outcome.runId}:${lane.key}`;
      if (!lane.mp3Url || !mp3Pending.current.has(pendingKey)) continue;
      mp3Pending.current.delete(pendingKey);
      const anchor = document.createElement("a");
      anchor.href = lane.mp3Url;
      const baseName = outcome.fileName || file?.name || "song";
      anchor.download = `${baseName.replace(/\.[^.]+$/, "")} - ${lane.name}.mp3`;
      reportExport({ format: "mp3", stem: lane.key });
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }
  }, [outcome, file]);

  const stop = useCallback(() => {
    stopRef.current = true;
    quickStopRef.current?.();
    quickStopRef.current = null;
  }, []);

  // Retry the model load from a clean slate: the warm worker (and whatever
  // wedged its download or session) is disposed, then the same song runs
  // again through the unchanged main path.
  const retryModelLoad = useCallback(() => {
    stopRef.current = true;
    disposeAIWorker();
    const token = ++runTokenRef.current;
    window.setTimeout(() => {
      if (runTokenRef.current !== token) return;
      stopRef.current = false;
      void runSplitRef.current();
    }, 200);
  }, []);

  // Optional fallback for a stalled load only: switch to the faster mode and
  // run the same song with it. The main AI model stays the default path.
  const useFasterMode = useCallback(() => {
    stopRef.current = true;
    disposeAIWorker();
    const token = ++runTokenRef.current;
    const next: SplitMode = mode === "ai-hd" ? "ai" : "quick";
    window.setTimeout(() => {
      if (runTokenRef.current !== token) return;
      setMode(next);
      stopRef.current = false;
      void runSplitRef.current();
    }, 200);
  }, [mode]);

  const togglePlay = useCallback((key: string) => {
    const el = audioRefs.current[key];
    if (!el) return;
    if (el.paused) {
      for (const [otherKey, other] of Object.entries(audioRefs.current)) {
        if (otherKey !== key && other && !other.paused) other.pause();
      }
      void el.play().then(() => setPlaying(key)).catch(() => setPlaying(null));
    } else {
      el.pause();
      setPlaying(null);
    }
  }, []);

  const onSeek = useCallback((key: string, value: number) => {
    const el = audioRefs.current[key];
    if (!el) return;
    el.currentTime = value;
    setPositions((prev) => ({ ...prev, [key]: value }));
  }, []);

  const duration = outcome?.duration ?? 0;
  const overFreeLimit = !cloud && !isPaid && fileSeconds > FREE_LIMIT_SECONDS + 1;
  const activeLimitMinutes = limitMinutes ?? (overFreeLimit ? Math.max(9, Math.round(fileSeconds / 60)) : null);

  const etaSeconds = progress?.etaSec && progress.etaSec > 0 ? Math.max(1, Math.round(progress.etaSec)) : null;
  const barFrac = Math.max(0, Math.min(1, progress?.frac ?? 0));
  // Readable download feedback while the AI model loads (percent + MB) —
  // the static "Loading AI model…" alone is what the stalled session in the
  // field report sat through for almost six minutes.
  const modelProgressText =
    modelLoadActive && modelDownload && modelDownload.total > 0
      ? `${Math.min(99, Math.floor((modelDownload.loaded / modelDownload.total) * 100))} % · ${(
          modelDownload.loaded / 1048576
        ).toFixed(1)} / ${Math.round(modelDownload.total / 1048576)} MB`
      : null;
  const chips = ai
    ? [t.toolStepRead, t.toolStepModel, t.toolStepSeparate, t.toolStepWrite]
    : [t.toolStepRead, t.toolStepAnalyse, t.toolStepMasks, t.toolStepSeparate, t.toolStepWrite];
  const chipNow = ai
    ? phase === "reading"
      ? 0
      : phase === "encoding"
        ? 3
        : barFrac < 0.2
          ? 1
          : 2
    : phase === "reading"
      ? 0
      : phase === "encoding"
        ? 4
        : barFrac < 0.13
          ? 1
          : barFrac < 0.55
            ? 2
            : 3;
  const stageText =
    phase === "reading"
      ? t.toolStageRead
      : phase === "encoding"
        ? t.toolStageWrite
        : cloud && cloudStageLabel
          ? cloudStageLabel
          : ai && phase === "working"
            ? barFrac < 0.2
              ? t.toolStageAiLoading
              : t.toolStageAiSeparating
            : chipNow === 1
              ? t.toolStageAnalyse
              : chipNow === 2
                ? t.toolStageMasks
                : t.toolWorkingStage;
  const etaText = etaSeconds
    ? etaSeconds >= 90
      ? formatMessage(t.toolEtaMinutes, { minutes: Math.round(etaSeconds / 60) })
      : etaSeconds === 1
        ? t.toolEtaOne
        : formatMessage(t.toolEta, { seconds: etaSeconds })
    : barFrac >= 1 || phase === "encoding"
      ? t.toolEtaFinishing
      : cloud
        ? t.toolEtaCloud
        : ai
          ? t.toolEtaAi
          : t.toolEtaPending;

  const modeHint = cloud
    ? isPaid
      ? cloudStatus.loaded && !cloudReady
        ? t.toolHintCloudUnavailable
        : `${t.toolHintCloud}${maxBatch > 1 ? ` ${formatMessage(t.toolBatchHint, { max: maxBatch })}` : ""}`
      : t.toolHintCloudUpgrade
    : mode === "ai-hd"
      ? t.toolHintAiHd
      : mode === "ai"
        ? t.toolHintAi
        : t.toolHintQuick;

  const cloudOptionLabel =
    isPaid && planLimits
      ? formatMessage(t.toolModeCloudReady, { remaining: planLimits.cloud_runs_remaining })
      : t.toolModeCloud;

  const stemLabel = (key: string) => {
    switch (key) {
      case "vocals":
        return t.toolStemVocals;
      case "instrumental":
        return t.toolStemInstrumental;
      case "drums":
        return t.toolStemDrums;
      case "bass":
        return t.toolStemBass;
      case "guitar":
        return t.toolStemGuitar;
      case "piano":
        return t.toolStemPiano;
      default:
        return t.toolStemOther;
    }
  };

  const baseDownloadName = (outcome?.fileName || file?.name || "song").replace(/\.[^.]+$/, "");

  return (
    <PaywallMoments>
      <div
        className="st-card"
        ref={toolRef}
        data-state={phase}
        data-capability="stem-separation"
        data-operation="stem-separation"
      >
        <div className="st-inner" data-capability="split-measurement" data-operation="split-measurement">
          <div className="st-input">
            <label
              className={`st-drop${dragging ? " is-dragging" : ""}${file ? " has-file" : ""}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                const dropped = Array.from(event.dataTransfer.files ?? []);
                if (dropped.length) pickFiles(dropped);
              }}
            >
              <input
                ref={inputRef}
                className="st-file-input"
                type="file"
                multiple={maxBatch > 1}
                accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
                data-tool-input="song"
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? []);
                  pickFiles(picked);
                }}
              />
              {file ? (
                <span className="st-file-row">
                  <span className="st-file-name">
                    {files.length > 1 ? `${files.length} files · ${file.name}…` : file.name}
                  </span>
                  <span className="st-file-meta">
                    {fileSeconds > 0 ? `${formatClock(fileSeconds)} · ` : ""}
                    {cloud ? `cloud (up to ${maxFileMinutes} min)` : t.toolFileOnDevice}
                  </span>
                </span>
              ) : (
                <>
                  <span className="st-drop-icon" aria-hidden="true">
                    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 16V4" />
                      <path d="m6 10 6-6 6 6" />
                      <path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
                    </svg>
                  </span>
                  <span className="st-drop-title">{t.toolDropTitle}</span>
                  <span className="st-drop-hint">
                    {cloud && isPaid
                      ? `MP3, WAV, M4A or OGG up to ${maxFileMinutes} minutes (batch up to ${maxBatch}).`
                      : t.toolDropHint}
                  </span>
                </>
              )}
              <span className="st-choose">{file ? t.toolChooseFile.replace("Choose", "Replace") : t.toolChooseFile}</span>
            </label>

            {!outcome && !working ? (
              <div className="st-demo" data-instant-demo>
                <audio
                  ref={(el) => {
                    demoAudioRefs.current.original = el;
                  }}
                  preload="none"
                  onLoadedMetadata={(e) => {
                    if (Number.isFinite(e.currentTarget.duration)) setDemoDur(e.currentTarget.duration);
                  }}
                  onTimeUpdate={(e) => {
                    if (demoTrack === "original") setDemoPos(e.currentTarget.currentTime);
                  }}
                  onEnded={() => {
                    stopDemo();
                    setDemoPos(0);
                  }}
                />
                <audio
                  ref={(el) => {
                    demoAudioRefs.current.instrumental = el;
                  }}
                  preload="none"
                  onTimeUpdate={(e) => {
                    if (demoTrack === "instrumental") setDemoPos(e.currentTarget.currentTime);
                  }}
                  onEnded={() => {
                    stopDemo();
                    setDemoPos(0);
                  }}
                />
                <audio
                  ref={(el) => {
                    demoAudioRefs.current.vocals = el;
                  }}
                  preload="none"
                  onTimeUpdate={(e) => {
                    if (demoTrack === "vocals") setDemoPos(e.currentTarget.currentTime);
                  }}
                  onEnded={() => {
                    stopDemo();
                    setDemoPos(0);
                  }}
                />
                <div className="st-demo-meta">
                  <button
                    type="button"
                    className="st-demo-play"
                    aria-label={demoPlaying ? t.toolDemoPause : t.toolDemoPlay}
                    aria-pressed={demoPlaying}
                    onClick={toggleDemoPlay}
                  >
                    {demoPlaying ? (
                      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                        <rect x="3" y="2.5" width="3.6" height="11" rx="1" fill="currentColor" />
                        <rect x="9.4" y="2.5" width="3.6" height="11" rx="1" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4 2.6v10.8a.6.6 0 0 0 .92.5l8.4-5.4a.6.6 0 0 0 0-1L4.92 2.1A.6.6 0 0 0 4 2.6Z" fill="currentColor" />
                      </svg>
                    )}
                  </button>
                  <div className="st-demo-text">
                    <span className="st-demo-title">{t.toolDemoTitle}</span>
                    <span className="st-demo-time">
                      {formatClock(demoPos)} / {formatClock(demoDur)}
                    </span>
                  </div>
                </div>
                <div className="st-demo-tabs" role="tablist" aria-label={t.toolDemoTitle}>
                  {(
                    [
                      ["original", t.toolDemoOriginal],
                      ["instrumental", t.toolDemoInstrumental],
                      ["vocals", t.toolDemoVocals],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={demoTrack === key}
                      className={`st-demo-tab${demoTrack === key ? " is-active" : ""}`}
                      onClick={() => startDemoOnTrack(key, true)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="st-sample" data-product-demo="public-sample">
              <button
                type="button"
                className="st-quiet st-sample-btn"
                data-demo-sample
                onClick={() => void loadSample()}
                disabled={working || sampleLoading}
              >
                {sampleLoading ? t.toolSampleLoading : t.toolTrySample}
              </button>
              {sampleError ? (
                <p className="st-error" role="alert">
                  {t.toolSampleError}
                </p>
              ) : null}
            </div>

            <div className="st-row">
              <div className="st-field">
                <label htmlFor="split-mode" className="st-label">{t.toolModeLabel}</label>
                <select
                  id="split-mode"
                  value={mode}
                  disabled={working}
                  onChange={(e) => {
                    const next = e.target.value as SplitMode;
                    setMode(next);
                    if (next !== "cloud" && selection === "6") setStems("4");
                    if (next !== "cloud" && files.length > 1) setFiles(files.slice(0, 1));
                    resetResult();
                    setPhase("idle");
                  }}
                >
                  <option value="ai">{t.toolModeAi}</option>
                  <option value="ai-hd">{t.toolModeAiHd}</option>
                  <option value="quick">{t.toolModeQuick}</option>
                  <option value="cloud">{cloudOptionLabel}</option>
                </select>
              </div>
              <div className="st-field">
                <span className="st-label" id="stems-label">
                  {t.toolStemsLabel}
                </span>
                <select
                  id="stems"
                  name="stems"
                  aria-label={t.toolStemsLabel}
                  data-tool-input="stems"
                  value={stems}
                  disabled={working}
                  onChange={(event) => {
                    const next = canSplitSix && event.target.value === "6" ? "6" : event.target.value === "4" ? "4" : "2";
                    setStems(next);
                    if (outcome) resetResult();
                  }}
                >
                  <option value="2">{t.toolStems2}</option>
                  <option value="4">{t.toolStems4}</option>
                  {canSplitSix && <option value="6">{t.toolStems6}</option>}
                </select>
              </div>
              {file ? (
                <button type="button" className="st-quiet" onClick={() => pickFiles([])} disabled={working}>
                  {t.toolFileRemove}
                </button>
              ) : null}
            </div>
            <p className="st-mode-hint">{modeHint}</p>

            {cloud && !isPaid ? (
              <div className="st-paywall-slot">
                <OfferCard
                  moment="return"
                  offer={makerOffer}
                  title={t.toolPaywallCloudTitle}
                  bullets={[t.toolPaywallBullet1, t.toolPaywallBullet2, t.toolPaywallBullet3]}
                  workaround={t.toolPaywallWorkaround}
                />
                <button
                  type="button"
                  className="st-secondary"
                  onClick={() => {
                    setMode("ai");
                    resetResult();
                    setPhase("idle");
                  }}
                >
                  {t.toolPaywallSwitchLocal}
                </button>
              </div>
            ) : null}

            {activeLimitMinutes !== null && !isPaid && !cloud ? (
              <div className="st-paywall-slot">
                <LimitCard
                  offer={makerOffer}
                  title={formatMessage(t.toolPaywallLimitTitle, { minutes: activeLimitMinutes })}
                  limit={{ free: 8, paid: 20, unit: "minute" }}
                  freeLabel={t.toolFreeLabel}
                  paidLabel={t.toolPaidLabel}
                  workaround={t.toolPaywallLimitWorkaround}
                />
              </div>
            ) : null}

            <button
              type="button"
              data-tool-start
              data-tool-primary
              data-jtbd-action
              className={`st-primary${file ? " is-ready" : " is-idle"}`}
              aria-disabled={!file}
              aria-busy={working || undefined}
              onClick={() => {
                // Always responsive on a readable input: during a split a
                // click re-drives it — retry once the model load has visibly
                // stalled, otherwise cancel (same stopped copy as before).
                if (working) {
                  if (ai && modelTimedOut) retryModelLoad();
                  else stop();
                  return;
                }
                void runSplit();
              }}
            >
              {working
                ? ai && modelTimedOut
                  ? AI_MODEL_RETRY
                  : t.toolStartWorking
                : file
                  ? cloud
                    ? files.length > 1
                      ? formatMessage(t.toolStartCloudBatch, { count: files.length })
                      : t.toolStartCloud
                    : t.toolStartReady
                  : t.toolStartIdle}
            </button>

            {notice ? (
              <p className="st-notice" role="status">
                {notice}
              </p>
            ) : null}
            {error ? (
              <div className="st-error-row">
                <p className="st-error" role="alert">
                  {error}
                </p>
                {file ? (
                  <button type="button" className="st-secondary" data-tool-retry onClick={() => void runSplit()}>
                    {t.toolTryAgain}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="st-output" data-tool-output aria-live="polite">
            {working ? (
              <div className="st-working">
                <p className="st-stage">
                  {stageText}
                  {modelProgressText ? ` · ${modelProgressText}` : ""}
                </p>
                <div
                  className="st-bar"
                  role="progressbar"
                  aria-label={t.toolProgressLabel}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(barFrac * 100)}
                  aria-valuetext={modelProgressText ?? undefined}
                >
                  <span style={{ width: `${Math.max(4, barFrac * 100)}%` }} />
                </div>
                <div className="st-working-foot">
                  <span className="st-wait" aria-live="off">
                    <span className="st-eta">{etaText}</span>
                    <span className="st-elapsed">{formatMessage(t.toolElapsed, { time: formatClock(elapsedSec) })}</span>
                  </span>
                  <button type="button" className="st-secondary" onClick={stop}>
                    {t.toolCancel}
                  </button>
                </div>
                {ai && modelTimedOut ? (
                  <div
                    className="st-model-stall"
                    role="alert"
                    style={{
                      margin: "10px 0 0",
                      padding: "10px 12px",
                      border: "1px solid color-mix(in srgb, currentColor 25%, transparent)",
                      borderRadius: "10px",
                      display: "grid",
                      gap: "8px",
                    }}
                  >
                    <p className="st-error" style={{ margin: 0 }}>
                      {formatMessage(AI_MODEL_STALLED, { seconds: Math.round(MODEL_STALL_MS / 1000) })}
                    </p>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button type="button" className="st-secondary" data-tool-retry onClick={retryModelLoad}>
                        {AI_MODEL_RETRY}
                      </button>
                      <button type="button" className="st-secondary" onClick={useFasterMode}>
                        {mode === "ai-hd" ? t.toolModeAi : t.toolModeQuick}
                      </button>
                    </div>
                  </div>
                ) : null}
                {livePreview ? (
                  <div className="st-live-preview" data-live-preview>
                    <audio
                      ref={(el) => {
                        previewAudioRefs.current.instrumental = el;
                      }}
                      src={livePreview.instUrl}
                      preload="auto"
                      muted={previewTrack !== "instrumental"}
                      onTimeUpdate={(e) => {
                        if (previewTrack === "instrumental") setPreviewPos(e.currentTarget.currentTime);
                      }}
                      onEnded={() => {
                        stopPreview();
                        setPreviewPos(0);
                      }}
                    />
                    <audio
                      ref={(el) => {
                        previewAudioRefs.current.vocals = el;
                      }}
                      src={livePreview.vocUrl}
                      preload="auto"
                      muted={previewTrack !== "vocals"}
                      onTimeUpdate={(e) => {
                        if (previewTrack === "vocals") setPreviewPos(e.currentTarget.currentTime);
                      }}
                      onEnded={() => {
                        stopPreview();
                        setPreviewPos(0);
                      }}
                    />
                    <div className="st-demo-meta">
                      <button
                        type="button"
                        className="st-demo-play"
                        aria-label={previewPlaying ? t.toolPreviewPause : t.toolPreviewPlay}
                        aria-pressed={previewPlaying}
                        onClick={togglePreviewPlay}
                      >
                        {previewPlaying ? (
                          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                            <rect x="3" y="2.5" width="3.6" height="11" rx="1" fill="currentColor" />
                            <rect x="9.4" y="2.5" width="3.6" height="11" rx="1" fill="currentColor" />
                          </svg>
                        ) : (
                          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                            <path d="M4 2.6v10.8a.6.6 0 0 0 .92.5l8.4-5.4a.6.6 0 0 0 0-1L4.92 2.1A.6.6 0 0 0 4 2.6Z" fill="currentColor" />
                          </svg>
                        )}
                      </button>
                      <div className="st-demo-text">
                        <span className="st-demo-title">
                          {formatMessage(t.toolPreviewReady, { seconds: Math.round(livePreview.duration) })}
                        </span>
                        <span className="st-demo-time">
                          {formatClock(previewPos)} / {formatClock(livePreview.duration)}
                        </span>
                      </div>
                    </div>
                    <div className="st-demo-tabs" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={previewTrack === "instrumental"}
                        className={`st-demo-tab${previewTrack === "instrumental" ? " is-active" : ""}`}
                        onClick={() => switchPreviewTrack("instrumental", true)}
                      >
                        {t.toolDemoInstrumental}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={previewTrack === "vocals"}
                        className={`st-demo-tab${previewTrack === "vocals" ? " is-active" : ""}`}
                        onClick={() => switchPreviewTrack("vocals", true)}
                      >
                        {t.toolDemoVocals}
                      </button>
                    </div>
                  </div>
                ) : null}
                {!cloud ? (
                  <ol className="st-chips">
                    {chips.map((chip, index) => (
                      <li
                        key={chip}
                        className={index < chipNow ? "is-done" : index === chipNow ? "is-now" : ""}
                      >
                        {chip}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
            ) : null}

            {batchItems.length > 1 ? (
              <ul className="st-batch-list">
                {batchItems.map((item) => (
                  <li key={item.id} className={`st-batch-item is-${item.status}`}>
                    <span className="st-batch-name">{item.file.name}</span>
                    <span className="st-batch-status">
                      {item.status === "waiting"
                        ? t.toolBatchStatusWaiting
                        : item.status === "running"
                          ? t.toolBatchStatusRunning
                          : item.status === "done"
                            ? t.toolBatchStatusDone
                            : t.toolBatchStatusError}
                    </span>
                    {item.status === "done" && item.outcome ? (
                      <button
                        type="button"
                        className="st-quiet"
                        onClick={() => {
                          for (const other of Object.values(audioRefs.current)) {
                            if (other && !other.paused) other.pause();
                          }
                          setPlaying(null);
                          setPositions({});
                          setOutcome(item.outcome!);
                        }}
                      >
                        {t.toolBatchViewResult}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {!working && outcome ? (
              <div className="st-result">
                <h3 className="st-result-title">
                  {batchItems.length > 1 ? `${t.toolResultTitle} · ${outcome.fileName}` : t.toolResultTitle}
                </h3>
                <div className="st-lanes">
                  {outcome.lanes.map((lane) => {
                    const isPlaying = playing === lane.key;
                    const position = positions[lane.key] ?? 0;
                    const played = duration > 0 ? Math.min(1, position / duration) : 0;
                    return (
                      <article className="st-lane" data-stem={lane.key} key={lane.key}>
                        <div className="st-lane-head">
                          <span className="st-lane-name">{stemLabel(lane.key)}</span>
                          <span className="st-tags">
                            <span className="st-tag">WAV</span>
                            <span className="st-tag">{lane.mp3Url ? "MP3" : lane.mp3Working ? "MP3…" : "MP3"}</span>
                          </span>
                        </div>
                        <svg className="st-wave" viewBox="0 0 96 32" preserveAspectRatio="none" aria-hidden="true">
                          {lane.peaks.map((peak, index) => {
                            const h = Math.max(1.5, peak * 30);
                            return (
                              <rect
                                key={index}
                                x={index + 0.15}
                                y={(32 - h) / 2}
                                width={0.7}
                                height={h}
                                rx={0.35}
                                fill={index / lane.peaks.length <= played ? "var(--accent)" : "#B7B0B2"}
                              />
                            );
                          })}
                        </svg>
                        <audio
                          ref={(el) => {
                            audioRefs.current[lane.key] = el;
                          }}
                          src={lane.wavUrl}
                          preload="metadata"
                          onTimeUpdate={(event) => {
                            const time = event.currentTarget.currentTime;
                            setPositions((prev) => ({ ...prev, [lane.key]: time }));
                          }}
                          onEnded={() => {
                            setPlaying((current) => (current === lane.key ? null : current));
                            setPositions((prev) => ({ ...prev, [lane.key]: 0 }));
                          }}
                          onPause={() => setPlaying((current) => (current === lane.key ? null : current))}
                          onPlay={() => setPlaying(lane.key)}
                        />
                        <div className="st-transport">
                          <button
                            type="button"
                            className="st-play"
                            data-play={lane.key}
                            aria-label={formatMessage(isPlaying ? t.toolPause : t.toolPlay, { stem: stemLabel(lane.key) })}
                            aria-pressed={isPlaying}
                            onClick={() => togglePlay(lane.key)}
                          >
                            {isPlaying ? (
                              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                                <rect x="3" y="2.5" width="3.6" height="11" rx="1" fill="currentColor" />
                                <rect x="9.4" y="2.5" width="3.6" height="11" rx="1" fill="currentColor" />
                              </svg>
                            ) : (
                              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                                <path d="M4 2.6v10.8a.6.6 0 0 0 .92.5l8.4-5.4a.6.6 0 0 0 0-1L4.92 2.1A.6.6 0 0 0 4 2.6Z" fill="currentColor" />
                              </svg>
                            )}
                          </button>
                          <input
                            className="st-seek"
                            type="range"
                            min={0}
                            max={duration || 0}
                            step={0.1}
                            value={Math.min(position, duration || 0)}
                            aria-label={formatMessage(t.toolSeek, { stem: stemLabel(lane.key) })}
                            onChange={(event) => onSeek(lane.key, Number(event.target.value))}
                          />
                          <output className="st-time" data-time={lane.key}>
                            {formatClock(position)} / {formatClock(duration)}
                          </output>
                        </div>
                        <div className="st-downloads">
                          <a
                            className={`st-download${downloading === `wav:${lane.key}` ? " is-downloading" : ""}`}
                            href={lane.wavUrl}
                            download={`${baseDownloadName} - ${lane.name}.wav`}
                            data-download="wav"
                            aria-busy={downloading === `wav:${lane.key}` || undefined}
                            onClick={(event) => handleDownloadClick(event, "wav", lane.key)}
                          >
                            {downloading === `wav:${lane.key}`
                              ? formatMessage(t.toolDownloadingWav, { stem: stemLabel(lane.key) })
                              : formatMessage(t.toolDownloadWav, { stem: stemLabel(lane.key) })}
                            <span className="st-size">{Math.max(1, Math.round(lane.wav.size / 1048576))} MB</span>
                          </a>
                          {lane.mp3Url ? (
                            <a
                              className={`st-download${downloading === `mp3:${lane.key}` ? " is-downloading" : ""}`}
                              href={lane.mp3Url}
                              download={`${baseDownloadName} - ${lane.name}.mp3`}
                              data-download="mp3"
                              aria-busy={downloading === `mp3:${lane.key}` || undefined}
                              onClick={(event) => handleDownloadClick(event, "mp3", lane.key)}
                            >
                              {downloading === `mp3:${lane.key}`
                                ? formatMessage(t.toolDownloadingMp3, { stem: stemLabel(lane.key) })
                                : formatMessage(t.toolDownloadMp3, { stem: stemLabel(lane.key) })}
                              <span className="st-size">{Math.max(1, Math.round((lane.mp3?.size ?? 0) / 1048576))} MB</span>
                            </a>
                          ) : lane.channels[0]?.length ? (
                            <button
                              type="button"
                              className="st-download is-working"
                              aria-busy={lane.mp3Working || undefined}
                              onClick={() => requestMp3(lane.key)}
                            >
                              {formatMessage(lane.mp3Working ? t.toolMp3Working : t.toolDownloadMp3, {
                                stem: stemLabel(lane.key),
                              })}
                            </button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
                <dl className="st-measures">
                  <div className="st-measure">
                    <dd data-measurement="split-time">{formatMessage(t.toolSeconds, { value: Math.round(outcome.seconds) })}</dd>
                    <dt>{outcome.source === "cloud" ? "Split time in the cloud" : t.toolMeasureSplit}</dt>
                  </div>
                  <div className="st-measure">
                    <dd data-measurement="vocal-share">{formatMessage(t.toolPercent, { value: outcome.share.toFixed(1) })}</dd>
                    <dt>{t.toolMeasureShare}</dt>
                  </div>
                  <div className="st-measure">
                    <dd data-measurement="vocal-range">18–34 %</dd>
                    <dt>{t.toolMeasureRange}</dt>
                  </div>
                </dl>
                {!isPaid ? (
                  <OfferCard
                    moment="result"
                    offer={makerOffer}
                    title={t.toolPaywallResultTitle}
                    bullets={[t.toolPaywallBullet1, t.toolPaywallBullet2, t.toolPaywallBullet3]}
                    workaround={t.toolPaywallWorkaround}
                  />
                ) : null}
                <div className="st-result-foot">
                  <button
                    type="button"
                    className="st-secondary"
                    onClick={() => {
                      pickFiles([]);
                      inputRef.current?.focus();
                    }}
                  >
                    {t.toolAgain}
                  </button>
                  <p className="st-invite">
                    {t.toolFeedbackInvite}{" "}
                    <a className="st-invite-link" href="/contact/">
                      {t.toolFeedbackCta}
                    </a>
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          <details className="st-more">
            <summary>{t.toolMoreOptions}</summary>
            <p>{t.toolMoreHint}</p>
          </details>
        </div>
      </div>
    </PaywallMoments>
  );
}
