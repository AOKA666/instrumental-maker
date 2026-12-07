import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { SplitTool, SampleSplit } from "@/components/native/SplitTool";
import { privacyFact } from "@/components/native/privacy-fact";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import home from "@/content/home.json";

type Step = { title: string; body: string };
type Item = { title: string; body: string };
type Section = { id: string; title: string; body?: string; steps?: Step[]; items?: Item[]; image?: SectionImage; ctas?: { label: string; href: string; primary?: boolean }[] };
type Faq = { question: string; answer: string };
type HomeContent = {
  h1: string;
  heroText: string;
  ctas: { label: string; href: string; primary?: boolean }[];
  sections: Section[];
  faq: Faq[];
};

const strings: UiStrings = uiStringsFor("en");
const content = home as HomeContent;

type SectionImage = { src: string; alt: string; credit?: string; sourceUrl?: string };

// The comp's first-screen lede: one short line under the h1.
const heroLede =
  "Drop a track and get an instrumental or four stems in your browser — no signup, nothing leaves your device.";

export default function HomePage() {
  return (
    <>
      <a className="skip-link" href="#main">{strings.skipToContent}</a>
      <SiteHeader config={siteConfig} currentPath="/" />
      <main id="main">
        <div className="top-zone">
          {/* the approved first screen: one vertical stack — hero copy, then
              the full-width tool card, preview and privacy line inside it */}
          <section className="stage container" id="tool">
            <div className="hero stage-hero">
              <h1>{content.h1}</h1>
              <p className="hero-lede">{rich(heroLede)}</p>
              <div className="stage-tool">
                <SplitTool strings={strings} />
                <SampleSplit strings={strings} />
                <p className="stage-privacy">{privacyFact}</p>
              </div>
            </div>
          </section>
        </div>

        {content.sections.map((sec, idx) => {
          if (sec.id === "faq") {
            return (
              <section id={sec.id || "faq"} className="home-sec container plain" key={sec.id || `sec-${idx}`}>
                <h2>{sec.title}</h2>
                {sec.body ? <p className="sec-lede">{rich(sec.body)}</p> : null}
                <div className="faq">
                  {content.faq.map((f) => (
                    <details key={f.question}>
                      <summary>{f.question}</summary>
                      <p>{rich(f.answer)}</p>
                    </details>
                  ))}
                </div>
              </section>
            );
          }
          if (sec.id === "closing") {
            return (
              <section id="closing" className="home-sec container closing" key={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? <p className="sec-lede">{rich(sec.body)}</p> : null}
                <div className="closing-ctas">
                  <a className="primary" href="#tool">
                    {sec.ctas?.find((c) => c.primary)?.label ?? sec.ctas?.[0]?.label}
                  </a>
                  {sec.ctas?.filter((c) => !c.primary).map((c) => (
                    <a className="quiet-link" href={c.href} key={c.href}>
                      {c.label}
                    </a>
                  ))}
                </div>
                <p className="freshness">
                  <time dateTime="2026-12-06">Last updated 6 December 2026</time>
                </p>
              </section>
            );
          }
          const plate = sec.image ? { ...sec.image, w: 867, h: 1100 } : null;
          const manyItems = (sec.items?.length ?? 0) >= 3;
          // steps span the container; a lone section with two items reads at
          // measure width; sections with a plate sit in the two-column grid
          const layout = plate ? " has-plate" : sec.steps ? "" : " plain";
          return (
            <section
              id={sec.id}
              className={`home-sec container${layout}`}
              key={sec.id || `sec-${idx}`}
            >
              <div className="sec-body">
                <h2>{sec.title}</h2>
                {sec.body ? <p className="sec-lede">{rich(sec.body)}</p> : null}
                {sec.steps ? (
                  <ol className="steps">
                    {sec.steps.map((st) => (
                      <li key={st.title}>
                        <h3>{st.title}</h3>
                        <p>{rich(st.body)}</p>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {sec.items && manyItems ? (
                  <div className="cards-2x2">
                    {sec.items.map((it) => (
                      <div className="card" key={it.title}>
                        <h3>{it.title}</h3>
                        <p>{rich(it.body)}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
                {sec.items && !manyItems ? (
                  <ul className="points">
                    {sec.items.map((it) => (
                      <li key={it.title}>
                        <strong>{it.title}</strong>
                        <span>{rich(it.body)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {plate ? (
                <figure className="plate sec-plate">
                  <img src={plate.src} alt={plate.alt} width={plate.w} height={plate.h} loading="lazy" />
                </figure>
              ) : null}
            </section>
          );
        })}
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
