import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { AccountArea } from "@/components/AccountArea";
import { uiStringsFor } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import account from "@/content/account.json";

type Sec = { id: string; title: string; body?: string };
type AccountDoc = {
  h1?: string;
  title?: string;
  heroText?: string;
  sections?: Sec[];
  ctas?: { label: string; href: string; primary?: boolean }[];
};

export default function AccountPage() {
  const strings = uiStringsFor("en");
  const doc = account as unknown as AccountDoc;

  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/account/" />
      <main id="main">
        <article className="reading page-head">
          <h1>{doc.h1 ?? doc.title}</h1>
          {doc.heroText ? <p className="lede">{rich(doc.heroText)}</p> : null}
        </article>

        <div className="container contact-grid">
          <section className="account-panel" aria-labelledby="account-plan-heading">
            <h2 id="account-plan-heading">{strings.pages.account.planHeading}</h2>
            <AccountArea strings={strings} />
          </section>
          <section className="contact-side">
            {(doc.sections ?? []).map((sec) => (
              <div key={sec.id} id={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? <p>{rich(sec.body)}</p> : null}
              </div>
            ))}
            <p className="footer-note" style={{ maxWidth: "60ch" }}>Paid plans are coming soon — for now every split runs free, right in your browser.</p>
            <div className="page-sec ctas-row">
              {(doc.ctas ?? []).map((cta) => (
                <a key={cta.href} className={cta.primary ? "btn btn-primary" : "quiet-link"} href={cta.href}>
                  {cta.label}
                </a>
              ))}
            </div>
          </section>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
