// /about/ — the trust page for "about instrumental maker". Same family as the
// other reading pages: site chrome, one reading column, the approved copy
// rendered as written, FAQ as <details>, then the page's own calls to action.
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { rich } from "@/lib/rich";
import about from "@/content/about.json";

type Sec = { id: string; title: string; body?: string; items?: { title: string; body: string }[] };
type AboutDoc = {
  h1?: string;
  title?: string;
  heroText?: string;
  sections?: Sec[];
  faq?: { question: string; answer: string }[];
  ctas?: { label: string; href: string; primary?: boolean }[];
};

export default function AboutPage() {
  const doc = about as unknown as AboutDoc;
  const faq = doc.faq ?? [];
  const ctas = doc.ctas ?? [];

  return (
    <div className="page">
      <a className="skip-link" href="#main">Skip to content</a>
      <SiteHeader config={siteConfig} currentPath="/about/" />
      <main id="main" className="page-main">
        <div className="wrap">
          <header className="vr-hero">
            <h1>{doc.h1 ?? doc.title}</h1>
            {doc.heroText ? <p className="hero-lede">{rich(doc.heroText)}</p> : null}
            <p className="freshness">
              <time dateTime="2026-12-07">Last updated 7 December 2026</time>
            </p>
          </header>

          <article className="reading">
            {(doc.sections ?? []).map((sec) => {
              const manyItems = (sec.items?.length ?? 0) >= 3;
              return (
                <section
                  key={sec.id}
                  id={sec.id}
                  className={`page-sec${manyItems ? " cards" : sec.items?.length ? " plain" : ""}`}
                >
                  <h2>{sec.title}</h2>
                  {sec.body ? <p className="sec-body">{rich(sec.body)}</p> : null}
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

            {ctas.length > 0 ? (
              <section className="page-sec ctas-row">
                {ctas.map((cta) => (
                  <a
                    key={cta.href}
                    className={cta.primary ? "btn btn-primary" : "btn btn-secondary"}
                    href={cta.href}
                  >
                    {cta.label}
                  </a>
                ))}
              </section>
            ) : null}
          </article>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </div>
  );
}
