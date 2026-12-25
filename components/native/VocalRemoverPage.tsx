// /vocal-remover/: the task page. Its visitor wants the vocal gone now, so the
// tool is the first screen and the copy answers what to do with the result.

import content from "@/content/vocal-remover.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

export default function VocalRemoverPage() {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="hero hero-tight">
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

        <Sections sections={content.sections} />
        <Faq entries={content.faq} />

        <Closing text="Your song is on your device, not ours. Take the vocal out now." label="Remove vocals from a song" />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
