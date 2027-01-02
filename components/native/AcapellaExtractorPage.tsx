"use client";

// The acapella-extractor page: the approved hero copy, the on-page tool and
// the existing sections, plus an incremental "extract acapella" answer and a
// live example the page synthesizes itself — no example audio ships with the
// site. The page is a client component because the example renders sound
// from oscillators on click; every sentence still lives in
// content/acapella-extractor.json.

import { useCallback, useEffect, useRef, useState } from "react";
import acapellaContent from "@/content/acapella-extractor.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Faq, Rich, Sections, type ContentSection } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

type ExampleCopy = {
  title: string;
  body: string;
  mixButton: string;
  removedButton: string;
  stopButton: string;
  mixCaption: string;
  removedCaption: string;
  error: string;
};

// The example's score: a vocal-like lead placed dead centre (identical in
// both channels) over a backing panned hard left and right with different
// material per side. Cancelling the centre (L − R) removes the lead exactly
// and keeps the wide backing — the simplified principle the page's copy
// describes. Synthesized on demand by an OfflineAudioContext; never fetched.
const LEAD_HZ = [220, 261.63, 329.63, 293.66];
const LEFT_HZ = [110, 164.81, 110, 130.81];
const RIGHT_HZ = [123.47, 146.83, 123.47, 164.81];
const NOTE_SECONDS = 1.35;
const EXAMPLE_SR = 44100;

function SynthExample({ copy }: { copy: ExampleCopy }) {
  const [playing, setPlaying] = useState<"mix" | "removed" | null>(null);
  const [error, setError] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const buffersRef = useRef<{ mix?: AudioBuffer; removed?: AudioBuffer }>({});

  useEffect(() => {
    const ctx = ctxRef.current;
    const source = sourceRef.current;
    return () => {
      try {
        source?.stop();
      } catch {
        /* already ended */
      }
      if (ctx && typeof ctx.close === "function") {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  const stop = useCallback(() => {
    try {
      sourceRef.current?.stop();
    } catch {
      /* already ended */
    }
    sourceRef.current = null;
    setPlaying(null);
  }, []);

  const start = useCallback(
    async (which: "mix" | "removed") => {
      if (playing === which) {
        stop();
        return;
      }
      if (typeof window === "undefined" || typeof OfflineAudioContext === "undefined") {
        setError(true);
        return;
      }
      const AC: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) {
        setError(true);
        return;
      }
      try {
        if (!ctxRef.current || ctxRef.current.state === "closed") ctxRef.current = new AC();
        const ctx = ctxRef.current;
        await ctx.resume().catch(() => {});
        try {
          sourceRef.current?.stop();
        } catch {
          /* nothing playing yet */
        }
        sourceRef.current = null;
        if (!buffersRef.current.mix || !buffersRef.current.removed) {
          // Synthesize once, on this press: Web Audio renders the mix, then
          // the page derives the centre-cancelled version from it in JS.
          const total = LEAD_HZ.length * NOTE_SECONDS;
          const offline = new OfflineAudioContext(2, Math.ceil(EXAMPLE_SR * total), EXAMPLE_SR);
          const master = offline.createGain();
          master.gain.value = 0.6;
          master.connect(offline.destination);
          const note = (
            freq: number,
            at: number,
            dur: number,
            type: OscillatorType,
            pan: number,
            level: number,
          ) => {
            const osc = offline.createOscillator();
            osc.type = type;
            osc.frequency.value = freq;
            const gain = offline.createGain();
            gain.gain.setValueAtTime(0.0001, at);
            gain.gain.linearRampToValueAtTime(level, at + 0.04);
            gain.gain.setValueAtTime(level, at + dur - 0.15);
            gain.gain.linearRampToValueAtTime(0.0001, at + dur);
            const panner = offline.createStereoPanner();
            panner.pan.value = pan;
            osc.connect(gain);
            gain.connect(panner);
            panner.connect(master);
            osc.start(at);
            osc.stop(at + dur);
          };
          LEAD_HZ.forEach((freq, i) => {
            const at = i * NOTE_SECONDS + 0.08;
            note(freq, at, NOTE_SECONDS - 0.16, "triangle", 0, 0.55);
            note(freq * 2, at, NOTE_SECONDS - 0.16, "sine", 0, 0.14);
          });
          LEFT_HZ.forEach((freq, i) =>
            note(freq, i * NOTE_SECONDS + 0.08, NOTE_SECONDS - 0.06, "sawtooth", -1, 0.15),
          );
          RIGHT_HZ.forEach((freq, i) =>
            note(freq, i * NOTE_SECONDS + 0.08, NOTE_SECONDS - 0.06, "sawtooth", 1, 0.15),
          );
          const rendered = await offline.startRendering();
          const left = rendered.getChannelData(0);
          const right = rendered.getChannelData(1);
          const mix = ctx.createBuffer(2, rendered.length, EXAMPLE_SR);
          mix.getChannelData(0).set(left);
          mix.getChannelData(1).set(right);
          const removed = ctx.createBuffer(2, rendered.length, EXAMPLE_SR);
          const removedLeft = removed.getChannelData(0);
          const removedRight = removed.getChannelData(1);
          for (let i = 0; i < rendered.length; i++) {
            const side = (left[i] - right[i]) * 0.9;
            removedLeft[i] = side;
            removedRight[i] = side;
          }
          buffersRef.current = { mix, removed };
        }
        const buffer = which === "mix" ? buffersRef.current.mix : buffersRef.current.removed;
        if (!buffer) throw new Error("example buffers missing");
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.onended = () => {
          if (sourceRef.current === source) {
            sourceRef.current = null;
            setPlaying(null);
          }
        };
        sourceRef.current = source;
        source.start();
        setPlaying(which);
      } catch {
        setError(true);
      }
    },
    [playing, stop],
  );

  return (
    <section className="pd-section" aria-labelledby="extract-example-title">
      <div className="pd-wrap">
        <h2 id="extract-example-title">{copy.title}</h2>
        <p className="pd-lede">
          <Rich text={copy.body} />
        </p>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", margin: "16px 0 10px" }}>
          <button type="button" className="st-secondary" onClick={() => void start("mix")}>
            {playing === "mix" ? copy.stopButton : copy.mixButton}
          </button>
          <button type="button" className="st-secondary" onClick={() => void start("removed")}>
            {playing === "removed" ? copy.stopButton : copy.removedButton}
          </button>
        </div>
        {playing ? (
          <p className="pd-lede" role="status">
            {playing === "mix" ? copy.mixCaption : copy.removedCaption}
          </p>
        ) : null}
        {error ? (
          <p className="pd-lede" role="alert">
            {copy.error}
          </p>
        ) : null}
      </div>
    </section>
  );
}

export default function AcapellaExtractorPage() {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="hero" id="split">
          <div className="hero-inner">
            <div className="hero-head">
              <h1>{acapellaContent.h1}</h1>
            </div>
            <div className="hero-tool">
              <StemTool t={t} />
            </div>
            <p className="hero-note"><Rich text={acapellaContent.heroText} /></p>
          </div>
        </section>
        <Sections sections={acapellaContent.sections as ContentSection[]} />
        <SynthExample copy={acapellaContent.example} />
        <Faq entries={acapellaContent.faq} />
        <section className="pd-section" aria-labelledby="karaoke-related-title">
          <div className="pd-wrap">
            <h2 id="karaoke-related-title">Working toward a song you can sing over?</h2>
            <p className="pd-lede">
              Turn the same split around on the <a href="/karaoke-version-maker/">karaoke version maker</a> page: keep the accompaniment instead of the vocal, run the vocal-share check, and download the backing track.
            </p>
            <p>
              Want the drums and bass separated on their own too? The <a href="/stem-splitter/">stem splitter</a> guide covers what a four-stem split returns and when it earns its place.
            </p>
          </div>
        </section>
        <section className="pd-closing">
          <div className="pd-wrap pd-closing-inner">
            {acapellaContent.ctas.map((cta) => (
              <a className="pd-closing-link" key={cta.href} href={cta.href}>{cta.label}</a>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
