// /account/ — the signed-in visitor's page. Signed out it is one honest
// action: sign in with Google (payment requires an account, per the owner's
// rule). The sections say what the page holds once signed in and remind the
// free visitor that the tool itself needs no account. The signed-in state is
// the chrome's AccountArea, which answers GET /api/auth/me on this page.
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { rich } from "@/lib/rich";
import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import type { NativeRouteProps } from "@/components/native/registry";

type Item = { title: string; body: string };
type Section = { id: string; title: string; body?: string; items?: Item[] };

type AccountContent = PageContent & {
  h1: string;
  heroText: string;
  ctas?: { label: string; href: string; primary?: boolean; action?: string }[];
  sections: Section[];
};

export default function AccountPage({ route, content, config }: NativeRouteProps) {
  const strings = uiStringsFor("en");
  const copy = content as AccountContent;

  return (
    <div className="page">
      <a className="skip-link" href="#main">{strings.skipToContent}</a>
      <SiteHeader config={config} currentPath={route.path} />
      <main id="main" className="page-main">
        <div className="wrap">
          <header className="acct-hero">
            <h1>{copy.h1}</h1>
            <p className="hero-lede">{rich(copy.heroText)}</p>
            <div className="acct-actions">
              <a
                className="primary cta"
                href="/api/auth/google/start?returnTo=%2Faccount%2F"
                data-shipsite-google-login="true"
              >
                {copy.ctas?.[0]?.label ?? strings.signIn}
              </a>
            </div>
          </header>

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

          <section className="closing-cta">
            <p>
              <a href="/">Back to the splitter — no account needed for the free tool</a>
            </p>
          </section>
        </div>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
