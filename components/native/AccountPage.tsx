import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { AccountPanel } from "@/components/native/AccountPanel";
import { uiStringsFor } from "@/lib/ui-strings";
import { rich } from "@/lib/rich";
import account from "@/content/account.json";

type Sec = { id: string; title: string; body?: string };
type AccountDoc = {
  h1?: string;
  title?: string;
  heroText?: string;
  sections?: Sec[];
  ctas?: { label: string; href: string }[];
};

export default function AccountPage() {
  const strings = uiStringsFor("en");
  const doc = account as unknown as AccountDoc;
  const side = doc.sections ?? [];
  const ctaTool = doc.ctas?.find((c) => c.href === "/");
  const ctaPlans = doc.ctas?.find((c) => c.href.includes("/pricing"));

  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/account/" />
      <main id="main">
        <article className="reading page-head">
          <h1>{doc.h1 ?? doc.title}</h1>
          {doc.heroText ? <p className="lede">{doc.heroText}</p> : null}
        </article>

        <div className="reading account-flow">
          <AccountPanel strings={strings} />
          {side.map((s) => (
            <section id={s.id} key={s.id}>
              <h2>{s.title}</h2>
              {s.body ? <p>{rich(s.body)}</p> : null}
            </section>
          ))}
        </div>

        <div className="reading page-sec ctas-row">
          {ctaTool ? (
            <a className="btn btn-primary" href={ctaTool.href}>
              {ctaTool.label}
            </a>
          ) : null}
          {ctaPlans ? (
            <a className="btn btn-secondary" href={ctaPlans.href}>
              {ctaPlans.label}
            </a>
          ) : null}
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
