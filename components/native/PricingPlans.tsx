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
 * card shows and which yearly figures it reads. Checkout is not wired yet —
 * the owner's payment keys are not live — so each paid card's CTA reads the
 * plan's name ("Get Fast" / "Get Studio") and, when pressed, explains that
 * buying opens soon. No control links into /api/pay until payments go live.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [soon, setSoon] = useState<string | null>(null);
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
            <button
              type="button"
              className="btn btn-primary plan-cta"
              onClick={() => setSoon("fast")}
            >
              {annual ? p.chooseFastY : p.chooseFast}
            </button>
            {soon === "fast" && (
              <p className="plan-soon-note" role="status">
                {p.comingSoonNote}
              </p>
            )}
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
            <button
              type="button"
              className="btn btn-primary plan-cta"
              onClick={() => setSoon("studio")}
            >
              {annual ? p.chooseStudioY : p.chooseStudio}
            </button>
            {soon === "studio" && (
              <p className="plan-soon-note" role="status">
                {p.comingSoonNote}
              </p>
            )}
          </div>
        </article>
      </div>
    </>
  );
}
