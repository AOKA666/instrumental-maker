// /about/: who runs the site, what the split really does, and where it stops.
// An editorial page: one reading column, the practice-room photograph where the
// people it is for are, and a plain list where the copy lists things.

import content from "@/content/about.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Closing, Faq, Rich } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

export default function AboutPage() {
  const [first, ...rest] = content.sections;
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <header className="about-head">
          <div className="pd-wrap">
            <div className="about-head-text">
              <h1>{content.h1}</h1>
              <p className="about-lede">
                <Rich text={content.heroText} />
              </p>
            </div>
          </div>
        </header>

        <div className="pd-wrap">
          <figure className="about-figure">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/hero-practice-room.jpg"
              alt="A practice room in a house: a laptop open on a desk beside a keyboard and a pair of headphones."
              width={960}
              height={640}
              loading="eager"
              decoding="async"
            />
          </figure>
        </div>

        <article className="pd-wrap about-body">
          {first ? (
            <section id={first.id} className="about-section" aria-labelledby={`${first.id}-title`}>
              <h2 id={`${first.id}-title`}>{first.title}</h2>
              {first.body ? (
                <p>
                  <Rich text={first.body} />
                </p>
              ) : null}
            </section>
          ) : null}

          {rest.map((section) => (
            <section id={section.id} key={section.id} className="about-section" aria-labelledby={`${section.id}-title`}>
              <h2 id={`${section.id}-title`}>{section.title}</h2>
              {section.body ? (
                <p>
                  <Rich text={section.body} />
                </p>
              ) : null}
              {section.items?.length ? (
                <dl className="about-list">
                  {section.items.map((item) => (
                    <div key={item.title}>
                      <dt>{item.title}</dt>
                      {item.body ? (
                        <dd>
                          <Rich text={item.body} />
                        </dd>
                      ) : null}
                    </div>
                  ))}
                </dl>
              ) : null}
            </section>
          ))}
        </article>

        <Faq entries={content.faq} />
        <Closing
          text="Every split starts with one song on your own device, and it costs nothing."
          href="/#split"
          label="Split a song now"
        />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
