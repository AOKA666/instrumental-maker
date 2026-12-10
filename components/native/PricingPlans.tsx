"use client";

import { useEffect, useRef, useState } from "react";
import { type UiStrings } from "@/lib/ui-strings";
import { track } from "@/lib/track";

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
 * card shows and which yearly figures it reads.
 *
 * Each paid card's CTA is the checkout link (data-shipsite-checkout): one
 * press takes the visitor straight out of this page. The Worker owns what
 * happens next — payment needs an account (owner rule), so a signed-out press
 * lands on Google's sign-in and comes back to this plan's checkout, and a
 * signed-in press goes on to Waffo's hosted checkout. Nothing is decided in
 * the browser, so a press can never be swallowed and leave the visitor
 * sitting on the pricing page.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const busyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const p = strings.pages.pricing;

  // The prices on this page are shown: the funnel records the view, and the
  // billing toggle makes the figures change, so it is recorded again.
  useEffect(() => {
    track("price_view", { billing: annual ? "annual" : "monthly" });
  }, [annual]);

  useEffect(() => {
    return () => {
      if (busyTimer.current) clearTimeout(busyTimer.current);
    };
  }, []);

  // A checkout that did not end at Waffo comes back to this page with a note
  // (?checkout=…). Say what happened, so the visitor is never left staring at
  // the same page, unsure whether the button did anything.
  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("checkout");
    if (!state) return;
    const messages: Record<string, string> = {
      success: p.checkoutSuccess,
      cancel: p.checkoutCancelled,
      unavailable: p.checkoutUnavailable,
      unknown_plan: p.checkoutUnknownPlan,
    };
    const message = messages[state];
    if (message) setStatus(message);
  }, [p.checkoutSuccess, p.checkoutCancelled, p.checkoutUnavailable, p.checkoutUnknownPlan]);

  /**
   * The CTA press. The browser follows the link itself — the pressed state is
   * shown at once so the button never looks dead, and the funnel records the
   * press. The link goes to this plan's checkout, where the Worker sends a
   * signed-out visitor to sign-in first and a signed-in one to the provider.
   */
  function startCheckout(key: string): void {
    track("cta_click", { moment: "pricing_card", plan: key });
    // The funnel's "opened checkout" step: the press that leaves for the
    // Worker. The Worker records the same step from its own side, so a press
    // is counted even when this event never reaches it.
    track("checkout_opened", { moment: "pricing_card", plan: key });
    setBusy(key);
    // If the browser does not leave (a blocked navigation, a dropped
    // connection), the button says so again instead of staying stuck on
    // "Opening checkout…".
    if (busyTimer.current) clearTimeout(busyTimer.current);
    busyTimer.current = setTimeout(() => setBusy(null), 8000);
  }

  const fastPrice = annual
    ? `${p.fastAnnualFig}${p.perMonth} — ${p.fastAnnualBilled}`
    : `${p.introPrice} ${p.firstMonth}, ${p.thenNote}`;
  const studioPrice = annual
    ? `${p.studioAnnualFig}${p.perMonth} — ${p.studioAnnualBilled}`
    : `${p.studioFig}${p.perMonth}`;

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

      {status ? (
        <p className="plan-status" role="status">
          {status}
        </p>
      ) : null}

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
              aria-busy={busy === "fast"}
              onClick={() => startCheckout("fast")}
            >
              {busy === "fast" ? p.openingCheckout : p.chooseFast}
            </a>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=fast-annual"
              data-shipsite-checkout=""
              data-shipsite-cta=""
              data-shipsite-moment="pricing_card"
              data-product="fast-annual"
              hidden={!annual}
              aria-busy={busy === "fast-annual"}
              onClick={() => startCheckout("fast-annual")}
            >
              {busy === "fast-annual" ? p.openingCheckout : p.chooseFastY}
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
              aria-busy={busy === "studio"}
              onClick={() => startCheckout("studio")}
            >
              {busy === "studio" ? p.openingCheckout : p.chooseStudio}
            </a>
            <a
              className="btn btn-primary plan-cta"
              href="/api/pay/checkout?plan=studio-annual"
              data-shipsite-checkout=""
              data-shipsite-cta=""
              data-shipsite-moment="pricing_card"
              data-product="studio-annual"
              hidden={!annual}
              aria-busy={busy === "studio-annual"}
              onClick={() => startCheckout("studio-annual")}
            >
              {busy === "studio-annual" ? p.openingCheckout : p.chooseStudioY}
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
