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
 * card shows and which yearly figures it reads. Each paid card's CTA is the
 * checkout link (data-shipsite-checkout): /api/pay/checkout sends a signed-out
 * visitor to sign in first, then to the payment provider.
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
          <div className="plan-cta-row">
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=fast_monthly"
              data-shipsite-checkout=""
              data-shipsite-cta=""
              data-shipsite-moment="pricing_card"
              data-product="fast"
              hidden={annual}
            >
              {p.chooseFast}
            </a>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=fast-annual"
              data-shipsite-checkout=""
              data-shipsite-cta=""
              data-shipsite-moment="pricing_card"
              data-product="fast-annual"
              hidden={!annual}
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
          <div className="plan-cta-row">
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=studio_monthly"
              data-shipsite-checkout=""
              data-shipsite-cta=""
              data-shipsite-moment="pricing_card"
              data-product="studio"
              hidden={annual}
            >
              {p.chooseStudio}
            </a>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=studio-annual"
              data-shipsite-checkout=""
              data-shipsite-cta=""
              data-shipsite-moment="pricing_card"
              data-product="studio-annual"
              hidden={!annual}
            >
              {p.chooseStudioY}
            </a>
          </div>
        </article>
      </div>

      <p className="plan-manage">
        <a className="quiet-link" href="/api/pay/portal" data-shipsite-billing-portal="">
          Manage or cancel your plan
        </a>
      </p>
    </>
  );
}
