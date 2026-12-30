// /make-instrumental-from-song/: the instrumental task page, tool-adjacent.
// Its visitor wants the backing track, so the page leads with the walkthrough's
// promise and embeds the site's own engine — the same split read from the
// instrumental side — right where the copy says "Drop a song in below".

import content from "@/content/make-instrumental-from-song.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");
const primary = content.ctas[0];

// The copy sends the visitor to the tool ("Drop a song in below — the tool
// embedded here"), so the tool-embed section renders here with the tool
// itself, and the rest of the page keeps the shared section rhythm.
const here = content.sections.find((section) => section.id === "tool-embed");
const rest = content.sections.filter((section) => section.id !== "tool-embed");

export default function MakeInstrumentalFromSongPage() {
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

        {here ? (
          <section className="pd-section" id={here.id} aria-labelledby={`${here.id}-title`}>
            <div className="pd-wrap">
              <h2 id={`${here.id}-title`}>{here.title}</h2>
              {here.body ? (
                <p className="pd-lede">
                  <Rich text={here.body} />
                </p>
              ) : null}
              <div className="hero-tool">
                <StemTool t={t} />
              </div>
            </div>
          </section>
        ) : null}

        <Sections sections={rest} />
        <Faq entries={content.faq} />


        <Closing
          text="Drop a song in and take the backing track home: the free split runs on your own device."
          href="#tool-embed"
          label="Split a song now"
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
