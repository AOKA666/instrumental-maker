// /remove-vocals/: the standalone "remove vocals" entry point. The visitor
// arrives from the search term wanting the singing gone; this page explains
// the split and hands them to the tool on the home page, which runs it.

import content from "@/content/remove-vocals.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

export default function RemoveVocalsPage() {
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

        <Closing text={content.closingText} href="/" label="Remove vocals with the home page tool" />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
