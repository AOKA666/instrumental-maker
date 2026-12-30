// /remove-vocals-from-song/: the instrumental task page's sibling. Its
// visitor wants the singing gone and the backing track kept, so the copy
// walks the split from the backing-track side and the tool-embed section
// renders the site's own engine right where the copy says "Drop your song
// in below".

import content from "@/content/remove-vocals-from-song.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import StemTool from "./StemTool";
import { Closing, Faq, Rich, Sections } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

// The copy sends the visitor to the tool ("Drop your song in below"), so the
// tool-embed section renders here with the tool itself — the same split read
// from the instrumental side — and the rest of the page keeps the shared
// section rhythm.
const here = content.sections.find((section) => section.id === "tool-embed");
const rest = content.sections.filter((section) => section.id !== "tool-embed");

export default function RemoveVocalsFromSongPage() {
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
          text="Drop a song in, take the singing out, and keep the backing track — the free split runs on your own device."
          href="#tool-embed"
          label="Remove the vocals now"
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
