import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { SplitTool, SampleSplit } from "@/components/native/SplitTool";
import { privacyFact } from "@/components/native/privacy-fact";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import home from "@/content/home.json";

type Step = { title: string; body: string };
type Item = { title: string; body: string };
type Section = { id: string; title: string; body?: string; steps?: Step[]; items?: Item[]; cta?: { label: string; href: string } };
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
// themselves render in content.home.sections array order. Privacy is a short
// note beside the tool on the first screen, so privacy-first renders as a
// plain reading section below, without its own plate.
const sectionPlates: Record<string, { src: string; alt: string; w: number; h: number }> = {
  uses: {
    src: "/images/uses-drummer.jpg",
    alt: "A drummer wearing headphones plays along at a home kit, hearing the original drums in the mix.",
    w: 867,
    h: 1084,
  },
  "quality-and-limits": {
    src: "/images/limits-mixer.jpg",
    alt: "The fader strip of a mixing console — four stems you can balance, mute and solo.",
    w: 867,
    h: 1300,
  },
};

const seePlansLabel =
  content.ctas.find((c) => c.href === "/pricing/")?.label ?? strings.tool.viewPricing;

export default function HomePage() {
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/" />
      <main id="main">
        <div className="top-zone">
          <img src="/images/hero-practice-room.jpg" alt="" className="hero-bg" aria-hidden="true" />
          <section className="hero container">
            <h1>{content.h1}</h1>
          </section>
          <p className="hero-lede container">{rich(content.heroText)}</p>
          <div className="hero-ctas container">
            {content.ctas.map((cta, i) => (
              <a key={cta.label} className="quiet-link" href={i === 0 ? "#tool" : cta.href}>
                {cta.label}
              </a>
            ))}
          </div>

          <section className="tool-row container" id="tool">
            <div className="tool-col">
              <SplitTool strings={strings} />
              <SampleSplit strings={strings} />
            </div>
            <aside className="tool-aside">
              <p className="aside-privacy">{privacyFact}</p>
              <figure className="aside-plate">
                <img
                  src="/images/privacy-laptop.jpg"
                  alt="A laptop open on a home desk in daylight — where the free split runs, on your own device."
                  width={800}
                  height={1000}
                  loading="lazy"
                />
              </figure>
              <div className="alert">
                <strong>{strings.tool.hurryNote}</strong>
                <a href="/pricing/">{seePlansLabel}</a>
              </div>
            </aside>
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
          if (sec.id === "back-to-tool") {
            // The page's closing: hand a visitor who read this far back to the
            // tool with the tool's own verb (done-criteria, home).
            return (
              <section id={sec.id} className="home-sec container plain closing" key={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? <p className="sec-lede">{rich(sec.body)}</p> : null}
                <a className="btn btn-primary" href={sec.cta?.href ?? "#tool"}>{sec.cta?.label ?? "Choose an audio file first"}</a>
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
      <SiteFooter config={siteConfig} lastUpdated={home.lastCheckedAt} />
    </>
  );
}
