// /pricing/: the plans side by side, one table where they differ, the copy's
// questions, and one way back into the tool. Cards are built from the copy's
// plan lines and the pricing contract's numbers; every paid card's button is
// that plan's own checkout link.

import content from "@/content/pricing.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import BillingToggle from "./BillingToggle";
import CheckoutRecovery from "./CheckoutRecovery";
import PlanCta from "./PlanCta";
import { Closing, Faq, Rich } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

type Plan = {
  id: string;
  name: string;
  period: "monthly" | "yearly" | "free";
  amount: string;
  per: string;
  was?: string;
  saving?: string;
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
      "Any number of songs, up to 8 minutes each",
      "0 cloud splits a month — every split runs on your own device",
      "WAV and MP3 downloads",
    ],
    cta: "Split a song free",
  },
  {
    id: "fast_monthly",
    name: "Maker",
    period: "monthly",
    // The card leads with what a new customer pays today — $4.50 for the first
    // month — with the regular $9 struck beside it; the line under the price
    // and the button carry the same entry offer. The intro price is a
    // first-purchase price, never a deadline (pricing.md).
    amount: "$4.50",
    per: "first month",
    was: "$9",
    terms: "$4.50 charged today, then $9 a month · 60 cloud splits a month · new customers · cancel anytime",
    feats: [
      "60 cloud splits a month",
      "Cleaner stems from the stronger cloud model",
      "Songs up to 20 minutes",
      "5 songs in one batch",
      "WAV and MP3 downloads",
    ],
    cta: "Get Maker — $4.50 first month, then $9/month",
    checkout: "maker",
    featured: true,
  },
  {
    id: "studio_monthly",
    name: "Studio",
    period: "monthly",
    amount: "$19",
    per: "a month",
    terms: "$19 charged today, then $19 a month · 180 cloud splits a month · cancel anytime",
    feats: [
      "180 cloud splits a month",
      "Songs up to 30 minutes",
      "10 songs in one batch",
      "Priority queue over Maker",
      "WAV and MP3 downloads",
    ],
    // No intro month on Studio (pricing.md: the $4.50 first month is Maker's),
    // so the button leads with the price actually charged today.
    cta: "Get Studio — $19 a month",
    checkout: "studio",
  },
  {
    id: "fast_annual",
    name: "Maker",
    period: "yearly",
    amount: "$7.50",
    per: "a month, billed yearly",
    saving: "First year $90 vs $103.50 paid monthly ($4.50 first month, then $9) — save $13.50; 17% off the regular $9 monthly price",
    terms: "$90 charged today, then $90 a year ($7.50 a month) · 60 cloud splits a month · cancel anytime",
    feats: [
      "60 cloud splits a month",
      "Cleaner stems from the stronger cloud model",
      "Songs up to 20 minutes",
      "5 songs in one batch",
      "WAV and MP3 downloads",
    ],
    cta: "Get Maker yearly — $90 a year ($7.50 a month)",
    checkout: "maker-annual",
    featured: true,
  },
  {
    id: "studio_annual",
    name: "Studio",
    period: "yearly",
    amount: "$15.83",
    per: "a month, billed yearly",
    saving: "Save $38 a year — 17% off the $19 monthly price",
    terms: "$190 charged today, then $190 a year ($15.83 a month) · 180 cloud splits a month · cancel anytime",
    feats: [
      "180 cloud splits a month",
      "Songs up to 30 minutes",
      "10 songs in one batch",
      "Priority queue over Maker",
      "WAV and MP3 downloads",
    ],
    cta: "Get Studio yearly — $190 a year ($15.83 a month)",
    checkout: "studio-annual",
  },
];

// What CheckoutRecovery needs to rebuild a failed checkout's offer on this
// page: the same slug and printed numbers each card's own button carries.
const CHECKOUT_PLANS = PLANS.filter((plan) => Boolean(plan.checkout)).map((plan) => ({
  plan: plan.checkout as string,
  name: plan.name,
  period: (plan.period === "yearly" ? "yearly" : "monthly") as "yearly" | "monthly",
  amount: plan.amount,
  per: plan.per,
  terms: plan.terms,
  cta: plan.cta,
}));

function PlanCard({ plan }: { plan: Plan }) {
  return (
    <article className="plan-card" data-plan={plan.id} data-featured={plan.featured ? "true" : "false"}>
      <h3 className="plan-name">{plan.name}</h3>
      <p className="plan-price">
        <span className="plan-amount">{plan.amount}</span>
        <span className="plan-per">{plan.per}</span>
        {plan.was ? (
          <s className="plan-was">
            <span className="sr-only">{t.planRegularPrice} </span>
            {plan.was}
          </s>
        ) : null}
      </p>
      {plan.saving ? <strong className="plan-saving">{plan.saving}</strong> : null}
      <p className="plan-terms">{plan.terms}</p>
      <ul className="plan-feats">
        {plan.feats.map((feat) => (
          <li key={feat}>{feat}</li>
        ))}
      </ul>
      {plan.checkout ? (
        <PlanCta
          intent={{
            plan: plan.checkout,
            name: plan.name,
            period: plan.period === "yearly" ? "yearly" : "monthly",
            amount: plan.amount,
            per: plan.per,
            terms: plan.terms,
            cta: plan.cta,
            href: `/api/pay/checkout?plan=${plan.checkout}`,
          }}
        />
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
            <p className="checkout-signin-note">Sign in with Google to check out securely with Waffo.</p>
            <BillingToggle
              monthlyLabel={t.pricingMonthly}
              yearlyLabel={t.pricingYearly}
              note={t.pricingYearlyNote}
              monthly={
                <div className="plan-grid">
                  {monthly.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} />
                  ))}
                </div>
              }
              yearly={
                <div className="plan-grid">
                  {yearly.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} />
                  ))}
                </div>
              }
            />
            {/* The Free plan is the same on both periods ("$0 always"), so it is
                shown once, below the switch, instead of once in each panel: the
                page said the same sentences twice. */}
            <div className="plan-grid plan-grid-free">
              {free.map((plan) => (
                <PlanCard key={plan.id} plan={plan} />
              ))}
            </div>
            <CheckoutRecovery plans={CHECKOUT_PLANS} />
            {/* The entry offer stands under the plan cards, outside the billing
                switch, so it is the same clickable control in both billing
                views — never only the footnote prose. */}
            <div
              className="entry-offer"
              data-shipsite-paywall
              data-shipsite-moment="pricing_card"
              data-shipsite-offer="maker-intro"
              data-product="maker"
            >
              <a
                className="entry-offer-cta"
                href="/api/pay/checkout?plan=maker&offer=maker-intro"
                data-shipsite-cta
                data-shipsite-checkout
                data-shipsite-moment="pricing_card"
                data-shipsite-offer="maker-intro"
                data-product="maker"
              >
                Get Maker — $4.50 first month, then $9/month
              </a>
              <p className="entry-offer-terms">then $9/month</p>
              <p className="entry-offer-note">Or pick the yearly Maker above at $7.50 a month</p>
            </div>
            <p className="pricing-footnote">
              Plans renew automatically at the amount and period printed on the card, and you can cancel
              any time; refunds follow the <a href="/refund-policy/">refund policy</a>.
            </p>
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
