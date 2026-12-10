// /vocal-remover/ — the named tool page for "remove vocals from a song".
// The visitor here already knows what they want, so the tool opens at the top
// of the page with nothing competing with it: the headline, then the same
// splitter the home page carries. The lede sits under the tool card, and the
// sections below answer the questions a vocal-removal searcher asks, in the
// order the arc gives: three steps, a real before/after to listen to, which
// songs separate cleanly, WAV or MP3, the common questions, and back to the
// tool.
import { SampleSplit, SplitTool } from "@/components/native/SplitTool";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { PageContent, PageTable } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import type { NativeRouteProps } from "@/components/native/registry";

type Step = { title: string; body: string };
type Item = { title: string; body: string };
type Section = {
  id: string;
  title: string;
  body?: string;
  steps?: Step[];
  items?: Item[];
  sample?: boolean;
  table?: PageTable;
};
type Faq = { question: string; answer: string };

// The page's own section shape carries two extras the shared type has no
// field for (sample, and an optional body), so sections are replaced rather
// than intersected: an intersection would keep PageSection[] as the type of
// the mapped element and hide the extras.
type VocalRemoverContent = Omit<PageContent, "sections"> & {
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
          </header>

          <section id="tool" className="tool-anchor" aria-label={strings.tool.accessibilityName}>
            <SplitTool strings={strings} />
            <div className="tool-lede">
              <p className="hero-lede">{rich(copy.heroText)}</p>
              <p className="freshness">
                <time dateTime="2026-12-10">Last updated 10 December 2026</time>
              </p>
            </div>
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
                {sec.sample ? <SampleSplit strings={strings} /> : null}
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
                {sec.table ? (
                  <div className="table-wrap">
                    <table className="sec-table">
                      {sec.table.caption ? <caption>{sec.table.caption}</caption> : null}
                      <thead>
                        <tr>
                          {sec.table.columns.map((col) => (
                            <th key={col} scope="col">{col}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sec.table.rows.map((row) => (
                          <tr key={row.cells[0]}>
                            {row.cells.map((cell, i) =>
                              i === 0 ? (
                                <th key={i} scope="row">{cell}</th>
                              ) : (
                                <td key={i}>{cell}</td>
                              ),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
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

          <section id="try-again" className="closing-cta">
            <h2>Try another song</h2>
            <p>
              The splitter is at the top of this page, ready for the next file: drop it in, listen to both stems, download what you need.
            </p>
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
