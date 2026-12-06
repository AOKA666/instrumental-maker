import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { ContactForm } from "@/components/native/ContactForm";
import { uiStringsFor } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import contact from "@/content/contact.json";

type Sec = { id: string; title: string; body?: string; items?: { title: string; body: string }[] };
type ContactDoc = {
  h1?: string;
  title?: string;
  heroText?: string;
  sections?: Sec[];
  ctas?: { label: string; href: string }[];
};

export default function ContactPage() {
  const strings = uiStringsFor("en");
  const doc = contact as unknown as ContactDoc;
  const what = doc.sections?.find((s) => s.id === "what-to-write");
  const cannot = doc.sections?.find((s) => s.id === "what-we-cannot-help");
  const rest = (doc.sections ?? []).filter(
    (s) => s.id !== "what-to-write" && s.id !== "what-we-cannot-help",
  );
  const backCta = doc.ctas?.[0];

  return (
    <>
      <a className="skip-link" href="#main">{strings.skipToContent}</a>
      <SiteHeader config={siteConfig} currentPath="/contact/" />
      <main id="main">
        <div className="container">
          <article className="reading page-head">
            <h1>{doc.h1 ?? doc.title}</h1>
            {doc.heroText ? <p className="lede">{doc.heroText}</p> : null}
            <p className="freshness">
              {strings.lastUpdated}{" "}
              <time dateTime="2026-12-06">6 December 2026</time>
            </p>
          </article>
        </div>

        <div className="container contact-grid">
          <ContactForm strings={strings} />
          <section id="what-to-write" className="contact-side">
            {what ? (
              <>
                <h2>{what.title}</h2>
                {what.body ? <p>{rich(what.body)}</p> : null}
                {what.items?.length ? (
                  <ul className="points">
                    {what.items.map((it) => (
                      <li key={it.title}>
                        <strong>{it.title}</strong> — {rich(it.body)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : null}
            <figure className="side-fig">
              <img
                className="side-photo"
                src="/images/contact-desk.jpg"
                alt="Hands typing on a laptop at a bright desk"
                loading="lazy"
              />
            </figure>
          </section>
        </div>

        <div className="container contact-tail">
          {cannot ? (
            <section id="what-we-cannot-help" className="page-sec">
              <h2>{cannot.title}</h2>
              {cannot.body ? <p className="sec-lede">{rich(cannot.body)}</p> : null}
            </section>
          ) : null}

          {rest.map((s) => (
            <div className="page-sec" key={s.id}>
              <h2>{s.title}</h2>
              {s.body ? <p className="sec-lede">{s.body}</p> : null}
            </div>
          ))}

          <div className="page-sec ctas-row">
            {backCta ? (
              <a className="btn btn-primary" href={backCta.href}>
                {backCta.label}
              </a>
            ) : null}
          </div>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
