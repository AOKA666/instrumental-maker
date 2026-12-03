"use client";

import { useEffect, useState } from "react";
import { type UiStrings, format } from "@/lib/ui-strings";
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
  comingSoon: string;
};

type PlanState = { tier: string; remaining: number | null; total: number | null };
type Banner = "switching-on" | "cancelled" | "success" | "pending" | null;

const TIER_NAMES: Record<string, string> = { free: "Free", fast: "Fast", studio: "Studio" };

/** Coming soon, with no address: nothing to buy while payments are not
 * connected (free-first launch) — a page never offers a dead checkout. */
function ComingSoonCta({ label }: { label: string }) {
  return (
    <button type="button" className="btn btn-primary plan-cta" disabled>
      {label}
    </button>
  );
}

/**
 * The pricing cards. The billing toggle switches which price block each paid
 * card shows. Buying is not connected yet (free-first launch), so each paid
 * card shows its Coming soon control; the ?billing= and ?payment= answers of
 * the checkout route render as one-line notices above the grid.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [paid, setPaid] = useState<PlanState | null>(null);
  const p = strings.pages.pricing;
  const a = strings.pages.account;

  useEffect(() => {
    let alive = true;
    // the funnel's first step: the pricing page is showing prices
    track("price_view", { where: "pricing" });
    const params = new URLSearchParams(window.location.search);
    const billing = params.get("billing");
    const payment = params.get("payment");
    if (billing === "switching-on") setBanner("switching-on");
    else if (billing === "cancelled") setBanner("cancelled");
    else if (payment === "success") setBanner("success");
    else if (payment === "pending") setBanner("pending");
    (async () => {
      if (payment === "success" || payment === "pending") {
        try {
          const res = await fetch("/api/pay/plan", { signal: AbortSignal.timeout(8000) });
          const pd = (await res.json().catch(() => null)) as {
            tier?: string;
            limits?: { cloud_runs_remaining?: number };
            entitlement?: { cloud_per_month?: number };
          } | null;
          if (alive && pd?.tier && pd.tier !== "free") {
            setPaid({
              tier: pd.tier,
              remaining: typeof pd.limits?.cloud_runs_remaining === "number" ? pd.limits.cloud_runs_remaining : null,
              total: typeof pd.entitlement?.cloud_per_month === "number" ? pd.entitlement.cloud_per_month : null,
            });
          }
        } catch {
          // the badge is display-only
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const notices =
    banner === "switching-on" ? (
      <p className="notice" role="status">
        {p.paymentsSwitchingOn}
      </p>
    ) : banner === "cancelled" ? (
      <p className="notice" role="status">
        {p.checkoutCancelled}
      </p>
    ) : banner === "success" ? (
      paid ? (
        <p className="notice" role="status" data-shipsite-plan={paid.tier}>
          {p.planActive} — {TIER_NAMES[paid.tier] ?? paid.tier}
          {typeof paid.remaining === "number" && typeof paid.total === "number"
            ? ` — ${format(a.cloudLeft, { left: paid.remaining, total: paid.total })}. `
            : ". "}
          <a href="/account/">{a.planHeading}</a>
        </p>
      ) : (
        <p className="notice" role="status">
          {p.planPending}
        </p>
      )
    ) : banner === "pending" ? (
      <p className="notice" role="status">
        {p.planPending}
      </p>
    ) : null;

  return (
    <>
      {notices}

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
          <ComingSoonCta label={data.comingSoon} />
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
          <ComingSoonCta label={data.comingSoon} />
        </article>
      </div>
    </>
  );
}
