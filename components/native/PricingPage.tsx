import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { PricingPlans, type PlanData } from "@/components/native/PricingPlans";
import { DataTable, CheckedLine, type TableData } from "@/components/native/TableBlock";
import { rich } from "@/lib/rich";
import { uiStringsFor } from "@/lib/ui-strings";
import { privacyFact } from "@/components/native/privacy-fact";
import pricing from "@/content/pricing.json";

type Sec = {
  id: string;
  title: string;
  body?: string;
  items?: { title: string; body: string }[];
  table?: TableData;
};
type PricingDoc = {
  h1?: string;
  title?: string;
  heroText?: string;
  sections?: Sec[];
  faq?: { question: string; answer: string }[];
  ctas?: { label: string; href: string }[];
};

/** Keep the entitlement text of a plan card, dropping its leading price sentence. */
function afterPrice(body: string, marker: string): string {
  const i = body.indexOf(marker);
  if (i === -1) return "";
  const j = body.indexOf(". ", i);
  if (j !== -1) return body.slice(j + 2);
  const d = body.indexOf(" — ", i);
  if (d !== -1) {
    const rest = body.slice(d + 3);
    return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : "";
  }
  return "";
}

export default function PricingPage() {
  const strings = uiStringsFor("en");
  const p = strings.pages.pricing;
  const doc = pricing as unknown as PricingDoc;
  const plansSec = doc.sections?.find((s) => s.id === "plans");
  const itemBody = (title: string) =>
    plansSec?.items?.find((i) => i.title === title)?.body ?? "";
  const ctaHome = doc.ctas?.find((c) => c.href === "/")?.label ?? p.chooseFree;
  const faqSec = doc.sections?.find((s) => s.id === "faq");

  const data: PlanData = {
    nameFree: plansSec?.items?.find((i) => i.title.startsWith("Free"))?.title ?? "Free",
    nameFast: plansSec?.items?.find((i) => i.title.startsWith("Fast"))?.title ?? "Fast",
    nameStudio: plansSec?.items?.find((i) => i.title.startsWith("Studio"))?.title ?? "Studio",
    free: afterPrice(itemBody("Free"), "$0"),
    fastRest: afterPrice(itemBody("Fast"), "then $9"),
    fastAnnualRest: afterPrice(itemBody("Fast yearly"), "billed $90"),
    studioRest: afterPrice(itemBody("Studio"), "$19"),
    studioAnnualRest: afterPrice(itemBody("Studio yearly"), "billed $180"),
    ctaFree: ctaHome,
    comingSoon: p.comingSoon,
  };

  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/pricing/" />
      <main id="main">
        <article className="reading page-head">
          <h1>{doc.h1 ?? doc.title}</h1>
          {doc.heroText ? <p className="lede">{rich(doc.heroText)}</p> : null}
          <p className="pricing-signin">
            <a
              className="quiet-link"
              href="/api/auth/google/start"
              data-shipsite-google-login
            >
              {strings.pages.account.signInGoogle}
            </a>
          </p>
        </article>

        <div className="container">
          {plansSec ? (
            <section id={plansSec.id} className="page-sec">
              <div className="sec-head">
                <h2>{plansSec.title}</h2>
              </div>
              {plansSec.body ? <p className="sec-lede">{rich(plansSec.body)}</p> : null}
              <p className="sec-lede privacy-fact">{privacyFact}</p>
              <PricingPlans strings={strings} data={data} />
            </section>
          ) : null}
          {(doc.sections ?? [])
            .filter((s) => s.id !== "plans" && s.id !== "faq")
            .map((s) => (
              <section id={s.id} className="page-sec" key={s.id}>
                <h2>{s.title}</h2>
                {s.body ? <p className="sec-lede">{rich(s.body)}</p> : null}
                {s.table ? (
                  <>
                    <DataTable table={s.table} />
                    {s.table.lastCheckedAt ? (
                      <CheckedLine
                        date={s.table.lastCheckedAt}
                        template={strings.pages.checkedLine}
                      />
                    ) : null}
                  </>
                ) : null}
              </section>
            ))}

          {faqSec ? (
            <section id={faqSec.id} className="page-sec">
              <h2>{faqSec.title}</h2>
              {faqSec.body ? <p className="sec-lede">{rich(faqSec.body)}</p> : null}
              <div className="faq">
                {(doc.faq ?? []).map((f) => (
                  <details key={f.question}>
                    <summary>{f.question}</summary>
                    <p>{rich(f.answer)}</p>
                  </details>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </main>
      <SiteFooter config={siteConfig} lastUpdated={pricing.lastCheckedAt} />
    </>
  );
}
