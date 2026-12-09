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

type PromptState = {
  /** The plan's display name ("Fast"). */
  planName: string;
  /** The checkout the visitor returns to after signing in. */
  next: string;
  /** What the visitor will pay, in the card's own figures. */
  price: string;
};

/**
 * The pricing cards. The billing toggle switches which price block each paid
 * card shows and which yearly figures it reads.
 *
 * Each paid card's CTA is the checkout link (data-shipsite-checkout): the
 * click is handled here instead of a blind navigation, so a signed-out
 * visitor gets a visible prompt — "sign in to buy this plan" with the price —
 * instead of being dropped on Google's sign-in page with nothing said. A
 * signed-in visitor goes straight to /api/pay/checkout?plan=…, which opens
 * Waffo's hosted checkout.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const signInCtaRef = useRef<HTMLAnchorElement | null>(null);
  const p = strings.pages.pricing;

  // The prices on this page are shown: the funnel records the view, and the
  // billing toggle makes the figures change, so it is recorded again.
  useEffect(() => {
    track("price_view", { billing: annual ? "annual" : "monthly" });
  }, [annual]);

  useEffect(() => {
    if (!prompt) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPrompt(null);
    };
    window.addEventListener("keydown", onKey);
    // Move the focus into the prompt so keyboard and screen-reader visitors
    // land on the sign-in button rather than on the page behind it.
    signInCtaRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [prompt]);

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
   * Is there a session? The free tool needs none; a paid plan does. The check
   * gives up after a few seconds, so a session store that never answers
   * cannot leave the pressed button spinning with nothing on the page.
   */
  async function signedIn(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch("/api/auth/me", {
        credentials: "same-origin",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { authenticated?: boolean };
      return Boolean(body?.authenticated);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The CTA press: show the pressed state at once, then either open the
   * checkout (signed in) or the sign-in prompt (signed out).
   */
  async function startCheckout(
    key: string,
    checkoutUrl: string,
    promptState: Omit<PromptState, "next">,
  ): Promise<void> {
    // A press is never swallowed: a second press while the first one is still
    // being answered runs the same check again, so the visitor always ends
    // up in the checkout or in the sign-in prompt instead of on a button that
    // does nothing.
    setBusy(key);
    track("cta_click", { moment: "pricing_card", plan: key });
    const isSignedIn = await signedIn();
    if (isSignedIn) {
      track("checkout_started", { plan: key });
      window.location.href = checkoutUrl;
      return;
    }
    track("signin_required", { plan: key });
    setBusy(null);
    setPrompt({ ...promptState, next: checkoutUrl });
  }

  const signInHref = prompt
    ? `/api/auth/google/start?next=${encodeURIComponent(prompt.next)}`
    : "#";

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
              onClick={(event) => {
                event.preventDefault();
                void startCheckout("fast", "/api/pay/checkout?plan=fast_monthly", {
                  planName: data.nameFast,
                  price: fastPrice,
                });
              }}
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
              onClick={(event) => {
                event.preventDefault();
                void startCheckout("fast-annual", "/api/pay/checkout?plan=fast-annual", {
                  planName: data.nameFast,
                  price: fastPrice,
                });
              }}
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
              onClick={(event) => {
                event.preventDefault();
                void startCheckout("studio", "/api/pay/checkout?plan=studio_monthly", {
                  planName: data.nameStudio,
                  price: studioPrice,
                });
              }}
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
              onClick={(event) => {
                event.preventDefault();
                void startCheckout("studio-annual", "/api/pay/checkout?plan=studio-annual", {
                  planName: data.nameStudio,
                  price: studioPrice,
                });
              }}
            >
              {busy === "studio-annual" ? p.openingCheckout : p.chooseStudioY}
            </a>
          </div>
        </article>
      </div>

      {prompt ? (
        // The backdrop does not close the prompt on a stray click: a visitor
        // who presses the buy button twice must not be able to dismiss the
        // sign-in step with the second press and stay on the page. The Cancel
        // button and Escape close it.
        <div className="signin-prompt-backdrop">
          <div
            className="signin-prompt"
            role="dialog"
            aria-modal="true"
            aria-labelledby="signin-prompt-title"
            data-shipsite-signin-prompt=""
          >
            <h3 className="signin-prompt-title" id="signin-prompt-title">
              {p.signInTitle.replace("{plan}", prompt.planName)}
            </h3>
            <p className="signin-prompt-price">
              {p.signInPrice.replace("{price}", prompt.price)}
            </p>
            <p className="signin-prompt-body">{p.signInBody}</p>
            <div className="signin-prompt-actions">
              <a
                className="btn btn-primary signin-prompt-cta"
                href={signInHref}
                ref={signInCtaRef}
                data-shipsite-signin-cta=""
                data-shipsite-moment="pricing_signin"
                data-product={prompt.planName}
                onClick={() => track("signin_started", { plan: prompt.planName })}
              >
                {p.signInCta}
              </a>
              <button
                type="button"
                className="btn btn-secondary signin-prompt-cancel"
                onClick={() => setPrompt(null)}
              >
                {p.cancel}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <p className="plan-manage">
        <a className="quiet-link" href="/api/pay/portal" data-shipsite-billing-portal="">
          Manage or cancel your plan
        </a>
      </p>
    </>
  );
}
