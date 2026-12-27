"use client";

// The site's tool: split a song into stems on the visitor's own device.
// Engine: lib/split/engine.ts (REPET background + HPSS, Wiener masks that sum
// to 1, so the stems add back to the mix exactly). Nothing is uploaded.
//
// DOM contract (QA drives the tool through it):
//   [data-tool-input="song"]  the file input
//   [data-tool-input="stems"] the stem-count select (values "2" and "4")
//   [data-tool-output]        the result region
//   [data-stem="vocals"]      one stem lane, with [data-play] and the downloads

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NotAudioError, StopError, decodeAudio, separate, type ProgressInfo } from "@/lib/split/engine";
import { separateAI } from "@/lib/split/ai";
import { encodeMp3 } from "@/lib/split/mp3";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { reportExport, reportTaskComplete, reportTaskStart } from "./native-events";

const FREE_LIMIT_SECONDS = 8 * 60;
const MAX_MP3_STEMS = 2; // the two primary lanes get an MP3 with the result

type Phase = "idle" | "reading" | "working" | "encoding" | "done" | "error";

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
  lanes: Lane[];
  seconds: number;
  sampleRate: number;
  share: number;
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
  if (!first || first.length === 0) return new Array(buckets).fill(0);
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

export default function StemTool({ t }: { t: UiStrings }) {
  const [file, setFile] = useState<File | null>(null);
  const [fileSeconds, setFileSeconds] = useState(0);
  const [ai, setAI] = useState(true);
  const [stems, setStems] = useState<"2" | "4">("2");
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ProgressInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SplitOutcome | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, number>>({});
  const [dragging, setDragging] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState(false);
  // The download key ("wav:vocals", "mp3:instrumental") whose file the browser
  // is preparing right now: repeat clicks are ignored and the anchor shows the
  // in-flight label so the visitor does not click again.
  const [downloading, setDownloading] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const stopRef = useRef(false);
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const urls = useRef<string[]>([]);
  const mp3Jobs = useRef<Set<string>>(new Set());
  const mp3Pending = useRef<Set<string>>(new Set());
  const toolRef = useRef<HTMLDivElement | null>(null);
  const downloadTimer = useRef<number | null>(null);

  const working = phase === "reading" || phase === "working" || phase === "encoding";
  const [elapsedSec, setElapsedSec] = useState(0);

  // Seconds since this split started, ticked about once a second. Leaving the
  // working phases (stop, error, done, a new file, unmount) clears the timer.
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

  useEffect(() => {
    return () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
      if (downloadTimer.current !== null) window.clearTimeout(downloadTimer.current);
      downloadTimer.current = null;
      setDownloading(null);
    };
  }, []);

  const resetResult = useCallback(() => {
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current = [];
    audioRefs.current = {};
    setOutcome(null);
    setPlaying(null);
    setPositions({});
    setNotice(null);
    setError(null);
    if (downloadTimer.current !== null) {
      window.clearTimeout(downloadTimer.current);
      downloadTimer.current = null;
    }
    setDownloading(null);
  }, []);

  // Shared handler for the WAV and MP3 download anchors: the first click
  // reports the export and starts a brief in-flight state (the browser is
  // preparing the blob/file), a click on that same anchor while it is in
  // flight is swallowed with preventDefault so it cannot re-trigger or pile
  // up dead downloads. The anchor stays a real <a download> the whole time
  // and returns to its normal look when the timeout clears the state.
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

  const pickFile = useCallback(
    (next: File | null) => {
      resetResult();
      setProgress(null);
      setPhase("idle");
      setFile(next);
      setFileSeconds(0);
      if (next) {
        showDuration(next);
      }
    },
    [resetResult],
  );

  const showDuration = useCallback((next: File) => {
    // The duration read is best-effort: the engine's decode is the real one.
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

  // The bundled sample takes the exact same path as an upload: it becomes a
  // File and goes through pickFile, so nothing about the tool changes.
  const loadSample = useCallback(async () => {
    setSampleError(false);
    setSampleLoading(true);
    try {
      const response = await fetch("/samples/karaoke-sample.mp3");
      if (!response.ok) throw new Error(`sample ${response.status}`);
      const blob = await response.blob();
      pickFile(new File([blob], "karaoke-sample.mp3", { type: "audio/mpeg" }));
    } catch {
      setSampleError(true);
    } finally {
      setSampleLoading(false);
    }
  }, [pickFile]);

  const fail = useCallback((message: string) => {
    setError(message);
    setPhase("error");
    setProgress(null);
  }, []);

  // One encode per stem, whoever asked for it: the result encodes the two
  // primary stems at once, and a press on any other waits for its own.
  const startMp3 = useCallback((key: string, channels: Float32Array[], sampleRate: number) => {
    if (mp3Jobs.current.has(key)) return;
    mp3Jobs.current.add(key);
    setOutcome((prev) =>
      prev
        ? { ...prev, lanes: prev.lanes.map((item) => (item.key === key ? { ...item, mp3Working: true } : item)) }
        : prev,
    );
    void (async () => {
      try {
        const mp3 = await encodeMp3(channels, sampleRate, 192);
        const mp3Url = URL.createObjectURL(mp3);
        urls.current.push(mp3Url);
        setOutcome((prev) =>
          prev
            ? {
                ...prev,
                lanes: prev.lanes.map((item) => (item.key === key ? { ...item, mp3, mp3Url, mp3Working: false } : item)),
              }
            : prev,
        );
      } catch {
        setOutcome((prev) =>
          prev ? { ...prev, lanes: prev.lanes.map((item) => (item.key === key ? { ...item, mp3Working: false } : item)) } : prev,
        );
      } finally {
        mp3Jobs.current.delete(key);
      }
    })();
  }, []);

  const runSplit = useCallback(async () => {
    if (!file) {
      setError(t.toolErrorNotReady);
      inputRef.current?.focus();
      return;
    }
    resetResult();
    stopRef.current = false;
    reportTaskStart({ stems, source: "device" });
    setPhase("reading");
    setProgress({ stage: "separating", frac: 0.02 });
    toolRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const started = performance.now();
    let left: Float32Array;
    let right: Float32Array;
    try {
      const decoded = await decodeAudio(file);
      if (decoded.duration > FREE_LIMIT_SECONDS + 1) {
        fail(formatMessage(t.toolErrorTooLong, { minutes: Math.round(decoded.duration / 60) }));
        return;
      }
      left = decoded.left;
      right = decoded.right;
    } catch (err) {
      if (err instanceof NotAudioError) {
        const message = err.message.replace(/^not_audio:\s*/, "");
        if (/no audible audio/i.test(message)) {
          // A file with no audible samples: split a short silent bed so the
          // visitor still gets empty stems and honest figures, not a dead end.
          const frames = 44100;
          left = new Float32Array(frames);
          right = new Float32Array(frames);
        } else if (/took too long/i.test(message)) {
          // The engine's 20-second decode deadline: the device could not keep
          // up, so the message points at retrying rather than at the file.
          fail(t.toolErrorDecodeSlow);
          return;
        } else {
          fail(t.toolErrorDecode);
          return;
        }
      } else {
        fail(t.toolErrorDecode);
        return;
      }
    }
    if (stopRef.current) {
      // Stop is honoured, but the visitor sees why the tool went quiet.
      setPhase("idle");
      setProgress(null);
      setNotice(t.toolStopped);
      return;
    }
    setPhase("working");
    let result;
    try {
      result = ai ? await separateAI(left, right, stems, () => stopRef.current, setProgress) : await separate(left, right, {
        stems,
        shouldStop: () => stopRef.current,
        onProgress: (p) => setProgress(p),
      });
    } catch (err) {
      if (err instanceof StopError) {
        setPhase("idle");
        setProgress(null);
        setNotice(t.toolStopped);
        return;
      }
      fail(ai ? "AI separation failed. Check your connection or select Quick mode and retry." : t.toolErrorGeneric);
      return;
    }
    const seconds = (performance.now() - started) / 1000;
    setPhase("encoding");
    setProgress({ stage: "finishing", frac: 0.97 });

    const names = result.names;
    const laneChannels: { key: string; name: string; channels: Float32Array[] }[] = names.map((name, lane) => ({
      key: slug(name),
      name,
      channels: [result.channels[lane * 2], result.channels[lane * 2 + 1]],
    }));

    // The instrumental of a four-stem split is the sum of everything but vocals.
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

    let mixEnergy = 0;
    for (let i = 0; i < left.length; i += 2) mixEnergy += left[i] * left[i] + right[i] * right[i];
    const vocalLane = laneChannels.find((lane) => lane.key === "vocals");
    const share = mixEnergy > 0 && vocalLane ? (energyOf(vocalLane.channels) / mixEnergy) * 100 : 0;

    const built: Lane[] = laneChannels.map((lane) => {
      const wav = encodeWav(lane.channels, result.sampleRate);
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

    setOutcome({ lanes: built, seconds, sampleRate: result.sampleRate, share });
    setProgress({ stage: "finishing", frac: 1 });
    setPhase("done");
    reportTaskComplete({ stems, seconds: Math.round(seconds), source: "device" });
    setPositions({});

    // MP3s for the two primary lanes travel with the result; the rest encode
    // when the visitor asks (the button says so while it works).
    const primary = ["instrumental", "vocals"]
      .map((key) => built.find((lane) => lane.key === key))
      .filter((lane): lane is Lane => Boolean(lane))
      .slice(0, MAX_MP3_STEMS);
    for (const lane of primary) startMp3(lane.key, lane.channels, result.sampleRate);
  }, [ai, fail, file, resetResult, startMp3, stems, t]);

  // A press on a stem whose MP3 is still encoding must still end in a file:
  // the stem is queued and its download starts the moment the bytes exist.
  const requestMp3 = useCallback(
    (key: string) => {
      const lane = outcome?.lanes.find((item) => item.key === key);
      if (!lane || lane.mp3Url) return;
      mp3Pending.current.add(key);
      startMp3(key, lane.channels, outcome?.sampleRate ?? 44100);
    },
    [outcome, startMp3],
  );

  useEffect(() => {
    const lanes = outcome?.lanes ?? [];
    for (const lane of lanes) {
      if (!lane.mp3Url || !mp3Pending.current.has(lane.key)) continue;
      mp3Pending.current.delete(lane.key);
      const anchor = document.createElement("a");
      anchor.href = lane.mp3Url;
      anchor.download = `${file ? file.name.replace(/\.[^.]+$/, "") : "song"} - ${lane.name}.mp3`;
                      reportExport({ format: "mp3", stem: lane.key });
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }
  }, [outcome, file]);

  const stop = useCallback(() => {
    stopRef.current = true;
  }, []);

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

  const duration = useMemo(() => {
    if (!outcome || outcome.lanes.length === 0) return 0;
    return outcome.lanes[0].channels[0]?.length ? outcome.lanes[0].channels[0].length / 44100 : 0;
  }, [outcome]);

  // The engine measures what is left only while it separates. Until its first
  // estimate the line says what is usual, and once the bar is full it says the
  // files are being written: never a number the engine does not have.
  const etaSeconds = progress?.etaSec && progress.etaSec > 0 ? Math.max(1, Math.round(progress.etaSec)) : null;
  const barFrac = Math.max(0, Math.min(1, progress?.frac ?? 0));
  const chips = [t.toolStepRead, t.toolStepAnalyse, t.toolStepMasks, t.toolStepSeparate, t.toolStepWrite];
  const chipNow =
    phase === "reading" ? 0 : phase === "encoding" ? 4 : barFrac < 0.13 ? 1 : barFrac < 0.55 ? 2 : 3;
  // The headline says the stage that is running now, in the same order as the chips.
  const stageText =
    phase === "reading"
      ? t.toolStageRead
      : phase === "encoding"
        ? t.toolStageWrite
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
      : ai ? "Keep this tab open while AI runs on your device." : t.toolEtaPending;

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
      default:
        return t.toolStemOther;
    }
  };

  return (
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
            const dropped = event.dataTransfer.files?.[0];
            if (dropped) pickFile(dropped);
          }}
        >
          <input
            ref={inputRef}
            className="st-file-input"
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
            data-tool-input="song"
            onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
          />
          {file ? (
            <span className="st-file-row">
              <span className="st-file-name">{file.name}</span>
              <span className="st-file-meta">
                {fileSeconds > 0 ? `${formatClock(fileSeconds)} · ` : ""}
                {t.toolFileOnDevice}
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
              <span className="st-drop-hint">{t.toolDropHint}</span>
            </>
          )}
          <span className="st-choose">{file ? t.toolChooseFile.replace("Choose", "Replace") : t.toolChooseFile}</span>
        </label>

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
            <label htmlFor="split-mode" className="st-label">Separation mode</label>
            <select id="split-mode" value={ai ? "ai" : "quick"} disabled={working}
              onChange={e => { setAI(e.target.value === "ai"); resetResult(); setPhase("idle"); }}>
              <option value="ai">AI (HTDemucs)</option>
              <option value="quick">Quick (basic)</option>
            </select>
          </div>
        </div>
        <p style={{fontSize:14,lineHeight:1.5,margin:0}}>
          {ai ? "First use downloads about 200 MB. Your song stays on this device. Processing may take several minutes."
            : "Faster separation without a model download. Some vocals and instruments may overlap."}
        </p>
        <div className="st-row">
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
                const next = event.target.value === "4" ? "4" : "2";
                setStems(next);
                if (outcome) resetResult();
              }}
            >
              <option value="2">{t.toolStems2}</option>
              <option value="4">{t.toolStems4}</option>
            </select>
          </div>
          {file ? (
            <button type="button" className="st-quiet" onClick={() => pickFile(null)} disabled={working}>
              {t.toolFileRemove}
            </button>
          ) : null}
        </div>

        <button
          type="button"
          data-tool-start
          data-tool-primary
          data-jtbd-action
          className={`st-primary${file ? " is-ready" : " is-idle"}`}
          aria-disabled={!file}
          aria-busy={working || undefined}
          onClick={() => {
            if (working) return;
            void runSplit();
          }}
        >
          {working ? t.toolStartWorking : file ? t.toolStartReady : t.toolStartIdle}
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
            <p className="st-stage">{ai && phase === "working" ? (barFrac < .2 ? "Loading HTDemucs..." : "Separating with HTDemucs...") : stageText}</p>
            <div
              className="st-bar"
              role="progressbar"
              aria-label={t.toolProgressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(barFrac * 100)}
            >
              <span style={{ width: `${Math.max(4, barFrac * 100)}%` }} />
            </div>
            <div className="st-working-foot">
              {/* The numbers tick every second: kept out of the polite live region so a screen reader hears the stage, not a clock. */}
              <span className="st-wait" aria-live="off">
                <span className="st-eta">{etaText}</span>
                <span className="st-elapsed">{formatMessage(t.toolElapsed, { time: formatClock(elapsedSec) })}</span>
              </span>
              <button type="button" className="st-secondary" onClick={stop}>
                {t.toolCancel}
              </button>
            </div>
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
          </div>
        ) : null}

        {!working && outcome ? (
          <div className="st-result">
            <h3 className="st-result-title">{t.toolResultTitle}</h3>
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
                        download={`${file ? file.name.replace(/\.[^.]+$/, "") : "song"} - ${lane.name}.wav`}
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
                          download={`${file ? file.name.replace(/\.[^.]+$/, "") : "song"} - ${lane.name}.mp3`}
                          data-download="mp3"
                          aria-busy={downloading === `mp3:${lane.key}` || undefined}
                          onClick={(event) => handleDownloadClick(event, "mp3", lane.key)}
                        >
                          {downloading === `mp3:${lane.key}`
                            ? formatMessage(t.toolDownloadingMp3, { stem: stemLabel(lane.key) })
                            : formatMessage(t.toolDownloadMp3, { stem: stemLabel(lane.key) })}
                          <span className="st-size">{Math.max(1, Math.round((lane.mp3?.size ?? 0) / 1048576))} MB</span>
                        </a>
                      ) : (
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
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
            <dl className="st-measures">
              <div className="st-measure">
                <dd data-measurement="split-time">{formatMessage(t.toolSeconds, { value: Math.round(outcome.seconds) })}</dd>
                <dt>{t.toolMeasureSplit}</dt>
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
            <div className="st-result-foot">
              <button
                type="button"
                className="st-secondary"
                onClick={() => {
                  pickFile(null);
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
  );
}
