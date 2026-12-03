import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { SplitTool, SampleSplit } from "@/components/native/SplitTool";
import { uiStringsFor } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import about from "@/content/about.json";

type Item = { title: string; body: string };
type Section = { id: string; title: string; body?: string; items?: Item[] };
type Faq = { question: string; answer: string };
type AboutDoc = {
  h1: string;
  heroText: string;
  ctas: { label: string; href: string }[];
  sections: Section[];
  faq: Faq[];
};

const strings = uiStringsFor("en");
const doc = about as unknown as AboutDoc;
const faqHeading = "Questions people ask";

export default function AboutPage() {
  const cta = doc.ctas[0];
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/about/" />
      <main id="main">
        <article className="reading page-head">
          <h1>{doc.h1}</h1>
          <p className="lede">{rich(doc.heroText)}</p>
        </article>

        {/* The page's own words promise the tool on this page ("The tool is
            right here on this page"), the before/after below it, so this
            tool_variant renders the site's existing tool and its credited
            sample result — the same first-screen arrangement as home. */}
        <section className="tool-row solo container" id="tool">
          <div className="tool-col">
            <SplitTool strings={strings} />
            <SampleSplit strings={strings} />
          </div>
        </section>

        <div className="reading">
          {doc.sections.map((sec) => (
            <section className="page-sec" id={sec.id} key={sec.id}>
              <h2>{sec.title}</h2>
              {sec.body ? <p>{rich(sec.body)}</p> : null}
              {sec.items ? (
                <ol className="about-steps">
                  {sec.items.map((item) => (
                    <li key={item.title}>
                      <strong>{item.title}</strong>
                      <span>{rich(item.body)}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </section>
          ))}

          {doc.faq.length > 0 ? (
            <section className="page-sec" id="about-faq">
              <h2>{faqHeading}</h2>
              <div className="faq">
                {doc.faq.map((f) => (
                  <details key={f.question}>
                    <summary>{f.question}</summary>
                    <p>{rich(f.answer)}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          <div className="page-sec ctas-row">
            {cta ? (
              <a className="btn btn-primary" href={cta.href}>
                {cta.label}
              </a>
            ) : null}
            <a className="btn btn-secondary" href="#tool">
              Back to the tool
            </a>
          </div>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
