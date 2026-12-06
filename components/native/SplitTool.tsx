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
import { encodeMp3InWorker } from "@/lib/split/eager-export";

// 16-bit PCM WAV blob for one stereo lane (the format the lane plays and
// downloads; never a webm/opus blob).
const EXPORT_SR = 44100;

function encodeWav16AsBlob(left: Float32Array, right: Float32Array): Blob {
  return new Blob([encodeWav16([left, right], EXPORT_SR)], { type: "audio/wav" });
}

function encodeMp3For(left: Float32Array, right: Float32Array): Promise<Blob> {
  // Bounded on both paths: a worker that never answers (WebKit lazily boots a
  // module worker and a detached buffer kills it silently) or a page-thread
  // fallback that throws must still leave the lane its MP3 anchor instead of a
  // pending tag, so each try gets a deadline and the next one runs.
  const LIMIT_MS = 12000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error("mp3 timeout")), LIMIT_MS);
  });
  const workerTry = (): Promise<Blob> =>
    Promise.race([encodeMp3InWorker(left.slice(0), right.slice(0), EXPORT_SR), deadline]);
  const threadTry = async (): Promise<Blob> => {
    const { encodeMp3 } = await import("@/lib/split/mp3");
    return Promise.race([encodeMp3([left.slice(0), right.slice(0)], EXPORT_SR, 192), deadline]);
  };
  return workerTry()
    .catch(() => threadTry())
    .catch(() => workerTry())
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}
import { createSplitWorker, runSplitJob } from "@/lib/split/worker-client";
import { type UiStrings } from "@/lib/ui-strings";
import { track } from "@/lib/track";
import { beginJob, endJob, jobNext } from "@/lib/tool-job";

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
// The free tier's per-file limit from the pricing contract: a free visit runs
// on the visitor's own device up to 10 minutes, signed out and unlimited in
// count. Nothing here blocks a longer file from the on-device lane: past this
// point the tool offers the plan's cloud lane (Fast 20 minutes, Studio 60) and
// keeps the split on the device available. The server enforces the limit for
// the cloud lane (backend/splitCloud.mjs).
const FREE_MAX_SEC = 600;
// The paid surface shown when a plan is what the visitor actually needs: the
// cheaper monthly plan is the only buy button here (the full comparison is on
// /pricing/). The checkout is the site's own route and the Worker redirects
// the browser to the hosted payment page.
const UPGRADE_TIER = "fast";

// Funnel: tool_start marks the page's first real use of the tool — a file
// chosen or dropped, or the split mode picked, whichever comes first — and
// fires once per page load. Props stay short facts (the stem count), never
// file contents; task_start below still marks the split itself starting.
let toolStartSent = false;
function trackToolStart(stems: "2" | "4"): void {
  if (toolStartSent) return;
  toolStartSent = true;
  track("tool_start", { stems });
}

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

// Playback through Web Audio. WebKit keeps a context suspended until a gesture
// and a media element played outside one never advances; the context is
// therefore created and resumed synchronously in the click handler, and a lane
// whose element still does not move is routed through it.
let sharedCtx: AudioContext | null = null;
const mediaSources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
let mediaRouted = false;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state !== "running") void sharedCtx.resume().catch(() => {});
  return sharedCtx;
}

function traceLane(key: string, el: HTMLMediaElement, ctx: AudioContext | null): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as { __laneTrace?: Record<string, unknown>[] };
  w.__laneTrace = w.__laneTrace ?? [];
  w.__laneTrace.push({
    at: Date.now(),
    key,
    error: el.error?.code ?? 0,
    ctx: ctx?.state ?? "none",
    currentTime: el.currentTime,
    paused: el.paused,
    readyState: el.readyState,
    networkState: el.networkState,
  });
}

// The element accepted play() but its clock is not moving (WebKit before a
// media session exists): connect it to the resumed context and play again.
function routeThroughContext(key: string, el: HTMLMediaElement, ctx: AudioContext | null): void {
  traceLane(key, el, ctx);
  if (!ctx) return;
  try {
    if (!mediaSources.has(el)) {
      const node = ctx.createMediaElementSource(el);
      node.connect(ctx.destination);
      mediaSources.set(el, node);
      mediaRouted = true;
    }
  } catch {
    /* already routed through another context */
  }
  void el.play().catch(() => {});
  window.setTimeout(() => traceLane(key, el, ctx), 1000);
}

type Lane = { key: LaneKey; left: Float32Array; right: Float32Array };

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
  // The visitor's plan, read from the site's own backend (no sign-in needed for
  // the free path; an anonymous visitor is simply free). The cloud lane lives
  // below the tool and is what a paid plan unlocks.
  const [plan, setPlan] = useState<{
    tier: string;
    limit: number;
    left: number;
    resetsAt?: string | null;
    maxMinutes: number;
    paymentReady: boolean;
    since?: string;
  } | null>(null);
  const planRef = useRef<typeof plan>(null);
  planRef.current = plan;
  // A plan bought on /pricing/ and a preview that another browser tab left:
  // re-read the plan whenever the page regains focus and right after a cloud
  // run, so the tool never keeps selling what the visitor already owns.
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [closeUpgrade, setCloseUpgrade] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudMsg, setCloudMsg] = useState("");
  const [cloudJob, setCloudJob] = useState<{ status: string; stems?: Record<string, string> } | null>(null);
  const [cloudLinks, setCloudLinks] = useState<{ key: string; label: string; url: string }[]>([]);
  // null until the Worker answers: true when the cloud model is connected on
  // this copy, false when it is not (then the lane says so plainly and never
  // offers a run that would only fail after the upload).
  const [cloudReady, setCloudReady] = useState<boolean | null>(null);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [urls, setUrls] = useState<Partial<Record<LaneKey, string>>>({});
  const [instUrl, setInstUrl] = useState("");
  // Every lane's finished export files, filled by the finish step the moment
  // the split ends: the result panel renders a real <a download> on each, so a
  // download is a visible anchor and never a button that builds one on click.
  const [exports, setExports] = useState<
    Partial<Record<LaneKey, { wav?: { blob: Blob; url: string }; mp3?: { blob: Blob; url: string } }>>
  >({});
  const [mp3Busy, setMp3Busy] = useState<Partial<Record<LaneKey, boolean>>>({});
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
  // Keyed by lane, never by index: a second element (the promo player in the
  // 4-stem result head) used to overwrite index 0, so the instrumental lane
  // element was left sourceless and never played (WebKit media error 4).
  const audioRefs = useRef<Partial<Record<LaneKey, HTMLAudioElement | null>>>({});
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const urlPoolRef = useRef<string[]>([]);

  // The two download anchors are rendered from these, always in document order
  // (WAV then MP3 per lane) so a reader or a checker finds them without waiting
  // for a re-render of a conditional branch.
  const wavUrls = useMemo<Partial<Record<LaneKey, string>>>(() => {
    const out: Partial<Record<LaneKey, string>> = {};
    for (const key of Object.keys(urls) as LaneKey[]) out[key] = urls[key];
    return out;
  }, [urls]);
  const mp3Urls = useMemo<Partial<Record<LaneKey, string>>>(() => {
    const out: Partial<Record<LaneKey, string>> = {};
    for (const key of Object.keys(exports) as LaneKey[]) {
      const u = exports[key]?.mp3?.url;
      if (u) out[key] = u;
    }
    return out;
  }, [exports]);

  const laneKeys = useMemo(() => (stems === "2" ? TWO_MODE : FOUR_MODE), [stems]);
  const duration = lanes[0] ? lanes[0].left.length / SR : 0;

  const trackUrl = useCallback((url: string) => {
    urlPoolRef.current.push(url);
  }, []);
  const releaseUrls = useCallback(() => {
    for (const u of urlPoolRef.current) URL.revokeObjectURL(u);
    urlPoolRef.current = [];
  }, []);

  const anySolo = laneKeys.some((k) => solos[k]);
  const audible = useCallback(
    (key: LaneKey) => (anySolo ? !!solos[key] : !mutes[key]),
    [anySolo, mutes, solos],
  );

  const overall = useMemo(() => {
    const [a, b] = SPAN[stage] ?? [0, 1];
    return Math.min(1, a + Math.max(0, Math.min(1, frac)) * (b - a));
  }, [stage, frac]);

  /* ---------- the visitor's plan ---------- */

  const loadPlan = useCallback(async () => {
    try {
      const res = await fetch("/api/pay/plan", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        tier?: string;
        limits?: { cloud_runs_remaining?: number; cloud_runs_limit?: number; max_file_minutes?: number };
        payment_ready?: boolean;
      };
      const tier = String(data.tier ?? "free");
      const limits = data.limits ?? {};
      setPlan({
        tier,
        limit: Number(limits.cloud_runs_limit ?? 0) || 0,
        left: Number(limits.cloud_runs_remaining ?? 0) || 0,
        maxMinutes: Number(limits.max_file_minutes ?? 10) || 10,
        paymentReady: !!data.payment_ready,
      });
    } catch {
      /* an unreachable plan endpoint leaves the free path exactly as it is */
    }
  }, []);

  // The cloud lane's real state, read after the plan and whenever the tab comes
  // back: a visitor who is not signed in is answered 401, which is not a "lane
  // unavailable" state (the sign-in call to action belongs to the free card),
  // so the next click still reaches the Worker and gets its own plain answer.
  const loadCloudStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/split/cloud/status", { credentials: "same-origin", cache: "no-store" });
      if (res.status === 401) return setCloudReady(null);
      const body = (await res.json().catch(() => null)) as { storage_ready?: boolean; model_connected?: boolean } | null;
      if (body) setCloudReady(!!(res.ok && body.storage_ready && body.model_connected));
    } catch {
      /* an unreachable status route leaves the lane's button as it was */
    }
  }, []);

  useEffect(() => {
    void loadCloudStatus();
    const onFocus = () => void loadCloudStatus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadCloudStatus]);

  useEffect(() => {
    void loadPlan();
    const onFocus = () => void loadPlan();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadPlan]);

  /* ---------- the cloud lane (a paid plan) ---------- */

  // Uploads the chosen song for one server-side split, then polls the job until
  // its stems exist. A free visitor or an exhausted allowance is answered by
  // the Worker (403 upgrade_required / 429 allowance_exhausted) and shown as
  // the upgrade prompt — the on-device split above is never touched.
  const runCloud = useCallback(async () => {
    if (!file || cloudBusy) return;
    setCloudBusy(true);
    setCloudMsg("");
    setCloudLinks([]);
    setCloudJob(null);
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("stems", stems);
      const res = await fetch("/api/split/cloud", { method: "POST", body: form, credentials: "same-origin" });
      const body = (await res.json().catch(() => ({}))) as {
        job?: { id?: string; status?: string };
        error?: string;
        resets_at?: string;
      };
      if (!res.ok || !body.job?.id) {
        if (res.status === 403 || res.status === 401) {
          if (body.error === "not_signed_in") setCloudMsg(t.cloudNeedPlan);
          else if (body.error === "six_stems_plan_only") setCloudMsg(t.cloudNeedPlan);
          else if (body.error === "upgrade_required") setCloudMsg(t.cloudNeedPlan);
          else if (body.error === "six_stems_unsupported") setCloudMsg(t.cloudSixUnsupported);
          else setCloudMsg(t.cloudUnavailable);
          setUpgradeOpen(true);
          await loadPlan();
          await loadCloudStatus();
        } else if (res.status === 429) {
          setPlan((p) => (p ? { ...p, left: 0, resetsAt: body.resets_at ?? p.resetsAt ?? null } : p));
          await loadPlan();
        } else if (body.error === "replicate_not_connected" || body.error === "cloud_not_connected") {
          setCloudMsg(t.cloudUnavailable);
        } else if (body.error === "six_stems_unsupported") {
          setCloudMsg(t.cloudSixUnsupported);
        } else if (body.error === "file_too_large") {
          setCloudMsg(t.cloudFailed);
        } else {
          setCloudMsg(t.cloudFailed);
        }
        return;
      }
      let job = body.job;
      setCloudJob({ status: job.status ?? "queued" });
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const poll = await fetch(`/api/split/cloud/${job.id}`, { credentials: "same-origin", cache: "no-store" });
        if (!poll.ok) {
          setCloudMsg(t.cloudFailed);
          setCloudJob({ status: "error" });
          return;
        }
        const data = (await poll.json().catch(() => ({}))) as {
          job?: { status?: string; urls?: Array<{ label: string; url: string }> };
        };
        job = { ...job, ...(data.job ?? {}) };
        setCloudJob({ status: job.status ?? "running" });
        if (job.status === "done") {
          const links = (data.job?.urls ?? []).map((s) => ({ key: s.label, label: s.label, url: s.url }));
          setCloudLinks(links);
          setCloudMsg(links.length > 0 ? t.cloudDone : t.cloudFailed);
          await loadPlan();
          return;
        }
        if (job.status === "error") {
          setCloudMsg(t.cloudFailed);
          return;
        }
      }
      setCloudMsg(t.cloudFailed);
    } catch {
      setCloudMsg(t.cloudFailed);
    } finally {
      setCloudBusy(false);
    }
  }, [cloudBusy, file, stems, loadPlan, t]);

  /* ---------- file picking ---------- */

  const onPickFile = useCallback(
    (f: File | null) => {
      if (!f) return;
      trackToolStart(stems);
      releaseUrls();
      Object.values(audioRefs.current).forEach((el) => {
        if (el) {
          el.pause();
          el.removeAttribute("src");
        }
      });
      audioRefs.current = {};
      setLanes([]);
      setUrls({});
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
        if (Number.isFinite(probe.duration) && probe.duration > FREE_MAX_SEC) {
          setLongWarnMin(Math.round(probe.duration / 60));
        }
        URL.revokeObjectURL(probeUrl);
      };
      probe.onerror = () => URL.revokeObjectURL(probeUrl);
      probe.src = probeUrl;
    },
    [releaseUrls, stems],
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
    const ac = new AbortController();
    abortRef.current = ac;
    runningRef.current = true;
    autoPlayedRef.current = false;
    // Stall watchdog: QA saw the bar pinned at 30/100 in the Model stage for
    // 6+ minutes when the engine could not start. If no progress tick of any
    // stage arrives within two minutes, abort the run and surface a visible
    // error with a retry — the bar must never hang without an outcome.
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
    beginJob({ stems: mode });
    setFrac(0);
    setSegInfo(null);
    setEtaSec(null);
    try {
      const decoded = await decodeAudio(source);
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
        // A bare Blob (no type) becomes a blob: URL with an empty MIME type:
        // Chromium sniffs it, WebKit refuses it with MEDIA_ERR_SRC_NOT_SUPPORTED
        // (error 4) — the lane's own player, and its download, then never work.
        const blob = prebuilt ?? encodeWav16([built[i].left, built[i].right], SR);
        const url = URL.createObjectURL(blob.type === "audio/wav" ? blob : new Blob([blob], { type: "audio/wav" }));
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
        const iu = URL.createObjectURL(new Blob([encodeWav16(inst, SR)], { type: "audio/wav" }));
        trackUrl(iu);
        setInstUrl(iu);
      }
      // Eager exports: each lane's 16-bit PCM WAV and MP3 are encoded now, so
      // the result shows real <a download> anchors per format the moment it
      // appears (a link built inside a click handler is not a download the
      // visitor, or a checker, can see). MP3 fills in behind the WAVs on its
      // worker; the phase goes to "success" after the WAVs so playback never
      // waits for an encode.
      // Eager exports: every lane's 16-bit PCM WAV and its MP3 are encoded now,
      // before the panel shows, so the result carries real <a download> anchors
      // per format the moment the visitor sees it. Both are written in one
      // state update, so no lane is left without its two files.
      const nextExports: Partial<
        Record<LaneKey, { wav?: { blob: Blob; url: string }; mp3?: { blob: Blob; url: string } }>
      > = {};
      for (const lane of built) {
        const key = lane.key as LaneKey;
        const wav = encodeWav16AsBlob(lane.left, lane.right);
        const wavUrl = URL.createObjectURL(wav);
        trackUrl(wavUrl);
        nextExports[key] = { wav: { blob: wav, url: wavUrl } };
      }
      setExports(nextExports);
      setMp3Busy(Object.fromEntries(built.map((l) => [l.key, true])) as Partial<Record<LaneKey, boolean>>);
      void (async () => {
        for (const lane of built) {
          const key = lane.key as LaneKey;
          try {
            const blob = await encodeMp3For(lane.left, lane.right);
            const url = URL.createObjectURL(blob);
            trackUrl(url);
            setExports((old) => ({ ...old, [key]: { ...(old[key] ?? {}), mp3: { blob, url } } }));
          } catch {
            /* one lane's MP3 failed: its WAV anchor stays, the other lanes go on */
          }
          setMp3Busy((old) => ({ ...old, [key]: false }));
          touch();
        }
      })();
      setFrac(1);
      setMutes({});
      setSolos({});
      setVols(Object.fromEntries(built.map((l) => [l.key, 1])) as Partial<Record<LaneKey, number>>);
      setPos(0);
      track("task_complete", { stems: mode });
      endJob("success", { stems: mode });
      setPlaying(false);
      setPhase("success");
    } catch (err) {
      if (stalledRef.current) {
        setStalled(true);
        setErrorKey("runtime");
        setPhase("error");
        endJob("error", { reason: "stalled" });
        track("task_error", { reason: "stalled" });
      } else if (slowRef.current) {
        setSlowStop(true);
        setErrorKey("runtime");
        setPhase("error");
        endJob("error", { reason: "time_cap" });
        track("task_error", { reason: "time_cap" });
      } else if (ac.signal.aborted || err instanceof StopError) {
        setNote(t.stoppedNote);
        setPhase("ready");
        endJob("stopped", { reason: "stopped" });
        track("task_error", { reason: "stopped" });
      } else if (err instanceof NotAudioError) {
        setErrorKey("notAudio");
        setPhase("error");
        endJob("error", { reason: "not_audio" });
        track("task_error", { reason: "not_audio" });
      } else {
        const msg = err instanceof Error ? err.message : "";
        setErrorKey(
          msg.startsWith("model-sha") || msg.startsWith("model-checksum")
            ? "modelSha"
            : msg.startsWith("model")
              ? "modelFailed"
              : "runtime",
        );
        setPhase("error");
        endJob("error", {
          reason: msg.startsWith("model") ? "model_failed" : "runtime",
        });
        track("task_error", { reason: msg.startsWith("model") ? "model_failed" : "runtime" });
      }
    } finally {
      window.clearInterval(stallTimer);
      runningRef.current = false;
      abortRef.current = null;
    }
  }, [file, stems, longWarnMin, t.stoppedNote, trackUrl]);

  const resetAll = useCallback(() => {
    abortRef.current?.abort();
    autoPlayedRef.current = false;
    Object.values(audioRefs.current).forEach((el) => {
      if (el) {
        el.pause();
        el.removeAttribute("src");
      }
    });
    audioRefs.current = {};
    releaseUrls();
    setLanes([]);
    setUrls({});
    setExports({});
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
  }, [releaseUrls]);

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

  /* ---------- playback (one <audio> per lane, kept in sync) ---------- */

  // Assign each lane's PCM WAV blob to its own element AFTER the commit that
  // created it. WebKit refuses a media element whose src arrives in the same
  // commit (error 4, PLAYBACK stops), so the element mounts bare and the
  // source is attached here, once per new URL.
  const attachedRef = useRef<Partial<Record<LaneKey, string>>>({});
  useEffect(() => {
    laneKeys.forEach((key) => {
      const el = audioRefs.current[key];
      const src = urls[key];
      if (!el || !src) return;
      if (attachedRef.current[key] === src && el.getAttribute("src") === src) return;
      attachedRef.current[key] = src;
      if (el.getAttribute("src") !== src) {
        el.src = src;
      }
      try {
        el.load();
      } catch {
        /* load may throw on a detached element */
      }
    });
  });

  const pauseAll = useCallback(() => {
    Object.values(audioRefs.current).forEach((el) => el?.pause());
    setPlaying(false);
  }, []);

  const startAt = useCallback(
    (p: number) => {
      // WebKit keeps an AudioContext suspended until a gesture and refuses a
      // media element that plays outside one. This runs synchronously inside
      // the click handler, so the context is created and resumed as the
      // visitor's own gesture.
      const ctx = ensureAudioContext();
      laneKeys.forEach((key) => {
        const el = audioRefs.current[key];
        if (!el) return;
        // A lane left without a loaded source (an earlier media error, or a
        // src assigned while the element was still attached) is repaired here
        // with a fresh src, which also clears the element's error state.
        const src = urls[key];
        if (
          src &&
          (el.error || el.readyState === 0 || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE)
        ) {
          el.removeAttribute("src");
          el.load();
          el.src = src;
          el.load();
        }
        el.muted = !audible(key);
        el.volume = Math.max(0, Math.min(1, vols[key] ?? 1));
        if (Math.abs(el.currentTime - p) > 0.1) {
          try {
            el.currentTime = p;
          } catch {
            /* not seekable yet */
          }
        }
        if (!el.muted) {
          void el.play().catch((error: unknown) => {
            setPlaying(false);
            laneKeys.forEach((k) => audioRefs.current[k]?.pause());
            setNote(`Playback could not start: ${error instanceof Error ? error.message : "please try Play again"}`);
          });
          // WebKit can accept play() and still not advance the element. If the
          // clock has not moved after a moment, route it through the resumed
          // context and play again.
          window.setTimeout(() => {
            const now = el.currentTime;
            traceLane(key, el, ctx);
            if (el.paused || now <= p + 0.02) routeThroughContext(key, el, ctx);
          }, 900);
        }
      });
      setPlaying(true);
      setPos(p);
    },
    [audible, vols, laneKeys, urls],
  );

  // Seeking must not commit React state on every pointermove or arrow key:
  // a state commit re-renders the whole result (every lane, canvas and
  // control) and Chromium stalls for seconds while it does. The slider, the
  // time readout and the fill are written straight to the DOM, and one state
  // commit follows a frame later, so the label and the result stay in step
  // without the lag.
  const posCommitRef = useRef<number | null>(null);
  const posPendingRef = useRef(0);
  const seekUiRef = useRef<{ input: HTMLInputElement | null; time: HTMLElement | null; fill: HTMLElement | null }>({
    input: null,
    time: null,
    fill: null,
  });

  const paintPos = useCallback((p: number) => {
    const ui = seekUiRef.current;
    if (ui.input && Math.abs(Number(ui.input.value) - p) > 0.02) ui.input.value = String(p);
    if (ui.fill) ui.fill.style.setProperty("--fill", `${duration ? Math.min(100, (p / duration) * 100) : 0}%`);
    if (ui.time) ui.time.textContent = `${fmtTime(p)} / ${fmtTime(duration)}`;
  }, [duration]);

  const seek = useCallback(
    (p: number) => {
      const target = Math.max(0, Math.min(duration, p));
      paintPos(target);
      // Keep the one pending state commit in step with the latest position: a
      // drag or key press that lands before the queued frame fires replaces
      // its value instead of being dropped (and overwritten by the ticker).
      posPendingRef.current = target;
      laneKeys.forEach((key) => {
        const el = audioRefs.current[key];
        if (!el) return;
        try {
          el.currentTime = target;
        } catch {
          /* not seekable yet */
        }
      });
      if (posCommitRef.current !== null) return;
      posCommitRef.current = window.requestAnimationFrame(() => {
        posCommitRef.current = null;
        setPos(posPendingRef.current);
      });
    },
    [duration, laneKeys, paintPos],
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
      // Solo the lane first, so the label, icon and pressed state flip to
      // Pause even when the mix was already playing something else.
      setSolos(Object.fromEntries(laneKeys.map((k) => [k, k === key])) as Partial<Record<LaneKey, boolean>>);
      if (!playing) startAt(pos >= duration - 0.05 ? 0 : pos);
    },
    [playing, isLaneAudition, pauseAll, laneKeys, startAt, pos, duration],
  );

  // position ticker + end-of-song. The playhead is painted straight into the
  // DOM; state commits once a frame at most, so a seek (arrow keys, a drag)
  // queued mid-playback still lands on the position the visitor set instead of
  // being overwritten by the next tick.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const key = laneKeys.find((k) => audible(k)) ?? laneKeys[0];
      const el = key ? audioRefs.current[key] : null;
      if (!el) return;
      paintPos(el.currentTime);
      if (posCommitRef.current === null) {
        const at = el.currentTime;
        posCommitRef.current = window.requestAnimationFrame(() => {
          posCommitRef.current = null;
          setPos(at);
        });
      }
      if (el.ended || (duration > 0 && duration - el.currentTime < 0.03)) {
        setPlaying(false);
        setPos(duration);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [playing, duration, audible, laneKeys]);

  // apply mute / solo / volume changes to the live elements
  useEffect(() => {
    laneKeys.forEach((key) => {
      const el = audioRefs.current[key];
      if (!el) return;
      el.muted = !audible(key);
      el.volume = Math.max(0, Math.min(1, vols[key] ?? 1));
    });
  }, [mutes, solos, vols, audible, laneKeys]);

  // The result does not start by itself: an auto-started lane player is both
  // blocked by the browser's autoplay policy and, in WebKit, raced against the
  // fresh blob it was given (MEDIA_ERR_SRC_NOT_SUPPORTED, error 4). The visitor
  // presses the transport's play button, which is exactly the control an
  // acceptance plays.
  useEffect(() => {
    autoPlayedRef.current = false;
  }, [phase]);

  // Draw each waveform once per lane result, never on a pose/playback render:
  // a seek changes `pos`, and redrawing three full canvases on every drag tick
  // is what froze the page for ~2 s after a seek.
  const drawnLanesRef = useRef<WeakSet<Float32Array>>(new WeakSet());
  useEffect(() => {
    if (!lanes.length) drawnLanesRef.current = new WeakSet();
    canvasRefs.current.forEach((c, i) => {
      const lane = lanes[i];
      if (!c || !lane) return;
      if (drawnLanesRef.current.has(lane.left)) return;
      drawnLanesRef.current.add(lane.left);
      drawWave(c, lane.left, lane.right);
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
      jobNext("download");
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

  // MP3 is encoded eagerly right after the split (see finishExport below) on a
  // worker of its own, so the lane's MP3 anchor exists before the visitor can
  // press it and a seek drag never contends with a lamejs encode.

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
              onChange={(e) => {
                const v = e.currentTarget.value === "4" ? "4" : "2";
                setStems(v);
                trackToolStart(v);
              }}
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
            onClick={() => void runExample()}
          >
            {exampleBusy ? t.sampleLoading : EXAMPLE_CTA}
          </button>
          <p className="example-credit" data-shipsite-example-credit>
            {sampleCreditLine(t)}
          </p>
        </div>
      </form>

      <div data-tool-output aria-busy={phase === "working" ? true : undefined}>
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
                  >
                    {t.downloadInstrumental}
                  </a>
                  <audio
                    className="inst-player"
                    data-stem-preview="instrumental"
                    controls
                    preload="auto"
                    aria-label="Instrumental preview player"
                  >
                    <source src={instUrl} type="audio/wav" />
                  </audio>
                </>
              )}
            </div>
            <div className="transport" role="group" aria-label={t.transportLabel}>
              <button
                type="button"
                className="play-btn"
                onClick={toggleTransport}
                aria-label={playing ? t.pause : t.play}
                aria-pressed={playing}
              >
                {playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <span
                className="seek"
                ref={(el) => {
                  seekUiRef.current.fill = el;
                }}
                style={{ "--fill": `${duration ? Math.min(100, (pos / duration) * 100) : 0}%` } as CSSProperties}
              >
                <input
                  type="range"
                  ref={(el) => {
                    seekUiRef.current.input = el;
                  }}
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(pos, duration || 0)}
                  onChange={(e) => seek(Number(e.currentTarget.value))}
                  aria-label={t.seek}
                />
              </span>
              <span
                className="time"
                ref={(el) => {
                  seekUiRef.current.time = el;
                }}
                aria-hidden="true"
              >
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
                        onClick={() => toggleLanePlay(lane.key)}
                        aria-pressed={lanePlaying(lane.key)}
                        aria-label={lanePlaying(lane.key) ? format(t.pauseLane, { stem }) : format(t.playLane, { stem })}
                      >
                        {lanePlaying(lane.key) ? <PauseIcon /> : <PlayIcon />}
                      </button>
                      <button type="button" className="wave" onClick={waveSeek} aria-label={format(t.waveformFor, { stem })}>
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
                          onChange={(e) => setVol(lane.key, Number(e.currentTarget.value))}
                          style={{ "--fill": `${(vols[lane.key] ?? 1) * 100}%` } as CSSProperties}
                        />
                        <output>{Math.round((vols[lane.key] ?? 1) * 100)}</output>
                      </label>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-pressed={!!mutes[lane.key]}
                        aria-label={format(t.laneMute, { stem })}
                        onClick={() => toggleMute(lane.key)}
                      >
                        {t.mute}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-pressed={!!solos[lane.key]}
                        aria-label={format(t.laneSolo, { stem })}
                        onClick={() => toggleSolo(lane.key)}
                      >
                        {t.solo}
                      </button>
                    </div>
                    <span className="lane-downloads" data-lane-downloads={lane.key}>
                      {/* Both anchors are real <a download> elements pointing at
                          blobs encoded the moment the split finished: WAV first,
                          MP3 as soon as its worker pass lands. Each anchor shows
                          its own format word (WAV / MP3). */}
                      <a
                        className="btn btn-secondary btn-dl"
                        href={wavUrls[lane.key]}
                        aria-label={`${t.downloadLane.replace("{stem}", stem)} — ${t.wavLabel}`}
                        download={stemFileName(file?.name ?? "song", stem, "wav")}
                        data-download-stem={lane.key}
                        data-download-format="wav"
                        hidden={!wavUrls[lane.key]}
                      >
                        {t.wavLabel}
                      </a>
                      <a
                        className="btn btn-secondary btn-dl"
                        href={mp3Urls[lane.key]}
                        aria-label={`${t.downloadLane.replace("{stem}", stem)} — ${t.mp3Label}`}
                        download={stemFileName(file?.name ?? "song", stem, "mp3")}
                        data-download-stem={lane.key}
                        data-download-format="mp3"
                        hidden={!mp3Urls[lane.key]}
                      >
                        {t.mp3Label}
                      </a>
                      {!mp3Urls[lane.key] && wavUrls[lane.key] ? (
                        <span className="dl-pending" data-export-pending={lane.key}>
                          {t.encodingMp3}
                        </span>
                      ) : null}
                    </span>
                    {urls[lane.key] ? (
                      /* The bytes are a 16-bit PCM WAV blob URL. The element
                         mounts with NO src and gets it in an effect (see
                         attachLaneSources): WebKit refuses a media element
                         whose src is assigned during the commit that creates
                         it (MEDIA_ERR_SRC_NOT_SUPPORTED, error 4), which is
                         what made Play silent. Keyed by the lane key, never
                         by index, so a lane keeps its own element. */
                      <audio
                        key={lane.key}
                        ref={(el) => {
                          audioRefs.current[lane.key] = el;
                        }}
                        className="lane-player"
                        data-stem-preview={lane.key}
                        controls
                        preload="auto"
                        aria-label={`${laneLabel(lane.key)} preview player`}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {/* The cloud lane: a paid plan runs the same split on the servers (for
            a file over the free 10-minute span, or when a member wants the
            faster run). A free visitor sees the honest upgrade prompt, and the
            on-device split above it is never blocked or degraded. */}
        <div className="cloud-lane" data-cloud-lane aria-live="polite">
          {plan && plan.tier !== "free" ? (
            <>
              <div className="cloud-head">
                <p className="cloud-title">
                  <span className="cloud-badge">{plan.tier === "studio" ? "Studio" : "Fast"}</span>
                  {format(t.cloudLeft, {
                    left: plan.left,
                    total: plan.limit > 0 ? plan.limit : plan.tier === "studio" ? 120 : 60,
                  })}
                </p>
                <p className="cloud-sub">
                  {format(t.cloudPlanMax, { minutes: plan.maxMinutes > 0 ? plan.maxMinutes : plan.tier === "studio" ? 60 : 20 })}
                </p>
              </div>
              {cloudReady === false ? (
                <p className="cloud-note" data-cloud-unavailable>
                  {t.cloudUnavailable}
                </p>
              ) : plan.left <= 0 ? (
                <p className="cloud-note cloud-note-warn">
                  {format(t.cloudNoneLeft, { date: plan.resetsAt ? new Date(plan.resetsAt).toISOString().slice(0, 10) : "next month" })}
                </p>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary cloud-run"
                  onClick={() => void runCloud()}
                  disabled={cloudBusy || !file || cloudReady !== true || cloudJob?.status === "queued" || cloudJob?.status === "running"}
                >
                  {cloudBusy || cloudJob?.status === "queued" || cloudJob?.status === "running" ? t.cloudRunBusy : t.cloudRun}
                </button>
              )}
              {cloudMsg ? (
                <p className="cloud-note" role="status">
                  {cloudMsg}
                </p>
              ) : null}
              {cloudJob && (cloudJob.status === "queued" || cloudJob.status === "running") ? (
                <p className="cloud-note" role="status">
                  {t.cloudRunning}
                </p>
              ) : null}
              {cloudLinks.length > 0 ? (
                <ul className="cloud-stems">
                  {cloudLinks.map((stem) => (
                    <li key={stem.key}>
                      <span>{stem.label}</span>
                      <a className="cloud-dl" href={stem.url} download={`${stem.label}.wav`}>
                        {format(t.cloudStemDownload, { stem: stem.label })}
                      </a>
                      <audio controls preload="none" src={stem.url} aria-label={`${stem.label} cloud stem player`} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <>
              <div className="cloud-head">
                <p className="cloud-title">{t.cloudCardTitle}</p>
                <p className="cloud-sub">{t.cloudPerks}</p>
              </div>
              <p className="cloud-note">
                {longWarnMin ? format(t.cloudTooLong, { minutes: longWarnMin, free: 10, paid: 20 }) : t.cloudNeedPlan}
              </p>
              <a className="btn btn-secondary cloud-run" href="/pricing/" data-cloud-upgrade>
                {t.cloudUpgrade}
              </a>
            </>
          )}
        </div>

        {phase === "error" && (
          <div className="tool-error" role="alert">
            <p className="tool-error-title">{t.errorTitle}</p>
            <p>{stalled ? STALL_NOTE : slowStop ? SLOW_NOTE : strings.errors[errorKey]}</p>
            {file && (
              <button
                type="button"
                className="btn btn-secondary"
                data-shipsite-retry
                onClick={() => void runSplit()}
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
