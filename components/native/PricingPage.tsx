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

/** A plan card's entitlement bullets: the body's sentences minus its price sentences. */
function planFeats(body: string): string {
  return body
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim() && !s.includes("$"))
    .map((s) => s.trim())
    .join(" ");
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
    free: planFeats(itemBody("Free")),
    fastRest: planFeats(itemBody("Fast")),
    fastAnnualRest: planFeats(itemBody("Fast")),
    studioRest: planFeats(itemBody("Studio")),
    studioAnnualRest: planFeats(itemBody("Studio")),
    ctaFree: ctaHome,
  };

  return (
    <>
      <a className="skip-link" href="#main">{strings.skipToContent}</a>
      <SiteHeader config={siteConfig} currentPath="/pricing/" />
      <main id="main">
        <div className="container">
          <article className="reading page-head">
            <h1>{doc.h1 ?? doc.title}</h1>
            {doc.heroText ? <p className="lede">{rich(doc.heroText)}</p> : null}
          </article>
        </div>

        <div className="container">
          {plansSec ? (
            <section id={plansSec.id} className="page-sec">
              <div className="sec-head">
                <h2>{plansSec.title}</h2>
              </div>
              {plansSec.body ? <p className="sec-lede">{rich(plansSec.body)}</p> : null}
              <p className="sec-lede privacy-fact">{privacyFact}</p>
              <PricingPlans strings={strings} data={data} />
              <p className="sec-lede plan-manage">
                <a href="/api/pay/portal" data-shipsite-billing-portal>
                  Manage or cancel your plan
                </a>
              </p>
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
      <SiteFooter config={siteConfig} />
    </>
  );
}
