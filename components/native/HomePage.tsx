// The home page: the approved first-screen comp, then the sections the copy
// approves, in the content file's order.

import content from "@/content/home.json";
import type { ContentSection } from "./PageParts";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

export default function HomePage() {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="hero">
          <div className="hero-inner">
            <div className="hero-head">
              <h1>{content.h1}</h1>
            </div>
            <div className="hero-tool" id="split">
              <StemTool t={t} />
            </div>
            <p className="hero-note">
              <Rich text={content.heroText} />
            </p>
          </div>
        </section>

        <Sections sections={content.sections as ContentSection[]} />
        <Faq entries={content.faq} />
        <Closing
          text="One song in, two stems out — with the vocal gone. Keep reading: [how vocal separation works](/how-vocal-separation-works/), the [karaoke version maker](/karaoke-version-maker/) for the sing-along half, and the [stem splitter](/stem-splitter/) guide for drums and bass on their own. When the instrumental is the only file you need, the [remove vocals](/remove-vocals/) page takes the singing out of any track in your browser."
          label="Split another song"
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
