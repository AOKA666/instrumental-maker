"use client";

import { useState } from "react";
import { type UiStrings } from "@/lib/ui-strings";

export type PlanData = {
  nameFree: string;
  nameFast: string;
  nameStudio: string;
  free: string;
  fastRest: string;
  fastAnnualRest: string;
  studioRest: string;
  studioAnnualRest: string;
  ctaFree: string;
};

/** Split an approved plan paragraph into its sentences, as benefit bullets. */
function feats(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The pricing cards. The billing toggle switches which price block each paid
 * card shows and which yearly figures it reads; both monthly and yearly
 * checkout links stay in the page's HTML and the toggle only hides one set.
 * Each checkout link is a real anchor to /api/pay/checkout, which the Worker
 * answers only for a signed-in visitor — signing in comes before paying.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const p = strings.pages.pricing;

  return (
    <>
      <div className="billing-toggle" role="group" aria-label={p.toggleLabel}>
        <button
          type="button"
          className={`chip${annual ? "" : " on"}`}
          aria-pressed={!annual}
          onClick={() => setAnnual(false)}
        >
          {p.monthly}
        </button>
        <button
          type="button"
          className={`chip${annual ? " on" : ""}`}
          aria-pressed={annual}
          onClick={() => setAnnual(true)}
        >
          {p.annual}
        </button>
      </div>

      <div className="plan-grid">
        <article className="plan-card">
          <h3 className="plan-name">{data.nameFree}</h3>
          <div className="plan-price">
            <span className="plan-fig">{p.freeFig}</span>
          </div>
          <ul className="plan-feats">
            {feats(data.free).map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <div className="plan-cta-row">
            <a className="quiet-link plan-alt" href="/">
              {data.ctaFree}
            </a>
          </div>
        </article>

        <article className="plan-card popular">
          <div className="plan-head">
            <h3 className="plan-name">
              {data.nameFast} <span className="tag-inline">{p.mostPopular}</span>
            </h3>
          </div>
          <div className="plan-price" hidden={annual}>
            <span className="plan-fig">{p.introPrice}</span>
            <span className="plan-sub">{p.firstMonth}</span>
            <span className="plan-was">{p.introWas}</span>
            <span className="plan-then">{p.thenNote}</span>
          </div>
          <div className="plan-price" hidden={!annual}>
            <span className="plan-fig">
              {p.fastAnnualFig}
              <span className="plan-per">{p.perMonth}</span>
            </span>
            <span className="plan-sub">{p.fastAnnualBilled}</span>
            <span className="plan-save">{p.fastAnnualSave}</span>
          </div>
          <ul className="plan-feats">
            {feats(annual ? data.fastAnnualRest : data.fastRest).map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <div className="plan-cta-row" hidden={annual}>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=fast_monthly&where=pricing"
              data-shipsite-checkout
              data-product="fast_monthly"
            >
              {p.chooseFast}
            </a>
          </div>
          <div className="plan-cta-row" hidden={!annual}>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=fast_annual&where=pricing"
              data-shipsite-checkout
              data-product="fast_annual"
            >
              {p.chooseFastY}
            </a>
          </div>
        </article>

        <article className="plan-card">
          <div className="plan-head">
            <h3 className="plan-name">{data.nameStudio}</h3>
          </div>
          <div className="plan-price" hidden={annual}>
            <span className="plan-fig">
              {p.studioFig}
              <span className="plan-per">{p.perMonth}</span>
            </span>
          </div>
          <div className="plan-price" hidden={!annual}>
            <span className="plan-fig">
              {p.studioAnnualFig}
              <span className="plan-per">{p.perMonth}</span>
            </span>
            <span className="plan-sub">{p.studioAnnualBilled}</span>
            <span className="plan-save">{p.studioAnnualSave}</span>
          </div>
          <ul className="plan-feats">
            {feats(annual ? data.studioAnnualRest : data.studioRest).map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <div className="plan-cta-row" hidden={annual}>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=studio_monthly&where=pricing"
              data-shipsite-checkout
              data-product="studio_monthly"
            >
              {p.chooseStudio}
            </a>
          </div>
          <div className="plan-cta-row" hidden={!annual}>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=studio_annual&where=pricing"
              data-shipsite-checkout
              data-product="studio_annual"
            >
              {p.chooseStudioY}
            </a>
          </div>
        </article>
      </div>
    </>
  );
}
