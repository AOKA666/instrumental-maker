// /how-vocal-separation-works/: the definition page. Its visitor asks how a
// vocal can come out of a finished mix and which songs survive it, so the copy
// leads, the section parts carry it, and every route back to the tool is a link
// the reader can take where the question ends.

import content from "@/content/how-vocal-separation-works.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const primary = content.ctas[0];

export default function HowVocalSeparationWorksPage() {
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
        <Faq entries={content.faq} title="Frequently asked questions" />

        <Closing
          text="Hear it on one song you know: the free split runs on your own device. If the singing is the only part you want gone, the [remove vocals](/remove-vocals/) page is the short path from full mix to instrumental."
          href={primary.href}
          label={primary.label}
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
