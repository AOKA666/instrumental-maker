// /about/ — the entity page for "about Instrumental Maker". Same family as
// /vocal-remover/: the site's header and footer, one reading column, the
// approved copy rendered as written, and a closing call back into the tool.
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { rich } from "@/lib/rich";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent } from "@/lib/content";
import type { NativeRouteProps } from "@/components/native/registry";

type Item = { title: string; body: string };
type Section = { id: string; title: string; body?: string; items?: Item[] };
type Faq = { question: string; answer: string };

type AboutContent = PageContent & {
  h1: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: Section[];
  faq?: Faq[];
};

export default function AboutPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor("en");
  const copy = content as AboutContent;
  const faq = copy.faq ?? [];
  // The freshness line follows the route's real last content change (the same
  // date the sitemap reports), so it can never drift from the copy.
  const updatedIso = route.lastModified ?? "2026-12-08";
  const updatedLabel = new Date(`${updatedIso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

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
              <time dateTime={updatedIso}>Last updated {updatedLabel}</time>
            </p>
            {copy.ctas?.length ? (
              <div className="hero-ctas">
                {copy.ctas.map((cta) => (
                  <a key={cta.href} className={cta.primary ? "btn btn-primary" : "btn btn-secondary"} href={cta.href}>
                    {cta.label}
                  </a>
                ))}
              </div>
            ) : null}
          </header>

          <article className="reading">
            {copy.sections.map((sec) => {
              const manyItems = (sec.items?.length ?? 0) >= 3;
              return (
                <section
                  key={sec.id}
                  id={sec.id}
                  className={`page-sec${manyItems ? " cards" : sec.items ? "" : " plain"}`}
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

            <section className="closing-cta">
              <p>
                <a href="/">Separate a song now</a>
              </p>
            </section>
          </article>
        </div>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
