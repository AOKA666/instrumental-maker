// /karaoke-version-maker/: the karaoke landing variant. Its visitor wants a
// singable backing track, so the copy leads — the same split read from the
// accompaniment side — and every route out of the page goes where the reader
// acts: the two tool pages it sits beside, then the plans.

import content from "@/content/karaoke-version-maker.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");
const primary = content.ctas[0];

// The copy promises the tool on this page ("Load your song below") and the
// primary CTA anchors to #make-it-here, so the make-it-here section renders
// here with the tool itself — the engine with the karaoke preset (a two-stem
// split) already chosen — right under its intro. The rest of the page keeps
// the shared section rhythm.
const here = content.sections.find((section) => section.id === "make-it-here");
const rest = content.sections.filter((section) => section.id !== "make-it-here");

export default function KaraokeVersionMakerPage() {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="hero hero-tight">
          <div className="hero-inner">
            <div className="hero-head">
              <h1>{content.h1}</h1>
            </div>
            <p className="hero-note">
              <Rich text={content.heroText} />
            </p>
            {/* The approved copy sends the visitor to the tool ("Load your
                song below"), so the hero's action leads to it: the primary
                CTA from the content JSON, anchored to #make-it-here. */}
            <div className="hero-cta">
              <a className="st-primary" href={primary.href}>
                {primary.label}
              </a>
            </div>
          </div>
        </section>

        {here ? (
          <section className="pd-section" id={here.id} aria-labelledby={`${here.id}-title`}>
            <div className="pd-wrap">
              <h2 id={`${here.id}-title`}>{here.title}</h2>
              <p className="pd-lede">
                <Rich text={here.body} />
              </p>
              <div className="hero-tool">
                <StemTool t={t} />
              </div>
            </div>
          </section>
        ) : null}
        <Sections sections={rest} />
        <Faq entries={content.faq} />

        <section className="pd-section" aria-labelledby="karaoke-related-title">
          <div className="pd-wrap">
            <h2 id="karaoke-related-title">Related pages</h2>
            <p className="pd-lede">
              The same split read from the other half: <a href="/vocal-remover/">the vocal remover</a> puts the tool on its first screen for the vocal-out job, and <a href="/acapella-extractor/">the acapella extractor</a> walks the vocal side of the split, step by step. Need the drums and bass on their own too? The <a href="/stem-splitter/">stem splitter</a> guide covers what a four-stem split returns.
            </p>
          </div>
        </section>

        <Closing
          text="Pick the song you sing tonight: the free split runs on your own device."
          href={primary.href}
          label={primary.label}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
