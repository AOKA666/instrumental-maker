import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { PricingPlans, type PlanData } from "@/components/native/PricingPlans";
import { DataTable, CheckedLine, type TableData } from "@/components/native/TableBlock";
import { rich } from "@/lib/rich";
import { uiStringsFor } from "@/lib/ui-strings";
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
  const ctaFor = (plan: string) =>
    doc.ctas?.find((c) => c.href.includes(`plan=${plan}`))?.label ?? "";
  const ctaHome = doc.ctas?.find((c) => c.href === "/")?.label ?? p.chooseFree;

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
    ctaFast: ctaFor("fast") || p.chooseFast,
    ctaFastY: ctaFor("fast-annual") || p.chooseFastY,
    ctaStudio: ctaFor("studio") || p.chooseStudio,
    ctaStudioY: ctaFor("studio-annual") || p.chooseStudioY,
    comingSoon: p.comingSoon,
  };

  const hasFaqSection = doc.sections?.some((s) => s.id === "faq") ?? false;

  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/pricing/" />
      <main id="main">
        <article className="reading page-head">
          <h1>{doc.h1 ?? doc.title}</h1>
          {doc.heroText ? <p className="lede">{doc.heroText}</p> : null}
        </article>

        <div className="container">
          {(doc.sections ?? []).map((s) => {
            if (s.id === "plans") {
              return (
                <section id={s.id} className="page-sec" key={s.id}>
                  <div className="sec-head">
                    <h2>{s.title}</h2>
                  </div>
                  {s.body ? <p className="sec-lede">{s.body}</p> : null}
                  <PricingPlans strings={strings} data={data} />
                </section>
              );
            }
            if (s.id === "faq") {
              return null;
            }
            return (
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
            );
          })}

          {doc.faq && doc.faq.length > 0 ? (
            <section id="faq" className="page-sec">
              <h2>{hasFaqSection ? doc.sections?.find((s) => s.id === "faq")?.title : strings.pages.faqHeading}</h2>
              {hasFaqSection && doc.sections?.find((s) => s.id === "faq")?.body ? (
                <p className="sec-lede">{doc.sections?.find((s) => s.id === "faq")?.body}</p>
              ) : null}
              <div className="faq">
                {doc.faq.map((f) => (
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
