"use client";

import { useState } from "react";
import { type UiStrings } from "@/lib/ui-strings";
import { goToCheckout, planIdFor, type TierId } from "@/lib/checkout-client";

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

/**
 * The pricing cards. The billing toggle switches which price block each paid
 * card shows and which yearly figures it reads. Each paid card's button starts
 * the Waffo checkout for the plan of the billing period selected right now
 * (fast_monthly / fast_annual, studio_monthly / studio_annual); the free card
 * keeps its single link into the tool.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [busy, setBusy] = useState<TierId | null>(null);
  const [error, setError] = useState("");
  const p = strings.pages.pricing;

  async function start(tier: TierId) {
    if (busy) return;
    setError("");
    setBusy(tier);
    const ok = await goToCheckout(planIdFor(tier, annual ? "annual" : "monthly"));
    if (!ok) {
      setBusy(null);
      setError(p.checkoutFailed);
    }
  }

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

      {error ? (
        <p className="checkout-error" role="status">
          {error}
        </p>
      ) : null}

      <div className="plan-grid">
        <article className="plan-card">
          <h3 className="plan-name">{data.nameFree}</h3>
          <div className="plan-price">
            <span className="plan-fig">{p.freeFig}</span>
          </div>
          <p className="plan-body">{data.free}</p>
          <a className="quiet-link plan-alt" href="/">
            {data.ctaFree}
          </a>
        </article>

        <article className="plan-card popular">
          <div className="plan-head">
            <h3 className="plan-name">{data.nameFast}</h3>
            <span className="tag-pop">{p.mostPopular}</span>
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
          <p className="plan-body">{annual ? data.fastAnnualRest : data.fastRest}</p>
          <button
            type="button"
            className="btn btn-primary plan-cta"
            onClick={() => void start("fast")}
            disabled={busy !== null}
            aria-busy={busy === "fast"}
          >
            {busy === "fast" ? p.startingCheckout : p.startFast}
          </button>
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
          <p className="plan-body">{annual ? data.studioAnnualRest : data.studioRest}</p>
          <button
            type="button"
            className="btn btn-primary plan-cta"
            onClick={() => void start("studio")}
            disabled={busy !== null}
            aria-busy={busy === "studio"}
          >
            {busy === "studio" ? p.startingCheckout : p.startStudio}
          </button>
        </article>
      </div>
    </>
  );
}
