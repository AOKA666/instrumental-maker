// /pricing/: the plans side by side, one table where they differ, the copy's
// questions, and one way back into the tool. Cards are built from the copy's
// plan lines and the pricing contract's numbers; every paid card's button is
// that plan's own checkout link.

import content from "@/content/pricing.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import BillingToggle from "./BillingToggle";
import { Closing, Faq, Rich } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

type Plan = {
  id: string;
  name: string;
  period: "monthly" | "yearly" | "free";
  amount: string;
  per: string;
  terms: string;
  feats: string[];
  cta: string;
  checkout?: string;
  featured?: boolean;
};

const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    period: "free",
    amount: "$0",
    per: "always",
    terms: "No account, no card. The song never leaves your device.",
    feats: [
      "Split on your own device in the browser",
      "2 stems (vocals + instrumental) or 4 stems",
      "One song at a time, up to 8 minutes",
      "WAV and MP3 downloads",
    ],
    cta: "Split a song free",
  },
  {
    id: "fast_monthly",
    name: "Maker",
    period: "monthly",
    amount: "$4.50",
    per: "first month",
    terms: "then $9 a month · cancel anytime",
    feats: [
      "60 cloud splits a month",
      "Cleaner stems from the stronger cloud model",
      "Songs up to 20 minutes",
      "5 songs in one batch",
      "WAV and MP3 downloads",
    ],
    cta: "Start with Maker — $4.50",
    checkout: "maker",
    featured: true,
  },
  {
    id: "studio_monthly",
    name: "Studio",
    period: "monthly",
    amount: "$19",
    per: "a month",
    terms: "billed monthly · cancel anytime",
    feats: [
      "180 cloud splits a month",
      "Songs up to 30 minutes",
      "10 songs in one batch",
      "Priority queue over Maker",
      "WAV and MP3 downloads",
    ],
    cta: "Get Studio — $19/mo",
    checkout: "studio",
  },
  {
    id: "fast_annual",
    name: "Maker",
    period: "yearly",
    amount: "$7.50",
    per: "a month",
    terms: "billed $90 a year · save $18 on 12 months",
    feats: [
      "60 cloud splits a month",
      "Cleaner stems from the stronger cloud model",
      "Songs up to 20 minutes",
      "5 songs in one batch",
      "WAV and MP3 downloads",
    ],
    cta: "Get Maker yearly — $90",
    checkout: "maker-annual",
    featured: true,
  },
  {
    id: "studio_annual",
    name: "Studio",
    period: "yearly",
    amount: "$15.83",
    per: "a month",
    terms: "billed $190 a year · save $38 on 12 months",
    feats: [
      "180 cloud splits a month",
      "Songs up to 30 minutes",
      "10 songs in one batch",
      "Priority queue over Maker",
      "WAV and MP3 downloads",
    ],
    cta: "Get Studio yearly — $190",
    checkout: "studio-annual",
  },
];

function PlanCard({ plan }: { plan: Plan }) {
  return (
    <article className="plan-card" data-plan={plan.id} data-featured={plan.featured ? "true" : "false"}>
      <h3 className="plan-name">{plan.name}</h3>
      <p className="plan-price">
        <span className="plan-amount">{plan.amount}</span>
        <span className="plan-per">{plan.per}</span>
      </p>
      <p className="plan-terms">{plan.terms}</p>
      <ul className="plan-feats">
        {plan.feats.map((feat) => (
          <li key={feat}>{feat}</li>
        ))}
      </ul>
      {plan.checkout ? (
        <a
          className="plan-cta"
          href={`/api/pay/checkout?plan=${plan.checkout}`}
          data-shipsite-checkout
          data-product={plan.checkout}
        >
          {plan.cta}
        </a>
      ) : (
        <a className="plan-cta plan-cta-free" href="/#split">
          {plan.cta}
        </a>
      )}
    </article>
  );
}

function DataTable({
  table,
}: {
  table: {
    caption?: string;
    head?: string[];
    columns?: string[];
    rows?: (string[] | { cells?: string[] })[];
    lastCheckedAt?: string;
  };
}) {
  const head = table.head ?? table.columns ?? [];
  const rows = (table.rows ?? []).map((row) => (Array.isArray(row) ? row : (row.cells ?? [])));
  if (!rows.length) return null;
  return (
    <div className="doc-table-scroll" role="region" aria-label={table.caption ?? t.docTableLabel} tabIndex={0}>
      <table className="doc-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            {head.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) =>
                cellIndex === 0 ? (
                  <th key={cellIndex} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={cellIndex}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {table.lastCheckedAt ? (
        <p className="doc-checked">
          {t.docLastChecked} <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time>
        </p>
      ) : null}
    </div>
  );
}

export default function PricingPage() {
  const plansSection = content.sections.find((section) => section.id === "plans");
  const rest = content.sections.filter((section) => section.id !== "plans");
  const free = PLANS.filter((plan) => plan.period === "free");
  const monthly = PLANS.filter((plan) => plan.period === "monthly");
  const yearly = PLANS.filter((plan) => plan.period === "yearly");

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="pricing-head">
          <div className="pd-wrap">
            <h1>{content.h1}</h1>
            <p className="pricing-lede">
              <Rich text={content.heroText} />
            </p>
          </div>
        </section>

        <section className="pricing-plans" id="plans" aria-label={plansSection?.title ?? "Plans"}>
          <div className="pd-wrap">
            <BillingToggle
              monthlyLabel={t.pricingMonthly}
              yearlyLabel={t.pricingYearly}
              note={t.pricingYearlyNote}
              monthly={
                <div className="plan-grid">
                  {free.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} />
                  ))}
                  {monthly.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} />
                  ))}
                </div>
              }
              yearly={
                <div className="plan-grid">
                  {free.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} />
                  ))}
                  {yearly.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} />
                  ))}
                </div>
              }
            />
            {plansSection?.body ? (
              <p className="pricing-footnote">
                <Rich text={plansSection.body} />
              </p>
            ) : null}
            <p className="pricing-manage">
              Already on a plan?{" "}
              <a href="/api/pay/portal" data-shipsite-billing-portal>
                Manage or cancel your plan
              </a>
            </p>
          </div>
        </section>

        {rest.map((section) => (
          <section
            className={`pd-section${section.id === "comparison" ? " pricing-compare" : ""}`}
            id={section.id}
            key={section.id}
            aria-labelledby={`${section.id}-title`}
          >
            <div className="pd-wrap">
              <h2 id={`${section.id}-title`}>{section.title}</h2>
              {section.body ? (
                <p className="pd-lede">
                  <Rich text={section.body} />
                </p>
              ) : null}
              {section.table ? <DataTable table={section.table} /> : null}
              {section.items?.length ? (
                <ul className="pricing-list">
                  {section.items.map((item) => (
                    <li key={item.title}>
                      <strong>{item.title}</strong>
                      {item.body ? (
                        <>
                          {" — "}
                          <Rich text={item.body} />
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>
        ))}

        <Faq entries={content.faq} />
        <Closing text="Plans buy cloud time; the free split runs on your own device." label="Split a song now" />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
