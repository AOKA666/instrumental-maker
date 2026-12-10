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
import { detectTempoKey, type TempoKeyResult } from "@/lib/split/analysis";
import { type UiStrings } from "@/lib/ui-strings";
import { track } from "@/lib/track";
import { BottomSheet, LimitCard, OfferCard, WaitCompare } from "@/components/Paywall";
import {
  dismissWelcome,
  forgetSession,
  loadSession,
  readSessionMeta,
  maxSourceBytes,
  saveSession,
  welcomeDismissed,
  type SessionMeta,
} from "@/lib/split/session-store";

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
// A run that keeps making progress is not stopped for being slow. A
// full-length song on a laptop or a phone legitimately takes minutes here,
// and a fixed 100-second cap ended those runs in an error with no result —
// the visitor came for a split and got a message. The stall watchdog above
// still catches a run whose progress stops altogether. The one slow stop
// left is a device so far behind that the song cannot finish in a wait
// anyone would sit through: the cap scales with the song's length, so a
// device up to eight times slower than real time still gets its result.
const ABS_MIN_MS = 900_000;
const ABS_PER_SONG_SECOND_MS = 8_000;
const SLOW_NOTE =
  "This device is separating the song far too slowly to finish in a reasonable time, so this run was stopped. Your song is still chosen and stays on your device; press Try again to give it another go, or try a shorter clip first.";
// The credited example track served from public/audio/sample/: "Goodbar Good
// night" by Thespinwires on ccMixter, CC BY 3.0 — a short (~55 s) excerpt, so
// the one-press example split completes inside a normal browser acceptance
// window. The ui-strings template carries the leading "Sample:" wording; the
// title, creator, source link and licence below complete the credit line.
const SAMPLE_TRACK_CREDIT = "“Goodbar Good night” by Thespinwires";
const SAMPLE_TRACK_SOURCE = "https://ccmixter.org/files/Thespinwires/66151";

// Funnel: tool_start marks the page's first real use of the tool — a file
// chosen or dropped, or the split mode picked, whichever comes first — and
// fires once per page load. Props stay short facts (the stem count), never
// file contents; task_start below still marks the split itself starting.
let toolStartSent = false;
function trackToolStart(stems: "2" | "4"): void {
  if (toolStartSent) return;
  toolStartSent = true;
  track("tool_start", { path: "local", stems });
}

// The one paid choice this tool offers, wherever it is shown: Fast at its
// first-month price, with the price and terms the pricing contract fixes.
// The result card and the free-limit card share this offer, so a visitor
// meets the same deal wherever the paywall appears.
const FAST_INTRO_OFFER = {
  id: "fast-intro",
  tierId: "fast",
  button: "Get Fast — $4.50 first month",
  terms: "then $9/month",
  href: "/api/pay/checkout?plan=fast",
} as const;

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
  const [waitNoteDismissed, setWaitNoteDismissed] = useState(false);
  const waitCtaFiredRef = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [stems, setStems] = useState<"2" | "4">("2");
  const [stage, setStage] = useState<MyStage>("reading");
  const [frac, setFrac] = useState(0);
  const [segInfo, setSegInfo] = useState<{ seg: number; segs: number } | null>(null);
  const [etaSec, setEtaSec] = useState<number | null>(null);
  const [detected, setDetected] = useState<TempoKeyResult | null>(null);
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
  // Returning-visitor hook: the meta of the last finished split this browser
  // kept (session-store). Null for a first-time visitor — nothing renders.
  const [welcome, setWelcome] = useState<SessionMeta | null>(null);
  const [welcomeNote, setWelcomeNote] = useState("");

  useEffect(() => {
    if (welcomeDismissed()) return;
    setWelcome(readSessionMeta());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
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
  const playGenRef = useRef(0);
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const urlPoolRef = useRef<string[]>([]);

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

  /* ---------- file picking ---------- */

  const onPickFile = useCallback(
    (f: File | null) => {
      if (!f) return;
      trackToolStart(stems);
      releaseUrls();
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
    [releaseUrls, stems],
  );

  /* ---------- the split ---------- */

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
    let lastTick = Date.now();
    const runStart = Date.now();
    const touch = () => {
      lastTick = Date.now();
    };
    // The slow cap depends on the song's length, known once it is decoded.
    let slowCapMs = ABS_MIN_MS;
    // Decoding a long file is work too, and it reports no progress ticks:
    // while it runs the watchdog must not mistake it for a stalled split.
    let decoding = true;
    const stallTimer = window.setInterval(() => {
      if (decoding) touch();
      if (Date.now() - lastTick > STALL_TIMEOUT_MS) {
        stalledRef.current = true;
        ac.abort();
        return;
      }
      // Slow but ticking runs never trip the stall check and they run to a
      // result; only a device too far behind for this song's length is
      // stopped, in a visible error with a retry instead of a silent wait.
      if (Date.now() - runStart > slowCapMs) {
        slowRef.current = true;
        ac.abort();
      }
    }, 5000);
    setPhase("working");
    setStage("reading");
    track("task_start", { stems: mode });
    // The free path counts in the same funnel as the cloud one: one tool_start
    // when this run's split begins. The guard above makes it fire once per
    // run, never twice on a re-render or a retry.
    track("tool_start", { path: "local", stems: mode });
    setFrac(0);
    setSegInfo(null);
    setEtaSec(null);
    setDetected(null);
    try {
      const decoded = await decodeAudio(source);
      decoding = false;
      touch();
      slowCapMs = Math.max(ABS_MIN_MS, decoded.duration * ABS_PER_SONG_SECOND_MS);
      // Tempo/key detection runs on the decoded planes right away — the
      // estimate is on screen while the split is still working (P10), and
      // detection must never break the split itself.
      try {
        setDetected(detectTempoKey(decoded.left, decoded.right, decoded.sampleRate));
      } catch {
        setDetected(null);
      }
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
      const wavBlobs: Partial<Record<string, Blob>> = {};
      for (let i = 0; i < built.length; i++) {
        const prebuilt = result.wavs?.get(built[i].key);
        const wavBlob = prebuilt ?? encodeWav16([built[i].left, built[i].right], SR);
        wavBlobs[built[i].key] = wavBlob;
        const url = URL.createObjectURL(wavBlob);
        trackUrl(url);
        nextUrls[built[i].key] = url;
        touch();
        setUrls({ ...nextUrls });
        const [a, b] = SPAN.finishing;
        setFrac(a + ((i + 1) / (built.length + 1)) * (b - a));
        if (!prebuilt) await new Promise((r) => setTimeout(r, 0));
      }
      // MP3 encodes finish before the result is declared done: every lane's
      // download links (WAV and MP3) are real pre-rendered anchors the
      // moment the result appears, never a pending note or a click-time
      // anchor.
      for (let i = 0; i < built.length; i++) {
        const lane = built[i];
        if (!mp3UrlRef.current[lane.key]) {
          receiveMp3(lane.key, await encodeMp3([lane.left, lane.right], SR, 192));
        }
        const [a, b] = SPAN.finishing;
        setFrac(a + ((i + 1) / built.length) * (b - a));
        await new Promise((r) => setTimeout(r, 0));
      }
      let instWav: Blob | null = null;
      if (mode === "4") {
        const inst = instrumentalOf(result);
        instWav = encodeWav16(inst, SR);
        const iu = URL.createObjectURL(instWav);
        trackUrl(iu);
        setInstUrl(iu);
        if (!mp3UrlRef.current.instrumental) {
          receiveMp3("instrumental", await encodeMp3(inst, SR, 192));
        }
      }
      setFrac(1);
      setMutes({});
      setSolos({});
      setVols(Object.fromEntries(built.map((l) => [l.key, 1])) as Partial<Record<LaneKey, number>>);
      setPos(0);
      track("task_complete", { stems: mode });
      // The free path's finished result counts in the funnel too, with the
      // same event name and props shape the cloud path uses.
      track("result", { path: "local", stems: mode });
      track("tool_job", { stems: mode, result: "ok" });
      setPlaying(false);
      setPhase("success");
      // Keep this finished split on the device so a returning visitor can
      // reopen it from the home page (session-store): best effort, never a
      // reason to fail the run that just succeeded.
      try {
        if (source.size <= maxSourceBytes()) {
          void saveSession({
            fileName: source.name,
            mode,
            savedAt: Date.now(),
            durationSec: Math.round(decoded.duration),
            source,
            lanes: built.map((l) => ({
              key: l.key,
              wav: wavBlobs[l.key] as Blob,
              mp3: mp3BlobRef.current[l.key] ?? null,
            })),
            instrumental:
              mode === "4" && instWav
                ? { wav: instWav, mp3: mp3BlobRef.current.instrumental ?? null }
                : null,
          });
        }
      } catch {
        /* persistence is best effort */
      }
    } catch (err) {
      if (stalledRef.current) {
        setStalled(true);
        setErrorKey("runtime");
        setPhase("error");
        track("task_error", { stems: mode, error: "stalled" });
        track("tool_job", { stems: mode, result: "error", error: "stalled" });
      } else if (slowRef.current) {
        setSlowStop(true);
        setErrorKey("runtime");
        setPhase("error");
        track("task_error", { stems: mode, error: "too_slow" });
        track("tool_job", { stems: mode, result: "error", error: "too_slow" });
      } else if (ac.signal.aborted || err instanceof StopError) {
        setNote(t.stoppedNote);
        setPhase("ready");
      } else if (err instanceof NotAudioError) {
        setErrorKey("notAudio");
        setPhase("error");
        track("task_error", { stems: mode, error: "not_audio" });
        track("tool_job", { stems: mode, result: "error", error: "not_audio" });
      } else {
        const msg = err instanceof Error ? err.message : "";
        const key = msg.startsWith("model-sha") || msg.startsWith("model-checksum")
          ? "modelSha"
          : msg.startsWith("model")
            ? "modelFailed"
            : "runtime";
        setErrorKey(key);
        setPhase("error");
        track("task_error", { stems: mode, error: key });
        track("tool_job", { stems: mode, result: "error", error: key });
      }
    } finally {
      window.clearInterval(stallTimer);
      runningRef.current = false;
      abortRef.current = null;
    }
  }, [file, stems, longWarnMin, t.stoppedNote, trackUrl, receiveMp3]);

  const resetAll = useCallback(() => {
    abortRef.current?.abort();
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
  }, [releaseUrls]);

  const pauseAll = useCallback(() => {
    // Cancel any pending startAt() loop first: a play() still awaiting its
    // load (WebKit can take seconds) must never fire after the visitor
    // pressed pause — that read as "Play again did not stop playback".
    playGenRef.current += 1;
    audioRefs.current.forEach((el) => el?.pause());
    setPlaying(false);
  }, []);

  // Restore the last finished split from this device's IndexedDB back into
  // the tool: stems, MP3 exports, source file and playback state.
  const restoreSession = useCallback(async () => {
    let saved: Awaited<ReturnType<typeof loadSession>> = null;
    try {
      saved = await loadSession();
    } catch {
      saved = null;
    }
    if (!saved || !saved.lanes?.length) {
      setWelcome(null);
      forgetSession();
      setWelcomeNote("That session is no longer on this device — choose a song to start a new split.");
      return;
    }
    try {
      pauseAll();
      resetAll();
      const nextLanes: Lane[] = [];
      const nextUrls: Partial<Record<LaneKey, string>> = {};
      for (const lane of saved.lanes) {
        const decoded = await decodeAudio(new File([lane.wav], `${lane.key}.wav`));
        const url = URL.createObjectURL(lane.wav);
        nextLanes.push({
          key: lane.key as LaneKey,
          left: decoded.left,
          right: decoded.right,
        });
        nextUrls[lane.key as LaneKey] = url;
      }
      setLanes(nextLanes);
      setUrls(nextUrls);
      if (saved.source) {
        setFile(new File([saved.source], saved.fileName, { type: saved.source.type || "audio/mpeg" }));
      }
      if (saved.mode === "4") setStems("4");
      for (const lane of saved.lanes) {
        if (lane.mp3) receiveMp3(lane.key, lane.mp3);
      }
      if (saved.instrumental) {
        setInstUrl(URL.createObjectURL(saved.instrumental.wav));
        if (saved.instrumental.mp3) receiveMp3("instrumental", saved.instrumental.mp3);
      }
      setMutes(Object.fromEntries(nextLanes.map((l) => [l.key, false])) as Record<LaneKey, boolean>);
      setSolos(Object.fromEntries(nextLanes.map((l) => [l.key, false])) as Record<LaneKey, boolean>);
      setVols(Object.fromEntries(nextLanes.map((l) => [l.key, 1])) as Record<LaneKey, number>);
      setPos(0);
      setPlaying(false);
      setWelcome(null);
      setPhase("success");
      track("session_resume", { file: saved.fileName, mode: saved.mode, seconds: saved.durationSec });
    } catch {
      setWelcome(null);
      forgetSession();
      setWelcomeNote("That session could not be reopened — choose a song to start a new split.");
    }
  }, [pauseAll, receiveMp3, resetAll]);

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


  const startAt = useCallback(
    (p: number, soloMap?: Partial<Record<LaneKey, boolean>>) => {
      // The solo map a lane's Play button wants is passed in: reading the
      // `solos` state closure here would see the previous map (state has not
      // re-rendered yet) and start the wrong lanes muted.
      const activeSolos = soloMap ?? solos;
      const soloActive = laneKeys.some((k) => activeSolos[k]);
      const audibleNow = (key: LaneKey) => (soloActive ? !!activeSolos[key] : !mutes[key]);
      const toPlay: HTMLAudioElement[] = [];
      audioRefs.current.forEach((el, i) => {
        if (!el) return;
        const key = laneKeys[i];
        if (!key) return;
        el.muted = !audibleNow(key);
        el.volume = Math.max(0, Math.min(1, vols[key] ?? 1));
        if (Math.abs(el.currentTime - p) > 0.1) {
          try {
            el.currentTime = p;
          } catch {
            /* not seekable yet */
          }
        }
        if (!el.muted) toPlay.push(el);
      });
      setPlaying(true);
      setPos(p);
      // WebKit rejects some of a batch of simultaneous play() calls; the old
      // code paused every element on the first rejection, so the label fell
      // back to "Play" and nothing sounded. Start the audible lanes one at a
      // time, with one short retry, so a single rejection never tears the
      // transport down. WebKit also fails a play() against a blob src it has
      // not fetched (media error 4, SRC_NOT_SUPPORTED): wait for the media to
      // load — reload an errored element once — before each play(), and
      // re-seek after a reload (load() discards the pending currentTime).
      void (async () => {
        const gen = ++playGenRef.current;
        const cancelled = () => playGenRef.current !== gen;
        const ready = (el: HTMLAudioElement) =>
          new Promise<void>((resolve) => {
            if (el.readyState >= 2) {
              resolve();
              return;
            }
            const cleanup = () => {
              clearTimeout(timer);
              el.removeEventListener("loadeddata", done);
              el.removeEventListener("error", fail);
            };
            const done = () => { cleanup(); resolve(); };
            const fail = () => { cleanup(); resolve(); };
            const timer = setTimeout(fail, 3000);
            el.preload = "auto";
            el.addEventListener("loadeddata", done, { once: true });
            el.addEventListener("error", fail, { once: true });
          });
        const seekEl = (el: HTMLAudioElement) => {
          try {
            el.currentTime = p;
          } catch {
            /* not seekable yet */
          }
        };
        for (const el of toPlay) {
          if (cancelled()) {
            el.pause();
            return;
          }
          try {
            if (el.error || el.readyState === 0) {
              el.preload = "auto";
              el.load();
              await ready(el);
              if (cancelled()) {
                el.pause();
                return;
              }
              seekEl(el);
            }
            if (cancelled()) {
              el.pause();
              return;
            }
            await el.play();
          } catch (error: unknown) {
            if (cancelled()) {
              el.pause();
              return;
            }
            try {
              el.preload = "auto";
              el.load();
              await ready(el);
              if (cancelled()) {
                el.pause();
                return;
              }
              seekEl(el);
              await new Promise((r) => setTimeout(r, 120));
              if (cancelled()) {
                el.pause();
                return;
              }
              await el.play();
            } catch {
              setPlaying(false);
              audioRefs.current.forEach((audio) => audio?.pause());
              setNote(
                `Playback could not start: ${error instanceof Error ? error.message : "please try Play again"}`,
              );
              return;
            }
          }
        }
      })();
    },
    [solos, mutes, vols, laneKeys],
  );

  const seek = useCallback(
    (p: number) => {
      const target = Math.max(0, Math.min(duration, p));
      setPos(target);
      audioRefs.current.forEach((el) => {
        if (!el) return;
        try {
          el.currentTime = target;
        } catch {
          /* not seekable yet */
        }
      });
    },
    [duration],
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
      // The elements are the truth: a pause that did not go through this
      // component (the track ending, an external pause) leaves `playing`
      // stale, and a click judged on the stale flag would either refuse to
      // start (label stuck on "Play", seen on WebKit) or pause when it
      // should start.
      const actuallyPlaying = audioRefs.current.some((el) => el && !el.paused);
      if (playing && actuallyPlaying && isLaneAudition(key)) {
        pauseAll();
        return;
      }
      const nextSolos = Object.fromEntries(laneKeys.map((k) => [k, k === key])) as Partial<
        Record<LaneKey, boolean>
      >;
      setSolos(nextSolos);
      if (!actuallyPlaying) startAt(pos >= duration - 0.05 ? 0 : pos, nextSolos);
    },
    [playing, isLaneAudition, pauseAll, laneKeys, startAt, pos, duration],
  );

  // Keep `playing` in step with the elements: WebKit fires pause when a
  // track ends (and a visitor may pause natively), and a state left "true"
  // then renders a Play button that nothing answers to.
  useEffect(() => {
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    for (const el of audioRefs.current) {
      if (!el) continue;
      el.addEventListener("play", onPlay);
      el.addEventListener("pause", onPause);
      el.addEventListener("ended", onPause);
    }
    return () => {
      for (const el of audioRefs.current) {
        if (!el) continue;
        el.removeEventListener("play", onPlay);
        el.removeEventListener("pause", onPause);
        el.removeEventListener("ended", onPause);
      }
    };
  }, [lanes]);

  // position ticker + end-of-song
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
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
      data-tool="stem-splitter"
      data-capability="stem-splitter"
      data-operation="tool-spec"
      data-tool-implementation="supported"
      data-state={phase === "ready" ? "idle" : phase}
      aria-label={t.accessibilityName}
    >
      {welcome && phase === "idle" && (
        <div className="welcome-back" data-testid="welcome-back">
          <div className="welcome-copy">
            <p className="welcome-title">
              Welcome back — your last separation is still on this device.
            </p>
            {welcome.fileName && (
              <p className="welcome-file">{welcome.fileName}</p>
            )}
            {welcomeNote && <p className="welcome-note">{welcomeNote}</p>}
          </div>
          <div className="welcome-actions">
            <button
              type="button"
              className="btn btn-primary welcome-reopen"
              onClick={() => {
                void restoreSession();
              }}
            >
              Reopen my last files
            </button>
            <button
              type="button"
              className="btn btn-secondary welcome-dismiss"
              onClick={() => {
                dismissWelcome();
                setWelcome(null);
                setWelcomeNote("");
              }}
            >
              Not now
            </button>
          </div>
        </div>
      )}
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
              <BottomSheet
                moment="limit"
                open={longWarnMin !== null}
                onClose={() => {}}
                notNowLabel={t.limitNotNow}
                keepClear={primaryRef}
              >
                <LimitCard
                  moment="limit"
                  offer={FAST_INTRO_OFFER}
                  title={t.limitTitle}
                  limit={{ free: 10, paid: 20, unit: "minute" }}
                  freeLabel={t.limitFreeLabel}
                  paidLabel={t.limitPaidLabel}
                  workaround={t.limitWorkaround}
                />
                <p className="limit-compare" style={{ margin: 0, fontSize: "0.875rem", color: "var(--text-muted, inherit)", textAlign: "start" }}>
                  <a href="/api/pay/checkout?plan=studio" data-shipsite-checkout data-product="studio">
                    {t.limitCompare}
                  </a>
                </p>
              </BottomSheet>
            )}
          </div>
          <div className="field">
            <label htmlFor="layout">{t.stemsLabel}</label>
            <select
              id="layout"
              name="layout"
              className="select"
              data-tool-input="layout"
              aria-label="Stem layout"
              value={stems === "4" ? "four-stem" : "two-stem"}
              onChange={(e) => {
                const v = e.currentTarget.value === "four-stem" ? "4" : "2";
                setStems(v);
                trackToolStart(v);
              }}
            >
              <option value="two-stem">{t.option2}</option>
              <option value="four-stem">{t.option4}</option>
            </select>
          </div>
        </div>
        <div className="tool-actions capability-actions">
          <button
            type="submit"
            ref={primaryRef}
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

      <div data-tool-output data-state={phase === "success" && lanes.length > 0 ? "done" : phase === "ready" ? "idle" : phase}>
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
            {phase === "working" && !waitNoteDismissed && (
              <p
                className="wait-offer-line"
                data-shipsite-paywall="wait"
                data-shipsite-moment="wait"
                data-shipsite-offer="fast-intro"
                style={{ margin: "0.35rem 0 0", fontSize: "0.875rem", color: "var(--text-muted, inherit)" }}
              >
                <span>{t.waitOfferLine} </span>
                <a
                  href="/api/pay/checkout?plan=fast"
                  data-shipsite-checkout
                  data-product="fast"
                  data-shipsite-moment="wait"
                  data-shipsite-offer="fast-intro"
                  data-shipsite-cta="wait"
                  onClick={() => {
                    if (waitCtaFiredRef.current) return;
                    waitCtaFiredRef.current = true;
                    track("cta_click", { moment: "wait", offer_id: FAST_INTRO_OFFER.id, variant: "wait" });
                  }}
                >
                  {t.waitOfferLink}
                </a>{" "}
                <button
                  type="button"
                  onClick={() => setWaitNoteDismissed(true)}
                  aria-label={t.waitOfferDismiss}
                  style={{ minWidth: 24, minHeight: 24, border: "1px solid var(--line, rgba(0,0,0,0.15))", background: "transparent", color: "inherit", borderRadius: 6, cursor: "pointer" }}
                >
                  &#215;
                </button>
              </p>
            )}
            {detected && detected.bpm !== null && detected.key !== null && (
              <p className="detected-line" data-detected-tempo-key>
                <span>{t.detectedLabel}:</span> {format(t.detectedLine, { bpm: String(Math.round(detected.bpm)), key: detected.key })}
              </p>
            )}
            {detected && (detected.bpm === null || detected.key === null || !detected.bpmConfident || !detected.keyConfident) && (
              <p className="detected-warning">{t.detectUncertain}</p>
            )}
          </div>
        )}

        {phase === "success" && lanes.length > 0 && (
          <>
            <div className="result-head">
              <p className="result-title">
                {t.resultTitle} <span className="result-duration">{fmtTime(duration)}</span>
              </p>
              {detected && detected.bpm !== null && detected.key !== null && (
                <p className="detected-line" data-detected-tempo-key>
                  {format(t.detectedLine, { bpm: String(Math.round(detected.bpm)), key: detected.key })}
                  {!detected.bpmConfident || !detected.keyConfident ? ` · ${t.detectedApprox}` : ""}
                </p>
              )}
              {stems === "4" && instUrl && (
                <>
                  <a
                    className="btn btn-primary"
                    href={instUrl}
                    download={stemFileName(file?.name ?? "song", "instrumental", "wav")}
                    onClick={() => track("export", { format: "wav", stem: "instrumental" })}
                  >
                    {t.downloadInstrumental} WAV
                  </a>
                  {mp3Urls["instrumental"] && (
                    <a
                      className="quiet-link"
                      href={mp3Urls["instrumental"]}
                      download={stemFileName(file?.name ?? "song", "instrumental", "mp3")}
                      onClick={() => track("export", { format: "mp3", stem: "instrumental" })}
                    >
                      {t.downloadInstrumental} MP3
                    </a>
                  )}
                  <audio
                    className="inst-player"
                    data-stem-preview="instrumental"
                    src={instUrl}
                    controls
                    preload="auto"
                    aria-label="Instrumental preview player"
                  />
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
              <span className="seek" style={{ "--fill": `${duration ? Math.min(100, (pos / duration) * 100) : 0}%` } as CSSProperties}>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(pos, duration || 0)}
                  onChange={(e) => seek(Number(e.currentTarget.value))}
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
                  <li className="lane" key={lane.key} data-stem={lane.key}>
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
                    <span className="lane-downloads">
                      {urls[lane.key] && isInstPromo ? (
                        <a
                          className="btn btn-primary btn-dl"
                          href={urls[lane.key]}
                          download={stemFileName(file?.name ?? "song", "instrumental", "wav")}
                          onClick={() => track("export", { format: "wav", stem: "instrumental" })}
                        >
                          {t.downloadInstrumental} WAV
                        </a>
                      ) : (
                        urls[lane.key] && (
                          <a
                            className="quiet-link"
                            href={urls[lane.key]}
                            download={stemFileName(file?.name ?? "song", stem, "wav")}
                            aria-label={`Download ${lane.key} WAV`}
                            onClick={() => track("export", { format: "wav", stem: lane.key })}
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
                          aria-label={`Download ${lane.key} MP3`}
                          onClick={() => track("export", { format: "mp3", stem: lane.key })}
                        >
                          {t.mp3Label}
                        </a>
                      ) : (
                        <span className="dl-pending">{t.encodingMp3}</span>
                      )}
                    </span>
                    {urls[lane.key] ? (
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
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {/* The result moment: one paid card, right under the finished
                stems, naming what the visitor just got and the one paid
                choice. It never covers the tool's own controls, and the
                limit card (a free limit hit) replaces it, never joins it. */}
            {phase === "success" && longWarnMin === null && (
              <div className="tool-offer" style={{ marginTop: "1rem" }}>
                <OfferCard
                  moment="result"
                  offer={FAST_INTRO_OFFER}
                  title={t.resultOfferTitle}
                  bullets={[t.resultOfferBullet1, t.resultOfferBullet2, t.resultOfferBullet3]}
                  workaround={t.resultOfferFree}
                />
              </div>
            )}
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
                  // The file itself is the problem when it is not audio:
                  // running it again would fail the same way, so the retry
                  // opens the chooser for a different one.
                  if (errorKey === "notAudio") {
                    if (fileInputRef.current) fileInputRef.current.value = "";
                    fileInputRef.current?.click();
                    return;
                  }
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
