import raw from "@/content/stem-splitter.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Faq, Rich, Sections, type ContentSection } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const content = raw as {
  title: string;
  description: string;
  h1: string;
  heroText: string;
  sections: ContentSection[];
  faq: { question: string; answer: string }[];
  ctas: { label: string; href: string; primary?: boolean }[];
};

export default function StemSplitterPage() {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="hero hero-tight">
          <div className="hero-inner">
            <div className="hero-head">
              <h1>{content.h1}</h1>
            </div>
            <p className="hero-note"><Rich text={content.heroText} /></p>
          </div>
        </section>
        <Sections sections={content.sections} />
        <Faq entries={content.faq} />
        <section className="pd-closing">
          <div className="pd-wrap pd-closing-inner">
            {content.ctas.map((cta) => (
              <a className="pd-closing-link" key={cta.href} href={cta.href}>{cta.label}</a>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
