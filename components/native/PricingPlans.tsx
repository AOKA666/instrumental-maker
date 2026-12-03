"use client";

import { useEffect, useState } from "react";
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

/**
 * The pricing cards. The billing toggle switches which price block and which
 * checkout link each paid card shows; each link starts that plan's checkout
 * through the site's own /api/pay/checkout route, for that tier.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [sellReady, setSellReady] = useState(true);
  const [paidTier, setPaidTier] = useState<string | null>(null);
  const p = strings.pages.pricing;

  // Buying needs sign-in: while GET /api/auth/config says sign-in is not
  // connected, the paid plans show as coming soon with no buy control
  // (owner-accounts.md). The billing-portal control appears once the
  // visitor's own plan data has loaded and a paid plan is running.
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/config")
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { sign_in_ready?: boolean } | null) => {
        if (alive && body && body.sign_in_ready === false) setSellReady(false);
      })
      .catch(() => {});
    fetch("/api/pay/plan")
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { paid?: boolean; plan?: string } | null) => {
        if (alive && body && body.paid) setPaidTier(typeof body.plan === "string" ? body.plan : "");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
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
          <p className="plan-body">{data.free}</p>
          <a className="quiet-link plan-alt" href="/">
            {data.ctaFree}
          </a>
        </article>

        <article
          className="plan-card popular"
          data-shipsite-paywall
          data-shipsite-moment="page"
          data-shipsite-offer={annual ? "fast-annual" : "fast"}
          data-shipsite-variant={annual ? "annual" : "monthly"}
        >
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
          {sellReady ? (
            annual ? (
              <a
                className="btn btn-primary plan-cta"
                data-shipsite-checkout
                data-product="fast-annual"
                href="/api/pay/checkout?plan=fast-annual&offer=fast-annual&variant=annual&moment=page"
              >
                {p.chooseFastY}
              </a>
            ) : (
              <a
                className="btn btn-primary plan-cta"
                data-shipsite-checkout
                data-product="fast"
                href="/api/pay/checkout?plan=fast&offer=fast&variant=monthly&moment=page"
              >
                {p.chooseFast}
              </a>
            )
          ) : (
            <span className="plan-cta soon">{p.comingSoon}</span>
          )}
        </article>

        <article
          className="plan-card"
          data-shipsite-paywall
          data-shipsite-moment="page"
          data-shipsite-offer={annual ? "studio-annual" : "studio"}
          data-shipsite-variant={annual ? "annual" : "monthly"}
        >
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
          {sellReady ? (
            annual ? (
              <a
                className="btn btn-primary plan-cta"
                data-shipsite-checkout
                data-product="studio-annual"
                href="/api/pay/checkout?plan=studio-annual&offer=studio-annual&variant=annual&moment=page"
              >
                {p.chooseStudioY}
              </a>
            ) : (
              <a
                className="btn btn-primary plan-cta"
                data-shipsite-checkout
                data-product="studio"
                href="/api/pay/checkout?plan=studio&offer=studio&variant=monthly&moment=page"
              >
                {p.chooseStudio}
              </a>
            )
          ) : (
            <span className="plan-cta soon">{p.comingSoon}</span>
          )}
        </article>
      </div>

      {paidTier !== null ? (
        <a className="quiet-link billing-portal-link" data-shipsite-billing-portal href="/api/pay/portal">
          {p.managePlan}
        </a>
      ) : null}
    </>
  );
}
