// /karaoke-version-maker/: the karaoke landing variant. Its visitor wants a
// singable backing track, so the copy leads — the same split read from the
// accompaniment side — and every route out of the page goes where the reader
// acts: the two tool pages it sits beside, then the plans.

import content from "@/content/karaoke-version-maker.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const primary = content.ctas[0];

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
          </div>
        </section>

        <Sections sections={content.sections} />
        <Faq entries={content.faq} />

        <section className="pd-section" aria-labelledby="karaoke-related-title">
          <div className="pd-wrap">
            <h2 id="karaoke-related-title">Related pages</h2>
            <p className="pd-lede">
              The same split read from the other half: <a href="/vocal-remover/">the vocal remover</a> puts the tool on its first screen for the vocal-out job, and <a href="/acapella-extractor/">the acapella extractor</a> walks the vocal side of the split, step by step.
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
