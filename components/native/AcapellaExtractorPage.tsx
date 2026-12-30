import acapellaContent from "@/content/acapella-extractor.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Faq, Rich, Sections, type ContentSection } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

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
