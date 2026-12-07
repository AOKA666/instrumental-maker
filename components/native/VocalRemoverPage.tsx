// /vocal-remover/ — the named tool page for "remove vocals from a song".
// The visitor here already knows what they want, so the tool opens at the top
// of the page with no hero picture competing with it: headline, one sentence,
// then the same splitter the home page carries, with the sample split beneath
// it. The sections below answer the questions a vocal-removal searcher asks,
// in the order the arc gives, and the page ends back at the tool.
import { SampleSplit, SplitTool } from "@/components/native/SplitTool";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import type { NativeRouteProps } from "@/components/native/registry";

type Step = { title: string; body: string };
type Item = { title: string; body: string };
type Section = { id: string; title: string; body?: string; steps?: Step[]; items?: Item[] };
type Faq = { question: string; answer: string };

type VocalRemoverContent = PageContent & {
  h1: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: Section[];
  faq?: Faq[];
};

export default function VocalRemoverPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor("en");
  const copy = content as VocalRemoverContent;
  const faq = copy.faq ?? [];

  return (
    <div className="page">
      <a className="skip-link" href="#main">{strings.skipToContent}</a>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main" className="page-main">
        <div className="wrap">
          <header className="vr-hero">
            <h1>{copy.h1}</h1>
            <p className="hero-lede">{rich(copy.heroText)}</p>
            <p className="freshness">
              <time dateTime="2026-12-06">Last updated 6 December 2026</time>
            </p>
          </header>

          <section id="tool" className="tool-anchor" aria-label={strings.tool.accessibilityName}>
            <SplitTool strings={strings} />
            <SampleSplit strings={strings} />
          </section>

          <article className="reading">
          {copy.sections.map((sec) => {
            const manyItems = (sec.items?.length ?? 0) >= 3;
            return (
              <section
                key={sec.id}
                id={sec.id}
                className={`page-sec${manyItems ? " cards" : sec.steps ? "" : " plain"}`}
              >
                <h2>{sec.title}</h2>
                {sec.body ? <p className="sec-body">{rich(sec.body)}</p> : null}
                {sec.steps ? (
                  <ol className="steps">
                    {sec.steps.map((step) => (
                      <li key={step.title}>
                        <h3>{step.title}</h3>
                        <p>{rich(step.body)}</p>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {sec.items ? (
                  manyItems ? (
                    <ul className="cards-grid">
                      {sec.items.map((item) => (
                        <li className="point-card" key={item.title}>
                          <h3>{item.title}</h3>
                          <p>{rich(item.body)}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul className="points">
                      {sec.items.map((item) => (
                        <li key={item.title}>
                          <h3>{item.title}</h3>
                          <p>{rich(item.body)}</p>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </section>
            );
          })}

          {faq.length > 0 ? (
            <section id="faq" className="page-sec">
              <h2>Frequently asked questions</h2>
              <div className="faq">
                {faq.map((entry) => (
                  <details key={entry.question}>
                    <summary>{entry.question}</summary>
                    <p>{rich(entry.answer)}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          <section className="closing-cta">
            <p>
              <a href="#tool">Remove the vocals from your song now</a>
            </p>
          </section>
          </article>
        </div>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
