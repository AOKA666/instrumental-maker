import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { SplitTool, SampleSplit } from "@/components/native/SplitTool";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import home from "@/content/home.json";

type Step = { title: string; body: string };
type Item = { title: string; body: string };
type SectionLink = { label: string; href: string };
type Section = {
  id: string;
  title: string;
  body?: string;
  steps?: Step[];
  items?: Item[];
  link?: SectionLink;
};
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

// Each section's plate image, chosen for the section's subject; the sections
// themselves render in content.home.sections array order. Privacy is one short
// line under the tool on the first screen (moved here from the old aside), and
// the fuller privacy reading keeps its plate below.
const sectionPlates: Record<string, { src: string; alt: string; w: number; h: number }> = {
  "free-split": {
    src: "/images/uses-drummer.jpg",
    alt: "A drummer wearing headphones plays along at a home kit, hearing the original drums in the mix.",
    w: 867,
    h: 1084,
  },
  "four-stems": {
    src: "/images/limits-mixer.jpg",
    alt: "The fader strip of a mixing console, where four stems can be balanced, muted and soloed.",
    w: 867,
    h: 1300,
  },
  "start-your-file": {
    src: "/images/uses-drummer.jpg",
    alt: "A drummer wearing headphones plays along at a home kit, hearing the original drums in the mix.",
    w: 867,
    h: 1084,
  },
  "quality-and-limits": {
    src: "/images/limits-mixer.jpg",
    alt: "The fader strip of a mixing console, where stems can be balanced, muted and soloed.",
    w: 867,
    h: 1300,
  },
  "privacy-first": {
    src: "/images/privacy-laptop.jpg",
    alt: "A laptop open on a home desk in daylight, where the free split runs on the visitor's own device.",
    w: 800,
    h: 1000,
  },
};

// CHANGE 2: the tool area keeps one primary action (the free on-device split).
// A single line under it says where the free run stops and opens the plans; the
// tool's own cloud lane is the other, contract-priced entry and is not repeated
// here. content.ctas holds secondary links only (no second plans button).
const toolBelowLinks = content.ctas.filter((cta) => cta.href !== "/pricing/");

export default function HomePage() {
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/" />
      <main id="main">
        <div className="top-zone">
          <img src="/images/hero-practice-room.jpg" alt="" className="hero-bg" aria-hidden="true" />
          <section className="hero container">
            <h1>{content.h1}</h1>
            <p className="hero-lede">{rich(content.heroText)}</p>
          </section>

          <section className="tool-zone container" id="tool">
            <div className="tool-col">
              <SplitTool strings={strings} />
              <SampleSplit strings={strings} />
            </div>
          </section>

          {toolBelowLinks.length > 0 ? (
            <div className="tool-below container">
              <div className="hero-ctas">
                {toolBelowLinks.map((cta) => (
                  <a key={cta.label} className="quiet-link" href={cta.href}>
                    {cta.label}
                  </a>
                ))}
              </div>
            </div>
          ) : null}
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
          const plate = sectionPlates[sec.id];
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
                {sec.link ? (
                  <p className="sec-action">
                    <a className="quiet-link sec-link" href={sec.link.href}>
                      {sec.link.label}
                    </a>
                  </p>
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

        <section className="home-sec container plain closing-entry">
          <h2>{strings.tool.closingTitle}</h2>
          <p className="sec-lede">{strings.tool.closingBody}</p>
          <a className="btn btn-primary" href="#tool">
            {strings.tool.closingAction}
          </a>
        </section>
      </main>
      <SiteFooter config={siteConfig} lastUpdated={home.lastCheckedAt} />
    </>
  );
}
